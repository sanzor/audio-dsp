import { useEffect, useState } from "react";
import ReactFlow, {
  Background,
  BackgroundVariant,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type Edge,
  type NodeChange,
  type EdgeChange,
} from "reactflow";
import "reactflow/dist/style.css";
import { useCreatorStore, isMetadataDirty } from "@/creator/state/CreatorStore";
import { useCompositeCanvasStore, type CanvasNode, type EditingCompositeGraph } from "@/creator/state/CompositeCanvasStore";
import { useSelectedTransformDefinition, useTransformAccess } from "@/creator/api/transform-drafts/queries";
import { useTransformDraftController } from "@/creator/controllers/TransformDraftController";
import { useLeafDefinitions } from "./useLeafDefinitions";
import { ToolbarButton } from "../toolbar-button";
import { PublishControls } from "../publish-controls";
import { usePublishGate } from "@/creator/controllers/usePublishGate";
import { CompositePalette } from "./composite-palette";
import { NODE_TYPES } from "./composite-canvas-node";
import { useCompositeGraphView } from "./composite-graph-view";
import { NodeInspectorPanel } from "./composite-node-inspector";
import { CompositeIoGhostSlot } from "./composite-io-placeholder";
import { useHistoryShortcuts } from "./useHistoryShortcuts";
import { useArrowKeyStep } from "./useArrowKeyStep";
import { createRemovalBatch } from "@/creator/domain/removalBatch";
import type { TransformPort } from "@/shared/domain/Transform/TransformPort";
import type { TransformDefinition } from "@/shared/domain/Transform/TransformDefinition";
import { IO_NODE_PORT_NAME, type CompositeEdge } from "@/shared/domain/Transform/CompositeGraphDefinition";

// Resolves the port a wiring endpoint presents in the given direction —
// a real TransformPort for a leaf node (looked up by name), or the fixed
// synthetic pseudo-port every Input/Output node exposes on its one implicit
// handle. Unconstrained cardinality ("many") for the synthetic port since
// no client-side rule about IO-node fan-in/fan-out exists beyond what
// composite_validator.rs independently re-checks server-side.
function resolvePort(
  definitions: Map<number, TransformDefinition>,
  node: CanvasNode,
  portName: string,
  direction: "input" | "output"
): TransformPort | undefined {
  if (node.node_kind === "leaf") {
    return definitions.get(node.transform_id)?.ports.find((p) => p.name === portName && p.direction === direction);
  }
  if (portName !== IO_NODE_PORT_NAME) return undefined;
  return { port_id: -1, name: IO_NODE_PORT_NAME, direction, port_order: 0, kind: "program", cardinality: "many" };
}

// Shared validity predicate for a prospective wiring endpoint pair — used
// both to gate onConnect (post-drop) and to drive reactflow's built-in
// connecting/valid handle classes during drag (isValidConnection). See the
// .connecting/.valid rule in index.css for why those are the two classes to
// target — not "connectingto"/"invalid", which is the v12 (@xyflow/react)
// successor's naming, not this pinned v11.11.4's.
function isConnectionAllowed(
  definitions: Map<number, TransformDefinition>,
  editingGraph: EditingCompositeGraph | null,
  connection: Connection | Edge
): boolean {
  if (!connection.source || !connection.target || !connection.sourceHandle || !connection.targetHandle) return false;
  const fromNodeId = Number(connection.source);
  const toNodeId = Number(connection.target);
  const fromPort = connection.sourceHandle.replace(/^out-/, "");
  const toPort = connection.targetHandle.replace(/^in-/, "");

  const fromNode = editingGraph?.nodes.get(fromNodeId);
  const toNode = editingGraph?.nodes.get(toNodeId);
  if (!fromNode || !toNode) return false;

  const outputPort = resolvePort(definitions, fromNode, fromPort, "output");
  const inputPort = resolvePort(definitions, toNode, toPort, "input");
  if (!outputPort || !inputPort) return false;

  if (inputPort.cardinality === "single") {
    const alreadyConnected = [...(editingGraph?.edges.values() ?? [])].some(
      (e) => e.to_node_id === toNodeId && e.to_port === toPort
    );
    if (alreadyConnected) return false;
  }
  return true;
}

// ─── Inner canvas ─────────────────────────────────────────────────────────────

function CompositeCanvasInner() {
  const selectedId = useCreatorStore((s) => s.selectedTransformId);
  const editingMetadata = useCreatorStore((s) => s.editingTransformMetadata);
  const markTransformMetadataSaved = useCreatorStore((s) => s.markTransformMetadataSaved);
  const { data: definition, error: definitionError } = useSelectedTransformDefinition(selectedId);
  const { screenToFlowPosition } = useReactFlow();
  const access = useTransformAccess(selectedId);
  const canEdit = access === "owner";
  const leafDefinitions = useLeafDefinitions();

  const editingGraph = useCompositeCanvasStore((s) => s.editingGraph);
  const beginEditingCompositeGraph = useCompositeCanvasStore((s) => s.beginEditingCompositeGraph);
  const addNode = useCompositeCanvasStore((s) => s.addNode);
  const removeElements = useCompositeCanvasStore((s) => s.removeElements);
  const moveNodes = useCompositeCanvasStore((s) => s.moveNodes);
  const endDrag = useCompositeCanvasStore((s) => s.endDrag);
  const addEdge = useCompositeCanvasStore((s) => s.addEdge);
  const flowSelection = useCompositeCanvasStore((s) => s.flowSelection);
  const setFlowSelected = useCompositeCanvasStore((s) => s.setFlowSelected);
  const undo = useCompositeCanvasStore((s) => s.undo);
  const redo = useCompositeCanvasStore((s) => s.redo);
  const canUndo = useCompositeCanvasStore((s) => s.history.past.length > 0);
  const canRedo = useCompositeCanvasStore((s) => s.history.future.length > 0);
  const addIoNode = useCompositeCanvasStore((s) => s.addIoNode);
  const markSaved = useCompositeCanvasStore((s) => s.markSaved);
  const isDirty = useCompositeCanvasStore((s) => s.isDirty());
  const toGraphDefinition = useCompositeCanvasStore((s) => s.toGraphDefinition);
  const selectedNodeId = useCompositeCanvasStore((s) => s.selectedNodeId);
  const selectNode = useCompositeCanvasStore((s) => s.selectNode);

  const {
    handleSave: saveDraft,
    saveMutation,
    handleValidateGraph,
    validateGraphMutation: validateMutation,
    handlePublish: publishDraft,
    publishMutation,
  } = useTransformDraftController(selectedId ?? -1);
  const metadataDirty = isMetadataDirty(editingMetadata?.transformId === selectedId ? editingMetadata : null);
  const publishGate = usePublishGate({
    transformId: selectedId,
    unsaved: isDirty || metadataDirty,
    saving: saveMutation.isPending,
    published: publishMutation.data,
  });

  // Last validate-graph result, shown transiently next to the button —
  // never persisted, never gates Publish. Resets whenever a different
  // composite is opened.
  const [validateResult, setValidateResult] = useState<{ transformId: number; portCount: number } | null>(null);

  // (Re)initialize the editing graph whenever a different composite is
  // selected — seed each node's position from the loaded definition (now
  // persisted server-side, see CompositeGraphDefinition.ts), falling back
  // to a left-to-right auto-layout only for nodes with no saved position at
  // all (older rows predating this field come back as `{x:0, y:0}` rather
  // than omitting the key, so this can't distinguish "explicitly saved at
  // 0,0" from "never saved" — not worth the complexity to special-case).
  useEffect(() => {
    if (selectedId == null || definition == null || definition.transform_id !== selectedId) return;
    if (editingGraph != null && editingGraph.transformId === selectedId) return;

    const positions = new Map<number, { x: number; y: number }>();
    (definition.graph_definition?.nodes ?? []).forEach((n, i) => {
      positions.set(n.node_id, n.position ?? { x: (i % 4) * 260, y: Math.floor(i / 4) * 200 });
    });
    beginEditingCompositeGraph(selectedId, definition.graph_definition, positions);
  }, [selectedId, definition, editingGraph, beginEditingCompositeGraph]);

  const { rfNodes, rfEdges, hasExposedInput, hasExposedOutput, setNodeSizes } = useCompositeGraphView(
    editingGraph,
    !canEdit,
    flowSelection
  );

  const [queueRemoval] = useState(() => createRemovalBatch(removeElements));
  useHistoryShortcuts(canEdit, undo, redo);
  const arrowKeyStep = useArrowKeyStep();

  if (selectedId == null) {
    return (
      <div className="w-full h-full flex items-center justify-center">
        <span className="text-sm" style={{ color: "var(--text-muted)" }}>Select or create a transform to begin.</span>
      </div>
    );
  }
  if (definitionError != null) {
    return (
      <div className="w-full h-full flex items-center justify-center">
        <span className="text-xs font-mono" style={{ color: "#ff6b6b" }}>
          Failed to load: {(definitionError as Error).message ?? "unknown error"}
        </span>
      </div>
    );
  }
  if (definition == null || editingGraph == null) {
    return (
      <div className="w-full h-full flex items-center justify-center">
        <span className="text-xs font-mono" style={{ color: "var(--text-muted)" }}>Loading...</span>
      </div>
    );
  }

  const selectedNode = selectedNodeId != null ? editingGraph.nodes.get(selectedNodeId) ?? null : null;

  function onNodesChange(changes: NodeChange[]) {
    const moves: { nodeId: number; position: { x: number; y: number } }[] = [];
    const selected: { id: number; selected: boolean }[] = [];
    const removed: number[] = [];
    const measured: { id: string; width: number; height: number }[] = [];
    let dragging = false;
    let dragEnded = false;
    for (const change of changes) {
      if (change.type === "position") {
        if (change.position) moves.push({ nodeId: Number(change.id), position: change.position });
        if (change.dragging) dragging = true;
        else dragEnded = true;
      } else if (change.type === "dimensions") {
        if (change.dimensions) measured.push({ id: change.id, ...change.dimensions });
      } else if (change.type === "select") {
        selected.push({ id: Number(change.id), selected: change.selected });
      } else if (change.type === "remove") {
        removed.push(Number(change.id));
      }
    }
    if (measured.length > 0) setNodeSizes(measured);
    if (selected.length > 0) setFlowSelected(selected, []);
    if (moves.length > 0) moveNodes(moves, dragging);
    if (dragEnded) endDrag();
    queueRemoval(removed, []);
  }

  function onEdgesChange(changes: EdgeChange[]) {
    const selected: { id: string; selected: boolean }[] = [];
    const removed: string[] = [];
    for (const change of changes) {
      if (change.type === "select") selected.push({ id: change.id, selected: change.selected });
      else if (change.type === "remove") removed.push(change.id);
    }
    if (selected.length > 0) setFlowSelected([], selected);
    queueRemoval([], removed);
  }

  function onConnect(connection: Connection) {
    if (!canEdit || !isConnectionAllowed(leafDefinitions, editingGraph, connection)) return;
    const fromNodeId = Number(connection.source);
    const toNodeId = Number(connection.target);
    const fromPort = connection.sourceHandle!.replace(/^out-/, "");
    const toPort = connection.targetHandle!.replace(/^in-/, "");

    const edge: CompositeEdge = { from_node_id: fromNodeId, from_port: fromPort, to_node_id: toNodeId, to_port: toPort };
    addEdge(edge);
  }

  function onDragOver(e: React.DragEvent) {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    if (!canEdit) return;
    const position = screenToFlowPosition({ x: e.clientX, y: e.clientY });

    const transformRaw = e.dataTransfer.getData("application/transform");
    if (transformRaw) {
      const { transformId } = JSON.parse(transformRaw) as { transformId: number; name: string };
      addNode(transformId, position);
      return;
    }

    const ioRaw = e.dataTransfer.getData("application/composite-io");
    if (ioRaw) {
      const { direction } = JSON.parse(ioRaw) as { direction: "input" | "output" };
      addIoNode(direction, position);
    }
  }

  function handleSave() {
    // name/description are optional fields folded into this same Save call
    // (agents/decisions/0012-draft-name-description-editable.md) — only
    // included when the properties panel's metadata buffer is actually
    // dirty for this transform, mirroring code-editor.tsx's primitive-side
    // handling, so an unrelated graph-only save doesn't uselessly re-send
    // unchanged name/description. Skip a blank name rather than send one
    // Save will reject anyway; the panel's own blur/Enter commit already
    // surfaces the "Name cannot be empty" error for that case.
    const metadataForSelected = editingMetadata?.transformId === selectedId ? editingMetadata : null;
    const includeMetadata =
      isMetadataDirty(metadataForSelected) && metadataForSelected != null && metadataForSelected.name.trim().length > 0;
    const metadataPayload = includeMetadata
      ? { name: metadataForSelected!.name, description: metadataForSelected!.description }
      : {};

    const sentRevision = useCompositeCanvasStore.getState().editingGraph!.revision;
    saveDraft({ graph_definition: toGraphDefinition(), ...metadataPayload }, () => {
      markSaved(sentRevision);
      if (includeMetadata) {
        markTransformMetadataSaved(
          metadataForSelected!.transformId,
          metadataForSelected!.name,
          metadataForSelected!.description
        );
      }
    });
  }

  // Validates the live in-progress canvas graph (including uncommitted
  // edits) via POST /draft_transforms/{id}/validate-graph — not whatever's
  // currently persisted. Doesn't save or persist anything; the returned
  // ports are shown transiently below and never gate Publish (Publish
  // independently re-validates from the saved graph itself server-side).
  function handleValidate() {
    if (selectedId == null) return;
    handleValidateGraph(toGraphDefinition(), {
      onSuccess: (result) => setValidateResult({ transformId: selectedId, portCount: result.ports.length }),
      onError: () => setValidateResult(null),
    });
  }

  function handlePublish() {
    publishGate.startPublish();
    publishDraft({ kind: "composite" });
  }

  return (
    <div className="flex h-full min-h-0">
      {canEdit && <CompositePalette />}
      <div className="flex-1 flex flex-col min-w-0">
        <div
          className="flex items-center justify-end gap-2 px-3 h-8 flex-shrink-0"
          style={{ borderBottom: "1px solid rgba(255,255,255,0.06)", backgroundColor: "var(--bg-darker)" }}
        >
          {access === "other" && (
            <span className="font-mono text-[10px]" style={{ color: "var(--text-muted)" }}>
              Read-only: owned by another user
            </span>
          )}
          {canEdit && (
            <>
              <ToolbarButton variant="history" onClick={undo} disabled={!canUndo} title="Undo (Ctrl/Cmd+Z)">
                Undo
              </ToolbarButton>
              <ToolbarButton variant="history" onClick={redo} disabled={!canRedo} title="Redo (Ctrl/Cmd+Shift+Z)">
                Redo
              </ToolbarButton>
              <ToolbarButton
                variant="save"
                onClick={handleSave}
                disabled={(!isDirty && !metadataDirty) || saveMutation.isPending}
              >
                {saveMutation.isPending ? "Saving…" : "Save Draft"}
              </ToolbarButton>
              <ToolbarButton
                variant="validate"
                onClick={handleValidate}
                disabled={validateMutation.isPending}
                title={validateMutation.error?.message}
              >
                {validateMutation.isPending ? "Validating…" : "Validate"}
              </ToolbarButton>
              {validateResult != null && validateResult.transformId === selectedId && validateMutation.isSuccess && (
                <span className="font-mono text-[10px]" style={{ color: "#4ae176" }}>
                  Valid — {validateResult.portCount} port{validateResult.portCount === 1 ? "" : "s"}
                </span>
              )}
              <PublishControls
                gate={publishGate}
                onPublish={handlePublish}
                title={publishMutation.error?.message ?? saveMutation.error?.message}
              />
              {(saveMutation.isError || validateMutation.isError || publishMutation.isError) && (
                <span
                  className="font-mono text-[10px] max-w-[420px] truncate"
                  title={
                    (saveMutation.error as Error | null)?.message
                    ?? (validateMutation.error as Error | null)?.message
                    ?? (publishMutation.error as Error | null)?.message
                  }
                  style={{ color: "#ff6b6b" }}
                >
                  {(saveMutation.error as Error | null)?.message
                    ?? (validateMutation.error as Error | null)?.message
                    ?? (publishMutation.error as Error | null)?.message}
                </span>
              )}
            </>
          )}
        </div>

        <div className="flex-1 min-h-0 flex flex-col" onDragOver={onDragOver} onDrop={onDrop}>
          <div className="flex-1 min-h-0" {...arrowKeyStep}>
            <ReactFlow
              className="composite-flow-canvas"
              nodes={rfNodes}
              edges={rfEdges}
              nodeTypes={NODE_TYPES}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              isValidConnection={(c) => canEdit && isConnectionAllowed(leafDefinitions, editingGraph, c)}
              nodesDraggable={canEdit}
              nodesConnectable={canEdit}
              fitView
              fitViewOptions={{ padding: 0.4 }}
              deleteKeyCode={canEdit ? ["Backspace", "Delete"] : null}
              zoomOnScroll
              panOnDrag
              defaultEdgeOptions={{ style: { strokeWidth: 2.5 } }}
            >
              <Background variant={BackgroundVariant.Dots} gap={24} size={1} color="rgba(255,255,255,0.04)" />
              {canEdit && !hasExposedInput && <CompositeIoGhostSlot direction="input" />}
              {canEdit && !hasExposedOutput && <CompositeIoGhostSlot direction="output" />}
            </ReactFlow>
          </div>
          {selectedNode != null && selectedNode.node_kind === "leaf" && (
            <NodeInspectorPanel
              nodeId={selectedNode.node_id}
              transformId={selectedNode.transform_id}
              compositeTransformId={selectedId}
              onClose={() => selectNode(null)}
            />
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Public export ────────────────────────────────────────────────────────────

export function CompositeCanvas() {
  return (
    <ReactFlowProvider>
      <CompositeCanvasInner />
    </ReactFlowProvider>
  );
}

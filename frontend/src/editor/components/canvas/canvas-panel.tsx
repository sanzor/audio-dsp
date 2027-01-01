import ReactFlow, {
  Background,
  BackgroundVariant,
  ReactFlowProvider,
  useNodesState,
  useEdgesState,
  useReactFlow,
  addEdge,
  reconnectEdge,
  type Node,
  type Edge,
  type Connection,
  type NodeChange,
  type EdgeChange,
} from "reactflow";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "reactflow/dist/style.css";
import { useUIStore } from "@/editor/state/UIStore";
import { useGraphStore } from "@/editor/state/GraphStore";
import { useTransformStore } from "@/shared/catalog/TransformStore";
import { useWorkletStore } from "@/editor/state/WorkletStore";
import type { NodeType } from "@/editor/domain/Graph/Node";
import type { TransformDefinition } from "@/shared/domain/Transform/TransformDefinition";
import type { Graph } from "@/editor/domain/Graph/Graph";
import { CanvasToolbar } from "./canvas-toolbar";
import { useGraphController } from "@/editor/controllers/GraphController";
import { SourceNode } from "./source-node";
import { SinkNode } from "./sink-node";
import { TransformNode } from "./transform-node";
import { isConnectionAllowed, resolveLegacyEdgePorts } from "./canvas-connections";
import { autoCompileStep } from "./autoCompileStep";
import { useActiveGraphId } from "@/editor/api/graphs/useActiveGraphId";
import { NodeDetailsModal } from "../modals/graph/node-details-modal";
import { apiGetTransformDefinition } from "@/shared/catalog/TransformService";
import { useGraphCompiler } from "@/editor/audio/hooks/useGraphCompiler";
import { useWorklet as useWorklet } from "@/editor/audio/hooks/useWorklet";
import { CompileOutputModal } from "./compile-output-modal";
import { SaveCompileStatusOverlay } from "./save-compile-status-overlay";
import { useCanDropTransform } from "./useCanDropTransform";
import { RuntimeStatusOverlay } from "./runtime-status-overlay";
import { useSaveCompileFlow } from "./useSaveCompileFlow";
import { useResetFromSavedGraph } from "./useResetFromSavedGraph";
import { applyNodeParams, applyRestoredParams } from "./applyNodeParams";
import { useGraphHistory } from "./useGraphHistory";
import { useGraphAutosave, useSaveStatus } from "./useGraphAutosave";
import type { GraphSnapshot } from "./graphHistory";
import { withCatalogLabels } from "./nodeLabels";
import { compileNoticeFor, WAITING_NOTICE, type CompileNotice } from "./compileNotice";


const NODE_TYPES = { source: SourceNode, sink: SinkNode, transform: TransformNode };

function defaultParamsForTransform(transform?: TransformDefinition) {
  if (!transform) return {};

  const ordered = [...transform.params].sort((a, b) => a.param_order - b.param_order);
  return Object.fromEntries(ordered.map((param) => [param.name, param.default_value]));
}

// ─── Canvas ───────────────────────────────────────────────────────────────────

function CanvasInner({ graphId, graph }: { graphId: number | undefined; graph: Graph | undefined }) {
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);
  const nextCanvasTempIdRef = useRef(-1);

  // Set once the compiler below exists.
  const onRestoreRef = useRef<(previous: GraphSnapshot, next: GraphSnapshot) => void>(() => {});
  const {
    canUndo, canRedo, undo, redo, load: loadHistory, amend: amendHistory,
    begin: beginStep, startGesture, endGesture,
  } = useGraphHistory({
    nodes, edges, setNodes, setEdges,
    onRestore: (previous, next) => onRestoreRef.current(previous, next),
  });
  // A held arrow key is one step, not one per repeat.
  const keyRepeatRef = useRef(false);

  const onNodesChangeSafe = useCallback(
    (changes: NodeChange[]) => {
      const filtered = changes.filter(
        (c) => !(c.type === "remove" && nodes.find((n) => n.id === c.id && (n.data.nodeType === "source" || n.data.nodeType === "sink")))
      );
      // Deleting, and moving with the arrow keys (a drag is a gesture).
      const userAction = filtered.some(
        (c) => c.type === "remove" || (c.type === "position" && c.position && !c.dragging && !keyRepeatRef.current),
      );
      if (userAction) beginStep();
      onNodesChange(filtered);
    },
    [nodes, onNodesChange, beginStep],
  );
  const onEdgesChangeRecorded = useCallback(
    (changes: EdgeChange[]) => {
      if (changes.some((c) => c.type === "remove")) beginStep();
      onEdgesChange(changes);
    },
    [onEdgesChange, beginStep],
  );
  const { screenToFlowPosition, fitView } = useReactFlow();
  const {openModal,closeModal,modalState} = useUIStore();

  const { canDropTransform, regionId } = useCanDropTransform();

  const {summaries,definitions,upsertDefinition}=useTransformStore();
  const  {effectsEnabled,setEffectsEnabled,graphPlaybackState,workletController }=useWorkletStore();

  const graphController = useGraphController();
  const isGraphLive = graphId != null && effectsEnabled;
  const nodeDetailsModalState = modalState?.type === "nodeDetails" ? modalState : null;

  const nodeDetailsTarget = useMemo(() => {
    if (!nodeDetailsModalState?.nodeId) return null;
    return nodes.find((node) => (node.data.nodeId as number | undefined) === nodeDetailsModalState.nodeId) ?? null;
  }, [nodeDetailsModalState, nodes]);

  const nextCanvasTempId = useCallback(() => {
    const id = nextCanvasTempIdRef.current;
    nextCanvasTempIdRef.current -= 1;
    return id;
  }, []);

  const revision = useGraphStore((s) => (graphId != null ? (s.revisions.get(graphId) ?? 0) : 0));
  const { canvasGraphId, hasUnsavedEdits, canvasKey, savedKey } = useResetFromSavedGraph({
    regionId, graphId, graph, revision, nodes, edges, setNodes, setEdges, nextTempIdRef: nextCanvasTempIdRef,
    onLoad: loadHistory,
  });
  useGraphAutosave({ canvasGraphId, nodes, edges, canvasKey, savedKey });
  const saveStatus = useSaveStatus(graphId);

  useEffect(() => {
    setEdges((current) => resolveLegacyEdgePorts(nodes, current, definitions));
  }, [nodes, definitions, setEdges]);

  useEffect(() => {
    setNodes((current) => withCatalogLabels(current, summaries));
  }, [summaries, setNodes]);

  const onConnect = useCallback(
    (connection: Connection) => {
      beginStep();
      setEdges((es) => {
        if (!isConnectionAllowed(nodes, es, definitions, connection)) return es;
        return addEdge(
          {
            ...connection,
            id: String(nextCanvasTempId()),
          },
          es
        );
      });
    },
    [beginStep, setEdges, nextCanvasTempId, nodes, definitions]
  );

  const isValidConnection = useCallback(
    (connection: Connection) => isConnectionAllowed(nodes, edges, definitions, connection),
    [nodes, edges, definitions]
  );

  const onReconnect = useCallback(
    (oldEdge: Edge, newConnection: Connection) => {
      beginStep();
      setEdges((es) =>
        reconnectEdge(oldEdge, newConnection, es, { shouldReplaceId: false })
      );
    },
    [beginStep, setEdges]
  );

  const onNodeDoubleClick = useCallback(
    (_: React.MouseEvent, node: Node) => {
      const nodeType = node.data.nodeType as NodeType;
      if (nodeType === "source" || nodeType === "sink") return;
      openModal({
        type: "nodeDetails",
        nodeId: (node.data.nodeId as number) ?? null,
        transformId: (node.data.transformId as number) ?? null,
      });
    },
    [openModal]
  );

  const onDragOver = useCallback((e: React.DragEvent) => {
    if (!canDropTransform) {
      e.dataTransfer.dropEffect = "none";
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
  }, [canDropTransform]);

  const onDrop = useCallback(
    async (e: React.DragEvent) => {
      if (!canDropTransform) return;
      e.preventDefault();
      const raw = e.dataTransfer.getData("application/transform");
      if (!raw) return;

      const { transformId, name } = JSON.parse(raw) as { transformId: number; name: string };
      const position = screenToFlowPosition({ x: e.clientX, y: e.clientY });
      const tempNodeId = nextCanvasTempId();
      const definition = definitions.get(transformId);

      beginStep();
      setNodes((ns) => [
        ...ns,
        {
          id: String(tempNodeId),
          type: "transform",
          position,
          data: {
            label: name,
            nodeId: tempNodeId,
            transformId,
            params: defaultParamsForTransform(definition),
            nodeType: "default",
          },
        },
      ]);

      if (!definition) {
        try {
          const fetched = await apiGetTransformDefinition(transformId);
          upsertDefinition(fetched);
          // Not a step of its own: the dropped node gets its defaults in the
          // history too, so that undo never takes them away again.
          const fillDefaults = (current: Node[]) =>
            current.map((n) => {
              if ((n.data.nodeId as number | undefined) !== tempNodeId) return n;
              const params = (n.data.params as Record<string, number> | undefined) ?? {};
              if (Object.keys(params).length > 0) return n;
              return { ...n, data: { ...n.data, params: defaultParamsForTransform(fetched) } };
            });
          setNodes(fillDefaults);
          amendHistory((s) => ({ ...s, nodes: fillDefaults(s.nodes) }));
        } catch (error) {
          console.error("Failed to load transform definition:", error);
        }
      }
    },
    [canDropTransform, screenToFlowPosition, setNodes, nextCanvasTempId, definitions, upsertDefinition, beginStep, amendHistory]
  );

  // ─── Toolbar handlers ───────────────────────────────────────────────────────

  const { compileNow, compileWait } = useGraphCompiler(graphId, nodes, edges);
  onRestoreRef.current = (previous, next) =>
    applyRestoredParams({
      previous,
      next,
      definitions,
      updateRunningParams: (id, ordered) => workletController.updateParams(id, ordered),
      compileNow,
    });

  // A newly shown graph (if it has transforms) is compiled automatically once
  // the canvas has loaded it. Stopping the previous graph's effects is
  // usePlaybackGraphs' job.
  const autoCompilePendingRef = useRef(false);
  useEffect(() => {
    autoCompilePendingRef.current = graphId != null;
  }, [regionId, graphId]);

  useEffect(() => {
    if (!autoCompilePendingRef.current) return;
    const step = autoCompileStep({ graphId, canvasGraphId, graph, nodes });
    if (step === "wait") return;
    autoCompilePendingRef.current = false;
    if (step === "compile") compileNow();
  }, [nodes, graphId, canvasGraphId, graph, compileNow]);
  const { uploadToWorklet, canUploadToWorklet} = useWorklet();

  // Short feedback for the toolbar's Compile button, shown when its compile
  // ends, which may be after a download.
  const [compileNotice, setCompileNotice] = useState<CompileNotice | null>(null);
  const noticeDueRef = useRef(false);
  useEffect(() => {
    noticeDueRef.current = false;
    setCompileNotice(null);
  }, [graphId]);
  useEffect(() => {
    if (compileWait.waiting || !noticeDueRef.current) return;
    noticeDueRef.current = false;
    setCompileNotice(compileWait.result && compileNoticeFor(compileWait.result));
  }, [compileWait]);
  useEffect(() => {
    if (!compileNotice) return;
    const timer = window.setTimeout(() => setCompileNotice(null), 3000);
    return () => window.clearTimeout(timer);
  }, [compileNotice]);
  const handleCompile = useCallback(() => {
    noticeDueRef.current = true;
    compileNow();
  }, [compileNow]);

  const { saveState, saveProgress, saveCompileState, saveCompileMessage, handleSave } = useSaveCompileFlow({
    graphId,
    nodes,
    edges,
    handleSaveGraph: graphController.handleSaveGraph,
    compileNow,
    compileWait,
  });
  // The save's own overlay says it too.
  const shownNotice = compileWait.waiting
    ? (saveCompileState === "waiting" ? null : WAITING_NOTICE)
    : compileNotice;

  const handleFitView = useCallback(() => {
    fitView({ padding: 0.2 });
  }, [fitView]);

  const handleClearNodes = useCallback(() => {
    if (graphId == null) return;
    graphController.handleClearGraphNodes(graphId);
  }, [graphId, graphController]);

  const handleRename = useCallback(() => {
    if (graphId == null) return;
    graphController.handleRenameGraph(graphId);
  }, [graphId, graphController]);

  const handleDelete = useCallback(async () => {
    if (graphId == null) return;
    await graphController.handleDeleteGraph(graphId);
  }, [graphId, graphController]);

  const handleCopy = useCallback(() => {
    if (graphId == null) return;
    graphController.handleCopyGraph(graphId);
  }, [graphId, graphController]);

  const clearCanvasSelection = useCallback(() => {
    setNodes((ns) =>
      ns.map((node) =>
        node.selected ? { ...node, selected: false } : node
      )
    );
    setEdges((es) =>
      es.map((edge) =>
        edge.selected ? { ...edge, selected: false } : edge
      )
    );
  }, [setNodes, setEdges]);

  const handleCanvasMouseDownCapture = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (!(event.target instanceof Element)) return;
      const interactiveTarget = event.target.closest(
        ".react-flow__node, .react-flow__edge, .react-flow__handle, .react-flow__controls"
      );
      if (interactiveTarget) return;
      clearCanvasSelection();
    },
    [clearCanvasSelection]
  );

  const hasClearableNodes = nodes.some((n) => n.data.nodeType === "default");

  // Stable nodeTypes reference — must not be recreated on every render
  const nodeTypes = useMemo(() => NODE_TYPES, []);

  return (
    <div className={`flex flex-col w-full h-full overflow-hidden rounded-[10px]${isGraphLive ? " graph-live-shell" : ""}`}>
      <CanvasToolbar
        selectedGraphId={graphId}
        hasClearableNodes={hasClearableNodes}
        isSaving={saveState === "saving"}
        effectsEnabled={isGraphLive}
        graphPlaybackState={graphPlaybackState}
        canActivate={canUploadToWorklet}
        onCompile={handleCompile}
        onActivate={uploadToWorklet}
        onSave={handleSave}
        saveStatus={saveStatus}
        onToggleEffects={() => setEffectsEnabled(!effectsEnabled)}
        onFitView={handleFitView}
        onClearNodes={handleClearNodes}
        onRename={handleRename}
        onDelete={handleDelete}
        onCopy={handleCopy}
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={undo}
        onRedo={redo}
      />
      <div
        className="canvas-area relative flex-1 min-h-0"
        data-unsaved={hasUnsavedEdits || saveStatus.status === "saving" || saveStatus.status === "failed"}
        onDragOver={onDragOver}
        onDrop={onDrop}
        onMouseDownCapture={handleCanvasMouseDownCapture}
        onKeyDownCapture={(e) => { keyRepeatRef.current = e.repeat; }}
        onKeyUpCapture={() => { keyRepeatRef.current = false; }}
      >
        <ReactFlow
          className="editor-flow-canvas"
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodesChange={onNodesChangeSafe}
          onEdgesChange={onEdgesChangeRecorded}
          onNodeDragStart={startGesture}
          onNodeDragStop={endGesture}
          onSelectionDragStart={startGesture}
          onSelectionDragStop={endGesture}
          onConnect={onConnect}
          onReconnect={onReconnect}
          isValidConnection={isValidConnection}
          onNodeDoubleClick={onNodeDoubleClick}
          onPaneClick={clearCanvasSelection}
          edgesUpdatable
          deleteKeyCode={["Backspace", "Delete"]}
          fitView
        >
          <Background variant={BackgroundVariant.Lines} gap={20} color="rgba(255,255,255,0.03)" />
        </ReactFlow>
        <RuntimeStatusOverlay />
        {shownNotice && (
          <div
            role="status"
            className="pointer-events-none absolute left-3 top-3 z-20 max-w-sm rounded-md border px-3 py-2 text-xs"
            style={{
              background: "rgba(15, 23, 42, 0.9)",
              borderColor: shownNotice.pending
                ? "rgba(96, 165, 250, 0.4)"
                : shownNotice.ok ? "rgba(74, 222, 128, 0.45)" : "rgba(248, 113, 113, 0.45)",
              color: "var(--text-main)",
            }}
          >
            {shownNotice.message}
          </div>
        )}
        {saveState !== "hidden" && (
          <div className="graph-save-progress">
            <div className="graph-save-progress__meta">
              <span>
                {saveState === "saving"
                  ? "Saving graph..."
                  : saveState === "success"
                    ? "Graph saved"
                    : "Save failed"}
              </span>
              <span>{Math.round(saveProgress)}%</span>
            </div>
            <div className="graph-save-progress__track">
              <div
                className={`graph-save-progress__fill graph-save-progress__fill--${saveState}`}
                style={{ width: `${saveProgress}%` }}
              />
            </div>
          </div>
        )}
        <SaveCompileStatusOverlay
          state={saveCompileState}
          message={saveCompileMessage}
        />
      </div>
      {nodeDetailsModalState && (
        <NodeDetailsModal
          key={nodeDetailsModalState.nodeId}
          nodeId={nodeDetailsModalState.nodeId}
          position={nodeDetailsTarget?.position ?? null}
          initialParams={(nodeDetailsTarget?.data.params as Record<string, number> | undefined) ?? {}}
          transformId={nodeDetailsModalState.transformId}
          open
          onClose={closeModal}
          // Apply changes the canvas and the running graph only; Save persists.
          onSubmitParams={(nodeId, params) => {
            beginStep();
            applyNodeParams({
              nodes,
              nodeId,
              params,
              definitions,
              setNodes,
              updateRunningParams: (id, ordered) => workletController.updateParams(id, ordered),
              compileNow,
            });
          }}
        />
      )}
      <CompileOutputModal />
    </div>
  );
}

export function CanvasPanel() {
  const graphId = useActiveGraphId();
  const graph = useGraphStore((s) =>
    graphId != null ? s.graphs.get(graphId) : undefined
  );
  return (
    <ReactFlowProvider>
      <CanvasInner graphId={graphId} graph={graph} />
    </ReactFlowProvider>
  );
}

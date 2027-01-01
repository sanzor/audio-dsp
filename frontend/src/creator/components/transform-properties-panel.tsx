import { useEffect, useState } from "react";
import { useCreatorStore } from "@/creator/state/CreatorStore";
import { compositeAutosaver } from "@/creator/state/compositeAutosave";
import { useCreatorPlaybackStore } from "@/creator/state/CreatorPlaybackStore";
import { primitiveParamKey, seedParamValues, sortedByParamOrder } from "@/creator/domain/primitiveParams";
import type { TransformPort } from "@/shared/domain/Transform/TransformPort";
import type { TransformParam } from "@/shared/domain/Transform/TransformParam";
import { useSelectedTransformDefinition } from "@/creator/api/transform-drafts/queries";
import { useGetTransformDraft, useTransformAccess } from "@/creator/api/transform-drafts/queries";
import { PRIMITIVE_TRANSFORM_TEMPLATE_PORTS } from "./primitive-transform-template";
import { PRIMITIVE_PLAYBACK_NODE_ID } from "../playback/creatorTransformPlayback";

// Prop-driven (no store reads of its own) so it can be reused by any
// consumer with its own notion of "current value" / "what happens on edit" — the right-sidebar TransformPropertiesPanel below (bound
// to useCreatorStore.selectedTransformId's single-transform playback) and the
// composite canvas's per-node bottom-panel Details tab (bound to a specific
// node_id within a composite playback graph — see composite-canvas.tsx and
// agents/decisions/0005-composite-node-inspector.md) both wrap it.
export interface ParamRowProps {
  param: TransformParam;
  value: number;
  onChange: (value: number) => void;
}

// Uses only min_value/max_value/default_value, which already exist on
// TransformParam; a future unit/step/curve enrichment would slot into this
// same row (e.g. step={param.step ?? 1}, a unit-suffix label) without
// restructuring anything else here.
export function ParamRow({ param, value, onChange }: ParamRowProps) {
  const min = param.min_value ?? 0;
  const max = param.max_value ?? Math.max(param.default_value * 2, 1);

  return (
    <div
      className="flex flex-col gap-1 px-2 py-1.5 rounded text-xs"
      style={{ backgroundColor: "var(--bg-dark)", border: "1px solid rgba(255,255,255,0.05)" }}
    >
      <div className="flex items-center justify-between">
        <span style={{ color: "var(--text-muted)" }}>{param.name}</span>
        <span className="font-mono" style={{ color: "var(--text-main)" }}>
          {value.toFixed(3)}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={(max - min) / 200 || 0.01}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full"
      />
    </div>
  );
}


export interface PortsListProps {
  direction: "input" | "output";
  ports: TransformPort[];
  sourceLabel?: string;
}

export function PortsList({ direction, ports, sourceLabel = "from source" }: PortsListProps) {
  const label = direction === "input" ? "INPUTS" : "OUTPUTS";
  const color = direction === "input" ? "#adc6ff" : "#4ae176";

  return (
    <section>
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-[9px] font-mono" style={{ color: "var(--text-muted)" }}>
          {label}
        </h3>
        <span className="text-[9px] font-mono" style={{ color: "var(--text-muted)", opacity: 0.6 }}>
          {sourceLabel}
        </span>
      </div>

      <div className="flex flex-col gap-1">
        {ports.length === 0 && (
          <span className="text-[10px]" style={{ color: "var(--text-muted)", opacity: 0.5 }}>
            No {direction}s
          </span>
        )}
        {ports.map((port) => (
          <div
            key={port.port_id}
            className="flex items-center gap-2 px-2 py-1 rounded"
            style={{ backgroundColor: "var(--bg-dark)", border: "1px solid rgba(255,255,255,0.05)" }}
          >
            <div className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ backgroundColor: color }} />
            <span className="flex-1 text-xs" style={{ color: "var(--text-main)", minWidth: 0 }}>
              {port.name}
            </span>
            {port.kind === "sidechain" && (
              <span
                className="text-[8px] font-mono px-1 rounded"
                style={{ color: "#ffb786", border: "1px solid rgba(255,183,134,0.4)" }}
                title="Sidechain — control/detector signal, silent when unwired"
              >
                sidechain
              </span>
            )}
            {port.cardinality === "many" && (
              <span
                className="text-[8px] font-mono px-1 rounded"
                style={{ color: "#adc6ff", border: "1px solid rgba(173,198,255,0.4)" }}
                title="Many — multiple edges sum into this port"
              >
                many
              </span>
            )}
            <span className="text-[9px] font-mono" style={{ color: "var(--text-muted)" }}>
              {port.direction}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

// Name/description are optional fields on Save (folded into
// `PUT /draft_transforms/{id}/save`, see
// agents/decisions/0012-draft-name-description-editable.md — this
// supersedes that decision's original standalone PATCH endpoint). Editing
// here only updates CreatorStore's `editingTransformMetadata` buffer
// (mirroring `editingTransformSource`) — there is no direct network call
// from this component. The sibling code-editor.tsx's (or
// composite-canvas.tsx's) "Save Draft" button reads this same buffer and
// includes `name`/`description` in its Save payload only when
// `isMetadataDirty` is true, so an edit here persists on the next Save
// rather than independently on blur. `key={selectedId}` at the call site
// (below) still remounts this on selection change as a
// belt-and-suspenders reset, even though the store buffer is also reset on
// select/create (see CreatorStore's applyTransformAction).
interface MetadataEditorProps {
  transformId: number;
  initialName: string;
  initialDescription: string;
}

function MetadataEditor({ transformId, initialName, initialDescription }: MetadataEditorProps) {
  const editing = useCreatorStore((s) => s.editingTransformMetadata);
  const beginEditingTransformMetadata = useCreatorStore((s) => s.beginEditingTransformMetadata);
  const updateEditingTransformMetadata = useCreatorStore((s) => s.updateEditingTransformMetadata);
  const [error, setError] = useState<string | null>(null);

  const editingForSelected = editing?.transformId === transformId ? editing : null;
  useEffect(() => {
    if (editingForSelected != null) return;
    beginEditingTransformMetadata(
      transformId,
      initialName,
      initialDescription,
      compositeAutosaver.unsaved(transformId) ?? undefined
    );
  }, [transformId, initialName, initialDescription, editingForSelected, beginEditingTransformMetadata]);

  const name = editingForSelected?.name ?? initialName;
  const description = editingForSelected?.description ?? initialDescription;

  // Client-side-only validation ahead of Save's server-side rejection — no
  // network call happens here anymore, this just surfaces the error inline
  // as early as possible (on blur/Enter) rather than waiting for Save to
  // fail.
  function commit(nextName: string) {
    setError(nextName.trim().length === 0 ? "Name cannot be empty" : null);
  }

  return (
    <>
      <div className="flex flex-col gap-1">
        <label className="text-[10px]" style={{ color: "var(--text-muted)" }}>
          Name
        </label>
        <input
          type="text"
          className="w-full rounded px-2 py-1.5 text-xs"
          style={{
            backgroundColor: "var(--bg-dark)",
            border: "1px solid rgba(255,255,255,0.08)",
            color: "var(--text-main)",
          }}
          value={name}
          onChange={(e) => updateEditingTransformMetadata({ name: e.target.value })}
          onBlur={() => commit(name)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.currentTarget.blur();
            }
          }}
        />
        {error != null && (
          <span className="text-[9px]" style={{ color: "#ff8a8a" }}>
            {error}
          </span>
        )}
      </div>
      <div className="flex flex-col gap-1">
        <label className="text-[10px]" style={{ color: "var(--text-muted)" }}>
          Description
        </label>
        <textarea
          className="w-full rounded px-2 py-1.5 text-xs min-h-14"
          style={{
            backgroundColor: "var(--bg-dark)",
            border: "1px solid rgba(255,255,255,0.08)",
            color: "var(--text-main)",
          }}
          value={description}
          onChange={(e) => updateEditingTransformMetadata({ description: e.target.value })}
          onBlur={() => commit(name)}
        />
      </div>
    </>
  );
}

function ReadOnlyMetadata({ name, description }: { name: string; description: string }) {
  return (
    <>
      <div className="flex flex-col gap-1">
        <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>
          Name
        </span>
        <span className="text-xs" style={{ color: "var(--text-main)" }}>
          {name}
        </span>
      </div>
      <div className="flex flex-col gap-1">
        <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>
          Description
        </span>
        <span className="text-xs whitespace-pre-wrap" style={{ color: "var(--text-main)" }}>
          {description || "None"}
        </span>
      </div>
    </>
  );
}

export function TransformPropertiesPanel() {
  const selectedId = useCreatorStore((s) => s.selectedTransformId);
  const { data: definition } = useSelectedTransformDefinition(selectedId);
  const { data: draftDefinition } = useGetTransformDraft(selectedId);
  const playbackStatus = useCreatorPlaybackStore((s) => s.status);
  const playbackTransformId = useCreatorPlaybackStore((s) => s.playbackTransformId);
  const paramOverrides = useCreatorPlaybackStore((s) => s.paramOverrides);
  const setParam = useCreatorPlaybackStore((s) => s.setParam);
  const canEdit = useTransformAccess(selectedId) === "owner";

  if (selectedId == null) {
    return (
      <aside
        className="flex flex-col w-80 flex-shrink-0 items-center justify-center"
        style={{ backgroundColor: "var(--bg-darker)", borderLeft: "1px solid rgba(255,255,255,0.06)" }}
      >
        <span className="text-xs" style={{ color: "var(--text-muted)" }}>
          No transform selected
        </span>
      </aside>
    );
  }

  // A newly-created primitive has no saved source or compiler metadata yet,
  // but its editor is initialized from the shared passthrough template. Show
  // that template's shape until Save produces the authoritative metadata.
  const usingStarterTemplate = definition?.kind === "primitive" && !definition.source_code && definition.ports.length === 0;
  const ports = usingStarterTemplate ? PRIMITIVE_TRANSFORM_TEMPLATE_PORTS : definition?.ports ?? [];
  const inputs = ports.filter((port) => port.direction === "input");
  const outputs = ports.filter((port) => port.direction === "output");

  // Sorted by param_order — this index must match the wasm side's
  // positional param index, which is keyed by declaration order, not param_id.
  const sortedParams = sortedByParamOrder(definition?.params ?? []);
  const paramKey = primitiveParamKey(selectedId, sortedParams);
  const values = seedParamValues(sortedParams, paramOverrides[paramKey]);
  const isLive = playbackStatus === "playing" && playbackTransformId === selectedId;

  return (
    <aside
      className="flex flex-col w-80 flex-shrink-0 overflow-hidden"
      style={{
        backgroundColor: "var(--bg-darker)",
        borderLeft: "1px solid rgba(255,255,255,0.06)",
      }}
    >
      <div
        className="px-4 py-3"
        style={{ borderBottom: "1px solid rgba(255,255,255,0.06)" }}
      >
        <span className="text-[10px] font-mono font-bold" style={{ color: "var(--text-main)" }}>
          PROPERTIES
        </span>
        <p className="mt-1 text-[10px]" style={{ color: "var(--text-muted)", opacity: 0.7 }}>
          Ports & params are generated from transform source.{canEdit ? " Name and description are editable." : ""} Params can be
          set any time and are not saved.
        </p>
      </div>

      <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-5">
        <section className="flex flex-col gap-3">
          <h3 className="text-[9px] font-mono pb-1" style={{ color: "var(--text-muted)", borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
            METADATA
          </h3>
          {draftDefinition != null && !canEdit ? (
            <ReadOnlyMetadata
              name={draftDefinition.name ?? ""}
              description={draftDefinition.description ?? ""}
            />
          ) : draftDefinition != null ? (
            <MetadataEditor
              key={selectedId}
              transformId={selectedId}
              initialName={draftDefinition.name ?? ""}
              initialDescription={draftDefinition.description ?? ""}
            />
          ) : (
            <span className="text-[10px]" style={{ color: "var(--text-muted)", opacity: 0.6 }}>
              Loading…
            </span>
          )}
        </section>

        <PortsList direction="input" ports={inputs} sourceLabel={usingStarterTemplate ? "starter template" : undefined} />
        <PortsList direction="output" ports={outputs} sourceLabel={usingStarterTemplate ? "starter template" : undefined} />

        {sortedParams.length > 0 && (
          <section>
            <div className="flex items-center justify-between mb-2 pb-1" style={{ borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
              <h3 className="text-[9px] font-mono" style={{ color: "var(--text-muted)" }}>
                PARAMS
              </h3>
              {!isLive && (
                <span className="text-[9px] font-mono" style={{ color: "var(--text-muted)", opacity: 0.6 }}>
                  applied on Play
                </span>
              )}
            </div>
            <div className="flex flex-col gap-1">
              {sortedParams.map((param, index) => (
                <ParamRow
                  key={param.param_id}
                  param={param}
                  value={values[index]}
                  onChange={(value) =>
                    setParam({
                      transformId: selectedId,
                      nodeId: PRIMITIVE_PLAYBACK_NODE_ID,
                      paramKey,
                      values,
                      index,
                      value,
                    })
                  }
                />
              ))}
            </div>
          </section>
        )}
      </div>
    </aside>
  );
}

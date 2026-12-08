import { useEffect } from "react";
import { Handle, Position, useUpdateNodeInternals, type NodeProps } from "reactflow";
import { useTransformStore } from "@/shared/catalog/TransformStore";
import { inHandleId, outHandleId } from "@/editor/audio/pipeline/portHandles";

// Editor transform node: one target Handle per input port (`in-<port_id>`,
// ordered by port_order, labelled with the port name) and one source Handle
// per output port (`out-<port_id>`). Sidechain inputs are drawn differently
// from program inputs. This deliberately mirrors the idea of the creator
// composite canvas node rather than importing it: the editor and creator
// surfaces don't share components.

export interface TransformNodeData {
  label: string;
  nodeId: number;
  transformId: number | null;
}

const ROW_HEIGHT = 22;
const HEADER_HEIGHT = 30;
const PROGRAM_COLOR = "#adc6ff";
const SIDECHAIN_COLOR = "#f59e0b";
const OUTPUT_COLOR = "#4ae176";

const handleBase = { width: 10, height: 10, border: "2px solid #1e1e1e" } as const;

export function TransformNode({ id, data, selected }: NodeProps<TransformNodeData>) {
  const definition = useTransformStore((s) => (data.transformId != null ? s.definitions.get(data.transformId) : undefined));

  const inputs = (definition?.ports.filter((p) => p.direction === "input") ?? [])
    .slice()
    .sort((a, b) => a.port_order - b.port_order);
  const outputs = (definition?.ports.filter((p) => p.direction === "output") ?? [])
    .slice()
    .sort((a, b) => a.port_order - b.port_order);
  const rows = Math.max(inputs.length, outputs.length, 1);

  // Handles only exist once the definition resolves (it is fetched/hydrated
  // asynchronously), so reactflow's handle-bounds cache for this node starts
  // out empty. It doesn't notice handles added on a later render; without an
  // explicit updateNodeInternals() edges naming them fail to attach. Keyed on
  // the ports themselves, not just their count, so a same-count change
  // (e.g. a republish renaming a port) re-measures too.
  const updateNodeInternals = useUpdateNodeInternals();
  const portKey = definition?.ports.map((p) => `${p.direction}:${p.port_id}:${p.kind}`).join(",") ?? "";
  useEffect(() => {
    updateNodeInternals(id);
  }, [id, portKey, updateNodeInternals]);

  const rowTop = (index: number) => HEADER_HEIGHT + index * ROW_HEIGHT + ROW_HEIGHT / 2;

  return (
    <div
      style={{
        width: 200,
        height: HEADER_HEIGHT + rows * ROW_HEIGHT + 8,
        position: "relative",
        backgroundColor: "#1e1e1e",
        border: `2px solid ${selected ? PROGRAM_COLOR : "rgba(255,255,255,0.18)"}`,
        borderRadius: 8,
        color: "var(--text-main)",
        fontFamily: "JetBrains Mono, monospace",
        userSelect: "none",
      }}
    >
      <div
        className="truncate"
        style={{
          height: HEADER_HEIGHT,
          padding: "0 12px",
          display: "flex",
          alignItems: "center",
          fontSize: 11,
          fontWeight: 700,
          borderBottom: "1px solid rgba(255,255,255,0.08)",
        }}
      >
        {data.label}
      </div>

      {definition == null ? (
        // Unnamed fallback handles until the definition resolves.
        <>
          <Handle type="target" position={Position.Left} style={{ ...handleBase, background: PROGRAM_COLOR, top: rowTop(0) }} />
          <Handle type="source" position={Position.Right} style={{ ...handleBase, background: OUTPUT_COLOR, top: rowTop(0) }} />
        </>
      ) : (
        <>
          {inputs.map((port, index) => {
            const color = port.kind === "sidechain" ? SIDECHAIN_COLOR : PROGRAM_COLOR;
            return (
              <div key={`in-${port.port_id}`}>
                <Handle
                  type="target"
                  position={Position.Left}
                  id={inHandleId(port.port_id)}
                  title={`${port.name} (${port.kind})`}
                  style={{
                    ...handleBase,
                    top: rowTop(index),
                    // Sidechain = diamond, program = circle.
                    borderRadius: port.kind === "sidechain" ? 2 : "50%",
                    transform: port.kind === "sidechain" ? "translate(-50%, -50%) rotate(45deg)" : undefined,
                    background: color,
                  }}
                />
                <span
                  style={{
                    position: "absolute",
                    left: 14,
                    top: rowTop(index) - 7,
                    fontSize: 10,
                    lineHeight: "14px",
                    color,
                    fontStyle: port.kind === "sidechain" ? "italic" : "normal",
                  }}
                >
                  {port.name}
                </span>
              </div>
            );
          })}
          {outputs.map((port, index) => (
            <div key={`out-${port.port_id}`}>
              <Handle
                type="source"
                position={Position.Right}
                id={outHandleId(port.port_id)}
                title={port.name}
                style={{ ...handleBase, top: rowTop(index), background: OUTPUT_COLOR }}
              />
              <span
                style={{
                  position: "absolute",
                  right: 14,
                  top: rowTop(index) - 7,
                  fontSize: 10,
                  lineHeight: "14px",
                  color: OUTPUT_COLOR,
                }}
              >
                {port.name}
              </span>
            </div>
          ))}
        </>
      )}
    </div>
  );
}

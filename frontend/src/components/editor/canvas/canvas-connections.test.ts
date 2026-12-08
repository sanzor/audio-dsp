import { describe, it, expect } from "vitest";
import type { Edge, Node } from "reactflow";
import type { TransformDefinition } from "@/shared/domain/Transform/TransformDefinition";
import { hasUnresolvedEdgePorts, isConnectionAllowed, resolveLegacyEdgePorts } from "./canvas-connections";

const compressor: TransformDefinition = {
  transform_id: 20,
  name: "Compressor",
  kind: "primitive",
  ports: [
    { port_id: 202, name: "key", direction: "input", port_order: 1, kind: "sidechain", cardinality: "single" },
    { port_id: 201, name: "in", direction: "input", port_order: 0, kind: "program", cardinality: "single" },
    { port_id: 203, name: "out", direction: "output", port_order: 0, kind: "program", cardinality: "single" },
  ],
  params: [],
};
const definitions = new Map([[20, compressor]]);

const n = (id: string, nodeType: string, transformId: number | null = null): Node => ({
  id, position: { x: 0, y: 0 }, data: { nodeType, transformId },
});
const nodes = [n("1", "source"), n("2", "default", 20), n("3", "default", 20), n("4", "sink")];

const e = (id: string, source: string, target: string, sourceHandle?: string, targetHandle?: string): Edge => ({
  id, source, target, sourceHandle, targetHandle,
});

describe("resolveLegacyEdgePorts", () => {
  it("attaches a legacy edge to the first program input and the output port, once", () => {
    const legacy = [e("a", "2", "3")];
    const resolved = resolveLegacyEdgePorts(nodes, legacy, definitions);
    expect(resolved[0]).toMatchObject({ sourceHandle: "out-203", targetHandle: "in-201" });
    expect(resolveLegacyEdgePorts(nodes, resolved, definitions)).toBe(resolved);
  });

  it("leaves edges that already name a port alone, and waits for missing definitions", () => {
    const named = [e("a", "2", "3", "out-203", "in-202")];
    expect(resolveLegacyEdgePorts(nodes, named, definitions)).toBe(named);

    const legacy = [e("b", "2", "3")];
    expect(resolveLegacyEdgePorts(nodes, legacy, new Map())).toBe(legacy);
    expect(hasUnresolvedEdgePorts(nodes, legacy)).toBe(true);
  });

  it("only needs a port on the transform side of Source/Sink edges", () => {
    const resolved = resolveLegacyEdgePorts(nodes, [e("a", "1", "2"), e("b", "3", "4")], definitions);
    expect(resolved[0]).toMatchObject({ targetHandle: "in-201" });
    expect(resolved[0].sourceHandle).toBeUndefined();
    expect(resolved[1]).toMatchObject({ sourceHandle: "out-203" });
    expect(hasUnresolvedEdgePorts(nodes, resolved)).toBe(false);
  });
});

describe("isConnectionAllowed", () => {
  it("rejects self-loops and missing endpoints", () => {
    expect(isConnectionAllowed(nodes, [], definitions, { source: "2", target: "2", sourceHandle: "out-203", targetHandle: "in-201" })).toBe(false);
    expect(isConnectionAllowed(nodes, [], definitions, { source: null, target: "2", sourceHandle: null, targetHandle: null })).toBe(false);
  });

  it("judges duplicates by handle: the same pair of nodes may connect through different ports", () => {
    const existing = [e("a", "2", "3", "out-203", "in-201")];
    expect(isConnectionAllowed(nodes, existing, definitions, { source: "2", target: "3", sourceHandle: "out-203", targetHandle: "in-201" })).toBe(false);
    expect(isConnectionAllowed(nodes, existing, definitions, { source: "2", target: "3", sourceHandle: "out-203", targetHandle: "in-202" })).toBe(true);
  });

  it("lets a single-cardinality port accept only one incoming edge", () => {
    const existing = [e("a", "1", "3", undefined, "in-201")]; // Source already feeds 3.in
    expect(isConnectionAllowed(nodes, existing, definitions, { source: "2", target: "3", sourceHandle: "out-203", targetHandle: "in-201" })).toBe(false);
    expect(isConnectionAllowed(nodes, existing, definitions, { source: "2", target: "3", sourceHandle: "out-203", targetHandle: "in-202" })).toBe(true);
  });

  it("allows many incoming edges on a many-cardinality port", () => {
    const manyDef: TransformDefinition = {
      ...compressor,
      ports: compressor.ports.map((p) => (p.port_id === 201 ? { ...p, cardinality: "many" as const } : p)),
    };
    const existing = [e("a", "1", "3", undefined, "in-201")];
    expect(isConnectionAllowed(nodes, existing, new Map([[20, manyDef]]), { source: "2", target: "3", sourceHandle: "out-203", targetHandle: "in-201" })).toBe(true);
  });
});

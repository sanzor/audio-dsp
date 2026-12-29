import type { TransformDefinitions } from "@/shared/worklet/GraphCompiler";
import type { CompiledGraph } from "@/shared/worklet/compiledGraph";
import type { ActiveEdge, ActiveGraph, ActiveNode, ActiveRawInputEdge } from "@/shared/domain/ActiveGraph";
import type { TransformDefinition } from "@/shared/domain/Transform/TransformDefinition";
import { isComposite, transformDependencies } from "./compositeDependencies";

// A composite has no WASM: before compiling, each composite node is replaced by
// the primitive leaves of its graph (recursively), wired by port name. Leaves
// run with their definition defaults; composites carry no params yet.

// Expanded leaves get ids far below the canvas's temporary ids (-1, -2, ...)
// and DB ids (positive), so they never collide with an editor node.
export const FIRST_EXPANDED_NODE_ID = -1_000_000_000;

// What the compiler can't infer from the flat graph about audibility.
export interface Expansion {
  // Expanded leaf node id -> the composite node it came from.
  instanceOfLeaf: Map<number, number>;
  // Leaves wired to one of their composite's Output nodes.
  outputLeaves: Set<number>;
  // Editor primitives whose only consumers were leaves that got dropped.
  silencedNodes: Set<number>;
}

export type ExpandResult =
  | { ok: true; graph: ActiveGraph; expansion: Expansion }
  | { ok: false; reason: "missing_definitions" | "invalid_graph"; detail: string };

interface PortRef {
  leaf: number; // index into Fragment.leaves
  portId: number;
}

interface FragmentEdge {
  from: PortRef;
  to: PortRef;
}

// A transform as primitive leaves plus where its own named ports lead.
interface Fragment {
  leaves: number[]; // transform ids
  edges: FragmentEdge[];
  inputs: Map<string, PortRef[]>;
  outputs: Map<string, PortRef[]>;
}

class InvalidComposite extends Error {}

function portsByName(definition: TransformDefinition, direction: "input" | "output") {
  return new Map(definition.ports.filter((p) => p.direction === direction).map((p) => [p.name, p]));
}

function primitiveFragment(definition: TransformDefinition): Fragment {
  const refs = (direction: "input" | "output") =>
    new Map([...portsByName(definition, direction)].map(([name, p]) => [name, [{ leaf: 0, portId: p.port_id }]]));
  return { leaves: [definition.transform_id], edges: [], inputs: refs("input"), outputs: refs("output") };
}

// Keeps only the leaves on an Input -> ... -> Output path, ordered outwards from
// the inputs so that the compiler's feedback (back) edge is the returning one.
function prune({ leaves, edges, inputs, outputs }: Fragment): Fragment {
  const walk = (start: PortRef[], next: (leaf: number) => number[]) => {
    const reached = new Set(start.map((r) => r.leaf));
    // A Set iterates over entries added during the loop: a breadth-first walk.
    for (const leaf of reached) for (const n of next(leaf)) reached.add(n);
    return reached;
  };
  const fromInput = walk([...inputs.values()].flat(), (leaf) =>
    edges.filter((e) => e.from.leaf === leaf).map((e) => e.to.leaf));
  const toOutput = walk([...outputs.values()].flat(), (leaf) =>
    edges.filter((e) => e.to.leaf === leaf).map((e) => e.from.leaf));

  const kept = [...fromInput].filter((leaf) => toOutput.has(leaf));
  const index = new Map(kept.map((leaf, i) => [leaf, i]));
  const remap = (refs: PortRef[]) =>
    refs.flatMap((r) => (index.has(r.leaf) ? [{ leaf: index.get(r.leaf)!, portId: r.portId }] : []));
  const remapPorts = (ports: Map<string, PortRef[]>) =>
    new Map([...ports].map(([name, refs]) => [name, remap(refs)]));

  return {
    leaves: kept.map((leaf) => leaves[leaf]),
    edges: edges.flatMap((e) =>
      index.has(e.from.leaf) && index.has(e.to.leaf)
        ? [{ from: remap([e.from])[0], to: remap([e.to])[0] }]
        : []),
    inputs: remapPorts(inputs),
    outputs: remapPorts(outputs),
  };
}

// `path` holds the composites currently being expanded, outermost first.
function fragmentOf(transformId: number, definitions: TransformDefinitions, path: number[]): Fragment {
  const definition = definitions.get(transformId)!;
  if (!isComposite(definition)) return primitiveFragment(definition);

  const nameOf = (id: number) => definitions.get(id)?.name ?? `Transform ${id}`;
  if (path.includes(transformId)) {
    const cycle = [...path.slice(path.indexOf(transformId)), transformId].map(nameOf).join(" -> ");
    throw new InvalidComposite(`Composite "${definition.name}" contains itself (${cycle}).`);
  }
  const graph = definition.graph_definition;
  if (!graph) throw new InvalidComposite(`Composite "${definition.name}" has no graph.`);

  const fragment: Fragment = { leaves: [], edges: [], inputs: new Map(), outputs: new Map() };
  const children = new Map<number, { definition: TransformDefinition; fragment: Fragment }>();
  const inputNames = new Map<number, string>();
  const outputNames = new Map<number, string>();

  for (const node of graph.nodes) {
    if ("transform_id" in node) {
      const child = fragmentOf(node.transform_id, definitions, [...path, transformId]);
      const offset = fragment.leaves.length;
      const shift = (r: PortRef) => ({ leaf: r.leaf + offset, portId: r.portId });
      const shiftPorts = (ports: Map<string, PortRef[]>) =>
        new Map([...ports].map(([name, refs]) => [name, refs.map(shift)]));
      fragment.leaves.push(...child.leaves);
      fragment.edges.push(...child.edges.map((e) => ({ from: shift(e.from), to: shift(e.to) })));
      children.set(node.node_id, {
        definition: definitions.get(node.transform_id)!,
        fragment: { ...child, inputs: shiftPorts(child.inputs), outputs: shiftPorts(child.outputs) },
      });
    } else {
      const names = node.node_kind === "input" ? inputNames : outputNames;
      names.set(node.node_id, node.name);
    }
  }

  const childPorts = (nodeId: number, direction: "input" | "output", portName: string): PortRef[] => {
    const child = children.get(nodeId);
    if (!child || !portsByName(child.definition, direction).has(portName)) {
      const what = child ? `"${child.definition.name}" has no ${direction} "${portName}"` : `unknown node ${nodeId}`;
      throw new InvalidComposite(`Composite "${definition.name}" is out of date: ${what}. Republish it.`);
    }
    return (direction === "input" ? child.fragment.inputs : child.fragment.outputs).get(portName) ?? [];
  };

  for (const edge of graph.edges) {
    const inputName = inputNames.get(edge.from_node_id);
    const outputName = outputNames.get(edge.to_node_id);
    if (inputName != null && outputName != null) {
      throw new InvalidComposite(
        `Composite "${definition.name}" wires input "${inputName}" straight to output "${outputName}", which the editor can't run yet.`,
      );
    }
    if (inputName != null) {
      const targets = childPorts(edge.to_node_id, "input", edge.to_port);
      fragment.inputs.set(inputName, [...(fragment.inputs.get(inputName) ?? []), ...targets]);
    } else if (outputName != null) {
      const sources = childPorts(edge.from_node_id, "output", edge.from_port);
      fragment.outputs.set(outputName, [...(fragment.outputs.get(outputName) ?? []), ...sources]);
    } else {
      const targets = childPorts(edge.to_node_id, "input", edge.to_port);
      for (const from of childPorts(edge.from_node_id, "output", edge.from_port)) {
        for (const to of targets) fragment.edges.push({ from, to });
      }
    }
  }

  return prune(fragment);
}

interface Endpoint {
  nodeId: number;
  portId: number;
}

function flatten(graph: ActiveGraph, definitions: TransformDefinitions): { graph: ActiveGraph; expansion: Expansion } {
  const nodes = new Map<number, ActiveNode>();
  const expansion: Expansion = { instanceOfLeaf: new Map(), outputLeaves: new Set(), silencedNodes: new Set() };
  const instances = new Map<number, { definition: TransformDefinition; fragment: Fragment; ids: number[] }>();
  let nextNodeId = FIRST_EXPANDED_NODE_ID;

  for (const [nodeId, node] of graph.nodes) {
    const definition = definitions.get(node.transformId)!;
    if (!isComposite(definition)) {
      nodes.set(nodeId, node);
      continue;
    }

    const fragment = fragmentOf(node.transformId, definitions, []);
    const ids = fragment.leaves.map((transformId) => {
      const id = nextNodeId--;
      nodes.set(id, { ...node, id, transformId, params: {} });
      expansion.instanceOfLeaf.set(id, nodeId);
      return id;
    });
    for (const ref of [...fragment.outputs.values()].flat()) expansion.outputLeaves.add(ids[ref.leaf]);
    instances.set(nodeId, { definition, fragment, ids });

    // A composite's program inputs fail closed like a primitive's.
    const programs = definition.ports.filter((p) => p.direction === "input" && p.kind === "program");
    for (const port of programs) {
      const wired = [...graph.edges.values(), ...(graph.rawInputEdges ?? [])]
        .some((e) => e.toNodeId === nodeId && e.toPortId === port.port_id);
      if (!wired) {
        const which = programs.length === 1 ? "main input" : `input "${port.name}"`;
        throw new InvalidComposite(`${definition.name}: ${which} not connected.`);
      }
    }
  }

  const edges = new Map<number, ActiveEdge>();
  for (const [ref, ids] of [...instances.values()].flatMap((i) => i.fragment.edges.map((e) => [e, i.ids] as const))) {
    const id = edges.size + 1;
    edges.set(id, {
      id,
      fromNodeId: ids[ref.from.leaf],
      fromPortId: ref.from.portId,
      toNodeId: ids[ref.to.leaf],
      toPortId: ref.to.portId,
    });
  }

  // The expanded ports an editor edge end stands for.
  const endpoints = (nodeId: number, portId: number, direction: "input" | "output"): Endpoint[] => {
    const instance = instances.get(nodeId);
    if (!instance) return [{ nodeId, portId }];
    const { definition, fragment, ids } = instance;
    const port = definition.ports.find((p) => p.direction === direction && p.port_id === portId);
    if (!port) throw new InvalidComposite(`${definition.name}: ${direction} connection targets an unknown port.`);
    const refs = (direction === "input" ? fragment.inputs : fragment.outputs).get(port.name) ?? [];
    return refs.map((r) => ({ nodeId: ids[r.leaf], portId: r.portId }));
  };

  const feeding = new Set<number>();
  const feedsDropped = new Set<number>();
  for (const edge of graph.edges.values()) {
    const sources = endpoints(edge.fromNodeId, edge.fromPortId, "output");
    const targets = endpoints(edge.toNodeId, edge.toPortId, "input");
    if (!instances.has(edge.fromNodeId)) (targets.length > 0 ? feeding : feedsDropped).add(edge.fromNodeId);
    for (const from of sources) {
      for (const to of targets) {
        const id = edges.size + 1;
        edges.set(id, { id, fromNodeId: from.nodeId, fromPortId: from.portId, toNodeId: to.nodeId, toPortId: to.portId });
      }
    }
  }
  for (const nodeId of feedsDropped) if (!feeding.has(nodeId)) expansion.silencedNodes.add(nodeId);

  const rawInputEdges: ActiveRawInputEdge[] = (graph.rawInputEdges ?? [])
    .flatMap((raw) => endpoints(raw.toNodeId, raw.toPortId, "input"))
    .map(({ nodeId, portId }, i) => ({ id: i + 1, toNodeId: nodeId, toPortId: portId }));

  return { graph: { ...graph, nodes, edges, rawInputEdges }, expansion };
}

export function expandComposites(graph: ActiveGraph, definitions: TransformDefinitions): ExpandResult {
  const unchanged: ExpandResult = {
    ok: true,
    graph,
    expansion: { instanceOfLeaf: new Map(), outputLeaves: new Set(), silencedNodes: new Set() },
  };
  const rootIds = [...graph.nodes.values()].map((n) => n.transformId);
  const { missingDefinitionIds } = transformDependencies(rootIds, definitions);
  if (missingDefinitionIds.length > 0) {
    return {
      ok: false,
      reason: "missing_definitions",
      detail: `Transform definitions not loaded yet: ${missingDefinitionIds.join(", ")}.`,
    };
  }
  if (!rootIds.some((id) => isComposite(definitions.get(id)!))) return unchanged;

  try {
    return { ok: true, ...flatten(graph, definitions) };
  } catch (error) {
    if (!(error instanceof InvalidComposite)) throw error;
    return { ok: false, reason: "invalid_graph", detail: error.message };
  }
}

// The compiler makes every node without a forward consumer audible. Inside a
// composite only its Output wiring decides: a composite is audible when nothing
// outside it consumes it, and then exactly its output leaves are heard.
export function applyCompositeAudibility(compiled: CompiledGraph, expansion: Expansion): CompiledGraph {
  const { instanceOfLeaf, outputLeaves, silencedNodes } = expansion;
  if (instanceOfLeaf.size === 0 && silencedNodes.size === 0) return compiled;

  const writerOfBuffer = new Map(
    compiled.executionOrder
      .filter((n) => n.outputBufferIndex !== -1)
      .map((n) => [n.outputBufferIndex, n.nodeId]),
  );
  const consumedOutside = new Set<number>();
  for (const node of compiled.executionOrder) {
    for (const source of node.inputs.flat()) {
      if (source.kind !== "buffer") continue;
      const instance = instanceOfLeaf.get(writerOfBuffer.get(source.bufferIndex)!);
      if (instance != null && instance !== instanceOfLeaf.get(node.nodeId)) consumedOutside.add(instance);
    }
  }

  return {
    ...compiled,
    executionOrder: compiled.executionOrder.map((node) => {
      const instance = instanceOfLeaf.get(node.nodeId);
      if (instance != null) {
        return { ...node, writesToOutput: outputLeaves.has(node.nodeId) && !consumedOutside.has(instance) };
      }
      return silencedNodes.has(node.nodeId) ? { ...node, writesToOutput: false } : node;
    }),
  };
}

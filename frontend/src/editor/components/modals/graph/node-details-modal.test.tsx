import { isValidElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NodeDetailsModal } from "./node-details-modal";

// There is no DOM here: the component is called as a function, with just enough
// of useState/useEffect to re-render it, and its element tree is searched.
const hooks = vi.hoisted(() => ({
  slots: [] as unknown[],
  index: 0,
  effects: [] as Array<() => void>,
  dirty: false,
}));

vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const i = hooks.index++;
    if (i >= hooks.slots.length) hooks.slots[i] = initial;
    const set = (next: unknown) => {
      hooks.slots[i] = typeof next === "function" ? next(hooks.slots[i]) : next;
      hooks.dirty = true;
    };
    return [hooks.slots[i], set];
  },
  useEffect: (effect: () => void, deps: unknown[]) => {
    const i = hooks.index++;
    const previous = hooks.slots[i] as unknown[] | undefined;
    if (previous && deps.every((dep, d) => Object.is(dep, previous[d]))) return;
    hooks.slots[i] = deps;
    hooks.effects.push(effect);
  },
}));

const store = vi.hoisted(() => ({ summaries: new Map(), definitions: new Map() }));
vi.mock("@/shared/catalog/TransformStore", () => ({
  useTransformStore: (select: (s: typeof store) => unknown) => select(store),
}));
vi.mock("@/shared/catalog/queries", () => ({ useGetTransformDefinition: () => {} }));

const definition = (gain = 1) => ({
  name: "Gain",
  ports: [],
  params: [
    { name: "mix", param_order: 1, default_value: 0.5 },
    { name: "gain", param_order: 0, default_value: gain },
  ],
});

type Props = { id?: string; value?: string; children?: ReactNode; onClick?: () => void; onChange?: (e: unknown) => void };

function all(node: ReactNode): Props[] {
  if (Array.isArray(node)) return node.flatMap(all);
  if (!isValidElement<Props>(node)) return [];
  return [node.props, ...all(node.props.children)];
}

let params: Record<string, number>;
const submit = vi.fn();
let tree: ReactNode;

function render() {
  do {
    hooks.index = 0;
    hooks.dirty = false;
    tree = NodeDetailsModal({
      nodeId: 1, initialParams: params, transformId: 7, open: true,
      onClose: () => {}, onSubmitParams: submit,
    });
    hooks.effects.splice(0).forEach((effect) => effect());
  } while (hooks.dirty);
}

const inputs = () => all(tree).filter((p) => p.id?.startsWith("param-value-"));
const values = () => inputs().map((p) => p.value);
const type = (index: number, value: string) => {
  inputs()[index].onChange!({ target: { value } });
  render();
};
const apply = () => {
  all(tree).find((p) => p.children === "Apply")!.onClick!();
  return submit.mock.lastCall![1];
};

beforeEach(() => {
  hooks.slots = [];
  store.definitions = new Map();
  params = {};
  submit.mockClear();
});

describe("NodeDetailsModal fields", () => {
  it("fills the defaults in param order when the definition arrives late", () => {
    render();
    store.definitions = new Map([[7, definition()]]);
    render();
    expect(values()).toEqual(["1", "0.5"]);
  });

  it("keeps a typed value when the definition arrives, and applies it", () => {
    params = { gain: 1, mix: 0.5 };
    render();
    type(0, "0");
    store.definitions = new Map([[7, definition()]]);
    render();
    expect(values()).toEqual(["0", "0.5"]);
    expect(apply()).toEqual({ gain: 0, mix: 0.5 });
  });

  it("keeps typed values across a refetch, and follows new values in untouched fields", () => {
    store.definitions = new Map([[7, definition()]]);
    render();
    type(1, "0.");
    store.definitions = new Map([[7, definition(2)]]);
    render();
    expect(values()).toEqual(["2", "0."]);
  });

  it("follows an undo in untouched fields only", () => {
    params = { gain: 2, mix: 0.8 };
    render();
    type(0, "3");
    params = { gain: 1, mix: 0.2 };
    render();
    expect(values()).toEqual(["3", "0.2"]);
    expect(apply()).toEqual({ gain: 3, mix: 0.2 });
  });

  it("keeps a typed value when the canvas re-renders with equal params", () => {
    params = { gain: 1 };
    render();
    type(0, "4");
    params = { ...params };
    render();
    expect(values()).toEqual(["4"]);
  });

  it("offers no nameless field while nothing is known about the params", () => {
    render();
    expect(values()).toEqual([]);
  });
});

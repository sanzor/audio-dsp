import type { TransformParam } from "@/shared/domain/Transform/TransformParam";

// The worklet takes a primitive's params positionally, in param_order.
export function sortedByParamOrder(params: TransformParam[]): TransformParam[] {
  return [...params].sort((a, b) => a.param_order - b.param_order);
}

/**
 * Identifies which transform and param layout a set of positional values
 * belongs to, so tweaked values are never applied to another transform or to
 * params that changed since (renamed, reordered, new default or range).
 */
export function primitiveParamKey(transformId: number, params: TransformParam[]): string {
  const layout = sortedByParamOrder(params).map((p) => [p.name, p.default_value, p.min_value, p.max_value]);
  return `${transformId}:${JSON.stringify(layout)}`;
}

/** Same, for one leaf node of a composite (session-only, never saved). */
export function compositeParamKey(
  compositeId: number,
  nodeId: number,
  leafTransformId: number,
  params: TransformParam[],
): string {
  return `composite:${compositeId}:${nodeId}:${primitiveParamKey(leafTransformId, params)}`;
}

/**
 * Positional values for a param layout: the ones set this session when there
 * are any, otherwise the defaults. Never sparse.
 */
export function seedParamValues(params: TransformParam[], current: number[] | undefined): number[] {
  return sortedByParamOrder(params).map((p, i) =>
    current != null && Number.isFinite(current[i]) ? current[i] : p.default_value,
  );
}

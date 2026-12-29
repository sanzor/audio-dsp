import type { TransformDefinitions } from "@/shared/worklet/GraphCompiler";
import type { TransformDefinition } from "@/shared/domain/Transform/TransformDefinition";

export function isComposite(definition: TransformDefinition): boolean {
  return definition.kind === "composite" || definition.graph_definition != null;
}

export interface TransformDependencies {
  // Referenced (directly or through composites) but not in the store yet.
  missingDefinitionIds: number[];
  // Known primitives: the only transforms that have a binary to fetch.
  primitiveIds: number[];
}

// Everything the given transforms need to run, following composites down to
// their leaves. A composite that contains itself is visited once.
export function transformDependencies(rootIds: number[], definitions: TransformDefinitions): TransformDependencies {
  const seen = new Set<number>();
  const missingDefinitionIds: number[] = [];
  const primitiveIds: number[] = [];
  const queue = [...rootIds];

  while (queue.length > 0) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);

    const definition = definitions.get(id);
    if (!definition) {
      missingDefinitionIds.push(id);
    } else if (!isComposite(definition)) {
      primitiveIds.push(id);
    } else {
      for (const node of definition.graph_definition?.nodes ?? []) {
        if ("transform_id" in node) queue.push(node.transform_id);
      }
    }
  }

  return { missingDefinitionIds, primitiveIds };
}

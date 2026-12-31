import { create } from "zustand";
import type { TransformDefinition } from "@/shared/domain/Transform/TransformDefinition";
import type { TransformSummary } from "@/shared/domain/Transform/TransformSummary";

interface TransformState {
  summaries: Map<number, TransformSummary>;
  definitions: Map<number, TransformDefinition>;
  setSummaries: (transforms: TransformSummary[]) => void;
  upsertDefinition: (transform: TransformDefinition) => void;
  upsertDefinitions: (transforms: TransformDefinition[]) => void;
  clear: () => void;
}

// `definitions` holds the latest version of each transform: a late response
// (or a cached one replayed) must not put an older version back.
function isOlder(incoming: TransformDefinition, cached: TransformDefinition | undefined): boolean {
  return incoming.version != null && cached?.version != null && incoming.version < cached.version;
}

export const useTransformStore = create<TransformState>()((set) => ({
  summaries: new Map(),
  definitions: new Map(),
  setSummaries: (transforms) =>
    set((state) => {
      const summaries = new Map<number, TransformSummary>(
        Array.from(state.definitions.values()).map((transform) => [
          transform.transform_id,
          {
            transform_id: transform.transform_id,
            name: transform.name,
            description: transform.description,
            icon: transform.icon,
            kind: transform.kind,
          },
        ])
      );

      for (const transform of transforms) {
        summaries.set(transform.transform_id, transform);
      }

      return { summaries };
    }),
  upsertDefinition: (transform) =>
    set((state) => {
      if (isOlder(transform, state.definitions.get(transform.transform_id))) return state;
      const definitions = new Map(state.definitions);
      definitions.set(transform.transform_id, transform);

      const summaries = new Map(state.summaries);
      summaries.set(transform.transform_id, {
        transform_id: transform.transform_id,
        name: transform.name,
        description: transform.description,
        icon: transform.icon,
        kind: transform.kind,
      });

      return { definitions, summaries };
    }),
  upsertDefinitions: (transforms) =>
    set((state) => {
      const definitions = new Map(state.definitions);
      const summaries = new Map(state.summaries);

      for (const transform of transforms) {
        if (isOlder(transform, definitions.get(transform.transform_id))) continue;
        definitions.set(transform.transform_id, transform);
        summaries.set(transform.transform_id, {
          transform_id: transform.transform_id,
          name: transform.name,
          description: transform.description,
          icon: transform.icon,
          kind: transform.kind,
        });
      }

      return { definitions, summaries };
    }),
  clear: () => set({ summaries: new Map(), definitions: new Map() }),
}));

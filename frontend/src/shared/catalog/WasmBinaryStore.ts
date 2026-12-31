import { create } from 'zustand';
import { useTransformStore } from '@/shared/catalog/TransformStore';
import type { TransformSelector } from '@/shared/catalog/TransformService';
import type { TransformDefinition } from '@/shared/domain/Transform/TransformDefinition';

type BinaryStatus = 'fetching' | 'ready' | 'error';

type Definitions = ReadonlyMap<number, TransformDefinition>;

export function binaryKey(transformId: number, version: number): string {
  return `${transformId}@${version}`;
}

// What still has to be downloaded for these transforms. The version is the one
// the cached definition states, so binary and definition can't disagree; a
// transform whose definition hasn't arrived waits for it.
export function missingBinaries(
  transformIds: number[],
  definitions: Definitions,
  binaries: ReadonlyMap<number, Uint8Array>,
  versions: ReadonlyMap<string, Uint8Array>,
): TransformSelector[] {
  const missing: TransformSelector[] = [];
  for (const id of new Set(transformIds)) {
    const definition = definitions.get(id);
    if (!definition) continue;
    const { version } = definition;
    if (version == null) {
      if (!binaries.has(id)) missing.push({ id });
    } else if (!versions.has(binaryKey(id, version))) {
      missing.push({ id, version });
    }
  }
  return missing;
}

interface WasmBinaryState {
  // By transform id: the binary of the version its cached definition states.
  // Absent while that version is downloading, never an older one.
  binaries: Map<number, Uint8Array>;
  // Every downloaded binary by `binaryKey`; a published version never changes.
  versions: Map<string, Uint8Array>;
  status: Map<number, BinaryStatus>;
  setBinary(transformId: number, binary: Uint8Array, version?: number): void;
  setStatus(transformId: number, status: 'fetching' | 'error'): void;
  getBinary(transformId: number): Uint8Array | null;
  isReady(transformId: number): boolean;
  // Re-points `binaries` after definitions changed.
  showVersions(definitions: Definitions): void;
  clear(): void;
}

export const useWasmBinaryStore = create<WasmBinaryState>()((set, get) => ({
  binaries: new Map(),
  versions: new Map(),
  status: new Map(),

  setBinary(transformId, binary, version) {
    set((s) => {
      const versions = new Map(s.versions);
      if (version != null) versions.set(binaryKey(transformId, version), binary);
      // A response that arrives after a newer definition is only cached.
      const current = useTransformStore.getState().definitions.get(transformId)?.version;
      if (current != null && version != null && current !== version) return { versions };
      const binaries = new Map(s.binaries);
      binaries.set(transformId, binary);
      const status = new Map(s.status);
      status.set(transformId, 'ready');
      return { binaries, versions, status };
    });
  },

  setStatus(transformId, st) {
    set((s) => {
      const status = new Map(s.status);
      status.set(transformId, st);
      return { status };
    });
  },

  getBinary(transformId) {
    return get().binaries.get(transformId) ?? null;
  },

  isReady(transformId) {
    return get().status.get(transformId) === 'ready';
  },

  showVersions(definitions) {
    const s = get();
    const binaries = new Map(s.binaries);
    const status = new Map(s.status);
    let changed = false;
    for (const [id, { version }] of definitions) {
      if (version == null) continue;
      const binary = s.versions.get(binaryKey(id, version));
      if (binary === binaries.get(id)) continue;
      changed = true;
      if (binary) {
        binaries.set(id, binary);
        status.set(id, 'ready');
      } else {
        binaries.delete(id);
        status.delete(id);
      }
    }
    if (changed) set({ binaries, status });
  },

  clear() {
    set({ binaries: new Map(), versions: new Map(), status: new Map() });
  },
}));

// Subscribed at import, ahead of any component, so no render sees a new
// definition beside the previous version's binary.
useTransformStore.subscribe((state, previous) => {
  if (state.definitions !== previous.definitions) {
    useWasmBinaryStore.getState().showVersions(state.definitions);
  }
});

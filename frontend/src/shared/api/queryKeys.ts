export const QUERY_KEYS = {
  tracks: {
    all: () => ['tracks'] as const,
    byId: (trackId: number) => ['track', trackId] as const,
  },
  workspace: {
    all: () => ['workspace'] as const,
    byProject: (projectId: number) => ['workspace', 'project', projectId] as const,
  },
  regionSets: {
    all: () => ['regionSets'] as const,
    byTrack: (trackId: number) => ['regionSets', 'track', trackId] as const,
    byId: (regionSetId: number) => ['regionSet', regionSetId] as const,
  },
  regions: {
    bySet: (setId: number) => ['regions', 'region-set', setId] as const,
    byId: (regionId: number) => ['region', regionId] as const,
  },
  graphs: {
    byId: (graphId: number) => ['graph', graphId] as const,
  },
  products: {
    active: () => ['products', 'active'] as const,
    all: () => ['products'] as const,
  },
  subscriptions: {
    mine: () => ['subscriptions', 'mine'] as const,
    active: () => ['subscriptions', 'mine', 'active'] as const,
  },
  purchases: {
    mine: () => ['purchases', 'mine'] as const,
  },
  invoices: {
    mine: (offset: number) => ['invoices', 'mine', offset] as const,
  },
  usage: {
    mine: () => ['usage', 'mine'] as const,
  },
  tierConfigs: {
    all: () => ['tier-configs'] as const,
  },
  transforms: {
    all: () => ['transforms'] as const,
    published: () => ['transforms', 'published'] as const,
    // Without a version: the latest, and the prefix of every versioned key.
    byId: (id: number, version?: number) =>
      version == null ? (['transform', id] as const) : (['transform', id, 'version', version] as const),
    wasmBatch: (requests: { id: number; version?: number }[]) =>
      ['transform', 'wasm', 'batch', requests.map((r) => `${r.id}@${r.version ?? 'latest'}`).sort().join(',')] as const,
    resolve: (ids: number[]) => ['transform', 'resolve', ids.slice().sort((a, b) => a - b).join(',')] as const,
  },
  transformDrafts: {
    byId: (id: number) => ['transform-draft', id] as const,
    resolve: (ids: number[]) => ['transform-draft', 'resolve', ids.slice().sort((a, b) => a - b).join(',')] as const,
  },
  storedAudio: {
    byTrackId: (trackId: number) => ['stored-audio', trackId] as const,
  },
  sources: {
    all: () => ['sources'] as const,
    audioBySourceId: (sourceId: number) => ['source-audio', sourceId] as const,
  },
};

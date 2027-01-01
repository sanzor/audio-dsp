// Owns every write of an editor region graph's content (decision 0022): what is
// pending per graph, when it is sent, in which order, and what failed. Autosave,
// the Save button, Clear Nodes, copy and delete all go through it. It knows
// nothing about React or the stores; graphAutosave.ts wires it.

export const SAVE_DEBOUNCE_MS = 1000;
export const SAVE_MAX_WAIT_MS = 10_000;
export const RETRY_BASE_MS = 2000;
export const RETRY_MAX_MS = 30_000;

export interface SaveContent {
  // What is sent: the graph repr as JSON.
  state: string;
  // Comparable form of it (canvasSync.contentKey).
  key: string;
}

export interface SaveRequest {
  graphId: number;
  workspaceId: number;
  state: string;
}

export interface SavedInfo {
  workspaceId: number;
  // The saved graph replaces the open canvas (Clear Nodes).
  replacesCanvas: boolean;
  // The workspace must be refetched (the Save button).
  refetch: boolean;
}

export interface GraphSaverDeps<TResult> {
  send: (request: SaveRequest) => Promise<TResult>;
  onSaved: (result: TResult, info: SavedInfo) => void;
  // Shows unsaved content to everything that reads the saved graph, and stops doing so.
  publish: (graphId: number, state: string) => void;
  unpublish: (graphId: number) => void;
  // An error that the same request can't get past.
  isPermanent: (error: unknown) => boolean;
  // The server says the graph doesn't exist.
  isGone: (error: unknown) => boolean;
  userId: () => string | null;
  now: () => number;
  setTimer: (run: () => void, ms: number) => unknown;
  clearTimer: (timer: unknown) => void;
}

export type SaveStatus = "saving" | "saved" | "failed";

export interface ChangeContext {
  // The workspace the graph belongs to; only the first one given is kept.
  workspaceId: number;
  // Key of the saved graph the canvas is in step with.
  savedKey: string;
  dragging: boolean;
}

export interface Suspension {
  discard: () => void;
  resume: () => void;
}

interface Pending extends SaveContent {
  version: number;
}

interface Waiter {
  version: number;
  resolve: () => void;
  reject: (error: unknown) => void;
}

interface Entry {
  graphId: number;
  workspaceId: number;
  userId: string | null;
  // What the server holds; null when a failed request leaves that unknown.
  serverKey: string | null;
  // The newest content not yet sent.
  draft: Pending | null;
  inFlight: Pending | null;
  // Settles when the request in flight does.
  flight: Promise<void>;
  published: string | null;
  version: number;
  firstChangeAt: number | null;
  lastChangeAt: number;
  // Send as soon as possible: the user left, or asked to save.
  urgent: boolean;
  dragging: boolean;
  replacing: boolean;
  suspended: number;
  refetch: boolean;
  attempts: number;
  failure: string | null;
  permanentFailure: boolean;
  gone: boolean;
  timer: unknown;
  waiters: Waiter[];
}

export class GraphSaver<TResult> {
  private readonly entries = new Map<number, Entry>();
  private readonly listeners = new Set<() => void>();
  private readonly deps: GraphSaverDeps<TResult>;

  constructor(deps: GraphSaverDeps<TResult>) {
    this.deps = deps;
  }

  // The canvas holds `content` for this graph. Called when it is loaded, on
  // every change of content, and when a drag starts or ends.
  change(graphId: number, content: SaveContent, { workspaceId, savedKey, dragging }: ChangeContext): void {
    if (this.deps.userId() == null) return;
    const entry = this.entry(graphId, workspaceId);
    const idle = !entry.draft && !entry.inFlight && !entry.replacing;
    if (idle) entry.serverKey = savedKey;
    const dragChanged = entry.dragging !== dragging;
    entry.dragging = dragging;

    const current = entry.draft?.key ?? entry.inFlight?.key ?? entry.serverKey;
    if (content.key !== current) {
      if (content.key === (entry.inFlight?.key ?? entry.serverKey)) {
        this.dropDraft(entry, content.state);
      } else {
        const now = this.deps.now();
        entry.draft = { ...content, version: ++entry.version };
        entry.firstChangeAt ??= now;
        entry.lastChangeAt = now;
        entry.urgent = false;
        this.schedule(entry);
      }
    } else if (dragChanged && !(entry.failure != null && entry.permanentFailure)) {
      this.schedule(entry);
    }
    this.notify();
  }

  // The user left the graph: nothing waits for a timer.
  flush(graphId: number): void {
    const entry = this.entries.get(graphId);
    if (!entry) return;
    entry.dragging = false;
    if (!entry.draft) return;
    this.publish(entry, entry.draft.state);
    entry.urgent = true;
    this.send(entry);
  }

  flushAll(): void {
    for (const graphId of [...this.entries.keys()]) this.flush(graphId);
  }

  // Save now. Resolves once what is pending at this moment (or something newer)
  // is stored, and rejects if that fails.
  save(graphId: number, { refetch = false } = {}): Promise<void> {
    const entry = this.entries.get(graphId);
    const pending = entry?.draft ?? entry?.inFlight;
    if (!entry || !pending || entry.suspended > 0) return Promise.resolve();
    if (refetch) entry.refetch = true;
    entry.dragging = false;
    entry.urgent = true;
    const done = new Promise<void>((resolve, reject) => {
      entry.waiters.push({ version: pending.version, resolve, reject });
    });
    this.send(entry);
    return done;
  }

  // Replaces the graph with `content` (Clear Nodes), after any request in
  // flight. On failure the pending edits are kept.
  async replace(graphId: number, content: SaveContent, workspaceId: number): Promise<void> {
    const entry = this.entry(graphId, workspaceId);
    entry.replacing = true;
    this.cancelTimer(entry);
    this.notify();
    while (entry.inFlight) await entry.flight;
    if (this.entries.get(graphId) !== entry) return;

    const previous = entry.draft;
    entry.draft = null;
    try {
      const result = await this.deps.send({ graphId, workspaceId: entry.workspaceId, state: content.state });
      if (this.entries.get(graphId) !== entry) return;
      entry.replacing = false;
      entry.draft = null;
      entry.serverKey = content.key;
      entry.firstChangeAt = null;
      entry.failure = null;
      entry.attempts = 0;
      this.unpublish(entry);
      this.deps.onSaved(result, { workspaceId: entry.workspaceId, replacesCanvas: true, refetch: true });
      this.settle(entry, (waiter) => waiter.resolve());
      this.notify();
    } catch (error) {
      if (this.entries.get(graphId) !== entry) return;
      entry.replacing = false;
      entry.draft ??= previous;
      if (!this.deps.isPermanent(error)) entry.serverKey = null;
      if (entry.draft) {
        entry.firstChangeAt = entry.lastChangeAt = this.deps.now();
        this.schedule(entry);
      }
      this.settle(entry, (waiter) => waiter.reject(error));
      this.notify();
      throw error;
    }
  }

  // The graphs are being deleted: nothing is sent for them. `resume` if the
  // delete fails.
  suspend(graphIds: readonly number[]): Suspension {
    const held = graphIds.flatMap((id) => this.entries.get(id) ?? []);
    for (const entry of held) {
      entry.suspended += 1;
      this.cancelTimer(entry);
    }
    this.notify();
    const current = () => held.filter((entry) => this.entries.get(entry.graphId) === entry);
    return {
      discard: () => {
        for (const entry of current()) this.remove(entry);
        this.notify();
      },
      resume: () => {
        for (const entry of current()) {
          entry.suspended -= 1;
          if (entry.draft) this.flush(entry.graphId);
        }
        this.notify();
      },
    };
  }

  // The workspace was read again and holds these graphs. One that the server
  // called missing and that is not among them has nowhere left to go.
  forgetMissing(workspaceId: number, present: ReadonlySet<number> | ReadonlyMap<number, unknown>): void {
    const missing = [...this.entries.values()].filter(
      (e) => e.gone && e.failure != null && !e.inFlight && e.workspaceId === workspaceId && !present.has(e.graphId),
    );
    if (missing.length === 0) return;
    for (const entry of missing) this.remove(entry);
    this.notify();
  }

  // The browser came back online.
  retry(): void {
    for (const entry of this.entries.values()) {
      if (entry.failure == null || entry.permanentFailure) continue;
      entry.urgent = true;
      this.send(entry);
    }
  }

  // Logout, expired session or another user: forget everything.
  reset(): void {
    const error = new Error("Signed out before the graph was saved.");
    for (const entry of [...this.entries.values()]) {
      this.settle(entry, (waiter) => waiter.reject(error));
      this.remove(entry);
    }
    this.notify();
  }

  status(graphId: number): SaveStatus | null {
    const entry = this.entries.get(graphId);
    if (!entry || entry.suspended > 0) return null;
    if (entry.failure != null) return "failed";
    return isBusy(entry) ? "saving" : "saved";
  }

  failure(graphId: number): string | null {
    const entry = this.entries.get(graphId);
    return entry && entry.suspended === 0 ? entry.failure : null;
  }

  hasFailureElsewhere(graphId: number | undefined): boolean {
    return [...this.entries.values()].some((e) => e.graphId !== graphId && e.failure != null && e.suspended === 0);
  }

  hasUnsaved(): boolean {
    return [...this.entries.values()].some((e) => e.suspended === 0 && isBusy(e));
  }

  // The newest content that is not confirmed saved.
  pendingState(graphId: number): string | null {
    const entry = this.entries.get(graphId);
    return entry?.draft?.state ?? entry?.inFlight?.state ?? null;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private notify(): void {
    for (const listener of this.listeners) listener();
  }

  private entry(graphId: number, workspaceId: number): Entry {
    const userId = this.deps.userId();
    const existing = this.entries.get(graphId);
    if (existing && existing.userId === userId) return existing;
    if (existing) this.remove(existing);
    const entry: Entry = {
      graphId, workspaceId, userId,
      serverKey: null, draft: null, inFlight: null, flight: Promise.resolve(), published: null,
      version: 0, firstChangeAt: null, lastChangeAt: 0, urgent: false, dragging: false,
      replacing: false, suspended: 0, refetch: false, attempts: 0, failure: null,
      permanentFailure: false, gone: false, timer: null, waiters: [],
    };
    this.entries.set(graphId, entry);
    return entry;
  }

  private remove(entry: Entry): void {
    this.cancelTimer(entry);
    this.unpublish(entry);
    this.settle(entry, (waiter) => waiter.resolve());
    this.entries.delete(entry.graphId);
  }

  private publish(entry: Entry, state: string): void {
    entry.published = state;
    this.deps.publish(entry.graphId, state);
  }

  private unpublish(entry: Entry): void {
    if (entry.published == null) return;
    entry.published = null;
    this.deps.unpublish(entry.graphId);
  }

  // The content is back to what is saved or being saved.
  private dropDraft(entry: Entry, state: string): void {
    entry.draft = null;
    entry.firstChangeAt = null;
    this.cancelTimer(entry);
    if (entry.inFlight) return;
    entry.failure = null;
    entry.attempts = 0;
    if (entry.published != null) {
      this.publish(entry, state);
      this.unpublish(entry);
    }
    this.settle(entry, (waiter) => waiter.resolve());
  }

  private settle(entry: Entry, settle: (waiter: Waiter) => void, upTo = Infinity): void {
    const due = entry.waiters.filter((waiter) => waiter.version <= upTo);
    entry.waiters = entry.waiters.filter((waiter) => waiter.version > upTo);
    due.forEach(settle);
  }

  private cancelTimer(entry: Entry): void {
    if (entry.timer != null) this.deps.clearTimer(entry.timer);
    entry.timer = null;
  }

  private startTimer(entry: Entry, ms: number): void {
    this.cancelTimer(entry);
    entry.timer = this.deps.setTimer(() => {
      entry.timer = null;
      this.send(entry);
    }, ms);
  }

  // When the pending content is due, if nothing is in the way.
  private schedule(entry: Entry): void {
    this.cancelTimer(entry);
    if (!entry.draft || entry.inFlight || entry.replacing || entry.suspended > 0 || entry.dragging) return;
    if (entry.urgent) return this.send(entry);
    const first = entry.firstChangeAt ?? entry.lastChangeAt;
    const due = Math.min(entry.lastChangeAt + SAVE_DEBOUNCE_MS, first + SAVE_MAX_WAIT_MS);
    this.startTimer(entry, Math.max(0, due - this.deps.now()));
  }

  private send(entry: Entry): void {
    const sent = entry.draft;
    if (!sent || entry.inFlight || entry.replacing || entry.suspended > 0 || entry.dragging) return;
    this.cancelTimer(entry);
    // Never send one user's edits with another's token.
    if (entry.userId !== this.deps.userId()) {
      this.remove(entry);
      this.notify();
      return;
    }
    entry.draft = null;
    entry.inFlight = sent;
    entry.firstChangeAt = null;
    entry.urgent = false;
    this.publish(entry, sent.state);
    const request = { graphId: entry.graphId, workspaceId: entry.workspaceId, state: sent.state };
    let response: Promise<TResult>;
    try {
      response = this.deps.send(request);
    } catch (error) {
      response = Promise.reject(error);
    }
    entry.flight = response.then(
      (result) => this.succeeded(entry, sent, result),
      (error) => this.failed(entry, sent, error),
    );
    this.notify();
  }

  private succeeded(entry: Entry, sent: Pending, result: TResult): void {
    if (this.entries.get(entry.graphId) !== entry) return;
    entry.inFlight = null;
    entry.attempts = 0;
    entry.failure = null;
    entry.serverKey = sent.key;
    // Newer content published since (the user left) stays on top of the result.
    if (entry.published === sent.state) this.unpublish(entry);
    const refetch = entry.refetch;
    entry.refetch = false;
    this.deps.onSaved(result, { workspaceId: entry.workspaceId, replacesCanvas: false, refetch });
    if (entry.draft?.key === sent.key) this.dropDraft(entry, sent.state);
    this.settle(entry, (waiter) => waiter.resolve(), entry.draft ? sent.version : Infinity);
    if (entry.waiters.length > 0) entry.urgent = true;
    this.schedule(entry);
    this.notify();
  }

  private failed(entry: Entry, sent: Pending, error: unknown): void {
    if (this.entries.get(entry.graphId) !== entry) return;
    entry.inFlight = null;
    entry.draft ??= sent;
    entry.firstChangeAt = null;
    entry.urgent = false;
    entry.permanentFailure = this.deps.isPermanent(error);
    entry.gone = this.deps.isGone(error);
    // A request that may have reached the server leaves its content unknown.
    if (!entry.permanentFailure) entry.serverKey = null;
    entry.attempts += 1;
    entry.failure = error instanceof Error ? error.message : String(error);
    if (entry.draft.key === entry.serverKey) this.dropDraft(entry, entry.draft.state);
    else if (!entry.permanentFailure && !entry.replacing && entry.suspended === 0) {
      this.startTimer(entry, Math.min(RETRY_BASE_MS * 2 ** (entry.attempts - 1), RETRY_MAX_MS));
    }
    this.settle(entry, (waiter) => waiter.reject(error));
    this.notify();
  }
}

const isBusy = (entry: Entry) => entry.draft != null || entry.inFlight != null || entry.replacing;

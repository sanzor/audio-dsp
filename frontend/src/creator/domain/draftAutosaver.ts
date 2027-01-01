// Owns the unsaved content of each draft and decides when to send it (decision
// 0022). No React, stores or network here: the sender and timers are injected.
//
// Rules: about IDLE_MS after the last change, at the latest MAX_MS after the
// first unsaved one; never automatically while a gesture holds the draft or a
// publish runs; one send at a time per draft, latest content next.

export const IDLE_MS = 1_000;
export const MAX_MS = 10_000;
export const RETRY_MS = [2_000, 4_000, 8_000, 16_000, 32_000, 60_000];

export type SaveStatus = "saved" | "unsaved" | "saving" | "failed";

export interface AutosaverTimers {
  set: (run: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
}

export interface AutosaverDeps<Content, Result> {
  send: (id: number, content: Content) => Promise<Result>;
  // Not called for a draft that was cancelled or reset while it was sending.
  onSaved: (id: number, content: Content, result: Result) => void;
  // A refusal that sending the same content again cannot fix.
  isPermanent: (error: unknown) => boolean;
  timers: AutosaverTimers;
}

interface Snapshot<Content> {
  version: number;
  content: Content;
}

interface Outcome {
  version: number;
  error: unknown;
  failed: boolean;
}

interface Entry<Content> {
  latest: Snapshot<Content>;
  savedVersion: number;
  key: string;
  idleTimer: unknown;
  maxTimer: unknown;
  retryTimer: unknown;
  // A timer has run out and the content is waiting for the way to clear.
  due: boolean;
  sending: Promise<Outcome> | null;
  failure: { error: unknown; attempts: number; permanent: boolean } | null;
}

export class DraftAutosaver<Content, Result = void> {
  private readonly deps: AutosaverDeps<Content, Result>;
  // Only drafts with something unsaved have an entry.
  private readonly entries = new Map<number, Entry<Content>>();
  private readonly held = new Set<number>();
  private readonly publishing = new Map<number, Promise<void>>();
  private readonly cancelled = new Set<number>();
  private readonly listeners = new Set<() => void>();
  // Counts resets, so that work waiting from before one is not carried on.
  private resets = 0;

  constructor(deps: AutosaverDeps<Content, Result>) {
    this.deps = deps;
  }

  /** New unsaved content. `key` identifies it: the same key again is not a change. */
  update(id: number, content: Content, key: string): void {
    if (this.cancelled.has(id)) return;
    let entry = this.entries.get(id);
    if (entry?.key === key) return;
    if (!entry) {
      entry = {
        latest: { version: 0, content },
        savedVersion: 0,
        key,
        idleTimer: null,
        maxTimer: null,
        retryTimer: null,
        due: false,
        sending: null,
        failure: null,
      };
      this.entries.set(id, entry);
    }
    entry.latest = { version: entry.latest.version + 1, content };
    entry.key = key;
    this.clearTimer(entry, "retryTimer");
    this.clearTimer(entry, "idleTimer");
    entry.idleTimer = this.deps.timers.set(() => this.timeUp(id), IDLE_MS);
    entry.maxTimer ??= this.deps.timers.set(() => this.timeUp(id), MAX_MS);
    this.emit();
  }

  /** While held (a drag or a held arrow key) nothing is sent automatically. */
  hold(id: number, held: boolean): void {
    if (held) {
      this.held.add(id);
      return;
    }
    if (this.held.delete(id)) this.pump(id);
  }

  /**
   * Save now. Resolves once the content as of this call is stored, and rejects
   * if sending it fails.
   */
  async flush(id: number): Promise<void> {
    const entry = this.entries.get(id);
    if (!entry) return;
    const target = entry.latest.version;
    while (this.entries.get(id) === entry && entry.savedVersion < target) {
      const publish = this.publishing.get(id);
      if (publish) {
        await publish;
        continue;
      }
      const outcome = await (entry.sending ?? this.send(id, entry, entry.latest));
      if (outcome.failed && outcome.version >= target) throw outcome.error;
    }
  }

  flushAll(): void {
    for (const id of this.entries.keys()) void this.flush(id).catch(() => {});
  }

  /**
   * Stores the content as it is now, then runs `action`, sending nothing else
   * until it is done, so the action sees exactly that content. If storing
   * fails, `action` does not run.
   */
  async saveThen<T>(id: number, action: () => Promise<T>): Promise<T> {
    const target = this.entries.get(id)?.latest;
    const resets = this.resets;
    const dropIfReset = () => {
      if (this.resets !== resets) throw new Error("The signed-in user changed.");
    };
    while (this.publishing.has(id)) await this.publishing.get(id);
    let release!: () => void;
    this.publishing.set(id, new Promise<void>((resolve) => (release = resolve)));
    try {
      dropIfReset();
      const entry = this.entries.get(id);
      if (entry && target) {
        await entry.sending;
        dropIfReset();
        if (this.entries.get(id) === entry && entry.savedVersion < target.version) {
          const outcome = await this.send(id, entry, target);
          if (outcome.failed) throw outcome.error;
          dropIfReset();
        }
      }
      return await action();
    } finally {
      this.publishing.delete(id);
      release();
      this.pump(id);
    }
  }

  /** The draft is gone: forget its content and ignore later changes to it. */
  cancel(id: number): void {
    this.cancelled.add(id);
    this.drop(id);
    this.emit();
  }

  /** Forget everything, including what is being sent (the user changed). */
  reset(): void {
    this.resets += 1;
    for (const id of [...this.entries.keys()]) this.drop(id);
    this.held.clear();
    this.cancelled.clear();
    this.emit();
  }

  /** Try failed saves again at once, e.g. when the browser is back online. */
  retryNow(): void {
    for (const [id, entry] of this.entries) {
      if (!entry.failure || entry.failure.permanent) continue;
      entry.due = true;
      this.pump(id);
    }
  }

  /** The content not yet stored, if any. */
  unsaved(id: number): Content | null {
    return this.entries.get(id)?.latest.content ?? null;
  }

  hasUnsaved(): boolean {
    return this.entries.size > 0;
  }

  status(id: number): SaveStatus {
    const entry = this.entries.get(id);
    if (!entry) return "saved";
    if (entry.sending) return "saving";
    return entry.failure ? "failed" : "unsaved";
  }

  error(id: number): unknown {
    return this.entries.get(id)?.failure?.error ?? null;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private emit() {
    for (const listener of this.listeners) listener();
  }

  private clearTimer(entry: Entry<Content>, timer: "idleTimer" | "maxTimer" | "retryTimer") {
    if (entry[timer] != null) this.deps.timers.clear(entry[timer]);
    entry[timer] = null;
  }

  private clearTimers(entry: Entry<Content>) {
    this.clearTimer(entry, "idleTimer");
    this.clearTimer(entry, "maxTimer");
    this.clearTimer(entry, "retryTimer");
  }

  private drop(id: number) {
    const entry = this.entries.get(id);
    if (!entry) return;
    this.clearTimers(entry);
    this.entries.delete(id);
  }

  private timeUp(id: number) {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.due = true;
    this.pump(id);
  }

  private pump(id: number) {
    const entry = this.entries.get(id);
    if (!entry || !entry.due || entry.sending || this.held.has(id) || this.publishing.has(id)) return;
    void this.send(id, entry, entry.latest);
  }

  private send(id: number, entry: Entry<Content>, snapshot: Snapshot<Content>): Promise<Outcome> {
    // Timers of changes newer than what is being sent stay.
    if (snapshot.version === entry.latest.version) {
      this.clearTimers(entry);
      entry.due = false;
    } else {
      this.clearTimer(entry, "retryTimer");
    }
    const finish = (outcome: Outcome) => {
      entry.sending = null;
      this.emit();
      this.pump(id);
      return outcome;
    };
    // The send starts in a later microtask, so `sending` is set before it can
    // finish, whatever the sender does.
    const sending = Promise.resolve()
      .then(() => this.deps.send(id, snapshot.content))
      .then(
        (result) => {
          const outcome = { version: snapshot.version, error: null, failed: false };
          if (this.entries.get(id) !== entry) return finish(outcome);
          entry.savedVersion = snapshot.version;
          entry.failure = null;
          // Before the entry goes: listeners must not see this as a new change.
          this.deps.onSaved(id, snapshot.content, result);
          if (entry.latest.version === snapshot.version) this.drop(id);
          return finish(outcome);
        },
        (error: unknown) => {
          const outcome = { version: snapshot.version, error, failed: true };
          if (this.entries.get(id) !== entry) return finish(outcome);
          const permanent = this.deps.isPermanent(error);
          const attempts = (entry.failure?.attempts ?? 0) + 1;
          entry.failure = { error, attempts, permanent };
          // Only a change made since may send again without waiting.
          entry.due = entry.due && entry.latest.version > snapshot.version;
          if (!permanent) {
            const delay = RETRY_MS[Math.min(attempts, RETRY_MS.length) - 1];
            this.clearTimer(entry, "retryTimer");
            entry.retryTimer = this.deps.timers.set(() => this.timeUp(id), delay);
          }
          return finish(outcome);
        },
      );
    entry.sending = sending;
    this.emit();
    return sending;
  }
}

// A compile whose transforms are still downloading: it waits, then compiles
// what is on the canvas by then. Every compile goes through here, so the latest
// one replaces whatever was waiting. No React, no stores (useGraphCompiler).
import type { CompileGraphResult } from "./runPipeline";
import { errorResult } from "./pipelineErrorResult";

export const COMPILE_WAIT_TIMEOUT_MS = 30_000;
export const WAITING_FOR_TRANSFORMS = "Waiting for transforms to download...";

export interface CompileWaitState {
  waiting: boolean;
  // The last compile that ended; null while waiting and after a cancel.
  result: CompileGraphResult | null;
}

export interface DownloadState {
  // Nothing the canvas needs is still missing.
  ready: boolean;
  // The latest failed download of something it needs.
  failure: { message: string; at: number } | null;
}

export interface CompileWaiterDeps<TOverride> {
  // Compiles the canvas as it is now.
  attempt: (override?: TOverride) => CompileGraphResult;
  // Puts a result into effect; one that is still waiting must change no audio.
  apply: (result: CompileGraphResult) => void;
  onCancel: () => void;
  onChange: (state: CompileWaitState) => void;
  // Asks again for downloads that have failed before.
  retry: () => void;
  now: () => number;
  setTimer: (run: () => void, ms: number) => unknown;
  clearTimer: (timer: unknown) => void;
}

export const isAwaitingDownloads = (result: CompileGraphResult) =>
  !result.ok && (result.reason === "missing_binaries" || result.reason === "missing_definitions");

const failed = (detail: string) => errorResult("binary_load_failed", detail, []);

export class CompileWaiter<TOverride> {
  private since: number | null = null;
  private timer: unknown = null;
  private readonly deps: CompileWaiterDeps<TOverride>;

  constructor(deps: CompileWaiterDeps<TOverride>) {
    this.deps = deps;
  }

  request(override?: TOverride): CompileGraphResult {
    this.stop();
    const result = this.deps.attempt(override);
    if (!isAwaitingDownloads(result)) {
      this.settle(result);
      return result;
    }
    this.since = this.deps.now();
    this.timer = this.deps.setTimer(() => {
      this.settle(failed(
        `A transform did not download within ${COMPILE_WAIT_TIMEOUT_MS / 1000} seconds. Check your connection and compile again.`,
      ));
    }, COMPILE_WAIT_TIMEOUT_MS);
    this.deps.retry();
    this.deps.apply(result);
    this.deps.onChange({ waiting: true, result: null });
    return result;
  }

  // Called whenever the canvas or the downloads change.
  update({ ready, failure }: DownloadState): void {
    if (this.since == null) return;
    if (ready) {
      const result = this.deps.attempt();
      // The transforms were taken off the canvas: nothing is left to compile.
      if (!result.ok && result.reason === "empty_graph") this.cancel();
      else if (!isAwaitingDownloads(result)) this.settle(result);
      return;
    }
    // An older failure belongs to a download that is being tried again.
    if (failure && failure.at >= this.since) this.settle(failed(`Could not download a transform: ${failure.message}`));
  }

  // Another graph was selected, or the canvas is gone.
  cancel(): void {
    if (this.since == null) return;
    this.stop();
    this.deps.onCancel();
    this.deps.onChange({ waiting: false, result: null });
  }

  private settle(result: CompileGraphResult): void {
    this.stop();
    this.deps.apply(result);
    this.deps.onChange({ waiting: false, result });
  }

  private stop(): void {
    if (this.timer != null) this.deps.clearTimer(this.timer);
    this.timer = null;
    this.since = null;
  }
}

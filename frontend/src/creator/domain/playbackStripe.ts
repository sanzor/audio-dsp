import type { PlaybackInputMode } from "@/creator/state/CreatorPlaybackStore";

/** Tone and microphone need no source; source mode needs one picked. */
export function canShowPlaybackStripe(mode: PlaybackInputMode, sourceId: number | null): boolean {
  return mode !== "source" || sourceId != null;
}

/**
 * Where a source looping over [offset, duration] is, `elapsed` seconds after
 * it started at `offset`.
 */
export function loopedPosition(elapsed: number, offset: number, duration: number): number {
  const span = duration - offset;
  if (span <= 0) return offset;
  return offset + (Math.max(0, elapsed) % span);
}

import type { PlaybackInputMode } from "@/creator/state/CreatorPlaybackStore";

/** Tone and microphone need no source; source mode needs one picked. */
export function canShowPlaybackStripe(mode: PlaybackInputMode, sourceId: number | null): boolean {
  return mode !== "source" || sourceId != null;
}

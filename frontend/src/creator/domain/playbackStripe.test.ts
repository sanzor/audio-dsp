import { describe, expect, it } from "vitest";
import { canShowPlaybackStripe } from "./playbackStripe";

describe("canShowPlaybackStripe", () => {
  it("shows for tone and microphone, and for source only once one is picked", () => {
    expect(canShowPlaybackStripe("tone", null)).toBe(true);
    expect(canShowPlaybackStripe("microphone", null)).toBe(true);
    expect(canShowPlaybackStripe("source", 3)).toBe(true);
    expect(canShowPlaybackStripe("source", null)).toBe(false);
  });
});

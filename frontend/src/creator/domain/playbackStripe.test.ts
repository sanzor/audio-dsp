import { describe, expect, it } from "vitest";
import { canShowPlaybackStripe, loopedPosition } from "./playbackStripe";

describe("canShowPlaybackStripe", () => {
  it("shows for tone and microphone, and for source only once one is picked", () => {
    expect(canShowPlaybackStripe("tone", null)).toBe(true);
    expect(canShowPlaybackStripe("microphone", null)).toBe(true);
    expect(canShowPlaybackStripe("source", 3)).toBe(true);
    expect(canShowPlaybackStripe("source", null)).toBe(false);
  });
});

describe("loopedPosition", () => {
  it("advances from the start offset and wraps back to it", () => {
    expect(loopedPosition(2.5, 0, 10)).toBe(2.5);
    expect(loopedPosition(3, 4, 10)).toBe(7);
    expect(loopedPosition(7, 4, 10)).toBe(5);
    expect(loopedPosition(3, 10, 10)).toBe(10);
  });
});

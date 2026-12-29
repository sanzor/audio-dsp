import { isValidElement, type ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { PlaybackControls } from "./PlaybackControls";

type Props = { "aria-label"?: string; disabled?: boolean; children?: ReactNode };

// No hooks, so the element tree can be searched without a DOM.
function findByLabel(node: ReactNode, label: string): Props | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findByLabel(child, label);
      if (found) return found;
    }
    return null;
  }
  if (!isValidElement<Props>(node)) return null;
  if (node.props["aria-label"] === label) return node.props;
  return findByLabel(node.props.children, label);
}

function stopDisabled(isPlaying: boolean, currentTime: number) {
  const noop = () => {};
  const tree = PlaybackControls({
    hasWaveform: true,
    hasGraph: true,
    effectsEnabled: true,
    isLoading: false,
    isPlaying,
    currentTime,
    duration: 10,
    volume: 80,
    playbackRate: 1,
    onPlay: noop,
    onPause: noop,
    onStop: noop,
    onToggleEffects: noop,
    onVolumeChange: noop,
    onPlaybackRateChange: noop,
    onPlaybackRateStep: noop,
  });
  return findByLabel(tree, "Stop playback")!.disabled;
}

describe("PlaybackControls Stop", () => {
  it("is enabled when playback stopped part-way, e.g. at a region end", () => {
    expect(stopDisabled(false, 4)).toBe(false);
  });

  it("is disabled when already rewound", () => {
    expect(stopDisabled(false, 0)).toBe(true);
  });
});

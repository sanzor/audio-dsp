import { describe, it, expect, vi, afterEach } from "vitest";
import { attachTransportSync } from "./transportSync";

function fakeMedia() {
  const listeners = new Map<string, () => void>();
  return {
    currentTime: 0, playbackRate: 1, paused: true, seeking: false, ended: false, readyState: 4,
    addEventListener: (type: string, cb: unknown) => void listeners.set(type, cb as () => void),
    removeEventListener: (type: string) => void listeners.delete(type),
    fire: (type: string) => listeners.get(type)?.(),
  };
}

afterEach(() => vi.useRealTimers());

describe("attachTransportSync", () => {
  it("reports seeks while paused and keeps reporting only while playing", () => {
    vi.useFakeTimers();
    const media = fakeMedia();
    const send = vi.fn();
    const stop = attachTransportSync(media, () => 10, send);

    media.currentTime = 3;
    media.fire("seeked");
    expect(send).toHaveBeenLastCalledWith({ position: 3, contextTime: 10, rate: 1, playing: false });

    media.paused = false;
    media.fire("playing");
    send.mockClear();
    vi.advanceTimersByTime(100);
    expect(send).toHaveBeenCalledTimes(2);

    media.paused = true;
    media.fire("pause");
    send.mockClear();
    vi.advanceTimersByTime(200);
    expect(send).not.toHaveBeenCalled();
    stop();
  });
});

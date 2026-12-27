import type { Transport } from "@/shared/worklet/graph-worklet"

// How often the media position is re-reported while playing.
const SYNC_INTERVAL_MS = 50
const HAVE_FUTURE_DATA = 3
const MEDIA_EVENTS = ["play", "playing", "pause", "ended", "seeking", "seeked", "waiting", "ratechange"] as const

type Media = Pick<
  HTMLMediaElement,
  "currentTime" | "playbackRate" | "paused" | "seeking" | "ended" | "readyState" | "addEventListener" | "removeEventListener"
>

// Tells the worklet where the media element is on the audio context's clock,
// which is the only way it can know which time range it is processing.
export function attachTransportSync(
  media: Media,
  contextTime: () => number,
  send: (transport: Transport) => void,
): () => void {
  let timer: ReturnType<typeof setInterval> | null = null

  const report = () => {
    const playing = !media.paused && !media.seeking && !media.ended && media.readyState >= HAVE_FUTURE_DATA
    send({ position: media.currentTime, contextTime: contextTime(), rate: media.playbackRate, playing })
    if (playing && timer == null) timer = setInterval(report, SYNC_INTERVAL_MS)
    if (!playing && timer != null) {
      clearInterval(timer)
      timer = null
    }
  }

  for (const event of MEDIA_EVENTS) media.addEventListener(event, report)
  report()

  return () => {
    for (const event of MEDIA_EVENTS) media.removeEventListener(event, report)
    if (timer != null) clearInterval(timer)
  }
}

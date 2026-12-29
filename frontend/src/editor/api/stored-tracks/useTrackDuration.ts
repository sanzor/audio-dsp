import { useEffect, useState } from "react";
import { useGetStoredTrack } from "./queries";

// The track's length in seconds, read from its stored audio. Null while loading.
export function useTrackDuration(trackId: number | null): number | null {
  const { objectUrl } = useGetStoredTrack(trackId);
  const [loaded, setLoaded] = useState<{ url: string; duration: number } | null>(null);

  useEffect(() => {
    if (!objectUrl) return;
    const audio = new Audio();
    audio.preload = "metadata";
    audio.onloadedmetadata = () => {
      if (Number.isFinite(audio.duration)) setLoaded({ url: objectUrl, duration: audio.duration });
    };
    audio.src = objectUrl;
    return () => {
      audio.onloadedmetadata = null;
    };
  }, [objectUrl]);

  return loaded != null && loaded.url === objectUrl ? loaded.duration : null;
}

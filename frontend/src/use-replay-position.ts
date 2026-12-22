import { useCallback, useEffect, useRef, useState } from "react";
import type { Position, ReplayBookmarks } from "./replay-bookmarks";

/** Coalesce seeks and checkpoint continuous playback without saving every frame. */
export function useReplayPosition(
  bookmarks: ReplayBookmarks,
  matchId: string,
  position: Position,
  playing: boolean,
  explicitHand: boolean,
) {
  const { eventIndex, handId, viewerSeat } = position;
  const pending = useRef<Position | null>(null);
  const last = useRef<Position | null>(explicitHand ? null : position);
  const [failed, setFailed] = useState(false);
  const flush = useCallback(() => {
    const value = pending.current;
    if (!value) return;
    pending.current = null;
    void bookmarks.write(matchId, value).then(
      () => setFailed(false),
      () => {
        if (last.current === value) {
          pending.current = value;
          setFailed(true);
        }
      },
    );
  }, [bookmarks, matchId]);

  useEffect(() => {
    if (
      last.current?.eventIndex !== eventIndex ||
      last.current.viewerSeat !== viewerSeat
    ) {
      last.current = pending.current = { eventIndex, handId, viewerSeat };
    }
    if (playing || !pending.current) return;
    const timer = setTimeout(flush, 350);
    return () => clearTimeout(timer);
  }, [eventIndex, handId, viewerSeat, playing, flush]);

  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(flush, 5000);
    return () => clearInterval(timer);
  }, [playing, flush]);
  useEffect(() => {
    const hide = () => {
      if (document.hidden) flush();
    };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [flush]);
  return { failed, retry: flush };
}

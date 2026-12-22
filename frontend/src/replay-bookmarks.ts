import type { ReplayPosition } from "../../shared/types";
import { api } from "./api";

export type Position = Omit<ReplayPosition, "updatedAt">;
export type ReplayBookmarks = ReturnType<typeof createReplayBookmarks>;

/** The queue belongs to the signed-in player, not the mounted replay screen. */
export function createReplayBookmarks(current: () => boolean) {
  const writes = new Map<string, Promise<void>>();
  const path = (matchId: string) =>
    `/matches/${encodeURIComponent(matchId)}/replay-position`;
  return {
    async read(matchId: string, signal: AbortSignal) {
      // A rapid return may race with the previous screen's unmount save.
      await writes.get(matchId)?.catch(() => {});
      if (signal.aborted || !current()) return null;
      return api<ReplayPosition | null>(
        path(matchId),
        "GET",
        undefined,
        {},
        { signal },
      );
    },
    write(matchId: string, value: Position) {
      const send = async () => {
        if (!current()) return;
        await api(
          path(matchId),
          "PUT",
          value,
          {},
          {
            keepalive: true,
            signal: AbortSignal.timeout?.(10000),
          },
        );
      };
      const last = writes.get(matchId);
      const next = last ? last.then(send, send) : send();
      writes.set(matchId, next);
      return next.finally(() => {
        if (writes.get(matchId) === next) writes.delete(matchId);
      });
    },
  };
}

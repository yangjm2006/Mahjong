import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import { createChatDrafts } from "./chat-drafts";
import type { SocialSnapshot } from "../../shared/social";
export function useSocial(
  identity: string | null,
  enabled: boolean,
  connected: boolean,
) {
  const [snapshot, setSnapshot] = useState<SocialSnapshot | null>(null),
    [error, setError] = useState("");
  const [snapshotIdentity, setSnapshotIdentity] = useState<string | null>(null);
  const drafts = useMemo(createChatDrafts, [identity, enabled]);
  useEffect(() => {
    if (snapshot && snapshotIdentity === identity) {
      drafts.retain(
        new Set(snapshot.friends.flatMap((f) => (f.chat ? [f.chat.id] : []))),
      );
    }
  }, [drafts, snapshot, snapshotIdentity, identity]);
  const generation = useRef(0),
    busy = useRef(false),
    again = useRef(false);
  const refresh = useCallback(async () => {
    if (!identity || !enabled) return;
    if (busy.current) {
      again.current = true;
      return;
    }
    busy.current = true;
    const current = generation.current;
    try {
      const data = await api<SocialSnapshot>("/social/snapshot");
      if (current !== generation.current) return;
      setSnapshotIdentity(identity);
      setSnapshot((old) =>
        old &&
        old.presenceEpoch === data.presenceEpoch &&
        (old.revision > data.revision ||
          (old.revision === data.revision &&
            old.presenceSeq > data.presenceSeq))
          ? old
          : data,
      );
      setError("");
    } catch (e) {
      if (current === generation.current) {
        if ([401, 403].includes((e as { status: number }).status)) {
          setSnapshot(null);
          drafts.retain(new Set());
        }
        setError((e as Error).message);
      }
    } finally {
      if (current === generation.current) {
        busy.current = false;
        if (again.current) {
          again.current = false;
          void refresh();
        }
      }
    }
  }, [identity, enabled, drafts]);
  useEffect(() => {
    generation.current++;
    busy.current = false;
    again.current = false;
    setSnapshot(null);
    setError("");
    if (!identity || !enabled) return;
    const visible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", visible);
    return () => {
      generation.current++;
      document.removeEventListener("visibilitychange", visible);
    };
  }, [identity, enabled, refresh]);
  useEffect(() => {
    if (!identity || !enabled) return;
    void refresh();
    const timer = setInterval(
      () => {
        if (document.visibilityState === "visible") void refresh();
      },
      connected ? 30000 : 5000,
    );
    return () => clearInterval(timer);
  }, [connected, refresh, identity, enabled]);
  return {
    drafts,
    snapshot: snapshotIdentity === identity ? snapshot : null,
    refresh,
    error,
    stale: !connected || !!error,
  };
}

// Messages, read receipts and presence changes should not reload open profiles.
export function relationshipKey(snapshot: SocialSnapshot | null) {
  return (
    snapshot &&
    JSON.stringify([
      snapshot.friends.map((f) => f.chat?.id ?? f.uid).sort(),
      snapshot.receivedRequests.map((r) => r.requestId),
      snapshot.sentRequests.map((r) => r.requestId),
    ])
  );
}

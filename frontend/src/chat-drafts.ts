import { api } from "./api";
import { chatText } from "../../shared/chat";

interface Draft {
  text: string;
  sending?: boolean;
  error?: string;
  retryKey?: string;
}

/** Owned by one signed-in session. Never persist private text in web storage. */
export function createChatDrafts() {
  let drafts = new Map<string, Draft>();
  const listeners = new Set<() => void>();
  function put(id: string, draft?: Draft) {
    drafts = new Map(drafts);
    if (draft) drafts.set(id, draft);
    else drafts.delete(id);
    for (const notify of listeners) notify();
  }
  return {
    snapshot: () => drafts,
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
    retain(ids: Set<string>) {
      for (const id of drafts.keys()) if (!ids.has(id)) put(id);
    },
    edit(id: string, text: string) {
      if (!drafts.get(id)?.sending) put(id, text ? { text } : undefined);
    },
    async send(id: string) {
      const draft = drafts.get(id);
      if (!draft || draft.sending) return;
      const { text, error } = chatText(draft.text);
      if (error) return;
      const key = draft.retryKey ?? crypto.randomUUID();
      const pending = { text: draft.text, sending: true };
      put(id, pending);
      try {
        const result = await api<{ seq: number }>(
          "/chats/" + id + "/messages",
          "POST",
          { text },
          { "Idempotency-Key": key },
        );
        if (drafts.get(id) !== pending) return;
        put(id);
        return result.seq;
      } catch (cause) {
        if (drafts.get(id) !== pending) return;
        const { status, message } = cause as Error & { status?: number };
        // Even a 200 with a broken JSON envelope can follow a committed write.
        const unknown =
          !status || status < 400 || status === 408 || status >= 500;
        put(id, {
          text: draft.text,
          retryKey: unknown ? key : undefined,
          error: unknown ? "发送结果未确认，重试不会重复发送" : message,
        });
      }
    },
  };
}
export type ChatDrafts = ReturnType<typeof createChatDrafts>;

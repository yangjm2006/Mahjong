import { api } from "./api";
import { chatText } from "../../shared/chat";
import type { EmoteId } from "../../shared/emotes";

interface Delivery {
  error?: string;
  retryKey?: string;
}

interface Draft extends Delivery {
  text: string;
  sending?: "text" | "emote";
  emote?: Delivery & { id: EmoteId };
}

/** Owned by one signed-in session. Never persist private text in web storage. */
export function createChatDrafts() {
  let drafts = new Map<string, Draft>();
  const listeners = new Set<() => void>();
  function put(id: string, draft?: Draft) {
    drafts = new Map(drafts);
    if (draft?.text || draft?.emote) drafts.set(id, draft);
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
      const draft = drafts.get(id);
      if (!draft?.sending) put(id, { text, emote: draft?.emote });
    },
    dismissEmote(id: string) {
      const draft = drafts.get(id);
      if (draft?.emote && !draft.sending)
        put(id, { ...draft, emote: undefined });
    },
    async send(id: string, emote?: EmoteId) {
      const draft = drafts.get(id) ?? { text: "" };
      if (draft.sending || (emote && draft.emote && draft.emote.id !== emote))
        return;
      const { text, error } = chatText(draft.text);
      if (!emote && error) return;
      // Sending a sticker never consumes an unfinished text or its retry key.
      const retry = emote ? draft.emote : draft;
      const key = retry?.retryKey ?? crypto.randomUUID();
      const pending: Draft = emote
        ? { ...draft, emote: { id: emote }, sending: "emote" }
        : { text: draft.text, emote: draft.emote, sending: "text" };
      put(id, pending);
      try {
        const result = await api<{ seq: number }>(
          "/chats/" + id + "/messages",
          "POST",
          emote ? { emote } : { text },
          { "Idempotency-Key": key },
        );
        if (drafts.get(id) !== pending) return;
        put(
          id,
          emote
            ? { ...draft, emote: undefined }
            : { text: "", emote: draft.emote },
        );
        return result.seq;
      } catch (cause) {
        if (drafts.get(id) !== pending) return;
        const { status, message } = cause as Error & { status?: number };
        // Even a 200 with a broken JSON envelope can follow a committed write.
        const unknown =
          !status || status < 400 || status === 408 || status >= 500;
        const failure = {
          retryKey: unknown ? key : undefined,
          error: unknown ? "发送结果未确认，重试不会重复发送" : message,
        };
        put(
          id,
          emote
            ? { ...draft, emote: { id: emote, ...failure } }
            : { ...draft, ...failure },
        );
      }
    },
  };
}
export type ChatDrafts = ReturnType<typeof createChatDrafts>;

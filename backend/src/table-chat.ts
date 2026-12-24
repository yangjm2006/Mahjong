import { z } from "zod";
import { randomUUID } from "node:crypto";
import { EMOTE_IDS } from "../../shared/emotes.ts";
import {
  TABLE_CHAT_COOLDOWN,
  TABLE_PHRASES,
  TABLE_CHAT_LIMIT,
  tableText,
  type TableMessage,
} from "../../shared/table-chat.ts";
import { AuthError } from "./auth/types.ts";
import type { Room } from "../../shared/types.ts";
import type { Store } from "./store.ts";

const id = z.string().min(1).max(128);
export const tableSendSchema = z
  .object({
    bindingId: id,
    roomId: id,
    memberId: id,
    lobbyGeneration: z.number().int().positive(),
    content: z.discriminatedUnion("kind", [
      z
        .object({
          kind: z.literal("phrase"),
          id: z.enum(
            Object.keys(TABLE_PHRASES) as (keyof typeof TABLE_PHRASES)[],
          ),
        })
        .strict(),
      z
        .object({
          kind: z.literal("emote"),
          id: z.enum(EMOTE_IDS),
        })
        .strict(),
      z
        .object({
          kind: z.literal("text"),
          text: z.string().max(TABLE_CHAT_LIMIT * 2),
        })
        .strict(),
    ]),
  })
  .strict();

interface Recent {
  at: number;
  request: string;
  id: string;
}

/** Ephemeral delivery only. Keep a bounded set of receipt IDs, never the text. */
export class TableChat {
  private recent = new Map<string, Recent[]>();
  constructor(
    private store: Store,
    private now = Date.now,
  ) {}
  cleanup() {
    const cutoff = this.now() - 60000;
    for (const [user, entries] of this.recent)
      if (entries[entries.length - 1].at <= cutoff) this.recent.delete(user);
  }
  async send(
    actor: string,
    room: Room | null,
    payload: z.infer<typeof tableSendSchema>,
    request: string,
    deliver: (user: string, message: TableMessage) => void,
  ) {
    const member = room?.slots.find((m) => m?.userId === actor);
    if (
      !room ||
      !member ||
      member.participantKind !== "HUMAN" ||
      room.roomId !== payload.roomId ||
      member.memberId !== payload.memberId ||
      room.lobbyGeneration !== payload.lobbyGeneration ||
      !["WAITING", "PLAYING"].includes(room.status)
    )
      throw new AuthError(
        "TABLE_CHAT_UNAVAILABLE",
        "已离桌或牌桌有变化，请重新进入",
        403,
      );
    const content = payload.content;
    if (content.kind === "text") {
      const result = tableText(content.text);
      if (result.error)
        throw new AuthError("INVALID_MESSAGE", result.error, 400);
      content.text = result.text;
    }
    const now = this.now();
    const recent = (this.recent.get(actor) ?? []).filter(
      (e) => now - e.at < 60000,
    );
    const prior = recent.find((e) => e.request === request);
    if (prior) return { id: prior.id };
    if (
      recent.length >= 20 ||
      (recent.length &&
        now - recent[recent.length - 1].at < TABLE_CHAT_COOLDOWN)
    )
      throw new AuthError("TABLE_CHAT_LIMIT", "发得有点快，请稍后再发", 429);

    const peers = room.slots.flatMap((m) =>
      m?.participantKind === "HUMAN" && m.userId && m.userId !== actor
        ? [m.userId]
        : [],
    );
    const slots = peers.map(() => "?").join(",");
    const blocked = new Set<string>();
    if (peers.length) {
      const rows = await this.store.transaction((tx) =>
        tx.rows(
          `SELECT blocker_id,blocked_id FROM blocks
         WHERE (blocker_id=? AND blocked_id IN (${slots}))
            OR (blocked_id=? AND blocker_id IN (${slots}))`,
          [actor, ...peers, actor, ...peers],
        ),
      );
      for (const row of rows)
        blocked.add(row.blocker_id === actor ? row.blocked_id : row.blocker_id);
    }
    const message: TableMessage = {
      id: randomUUID(),
      roomId: room.roomId,
      lobbyGeneration: room.lobbyGeneration,
      sender: {
        memberId: member.memberId,
        displayName: member.displayName,
        avatarId: member.avatarId,
        ...(member.titleId ? { titleId: member.titleId } : {}),
      },
      sentAt: now,
      content,
    };
    this.recent.set(actor, [...recent, { at: now, request, id: message.id }]);
    deliver(actor, message);
    for (const peer of peers) if (!blocked.has(peer)) deliver(peer, message);
    return { id: message.id };
  }
}

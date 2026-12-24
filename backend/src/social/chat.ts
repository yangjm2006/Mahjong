import { CHAT_PAGE_SIZE, chatText } from "../../../shared/chat.ts";
import {
  emotePreview,
  isEmoteId,
  type EmoteId,
} from "../../../shared/emotes.ts";
import type { ChatPage, ChatSummary } from "../../../shared/social.ts";
import type { Sql } from "../sql.ts";
import { AuthError } from "../auth/types.ts";

type Cursor = { before?: number; after?: number };
export type OutgoingMessage = { text: string } | { emote: EmoteId };

// The opaque ID belongs to this friendship only. Removing and re-adding the
// same UID must never let an old tab read or write the new conversation.
async function participant(tx: Sql, actor: string, id: string) {
  const row = await tx.one(
    `SELECT f.low_id,f.high_id,c.last_seq,c.low_read,c.high_read
       FROM friend_chats c JOIN friendships f ON f.pair_key=c.pair_key
      WHERE c.chat_id=? AND (f.low_id=? OR f.high_id=?)
        AND NOT EXISTS (SELECT 1 FROM blocks b
          WHERE (b.blocker_id=f.low_id AND b.blocked_id=f.high_id)
             OR (b.blocker_id=f.high_id AND b.blocked_id=f.low_id))`,
    [id, actor, actor],
  );
  if (!row)
    throw new AuthError("CHAT_UNAVAILABLE", "会话已失效，请返回好友列表", 404);
  const low = actor === row.low_id;
  return {
    low,
    other: String(low ? row.high_id : row.low_id),
    last: Number(row.last_seq),
    read: Number(low ? row.low_read : row.high_read),
  };
}

/** Latest message and one indexed unread range per friend in a single query. */
export async function chatSummaries(tx: Sql, actor: string) {
  const rows = await tx.rows(
    `SELECT f.low_id,f.high_id,c.chat_id,c.last_seq,c.low_read,c.high_read,
            m.from_low,m.sent_at,m.body,
            (SELECT COUNT(*) FROM friend_messages inbox
              WHERE inbox.chat_id=c.chat_id
                AND inbox.from_low=CASE WHEN f.low_id=? THEN 0 ELSE 1 END
                AND inbox.seq>CASE WHEN f.low_id=? THEN c.low_read ELSE c.high_read END
            ) AS unread
       FROM friendships f JOIN friend_chats c ON c.pair_key=f.pair_key
       LEFT JOIN friend_messages m ON m.chat_id=c.chat_id AND m.seq=c.last_seq
      WHERE f.low_id=? OR f.high_id=?`,
    [actor, actor, actor, actor],
  );
  const result = new Map<string, ChatSummary>();
  for (const row of rows) {
    const low = actor === row.low_id;
    result.set(low ? row.high_id : row.low_id, {
      id: row.chat_id,
      lastSeq: Number(row.last_seq),
      readThrough: Number(low ? row.low_read : row.high_read),
      peerReadThrough: Number(low ? row.high_read : row.low_read),
      unread: Number(row.unread),
      last:
        row.body == null
          ? null
          : {
              mine: Boolean(row.from_low) === low,
              preview: Array.from(String(row.body).replace(/\s+/g, " "))
                .slice(0, 60)
                .join(""),
              sentAt: Number(row.sent_at),
            },
    });
  }
  return result;
}

export async function getMessages(
  tx: Sql,
  actor: string,
  id: string,
  cursor: Cursor,
): Promise<ChatPage> {
  const { low, last } = await participant(tx, actor, id);
  const forward = cursor.after != null;
  const rows = await tx.rows(
    `SELECT seq,from_low,body,emote_id,sent_at FROM friend_messages
      WHERE chat_id=? AND seq ${forward ? ">" : "<"} ?
      ORDER BY seq ${forward ? "ASC" : "DESC"} LIMIT ${CHAT_PAGE_SIZE}`,
    [id, cursor.after ?? cursor.before ?? last + 1],
  );
  if (!forward) rows.reverse();
  const items = rows.map((row) => ({
    seq: Number(row.seq),
    mine: Boolean(row.from_low) === low,
    text: String(row.body),
    ...(isEmoteId(row.emote_id) ? { emote: row.emote_id } : {}),
    sentAt: Number(row.sent_at),
  }));
  return {
    items,
    hasEarlier: items.length > 0 && items[0].seq > 1,
    hasLater: items.length > 0 && items[items.length - 1].seq < last,
  };
}

export async function appendMessage(
  tx: Sql,
  actor: string,
  id: string,
  content: OutgoingMessage,
  now: number,
) {
  // The body is also the inbox preview and fallback for older clients.
  // Only the dedicated ID field selects artwork, never a user's literal text.
  let body: string;
  let emote: EmoteId | null = null;
  if ("emote" in content) {
    if (!isEmoteId(content.emote))
      throw new AuthError("INVALID_MESSAGE", "不支持这个表情", 400);
    emote = content.emote;
    body = emotePreview(emote);
  } else {
    const { text, error } = chatText(content.text);
    if (error) throw new AuthError("INVALID_MESSAGE", error, 400);
    body = text;
  }
  const { low, other, last } = await participant(tx, actor, id);
  const seq = last + 1;
  await tx.query(
    "INSERT INTO friend_messages(chat_id,seq,from_low,body,emote_id,sent_at) VALUES(?,?,?,?,?,?)",
    [id, seq, Number(low), body, emote, now],
  );
  await tx.query("UPDATE friend_chats SET last_seq=? WHERE chat_id=?", [
    seq,
    id,
  ]);
  return { seq, other };
}

export async function advanceRead(
  tx: Sql,
  actor: string,
  id: string,
  through: number,
) {
  const { low, other, last, read } = await participant(tx, actor, id);
  if (!Number.isSafeInteger(through) || through < 1 || through > last)
    throw new AuthError("INVALID_READ_POSITION", "请更新会话后再试", 400);
  if (through <= read) return { through: read, changed: false, other };
  // A concurrent arrival beyond the last displayed message stays unread.
  await tx.query(
    `UPDATE friend_chats SET ${low ? "low_read" : "high_read"}=? WHERE chat_id=?`,
    [through, id],
  );
  return { through, changed: true, other };
}

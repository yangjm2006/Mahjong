import {
  HONORS,
  type HonorBook,
  type HonorProgress,
} from "../../shared/honors.ts";
import type { GameEvent } from "../../shared/replay.ts";
import type { HistorySummary } from "../../shared/types.ts";
import type { Sql } from "./sql.ts";
import type { Store } from "./store.ts";

export const HONOR_SCHEMA = [
  "CREATE TABLE IF NOT EXISTS player_honors (user_id TEXT PRIMARY KEY,book TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS honor_settlements (match_id TEXT PRIMARY KEY)",
  "CREATE INDEX IF NOT EXISTS history_honor_order ON history_summaries(status,finished_at,match_id)",
];
export interface HonorSettlement {
  summary: HistorySummary;
  events: GameEvent[];
}

async function loadBook(tx: Sql, userId: string): Promise<HonorBook> {
  const row = await tx.one("SELECT book FROM player_honors WHERE user_id=?", [
    userId,
  ]);
  return row ? JSON.parse(row.book) : { progress: {}, earned: {} };
}

/** Verification is already permanent and dated, even for accounts with no games. */
export async function readHonors(tx: Sql, userId: string): Promise<HonorBook> {
  const book = await loadBook(tx, userId);
  const account = await tx.one(
    "SELECT email_verified_at FROM auth_accounts WHERE user_id=?",
    [userId],
  );
  if (account) {
    book.progress.account = 1;
    book.earned.lantern = { at: Number(account.email_verified_at) };
  }
  return book;
}

/** The score and order come from the final standings, yaku only from settled hands. */
export async function settleHonors(
  tx: Sql,
  { summary: s, events }: HonorSettlement,
) {
  if (s.status !== "FINISHED") return;
  const claim = await tx.query(
    "INSERT INTO honor_settlements(match_id) VALUES(?) ON CONFLICT(match_id) DO NOTHING",
    [s.matchId],
  );
  if (!claim.changes) return;

  const humans = s.members.filter((m) => m.participantKind === "HUMAN");
  const masters = s.members.filter(
    (m) => m.participantKind === "BOT" && m.botLevel === "MASTER",
  ).length;
  const beforeLast = s.hands.at(-2)?.pointsAfter;
  for (const m of humans) {
    if (!m.userId) continue;
    const book = await loadBook(tx, m.userId);
    const p = book.progress;
    const add = (key: keyof HonorProgress) => {
      p[key] = (p[key] ?? 0) + 1;
    };
    add("matches");
    if (s.format === "HANCHAN") add("hanchan");
    if (humans.length === 4) add("fullTable");
    p.peak = Math.max(p.peak ?? 0, m.points);
    if (m.rank === 1) {
      add("firsts");
      if (masters === 3) add("fox");
      if (beforeLast && beforeLast[m.seat] < Math.max(...beforeLast))
        add("comeback");
    }
    const seen = new Set<string>();
    for (const e of events) {
      if (e.type !== "HAND_SETTLED" || seen.has(e.handId)) continue;
      const win = e.data.wins?.find((w) => w.winnerSeat === m.seat);
      if (!win || (win.method !== "RON" && win.method !== "TSUMO")) continue;
      seen.add(e.handId);
      add(win.method === "RON" ? "ron" : "tsumo");
      const ids = win.yaku?.map((y) => y.yakuId) ?? [];
      if (ids.includes("RIICHI") || ids.includes("DOUBLE_RIICHI"))
        add("riichi");
      if (ids.includes("IPPATSU")) add("ippatsu");
      if (win.yaku?.some((y) => y.yakumanMultiplier > 0)) add("yakuman");
    }
    for (const h of HONORS) {
      if ((p[h.metric] ?? 0) >= h.goal)
        book.earned[h.id] ??= { at: s.finishedAt, matchId: s.matchId };
    }
    await tx.query(
      "INSERT INTO player_honors(user_id,book) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET book=excluded.book",
      [m.userId, JSON.stringify(book)],
    );
  }
}

// Read old matches in chronological order so the original unlock date survives.
// Each small batch is restartable. Never scan replay payloads for credited games.
export async function backfillHonors(store: Store) {
  let count = 0,
    cursor: [number, string] | null = null;
  for (;;) {
    const after = cursor;
    const batch: { match_id: string; finished_at: number | string }[] =
      await store.transaction(async (tx) => {
        const rows = await tx.rows<{
          match_id: string;
          finished_at: number | string;
          payload: HistorySummary | string;
        }>(
          `SELECT s.match_id,s.finished_at,s.payload FROM history_summaries s
         WHERE s.status='FINISHED' ${after ? "AND (s.finished_at,s.match_id) > (?,?)" : ""}
         AND NOT EXISTS (SELECT 1 FROM honor_settlements a WHERE a.match_id=s.match_id)
         ORDER BY s.finished_at,s.match_id LIMIT 32`,
          after ?? [],
        );
        for (const row of rows) {
          const game = await tx.one(
            "SELECT payload FROM documents WHERE kind='match' AND id=?",
            [row.match_id],
          );
          const parse = (payload: unknown) =>
            typeof payload === "string" ? JSON.parse(payload) : payload;
          await settleHonors(tx, {
            summary: parse(row.payload),
            events: parse(game?.payload)?.events ?? [],
          });
        }
        return rows;
      });
    count += batch.length;
    if (batch.length < 32) return count;
    const last = batch.at(-1)!;
    cursor = [Number(last.finished_at), last.match_id];
  }
}

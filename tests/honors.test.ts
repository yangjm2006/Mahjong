import assert from "node:assert/strict";
import test from "node:test";
import { HONORS } from "../shared/honors.ts";
import type { GameEvent } from "../shared/replay.ts";
import type {
  HistorySummary,
  Quad,
  Seat,
  Win,
  Result,
} from "../shared/types.ts";
import { quad } from "../backend/src/engine.ts";
import { backfillHonors, readHonors } from "../backend/src/honors.ts";
import { fixture } from "./social-fixture.ts";

function result(
  matchId: string,
  finishedAt: number,
  ids: string[],
): HistorySummary {
  const scores: Quad<number> = [50000, 22000, 18000, 10000];
  return {
    matchId,
    roomId: "test",
    format: "HANCHAN",
    mode: ids.length === 1 ? "AI_PRACTICE" : "FRIENDS",
    status: "FINISHED",
    createdAt: finishedAt - 10,
    finishedAt,
    rulesetId: "riichi-4p-v1.0",
    protocolVersion: "2.0",
    replayVersion: "2.0",
    replayAvailable: true,
    source: "NATIVE_V2",
    reason: "LAST_HAND",
    members: quad((seat) => ({
      seat,
      userId: ids[seat] ?? null,
      displayName: String(seat),
      participantKind: ids[seat] ? "HUMAN" : "BOT",
      botLevel: ids[seat] ? null : "MASTER",
      botPolicyVersion: null,
      points: scores[seat],
      rank: seat + 1,
      netPoints: scores[seat] - 25000,
    })),
    hands: [1, 2].map((handIndex) => ({
      handIndex,
      handId: "h" + handIndex,
      roundWind: "SOUTH",
      roundNumber: handIndex + 2,
      honba: 0,
      reason: "RON",
      delta: [0, 0, 0, 0],
      pointsAfter: handIndex === 1 ? [22000, 50000, 18000, 10000] : scores,
    })),
  };
}

function win(winnerSeat: Seat, method: Win["method"], ...ids: string[]): Win {
  return {
    winnerSeat,
    method,
    yaku: ids.map((yakuId) => ({
      yakuId,
      name: yakuId,
      han: 1,
      yakumanMultiplier: yakuId === "DAISANGEN" ? 1 : 0,
    })),
  } as Win;
}
function hand(handId: string, ...wins: Win[]): GameEvent {
  return {
    type: "HAND_SETTLED",
    handId,
    at: 1,
    eventId: handId,
    data: { settlementId: handId, handId, wins } as Result,
  };
}

test("every achievement has a distinct title and a reachable threshold", () => {
  for (const key of ["id", "name", "title"] as const)
    assert.equal(new Set(HONORS.map((h) => h[key])).size, HONORS.length);
  assert(HONORS.every((h) => h.goal > 0 && h.title.length <= 4));
});

test("only completed games count, once per player and winning hand, including double ron", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const ids = f.users.map((u) => u.id);
  const book = (id: string) => f.store.transaction((tx) => readHonors(tx, id));
  const summary = result("one", 55, ids);
  const ron = hand(
    "h1",
    win(0, "RON", "DOUBLE_RIICHI", "IPPATSU"),
    win(1, "RON", "DAISANGEN"),
  );
  const events = [
    ron,
    ron,
    hand("h2", win(0, "TSUMO", "RIICHI"), win(2, "NAGASHI_MANGAN")),
  ];
  const award = {
    kind: "honors",
    id: summary.matchId,
    data: { summary, events },
  };
  await f.store.commit([
    { ...award, data: { summary: { ...summary, status: "ABORTED" }, events } },
  ]);
  assert.deepEqual((await book(ids[0])).progress, { account: 1 });
  await assert.rejects(
    f.store.commit([award, { kind: "rollback", id: "bad", data: 1n }]),
  );
  assert.deepEqual((await book(ids[0])).progress, { account: 1 });
  await f.store.commit([award, award]);
  await f.store.commit([award]);
  const a = await book(ids[0]),
    b = await book(ids[1]),
    c = await book(ids[2]);
  assert.deepEqual(a.earned.east, { at: 55, matchId: "one" });
  assert.equal(a.progress.matches, 1);
  assert.equal(a.progress.riichi, 2);
  assert.equal(a.progress.ron, 1);
  assert.equal(a.progress.tsumo, 1);
  for (const key of [
    "comeback",
    "first",
    "peak",
    "south",
    "company",
    "ippatsu",
    "riichi",
  ] as const)
    assert(a.earned[key]);
  assert(!a.earned.fox && !a.earned.yakuman && !a.earned.tsumo);
  assert.equal(b.progress.ron, 1);
  assert(
    b.earned.yakuman && !b.earned.first && !b.earned.comeback && !b.earned.peak,
  );
  assert(c.earned.company && !c.progress.ron && !c.progress.tsumo);
});

test("historical results are credited in chronological batches, even without a replay, and never reapplied", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const guest = "guest";
  const read = () => f.store.transaction((tx) => readHonors(tx, guest));
  for (let i = 100; i >= 1; --i) {
    const id = "game-" + String(i).padStart(3, "0");
    const summary = result(id, Math.floor(i / 10) + 100, [guest]);
    summary.hands[0].pointsAfter = [25000, 25000, 25000, 25000];
    const events = [
      hand("h1", win(0, "TSUMO", "RIICHI")),
      hand("h2", win(0, "RON")),
    ];
    await f.store.commit([
      { kind: "history", id, data: summary },
      ...(i === 1 ? [] : [{ kind: "match", id, data: { events } }]),
    ]);
  }
  assert.equal(await backfillHonors(f.store), 100);
  const book = await read();
  assert.equal(book.progress.matches, 100);
  assert.equal(book.progress.tsumo, 99);
  assert.equal(book.earned.east?.matchId, "game-001");
  assert.equal(book.earned.fox?.matchId, "game-001");
  assert.equal(book.earned.riichi?.matchId, "game-002");
  assert.equal(book.earned.ron?.matchId, "game-006");
  assert.equal(book.earned.tsumo?.matchId, "game-006");
  assert.equal(book.earned.ten?.matchId, "game-010");
  assert.equal(book.earned.champion?.matchId, "game-010");
  assert.equal(book.earned.hundred?.matchId, "game-100");
  assert(!book.earned.lantern && !book.earned.comeback && !book.earned.company);
  assert.equal(await backfillHonors(f.store), 0);
  assert.deepEqual(await read(), book);
  const credited = await f.store.transaction((tx) =>
    tx.rows("SELECT user_id FROM player_honors"),
  );
  assert.deepEqual(
    credited.map((row) => row.user_id),
    [guest],
  );
});

import test from "node:test";
import assert from "node:assert/strict";
import {
  advanceResult,
  apply,
  createGame,
  draftGame,
  indicators,
  project,
  quad,
} from "../backend/src/engine.ts";
import { chooseBot } from "../backend/src/bot.ts";
import { replayEvent } from "../backend/src/history.ts";
import {
  eventLabel,
  indexReplay,
  replayState,
  startingPosition,
} from "../frontend/src/replay-state.ts";
import {
  BOT_POLICY_VERSION,
  SEATS,
  tileName,
  type Seat,
} from "../shared/types.ts";
import type { GameEvent } from "../shared/replay.ts";

function game(seed: number) {
  return createGame(
    "replay",
    quad((s) => ({
      memberId: String(s),
      userId: null,
      displayName: "玩家" + s,
      participantKind: "BOT",
      ready: true,
      connected: true,
      botLevel: s % 2 ? "STANDARD" : "BASIC",
      botPolicyVersion: BOT_POLICY_VERSION,
    })),
    undefined,
    Date.now(),
    seed,
  );
}
test("a failed draft discards all mutations without copying past replay entries", () => {
  const original = game(11);
  const snapshot = structuredClone(original);
  const draft = draftGame(original);
  assert.notEqual(draft.events, original.events);
  assert.equal(draft.events[0], original.events[0]);
  assert.notEqual(draft.players[0], original.players[0]);
  const seat = draft.window!.actorSeat;
  apply(draft, seat, chooseBot(project(draft, seat)));
  assert.ok(draft.events.length > original.events.length);
  draft.shuffled.reverse();
  draft.viewSeq[seat]++;
  draft.players[seat].points -= 1000;
  assert.deepEqual(original, snapshot);
  const deal = draft.events[0];
  assert.ok(deal.type === "DEAL");
  assert.deepEqual(deal.data.shuffled, snapshot.shuffled);
  assert.notEqual(deal.data.shuffled, original.shuffled);
});

test("replay follows every authoritative action of seeded matches, including riichi and kan", () => {
  const seen = new Set<string>();
  for (let seed = 1; seed <= 6; seed++) {
    const g = game(seed);
    let start = 0;
    while (g.phase !== "MATCH_RESULT") {
      const [hand] = indexReplay(g.events.slice(start).map(replayEvent));
      const state = replayState(hand, hand.steps.length - 1);
      assert.deepEqual(state.indicators, indicators(g));
      assert.equal(state.live, g.wall.length);
      assert.equal(state.kyotaku, g.kyotaku);
      assert.deepEqual(
        state.points,
        g.players.map((p) => p.points),
      );
      for (const s of SEATS) {
        const p = g.players[s],
          r = state.seats[s];
        assert.deepEqual(
          r.tiles,
          [...p.tiles].sort((a, b) => a - b),
        );
        assert.equal(r.drawn, p.drawn);
        assert.equal(r.riichi, p.riichi);
        assert.deepEqual(r.melds, p.melds);
        assert.deepEqual(
          r.discards.map((d) => d.discardId),
          p.discards.filter((d) => !d.claimedByMeldId).map((d) => d.discardId),
        );
      }
      if (g.phase === "HAND_RESULT") {
        assert.deepEqual(state.result, g.lastResult);
        start = g.events.length;
        advanceResult(g);
      } else {
        const seat = g.decisions.findIndex((d) => d && !d.choice) as Seat;
        apply(g, seat, chooseBot(project(g, seat)));
      }
    }
    for (const e of g.events) seen.add(e.type);
  }
  for (const type of [
    "RIICHI_ESTABLISHED",
    "KAN_COMMITTED",
    "DORA_REVEALED",
    "CALL_RESOLVED",
    "HAND_SETTLED",
  ])
    assert(seen.has(type), type);
});

test("a proposed added kan keeps the pon until committed, including on backward seeks", () => {
  const g = game(32);
  const handId = g.handId;
  const common = { handId, at: 0, eventId: "test" };
  const meld = {
    type: "PON" as const,
    tiles: [8, 9, 10],
    calledTile: 10,
    sourceSeat: 2 as Seat,
    sourceDiscardId: "d",
    addedTile: null,
    meldId: "m",
  };
  const events: GameEvent[] = [
    g.events[0],
    { ...common, type: "CALL_RESOLVED", data: { seat: 1, meld } },
    {
      ...common,
      type: "KAN_PROPOSED",
      data: {
        type: "KAKAN",
        seat: 1,
        tiles: [8, 9, 10, 11],
        baseMeldId: "m",
        robbableTile: 11,
      },
    },
    {
      ...common,
      type: "KAN_COMMITTED",
      data: {
        seat: 1,
        meld: { ...meld, type: "KAKAN", tiles: [8, 9, 10, 11], addedTile: 11 },
      },
    },
  ];
  const original = structuredClone(events);
  const [hand] = indexReplay(events);
  assert.equal(replayState(hand, 3).seats[1].melds.length, 1);
  assert.equal(replayState(hand, 3).seats[1].melds[0].type, "KAKAN");
  assert.deepEqual(replayState(hand, 2).seats[1].melds, [meld]);
  assert.equal(replayState(hand, 2).live, 70);
  assert.equal(replayState(hand, 3).live, 69);
  assert.deepEqual(events, original);
});

test("own seat is the default, a valid bookmark resumes and a hand link overrides it", () => {
  const g = game(12);
  const events = [
    ...g.events,
    ...g.events.map((e) => ({ ...e, handId: "later" })),
  ];
  const data = { viewerSeat: 3 as const };
  const hands = indexReplay(events);
  const saved = {
    handId: "later",
    viewerSeat: 2 as Seat,
    eventIndex: 3,
    updatedAt: 0,
  };
  assert.equal(startingPosition(data, hands).seat, 3);
  const restored = startingPosition(data, hands, undefined, saved);
  assert.deepEqual([restored.hand, restored.step, restored.seat], [1, 1, 2]);
  assert.deepEqual(startingPosition(data, hands, "later", saved), {
    hand: 1,
    step: 0,
    seat: 3,
    notice: "",
  });
  assert.equal(
    startingPosition(data, hands, undefined, { ...saved, eventIndex: 1 }).seat,
    3,
  );
  assert.throws(() => indexReplay([]), /缺少配牌/);
  const draw = g.events[1];
  assert(draw.type === "DRAW");
  assert(
    !eventLabel(draw, g.players, 3, false).includes(tileName(draw.data.tile)),
  );
  assert(
    eventLabel(draw, g.players, 0, false).includes(tileName(draw.data.tile)),
  );
  assert(
    eventLabel(draw, g.players, 3, true).includes(tileName(draw.data.tile)),
  );
});

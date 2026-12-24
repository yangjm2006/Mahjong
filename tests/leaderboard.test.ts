import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  LEADERBOARD_PAGE_SIZE,
  type LeaderboardScope,
} from "../shared/leaderboard.ts";
import { ensureSocialProfile } from "../backend/src/social/schema.ts";
import { fixture } from "./social-fixture.ts";

async function setup() {
  const f = await fixture();
  const viewer = (i: number) => ({
    userId: f.users[i].id,
    kind: "ACCOUNT" as const,
  });
  const board = (i: number, scope: LeaderboardScope = "global", page = 1) =>
    f.store.transaction((tx) =>
      f.social.leaderboard(tx, viewer(i), scope, page),
    );
  const profile = (i: number, rankKey: string) =>
    f.store.transaction((tx) =>
      f.social.playerProfile(tx, viewer(i), { rankKey }),
    );
  return { ...f, board, profile };
}

test("leaderboards rank visible accounts by current score, rerank friends and recheck profile access", async (t) => {
  const f = await setup();
  t.after(() => f.close());
  const { identity: guest } = await f.auth.createGuest("访客", randomUUID());
  await f.store.transaction(async (tx) => {
    for (const [id, score] of [
      [guest.userId, 2600],
      [f.users[0].id, 1030],
      [f.users[2].id, 1030],
      [f.users[3].id, 1210],
    ] as const)
      await tx.query("INSERT INTO player_ratings VALUES(?,?,1,?)", [
        id,
        score,
        f.now(),
      ]);
  });
  const list = await f.board(0);
  assert.deepEqual(
    list.items.map((p) => [p.displayName, p.rank, p.rating]),
    [
      ["用户3", 1, 1210],
      ["用户0", 2, 1030],
      ["用户2", 2, 1030],
      ["用户1", 4, 900],
    ],
  );
  assert.deepEqual(list.me, { rank: 2, page: 1, rating: 1030 });
  assert.equal((await f.profile(0, list.items[1].rankKey)).contact, undefined);
  const target = { rankKey: list.items[2].rankKey };
  await assert.rejects(f.social.sendRequest(f.ctx(1), target), {
    code: "PROFILE_UNAVAILABLE",
  });
  const request = await f.social.sendRequest(f.ctx(0), target);
  await f.social.requestAction(
    f.ctx(2),
    request.requestId,
    "ACCEPTED",
    request.version,
  );
  await f.friend(1, 0);
  const friends = await f.board(0, "friends");
  assert.deepEqual(
    friends.items.map((p) => [p.displayName, p.rank]),
    [
      ["用户0", 1],
      ["用户2", 1],
      ["用户1", 3],
    ],
  );
  assert.equal(friends.me?.rank, 1);
  assert.equal(
    (await f.profile(0, target.rankKey)).contact?.relationship,
    "FRIEND",
  );
  await f.social.block(f.ctx(2), f.uids[0]);
  assert.deepEqual(
    (await f.board(0)).items.map((p) => p.rank),
    [1, 2, 4],
  );
  assert.equal((await f.board(2)).visible, 3);
  assert.equal((await f.board(2)).total, 4);
  assert.equal((await f.board(0, "friends")).total, 2);
  await assert.rejects(f.profile(0, target.rankKey), {
    code: "PROFILE_UNAVAILABLE",
  });
  await assert.rejects(f.social.sendRequest(f.ctx(0), target), {
    code: "NOT_FOUND",
  });
  f.social.env.FRIENDS_ENABLED = "false";
  await assert.rejects(f.board(0, "friends"), { code: "FEATURE_DISABLED" });
  assert.equal((await f.board(0)).visible, 3);
});

test("a tie across pages retains a single rank and locates the viewer by position", async (t) => {
  const f = await setup();
  t.after(() => f.close());
  await f.store.transaction(async (tx) => {
    for (let n = 0; n < LEADERBOARD_PAGE_SIZE - 1; n++) {
      const id = "ranked-" + n;
      await tx.query(
        "INSERT INTO auth_users(user_id,display_name,kind,created_at) VALUES(?,?,'ACCOUNT',?)",
        [id, id, f.now()],
      );
      await tx.query(
        "INSERT INTO auth_accounts SELECT ?,?,?,email_verified_at,password_hash,auth_version,updated_at FROM auth_accounts WHERE user_id=?",
        [id, id + "@example.com", id + "@example.com", f.users[0].id],
      );
      await ensureSocialProfile(tx, id);
      await tx.query("INSERT INTO player_ratings VALUES(?,1100,2,?)", [
        id,
        f.now(),
      ]);
    }
  });
  const first = await f.board(1);
  assert.equal(first.items.length, LEADERBOARD_PAGE_SIZE);
  assert.equal(first.items.at(-1)?.displayName, "用户0");
  assert(!first.items.some((p) => p.mine));
  assert.deepEqual(first.me, {
    rank: LEADERBOARD_PAGE_SIZE,
    page: 2,
    rating: 900,
  });
  const second = await f.board(1, "global", 2);
  assert.deepEqual(
    second.items.map((p) => p.displayName),
    ["用户1", "用户2", "用户3"],
  );
  assert(second.items.every((p) => p.rank === LEADERBOARD_PAGE_SIZE));
  assert(second.items[0].mine);
  assert.equal((await f.board(1, "global", 3)).page, 1);
});

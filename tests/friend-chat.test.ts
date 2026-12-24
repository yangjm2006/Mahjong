import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fixture } from "./social-fixture.ts";
import { CHAT_MAX_LENGTH, CHAT_PAGE_SIZE } from "../shared/chat.ts";
import { EMOTE_IDS, emotePreview } from "../shared/emotes.ts";
import { migrateSocial } from "../backend/src/social/schema.ts";

const code = (expected: string) => (e: { code: string }) => e.code === expected;
type Fixture = Awaited<ReturnType<typeof fixture>>;
async function chat(f: Fixture, me = 0, peer = 1) {
  const s = await f.social.snapshot(f.ctx(me));
  return s.friends.find((x) => x.uid === f.uids[peer])!.chat!;
}

test("私聊只对好友双方开放，重试不重复，回执、审计与推送不存正文", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  await f.friend(0, 1);
  const { id } = await chat(f);
  const key = f.ctx(0);
  const text = "灯下见🀄\n<em>就坐</em>";
  for (const ctx of [f.ctx(2), f.ctx(3)]) {
    await assert.rejects(
      f.social.sendMessage(ctx, id, "冒名"),
      code("CHAT_UNAVAILABLE"),
    );
    await assert.rejects(f.social.messages(ctx, id), code("CHAT_UNAVAILABLE"));
    await assert.rejects(
      f.social.readMessages(ctx, id, 1),
      code("CHAT_UNAVAILABLE"),
    );
  }
  await assert.rejects(
    f.social.messages({ ...f.ctx(0), tokenHash: null }, id),
    code("UNAUTHENTICATED"),
  );
  const results = await Promise.all(
    [0, 1].map(() => f.social.sendMessage(key, id, "  " + text + "  ")),
  );
  assert.deepEqual(results, [{ seq: 1 }, { seq: 1 }]);
  await assert.rejects(
    f.social.sendMessage(key, id, "不同消息"),
    code("REQUEST_ID_CONFLICT"),
  );
  const incoming = await f.social.messages(f.ctx(1), id);
  assert.deepEqual(incoming.items, [
    { text, seq: 1, mine: false, sentAt: f.now() },
  ]);
  assert.equal((await f.social.messages(f.ctx(0), id)).items[0].mine, true);
  assert.equal((await chat(f, 1, 0)).unread, 1);
  assert.equal((await chat(f)).unread, 0);
  const outsider = await f.social.snapshot(f.ctx(2));
  assert.equal(outsider.counts.messages, 0);
  assert(!JSON.stringify(outsider).includes("灯下见"));
  for (const table of ["social_receipts", "social_audit"]) {
    const rows = await f.store.transaction((tx) =>
      tx.rows("SELECT * FROM " + table),
    );
    assert(!JSON.stringify(rows).includes("灯下见"));
  }
  assert(!JSON.stringify(f.published).includes("灯下见"));
});

test("旧私聊升级后保留原文，狐狸表情可离线收取、预览、去重及已读", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  await f.friend(0, 1);
  const { id } = await chat(f);
  await f.social.sendMessage(f.ctx(0), id, "[比心]");
  await f.store.transaction(async (tx) => {
    await tx.query("ALTER TABLE friend_messages DROP COLUMN emote_id");
    await migrateSocial(tx, f.now());
  });
  await assert.rejects(
    f.social.sendMessage(f.ctx(2), id, { emote: "wave" }),
    code("CHAT_UNAVAILABLE"),
  );
  for (const emote of EMOTE_IDS) {
    const key = f.ctx(0);
    const receipt = await f.social.sendMessage(key, id, { emote });
    assert.deepEqual(await f.social.sendMessage(key, id, { emote }), receipt);
    await assert.rejects(
      f.social.sendMessage(key, id, emotePreview(emote)),
      code("REQUEST_ID_CONFLICT"),
    );
    assert.equal((await chat(f, 1, 0)).last?.preview, emotePreview(emote));
  }
  await f.store.transaction((tx) => migrateSocial(tx, f.now()));
  const { items } = await f.social.messages(f.ctx(1), id);
  assert.equal(items[0].text, "[比心]");
  assert.equal(items[0].emote, undefined);
  assert.deepEqual(
    items.slice(1).map((m) => m.emote),
    EMOTE_IDS,
  );
  assert.deepEqual(
    items.slice(1).map((m) => m.text),
    EMOTE_IDS.map(emotePreview),
  );
  assert.equal((await chat(f, 1, 0)).unread, items.length);
  await f.social.readMessages(f.ctx(1), id, items.length);
  assert.equal((await chat(f)).peerReadThrough, items.length);
  assert.equal((await chat(f, 1, 0)).unread, 0);
  await f.social.block(f.ctx(1), f.uids[0]);
  await assert.rejects(
    f.social.sendMessage(f.ctx(0), id, { emote: "wave" }),
    code("CHAT_UNAVAILABLE"),
  );
});

test("会话按序号分页，离线积压和并发双向发送无遗漏，已读只推进到已展示的位置", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  await f.friend(0, 1);
  const { id } = await chat(f);
  await Promise.all(
    Array.from({ length: CHAT_PAGE_SIZE + 6 }, (_, i) =>
      f.social.sendMessage(f.ctx(i % 2), id, "消息" + i),
    ),
  );
  const last = await f.social.messages(f.ctx(1), id);
  assert.equal(last.items.length, CHAT_PAGE_SIZE);
  assert(last.hasEarlier && !last.hasLater);
  const first = await f.social.messages(f.ctx(1), id, {
    before: last.items[0].seq,
  });
  assert.equal(first.hasEarlier, false);
  assert.deepEqual(
    [...first.items, ...last.items].map((m) => m.text),
    Array.from({ length: 36 }, (_, i) => "消息" + i),
  );
  const next = await f.social.messages(f.ctx(1), id, { after: 1 });
  assert(next.hasLater);
  assert.equal(next.items[0].seq, 2);
  assert.equal((await chat(f, 1, 0)).unread, 18);
  await f.social.sendMessage(f.ctx(0), id, "刚到");
  await f.social.readMessages(f.ctx(1), id, 36);
  await f.social.readMessages(f.ctx(1), id, 1);
  await assert.rejects(
    f.social.readMessages(f.ctx(1), id, 38),
    code("INVALID_READ_POSITION"),
  );
  assert.equal((await chat(f)).peerReadThrough, 36);
  assert.equal((await chat(f, 1, 0)).unread, 1);
  assert.equal((await chat(f, 1, 0)).last?.preview, "刚到");
  assert.equal((await f.social.snapshot(f.ctx(1))).counts.total, 1);
  await f.social.readMessages(f.ctx(1), id, 37);
  assert.equal((await chat(f, 1, 0)).unread, 0);
  assert.equal((await chat(f)).unread, 18);
});

test("解除好友和屏蔽时关闭会话，重新添加不会恢复旧会话或接收旧草稿", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  await f.friend(0, 1);
  const { id } = await chat(f);
  await f.social.sendMessage(f.ctx(0), id, "原来的会话");
  await f.social.deleteFriend(f.ctx(1), f.uids[0]);
  await assert.rejects(
    f.social.messages(f.ctx(0), id),
    code("CHAT_UNAVAILABLE"),
  );
  f.advance(86400001);
  await f.friend(0, 1);
  const next = await chat(f);
  assert.notEqual(next.id, id);
  assert.equal(next.last, null);
  await assert.rejects(
    f.social.sendMessage(f.ctx(1), id, "旧草稿"),
    code("CHAT_UNAVAILABLE"),
  );
  await f.social.sendMessage(f.ctx(0), next.id, "又见面了");
  await f.social.block(f.ctx(1), f.uids[0]);
  await assert.rejects(
    f.social.messages(f.ctx(1), next.id),
    code("CHAT_UNAVAILABLE"),
  );
  await assert.rejects(
    f.social.sendMessage(f.ctx(0), next.id, "屏蔽后"),
    code("CHAT_UNAVAILABLE"),
  );
  assert.equal((await f.social.snapshot(f.ctx(1))).counts.total, 0);
  await f.store.transaction(async (tx) => {
    for (const name of ["friend_chats", "friend_messages"])
      assert.equal(
        Number((await tx.one("SELECT COUNT(*) AS n FROM " + name))?.n),
        0,
      );
  });
});

test("老好友迁移幂等，限制发送速率和 Unicode 长度，可以独立关闭聊天", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  await f.store.transaction(async (tx) => {
    await tx.query(
      "INSERT INTO friendships(pair_key,low_id,high_id,created_at) VALUES(?,?,?,?)",
      [randomUUID(), f.users[0].id, f.users[1].id, f.now()],
    );
    await migrateSocial(tx, f.now());
  });
  const { id } = await chat(f);
  for (const bad of [
    "   ",
    "\u200b",
    "\0",
    "\udc00",
    "🀄".repeat(CHAT_MAX_LENGTH + 1),
  ]) {
    await assert.rejects(
      f.social.sendMessage(f.ctx(0), id, bad),
      code("INVALID_MESSAGE"),
    );
  }
  await f.social.sendMessage(f.ctx(0), id, "🀄".repeat(CHAT_MAX_LENGTH));
  await f.store.transaction((tx) => migrateSocial(tx, f.now()));
  assert.equal((await chat(f)).id, id);
  assert.equal((await f.social.messages(f.ctx(1), id)).items.length, 1);
  f.social.limits.messageMinute = 1;
  await assert.rejects(
    f.social.sendMessage(f.ctx(0), id, "频率"),
    code("SOCIAL_RATE_LIMITED"),
  );
  f.advance(60001);
  await f.social.sendMessage(f.ctx(0), id, "可以了");
  f.social.env.FRIEND_CHAT_ENABLED = "false";
  await assert.rejects(
    f.social.messages(f.ctx(0), id),
    code("FEATURE_DISABLED"),
  );
  await assert.rejects(
    f.social.sendMessage(f.ctx(0), id, "停用"),
    code("FEATURE_DISABLED"),
  );
  assert.equal((await f.social.snapshot(f.ctx(1))).counts.messages, 0);
  assert.equal((await f.social.snapshot(f.ctx(1))).friends[0].chat, undefined);
});

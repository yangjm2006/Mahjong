import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fixture } from "./social-fixture.ts";
import { TableChat, tableSendSchema } from "../backend/src/table-chat.ts";
import { createTableSession } from "../frontend/src/table-chat-session.ts";
import {
  TABLE_CHAT_COOLDOWN,
  TABLE_PHRASES,
  TABLE_EMOTES,
  tableText,
  type TableMessage,
} from "../shared/table-chat.ts";

test("牌桌校验快捷语和表情白名单，不接受发送者或外部资源", () => {
  const scope = {
    roomId: "r",
    memberId: "m",
    lobbyGeneration: 1,
    bindingId: "b",
  };
  const valid = (content: unknown) =>
    tableSendSchema.safeParse({ ...scope, content }).success;
  for (const id of Object.keys(TABLE_PHRASES))
    assert(valid({ kind: "phrase", id }));
  for (const id of Object.keys(TABLE_EMOTES))
    assert(valid({ kind: "emote", id }));
  for (const content of [
    { kind: "emote", id: "../a.svg" },
    { kind: "emote", id: "toString" },
    { kind: "phrase", id: "fake" },
    { kind: "text", text: "a", sender: "b" },
  ])
    assert(!valid(content));
  assert.equal(tableText("  你\r\n好  ").text, "你 好");
  assert.equal(tableText("🀄".repeat(80)).error, "");
  for (const s of ["🀄".repeat(81), "\u200b", "\x00", "\udc00", "\u202eabc"])
    assert(tableText(s).error);
});

test("客户端只保留本桌最近 50 条，忽略重复和跨桌消息，续桌不沿用草稿或已读位置", () => {
  const scope = { roomId: "r", lobbyGeneration: 2, memberId: "me" };
  const session = createTableSession(scope);
  const message: TableMessage = {
    roomId: "r",
    lobbyGeneration: 2,
    sender: { memberId: "other", displayName: "秋山" },
    sentAt: 0,
    content: { kind: "emote", id: "tea" },
    id: "0",
  };
  let changes = 0;
  const unsubscribe = session.subscribe(() => changes++);
  session.receive({ ...message, roomId: "another" });
  session.receive({ ...message, lobbyGeneration: 1 });
  assert.equal(session.snapshot().length, 0);
  session.receive(message);
  session.receive(message);
  assert.equal(changes, 1);
  unsubscribe();
  for (let i = 1; i <= 50; i++) session.receive({ ...message, id: String(i) });
  assert.equal(changes, 1);
  assert.equal(session.snapshot().length, 50);
  assert.equal(session.snapshot()[0].id, "1");
  assert.equal(session.snapshot().at(-1)?.id, "50");
  session.draft = "下回见";
  session.readId = "50";
  const next = createTableSession({ ...scope, lobbyGeneration: 3 });
  next.receive(message);
  assert.deepEqual(next.snapshot(), []);
  assert.equal(next.draft, "");
  assert.equal(next.readId, "");
});

test("同桌只投递给未互相屏蔽的人，去重、限频，拒绝旧席位和旧轮次", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const room = await f.room([0, 1, 2]);
  const chat = new TableChat(f.store, f.now);
  const messages: [string, TableMessage][] = [];
  const deliver = (to: string, m: TableMessage) => messages.push([to, m]);
  const actor = f.users[0].id;
  const payload = {
    roomId: room.roomId,
    memberId: room.slots[0]!.memberId,
    bindingId: "b",
    lobbyGeneration: 1,
    content: { kind: "text" as const, text: " 灯下见 " },
  };
  const send = (id = randomUUID()) =>
    chat.send(actor, room, structuredClone(payload), id, deliver);
  await f.social.block(f.ctx(1), f.uids[0]);
  const request = randomUUID();
  const receipt = await send(request);
  assert.deepEqual(await send(request), receipt);
  assert.deepEqual(
    messages.map(([to]) => to),
    [actor, f.users[2].id],
  );
  assert.deepEqual(messages[0][1].content, { kind: "text", text: "灯下见" });
  assert(!JSON.stringify(messages[0][1]).includes(actor));
  assert.equal(messages[0][1].sender.displayName, room.slots[0]?.displayName);
  await assert.rejects(send(), { code: "TABLE_CHAT_LIMIT" });
  f.advance(TABLE_CHAT_COOLDOWN);
  await f.social.block(f.ctx(0), f.uids[2]);
  await send();
  assert.equal(messages.length, 3);
  for (const change of [
    { roomId: "other" },
    { memberId: "other" },
    { lobbyGeneration: 2 },
  ]) {
    await assert.rejects(
      chat.send(actor, room, { ...payload, ...change }, randomUUID(), deliver),
      { code: "TABLE_CHAT_UNAVAILABLE" },
    );
  }
  for (let i = 2; i < 20; i++) {
    f.advance(TABLE_CHAT_COOLDOWN);
    await send();
  }
  f.advance(TABLE_CHAT_COOLDOWN);
  await assert.rejects(send(), { code: "TABLE_CHAT_LIMIT" });
  f.advance(61000);
  chat.cleanup();
  await send();
  room.status = "FINISHED";
  await assert.rejects(send(), { code: "TABLE_CHAT_UNAVAILABLE" });
  assert(!JSON.stringify(await f.store.list("room")).includes("灯下见"));
});

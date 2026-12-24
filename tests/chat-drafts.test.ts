import test from "node:test";
import assert from "node:assert/strict";
import { createChatDrafts } from "../frontend/src/chat-drafts.ts";

test("草稿按会话和登录身份隔离，重复点击只发一次，移除后延迟失败不会恢复旧草稿", async (t) => {
  const drafts = createChatDrafts();
  const other = createChatDrafts();
  drafts.edit("a", "今晚开桌");
  drafts.edit("b", "明天再约");
  assert.equal(other.snapshot().size, 0);
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const requests = t.mock.method(globalThis, "fetch", async () => {
    await held;
    throw new Error("disconnected");
  });
  const first = drafts.send("a");
  assert(drafts.snapshot().get("a")?.sending);
  await drafts.send("a");
  assert.equal(requests.mock.callCount(), 1);
  drafts.retain(new Set(["b"]));
  release();
  await first;
  assert(!drafts.snapshot().has("a"));
  assert.equal(drafts.snapshot().get("b")?.text, "明天再约");
  drafts.retain(new Set());
  assert.equal(drafts.snapshot().size, 0);
});

test("表情和文字草稿独立重试，取消、切换会话与移除好友不误发", async (t) => {
  const drafts = createChatDrafts();
  const keys: string[] = [];
  const bodies: unknown[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: string, options: RequestInit) => {
      keys.push(new Headers(options.headers).get("Idempotency-Key")!);
      bodies.push(JSON.parse(String(options.body)));
      if ([1, 2, 5].includes(keys.length)) throw Error("interrupted");
      return Response.json({ data: { seq: keys.length } });
    },
  );
  drafts.edit("a", "留给文字的草稿");
  drafts.edit("b", "另一人");
  await drafts.send("a");
  await drafts.send("a", "bow");
  assert(drafts.snapshot().get("a")?.emote?.error);
  await drafts.send("a", "wave");
  assert.equal(keys.length, 2);
  await drafts.send("a", "bow");
  assert.equal(drafts.snapshot().get("a")?.text, "留给文字的草稿");
  assert.equal(drafts.snapshot().get("b")?.text, "另一人");
  await drafts.send("a");
  assert.equal(keys[0], keys[3]);
  assert.equal(keys[1], keys[2]);
  assert.notEqual(keys[0], keys[1]);
  assert.deepEqual(bodies, [
    { text: "留给文字的草稿" },
    { emote: "bow" },
    { emote: "bow" },
    { text: "留给文字的草稿" },
  ]);
  await drafts.send("b", "tea");
  drafts.dismissEmote("b");
  assert.equal(drafts.snapshot().get("b")?.text, "另一人");
  assert(!drafts.snapshot().get("b")?.emote);
  const pending = drafts.send("a", "wave");
  drafts.retain(new Set(["b"]));
  await pending;
  assert(!drafts.snapshot().has("a"));
});

test("断网或响应损坏后原文重试沿用幂等键，改写内容后分配新键", async (t) => {
  const drafts = createChatDrafts();
  const keys: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (url: string, options: RequestInit) => {
      assert.equal(url, "/api/v2/chats/a/messages");
      keys.push(new Headers(options.headers).get("Idempotency-Key")!);
      if (keys.length === 1) throw Error("interrupted");
      if (keys.length === 2) return new Response("truncated");
      if (keys.length === 3) return new Response(null, { status: 502 });
      return Response.json({ data: { seq: 2 } });
    },
  );
  drafts.edit("a", "晚上见");
  for (let i = 0; i < 3; i++) {
    await drafts.send("a");
    assert(drafts.snapshot().get("a")?.error);
  }
  assert(keys[0]);
  assert.equal(new Set(keys).size, 1);
  drafts.edit("a", "明天见");
  assert.equal(await drafts.send("a"), 2);
  assert.notEqual(keys[3], keys[0]);
  assert.equal(drafts.snapshot().size, 0);
});

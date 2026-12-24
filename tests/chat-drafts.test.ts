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

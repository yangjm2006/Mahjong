import test from "node:test";
import assert from "node:assert/strict";
import { api, createMutationClient, readAPI } from "../frontend/src/api.ts";
import { shareText } from "../frontend/src/share.ts";
import { createReplayBookmarks } from "../frontend/src/replay-bookmarks.ts";

test("reopening a replay waits for its pending writes, while other matches can load immediately", async (t) => {
  const bookmarks = createReplayBookmarks(() => true);
  const writes: number[] = [];
  let release!: () => void;
  const held = new Promise<void>((done) => {
    release = done;
  });
  let eventIndex = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (init.method === "PUT") {
      const index = JSON.parse(String(init.body)).eventIndex;
      writes.push(index);
      if (index === 1) {
        await held;
        throw Error("interrupted");
      }
      eventIndex = index;
    }
    return Response.json({
      data: url.includes("/other/") ? null : { eventIndex },
    });
  });
  const signal = new AbortController().signal;
  const position = { handId: "hand", eventIndex: 1, viewerSeat: 2 as const };
  const first = assert.rejects(bookmarks.write("game", position));
  const second = bookmarks.write("game", { ...position, eventIndex: 9 });
  const nextOpen = bookmarks.read("game", signal);
  assert.equal(await bookmarks.read("other", signal), null);
  assert.deepEqual(writes, [1]);
  release();
  await Promise.all([first, second]);
  assert.equal((await nextOpen)?.eventIndex, 9);
  assert.deepEqual(writes, [1, 9]);
});

test("old replay screens never send queued writes or reads under a new identity", async (t) => {
  let current = true;
  const bookmarks = createReplayBookmarks(() => current);
  const sent = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ data: null }),
  );
  const value = { handId: "hand", eventIndex: 1, viewerSeat: 1 as const };
  const first = bookmarks.write("game", value);
  const second = bookmarks.write("game", { ...value, eventIndex: 5 });
  const read = bookmarks.read("game", new AbortController().signal);
  current = false;
  await Promise.all([first, second]);
  assert.equal(await read, null);
  assert.equal(sent.mock.callCount(), 1);
});

test("sharing never overwrites the clipboard on cancel, with manual fallback if writing is denied", async () => {
  const writes: string[] = [];
  const link = "https://m.example/preview/?friend=100002";
  const clipboard = {
    writeText: async (text: string) => {
      writes.push(text);
    },
  };
  assert.equal(
    await shareText(link, "好友", {
      clipboard,
      share: async () => {
        throw new DOMException("cancel", "AbortError");
      },
    }),
    "cancelled",
  );
  assert.equal(
    await shareText(link, "好友", {
      clipboard,
      share: async (data) => {
        assert.equal(data.url, link);
      },
    }),
    "shared",
  );
  assert.deepEqual(writes, []);
  assert.equal(
    await shareText(link, "好友", {
      clipboard,
      share: async () => {
        throw new Error("disabled");
      },
    }),
    "copied",
  );
  assert.deepEqual(writes, [link]);
  assert.equal(await shareText(link, undefined, {}), "manual");
  assert.equal(
    await shareText(link, undefined, {
      clipboard: {
        writeText: async () => {
          throw new Error("denied");
        },
      },
    }),
    "manual",
  );
});

test("manual retries reuse the same key only for an unresolved and unchanged operation", async (t) => {
  const mutation = createMutationClient();
  const keys: string[] = [];
  const results = [0, 502, 200, 409, 200, 0, 0, 200, 200];
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: string, init: RequestInit) => {
      const key = new Headers(init.headers).get("Idempotency-Key");
      assert(key);
      keys.push(key);
      const status = results.shift()!;
      if (!status) throw Error("lost after commit");
      if (status === 502) return new Response("bad gateway", { status });
      if (status === 409)
        return Response.json({ error: { message: "版本过期" } }, { status });
      return Response.json({ data: true });
    },
  );
  const submit = () => mutation("/rooms", { format: "EAST_ONLY" });
  await assert.rejects(submit());
  await assert.rejects(submit());
  assert.equal(await submit(), true);
  await assert.rejects(submit(), /版本过期/);
  await submit();
  assert.equal(keys[0], keys[1]);
  assert.equal(keys[1], keys[2]);
  assert.notEqual(keys[2], keys[3]);
  assert.notEqual(keys[3], keys[4]);
  await assert.rejects(submit());
  await assert.rejects(mutation("/rooms", { format: "HANCHAN" }));
  await createMutationClient()("/rooms", { format: "HANCHAN" });
  await mutation("/rooms", { format: "HANCHAN" });
  assert.notEqual(keys[5], keys[6]);
  assert.notEqual(keys[6], keys[7]);
  assert.equal(keys[6], keys[8]);
});

test("API responses distinguish a missing envelope from valid null and false data", async () => {
  for (const data of [null, false, 0, [], { a: "b" }])
    assert.deepEqual(await readAPI(Response.json({ data })), data);
  for (const response of [
    Response.json({}),
    Response.json(null),
    new Response("<html>login</html>"),
    new Response(null, { status: 204 }),
    Response.json({ data: "wrong" }, { status: 500 }),
  ])
    await assert.rejects(readAPI(response), {
      code: "INVALID_RESPONSE",
      status: response.status,
    });
});

test("API failures preserve business errors and localize non-JSON proxy responses", async () => {
  const error = { code: "ROOM_FULL", message: "这桌已经坐满了" };
  await assert.rejects(readAPI(Response.json({ error }, { status: 409 })), {
    ...error,
    status: 409,
  });
  await assert.rejects(readAPI(Response.json({ data: 1, error })), error);
  await assert.rejects(
    readAPI(new Response("<html>too large</html>", { status: 413 })),
    {
      code: "PAYLOAD_TOO_LARGE",
      status: 413,
      message: "文件太大，没能传上去",
    },
  );
});

test("network failures distinguish ambiguous writes, interrupted reads and explicit aborts", async (t) => {
  const failed = t.mock.method(globalThis, "fetch", async () => {
    throw new TypeError("offline");
  });
  await assert.rejects(api("/me"), {
    code: "NETWORK_ERROR",
    message: /连接中断/,
  });
  await assert.rejects(api("/rooms", "POST", {}), {
    code: "NETWORK_ERROR",
    message: /刷新确认/,
  });
  assert.equal(failed.mock.calls.length, 2, "never blindly retry a write");
  const signal = AbortSignal.abort();
  await assert.rejects(api("/me", "GET", undefined, {}, { signal }), TypeError);
  const interrupted = new Response(
    new ReadableStream({
      start(controller) {
        controller.error(new DOMException("canceled", "AbortError"));
      },
    }),
  );
  await assert.rejects(readAPI(interrupted), { name: "AbortError" });
});

import test from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { DatabaseSync } from "node:sqlite";
import { io, type Socket } from "socket.io-client";
import type { MatchFound, PublicLobby, Room } from "../shared/types.ts";

const origin = "http://127.0.0.1:3141",
  dir = mkdtempSync(join(tmpdir(), "mahjong-lobby-"));
let child: ChildProcess;
let output = "";

class Client {
  cookie = "";
  userId = "";
  bindingId = "";
  socket!: Socket;
  lobby: PublicLobby | null = null;
  found: MatchFound | null = null;
  async api(method: string, path: string, body?: unknown) {
    const r = await fetch(origin + "/api/v2" + path, {
      method,
      headers: {
        Origin: origin,
        Cookie: this.cookie,
        "Content-Type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const c = r.headers.get("set-cookie");
    if (c) this.cookie = c.split(";")[0];
    return { status: r.status, ...(await r.json()) };
  }
  emit(event: string, payload: unknown): Promise<any> {
    return new Promise((res, rej) =>
      this.socket
        .timeout(5000)
        .emit(
          event,
          { protocolVersion: "2.0", requestId: crypto.randomUUID(), payload },
          (e: Error, r: any) => (e ? rej(e) : res(r)),
        ),
    );
  }
  async login(name: string) {
    const r = await this.api("POST", "/sessions/guest", { displayName: name });
    assert.equal(r.status, 200);
    this.userId = r.data.userId;
    this.socket = io(origin + "/game", {
      transports: ["websocket"],
      extraHeaders: { Cookie: this.cookie, Origin: origin },
      auth: { protocolVersion: "2.0" },
      reconnection: false,
    });
    await new Promise<void>((res, rej) => {
      this.socket.once("connect", () => res());
      this.socket.once("connect_error", rej);
    });
    this.socket.on("lobby:rooms", (l: PublicLobby) => (this.lobby = l));
    this.socket.on("match:found", (m: MatchFound) => (this.found = m));
    const claim = await this.emit("session:claim", { takeover: false });
    assert(claim.ok);
    this.bindingId = claim.data.bindingId;
  }
}
const clients: Client[] = [];
async function login(name: string) {
  const c = new Client();
  clients.push(c);
  await c.login(name);
  return c;
}
async function until<T>(fn: () => T | null | undefined | false, ms = 5000) {
  for (let t = 0; t < ms; t += 50) {
    const v = fn();
    if (v) return v;
    await delay(50);
  }
  throw Error("timed out\n" + output);
}

test.before(async () => {
  child = spawn(
    process.execPath,
    ["--import", "tsx", "backend/src/server.ts"],
    {
      cwd: resolve("."),
      env: {
        PATH: process.env.PATH,
        DATABASE_URL: "",
        PORT: "3141",
        HOST: "127.0.0.1",
        NODE_ENV: "test",
        FAST_TEST: "1",
        MATCH_BOT_FILL_MS: "1500",
        SQLITE_PATH: join(dir, "db.sqlite"),
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  child.stdout!.on("data", (b) => (output += b));
  child.stderr!.on("data", (b) => (output += b));
  for (let i = 0; i < 150; i++) {
    try {
      if ((await fetch(origin + "/healthz")).ok) return;
    } catch {}
    await delay(50);
  }
  throw Error("Server failed: " + output);
});
test.after(async () => {
  for (const c of clients) c.socket?.disconnect();
  const exited = new Promise<void>((r) => child.once("exit", () => r()));
  child.kill("SIGTERM");
  await exited;
  rmSync(dir, { recursive: true, force: true });
});

test("牌桌消息只发给当前席位，游客可发送，离桌后旧订阅不再收发", async () => {
  const [a, b, c] = await Promise.all(["桌主", "同桌", "大厅"].map(login));
  const r: Room = (
    await a.api("POST", "/rooms", {
      format: "EAST_ONLY",
      rulesetId: "riichi-4p-v1.0",
      timePresetId: "standard-v1",
      visibility: "PUBLIC",
    })
  ).data;
  const seats: Room = (await b.api("POST", "/rooms/" + r.roomId + "/join", {}))
    .data;
  await c.emit("lobby:watch", { watch: true });
  await b.emit("room:watch", { roomId: r.roomId });
  const received: any[][] = [[], [], []];
  [a, b, c].forEach((client, i) =>
    client.socket.on("table:message", (m) => received[i].push(m)),
  );
  const payload = {
    roomId: r.roomId,
    lobbyGeneration: r.lobbyGeneration,
    bindingId: a.bindingId,
    memberId: r.slots[0]!.memberId,
    content: { kind: "emote", id: "wave" },
  };
  const fromB = {
    ...payload,
    bindingId: b.bindingId,
    memberId: seats.slots.find((m) => m?.userId === b.userId)!.memberId,
  };
  assert.equal(
    (await c.emit("table:send", { ...payload, bindingId: c.bindingId })).error
      .code,
    "TABLE_CHAT_UNAVAILABLE",
  );
  assert.equal(
    (await a.emit("table:send", { ...payload, bindingId: "stale" })).error.code,
    "CONTROL_REVOKED",
  );
  assert.equal(
    (await a.emit("table:send", { ...payload, sender: "冒名" })).error.code,
    "INVALID_PAYLOAD",
  );
  assert((await a.emit("table:send", payload)).ok);
  await until(() => received[1].length);
  assert.deepEqual(received[0], received[1]);
  assert.equal(received[1][0].sender.displayName, "桌主");
  assert.equal(received[1][0].content.id, "wave");
  await b.api("POST", "/rooms/" + r.roomId + "/leave", { lobbyGeneration: 1 });
  assert.equal(
    (await b.emit("table:send", fromB)).error.code,
    "TABLE_CHAT_UNAVAILABLE",
  );
  await delay(1550);
  assert(
    (
      await a.emit("table:send", {
        ...payload,
        content: { kind: "text", text: "仅桌主能看到" },
      })
    ).ok,
  );
  await a.api("POST", "/rooms/" + r.roomId + "/leave", { lobbyGeneration: 1 });
  await delay(50);
  assert.deepEqual(
    received.map((x) => x.length),
    [2, 1, 0],
  );
});

test("public rooms are listed live and anyone can sit, taking a bot's seat", async () => {
  const host = await login("房主"),
    watcher = await login("路人"),
    late = await login("后来者");
  const lobby = await watcher.emit("lobby:watch", { watch: true });
  assert(lobby.ok);
  assert.equal(lobby.data.rooms.length, 0);
  assert(lobby.data.online >= 3);

  let r: Room = (
    await host.api("POST", "/rooms", {
      format: "EAST_ONLY",
      rulesetId: "riichi-4p-v1.0",
      timePresetId: "standard-v1",
      visibility: "PUBLIC",
    })
  ).data;
  assert.equal(r.visibility, "PUBLIC");
  const listed = await until(() =>
    watcher.lobby?.rooms.find((x) => x.roomId === r.roomId),
  );
  assert.equal(listed.openSeats, 3);
  assert.equal(listed.seats[0]?.host, true);
  // The public list never leaks private identifiers.
  assert(!JSON.stringify(watcher.lobby).includes(host.userId));
  assert(!JSON.stringify(watcher.lobby).includes(r.inviteCode));

  // Fill the remaining seats with bots: the table stays joinable.
  for (const s of [1, 2, 3])
    r = (
      await host.api("PUT", `/rooms/${r.roomId}/slots/${s}/bot`, {
        botLevel: "STANDARD",
        expectedRoomVersion: r.roomVersion,
        lobbyGeneration: r.lobbyGeneration,
      })
    ).data;
  const joined = await watcher.api("POST", `/rooms/${r.roomId}/join`, {});
  assert.equal(joined.status, 200);
  assert.equal(
    joined.data.slots.filter((m: any) => m?.participantKind === "HUMAN").length,
    2,
  );
  await until(
    () =>
      watcher.lobby?.rooms.find((x) => x.roomId === r.roomId)?.openSeats === 2,
  );

  // Going private removes it from the lobby and blocks direct joins.
  r = joined.data;
  const hidden = await host.api("PUT", `/rooms/${r.roomId}/visibility`, {
    visibility: "PRIVATE",
    expectedRoomVersion: r.roomVersion,
    lobbyGeneration: r.lobbyGeneration,
  });
  assert.equal(hidden.status, 200);
  await until(
    () =>
      watcher.lobby && !watcher.lobby.rooms.some((x) => x.roomId === r.roomId),
  );
  const refused = await late.api("POST", `/rooms/${r.roomId}/join`, {});
  assert.equal(refused.status, 404);

  // A non-host cannot change visibility.
  const notHost = await watcher.api("PUT", `/rooms/${r.roomId}/visibility`, {
    visibility: "PUBLIC",
    expectedRoomVersion: hidden.data.roomVersion,
    lobbyGeneration: hidden.data.lobbyGeneration,
  });
  assert.equal(notHost.status, 403);
  for (const c of [host, watcher])
    await c.api("POST", `/rooms/${r.roomId}/leave`, {
      lobbyGeneration: r.lobbyGeneration,
    });
});

test("four queued players are matched straight into a running game", async () => {
  const cs = await Promise.all(
    ["甲", "乙", "丙", "丁"].map((n) => login("匹配" + n)),
  );
  for (const c of cs) {
    const q = await c.api("POST", "/match/queue", { format: "HANCHAN" });
    assert.equal(q.status, 200);
    assert.equal(q.data.queued, true);
  }
  const found = await Promise.all(cs.map((c) => until(() => c.found)));
  assert.equal(new Set(found.map((f) => f.matchId)).size, 1);
  const room: Room = (await cs[0].api("GET", "/rooms/" + found[0].roomId)).data;
  assert.equal(room.status, "PLAYING");
  assert.equal(room.config.format, "HANCHAN");
  assert.equal(room.visibility, "PRIVATE");
  assert(room.slots.every((m) => m?.participantKind === "HUMAN"));
  const messages: unknown[] = [];
  for (const c of cs) c.socket.on("table:message", (m) => messages.push(m));
  assert(
    (
      await cs[0].emit("table:send", {
        bindingId: cs[0].bindingId,
        roomId: room.roomId,
        memberId: room.slots.find((m) => m?.userId === cs[0].userId)!.memberId,
        lobbyGeneration: room.lobbyGeneration,
        content: { kind: "phrase", id: "hello" },
      })
    ).ok,
  );
  await until(() => messages.length === 4);
  const status = await cs[1].api("GET", "/match/queue");
  assert.equal(status.data.queued, false);
  // Already seated: the queue refuses.
  assert.equal(
    (await cs[2].api("POST", "/match/queue", { format: "EAST_ONLY" })).status,
    409,
  );
  for (const c of cs) c.socket.disconnect();
});

test("two waiting players get bots after the fill delay; cancel and disconnect leave the queue", async () => {
  const a = await login("等人甲"),
    b = await login("等人乙"),
    quitter = await login("走人");
  await quitter.api("POST", "/match/queue", { format: "EAST_ONLY" });
  assert.equal(
    (await quitter.api("DELETE", "/match/queue")).data.queued,
    false,
  );
  await a.api("POST", "/match/queue", { format: "EAST_ONLY" });
  const q = await b.api("POST", "/match/queue", { format: "EAST_ONLY" });
  assert.equal(q.data.waiting, 2);
  assert(q.data.botFillAt);
  const found = await until(() => a.found);
  assert.equal(
    b.found?.matchId ?? (await until(() => b.found)).matchId,
    found.matchId,
  );
  const room: Room = (await a.api("GET", "/rooms/" + found.roomId)).data;
  assert.equal(
    room.slots.filter((m) => m?.participantKind === "BOT").length,
    2,
  );
  assert.equal(room.status, "PLAYING");

  // A lone waiter who disconnects is dropped.
  const lone = await login("独行");
  await lone.api("POST", "/match/queue", { format: "HANCHAN" });
  lone.socket.disconnect();
  await delay(1500);
  await lone.login("独行回来");
  assert.equal((await lone.api("GET", "/match/queue")).data.queued, false);
});

test("failed room writes preserve the original queue positions until a match is committed", async (t) => {
  const a = await login("排队甲"),
    b = await login("排队乙");
  const db = new DatabaseSync(join(dir, "db.sqlite"));
  t.after(() => {
    db.exec("DROP TRIGGER IF EXISTS pause_new_rooms");
    db.close();
  });
  db.exec(`CREATE TRIGGER pause_new_rooms BEFORE INSERT ON documents
    WHEN NEW.kind = 'room' AND NOT EXISTS (SELECT 1 FROM documents WHERE kind = 'room' AND id = NEW.id)
    BEGIN SELECT RAISE(ABORT, 'room storage interrupted'); END`);
  const queued = await a.api("POST", "/match/queue", { format: "EAST_ONLY" });
  const create = await a.api("POST", "/rooms", {
    format: "EAST_ONLY",
    rulesetId: "riichi-4p-v1.0",
    timePresetId: "standard-v1",
  });
  assert.equal(create.status, 503);
  assert.deepEqual((await a.api("GET", "/match/queue")).data, queued.data);

  const partner = await b.api("POST", "/match/queue", { format: "EAST_ONLY" });
  await until(() =>
    output.includes(
      '"event":"MATCH_ERROR","message":"room storage interrupted"',
    ),
  );
  for (const [client, original] of [
    [a, queued],
    [b, partner],
  ] as const) {
    const status = (await client.api("GET", "/match/queue")).data;
    assert.equal(status.since, original.data.since);
    assert.equal(status.waiting, 2);
    assert.equal(client.found, null);
  }
  db.exec("DROP TRIGGER pause_new_rooms");
  const found = await Promise.all([a, b].map((c) => until(() => c.found)));
  assert.equal(found[0].matchId, found[1].matchId);
  assert.equal((await a.api("GET", "/match/queue")).data.queued, false);
  for (const c of [a, b]) c.socket.disconnect();
});

const config = {
  format: "EAST_ONLY",
  rulesetId: "riichi-4p-v1.0",
  timePresetId: "standard-v1",
};
const versionOf = (r: Room) => ({
  lobbyGeneration: r.lobbyGeneration,
  expectedRoomVersion: r.roomVersion,
});
const seatOf = (r: Room, c: Client) => ({
  roomId: r.roomId,
  lobbyGeneration: r.lobbyGeneration,
  memberId: r.slots.find((m) => m?.userId === c.userId)!.memberId,
});

test("补齐空位只变更一次，保留真人、原有档位和房主，开局使旧换桌确认失效", async () => {
  const host = await login("补位房主"),
    guest = await login("补位来客");
  let r: Room = (await host.api("POST", "/rooms", config)).data;
  const path = "/rooms/" + r.roomId;
  r = (
    await host.api("PUT", path + "/slots/2/bot", {
      ...versionOf(r),
      botLevel: "MASTER",
    })
  ).data;
  r = (await host.api("PUT", path + "/ready", { ...versionOf(r), ready: true }))
    .data;
  const before = r;
  const fill = {
    ...versionOf(r),
    levels: ["MASTER", "BASIC", "BASIC", "ADVANCED"],
  };
  r = (await host.api("PUT", path + "/bots", fill)).data;
  assert.equal(r.roomVersion, before.roomVersion + 1);
  assert.equal(r.slots[0]!.ready, false);
  assert.equal(r.slots[2]!.memberId, before.slots[2]!.memberId);
  assert.deepEqual(
    r.slots.map((m) => m!.botLevel),
    [null, "BASIC", "MASTER", "ADVANCED"],
  );
  assert.equal(
    (await host.api("PUT", path + "/bots", fill)).error.code,
    "ROOM_VERSION_CONFLICT",
  );
  assert.equal(
    (await guest.api("POST", "/rooms/join", { inviteCode: r.inviteCode })).error
      .code,
    "ROOM_FULL",
  );
  r = (await host.api("PUT", path + "/ready", { ...versionOf(r), ready: true }))
    .data;
  const transfer = seatOf(r, host);
  assert.equal(
    (await host.api("POST", path + "/start", versionOf(r))).status,
    200,
  );
  for (const [url, body] of [
    [
      path + "/leave",
      {
        lobbyGeneration: r.lobbyGeneration,
        waitingMemberId: transfer.memberId,
      },
    ],
    ["/rooms", { ...config, transfer }],
    ["/match/queue", { format: config.format, transfer }],
  ] as const) {
    assert.equal(
      (await host.api("POST", url, body)).error.code,
      "LOBBY_GENERATION_CONFLICT",
    );
  }
  assert.equal((await host.api("GET", "/me")).data.roomId, r.roomId);
  host.socket.disconnect();
});

test("换桌失败保留原座，成功后才移交房主；失效的旧座位不能再次使用", async (t) => {
  const host = await login("换桌甲"),
    other = await login("留桌乙"),
    friend = await login("新桌丙");
  let old: Room = (await host.api("POST", "/rooms", config)).data;
  old = (await other.api("POST", "/rooms/join", { inviteCode: old.inviteCode }))
    .data;
  const next: Room = (await friend.api("POST", "/rooms", config)).data;
  const transfer = seatOf(old, host);
  const body = { inviteCode: next.inviteCode, transfer };
  const currentRoom = async () => (await host.api("GET", "/me")).data.roomId;
  const oldRoom = async () =>
    (await other.api("GET", "/rooms/" + old.roomId)).data as Room;
  assert.equal(
    (
      await host.api("POST", "/rooms/join", {
        ...body,
        transfer: { ...transfer, memberId: "stale" },
      })
    ).error.code,
    "LOBBY_GENERATION_CONFLICT",
  );
  assert.equal(
    (await host.api("POST", "/rooms/join", { ...body, inviteCode: "XXXXXX" }))
      .status,
    404,
  );
  const db = new DatabaseSync(join(dir, "db.sqlite"));
  t.after(() => {
    db.exec("DROP TRIGGER IF EXISTS fail_destination");
    db.close();
  });
  db.exec(`CREATE TRIGGER fail_destination BEFORE UPDATE ON documents
    WHEN NEW.kind = 'room' AND NEW.id = '${next.roomId}'
    BEGIN SELECT RAISE(ABORT, 'destination busy'); END`);
  assert.equal((await host.api("POST", "/rooms/join", body)).status, 503);
  assert.equal(await currentRoom(), old.roomId);
  assert.deepEqual(await oldRoom(), old);
  assert.equal(
    JSON.parse(
      (
        db
          .prepare("SELECT payload FROM documents WHERE kind='room' AND id=?")
          .get(old.roomId) as { payload: string }
      ).payload,
    ).hostUserId,
    host.userId,
  );
  db.exec("DROP TRIGGER fail_destination");
  const moved = await host.api("POST", "/rooms/join", body);
  assert.equal(moved.status, 200);
  assert.equal(await currentRoom(), next.roomId);
  assert.equal((await oldRoom()).hostUserId, other.userId);
  assert.equal(
    (await host.api("POST", "/rooms", { ...config, transfer })).error.code,
    "LOBBY_GENERATION_CONFLICT",
  );
  assert.equal(await currentRoom(), next.roomId);
  const q = await host.api("POST", "/match/queue", {
    format: "EAST_ONLY",
    transfer: seatOf(moved.data, host),
  });
  assert(q.data.queued);
  assert.equal(await currentRoom(), null);
  await host.api("DELETE", "/match/queue");
});

test("两人换桌争最后一席，仅成功一方的原桌关闭，公共桌邀请码也可由假想妖让座", async () => {
  const host = await login("公共桌"),
    a = await login("换桌一"),
    b = await login("换桌二");
  let r: Room = (
    await host.api("POST", "/rooms", { ...config, visibility: "PUBLIC" })
  ).data;
  r = (
    await host.api("PUT", "/rooms/" + r.roomId + "/bots", {
      ...versionOf(r),
      levels: ["BASIC", "BASIC", "BASIC", "BASIC"],
    })
  ).data;
  for (const name of ["先到", "第二位"]) {
    const guest = await login(name);
    const result = await guest.api("POST", "/rooms/join", {
      inviteCode: r.inviteCode,
    });
    assert.equal(result.status, 200);
    r = result.data;
    const denied = await guest.api("PUT", "/rooms/" + r.roomId + "/bots", {
      ...versionOf(r),
      levels: ["BASIC", "BASIC", "BASIC", "BASIC"],
    });
    assert.equal(denied.status, 403);
  }
  const players = [a, b];
  const rooms = await Promise.all(
    players.map(async (c) => (await c.api("POST", "/rooms", config)).data),
  );
  const results = await Promise.all(
    players.map((c, i) =>
      c.api("POST", "/rooms/" + r.roomId + "/join", {
        transfer: seatOf(rooms[i], c),
      }),
    ),
  );
  assert.deepEqual(results.map((x) => x.status).sort(), [200, 409]);
  for (const [i, client] of players.entries()) {
    const id = (await client.api("GET", "/me")).data.roomId;
    assert.equal(id, results[i].status === 200 ? r.roomId : rooms[i].roomId);
  }
});

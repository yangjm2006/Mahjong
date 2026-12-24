import { reportPath } from "./report-path.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { io, type Socket } from "socket.io-client";
import { writeFileSync } from "node:fs";
import { fixture, password } from "./social-fixture.ts";
import { chooseBot } from "../backend/src/bot.ts";
import { avatarPNG } from "./avatar-fixture.ts";
import { APP_VERSION } from "../shared/types.ts";
import type { Frame } from "../shared/types.ts";
const origin = "http://127.0.0.1:3181";
test(
  "V4 HTTP/Socket end-to-end: profiles, private friendships, invitation join, normal match/replay and remote session revocation",
  { timeout: 90000 },
  async (t) => {
    const f = await fixture();
    await f.store.close();
    let output = "";
    const sockets: Socket[] = [];
    const child = spawn(
      process.execPath,
      ["--import", "tsx", "backend/src/server.ts"],
      {
        env: {
          PATH: process.env.PATH,
          DATABASE_URL: "",
          SQLITE_PATH: f.path,
          PORT: "3181",
          HOST: "127.0.0.1",
          NODE_ENV: "test",
          FAST_TEST: "1",
          MATCH_BOT_FILL_MS: "200",
          MAIL_ENVIRONMENT: "preview",
          SESSION_SECRET: f.auth.config.requestSecret,
          AUTH_ENABLED: "true",
          EMAIL_VERIFICATION_ENABLED: "false",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    child.stdout.on("data", (b) => (output += b));
    child.stderr.on("data", (b) => (output += b));
    t.after(async () => {
      sockets.forEach((s) => s.disconnect());
      if (child.exitCode === null) {
        child.kill();
        await new Promise<void>((r) => child.once("exit", () => r()));
      }
      await f.close();
    });
    for (let i = 0; i < 200; i++) {
      try {
        if ((await fetch(origin + "/healthz")).ok) break;
      } catch {}
      if (child.exitCode !== null) throw Error(output);
      await delay(30);
    }
    const cookies = f.users.map((u) => "mj_session=" + u.token);
    async function api(
      i: number,
      path: string,
      method = "GET",
      body?: any,
      key = randomUUID() as string,
    ) {
      const r = await fetch(origin + "/api/v2" + path, {
        method,
        headers: {
          Origin: origin,
          Cookie: cookies[i] ?? "",
          "Content-Type": "application/json",
          "Idempotency-Key": key,
          "User-Agent": "Mozilla/5.0 (iPhone) AppleWebKit/605.1 Safari/604.1",
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return {
        status: r.status,
        private: r.headers.get("cache-control"),
        cookie: r.headers.get("set-cookie"),
        ...(await r.json()),
      };
    }
    async function ok(i: number, path: string, method = "GET", body?: any) {
      const r = await api(i, path, method, body);
      assert.equal(r.status, 200, JSON.stringify(r));
      return r.data;
    }
    function emit(socket: Socket, event: string, payload: any): Promise<any> {
      return new Promise((resolve, reject) =>
        socket
          .timeout(5000)
          .emit(
            event,
            { protocolVersion: "2.0", requestId: randomUUID(), payload },
            (e: Error, r: any) =>
              e
                ? reject(e)
                : r.ok
                  ? resolve(r.data)
                  : reject(Error(r.error.code)),
          ),
      );
    }
    async function connect(i: number) {
      const socket = io(origin + "/game", {
        transports: ["websocket"],
        extraHeaders: { Origin: origin, Cookie: cookies[i] },
        auth: { protocolVersion: "2.0" },
        reconnection: false,
      });
      sockets.push(socket);
      await new Promise<void>((r, j) => {
        socket.once("connect", r);
        socket.once("connect_error", j);
      });
      return socket;
    }
    const caps = await ok(0, "/capabilities");
    assert.equal(caps.appVersion, APP_VERSION);
    assert(caps.friends && caps.sessionManagement);
    const profiles = await Promise.all(
      [0, 1, 2, 3].map((i) => ok(i, "/profile")),
    );
    assert.equal((await api(0, "/social/snapshot")).private, "no-store");
    await ok(0, "/profile", "PATCH", {
      displayName: "甲的更新昵称",
      avatarId: "crane",
      expectedProfileVersion: profiles[0].profileVersion,
    });
    const guest = await api(8, "/sessions/guest", "POST", {
      displayName: "游客回归",
    });
    cookies[8] = guest.cookie!.split(";")[0];
    assert.equal((await api(8, "/profile")).status, 403);
    const photo = avatarPNG();
    const avatarKey = randomUUID();
    async function upload(
      i: number,
      version: number,
      bytes = photo,
      key: string = randomUUID(),
      type = "image/png",
      source = origin,
    ) {
      const r = await fetch(origin + "/api/v2/profile/avatar", {
        method: "PUT",
        headers: {
          Origin: source,
          Cookie: cookies[i],
          "Idempotency-Key": key,
          "Content-Type": type,
          "X-Profile-Version": String(version),
        },
        body: new Uint8Array(bytes),
      });
      return { status: r.status, ...(await r.json()) };
    }
    assert.equal((await upload(8, 1)).status, 403);
    assert.equal(
      (await upload(2, 1, photo, randomUUID(), "image/jpeg")).status,
      415,
    );
    assert.equal((await upload(2, 1, Buffer.from("<svg/>"))).status, 400);
    assert.equal((await upload(2, 1, Buffer.alloc(301 * 1024))).status, 413);
    assert.equal(
      (
        await upload(
          2,
          1,
          photo,
          randomUUID(),
          "image/png",
          "https://invalid.example",
        )
      ).status,
      403,
    );
    const imageUpload = await upload(1, 1, photo, avatarKey);
    assert.equal(imageUpload.status, 200);
    const uploadedAvatar = imageUpload.data.avatarId;
    assert.deepEqual(await upload(1, 1, photo, avatarKey), imageUpload);
    assert.equal((await upload(1, 1)).status, 409);
    assert.equal(
      (
        await api(2, "/profile", "PATCH", {
          displayName: "Other",
          avatarId: uploadedAvatar,
          expectedProfileVersion: 1,
        })
      ).status,
      400,
    );
    const imageResponse = await fetch(
      origin + "/api/v2/avatars/" + uploadedAvatar,
    );
    assert.equal(imageResponse.status, 200);
    assert.equal(imageResponse.headers.get("content-type"), "image/png");
    assert.match(imageResponse.headers.get("cache-control")!, /immutable/);
    const savedImage = Buffer.from(await imageResponse.arrayBuffer());
    assert.equal(
      (
        await fetch(origin + "/api/v2/avatars/" + uploadedAvatar, {
          headers: { "If-None-Match": imageResponse.headers.get("etag")! },
        })
      ).status,
      304,
    );
    assert.equal(
      (await fetch(origin + "/api/v2/avatars/upload_invalid")).status,
      404,
    );
    const starter = await api(0, "/me/honors");
    assert.match(starter.private!, /no-store/);
    assert.deepEqual(Object.keys(starter.data.earned), ["lantern"]);
    assert.equal((await api(6, "/me/honors")).status, 401);
    assert.equal((await api(0, "/me/title", "PUT", { id: "fox" })).status, 403);
    assert.equal(
      (await api(0, "/me/title", "PUT", { id: "custom" })).status,
      400,
    );
    assert.equal(
      (
        await api(0, "/me/title", "PUT", {
          id: "lantern",
          userId: f.users[1].id,
        })
      ).status,
      400,
    );
    assert.equal((await ok(0, "/me")).titleId, undefined);
    await ok(0, "/me/title", "PUT", { id: "lantern" });
    assert.equal((await ok(0, "/me")).titleId, "lantern");
    const a = await connect(0),
      b = await connect(1);
    let notifications = 0;
    b.on("social:changed", () => notifications++);
    assert.deepEqual(await ok(0, "/friends/suggestions"), { items: [] });
    const profilePath = "/players/profile?";
    assert.equal((await api(6, "/leaderboard")).status, 401);
    for (const query of ["page=0", "page=1.5", "scope=bad", "userId=x"])
      assert.equal((await api(0, "/leaderboard?" + query)).status, 400);
    const friendsBoard = "/leaderboard?scope=friends&page=1";
    assert.equal((await api(8, friendsBoard)).status, 403);
    assert.equal((await ok(8, "/leaderboard")).me, undefined);
    assert.equal((await ok(0, friendsBoard)).total, 1);
    const board = await api(1, "/leaderboard?scope=global");
    assert.match(board.private!, /no-store/);
    assert.equal(board.data.total, 4);
    assert.deepEqual(board.data.me, { rank: 1, page: 1, rating: 900 });
    const leader = board.data.items[0];
    assert.equal(leader.titleId, "lantern");
    assert.equal(leader.displayName, "甲的更新昵称");
    assert.deepEqual(Object.keys(leader).sort(), [
      "avatarId",
      "displayName",
      "matches",
      "mine",
      "rank",
      "rankKey",
      "rating",
      "titleId",
    ]);
    const fromBoard =
      profilePath + "rankKey=" + encodeURIComponent(leader.rankKey);
    assert.deepEqual((await ok(1, fromBoard)).contact, {
      relationship: "NONE",
    });
    assert.equal((await api(2, fromBoard)).status, 403);
    assert.equal(
      (await api(1, fromBoard + "&uid=" + profiles[0].uid)).status,
      400,
    );
    const friendPage = profilePath + "uid=" + profiles[0].uid;
    assert.equal((await api(6, friendPage)).status, 401);
    assert.equal((await api(1, friendPage)).status, 403);
    assert.equal(
      (await api(1, friendPage + "&userId=" + f.users[0].id)).status,
      400,
    );
    const request = await ok(0, "/friend-requests", "POST", {
      uid: profiles[1].uid,
    });
    assert.equal((await ok(1, friendsBoard)).total, 1);
    await ok(1, "/friend-requests/" + request.requestId + "/accept", "POST", {
      expectedVersion: request.version,
    });
    const shared = await api(1, friendPage);
    assert.equal((await ok(1, friendsBoard)).total, 2);
    assert.deepEqual((await ok(1, fromBoard)).contact, shared.data.contact);
    assert.match(shared.private!, /no-store/);
    assert.equal(shared.data.displayName, "甲的更新昵称");
    assert.equal(shared.data.uid, profiles[0].uid);
    assert.equal(shared.data.titleId, "lantern");
    assert.deepEqual(shared.data.earned, ["lantern"]);
    assert.equal(shared.data.stats.count, 0);
    assert.deepEqual(shared.data.recent, []);
    assert.equal((await api(2, friendPage)).status, 403);
    assert.equal((await ok(0, "/social/snapshot")).friends[0].status, "ONLINE");
    assert.equal((await ok(2, "/social/snapshot")).friends.length, 0);
    assert.equal(
      (
        await api(
          2,
          "/friend-requests/" + request.requestId + "/accept",
          "POST",
          { expectedVersion: 1 },
        )
      ).status,
      404,
    );
    assert(caps.friendChat);
    const { chat } = (await ok(1, "/social/snapshot")).friends[0];
    const messages = "/chats/" + chat.id + "/messages";
    assert.equal((await api(7, messages)).status, 401);
    assert.equal((await api(8, messages)).status, 403);
    assert.equal((await api(2, messages)).status, 404);
    for (const query of ["?before=1&after=0", "?before=0", "?after=-1"]) {
      assert.equal((await api(0, messages + query)).status, 400);
    }
    assert.equal((await api(0, messages, "POST", { text: " " })).status, 400);
    for (const invalid of [
      { emote: "toString" },
      { emote: "../wave.svg" },
      { emote: "wave", text: "[招手]" },
      { emote: "wave", sender: "伪造" },
    ]) {
      assert.equal((await api(0, messages, "POST", invalid)).status, 400);
    }
    const text = "灯下见🀄";
    const key = randomUUID();
    const pushed = new Promise((resolve) => b.once("social:changed", resolve));
    for (let i = 0; i < 2; i++) {
      const sent = await api(0, messages, "POST", { text }, key);
      assert.deepEqual(sent.data, { seq: 1 });
    }
    assert(!String(JSON.stringify(await pushed)).includes(text));
    const page = await api(1, messages + "?after=0");
    assert.equal(page.private, "no-store");
    assert.equal(page.data.items.length, 1);
    assert.equal(page.data.items[0].text, text);
    assert.equal((await ok(1, "/social/snapshot")).counts.messages, 1);
    await ok(1, "/chats/" + chat.id + "/read", "POST", { through: 1 });
    assert.equal(
      (await ok(0, "/social/snapshot")).friends[0].chat.peerReadThrough,
      1,
    );
    await ok(1, messages, "POST", { emote: "cheer" });
    const sticker = (await ok(0, messages + "?after=1")).items[0];
    assert.equal(sticker.emote, "cheer");
    assert.equal(sticker.text, "[加油]");
    assert.equal(sticker.mine, false);
    await ok(0, "/chats/" + chat.id + "/read", "POST", { through: 2 });
    const bindings = [
      await emit(a, "session:claim", { takeover: false }),
      await emit(b, "session:claim", { takeover: false }),
    ];
    let room = await ok(0, "/rooms", "POST", {
      format: "EAST_ONLY",
      rulesetId: "riichi-4p-v1.0",
      timePresetId: "standard-v1",
    });
    assert.equal(room.slots[0].displayName, "甲的更新昵称");
    assert.equal(room.slots[0].avatarId, "crane");
    assert.equal(room.slots[0].titleId, "lantern");
    await ok(1, "/me/title", "PUT", { id: "lantern" });
    const invitation = await ok(0, "/room-invitations", "POST", {
      recipientUid: profiles[1].uid,
      roomId: room.roomId,
      lobbyGeneration: 1,
      expectedRoomVersion: room.roomVersion,
    });
    const snap = await ok(1, "/social/snapshot");
    assert.equal(snap.counts.invitations, 1);
    assert.equal(snap.friends[0].titleId, "lantern");
    assert(!("earned" in snap.friends[0]));
    assert(!JSON.stringify(snap).includes(room.inviteCode));
    assert(!JSON.stringify(snap).includes(room.roomId));
    await ok(
      1,
      "/room-invitations/" + invitation.invitationId + "/accept",
      "POST",
      { expectedVersion: 1 },
    );
    room = await ok(0, "/rooms/" + room.roomId);
    assert.equal(room.slots.filter(Boolean).length, 2);
    assert.equal(
      room.slots.filter((m: any) => m?.titleId === "lantern").length,
      2,
    );
    await ok(1, "/me/title", "PUT", { id: null });
    const changed = await ok(0, "/rooms/" + room.roomId);
    assert.equal(changed.roomVersion, room.roomVersion);
    assert.equal(changed.slots.filter((m: any) => m?.titleId).length, 1);
    assert.equal(
      room.slots.find((m: any) => m?.userId === f.users[1].id).rating,
      (await ok(1, "/me")).rating,
    );
    assert.equal(
      room.slots.find((m: any) => m?.userId === f.users[1].id).avatarId,
      uploadedAvatar,
    );
    assert.equal((await upload(1, 2)).status, 409);
    assert.equal(
      (
        await api(0, "/profile", "PATCH", {
          displayName: "不应改",
          avatarId: "moon",
          expectedProfileVersion: 2,
        })
      ).data,
      undefined,
    );
    for (const seat of [2, 3])
      room = await ok(
        0,
        "/rooms/" + room.roomId + "/slots/" + seat + "/bot",
        "PUT",
        {
          botLevel: "BASIC",
          expectedRoomVersion: room.roomVersion,
          lobbyGeneration: 1,
        },
      );
    const roomPage = (seat: number) =>
      profilePath +
      "roomId=" +
      room.roomId +
      "&memberId=" +
      room.slots[seat].memberId;
    const waiting = await ok(0, roomPage(1));
    assert.equal(waiting.avatarId, uploadedAvatar);
    assert.equal(waiting.titleId, undefined);
    assert(!("uid" in waiting));
    assert.equal((await api(2, roomPage(1))).status, 403);
    assert.equal((await api(0, roomPage(0))).status, 403);
    assert.equal((await api(0, roomPage(2))).status, 403);
    for (const i of [0, 1])
      room = await ok(i, "/rooms/" + room.roomId + "/ready", "PUT", {
        ready: true,
        expectedRoomVersion: room.roomVersion,
        lobbyGeneration: 1,
      });
    const { matchId } = await ok(
      0,
      "/rooms/" + room.roomId + "/start",
      "POST",
      { expectedRoomVersion: room.roomVersion, lobbyGeneration: 1 },
    );
    await ok(1, "/me/title", "PUT", { id: "lantern" });
    const frames: (Frame | null)[] = [null, null];
    const submitted = new Set<string>();
    for (const [i, socket] of [a, b].entries()) {
      socket.on("game:view", (frame: Frame) => {
        frames[i] = frame;
        const d = frame.state.self.decision;
        if (d?.canSubmit && !submitted.has(d.decisionId)) {
          submitted.add(d.decisionId);
          void emit(socket, "game:action", {
            matchId,
            handId: frame.state.hand.handId,
            serverEpoch: frame.serverEpoch,
            bindingId: bindings[i].bindingId,
            windowId: d.windowId,
            decisionId: d.decisionId,
            optionId: chooseBot(frame.state),
            lastSeenViewSeq: frame.viewSeq,
          }).catch(() => {});
        }
      });
      await emit(socket, "game:attach", {
        matchId,
        bindingId: bindings[i].bindingId,
        lastStreamId: null,
        lastViewSeq: null,
      });
    }
    const until = async (fn: () => boolean) => {
      const end = Date.now() + 60000;
      while (!fn()) {
        if (Date.now() > end) throw Error("V4 game timeout: " + output);
        await delay(20);
      }
    };
    await until(() => frames.every(Boolean));
    const seat = frames[1]!.state.viewerSeat;
    const gamePage = profilePath + "matchId=" + matchId + "&seat=";
    assert.equal((await ok(0, gamePage + seat)).avatarId, uploadedAvatar);
    assert.equal(
      (await api(0, gamePage + frames[0]!.state.viewerSeat)).status,
      403,
    );
    assert.equal((await api(0, gamePage + 4)).status, 400);
    assert.equal((await api(2, gamePage + seat)).status, 403);
    const seatRequest = (i: number, seat: number) =>
      api(i, "/friend-requests", "POST", { matchId, seat });
    assert.equal((await seatRequest(2, seat)).status, 403);
    assert.equal(
      (await seatRequest(0, frames[0]!.state.viewerSeat)).status,
      403,
    );
    assert.equal((await seatRequest(0, 4)).status, 400);
    assert.equal((await seatRequest(0, seat)).data.alreadyFriends, true);
    await until(() => frames.every((f) => f?.state.status === "FINISHED"));
    assert.equal(
      frames[0]!.state.matchResult!.finalPoints.reduce((a, b) => a + b, 0),
      100000,
    );
    for (const i of [0, 1]) {
      assert.equal(
        frames[i]!.state.players.filter((p) => p.titleId === "lantern").length,
        2,
      );
      const book = await ok(i, "/me/honors");
      assert.equal(book.progress.matches, 1);
      assert.equal(book.earned.east.matchId, matchId);
    }
    assert.equal((await ok(2, "/me/honors")).earned.east, undefined);
    await ok(1, "/me/title", "PUT", { id: "east" });
    assert.equal((await ok(0, "/social/snapshot")).friends[0].titleId, "east");
    const resultPage = await ok(0, gamePage + seat);
    const ranked = await ok(0, friendsBoard);
    const opponent = ranked.items.find((p: { mine: boolean }) => !p.mine);
    assert.equal(opponent.matches, 1);
    assert.equal(opponent.rating, resultPage.rating);
    assert.equal(opponent.titleId, "east");
    assert(ranked.items[0].rating >= ranked.items[1].rating);
    assert.equal(resultPage.titleId, "east");
    assert(resultPage.earned.includes("east"));
    assert.equal(resultPage.stats.count, 1);
    assert.deepEqual(resultPage.recent, [
      {
        rank: frames[0]!.state.matchResult!.ranks[seat],
        netPoints: frames[0]!.state.matchResult!.netPoints[seat],
        format: frames[0]!.state.format,
        mode: "FRIENDS",
      },
    ]);
    assert.deepEqual(resultPage.contact, {
      relationship: "FRIEND",
      chatId: chat.id,
    });
    assert.deepEqual(Object.keys(resultPage).sort(), [
      "avatarId",
      "contact",
      "displayName",
      "earned",
      "rating",
      "recent",
      "stats",
      "titleId",
    ]);
    for (const hidden of [
      matchId,
      room.roomId,
      f.users[1].id,
      "甲的更新昵称",
      "progress",
      "earnedAt",
      "email",
    ])
      assert(!JSON.stringify(resultPage).includes(hidden));
    assert.equal((await api(0, roomPage(1))).status, 403);
    const replay = await ok(0, "/matches/" + matchId + "/replay");
    const frozenA = replay.players.find(
      (p: any) => p.displayName === "甲的更新昵称",
    );
    assert(frozenA, "随机分座后仍保留账号A的开场资料");
    assert.equal(frozenA.avatarId, "crane");
    assert.equal(frozenA.titleId, "lantern");
    const frozenB = replay.players.find(
      (p: any) => p.avatarId === uploadedAvatar,
    );
    assert(frozenB);
    await ok(1, "/profile", "PATCH", {
      displayName: "用户1",
      avatarId: "moon",
      expectedProfileVersion: 2,
    });
    assert.equal(
      (await ok(0, "/matches/" + matchId + "/replay")).players.find(
        (p: any) => p.avatarId === uploadedAvatar,
      ).avatarId,
      uploadedAvatar,
    );
    assert.deepEqual(
      Buffer.from(
        await (
          await fetch(origin + "/api/v2/avatars/" + uploadedAvatar)
        ).arrayBuffer(),
      ),
      savedImage,
    );
    assert.equal((await api(2, "/matches/" + matchId + "/replay")).status, 403);
    const login = await api(9, "/auth/login", "POST", {
      email: "test0@example.com",
      password,
      flowId: randomUUID(),
      confirmSwitchGuest: false,
    });
    assert.equal(login.status, 200);
    cookies[9] = login.cookie!.split(";")[0];
    assert.equal((await api(9, gamePage + seat)).status, 403);
    const other = await connect(9);
    const sessions = await ok(0, "/auth/sessions");
    const target = sessions.items.find((s: any) => !s.current);
    assert(target);
    await ok(0, "/auth/sessions/revoke", "POST", {
      sessionId: target.sessionId,
      currentPassword: password,
      flowId: randomUUID(),
    });
    await until(() => !other.connected);
    assert.equal((await api(9, "/me")).status, 401);
    assert.equal((await api(0, "/me")).status, 200);
    assert(notifications > 0);
    // A profile can be edited while the original socket is still connected.
    const queued = await Promise.all([connect(2), connect(3)]);
    await Promise.all(
      queued.map((s) => emit(s, "session:claim", { takeover: false })),
    );
    await ok(2, "/profile", "PATCH", {
      displayName: "匹配前改了名",
      avatarId: "crane",
      expectedProfileVersion: profiles[2].profileVersion,
    });
    const joined: string[] = [];
    for (const s of queued)
      s.on("match:found", (data) => joined.push(data.roomId));
    for (const i of [2, 3])
      await ok(i, "/match/queue", "POST", { format: "EAST_ONLY" });
    await until(() => joined.length === 2);
    assert.equal(joined[0], joined[1]);
    const matched = await ok(2, "/rooms/" + joined[0]);
    const updated = matched.slots.find((m: any) => m?.userId === f.users[2].id);
    assert.equal(updated.displayName, "匹配前改了名");
    assert.equal(updated.avatarId, "crane");
    const strangerPage =
      profilePath +
      "roomId=" +
      matched.roomId +
      "&memberId=" +
      updated.memberId;
    assert.equal((await ok(3, strangerPage)).displayName, updated.displayName);
    assert.equal(
      (await api(3, profilePath + "uid=" + profiles[2].uid)).status,
      403,
    );
    assert.equal((await api(0, strangerPage)).status, 403);
    const targetSeat = { roomId: matched.roomId, memberId: updated.memberId };
    const otherSeat = matched.slots.find(
      (m: any) => m?.userId === f.users[3].id,
    );
    const senderPage =
      profilePath +
      "roomId=" +
      matched.roomId +
      "&memberId=" +
      otherSeat.memberId;
    assert.deepEqual((await ok(3, strangerPage)).contact, {
      relationship: "NONE",
    });
    const sendToSeat = (i: number, body: object) =>
      api(i, "/friend-requests", "POST", body);
    assert.equal((await sendToSeat(0, targetSeat)).status, 403);
    assert.equal(
      (await sendToSeat(3, { ...targetSeat, uid: profiles[1].uid })).status,
      400,
    );
    assert.equal(
      (await sendToSeat(3, { ...targetSeat, memberId: randomUUID() })).status,
      403,
    );
    const sent = await ok(3, "/friend-requests", "POST", targetSeat);
    assert.equal(sent.state, "PENDING");
    assert.equal(
      (await sendToSeat(3, targetSeat)).data.requestId,
      sent.requestId,
    );
    assert.deepEqual((await ok(3, strangerPage)).contact, {
      relationship: "OUTGOING",
    });
    const incoming = (await ok(2, senderPage)).contact;
    assert.deepEqual(incoming, {
      relationship: "INCOMING",
      requestId: sent.requestId,
      version: sent.version,
    });
    await ok(2, "/friend-requests/" + incoming.requestId + "/accept", "POST", {
      expectedVersion: incoming.version,
    });
    const contact = (await ok(3, strangerPage)).contact;
    assert.equal(contact.relationship, "FRIEND");
    assert.equal(
      contact.chatId,
      (await ok(2, "/social/snapshot")).friends[0].chat.id,
    );
    assert.deepEqual((await ok(2, senderPage)).contact, contact);
    await ok(2, "/blocks", "POST", { uid: profiles[3].uid });
    assert.equal((await sendToSeat(3, targetSeat)).status, 403);
    assert.equal((await api(2, senderPage)).status, 403);
    writeFileSync(
      reportPath("v41-social-network.json"),
      JSON.stringify(
        {
          version: APP_VERSION,
          profileFrozen: true,
          customAvatarUploaded: true,
          avatarOwnershipEnforced: true,
          avatarFrozenInReplay: true,
          avatarPublicImmutablePNG: true,
          friendsAccepted: true,
          inviteJoined: true,
          normalMatchFinished: true,
          replayAuthorized: true,
          remoteSessionRevoked: true,
          privateResponsesNoStore: true,
          notificationsObserved: notifications,
          scriptedClients: true,
          realSMTP: false,
          passed: true,
        },
        null,
        2,
      ),
    );
  },
);

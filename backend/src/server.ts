import { backfillHonors, readHonors } from "./honors.ts";
import { HONORS, honorById, type HonorId } from "../../shared/honors.ts";
import { TableChat, tableSendSchema } from "./table-chat.ts";
import { SocialService } from "./social/service.ts";
import { mountSocialRoutes } from "./social/http.ts";
import {
  DEFAULT_AVATAR,
  nicknameSchema,
  profileTargetSchema,
} from "../../shared/social.ts";
import type { TableProfileTarget } from "../../shared/player-profile.ts";
import { LEADERBOARD_SCOPES } from "../../shared/leaderboard.ts";
import express, { type Request, type Response } from "express";
import { createServer } from "node:http";
import { createHash, randomBytes, randomInt } from "node:crypto";
import { performance } from "node:perf_hooks";
import { setTimeout as pause } from "node:timers/promises";
import {
  summarize,
  publicSummary,
  decodeCursor,
  replayEvent,
} from "./history.ts";
import {
  backfill,
  normalizeRoom,
  normalizeGame,
  restoreRoom,
} from "./migration.ts";
import {
  botMember,
  checkGeneration,
  clearPreparation,
  departureFor,
  roomChanged,
  seatMember,
  removeMember,
  openRematch,
  expireOffline,
  startingSeats,
  transferSchema,
} from "./lobby.ts";
import { measure, flushMetrics } from "./metrics.ts";
import { botReadyAt } from "./bot-timing.ts";
import { hasFourPlayers, recoverable, technicalAbort } from "./recovery.ts";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  existsSync,
  readFileSync,
  mkdirSync,
  writeFileSync,
  chmodSync,
} from "node:fs";
import { AuthService } from "./auth/service.ts";
import { AuthError, type Identity } from "./auth/types.ts";
import { authConfig } from "./auth/config.ts";
import { MailQueue } from "./auth/mail.ts";
import { digest } from "./auth/crypto.ts";
import { mountAuthRoutes } from "./auth/http.ts";
import { Server, type Socket } from "socket.io";
import { z } from "zod";
import { Store, type Write } from "./store.ts";
import { BotPool } from "./bot-pool.ts";
import { RoomDirectory } from "./room-directory.ts";
import { botLevelOf } from "./bot.ts";
import { attachRating, seatRating, type RatingSettlement } from "./rating.ts";
import { INITIAL_RATING } from "../../shared/rating.ts";
import {
  uid,
  createGame,
  draftGame,
  project,
  apply,
  timeoutOption,
  advanceResult,
  assertInvariants,
  log,
  handOverToAi,
  type GameState,
} from "./engine.ts";
import {
  PROTOCOL,
  APP_VERSION,
  BOT_LEVELS,
  AUTOPILOT_BOT_LEVEL,
  type BotLevel,
  type MatchFormat,
  RULESET,
  SEATS,
  type Seat,
  type Room,
  type Member,
  type SeatTransfer,
  type MatchQueueStatus,
  type PublicLobby,
  type PublicRoomSummary,
  type RoomVisibility,
  type Frame,
  type Receipt,
  type Action,
} from "../../shared/types.ts";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const release = existsSync(resolve(root, "release.json"))
  ? JSON.parse(readFileSync(resolve(root, "release.json"), "utf8"))
  : { sourceSha256: "development" };
console.log(
  JSON.stringify({
    event: "SERVER_BUILD",
    version: APP_VERSION,
    protocol: PROTOCOL,
    sourceSha256: release.sourceSha256,
  }),
);
const store = new Store();
await store.open();
console.log(
  JSON.stringify({ event: "HISTORY_BACKFILL", ...(await backfill(store)) }),
);
console.log(
  JSON.stringify({
    event: "HONORS_BACKFILL",
    credited: await backfillHonors(store),
  }),
);
const titles = new Map<string, HonorId>();
for (const { id, data } of await store.list<{ id: HonorId | null }>("title")) {
  if (data.id && honorById(data.id)) titles.set(id, data.id);
}
const titleOf = (userId: string) => titles.get(userId);

/** Current ratings by user. The database is authoritative; this mirrors it for views. */
const ratingCache = new Map(
  [...(await store.ratings())].map(([id, v]) => [id, v.rating]),
);
const ratingOf = (userId: string) => ratingCache.get(userId) ?? INITIAL_RATING;
type Session = Identity;
interface SavedReceipt {
  hash: string;
  userId: string;
  receipt: Receipt;
}
interface HttpReceipt {
  hash: string;
  status: number;
  data: unknown;
}
async function loadRooms(restart = false) {
  const rows = await store.list<Room>("room");
  if (!restart)
    return new RoomDirectory(rows.map((row) => normalizeRoom(row.data)));
  // Reconcile outstanding invitations via the room write hook, even when
  // presence hasn't changed. Do not rewrite the entire archive at every boot.
  const invited = await store.transaction(
    async (tx) =>
      new Set(
        (
          await tx.rows<{ room_id: string }>(
            "SELECT DISTINCT room_id FROM room_invitations WHERE state='PENDING'",
          )
        ).map((r) => r.room_id),
      ),
  );
  const now = Date.now();
  const writes: Write[] = [];
  const directory = new RoomDirectory();
  for (const { data } of rows) {
    if (restoreRoom(data, now) || invited.has(data.roomId))
      writes.push({ kind: "room", id: data.roomId, data });
    directory.put(data);
    if (writes.length === 100) await store.commit(writes.splice(0));
  }
  if (writes.length) await store.commit(writes);
  return directory;
}
let rooms = new RoomDirectory();
const games = new Map(
  (await store.activeGames<GameState>()).map((x) => [x.id, x.data]),
);
const receipts = new Map<string, SavedReceipt>();
const httpReceipts = new Map<string, HttpReceipt>();
const bindings = new Map<
  string,
  {
    socketId: string;
    bindingId: string;
    sessionHash: string;
    result?: {
      matchId: string;
      seats: Pick<Member, "userId" | "participantKind">[];
    };
  }
>();
const subscriptions = new Map<string, string>();
const queue = new Map<string, { format: MatchFormat; since: number }>();
let closing = false;
let publicTimer: NodeJS.Timeout | null = null;
const clocks = new Map<string, number>();
const bots = new BotPool();
const BOT_LEVEL_METRICS: Record<BotLevel, string> = {
  BASIC: "botBasicMs",
  STANDARD: "botStandardMs",
  ADVANCED: "botAdvancedMs",
  MASTER: "botMasterMs",
};
const botPending = new Set<string>();
let tail: Promise<unknown> = Promise.resolve();
function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const p = tail.then(fn);
  tail = p.catch((e) =>
    console.error(
      JSON.stringify({ event: "TRANSACTION_FAILURE", message: e.message }),
    ),
  );
  return p;
}
class BusinessError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 409,
  ) {
    super(message);
  }
}
const fail = (code: string, message: string, status = 409): never => {
  throw new BusinessError(code, message, status);
};
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
function canonical(v: unknown): string {
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
  if (v && typeof v === "object")
    return (
      "{" +
      Object.keys(v)
        .sort()
        .map(
          (k) =>
            JSON.stringify(k) +
            ":" +
            canonical((v as Record<string, unknown>)[k]),
        )
        .join(",") +
      "}"
    );
  return JSON.stringify(v);
}
const errors: Record<string, string> = {
  CONTROL_REVOKED: "此页面的控制权已失效，请重新接管",
  CONTROL_IN_USE: "另一页面正在控制牌桌，可选择接管",
  EPOCH_STALE: "服务已恢复，请同步最新牌桌",
  HAND_MISMATCH: "该局已结束，请等待当前牌局",
  WINDOW_EXPIRED: "本次操作时间已结束",
  DECISION_NOT_OWNED: "当前不是你的操作时机",
  DECISION_ALREADY_SUBMITTED: "本次选择已经提交",
  OPTION_NOT_AVAILABLE: "该操作已不可用，请同步牌桌",
  REQUEST_ID_CONFLICT: "这项操作已经提交过了",
  CONTROL_PENDING: "将在下个操作窗口恢复人工",
  MATCH_NOT_RUNNING: "比赛已经结束",
};
function errorData(e: unknown) {
  if (e instanceof z.ZodError)
    return {
      code: "INVALID_PAYLOAD",
      message: "请求格式不正确",
      retryable: false,
      shouldSync: false,
    };
  if (e instanceof AuthError)
    return {
      code: e.code,
      message: e.message,
      retryable: false,
      shouldSync: e.status === 401,
    };
  if (e instanceof BusinessError)
    return {
      code: e.code,
      message: e.message,
      retryable: false,
      shouldSync: true,
    };
  return {
    code: "TEMPORARY_UNAVAILABLE",
    message: "服务暂时不可用，请稍后重试",
    retryable: true,
    shouldSync: true,
  };
}
function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  return schema.parse(value);
}
const id = z.string().min(1).max(128),
  uuid = z.uuid();
const base = z
  .object({
    protocolVersion: z.literal(PROTOCOL),
    requestId: uuid,
    payload: z.unknown(),
  })
  .strict();
const actionSchema = z
  .object({
    matchId: id,
    handId: id,
    serverEpoch: z.number().int().positive(),
    bindingId: id,
    windowId: id,
    decisionId: id,
    optionId: id,
    lastSeenViewSeq: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER),
  })
  .strict();
const app = express();
app.disable("x-powered-by");
app.set("trust proxy", "loopback");
app.use(express.json({ limit: "16kb" }));
app.use((_req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin",
    "X-Frame-Options": "DENY",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Content-Security-Policy":
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' ws: wss:; frame-ancestors 'none'",
  });
  next();
});
const rate = new Map<string, { n: number; at: number }>();
function limited(key: string, max: number) {
  const now = Date.now(),
    old = rate.get(key);
  if (!old || now - old.at > 60000) {
    rate.set(key, { n: 1, at: now });
    return;
  }
  if (++old.n > max) fail("RATE_LIMITED", "操作太频繁，请稍候", 429);
}
function originOK(origin: string | undefined, host: string | undefined) {
  if (!origin) return false;
  try {
    const o = new URL(origin);
    const expected = process.env.PUBLIC_ORIGIN;
    return expected ? o.origin === expected : o.host === host;
  } catch {
    return false;
  }
}
app.use("/api", (req, res, next) => {
  res.set("Cache-Control", "no-store");
  try {
    limited(`http:${req.ip}`, 600);
    if (
      !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
      !originOK(req.headers.origin, req.headers.host)
    )
      fail("FORBIDDEN", "请从本站页面打开", 403);
    next();
  } catch (e) {
    res
      .status(e instanceof BusinessError ? e.status : 400)
      .json({ error: errorData(e) });
  }
});
const cookieName = process.env.SESSION_COOKIE_NAME ?? "mj_session";
function sessionFrom(cookie: string | undefined): Session | null {
  const token = cookie
    ?.split(";")
    .map((x) => x.trim())
    .find((x) => x.startsWith(cookieName + "="))
    ?.slice(cookieName.length + 1);
  if (!token) return null;
  return auth.resolveToken(token);
}
function user(req: Request): Session {
  return (
    sessionFrom(req.headers.cookie) ??
    fail("UNAUTHENTICATED", "登录已失效，请重新登录，或以游客入座", 401)
  );
}
async function avatarFor(userId: string) {
  return (
    (
      await store.transaction((tx) =>
        tx.one("SELECT avatar_id FROM social_profiles WHERE user_id=?", [
          userId,
        ]),
      )
    )?.avatar_id ?? DEFAULT_AVATAR
  );
}
function roomFor(roomId: string, userId: string): Room {
  const r = rooms.get(roomId) ?? fail("NOT_FOUND", "房间不存在", 404);
  if (!r.slots.some((m) => m?.userId === userId))
    fail("FORBIDDEN", "你不是这个房间的成员", 403);
  return structuredClone(r);
}
async function gameFor(
  matchId: string,
  userId: string,
): Promise<{ g: GameState; s: Seat }> {
  const cached = games.get(matchId);
  let g = cached;
  if (!g) {
    const summary = await store.summary(matchId, userId);
    if (!summary) fail("FORBIDDEN", "你不是这场比赛的参与者", 403);
    g = (await store.get<GameState>("match", matchId)) ?? undefined;
  }
  if (!g) return fail("NOT_FOUND", "比赛不存在", 404);
  if (!cached) normalizeGame(g);
  const s = g.players.findIndex((p) => p.userId === userId);
  if (s < 0) fail("FORBIDDEN", "你不是这场比赛的参与者", 403);
  // Store reads already return a fresh JSON document.
  return { g: cached ? draftGame(g) : g, s: s as Seat };
}
function frameFor(g: GameState, s: Seat): Frame {
  const state = project(g, s),
    hash = sha(canonical({ state, epoch: g.serverEpoch }));
  if (g.viewHashes[s] !== hash) {
    g.viewHashes[s] = hash;
    g.viewSeq[s]++;
  }
  return {
    protocolVersion: PROTOCOL,
    serverTime: Date.now(),
    matchId: g.matchId,
    serverEpoch: g.serverEpoch,
    streamId: g.streamIds[s],
    viewSeq: g.viewSeq[s],
    syncId: null,
    state,
  };
}
function clock(g: GameState) {
  if (g.window && !clocks.has(g.window.windowId))
    clocks.set(
      g.window.windowId,
      performance.now() + Math.max(0, g.window.deadlineAt - Date.now()),
    );
}
const http = createServer(app);
const io = new Server(http, {
  maxHttpBufferSize: 16384,
  allowRequest: (req, cb) =>
    cb(
      null,
      originOK(req.headers.origin, req.headers.host) ||
        (!req.headers.origin &&
          req.headers["sec-fetch-site"] === "same-origin"),
    ),
  serveClient: false,
});
const ns = io.of("/game");
function publishRoom(r: Room) {
  const previous = rooms.put(r);
  if (r.status === "WAITING" || r.status === "PLAYING")
    for (const member of r.slots) {
      const binding = member?.userId && bindings.get(member.userId);
      if (binding) delete binding.result;
    }
  if (r.visibility === "PUBLIC" || previous?.visibility === "PUBLIC")
    publicRoomsChanged();
  if (r.status === "WAITING")
    for (const m of r.slots) if (m?.userId) leaveQueue(m.userId);
  social.roomPresenceChanged(previous, r);
  const topic = `room:${r.roomId}`;
  for (const id of ns.adapter.rooms.get(topic) ?? []) {
    const socket = ns.sockets.get(id);
    if (!socket) continue;
    const viewer = auth.resolveHash(socket.data.sessionHash);
    if (!viewer || !r.slots.some((m) => m?.userId === viewer.userId)) {
      void socket.leave(topic);
      continue;
    }
    socket.emit("room:view", r);
  }
}
let staged: { writes: Write[]; effects: (() => void)[] } | null = null;
async function save(g: GameState | null, r: Room | null, extra: Write[] = []) {
  const writes = [...extra];
  let fs: Frame[] = [];
  let rated: RatingSettlement | null = null;
  const ratedAfter = new Map<string, number>();
  if (g) {
    if (g.status !== "ABORTED") assertInvariants(g);
    for (const p of g.players) p.rating ??= seatRating(p, ratingOf);
    rated = attachRating(g, ratingOf);
    if (rated) {
      writes.push({ kind: "rating", id: g.matchId, data: rated });
      for (const e of rated.entries)
        ratedAfter.set(e.userId, g.matchResult!.ratingChanges![e.seat].after);
    }
    const summary = summarize(g);
    if (summary) writes.push({ kind: "history", id: g.matchId, data: summary });
    if (summary?.status === "FINISHED")
      writes.push({
        kind: "honors",
        id: g.matchId,
        data: { summary, events: g.events },
      });
    fs = SEATS.map((seat) => frameFor(g, seat));
    writes.push(
      { kind: "match", id: g.matchId, data: g },
      ...fs.map((f) => ({
        kind: "outbox",
        id: `${g.matchId}:${f.state.viewerSeat}`,
        data: f,
      })),
    );
    if (!r) {
      const old = rooms.get(g.roomId);
      if (
        old &&
        old.matchId === g.matchId &&
        g.status !== "RUNNING" &&
        old.status === "PLAYING"
      ) {
        r = structuredClone(old);
        r.status = g.status === "FINISHED" ? "FINISHED" : "ABORTED";
        roomChanged(r);
      }
    }
  }
  if (r) {
    const updatedRating = (id: string) => ratedAfter.get(id) ?? ratingOf(id);
    for (const m of r.slots) if (m) m.rating = seatRating(m, updatedRating);
    writes.push({ kind: "room", id: r.roomId, data: r });
  }
  const effect = () => {
    for (const [id, value] of ratedAfter) ratingCache.set(id, value);
    if (r) publishRoom(r);
    if (g) {
      games.set(g.matchId, g);
      clock(g);
      if (
        g.status === "ABORTED" ||
        (g.status === "FINISHED" && g.phase === "MATCH_RESULT")
      )
        games.delete(g.matchId);
      for (const f of fs) {
        const p = g.players[f.state.viewerSeat];
        if (!p.userId) continue;
        const b = bindings.get(p.userId);
        if (
          b &&
          auth.resolveHash(b.sessionHash) &&
          subscriptions.get(b.socketId) === g.matchId
        ) {
          if (g.status === "FINISHED" && !rooms.current(p.userId))
            b.result = {
              matchId: g.matchId,
              seats: g.players.map(({ userId, participantKind }) => ({
                userId,
                participantKind,
              })),
            };
          ns.sockets.get(b.socketId)?.emit("game:view", f);
        }
      }
    }
  };
  if (staged) {
    staged.writes.push(...writes);
    staged.effects.push(effect);
    return;
  }
  await store.commit(writes);
  effect();
}
const authSettings = authConfig();
if (!authSettings.requestSecret) {
  if (process.env.NODE_ENV === "production")
    throw Error("Production requires SESSION_SECRET");
  const secretFile = resolve(
    dirname(process.env.SQLITE_PATH ?? resolve(root, "data/mahjong.sqlite")),
    "auth-local-secret",
  );
  mkdirSync(dirname(secretFile), { recursive: true, mode: 0o700 });
  if (!existsSync(secretFile))
    writeFileSync(secretFile, randomBytes(32).toString("base64url"), {
      mode: 0o600,
      flag: "wx",
    });
  chmodSync(secretFile, 0o600);
  authSettings.requestSecret = readFileSync(secretFile, "utf8");
}
const auth = new AuthService(store, authSettings, {
  serialize: enqueue,
  assertReleased(session) {
    const b = bindings.get(session.userId);
    if (b?.sessionHash === session.tokenHash && rooms.current(session.userId))
      throw new AuthError(
        "CONTROL_RELEASE_REQUIRED",
        "请先明确托管并退出牌桌控制，或离开准备厅",
        409,
      );
  },
  invalidate: async (hashes) => {
    for (const hash of hashes) await releaseAuthContext(hash, true);
    if (typeof social !== "undefined") social.revoked();
  },
});
console.log(
  JSON.stringify({ event: "AUTH_MIGRATION", ...(await auth.initialize()) }),
);
const social = new SocialService(store, auth, {
  serialize: enqueue,
  connected: (id) => bindings.has(id),
  ratingOf,
  titleOf,
  roomStatus: (id) => rooms.current(id)?.status,
  profileSeat,
  roomChanged: publishRoom,
  reloadRooms: async () => {
    rooms = await loadRooms();
  },
  notify: (id, data) => {
    if (
      process.env.SOCIAL_PUSH_ENABLED === "false" ||
      process.env.SOCIAL_PUSH_ENABLED === "0"
    )
      return;
    for (const socket of ns.sockets.values()) {
      const identity = auth.resolveHash(socket.data.sessionHash);
      if (identity?.kind === "ACCOUNT" && identity.userId === id)
        socket.emit("social:changed", data);
    }
  },
});
store.roomWriteHook = (tx, r) => social.reconcileRoom(tx, r);
rooms = await loadRooms(true);
app.use("/api", (req, _res, next) => {
  const hash = rawSessionHash(req);
  if (hash) void social.touch(hash).catch(() => {});
  next();
});
mountSocialRoutes(app, social, rawSessionHash, errorData);

const socialTimer = setInterval(() => {
  void social.presenceTick().catch(() => {});
}, 3000);
socialTimer.unref();
const socialCleanup = setInterval(() => {
  void social
    .cleanup(Number(process.env.SOCIAL_CLEANUP_BATCH ?? 100))
    .catch(() => {});
}, 3600000);
socialCleanup.unref();
const mailQueue = new MailQueue(auth);
mailQueue.start();
function rawSessionHash(req: Request) {
  const raw = req.headers.cookie
    ?.split(";")
    .map((x) => x.trim())
    .find((x) => x.startsWith(cookieName + "="))
    ?.slice(cookieName.length + 1);
  return raw ? digest(raw) : null;
}
function cookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict" as const,
    path: process.env.SESSION_COOKIE_PATH ?? "/",
    maxAge: 30 * 86400000,
  };
}
async function releaseAuthContext(hash: string, forced: boolean) {
  const identity = auth.sessions.get(hash);
  if (!identity) return;
  const b = bindings.get(identity.userId);
  const owns = b?.sessionHash === hash;
  if (owns) {
    // Revoked sessions are already rejected by every action. Keep the binding
    // until the AI/presence update commits so expiry recovery can retry on failure.
    const forgetBinding = () => {
      if (bindings.get(identity.userId)?.bindingId === b.bindingId)
        bindings.delete(identity.userId);
      subscriptions.delete(b.socketId);
    };
    const r = rooms.current(identity.userId);
    if (r) {
      const changed = structuredClone(r),
        m = changed.slots.find((m) => m?.userId === identity.userId);
      if (m) m.connected = false;
      changed.presenceVersion++;
      changed.roomViewSeq++;
      if (r.matchId) {
        const { g, s } = await gameFor(r.matchId, identity.userId);
        if (g.status === "RUNNING") {
          g.players[s].desiredControl = "AI";
          g.players[s].connected = false;
          const d = g.decisions[s];
          if (d?.owner === "HUMAN" && !d.choice) d.blocked = true;
          log(g, "CONTROL_CHANGED", {
            seat: s,
            mode: "AI",
            reason: forced ? "SESSION_REVOKED" : "IDENTITY_RELEASE",
          });
          await save(g, changed);
        }
      } else if (!forced) {
        removeMember(changed, identity.userId);
        roomChanged(changed);
        await save(null, changed);
      } else {
        if (changed.isRematchLobby)
          changed.offlineSince[identity.userId] = Date.now();
        await save(null, changed);
      }
    }
    if (staged && !forced) staged.effects.push(forgetBinding);
    else forgetBinding();
  }
  const notify = () => {
    for (const connection of ns.sockets.values())
      if (connection.data.sessionHash === hash) {
        subscriptions.delete(connection.id);
        connection.emit("server:notice", {
          code: forced ? "SESSION_REVOKED" : "AUTH_CONTEXT_RELEASED",
          message: forced
            ? "登录状态已失效，请重新登录"
            : "已退出牌桌控制，可继续身份操作",
        });
        if (forced) connection.disconnect(true);
        else
          for (const room of [...connection.rooms])
            if (room !== connection.id) void connection.leave(room);
      }
  };
  if (staged && !forced) staged.effects.push(notify);
  else notify();
}
mountAuthRoutes({
  app,
  auth,
  user,
  rawSessionHash,
  cookieName,
  cookieOptions,
  release: async (req, res) =>
    mutation(req, res, async (session) => {
      await releaseAuthContext(session.tokenHash, false);
      return { released: true };
    }),
  errorData,
});
for (const [matchId, original] of games) {
  const g = structuredClone(original);
  try {
    if (g.matchId !== matchId) throw Error("MATCH_ID_MISMATCH");
    if (!hasFourPlayers(g)) throw Error("INVALID_PLAYERS");
    normalizeGame(g);
    if (g.status !== "RUNNING") {
      games.set(matchId, g);
      continue;
    }
    recoverable(g);
  } catch (e) {
    const reason = (e as Error).message;
    const quarantine = { kind: "quarantine", id: matchId, data: original };
    if (
      g.matchId !== matchId ||
      !hasFourPlayers(g) ||
      !["EAST_ONLY", "HANCHAN"].includes(g.format) ||
      !["1.0", "2.0"].includes(g.protocolVersion)
    ) {
      const r = structuredClone(rooms.get(g.roomId));
      const ownsRoom = r?.matchId === matchId && r.status === "PLAYING";
      if (ownsRoom) {
        r.status = "ABORTED";
        roomChanged(r);
      }
      await store.migrationIssue(matchId, reason);
      await store.commit([
        quarantine,
        {
          kind: "match",
          id: matchId,
          data: { ...original, status: "ABORTED", phase: "MATCH_ABORTED" },
        },
        ...(ownsRoom ? [{ kind: "room", id: r.roomId, data: r }] : []),
      ]);
      if (ownsRoom) rooms.put(r);
      games.delete(matchId);
    } else await save(technicalAbort(g), null, [quarantine]);
    console.error(
      JSON.stringify({
        event: "MATCH_ABORTED",
        matchId,
        reason,
      }),
    );
    continue;
  }
  g.serverEpoch++;
  g.rngState ??= null;
  for (const p of g.players)
    if (p.participantKind === "HUMAN") p.connected = false;
  if (g.window) {
    g.window.windowId = uid();
    g.window.deadlineAt =
      Date.now() + (g.phase === "SELF_ACTION" ? 15000 : 8000);
    for (const s of SEATS) {
      const d = g.decisions[s];
      if (!d || d.choice) continue;
      d.windowId = g.window.windowId;
      d.decisionId = uid();
      d.deadlineAt = g.window.deadlineAt;
      d.options.forEach((o) => (o.optionId = uid()));
      d.blocked = d.owner === "HUMAN";
    }
  }
  if (g.phase === "HAND_RESULT") g.resultDisplayUntil = Date.now() + 8000;
  log(g, "RECOVERED", { serverEpoch: g.serverEpoch });
  await save(g, null);
}
function route(
  method: "get" | "post" | "put" | "delete",
  path: string,
  fn: (req: Request, res: Response) => Promise<unknown>,
) {
  app[method]("/api/v2" + path, (req, res) => {
    Promise.resolve(fn(req, res)).catch((e) => {
      if (
        !(e instanceof BusinessError) &&
        !(e instanceof AuthError) &&
        !(e instanceof z.ZodError)
      )
        console.error(
          JSON.stringify({ event: "HTTP_ERROR", message: e.message }),
        );
      res
        .status(
          e instanceof BusinessError || e instanceof AuthError
            ? e.status
            : e instanceof z.ZodError
              ? 400
              : 503,
        )
        .json({ error: errorData(e) });
    });
  });
}
async function mutation(
  req: Request,
  res: Response,
  fn: (u: Session) => Promise<unknown>,
) {
  const u = user(req),
    key = parse(uuid, req.headers["idempotency-key"]),
    dedup = `${u.userId}:${key}`,
    hash = sha(
      canonical({
        method: req.method,
        path: req.path,
        body: req.body ?? null,
        version: req.headers["expectedroomversion"] ?? null,
        generation: req.headers["lobby-generation"] ?? null,
      }),
    );
  return enqueue(async () => {
    const currentUser = user(req);
    const prior =
      httpReceipts.get(dedup) ?? (await store.get<HttpReceipt>("http", dedup));
    if (prior) {
      if (prior.hash !== hash)
        fail("REQUEST_ID_CONFLICT", "这项操作已经提交过了");
      return res.status(prior.status).json({ data: prior.data });
    }
    staged = { writes: [], effects: [] };
    try {
      const result = await fn(currentUser);
      const record: HttpReceipt = { hash, status: 200, data: result };
      const tx = staged;
      staged = null;
      await store.commit([
        ...tx.writes,
        { kind: "http", id: dedup, data: record },
      ]);
      tx.effects.forEach((f) => f());
      httpReceipts.set(dedup, record);
      res.json({ data: result });
    } finally {
      staged = null;
    }
  });
}
route("post", "/sessions/guest", async (req, res) => {
  const existing = sessionFrom(req.headers.cookie);
  if (existing) {
    res.json({
      data: {
        userId: existing.userId,
        displayName: existing.displayName,
        identityKind: existing.kind,
        maskedEmail: existing.maskedEmail,
      },
    });
    return;
  }
  const { displayName } = parse(
    z.object({ displayName: nicknameSchema }).strict(),
    req.body,
  );
  limited(`guest:${req.ip}`, 60);
  const result = await auth.createGuest(
    displayName,
    parse(uuid, req.headers["idempotency-key"]),
  );
  res.cookie(cookieName, result.token, cookieOptions());
  res.json({
    data: {
      userId: result.identity.userId,
      displayName: result.identity.displayName,
      identityKind: result.identity.kind,
      maskedEmail: null,
    },
  });
});
route("get", "/me", async (req, res) => {
  const u = user(req),
    r = rooms.current(u.userId);
  res.json({
    data: {
      userId: u.userId,
      displayName: u.displayName,
      identityKind: u.kind,
      avatarId: await avatarFor(u.userId),
      titleId: titleOf(u.userId),
      maskedEmail: u.maskedEmail,
      rating: ratingOf(u.userId),
      roomId: r?.roomId ?? null,
      matchId: r?.matchId ?? null,
    },
  });
});
// Reads and friend requests must resolve the same committed seat, including after a shuffle.
function profileSeat(actor: Session, target: TableProfileTarget) {
  const room = rooms.current(actor.userId);
  if ("roomId" in target) {
    if (room?.roomId !== target.roomId) return;
    return room.slots.find((m) => m?.memberId === target.memberId) ?? undefined;
  }
  const game = games.get(target.matchId);
  if (
    room?.matchId === target.matchId &&
    game?.players.some((p) => p.userId === actor.userId)
  )
    return game.players[target.seat];
  // Reattaching an archived game cannot grant access to its players.
  const binding = bindings.get(actor.userId);
  if (
    !room &&
    binding?.sessionHash === actor.tokenHash &&
    binding.result?.matchId === target.matchId &&
    subscriptions.get(binding.socketId) === target.matchId
  )
    return binding.result.seats[target.seat];
}
const leaderboardQuery = z
  .object({
    scope: z.enum(LEADERBOARD_SCOPES).default("global"),
    page: z
      .string()
      .regex(/^[1-9]\d{0,8}$/)
      .transform(Number)
      .default(1),
  })
  .strict();
route("get", "/leaderboard", async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  const { scope, page } = parse(leaderboardQuery, req.query);
  limited("leaderboard:" + user(req).userId, 60);
  const data = await store.transaction((tx) =>
    social.leaderboard(tx, user(req), scope, page),
  );
  res.json({ data });
});
route("get", "/players/profile", async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  const target = parse(profileTargetSchema, req.query);
  const viewer = user(req);
  limited("player-profile:" + viewer.userId, 90);
  const data = await store.transaction(async (tx) => {
    const actor = user(req);
    return social.playerProfile(
      tx,
      actor,
      "uid" in target || "rankKey" in target
        ? target
        : { seat: profileSeat(actor, target) },
    );
  });
  res.json({ data });
});
route("get", "/me/honors", async (req, res) => {
  const u = user(req);
  const book = await store.transaction((tx) => readHonors(tx, u.userId));
  res.set("Cache-Control", "private, no-store").json({ data: book });
});
route("put", "/me/title", async (req, res) =>
  mutation(req, res, async ({ userId, kind }) => {
    const { id } = parse(
      z.object({ id: z.enum(HONORS.map((h) => h.id)).nullable() }).strict(),
      req.body,
    );
    if (id) {
      const { earned } = await store.transaction((tx) =>
        readHonors(tx, userId),
      );
      if (!earned[id])
        fail("TITLE_LOCKED", "达成对应成就后才能佩戴这个称号", 403);
    }
    if ((titleOf(userId) ?? null) === id) return { id };
    limited("title:" + userId, 30);
    staged!.writes.push({ kind: "title", id: userId, data: { id } });
    staged!.effects.push(() => {
      if (id) titles.set(userId, id);
      else titles.delete(userId);
      for (const socket of ns.sockets.values()) {
        if (auth.resolveHash(socket.data.sessionHash)?.userId === userId)
          socket.emit("title:changed", { id });
      }
      if (kind === "ACCOUNT") void social.notifyRelated([userId], "PROFILE");
    });
    // Cosmetic only. Keep ready flags, lobby generation and action deadlines.
    const active = rooms.current(userId);
    if (active) {
      const room = structuredClone(active);
      room.slots.find((m) => m?.userId === userId)!.titleId = id ?? undefined;
      room.roomViewSeq++;
      let game: GameState | null = null;
      if (room.status === "PLAYING" && room.matchId) {
        const { g, s } = await gameFor(room.matchId, userId);
        g.players[s].titleId = id ?? undefined;
        game = g;
      }
      await save(game, room);
    }
    return { id };
  }),
);
/** Called inside a serialized mutation. Both rooms and the receipt commit together. */
async function releaseWaitingSeat(
  active: Room | null,
  userId: string,
  transfer?: SeatTransfer,
) {
  if (!transfer) {
    if (active) fail("ALREADY_IN_ROOM", "你还在另一张牌桌上，请先回去或离开");
    return;
  }
  const previous =
    departureFor(active, userId, transfer) ??
    fail(
      "LOBBY_GENERATION_CONFLICT",
      "原来的牌桌有变，已保留你的座位，请回桌查看",
    );
  await save(null, previous);
}
route("post", "/rooms", async (req, res) =>
  mutation(req, res, async (u) => {
    const {
      visibility = "PRIVATE",
      transfer,
      ...config
    } = parse(
      z
        .object({
          format: z.enum(["EAST_ONLY", "HANCHAN"]),
          rulesetId: z.literal(RULESET),
          timePresetId: z.literal("standard-v1"),
          visibility: z.enum(["PRIVATE", "PUBLIC"]).optional(),
          transfer: transferSchema.optional(),
        })
        .strict(),
      req.body,
    );
    const active = rooms.current(u.userId);
    if (active && !transfer) return active;
    if (maintenance()) fail("MAINTENANCE", "维护中，暂不开新桌", 503);
    await releaseWaitingSeat(active, u.userId, transfer);
    const r = newRoom(u.userId, config, visibility, [
      {
        memberId: uid(),
        userId: u.userId,
        displayName: u.displayName,
        avatarId: await avatarFor(u.userId),
        titleId: titleOf(u.userId),
        participantKind: "HUMAN",
        ready: false,
        connected: bindings.has(u.userId),
        botLevel: null,
      },
      null,
      null,
      null,
    ]);
    await save(null, r);
    return r;
  }),
);
function newRoom(
  hostUserId: string,
  config: Room["config"],
  visibility: RoomVisibility,
  slots: Room["slots"],
): Room {
  let inviteCode: string;
  do {
    inviteCode = String(randomInt(1_000_000)).padStart(6, "0");
  } while (rooms.invited(inviteCode));
  return {
    roomId: uid(),
    lobbyGeneration: 1,
    previousMatchIds: [],
    isRematchLobby: false,
    memberJoinOrder: slots
      .filter((m) => m?.participantKind === "HUMAN")
      .map((m) => m!.memberId),
    offlineSince: {},
    inviteCode,
    visibility,
    status: "WAITING",
    roomVersion: 1,
    presenceVersion: 1,
    roomViewSeq: 1,
    hostUserId,
    config,
    slots,
    matchId: null,
  };
}
/** Only public tables offer a bot's seat. A private invitation needs a free seat. */
async function seatInto(u: Session, old: Room, transfer?: SeatTransfer) {
  const active = rooms.current(u.userId);
  if (active?.roomId === old.roomId) return active;
  if (old.status !== "WAITING") fail("ROOM_STARTED", "这一桌已经开局或散了");
  const r = structuredClone(old);
  let slot = r.slots.indexOf(null);
  if (slot < 0 && r.visibility === "PUBLIC")
    slot = r.slots.findIndex((m) => m?.participantKind === "BOT");
  if (slot < 0)
    fail(
      "ROOM_FULL",
      r.slots.some((m) => m?.participantKind === "BOT")
        ? "这桌已满，请房主先请离一位假想妖"
        : "这桌已坐满四人",
    );
  await releaseWaitingSeat(active, u.userId, transfer);
  seatMember(r, slot, {
    memberId: uid(),
    userId: u.userId,
    displayName: u.displayName,
    avatarId: await avatarFor(u.userId),
    titleId: titleOf(u.userId),
    participantKind: "HUMAN",
    ready: false,
    connected: bindings.has(u.userId),
    botLevel: null,
  });
  await save(null, r);
  return r;
}
route("post", "/rooms/join", async (req, res) =>
  mutation(req, res, async (u) => {
    const { inviteCode, transfer } = parse(
      z
        .object({
          transfer: transferSchema.optional(),
          inviteCode: z
            .string()
            .trim()
            .length(6)
            .transform((x) => x.toUpperCase()),
        })
        .strict(),
      req.body,
    );
    const old =
      rooms.invited(inviteCode) ?? fail("NOT_FOUND", "邀请码无效", 404);
    return seatInto(u, old, transfer);
  }),
);
// ---- Public rooms: listed for every online player, anyone may sit down. ----
function onlineCount() {
  const ids = new Set<string>();
  for (const s of ns.sockets.values()) {
    const viewer = auth.resolveHash(s.data.sessionHash);
    if (viewer) ids.add(viewer.userId);
  }
  return ids.size;
}
function publicLobby(): PublicLobby {
  const list: PublicRoomSummary[] = [];
  for (const r of rooms.listed()) {
    const openSeats = r.slots.filter(
      (m) => !m || m.participantKind === "BOT",
    ).length;
    if (!openSeats) continue;
    list.push({
      roomId: r.roomId,
      format: r.config.format,
      openSeats,
      seats: r.slots.map((m) =>
        m
          ? {
              displayName: m.displayName,
              avatarId: m.avatarId,
              titleId: m.titleId,
              participantKind: m.participantKind,
              botLevel: m.botLevel,
              host: m.userId === r.hostUserId,
            }
          : null,
      ) as PublicRoomSummary["seats"],
    });
  }
  // Tables with the most people first: they are the closest to a real game.
  const humans = (x: PublicRoomSummary) =>
    x.seats.filter((m) => m?.participantKind === "HUMAN").length;
  list.sort((a, b) => humans(b) - humans(a) || a.openSeats - b.openSeats);
  return { rooms: list.slice(0, 50), online: onlineCount() };
}
function publicRoomsChanged() {
  if (closing || publicTimer) return;
  publicTimer = setTimeout(() => {
    publicTimer = null;
    const data = publicLobby();
    for (const s of ns.sockets.values())
      if (s.data.watchingLobby && auth.resolveHash(s.data.sessionHash))
        s.emit("lobby:rooms", data);
  }, 300);
  publicTimer.unref();
}
route("get", "/rooms/public", async (req, res) => {
  user(req);
  res.json({ data: publicLobby() });
});
route("post", "/rooms/:roomId/join", async (req, res) =>
  mutation(req, res, async (u) => {
    const { transfer } = parse(
      z.object({ transfer: transferSchema.optional() }).strict(),
      req.body ?? {},
    );
    const old = rooms.get(String(req.params.roomId));
    if (!old || old.visibility !== "PUBLIC")
      fail("NOT_FOUND", "这一桌已经不在大厅里了", 404);
    return seatInto(u, old!, transfer);
  }),
);
route("put", "/rooms/:roomId/visibility", async (req, res) =>
  mutation(req, res, async (u) => {
    const { visibility } = parse(
      z
        .object({
          visibility: z.enum(["PRIVATE", "PUBLIC"]),
          expectedRoomVersion: z.number().int(),
          lobbyGeneration: z.number().int().positive(),
        })
        .strict(),
      req.body,
    );
    const r = waiting(req, u, true);
    r.visibility = visibility;
    roomChanged(r);
    await save(null, r);
    return r;
  }),
);
// ---- Random matchmaking: in-memory queue per format. ----
const MATCH_BOT_FILL_MS = Number(process.env.MATCH_BOT_FILL_MS ?? 30000);
function queueCounts(format: MatchFormat) {
  let waiting = 0,
    oldest = Infinity;
  for (const entry of queue.values()) {
    if (entry.format !== format) continue;
    waiting++;
    oldest = Math.min(oldest, entry.since);
  }
  return {
    waiting,
    botFillAt: waiting >= 2 ? oldest + MATCH_BOT_FILL_MS : null,
  };
}
function queueStatus(userId: string): MatchQueueStatus {
  const q = queue.get(userId);
  if (!q)
    return {
      queued: false,
      format: null,
      since: null,
      waiting: 0,
      botFillAt: null,
    };
  return { queued: true, ...q, ...queueCounts(q.format) };
}
function emitTo(userId: string, event: string, data: unknown) {
  for (const s of ns.sockets.values())
    if (s.data.user?.userId === userId && auth.resolveHash(s.data.sessionHash))
      s.emit(event, data);
}
function queueChanged(format: MatchFormat) {
  const counts = queueCounts(format);
  if (!counts.waiting) return;
  for (const socket of ns.sockets.values()) {
    const entry = queue.get(socket.data.user.userId);
    if (entry?.format !== format || !auth.resolveHash(socket.data.sessionHash))
      continue;
    socket.emit("match:status", {
      queued: true,
      ...entry,
      ...counts,
    } satisfies MatchQueueStatus);
  }
}
function leaveQueue(userId: string) {
  const q = queue.get(userId);
  if (!q) return;
  queue.delete(userId);
  emitTo(userId, "match:status", queueStatus(userId));
  queueChanged(q.format);
}
route("get", "/match/queue", async (req, res) => {
  res.json({ data: queueStatus(user(req).userId) });
});
route("post", "/match/queue", async (req, res) => {
  const { format, transfer } = parse(
    z
      .object({
        format: z.enum(["EAST_ONLY", "HANCHAN"]),
        transfer: transferSchema.optional(),
      })
      .strict(),
    req.body,
  );
  const data = await enqueue(async () => {
    const u = user(req);
    if (maintenance()) fail("MAINTENANCE", "维护中，暂不开新桌", 503);
    const old = queue.get(u.userId);
    if (old?.format !== format) {
      await releaseWaitingSeat(rooms.current(u.userId), u.userId, transfer);
      queue.delete(u.userId);
      if (old) queueChanged(old.format);
      queue.set(u.userId, { format, since: Date.now() });
      queueChanged(format);
    }
    return queueStatus(u.userId);
  });
  res.json({ data });
});
route("delete", "/match/queue", async (req, res) => {
  const u = user(req);
  await enqueue(async () => leaveQueue(u.userId));
  res.json({ data: queueStatus(u.userId) });
});
async function matchmake(now = Date.now()) {
  const online = new Map<string, Session>();
  for (const socket of ns.sockets.values()) {
    if (!queue.has(socket.data.user.userId)) continue;
    // Profiles can change after the initial Socket.IO handshake.
    const identity = auth.resolveHash(socket.data.sessionHash);
    if (identity) online.set(identity.userId, identity);
  }
  const changed = new Set<MatchFormat>();
  for (const [id, q] of queue)
    if (!online.has(id) || rooms.current(id)) {
      queue.delete(id);
      changed.add(q.format);
    }
  try {
    for (const format of ["EAST_ONLY", "HANCHAN"] as const) {
      // Switching format removes and re-inserts the entry, preserving FIFO order.
      const waiting = [...queue].filter(([, q]) => q.format === format);
      for (let i = 0; i < waiting.length; i += 4) {
        const count = waiting.length - i;
        if (
          count < 2 ||
          (count < 4 && now - waiting[i][1].since < MATCH_BOT_FILL_MS)
        )
          break;
        if (maintenance()) return;
        const group = waiting.slice(i, i + 4).map(([id]) => online.get(id)!);
        await startMatched(group, format);
        changed.add(format);
      }
    }
  } finally {
    for (const format of changed) queueChanged(format);
  }
}
async function startMatched(group: Session[], format: MatchFormat) {
  const slots: Member[] = [];
  for (const { userId, displayName } of group) {
    slots.push({
      memberId: uid(),
      userId,
      displayName,
      avatarId: await avatarFor(userId),
      titleId: titleOf(userId),
      participantKind: "HUMAN",
      ready: true,
      connected: bindings.has(userId),
      botLevel: null,
    });
  }
  while (slots.length < 4) slots.push(botMember(slots.length, "STANDARD"));
  const r = newRoom(
    group[0].userId,
    { format, rulesetId: RULESET, timePresetId: "standard-v1" },
    "PRIVATE",
    [...slots] as Room["slots"],
  );
  const g = await startTable(r);
  for (const { userId } of group) {
    queue.delete(userId);
    emitTo(userId, "match:found", { roomId: r.roomId, matchId: g.matchId });
  }
}
let matching = false;
const matchTimer = setInterval(() => {
  if (!queue.size || matching) return;
  matching = true;
  enqueue(() => matchmake())
    .catch((e) =>
      console.error(
        JSON.stringify({ event: "MATCH_ERROR", message: e.message }),
      ),
    )
    .finally(() => {
      matching = false;
    });
}, 1000);
matchTimer.unref();
route("get", "/rooms/:roomId", async (req, res) => {
  res.json({ data: roomFor(String(req.params.roomId), user(req).userId) });
});
function generation(r: Room, value: unknown) {
  try {
    checkGeneration(r, value);
  } catch {
    fail("LOBBY_GENERATION_CONFLICT", "牌桌有变，请重新查看");
  }
}
function waiting(req: Request, u: Session, host = false) {
  const r = roomFor(String(req.params.roomId), u.userId);
  if (r.status !== "WAITING") fail("ROOM_STARTED", "这一桌已经开局或散了");
  if (host && r.hostUserId !== u.userId)
    fail("FORBIDDEN", "只有房主可以操作", 403);
  generation(
    r,
    req.method === "DELETE"
      ? Number(req.headers["lobby-generation"])
      : req.body?.lobbyGeneration,
  );
  const version =
    req.method === "DELETE"
      ? Number(req.headers.expectedroomversion)
      : req.body?.expectedRoomVersion;
  if (!Number.isInteger(version) || version !== r.roomVersion)
    fail("ROOM_VERSION_CONFLICT", "房间已更新，请重试");
  return r;
}
route("put", "/rooms/:roomId/ready", async (req, res) =>
  mutation(req, res, async (u) => {
    const { ready } = parse(
      z
        .object({
          ready: z.boolean(),
          expectedRoomVersion: z.number().int(),
          lobbyGeneration: z.number().int().positive(),
        })
        .strict(),
      req.body,
    );
    const r = waiting(req, u);
    r.slots.find((m) => m?.userId === u.userId)!.ready = ready;
    roomChanged(r);
    await save(null, r);
    return r;
  }),
);
route("put", "/rooms/:roomId/slots/:slotId/bot", async (req, res) =>
  mutation(req, res, async (u) => {
    parse(
      z
        .object({
          botLevel: z.enum(BOT_LEVELS as [BotLevel, ...BotLevel[]]),
          expectedRoomVersion: z.number().int(),
          lobbyGeneration: z.number().int().positive(),
        })
        .strict(),
      req.body,
    );
    const r = waiting(req, u, true);
    const slot = parse(
      z.coerce.number().int().min(0).max(3),
      req.params.slotId,
    );
    if (r.slots[slot]?.participantKind === "HUMAN")
      fail("SLOT_OCCUPIED", "这个座位已有人");
    if (r.slots[slot]?.botLevel === req.body.botLevel) return r;
    r.slots[slot] = botMember(slot, req.body.botLevel);
    clearPreparation(r);
    roomChanged(r);
    await save(null, r);
    return r;
  }),
);
route("delete", "/rooms/:roomId/slots/:slotId/bot", async (req, res) =>
  mutation(req, res, async (u) => {
    const r = waiting(req, u, true),
      slot = parse(z.coerce.number().int().min(0).max(3), req.params.slotId);
    if (r.slots[slot]?.participantKind !== "BOT")
      fail("FORBIDDEN", "只能请离假想妖", 403);
    r.slots[slot] = null;
    clearPreparation(r);
    roomChanged(r);
    await save(null, r);
    return r;
  }),
);
route("put", "/rooms/:roomId/bots", async (req, res) =>
  mutation(req, res, async (u) => {
    const { levels } = parse(
      z
        .object({
          levels: z.array(z.enum(BOT_LEVELS)).length(4),
          expectedRoomVersion: z.number().int(),
          lobbyGeneration: z.number().int().positive(),
        })
        .strict(),
      req.body,
    );
    const r = waiting(req, u, true);
    if (!r.slots.includes(null)) return r;
    for (const s of SEATS) r.slots[s] ??= botMember(s, levels[s]);
    clearPreparation(r);
    roomChanged(r);
    await save(null, r);
    return r;
  }),
);
async function startTable(r: Room) {
  const g = createGame(
    r.roomId,
    startingSeats(r),
    undefined,
    Date.now(),
    null,
    r.config.format,
  );
  r.matchId = g.matchId;
  r.status = "PLAYING";
  roomChanged(r);
  await save(g, r);
  return g;
}
route("post", "/rooms/:roomId/start", async (req, res) =>
  mutation(req, res, async (u) => {
    parse(
      z
        .object({
          expectedRoomVersion: z.number().int(),
          lobbyGeneration: z.number().int().positive(),
        })
        .strict(),
      req.body,
    );
    const r = roomFor(String(req.params.roomId), u.userId);
    if (r.hostUserId !== u.userId) fail("FORBIDDEN", "只有房主可以开始", 403);
    generation(r, req.body.lobbyGeneration);
    if (maintenance()) fail("MAINTENANCE", "维护中，暂不开新桌", 503);
    if (r.matchId) return { matchId: r.matchId };
    if (r.roomVersion !== req.body.expectedRoomVersion)
      fail("ROOM_VERSION_CONFLICT", "房间已更新");
    if (r.status !== "WAITING" || r.slots.some((m) => !m || !m.ready))
      fail("ROOM_NOT_READY", "四个座位坐满、众人准备后才能开局");
    const g = await startTable(r);
    return { matchId: g.matchId };
  }),
);
route("post", "/rooms/:roomId/leave", async (req, res) =>
  mutation(req, res, async (u) => {
    const r = roomFor(String(req.params.roomId), u.userId);
    generation(r, req.body?.lobbyGeneration);
    // An old waiting-room click must never turn into an in-game handover.
    if (req.body?.waitingMemberId !== undefined) {
      const memberId = parse(id, req.body.waitingMemberId);
      if (
        r.status !== "WAITING" ||
        !r.slots.some((m) => m?.userId === u.userId && m.memberId === memberId)
      )
        fail("LOBBY_GENERATION_CONFLICT", "这桌已有变化，请回桌查看");
    }
    if (r.status === "PLAYING") {
      const { g, s } = await gameFor(r.matchId!, u.userId);
      g.players[s].desiredControl = "AI";
      log(g, "CONTROL_CHANGED", { seat: s, mode: "AI" });
      handOverToAi(g, s);
      await save(g, null);
      return { left: true };
    }
    if (r.status === "WAITING") {
      removeMember(r, u.userId);
      roomChanged(r);
      await save(null, r);
    }
    return { left: true };
  }),
);
route("get", "/matches/:matchId/requests/:requestId", async (req, res) => {
  const u = user(req);
  await gameFor(String(req.params.matchId), u.userId);
  const receiptKey = `${req.params.matchId}:${u.userId}:${req.params.requestId}`;
  const x =
    receipts.get(receiptKey) ??
    (await store.get<SavedReceipt>("receipt", receiptKey));
  if (!x) fail("NOT_FOUND", "还没找到这一手的记录", 404);
  res.json({ data: x!.receipt });
});
route("get", "/matches/:matchId/replay", async (req, res) => {
  const { g, s } = await gameFor(String(req.params.matchId), user(req).userId);
  if (g.status !== "FINISHED")
    fail("REPLAY_NOT_AVAILABLE", "打完一整场后才能看牌谱", 403);
  res.json({
    data: {
      viewerSeat: s,
      replayVersion: g.protocolVersion === "1.0" ? "1.0" : "2.0",
      protocolVersion: g.protocolVersion,
      rulesetId: RULESET,
      format: g.format,
      mode: g.mode,
      timePresetId: "standard-v1",
      matchId: g.matchId,
      players: g.players.map((p) => ({
        seat: p.seat,
        displayName: p.displayName,
        avatarId: p.avatarId,
        titleId: p.titleId,
        participantKind: p.participantKind,
        botLevel: p.botLevel,
        botPolicyVersion: p.botPolicyVersion ?? null,
      })),
      events: g.events.map(replayEvent),
      result: g.matchResult,
    },
  });
});
function maintenance() {
  return (
    process.env.MAINTENANCE === "1" ||
    (!!process.env.MAINTENANCE_FILE && existsSync(process.env.MAINTENANCE_FILE))
  );
}
route("get", "/capabilities", async (_req, res) => {
  res.json({
    data: {
      appVersion: APP_VERSION,
      buildId: release.sourceSha256,
      protocolVersion: PROTOCOL,
      formats: ["EAST_ONLY", "HANCHAN"],
      botLevels: BOT_LEVELS,
      autopilotBotLevel: AUTOPILOT_BOT_LEVEL,
      timePresetId: "standard-v1",
      maintenance: maintenance(),
      retentionDays: 30,
      auth: auth.capabilities(),
      ...social.capabilities(),
    },
  });
});
route("put", "/rooms/:roomId/config", async (req, res) =>
  mutation(req, res, async (u) => {
    const body = parse(
      z
        .object({
          format: z.enum(["EAST_ONLY", "HANCHAN"]),
          expectedRoomVersion: z.number().int(),
          lobbyGeneration: z.number().int(),
        })
        .strict(),
      req.body,
    );
    const r = waiting(req, u, true);
    if (r.config.format === body.format) return r;
    r.config.format = body.format;
    clearPreparation(r);
    roomChanged(r);
    await save(null, r);
    return r;
  }),
);
route("post", "/rooms/:roomId/rematch", async (req, res) =>
  mutation(req, res, async (u) => {
    parse(
      z
        .object({
          expectedRoomVersion: z.number().int(),
          lobbyGeneration: z.number().int(),
        })
        .strict(),
      req.body,
    );
    const r = roomFor(String(req.params.roomId), u.userId);
    generation(r, req.body.lobbyGeneration);
    if (r.hostUserId !== u.userId)
      fail("FORBIDDEN", "只有房主可以再开一场", 403);
    if (r.roomVersion !== req.body.expectedRoomVersion)
      fail("ROOM_VERSION_CONFLICT", "房间已更新");
    if (
      !r.matchId ||
      (await gameFor(r.matchId, u.userId)).g.phase !== "MATCH_RESULT"
    )
      fail("REMATCH_NOT_AVAILABLE", "请稍候，结算还在展示");
    for (const m of r.slots)
      if (m?.userId) {
        const active = rooms.current(m.userId);
        if (active && active.roomId !== r.roomId)
          fail(
            "ALREADY_IN_ROOM",
            "同桌成员已有其他未结束的房间，请先结束或离开",
          );
      }
    for (const m of r.slots)
      if (m?.userId) {
        m.connected = bindings.has(m.userId);
        m.displayName =
          auth.profiles.get(m.userId)?.displayName ?? m.displayName;
        m.avatarId = await avatarFor(m.userId);
        m.titleId = titleOf(m.userId);
      }
    try {
      openRematch(r);
    } catch {
      fail("REMATCH_NOT_AVAILABLE", "只有正常打完的牌桌才能再来一场");
    }
    roomChanged(r);
    staged!.effects.push(() => {
      for (const m of r.slots)
        if (m?.userId) {
          const binding = bindings.get(m.userId);
          if (binding) subscriptions.delete(binding.socketId);
        }
    });
    await save(null, r);
    return r;
  }),
);
const historyFilter = z
  .object({
    format: z.enum(["EAST_ONLY", "HANCHAN"]).optional(),
    mode: z.enum(["AI_PRACTICE", "FRIENDS"]).optional(),
    cursor: z.string().max(1024).optional(),
  })
  .strict();
route("get", "/history", async (req, res) => {
  const u = user(req),
    filter = parse(historyFilter, req.query);
  let cursor;
  try {
    cursor = decodeCursor(filter.cursor);
  } catch {
    fail("INVALID_PAYLOAD", "历史页码无效", 400);
  }
  const page = await store.history(u.userId, { ...filter, cursor });
  res.json({
    data: { ...page, items: page.items.map((s) => publicSummary(s, u.userId)) },
  });
});
route("get", "/stats", async (req, res) => {
  const u = user(req),
    f = parse(
      z
        .object({
          format: z.enum(["EAST_ONLY", "HANCHAN"]).optional(),
          mode: z.enum(["AI_PRACTICE", "FRIENDS"]).optional(),
          days: z.coerce.number().int().min(1).max(30).default(30),
        })
        .strict(),
      req.query,
    );
  const to = Date.now();
  res.json({
    data: await store.stats(u.userId, {
      ...f,
      from: to - f.days * 86400000,
      to,
    }),
  });
});
route("get", "/matches/:matchId", async (req, res) => {
  const u = user(req);
  const summary = await store.summary(String(req.params.matchId), u.userId);
  if (!summary) fail("FORBIDDEN", "无法查看这场比赛", 403);
  res.json({ data: publicSummary(summary!, u.userId) });
});
route("get", "/matches/:matchId/replay-position", async (req, res) => {
  const u = user(req);
  const summary = await store.summary(String(req.params.matchId), u.userId);
  if (!summary || !summary.replayAvailable)
    fail("REPLAY_NOT_AVAILABLE", "牌谱不可用", 403);
  res.json({ data: await store.position(u.userId, summary!.matchId) });
});
route("put", "/matches/:matchId/replay-position", async (req, res) =>
  mutation(req, res, async (u) => {
    const p = parse(
      z
        .object({
          handId: id,
          eventIndex: z.number().int().nonnegative(),
          viewerSeat: z.number().int().min(0).max(3),
        })
        .strict(),
      req.body,
    );
    const { g } = await gameFor(String(req.params.matchId), u.userId);
    if (g.status !== "FINISHED" || g.events[p.eventIndex]?.handId !== p.handId)
      fail(
        "REPLAY_POSITION_INVALID",
        "上次看到的地方找不到了，请从局首看起",
        400,
      );
    const data = { ...p, updatedAt: Date.now() };
    staged!.writes.push({
      kind: "replay_position",
      id: u.userId + ":" + g.matchId,
      data: { userId: u.userId, matchId: g.matchId, position: data },
    });
    return data;
  }),
);
route("post", "/diagnostics", async (req, res) => {
  const u = user(req);
  const p = parse(
    z
      .object({
        roomId: id.nullable().optional(),
        matchId: id.nullable().optional(),
      })
      .strict(),
    req.body,
  );
  let g: GameState | undefined, seat: Seat | undefined;
  if (p.roomId) roomFor(p.roomId, u.userId);
  if (p.matchId) {
    const found = await gameFor(p.matchId, u.userId);
    g = found.g;
    seat = found.s;
  }
  const diagnostic = {
    diagnosticId: uid(),
    appVersion: APP_VERSION,
    protocolVersion: PROTOCOL,
    rulesetId: RULESET,
    roomId: g?.roomId ?? p.roomId ?? null,
    matchId: g?.matchId ?? null,
    handId: g?.handId ?? null,
    phase: g?.phase ?? null,
    viewSeq: g && seat !== undefined ? g.viewSeq[seat] : null,
    serverEpoch: g?.serverEpoch ?? null,
    serverTime: Date.now(),
  };
  console.log(JSON.stringify({ event: "DIAGNOSTIC", ...diagnostic }));
  await store.commit([
    { kind: "diagnostic", id: diagnostic.diagnosticId, data: diagnostic },
  ]);
  res.json({ data: diagnostic });
});
app.use("/api/v1", (_req, res) =>
  res.status(426).json({
    error: {
      code: "PROTOCOL_UNSUPPORTED",
      message: "游戏已升级，请刷新页面",
      retryable: false,
    },
  }),
);
route("get", "/rules", async (_req, res) => {
  res.json({
    data: readFileSync(resolve(root, "docs/玩家说明.md"), "utf8"),
  });
});
app.get("/healthz", async (_req, res) => {
  try {
    await store.list("health");
    res.json({
      ok: true,
      version: APP_VERSION,
      buildId: release.sourceSha256,
      activeTables: [...games.values()].filter((g) => g.status === "RUNNING")
        .length,
    });
  } catch {
    res.status(503).json({ ok: false });
  }
});
function socketUser(socket: Socket): Session {
  return (
    auth.resolveHash(socket.data.sessionHash) ??
    fail("UNAUTHENTICATED", "登录状态已失效，请重新登录", 401)
  );
}
function ensureBinding(socket: Socket, bindingId?: string) {
  const b = bindings.get(socketUser(socket).userId);
  if (
    !b ||
    b.socketId !== socket.id ||
    (bindingId !== undefined && b.bindingId !== bindingId)
  )
    fail("CONTROL_REVOKED", errors.CONTROL_REVOKED);
  return b;
}
ns.use((socket, next) => {
  try {
    if (socket.handshake.auth.protocolVersion !== PROTOCOL)
      fail("PROTOCOL_UNSUPPORTED", "请刷新页面更新客户端");
    const u = sessionFrom(socket.handshake.headers.cookie);
    if (!u)
      return next(
        Object.assign(new Error("登录状态已失效，请重新登录"), {
          data: { code: "UNAUTHENTICATED" },
        }),
      );
    socket.data.user = u;
    socket.data.sessionHash = u.tokenHash;
    next();
  } catch (e) {
    const er = new Error(errorData(e).message);
    Object.assign(er, { data: errorData(e) });
    next(er);
  }
});
function on<T>(
  socket: Socket,
  event: string,
  schema: z.ZodType<T>,
  handler: (p: T, requestId: string, received: number) => Promise<unknown>,
) {
  socket.on(event, (message, ack) => {
    const received = performance.now();
    Promise.resolve()
      .then(() => {
        limited(`socket:${socketUser(socket).userId}`, 600);
        const b = parse(base, message);
        return handler(parse(schema, b.payload), b.requestId, received);
      })
      .then((data) => {
        if (typeof ack === "function")
          ack({ ok: true, requestId: message?.requestId, data });
      })
      .catch((e) => {
        if (typeof ack === "function")
          ack({
            ok: false,
            requestId: message?.requestId,
            error: errorData(e),
          });
        else socket.emit("server:notice", errorData(e));
      });
  });
}
const tableChat = new TableChat(store);
const scheduleGame = enqueue;
ns.on("connection", (socket) => {
  const enqueue = <T>(fn: () => Promise<T>) =>
    scheduleGame(async () => {
      socketUser(socket);
      return fn();
    });
  const u = socketUser(socket);
  social.connect(socket.id, u);
  publicRoomsChanged();
  socket.emit("server:hello", {
    protocolVersion: PROTOCOL,
    connectionId: socket.id,
    serverTime: Date.now(),
    authenticatedUserId: u.userId,
    supportedRulesetIds: [RULESET],
  });
  on(
    socket,
    "session:claim",
    z.object({ takeover: z.boolean() }).strict(),
    async (p) =>
      enqueue(async () => {
        const old = bindings.get(u.userId);
        if (old?.socketId === socket.id) return { bindingId: old.bindingId };
        if (old && !p.takeover) fail("CONTROL_IN_USE", errors.CONTROL_IN_USE);
        const binding = {
          socketId: socket.id,
          bindingId: uid(),
          sessionHash: u.tokenHash,
        };
        const r = rooms.current(u.userId);
        if (r) {
          const updated = structuredClone(r);
          updated.slots.find((m) => m?.userId === u.userId)!.connected = true;
          delete updated.offlineSince[u.userId];
          updated.presenceVersion++;
          updated.roomViewSeq++;
          if (r.matchId) {
            const { g, s } = await gameFor(r.matchId, u.userId);
            g.players[s].connected = true;
            await save(g, updated);
          } else await save(null, updated);
        }
        if (old) {
          subscriptions.delete(old.socketId);
          ns.sockets.get(old.socketId)?.emit("server:notice", {
            code: "CONTROL_REVOKED",
            message: errors.CONTROL_REVOKED,
          });
        }
        bindings.set(u.userId, binding);
        return { bindingId: binding.bindingId };
      }),
  );
  on(
    socket,
    "lobby:watch",
    z.object({ watch: z.boolean() }).strict(),
    async (p) => {
      socket.data.watchingLobby = p.watch;
      return p.watch ? publicLobby() : null;
    },
  );
  // Serialize membership checks with transfers, blocks and control handoffs.
  // A room subscription alone is never sufficient to receive a message.
  on(socket, "table:send", tableSendSchema, async (p, requestId) =>
    enqueue(async () => {
      ensureBinding(socket, p.bindingId);
      return tableChat.send(
        u.userId,
        rooms.current(u.userId),
        p,
        requestId,
        (userId, message) => {
          const target = bindings.get(userId);
          if (target && auth.resolveHash(target.sessionHash)?.userId === userId)
            ns.sockets.get(target.socketId)?.emit("table:message", message);
        },
      );
    }),
  );
  on(socket, "room:watch", z.object({ roomId: id }).strict(), async (p) =>
    enqueue(async () => {
      const r = roomFor(p.roomId, u.userId);
      const topic = `room:${r.roomId}`;
      for (const room of socket.rooms)
        if (room.startsWith("room:") && room !== topic)
          await socket.leave(room);
      await socket.join(topic);
      socket.emit("room:view", r);
      return r;
    }),
  );
  on(
    socket,
    "game:attach",
    z
      .object({
        matchId: id,
        bindingId: id,
        lastStreamId: id.nullable(),
        lastViewSeq: z.number().nullable(),
      })
      .strict(),
    async (p, requestId) =>
      enqueue(async () => {
        ensureBinding(socket, p.bindingId);
        const { g, s } = await gameFor(p.matchId, u.userId);
        subscriptions.set(socket.id, g.matchId);
        const frame = frameFor(g, s);
        frame.syncId = requestId;
        socket.emit("game:view", frame);
        return { attached: true };
      }),
  );
  on(
    socket,
    "game:sync",
    z.object({ matchId: id, syncId: id }).strict(),
    async (p) =>
      enqueue(async () => {
        ensureBinding(socket);
        const { g, s } = await gameFor(p.matchId, u.userId);
        if (subscriptions.get(socket.id) !== p.matchId)
          fail("FORBIDDEN", "请先连上牌桌", 403);
        const f = frameFor(g, s);
        f.syncId = p.syncId;
        socket.emit("game:view", f);
        return { synced: true };
      }),
  );
  on(socket, "game:action", actionSchema, async (p, requestId, received) =>
    enqueue(async () => {
      ensureBinding(socket, p.bindingId);
      const { g, s } = await gameFor(p.matchId, u.userId);
      const receipt = await actionTransaction(
        g,
        s,
        u.userId,
        requestId,
        p,
        received,
        false,
      );
      socket.emit("game:receipt", receipt);
      return receipt;
    }),
  );
  on(
    socket,
    "game:control",
    z
      .object({ matchId: id, bindingId: id, mode: z.enum(["HUMAN", "AI"]) })
      .strict(),
    async (p, requestId) =>
      enqueue(async () => {
        ensureBinding(socket, p.bindingId);
        const { g, s } = await gameFor(p.matchId, u.userId);
        const key = `control:${p.matchId}:${u.userId}:${requestId}`,
          hash = sha(canonical({ matchId: p.matchId, mode: p.mode }));
        const prior =
          httpReceipts.get(key) ?? (await store.get<HttpReceipt>("http", key));
        if (prior) {
          if (prior.hash !== hash)
            fail("REQUEST_ID_CONFLICT", errors.REQUEST_ID_CONFLICT);
          return prior.data;
        }
        if (g.status !== "RUNNING") fail("MATCH_NOT_RUNNING", "这场已经打完了");
        g.players[s].desiredControl = p.mode;
        log(g, "CONTROL_CHANGED", { seat: s, mode: p.mode });
        if (p.mode === "AI") handOverToAi(g, s);
        const record = { hash, status: 200, data: { mode: p.mode } };
        await save(g, null, [{ kind: "http", id: key, data: record }]);
        httpReceipts.set(key, record);
        return record.data;
      }),
  );
  on(
    socket,
    "time:ping",
    z.object({ clientSentAt: z.number() }).strict(),
    async (p) => ({
      clientSentAt: p.clientSentAt,
      serverReceivedAt: Date.now(),
      serverSentAt: Date.now(),
    }),
  );
  socket.on("disconnect", () => {
    social.disconnect(socket.id);
    publicRoomsChanged();
    scheduleGame(async () => {
      const b = bindings.get(u.userId);
      if (b?.socketId !== socket.id) return;
      bindings.delete(u.userId);
      subscriptions.delete(socket.id);
      const r = rooms.current(u.userId);
      if (!r) return;
      const changed = structuredClone(r);
      changed.slots.find((m) => m?.userId === u.userId)!.connected = false;
      if (changed.isRematchLobby && changed.status === "WAITING")
        changed.offlineSince[u.userId] = Date.now();
      changed.presenceVersion++;
      changed.roomViewSeq++;
      if (r.matchId) {
        const { g, s } = await gameFor(r.matchId, u.userId);
        g.players[s].connected = false;
        const d = g.decisions[s];
        if (d?.owner === "HUMAN" && !d.choice) d.blocked = true;
        await save(g, changed);
      } else await save(null, changed);
    }).catch(() => {});
  });
});
async function actionTransaction(
  g: GameState,
  s: Seat,
  actor: string,
  requestId: string,
  p: Action,
  received: number,
  internal: boolean,
): Promise<Receipt> {
  const transactionStart = performance.now();
  const key = `${g.matchId}:${actor}:${requestId}`,
    { bindingId, lastSeenViewSeq, ...logical } = p,
    hash = sha(canonical(logical));
  const previous =
    receipts.get(key) ?? (await store.get<SavedReceipt>("receipt", key));
  if (previous) {
    if (previous.hash !== hash)
      fail("REQUEST_ID_CONFLICT", errors.REQUEST_ID_CONFLICT);
    return previous.receipt;
  }
  const receipt: Receipt = {
    protocolVersion: PROTOCOL,
    serverTime: Date.now(),
    requestId,
    matchId: g.matchId,
    receiptId: uid(),
    status: "REJECTED",
  };
  try {
    const check = (condition: boolean, code: string) => {
      if (!condition) fail(code, errors[code] ?? code);
    };
    check(g.status === "RUNNING", "MATCH_NOT_RUNNING");
    check(p.serverEpoch === g.serverEpoch, "EPOCH_STALE");
    check(p.handId === g.handId, "HAND_MISMATCH");
    check(g.window?.windowId === p.windowId, "WINDOW_EXPIRED");
    const d = g.decisions[s];
    check(!!d && d.decisionId === p.decisionId, "DECISION_NOT_OWNED");
    check(!d!.choice, "DECISION_ALREADY_SUBMITTED");
    check(!d!.blocked || internal, "CONTROL_PENDING");
    check(internal || d!.owner === "HUMAN", "DECISION_NOT_OWNED");
    check(
      internal || received < (clocks.get(p.windowId) ?? -Infinity),
      "WINDOW_EXPIRED",
    );
    check(
      d!.options.some((o) => o.optionId === p.optionId),
      "OPTION_NOT_AVAILABLE",
    );
    receipt.acceptance = apply(g, s, p.optionId, requestId);
    receipt.status = "ACCEPTED";
    receipt.decisionId = p.decisionId;
  } catch (e) {
    if (!(e instanceof BusinessError)) throw e;
    receipt.error = errorData(e);
  }
  const saved = { hash, userId: actor, receipt };
  if (receipt.status === "ACCEPTED")
    await save(g, null, [{ kind: "receipt", id: key, data: saved }]);
  else await store.commit([{ kind: "receipt", id: key, data: saved }]);
  receipts.set(key, saved);
  if (receipt.status === "ACCEPTED") {
    measure("actionCommitMs", transactionStart);
    if (receipt.acceptance === "ACTION_APPLIED")
      measure("resolutionCommitMs", transactionStart);
  }
  return receipt;
}
// One outstanding job per deadline, even if storage takes longer than a tick.
// On failure the next tick will retry against the latest committed snapshot.
const scheduled = new Set<string>();
function scheduleOnce(key: string, work: () => Promise<void>) {
  if (scheduled.has(key)) return;
  scheduled.add(key);
  void enqueue(work)
    .catch(() => {}) // enqueue already logged the transaction failure
    .finally(() => scheduled.delete(key));
}
const interval = setInterval(
  () => {
    for (const roomId of rooms.expiredRematches(Date.now())) {
      scheduleOnce("room:" + roomId, async () => {
        const latest = structuredClone(rooms.get(roomId));
        if (!latest || !expireOffline(latest)) return;
        roomChanged(latest);
        await save(null, latest);
      });
    }
    for (const original of games.values()) {
      if (
        original.phase === "HAND_RESULT" &&
        original.resultDisplayUntil !== null &&
        original.resultDisplayUntil <= Date.now()
      ) {
        scheduleOnce("result:" + original.handId, async () => {
          const live = games.get(original.matchId);
          if (
            !live ||
            live.handId !== original.handId ||
            live.phase !== "HAND_RESULT" ||
            live.resultDisplayUntil === null ||
            live.resultDisplayUntil > Date.now()
          )
            return;
          const g = draftGame(live);
          advanceResult(g);
          await save(g, null);
        });
        continue;
      }
      if (original.status !== "RUNNING" || !original.window) continue;
      for (const s of SEATS) {
        const d = original.decisions[s];
        if (!d || d.choice) continue;
        if (
          performance.now() >=
          (clocks.get(original.window.windowId) ?? Infinity)
        )
          scheduleOnce("timeout:" + d.decisionId, async () => {
            const live = games.get(original.matchId);
            if (
              !live ||
              live.decisions[s]?.decisionId !== d.decisionId ||
              live.decisions[s]?.choice
            )
              return;
            const g = draftGame(live);
            const fallback = timeoutOption(g, s);
            if (!fallback) return;
            await actionTransaction(
              g,
              s,
              `TIMEOUT:${s}`,
              `timeout:${d.decisionId}`,
              {
                matchId: g.matchId,
                handId: g.handId,
                serverEpoch: g.serverEpoch,
                bindingId: "INTERNAL",
                windowId: g.window!.windowId,
                decisionId: d.decisionId,
                optionId: fallback.optionId,
                lastSeenViewSeq: 0,
              },
              performance.now(),
              true,
            );
          });
        else if (d.owner === "AI" && !botPending.has(d.decisionId)) {
          botPending.add(d.decisionId);
          const input = project(original, s);
          const started = performance.now();
          bots
            .choose(input)
            .then(async (optionId) => {
              measure(BOT_LEVEL_METRICS[botLevelOf(input)], started);
              if (!optionId) return;
              const computeMs = performance.now() - started;
              if (computeMs > 500)
                console.log(
                  JSON.stringify({
                    event: "BOT_SLOW",
                    ms: Math.round(computeMs),
                  }),
                );
              const readyAt = botReadyAt(
                original.window!,
                clocks.get(original.window!.windowId) ?? -Infinity,
                s,
                process.env.NODE_ENV === "test" &&
                  process.env.FAST_TEST === "1",
                d.options.find((o) => o.optionId === optionId)?.type,
              );
              const remaining = readyAt - performance.now();
              if (remaining > 0) await pause(remaining);
              if (closing) return;
              return enqueue(async () => {
                if (closing) return;
                const live = games.get(original.matchId);
                if (
                  !live ||
                  live.status !== "RUNNING" ||
                  live.decisions[s]?.decisionId !== d.decisionId ||
                  live.decisions[s]?.owner !== "AI" ||
                  live.decisions[s]?.choice ||
                  live.serverEpoch !== original.serverEpoch
                )
                  return;
                if (
                  performance.now() >=
                  (clocks.get(live.window!.windowId) ?? -Infinity)
                )
                  return;
                const g = draftGame(live);
                const payload: Action = {
                  matchId: g.matchId,
                  handId: g.handId,
                  serverEpoch: g.serverEpoch,
                  bindingId: "INTERNAL",
                  windowId: g.window!.windowId,
                  decisionId: d.decisionId,
                  optionId,
                  lastSeenViewSeq: 0,
                };
                await actionTransaction(
                  g,
                  s,
                  `BOT:${s}`,
                  `bot:${d.decisionId}`,
                  payload,
                  performance.now(),
                  true,
                );
              });
            })
            .catch((e) =>
              console.error(
                JSON.stringify({ event: "BOT_ERROR", message: e.message }),
              ),
            )
            .finally(() => botPending.delete(d.decisionId));
        }
      }
    }
  },
  process.env.NODE_ENV === "test" && process.env.FAST_TEST === "1" ? 10 : 200,
);
const authExpiry = setInterval(() => {
  const expired = new Set(
    [...ns.sockets.values()]
      .filter((socket) => !auth.resolveHash(socket.data.sessionHash))
      .map((socket) => socket.data.sessionHash as string),
  );
  for (const hash of expired)
    void enqueue(() => releaseAuthContext(hash, true)).catch(() => {});
}, 1000);
const cleanup = setInterval(() => {
  flushMetrics();
  void auth.purgeExpiredLimits().catch(() => {});
  for (const cache of [receipts, httpReceipts])
    while (cache.size > 5000) cache.delete(cache.keys().next().value!);
  const activeWindows = new Set(
    [...games.values()].map((g) => g.window?.windowId),
  );
  for (const key of clocks.keys())
    if (!activeWindows.has(key)) clocks.delete(key);
  tableChat.cleanup();
  for (const [key, v] of rate) if (Date.now() - v.at > 120000) rate.delete(key);
}, 60000);
if (
  process.env.NODE_ENV === "production" &&
  (!process.env.SESSION_SECRET ||
    process.env.SESSION_SECRET.length < 32 ||
    !process.env.PUBLIC_ORIGIN)
)
  throw Error(
    "Production requires SESSION_SECRET (32+ chars) and PUBLIC_ORIGIN",
  );
app.use("/api", (_req, res) => {
  res.status(404).json({
    error: { code: "NOT_FOUND", message: "找不到这个接口", retryable: false },
  });
});
const staticDirectory = process.env.STATIC_DIR ?? resolve(root, "dist");
if (existsSync(resolve(staticDirectory, "index.html"))) {
  // Vite fingerprints its generated assets. A missing old chunk must never
  // receive the HTML application shell with a successful JavaScript status.
  app.use(
    "/assets",
    express.static(resolve(staticDirectory, "assets"), {
      index: false,
      maxAge: "1y",
      immutable: true,
    }),
    (_req, res) => res.status(404).set("Cache-Control", "no-store").end(),
  );
  app.use(
    express.static(staticDirectory, {
      index: false,
      maxAge: "1h",
      setHeaders(res, path) {
        if (path.endsWith(".html")) res.setHeader("Cache-Control", "no-cache");
      },
    }),
  );
  app.get("/{*path}", (_req, res) =>
    res
      .set("Cache-Control", "no-cache")
      .sendFile(resolve(staticDirectory, "index.html")),
  );
}
app.use((err: unknown, _req: Request, res: Response, _next: unknown) =>
  res.status((err as any)?.type === "entity.too.large" ? 413 : 400).json({
    error: {
      code:
        (err as any)?.type === "entity.too.large"
          ? "PAYLOAD_TOO_LARGE"
          : "INVALID_PAYLOAD",
      message:
        (err as any)?.type === "entity.too.large"
          ? "上传内容超过大小限制"
          : "请求无法解析",
      retryable: false,
    },
  }),
);
const port = Number(process.env.PORT ?? 3000),
  host = process.env.HOST ?? "127.0.0.1";
http.listen(port, host, () =>
  console.log(`Mahjong server http://${host}:${port}`),
);
async function shutdown() {
  if (closing) return;
  closing = true;
  clearInterval(interval);
  clearInterval(cleanup);
  clearInterval(authExpiry);
  clearInterval(matchTimer);
  clearInterval(socialTimer);
  clearInterval(socialCleanup);
  if (publicTimer) clearTimeout(publicTimer);
  await new Promise<void>((done) => io.close(() => done()));
  // Socket disconnects can enqueue final presence updates during io.close().
  await tail;
  await mailQueue.close();
  await bots.close();
  flushMetrics();
  await store.close();
  process.exit(0);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

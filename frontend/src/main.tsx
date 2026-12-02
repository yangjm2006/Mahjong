import { readLocalPreference, writeLocalPreference } from "./table-preferences";
import { formatName } from "./match-labels";
import { useSocial } from "./use-social";
import { Avatar } from "./Avatar";
import { TailBadge } from "./rating-view";
import { MatchPanel, PublicTables } from "./public-lobby";
import React, { lazy, Suspense, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { io, type Socket } from "socket.io-client";
import {
  PROTOCOL,
  RULESET,
  type Room,
  type Frame,
  type CurrentUser,
  type AuthCapabilities,
  type BotLevel,
  type MatchFormat,
  type MatchFound,
  type MatchQueueStatus,
  type PublicLobby,
  BOT_LEVELS,
  botLevelLabel,
} from "../../shared/types";
import "./style.css";
import { api } from "./api";
import type { AccountPage, ProfileSection } from "./account";
import { Tile } from "./Tile";
import { loadSounds, playSound } from "./sounds";
import { SoundToggles } from "./sound-toggles";
const Game = lazy(() => import("./Game").then((m) => ({ default: m.Game })));
const Rules = lazy(() =>
  import("./rules-page").then((m) => ({ default: m.RulesPage })),
);
const AccountPanel = lazy(() =>
  import("./account").then((m) => ({ default: m.AccountPanel })),
);
const History = lazy(() =>
  import("./history-pages").then((m) => ({ default: m.History })),
);
const SocialPage = lazy(() =>
  import("./social-page").then((m) => ({ default: m.SocialPage })),
);

const uuid = () => crypto.randomUUID();
type Me = CurrentUser;
type Screen = "home" | "room" | "game" | "rules" | "replay" | "account";
const Replay = lazy(() => import("./Replay"));

class PageBoundary extends React.Component<
  React.PropsWithChildren,
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed)
      return (
        <main className="loading boot-retry">
          <p role="alert">这一页暂时无法打开，请刷新后重试。</p>
          <button className="secondary" onClick={() => location.reload()}>
            刷新页面
          </button>
        </main>
      );
    return (
      <Suspense
        fallback={
          <main className="loading" role="status">
            正在打开…
          </main>
        }
      >
        {this.props.children}
      </Suspense>
    );
  }
}
function LeaveTableDialog({ decide }: { decide: (leave: boolean) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const stay = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    stay.current?.focus();
    return () => element.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="leave-dialog"
      aria-labelledby="leave-prompt-title"
      aria-describedby="leave-prompt-detail"
      onCancel={(event) => {
        event.preventDefault();
        decide(false);
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) decide(false);
      }}
    >
      <section className="modal leave-prompt">
        <h2 id="leave-prompt-title">离开现在这桌？</h2>
        <p id="leave-prompt-detail" className="modal-sub">
          离开后，其他人就能坐这个位子。再回来时需要重新入座。
        </p>
        <div className="leave-prompt-actions">
          <button
            className="secondary"
            ref={stay}
            onClick={() => decide(false)}
          >
            留在这桌
          </button>
          <button className="primary" onClick={() => decide(true)}>
            离开，去新的一桌
          </button>
        </div>
      </section>
    </dialog>
  );
}

function App() {
  const [me, setMe] = useState<Me | null>(null),
    [boot, setBoot] = useState(true),
    [bootError, setBootError] = useState(""),
    [bootAttempt, setBootAttempt] = useState(0),
    [name, setName] = useState(""),
    [code, setCode] = useState(
      new URLSearchParams(location.search).get("invite") ?? "",
    ),
    [room, setRoom] = useState<Room | null>(null),
    [frame, setFrame] = useState<Frame | null>(null),
    [screen, setScreen] = useState<Screen>(() =>
      new URLSearchParams(location.search).has("replay") ? "replay" : "home",
    ),
    [beforeRules, setBeforeRules] = useState<Screen>("home"),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [network, setNetwork] = useState(false),
    [controlReady, setControlReady] = useState(false),
    [claimError, setClaimError] = useState(""),
    [takeover, setTakeover] = useState(false),
    [sound, setSound] = useState(readLocalPreference("mj_sound") === "true"),
    [music, setMusic] = useState(readLocalPreference("mj_music") === "true"),
    [replayTarget, setReplayTarget] = useState<{
      id: string;
      handId?: string;
      from?: "history" | "game";
    } | null>(() => {
      const id = new URLSearchParams(location.search).get("replay");
      return id ? { id } : null;
    }),
    [inviteLevels, setInviteLevels] = useState<Record<number, BotLevel>>({}),
    [capabilities, setCapabilities] = useState<{
      formats: ("EAST_ONLY" | "HANCHAN")[];
      botLevels: BotLevel[];
      maintenance: boolean;
      auth?: AuthCapabilities;
      profileEditing?: boolean;
      sessionManagement?: boolean;
      friends?: boolean;
      friendInvitations?: boolean;
    } | null>(null),
    [accountPage, setAccountPage] = useState<AccountPage>("profile"),
    [profileSection, setProfileSection] = useState<ProfileSection>("profile"),
    [friendFromLink, setFriendFromLink] = useState(
      () => new URLSearchParams(location.search).get("friend") ?? "",
    ),
    [sessionEpoch, setSessionEpoch] = useState(0),
    [authPaused, setAuthPaused] = useState(false),
    [lobby, setLobby] = useState<PublicLobby | null>(null),
    [matching, setMatching] = useState<MatchQueueStatus | null>(null),
    [leavePrompt, setLeavePrompt] = useState<((ok: boolean) => void) | null>(
      null,
    );
  const social = useSocial(
    me?.identityKind === "ACCOUNT" && !authPaused
      ? me.userId + ":" + sessionEpoch
      : null,
    !!capabilities?.friends,
    network,
  );
  const friendsPending =
    me?.identityKind === "ACCOUNT" && capabilities?.friends
      ? (social.snapshot?.counts.total ?? 0)
      : 0;
  const socialRefresh = useRef(social.refresh);
  socialRefresh.current = social.refresh;
  const initialReplayIntent = useRef(
    new URLSearchParams(location.search).has("replay"),
  );
  const identityGeneration = useRef(0);
  const queueRevision = useRef(0);
  const socket = useRef<Socket | null>(null),
    binding = useRef(""),
    latest = useRef<Frame | null>(null),
    roomRef = useRef<Room | null>(null),
    meRef = useRef<Me | null>(null);
  meRef.current = me;
  function showRoom(next: Room | null) {
    const current = roomRef.current;
    if (next && current?.roomId === next.roomId && current.roomViewSeq > next.roomViewSeq)
      return;
    roomRef.current = next;
    setRoom(next);
    const seated = next?.status === "WAITING" || next?.status === "PLAYING";
    const roomId = seated ? next.roomId : null;
    const matchId = seated ? next.matchId : null;
    setMe((user) =>
      user && (user.roomId !== roomId || user.matchId !== matchId)
        ? { ...user, roomId, matchId }
        : user,
    );
  }
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      if ((e as any).code === "UNAUTHENTICATED") {
        clearIdentityContext(true);
        setAccountPage("login");
        setScreen("account");
      }
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  function emit<T>(
    event: string,
    payload: T,
    requestId: string = uuid(),
  ): Promise<any> {
    return new Promise((resolve, reject) => {
      const s = socket.current,
        generation = identityGeneration.current;
      if (!s?.connected) {
        reject(new Error("正在连接，请稍候"));
        return;
      }
      s.timeout(10000).emit(
        event,
        { protocolVersion: PROTOCOL, requestId, payload },
        (err: Error | null, r: any) => {
          if (
            socket.current !== s ||
            identityGeneration.current !== generation
          ) {
            reject(new Error("连接有变，正在重新同步"));
            return;
          }
          if (err) reject(new Error("这一手还没有回音，正在确认"));
          else if (!r?.ok)
            reject(
              Object.assign(
                new Error(r?.error?.message ?? "没能完成，请再试一次"),
                {
                  code: r?.error?.code,
                },
              ),
            );
          else resolve(r.data);
        },
      );
    });
  }
  async function attach(matchId: string) {
    if (!binding.current) return;
    const generation = identityGeneration.current;
    await emit("game:attach", {
      matchId,
      bindingId: binding.current,
      lastStreamId: latest.current?.streamId ?? null,
      lastViewSeq: latest.current?.viewSeq ?? null,
    });
    if (generation === identityGeneration.current && latest.current?.matchId === matchId)
      setScreen("game");
  }
  async function watch(r: Room) {
    const generation = identityGeneration.current;
    if (!r.slots.some((member) => member?.userId === meRef.current?.userId))
      return;
    showRoom(r);
    await emit("room:watch", { roomId: r.roomId });
    const current = roomRef.current;
    if (generation !== identityGeneration.current || current?.roomId !== r.roomId) return;
    if (current.matchId) await attach(current.matchId);
    else setScreen("room");
  }
  async function claim(force = false) {
    const generation = identityGeneration.current,
      connection = socket.current,
      connectionId = connection?.id;
    setClaimError("");
    const valid = () =>
      generation === identityGeneration.current &&
      connection === socket.current && connection?.connected && connection.id === connectionId;
    try {
      const r = await emit("session:claim", { takeover: force });
      if (!valid()) return;
      binding.current = r.bindingId;
      setTakeover(false);
      const u = await api<Me>("/me");
      if (!valid()) return;
      meRef.current = u;
      setMe(u);
      if (u.roomId) {
        const r = await api<Room>("/rooms/" + u.roomId);
        if (!valid()) return;
        await watch(r);
      } else if (roomRef.current?.matchId) {
        const previous = roomRef.current;
        const finishedRoom = await api<Room>("/rooms/" + previous.roomId).catch((e) => {
          if (e.code === "FORBIDDEN" || e.code === "NOT_FOUND") return null;
          throw e;
        });
        if (!valid()) return;
        if (finishedRoom && finishedRoom.matchId === previous.matchId) await watch(finishedRoom);
        else {
          showRoom(null);
          await attach(previous.matchId!);
        }
      } else if (roomRef.current) {
        showRoom(null);
        setScreen((old) => old === "room" ? "home" : old);
      }
      if (!valid()) return;
      if (initialReplayIntent.current) {
        setScreen("replay");
        initialReplayIntent.current = false;
      }
      setControlReady(true);
    } catch (e) {
      if (!valid()) return;
      if ((e as any).code === "CONTROL_IN_USE") {
        setTakeover(true);
        binding.current = "";
      } else if ((e as any).code === "UNAUTHENTICATED") {
        clearIdentityContext(true);
        setAccountPage("login");
        setScreen("account");
      } else setClaimError((e as Error).message);
    }
  }
  useEffect(() => {
    let active = true;
    Promise.all([
      api<NonNullable<typeof capabilities>>("/capabilities"),
      api<Me>("/me").catch((e) => {
        if (e.code === "UNAUTHENTICATED") return null;
        throw e;
      }),
    ])
      .then(([caps, user]) => {
        if (!active) return;
        setCapabilities(caps);
        setMe(user);
      })
      .catch((e) => { if (active) setBootError(e.message); })
      .finally(() => { if (active) setBoot(false); });
    return () => { active = false; };
  }, [bootAttempt]);
  useEffect(() => {
    if (!me?.userId || authPaused) return;
    const s = io("/game", {
      path: import.meta.env.BASE_URL + "socket.io",
      auth: { protocolVersion: PROTOCOL },
      withCredentials: true,
    });
    socket.current = s;
    let active = true;
    const expectedUser = me.userId,
      generation = identityGeneration.current;
    const valid = () =>
      active &&
      generation === identityGeneration.current &&
      meRef.current?.userId === expectedUser;
    s.on("connect", () => {
      if (!valid()) return;
      setNetwork(true);
      claim();
    });
    s.on("disconnect", () => {
      if (!valid()) return;
      setNetwork(false);
      setControlReady(false);
      setClaimError("");
      binding.current = "";
    });
    s.on("connect_error", (e) => {
      if (!valid()) return;
      setNetwork(false);
      setError(e.message);
    });
    s.on("lobby:rooms", (l: PublicLobby) => {
      if (valid()) setLobby(l);
    });
    s.on("match:status", (q: MatchQueueStatus) => {
      if (!valid()) return;
      queueRevision.current++;
      setMatching(q);
    });
    s.on("match:found", (m: MatchFound) => {
      if (!valid()) return;
      queueRevision.current++;
      setMatching(null);
      latest.current = null;
      setFrame(null);
      api<Room>("/rooms/" + m.roomId)
        .then((r) => {
          if (valid()) return watch(r);
        })
        .catch((e) => setError(e.message));
    });
    s.on("social:changed", () => {
      if (valid()) void socialRefresh.current();
    });
    s.on("room:view", (r: Room) => {
      if (!valid()) return;
      if (roomRef.current && roomRef.current.roomId !== r.roomId) return;
      if (roomRef.current && r.roomViewSeq < roomRef.current.roomViewSeq) return;
      const rating = r.slots.find(
        (m) => m?.userId === meRef.current?.userId,
      )?.rating;
      if (rating != null)
        setMe((old) => (old && old.rating !== rating ? { ...old, rating } : old));
      if (
        r.status === "CLOSED" ||
        !r.slots.some((m) => m?.userId === meRef.current?.userId)
      ) {
        if (roomRef.current?.roomId === r.roomId) {
          showRoom(null);
          setScreen("home");
        }
        return;
      }
      if (
        r.status === "WAITING" &&
        (!roomRef.current ||
          r.lobbyGeneration > roomRef.current.lobbyGeneration)
      ) {
        latest.current = null;
        setFrame(null);
        setScreen("room");
      }
      showRoom(r);
      if (r.matchId && r.matchId !== latest.current?.matchId && binding.current)
        attach(r.matchId).catch((e) => setError(e.message));
    });
    s.on("game:view", (f: Frame) => {
      if (!valid()) return;
      if (
        roomRef.current?.status === "WAITING" &&
        roomRef.current.previousMatchIds.includes(f.matchId)
      )
        return;
      const old = latest.current;
      if (
        old &&
        old.streamId === f.streamId &&
        (f.viewSeq < old.viewSeq || (f.viewSeq === old.viewSeq && !f.syncId))
      )
        return;
      if (old && old.streamId !== f.streamId && !f.syncId) return;
      latest.current = f;
      setFrame(f);
    });
    s.on("server:notice", (n: { code: string; message: string }) => {
      if (!valid()) return;
      setError(n.message);
      if (n.code === "SESSION_REVOKED" || n.code === "AUTH_CONTEXT_RELEASED") {
        clearIdentityContext(n.code === "SESSION_REVOKED");
        setAuthPaused(true);
        if (n.code === "SESSION_REVOKED") {
          setAccountPage("login");
          setScreen("account");
        }
        return;
      }
      if (n.code === "CONTROL_REVOKED") {
        binding.current = "";
        setControlReady(false);
        setTakeover(true);
        latest.current = null;
        setFrame(null);
      }
    });
    return () => {
      active = false;
      s.removeAllListeners();
      s.disconnect();
      socket.current = null;
    };
  }, [me?.userId, sessionEpoch, authPaused]);
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (screen === "replay" && replayTarget)
      params.set("replay", replayTarget.id);
    else params.delete("replay");
    const q = params.toString();
    history.replaceState(null, "", location.pathname + (q ? "?" + q : ""));
  }, [screen, replayTarget]);
  async function login() {
    await run(async () => {
      const u = await api<Me>("/sessions/guest", "POST", {
        displayName: name.trim(),
      });
      setAuthPaused(false);
      setMe({ ...u, roomId: null, matchId: null });
    });
  }
  // A shared `?friend=` link opens the friends page with that code looked up.
  useEffect(() => {
    if (
      friendFromLink &&
      me?.identityKind === "ACCOUNT" &&
      capabilities?.friends &&
      !authPaused &&
      (screen === "home" || screen === "room")
    )
      openAccount("profile", "friends");
  }, [friendFromLink, me?.identityKind, capabilities?.friends, authPaused]);
  function consumeFriendLink() {
    setFriendFromLink("");
    const params = new URLSearchParams(location.search);
    params.delete("friend");
    const q = params.toString();
    history.replaceState(null, "", location.pathname + (q ? "?" + q : ""));
  }
  const inviteConsumed = useRef(false);
  useEffect(() => {
    if (
      screen === "account" ||
      authPaused ||
      !controlReady ||
      inviteConsumed.current
    )
      return;
    const pending = new URLSearchParams(location.search).get("invite");
    if (!pending) return;
    inviteConsumed.current = true;
    const params = new URLSearchParams(location.search);
    params.delete("invite");
    const query = params.toString();
    history.replaceState(null, "", location.pathname + (query ? "?" + query : ""));
    void join(pending);
  }, [controlReady, screen, authPaused]);
  // Public tables are pushed live while the lounge is on screen.
  useEffect(() => {
    if (!network || screen !== "home" || !me) return;
    let active = true;
    emit("lobby:watch", { watch: true })
      .then((l: PublicLobby) => active && setLobby(l))
      .catch(() => {});
    return () => {
      active = false;
      emit("lobby:watch", { watch: false }).catch(() => {});
    };
  }, [network, screen, me?.userId]);
  // The queue lives on the server; resync after every reconnect.
  useEffect(() => {
    if (!network || !me) return;
    let active = true;
    const revision = queueRevision.current;
    api<MatchQueueStatus>("/match/queue")
      .then((status) => {
        if (active && revision === queueRevision.current) setMatching(status);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [network, me?.userId]);
  const isHost = !!room && room.hostUserId === me?.userId,
    meReady = !!room?.slots.find((m) => m?.userId === me?.userId)?.ready,
    readyCount = room?.slots.filter((m) => m?.ready).length ?? 0,
    allReady = readyCount === 4;
  // A finished table no longer holds the seat; only WAITING/PLAYING do.
  const liveRoom =
    room && (room.status === "WAITING" || room.status === "PLAYING")
      ? room
      : null,
    seatedRoomId = liveRoom?.roomId ?? me?.roomId ?? null,
    inMatch = liveRoom ? liveRoom.status === "PLAYING" : !!me?.matchId;
  /** Before taking another seat: ask, then leave the waiting room. False keeps the seat. */
  async function leaveFirst(): Promise<boolean> {
    const roomId = seatedRoomId;
    if (!roomId) return true;
    if (inMatch) throw Error("这一局还没打完，先回牌桌吧");
    const opener = document.activeElement;
    const ok = await new Promise<boolean>((resolve) =>
      setLeavePrompt(() => resolve),
    );
    setLeavePrompt(null);
    if (!ok) {
      if (opener instanceof HTMLElement) requestAnimationFrame(() => opener.focus());
      return false;
    }
    const old =
      liveRoom?.roomId === roomId
        ? liveRoom
        : await api<Room>("/rooms/" + roomId);
    await api("/rooms/" + roomId + "/leave", "POST", {
      lobbyGeneration: old.lobbyGeneration,
    });
    showRoom(null);
    return true;
  }
  async function startMatch(format: MatchFormat) {
    await run(async () => {
      if (!(await leaveFirst())) return;
      await changeQueue("POST", format);
    });
  }
  async function cancelMatch() {
    await run(() => changeQueue("DELETE"));
  }
  async function changeQueue(method: "POST" | "DELETE", format?: MatchFormat) {
    const revision = ++queueRevision.current;
    const status = await api<MatchQueueStatus>("/match/queue", method, format && { format });
    if (revision === queueRevision.current) setMatching(status);
  }
  async function joinPublic(roomId: string) {
    if (liveRoom && roomId === liveRoom.roomId) return setScreen("room");
    await run(async () => {
      if (!(await leaveFirst())) return;
      const r = await api<Room>("/rooms/" + roomId + "/join", "POST", {});
      latest.current = null;
      setFrame(null);
      await watch(r);
    });
  }
  async function newRoom() {
    await run(async () => {
      if (!(await leaveFirst())) return;
      const r = await api<Room>("/rooms", "POST", {
        format: "EAST_ONLY",
        rulesetId: RULESET,
        timePresetId: "standard-v1",
        visibility: "PRIVATE",
      });
      latest.current = null;
      setFrame(null);
      await watch(r);
    });
  }
  async function join(inviteCode: string) {
    if (liveRoom && inviteCode === liveRoom.inviteCode)
      return setScreen(liveRoom.matchId ? "game" : "room");
    const generation = identityGeneration.current;
    await run(async () => {
      if (!(await leaveFirst())) return;
      if (generation !== identityGeneration.current) return;
      const joined = await api<Room>("/rooms/join", "POST", { inviteCode });
      if (generation === identityGeneration.current) await watch(joined);
    });
  }
  async function roomAction(path: string, method: string, body?: unknown) {
    await run(async () => {
      try {
        const r = await api<Room>(
          "/rooms/" + room!.roomId + path,
          method,
          {
            ...((body as object) ?? {}),
            lobbyGeneration: room!.lobbyGeneration,
          },
          method === "DELETE"
            ? {
                expectedRoomVersion: String(room!.roomVersion),
                "Lobby-Generation": String(room!.lobbyGeneration),
              }
            : {},
        );
        if (r.roomId && roomRef.current?.roomId === r.roomId) {
          const wasReady = room!.slots.find(
            (m) => m?.userId === me?.userId,
          )?.ready;
          showRoom(r);
          if (wasReady && (path === "/config" || path.endsWith("/bot")))
            setError("牌桌有变，请重新准备");
        }
      } catch (e) {
        const current = await api<Room>("/rooms/" + room!.roomId);
        if (roomRef.current?.roomId === current.roomId) showRoom(current);
        throw e;
      }
    });
  }
  function showRules() {
    if (screen !== "rules") setBeforeRules(screen);
    setScreen("rules");
  }
  function toggleSound() {
    setSound((v) => {
      writeLocalPreference("mj_sound", String(!v));
      if (!v) void loadSounds().then(() => playSound("discard"));
      return !v;
    });
  }
  useEffect(() => {
    if (sound) void loadSounds();
  }, [sound]);
  function toggleMusic() {
    setMusic((v) => {
      writeLocalPreference("mj_music", String(!v));
      return !v;
    });
  }
  function openReplay(id: string, handId?: string) {
    setReplayTarget({ id, handId, from: screen === "game" ? "game" : "history" });
    setScreen("replay");
  }
  async function rematch() {
    if (!room) return;
    await run(async () => {
      const r = await api<Room>("/rooms/" + room.roomId);
      const next = await api<Room>("/rooms/" + r.roomId + "/rematch", "POST", {
        expectedRoomVersion: r.roomVersion,
        lobbyGeneration: r.lobbyGeneration,
      });
      latest.current = null;
      setFrame(null);
      await watch(next);
    });
  }
  function clearIdentityContext(clearMe: boolean) {
    identityGeneration.current++;
    queueRevision.current++;
    inviteConsumed.current = false;
    binding.current = "";
    latest.current = null;
    showRoom(null);
    setFrame(null);
    setTakeover(false);
    setControlReady(false);
    setClaimError("");
    setMatching(null);
    setLobby(null);
    setReplayTarget(null);
    initialReplayIntent.current = false;
    for (const key of Object.keys(sessionStorage))
      if (key.startsWith("mj_pending_")) sessionStorage.removeItem(key);
    if (clearMe) {
      meRef.current = null;
      setMe(null);
    }
    setNetwork(false);
  }
  function openAccount(
    page: AccountPage = "profile",
    section: ProfileSection = "profile",
  ) {
    setAccountPage(page);
    setProfileSection(section);
    setScreen("account");
  }
  async function authIdentity(result: "changed" | "logout" | "loginRequired") {
    if (result === "logout") {
      clearIdentityContext(true);
      setAuthPaused(false);
      setSessionEpoch((v) => v + 1);
      setScreen("home");
      return;
    }
    if (result === "loginRequired") {
      const current = await api<Me>("/me").catch(() => null);
      setMe(current);
      if (!current) clearIdentityContext(true);
      setAccountPage("login");
      setScreen("account");
      setError("已完成，请用账号重新登录。");
      return;
    }
    const current = await api<Me>("/me");
    clearIdentityContext(false);
    setMe(current);
    meRef.current = current;
    setAuthPaused(false);
    setSessionEpoch((v) => v + 1);
    setAccountPage(current.identityKind === "GUEST" ? "register" : "profile");
    setProfileSection("profile");
    setScreen("account");
    setCapabilities(await api<any>("/capabilities"));
  }
  async function releaseForAuth() {
    await api("/auth/release-control", "POST", {});
    clearIdentityContext(false);
    setAuthPaused(true);
    setMe((old) => (old ? { ...old, roomId: null, matchId: null } : null));
    setScreen("account");
  }
  function cancelAccount() {
    // Only a paused identity (released for an auth step) needs a fresh session.
    if (authPaused) {
      setAuthPaused(false);
      setSessionEpoch((v) => v + 1);
    }
    setScreen(frame ? "game" : room ? "room" : "home");
  }
  const view = frame?.state;
  return (
    <div className={`app ${screen === "game" ? "game-app" : ""}`}>
      <header className="header">
        <button className="brand" onClick={() => setScreen("home")}>
          <span className="brand-seal">烛</span>
          <span>
            明烛<span className="brand-en">Mingzhu</span>
          </span>
        </button>
        <nav>
          <button
            className={screen === "home" ? "active" : ""}
            onClick={() => setScreen("home")}
          >
            首页
          </button>
          {room && (
            <button
              className={screen === "room" || screen === "game" ? "active" : ""}
              onClick={() => setScreen(room.matchId ? "game" : "room")}
            >
              牌桌
            </button>
          )}
          <button
            className={screen === "rules" ? "active" : ""}
            onClick={showRules}
          >
            规则
          </button>
        </nav>
        <div className="user">
          <span
            className={`status-dot ${network ? "on" : ""}`}
            role="img"
            aria-label={network ? "已连接" : "未连接"}
            title={network ? "已连接" : "未连接"}
          />
          <button
            className={`account-entry${screen === "account" ? " active" : ""}`}
            aria-label={
              friendsPending ? `个人信息，${friendsPending} 条待处理` : "个人信息"
            }
            onClick={() => openAccount(me ? "profile" : "login")}
          >
            {me?.identityKind === "ACCOUNT" && <Avatar id={me.avatarId} />}
            <span className="identity-name">{me?.displayName ?? "登录"}</span>
            {me?.identityKind === "GUEST" && (
              <span className="identity-kind">游客</span>
            )}
            {friendsPending > 0 && (
              <span className="social-badge" aria-hidden="true">
                {friendsPending}
              </span>
            )}
          </button>
          <SoundToggles
            sound={sound}
            music={music}
            onSound={toggleSound}
            onMusic={toggleMusic}
          />
        </div>
      </header>
      {error && (
        <div className="toast" role="alert">
          <span>{error}</span>
          <button onClick={() => setError("")} aria-label="关闭">
            ×
          </button>
        </div>
      )}
      {leavePrompt && <LeaveTableDialog decide={leavePrompt} />}
      {takeover && (
        <div className="takeover">
          <p>这张牌桌的灯，正亮在另一个页面里。</p>
          <button className="primary" onClick={() => run(() => claim(true))}>
            在这里继续
          </button>
        </div>
      )}
      {network && claimError && !takeover && (
        <div className="takeover">
          <p role="alert">{claimError}</p>
          <button className="primary" onClick={() => void claim()}>重新连接牌桌</button>
        </div>
      )}
      {capabilities?.maintenance && (
        <p className="maintenance-notice" role="status">
          正在扫雪修灯：进行中的对局照常，暂不开新桌。
        </p>
      )}
      <PageBoundary key={screen === "replay" && replayTarget?.from === "history" ? "account" : screen}>
      {boot ? (
        <main className="loading">掸掸雪，正在为你留座…</main>
      ) : bootError ? (
        <main className="loading boot-retry">
          <p role="alert">{bootError}</p>
          <button className="secondary" onClick={() => {
            setBootError("");
            setBoot(true);
            setBootAttempt((n) => n + 1);
          }}>重新连接</button>
        </main>
      ) : screen === "home" ? (
        <main className="lounge">
          <section className="lounge-stage">
            <div className="lounge-inner">
              <div className="hero-copy">
                <h1>
                  山上落雪，
                  <br />
                  桌边点灯。
                </h1>
                <p className="intro">
                  发一条链接，朋友推门就坐；
                  <br />
                  缺一家，请假想妖来凑。
                </p>
              </div>
              {!me ? (
                <form
                  className="entry-card"
                  onSubmit={(e) => {
                    e.preventDefault();
                    login();
                  }}
                >
                  <h2>留个名字，进屋坐</h2>
                  <div className="entry-row">
                    <input
                      id="nickname"
                      aria-label="牌桌上的名字"
                      placeholder="牌桌上怎么称呼你"
                      maxLength={16}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      autoComplete="nickname"
                    />
                    <button className="primary" disabled={busy || !name.trim()}>
                      入座
                    </button>
                  </div>
                  <small>不必注册。关了页面再回来，灯和座位都还在。</small>
                  <div className="account-shortcuts">
                    <button
                      type="button"
                      className="text-button"
                      disabled={!capabilities?.auth?.passwordLogin}
                      onClick={() => openAccount("login")}
                    >
                      已有账号，登录
                    </button>
                  </div>
                </form>
              ) : (
                <div className="entry-card">
                  <h2>
                    {liveRoom
                      ? inMatch
                        ? "你的对局正在进行"
                        : "你已在牌桌入座"
                      : "灯还亮着，来一局？"}
                  </h2>
                  <p className="guest-hint">
                    {liveRoom ? (
                      <>
                        {formatName(liveRoom.config.format)}
                        {inMatch
                          ? "，回桌后可继续对局。"
                          : `，已有 ${readyCount} / 4 家准备。`}
                      </>
                    ) : me.identityKind === "ACCOUNT" ? (
                      `${me.displayName}，回来啦，座位给你焐着。`
                    ) : (
                      <>
                        你现在是游客。
                        {capabilities?.auth?.registration && (
                          <>
                            <button
                              className="text-button"
                              onClick={() => openAccount("register")}
                            >
                              注册
                            </button>
                            后，换台设备也能接着打。
                          </>
                        )}
                      </>
                    )}
                  </p>
                  <div className="create-line">
                    {liveRoom && (
                      <button
                        className="primary create"
                        onClick={() => setScreen(inMatch ? "game" : "room")}
                      >
                        {inMatch ? "继续对局" : "回到牌桌"}
                      </button>
                    )}
                    {!inMatch && (
                      <button
                        className={liveRoom ? "secondary create" : "primary create"}
                        onClick={newRoom}
                        disabled={
                          busy ||
                          !controlReady ||
                          !capabilities ||
                          capabilities.maintenance ||
                          !!matching?.queued
                        }
                      >
                        点灯开桌
                      </button>
                    )}
                  </div>
                  {!inMatch && (
                    <>
                      <MatchPanel
                        status={matching}
                        cancelDisabled={busy || !controlReady}
                        formats={capabilities?.formats ?? ["EAST_ONLY", "HANCHAN"]}
                        disabled={
                          busy || !controlReady || !capabilities || capabilities.maintenance
                        }
                        onStart={startMatch}
                        onCancel={cancelMatch}
                      />
                      <form
                        className="join-line"
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (!busy && controlReady && code.length === 6) void join(code);
                        }}
                      >
                        <input
                          aria-label="房间邀请码"
                          enterKeyHint="go"
                          placeholder="或输入朋友的 6 位邀请码"
                          maxLength={6}
                          inputMode="numeric"
                          value={code}
                          onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                        />
                        <button
                          className="secondary"
                          type="submit"
                          disabled={busy || code.length !== 6 || !controlReady}
                        >
                          入座
                        </button>
                      </form>
                    </>
                  )}
                </div>
              )}
            </div>
            <div className="hero-art">
              <div className="art-hand" aria-hidden="true">
                {[0, 32, 36, 68, 72, 104, 108, 112, 116, 120, 124, 128, 132].map(
                  (t) => (
                    <Tile key={t} tile={t} />
                  ),
                )}
              </div>
            </div>
          </section>
          {me && (
            <PublicTables
              lobby={lobby}
              disabled={
                busy || !controlReady || !!matching?.queued || inMatch
              }
              onJoin={joinPublic}
            />
          )}
          <div className="lounge-bottom">
            <div className="lounge-note">
              <h2>把夜晚留给牌局</h2>
              <p>不必下载，不必久等。外头风雪再大，这里总有一盏灯。</p>
            </div>
            <div className="lounge-feature">
              <h3>一条链接，推门就坐</h3>
              <p>
                开桌后把邀请链接发给朋友，点开便坐到你身边。缺一家，就请假想妖补上：它们是会打牌的
                AI，朋友一到就让座。
              </p>
            </div>
            <div className="lounge-feature">
              <h3>一张有纵深的牌桌</h3>
              <p>
                横屏即是 3D
                牌桌。快速出牌、自动摸切、不鸣牌，一键开关，出牌像变一个练熟了的小魔术。
              </p>
            </div>
          </div>
        </main>
      ) : screen === "room" && room ? (
        <main className="room-page">
          <div className="room-head">
            <h1>灯点着，等你们到齐。</h1>
            <button
              className="text-button"
              onClick={() =>
                run(async () => {
                  await api("/rooms/" + room.roomId + "/leave", "POST", {
                    lobbyGeneration: room.lobbyGeneration,
                  });
                  showRoom(null);
                  setScreen("home");
                })
              }
            >
              离开牌桌
            </button>
          </div>
          <section className="room-table" aria-label="牌桌">
            <header className="room-bar">
              <div className="room-invite">
                <span className="room-invite-label">邀请码</span>
                <strong>{room.inviteCode}</strong>
                <div className="room-invite-actions">
                  <button
                    className="secondary"
                    onClick={() =>
                      run(async () => {
                        await navigator.clipboard.writeText(
                          location.origin +
                            import.meta.env.BASE_URL +
                            "?invite=" +
                            room.inviteCode,
                        );
                        setError("邀请链接已复制，发给朋友，推门就能坐");
                      })
                    }
                  >
                    复制邀请链接
                  </button>
                  {me?.identityKind === "ACCOUNT" &&
                    capabilities?.friendInvitations &&
                    isHost && (
                      <button
                        className="secondary"
                        onClick={() => openAccount("profile", "friends")}
                      >
                        邀请好友
                      </button>
                    )}
                </div>
              </div>
              <div className="room-settings">
                {isHost && room.status === "WAITING" ? (
                  <>
                    <label>
                      赛制
                      <select
                        aria-label="赛制"
                        value={room.config.format}
                        disabled={busy}
                        onChange={(e) =>
                          roomAction("/config", "PUT", {
                            format: e.target.value,
                            expectedRoomVersion: room.roomVersion,
                          })
                        }
                      >
                        {capabilities?.formats.map((f) => (
                          <option key={f} value={f}>
                            {formatName(f)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="visibility-toggle">
                      <input
                        type="checkbox"
                        checked={room.visibility === "PUBLIC"}
                        disabled={busy}
                        onChange={(e) =>
                          roomAction("/visibility", "PUT", {
                            visibility: e.target.checked
                              ? "PUBLIC"
                              : "PRIVATE",
                            expectedRoomVersion: room.roomVersion,
                          })
                        }
                      />
                      公开到大厅
                    </label>
                  </>
                ) : (
                  <>
                    <span>{formatName(room.config.format)}</span>
                    {room.visibility === "PUBLIC" && (
                      <span>公开牌桌，谁都能坐下</span>
                    )}
                  </>
                )}
              </div>
            </header>
            <ol className="seats">
              {room.slots.map((m, i) => (
                <li
                  className={`seat-card ${m ? "occupied" : "empty"} ${m?.ready ? "is-ready" : ""}`}
                  key={i}
                >
                  <div className="seat-top">
                    <span className="seat-index">{i + 1} 号位</span>
                    {m && (
                      <span className={`ready ${m.ready ? "yes" : ""}`}>
                        {m.ready ? "已准备" : "未准备"}
                      </span>
                    )}
                  </div>
                  <div className="seat-avatar" aria-hidden="true">
                    {m ? (
                      m.participantKind === "BOT" ? (
                        "妖"
                      ) : (
                        <Avatar id={m.avatarId} />
                      )
                    ) : (
                      <svg viewBox="0 0 24 24" width="20" height="20">
                        <path
                          d="M12 5v14M5 12h14"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                        />
                      </svg>
                    )}
                  </div>
                  <h2>{m?.displayName ?? "虚位以待"}</h2>
                  <p className="seat-sub">
                    {m
                      ? m.participantKind === "BOT"
                        ? `${botLevelLabel(m.botLevel)}假想妖`
                        : `${m.userId === room.hostUserId ? "房主，" : ""}${m.userId === me?.userId ? "你" : m.connected ? "在线" : "暂离"}`
                      : "邀一位朋友，或请假想妖来坐"}
                    {m?.participantKind === "HUMAN" && (
                      <TailBadge rating={m.rating} withValue />
                    )}
                  </p>
                  <div className="seat-controls">
                    {m ? (
                      m.participantKind === "BOT" &&
                      isHost && (
                        <>
                          <select
                            aria-label={`${i + 1} 号位假想妖档位`}
                            value={m.botLevel ?? "STANDARD"}
                            disabled={busy}
                            onChange={(e) =>
                              roomAction("/slots/" + i + "/bot", "PUT", {
                                botLevel: e.target.value,
                                expectedRoomVersion: room.roomVersion,
                              })
                            }
                          >
                            {capabilities?.botLevels.map((level) => (
                              <option key={level} value={level}>
                                {botLevelLabel(level)}
                              </option>
                            ))}
                          </select>
                          <button
                            className="secondary"
                            disabled={busy}
                            onClick={() =>
                              roomAction("/slots/" + i + "/bot", "DELETE")
                            }
                          >
                            请离
                          </button>
                        </>
                      )
                    ) : isHost ? (
                      <>
                        <select
                          aria-label={`${i + 1} 号位请假想妖入座的档位`}
                          value={inviteLevels[i] ?? "STANDARD"}
                          disabled={busy}
                          onChange={(e) =>
                            setInviteLevels((levels) => ({
                              ...levels,
                              [i]: e.target.value as BotLevel,
                            }))
                          }
                        >
                          {(capabilities?.botLevels ?? BOT_LEVELS).map(
                            (level) => (
                              <option key={level} value={level}>
                                {botLevelLabel(level)}
                              </option>
                            ),
                          )}
                        </select>
                        <button
                          className="secondary"
                          disabled={busy}
                          onClick={() =>
                            roomAction("/slots/" + i + "/bot", "PUT", {
                              botLevel: inviteLevels[i] ?? "STANDARD",
                              expectedRoomVersion: room.roomVersion,
                            })
                          }
                        >
                          请假想妖入座
                        </button>
                      </>
                    ) : (
                      <span className="seat-wait">等朋友推门</span>
                    )}
                  </div>
                </li>
              ))}
            </ol>
            <footer className="room-rail">
              <div className="room-progress">
                <p>
                  <strong>
                    {readyCount}
                    <span> / 4</span>
                  </strong>
                  已准备
                </p>
                <p className="room-rules">
                  起始 25,000 点，有赤宝牌与食断；出牌 15 秒，应答 8 秒
                </p>
              </div>
              <div className="room-buttons">
                <button
                  className={meReady ? "secondary" : "primary"}
                  disabled={busy}
                  onClick={() =>
                    roomAction("/ready", "PUT", {
                      ready: !meReady,
                      expectedRoomVersion: room.roomVersion,
                    })
                  }
                >
                  {meReady ? "取消准备" : "准备"}
                </button>
                {isHost && (
                  <button
                    className={allReady ? "primary" : "secondary"}
                    disabled={busy || capabilities?.maintenance || !allReady}
                    onClick={() =>
                      run(async () => {
                        const r = await api<{ matchId: string }>(
                          "/rooms/" + room.roomId + "/start",
                          "POST",
                          {
                            expectedRoomVersion: room.roomVersion,
                            lobbyGeneration: room.lobbyGeneration,
                          },
                        );
                        await attach(r.matchId);
                      })
                    }
                  >
                    开局
                  </button>
                )}
              </div>
            </footer>
          </section>
          <p className="room-footnote">
            开局时随机定座。众人准备后，由房主开局；换人、改赛制或调假想妖档位后，需重新准备。
          </p>
        </main>
      ) : screen === "game" && view ? (
        <Game
          key={me!.userId + ":" + sessionEpoch + ":" + view.matchId}
          userId={me!.userId}
          identity={me!.userId + ":" + sessionEpoch}
          authorized={(c) =>
            latest.current === c.frame &&
            binding.current === c.binding &&
            !!socket.current?.connected &&
            meRef.current?.userId === me?.userId
          }
          view={view}
          frame={frame!}
          network={network}
          binding={binding.current}
          emit={emit}
          setError={setError}
          onHome={() => setScreen("home")}
          onNew={newRoom}
          onRematch={room?.hostUserId === me?.userId ? rematch : undefined}
          onReplay={() => openReplay(view.matchId)}
          sound={sound}
          music={music}
          onToggleSound={toggleSound}
          onToggleMusic={toggleMusic}
        />
      ) : screen === "rules" ? (
        <Rules onBack={() => setScreen(
          (beforeRules === "room" || beforeRules === "game")
            ? room ? (room.matchId ? "game" : "room") : "home"
            : beforeRules,
        )} />
      ) : screen === "account" || screen === "replay" ? (
        <>
          {(screen === "account" || replayTarget?.from === "history") && (
            <AccountPanel
              hidden={screen !== "account"}
              key={accountPage}
              section={profileSection}
              onSection={setProfileSection}
              friendsBadge={friendsPending}
              history={
                me && !authPaused ? (
                  <History
                    key={me.userId + ":" + sessionEpoch}
                    userId={me.userId}
                    onReplay={openReplay}
                  />
                ) : null
              }
              friends={
                me?.identityKind === "ACCOUNT" &&
                capabilities?.friends &&
                !authPaused ? (
                  <SocialPage
                    key={me.userId + ":" + sessionEpoch}
                    snapshot={social.snapshot}
                    refresh={social.refresh}
                    stale={social.stale}
                    error={social.error}
                    room={
                      room?.status === "WAITING" && room.hostUserId === me.userId
                        ? room
                        : null
                    }
                    invitesEnabled={!!capabilities?.friendInvitations}
                    beforeJoin={leaveFirst}
                    initialCode={friendFromLink}
                    onCodeConsumed={consumeFriendLink}
                    onJoined={async (roomId) => {
                      const generation = identityGeneration.current;
                      const current = await api<Me>("/me");
                      if (generation !== identityGeneration.current) return;
                      if (current.roomId !== roomId)
                        throw Error("牌桌有变，请重新查看");
                      setMe(current);
                      const joined = await api<Room>("/rooms/" + roomId);
                      if (generation !== identityGeneration.current) return;
                      await watch(joined);
                    }}
                  />
                ) : null
              }
              socialCapabilities={capabilities ?? {}}
              onProfileUpdated={async () => {
                const generation = identityGeneration.current;
                const updated = await api<Me>("/me");
                if (generation === identityGeneration.current) {
                  setMe(updated);
                  await social.refresh();
                }
              }}
              page={accountPage}
              setPage={setAccountPage}
              me={me}
              capabilities={capabilities?.auth ?? null}
              needsRelease={!!binding.current && !!(room || me?.roomId)}
              onRelease={releaseForAuth}
              onIdentity={authIdentity}
              onCancel={cancelAccount}
            />
          )}
          {screen === "replay" && replayTarget && (
            <Replay
              key={replayTarget.id}
              matchId={replayTarget.id}
              initialHandId={replayTarget.handId}
              backToGame={
                replayTarget.from === "game" && view?.matchId === replayTarget.id
              }
              onBack={() => {
                if (replayTarget.from === "game" && view?.matchId === replayTarget.id)
                  setScreen("game");
                else openAccount("profile", "history");
              }}
            />
          )}
        </>
      ) : (
        <main className="loading">正在推开牌桌的门…</main>
      )}
      </PageBoundary>
      {screen !== "game" && (
        <footer>
          <span>明烛，雪夜里和朋友打的四人立直麻将。</span>
        </footer>
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);

import { ProfileSocial } from "./PlayerPage";
import { TitleBadge } from "./TitleBadge";
import type { HonorId } from "../../shared/honors";
import { readLocalPreference, writeLocalPreference } from "./table-preferences";
import { createTableSession } from "./table-chat-session";
import type { TableMessage } from "../../shared/table-chat";
import { useSocial } from "./use-social";
import { Avatar } from "./Avatar";
import { Lounge, useLoungeFields } from "./Lounge";
import { WaitingRoom } from "./WaitingRoom";
import React, {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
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
  type SeatTransfer,
} from "../../shared/types";
import "./style.css";
import "./waiting-room.css";
import "./honors.css";
import "./player-page.css";
import { api, createMutationClient } from "./api";
import { createReplayBookmarks } from "./replay-bookmarks";
import type { AccountPage, ProfileSection } from "./account";
import { loadSounds, playSound } from "./sounds";
import { SoundToggles } from "./sound-toggles";
const TableChat = lazy(() =>
  import("./TableChat").then((m) => ({ default: m.TableChat })),
);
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
const Leaderboard = lazy(() => import("./Leaderboard"));

const uuid = () => crypto.randomUUID();
type Me = CurrentUser;
type Screen =
  "home" | "room" | "game" | "rules" | "replay" | "account" | "leaderboard";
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
type TransferPrompt = SeatTransfer & {
  destination: "table" | "queue";
  decide: (leave: boolean) => void;
};

function LeaveTableDialog({ decide, destination }: TransferPrompt) {
  const queue = destination === "queue";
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
          {queue
            ? "进入匹配队列后就会让出原座位。之后取消匹配，也不会自动回到这桌。"
            : "换桌成功后，原来的座位会让给其他人。没换成就保留原座位。"}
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
            {queue ? "离开并开始匹配" : "离开，去新的一桌"}
          </button>
        </div>
      </section>
    </dialog>
  );
}

function App() {
  const fields = useLoungeFields();
  const [me, setMe] = useState<Me | null>(null),
    [boot, setBoot] = useState(true),
    [bootError, setBootError] = useState(""),
    [bootAttempt, setBootAttempt] = useState(0),
    [serverTimeOrigin, setServerTimeOrigin] = useState(
      () => Date.now() - performance.now(),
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
    [connectionIssue, setConnectionIssue] = useState<
      "offline" | "update" | null
    >(null),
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
    [capabilities, setCapabilities] = useState<{
      formats: ("EAST_ONLY" | "HANCHAN")[];
      botLevels: BotLevel[];
      maintenance: boolean;
      auth?: AuthCapabilities;
      profileEditing?: boolean;
      sessionManagement?: boolean;
      friends?: boolean;
      friendChat?: boolean;
      friendInvitations?: boolean;
    } | null>(null),
    [awardMatch, setAwardMatch] = useState<string>(),
    [accountPage, setAccountPage] = useState<AccountPage>("profile"),
    [profileSection, setProfileSection] = useState<ProfileSection | "messages">(
      "profile",
    ),
    [friendFromLink, setFriendFromLink] = useState(
      () => new URLSearchParams(location.search).get("friend") ?? "",
    ),
    [sessionEpoch, setSessionEpoch] = useState(0),
    [authPaused, setAuthPaused] = useState(false),
    [lobby, setLobby] = useState<PublicLobby | null>(null),
    [matching, setMatching] = useState<MatchQueueStatus | null>(null),
    [leavePrompt, setLeavePrompt] = useState<TransferPrompt | null>(null);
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
  const showInbox =
    screen !== "game" &&
    me?.identityKind === "ACCOUNT" &&
    !authPaused &&
    capabilities?.friendChat;
  const unread = social.snapshot?.counts.messages ?? 0;
  const profileAlerts = friendsPending - (showInbox ? unread : 0);
  const socialRefresh = useRef(social.refresh);
  socialRefresh.current = social.refresh;
  const initialReplayIntent = useRef(
    new URLSearchParams(location.search).has("replay"),
  );
  const identityGeneration = useRef(0);
  const bookmarks = useMemo(() => {
    const generation = identityGeneration.current;
    return createReplayBookmarks(
      () => identityGeneration.current === generation,
    );
  }, [me?.userId, sessionEpoch]);
  const queueRevision = useRef(0);
  const busyGeneration = useRef<number | null>(null);
  const mutate = useMemo(createMutationClient, [
    sessionEpoch,
    me?.userId,
    room?.roomId,
    room?.lobbyGeneration,
  ]);
  const socket = useRef<Socket | null>(null),
    binding = useRef(""),
    frameBinding = useRef(""),
    attaching = useRef<{
      matchId: string;
      binding: string;
      promise: Promise<void>;
    } | null>(null),
    latest = useRef<Frame | null>(null),
    roomRef = useRef<Room | null>(null),
    meRef = useRef<Me | null>(null);
  meRef.current = me;
  const memberId =
    me && !authPaused
      ? room?.slots.find((m) => m?.userId === me.userId)?.memberId
      : null;
  const chatRoomId = room?.roomId;
  const chatGeneration = room?.lobbyGeneration;
  const session = useMemo(
    () =>
      memberId && chatRoomId && chatGeneration != null
        ? createTableSession({
            roomId: chatRoomId,
            lobbyGeneration: chatGeneration,
            memberId,
          })
        : null,
    [memberId, chatRoomId, chatGeneration, sessionEpoch],
  );
  const chatRef = useRef(session);
  chatRef.current = session;
  const tableChat =
    session &&
    me &&
    (room?.status === "WAITING" || room?.status === "PLAYING") ? (
      <Suspense fallback={null}>
        <TableChat
          key={session.scope.memberId + ":" + session.scope.lobbyGeneration}
          session={session}
          userId={me.userId}
          disabled={!network || !controlReady || !binding.current}
          send={(content) =>
            emit("table:send", {
              ...session.scope,
              bindingId: binding.current,
              content,
            })
          }
        />
      </Suspense>
    ) : null;
  function showRoom(next: Room | null) {
    const current = roomRef.current;
    if (
      next &&
      current?.roomId === next.roomId &&
      current.roomViewSeq > next.roomViewSeq
    )
      return;
    if (current?.matchId !== next?.matchId || !next) {
      latest.current = null;
      setFrame(null);
      attaching.current = null;
    }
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
    const generation = identityGeneration.current;
    if (busyGeneration.current === generation) return;
    busyGeneration.current = generation;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      if (generation !== identityGeneration.current) return;
      if ((e as any).code === "UNAUTHENTICATED") {
        clearIdentityContext(true);
        setAccountPage("login");
        setScreen("account");
      }
      setError((e as Error).message);
    } finally {
      if (busyGeneration.current === generation) {
        busyGeneration.current = null;
        setBusy(false);
      }
    }
  };
  function emit<T>(
    event: string,
    payload: T,
    requestId: string = uuid(),
  ): Promise<any> {
    return new Promise((resolve, reject) => {
      const s = socket.current,
        connectionId = s?.id,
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
            s.id !== connectionId ||
            identityGeneration.current !== generation
          ) {
            reject(new Error("连接有变，正在重新同步"));
            return;
          }
          if (err)
            reject(
              new Error(
                event === "table:send"
                  ? "未收到发送回执，请查看本桌消息"
                  : "这一手还没有回音，正在确认",
              ),
            );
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
  async function attach(matchId: string, navigate = true) {
    if (!binding.current) return;
    // Room push, start response and watch acknowledgement can arrive together.
    const current = attaching.current;
    if (current?.matchId === matchId && current.binding === binding.current)
      return current.promise;
    const bindingId = binding.current;
    const promise = emit("game:attach", {
      matchId,
      bindingId,
      lastStreamId: latest.current?.streamId ?? null,
      lastViewSeq: latest.current?.viewSeq ?? null,
    }).then(() => {
      if (
        navigate &&
        bindingId === binding.current &&
        latest.current?.matchId === matchId
      )
        setScreen("game");
    });
    attaching.current = { matchId, binding: bindingId, promise };
    try {
      await promise;
    } finally {
      if (attaching.current?.promise === promise) attaching.current = null;
    }
  }
  async function watch(r: Room, navigate = true) {
    const generation = identityGeneration.current;
    if (!r.slots.some((member) => member?.userId === meRef.current?.userId))
      return;
    showRoom(r);
    await emit("room:watch", { roomId: r.roomId });
    const current = roomRef.current;
    if (
      generation !== identityGeneration.current ||
      current?.roomId !== r.roomId
    )
      return;
    if (
      current.matchId &&
      (latest.current?.matchId !== current.matchId ||
        frameBinding.current !== binding.current)
    ) {
      await attach(current.matchId, navigate);
    } else if (navigate) setScreen(current.matchId ? "game" : "room");
  }
  async function claim(force = false) {
    const generation = identityGeneration.current,
      connection = socket.current,
      expectedUser = meRef.current?.userId,
      connectionId = connection?.id;
    let claimedBinding: string | undefined;
    setClaimError("");
    const valid = () =>
      generation === identityGeneration.current &&
      (!claimedBinding || claimedBinding === binding.current) &&
      connection === socket.current &&
      connection?.connected &&
      connection.id === connectionId;
    try {
      const r = await emit("session:claim", { takeover: force });
      if (!valid()) return;
      claimedBinding = binding.current = r.bindingId;
      setTakeover(false);
      const u = await api<Me>("/me");
      if (!valid()) return;
      if (u.userId !== expectedUser) {
        // Another tab changed the cookie while this connection was offline.
        clearIdentityContext(false);
        meRef.current = u;
        setMe(u);
        setScreen("home");
        return;
      }
      meRef.current = u;
      setMe(u);
      if (u.roomId) {
        const r = await api<Room>("/rooms/" + u.roomId);
        if (!valid()) return;
        // Refresh subscriptions in place when a brief disconnect occurs while
        // reading rules, visiting a profile, or reviewing an earlier game.
        const previous = roomRef.current;
        const changed =
          previous?.roomId !== r.roomId ||
          previous.matchId !== r.matchId ||
          previous.lobbyGeneration !== r.lobbyGeneration;
        await watch(r, changed && !initialReplayIntent.current);
      } else if (roomRef.current?.matchId) {
        const previous = roomRef.current;
        const finishedRoom = await api<Room>("/rooms/" + previous.roomId).catch(
          (e) => {
            if (e.code === "FORBIDDEN" || e.code === "NOT_FOUND") return null;
            throw e;
          },
        );
        if (!valid()) return;
        if (finishedRoom && finishedRoom.matchId === previous.matchId)
          await watch(finishedRoom, false);
        else {
          showRoom(null);
          await attach(previous.matchId!, false);
        }
      } else if (roomRef.current) {
        showRoom(null);
        setScreen((old) => (old === "room" ? "home" : old));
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
      .catch((e) => {
        if (active) setBootError(e.message);
      })
      .finally(() => {
        if (active) setBoot(false);
      });
    return () => {
      active = false;
    };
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
    const slow = setTimeout(() => {
      if (valid() && !s.connected)
        setConnectionIssue((issue) => issue ?? "offline");
    }, 2000);
    s.on("connect", () => {
      if (!valid()) return;
      clearTimeout(slow);
      setConnectionIssue(null);
      setNetwork(true);
      claim();
    });
    s.on("disconnect", () => {
      if (!valid()) return;
      setConnectionIssue("offline");
      setNetwork(false);
      setControlReady(false);
      setClaimError("");
      binding.current = "";
    });
    s.on("connect_error", (e) => {
      if (!valid()) return;
      setNetwork(false);
      if (e.data?.code === "UNAUTHENTICATED") {
        clearIdentityContext(true);
        setAccountPage("login");
        setScreen("account");
        setError("登录已失效，请重新登录或以游客入座");
      } else if (e.data?.code === "PROTOCOL_UNSUPPORTED") {
        setConnectionIssue("update");
      } else setConnectionIssue("offline");
    });
    s.on("server:hello", ({ connectionId, serverTime }) => {
      if (valid() && connectionId === s.id && Number.isFinite(serverTime))
        setServerTimeOrigin(serverTime - performance.now());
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
        .catch((e) => {
          if (valid()) setClaimError(e.message);
        });
    });
    s.on("table:message", (message: TableMessage) => {
      if (valid() && binding.current) chatRef.current?.receive(message);
    });
    s.on("title:changed", ({ id }: { id: HonorId | null }) => {
      if (valid())
        setMe((old) => (old ? { ...old, titleId: id ?? undefined } : old));
    });
    s.on("social:changed", () => {
      if (valid()) void socialRefresh.current();
    });
    s.on("room:view", (r: Room) => {
      if (!valid()) return;
      if (roomRef.current?.roomId !== r.roomId) return;
      if (r.roomViewSeq < roomRef.current.roomViewSeq) return;
      const rating = r.slots.find(
        (m) => m?.userId === meRef.current?.userId,
      )?.rating;
      if (rating != null)
        setMe((old) =>
          old && old.rating !== rating ? { ...old, rating } : old,
        );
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
      // A watch acknowledgement also pushes a room snapshot. Only a new
      // start should override the screen chosen by the watch caller.
      const started = r.matchId !== roomRef.current?.matchId;
      showRoom(r);
      if (
        r.matchId &&
        started &&
        r.matchId !== latest.current?.matchId &&
        binding.current
      )
        attach(r.matchId).catch((e) => {
          if (valid() && roomRef.current?.matchId === r.matchId)
            setClaimError(e.message);
        });
    });
    s.on("game:view", (f: Frame) => {
      if (!valid()) return;
      if (!binding.current) return;
      const expected =
        roomRef.current?.matchId ??
        attaching.current?.matchId ??
        latest.current?.matchId;
      if (expected !== f.matchId) return;
      const old = latest.current;
      if (
        old &&
        old.streamId === f.streamId &&
        (f.viewSeq < old.viewSeq || (f.viewSeq === old.viewSeq && !f.syncId))
      )
        return;
      if (old && old.streamId !== f.streamId && !f.syncId) return;
      frameBinding.current = binding.current;
      latest.current = f;
      setFrame(f);
      // A retry may receive the first frame after the start request timed out.
      if (f.syncId && roomRef.current?.matchId === f.matchId)
        setScreen((old) => (old === "room" ? "game" : old));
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
      clearTimeout(slow);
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
  async function login(displayName: string) {
    await run(async () => {
      const u = await mutate<Me>("/sessions/guest", {
        displayName,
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
    history.replaceState(
      null,
      "",
      location.pathname + (query ? "?" + query : ""),
    );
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
    return () => {
      active = false;
    };
  }, [network, me?.userId]);
  // A finished table no longer holds the seat; only WAITING/PLAYING do.
  const liveRoom =
      room && (room.status === "WAITING" || room.status === "PLAYING")
        ? room
        : null,
    seatedRoomId = liveRoom?.roomId ?? me?.roomId ?? null,
    inMatch = liveRoom ? liveRoom.status === "PLAYING" : !!me?.matchId;
  useEffect(() => {
    if (!leavePrompt) return;
    if (
      !controlReady ||
      inMatch ||
      seatedRoomId !== leavePrompt.roomId ||
      (liveRoom &&
        (liveRoom.lobbyGeneration !== leavePrompt.lobbyGeneration ||
          !liveRoom.slots.some((m) => m?.memberId === leavePrompt.memberId)))
    )
      leavePrompt.decide(false);
  }, [leavePrompt, controlReady, inMatch, seatedRoomId, liveRoom]);

  /** Confirm without releasing anything. The server checks both seats together. */
  async function confirmTransfer(
    destination: TransferPrompt["destination"] = "table",
  ): Promise<SeatTransfer | false | undefined> {
    const roomId = seatedRoomId;
    if (!roomId) return undefined;
    if (inMatch) throw Error("这一局还没打完，先回牌桌吧");
    const generation = identityGeneration.current;
    const old =
      liveRoom?.roomId === roomId
        ? liveRoom
        : await api<Room>("/rooms/" + roomId);
    const member = old.slots.find((m) => m?.userId === me?.userId);
    if (generation !== identityGeneration.current) return false;
    if (!member || old.status !== "WAITING")
      throw Error("牌桌有变，请先回桌查看");
    const opener = document.activeElement;
    const transfer = {
      roomId,
      lobbyGeneration: old.lobbyGeneration,
      memberId: member.memberId,
    };
    const ok = await new Promise<boolean>((decide) =>
      setLeavePrompt({ ...transfer, destination, decide }),
    );
    setLeavePrompt(null);
    if (!ok) {
      if (opener instanceof HTMLElement)
        requestAnimationFrame(() => opener.focus());
      return false;
    }
    return generation === identityGeneration.current && transfer;
  }
  async function startMatch(format: MatchFormat) {
    await run(async () => {
      const transfer = await confirmTransfer("queue");
      if (transfer === false) return;
      await changeQueue("POST", format, transfer);
      if (transfer && roomRef.current?.roomId === transfer.roomId)
        showRoom(null);
    });
  }
  async function cancelMatch() {
    await run(() => changeQueue("DELETE"));
  }
  async function changeQueue(
    method: "POST" | "DELETE",
    format?: MatchFormat,
    transfer?: SeatTransfer,
  ) {
    const revision = ++queueRevision.current;
    const status = await api<MatchQueueStatus>(
      "/match/queue",
      method,
      format && { format, transfer },
    );
    if (revision === queueRevision.current) setMatching(status);
  }
  async function joinPublic(roomId: string) {
    if (liveRoom && roomId === liveRoom.roomId) return setScreen("room");
    await run(async () => {
      const transfer = await confirmTransfer();
      if (transfer === false) return;
      const r = await mutate<Room>("/rooms/" + roomId + "/join", { transfer });
      await watch(r);
    });
  }
  async function newRoom() {
    await run(async () => {
      const transfer = await confirmTransfer();
      if (transfer === false) return;
      const r = await mutate<Room>("/rooms", {
        transfer,
        format: "EAST_ONLY",
        rulesetId: RULESET,
        timePresetId: "standard-v1",
        visibility: "PRIVATE",
      });
      await watch(r);
    });
  }
  async function join(inviteCode: string) {
    if (liveRoom && inviteCode === liveRoom.inviteCode)
      return setScreen(liveRoom.matchId ? "game" : "room");
    const generation = identityGeneration.current;
    await run(async () => {
      const transfer = await confirmTransfer();
      if (transfer === false) return;
      if (generation !== identityGeneration.current) return;
      const joined = await mutate<Room>("/rooms/join", {
        inviteCode,
        transfer,
      });
      if (generation === identityGeneration.current) await watch(joined);
    });
  }
  async function roomAction(path: string, method: string, body?: unknown) {
    await run(async () => {
      try {
        const r = await mutate<Room>(
          "/rooms/" + room!.roomId + path,
          {
            ...((body as object) ?? {}),
            lobbyGeneration: room!.lobbyGeneration,
          },
          method,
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
          if (
            wasReady &&
            path !== "/ready" &&
            !r.slots.find((m) => m?.userId === me?.userId)?.ready
          )
            setError("牌桌有变，请重新准备");
        }
      } catch (e) {
        const current = await api<Room>("/rooms/" + room!.roomId).catch(
          () => null,
        );
        if (current && roomRef.current?.roomId === current.roomId)
          showRoom(current);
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
    setError("");
    setReplayTarget({
      id,
      handId,
      from: screen === "game" ? "game" : "history",
    });
    setScreen("replay");
  }
  async function rematch() {
    if (!room) return;
    await run(async () => {
      const r = await api<Room>("/rooms/" + room.roomId);
      const next = await mutate<Room>("/rooms/" + r.roomId + "/rematch", {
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
    busyGeneration.current = null;
    setBusy(false);
    queueRevision.current++;
    fields.setName("");
    fields.setCode("");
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
    try {
      for (const key of Object.keys(sessionStorage))
        if (key.startsWith("mj_pending_")) sessionStorage.removeItem(key);
    } catch {
      // Private browsing can deny storage access. Identity reset must still finish.
    }
    if (clearMe) {
      meRef.current = null;
      setMe(null);
    }
    setNetwork(false);
    setConnectionIssue(null);
  }
  function openAccount(
    page: AccountPage = "profile",
    section: ProfileSection | "messages" = "profile",
    matchId?: string,
  ) {
    setAwardMatch(matchId);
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
    await mutate("/auth/release-control");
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
  const finalOpen = screen === "game" && view?.hand.phase === "MATCH_RESULT";
  const app = (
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
          {me && !authPaused && screen !== "game" && (
            <button
              className={screen === "leaderboard" ? "active" : ""}
              onClick={() => setScreen("leaderboard")}
            >
              排行榜
            </button>
          )}
          {showInbox && (
            <button
              className="inbox-link"
              aria-label={unread ? `好友消息，${unread} 条未读` : "好友消息"}
              onClick={() => openAccount("profile", "messages")}
            >
              消息
              {unread > 0 && (
                <span className="social-badge" aria-hidden="true">
                  {unread > 99 ? "99+" : unread}
                </span>
              )}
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
              profileAlerts
                ? `个人信息，${profileAlerts} 条好友通知`
                : "个人信息"
            }
            onClick={() => openAccount(me ? "profile" : "login")}
          >
            {me?.identityKind === "ACCOUNT" && <Avatar id={me.avatarId} />}
            <span className={me ? "identity-name" : "sign-in-label"}>
              {me?.displayName ?? "登录"}
            </span>
            <TitleBadge id={me?.titleId} />
            {me?.identityKind === "GUEST" && (
              <span className="identity-kind">游客</span>
            )}
            {profileAlerts > 0 && (
              <span className="social-badge" aria-hidden="true">
                {profileAlerts > 99 ? "99+" : profileAlerts}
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
      {error && !finalOpen && (
        <div className="toast" role="alert">
          <span>{error}</span>
          <button onClick={() => setError("")} aria-label="关闭">
            ×
          </button>
        </div>
      )}
      {leavePrompt && <LeaveTableDialog {...leavePrompt} />}
      {me &&
        !authPaused &&
        !network &&
        connectionIssue &&
        (screen !== "game" || !view || connectionIssue === "update") && (
          <div className="connection-notice" role="status">
            <span>
              {connectionIssue === "update"
                ? "游戏已更新，请刷新后继续。"
                : "连接中断，正在重连。牌桌操作暂时不可用。"}
            </span>
            {connectionIssue === "update" ? (
              <button className="text-button" onClick={() => location.reload()}>
                刷新页面
              </button>
            ) : (
              <button
                className="text-button"
                onClick={() => socket.current?.connect()}
              >
                立即重连
              </button>
            )}
          </div>
        )}
      {takeover && network && (
        <div className="takeover">
          <p>这张牌桌的灯，正亮在另一个页面里。</p>
          <button
            className="primary"
            disabled={busy}
            onClick={() => run(() => claim(true))}
          >
            在这里继续
          </button>
        </div>
      )}
      {network && claimError && !takeover && (
        <div className="takeover">
          <p role="alert">{claimError}</p>
          <button className="primary" onClick={() => void claim()}>
            重新连接牌桌
          </button>
        </div>
      )}
      {capabilities?.maintenance && (
        <p className="maintenance-notice" role="status">
          正在扫雪修灯：进行中的对局照常，暂不开新桌。
        </p>
      )}
      <PageBoundary
        key={
          screen === "replay" && replayTarget?.from === "history"
            ? "account"
            : screen
        }
      >
        {boot ? (
          <main className="loading">掸掸雪，正在为你留座…</main>
        ) : bootError ? (
          <main className="loading boot-retry">
            <p role="alert">{bootError}</p>
            <button
              className="secondary"
              onClick={() => {
                setBootError("");
                setBoot(true);
                setBootAttempt((n) => n + 1);
              }}
            >
              重新连接
            </button>
          </main>
        ) : screen === "home" ? (
          <Lounge
            fields={fields}
            me={me}
            liveRoom={liveRoom}
            inMatch={inMatch}
            busy={busy}
            controlReady={controlReady}
            serverTimeOrigin={serverTimeOrigin}
            capabilities={capabilities}
            matching={matching}
            lobby={lobby}
            onResume={() => setScreen(inMatch ? "game" : "room")}
            login={login}
            openAccount={openAccount}
            newRoom={newRoom}
            join={join}
            joinPublic={joinPublic}
            startMatch={startMatch}
            cancelMatch={cancelMatch}
            showRules={showRules}
          />
        ) : screen === "room" && room ? (
          <WaitingRoom
            chat={tableChat}
            key={room.roomId + ":" + room.lobbyGeneration}
            room={room}
            userId={me!.userId}
            disabled={busy || !controlReady || room.status !== "WAITING"}
            maintenance={!!capabilities?.maintenance}
            formats={capabilities?.formats}
            botLevels={capabilities?.botLevels}
            onInvite={
              me?.identityKind === "ACCOUNT" && capabilities?.friendInvitations
                ? () => openAccount("profile", "friends")
                : undefined
            }
            onChange={roomAction}
            onLeave={() =>
              run(async () => {
                const member = room.slots.find((m) => m?.userId === me?.userId);
                if (!member) return;
                await mutate("/rooms/" + room.roomId + "/leave", {
                  lobbyGeneration: room.lobbyGeneration,
                  waitingMemberId: member.memberId,
                });
                if (roomRef.current?.roomId !== room.roomId) return;
                showRoom(null);
                setScreen("home");
              })
            }
            onStart={() =>
              run(async () => {
                const r = await mutate<{ matchId: string }>(
                  "/rooms/" + room.roomId + "/start",
                  {
                    expectedRoomVersion: room.roomVersion,
                    lobbyGeneration: room.lobbyGeneration,
                  },
                );
                if (
                  roomRef.current?.roomId === room.roomId &&
                  latest.current?.matchId !== r.matchId
                )
                  await attach(r.matchId);
              })
            }
          />
        ) : screen === "game" && view ? (
          <Game
            chat={tableChat}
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
            network={
              network &&
              controlReady &&
              frameBinding.current === binding.current
            }
            binding={binding.current}
            emit={emit}
            setError={setError}
            resultError={error}
            resultBusy={busy || !controlReady}
            onHome={() => {
              setError("");
              setScreen("home");
            }}
            onNew={newRoom}
            onRematch={room?.hostUserId === me?.userId ? rematch : undefined}
            onReplay={() => openReplay(view.matchId)}
            onHonors={() => openAccount("profile", "honors", view.matchId)}
            sound={sound}
            music={music}
            onToggleSound={toggleSound}
            onToggleMusic={toggleMusic}
          />
        ) : screen === "leaderboard" && me ? (
          <Leaderboard
            key={me.userId + ":" + sessionEpoch}
            guest={me.identityKind === "GUEST"}
            friendsEnabled={!!capabilities?.friends}
            onLogin={() => openAccount("login")}
            onFriends={() => openAccount("profile", "friends")}
          />
        ) : screen === "rules" ? (
          <Rules
            onBack={() =>
              setScreen(
                beforeRules === "room" || beforeRules === "game"
                  ? room
                    ? room.matchId
                      ? "game"
                      : "room"
                    : "home"
                  : beforeRules,
              )
            }
          />
        ) : screen === "account" || screen === "replay" ? (
          <>
            {(screen === "account" || replayTarget?.from === "history") && (
              <AccountPanel
                hidden={screen !== "account"}
                key={accountPage}
                section={
                  profileSection === "messages" ? "friends" : profileSection
                }
                awardMatch={awardMatch}
                finishedMatch={
                  view?.status === "FINISHED" ? view.matchId : undefined
                }
                onSection={(section) => {
                  setAwardMatch(undefined);
                  setProfileSection(section);
                }}
                friendsBadge={friendsPending}
                history={
                  me && !authPaused ? (
                    <History
                      key={me.userId + ":" + sessionEpoch}
                      userId={me.userId}
                      visible={screen === "account"}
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
                        room?.status === "WAITING" &&
                        room.hostUserId === me.userId
                          ? room
                          : null
                      }
                      invitesEnabled={!!capabilities?.friendInvitations}
                      chatEnabled={!!capabilities?.friendChat}
                      openInbox={profileSection === "messages"}
                      onInboxOpened={() => setProfileSection("friends")}
                      drafts={social.drafts}
                      myAvatar={me.avatarId}
                      beforeJoin={confirmTransfer}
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
                onWear={(titleId) =>
                  setMe((old) =>
                    old && old.userId === me?.userId
                      ? { ...old, titleId }
                      : old,
                  )
                }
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
                bookmarks={bookmarks}
                matchId={replayTarget.id}
                initialHandId={replayTarget.handId}
                backToGame={
                  replayTarget.from === "game" &&
                  view?.matchId === replayTarget.id
                }
                onBack={() => {
                  if (
                    replayTarget.from === "game" &&
                    view?.matchId === replayTarget.id
                  )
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
  return (
    <ProfileSocial.Provider
      value={{
        snapshot: social.snapshot,
        refresh: social.refresh,
        drafts: social.drafts,
        myAvatar: me?.avatarId,
      }}
    >
      {app}
    </ProfileSocial.Provider>
  );
}
createRoot(document.getElementById("root")!).render(<App />);

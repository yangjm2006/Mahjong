import { ProfileChatNavigation } from "./PlayerPage";
import { relationshipKey } from "./use-social";
import { ProfileAvatar } from "./ProfileAvatar";
import { TitledName } from "./TitleBadge";
import React, { useRef, useState } from "react";
import { FriendChat, matchesFriend, presence } from "./friend-chat";
import type { ChatDrafts } from "./chat-drafts";
import { Avatar } from "./Avatar";
import { shareText } from "./share";
import { api, createMutationClient } from "./api";
import type { Room, SeatTransfer } from "../../shared/types";
import { readFriendInput, friendLink } from "../../shared/friend-link";
import type {
  Friend,
  FriendSuggestion,
  Relationship,
  SocialPerson,
  SocialSnapshot,
} from "../../shared/social";
export function SocialPage({
  snapshot,
  refresh,
  stale,
  error: syncError,
  room,
  onJoined,
  beforeJoin,
  invitesEnabled,
  chatEnabled,
  myAvatar,
  drafts,
  openInbox,
  onInboxOpened,
  initialCode = "",
  onCodeConsumed,
}: {
  snapshot: SocialSnapshot | null;
  refresh: () => Promise<void>;
  stale: boolean;
  error: string;
  room: Room | null;
  onJoined: (roomId: string) => Promise<void>;
  beforeJoin?: () => Promise<SeatTransfer | false | undefined>;
  invitesEnabled: boolean;
  chatEnabled: boolean;
  openInbox: boolean;
  onInboxOpened: () => void;
  myAvatar?: string;
  drafts: ChatDrafts;
  /** A friend code arriving from a shared `?friend=` link. */
  initialCode?: string;
  onCodeConsumed?: () => void;
}) {
  const [tab, setTab] = useState<"friends" | "pending" | "blocks" | "messages">(
      "friends",
    ),
    [chatId, setChatId] = useState(""),
    [onlineOnly, setOnlineOnly] = useState(false),
    [filter, setFilter] = useState(""),
    [lookupCode, setCode] = useState(() =>
      /^\d+$/.test(initialCode) ? initialCode : "",
    ),
    [found, setFound] = useState<
      (SocialPerson & { relationship: Relationship; revision?: number }) | null
    >(null),
    [lookingUp, setLookingUp] = useState(false),
    [myUid, setMyUid] = useState<number | null>(null),
    [manualLink, setManualLink] = useState(""),
    [suggestions, setSuggestions] = useState<FriendSuggestion[] | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [blocks, setBlocks] = useState<SocialPerson[]>([]),
    [next, setNext] = useState<string | null>(null),
    [confirm, setConfirm] = useState<{
      name: string;
      run: () => Promise<void>;
    } | null>(null);
  function navigate(nextTab: typeof tab, id = "") {
    setMessage("");
    setError("");
    setConfirm(null);
    setChatId(id);
    setTab(nextTab);
  }
  React.useLayoutEffect(() => {
    if (openInbox) {
      navigate("messages");
      onInboxOpened();
    }
  }, [openInbox]);
  const dialog = useRef<HTMLElement>(null);
  React.useEffect(() => {
    if (confirm) dialog.current?.focus();
  }, [confirm]);
  const live = useRef(true);
  const lookupVersion = useRef(0);
  const revision = useRef(snapshot?.revision);
  revision.current = snapshot?.revision;
  React.useEffect(() => {
    live.current = true;
    const controller = new AbortController();
    const { signal } = controller;
    api<{ uid: number }>("/profile", "GET", undefined, {}, { signal })
      .then((p) => !signal.aborted && setMyUid(p.uid))
      .catch(() => {});
    return () => {
      live.current = false;
      controller.abort();
    };
  }, []);
  // Neither messages nor read receipts change the set of recent tablemates.
  const relationships = relationshipKey(snapshot);
  React.useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    api<{ items: FriendSuggestion[] }>(
      "/friends/suggestions",
      "GET",
      undefined,
      {},
      { signal },
    )
      .then((r) => !signal.aborted && setSuggestions(r.items))
      .catch(() => {
        if (!signal.aborted) setSuggestions([]);
      });
    return () => controller.abort();
  }, [relationships]);
  const [call] = useState(createMutationClient);
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await fn();
    } catch (e) {
      if (live.current) setError((e as Error).message);
    } finally {
      if (live.current) {
        setBusy(false);
        await refresh();
      }
    }
  }
  async function loadBlocks(more = false) {
    const r = await api<{ items: SocialPerson[]; nextCursor: string | null }>(
      "/blocks" + (more && next ? "?cursor=" + encodeURIComponent(next) : ""),
    );
    if (live.current) {
      setBlocks((old) => (more ? [...old, ...r.items] : r.items));
      setNext(r.nextCursor);
    }
  }
  async function lookup(text: string) {
    const version = ++lookupVersion.current;
    const input = readFriendInput(text);
    setFound(null);
    setError("");
    setMessage("");
    setLookingUp(false);
    if (input && "legacy" in input) {
      // Links from before v4.4 carry a retired friend code.
      if (live.current)
        setMessage("好友码已经停用，现在按 UID 加好友。请朋友把 UID 发给你");
      return;
    }
    if (!input) {
      setError("UID 是 6 位以上的数字，请再核对一下");
      return;
    }
    setCode(String(input.uid));
    setLookingUp(true);
    const current = () => live.current && version === lookupVersion.current;
    const startRevision = revision.current;
    try {
      const result = await call<SocialPerson & { relationship: Relationship }>(
        "/friends/lookup",
        { uid: input.uid },
      );
      if (current()) setFound({ ...result, revision: startRevision });
    } catch (e) {
      if (current()) setError((e as Error).message);
    } finally {
      if (current()) setLookingUp(false);
    }
  }
  React.useEffect(() => {
    if (!initialCode) return;
    onCodeConsumed?.();
    void lookup(initialCode);
  }, []);
  /** Sends a request, or accepts theirs if they already asked. */
  async function addFriend(p: SocialPerson) {
    const r = await call<{ becameFriends?: boolean; alreadyFriends?: boolean }>(
      "/friend-requests",
      { uid: p.uid },
    );
    if (!live.current) return;
    if (found?.uid === p.uid)
      setFound({
        ...found,
        revision: revision.current,
        relationship:
          r.becameFriends || r.alreadyFriends ? "FRIEND" : "OUTGOING",
      });
    setMessage(
      r.becameFriends || r.alreadyFriends
        ? `已和 ${p.displayName} 成为好友`
        : `已向 ${p.displayName} 发出申请，7 天内有效`,
    );
  }
  const addButton = (p: SocialPerson, relationship: Relationship) =>
    relationship === "NONE" || relationship === "INCOMING" ? (
      <button
        className="primary"
        disabled={busy}
        onClick={() => run(() => addFriend(p))}
      >
        {relationship === "INCOMING" ? "同意" : "加为好友"}
      </button>
    ) : null;
  const relationNote = (r: Relationship) =>
    r === "SELF"
      ? "这是你自己"
      : r === "FRIEND"
        ? "已经是好友"
        : r === "INCOMING"
          ? "对方想加你为好友"
          : r === "OUTGOING"
            ? "申请已发出，等对方同意"
            : "";
  const all = snapshot?.friends ?? [];
  const friendUids = new Set(all.map((f) => f.uid));
  const person = (p: SocialPerson) => (
    <span className="person-line">
      {friendUids.has(p.uid) ? (
        <ProfileAvatar player={p} target={{ uid: p.uid }} />
      ) : (
        <Avatar id={p.avatarId} />
      )}
      <span>
        <strong>
          <TitledName player={p} />
        </strong>
        <small>UID {p.uid}</small>
      </span>
    </span>
  );
  async function actRequest(id: string, action: string, version: number) {
    await call("/friend-requests/" + id + "/" + action, {
      expectedVersion: version,
    });
    setMessage(
      action === "accept"
        ? "已成为好友"
        : action === "cancel"
          ? "已撤回"
          : "已婉拒",
    );
  }
  async function actInvite(id: string, action: string, version: number) {
    const transfer = action === "accept" ? await beforeJoin?.() : undefined;
    if (transfer === false || !live.current) return;
    const result = await call<{ roomId?: string }>(
      "/room-invitations/" + id + "/" + action,
      {
        expectedVersion: version,
        transfer,
      },
    );
    if (!live.current) return;
    if (action === "accept") {
      if (!result.roomId) throw Error("未收到房间信息，请回到首页确认");
      await onJoined(result.roomId);
    } else setMessage(action === "cancel" ? "已撤回" : "已婉拒");
  }
  const card = (
    key: string,
    who: SocialPerson,
    note: React.ReactNode,
    actions: React.ReactNode,
  ) => (
    <article className="social-card" key={key}>
      {person(who)}
      {note}
      <div className="social-actions">{actions}</div>
    </article>
  );
  const receivedInvites = invitesEnabled
    ? (snapshot?.receivedInvitations ?? [])
    : [];
  const sentInvites = invitesEnabled ? (snapshot?.sentInvitations ?? []) : [];
  const inviteButton = (f: SocialPerson) => {
    const invited = sentInvites.some((i) => i.recipient.uid === f.uid);
    return (
      room &&
      invitesEnabled && (
        <button
          className="secondary"
          disabled={busy || !room.slots.includes(null) || invited}
          onClick={() =>
            run(async () => {
              await call("/room-invitations", {
                recipientUid: f.uid,
                roomId: room.roomId,
                lobbyGeneration: room.lobbyGeneration,
                expectedRoomVersion: room.roomVersion,
              });
              setMessage("邀请已送到门口，5 分钟内有效");
            })
          }
        >
          {invited ? "已邀请" : "邀请入座"}
        </button>
      )
    );
  };
  const online = all.filter((f) => f.status !== "OFFLINE");
  const friends = (onlineOnly ? online : all).filter((f) =>
    matchesFriend(f, filter),
  );
  const privateChat = (chat: Friend["chat"]) =>
    chatEnabled &&
    chat && (
      <button
        className="secondary"
        onClick={() => navigate("messages", chat.id)}
      >
        私聊
        {chat.unread > 0 && (
          <span className="social-badge" aria-hidden="true">
            {chat.unread > 99 ? "99+" : chat.unread}
          </span>
        )}
      </button>
    );
  const receivedRequests = snapshot?.receivedRequests ?? [];
  const sentRequests = snapshot?.sentRequests ?? [];
  // A friend may accept the request from another page while this result is open.
  const foundRelationship: Relationship =
    !found ||
    !snapshot ||
    found.revision === snapshot.revision ||
    found.relationship === "SELF"
      ? (found?.relationship ?? "NONE")
      : friendUids.has(found.uid)
        ? "FRIEND"
        : receivedRequests.some((r) => r.sender.uid === found.uid)
          ? "INCOMING"
          : sentRequests.some((r) => r.recipient.uid === found.uid)
            ? "OUTGOING"
            : "NONE";
  const pendingCount =
    (snapshot?.counts.requests ?? 0) +
    (invitesEnabled ? (snapshot?.counts.invitations ?? 0) : 0);
  const formatOf = (f: string) => (f === "HANCHAN" ? "半庄战" : "东风战");
  const until = (t: number) =>
    new Date(t).toLocaleString(undefined, {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  const content = (
    <section className="social-page" aria-label="好友">
      <p className="page-sub">常围着一盏灯的人，记在这里</p>
      {stale && (
        <p className="account-notice">
          连接中断，好友状态和消息可能有延迟。恢复后会自动刷新。
        </p>
      )}
      {(error || syncError) && (
        <p role="alert" className="account-error">
          {error || syncError}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      <nav className="social-tabs">
        <button
          aria-current={tab === "friends" ? "page" : undefined}
          className={tab === "friends" ? "active" : ""}
          onClick={() => navigate("friends")}
        >
          好友
        </button>
        {chatEnabled && (
          <button
            aria-current={tab === "messages" ? "page" : undefined}
            className={tab === "messages" ? "active" : ""}
            onClick={() => navigate("messages")}
          >
            消息
            {snapshot && snapshot.counts.messages > 0 && (
              <span className="social-badge">
                {snapshot.counts.messages > 99
                  ? "99+"
                  : snapshot.counts.messages}
              </span>
            )}
          </button>
        )}
        <button
          aria-current={tab === "pending" ? "page" : undefined}
          className={tab === "pending" ? "active" : ""}
          onClick={() => navigate("pending")}
        >
          待处理{pendingCount ? ` (${pendingCount})` : ""}
        </button>
      </nav>
      {tab === "messages" &&
        (chatEnabled && snapshot ? (
          <FriendChat
            friends={snapshot.friends}
            selected={chatId}
            select={setChatId}
            drafts={drafts}
            myAvatar={myAvatar}
            refresh={refresh}
            invite={inviteButton}
          />
        ) : (
          <p>{chatEnabled ? "正在载入…" : "私聊暂时不可用"}</p>
        ))}
      {tab === "friends" && (
        <section>
          {myUid && (
            <div className="my-uid">
              <span>
                我的 UID <code>{myUid}</code>
              </span>
              <button
                className="secondary"
                onClick={async () => {
                  const link = friendLink(
                    location.origin + import.meta.env.BASE_URL,
                    myUid,
                  );
                  setMessage("");
                  setManualLink("");
                  const result = await shareText(
                    link,
                    "加我好友，来明烛一起打牌",
                  );
                  if (!live.current) return;
                  if (result === "copied")
                    setMessage("好友链接已复制，发给朋友就能加你");
                  if (result === "manual") setManualLink(link);
                }}
              >
                分享好友链接
              </button>
              {manualLink && (
                <label className="share-manual">
                  请手动复制好友链接
                  <input
                    readOnly
                    autoFocus
                    value={manualLink}
                    onFocus={(event) => event.target.select()}
                  />
                </label>
              )}
            </div>
          )}
          <form
            className="friend-lookup"
            onSubmit={(e) => {
              e.preventDefault();
              if (!busy && !lookingUp) void lookup(lookupCode);
            }}
          >
            <label>
              加好友
              <input
                value={lookupCode}
                disabled={busy}
                onChange={(e) => {
                  lookupVersion.current++;
                  setLookingUp(false);
                  const text = e.target.value;
                  setFound(null);
                  // A pasted friend link looks itself up; typing keeps digits only.
                  if (/[?&]friend=/.test(text)) {
                    setCode("");
                    void lookup(text);
                  } else setCode(text.replace(/\D/g, "").slice(0, 15));
                }}
                placeholder="输入对方的 UID"
                inputMode="numeric"
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            <button className="secondary" disabled={busy || lookingUp}>
              {lookingUp ? "查找中…" : "查找"}
            </button>
          </form>
          {found &&
            card(
              "found",
              found,
              <span>{relationNote(foundRelationship)}</span>,
              addButton(found, foundRelationship),
            )}
          {snapshot && snapshot.friends.length > 0 && (
            <div className="friend-filters">
              <div role="group" aria-label="按在线状态筛选">
                <button
                  aria-pressed={!onlineOnly}
                  onClick={() => setOnlineOnly(false)}
                >
                  全部 {snapshot.friends.length}
                </button>
                <button
                  aria-pressed={onlineOnly}
                  onClick={() => setOnlineOnly(true)}
                >
                  在线 {online.length}
                </button>
              </div>
              <input
                type="search"
                aria-label="筛选好友"
                placeholder="搜索昵称或 UID"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            </div>
          )}
          {friends.length > 0 && (
            <p className="muted">点好友头像，查看战绩、称号和成就。</p>
          )}
          {!snapshot ? (
            <p>正在载入…</p>
          ) : !snapshot.friends.length ? (
            <p className="muted">
              灯下还没有熟面孔。分享你的好友链接，或从「最近同桌」里一键添加。
            </p>
          ) : !friends.length ? (
            <p className="muted">
              {onlineOnly && !online.length
                ? "暂无好友在线，切到「全部」可以给好友留言。"
                : "没有匹配的好友"}
            </p>
          ) : (
            friends.map((f) =>
              card(
                "friend-" + f.uid,
                f,
                <span>{presence[f.status]}</span>,
                <>
                  {privateChat(f.chat)}
                  {inviteButton(f)}
                  <button
                    className="text-button"
                    onClick={() =>
                      setConfirm({
                        name: `和 ${f.displayName} 解除好友？双方的聊天记录都会清除。`,
                        run: async () => {
                          await call("/friends/" + f.uid, {}, "DELETE");
                        },
                      })
                    }
                  >
                    解除好友
                  </button>
                  <button
                    className="text-button"
                    onClick={() =>
                      setConfirm({
                        name: `屏蔽 ${f.displayName}？好友关系和双方的聊天记录都会清除。对方将不能再加你或邀请你，但仍能用房间邀请码同桌。`,
                        run: async () => {
                          await call("/blocks", { uid: f.uid });
                        },
                      })
                    }
                  >
                    屏蔽
                  </button>
                </>,
              ),
            )
          )}
          {room && invitesEnabled && (
            <p className="muted">
              邀请不占座；有空位时才能邀请，假想妖占着的座位请先请离。
            </p>
          )}
          <button
            className="text-button"
            onClick={() => {
              navigate("blocks");
              void run(() => loadBlocks());
            }}
          >
            已屏蔽的人
          </button>
          {suggestions && suggestions.length > 0 && (
            <section className="friend-suggestions">
              <h2>最近同桌</h2>
              {suggestions.map((p) =>
                card(
                  "suggest-" + p.uid,
                  p,
                  <small>
                    {p.relationship === "OUTGOING"
                      ? "申请已发出"
                      : p.relationship === "INCOMING"
                        ? "对方想加你为好友"
                        : until(p.lastPlayedAt) + " 同桌"}
                  </small>,
                  addButton(p, p.relationship),
                ),
              )}
            </section>
          )}
        </section>
      )}
      {tab === "pending" && (
        <>
          {!receivedInvites.length &&
            !receivedRequests.length &&
            !sentInvites.length &&
            !sentRequests.length && <p>暂时没有人敲门。</p>}
          {receivedInvites.length > 0 && (
            <section>
              <h2>邀你入座</h2>
              {receivedInvites.map((i) =>
                card(
                  i.invitationId,
                  i.sender,
                  <p className="meta-row">
                    <span>{formatOf(i.format)}</span>
                    <span>已有 {i.occupants} 人</span>
                    <span>{until(i.expiresAt)} 前有效</span>
                  </p>,
                  <>
                    <button
                      className="primary"
                      disabled={busy}
                      onClick={() =>
                        run(() =>
                          actInvite(i.invitationId, "accept", i.version),
                        )
                      }
                    >
                      入座
                    </button>
                    <button
                      disabled={busy}
                      onClick={() =>
                        run(() =>
                          actInvite(i.invitationId, "decline", i.version),
                        )
                      }
                    >
                      婉拒
                    </button>
                  </>,
                ),
              )}
            </section>
          )}
          {receivedRequests.length > 0 && (
            <section>
              <h2>想加你为好友</h2>
              {receivedRequests.map((r) =>
                card(
                  r.requestId,
                  r.sender,
                  <small>{until(r.expiresAt)} 前有效</small>,
                  <>
                    <button
                      className="primary"
                      disabled={busy}
                      onClick={() =>
                        run(() => actRequest(r.requestId, "accept", r.version))
                      }
                    >
                      同意
                    </button>
                    <button
                      disabled={busy}
                      onClick={() =>
                        run(() => actRequest(r.requestId, "reject", r.version))
                      }
                    >
                      婉拒
                    </button>
                    <button
                      className="text-button"
                      onClick={() =>
                        setConfirm({
                          name: `屏蔽 ${r.sender.displayName}？对方将不能再加你或邀请你。`,
                          run: async () => {
                            await call("/blocks", {
                              uid: r.sender.uid,
                            });
                          },
                        })
                      }
                    >
                      屏蔽
                    </button>
                  </>,
                ),
              )}
            </section>
          )}
          {(sentInvites.length > 0 || sentRequests.length > 0) && (
            <section>
              <h2>我发出的</h2>
              {sentInvites.map((i) =>
                card(
                  i.invitationId,
                  i.recipient,
                  <small>入座邀请，{until(i.expiresAt)} 前有效</small>,
                  <button
                    disabled={busy}
                    onClick={() =>
                      run(() => actInvite(i.invitationId, "cancel", i.version))
                    }
                  >
                    撤回
                  </button>,
                ),
              )}
              {sentRequests.map((r) =>
                card(
                  r.requestId,
                  r.recipient,
                  <small>好友申请，{until(r.expiresAt)} 前有效</small>,
                  <button
                    disabled={busy}
                    onClick={() =>
                      run(() => actRequest(r.requestId, "cancel", r.version))
                    }
                  >
                    撤回
                  </button>,
                ),
              )}
            </section>
          )}
        </>
      )}
      {tab === "blocks" && (
        <section>
          <button className="text-button" onClick={() => navigate("friends")}>
            返回好友
          </button>
          <h2>已屏蔽的人</h2>
          <p className="muted">解除屏蔽不会恢复原来的好友关系。</p>
          {blocks.map((b) =>
            card(
              "block-" + b.uid,
              b,
              null,
              <button
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await call("/blocks/" + b.uid, {}, "DELETE");
                    await loadBlocks();
                  })
                }
              >
                解除屏蔽
              </button>,
            ),
          )}
          {!blocks.length && <p>没有屏蔽任何人。</p>}
          {next && (
            <button disabled={busy} onClick={() => run(() => loadBlocks(true))}>
              更多
            </button>
          )}
        </section>
      )}
      {confirm && (
        <section
          ref={dialog}
          tabIndex={-1}
          onKeyDown={(e) => {
            if (e.key === "Escape" && !busy) setConfirm(null);
          }}
          className="social-confirm"
          role="alertdialog"
          aria-label="确认"
        >
          <p>{confirm.name}</p>
          <button
            className="primary"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await confirm.run();
                setConfirm(null);
                setMessage("已完成");
              })
            }
          >
            确定
          </button>
          <button disabled={busy} onClick={() => setConfirm(null)}>
            取消
          </button>
        </section>
      )}
    </section>
  );
  return (
    <ProfileChatNavigation.Provider value={(id) => navigate("messages", id)}>
      {content}
    </ProfileChatNavigation.Provider>
  );
}

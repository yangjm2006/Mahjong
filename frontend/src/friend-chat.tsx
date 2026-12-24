import { ProfileAvatar } from "./ProfileAvatar";
import { TitledName } from "./TitleBadge";
import {
  Fragment,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { ChatSummary, Friend } from "../../shared/social";
import { CHAT_MAX_LENGTH, chatText } from "../../shared/chat";
import { emotePreview, isEmoteId, type EmoteId } from "../../shared/emotes";
import type { ChatDrafts } from "./chat-drafts";
import { useChat } from "./use-chat";
import { Avatar } from "./Avatar";
import FoxEmote, { EmoteButtons } from "./TableEmote";
import "./friend-chat.css";

export const presence = {
  WAITING: "在桌边等人",
  ONLINE: "在线",
  PLAYING: "正在牌桌上",
  OFFLINE: "离线",
};

export function matchesFriend(friend: Friend, filter: string) {
  const query = filter.trim().normalize("NFC").toLocaleLowerCase();
  return (
    friend.displayName.normalize("NFC").toLocaleLowerCase().includes(query) ||
    String(friend.uid).includes(query)
  );
}

type Contact = Friend & { chat: ChatSummary };
interface InboxProps {
  friends: Friend[];
  selected: string;
  select: (id: string) => void;
  myAvatar?: string;
  drafts: ChatDrafts;
  refresh: () => Promise<void>;
  invite: (friend: Friend) => ReactNode;
}

const clock = new Intl.DateTimeFormat("zh-CN", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
function time(at: number, full = false) {
  const d = new Date(at),
    today = new Date();
  if (d.toDateString() === today.toDateString()) return clock.format(d);
  const date =
    (today.getFullYear() === d.getFullYear() ? "" : d.getFullYear() + "/") +
    (d.getMonth() + 1) +
    "/" +
    d.getDate();
  return full ? date + " " + clock.format(d) : date;
}

function Portrait({
  friend,
  interactive,
}: {
  friend: Friend;
  interactive?: boolean;
}) {
  return (
    <span
      className="chat-portrait"
      data-status={friend.status}
      title={presence[friend.status]}
    >
      {interactive ? (
        <ProfileAvatar player={friend} target={{ uid: friend.uid }} />
      ) : (
        <Avatar id={friend.avatarId} label="" />
      )}
    </span>
  );
}

function ChatEmpty({
  title,
  hint,
  children,
}: {
  title: string;
  hint: string;
  children?: ReactNode;
}) {
  return (
    <div className="chat-empty">
      <svg
        aria-hidden="true"
        width="68"
        height="56"
        viewBox="0 0 68 56"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      >
        <path
          fill="var(--color-signal)"
          d="M45 17c11 0 19 7 19 16 0 5-2 9-6 12l2 7-10-4c-11 2-23-4-23-15 0-9 8-16 18-16Z"
        />
        <path
          fill="var(--color-surface)"
          d="M26 4C13 4 4 11 4 22c0 6 3 10 8 14l-3 9 11-5C34 43 48 34 48 22 48 11 39 4 26 4Z"
        />
        {[17, 26, 35].map((x) => (
          <circle
            key={x}
            cx={x}
            cy="22"
            r="2.3"
            fill="currentColor"
            stroke="none"
          />
        ))}
      </svg>
      <strong>{title}</strong>
      <span>{hint}</span>
      {children}
    </div>
  );
}

export function FriendChat({
  friends,
  selected,
  select,
  drafts,
  ...props
}: InboxProps) {
  const [filter, setFilter] = useState("");
  const values = useSyncExternalStore(drafts.subscribe, drafts.snapshot);
  const contacts = friends.filter((f): f is Contact => !!f.chat);
  const active = contacts.find((f) => f.chat.id === selected);
  const shown = contacts
    .filter((f) => matchesFriend(f, filter))
    .sort(
      (a, b) =>
        Number(!!b.chat.unread) - Number(!!a.chat.unread) ||
        (b.chat.last?.sentAt ?? 0) - (a.chat.last?.sentAt ?? 0),
    );
  const shell = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    shell.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);
  return (
    <div ref={shell} className={"chat-shell" + (active ? " is-open" : "")}>
      {contacts.length === 0 ? (
        <ChatEmpty
          title="还没有可以私聊的好友"
          hint="先到「好友」分享链接，或向最近同桌的朋友发出申请。"
        />
      ) : (
        <>
          <div className="chat-inbox">
            <div className="chat-search">
              <svg
                aria-hidden="true"
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              >
                <circle cx="10" cy="10" r="7" />
                <path d="m15 15 6 6" />
              </svg>
              <input
                type="search"
                autoComplete="off"
                aria-label="搜索会话"
                placeholder="搜索昵称或 UID"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            </div>
            <div className="chat-list" role="group" aria-label="会话列表">
              {!shown.length && <p className="chat-hint">没有匹配的好友</p>}
              {shown.map((friend) => {
                const { id, unread, last } = friend.chat;
                const draft = values.get(id);
                return (
                  <button
                    key={id}
                    className="chat-contact"
                    aria-current={selected === id}
                    onClick={() => select(id)}
                  >
                    <Portrait friend={friend} />
                    <span className="chat-summary">
                      <span>
                        <strong>
                          <TitledName player={friend} />
                        </strong>
                        {last && <time>{time(last.sentAt)}</time>}
                      </span>
                      <span>
                        <span className="chat-preview">
                          {draft?.emote &&
                          selected !== id &&
                          draft.sending !== "text" ? (
                            <>
                              <b>{draft.sending ? "发送中" : "待重试"}</b>{" "}
                              {emotePreview(draft.emote.id)}
                            </>
                          ) : draft && selected !== id ? (
                            <>
                              <b>{draft.sending ? "发送中" : "草稿"}</b>{" "}
                              {draft.text}
                            </>
                          ) : last ? (
                            (last.mine ? "我 · " : "") + last.preview
                          ) : (
                            presence[friend.status] + " · 打个招呼吧"
                          )}
                        </span>
                        {unread > 0 && (
                          <span
                            className="social-badge"
                            aria-label={unread + " 条未读"}
                          >
                            {unread > 99 ? "99+" : unread}
                          </span>
                        )}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
          {active ? (
            <Thread
              key={active.chat.id}
              friend={active}
              select={select}
              drafts={drafts}
              {...props}
            />
          ) : (
            <div className="chat-idle">
              <ChatEmpty
                title={selected ? "会话已结束" : "找好友聊聊"}
                hint={
                  selected
                    ? "好友关系已变更，请选择其他会话。"
                    : "从左侧选择一位好友，对方离线也能留言。"
                }
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function Thread({
  friend,
  select,
  drafts,
  refresh,
  invite,
  myAvatar,
  inProfile = false,
}: Omit<InboxProps, "friends" | "selected"> & {
  friend: Contact;
  inProfile?: boolean;
}) {
  const { chat } = friend;
  const view = useChat(chat, refresh);
  const lastMine = view.items?.findLast((m) => m.mine)?.seq;
  const draft = useSyncExternalStore(drafts.subscribe, drafts.snapshot).get(
    chat.id,
  );
  const text = draft?.text ?? "";
  const check = chatText(text);
  const warning = draft?.error || (text.trim() && check.error);
  const field = useRef<HTMLTextAreaElement>(null);
  const [showEmotes, setShowEmotes] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const palette = useRef<HTMLDivElement>(null);
  const pickerId = useId();
  const failedEmote = draft?.emote?.error ? draft.emote : null;
  useEffect(() => {
    if (!showEmotes) return;
    function revealComposer() {
      palette.current?.closest("form")?.scrollIntoView({ block: "nearest" });
    }
    function outside(e: Event) {
      const target = e.target as Node;
      if (
        !toggle.current?.contains(target) &&
        !palette.current?.contains(target)
      )
        setShowEmotes(false);
    }
    revealComposer();
    window.addEventListener("resize", revealComposer);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      window.removeEventListener("resize", revealComposer);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [showEmotes]);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  async function send(emote?: EmoteId) {
    if ((!emote && check.error) || draft?.sending) return;
    setShowEmotes(false);
    const seq = await drafts.send(chat.id, emote);
    if (!mounted.current) return;
    if (seq) {
      if (view.more) void view.load("latest");
      else view.scrollEnd();
      if (matchMedia("(pointer:fine)").matches)
        (emote ? toggle : field).current?.focus({ preventScroll: true });
    }
    void refresh();
  }
  return (
    <div className="chat-thread">
      <div className="chat-head">
        <button
          className="chat-back"
          aria-label={inProfile ? "返回玩家主页" : "返回会话列表"}
          onClick={() => select("")}
        >
          <svg
            aria-hidden="true"
            width="20"
            height="20"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m13 4-6 6 6 6" />
          </svg>
        </button>
        <Portrait friend={friend} interactive={!inProfile} />
        <div>
          <strong>
            <TitledName player={friend} />
          </strong>
          <small>
            {inProfile
              ? "好友私聊 · " + presence[friend.status]
              : presence[friend.status] + " · UID " + friend.uid}
          </small>
        </div>
        {invite(friend)}
      </div>
      <div className="chat-body">
        <div
          className="chat-log"
          role="log"
          aria-label={"与" + friend.displayName + "的聊天记录"}
          tabIndex={0}
          ref={view.scroller}
          onScroll={view.onScroll}
        >
          {view.items === null && !view.error && (
            <p className="chat-hint">正在载入…</p>
          )}
          {view.items?.length === 0 && (
            <ChatEmpty title="打个招呼吧" hint="选一句填入输入框，改好再发送。">
              <div className="chat-starters">
                {["一起打个东风战吗？", "来一场半庄战？"].map((phrase) => (
                  <button
                    key={phrase}
                    disabled={!!text}
                    onClick={() => {
                      drafts.edit(chat.id, phrase);
                      field.current?.focus();
                    }}
                  >
                    {phrase}
                  </button>
                ))}
              </div>
            </ChatEmpty>
          )}
          {view.items && view.items.length > 0 && view.items[0].seq > 1 && (
            <button
              className="chat-pager"
              disabled={view.loading}
              onClick={() => view.load("older")}
            >
              加载更早消息
            </button>
          )}
          {view.items?.map((m, i, items) => {
            const prev = items[i - 1];
            return (
              <Fragment key={m.seq}>
                {view.firstUnread === m.seq && (
                  <div className="chat-unread-line">以下是未读消息</div>
                )}
                {(!prev ||
                  m.sentAt - prev.sentAt >= 300000 ||
                  new Date(m.sentAt).toDateString() !==
                    new Date(prev.sentAt).toDateString()) && (
                  <time className="chat-stamp">{time(m.sentAt, true)}</time>
                )}
                <div
                  className={"chat-line" + (m.mine ? " mine" : "")}
                  aria-label={m.mine ? "我" : friend.displayName}
                >
                  {m.mine || inProfile ? (
                    <Avatar id={m.mine ? myAvatar : friend.avatarId} label="" />
                  ) : (
                    <ProfileAvatar
                      player={friend}
                      target={{ uid: friend.uid }}
                    />
                  )}
                  {isEmoteId(m.emote) ? (
                    <span className="chat-emote" title={time(m.sentAt, true)}>
                      <FoxEmote id={m.emote} />
                    </span>
                  ) : (
                    <div
                      className="chat-bubble"
                      title={time(m.sentAt, true)}
                      dir="auto"
                    >
                      {m.text}
                    </div>
                  )}
                </div>
                {m.seq === lastMine && (
                  <small className="chat-receipt">
                    {chat.peerReadThrough >= m.seq ? "已读" : "已发送"}
                  </small>
                )}
              </Fragment>
            );
          })}
          <div className="chat-end" ref={view.end} />
          {view.more && (
            <button
              className="chat-pager"
              disabled={view.loading}
              onClick={() => view.load("newer")}
            >
              继续阅读
            </button>
          )}
        </div>
        {view.error ? (
          <div className="chat-jump" role="alert">
            {view.error} <button onClick={view.retry}>重新加载</button>
          </div>
        ) : (
          (view.more || !view.pinned) && (
            <button
              className="chat-jump"
              disabled={view.loading}
              onClick={() =>
                view.more ? view.load("latest") : view.scrollEnd()
              }
            >
              {chat.unread ? chat.unread + " 条未读" : "回到最新"} ↓
            </button>
          )
        )}
      </div>
      <form
        className="chat-compose"
        onKeyDown={(e) => {
          if (showEmotes && e.key === "Escape" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.stopPropagation();
            setShowEmotes(false);
            toggle.current?.focus({ preventScroll: true });
          }
        }}
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        {showEmotes && (
          <div
            ref={palette}
            id={pickerId}
            className="chat-emote-picker"
            role="group"
            aria-label="小狐狸表情"
          >
            <EmoteButtons disabled={!!draft?.sending} onSend={send} />
          </div>
        )}
        {failedEmote && (
          <div className="chat-emote-error" role="alert">
            <FoxEmote id={failedEmote.id} />
            <span>{failedEmote.error}</span>
            <button
              type="button"
              disabled={!!draft?.sending}
              onClick={() => send(failedEmote.id)}
            >
              重试表情
            </button>
            <button
              type="button"
              disabled={!!draft?.sending}
              onClick={() => drafts.dismissEmote(chat.id)}
            >
              取消
            </button>
          </div>
        )}
        <textarea
          ref={field}
          aria-label="私聊消息"
          rows={2}
          placeholder={
            friend.status === "OFFLINE" ? "对方离线，可以留言…" : "写条消息…"
          }
          value={text}
          readOnly={!!draft?.sending}
          autoComplete="off"
          onChange={(e) => drafts.edit(chat.id, e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing &&
              e.keyCode !== 229 &&
              matchMedia("(pointer:fine)").matches
            ) {
              e.preventDefault();
              if (!e.repeat) void send();
            }
          }}
        />
        <div className="chat-send">
          <button
            type="button"
            className="chat-emote-toggle"
            ref={toggle}
            aria-label="小狐狸表情"
            aria-expanded={showEmotes}
            aria-controls={showEmotes ? pickerId : undefined}
            disabled={!!draft?.sending || !!failedEmote}
            onClick={(e) => {
              if (!showEmotes && e.detail === 0)
                requestAnimationFrame(() =>
                  palette.current?.querySelector("button")?.focus(),
                );
              setShowEmotes(!showEmotes);
            }}
          >
            <FoxEmote id="wave" />
            表情
          </button>
          {warning ? (
            <span role="alert">{warning}</span>
          ) : showEmotes ? (
            <small className="chat-emote-hint">点选即发送</small>
          ) : (
            <small className="chat-keys">Enter 发送 · Shift + Enter 换行</small>
          )}
          <small className="num">
            {check.length}/{CHAT_MAX_LENGTH}
          </small>
          <button
            className="primary"
            disabled={!!check.error || !!draft?.sending}
          >
            {draft?.sending === "text"
              ? "发送中…"
              : draft?.error
                ? "重试"
                : "发送"}
            <svg
              aria-hidden="true"
              width="16"
              height="16"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinejoin="round"
              strokeLinecap="round"
            >
              <path d="M2 3 18 10 2 17 5 10Z M5 10h7" />
            </svg>
          </button>
        </div>
      </form>
    </div>
  );
}

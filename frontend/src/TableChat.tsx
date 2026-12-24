import { ProfileAvatar } from "./ProfileAvatar";
import { TitledName } from "./TitleBadge";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  useId,
} from "react";
import type { TableSession } from "./table-chat-session";
import {
  TABLE_CHAT_COOLDOWN,
  TABLE_CHAT_LIMIT,
  TABLE_PHRASES,
  tableText,
  type TableContent,
} from "../../shared/table-chat";
import { readLocalPreference, writeLocalPreference } from "./table-preferences";
import { Avatar } from "./Avatar";
import TableEmote, { EmoteButtons } from "./TableEmote";
import "./table-chat.css";

const bubblesFor = 4200;
const time = new Intl.DateTimeFormat("zh-CN", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
function Content({ value }: { value: TableContent }) {
  return value.kind === "emote" ? (
    <TableEmote id={value.id} />
  ) : (
    <span dir="auto">
      {value.kind === "text" ? value.text : TABLE_PHRASES[value.id]}
    </span>
  );
}

function ChatIcon() {
  return (
    <svg
      width="21"
      height="21"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M21.5 11.2c0 5-4.3 8.6-9.5 8.6a12 12 0 0 1-3.7-.6L3 21l1.4-5C3.2 14.7 2.5 13 2.5 11.2c0-5 4.3-8.6 9.5-8.6s9.5 3.6 9.5 8.6Z" />
      {[8, 12, 16].map((cx) => (
        <circle
          key={cx}
          cx={cx}
          cy={11.4}
          r="1.2"
          fill="currentColor"
          stroke="none"
        />
      ))}
    </svg>
  );
}

export function TableChat({
  session,
  userId,
  disabled,
  send,
}: {
  session: TableSession;
  userId: string;
  disabled: boolean;
  send: (value: TableContent) => Promise<unknown>;
}) {
  const messages = useSyncExternalStore(session.subscribe, session.snapshot);
  const last = messages.at(-1);
  const [open, setOpen] = useState(false);
  const [emotes, setEmotes] = useState(false);
  const [text, setText] = useState(session.draft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [cooling, setCooling] = useState(session.cooldownUntil > Date.now());
  const pref = "mj_table_bubbles:" + userId;
  const [quiet, setQuiet] = useState(() => readLocalPreference(pref) === "off");
  const [bubble, setBubble] = useState("");
  const [unread, setUnread] = useState(0);
  const [below, setBelow] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const palette = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const lock = useRef(false);
  const panelId = useId();
  const check = tableText(text);
  const warning = disabled
    ? "连接恢复后可发送"
    : error || (text.trim() && check.error);
  const mine = last?.sender.memberId === session.scope.memberId;
  useEffect(() => {
    if (!cooling) return;
    const timer = setTimeout(
      () => setCooling(false),
      Math.max(0, session.cooldownUntil - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [session, cooling]);

  // On the flat table the buttons follow the board. In 3D the projected
  // hand moves them inside it. Leave the whole action row available in both.
  useLayoutEffect(() => {
    const el = root.current,
      history = log.current;
    if (!open || !el || !history) return;
    const game = el.closest(".play-page");
    const actions = game?.querySelector(".action-row");
    const stage = game?.querySelector(".play-stage");
    const bar = el.closest(".game-topline");
    function fit() {
      if (actions && bar) {
        const space =
          actions.getBoundingClientRect().top -
          bar.getBoundingClientRect().bottom -
          12;
        el!.style.setProperty(
          "--chat-clearance",
          Math.max(0, Math.floor(space)) + "px",
        );
      }
      if (pinned.current) history!.scrollTop = history!.scrollHeight;
    }
    fit();
    const size = new ResizeObserver(fit);
    for (const node of [history, stage, bar, actions])
      if (node) size.observe(node);
    const projection = new MutationObserver(fit);
    if (stage)
      projection.observe(stage, {
        attributes: true,
        attributeFilter: ["class", "style"],
      });
    return () => {
      size.disconnect();
      projection.disconnect();
    };
  }, [open]);
  useLayoutEffect(() => {
    if (!last) return;
    if (open) {
      setBubble("");
      if (log.current && (pinned.current || mine)) {
        session.readId = last.id;
        setUnread(0);
        log.current.scrollTop = log.current.scrollHeight;
        pinned.current = true;
        setBelow(false);
      } else setBelow(true);
      return;
    }
    pinned.current = true;
    const since = messages.findIndex((m) => m.id === session.readId);
    setUnread(
      messages
        .slice(since + 1)
        .filter((m) => m.sender.memberId !== session.scope.memberId).length,
    );
    const remaining = session.lastArrival + bubblesFor - Date.now();
    if (remaining <= 0 || quiet || last.id === session.readId) return;
    setBubble(last.id);
    const timer = setTimeout(() => setBubble(""), remaining);
    return () => clearTimeout(timer);
  }, [session, messages, open, last, mine, quiet]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      if (e.target instanceof Element && e.target.closest("dialog.player-page"))
        return;
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [open]);
  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  async function post(content: TableContent) {
    if (
      lock.current ||
      disabled ||
      cooling ||
      session.cooldownUntil > Date.now()
    )
      return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await send(content);
      if (content.kind === "text" && session.draft === text) {
        session.draft = "";
        setText("");
      }
      session.cooldownUntil = Date.now() + TABLE_CHAT_COOLDOWN;
      setCooling(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <div
      ref={root}
      className="table-chat"
      onKeyDown={(e) => {
        if (e.key === "Escape" && open && !e.nativeEvent.isComposing) {
          e.preventDefault();
          e.stopPropagation();
          close();
        }
      }}
    >
      <button
        ref={trigger}
        className="table-chat-toggle"
        aria-label="牌桌聊天"
        aria-description={unread && !open ? unread + " 条未读" : undefined}
        title="牌桌聊天"
        aria-controls={open ? panelId : undefined}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <ChatIcon />
        <span>聊天</span>
        {unread > 0 && !open && (
          <b aria-label={unread + " 条未读"}>{unread > 9 ? "9+" : unread}</b>
        )}
      </button>
      {!open && !quiet && last && bubble === last.id && (
        <div className="table-chat-pop" key={last.id} role="status">
          <Avatar id={last.sender.avatarId} label="" />
          <strong>{mine ? "我" : <TitledName player={last.sender} />}</strong>
          <Content value={last.content} />
        </div>
      )}
      {open && (
        <div
          role="dialog"
          aria-label="牌桌聊天"
          id={panelId}
          className="table-chat-panel"
        >
          <div className="tc-heading">
            <ChatIcon />
            <strong>牌桌聊天</strong>
            <button
              className="tc-mute"
              aria-pressed={quiet}
              title={quiet ? "开启消息气泡" : "关闭消息气泡"}
              onClick={() => {
                writeLocalPreference(pref, quiet ? "on" : "off");
                setQuiet(!quiet);
              }}
            >
              {quiet ? "气泡已关" : "气泡已开"}
            </button>
            <button
              className="tc-close"
              aria-label="关闭牌桌聊天"
              onClick={close}
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 20 20"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M4 4l12 12M4 16 16 4" />
              </svg>
            </button>
          </div>
          <div className="tc-history">
            <div
              ref={log}
              className="tc-log"
              role="log"
              aria-label="本桌消息"
              tabIndex={0}
              onScroll={(e) => {
                const el = e.currentTarget;
                pinned.current =
                  el.scrollHeight - el.clientHeight - el.scrollTop < 16;
                if (pinned.current) {
                  if (last) session.readId = last.id;
                  setBelow(false);
                  setUnread(0);
                }
              }}
            >
              {!messages.length && (
                <div className="tc-empty">
                  <strong>跟同桌打个招呼吧</strong>
                  <small>仅同桌可见，离桌后清空</small>
                </div>
              )}
              {messages.map((m) => {
                const mine = m.sender.memberId === session.scope.memberId;
                return (
                  <div key={m.id} className={"tc-row" + (mine ? " mine" : "")}>
                    {mine ? (
                      <Avatar id={m.sender.avatarId} label="" />
                    ) : (
                      <ProfileAvatar
                        player={m.sender}
                        target={{
                          roomId: session.scope.roomId,
                          memberId: m.sender.memberId,
                        }}
                      />
                    )}
                    <div>
                      <small>
                        {mine ? "我" : <TitledName player={m.sender} />}{" "}
                        <time>{time.format(m.sentAt)}</time>
                      </small>
                      <div className={"tc-message " + m.content.kind}>
                        <Content value={m.content} />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
            {below && (
              <button
                className="tc-jump"
                onClick={() => {
                  if (log.current)
                    log.current.scrollTop = log.current.scrollHeight;
                  setBelow(false);
                }}
              >
                新消息 ↓
              </button>
            )}
          </div>
          <form
            className="tc-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (!check.error) void post({ kind: "text", text: check.text });
            }}
          >
            <input
              aria-label="牌桌消息"
              autoComplete="off"
              placeholder="给同桌发消息…"
              value={text}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  (e.nativeEvent.isComposing || e.keyCode === 229 || e.repeat)
                )
                  e.preventDefault();
              }}
              onChange={(e) => {
                setText(e.target.value);
                session.draft = e.target.value;
                setError("");
              }}
            />
            {check.length >= TABLE_CHAT_LIMIT - 10 && (
              <small>
                {check.length}/{TABLE_CHAT_LIMIT}
              </small>
            )}
            <button
              className="primary"
              aria-label="发送牌桌消息"
              disabled={disabled || busy || cooling || !!check.error}
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 20 20"
                aria-hidden="true"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinejoin="round"
                strokeLinecap="round"
              >
                <path d="M2 3 18 10 2 17 5 10Z M5 10h7" />
              </svg>
            </button>
            {warning && <span role="alert">{warning}</span>}
          </form>
          <div className="tc-choices">
            <nav aria-label="选择消息类型">
              {[false, true].map((value) => (
                <button
                  key={String(value)}
                  aria-pressed={emotes === value}
                  onClick={() => {
                    setEmotes(value);
                    if (palette.current) palette.current.scrollTop = 0;
                  }}
                >
                  {value ? "表情" : "快捷消息"}
                </button>
              ))}
              <small role="status">
                {busy ? "发送中…" : cooling ? "稍等一下" : "点选即发送"}
              </small>
            </nav>
            <div
              ref={palette}
              className={"tc-palette" + (emotes ? " stickers" : "")}
            >
              {emotes ? (
                <EmoteButtons
                  disabled={disabled || busy || cooling}
                  onSend={(id) => post({ kind: "emote", id })}
                />
              ) : (
                (
                  Object.keys(TABLE_PHRASES) as (keyof typeof TABLE_PHRASES)[]
                ).map((id) => (
                  <button
                    key={id}
                    disabled={disabled || busy || cooling}
                    onClick={() => post({ kind: "phrase", id })}
                  >
                    {TABLE_PHRASES[id]}
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

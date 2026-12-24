import { ProfileAvatar } from "./ProfileAvatar";
import { TitledName } from "./TitleBadge";
import { useEffect, useState } from "react";
import {
  BOT_LEVELS,
  botLevelLabel,
  type BotLevel,
  type MatchFormat,
  type Room,
} from "../../shared/types";
import { Avatar } from "./Avatar";
import { TailBadge } from "./rating-view";
import { formatName } from "./match-labels";
import { shareText } from "./share";

function InviteLink({ code }: { code: string }) {
  const url = location.origin + import.meta.env.BASE_URL + "?invite=" + code;
  const [state, setState] = useState<"idle" | "copied" | "manual">("idle");
  useEffect(() => {
    if (state !== "copied") return;
    const timer = setTimeout(() => setState("idle"), 2500);
    return () => clearTimeout(timer);
  }, [state]);
  async function copy() {
    setState((await shareText(url)) === "copied" ? "copied" : "manual");
  }
  return (
    <>
      <button
        className="secondary copy-invite"
        onClick={copy}
        aria-live="polite"
      >
        {state === "copied" ? "链接已复制" : "复制邀请链接"}
      </button>
      {state === "manual" && (
        <label className="invite-fallback">
          请手动复制链接，或分享上方的 6 位邀请码
          <input
            readOnly
            value={url}
            onFocus={(e) => e.target.select()}
            autoFocus
          />
        </label>
      )}
    </>
  );
}

interface Props {
  chat?: React.ReactNode;
  room: Room;
  userId: string;
  disabled: boolean;
  maintenance: boolean;
  formats?: MatchFormat[];
  botLevels?: BotLevel[];
  onInvite?: () => void;
  onLeave: () => void;
  onStart: () => void;
  onChange: (path: string, method: "PUT" | "DELETE", body?: unknown) => void;
}

export function WaitingRoom({
  chat,
  room,
  userId,
  disabled,
  maintenance,
  formats = ["EAST_ONLY", "HANCHAN"],
  botLevels = BOT_LEVELS,
  onInvite,
  onLeave,
  onStart,
  onChange,
}: Props) {
  const [levels, setLevels] = useState<Record<number, BotLevel>>({});
  const host = room.hostUserId === userId;
  const ready = room.slots.find((m) => m?.userId === userId)?.ready;
  const readyCount = room.slots.filter((m) => m?.ready).length;
  const empty = room.slots.filter((m) => !m).length;
  const bots = room.slots.filter((m) => m?.participantKind === "BOT").length;
  const full = readyCount === 4;
  const put = (path: string, body: object) =>
    onChange(path, "PUT", { ...body, expectedRoomVersion: room.roomVersion });
  const levelAt = (i: number) => levels[i] ?? "STANDARD";
  const isPublic = room.visibility === "PUBLIC";
  return (
    <main className="room-page">
      <div className="room-head">
        <h1>
          {full
            ? host
              ? "人齐了，可以开局"
              : "人齐了，等房主开局"
            : "灯点着，等你们到齐。"}
        </h1>
        {chat}
        <button className="text-button" disabled={disabled} onClick={onLeave}>
          离开牌桌
        </button>
      </div>
      <section className="room-table" aria-label="牌桌">
        <header className="room-bar">
          <div className="room-invite">
            <span className="room-invite-label">邀请码</span>
            <strong>{room.inviteCode}</strong>
            <div className="room-invite-actions">
              <InviteLink code={room.inviteCode} />
              {host && onInvite && (
                <button
                  className="secondary"
                  disabled={!empty || disabled}
                  onClick={onInvite}
                >
                  邀请好友
                </button>
              )}
            </div>
          </div>
          <div className="room-settings">
            {host ? (
              <>
                <label>
                  赛制
                  <select
                    aria-label="赛制"
                    value={room.config.format}
                    disabled={disabled}
                    onChange={(e) => put("/config", { format: e.target.value })}
                  >
                    {formats.map((f) => (
                      <option key={f} value={f}>
                        {formatName(f)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="visibility-toggle">
                  <input
                    type="checkbox"
                    checked={isPublic}
                    disabled={disabled}
                    onChange={(e) =>
                      put("/visibility", {
                        visibility: e.target.checked ? "PUBLIC" : "PRIVATE",
                      })
                    }
                  />
                  公开到大厅
                </label>
              </>
            ) : (
              <>
                <span>{formatName(room.config.format)}</span>
                <span>{isPublic ? "公共牌桌" : "私人牌桌"}</span>
              </>
            )}
          </div>
        </header>
        <ol className="seats">
          {room.slots.map((m, i) => {
            const human = m?.participantKind === "HUMAN";
            const isMe = m?.userId === userId;
            const level = m?.botLevel ?? levelAt(i);
            const path = "/slots/" + i + "/bot";
            return (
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
                <div
                  className="seat-avatar"
                  aria-hidden={human && !isMe ? undefined : true}
                >
                  {m ? (
                    human && !isMe ? (
                      <ProfileAvatar
                        player={m}
                        target={{ roomId: room.roomId, memberId: m.memberId }}
                      />
                    ) : (
                      <Avatar id={m.avatarId} bot={m.botLevel} />
                    )
                  ) : (
                    <svg
                      viewBox="0 0 24 24"
                      width="20"
                      height="20"
                      stroke="currentColor"
                    >
                      <path d="M12 5v14M5 12h14" />
                    </svg>
                  )}
                </div>
                <h2 title={m?.displayName}>
                  {m ? <TitledName player={m} /> : "虚位以待"}
                </h2>
                <p className="seat-sub">
                  {!m ? (
                    isPublic ? (
                      "公开空位"
                    ) : (
                      "等朋友入座"
                    )
                  ) : !human ? (
                    `${botLevelLabel(m.botLevel)}假想妖`
                  ) : (
                    <>
                      <span>
                        {m.userId === room.hostUserId ? "房主，" : ""}
                        {isMe ? "你" : m.connected ? "在线" : "暂离"}
                      </span>
                      <TailBadge rating={m.rating} withValue />
                    </>
                  )}
                </p>
                {host && !human && (
                  <div className="seat-controls">
                    <select
                      value={level}
                      disabled={disabled}
                      aria-label={`${i + 1} 号位假想妖档位`}
                      onChange={(e) => {
                        const botLevel = e.target.value as BotLevel;
                        if (m) put(path, { botLevel });
                        setLevels((prev) => ({ ...prev, [i]: botLevel }));
                      }}
                    >
                      {botLevels.map((l) => (
                        <option key={l} value={l}>
                          {botLevelLabel(l)}
                        </option>
                      ))}
                    </select>
                    <button
                      className="secondary"
                      disabled={disabled}
                      onClick={() =>
                        m
                          ? onChange(path, "DELETE")
                          : put(path, { botLevel: level })
                      }
                    >
                      {m ? "请离" : "请假想妖入座"}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
        <footer className="room-rail">
          <div className="room-progress">
            <p role="status" aria-atomic="true">
              <strong>
                {readyCount}
                <span> / 4</span>
              </strong>{" "}
              已准备
            </p>
            <p className="room-rules">
              {empty
                ? `还空着 ${empty} 个座位`
                : !full
                  ? `还差 ${4 - readyCount} 人准备`
                  : formatName(room.config.format)}
              {bots > 0 &&
                !empty &&
                (isPublic ? "，大厅来人时假想妖会让座" : "，邀请好友需留空位")}
            </p>
          </div>
          <div className="room-buttons">
            {host && empty > 1 && (
              <button
                className="secondary"
                disabled={disabled}
                onClick={() =>
                  put("/bots", { levels: room.slots.map((_, i) => levelAt(i)) })
                }
              >
                补齐空位
              </button>
            )}
            <button
              className={ready ? "secondary" : "primary"}
              disabled={disabled}
              onClick={() => put("/ready", { ready: !ready })}
            >
              {ready ? "取消准备" : "准备"}
            </button>
            {host && (
              <button
                className={full ? "primary" : "secondary"}
                disabled={disabled || maintenance || !full}
                onClick={onStart}
              >
                开局
              </button>
            )}
          </div>
        </footer>
      </section>
      <p className="room-footnote">
        开局时随机定座，每人 25,000 点。出牌限时 15 秒，应答限时 8
        秒。换人、改赛制或调整假想妖档位后，需重新准备。
      </p>
    </main>
  );
}

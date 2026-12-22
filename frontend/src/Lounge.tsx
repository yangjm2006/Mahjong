import { useState } from "react";
import type {
  AuthCapabilities,
  CurrentUser,
  MatchFormat,
  MatchQueueStatus,
  PublicLobby,
  Room,
} from "../../shared/types";
import { nicknameInfo, NICKNAME_INPUT_LIMIT } from "../../shared/nickname";
import { formatName } from "./match-labels";
import { MatchPanel, PublicTables } from "./public-lobby";
import { Snowline } from "./Snowline";
import { Tile } from "./Tile";

/** Keep the fields when a player opens the rules and then comes back. */
export function useLoungeFields() {
  const [name, setName] = useState("");
  const [code, setCode] = useState(
    () => new URLSearchParams(location.search).get("invite") ?? "",
  );
  return { name, setName, code, setCode };
}

interface Props {
  me: CurrentUser | null;
  liveRoom: Room | null;
  inMatch: boolean;
  busy: boolean;
  controlReady: boolean;
  serverTimeOrigin: number;
  capabilities: {
    auth?: AuthCapabilities;
    maintenance: boolean;
    formats: MatchFormat[];
  } | null;
  matching: MatchQueueStatus | null;
  lobby: PublicLobby | null;
  fields: ReturnType<typeof useLoungeFields>;
  onResume: () => void;
  login: (displayName: string) => void;
  openAccount: (page: "register" | "login") => void;
  newRoom: () => void;
  join: (inviteCode: string) => void;
  joinPublic: (roomId: string) => void;
  startMatch: (format: MatchFormat) => void;
  cancelMatch: () => void;
  showRules: () => void;
}

export function Lounge({
  me,
  liveRoom,
  inMatch,
  busy,
  controlReady,
  serverTimeOrigin,
  capabilities,
  matching,
  lobby,
  fields,
  onResume,
  login,
  openAccount,
  newRoom,
  join,
  joinPublic,
  startMatch,
  cancelMatch,
  showRules,
}: Props) {
  const { name, setName, code, setCode } = fields;
  const nickname = nicknameInfo(name);
  const readyCount = liveRoom?.slots.filter((m) => m?.ready).length ?? 0;
  const cannotStart =
    busy || !controlReady || !capabilities || capabilities.maintenance;
  return (
    <main className="lounge">
      <section className="lounge-stage">
        <div className="lounge-inner">
          <Snowline />
          <div className="hero-copy">
            <h1>
              山上落雪，
              <br />
              桌边点灯。
            </h1>
            <p className="intro">
              四人立直麻将，发链接邀朋友。
              <br />
              缺人时，请假想妖（AI）入座。
            </p>
          </div>
          {!me ? (
            <form
              className="entry-card"
              onSubmit={(e) => {
                e.preventDefault();
                if (!busy && !nickname.error) void login(nickname.value);
              }}
            >
              <h2>留个名字，进屋坐</h2>
              <div className="entry-row">
                <input
                  id="nickname"
                  aria-label="牌桌上的名字"
                  placeholder="牌桌上怎么称呼你"
                  maxLength={NICKNAME_INPUT_LIMIT}
                  aria-invalid={!!name && !!nickname.error}
                  aria-describedby="nickname-hint"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="nickname"
                />
                <button className="primary" disabled={busy || !!nickname.error}>
                  入座
                </button>
              </div>
              <small id="nickname-hint" aria-live="polite">
                {name && nickname.error
                  ? nickname.error
                  : "无需注册。这台设备会记住你的座位。"}
              </small>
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
                  : "今晚，和谁打？"}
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
                    你正以游客身份入座。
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
                  <button className="primary create" onClick={onResume}>
                    {inMatch ? "继续对局" : "回到牌桌"}
                  </button>
                )}
                {!inMatch && (
                  <button
                    className={liveRoom ? "secondary create" : "primary create"}
                    onClick={newRoom}
                    disabled={cannotStart || !!matching?.queued}
                  >
                    点灯开桌
                  </button>
                )}
              </div>
              {!inMatch && (
                <>
                  <MatchPanel
                    status={matching}
                    serverTimeOrigin={serverTimeOrigin}
                    cancelDisabled={busy || !controlReady}
                    formats={capabilities?.formats ?? ["EAST_ONLY", "HANCHAN"]}
                    disabled={cannotStart}
                    onStart={startMatch}
                    onCancel={cancelMatch}
                  />
                  <form
                    className="join-line"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!busy && controlReady && code.length === 6)
                        void join(code);
                    }}
                  >
                    <input
                      aria-label="房间邀请码"
                      enterKeyHint="go"
                      placeholder="输入 6 位邀请码"
                      maxLength={6}
                      inputMode="numeric"
                      value={code}
                      onChange={(e) =>
                        setCode(e.target.value.replace(/\D/g, ""))
                      }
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
          disabled={busy || !controlReady || !!matching?.queued || inMatch}
          onJoin={joinPublic}
        />
      )}
      {!me && (
        <section className="lounge-bottom" aria-label="玩法介绍">
          <div className="lounge-feature">
            <h2>约朋友，也能独自练牌</h2>
            <p>
              用邀请码和朋友同桌，或在大厅随机匹配。一个人开桌时，可以请一尾到九尾的假想妖陪练。
            </p>
          </div>
          <div className="lounge-feature">
            <h2>横屏打牌，逐手回看</h2>
            <p>
              在 3D
              和平面牌桌间随时切换，支持键盘和快速出牌。打完一场，可从战绩里回看牌谱。
            </p>
          </div>
          <button className="secondary" onClick={showRules}>
            查看玩法和役种
          </button>
        </section>
      )}
    </main>
  );
}

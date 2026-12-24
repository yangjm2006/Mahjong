import {
  createContext,
  lazy,
  Suspense,
  useContext,
  useEffect,
  useState,
} from "react";
import { HONORS } from "../../shared/honors";
import type { ChatDrafts } from "./chat-drafts";
import type { SocialSnapshot } from "../../shared/social";
import { relationshipKey } from "./use-social";
import type {
  PlayerProfile,
  ProfileTarget,
  ProfileContact,
} from "../../shared/player-profile";
import { tierName } from "../../shared/rating";
import { STARTING_POINTS } from "../../shared/types";
import { api, createMutationClient } from "./api";
import { Avatar } from "./Avatar";
import { TitleBadge } from "./TitleBadge";
import { HonorMark, HonorScene } from "./honor-marks";
import { formatName, modeName, signedPoints } from "./match-labels";

const places = ["一位", "二位", "三位", "四位"];
function RecordPanel({
  profile: { stats, recent },
}: {
  profile: PlayerProfile;
}) {
  if (!stats.count)
    return (
      <div className="player-empty">
        <b>还没有完赛记录</b>
        <p>打完第一场后，这里就会显示战绩。</p>
      </div>
    );
  const metrics = [
    ["完赛场数", stats.count.toLocaleString()],
    ["一位率", ((stats.firstPlaceRate ?? 0) * 100).toFixed(1) + "%"],
    ["平均顺位", stats.averageRank?.toFixed(2)],
    ["场均得失", signedPoints(Math.round(stats.averageNetPoints ?? 0))],
  ];
  return (
    <section className="player-record" aria-label="完赛战绩">
      <dl>
        {metrics.map(([key, value]) => (
          <div key={key}>
            <dt>{key}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div className="player-section">
        <h3>顺位分布</h3>
        <span>全部完赛对局</span>
      </div>
      <div className="player-places">
        {stats.distribution.map(({ rank, count, rate }) => (
          <div key={rank}>
            <span>{places[rank - 1]}</span>
            <meter
              aria-label={places[rank - 1] + "占比"}
              value={rate ?? 0}
              min={0}
              max={1}
            />
            <span>{count} 场</span>
            <span>{((rate ?? 0) * 100).toFixed(1)}%</span>
          </div>
        ))}
      </div>
      <div className="player-section">
        <h3>近期战绩</h3>
        <span>最近 {recent.length} 场 · 最新在前</span>
      </div>
      <ol className="player-recent">
        {recent.map((m, i) => (
          <li key={i}>
            <b data-rank={m.rank}>{places[m.rank - 1]}</b>
            <span>
              {formatName(m.format)}
              <small>{modeName(m.mode)}</small>
            </span>
            <span>{(STARTING_POINTS + m.netPoints).toLocaleString()} 点</span>
            <strong className={m.netPoints > 0 ? "gain" : ""}>
              {signedPoints(m.netPoints)}
            </strong>
          </li>
        ))}
      </ol>
    </section>
  );
}

function TrophyPanel({ profile }: { profile: PlayerProfile }) {
  const earned = HONORS.filter((h) => profile.earned.includes(h.id)).sort(
    (a, b) =>
      Number(b.id === profile.titleId) - Number(a.id === profile.titleId),
  );
  if (!earned.length)
    return (
      <div className="player-empty">
        <b>还没有获得成就</b>
        <p>获得成就后，对应的称号会陈列在这里。</p>
      </div>
    );
  return (
    <section className="player-trophies" aria-label="已获得的成就与称号">
      <div className="player-section">
        <h3>成就收藏</h3>
        <span>
          已获得 {earned.length} / {HONORS.length}
        </span>
      </div>
      <ol>
        {earned.map((h) => (
          <li key={h.id} className={h.id === profile.titleId ? "equipped" : ""}>
            <HonorMark honor={h} />
            <div>
              <div>
                <b>{h.name}</b>
                <TitleBadge id={h.id} />
                {h.id === profile.titleId && <small>佩戴中</small>}
              </div>
              <p>{h.hint}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

export const ProfileSocial = createContext<{
  snapshot: SocialSnapshot | null;
  refresh: () => Promise<void>;
  drafts: ChatDrafts;
  myAvatar?: string;
} | null>(null);
export const ProfileChatNavigation = createContext<
  ((id: string) => void) | null
>(null);
const Thread = lazy(() =>
  import("./friend-chat").then((m) => ({ default: m.Thread })),
);

function ContactButton({
  contact,
  busy,
  onAdd,
  onChat,
}: {
  contact: ProfileContact;
  busy: boolean;
  onAdd: () => void;
  onChat: (id: string) => void;
}) {
  const friend = contact.relationship === "FRIEND";
  const label = friend
    ? contact.chatId
      ? "私聊"
      : "已是好友"
    : contact.relationship === "INCOMING"
      ? "同意申请"
      : contact.relationship === "OUTGOING"
        ? "已申请"
        : "添加好友";
  const inactive = friend
    ? !contact.chatId
    : contact.relationship === "OUTGOING";
  return (
    <button
      type="button"
      className="player-contact"
      disabled={busy || inactive}
      aria-busy={busy}
      onClick={() =>
        friend ? contact.chatId && onChat(contact.chatId) : onAdd()
      }
    >
      <svg
        viewBox="0 0 20 20"
        width="17"
        height="17"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {inactive || contact.relationship === "INCOMING" ? (
          <path d="M3 10l4 4 10-10" />
        ) : friend ? (
          <>
            <path d="M2 5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9l-5 3v-3a2 2 0 0 1-2-2z" />
            <path d="M6 8h8M6 11h5" />
          </>
        ) : (
          <>
            <circle cx="7" cy="6" r="3.2" />
            <path d="M1.5 17c0-7 11-7 11 0M15.5 6.5v6M12.5 9.5h6" />
          </>
        )}
      </svg>
      {busy ? "处理中…" : label}
    </button>
  );
}

export function PlayerPage({
  path,
  target,
  close,
}: {
  path: string;
  target: ProfileTarget;
  close: () => void;
}) {
  const social = useContext(ProfileSocial);
  const navigate = useContext(ProfileChatNavigation);
  const relationships = relationshipKey(social?.snapshot ?? null);
  const [call] = useState(createMutationClient);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [chatId, setChatId] = useState("");
  const [data, setData] = useState<PlayerProfile>();
  const [failure, setFailure] = useState("");
  const [retry, reloadProfile] = useState(0);
  const [showAwards, setShowAwards] = useState(false);
  useEffect(() => {
    const controller = new AbortController(),
      { signal } = controller;
    api<PlayerProfile>(path, "GET", undefined, {}, { signal })
      .then((p) => {
        if (!signal.aborted) {
          setData(p);
          setFailure("");
        }
      })
      .catch((e) => {
        if (!signal.aborted) setFailure(e.message);
      })
      .finally(() => {
        if (!signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [path, retry, relationships]);

  const contact = data?.contact;
  const friend = social?.snapshot?.friends.find((f) => f.chat?.id === chatId);
  async function add() {
    if (!contact || busy || !social) return;
    setBusy(true);
    setActionError("");
    try {
      if (contact.relationship === "INCOMING") {
        await call("/friend-requests/" + contact.requestId + "/accept", {
          expectedVersion: contact.version,
        });
      } else if (contact.relationship === "NONE") {
        await call("/friend-requests", target);
      }
      await social.refresh();
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      // Keep the previous action disabled until the current relationship arrives.
      reloadProfile((v) => v + 1);
    }
  }
  function openChat(id: string) {
    if (!social) return;
    if (!social.snapshot?.friends.some((f) => f.chat?.id === id)) {
      setActionError("好友状态已变化，请稍后重试。");
      void social.refresh();
      reloadProfile((v) => v + 1);
      return;
    }
    setActionError("");
    if (navigate) {
      close();
      navigate(id);
    } else setChatId(id);
  }
  if (
    social &&
    friend?.chat &&
    contact?.relationship === "FRIEND" &&
    contact.chatId === chatId
  )
    return (
      <section className="profile-thread" aria-label="好友私聊">
        <Suspense
          fallback={
            <p className="player-empty" role="status">
              正在打开私聊…
            </p>
          }
        >
          <Thread
            key={chatId}
            friend={{ ...friend, chat: friend.chat }}
            inProfile
            select={() => setChatId("")}
            invite={() => null}
            drafts={social.drafts}
            myAvatar={social.myAvatar}
            refresh={social.refresh}
          />
        </Suspense>
      </section>
    );
  if (failure)
    return (
      <div className="player-empty" role="alert">
        <p>{failure}</p>
        <button
          type="button"
          className="secondary"
          onClick={() => {
            setFailure("");
            reloadProfile((v) => v + 1);
          }}
        >
          重新加载
        </button>
      </div>
    );
  if (!data)
    return (
      <div className="player-empty" role="status">
        正在打开玩家主页…
      </div>
    );
  return (
    <>
      <header className="player-banner">
        <HonorScene />
        <Avatar id={data.avatarId} />
        <div>
          <h2>{data.displayName}</h2>
          <div>
            <TitleBadge id={data.titleId} />
            <b>
              {tierName(data.rating)} · {data.rating}
            </b>
          </div>
          {data.uid != null && <small>UID {data.uid}</small>}
        </div>
        {social && contact && (
          <ContactButton
            contact={contact}
            busy={busy}
            onAdd={add}
            onChat={openChat}
          />
        )}
      </header>
      {actionError && (
        <div className="player-contact-error" role="alert">
          {actionError}
        </div>
      )}
      <nav className="player-tabs" aria-label="玩家主页分区">
        <button
          type="button"
          aria-pressed={!showAwards}
          onClick={() => setShowAwards(false)}
        >
          战绩
        </button>
        <button
          type="button"
          aria-pressed={showAwards}
          onClick={() => setShowAwards(true)}
        >
          成就与称号 <span>{data.earned.length}</span>
        </button>
      </nav>
      <div className="player-scroll" key={String(showAwards)} tabIndex={0}>
        {showAwards ? (
          <TrophyPanel profile={data} />
        ) : (
          <RecordPanel profile={data} />
        )}
      </div>
    </>
  );
}

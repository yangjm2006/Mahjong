import { useEffect, useState } from "react";
import { HONORS } from "../../shared/honors";
import type { PlayerProfile } from "../../shared/player-profile";
import { tierName } from "../../shared/rating";
import { STARTING_POINTS } from "../../shared/types";
import { api } from "./api";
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

export function PlayerPage({ path }: { path: string }) {
  const [data, setData] = useState<PlayerProfile>();
  const [failure, setFailure] = useState("");
  const [retry, refresh] = useState(0);
  const [showAwards, setShowAwards] = useState(false);
  useEffect(() => {
    const controller = new AbortController(),
      { signal } = controller;
    api<PlayerProfile>(path, "GET", undefined, {}, { signal })
      .then((p) => {
        if (!signal.aborted) setData(p);
      })
      .catch((e) => {
        if (!signal.aborted) setFailure(e.message);
      });
    return () => controller.abort();
  }, [path, retry]);
  if (failure)
    return (
      <div className="player-empty" role="alert">
        <p>{failure}</p>
        <button
          type="button"
          className="secondary"
          onClick={() => {
            setFailure("");
            refresh((v) => v + 1);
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
      </header>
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

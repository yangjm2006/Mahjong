import { Avatar } from "./Avatar";
import { tierName } from "../../shared/rating";
import { signedRating } from "./rating-view";
import React, { useEffect, useState } from "react";
import { api } from "./api";
import { botLevelLabel, type BotLevel } from "../../shared/types";
import type {
  HistorySummary,
  HistoryPage,
  MatchStats,
} from "../../shared/types";
import { formatName } from "./match-labels";
const modeName = (m: string) => (m === "AI_PRACTICE" ? "假想妖陪练" : "好友场");
const botName = (level: BotLevel | null) => `${botLevelLabel(level)}假想妖`;
const signed = (n: number) => `${n > 0 ? "+" : ""}${n.toLocaleString()}`;
function Filters({
  format,
  mode,
  onFormat,
  onMode,
}: {
  format: string;
  mode: string;
  onFormat: (s: string) => void;
  onMode: (s: string) => void;
}) {
  return (
    <div className="history-filters">
      <select
        aria-label="赛制"
        value={format}
        onChange={(e) => onFormat(e.target.value)}
      >
        <option value="">全部赛制</option>
        <option value="EAST_ONLY">东风战</option>
        <option value="HANCHAN">半庄战</option>
      </select>
      <select
        aria-label="场次"
        value={mode}
        onChange={(e) => onMode(e.target.value)}
      >
        <option value="">全部场次</option>
        <option value="FRIENDS">好友场</option>
        <option value="AI_PRACTICE">假想妖陪练</option>
      </select>
    </div>
  );
}
function Summary({ format, mode }: { format: string; mode: string }) {
  const [data, setData] = useState<MatchStats | null>(null);
  useEffect(() => {
    let valid = true;
    setData(null);
    api<MatchStats>(
      "/stats?" +
        new URLSearchParams({
          ...(mode ? { mode } : {}),
          ...(format ? { format } : {}),
        }),
    )
      .then((d) => valid && setData(d))
      .catch(() => {});
    return () => {
      valid = false;
    };
  }, [format, mode]);
  if (!data || !data.count) return null;
  const rate = (x: number | null) =>
    x === null ? "—" : `${(x * 100).toFixed(1)}%`;
  return (
    <section className="history-summary" aria-label="近 30 天">
      <div className="stats-grid">
        {[
          ["近 30 天", `${data.count} 场`],
          ["一位率", rate(data.firstPlaceRate)],
          [
            "平均顺位",
            data.averageRank === null ? "—" : data.averageRank.toFixed(2),
          ],
          [
            "平均得失",
            data.averageNetPoints === null
              ? "—"
              : signed(Math.round(data.averageNetPoints)),
          ],
        ].map(([label, value]) => (
          <article key={label}>
            <small>{label}</small>
            <strong>{value}</strong>
          </article>
        ))}
      </div>
      <p className="muted">
        {data.distribution
          .map((d) => `${["一", "二", "三", "四"][d.rank - 1]}位 ${d.count} 场`)
          .join("，")}
      </p>
    </section>
  );
}
export function History({
  userId,
  onReplay,
}: {
  userId: string;
  onReplay: (id: string, handId?: string) => void;
}) {
  const [page, setPage] = useState({
      format: "",
      mode: "",
      cursor: null as string | null,
    }),
    [items, setItems] = useState<HistorySummary[]>([]),
    [nextCursor, setNextCursor] = useState<string | null>(null),
    [detail, setDetail] = useState<HistorySummary | null>(null),
    [err, setErr] = useState(""),
    [loading, setLoading] = useState(true);
  const { format, mode } = page;

  function loadPage(format: string, mode: string, cursor: string | null) {
    if (!cursor) {
      setItems([]);
      setNextCursor(null);
    }
    setLoading(true);
    setErr("");
    setPage({ format, mode, cursor });
  }

  useEffect(() => {
    let active = true;
    const query = new URLSearchParams();
    if (page.format) query.set("format", page.format);
    if (page.mode) query.set("mode", page.mode);
    if (page.cursor) query.set("cursor", page.cursor);
    api<HistoryPage>("/history?" + query)
      .then((result) => {
        if (!active) return;
        setItems((old) =>
          page.cursor ? [...old, ...result.items] : result.items,
        );
        setNextCursor(result.nextCursor);
      })
      .catch((e) => {
        if (active) setErr(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page]);
  return (
    <section className="history-page" aria-label="战绩">
      {detail ? (
        <h2 className="history-detail-title">这一场</h2>
      ) : (
        <p className="page-sub">雪地上的脚印，都还在</p>
      )}
      {detail ? (
        <>
          <button className="text-button" onClick={() => setDetail(null)}>
            返回战绩
          </button>
          <p className="meta-row">
            <span>{new Date(detail.finishedAt).toLocaleString()}</span>
            <span>{formatName(detail.format)}</span>
            <span>{modeName(detail.mode)}</span>
            <span>
              {detail.status === "ABORTED" ? "意外中止，不计入战绩" : "已终了"}
            </span>
          </p>
          <div className="score-table">
            {[...detail.members]
              .sort((a, b) => (a.rank ?? 9) - (b.rank ?? 9))
              .map((p) => (
                <div key={p.seat}>
                  <span>
                    {p.rank === null
                      ? "—"
                      : `${["一", "二", "三", "四"][p.rank - 1]}位`}
                  </span>
                  <b>
                    <Avatar id={p.avatarId} />
                    {p.displayName}
                    {p.userId === userId ? "（你）" : ""}
                  </b>
                  <span>
                    {p.participantKind === "BOT"
                      ? botName(p.botLevel)
                      : p.rating
                        ? `${tierName(p.rating.after)}，等级分 ${signedRating(p.rating.delta)}`
                        : ""}
                  </span>
                  <strong>{p.points.toLocaleString()}</strong>
                  <span>
                    {detail.status === "FINISHED"
                      ? signed(p.netPoints)
                      : "中止时"}
                  </span>
                </div>
              ))}
          </div>
          {detail.replayAvailable ? (
            <button
              className="primary"
              onClick={() => onReplay(detail.matchId)}
            >
              看牌谱
            </button>
          ) : (
            <p className="muted">
              {detail.status === "ABORTED"
                ? "灯灭得突然，这一场没留下牌谱"
                : "牌谱只留 30 天，这一份已经化了"}
            </p>
          )}
          <h2>每一局</h2>
          <div className="history-list">
            {detail.hands.map((h) => (
              <article key={h.handId}>
                <strong>
                  {
                    (
                      { EAST: "东", SOUTH: "南", WEST: "西" } as Record<
                        string,
                        string
                      >
                    )[h.roundWind]
                  }
                  {h.roundNumber}局，{h.honba}本场
                </strong>
                <p>
                  {h.pointsAfter
                    .map(
                      (p, i) =>
                        `${detail.members[i].displayName} ${p.toLocaleString()}（${signed(h.delta[i])}）`,
                    )
                    .join("，")}
                </p>
                {detail.replayAvailable && (
                  <button
                    className="text-button"
                    onClick={() => onReplay(detail.matchId, h.handId)}
                  >
                    看这一局
                  </button>
                )}
              </article>
            ))}
          </div>
        </>
      ) : (
        <>
          <Filters
            format={format}
            mode={mode}
            onFormat={(value) => loadPage(value, mode, null)}
            onMode={(value) => loadPage(format, value, null)}
          />
          <Summary format={format} mode={mode} />
          <div className="history-list">
            {items.map((s) => {
              const self = s.members.find((m) => m.userId === userId);
              return (
                <button
                  className="history-card"
                  key={s.matchId}
                  onClick={() => setDetail(s)}
                >
                  <small className="meta-row">
                    <span>{new Date(s.finishedAt).toLocaleString()}</span>
                    <span>{formatName(s.format)}</span>
                    <span>{modeName(s.mode)}</span>
                  </small>
                  <strong>
                    {s.status === "ABORTED"
                      ? "意外中止"
                      : `${["一", "二", "三", "四"][(self?.rank ?? 1) - 1]}位，${self?.points.toLocaleString()} 点（${signed(self?.netPoints ?? 0)}）${self?.rating ? `，${tierName(self.rating.after)} ${signedRating(self.rating.delta)}` : ""}`}
                  </strong>
                  <span>
                    {s.members
                      .filter((p) => p.userId !== userId)
                      .map(
                        (p) =>
                          p.displayName +
                          (p.participantKind === "BOT"
                            ? `（${botName(p.botLevel)}）`
                            : ""),
                      )
                      .join("、")}
                  </span>
                </button>
              );
            })}
          </div>
          {err && (
            <div className="history-retry">
              <p role="alert">{err}</p>
              <button
                className="secondary"
                onClick={() => loadPage(format, mode, page.cursor)}
              >
                重新加载
              </button>
            </div>
          )}
          {!err && !loading && !items.length && (
            <p>
              {format || mode
                ? "没有符合筛选条件的对局。"
                : "打完第一场，这里就会留下你的战绩。"}
            </p>
          )}
          {!err && nextCursor && (
            <button
              className="secondary"
              disabled={loading}
              onClick={() => loadPage(format, mode, nextCursor)}
            >
              再往前翻
            </button>
          )}
          {loading && <p aria-live="polite">正在翻找…</p>}
        </>
      )}
    </section>
  );
}

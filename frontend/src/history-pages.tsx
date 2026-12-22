import { Standings } from "./Standings";
import { tierName } from "../../shared/rating";
import { signedRating } from "./rating-view";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "./api";
import { botLevelLabel, type BotLevel } from "../../shared/types";
import type {
  HistorySummary,
  HistoryPage,
  MatchStats,
} from "../../shared/types";
import {
  formatName,
  signedPoints as signed,
  resultNames,
} from "./match-labels";
import { HandPoints } from "./HandPoints";
import { windName } from "./PlayerPlate";
const modeName = (m: string) => (m === "AI_PRACTICE" ? "假想妖陪练" : "好友场");
const botName = (level: BotLevel | null) => `${botLevelLabel(level)}假想妖`;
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
    const controller = new AbortController();
    const { signal } = controller;
    setData(null);
    api<MatchStats>(
      "/stats?" +
        new URLSearchParams({
          ...(mode ? { mode } : {}),
          ...(format ? { format } : {}),
        }),
      "GET",
      undefined,
      {},
      { signal },
    )
      .then((d) => !signal.aborted && setData(d))
      .catch(() => {});
    return () => controller.abort();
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
type ReturnPoint = { y: number; button: HTMLButtonElement };

function restore(point: ReturnPoint) {
  point.button.focus({ preventScroll: true });
  window.scrollTo(0, point.y);
  const rect = point.button.getBoundingClientRect();
  if (rect.bottom < 0 || rect.top > window.innerHeight)
    point.button.scrollIntoView({ block: "center" });
}

export function History({
  userId,
  onReplay,
  visible = true,
}: {
  userId: string;
  onReplay: (id: string, handId?: string) => void;
  visible?: boolean;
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
  const viewer = detail?.members.find((p) => p.userId === userId)?.seat;
  const listPoint = useRef<ReturnPoint | null>(null);
  const handPoint = useRef<ReturnPoint | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useLayoutEffect(() => {
    if (!visible) return;
    if (detail && handPoint.current) {
      restore(handPoint.current);
      handPoint.current = null;
    } else if (detail) {
      heading.current?.focus({ preventScroll: true });
      heading.current?.scrollIntoView({ block: "nearest" });
    } else if (listPoint.current) {
      restore(listPoint.current);
      listPoint.current = null;
    }
  }, [visible, detail]);

  function replay(button: HTMLButtonElement, handId?: string) {
    if (!detail) return;
    handPoint.current = { y: window.scrollY, button };
    onReplay(detail.matchId, handId);
  }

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
    const controller = new AbortController();
    const { signal } = controller;
    const query = new URLSearchParams();
    if (page.format) query.set("format", page.format);
    if (page.mode) query.set("mode", page.mode);
    if (page.cursor) query.set("cursor", page.cursor);
    api<HistoryPage>("/history?" + query, "GET", undefined, {}, { signal })
      .then((result) => {
        if (signal.aborted) return;
        setItems((old) =>
          page.cursor ? [...old, ...result.items] : result.items,
        );
        setNextCursor(result.nextCursor);
      })
      .catch((e) => {
        if (!signal.aborted) setErr(e.message);
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [page]);
  return (
    <section className="history-page" aria-label="战绩">
      {detail ? (
        <h2 className="history-detail-title" ref={heading} tabIndex={-1}>
          这一场
        </h2>
      ) : (
        <p className="page-sub">雪地上的脚印，都还在</p>
      )}
      {detail && (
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
          <Standings members={detail.members} viewer={viewer} />
          {detail.replayAvailable ? (
            <button
              className="primary"
              onClick={(event) => replay(event.currentTarget)}
            >
              看牌谱
            </button>
          ) : (
            <p className="muted">
              {detail.status === "ABORTED"
                ? "灯灭得突然，这一场没留下牌谱"
                : "这场的牌谱已无法读取，逐局得分仍可查看"}
            </p>
          )}
          {!!detail.hands.length && (
            <>
              <h2>每一局</h2>
              <p className="muted">
                上排是本局得失，含立直棒。下排是局末点数。
              </p>
              <div className="history-list">
                {detail.hands.map((h) => (
                  <article key={h.handId}>
                    <div className="hand-heading">
                      <strong>
                        {windName(h.roundWind)}
                        {["一", "二", "三", "四"][h.roundNumber - 1]}局
                      </strong>
                      <span>{h.honba} 本场</span>
                      <span>{resultNames[h.reason] ?? h.reason}</span>
                      {detail.replayAvailable && (
                        <button
                          className="text-button"
                          onClick={(event) =>
                            replay(event.currentTarget, h.handId)
                          }
                        >
                          看这一局
                        </button>
                      )}
                    </div>
                    <HandPoints
                      players={detail.members}
                      viewer={viewer}
                      delta={h.delta}
                      points={h.pointsAfter}
                    />
                  </article>
                ))}
              </div>
            </>
          )}
        </>
      )}
      <div hidden={!!detail}>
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
                onClick={(event) => {
                  listPoint.current = {
                    button: event.currentTarget,
                    y: window.scrollY,
                  };
                  setDetail(s);
                }}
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
      </div>
    </section>
  );
}

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import type { ReplayData } from "../../shared/replay";
import { WINDS, type Seat } from "../../shared/types";
import type { ReplayBookmarks } from "./replay-bookmarks";
import { api } from "./api";
import { formatName, resultNames } from "./match-labels";
import { windName } from "./PlayerPlate";
import { HandResult } from "./HandResult";
import { ReplayBoard, ReplayWall } from "./ReplayBoard";
import {
  eventLabel,
  indexReplay,
  replayState,
  startingPosition,
  type ReplayHand,
} from "./replay-state";
import "./replay.css";
import { useReplayPosition } from "./use-replay-position";

interface LoadedReplay {
  data: ReplayData;
  hands: ReplayHand[];
  start: ReturnType<typeof startingPosition>;
}

export default function Replay({
  matchId,
  bookmarks,
  initialHandId,
  backToGame,
  onBack,
}: {
  matchId: string;
  bookmarks: ReplayBookmarks;
  initialHandId?: string;
  backToGame: boolean;
  onBack: () => void;
}) {
  const [loaded, setLoaded] = useState<LoadedReplay | null>(null);
  const [err, setErr] = useState("");
  const [attempt, retry] = useState(0);
  useLayoutEffect(() => {
    // Some browsers return a promise from scrollTo. React expects void or cleanup.
    window.scrollTo(0, 0);
  }, [matchId, initialHandId]);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const path = `/matches/${encodeURIComponent(matchId)}`;
    setLoaded(null);
    setErr("");
    let missedBookmark = false;
    Promise.all([
      api<ReplayData>(path + "/replay", "GET", undefined, {}, { signal }),
      initialHandId
        ? null
        : bookmarks.read(matchId, signal).catch(() => {
            missedBookmark = true;
            return null;
          }),
    ])
      .then(([data, saved]) => {
        if (signal.aborted) return;
        if (!["1.0", "2.0"].includes(data.replayVersion ?? "1.0"))
          throw Error("暂时无法读取这个版本的牌谱");
        const hands = indexReplay(data.events);
        const start = startingPosition(data, hands, initialHandId, saved);
        if (missedBookmark) start.notice = "暂时读不到观看进度，从第一局看起";
        setLoaded({ data, hands, start });
      })
      .catch((e) => {
        if (!signal.aborted) setErr(e.message);
      });
    return () => controller.abort();
  }, [matchId, initialHandId, attempt, bookmarks]);

  return (
    <main className="replay-page">
      <div className="replay-heading">
        <button className="text-button" onClick={onBack}>
          {backToGame ? "返回结算" : "返回战绩"}
        </button>
        <h1>牌谱</h1>
        {loaded && (
          <span>
            {formatName(loaded.data.format ?? "EAST_ONLY")} · 共{" "}
            {loaded.hands.length} 局
          </span>
        )}
      </div>
      {err ? (
        <div className="history-retry">
          <p role="alert">{err}</p>
          <button className="secondary" onClick={() => retry((n) => n + 1)}>
            重新加载
          </button>
        </div>
      ) : loaded ? (
        <Playback
          {...loaded}
          bookmarks={bookmarks}
          explicitHand={!!initialHandId}
        />
      ) : (
        <p role="status">正在读取牌谱…</p>
      )}
    </main>
  );
}

function Playback({
  bookmarks,
  data,
  hands,
  start,
  explicitHand,
}: LoadedReplay & { bookmarks: ReplayBookmarks; explicitHand: boolean }) {
  const [handIndex, setHand] = useState(start.hand);
  const [step, setStep] = useState(start.step);
  const [seat, setSeat] = useState(start.seat);
  const [reveal, setReveal] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const hand = hands[handIndex];
  const last = hand.steps.length - 1;
  const { event, index } = hand.steps[step];
  const state = useMemo(() => replayState(hand, step), [hand, step]);
  const { failed, retry } = useReplayPosition(
    bookmarks,
    data.matchId,
    {
      handId: event.handId,
      eventIndex: index,
      viewerSeat: seat,
    },
    playing,
    explicitHand,
  );
  const seek = useCallback(
    (to: number) => {
      setPlaying(false);
      setStep(Math.min(last, Math.max(0, to)));
    },
    [last],
  );
  const toggle = useCallback(() => {
    if (!last) return;
    if (!playing && step === last) setStep(0);
    setPlaying(!playing);
  }, [last, playing, step]);
  const switchHand = (next: number) => {
    setPlaying(false);
    setHand(next);
    setStep(0);
  };

  useEffect(() => {
    if (!playing) return;
    if (step >= last) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(() => setStep(step + 1), 700 / speed);
    return () => clearTimeout(timer);
  }, [playing, step, last, speed]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.shiftKey
      )
        return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (
        target?.isContentEditable ||
        target?.closest("input,select,textarea,[role=dialog]")
      )
        return;
      if (e.key === "ArrowLeft") seek(step - 1);
      else if (e.key === "ArrowRight") seek(step + 1);
      else if (e.key === "Home") seek(0);
      else if (e.key === "End") seek(last);
      else if (e.key === " " && !target?.closest("button,a,summary")) {
        if (!e.repeat) toggle();
      } else return;
      e.preventDefault();
    };
    const hide = () => {
      if (document.hidden) setPlaying(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("visibilitychange", hide);
    };
  }, [last, step, seek, toggle]);

  const describe = (i: number) =>
    eventLabel(hand.steps[i].event, data.players, seat, reveal);
  const current = describe(step);
  return (
    <>
      <div className="replay-controls">
        <label>
          局次
          <select
            value={handIndex}
            onChange={(e) => switchHand(Number(e.target.value))}
          >
            {hands.map(({ deal }, i) => (
              <option value={i} key={deal.handId}>
                {windName(WINDS[deal.data.round])}
                {deal.data.roundNumber}局 · {deal.data.honba}本场
              </option>
            ))}
          </select>
        </label>
        <label>
          视角
          <select
            value={seat}
            onChange={(e) => setSeat(Number(e.target.value) as Seat)}
          >
            {data.players.map((p) => (
              <option value={p.seat} key={p.seat}>
                {p.displayName}
                {p.seat === data.viewerSeat ? "（你）" : ""}
              </option>
            ))}
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            checked={reveal}
            onChange={(e) => setReveal(e.target.checked)}
          />
          亮出四家手牌
        </label>
        {failed ? (
          <button className="text-button" onClick={retry}>
            进度未保存，重试
          </button>
        ) : (
          start.notice &&
          handIndex === start.hand &&
          step === start.step && <small role="status">{start.notice}</small>
        )}
      </div>
      <section className="replay-transport" aria-label="回放控制">
        <div className="replay-timeline">
          <button
            className="secondary"
            disabled={!step}
            onClick={() => seek(0)}
          >
            局首
          </button>
          <button
            className="secondary"
            disabled={!step}
            onClick={() => seek(step - 1)}
          >
            上一步
          </button>
          <button className="primary" disabled={!last} onClick={toggle}>
            {playing ? "暂停" : step === last ? "重播" : "播放"}
          </button>
          <button
            className="secondary"
            disabled={step === last}
            onClick={() => seek(step + 1)}
          >
            下一步
          </button>
          {step === last && handIndex + 1 < hands.length ? (
            <button
              className="secondary"
              onClick={() => switchHand(handIndex + 1)}
            >
              下一局
            </button>
          ) : (
            <button
              className="secondary"
              disabled={step === last}
              onClick={() => seek(last)}
            >
              局末
            </button>
          )}
          <select
            aria-label="播放速度"
            value={speed}
            onChange={(e) => setSpeed(Number(e.target.value))}
          >
            {[0.5, 1, 1.5, 2, 4].map((value) => (
              <option key={value} value={value}>
                {value}×
              </option>
            ))}
          </select>
          <small>← → 逐步查看　空格 播放或暂停</small>
        </div>
        <input
          className="timeline-range"
          aria-label="回放进度"
          type="range"
          min="0"
          max={last}
          value={step}
          aria-valuetext={`第 ${step + 1} 步，${current}`}
          onChange={(e) => seek(Number(e.target.value))}
        />
        <div className="replay-event">
          <strong>{current}</strong>
          <span>
            {step + 1} / {last + 1}
          </span>
        </div>
      </section>
      <ReplayBoard
        players={data.players}
        viewer={seat}
        state={state}
        reveal={reveal}
        event={event}
        dealer={hand.deal.data.dealer}
      />
      {state.result && (
        <section className="replay-settlement">
          <h2>{resultNames[state.result.reason] ?? "本局结算"}</h2>
          <HandResult
            result={state.result}
            players={data.players}
            seats={state.seats}
            viewer={seat}
            indicators={state.indicators}
          />
        </section>
      )}
      {!!hand.highlights.length && (
        <details className="key-events" open>
          <summary>本局要点（{hand.highlights.length}）</summary>
          <div>
            {hand.highlights.map((i) => (
              <button
                aria-current={i === step ? "step" : undefined}
                key={i}
                onClick={() => seek(i)}
              >
                第 {i + 1} 步 · {describe(i)}
              </button>
            ))}
          </div>
        </details>
      )}
      {reveal && (
        <ReplayWall key={hand.deal.handId} shuffled={hand.deal.data.shuffled} />
      )}
    </>
  );
}

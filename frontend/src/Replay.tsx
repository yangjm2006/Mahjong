import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  WINDS,
  tileName,
  type Seat,
  type ReplayPosition,
} from "../../shared/types";
import { Avatar } from "./Avatar";
import { Melds } from "./Melds";
import { Tile } from "./Tile";
import { api } from "./api";
import { actionNames, formatName, resultNames } from "./match-labels";

const wind = (w: string) =>
  ({ EAST: "东", SOUTH: "南", WEST: "西", NORTH: "北" })[w] ?? w;
interface ReplayData {
  format?: string;
  replayVersion?: string;
  matchId: string;
  players: { seat: Seat; displayName: string; avatarId?: string }[];
  events: any[];
  result: any;
}
export default function Replay({
  matchId,
  initialHandId,
  backToGame,
  onBack,
}: {
  matchId: string;
  initialHandId?: string;
  backToGame: boolean;
  onBack: () => void;
}) {
  const [data, setData] = useState<ReplayData | null>(null),
    [err, setErr] = useState(""),
    [hand, setHand] = useState(0),
    [step, setStep] = useState(0),
    [seat, setSeat] = useState<Seat>(0),
    [all, setAll] = useState(false),
    [play, setPlay] = useState(false),
    [positionReady, setPositionReady] = useState(false),
    [notice, setNotice] = useState("");
  const firstPosition = useRef(true);
  const pendingPosition = useRef<Omit<ReplayPosition, "updatedAt"> | null>(
    null,
  );
  const saving = useRef(Promise.resolve());
  const flushPosition = useCallback(() => {
    const position = pendingPosition.current;
    if (!position) return;
    pendingPosition.current = null;
    saving.current = saving.current
      .then(() =>
        api<void>(`/matches/${matchId}/replay-position`, "PUT", position),
      )
      .catch((e) => setNotice("进度暂未保存：" + e.message));
  }, [matchId]);
  useEffect(() => {
    const hidden = () => {
      if (document.hidden) flushPosition();
    };
    document.addEventListener("visibilitychange", hidden);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      flushPosition();
    };
  }, [flushPosition]);
  useEffect(() => {
    let active = true;
    Promise.all([
      api<ReplayData>(`/matches/${matchId}/replay`),
      api<ReplayPosition | null>(`/matches/${matchId}/replay-position`).catch(
        () => null,
      ),
    ])
      .then(([d, p]) => {
        if (!active) return;
        if (!["1.0", "2.0"].includes(d.replayVersion ?? "1.0"))
          throw Error("这份牌谱版本较旧，暂时打不开");
        setData(d);
        setAll(false);
        const deals = d.events.filter((e) => e.type === "DEAL");
        const target = initialHandId
          ? {
              handId: initialHandId,
              eventIndex: d.events.findIndex(
                (e) => e.handId === initialHandId && e.type === "DEAL",
              ),
              viewerSeat: 0 as const,
            }
          : p;
        if (target) {
          const h = deals.findIndex((e) => e.handId === target.handId),
            event = d.events[target.eventIndex];
          if (
            h >= 0 &&
            event?.handId === target.handId &&
            Number.isInteger(target.viewerSeat) &&
            target.viewerSeat >= 0 &&
            target.viewerSeat <= 3
          ) {
            setHand(h);
            setStep(
              d.events.filter((e) => e.handId === target.handId).indexOf(event),
            );
            setSeat(target.viewerSeat);
            if (!initialHandId) setNotice("已翻到上次看到的那一页");
          } else setNotice("上次夹的书签被雪埋了，从局首看起");
        }
        setPositionReady(true);
      })
      .catch((e) => {
        if (active) setErr(e.message);
      });
    return () => {
      active = false;
    };
  }, [matchId, initialHandId]);
  const deals = useMemo(
    () => data?.events.filter((e) => e.type === "DEAL") ?? [],
    [data],
  );
  const handId = deals[hand]?.handId;
  const events = useMemo(
    () => data?.events.filter((e) => e.handId === handId) ?? [],
    [data, handId],
  );

  useEffect(() => {
    if (!play) return;
    const t = setInterval(
      () =>
        setStep((s) => {
          if (s >= events.length - 1) {
            setPlay(false);
            return s;
          }
          return s + 1;
        }),
      700,
    );
    return () => clearInterval(t);
  }, [play, events.length]);
  const state = useMemo(
    () => rebuild(events.slice(0, step + 1)),
    [events, step],
  );
  const current = events[step];
  useEffect(() => {
    if (!positionReady || !data || !current) return;
    if (firstPosition.current) {
      firstPosition.current = false;
      if (!initialHandId) return;
    }
    pendingPosition.current = {
      handId: current.handId,
      eventIndex: data.events.indexOf(current),
      viewerSeat: seat,
    };
    const t = setTimeout(flushPosition, 350);
    return () => clearTimeout(t);
  }, [positionReady, current, seat, data, initialHandId, flushPosition]);
  const keyEvents = events
    .map((e, index) => ({ e, index }))
    .filter(({ e }) =>
      [
        "RIICHI_DECLARED",
        "RIICHI_ESTABLISHED",
        "CALL_RESOLVED",
        "KAN_PROPOSED",
        "KAN_COMMITTED",
        "HAND_SETTLED",
        "MATCH_FINISHED",
      ].includes(e.type),
    );
  return (
    <main className="replay-page">
      <button className="text-button" onClick={onBack}>
        {backToGame ? "返回结算" : "返回战绩"}
      </button>
      <div className="page-title">
        <div>
          <h1>牌谱</h1>
          <p className="page-sub">
            {data
              ? formatName(data.format ?? "EAST_ONLY") +
                "，灯下再看一遍那时的选择"
              : "灯下再看一遍那时的选择"}
          </p>
        </div>
      </div>
      {err && <p role="alert">{err}</p>}
      {notice && <p aria-live="polite">{notice}</p>}
      {data && (
        <>
          <div className="replay-controls">
            <label>
              局{" "}
              <select
                value={hand}
                onChange={(e) => {
                  setHand(Number(e.target.value));
                  setStep(0);
                  setPlay(false);
                }}
              >
                {deals.map((e, i) => (
                  <option value={i} key={e.handId}>
                    {wind(WINDS[e.data.round])}
                    {e.data.roundNumber}局 · {e.data.honba}本场
                  </option>
                ))}
              </select>
            </label>
            <label>
              视角{" "}
              <select
                value={seat}
                onChange={(e) => setSeat(Number(e.target.value) as Seat)}
              >
                {data.players.map((p) => (
                  <option value={p.seat} key={p.seat}>
                    {p.displayName}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                checked={all}
                onChange={(e) => setAll(e.target.checked)}
              />
              亮出四家手牌
            </label>
          </div>
          <div className="replay-board">
            {data.players.map((p) => (
              <section key={p.seat}>
                <h3>
                  <Avatar id={p.avatarId} /> {p.displayName}
                  <span>{state.points[p.seat].toLocaleString()} 点</span>
                  <small>{p.seat === seat ? "视角" : ""}</small>
                </h3>
                <div className="replay-hand">
                  {state.tiles[p.seat].map((t) => (
                    <Tile
                      key={t}
                      tile={t}
                      back={!all && p.seat !== seat}
                      small
                    />
                  ))}
                  <Melds melds={state.melds[p.seat]} owner={p.seat} />
                </div>
                <div className="replay-river">
                  {state.discards[p.seat].map((t, i) => (
                    <Tile key={i} tile={t} small />
                  ))}
                </div>
              </section>
            ))}
          </div>
          {all && (
            <details>
              <summary>本局牌山</summary>
              <div className="wall-tiles">
                {deals[hand]?.data.shuffled.map((t: number) => (
                  <Tile key={t} tile={t} small />
                ))}
              </div>
            </details>
          )}
          <div className="replay-timeline">
            <button
              className="secondary"
              onClick={() => {
                setPlay(false);
                setStep(0);
              }}
            >
              局首
            </button>
            <button
              className="secondary"
              disabled={step === 0}
              onClick={() => {
                setPlay(false);
                setStep((s) => Math.max(0, s - 1));
              }}
            >
              上一步
            </button>
            <button
              className="primary"
              disabled={events.length <= 1}
              onClick={() => {
                if (!play && step === events.length - 1) setStep(0);
                setPlay(!play);
              }}
            >
              {play ? "暂停" : step === events.length - 1 ? "重新播放" : "播放"}
            </button>
            <button
              className="secondary"
              disabled={step >= events.length - 1}
              onClick={() => {
                setPlay(false);
                setStep((s) => Math.min(events.length - 1, s + 1));
              }}
            >
              下一步
            </button>
            <span>
              {step + 1} / {events.length}
            </span>
          </div>
          <input
            className="timeline-range"
            aria-label="回放进度"
            type="range"
            min="0"
            max={Math.max(0, events.length - 1)}
            value={step}
            onChange={(e) => {
              setPlay(false);
              setStep(Number(e.target.value));
            }}
          />
          <p className="replay-event">
            {current ? eventLabel(current, data) : ""}
          </p>
          <details className="key-events" open>
            <summary>本局要点（{keyEvents.length}）</summary>
            <div>
              {keyEvents.map(({ e, index }) => (
                <button
                  className={index === step ? "active" : ""}
                  key={index}
                  onClick={() => {
                    setPlay(false);
                    setStep(index);
                  }}
                >
                  第 {index + 1} 手：{eventLabel(e, data)}
                </button>
              ))}
            </div>
          </details>
        </>
      )}
    </main>
  );
}
function rebuild(events: any[]) {
  const tiles: number[][] = [[], [], [], []],
    discards: number[][] = [[], [], [], []],
    melds: any[][] = [[], [], [], []];
  let points = [25000, 25000, 25000, 25000];
  for (const e of events) {
    const d = e.data;
    if (e.type === "DEAL") {
      if (d.points) points = [...d.points];
      const wall = [...d.shuffled];
      for (let n = 0; n < 13; n++)
        for (let j = 0; j < 4; j++)
          tiles[(d.dealer + j) % 4].push(wall.shift());
    } else if (e.type === "RIICHI_ESTABLISHED") points[d.seat] -= 1000;
    else if (e.type === "HAND_SETTLED") points = [...d.pointsAfter];
    else if (e.type === "DRAW") tiles[d.seat].push(d.tile);
    else if (e.type === "DISCARD") {
      tiles[d.seat] = tiles[d.seat].filter((t) => t !== d.tile);
      discards[d.seat].push(d.tile);
    } else if (e.type === "CALL_RESOLVED") {
      tiles[d.seat] = tiles[d.seat].filter((t) => !d.meld.tiles.includes(t));
      discards[d.meld.sourceSeat] = discards[d.meld.sourceSeat].filter(
        (t) => t !== d.meld.calledTile,
      );
      melds[d.seat].push(d.meld);
    } else if (e.type === "KAN_PROPOSED") {
      /* Ownership moves only after KAN_COMMITTED. */
    } else if (e.type === "KAN_COMMITTED") {
      if (d.meld) {
        tiles[d.seat] = tiles[d.seat].filter((t) => !d.meld.tiles.includes(t));
        const i = melds[d.seat].findIndex((m) => m.meldId === d.meld.meldId);
        if (i < 0) melds[d.seat].push(d.meld);
        else melds[d.seat][i] = d.meld;
      }
    }
  }
  for (const t of tiles) t.sort((a, b) => a - b);
  return { tiles, discards, melds, points };
}
function eventLabel(e: any, data: ReplayData) {
  const p =
    e.data?.seat === undefined
      ? ""
      : data.players[e.data.seat]?.displayName + " ";
  return (
    (
      {
        DEAL: "配牌",
        DRAW: p + "摸牌",
        DISCARD:
          p +
          "打出 " +
          (e.data.tile === undefined ? "" : tileName(e.data.tile)),
        RIICHI_DECLARED: p + "宣告立直",
        RIICHI_ESTABLISHED: p + "立直成立",
        CALL_RESOLVED: p + actionNames[e.data?.meld?.type],
        KAN_PROPOSED: p + "宣告杠",
        KAN_COMMITTED: p + "杠成立",
        DORA_REVEALED: "翻开新宝牌",
        HAND_SETTLED:
          (e.data?.wins
            ?.map(
              (w: any) =>
                data.players[w.winnerSeat]?.displayName +
                (w.sourceSeat !== null
                  ? ` ← ${data.players[w.sourceSeat]?.displayName}`
                  : ""),
            )
            .join("、") ?? "") +
          " " +
          (resultNames[e.data?.reason] ?? "本局终了"),
        MATCH_FINISHED: "一场终了",
        RESPONSE_RECORDED: p + "应答",
        CONTROL_CHANGED: p + "切换托管",
        RECOVERED: "牌桌恢复",
      } as Record<string, string>
    )[e.type] ?? e.type
  );
}

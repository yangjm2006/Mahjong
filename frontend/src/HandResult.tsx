import { useState } from "react";
import type { Meld, Result, Seat, Win } from "../../shared/types";
import { yakuName } from "../../shared/yaku-catalog";
import { HandPoints } from "./HandPoints";
import { Melds } from "./Melds";
import { Tile } from "./Tile";

const limits: Record<string, string> = {
  MANGAN: "满贯",
  HANEMAN: "跳满",
  BAIMAN: "倍满",
  SANBAIMAN: "三倍满",
  KAZOE_YAKUMAN: "累计役满",
};
const fuLabels: Record<string, string> = {
  FIXED_CHIITOITSU: "七对子",
  FIXED_PINFU_TSUMO: "平和自摸",
  BASE: "副底",
  CLOSED_RON: "门前荣和",
  TSUMO: "自摸",
  PAIR: "役牌雀头",
  MELD: "刻子或杠子",
  WAIT: "听牌形",
  OPEN_MINIMUM: "副露最低符",
  ROUNDING: "进位",
};
const transferLabels: Record<string, string> = {
  HAND_VALUE: "和牌",
  HONBA: "本场",
  NOTEN: "未听罚符",
  KYOTAKU_AWARD: "供托",
  FINAL_KYOTAKU: "终局供托",
  RIICHI_DEPOSIT: "立直棒",
};

function Score({ win }: { win: Win }) {
  if (win.yakumanMultiplier)
    return <div className="score-summary">{win.yakumanMultiplier} 倍役满</div>;
  return (
    <>
      <div className="score-summary">
        {win.fu !== null && (
          <span>
            {win.han} 番 {win.fu} 符
          </span>
        )}
        {limits[win.limit] && <strong>{limits[win.limit]}</strong>}
        {win.method !== "NAGASHI_MANGAN" && (
          <small>
            <span>宝牌 {win.dora.omote}</span>
            <span>赤 {win.dora.aka}</span>
            <span>里 {win.dora.ura}</span>
          </small>
        )}
      </div>
      {!!win.fuDetails?.length && (
        <details className="fu-details">
          <summary>符数明细</summary>
          <p>
            {win.fuDetails
              .map((f) => `${fuLabels[f.code] ?? f.code} ${f.value}`)
              .join(" ＋ ")}{" "}
            ＝ {win.fu} 符
          </p>
        </details>
      )}
    </>
  );
}

export function HandResult({
  result: r,
  players,
  seats,
  viewer,
  indicators,
}: {
  result: Result;
  players: { seat: Seat; displayName: string }[];
  seats: { melds: Meld[] }[];
  viewer: Seat;
  indicators: number[];
}) {
  const [details, setDetails] = useState(false);
  const delta = r.handDelta ?? r.delta;
  // Deposits collected before the settlement are absent from its transfer ledger.
  const deposits = players.filter(
    (p) => r.delta[p.seat] - delta[p.seat] === 1000,
  );
  const name = (s: Seat | "KYOTAKU") =>
    s === "KYOTAKU" ? "供托" : players[s].displayName;
  return (
    <>
      {r.wins.map((w) => {
        const revealed = r.revealedHands.find((h) => h.seat === w.winnerSeat);
        return (
          <div className="win-detail" key={w.winnerSeat}>
            <h3>
              {name(w.winnerSeat)}
              <small>
                {w.method === "TSUMO"
                  ? "自摸"
                  : w.method === "RON"
                    ? `荣和，${name(w.sourceSeat!)} 放铳`
                    : "流局满贯"}
              </small>
            </h3>
            <div className="result-hand">
              <div className="reveal-tiles">
                {revealed?.concealedTiles
                  .slice()
                  .sort((a, b) => a - b)
                  .map((t) => (
                    <Tile key={t} tile={t} small />
                  ))}
                {w.winningTile !== null && (
                  <Tile tile={w.winningTile} mark small />
                )}
              </div>
              {!!seats[w.winnerSeat].melds.length && (
                <Melds melds={seats[w.winnerSeat].melds} owner={w.winnerSeat} />
              )}
            </div>
            <div className="yaku-list">
              {w.yaku.map((y, i) => (
                <span key={i}>
                  {yakuName(y)}
                  <b>
                    {y.yakumanMultiplier
                      ? `${y.yakumanMultiplier} 倍役满`
                      : `${y.han} 番`}
                  </b>
                </span>
              ))}
            </div>
            <Score win={w} />
          </div>
        );
      })}
      {!!r.wins.length && (
        <div className="result-dora">
          <span>
            宝牌指示{" "}
            {indicators.map((t) => (
              <Tile key={t} tile={t} small />
            ))}
          </span>
          {r.revealedUraIndicators.length > 0 && (
            <span>
              里宝指示{" "}
              {r.revealedUraIndicators.map((t) => (
                <Tile key={t} tile={t} small />
              ))}
            </span>
          )}
        </div>
      )}
      {r.tenpaiSeats && (
        <p>
          {r.tenpaiSeats.length
            ? r.tenpaiSeats.map(name).join("、") + " 听牌"
            : "四家皆未听牌"}
        </p>
      )}
      <HandPoints
        players={players}
        viewer={viewer}
        delta={delta}
        points={r.pointsAfter}
      />
      {(r.transfers.length > 0 || deposits.length > 0) && (
        <button
          className="text-button"
          aria-expanded={details}
          onClick={() => setDetails(!details)}
        >
          {details ? "收起" : "展开"}点数往来 {details ? "−" : "＋"}
        </button>
      )}
      {details && (
        <div className="ledger">
          {deposits.map((p) => (
            <p key={p.seat}>
              <span>{p.displayName} → 供托</span>
              <b>1,000</b>
              <small>立直棒</small>
            </p>
          ))}
          {r.transfers.map((t) => (
            <p key={t.transferId}>
              <span>
                {name(t.from)} → {name(t.to)}
              </span>
              <b>{t.amount.toLocaleString()}</b>
              <small>{transferLabels[t.reason] ?? t.reason}</small>
            </p>
          ))}
        </div>
      )}
    </>
  );
}

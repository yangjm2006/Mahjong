import { TitledName } from "./TitleBadge";
import type { GameEvent, ReplayPlayer } from "../../shared/replay";
import { SEATS, WINDS, tileName, type Seat } from "../../shared/types";
import { relativeSeat } from "../../shared/game-feedback";
import { Avatar } from "./Avatar";
import { Melds } from "./Melds";
import { windName } from "./PlayerPlate";
import type { replayState } from "./replay-state";
import { Tile } from "./Tile";

export function ReplayBoard({
  players,
  viewer,
  state,
  reveal,
  event,
  dealer,
}: {
  players: ReplayPlayer[];
  viewer: Seat;
  state: ReturnType<typeof replayState>;
  reveal: boolean;
  event: GameEvent;
  dealer: Seat;
}) {
  const actor = "seat" in event.data ? event.data.seat : null;
  return (
    <section className="replay-board" aria-label="回放牌桌">
      <div className="replay-round">
        <span>
          余 <b>{state.live}</b> 张
        </span>
        <span>
          供托 <b>{state.kyotaku.toLocaleString()}</b>
        </span>
        <span>
          宝牌指示{" "}
          {state.indicators.map((t) => (
            <Tile tile={t} key={t} small />
          ))}
        </span>
      </div>
      {SEATS.map((relative) => {
        const seat = ((viewer + relative) % 4) as Seat;
        const p = players[seat],
          hand = state.seats[seat];
        const visible = reveal || seat === viewer;
        const active =
          actor === seat ||
          state.result?.wins.some((w) => w.winnerSeat === seat);
        return (
          <section
            key={seat}
            data-seat={seat}
            className={active ? "active" : undefined}
          >
            <h3>
              <Avatar id={p.avatarId} bot={p.botLevel} />
              <span className="wind-badge">
                {windName(WINDS[relativeSeat(seat, dealer)])}
              </span>
              <span className="replay-name" title={p.displayName}>
                <TitledName player={p} />
              </span>
              <small>{["视角", "下家", "对家", "上家"][relative]}</small>
              {hand.riichi !== "NONE" && (
                <b className="riichi-label">
                  {hand.riichi === "DECLARED" ? "宣言" : "立直"}
                </b>
              )}
              <strong>{state.points[seat].toLocaleString()} 点</strong>
            </h3>
            <div className="replay-hand">
              {hand.tiles.map((t) => (
                <Tile key={t} tile={t} back={!visible} small />
              ))}
              {hand.drawn !== null && (
                <Tile tile={hand.drawn} back={!visible} mark={visible} small />
              )}
              {!!hand.melds.length && <Melds melds={hand.melds} owner={seat} />}
            </div>
            <div className="replay-river" aria-label={p.displayName + "的牌河"}>
              {hand.discards.map((d) => (
                <span
                  key={d.discardId}
                  className={`${d.tsumogiri ? "tsumogiri" : ""} ${d.riichiDeclaration ? "riichi-tile" : ""}`}
                  aria-current={
                    event.type === "DISCARD" &&
                    d.discardId === event.data.discardId
                      ? "step"
                      : undefined
                  }
                  title={`${d.riichiDeclaration ? "立直 · " : ""}${d.tsumogiri ? "摸切" : "手切"} ${tileName(d.tile)}`}
                >
                  <Tile tile={d.tile} small />
                </span>
              ))}
            </div>
          </section>
        );
      })}
    </section>
  );
}

export function ReplayWall({ shuffled }: { shuffled: number[] }) {
  return (
    <details className="replay-wall">
      <summary>本局牌山</summary>
      {[
        { label: "配牌顺序", tiles: shuffled.slice(0, 52) },
        { label: "摸牌区", tiles: shuffled.slice(52, 122) },
        { label: "王牌", tiles: shuffled.slice(122) },
      ].map(({ label, tiles }) => (
        <div key={label}>
          <h3>
            {label} · {tiles.length} 张
          </h3>
          <div className="wall-tiles">
            {tiles.map((t) => (
              <Tile tile={t} key={t} small />
            ))}
          </div>
        </div>
      ))}
    </details>
  );
}

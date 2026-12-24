import { ProfileAvatar } from "./ProfileAvatar";
import { TitledName } from "./TitleBadge";
import {
  AUTOPILOT_BOT_LEVEL,
  botLevelLabel,
  type MatchView,
  type Seat,
} from "../../shared/types";
import { Avatar } from "./Avatar";
import { TailBadge } from "./rating-view";

export const windName = (w: string) =>
  ({ EAST: "东", SOUTH: "南", WEST: "西", NORTH: "北" })[w] ?? w;

/** Human seats use the common autopilot level. */
export const seatBotLevel = (v: MatchView, s: Seat) =>
  botLevelLabel(
    v.players[s].participantKind === "BOT"
      ? v.players[s].botLevel
      : AUTOPILOT_BOT_LEVEL,
  );

/** One-line connection/control status shown under a player's name. */
export function seatStatus(v: MatchView, s: Seat) {
  const p = v.players[s],
    level = seatBotLevel(v, s);
  if (p.participantKind === "BOT")
    return (
      <>
        {level}
        <span className="bot-suffix">假想妖</span>
      </>
    );
  if (!p.connected) return `离线 · ${level}托管`;
  return p.effectiveControl === "AI" ? `${level}托管中` : "在线";
}

/** Compact seat plate for the 3D table's HUD. */
export function PlayerPlate({
  view: v,
  seat: s,
  className = "",
}: {
  view: MatchView;
  seat: Seat;
  className?: string;
}) {
  const p = v.players[s],
    h = v.hand.seats[s],
    self = s === v.viewerSeat;
  const turn = v.hand.activeSeat === s && v.hand.phase === "SELF_ACTION";
  return (
    <div
      className={`player-plate ${turn ? "turn" : ""} ${className}`}
      data-seat={s}
    >
      {!self && p.participantKind === "HUMAN" ? (
        <ProfileAvatar player={p} target={{ matchId: v.matchId, seat: s }} />
      ) : (
        <Avatar id={p.avatarId} bot={p.botLevel} />
      )}
      <span className="wind-badge">{windName(h.seatWind)}</span>
      <span className="player-plate-name" title={p.displayName}>
        <TitledName player={p} />
        {p.participantKind === "HUMAN" && !p.titleId && (
          <TailBadge rating={p.rating} />
        )}
        <small>
          {self
            ? v.self.desiredControl === "AI"
              ? `你 · ${seatBotLevel(v, s)}托管`
              : "你"
            : seatStatus(v, s)}
          {p.titleId && <TailBadge rating={p.rating} />}
        </small>
      </span>
      <strong>{p.points.toLocaleString()}</strong>
      {h.riichi !== "NONE" && <b className="riichi-label">立直</b>}
    </div>
  );
}

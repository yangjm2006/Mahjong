import { ProfileAvatar } from "./ProfileAvatar";
import { TitledName } from "./TitleBadge";
import {
  botLevelLabel,
  type HistoryMember,
  type Seat,
} from "../../shared/types";
import { Avatar } from "./Avatar";
import { RatingDeltaCell } from "./rating-view";
import { signedPoints } from "./match-labels";

type Row = Pick<
  HistoryMember,
  | "seat"
  | "rank"
  | "displayName"
  | "titleId"
  | "avatarId"
  | "botLevel"
  | "points"
  | "netPoints"
  | "rating"
>;

/** The same frozen scores, ranks and rating deltas in the result and the history. */
export function Standings({
  members,
  viewer,
  matchId,
}: {
  members: Row[];
  viewer?: Seat;
  matchId?: string;
}) {
  return (
    <div className="rankings" role="list" aria-label="全场成绩">
      {[...members]
        .sort((a, b) => (a.rank ?? 9) - (b.rank ?? 9))
        .map((p) => (
          <div
            key={p.seat}
            role="listitem"
            className={p.seat === viewer ? "is-self" : ""}
          >
            <span
              className="rank"
              aria-label={p.rank ? `第 ${p.rank} 位` : "未排名"}
            >
              {p.rank === null ? "—" : "0" + p.rank}
            </span>
            {matchId && viewer != null && p.seat !== viewer && !p.botLevel ? (
              <ProfileAvatar player={p} target={{ matchId, seat: p.seat }} />
            ) : (
              <Avatar id={p.avatarId} bot={p.botLevel} />
            )}
            <span className="rank-name" title={p.displayName}>
              {p.seat === viewer && <em>你</em>}
              <TitledName player={p} />
            </span>
            <strong>{p.points.toLocaleString()}</strong>
            <small
              className={
                p.netPoints > 0 ? "positive" : p.netPoints < 0 ? "negative" : ""
              }
            >
              {p.rank === null ? "中止时" : signedPoints(p.netPoints)}
            </small>
            {p.rating ? (
              <RatingDeltaCell change={p.rating} />
            ) : (
              p.botLevel && (
                <span className="rating-cell">
                  {botLevelLabel(p.botLevel)}假想妖
                </span>
              )
            )}
          </div>
        ))}
    </div>
  );
}

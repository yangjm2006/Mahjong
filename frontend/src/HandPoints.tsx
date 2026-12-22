import type { Quad, Seat } from "../../shared/types";
import { signedPoints } from "./match-labels";

export function HandPoints({
  players,
  delta,
  points,
  viewer,
}: {
  players: { seat: Seat; displayName: string }[];
  delta: Quad<number>;
  points: Quad<number>;
  viewer?: Seat;
}) {
  return (
    <div className="result-points" role="group" aria-label="本局得失与局末点数">
      {players.map(({ seat, displayName }) => (
        <div key={seat} className={seat === viewer ? "my-points" : undefined}>
          <small title={displayName}>
            {seat === viewer && <em>你</em>}
            {displayName}
          </small>
          <b
            className={
              delta[seat] > 0 ? "positive" : delta[seat] < 0 ? "negative" : ""
            }
          >
            {signedPoints(delta[seat])}
          </b>
          <span>{points[seat].toLocaleString()}</span>
        </div>
      ))}
    </div>
  );
}

import React from "react";
import type { Meld, Seat } from "../../shared/types";
import { meldDisplay } from "../../shared/game-feedback";
import { Tile } from "./Tile";
import { actionNames } from "./match-labels";

export function Melds({ melds, owner }: { melds: Meld[]; owner: Seat }) {
  return (
    <div className="melds">
      {melds.map((m) => (
        <div
          key={m.meldId}
          role="group"
          aria-label={actionNames[m.type]}
          title={actionNames[m.type]}
        >
          {meldDisplay(m, owner)
            .filter((t) => !t.stacked)
            .map((t) =>
              t.sideways ? (
                <span key={t.tile} className="meld-stack">
                  {m.type === "KAKAN" && m.addedTile != null && (
                    <span className="called-tile">
                      <Tile tile={m.addedTile} small />
                    </span>
                  )}
                  <span className="called-tile">
                    <Tile tile={t.tile} small />
                  </span>
                </span>
              ) : (
                <Tile key={t.tile} tile={t.tile} back={t.back} small />
              ),
            )}
        </div>
      ))}
    </div>
  );
}

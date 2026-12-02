import {
  kind,
  type MatchView,
  type Meld,
  type Option,
  type Seat,
} from "./types.ts";
export const relativeSeat = (seat: number, viewer: number) =>
  (seat - viewer + 4) % 4;

export interface TileSource {
  seat: Seat;
  tile: number;
  displayName: string;
  relation: string;
  source: "DISCARD" | "KAN";
  discardId: string | null;
}
export function sourceFor(
  view: MatchView,
  seat: Seat,
  tile: number,
  source: "DISCARD" | "KAN",
  discardId: string | null,
): TileSource {
  return {
    seat,
    tile,
    displayName: view.players[seat].displayName,
    relation: ["你", "下家", "对家", "上家"][
      relativeSeat(seat, view.viewerSeat)
    ],
    source,
    discardId,
  };
}
/** Match the current response window, never reuse an unrelated old discard. */
export function responseTarget(view: MatchView): TileSource | null {
  const w = view.hand.window;
  if (w?.kind === "CALL_RESPONSE") {
    const d = view.hand.seats[w.actorSeat].discards.find(
      (d) => d.discardId === w.sourceDiscardId,
    );
    return d
      ? sourceFor(view, w.actorSeat, d.tile, "DISCARD", d.discardId)
      : null;
  }
  if (w?.kind === "KAN_RESPONSE" && view.hand.pendingKan) {
    const k = view.hand.pendingKan;
    return sourceFor(view, k.seat, k.robbableTile, "KAN", null);
  }
  return null;
}
export function callTiles(option: Option, targetTile: number): number[] {
  return [...(option.consumedTiles ?? []), targetTile].sort(
    (a, b) => kind(a) - kind(b) || a - b,
  );
}

/** Display order of a meld's tiles, left → right, with the sideways ones marked. */
export function meldDisplay(meld: Meld, owner: Seat) {
  const relation =
    meld.sourceSeat === null ? null : relativeSeat(meld.sourceSeat, owner);
  if (meld.type === "ANKAN")
    return meld.tiles.map((tile, i) => ({
      tile,
      sideways: false,
      stacked: false,
      back: i === 0 || i === 3,
    }));
  const called = meld.calledTile ?? null;
  const added =
    meld.type === "KAKAN" && called !== null ? (meld.addedTile ?? null) : null;
  const order = meld.tiles.filter((t) => t !== called && t !== added);
  // Kamicha (left, 3) → leftmost; toimen (2) → second; shimocha (1) → rightmost.
  const at = relation === 3 ? 0 : relation === 2 ? 1 : order.length;
  if (called !== null) order.splice(at, 0, called);
  const tiles = order.map((tile) => ({
    tile,
    sideways: tile === called,
    stacked: false,
    back: false,
  }));
  if (added !== null)
    tiles.splice(tiles.findIndex((t) => t.sideways) + 1, 0, {
      tile: added,
      sideways: true,
      stacked: true,
      back: false,
    });
  return tiles;
}

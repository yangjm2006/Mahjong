import {
  isRed,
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

/** Present equivalent physical copies once without merging red and plain fives.
 * The representative is always one of the exact server-issued options. */
export function distinctCalls(options: Option[]): Option[] {
  const seen = new Set<string>();
  return options.filter((o) => {
    if ((o.type !== "CHI" && o.type !== "PON") || !o.consumedTiles) return true;
    const faces = o.consumedTiles.map((t) => kind(t) * 2 + Number(isRed(t)));
    const key = o.type + faces.sort((a, b) => a - b).join(",");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Visible-copy counts include the selected discard and count called tiles once. */
export function discardPreview(view: MatchView, option: Option | undefined) {
  if (option?.tile === undefined || !option.waitKinds?.length) return null;
  const { self, hand, viewerSeat } = view;
  const visible = new Set([...self.concealedTiles, ...hand.doraIndicators]);
  if (self.drawnTile !== null) visible.add(self.drawnTile);
  for (const seat of hand.seats) {
    for (const d of seat.discards) visible.add(d.tile);
    for (const m of seat.melds) for (const t of m.tiles) visible.add(t);
  }
  const remaining = Array<number>(34).fill(4);
  for (const tile of visible) remaining[kind(tile)]--;
  const waits = option.waitKinds.map((k) => ({
    kind: k,
    unseen: remaining[k],
  }));
  const discarded = [
    ...hand.seats[viewerSeat].discards.map((d) => d.tile),
    option.tile,
  ];
  return {
    waits,
    total: waits.reduce((sum, w) => sum + w.unseen, 0),
    furiten:
      self.furiten.temporary ||
      self.furiten.afterRiichiPass ||
      discarded.some((t) => option.waitKinds!.includes(kind(t))),
  };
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

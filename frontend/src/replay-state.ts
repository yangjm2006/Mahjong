import type {
  GameEvent,
  ReplayData,
  ReplayPlayer,
} from "../../shared/replay.ts";
import {
  pointChanges,
  SEATS,
  STARTING_POINTS,
  tileName,
  type Discard,
  type Meld,
  type Quad,
  type ReplayPosition,
  type Result,
  type Seat,
} from "../../shared/types.ts";
import { actionNames, resultNames } from "./match-labels";

export interface ReplayHand {
  deal: Extract<GameEvent, { type: "DEAL" }>;
  steps: { event: GameEvent; index: number }[];
  highlights: number[];
}
const highlights = new Set<GameEvent["type"]>([
  "RIICHI_DECLARED",
  "RIICHI_ESTABLISHED",
  "CALL_RESOLVED",
  "KAN_PROPOSED",
  "KAN_COMMITTED",
  "DORA_REVEALED",
  "HAND_SETTLED",
  "MATCH_FINISHED",
]);

/** A bookmark uses the original match-wide index, even while seeking inside one hand. */
export function indexReplay(events: GameEvent[]): ReplayHand[] {
  const byId = new Map<string, ReplayHand>();
  events.forEach((event, index) => {
    if (event.type === "DEAL") {
      if (
        !Array.isArray(event.data.shuffled) ||
        event.data.shuffled.length !== 136
      )
        throw Error("这局的牌山记录不完整");
      byId.set(event.handId, { deal: event, steps: [], highlights: [] });
    }
    const hand = byId.get(event.handId);
    if (!hand) return;
    if (highlights.has(event.type)) hand.highlights.push(hand.steps.length);
    hand.steps.push({ event, index });
  });
  if (!byId.size) throw Error("这份牌谱缺少配牌记录");
  return [...byId.values()];
}

export function startingPosition(
  data: Pick<ReplayData, "viewerSeat">,
  hands: ReplayHand[],
  initialHandId?: string,
  saved?: ReplayPosition | null,
) {
  const own = data.viewerSeat ?? 0;
  const start = { hand: 0, step: 0, seat: own, notice: "" };
  if (!initialHandId && !saved) return start;
  const hand = hands.findIndex(
    (h) => h.deal.handId === (initialHandId ?? saved?.handId),
  );
  if (hand >= 0) {
    if (initialHandId) return { ...start, hand };
    if (saved && SEATS.includes(saved.viewerSeat)) {
      const step = hands[hand].steps.findIndex(
        (s) => s.index === saved.eventIndex,
      );
      if (step >= 0)
        return {
          hand,
          step,
          seat: saved.viewerSeat,
          notice: "已回到上次观看的位置",
        };
    }
  }
  return { ...start, notice: "原位置已失效，从第一局看起" };
}

export interface ReplaySeat {
  tiles: number[];
  drawn: number | null;
  melds: Meld[];
  discards: Discard[];
  riichi: "NONE" | "DECLARED" | "ESTABLISHED";
}
function consume(player: ReplaySeat, tiles: number[]) {
  if (player.drawn !== null) player.tiles.push(player.drawn);
  player.drawn = null;
  player.tiles = player.tiles.filter((t) => !tiles.includes(t));
}

/** Rebuild only the current hand, without mutating the stored events or simulating any actions. */
export function replayState(hand: ReplayHand, step: number) {
  const deal = hand.deal.data;
  const seats: ReplaySeat[] = SEATS.map(() => ({
    tiles: [],
    drawn: null,
    melds: [],
    discards: [],
    riichi: "NONE",
  }));
  for (let i = 0; i < 52; i++)
    seats[(deal.dealer + i) % 4].tiles.push(deal.shuffled[i]);
  const initialPoints =
    deal.points ?? (SEATS.map(() => STARTING_POINTS) as Quad<number>);
  const points = initialPoints.slice();
  const indicators = [deal.shuffled[122 + 4]];
  let kyotaku = deal.kyotaku ?? 0;
  let live = 70;
  let result: Result | null = null;
  for (let i = 1; i <= step; i++) {
    const { type, data: d } = hand.steps[i].event;
    switch (type) {
      case "DRAW":
        seats[d.seat].drawn = d.tile;
        if (d.source !== "RINSHAN") live--;
        break;
      case "DISCARD":
        consume(seats[d.seat], [d.tile]);
        seats[d.seat].discards.push(d);
        break;
      case "RIICHI_DECLARED":
        seats[d.seat].riichi = "DECLARED";
        break;
      case "RIICHI_ESTABLISHED":
        seats[d.seat].riichi = "ESTABLISHED";
        points[d.seat] -= 1000;
        kyotaku += 1000;
        break;
      case "CALL_RESOLVED":
      case "KAN_COMMITTED": {
        // A pon survives a robbed added kan. Only a committed kan shortens the live wall.
        if (type === "KAN_COMMITTED") live--;
        const { seat, meld } = d;
        if (!meld) break;
        const player = seats[seat];
        consume(player, meld.tiles);
        if (type === "CALL_RESOLVED" && meld.sourceSeat !== null) {
          const source = seats[meld.sourceSeat];
          source.discards = source.discards.filter((discard) =>
            meld.sourceDiscardId
              ? discard.discardId !== meld.sourceDiscardId
              : discard.tile !== meld.calledTile,
          );
        }
        const existing = player.melds.findIndex(
          (m) => m.meldId === meld.meldId,
        );
        if (existing === -1) player.melds.push(meld);
        else player.melds[existing] = meld;
        break;
      }
      case "DORA_REVEALED":
        indicators.push(d.tile);
        break;
      case "HAND_SETTLED":
        for (const s of SEATS) points[s] = d.pointsAfter[s];
        kyotaku = d.kyotakuAfter;
        result = {
          ...d,
          handDelta: d.handDelta ?? pointChanges(d.pointsAfter, initialPoints),
        };
        break;
    }
  }
  for (const s of seats) s.tiles.sort((a, b) => a - b);
  return { seats, points, indicators, kyotaku, live, result };
}

export function eventLabel(
  event: GameEvent,
  players: ReplayPlayer[],
  viewer: Seat,
  reveal: boolean,
) {
  const { type, data } = event;
  const label = (s: Seat) => players[s].displayName;
  const who = "seat" in data ? label(data.seat) + " " : "";
  switch (type) {
    case "DEAL":
      return "配牌";
    case "DRAW":
      return (
        who +
        (data.source === "RINSHAN" ? "岭上摸牌" : "摸牌") +
        (reveal || data.seat === viewer ? " " + tileName(data.tile) : "")
      );
    case "DISCARD":
      return who + (data.tsumogiri ? "摸切 " : "打出 ") + tileName(data.tile);
    case "RIICHI_DECLARED":
      return who + "宣告立直";
    case "RIICHI_ESTABLISHED":
      return who + "立直成立";
    case "CALL_RESOLVED":
      return (
        who +
        actionNames[data.meld.type] +
        (data.meld.calledTile == null
          ? ""
          : " " + tileName(data.meld.calledTile))
      );
    case "KAN_PROPOSED":
      return who + "宣告" + actionNames[data.type];
    case "KAN_COMMITTED":
      return who + "杠成立";
    case "DORA_REVEALED":
      return "翻开宝牌指示 " + tileName(data.tile);
    case "HAND_SETTLED": {
      const winners = data.wins
        .map(
          (w) =>
            label(w.winnerSeat) +
            (w.sourceSeat === null ? "" : ` ← ${label(w.sourceSeat)}`),
        )
        .join("、");
      return [resultNames[data.reason] ?? "本局终了", winners]
        .filter(Boolean)
        .join(" · ");
    }
    case "MATCH_FINISHED":
      return "全场终了";
    case "RESPONSE_RECORDED":
      return who + "应答";
    case "CONTROL_CHANGED":
      return who + (data.mode === "AI" ? "开启托管" : "收回托管");
    case "RECOVERED":
      return "牌桌恢复";
    default:
      return "对局记录";
  }
}

import type {
  Discard,
  MatchFormat,
  MatchResult,
  Member,
  Meld,
  Option,
  PendingKan,
  Quad,
  Result,
  Seat,
} from "./types.ts";

/** Payloads of recorded game events. Legacy exports may omit initial scores. */
export interface GameEventData {
  DEAL: {
    shuffled: number[];
    dealer: Seat;
    round: number;
    roundNumber: number;
    honba: number;
    kyotaku?: number;
    points?: Quad<number>;
  };
  DRAW: { seat: Seat; tile: number; source: string };
  DISCARD: Discard & { seat: Seat };
  RIICHI_DECLARED: { seat: Seat };
  RIICHI_ESTABLISHED: { seat: Seat };
  RESPONSE_RECORDED: { seat: Seat; option?: Option; requestId?: string };
  CALL_RESOLVED: { seat: Seat; meld: Meld };
  KAN_PROPOSED: PendingKan;
  KAN_COMMITTED: { seat: Seat; meld?: Meld };
  DORA_REVEALED: { tile: number };
  HAND_SETTLED: Result;
  MATCH_FINISHED: MatchResult;
  MATCH_ABORTED: { reason: string };
  CONTROL_CHANGED: { seat: Seat; mode: "HUMAN" | "AI"; reason?: string };
  RECOVERED: { serverEpoch: number };
}
export type GameEvent = {
  [K in keyof GameEventData]: {
    eventId: string;
    type: K;
    handId: string;
    at: number;
    data: GameEventData[K];
  };
}[keyof GameEventData];

export type ReplayPlayer = Pick<
  Member,
  "displayName" | "avatarId" | "titleId" | "botLevel" | "participantKind"
> & { seat: Seat };
export interface ReplayData {
  format?: MatchFormat;
  replayVersion?: string;
  viewerSeat?: Seat;
  matchId: string;
  players: ReplayPlayer[];
  events: GameEvent[];
  result: MatchResult;
}

import type { HonorId } from "./honors.ts";
import type { MatchFormat, MatchMode, MatchStats } from "./types.ts";

/** Only use a known friend or a seat in the viewer's table. Never look up by nickname. */
export type ProfileTarget =
  | { uid: number }
  | { roomId: string; memberId: string }
  | { matchId: string; seat: number };

/** A separate, read-only projection. No private progress, match keys or other participants. */
export interface PlayerProfile {
  displayName: string;
  avatarId: string;
  uid?: number;
  rating: number;
  titleId?: HonorId;
  earned: HonorId[];
  stats: Pick<
    MatchStats,
    | "count"
    | "firstPlaceRate"
    | "averageRank"
    | "averageNetPoints"
    | "distribution"
  >;
  recent: {
    format: MatchFormat;
    mode: MatchMode;
    rank: number;
    netPoints: number;
  }[];
}

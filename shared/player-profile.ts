import type { HonorId } from "./honors.ts";
import type { MatchFormat, MatchMode, MatchStats } from "./types.ts";

/** A friend's UID, a viewer-bound leaderboard entry, or a seat at the viewer's table. */
export type ProfileTarget =
  { uid: number } | RankProfileTarget | TableProfileTarget;
export type RankProfileTarget = { rankKey: string };
export type TableProfileTarget =
  { roomId: string; memberId: string } | { matchId: string; seat: number };

/** Only the viewer's own relationship is disclosed. Table seats never reveal a UID. */
export type ProfileContact =
  | { relationship: "NONE" | "OUTGOING" }
  | { relationship: "INCOMING"; requestId: string; version: number }
  | { relationship: "FRIEND"; chatId?: string };

/** A separate, read-only projection. No private progress, match keys or other participants. */
export interface PlayerProfile {
  displayName: string;
  avatarId: string;
  uid?: number;
  contact?: ProfileContact;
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

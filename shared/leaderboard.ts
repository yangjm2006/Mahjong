import type { HonorId } from "./honors.ts";

export const LEADERBOARD_PAGE_SIZE = 20;
export const LEADERBOARD_SCOPES = ["global", "friends"] as const;
export type LeaderboardScope = (typeof LEADERBOARD_SCOPES)[number];

export interface LeaderboardEntry {
  rankKey: string;
  rank: number;
  displayName: string;
  avatarId: string;
  titleId?: HonorId;
  rating: number;
  matches: number;
  mine: boolean;
}

export interface LeaderboardPage {
  scope: LeaderboardScope;
  page: number;
  total: number;
  visible: number;
  me?: { rank: number; rating: number; page: number };
  items: LeaderboardEntry[];
}

import { randomBytes } from "node:crypto";
import type { HonorId } from "../../../shared/honors.ts";
import {
  LEADERBOARD_PAGE_SIZE as size,
  type LeaderboardPage,
  type LeaderboardScope,
} from "../../../shared/leaderboard.ts";
import { INITIAL_RATING } from "../../../shared/rating.ts";
import type { Sql } from "../sql.ts";
import { seal, unseal } from "../auth/crypto.ts";
import { AuthError } from "../auth/types.ts";

// A list must not double as a directory of UIDs. Keep links valid across
// changes in position, but only for this viewer and this server lifetime.
const key = randomBytes(32).toString("base64");
export function leaderboardUid(viewer: string, rankKey: string) {
  try {
    return unseal<number>(key, rankKey, viewer);
  } catch {
    throw new AuthError("PROFILE_UNAVAILABLE", "请刷新排行榜后再试", 403);
  }
}

const friendsOnly = `WHERE (p.user_id=? OR p.user_id IN (
  SELECT low_id FROM friendships WHERE high_id=?
  UNION ALL SELECT high_id FROM friendships WHERE low_id=?
))`;

export async function readLeaderboard(
  tx: Sql,
  viewer: string,
  scope: LeaderboardScope,
  page: number,
  titleOf?: (id: string) => HonorId | undefined,
): Promise<LeaderboardPage> {
  const friends = scope === "friends";
  const offset = (page - 1) * size;
  // Only accounts have social profiles. Rank within the scope before hiding
  // blocked players so blocking a leader can never improve one's global rank.
  // UID breaks ties for pagination only. The viewer may be outside the page.
  const rows = await tx.rows<{
    user_id: string;
    uid: number;
    avatar_id: string;
    display_name: string;
    rating: number;
    matches: number;
    place: number | string;
    row_num: number | string;
    total: number | string;
    visible: number | string;
  }>(
    `WITH scores AS (
       SELECT p.user_id,p.uid,COALESCE(r.rating,?) AS rating,COALESCE(r.matches,0) AS matches
       FROM social_profiles p LEFT JOIN player_ratings r ON r.user_id=p.user_id
       ${friends ? friendsOnly : ""}
     ), placed AS (
       SELECT scores.*,RANK() OVER (ORDER BY rating DESC) AS place,COUNT(*) OVER () AS total
       FROM scores
     ), ranked AS (
       SELECT p.*,ROW_NUMBER() OVER (ORDER BY rating DESC,uid) AS row_num,COUNT(*) OVER () AS visible
       FROM placed p WHERE NOT EXISTS (
         SELECT 1 FROM blocks b WHERE (b.blocker_id=? AND b.blocked_id=p.user_id)
           OR (b.blocker_id=p.user_id AND b.blocked_id=?)
       )
     )
     SELECT r.*,u.display_name,p.avatar_id FROM ranked r
       JOIN auth_users u ON u.user_id=r.user_id
       JOIN social_profiles p ON p.user_id=r.user_id
     WHERE r.user_id=? OR r.row_num BETWEEN ? AND ? OR (r.visible<=? AND r.row_num<=?)
     ORDER BY r.row_num`,
    [
      INITIAL_RATING,
      ...(friends ? [viewer, viewer, viewer] : []),
      viewer,
      viewer,
      viewer,
      offset + 1,
      offset + size,
      offset,
      size,
    ],
  );
  const total = Number(rows[0]?.total ?? 0);
  const visible = Number(rows[0]?.visible ?? 0);
  // A page might disappear after a friendship or visibility change.
  const current = offset >= visible ? 1 : page;
  const result: LeaderboardPage = {
    scope,
    page: current,
    total,
    visible,
    items: [],
  };
  for (const row of rows) {
    const rowPage = Math.ceil(Number(row.row_num) / size);
    const rank = Number(row.place);
    const mine = row.user_id === viewer;
    if (mine) result.me = { rank, rating: row.rating, page: rowPage };
    if (rowPage !== current) continue;
    result.items.push({
      rankKey: seal(key, Number(row.uid), viewer),
      rank,
      displayName: row.display_name,
      avatarId: row.avatar_id,
      titleId: titleOf?.(row.user_id),
      rating: row.rating,
      matches: row.matches,
      mine,
    });
  }
  return result;
}

import { z } from "zod";
import { AVATARS, UPLOADED_AVATAR_PATTERN, type AvatarId } from "./avatars.ts";
export { AVATARS, DEFAULT_AVATAR, type AvatarId } from "./avatars.ts";
export const presetAvatarSchema = z.enum(
  AVATARS.map((a) => a.id) as [AvatarId, ...AvatarId[]],
);
export const uploadedAvatarSchema = z.string().regex(UPLOADED_AVATAR_PATTERN);
export const avatarSchema = z.union([presetAvatarSchema, uploadedAvatarSchema]);
export const AVATAR_SIZE = 256;
export const AVATAR_MAX_UPLOAD_BYTES = 300 * 1024;
/** Source photos are only decoded and cropped in the browser, so phone originals are fine. */
export const AVATAR_MAX_SOURCE_BYTES = 30 * 1024 * 1024;
export const nicknameSchema = z
  .string()
  .max(256)
  .refine(
    (s) => !/[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(s),
    "名字不能含特殊字符",
  )
  .transform((s) => s.trim().normalize("NFC"))
  .refine(
    (s) =>
      [...s].length >= 1 &&
      [...s].length <= 16 &&
      !/[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(s),
    "名字需要 1 到 16 个字符，不能含换行等特殊字符",
  );
/** UIDs start at 100000 and only grow, so a UID is six or more digits. */
export const UID_PATTERN = /^[1-9]\d{5,14}$/;
export const uidSchema = z
  .union([z.number().int(), z.string().max(40)])
  .transform((v) => String(v).trim())
  .pipe(z.string().regex(UID_PATTERN))
  .transform(Number);
export const profileUpdateSchema = z
  .object({
    displayName: nicknameSchema,
    avatarId: avatarSchema,
    expectedProfileVersion: z.number().int().positive(),
  })
  .strict();
export const versionSchema = z
  .object({ expectedVersion: z.number().int().positive() })
  .strict();
export const friendInputSchema = z.object({ uid: uidSchema }).strict();
export const inviteInputSchema = z
  .object({
    recipientUid: uidSchema,
    roomId: z.string().min(1).max(128),
    lobbyGeneration: z.number().int().positive(),
    expectedRoomVersion: z.number().int().positive(),
  })
  .strict();
export const deviceRevokeSchema = z
  .object({
    sessionId: z.uuid(),
    currentPassword: z.string().max(256),
    flowId: z.uuid(),
  })
  .strict();
export const devicesRevokeSchema = deviceRevokeSchema.omit({ sessionId: true });
export const deviceClass = (ua: string) => ({
  browser: /Edg\//.test(ua)
    ? "EDGE"
    : /Firefox\//.test(ua)
      ? "FIREFOX"
      : /Chrome\/|CriOS\//.test(ua)
        ? "CHROME"
        : /Safari\//.test(ua)
          ? "SAFARI"
          : "UNKNOWN",
  os: /Android/.test(ua)
    ? "ANDROID"
    : /iPhone|iPad|iPod/.test(ua)
      ? "IOS"
      : /Windows/.test(ua)
        ? "WINDOWS"
        : /Macintosh|Mac OS X/.test(ua)
          ? "MACOS"
          : /Linux/.test(ua)
            ? "LINUX"
            : "UNKNOWN",
});
export type PresenceStatus = "WAITING" | "ONLINE" | "PLAYING" | "OFFLINE";
export interface SocialProfile {
  uid: number;
  displayName: string;
  avatarId: string;
  profileVersion: number;
  lastNicknameChangedAt: number | null;
  serverTime: number;
  avatars: typeof AVATARS;
}
export interface SocialPerson {
  uid: number;
  displayName: string;
  avatarId: string;
}
export type Relationship = "SELF" | "FRIEND" | "INCOMING" | "OUTGOING" | "NONE";
export interface FriendSuggestion extends SocialPerson {
  relationship: "NONE" | "INCOMING" | "OUTGOING";
  lastPlayedAt: number;
}
/**
 * Read a shared `?friend=` link or typed text. A UID comes back as `uid`;
 * a pre-v4.4 friend-code link comes back as `legacy` so the page can explain
 * that codes are retired instead of failing.
 */
export function readFriendInput(
  text: string,
): { uid: number } | { legacy: true } | null {
  let raw = text.trim();
  const fromLink = raw.match(/[?&]friend=([^&#\s]+)/);
  if (fromLink)
    try {
      raw = decodeURIComponent(fromLink[1]);
    } catch {
      return null;
    }
  raw = raw.replace(/\s/g, "");
  if (UID_PATTERN.test(raw)) return { uid: Number(raw) };
  if (/^[23456789A-Z]{4}-?[23456789A-Z]{4}-?[23456789A-Z]{4}$/i.test(raw))
    return { legacy: true };
  return null;
}
export const friendLink = (origin: string, uid: number) =>
  origin + "/?friend=" + uid;
export interface Friend extends SocialPerson {
  status: PresenceStatus;
}
export interface FriendRequest {
  requestId: string;
  sender: SocialPerson;
  recipient: SocialPerson;
  createdAt: number;
  expiresAt: number;
  version: number;
  state: string;
}
export interface RoomInvitation {
  invitationId: string;
  sender: SocialPerson;
  recipient: SocialPerson;
  format: "EAST_ONLY" | "HANCHAN";
  occupants: number;
  createdAt: number;
  expiresAt: number;
  version: number;
  state: string;
}
export interface SocialSnapshot {
  friends: Friend[];
  receivedRequests: FriendRequest[];
  sentRequests: FriendRequest[];
  receivedInvitations: RoomInvitation[];
  sentInvitations: RoomInvitation[];
  counts: { requests: number; invitations: number; total: number };
  revision: number;
  serverTime: number;
  presenceEpoch: string;
  presenceSeq: number;
}
export interface DeviceSession {
  sessionId: string;
  current: boolean;
  browser: string;
  os: string;
  createdAt: number | null;
  expiresAt: number;
  lastSeenAt: number | null;
}
export interface SocialCapabilities {
  profileEditing: boolean;
  sessionManagement: boolean;
  friends: boolean;
  friendInvitations: boolean;
  socialSchemaVersion: 1;
  limits: Record<string, number>;
}

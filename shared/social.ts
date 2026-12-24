import type { HonorId } from "./honors.ts";
import { z } from "zod";
import type { EmoteId } from "./emotes.ts";
import { AVATARS, UPLOADED_AVATAR_PATTERN, type AvatarId } from "./avatars.ts";
import { UID_PATTERN } from "./friend-link.ts";
import { nicknameInfo, NICKNAME_INPUT_LIMIT } from "./nickname.ts";
export { UID_PATTERN, readFriendInput, friendLink } from "./friend-link.ts";
export {
  AVATARS,
  DEFAULT_AVATAR,
  AVATAR_SIZE,
  AVATAR_MAX_SOURCE_BYTES,
  AVATAR_MAX_UPLOAD_BYTES,
  type AvatarId,
} from "./avatars.ts";
export const presetAvatarSchema = z.enum(
  AVATARS.map((a) => a.id) as [AvatarId, ...AvatarId[]],
);
export const uploadedAvatarSchema = z.string().regex(UPLOADED_AVATAR_PATTERN);
export const avatarSchema = z.union([presetAvatarSchema, uploadedAvatarSchema]);
export const nicknameSchema = z
  .string()
  .max(NICKNAME_INPUT_LIMIT)
  .transform((raw, ctx) => {
    const { error, value } = nicknameInfo(raw);
    if (error) ctx.addIssue({ code: "custom", message: error });
    return value;
  });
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
const profileKey = z.string().min(1).max(128);
export const profileTargetSchema = z.union([
  friendInputSchema,
  z.object({ rankKey: z.string().min(40).max(128) }).strict(),
  z.object({ roomId: profileKey, memberId: profileKey }).strict(),
  z
    .object({
      matchId: profileKey,
      seat: z.union([
        z.number().int().min(0).max(3),
        z
          .string()
          .regex(/^[0-3]$/)
          .transform(Number),
      ]),
    })
    .strict(),
]);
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
  titleId?: HonorId;
  uid: number;
  displayName: string;
  avatarId: string;
}
export type Relationship = "SELF" | "FRIEND" | "INCOMING" | "OUTGOING" | "NONE";
export interface FriendSuggestion extends SocialPerson {
  relationship: "NONE" | "INCOMING" | "OUTGOING";
  lastPlayedAt: number;
}
export interface Friend extends SocialPerson {
  status: PresenceStatus;
  chat?: ChatSummary;
}
export interface ChatSummary {
  id: string;
  lastSeq: number;
  readThrough: number;
  peerReadThrough: number;
  unread: number;
  last: { mine: boolean; preview: string; sentAt: number } | null;
}
export interface ChatMessage {
  seq: number;
  mine: boolean;
  text: string;
  emote?: EmoteId;
  sentAt: number;
}
export interface ChatPage {
  items: ChatMessage[];
  hasEarlier: boolean;
  hasLater: boolean;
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
  counts: {
    requests: number;
    invitations: number;
    messages: number;
    total: number;
  };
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
  friendChat: boolean;
  socialSchemaVersion: 1;
  limits: Record<string, number>;
}

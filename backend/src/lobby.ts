import { randomInt, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  BOT_POLICY_VERSION,
  type BotLevel,
  type Member,
  type Quad,
  type Room,
  type SeatTransfer,
} from "../../shared/types.ts";

export const transferSchema = z
  .object({
    roomId: z.string().min(1).max(128),
    lobbyGeneration: z.number().int().positive(),
    memberId: z.string().min(1).max(128),
  })
  .strict() satisfies z.ZodType<SeatTransfer>;

export function roomChanged(r: Room) {
  r.roomVersion++;
  r.roomViewSeq++;
}

export function botMember(slot: number, botLevel: BotLevel): Member {
  return {
    memberId: randomUUID(),
    userId: null,
    displayName: ["松风", "竹影", "白露", "秋山"][slot],
    participantKind: "BOT",
    ready: true,
    connected: true,
    botLevel,
    botPolicyVersion: BOT_POLICY_VERSION,
  };
}

/** Shuffle a copy so a rematch keeps the original lobby seats and join order. */
export function startingSeats(r: Room): Quad<Member> {
  const seats = r.slots.map((member) => {
    if (!member?.ready) throw Error("ROOM_NOT_READY");
    return member.participantKind === "BOT"
      ? { ...member, botPolicyVersion: BOT_POLICY_VERSION }
      : { ...member };
  }) as Quad<Member>;
  for (let i = seats.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [seats[i], seats[j]] = [seats[j], seats[i]];
  }
  return seats;
}

/** A new match, rematch or re-entry invalidates an outstanding confirmation. */
export function departureFor(
  room: Room | null,
  userId: string,
  consent: SeatTransfer,
): Room | null {
  if (
    !room ||
    room.status !== "WAITING" ||
    room.roomId !== consent.roomId ||
    room.lobbyGeneration !== consent.lobbyGeneration ||
    !room.slots.some(
      (m) => m?.userId === userId && m.memberId === consent.memberId,
    )
  )
    return null;
  const previous = structuredClone(room);
  removeMember(previous, userId);
  roomChanged(previous);
  return previous;
}
export function checkGeneration(r: Room, generation: unknown) {
  if (!Number.isSafeInteger(generation) || generation !== r.lobbyGeneration)
    throw Error("LOBBY_GENERATION_CONFLICT");
}
export function clearPreparation(r: Room) {
  for (const m of r.slots) if (m?.participantKind === "HUMAN") m.ready = false;
}
export function seatMember(
  r: Room,
  slot: number,
  member: Member,
  now = Date.now(),
) {
  r.slots[slot] = member;
  r.memberJoinOrder.push(member.memberId);
  if (r.isRematchLobby && !member.connected && member.userId)
    r.offlineSince[member.userId] = now;
  clearPreparation(r);
  roomChanged(r);
}
export function removeMember(r: Room, userId: string) {
  const slot = r.slots.findIndex((m) => m?.userId === userId);
  if (slot < 0) return;
  const id = r.slots[slot]!.memberId;
  r.slots[slot] = null;
  r.memberJoinOrder = r.memberJoinOrder.filter((x) => x !== id);
  delete r.offlineSince[userId];
  const humans = r.slots.filter((m) => m?.participantKind === "HUMAN");
  if (!humans.length) r.status = "CLOSED";
  else if (r.hostUserId === userId) {
    const first = r.memberJoinOrder.find((id) =>
      humans.some((m) => m!.memberId === id),
    );
    r.hostUserId =
      humans.find((m) => m!.memberId === first)?.userId ?? humans[0]!.userId!;
  }
  clearPreparation(r);
}
export function openRematch(r: Room, now = Date.now()) {
  if (r.status !== "FINISHED" || !r.matchId)
    throw Error("REMATCH_NOT_AVAILABLE");
  r.previousMatchIds.push(r.matchId);
  r.matchId = null;
  r.lobbyGeneration++;
  r.isRematchLobby = true;
  r.status = "WAITING";
  r.offlineSince = {};
  for (const m of r.slots)
    if (m?.participantKind === "HUMAN" && !m.connected)
      r.offlineSince[m.userId!] = now;
  clearPreparation(r);
}
export const REMATCH_GRACE_MS = 30_000;
export function expireOffline(
  r: Room,
  now = Date.now(),
  ttl = REMATCH_GRACE_MS,
) {
  if (r.status !== "WAITING" || !r.isRematchLobby) return false;
  let changed = false;
  for (const m of [...r.slots])
    if (
      m?.participantKind === "HUMAN" &&
      !m.connected &&
      r.offlineSince[m.userId!] !== undefined &&
      now - r.offlineSince[m.userId!] >= ttl
    ) {
      removeMember(r, m.userId!);
      changed = true;
    }
  return changed;
}

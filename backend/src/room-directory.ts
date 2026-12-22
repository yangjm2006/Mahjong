import type { Room } from "../../shared/types.ts";
import { REMATCH_GRACE_MS } from "./lobby.ts";

/**
 * Index committed room snapshots. A finished table is still addressable for
 * rematches, but no longer owns anyone's seat or participates in lobby scans.
 */
export class RoomDirectory {
  private readonly byId = new Map<string, Room>();
  private readonly byCode = new Map<string, Room>();
  private readonly byPlayer = new Map<string, Room>();
  private readonly publicWaiting = new Map<string, Room>();
  private readonly rematchExpiry = new Map<string, number>();

  constructor(rooms: Iterable<Room> = []) {
    for (const room of rooms) this.put(room);
  }

  get(id: string) {
    return this.byId.get(id);
  }
  invited(code: string) {
    return this.byCode.get(code);
  }
  current(userId: string) {
    return this.byPlayer.get(userId) ?? null;
  }
  listed() {
    return this.publicWaiting.values();
  }
  *expiredRematches(now: number) {
    for (const [roomId, deadline] of this.rematchExpiry)
      if (deadline <= now) yield roomId;
  }

  put(room: Room) {
    const { roomId, status, slots } = room;
    const previous = this.byId.get(roomId);
    if (previous) {
      if (previous.inviteCode !== room.inviteCode)
        this.byCode.delete(previous.inviteCode);
      for (const m of previous.slots) {
        // An older table may still name someone who joined another table.
        if (m?.userId && this.byPlayer.get(m.userId) === previous)
          this.byPlayer.delete(m.userId);
      }
    }

    this.byId.set(roomId, room);
    this.byCode.set(room.inviteCode, room);
    if (status === "WAITING" && room.visibility === "PUBLIC")
      this.publicWaiting.set(roomId, room);
    else this.publicWaiting.delete(roomId);

    let expiry = Infinity;
    if (status === "WAITING" || status === "PLAYING") {
      for (const m of slots) {
        if (!m?.userId) continue;
        this.byPlayer.set(m.userId, room);
        const since = room.offlineSince[m.userId];
        if (
          status === "WAITING" &&
          room.isRematchLobby &&
          !m.connected &&
          since !== undefined
        )
          expiry = Math.min(expiry, since + REMATCH_GRACE_MS);
      }
    }
    if (Number.isFinite(expiry)) this.rematchExpiry.set(roomId, expiry);
    else this.rematchExpiry.delete(roomId);
    return previous;
  }
}

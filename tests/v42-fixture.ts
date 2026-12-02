import {
  createGame,
  project,
  quad,
  settle,
  winFor,
} from "../backend/src/engine.ts";
import type { Frame } from "../shared/types.ts";
function fixtureGame() {
  return createGame(
    "v42",
    quad((s) => ({
      memberId: String(s),
      userId: String(s),
      displayName: `玩家${s}`,
      participantKind: "HUMAN",
      ready: true,
      connected: true,
      botLevel: null,
    })),
  );
}
export function openKanResult() {
  const game = fixtureGame();
  game.interrupted = true;
  const player = game.players[0];
  player.tiles = [0, 4, 8, 36, 40, 44, 72, 76, 80, 108];
  player.drawn = 109;
  player.melds = [
    {
      meldId: "kan",
      type: "KAKAN",
      tiles: [124, 125, 126, 127],
      sourceSeat: 2,
      sourceDiscardId: "called",
      calledTile: 126,
      addedTile: 127,
    },
  ];
  const win = winFor(game, 0, player.drawn, null);
  if (!win) throw new Error("Expected a winning hand");
  settle(game, "TSUMO", [win]);
  return project(game, 0);
}
export function fixture(): Frame {
  const v = project(fixtureGame(), 0);
  v.matchId = "match-v42";
  v.hand.handId = "hand-v42";
  v.hand.window!.windowId = "window-v42";
  v.self.decision!.windowId = "window-v42";
  v.self.decision!.decisionId = "decision-v42";
  v.hand.window!.deadlineAt = 16000;
  v.self.decision!.deadlineAt = 16000;
  // Deterministic physical copies: red five and normal five in hand, a third copy drawn.
  v.self.concealedTiles = [0, 4, 8, 12, 16, 17, 20, 24, 28, 32, 36, 40, 44];
  v.self.drawnTile = 18;
  v.self.decision!.options = [...v.self.concealedTiles, v.self.drawnTile].map(
    (tile) => ({ type: "DISCARD", optionId: `discard-${tile}`, tile }),
  );
  return {
    protocolVersion: "2.0",
    serverTime: 1000,
    serverEpoch: 1,
    matchId: v.matchId,
    streamId: "stream",
    viewSeq: 1,
    syncId: null,
    state: v,
  };
}

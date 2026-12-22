import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import {
  createGame,
  quad,
  assertInvariants,
  project,
  apply,
  advanceResult,
} from "../backend/src/engine.ts";
import { chooseBot } from "../backend/src/bot.ts";
import { summarize } from "../backend/src/history.ts";
import {
  BOT_POLICY_VERSION,
  APP_VERSION,
  type MatchFormat,
  type Seat,
} from "../shared/types.ts";
const count = Number(process.argv[2] ?? 100),
  start = performance.now(),
  format = (process.argv[3] ?? "EAST_ONLY") as MatchFormat;
if (!["EAST_ONLY", "HANCHAN"].includes(format)) throw Error("Unknown format");
if (!Number.isSafeInteger(count) || count < 1)
  throw Error("Expected a positive match count");
const reportDir = process.env.REPORT_DIR ?? "reports";
const report = [];
for (let seed = 1; seed <= count; seed++) {
  const g = createGame(
    "simulation",
    quad((s) => ({
      memberId: String(s),
      userId: null,
      displayName: "AI " + s,
      participantKind: "BOT",
      ready: true,
      connected: true,
      botLevel: s % 2 ? "STANDARD" : "BASIC",
      botPolicyVersion: BOT_POLICY_VERSION,
    })),
    undefined,
    Date.now(),
    seed,
    format,
  );
  let actions = 0;
  while (g.phase !== "MATCH_RESULT") {
    assertInvariants(g);
    if (actions > 20000) throw Error(`Stalled seed ${seed}`);
    if (g.phase === "HAND_RESULT") {
      advanceResult(g);
      continue;
    }
    const s = g.decisions.findIndex((d) => d && !d.choice) as Seat;
    if (s < 0) throw Error("No decision");
    apply(g, s, chooseBot(project(g, s)));
    actions++;
  }
  assertInvariants(g);
  const history = summarize(g)!;
  for (const seat of g.players.map((p) => p.seat)) {
    const total = history.hands.reduce((sum, h) => sum + h.delta[seat], 0);
    if (total !== g.matchResult!.netPoints[seat])
      throw Error(`History drift in seed ${seed}, seat ${seat}`);
  }
  report.push({
    seed,
    hands: g.handIndex,
    actions,
    points: g.players.map((p) => p.points),
    reason: g.matchResult!.reason,
  });
  if (seed % 10 === 0) console.log(`${seed}/${count} matches completed`);
}
mkdirSync(reportDir, { recursive: true });
const result = {
  at: new Date().toISOString(),
  version: APP_VERSION,
  format,
  botPolicies: ["BASIC", "STANDARD"],
  matches: count,
  elapsedMs: Math.round(performance.now() - start),
  report,
};
writeFileSync(
  join(reportDir, `v3-simulation-${format}.json`),
  JSON.stringify(result, null, 2),
);
console.log(
  JSON.stringify({
    matches: count,
    elapsedMs: result.elapsedMs,
    totalHands: report.reduce((n, r) => n + r.hands, 0),
    actions: report.reduce((n, r) => n + r.actions, 0),
  }),
);

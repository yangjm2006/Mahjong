import test from "node:test";
import assert from "node:assert/strict";
import { Worker } from "node:worker_threads";
import { BotPool } from "../backend/src/bot-pool.ts";
import { fixture } from "./v42-fixture.ts";

function worker(onMessage: string) {
  return new Worker(
    `
    const { parentPort } = require("node:worker_threads");
    parentPort.on("message", ({id}) => { ${onMessage} });
  `,
    { eval: true, execArgv: [] },
  );
}
const reply = 'parentPort.postMessage({id, optionId: "job-" + id});';

for (const [name, behavior] of [
  ["abrupt exit", "process.exit(1)"],
  ["timeout", "/* stalled */"],
]) {
  test(
    `bot pool replaces a worker after ${name} and drains queued work immediately`,
    { timeout: 6000 },
    async (t) => {
      let spawned = 0;
      const pool = new BotPool(
        1,
        () => worker(++spawned === 1 ? behavior : reply),
        800,
      );
      t.after(() => pool.close());
      const view = fixture().state;
      const results = await Promise.all([
        pool.choose(view),
        pool.choose(view),
        pool.choose(view),
      ]);
      assert.deepEqual(results, [null, "job-2", "job-3"]);
      assert.equal(spawned, 2);
    },
  );
}

test("duplicate worker replies cannot complete a retry of the same decision", async (t) => {
  const pool = new BotPool(1, () => worker(reply + reply));
  t.after(() => pool.close());
  const view = fixture().state;
  const results = await Promise.all(
    Array.from({ length: 4 }, () => pool.choose(view)),
  );
  assert.deepEqual(results, ["job-1", "job-2", "job-3", "job-4"]);
});

test("pool close resolves active, queued and subsequent choices, including repeated closes", async () => {
  const pool = new BotPool(1, () => worker("/* no reply */"));
  const view = fixture().state;
  const jobs = [pool.choose(view), pool.choose(view), pool.choose(view)];
  const closing = pool.close();
  assert.equal(pool.close(), closing);
  jobs.push(pool.choose(view));
  await closing;
  assert.deepEqual(await Promise.all(jobs), [null, null, null, null]);
});

test("the production worker returns an option from its own decision", async (t) => {
  const pool = new BotPool();
  t.after(() => pool.close());
  const view = fixture().state;
  const id = await pool.choose(view);
  assert(view.self.decision!.options.some((o) => o.optionId === id));
  view.self.decision = null;
  assert.equal(await pool.choose(view), null);
});

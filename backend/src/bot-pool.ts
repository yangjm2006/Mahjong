import { Worker } from "node:worker_threads";
import type { MatchView } from "../../shared/types.ts";

interface Job {
  id: number;
  view: MatchView;
  done: (optionId: string | null) => void;
}
interface Slot {
  worker: Worker;
  retiring?: boolean;
  current?: Job;
  timer?: ReturnType<typeof setTimeout>;
}

function createWorker() {
  return new Worker(
    new URL(
      import.meta.url.endsWith(".js") ? "./bot-worker.js" : "./bot-worker.ts",
      import.meta.url,
    ),
  );
}

export class BotPool {
  private readonly slots = new Set<Slot>();
  private readonly queue: Job[] = [];
  private serial = 0;
  private closed = false;
  private closing?: Promise<void>;

  constructor(
    private readonly size = 2,
    private readonly workerFactory = createWorker,
    private readonly timeoutMs = 3000,
  ) {
    if (!Number.isSafeInteger(size) || size < 1)
      throw Error("INVALID_POOL_SIZE");
  }

  choose(view: MatchView): Promise<string | null> {
    if (this.closed || !view.self.decision) return Promise.resolve(null);
    return new Promise((done) => {
      // A retry may have the same decisionId, so match replies to jobs, not decisions.
      this.queue.push({ id: ++this.serial, view, done });
      this.drain();
    });
  }

  private add(): Slot {
    const slot: Slot = { worker: this.workerFactory() };
    this.slots.add(slot);
    slot.worker.on("message", ({ id, optionId }) => {
      if (!slot.current || slot.current.id !== id) return;
      this.finish(slot, optionId ?? null);
      this.drain();
    });
    slot.worker.on("error", (e) =>
      console.error(
        JSON.stringify({ event: "BOT_WORKER_ERROR", message: e.message }),
      ),
    );
    slot.worker.once("exit", () => {
      this.slots.delete(slot);
      this.finish(slot, null);
      // Create replacements only while there is work. A broken worker must
      // not cause an idle server to spin up an endless chain of replacements.
      this.drain();
    });
    return slot;
  }

  private finish(slot: Slot, optionId: string | null) {
    clearTimeout(slot.timer);
    const job = slot.current;
    slot.current = undefined;
    job?.done(optionId);
  }

  private drain() {
    while (!this.closed && this.queue.length) {
      let slot = [...this.slots].find((s) => !s.current && !s.retiring);
      if (!slot && this.slots.size >= this.size) return;
      const job = this.queue.shift()!;
      try {
        slot ??= this.add();
        slot.current = job;
        const active = slot;
        slot.timer = setTimeout(() => {
          if (active.current !== job) return;
          // Keep the dying worker unavailable until exit. Late replies cannot
          // release another job, and the caller can fall back immediately.
          active.retiring = true;
          this.finish(active, null);
          void active.worker.terminate();
        }, this.timeoutMs);
        slot.worker.postMessage({ id: job.id, view: job.view });
      } catch (e) {
        if (slot) this.finish(slot, null);
        else job.done(null);
        console.error(
          JSON.stringify({ event: "BOT_DISPATCH_ERROR", message: String(e) }),
        );
      }
    }
  }

  close() {
    if (this.closing) return this.closing;
    this.closed = true;
    for (const job of this.queue.splice(0)) job.done(null);
    const workers = [...this.slots].map((slot) => {
      this.finish(slot, null);
      return slot.worker.terminate();
    });
    return (this.closing = Promise.all(workers).then(() => {}));
  }
}

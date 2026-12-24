// A line for a wait that holds this process's own thread. `openbots status` tries the Bots' sandbox
// with a synchronous run (up to 5 s a try, three tries), and no timer fires meanwhile: a worker
// thread keeps the time and writes the line, so a slow computer never shows an empty terminal.
import * as fs from "node:fs";
import { Worker } from "node:worker_threads";

/** How long a command may say nothing. */
export const SLOW_AFTER_MS = 1_000;

// The shared cell: 0 waiting, 1 the worker is writing, 2 it wrote, 3 over.
const WORKER = `const { workerData } = process.getBuiltinModule("node:worker_threads");
const { cell, afterMs, fd, text } = workerData;
if (Atomics.wait(cell, 0, 0, afterMs) === "timed-out" && Atomics.compareExchange(cell, 0, 0, 1) === 0) {
  try { process.getBuiltinModule("node:fs").writeSync(fd, text); } catch {}
  Atomics.store(cell, 0, 2);
  Atomics.notify(cell, 0);
}`;

/**
 * Says `message` once if `done()` hasn't been called after `afterMs`. At a terminal it is a live
 * line that `done()` takes away; otherwise one plain line on stderr, so a command's output stays
 * its own. `done()` returns only when nothing more can be written. `stdout`, `stderr`: `{ fd, isTTY }`.
 */
export function slowNotice(message, { afterMs = SLOW_AFTER_MS, stdout = process.stdout, stderr = process.stderr } = {}) {
  const live = stdout.isTTY === true;
  const fd = live ? stdout.fd : stderr.fd;
  const line = `[openbots] ${message}`;
  const cell = new Int32Array(new SharedArrayBuffer(4));
  const worker = new Worker(WORKER, { eval: true, workerData: { cell, afterMs, fd, text: live ? `\r\x1b[2K${line}` : `${line}\n` } });
  // It only ever says a line: neither its failure nor its end is the command's.
  worker.on("error", () => {});
  worker.unref();
  return {
    done() {
      if (Atomics.compareExchange(cell, 0, 0, 3) === 0) return void Atomics.notify(cell, 0);
      if (Atomics.load(cell, 0) === 1) Atomics.wait(cell, 0, 1, 1_000);
      if (Atomics.exchange(cell, 0, 3) === 2 && live) fs.writeSync(fd, "\r\x1b[2K");
    },
  };
}

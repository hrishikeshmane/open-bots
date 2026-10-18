// Child process for test/lock.test.mjs: races for the lock at a shared start time.
import * as fs from "node:fs";

import { tryAcquireLock, withLock } from "../../src/lock.mjs";

const [mode, file, log, holdMs] = process.argv.slice(2);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const startAt = Number(process.env.START_AT ?? 0);
while (Date.now() < startAt) {
  // spin so every child hits the lock within the same millisecond or two
}
if (mode === "once") {
  const release = tryAcquireLock(file);
  fs.appendFileSync(log, `${release ? "win" : "busy"} ${process.pid}\n`);
  if (release) {
    await sleep(Number(holdMs));
    release();
  }
} else {
  await withLock(
    file,
    async () => {
      fs.appendFileSync(log, `enter ${process.pid}\n`);
      await sleep(Number(holdMs));
      fs.appendFileSync(log, `exit ${process.pid}\n`);
    },
    { timeoutMs: 30_000 },
  );
}

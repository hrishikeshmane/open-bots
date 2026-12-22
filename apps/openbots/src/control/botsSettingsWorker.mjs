// The worker thread's side of botsSettingsThread.mjs `runInThread`: one pass of the Bots' settings
// ensure, its answer or what it threw, then the thread ends. A file of its own: botsSettings.mjs
// imports botsSettingsThread.mjs, so an entry there would wait for itself.
import { parentPort, workerData } from "node:worker_threads";

import { ensureUnderLock } from "./botsSettings.mjs";
import { sandboxFacts, useOwnedStateRoot } from "./sandbox.mjs";

const { paths, options, facts } = workerData;
let answer;
try {
  useOwnedStateRoot(paths.root ?? null);
  sandboxFacts.adopt(facts);
  answer = { info: ensureUnderLock(paths, options), facts: sandboxFacts.read() };
} catch (error) {
  answer = { error, fields: { ...error, name: error?.name } };
}
parentPort.postMessage(answer);

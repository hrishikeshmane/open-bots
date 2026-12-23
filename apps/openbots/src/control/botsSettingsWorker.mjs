// The worker thread's side of botsSettingsThread.mjs `runInThread`: one pass of the Bots' settings
// ensure, its answer or what it threw, then the thread ends. A file of its own: botsSettings.mjs
// imports botsSettingsThread.mjs, so an entry there would wait for itself.
//
// Everything is loaded and run in a later turn, never while this file itself is being evaluated: a
// worker thread that ends (no memory left, say) during that, with a module that awaits among its
// imports, takes the whole process with it (Node 26: "Check failed: !is_null()"), so the launcher.
import { parentPort, workerData } from "node:worker_threads";

setImmediate(async () => {
  const { paths, options, facts } = workerData;
  let answer;
  try {
    const { sandboxFacts, useOwnedStateRoot } = await import("./sandbox.mjs");
    const { ensureUnderLock } = await import("./botsSettings.mjs");
    useOwnedStateRoot(paths.root ?? null);
    sandboxFacts.adopt(facts);
    answer = { info: ensureUnderLock(paths, options), facts: sandboxFacts.read() };
  } catch (error) {
    answer = { error, fields: { ...error, name: error?.name } };
  }
  parentPort.postMessage(answer);
});

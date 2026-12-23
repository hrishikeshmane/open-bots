// The Bots' settings ensure off the launcher's thread. The ensure is one synchronous pass
// (botsSettings.mjs: nothing async may run inside it) that reads and writes every Bot folder: 7 s at
// 1,200 folders and 15 s when it writes the lock-down, and on the launcher's one thread every
// permission check, page and pairing ticket waited that long (scripts/qa/launcher-silence.ts). Here
// the same pass runs whole in a worker thread, one per ensure: nothing of it stays in memory after.
//
// The launcher's thread keeps the order. `inTurn` runs one ensure of an install at a time, in the
// order they were asked for, and `notWriting` waits for the pass that is writing: whatever makes or
// removes a folder the pass writes into waits for it first, as it did when the pass held the thread.
// Never for an ensure that only waits its turn, or for another process's lock: that can take a minute.
import * as path from "node:path";
import { SHARE_ENV, Worker } from "node:worker_threads";

import { GuardError } from "./fsguard.mjs";

/** Each settings lock file's last ensure asked for in this process: resolves once it has ended. */
const turns = new Map();

/** Runs `run` once every ensure asked for before it (for the same `file`) has ended. */
export async function inTurn(file, run) {
  const key = path.resolve(file);
  const before = turns.get(key) ?? Promise.resolve();
  const result = before.then(run);
  const ended = result.then(
    () => {},
    () => {},
  );
  turns.set(key, ended);
  void ended.then(() => {
    if (turns.get(key) === ended) turns.delete(key);
  });
  return result;
}

/** Whether no ensure of `file` is under way or waiting in this process. */
export const settingsIdleNow = (file) => !turns.has(path.resolve(file));

/** Each settings lock file's pass that is writing now: resolves once it has ended. */
const writing = new Map();

/** Runs `pass`, which writes the settings of `file` while the caller holds its lock. */
export async function whileWriting(file, pass) {
  const key = path.resolve(file);
  let over;
  writing.set(key, new Promise((resolve) => (over = resolve)));
  try {
    return await pass();
  } finally {
    writing.delete(key);
    over();
  }
}

/**
 * Runs `act` (synchronous) once no pass of this process is writing the settings of `file`, and
 * resolves to what it returned. In the very turn of the last look: a caller that acted after an
 * `await` of its own would leave a moment in which the next pass can begin.
 */
export async function notWriting(file, act = () => {}) {
  const key = path.resolve(file);
  while (writing.has(key)) await writing.get(key);
  return act();
}

/** The passes in a worker thread now. */
const passes = new Set();
let stopped = false;
export const ensuresStopped = () => stopped;

/**
 * The launcher stops: no ensure starts any more, and this resolves once the pass under way has
 * ended. The process waits for it, as it did when a pass held its thread: cut between the settings
 * file and the record of what the launcher wrote in it, the next start would keep the cut pass's
 * rules as the person's own.
 */
export async function stopEnsures() {
  stopped = true;
  await Promise.allSettled([...passes]);
}

/** An error the pass threw, as it was there: an Error crosses threads without its class and its own fields. */
function thrown({ error, fields }) {
  return Object.assign(fields.name === "GuardError" ? new GuardError(fields.status, error.message, fields.code) : error, fields);
}

const WORKER = new URL("./botsSettingsWorker.mjs", import.meta.url);

/**
 * One pass in a worker thread (botsSettingsWorker.mjs): resolves to `{ info, facts }` (`facts`: what
 * it learned about the sandbox tools, sandbox.mjs), or rejects with what the pass threw. `null` when
 * the caller must run it on its own thread, so the settings are always written: the message can't
 * cross threads (a test's stand-in function in it), or the thread ended without an answer (no memory
 * for it), which `warn` says, since the launcher then answers nothing until that pass ends.
 */
export function runInThread(message, { worker: file = WORKER, warn = (text) => process.stderr.write(`${text}\n`) } = {}) {
  const pass = new Promise((resolve, reject) => {
    let worker;
    try {
      // The launcher's own environment, and none of its Node flags.
      worker = new Worker(file, { workerData: message, env: SHARE_ENV, execArgv: [] });
    } catch (error) {
      if (error?.name !== "DataCloneError") warn(`the Bots' settings are written by the launcher itself this time, which answers nothing meanwhile: ${error?.message ?? error}`);
      resolve(null);
      return;
    }
    let answered = false;
    const unanswered = (why) => {
      if (answered) return;
      answered = true;
      warn(`the Bots' settings are written by the launcher itself this time, which answers nothing meanwhile: their writer ended without an answer (${why})`);
      resolve(null);
    };
    worker.once("message", (answer) => {
      answered = true;
      if (answer.error === undefined) resolve(answer);
      else reject(thrown(answer));
    });
    worker.once("error", (error) => unanswered(error?.message ?? error));
    worker.once("exit", (code) => unanswered(`exit ${code}`));
  });
  passes.add(pass);
  return pass.finally(() => passes.delete(pass));
}

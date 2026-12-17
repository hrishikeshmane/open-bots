// A sign-in Claude refused, remembered, so the places that say "signed in" can say it instead.
//
// When the API refuses the Bots' sign-in (an account ended it, a token revoked), the login file
// stays and Claude Code's `auth status` still reads it, so the server's own probe keeps saying
// "authenticated": Settings read "Signed in", `openbots status` said nothing, and only the chat's
// card knew. Claude Code ends such a turn with its own code, `authentication_failed`, on the
// assistant message it writes for the failed API call. T3's adapter turns that into its own words
// and an `api_error_<status>` failure; the code itself is kept in T3's native provider log of the
// chat (`<t3 home>/userdata/logs/provider/events.<thread>.log`, a line per SDK frame).
//
// So: for a claude-bots chat whose latest run T3's shell reports `failed`, the launcher reads the
// end of that chat's log (read only, a bounded tail, never followed through a link) for an
// assistant frame with that code inside the run's time; one such turn is enough. The code is read,
// never a sentence: a network failure has another code (or none) whatever its words say. Nothing
// is retried, nothing is sent, nothing of Claude's own files is read.
//
// What it remembers (`<control>/claude-sign-in-refused.json`): when the refused turn ended, and
// when it was last cleared. A refusal counts ("current") only while it is newer than
//   - the last successful turn on claude-bots (a run T3 reports completed, by its end time), and
//   - the Bots' login: their login store's `.credentials.json` or the app's sign-in marker
//     (claudeSignIn.mjs writes it on every sign-in made in the app, macOS too), by modification time.
// So it clears by itself on the next turn that works or on a new sign-in, and a refusal remembered
// from before a new sign-in never shows after it (a launcher started later sees the old failed run
// again in the shell's snapshot: it is older than the login, so it does not count).
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { markChanged } from "./changed.mjs";
import { BOTS_INSTANCE_ID } from "./config.mjs";
import { readManaged, writeManaged } from "./fsguard.mjs";
import { APP_SIGN_IN_MARKER, ownerLoginStore } from "./sandbox.mjs";
import { t3ThreadSegment } from "./transcripts.mjs";

export const REFUSAL_FILE = "claude-sign-in-refused.json";
/** Claude Code's own code on the assistant message of a turn the API refused for its sign-in. */
export const REFUSED_CODE = "authentication_failed";
/** How much of a chat's log is read from its end: the turn's last frames are there. */
export const LOG_TAIL_BYTES = 1024 * 1024;
/** T3 writes its log in batches (about a second): a failed run is looked at again after these. */
export const LOOK_AGAIN_MS = Object.freeze([1_500, 5_000, 15_000]);
/** A frame this long after the run's end is not its turn's. */
const AFTER_END_MS = 60_000;
const MAX_FILE_BYTES = 64 * 1024;
const LINE_HEAD = /^\[([^\]\r\n]+)\] NTIVE: /u;

const time = (value) => {
  const at = typeof value === "number" ? value : Date.parse(value ?? "");
  return Number.isFinite(at) ? at : null;
};

/** The remembered refusal: `{ refusedAt, threadId, runId, clearedAt }` (ms; nulls when none). */
export function readRefusalMemory(paths) {
  const empty = { refusedAt: null, threadId: null, runId: null, clearedAt: 0 };
  try {
    const raw = readManaged(paths.controlDir, [REFUSAL_FILE], { maxBytes: MAX_FILE_BYTES });
    if (raw === null) return empty;
    const value = JSON.parse(raw.toString("utf8"));
    return {
      refusedAt: time(value?.refusedAt),
      threadId: typeof value?.threadId === "string" ? value.threadId : null,
      runId: typeof value?.runId === "string" ? value.runId : null,
      clearedAt: time(value?.clearedAt) ?? 0,
    };
  } catch {
    return empty;
  }
}

function writeRefusalMemory(paths, memory) {
  const iso = (at) => (at === null ? null : new Date(at).toISOString());
  writeManaged(paths.controlDir, [REFUSAL_FILE], `${JSON.stringify({ version: 1, refusedAt: iso(memory.refusedAt), threadId: memory.threadId, runId: memory.runId, clearedAt: iso(memory.clearedAt) })}\n`);
}

/** When the Bots last signed in (ms): the newest of their login file and the app's sign-in marker, or 0. */
export function lastSignInAt({ env = process.env, home = os.homedir(), platform = process.platform } = {}) {
  const store = ownerLoginStore({ env, home, platform });
  if (store === "") return 0;
  let newest = 0;
  for (const name of [".credentials.json", APP_SIGN_IN_MARKER]) {
    try {
      newest = Math.max(newest, fs.statSync(path.join(store, name)).mtimeMs);
    } catch {
      // not there
    }
  }
  return newest;
}

/**
 * The refusal that still stands, `{ at }` (ISO), or null: one is remembered, and it is newer than
 * the last successful turn and than the Bots' login. Never throws.
 */
export function currentSignInRefusal(paths, { env = process.env, home = paths.homes?.[0] ?? os.homedir(), platform = process.platform, signedInAt = lastSignInAt } = {}) {
  const memory = readRefusalMemory(paths);
  if (memory.refusedAt === null || memory.refusedAt <= memory.clearedAt) return null;
  let login = 0;
  try {
    login = signedInAt({ env, home, platform });
  } catch {
    login = 0;
  }
  return memory.refusedAt > login ? { at: new Date(memory.refusedAt).toISOString() } : null;
}

/**
 * When the run in `threadId` that went from `from` to `to` (ms) ended on Claude Code's
 * `authentication_failed`, as T3's native provider log of the chat records it: `{ at }` (ms), else
 * null. Reads at most `tailBytes` from the end of the log (and of its last rotated part); a log
 * that is a link or not a plain file is not read.
 */
export async function refusedInLog(t3Home, threadId, { from, to, tailBytes = LOG_TAIL_BYTES } = {}) {
  const segment = t3ThreadSegment(threadId);
  if (segment === null || typeof t3Home !== "string") return null;
  const dir = path.join(t3Home, "userdata", "logs", "provider");
  for (const name of [`events.${segment}.log`, `events.${segment}.log.1`]) {
    const text = await tailOf(path.join(dir, name), tailBytes);
    if (text === null) continue;
    const found = refusalInText(text, { from, to });
    if (found !== null) return found;
  }
  return null;
}

/** The newest refused-turn frame in log text between `from` and `to` (ms, with grace): `{ at }` or null. */
export function refusalInText(text, { from = 0, to = Infinity } = {}) {
  const lines = text.split("\n");
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index];
    const head = LINE_HEAD.exec(line);
    if (head === null) continue;
    const at = time(head[1]);
    if (at === null || at > to + AFTER_END_MS) continue;
    if (at < from - 1_000) return null;
    if (!line.includes(REFUSED_CODE)) continue;
    let entry;
    try {
      entry = JSON.parse(line.slice(head[0].length));
    } catch {
      continue;
    }
    const frame = entry?.event?.payload;
    if (entry?.provider === "claudeAgent" && frame?.type === "assistant" && frame.error === REFUSED_CODE) return { at };
  }
  return null;
}

async function tailOf(file, bytes) {
  let handle;
  try {
    handle = await fs.promises.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  } catch {
    return null;
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) return null;
    const length = Math.min(stat.size, bytes);
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, stat.size - length);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } catch {
    return null;
  } finally {
    await handle.close().catch(() => {});
  }
}

/**
 * The watch, fed every shell thread summary (`observe`). A claude-bots chat whose latest run
 * completed clears a refusal older than it; one whose latest run failed is looked up in T3's log
 * (now and LOOK_AGAIN_MS later, while the log's batch lands), once per run. `readRefusal` (tests):
 * replaces refusedInLog.
 */
export function createSignInRefusalWatch({ paths, log = () => {}, readRefusal = (threadId, window) => refusedInLog(paths.t3Home, threadId, window), lookAgainMs = LOOK_AGAIN_MS, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let memory = readRefusalMemory(paths);
  /** Runs already looked up (or being looked up): never twice. */
  const looked = new Set();
  const timers = new Set();
  let stopped = false;

  const save = () => {
    try {
      writeRefusalMemory(paths, memory);
    } catch (error) {
      log(`claude sign-in: couldn't remember a refused sign-in: ${error?.message ?? error}`);
    }
    // The launcher's report (GET /v1/bots-provider) carries it: the app's streams read it again now.
    markChanged(["v1", "bots-provider"]);
  };

  function succeeded(at) {
    if (at <= memory.clearedAt) return;
    const had = memory.refusedAt !== null && memory.refusedAt > memory.clearedAt && memory.refusedAt < at;
    memory = { ...memory, clearedAt: at };
    // Written only when it clears something: a turn that works changes nothing on disk otherwise.
    if (had) {
      save();
      log("claude sign-in: a turn worked again; the refused sign-in is cleared");
    }
  }

  function refused(at, thread, runId) {
    // A newer refusal stands (one older than the last clear is no current one either: currentSignInRefusal).
    if (memory.refusedAt !== null && at <= memory.refusedAt) return;
    memory = { ...memory, refusedAt: at, threadId: thread.id, runId };
    save();
    log("claude sign-in: Claude refused the Bots' sign-in (a turn ended authentication_failed)");
  }

  function lookUp(thread, runId, window, attempt) {
    if (stopped) return;
    void readRefusal(thread.id, window)
      .catch(() => null)
      .then((found) => {
        if (stopped) return;
        if (found !== null) return refused(found.at, thread, runId);
        if (attempt >= lookAgainMs.length) return;
        const timer = setTimer(() => {
          timers.delete(timer);
          lookUp(thread, runId, window, attempt + 1);
        }, lookAgainMs[attempt]);
        timer?.unref?.();
        timers.add(timer);
      });
  }

  function observe(thread) {
    if (stopped || thread?.providerInstanceId !== BOTS_INSTANCE_ID || thread.activeRunId) return;
    const runId = thread.latestRunId ?? null;
    const endedAt = time(thread.latestRunCompletedAt);
    if (runId === null || endedAt === null) return;
    if (thread.status === "completed") return succeeded(endedAt);
    if (thread.status !== "failed" || looked.has(runId)) return;
    looked.add(runId);
    if (looked.size > 5_000) looked.delete(looked.values().next().value);
    // Older than what already cleared it: nothing to look up.
    if (endedAt <= memory.clearedAt) return;
    lookUp(thread, runId, { from: time(thread.latestRunStartedAt) ?? endedAt - 60 * 60_000, to: endedAt }, 0);
  }

  return {
    observe,
    stop() {
      stopped = true;
      for (const timer of timers) clearTimer(timer);
      timers.clear();
    },
  };
}

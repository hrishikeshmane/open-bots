// Where the automatic-work limits live: <state>/control/limits/ (config.json: the caps, the
// owner's settings; ledger.json: what the launcher counted, paused and resumed). control/ is
// read- and write-denied to Bots in the bots settings, so no Bot can raise its own cap or read
// another's counts. Files are written 0600 by atomic rename (fsguard), never through a symlink.
import * as fs from "node:fs";
import * as path from "node:path";

import { GuardError, readManaged, resolveManaged, writeManaged } from "../control/fsguard.mjs";

export const LIMITS_DIR = "limits";
export const CONFIG_FILE = "config.json";
export const LEDGER_FILE = "ledger.json";
export const LOCK_FILE = "worker.lock";
const MAX_CONFIG_BYTES = 256 * 1024;
// Eight days of runs per Bot (bot-kit limits KEEP_RUNS_MS, for the cost per routine), at most 2,000 each.
const MAX_LEDGER_BYTES = 32 * 1024 * 1024;

function readJson(paths, file, maxBytes) {
  let raw;
  try {
    raw = readManaged(paths.controlDir, [LIMITS_DIR, file], { maxBytes });
  } catch (error) {
    if (error instanceof GuardError) return null;
    throw error;
  }
  if (raw === null) return null;
  try {
    return JSON.parse(raw.toString("utf8"));
  } catch {
    return null;
  }
}

/**
 * A limits file that exists but can't be used as it is: unreadable, too large, not JSON, the wrong
 * version, or with entries the validator would drop (a pause record among them). It is never
 * replaced: the worker stops counting and pausing, and every status says so, until someone fixes
 * or moves the file (`file`).
 */
export class LimitsFileError extends Error {
  constructor(file, reason) {
    super(`${file} is damaged (${reason}); it was left as it is: fix it or move it away, and the launcher counts and pauses again`);
    this.name = "LimitsFileError";
    this.file = file;
  }
}

/** The parsed JSON of a limits file, null when there is none; a LimitsFileError when it can't be read. */
function readStrict(paths, file, maxBytes) {
  const where = path.join(paths.controlDir, LIMITS_DIR, file);
  let raw;
  try {
    raw = readManaged(paths.controlDir, [LIMITS_DIR, file], { maxBytes });
  } catch (error) {
    if (error instanceof GuardError) throw new LimitsFileError(where, error.message);
    throw error;
  }
  if (raw === null) return null;
  try {
    return { where, value: JSON.parse(raw.toString("utf8")) };
  } catch {
    throw new LimitsFileError(where, "not JSON");
  }
}

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** The caps as stored (none: the defaults). A file that exists must be a whole, valid config. */
export function readLimitsConfig(paths, kit) {
  const read = readStrict(paths, CONFIG_FILE, MAX_CONFIG_BYTES);
  if (read === null) return kit.EMPTY_LIMITS_CONFIG;
  if (!isRecord(read.value) || read.value.version !== 1) throw new LimitsFileError(read.where, "not a version 1 limits config");
  const config = kit.parseLimitsConfig(read.value);
  const kept = Object.keys(config.bots).length;
  const stored = isRecord(read.value.bots) ? Object.keys(read.value.bots).length : 0;
  if (kept !== stored) throw new LimitsFileError(read.where, `${stored - kept} Bot setting(s) don't validate`);
  return config;
}
export const writeLimitsConfig = (paths, config) => writeManaged(paths.controlDir, [LIMITS_DIR, CONFIG_FILE], `${JSON.stringify(config, null, 2)}\n`);

/** The ledger (none: empty). A file that exists must parse whole: a dropped pause would never resume. */
export function readLimitsLedger(paths, kit) {
  const read = readStrict(paths, LEDGER_FILE, MAX_LEDGER_BYTES);
  if (read === null) return kit.EMPTY_LEDGER;
  const value = read.value;
  if (!isRecord(value) || value.version !== 1 || !isRecord(value.bots)) throw new LimitsFileError(read.where, "not a version 1 limits ledger");
  const ledger = kit.parseLimitsLedger(value);
  for (const [botId, raw] of Object.entries(value.bots)) {
    const parsed = ledger.bots[botId];
    const intact =
      isRecord(raw) &&
      parsed !== undefined &&
      (raw.pause === null || raw.pause === undefined) === (parsed.pause === null) &&
      (Array.isArray(raw.runs) ? raw.runs.length : 0) === parsed.runs.length &&
      (Array.isArray(raw.events) ? raw.events.length : 0) === parsed.events.length &&
      (isRecord(raw.seen) ? Object.keys(raw.seen).length : 0) === Object.keys(parsed.seen).length &&
      (parsed.pause === null || (Array.isArray(raw.pause?.routines) ? raw.pause.routines.length : 0) === parsed.pause.routines.length);
    if (!intact) throw new LimitsFileError(read.where, `the entry of ${botId} doesn't validate`);
  }
  return ledger;
}
export const writeLimitsLedger = (paths, ledger) => writeManaged(paths.controlDir, [LIMITS_DIR, LEDGER_FILE], `${JSON.stringify(ledger)}\n`);

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
};

/**
 * One worker per state root: the supervisor's, or a QA sidecar's when the supervisor has none.
 * Returns a release function, or throws with the holder's pid when another live process has it.
 */
export function takeWorkerLock(paths) {
  // The directory is checked and made by fsguard (no symlink on the way); the file is created
  // exclusively (`wx`), so two workers starting at once can't both win.
  const { path: file } = resolveManaged(paths.controlDir, [LIMITS_DIR, LOCK_FILE], { create: true });
  const body = `${JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() })}\n`;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
      try {
        fs.writeSync(fd, body);
      } finally {
        fs.closeSync(fd);
      }
      break;
    } catch (error) {
      if (error.code !== "EEXIST" || attempt > 0) throw error;
      const held = readJson(paths, LOCK_FILE, 4096);
      if (held && Number.isInteger(held.pid) && held.pid !== process.pid && alive(held.pid)) {
        throw new Error(`another limits worker runs for this state (pid ${held.pid})`);
      }
      // Ours from before, or its holder is gone: take it over.
      fs.rmSync(file, { force: true });
    }
  }
  return () => {
    try {
      const now = JSON.parse(fs.readFileSync(file, "utf8"));
      if (now.pid === process.pid) fs.rmSync(file, { force: true });
    } catch {
      // gone already
    }
  };
}

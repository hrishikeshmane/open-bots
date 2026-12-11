// Where event triggers live: <state>/control/events/ (triggers.json: each routine's filter, the
// owner's words, its signing secret and its cursor; worker.lock). control/ is read- and
// write-denied to Bots in the bots settings, so no Bot reads a secret or moves a cursor. Files are
// written 0600 by atomic rename (fsguard), never through a symlink.
import * as fs from "node:fs";

import { GuardError, readManaged, resolveManaged, writeManaged } from "../control/fsguard.mjs";

export const EVENTS_DIR = "events";
export const TRIGGERS_FILE = "triggers.json";
export const LOCK_FILE = "worker.lock";
const MAX_BYTES = 4 * 1024 * 1024;
/** At most this many triggers per install (each one is a look every interval). */
export const MAX_TRIGGERS = 50;
/** The posts a trigger keeps (newest first). */
export const KEEP_POSTS = 20;

export const EMPTY_STORE = Object.freeze({ version: 1, triggers: Object.freeze({}) });

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** A trigger file that exists but can't be used: never replaced, the worker stops until it is fixed. */
export class EventsFileError extends Error {
  constructor(reason) {
    super(`the event triggers file is damaged (${reason}); it was left as it is: fix it or move it away`);
    this.name = "EventsFileError";
  }
}

/** The stored triggers, keyed by routine id ({} when there is no file). */
export function readTriggers(paths) {
  let raw;
  try {
    raw = readManaged(paths.controlDir, [EVENTS_DIR, TRIGGERS_FILE], { maxBytes: MAX_BYTES });
  } catch (error) {
    if (error instanceof GuardError) throw new EventsFileError(error.message);
    throw error;
  }
  if (raw === null) return EMPTY_STORE;
  let value;
  try {
    value = JSON.parse(raw.toString("utf8"));
  } catch {
    throw new EventsFileError("not JSON");
  }
  if (!isRecord(value) || value.version !== 1 || !isRecord(value.triggers)) throw new EventsFileError("not a version 1 triggers file");
  return value;
}

export const writeTriggers = (paths, store) => writeManaged(paths.controlDir, [EVENTS_DIR, TRIGGERS_FILE], `${JSON.stringify(store, null, 2)}\n`);

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
};

/**
 * One events worker per state root (the supervisor's, or a QA sidecar's). Returns a release
 * function, or throws naming the holder's pid when another live process has it.
 */
export const takeEventsLock = (paths) => takeWorkerLock(paths, EVENTS_DIR, "events");

/** The same lock for any worker with its own folder under control/ (the proactive loop's too). */
export function takeWorkerLock(paths, dir, label) {
  const { path: file } = resolveManaged(paths.controlDir, [dir, LOCK_FILE], { create: true });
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
      let held = null;
      try {
        held = JSON.parse(fs.readFileSync(file, "utf8"));
      } catch {
        held = null;
      }
      if (held && Number.isInteger(held.pid) && held.pid !== process.pid && alive(held.pid)) throw new Error(`another ${label} worker runs for this state (pid ${held.pid})`);
      fs.rmSync(file, { force: true });
    }
  }
  return () => {
    try {
      if (JSON.parse(fs.readFileSync(file, "utf8")).pid === process.pid) fs.rmSync(file, { force: true });
    } catch {
      // gone already
    }
  };
}

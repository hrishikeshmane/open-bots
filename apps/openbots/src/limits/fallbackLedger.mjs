// The fallback's ledger: every time a fallback model answered a message in place of a Bot's own
// model (docs/design/fallback.md), at <state>/control/limits/fallback.json. The owner can read it
// (`fallbackSwitchesOf`), and the switch reads it before each switch: bot-kit fallback
// `planFallback` takes its records for "never twice for one message" (a restart looks at the same
// failed run again) and the cap per chat per hour. control/ is read- and write-denied to Bots, so
// no Bot can lift its own cap. Written 0600 by atomic rename (fsguard), never through a symlink.
//
// A file that exists but can't be read whole is never replaced (FallbackLedgerError): the switch
// must then not switch at all, since it can no longer tell whether a message already switched.
import * as path from "node:path";

import { GuardError, readManaged, writeManaged } from "../control/fsguard.mjs";
import { LIMITS_DIR } from "./store.mjs";

export const FALLBACK_LEDGER_FILE = "fallback.json";
/** Records older than this are dropped on the next write (the cap looks back one hour; the owner reads a week). */
export const KEEP_SWITCHES_MS = 7 * 24 * 60 * 60_000;
/** At most this many records, newest kept. */
export const MAX_SWITCHES = 1000;
const MAX_LEDGER_BYTES = 2 * 1024 * 1024;

const REASONS = new Set(["usage-limit", "signed-out", "provider-down"]);
const CAUSES = new Set(["usage-limit", "signed-out", "overloaded", "network"]);
const ID = /^[\w.:@-]{1,200}$/;

/** A ledger file that exists but can't be used as it is. The switch stops until someone fixes or moves it. */
export class FallbackLedgerError extends Error {
  constructor(file, reason) {
    super(`${file} is damaged (${reason}); it was left as it is, and no fallback model answers until it is fixed or moved away`);
    this.name = "FallbackLedgerError";
    this.file = file;
  }
}

export const EMPTY_FALLBACK_LEDGER = Object.freeze({ version: 1, switches: Object.freeze([]) });

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value, max = 200) => typeof value === "string" && value.length > 0 && value.length <= max;
const model = (value) => isRecord(value) && text(value.instanceId, 128) && text(value.model, 200);
const plainModel = (value) => ({ instanceId: value.instanceId, model: value.model });
const time = (value) => Number.isSafeInteger(value) && value > 0;

/** One switch record as stored, or null when it doesn't validate. */
export function parseFallbackSwitch(raw) {
  if (!isRecord(raw)) return null;
  const { botId, threadId, messageId, retryMessageId, from, to, reason, cause, at, until } = raw;
  if (![botId, threadId, messageId, retryMessageId].every((id) => text(id) && ID.test(id))) return null;
  if (!model(from) || !model(to) || !REASONS.has(reason) || !CAUSES.has(cause) || !time(at)) return null;
  if (until !== null && until !== undefined && !time(until)) return null;
  return { botId, threadId, messageId, retryMessageId, from: plainModel(from), to: plainModel(to), reason, cause, at, until: until ?? null };
}

/** The ledger (none: empty). A file that exists must parse whole: a dropped record could let a message switch twice. */
export function readFallbackLedger(paths) {
  const where = path.join(paths.controlDir, LIMITS_DIR, FALLBACK_LEDGER_FILE);
  let raw;
  try {
    raw = readManaged(paths.controlDir, [LIMITS_DIR, FALLBACK_LEDGER_FILE], { maxBytes: MAX_LEDGER_BYTES });
  } catch (error) {
    if (error instanceof GuardError) throw new FallbackLedgerError(where, error.message);
    throw error;
  }
  if (raw === null) return EMPTY_FALLBACK_LEDGER;
  let value;
  try {
    value = JSON.parse(raw.toString("utf8"));
  } catch {
    throw new FallbackLedgerError(where, "not JSON");
  }
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.switches)) throw new FallbackLedgerError(where, "not a version 1 fallback ledger");
  const switches = value.switches.map(parseFallbackSwitch);
  const bad = switches.filter((entry) => entry === null).length;
  if (bad > 0) throw new FallbackLedgerError(where, `${bad} record(s) don't validate`);
  return { version: 1, switches };
}

/** Old records out (older than KEEP_SWITCHES_MS), newest MAX_SWITCHES kept, oldest first. Pure. */
export function pruneSwitches(switches, now) {
  return switches
    .filter((entry) => now - entry.at < KEEP_SWITCHES_MS)
    .sort((a, b) => a.at - b.at)
    .slice(-MAX_SWITCHES);
}

/**
 * Records one switch, before the retry is sent (so a crash between the two can't send it twice:
 * the next look finds the record and does not switch again). Refuses a second record for the same
 * chat and message. Returns the new ledger. Throws FallbackLedgerError on a damaged file (the
 * caller must then not switch).
 */
export function recordFallbackSwitch(paths, entry, { now = Date.now() } = {}) {
  const parsed = parseFallbackSwitch(entry);
  if (parsed === null) throw new TypeError("not a fallback switch record");
  const ledger = readFallbackLedger(paths);
  if (ledger.switches.some((other) => other.threadId === parsed.threadId && other.messageId === parsed.messageId)) {
    throw new Error(`message ${parsed.messageId} already switched once`);
  }
  const next = { version: 1, switches: pruneSwitches([...ledger.switches, parsed], now) };
  writeManaged(paths.controlDir, [LIMITS_DIR, FALLBACK_LEDGER_FILE], `${JSON.stringify(next)}\n`);
  return next;
}

/** One Bot's switches, newest first: what the owner reads. */
export function fallbackSwitchesOf(ledger, botId) {
  return ledger.switches.filter((entry) => entry.botId === botId).sort((a, b) => b.at - a.at);
}

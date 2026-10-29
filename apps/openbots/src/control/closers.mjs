// Who closed a card, when the launcher knows (review round 2; bot-kit notify `Closer`): the away
// decliner (`away-declined`) and a saved rule (`used`) from the Bot's rules audit, and
// `openbots answer` from the record it leaves in <state>/control/terminal-answers/<sha256 of the
// request id>.json (0600, one file per answer, kept a week). A real request id is ~280 characters of
// `:`, `%` and an id's own characters (longer than a file name may be), so the file is keyed by its
// hash and the record holds the id itself. Anything else is nobody's: the follow-up says only
// "answered", never a guess. Read by the notifier and, through the supervisor, the channel hosts.
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { readRuleAudit } from "./rules.mjs";

export const TERMINAL_ANSWERS_DIR = "terminal-answers";
const KEEP_MS = 7 * 86_400_000;
const SAFE_BOT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;
// T3's request ids: `runtime-request:provider:…:native-request:toolu_…:<uuid>`, percent-encoded parts.
const SAFE_REQUEST = /^[A-Za-z0-9][A-Za-z0-9:%._-]{0,2047}$/u;

/**
 * A record is written as in flight (`sent: false`) just before the send and marked sent after it:
 * the notifier may see the card close before the mark. An in-flight record older than this is a
 * send that never finished (a Ctrl-C while the session opened) and names nobody.
 */
export const IN_FLIGHT_MS = 2 * 60_000;

const answersDir = (paths) => path.join(paths.controlDir, TERMINAL_ANSWERS_DIR);
const answerFile = (paths, requestId) => path.join(answersDir(paths), `${createHash("sha256").update(requestId).digest("hex")}.json`);

/** `openbots answer`'s record of what it sends, in flight until `markTerminalAnswerSent` (and a prune of records older than a week). */
export function recordTerminalAnswer(paths, { botId, threadId, requestId, decision, now = Date.now(), sent = false }) {
  if (!SAFE_REQUEST.test(String(requestId)) || !SAFE_BOT.test(String(botId))) return;
  const dir = answersDir(paths);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    try {
      if (now - fs.lstatSync(file).mtimeMs > KEEP_MS) fs.rmSync(file, { force: true });
    } catch {
      // gone meanwhile
    }
  }
  const file = answerFile(paths, requestId);
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify({ botId, threadId, requestId, decision, at: new Date(now).toISOString(), sent })}\n`, { mode: 0o600 });
  fs.utimesSync(tmp, now / 1000, now / 1000);
  fs.renameSync(tmp, file);
}

/**
 * Who closed each card of a thread that the launcher knows (`{ [requestId]: "away" | "rule" | "terminal" }`):
 * the chat's own lines say "Declined while you were away", not the owner's "Denied" (QA design note).
 * Never throws; a Bot or thread id that isn't one is nobody's.
 */
export function closersOf(paths, botId, threadId, { now = Date.now() } = {}) {
  const closers = {};
  try {
    if (!SAFE_BOT.test(String(botId)) || !SAFE_REQUEST.test(String(threadId))) return closers;
    for (const entry of readRuleAudit(paths, botId).entries ?? []) {
      if (entry.threadId !== threadId || typeof entry.requestId !== "string") continue;
      if (entry.event === "away-declined") closers[entry.requestId] = "away";
      else if (entry.event === "used") closers[entry.requestId] ??= "rule";
    }
    const dir = answersDir(paths);
    for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
      if (!/^[0-9a-f]{64}\.json$/u.test(name)) continue;
      const file = path.join(dir, name);
      try {
        const stat = fs.lstatSync(file);
        if (!stat.isFile() || now - stat.mtimeMs > KEEP_MS) continue;
        const record = JSON.parse(fs.readFileSync(file, "utf8"));
        // The away decliner and a saved rule win: the launcher's own audit says it answered.
        if (record?.botId === botId && record?.threadId === threadId && typeof record.requestId === "string" && counts(record, stat, now)) closers[record.requestId] ??= "terminal";
      } catch {
        // gone meanwhile, or not ours
      }
    }
  } catch {
    // nobody's
  }
  return closers;
}

/** The send went through: the record names the terminal for good (a week). Never throws. */
export function markTerminalAnswerSent(paths, record, { now = Date.now() } = {}) {
  try {
    recordTerminalAnswer(paths, { ...record, now, sent: true });
  } catch {
    // the in-flight record stands for IN_FLIGHT_MS
  }
}

/** A terminal record that names the terminal now: sent, or still in flight (a record from before `sent` was kept counts as sent). */
const counts = (record, stat, now) => record?.sent !== false || now - stat.mtimeMs <= IN_FLIGHT_MS;

/** Takes back a record whose answer was never sent (`respond` threw): the card still waits. Never throws. */
export function forgetTerminalAnswer(paths, { requestId }) {
  try {
    if (SAFE_REQUEST.test(String(requestId))) fs.rmSync(answerFile(paths, requestId), { force: true });
  } catch {
    // nothing to take back
  }
}

/** "terminal" | "away" | "rule" | null for `requestId` of `botId`. Never throws. */
export function closerOf(paths, botId, requestId, { now = Date.now() } = {}) {
  try {
    if (!SAFE_REQUEST.test(String(requestId)) || !SAFE_BOT.test(String(botId))) return null;
    // The launcher's own audit first: the away decliner and a saved rule win over a terminal record.
    const audit = readRuleAudit(paths, botId);
    for (const entry of audit.entries ?? []) {
      if (entry.requestId !== requestId) continue;
      if (entry.event === "away-declined") return "away";
      if (entry.event === "used") return "rule";
    }
    const file = answerFile(paths, requestId);
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (stat?.isFile() && now - stat.mtimeMs <= KEEP_MS) {
      const record = JSON.parse(fs.readFileSync(file, "utf8"));
      if (record?.botId === botId && record?.requestId === requestId && counts(record, stat, now)) return "terminal";
    }
    return null;
  } catch {
    return null;
  }
}

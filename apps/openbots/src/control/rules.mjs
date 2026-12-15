// Saved approval rules ("Always allow"), the store (docs/hld/saved-rules.md, Fable round 1). One
// file per Bot, `<state>/rules/<botId>.json`, 0600, written only by the launcher (atomic rename,
// fsguard), outside every Bot folder and every sandbox write path, and named in every Read, Edit
// and Write deny and the sandbox's denyRead and denyWrite (botsSettings.mjs, codexReadDenies). A
// rule is matched byte for byte (ruleMatch.mjs); nothing here decides a match.
//
// Fail closed: a store that is not a regular 0600 file, does not parse, has an unknown shape, or
// belongs to another Bot of the same slug (a deleted Bot made again: `identity`) reads as `broken`
// with the reason, and the answerer then answers nothing for that Bot (readiness names why). An
// absent file is `none`: no rules.
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";

import { assertBotId, botIdentity } from "./bots.mjs";
import { BOT_SLUG } from "./botState.mjs";
import { ensureRoot, writeManaged } from "./fsguard.mjs";

export const RULES_VERSION = 1;
export const RULE_KINDS = Object.freeze(["edit", "command", "web-host", "destination", "handoff", "browser-site"]);
/** The one scope a handoff rule has in phase 1 (Fable r1 change 5: no `all`): chains the owner started by typing. */
export const HANDOFF_RULE_SCOPE = "owner-chains";
export const MAX_RULES_PER_BOT = 200;
/** A command rule's line, at most (bytes). */
export const MAX_COMMAND_BYTES = 1024;
/** The largest store file read (200 rules of a 1 KiB command and their origin, with room). */
export const MAX_RULES_FILE_BYTES = 1024 * 1024;
const RULE_ID = /^r_[0-9a-f]{16}$/;
/** Longest display label a rule keeps. */
const MAX_LABEL = 600;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;
/** A T3 thread or request id (runtime request ids carry %-escaped native refs and run past 300 characters). */
const SAFE_ID = /^[A-Za-z0-9:_.%-]{1,1024}$/;

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Why `site` is not a site a browser-site rule may name, or null: a registrable domain (psl.mjs,
 * checked where the rule is made) in lowercase ASCII, with a dot, no empty label, no
 * internationalized (`xn--`) label (lookalikes never match), never an IP address.
 */
export function browserSiteProblem(site) {
  if (typeof site !== "string" || !/^[a-z0-9.-]{1,253}$/.test(site)) return "not a lowercase ASCII host name";
  if (!site.includes(".") || site.split(".").some((label) => label === "")) return "not a full host name";
  if (/^[0-9.]+$/.test(site) || net.isIP(site)) return "an IP address, not a site";
  if (site.split(".").some((label) => label.startsWith("xn--"))) return "an internationalized name (lookalikes never match)";
  return null;
}

/** The store's directory (`paths.rulesDir`, config.mjs). */
export function rulesDir(paths) {
  if (typeof paths.rulesDir !== "string" || !path.isAbsolute(paths.rulesDir)) throw new Error("no rules dir in the launcher paths");
  return paths.rulesDir;
}

export const newRuleId = () => `r_${crypto.randomBytes(8).toString("hex")}`;

/** Why a kind's `match` is not one the matchers know, or null. */
function matchProblem(kind, match) {
  if (!isRecord(match)) return "no match";
  switch (kind) {
    case "edit":
      return typeof match.path === "string" && path.isAbsolute(match.path) && !match.path.includes("\0") && Object.keys(match).length === 1 ? null : "an edit rule names one absolute path";
    case "command":
      return typeof match.command === "string" && match.command.length > 0 && Buffer.byteLength(match.command) <= MAX_COMMAND_BYTES && typeof match.folder === "string" && path.isAbsolute(match.folder) && Object.keys(match).length === 2
        ? null
        : "a command rule names one command line and its Bot folder";
    case "web-host":
      return typeof match.host === "string" && /^[a-z0-9.-]{1,253}$/.test(match.host) && Number.isInteger(match.port) && match.port > 0 && match.port < 65536 && Object.keys(match).length === 2
        ? null
        : "a web-host rule names one host and port";
    case "handoff":
      // Kept in the SENDER's store (bound to its identity) for one direction: this Bot -> `to`,
      // bound to `to`'s identity too, so a later Bot on that slug never inherits the consent.
      return typeof match.to === "string" && BOT_SLUG.test(match.to) && typeof match.toIdentity === "string" && /^[0-9a-f]{12}$/.test(match.toIdentity) && match.scope === HANDOFF_RULE_SCOPE && Object.keys(match).length === 3
        ? null
        : "a handoff rule names one Bot, its identity, and the owner-chains scope";
    case "destination":
      return typeof match.app === "string" && typeof match.tool === "string" && typeof match.destinationId === "string" && /^[0-9a-f]{16}$/.test(match.destinationId) && Object.keys(match).length === 3
        ? null
        : "a destination rule names one app, tool and destination id";
    case "browser-site":
      // One site the Bot's browser may open without asking (docs/hld/computer-use.md phase 2):
      // the host consults it (supervisor.mjs siteAllowed); the answerer never answers its card.
      return browserSiteProblem(match.site) === null && Object.keys(match).length === 1 ? null : "a browser-site rule names one site";
    default:
      return `unknown kind ${String(kind)}`;
  }
}

/** Why `rule` is not a stored rule this launcher understands, or null. */
export function ruleProblem(rule) {
  if (!isRecord(rule)) return "not an object";
  const keys = new Set(["id", "kind", "match", "label", "createdAt", "origin", "uses", "lastUsedAt", "suspended"]);
  const extra = Object.keys(rule).find((key) => !keys.has(key));
  if (extra !== undefined) return `unknown key ${extra}`;
  if (typeof rule.id !== "string" || !RULE_ID.test(rule.id)) return "bad id";
  if (!RULE_KINDS.includes(rule.kind)) return `unknown kind ${String(rule.kind)}`;
  const match = matchProblem(rule.kind, rule.match);
  if (match !== null) return match;
  // `label`: a destination rule's line as its card showed it (the match holds only a salted id); display only, never matched.
  if (rule.label !== undefined && (typeof rule.label !== "string" || rule.label.length === 0 || rule.label.length > MAX_LABEL || /[\u0000-\u001f\u007f-\u009f]/.test(rule.label))) return "bad label";
  if (typeof rule.createdAt !== "string" || !ISO.test(rule.createdAt)) return "bad createdAt";
  const origin = rule.origin;
  if (!isRecord(origin) || typeof origin.threadId !== "string" || !SAFE_ID.test(origin.threadId) || typeof origin.requestId !== "string" || !SAFE_ID.test(origin.requestId)) return "bad origin";
  if (!Number.isInteger(rule.uses) || rule.uses < 0) return "bad uses";
  if (rule.lastUsedAt !== null && (typeof rule.lastUsedAt !== "string" || !ISO.test(rule.lastUsedAt))) return "bad lastUsedAt";
  if (rule.suspended !== undefined && (!isRecord(rule.suspended) || typeof rule.suspended.at !== "string" || !ISO.test(rule.suspended.at) || typeof rule.suspended.reason !== "string")) return "bad suspended";
  return null;
}

/**
 * The Bot's rules: `{ status: "none" }` (no file), `{ status: "ok", identity, rules }`, or
 * `{ status: "broken", reason }`. `identity`: the Bot's current botIdentity (bots.mjs); a store
 * written for another identity is broken (the slug was reused).
 */
export function readRules(paths, botId, { identity = null } = {}) {
  assertBotId(botId);
  const file = path.join(rulesDir(paths), `${botId}.json`);
  let stat;
  try {
    stat = fs.lstatSync(file);
  } catch (error) {
    if (error.code === "ENOENT") return { status: "none" };
    return { status: "broken", reason: `cannot stat (${error.code ?? error.message})` };
  }
  if (!stat.isFile()) return { status: "broken", reason: "not a regular file" };
  if ((stat.mode & 0o777) !== 0o600) return { status: "broken", reason: `mode ${(stat.mode & 0o777).toString(8)}, not 600` };
  if (typeof process.getuid === "function" && stat.uid !== process.getuid()) return { status: "broken", reason: "owned by another user" };
  if (stat.size > MAX_RULES_FILE_BYTES) return { status: "broken", reason: "too large" };
  let body;
  try {
    // O_NOFOLLOW: a link swapped in after the lstat is refused, not followed.
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
      body = JSON.parse(fs.readFileSync(fd, "utf8"));
    } finally {
      fs.closeSync(fd);
    }
  } catch (error) {
    return { status: "broken", reason: `does not parse (${error.message})` };
  }
  if (!isRecord(body) || body.version !== RULES_VERSION || body.botId !== botId || !Array.isArray(body.rules)) return { status: "broken", reason: "unknown shape" };
  if (typeof body.identity !== "string" || (identity !== null && body.identity !== identity)) return { status: "broken", reason: "written for another Bot of this name" };
  if (body.rules.length > MAX_RULES_PER_BOT) return { status: "broken", reason: `over ${MAX_RULES_PER_BOT} rules` };
  const ids = new Set();
  for (const rule of body.rules) {
    const problem = ruleProblem(rule);
    if (problem !== null) return { status: "broken", reason: `rule ${isRecord(rule) && typeof rule.id === "string" ? rule.id : "?"}: ${problem}` };
    if (ids.has(rule.id)) return { status: "broken", reason: `rule ${rule.id} twice` };
    ids.add(rule.id);
  }
  return { status: "ok", identity: body.identity, rules: body.rules };
}

/** Writes the Bot's rules (0600, atomic). Throws on a rule the reader would refuse. */
export function writeRules(paths, botId, { identity, rules }) {
  assertBotId(botId);
  if (typeof identity !== "string" || identity === "") throw new Error("a rules store names its Bot's identity");
  if (!Array.isArray(rules) || rules.length > MAX_RULES_PER_BOT) throw new Error(`at most ${MAX_RULES_PER_BOT} rules`);
  for (const rule of rules) {
    const problem = ruleProblem(rule);
    if (problem !== null) throw new Error(`rule ${rule?.id ?? "?"}: ${problem}`);
  }
  const dir = ensureRoot(rulesDir(paths));
  writeManaged(dir, [`${botId}.json`], `${JSON.stringify({ version: RULES_VERSION, botId, identity, rules }, null, 2)}\n`, { mode: 0o600 });
}

// ---- the audit: every rule created, used, suspended, revoked or refused -------------------------
//
// `<state>/rules/<botId>.audit.jsonl`, one JSON line per event, each carrying `seq` and `prev` (the
// SHA-256 of the previous line, null for the first); `<botId>.head.json` (0600) holds the last
// line's `seq` and hash, rewritten after every append. The launcher is the only writer (its
// single-instance lock). A chain that does not verify against its head (a line changed, removed,
// reordered or cut, or a head that does not match) is `altered`, and the answerer then answers
// nothing for that Bot: the chain makes tampering visible, failing closed makes it inert.

const lineHash = (line) => `sha256:${crypto.createHash("sha256").update(line).digest("hex")}`;
const auditFile = (paths, botId) => path.join(rulesDir(paths), `${botId}.audit.jsonl`);
const headFile = (paths, botId) => path.join(rulesDir(paths), `${botId}.head.json`);
/** The largest audit read for a check (a busy Bot's year of rule uses, with room). */
export const MAX_AUDIT_BYTES = 32 * 1024 * 1024;

function readPrivate(file, maxBytes, { bytes = false } = {}) {
  let stat;
  try {
    stat = fs.lstatSync(file);
  } catch (error) {
    if (error.code === "ENOENT") return { missing: true };
    return { problem: `cannot stat ${path.basename(file)} (${error.code ?? error.message})` };
  }
  if (!stat.isFile()) return { problem: `${path.basename(file)} is not a regular file` };
  if ((stat.mode & 0o777) !== 0o600) return { problem: `${path.basename(file)} mode ${(stat.mode & 0o777).toString(8)}, not 600` };
  if (stat.size > maxBytes) return { problem: `${path.basename(file)} too large` };
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    return bytes ? { bytes: fs.readFileSync(fd) } : { text: fs.readFileSync(fd, "utf8") };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * The audit's lines read and chained, from `from` (`{ count, prev }`: the lines before `text`, and
 * the hash of the last of them): `{ entries, prev }` or `{ reason }`. A left fold, so the state after
 * a run of bytes depends on those bytes alone.
 */
function chainLines(text, from) {
  const lines = text.split("\n");
  if (lines.at(-1) !== "") return { reason: "the last line is cut" };
  lines.pop();
  ruleAuditWork.lines += lines.length;
  const entries = [];
  let prev = from.prev;
  for (const [offset, line] of lines.entries()) {
    const index = from.count + offset;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      return { reason: `line ${index + 1} does not parse` };
    }
    if (!isRecord(entry) || entry.seq !== index || entry.prev !== prev) return { reason: `line ${index + 1} breaks the chain` };
    prev = lineHash(line);
    entries.push(deepFreeze(entry));
  }
  return { entries, prev };
}

function deepFreeze(value) {
  if (value !== null && typeof value === "object") {
    for (const inner of Object.values(value)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
}

/**
 * The bytes of each audit whose lines last chained, with what they chained to (audit file ->
 * `{ bytes, entries, prev }`), so a read of a file that only grew chains only the new lines. Every
 * read still reads the whole file and compares those bytes with the remembered ones byte for byte:
 * any other change (a line edited, cut, removed or reordered, the file replaced) chains the whole
 * file again, as every read did before. The head is read and checked on every read. Audits over
 * MAX_REMEMBERED_AUDIT_BYTES are not remembered (each read chains them whole).
 */
const chainedAudits = new Map();
export const MAX_REMEMBERED_AUDIT_BYTES = 4 * 1024 * 1024;
/** Lines chained so far (tests count the work a read does). */
export const ruleAuditWork = { lines: 0 };

/**
 * The Bot's audit, checked: `{ status: "none" }` (nothing yet), `{ status: "verified", entries,
 * head }` or `{ status: "altered", reason }`. `entries` are frozen (they may be shared by reads).
 */
export function readRuleAudit(paths, botId) {
  assertBotId(botId);
  const file = auditFile(paths, botId);
  const audit = readPrivate(file, MAX_AUDIT_BYTES, { bytes: true });
  const head = readPrivate(headFile(paths, botId), 4096);
  if (audit.problem) return { status: "altered", reason: audit.problem };
  if (head.problem) return { status: "altered", reason: head.problem };
  if (audit.missing && head.missing) return { status: "none" };
  if (audit.missing || head.missing) return { status: "altered", reason: audit.missing ? "the audit is gone but its head is not" : "the audit has no head" };
  let recorded;
  try {
    recorded = JSON.parse(head.text);
  } catch {
    return { status: "altered", reason: "the head does not parse" };
  }
  const known = chainedAudits.get(file);
  // The remembered bytes are a prefix of the file's bytes now, byte for byte: chain only what follows.
  const grew = known !== undefined && audit.bytes.subarray(0, known.bytes.length).equals(known.bytes);
  const chained = grew
    ? chainLines(audit.bytes.subarray(known.bytes.length).toString("utf8"), { count: known.entries.length, prev: known.prev })
    : chainLines(audit.bytes.toString("utf8"), { count: 0, prev: null });
  if (chained.reason !== undefined) return { status: "altered", reason: chained.reason };
  const entries = grew ? (chained.entries.length === 0 ? known.entries : Object.freeze([...known.entries, ...chained.entries])) : Object.freeze(chained.entries);
  if (audit.bytes.length <= MAX_REMEMBERED_AUDIT_BYTES) chainedAudits.set(file, { bytes: audit.bytes, entries, prev: chained.prev });
  else chainedAudits.delete(file);
  const prev = chained.prev;
  if (!isRecord(recorded) || recorded.seq !== entries.length - 1 || recorded.hash !== prev) return { status: "altered", reason: "the chain does not end at its recorded head" };
  return { status: "verified", entries, head: { seq: recorded.seq, hash: recorded.hash } };
}

/** Appends one event (`{ event, … }`) to the Bot's audit, after checking the chain so far. Throws when it is altered. */
export function appendRuleAudit(paths, botId, event, { now = () => new Date() } = {}) {
  const current = readRuleAudit(paths, botId);
  if (current.status === "altered") throw new Error(`the rules audit is altered (${current.reason})`);
  const seq = current.status === "none" ? 0 : current.head.seq + 1;
  const prev = current.status === "none" ? null : current.head.hash;
  const line = JSON.stringify({ seq, prev, at: now().toISOString(), ...event });
  const dir = ensureRoot(rulesDir(paths));
  const fd = fs.openSync(auditFile(paths, botId), fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW, 0o600);
  try {
    fs.writeSync(fd, `${line}\n`);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  writeManaged(dir, [`${botId}.head.json`], `${JSON.stringify({ seq, hash: lineHash(line) })}\n`, { mode: 0o600 });
  return { seq };
}

// ---- changes, each audited ------------------------------------------------------------------------

const nowIso = () => new Date().toISOString();

/**
 * Whether the answerer may use the Bot's rules now: `{ ok: true, rules }` or `{ ok: false,
 * reason }` (a broken store or an altered audit: answer nothing, readiness says why).
 */
export function usableRules(paths, botId, { identity }) {
  const store = readRules(paths, botId, { identity });
  if (store.status === "none") return { ok: true, rules: [] };
  if (store.status === "broken") return { ok: false, reason: `the rules store is broken (${store.reason})` };
  const audit = readRuleAudit(paths, botId);
  if (audit.status === "altered") return { ok: false, reason: `the rules audit is altered (${audit.reason})` };
  return { ok: true, rules: store.rules };
}

/**
 * Adds a rule (kind and match already qualified by the caller), audited `created`; `nextTime`: it
 * came from "Allow next time" on a card nobody could answer any more (the audit says so).
 */
export function addRule(paths, botId, { identity, kind, match, origin, label = undefined, nextTime = false }) {
  const store = readRules(paths, botId, { identity });
  if (store.status === "broken") throw new Error(`the rules store is broken (${store.reason})`);
  const audit = readRuleAudit(paths, botId);
  if (audit.status === "altered") throw new Error(`the rules audit is altered (${audit.reason})`);
  const rules = store.status === "ok" ? store.rules : [];
  const same = rules.find((rule) => rule.kind === kind && JSON.stringify(rule.match) === JSON.stringify(match));
  if (same !== undefined) return { rule: same, existing: true };
  if (rules.length >= MAX_RULES_PER_BOT) throw new Error(`this Bot has ${MAX_RULES_PER_BOT} rules already`);
  const rule = { id: newRuleId(), kind, match, ...(label === undefined ? {} : { label }), createdAt: nowIso(), origin: { threadId: origin.threadId, requestId: origin.requestId }, uses: 0, lastUsedAt: null };
  const problem = ruleProblem(rule);
  if (problem !== null) throw new Error(`rule ${rule.id}: ${problem}`);
  // Audit first (step 2 review): a rule is never in the store without its `created` line. A store
  // write that then fails is recorded too, so the audit never shows a rule the store lacks as live.
  appendRuleAudit(paths, botId, { event: "created", ruleId: rule.id, kind, match, threadId: origin.threadId, requestId: origin.requestId, ...(nextTime ? { nextTime: true } : {}) });
  try {
    writeRules(paths, botId, { identity, rules: [...rules, rule] });
  } catch (error) {
    try {
      appendRuleAudit(paths, botId, { event: "revoked", ruleId: rule.id, by: "store-write-failed" });
    } catch {
      // the first error is the one to report
    }
    throw error;
  }
  return { rule, existing: false };
}

function updateRule(paths, botId, { identity, ruleId }, change, event) {
  const store = readRules(paths, botId, { identity });
  if (store.status !== "ok") throw new Error(store.status === "none" ? "no such rule" : `the rules store is broken (${store.reason})`);
  const index = store.rules.findIndex((rule) => rule.id === ruleId);
  if (index < 0) throw new Error("no such rule");
  const next = change(store.rules[index]);
  const rules = next === null ? store.rules.filter((_, at) => at !== index) : store.rules.map((rule, at) => (at === index ? next : rule));
  // The event first: a change is never unrecorded (an altered audit refuses it).
  appendRuleAudit(paths, botId, { ruleId, ...event });
  writeRules(paths, botId, { identity, rules });
  return next;
}

/**
 * A use: the answerer allowed `requestId` by the rule. Refused (throws, nothing recorded or
 * answered) when the rule is suspended now: one suspended while the answerer read the card (the
 * few seconds `consider` may wait) never answers it (step 2 review). `dailyCap` (Fable round 1
 * change 8, step 4 review): refused too once the rule has `dailyCap` uses in the last 24 hours,
 * every use, or with `capUnattendedOnly` only those in routine runs (counted in the audit, in the
 * same synchronous step as the record: no two uses race past it). `unattended`: the card was a
 * routine run's (the audit says so).
 */
export function recordRuleUse(paths, botId, { identity, ruleId, threadId, requestId, summary, dailyCap = null, capUnattendedOnly = false, unattended = false }) {
  return updateRule(
    paths,
    botId,
    { identity, ruleId },
    (rule) => {
      if (rule.suspended !== undefined) throw new Error("the rule is suspended");
      if (dailyCap !== null) {
        const used = usesSince(paths, botId, ruleId, Date.now() - 24 * 60 * 60 * 1000, { unattendedOnly: capUnattendedOnly });
        if (used >= dailyCap) throw new Error(`the rule's daily cap is reached (${used} ${capUnattendedOnly ? "uses in routines" : "uses"} in the last 24 hours)`);
      }
      return { ...rule, uses: rule.uses + 1, lastUsedAt: nowIso() };
    },
    { event: "used", threadId, requestId, summary, ...(unattended ? { unattended: true } : {}) },
  );
}

/** Revoke: the rule is gone (audited). */
export function revokeRule(paths, botId, { identity, ruleId, by = "user" }) {
  updateRule(paths, botId, { identity, ruleId }, () => null, { event: "revoked", by });
}

/** Suspend (a user's Deny lost the race to the rule, or the user paused it) and resume. */
export function suspendRule(paths, botId, { identity, ruleId, reason, requestId = null }) {
  return updateRule(paths, botId, { identity, ruleId }, (rule) => ({ ...rule, suspended: { at: nowIso(), reason } }), { event: "suspended", reason, requestId });
}
export function resumeRule(paths, botId, { identity, ruleId }) {
  return updateRule(
    paths,
    botId,
    { identity, ruleId },
    (rule) => {
      const { suspended: _suspended, ...rest } = rule;
      return rest;
    },
    { event: "resumed" },
  );
}

/** The requests rules allowed in one thread (newest last), from the audit: the feed's "Allowed by rule". */
/**
 * How many times rule `ruleId` was used at or after `since` (epoch ms), by the audit (`unattendedOnly`:
 * only in routine runs); Infinity when the audit is not verified (fail closed).
 */
export function usesSince(paths, botId, ruleId, since, { unattendedOnly = false } = {}) {
  const audit = readRuleAudit(paths, botId);
  if (audit.status !== "verified") return Infinity;
  return audit.entries.filter((entry) => entry.event === "used" && entry.ruleId === ruleId && Date.parse(entry.at) >= since && (!unattendedOnly || entry.unattended === true)).length;
}

export function ruleUses(paths, botId, { threadId = null } = {}) {
  const audit = readRuleAudit(paths, botId);
  if (audit.status !== "verified") return [];
  return audit.entries
    .filter((entry) => entry.event === "used" && (threadId === null || entry.threadId === threadId))
    .map((entry) => ({ ruleId: entry.ruleId, threadId: entry.threadId, requestId: entry.requestId, summary: typeof entry.summary === "string" ? entry.summary : null, at: entry.at }));
}

// ---- browser-site rules: what the computer host consults -----------------------------------------

/**
 * `siteAllowed(botId, site)` for the computer host: whether an active browser-site rule of the Bot
 * names `site`, from usableRules (a broken store or an altered audit allows nothing). Only for the
 * Bots `isClaudeBot(botId)` says (saved rules are Claude Bots'). Each Bot's answer is cached by its
 * identity and the store's and the audit head's mtime and size, so a change (a rule made, revoked
 * or suspended, a file altered) is seen at the next call. Fails closed on any error.
 */
export function createSiteAllowed(paths, { isClaudeBot, identityOf = (botId) => botIdentity(paths, botId) }) {
  /** botId -> { key, sites: Set } */
  const cache = new Map();
  const statKey = (file) => {
    try {
      const stat = fs.lstatSync(file);
      return `${stat.mtimeMs}:${stat.size}:${stat.ino}`;
    } catch (error) {
      return error.code === "ENOENT" ? "none" : `error:${error.code}`;
    }
  };
  return (botId, site) => {
    try {
      if (typeof site !== "string" || browserSiteProblem(site) !== null) return false;
      if (isClaudeBot(botId) !== true) return false;
      const identity = identityOf(botId);
      if (typeof identity !== "string" || identity === "") return false;
      const key = `${identity}|${statKey(path.join(rulesDir(paths), `${botId}.json`))}|${statKey(headFile(paths, botId))}|${statKey(auditFile(paths, botId))}`;
      let entry = cache.get(botId);
      if (entry === undefined || entry.key !== key) {
        const usable = usableRules(paths, botId, { identity });
        const sites = new Set(usable.ok ? usable.rules.filter((rule) => rule.kind === "browser-site" && rule.suspended === undefined).map((rule) => rule.match.site) : []);
        entry = { key, sites };
        cache.set(botId, entry);
      }
      return entry.sites.has(site);
    } catch {
      return false;
    }
  };
}

/**
 * Sign out's "Also forget the sites this Bot may use": revokes every browser-site rule of the Bot,
 * each audited (`by: "sign-out"`). Returns how many. No store: 0; a broken store or altered audit throws.
 */
export function forgetSiteRules(paths, botId, { identity }) {
  const store = readRules(paths, botId, { identity });
  if (store.status === "none") return 0;
  if (store.status === "broken") throw new Error(`the rules store is broken (${store.reason})`);
  let forgot = 0;
  for (const rule of store.rules) {
    if (rule.kind !== "browser-site") continue;
    revokeRule(paths, botId, { identity, ruleId: rule.id, by: "sign-out" });
    forgot += 1;
  }
  return forgot;
}

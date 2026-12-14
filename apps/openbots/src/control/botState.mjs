// A structural check of BotState bodies (packages/bot-kit/src/domain/botState.ts), in plain JS.
// bot-kit decodes the full Effect schema on read (defaults, cross-field rules such as "an
// imported Bot records its planDigest"); the launcher is the trust boundary for shape and size:
// known top-level keys, the types and caps bot-kit expects, plain small JSON. The value is
// returned unchanged (never reordered or defaulted).
import * as fs from "node:fs";
import * as path from "node:path";

import { kitAssetFile } from "../kit.mjs";
import { GuardError } from "./fsguard.mjs";

export const MAX_BOT_STATE_BYTES = 64 * 1024;

/** Text limits shared with bot-kit and bot-web: one file, one value everywhere (B11). */
const LIMITS = JSON.parse(fs.readFileSync(kitAssetFile("bot-kit/domain/limits.json"), "utf8"));
/** A roster section (bot-kit SECTION_MAX). */
export const SECTION_MAX = LIMITS.sectionMax;
/** A roster tag (bot-kit TAG_MAX). */
export const TAG_MAX = LIMITS.tagMax;
/** The longest section an older launcher stored: it may stay as it is, but no new one that long. */
const STORED_SECTION_MAX = 80;

/**
 * Bots run ONLY on the two locked-down instances, `claude-bots` and `codex-bots`
 * (docs/hld/codex-bots.md), plus the fake agent on a dev launcher: `fake`, or a worktree's own
 * `fake-wt-<hash>[-pid]` (t3-adapter botsInstance.ts BOTS_PROVIDER_INSTANCE_ID /
 * FAKE_PROVIDER_INSTANCE_ID / WORKTREE_FAKE_INSTANCE and codexBots.ts CODEX_BOTS_INSTANCE_ID,
 * checked equal by the tests). Never the user's own `claudeAgent` or `codex` instance.
 */
export const BOTS_INSTANCE_ID = "claude-bots";
export const CODEX_BOTS_INSTANCE_ID = "codex-bots";
export const FAKE_INSTANCE_ID = "fake";
export const WORKTREE_FAKE_INSTANCE = /^fake-wt-[0-9a-f]{8}(?:-\d+)?$/;
export const PROVIDER_NOT_ALLOWED = "provider_not_allowed";
const providerAllowed = (instanceId, dev) =>
  instanceId === BOTS_INSTANCE_ID ||
  instanceId === CODEX_BOTS_INSTANCE_ID ||
  (dev === true && (instanceId === FAKE_INSTANCE_ID || WORKTREE_FAKE_INSTANCE.test(instanceId)));
export const MAX_DEPTH = 8;

/** Local folder slug (primitives.ts Slug): also the control API's botId. */
export const BOT_SLUG = /^[a-z0-9][a-z0-9-]{0,47}$/;
/** T3 ids (environment, project, thread, scheduled task): opaque, but plain. */
const T3_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
/** primitives.ts Id: a kebab-case spec id. */
const SPEC_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** primitives.ts INTEGRITY: canonical base64 sha256 (one spelling per digest). */
const INTEGRITY = /^sha256-[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/;
const COMMIT = /^[0-9a-f]{40}$/;
/** botSpec.ts AppSlug and ConnectorToolName. */
const APP_SLUG = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const TOOL_NAME = /^[a-z0-9][a-z0-9_]{0,63}$/;
const ISO_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(?:Z|[+-](\d{2}):(\d{2}))$/;
/** primitives.ts UNSAFE_TEXT: controls, line/paragraph separators, bidi controls, the tag block. */
const UNSAFE_TEXT = /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}\u{E0000}-\u{E007F}]/u;
/**
 * Invisible characters bot-kit strips from names and refuses in a section or tag (hidden.ts):
 * format characters (zero-width, soft hyphen…) but the emoji joiner ZWJ, fillers, the braille
 * blank, Khmer inherent vowels, and variation selectors but the emoji/text style ones.
 */
const HIDDEN_IN_LINE = /(?!\u200d)[\p{Cf}\u115f\u1160\u3164\uffa0\u2800\u17b4\u17b5\ufe00-\ufe0d\u{E0100}-\u{E01EF}]/u;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const SOURCE_KINDS = ["authored", "template", "file", "url", "git", "registry", "import"];
const SIGNER_KINDS = ["ssh", "sigstore"];
const TRUST_ORIGINS = ["authored", "imported"];
const TOOL_CLASSES = ["read", "write", "outbound", "destructive", "financial"];
const AUDIENCES = ["private", "owner-shared", "room", "public"];
/** botState.ts INTRO_STATUSES: the creation intro turn. */
const INTRO_STATUSES = ["pending", "sent", "skipped"];
/** botState.ts FIRST_RUN_STEPS: OpenBot's scripted first run. */
const FIRST_RUN_STEPS = ["name", "bot-name", "done"];
/** botState.ts OFFER_OUTCOMES and MAX_OFFER_MARKS: offers the owner turned down (bots/primary.ts). */
const OFFER_OUTCOMES = ["not-now", "dismissed"];
const MAX_OFFER_MARKS = 64;

const TOP_LEVEL_KEYS = [
  "stateVersion",
  "slug",
  "environmentId",
  "projectId",
  "workspaceRoot",
  "homeThreadId",
  "previousThreadIds",
  "chatThreadIds",
  "placement",
  "primary",
  "providerInstanceId",
  "model",
  "install",
  "trust",
  "routines",
  "grants",
  "generated",
  "memory",
  "rooms",
  "usage",
  "knownDestinations",
  "intro",
  "firstRun",
  "computer",
  "offers",
  "voice",
  "templateUpdate",
  "fallback",
  "createdAt",
  "updatedAt",
];

/** chat/destination.ts knownDestinationId: 16 hex digits of a destination key's SHA-256 (no addresses). */
const KNOWN_DESTINATION = /^[0-9a-f]{16}$/;
/** chat/destination.ts MAX_KNOWN_DESTINATIONS. */
export const MAX_KNOWN_DESTINATIONS = 500;

const fail = (where, problem) => {
  throw new GuardError(400, `${where || "state"}: ${problem}`);
};
const at = (base, key) =>
  typeof key === "number" ? `${base}[${key}]` : /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? (base ? `${base}.${key}` : key) : `${base}[${JSON.stringify(key)}]`;
const isRecord = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));

/** primitives.ts isIsoDateTime: a real calendar date-time, UTC "Z" or a ±HH:MM offset. */
export function isIsoDateTime(value) {
  const match = typeof value === "string" ? ISO_DATE_TIME.exec(value) : null;
  if (match === null) return false;
  const part = (index) => Number(match[index] ?? "0");
  const year = part(1);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][part(2) - 1];
  return daysInMonth !== undefined && part(3) >= 1 && part(3) <= daysInMonth && part(4) <= 23 && part(5) <= 59 && part(6) <= 59 && part(7) <= 23 && part(8) <= 59;
}

/**
 * Plain, small JSON: objects and arrays at most MAX_DEPTH levels deep, no prototype-ish keys,
 * at most MAX_BOT_STATE_BYTES serialized. Iterative, so hostile nesting cannot overflow the stack.
 */
function assertPlainJson(value) {
  const stack = [{ value, where: "", depth: 1 }];
  while (stack.length > 0) {
    const { value: current, where, depth } = stack.pop();
    if (current === null || typeof current === "boolean" || typeof current === "string") continue;
    if (typeof current === "number") {
      if (!Number.isFinite(current)) fail(where, "must be a finite number");
      continue;
    }
    if (typeof current !== "object" || !(Array.isArray(current) || isRecord(current))) fail(where, "must be plain JSON");
    if (depth > MAX_DEPTH) fail(where, `nests deeper than ${MAX_DEPTH} levels`);
    if (Array.isArray(current)) {
      current.forEach((item, index) => stack.push({ value: item, where: at(where, index), depth: depth + 1 }));
    } else {
      for (const key of Object.keys(current)) {
        if (FORBIDDEN_KEYS.has(key)) fail(where, `the key "${key}" is not allowed`);
        stack.push({ value: current[key], where: at(where, key), depth: depth + 1 });
      }
    }
  }
  if (Buffer.byteLength(JSON.stringify(value), "utf8") > MAX_BOT_STATE_BYTES) fail("", `is larger than ${MAX_BOT_STATE_BYTES} bytes of JSON`);
}

// Field checks: each takes (value, where) and throws a GuardError naming `where`.
const string = (max, { line = false } = {}) => (value, where) => {
  if (typeof value !== "string") fail(where, "must be a string");
  if (value.length > max) fail(where, `must be at most ${max} characters`);
  if (line && UNSAFE_TEXT.test(value)) fail(where, "must be a single line without control, line-separator or bidi characters");
  if (line && HIDDEN_IN_LINE.test(value)) fail(where, "must not contain invisible characters");
};
const pattern = (regExp, expected) => (value, where) => {
  if (typeof value !== "string" || !regExp.test(value)) fail(where, `must be ${expected}`);
};
const oneOf = (values) => (value, where) => {
  if (!values.includes(value)) fail(where, `must be one of ${values.join(", ")}`);
};
const boolean = (value, where) => {
  if (typeof value !== "boolean") fail(where, "must be a boolean");
};
const isoDateTime = (value, where) => {
  if (!isIsoDateTime(value)) fail(where, 'must be an ISO-8601 date-time like "2026-10-14T07:30:00Z"');
};
const nonNegativeInt = (value, where) => {
  if (!Number.isInteger(value) || value < 0) fail(where, "must be a non-negative integer");
};
/** botState.ts BotIntro.attempt: the highest intro attempt whose ids were used. */
const introAttempt = (value, where) => {
  if (!Number.isInteger(value) || value < 1 || value > 9999) fail(where, "must be a whole number from 1 to 9999");
};
/** botState.ts TemplateRevisionNumber: a template's revision, 1 to 10000. */
const templateRevisionNumber = (value, where) => {
  if (!Number.isInteger(value) || value < 1 || value > 10_000) fail(where, "must be a whole number from 1 to 10000");
};
const nullOr = (check) => (value, where) => {
  if (value !== null) check(value, where);
};
const slug = pattern(BOT_SLUG, "a slug: up to 48 lowercase letters, digits and '-'");
const t3Id = pattern(T3_ID, "an id (up to 128 letters, digits, '.', '_', ':' or '-')");
const integrity = pattern(INTEGRITY, 'a sha256 digest like "sha256-<44 base64 characters>"');

const object = (value, where) => {
  if (!isRecord(value)) fail(where, "must be an object");
};
const array = (max, item) => (value, where) => {
  if (!Array.isArray(value)) fail(where, "must be an array");
  if (value.length > max) fail(where, `must have at most ${max} items`);
  value.forEach((entry, index) => item(entry, at(where, index)));
};
const record = (max, item, key) => (value, where) => {
  object(value, where);
  const keys = Object.keys(value);
  if (keys.length > max) fail(where, `must have at most ${max} entries`);
  for (const name of keys) {
    key?.(name, at(where, name));
    item(value[name], at(where, name));
  }
};
/** An object with these fields (required unless listed in `optional`); unknown keys pass (bot-kit ignores them), unless `strict`. */
const struct = (fields, { optional = [], strict = false } = {}) => (value, where) => {
  object(value, where);
  if (strict) {
    for (const name of Object.keys(value)) if (!Object.hasOwn(fields, name)) fail(at(where, name), "unknown key");
  }
  for (const [name, check] of Object.entries(fields)) {
    if (!Object.hasOwn(value, name) || value[name] === undefined) {
      if (!optional.includes(name)) fail(at(where, name), "is required");
      continue;
    }
    check(value[name], at(where, name));
  }
};
const keyLength = (max) => (name, where) => {
  if (name.length === 0 || name.length > max) fail(where, `keys must be 1-${max} characters`);
};

const placement = struct(
  { section: nullOr(string(STORED_SECTION_MAX, { line: true })), pinned: boolean, hidden: boolean, label: nullOr(string(TAG_MAX, { line: true })) },
  { optional: ["label"], strict: true },
);

const install = struct(
  {
    source: struct(
      { kind: oneOf(SOURCE_KINDS), uri: string(2048), commit: pattern(COMMIT, "a full 40-character git commit id") },
      { optional: ["uri", "commit"] },
    ),
    specId: (value, where) => {
      pattern(SPEC_ID, 'a kebab-case id like "inbox-triage"')(value, where);
      string(48)(value, where);
    },
    version: string(64),
    integrity,
    signer: struct({
      kind: oneOf(SIGNER_KINDS),
      identity: string(200, { line: true }),
      fingerprint: string(200, { line: true }),
      verifiedAt: isoDateTime,
    }),
    planDigest: integrity,
    consentedAt: isoDateTime,
    installedAt: isoDateTime,
    baseFiles: record(Number.MAX_SAFE_INTEGER, integrity),
    /** A template Bot's template revision (bot-kit bots/templateUpdate.ts). */
    templateRevision: templateRevisionNumber,
  },
  { optional: ["integrity", "signer", "planDigest", "consentedAt", "baseFiles", "templateRevision"] },
);

/**
 * The last template update, kept for its Undo (bot-kit botState.ts TemplateUpdateRecord): what each
 * part held before and the digest of what the update wrote. At most the template's few parts.
 */
const templateUpdate = struct(
  {
    at: isoDateTime,
    from: nullOr(templateRevisionNumber),
    to: templateRevisionNumber,
    previous: struct(
      {
        soul: string(20_000),
        rules: string(20_000),
        routines: record(16, struct({ taskId: t3Id, prompt: string(8_000), spec: string(8_000) }, { optional: ["spec"], strict: true }), keyLength(48)),
      },
      { optional: ["soul", "rules", "routines"], strict: true },
    ),
    applied: struct({ soul: integrity, rules: integrity, routines: record(16, integrity, keyLength(48)) }, { optional: ["soul", "rules", "routines"], strict: true }),
  },
  { strict: true },
);

const grant = (value, where) => {
  struct(
    {
      app: pattern(APP_SLUG, 'an app slug like "gmail"'),
      account: string(128),
      classes: (classes, classesWhere) => {
        array(TOOL_CLASSES.length, oneOf(TOOL_CLASSES))(classes, classesWhere);
        if (classes.length === 0) fail(classesWhere, `must name at least one of ${TOOL_CLASSES.join(", ")}`);
        if (new Set(classes).size !== classes.length) fail(classesWhere, "must not repeat a class");
      },
      tools: array(64, pattern(TOOL_NAME, 'a snake_case tool name like "gmail_create_draft"')),
      grantedAt: isoDateTime,
    },
    { optional: ["account", "tools", "grantedAt"] },
  )(value, where);
};

/** One fallback model (bot-kit domain BotFallbackModel): an instance, a model, up to 8 effort options. */
const fallbackModel = struct(
  {
    instanceId: string(128, { line: true }),
    model: string(200, { line: true }),
    options: array(8, struct({ id: string(64, { line: true }), value: (value, where) => (typeof value === "boolean" ? undefined : string(64, { line: true })(value, where)) }, { strict: true })),
  },
  { optional: ["options"], strict: true },
);
const offerMark = struct(
  {
    offer: (value, where) => {
      pattern(SPEC_ID, 'a kebab-case id like "look-ahead"')(value, where);
      string(48)(value, where);
    },
    outcome: oneOf(OFFER_OUTCOMES),
    at: isoDateTime,
  },
  { strict: true },
);

const FIELDS = {
  stateVersion: (value, where) => {
    if (value !== 1) fail(where, "must be 1");
  },
  slug,
  environmentId: t3Id,
  projectId: t3Id,
  workspaceRoot: (value, where) => {
    string(4096)(value, where);
    if (value.includes("\0")) fail(where, "must not contain NUL");
    if (!path.isAbsolute(value)) fail(where, "must be an absolute path");
  },
  homeThreadId: nullOr(t3Id),
  previousThreadIds: array(1000, t3Id),
  /** Side chats bot-web made (docs/hld/side-chats.md): their T3 logs go with the Bot. */
  chatThreadIds: array(1000, t3Id),
  placement,
  primary: boolean,
  providerInstanceId: nullOr(string(128)),
  model: nullOr(string(200)),
  install,
  trust: struct({ origin: oneOf(TRUST_ORIGINS), promotedAt: isoDateTime }, { optional: ["promotedAt"] }),
  routines: record(64, struct({ scheduledTaskId: t3Id })),
  grants: array(64, grant),
  generated: record(64, integrity, keyLength(200)),
  memory: struct({ audiences: record(512, oneOf(AUDIENCES), keyLength(200)) }, { optional: ["audiences"] }),
  rooms: array(256, object),
  usage: struct({ windowStartedAt: isoDateTime, runs: nonNegativeInt, tokens: nonNegativeInt }, { optional: ["tokens"] }),
  /** Where the Bot sent before (draft cards flag a first send), as hashes only. */
  knownDestinations: (value, where) => {
    array(MAX_KNOWN_DESTINATIONS, pattern(KNOWN_DESTINATION, "16 lowercase hex digits"))(value, where);
    if (new Set(value).size !== value.length) fail(where, "must not repeat an id");
  },
  intro: struct({ status: oneOf(INTRO_STATUSES), at: isoDateTime, messageId: t3Id, attempt: introAttempt }, { optional: ["at", "messageId", "attempt"], strict: true }),
  firstRun: struct(
    { script: oneOf(["openbot"]), step: oneOf(FIRST_RUN_STEPS), ownerName: string(80, { line: true }), botName: string(80, { line: true }), skipped: boolean, noticed: string(400, { line: true }), at: isoDateTime },
    { optional: ["ownerName", "botName", "skipped", "noticed", "at"], strict: true },
  ),
  /**
   * The Bot's own browser (docs/hld/computer-use.md): on or off. Launcher-owned: only
   * `PUT /v1/bots/:bot/computer` (computer/enable.mjs) changes it; a state PUT keeps what is stored.
   * Absent on older states: off. `changedAt`: when it last switched (absent on older states).
   */
  computer: struct({ enabled: boolean, changedAt: isoDateTime }, { optional: ["changedAt"], strict: true }),
  /** Offers the owner turned down (Not now, Dismiss), one mark per offer. */
  offers: (value, where) => {
    array(MAX_OFFER_MARKS, offerMark)(value, where);
    if (new Set(value.map((mark) => mark.offer)).size !== value.length) fail(where, "must not repeat an offer");
  },
  /** The Bot's reading voice for Read aloud (bot-kit voice/voices.ts): a device voice's name and language. */
  voice: struct({ name: string(200, { line: true }), lang: string(35, { line: true }) }, { strict: true }),
  templateUpdate,
  /** The fallback models the owner picked, in order (docs/design/fallback.md): 1 to 5, distinct. Absent: none. */
  fallback: (value, where) => {
    struct({ kind: oneOf(["list"]), models: array(5, fallbackModel) }, { strict: true })(value, where);
    if (value.models.length === 0) fail(`${where}.models`, "must name at least one model");
    if (new Set(value.models.map((entry) => `${entry.instanceId} ${entry.model}`)).size !== value.models.length) fail(`${where}.models`, "must not repeat a model");
  },
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
};
const OPTIONAL = ["previousThreadIds", "chatThreadIds", "routines", "grants", "generated", "memory", "rooms", "usage", "knownDestinations", "intro", "firstRun", "computer", "offers", "voice", "templateUpdate", "fallback"];

/**
 * Returns `value` unchanged when it has BotState's shape; otherwise throws GuardError(400,
 * "<path>: <problem>"). A write (`write: { storedSection, storedProvider, dev }`) also holds a
 * section to SECTION_MAX, and refuses (409 provider_not_allowed) a provider instance Bots may not
 * run on, unless it is the value already stored: pinning or hiding such a Bot never fails on it,
 * and no new over-long section or disallowed provider gets in (moving it is the way out).
 */
export function validateBotState(value, { write } = {}) {
  if (!isRecord(value)) fail("", "must be a JSON object");
  assertPlainJson(value);
  for (const key of Object.keys(value)) {
    if (!TOP_LEVEL_KEYS.includes(key)) fail(at("", key), "unknown key");
  }
  struct(FIELDS, { optional: OPTIONAL })(value, "");
  const section = value.placement.section;
  if (write !== undefined && typeof section === "string" && section.length > SECTION_MAX && section !== write.storedSection) {
    fail("placement.section", `must be at most ${SECTION_MAX} characters`);
  }
  const provider = value.providerInstanceId;
  if (write !== undefined && typeof provider === "string" && !providerAllowed(provider, write.dev) && provider !== write.storedProvider) {
    throw new GuardError(
      409,
      `providerInstanceId: Bots run only on "${BOTS_INSTANCE_ID}" or "${CODEX_BOTS_INSTANCE_ID}"${write.dev === true ? ` (or "${FAKE_INSTANCE_ID}" on a dev launcher)` : ""}, not "${provider}"`,
      PROVIDER_NOT_ALLOWED,
    );
  }
  // A fallback model runs a Bot as much as its own model does: the same instances only.
  for (const [index, entry] of (value.fallback?.models ?? []).entries()) {
    if (write !== undefined && !providerAllowed(entry.instanceId, write.dev)) {
      throw new GuardError(409, `fallback.models[${index}].instanceId: a fallback runs only on the Bots' own providers, not "${entry.instanceId}"`, PROVIDER_NOT_ALLOWED);
    }
  }
  return value;
}

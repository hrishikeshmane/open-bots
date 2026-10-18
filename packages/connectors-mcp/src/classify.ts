/**
 * Side-effect classification: read / write / outbound / destructive / financial.
 *
 * Signals, strongest first:
 *  1. The overrides file (an operator decision, outside the Bot folder). First matching rule wins.
 *  2. Executor's approval policy. Executor's policy is app code and is not exported as data, but its
 *     catalog convention is: queries (`readOnly`) run, mutations ask ("Catalog OpenAPI apps use ask
 *     before every mutation"), MCP imports ask on `destructiveHint`. So `readOnly` is the policy
 *     signal; a tool without it is a mutation. Executor raising `approval-required` at call time is
 *     handled by the gateway (an ungated call is never auto-approved).
 *  3. HTTP method hints. OpenAPI apps derive `readOnly` from GET/HEAD/OPTIONS/QUERY, name
 *     operations without an operationId `<method><Resource>` (e.g. `deleteNotes`), and may carry the
 *     method in `_meta`.
 *  4. Name and app heuristics (verbs like send/delete/refund; messaging and payment apps).
 *
 * The rules are conservative: hints can only raise a tool's class, never lower it, except for an
 * explicit override. A tool is `read` only if the backend says it is a query and nothing suggests
 * otherwise.
 */
import { readFileSync } from "node:fs";
import { CLASS_RANK, isToolClass, type ToolAnnotations, type ToolClass } from "./types.ts";
import { snake } from "./naming.ts";

export interface ClassifiableTool {
  readonly app: string;
  readonly name: string;
  readonly description?: string;
  readonly readOnly?: boolean;
  readonly annotations?: ToolAnnotations;
  readonly tags?: readonly string[];
  readonly meta?: Readonly<Record<string, unknown>>;
}

export interface Classification {
  readonly class: ToolClass;
  /** Every class with evidence, including the primary one. */
  readonly tags: readonly ToolClass[];
  readonly reasons: readonly string[];
  readonly source: "override" | "policy";
}

export interface OverrideRule {
  /** `<appGlob>/<toolGlob>`; `*` matches any run of characters (dots included). */
  readonly match: string;
  readonly class?: ToolClass;
  /** Hide the tool entirely (it is also listed under `deny` in generated rules). */
  readonly deny?: boolean;
  readonly note?: string;
}

export interface Overrides {
  readonly rules: readonly OverrideRule[];
}

export const EMPTY_OVERRIDES: Overrides = { rules: [] };

const globToRegExp = (glob: string): RegExp =>
  new RegExp(`^${glob.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\/]/g, "\\$&")).join(".*")}$`);

/** Parse and validate an overrides document (`{ "version": 1, "rules": [...] }`). */
export const parseOverrides = (value: unknown): Overrides => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Overrides must be a JSON object");
  const doc = value as { version?: unknown; rules?: unknown };
  if (doc.version !== undefined && doc.version !== 1) throw new Error("Unsupported overrides version");
  if (!Array.isArray(doc.rules)) throw new Error("Overrides need a `rules` array");
  const rules = doc.rules.map((raw, index): OverrideRule => {
    if (typeof raw !== "object" || raw === null) throw new Error(`Override ${index} must be an object`);
    const rule = raw as { match?: unknown; class?: unknown; deny?: unknown; note?: unknown };
    if (typeof rule.match !== "string" || !/^[^/]+\/.+$/.test(rule.match)) {
      throw new Error(`Override ${index}: \`match\` must look like "<app>/<tool>" (globs allowed)`);
    }
    if (rule.class !== undefined && !isToolClass(rule.class)) throw new Error(`Override ${index}: unknown class`);
    if (rule.deny !== undefined && typeof rule.deny !== "boolean") throw new Error(`Override ${index}: \`deny\` must be boolean`);
    if (rule.class === undefined && rule.deny !== true) throw new Error(`Override ${index}: set \`class\` or \`deny: true\``);
    return {
      match: rule.match,
      ...(rule.class === undefined ? {} : { class: rule.class }),
      ...(rule.deny === true ? { deny: true } : {}),
      ...(typeof rule.note === "string" ? { note: rule.note } : {}),
    };
  });
  return { rules };
};

export const loadOverrides = (path: string | undefined): Overrides => {
  if (path === undefined) return EMPTY_OVERRIDES;
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    throw new Error(`Cannot read the overrides file (${(error as NodeJS.ErrnoException).code ?? "error"})`);
  }
  return parseOverrides(JSON.parse(text));
};

/** First override rule matching `<app>/<tool>`, if any. */
export const findOverride = (overrides: Overrides, app: string, tool: string): OverrideRule | undefined => {
  const key = `${app}/${tool}`;
  return overrides.rules.find((rule) => globToRegExp(rule.match).test(key));
};

// --- Heuristics --------------------------------------------------------------------------------
//
// Words are taken from the whole tool name (every segment, snake/camel split), so `messages_send`,
// `UsersMessagesSend` and `users.messages.send` all read as [.., messages, send]. "Strong" words
// count wherever they appear, for queries too; words that are also common nouns (message, email,
// charge…) count only in verb position: the first word of the last segment, after qualifiers like
// `batch` (`users.messages.send` -> send, `chat.postMessage` -> post, `create_issue` -> create).

/** Outbound wherever they appear: a query named `messages_send` or `trigger_event` is not a read. */
const OUTBOUND_STRONG = new Set([
  "send", "reply", "forward", "publish", "broadcast", "notify", "invite", "tweet", "retweet",
  "announce", "trigger", "dispatch", "repost", "dm", "sms", "dial", "mention", "unsubscribe",
]);
/** Outbound only as the verb of a segment (`postMessage`, `emailInvoice`, `shareFile`). */
const OUTBOUND_VERBS = new Set(["email", "text", "message", "comment", "respond", "share", "react", "page", "submit"]);
/** `post` is HTTP-ish (`postNotes`) unless it posts one of these. */
const POST_OBJECTS = new Set(["message", "messages", "comment", "comments", "status", "update", "tweet", "reply", "story"]);
const DESTRUCTIVE_STRONG = new Set([
  "delete", "remove", "destroy", "purge", "erase", "trash", "wipe", "truncate", "revoke",
  "uninstall", "deactivate", "terminate", "expunge", "ban", "kick", "unpublish", "deprovision",
  "overwrite", "merge", "rollback",
]);
const DESTRUCTIVE_VERBS = new Set(["drop", "cancel", "disable", "reset", "empty", "clear", "unlink", "close", "lock"]);
const FINANCIAL_STRONG = new Set(["pay", "refund", "payout", "purchase", "checkout", "withdraw", "buy"]);
const FINANCIAL_VERBS = new Set(["charge", "transfer", "order", "bill", "invoice", "deposit", "capture", "wire"]);
/** Nouns that make a mutation financial. */
const FINANCIAL_NOUNS = new Set([
  "payment", "payments", "charge", "charges", "refund", "refunds", "payout", "payouts", "transfer",
  "transfers", "invoice", "invoices", "billing", "checkout", "purchase", "purchases", "order",
  "orders", "balance", "wallet",
]);
/**
 * Mutations that set up a channel out of the account, or grant someone else access: forwarding,
 * delegation, sharing, membership, webhooks, calendar attendees. These are outbound even when they
 * send nothing yet (they are how data gets exfiltrated later).
 */
const EXFIL_WORDS = new Set([
  "forward", "forwarding", "autoforwarding", "delegate", "delegates", "delegation", "permission",
  "permissions", "acl", "acls", "collaborator", "collaborators", "share", "shares", "sharing",
  "invite", "invites", "invitation", "invitations", "attendee", "attendees", "webhook", "webhooks",
  "subscriber", "subscribers", "member", "members", "membership", "memberships", "grant", "grants",
  "publish", "public", "visibility", "token", "tokens", "deploy", "deployment", "deployments",
]);
/** Mutations on these objects are visible to other people (issue trackers, code review, forums). */
const PUBLIC_OBJECTS = new Set([
  "comment", "comments", "issue", "issues", "discussion", "discussions", "review", "reviews",
  "reply", "replies", "posts", "release", "releases", "gist", "gists",
]);
/** Leading words that qualify the real verb: `batchDelete`, `bulkSend`, `forceRemove`. */
const QUALIFIERS = new Set(["bulk", "batch", "force", "hard", "soft", "permanently", "mass", "async", "try", "auto"]);
/** Mutations in these apps are usually visible to other people, so they default to outbound. */
const COMMUNICATION_APPS = [
  "gmail", "google-mail", "outlook", "microsoft-outlook", "slack", "discord", "telegram", "teams",
  "microsoft-teams", "twilio", "sendgrid", "mailgun", "postmark", "resend", "whatsapp", "x",
  "twitter", "linkedin", "mastodon", "bluesky", "intercom", "zendesk", "front", "mailchimp",
  "messagebird", "vonage", "signal", "matrix", "google-chat", "reddit", "threads", "facebook",
  "instagram", "github", "gitlab", "bitbucket",
];
/** Event mutations in calendar apps may email invitations to attendees. */
const CALENDAR_APPS = ["google-calendar", "calendar", "outlook-calendar", "microsoft-calendar", "cal-com", "calendly", "icloud-calendar", "fastmail-calendar"];
/** Anything these apps change runs an automation (webhooks, zaps, applets). */
const AUTOMATION_APPS = ["ifttt", "zapier", "make", "n8n", "pipedream", "webhook", "webhooks", "integromat"];
/**
 * Mutations in communication apps that stay private to the user (labels, drafts, read state).
 * Settings and filters are deliberately NOT here: forwarding, delegation, filters and vacation
 * replies are how mail leaves the account.
 */
const PRIVATE_COMMUNICATION_WORDS = new Set([
  "draft", "drafts", "label", "labels", "mark", "star", "unstar", "archive", "mute", "unmute",
  "snooze", "read", "unread", "modify", "pin", "unpin", "save", "bookmark", "insert", "import",
]);
const FINANCIAL_APPS = [
  "stripe", "paypal", "plaid", "square", "brex", "ramp", "wise", "coinbase", "mercury",
  "quickbooks", "xero", "chargebee", "paddle", "lemonsqueezy", "adyen", "braintree", "revolut",
];
const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Words of a name: `users.messages.send` -> [users, messages, send]. */
const words = (name: string): string[] => snake(name).split("_").filter((w) => w.length > 0);

const inApps = (app: string, list: readonly string[]): boolean => {
  const key = app.toLowerCase();
  return list.some((candidate) => key === candidate || key.startsWith(`${candidate}-`));
};

/** An explicit HTTP method some apps put in tool metadata. */
const metaMethod = (meta: Readonly<Record<string, unknown>> | undefined): string | undefined => {
  if (meta === undefined) return undefined;
  const http = meta.http;
  const candidates = [meta.method, meta["http.method"], typeof http === "object" && http !== null ? (http as Record<string, unknown>).method : undefined];
  for (const candidate of candidates) if (typeof candidate === "string") return candidate.toUpperCase();
  return undefined;
};

/** The verb of a tool and the word after it: first word of its last segment, after qualifiers. */
const verbOf = (name: string): { verb: string | undefined; object: string | undefined } => {
  const segment = words(name.split(/[./:]/).filter((part) => part.length > 0).at(-1) ?? name);
  let index = 0;
  while (index < segment.length - 1 && QUALIFIERS.has(segment[index] ?? "")) index += 1;
  return { verb: segment[index], object: segment[index + 1] };
};

/**
 * Classify one tool. Pure: same input, same answer, so the rules generator and the running adapter
 * always agree.
 */
export const classifyTool = (tool: ClassifiableTool, overrides: Overrides = EMPTY_OVERRIDES): Classification => {
  const override = findOverride(overrides, tool.app, tool.name);
  if (override?.class !== undefined) {
    return {
      class: override.class,
      tags: [override.class],
      reasons: [`override ${override.match}${override.note ? ` (${override.note})` : ""}`],
      source: "override",
    };
  }

  const tags = new Set<ToolClass>();
  const reasons: string[] = [];
  const add = (cls: ToolClass, reason: string) => {
    tags.add(cls);
    reasons.push(reason);
  };
  const query = tool.readOnly === true;
  const all = words(tool.name);
  const { verb, object } = verbOf(tool.name);
  const anyWord = (set: ReadonlySet<string>) => all.find((w) => set.has(w));
  const anyVerb = (set: ReadonlySet<string>) => (verb !== undefined && set.has(verb) ? verb : undefined);

  // 1. Executor's policy signal: query vs mutation.
  if (query) add("read", "backend kind: query (readOnly)");
  else add("write", tool.readOnly === false ? "backend kind: mutation" : "no readOnly flag: treated as a mutation");
  if (query && tool.annotations?.readOnlyHint === false) add("write", "annotation readOnlyHint=false");
  if (tool.annotations?.destructiveHint === true) add("destructive", "annotation destructiveHint");

  // 2. HTTP method hints.
  const method = metaMethod(tool.meta);
  if (method !== undefined && WRITE_METHODS.has(method)) {
    add(method === "DELETE" ? "destructive" : "write", `HTTP method ${method}`);
  }

  // 3. Action words, for queries too: a "query" named sendReport is not trusted to be a read.
  const destructive = anyWord(DESTRUCTIVE_STRONG) ?? anyVerb(DESTRUCTIVE_VERBS);
  if (destructive !== undefined) add("destructive", `word "${destructive}"`);
  const outbound = anyWord(OUTBOUND_STRONG) ?? anyVerb(OUTBOUND_VERBS);
  if (outbound !== undefined) add("outbound", `word "${outbound}"`);
  if (verb === "post" && object !== undefined && POST_OBJECTS.has(object)) add("outbound", `verb "post ${object}"`);
  const financial = anyWord(FINANCIAL_STRONG) ?? anyVerb(FINANCIAL_VERBS);
  if (financial !== undefined) add("financial", `word "${financial}"`);

  // 4. Mutation-only evidence from nouns and the kind of app.
  if (!query) {
    const noun = anyWord(FINANCIAL_NOUNS);
    if (noun !== undefined) add("financial", `mutation on "${noun}"`);
    if (inApps(tool.app, FINANCIAL_APPS)) add("financial", `mutation in payments app "${tool.app}"`);
    const exfil = anyWord(EXFIL_WORDS);
    if (exfil !== undefined) add("outbound", `mutation on "${exfil}" (access or forwarding channel)`);
    const visible = anyWord(PUBLIC_OBJECTS);
    if (visible !== undefined && !tags.has("destructive")) add("outbound", `mutation on "${visible}", visible to others`);
    if (inApps(tool.app, CALENDAR_APPS) && all.some((w) => w === "event" || w === "events")) {
      add("outbound", `event change in calendar app "${tool.app}" (may email attendees)`);
    }
    if (inApps(tool.app, AUTOMATION_APPS)) add("outbound", `mutation in automation app "${tool.app}"`);
    if (
      inApps(tool.app, COMMUNICATION_APPS) &&
      !tags.has("destructive") &&
      !all.some((w) => PRIVATE_COMMUNICATION_WORDS.has(w))
    ) {
      add("outbound", `mutation in messaging app "${tool.app}"`);
    }
  }

  // Any non-read evidence wins over the read tag: ask rather than guess.
  if (tags.size > 1) tags.delete("read");
  const primary = [...tags].reduce<ToolClass>((best, cls) => (CLASS_RANK[cls] > CLASS_RANK[best] ? cls : best), "read");
  if (query && primary !== "read") reasons.push("query raised above read by other evidence");
  return {
    class: primary,
    tags: [...tags].sort((a, b) => CLASS_RANK[a] - CLASS_RANK[b]),
    reasons,
    source: "policy",
  };
};

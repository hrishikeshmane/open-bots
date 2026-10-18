/**
 * Connector tools as the chat sees them. WHICH tools are connector tools is decided in one place,
 * the adapter's policy (`@open-bots/t3-adapter/policy`: every spelling, bare `<app>_` names and
 * `toolSource mcp:connectors`), shared with the adapter's approval gate. This module adds the
 * look: the app's name, kind and icon, a side-effect class mirrored from connectors-mcp's name
 * heuristics, and a short human label.
 *
 * The classification here is a NAME-ONLY mirror of `packages/connectors-mcp/src/classify.ts`
 * (which also sees backend metadata). It only decides presentation (draft card vs approval card);
 * whether a call asks at all is the CLI's permission rule, generated from the full classifier.
 */
import { connectorToolOf, isConnectorTool } from "@open-bots/t3-adapter/policy";

export { CONNECTORS_SERVER, isConnectorTool, parseToolName, type ParsedToolName } from "@open-bots/t3-adapter/policy";

export type ConnectorAppKind = "email" | "chat" | "calendar" | "docs" | "code" | "tasks" | "payments" | "other";

export interface ConnectorApp {
  /** snake_case prefix of the app's tools (`gmail`, `google_calendar`). */
  readonly slug: string;
  readonly label: string;
  readonly kind: ConnectorAppKind;
  /** A lucide-style icon name the UI maps (mail, hash, calendar, file-text, …). */
  readonly icon: string;
}

/** Apps with a known look. Others get a neutral tile, a humanized slug and a kind from KIND_OF. */
export const CONNECTOR_APPS: ReadonlyArray<ConnectorApp> = [
  { slug: "gmail", label: "Gmail", kind: "email", icon: "mail" },
  { slug: "google_mail", label: "Gmail", kind: "email", icon: "mail" },
  { slug: "outlook", label: "Outlook", kind: "email", icon: "mail" },
  { slug: "microsoft_outlook", label: "Outlook", kind: "email", icon: "mail" },
  { slug: "slack", label: "Slack", kind: "chat", icon: "hash" },
  { slug: "discord", label: "Discord", kind: "chat", icon: "hash" },
  { slug: "teams", label: "Teams", kind: "chat", icon: "hash" },
  { slug: "microsoft_teams", label: "Teams", kind: "chat", icon: "hash" },
  { slug: "telegram", label: "Telegram", kind: "chat", icon: "send" },
  { slug: "whatsapp", label: "WhatsApp", kind: "chat", icon: "message" },
  { slug: "calendar", label: "Calendar", kind: "calendar", icon: "calendar" },
  { slug: "google_calendar", label: "Calendar", kind: "calendar", icon: "calendar" },
  { slug: "notion", label: "Notion", kind: "docs", icon: "file-text" },
  { slug: "notes", label: "Notes", kind: "docs", icon: "file-text" },
  { slug: "google_drive", label: "Drive", kind: "docs", icon: "folder" },
  { slug: "google_docs", label: "Docs", kind: "docs", icon: "file-text" },
  { slug: "github", label: "GitHub", kind: "code", icon: "git" },
  { slug: "gitlab", label: "GitLab", kind: "code", icon: "git" },
  { slug: "linear", label: "Linear", kind: "tasks", icon: "check-square" },
  { slug: "jira", label: "Jira", kind: "tasks", icon: "check-square" },
  { slug: "stripe", label: "Stripe", kind: "payments", icon: "credit-card" },
];

const APP_BY_SLUG = new Map(CONNECTOR_APPS.map((app) => [app.slug, app]));

/** Kinds for apps without a look (connectors-mcp's app lists), so classification still works. */
const KIND_OF: Readonly<Record<string, ConnectorAppKind>> = Object.fromEntries([
  ...["sendgrid", "mailgun", "postmark", "resend", "mailchimp"].map((slug) => [slug, "email"] as const),
  ...["twilio", "messagebird", "vonage", "signal", "matrix", "google_chat", "intercom", "zendesk", "front", "x", "twitter", "linkedin", "mastodon", "bluesky", "reddit", "threads", "facebook", "instagram"].map((slug) => [slug, "chat"] as const),
  ...["outlook_calendar", "microsoft_calendar", "cal_com", "calendly", "icloud_calendar", "fastmail_calendar"].map((slug) => [slug, "calendar"] as const),
  ...["bitbucket"].map((slug) => [slug, "code"] as const),
  ...["paypal", "plaid", "square", "brex", "ramp", "wise", "coinbase", "mercury", "quickbooks", "xero", "chargebee", "paddle", "lemonsqueezy", "adyen", "braintree", "revolut"].map((slug) => [slug, "payments"] as const),
]);

const humanize = (snake: string) => snake.replace(/_/g, " ").trim();
const capitalize = (text: string) => (text ? text[0]!.toUpperCase() + text.slice(1) : text);

export interface ConnectorTool {
  /** The raw tool name as the provider reported it. */
  readonly raw: string;
  /** `<app>_<tool>` without the server. */
  readonly name: string;
  readonly app: ConnectorApp;
  /** The tool part after the app prefix (`users_messages_send`), or the backend's own tool name when the manifest knows it. */
  readonly action: string;
  /** What the Bot's manifest says about it, when bot-web has the manifest. */
  readonly info?: ConnectorToolInfo;
}

/**
 * The connector tool behind a raw tool name (and T3's `toolSource.key`), with its app's look, or
 * null when it is not a connectors-mcp app tool. `connectors_status` (the adapter's own tool) is
 * a connector tool for the policy but belongs to no app.
 */
export function connectorTool(raw: string | null | undefined, toolSourceKey?: string | null, known?: ConnectorCatalog | null): ConnectorTool | null {
  const ref = connectorToolOf(raw, toolSourceKey);
  if (ref === null || ref.app === null) return null;
  // The Bot's manifest knows the real app and the backend's own tool name: labels come from those
  // (a long name is cut and hashed by connectors-mcp, and an unknown multi-word app splits wrongly).
  const info = known?.get(ref.name);
  if (info !== undefined) {
    return { raw: raw!, name: ref.name, app: connectorApp(info.app ?? ref.app), action: snakeWords(info.appTool ?? ref.action), info };
  }
  return { raw: raw!, name: ref.name, app: connectorApp(ref.app), action: ref.action };
}

/**
 * What the Bot's rules manifest (connectors-mcp `rules`, the one its adapter enforces) says about
 * each of its tools, by bare tool name: the class connectors-mcp gave it (from the backend's
 * query/mutation kind and every heuristic), the app slug and the backend's own tool name. With it
 * the chat classifies exactly as connectors-mcp; without it, it falls back to names alone.
 */
export interface ConnectorToolInfo {
  readonly class: ConnectorClass;
  /** Executor's app slug (`google-calendar`). */
  readonly app?: string;
  /** Executor's tool name (`users.messages.send`). */
  readonly appTool?: string;
}
export type ConnectorCatalog = ReadonlyMap<string, ConnectorToolInfo>;

const CLASSES: ReadonlySet<string> = new Set(["read", "write", "outbound", "destructive", "financial"]);

/** A rules manifest (`<state>/connectors/<bot>/manifest.json`, v2) as a ConnectorCatalog; anything else is empty. */
export function connectorCatalogFromManifest(manifest: unknown): ConnectorCatalog {
  const out = new Map<string, ConnectorToolInfo>();
  const servers = (manifest as { servers?: unknown } | null)?.servers;
  if (typeof servers !== "object" || servers === null) return out;
  for (const server of Object.values(servers as Record<string, unknown>)) {
    const tools = (server as { tools?: unknown } | null)?.tools;
    if (!Array.isArray(tools)) continue;
    for (const tool of tools as ReadonlyArray<Record<string, unknown>>) {
      if (typeof tool?.name !== "string" || typeof tool.class !== "string" || !CLASSES.has(tool.class)) continue;
      out.set(tool.name, {
        class: tool.class as ConnectorClass,
        ...(typeof tool.app === "string" && tool.app !== "connectors" ? { app: tool.app } : {}),
        ...(typeof tool.appTool === "string" ? { appTool: tool.appTool } : {}),
      });
    }
  }
  return out;
}

const snakeWords = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z0-9])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

/** An app's look by its slug (an Executor slug like `google-calendar` or its snake form). */
export function connectorApp(slug: string): ConnectorApp {
  const snake = slug.replace(/[^a-z0-9]+/gi, "_").toLowerCase();
  return APP_BY_SLUG.get(snake) ?? { slug: snake, label: capitalize(humanize(snake)), kind: KIND_OF[snake] ?? "other", icon: "plug" };
}

/** Same as isConnectorTool, for an item: name plus T3's tool source. */
export const isConnectorItem = (item: { readonly toolName: string | null; readonly toolSource: { readonly key: string } | null }): boolean =>
  isConnectorTool(item.toolName, item.toolSource?.key ?? null);

export type ConnectorClass = "read" | "write" | "outbound" | "destructive" | "financial";

// Word lists from connectors-mcp/src/classify.ts (name heuristics only).
const OUTBOUND_STRONG = new Set([
  "send", "reply", "forward", "publish", "broadcast", "notify", "invite", "tweet", "retweet",
  "announce", "trigger", "dispatch", "repost", "dm", "sms", "dial", "mention", "unsubscribe",
]);
const OUTBOUND_VERBS = new Set(["email", "text", "message", "comment", "respond", "share", "react", "page", "submit"]);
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
const READ_VERBS = new Set(["list", "get", "search", "query", "read", "fetch", "find", "lookup", "retrieve", "view", "show", "count", "check", "status", "describe", "download", "export"]);
const PRIVATE_COMMUNICATION_WORDS = new Set([
  "draft", "drafts", "label", "labels", "mark", "star", "unstar", "archive", "mute", "unmute",
  "snooze", "read", "unread", "modify", "pin", "unpin", "save", "bookmark", "insert", "import",
]);
const QUALIFIERS = new Set(["bulk", "batch", "force", "hard", "soft", "permanently", "mass", "async", "try", "auto"]);
/** Filler path words APIs put before the verb (`users_messages_send`, `me_events_list`). */
const FILLER = new Set(["users", "user", "me", "chat", "v1", "v2", "v3", "api"]);

const words = (snake: string) => snake.split(/[_.]+/).filter((word) => word.length > 0);

/** Verbs that change something (what the name alone can say about the backend's "mutation"). */
const MUTATION_VERBS = new Set([
  "create", "update", "post", "add", "set", "edit", "patch", "put", "upsert", "move", "copy", "upload", "modify", "insert",
  "import", "write", "change", "save", "schedule", "quick",
]);

/** The verb of an action: the first known verb word, else the first non-filler word. */
function verbOf(all: ReadonlyArray<string>): { verb: string | undefined; index: number } {
  const known = all.findIndex(
    (word) =>
      READ_VERBS.has(word) || OUTBOUND_STRONG.has(word) || DESTRUCTIVE_STRONG.has(word) || FINANCIAL_STRONG.has(word) ||
      ["create", "update", "post", "add", "set", "edit", "patch", "put", "upsert", "move", "copy", "upload", "modify", "insert"].includes(word),
  );
  if (known >= 0) return { verb: all[known], index: known };
  let index = 0;
  while (index < all.length - 1 && (QUALIFIERS.has(all[index]!) || FILLER.has(all[index]!))) index += 1;
  return { verb: all[index], index };
}

/** Mutations that open a channel out of the account or grant access (connectors-mcp EXFIL_WORDS). */
const EXFIL_WORDS = new Set([
  "forward", "forwarding", "autoforwarding", "delegate", "delegates", "delegation", "permission",
  "permissions", "acl", "acls", "collaborator", "collaborators", "share", "shares", "sharing",
  "invite", "invites", "invitation", "invitations", "attendee", "attendees", "webhook", "webhooks",
  "subscriber", "subscribers", "member", "members", "membership", "memberships", "grant", "grants",
  "publish", "public", "visibility", "token", "tokens", "deploy", "deployment", "deployments",
]);
/** Mutations on these are visible to other people (connectors-mcp PUBLIC_OBJECTS). */
const PUBLIC_OBJECTS = new Set(["comment", "comments", "issue", "issues", "discussion", "discussions", "review", "reviews", "reply", "replies", "posts", "release", "releases", "gist", "gists"]);
const AUTOMATION = new Set(["ifttt", "zapier", "make", "n8n", "pipedream", "webhook", "webhooks", "integromat"]);
/** connectors-mcp cuts a name over the length budget and appends 8 hex digits of its identity. */
const HASHED = /_[0-9a-f]{8}$/;

/**
 * The side-effect class of a connector tool, which picks the card (a draft for outbound, else an
 * approval). With the Bot's manifest (`tool.info`, or `known`) it is connectors-mcp's own class.
 * Without it, a name-only mirror of connectors-mcp's classify.ts: names cannot say whether the
 * backend calls a tool a query, so a non-read verb stands in for "mutation"; and a name cut and
 * hashed by connectors-mcp never defaults to outbound (no draft card for what may not be a send).
 */
export function classifyConnectorTool(tool: Pick<ConnectorTool, "app" | "action"> & { readonly info?: ConnectorToolInfo | undefined; readonly name?: string }, known?: ConnectorCatalog | null): ConnectorClass {
  const info = tool.info ?? (tool.name === undefined ? undefined : known?.get(tool.name));
  if (info !== undefined) return info.class;
  const hashed = HASHED.test(tool.action);
  const all = words(hashed ? tool.action.replace(HASHED, "") : tool.action);
  const { verb, index } = verbOf(all);
  const object = all[index + 1];
  const anyWord = (set: ReadonlySet<string>) => all.some((word) => set.has(word));
  const isVerb = (set: ReadonlySet<string>) => verb !== undefined && set.has(verb);
  if (anyWord(FINANCIAL_STRONG) || isVerb(FINANCIAL_VERBS)) return "financial";
  if (anyWord(DESTRUCTIVE_STRONG) || isVerb(DESTRUCTIVE_VERBS)) return "destructive";
  // A cut name may have lost the words that say what it does: an approval card, never a draft.
  if (hashed) return verb !== undefined && READ_VERBS.has(verb) && !anyWord(OUTBOUND_STRONG) ? "read" : "write";
  if (anyWord(OUTBOUND_STRONG) || isVerb(OUTBOUND_VERBS)) return "outbound";
  if (verb === "post" && (object === undefined || POST_OBJECTS.has(object))) return "outbound";
  const read = verb !== undefined && READ_VERBS.has(verb);
  if (!read && (anyWord(FINANCIAL_NOUNS) || tool.app.kind === "payments")) return "financial";
  if (read) return "read";
  // Only a verb that changes something stands in for the backend's "mutation" (`conversations.history`
  // is a read Slack names with a noun): anything else is an approval card, not a guessed draft.
  if (verb === undefined || !MUTATION_VERBS.has(verb)) return "write";
  // Mutation-only evidence, as in connectors-mcp: access and forwarding channels, objects others see,
  // calendar events (invitations), automation apps, and anything but private bookkeeping in messaging and code apps.
  if (anyWord(EXFIL_WORDS) || anyWord(PUBLIC_OBJECTS)) return "outbound";
  if (tool.app.kind === "calendar" && all.some((word) => word === "event" || word === "events")) return "outbound";
  if (AUTOMATION.has(tool.app.slug)) return "outbound";
  if ((tool.app.kind === "email" || tool.app.kind === "chat" || tool.app.kind === "code") && !all.some((word) => PRIVATE_COMMUNICATION_WORDS.has(word))) return "outbound";
  return "write";
}

/** A verb and its -ing form. */
export type Verb = readonly [verb: string, gerund: string];

/** What a send is in this kind of app ("asks before posting" in Slack, a "Post" chip). */
const SEND_VERB: Readonly<Record<ConnectorAppKind, Verb>> = {
  email: ["send", "sending"],
  chat: ["post", "posting"],
  calendar: ["invite", "inviting"],
  code: ["post", "posting"],
  docs: ["share", "sharing"],
  tasks: ["post", "posting"],
  payments: ["send", "sending"],
  other: ["send", "sending"],
};

/**
 * The one vocabulary for what a class lets a Bot do in an app: the "Can access" line ("asks
 * before changing or posting") and every class chip ("Read · Change · Post") say the same.
 */
export function classVerb(cls: ConnectorClass, kind: ConnectorAppKind = "other"): Verb {
  switch (cls) {
    case "read":
      return ["read", "reading"];
    case "write":
      return ["change", "changing"];
    case "outbound":
      return SEND_VERB[kind];
    case "destructive":
      return ["delete", "deleting"];
    case "financial":
      return ["move money", "moving money"];
  }
}

const PAST: Readonly<Record<string, string>> = {
  send: "Sent", post: "Posted", reply: "Replied to", forward: "Forwarded", create: "Created", update: "Updated",
  delete: "Deleted", remove: "Removed", list: "Listed", get: "Read", read: "Read", search: "Searched", query: "Checked",
  fetch: "Fetched", find: "Found", add: "Added", edit: "Edited", move: "Moved", upload: "Uploaded", share: "Shared",
  invite: "Invited", publish: "Published", archive: "Archived", draft: "Drafted", modify: "Updated", insert: "Added",
};

const singular = (word: string) => (/(ss|us)$/.test(word) ? word : word.replace(/ies$/, "y").replace(/s$/, ""));

/**
 * A short label for a connector step: "list messages", "send message", "post message",
 * "query freebusy". `tense: "past"` gives "Sent message" for settled log lines.
 */
export function connectorActionLabel(tool: Pick<ConnectorTool, "action">, tense: "present" | "past" = "present"): string {
  const all = words(tool.action).filter((word) => !FILLER.has(word));
  if (all.length === 0) return tense === "past" ? "Used" : "use";
  const { verb, index } = verbOf(all);
  const rest = all.filter((_, i) => i !== index);
  const one = verb !== undefined && !READ_VERBS.has(verb);
  const object = rest.map((word, i) => (one && i === rest.length - 1 ? singular(word) : word)).join(" ");
  if (verb === undefined) return humanize(tool.action);
  if (tense === "past") return [PAST[verb] ?? capitalize(verb), object].filter(Boolean).join(" ");
  return [verb, object].filter(Boolean).join(" ");
}

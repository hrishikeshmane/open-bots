/**
 * Per-Bot permission levels (docs/design/permissions-v07.md): how much a Bot does without asking.
 * One table, read by the launcher's answerer (which answers a card Allow once when the Bot's level
 * says it runs) and by bot-web (Settings › Permissions, the chat's safety line). Pure.
 *
 * What a level never changes: the Bots' read denies on the owner's credentials, the sandbox, and
 * payments, which always ask.
 */

export const PERMISSION_LEVELS = ["ask", "important", "everything"] as const;
export type PermissionLevel = (typeof PERMISSION_LEVELS)[number];

/** New Bots, and every Bot without its own choice, until the owner picks another default. */
export const DEFAULT_PERMISSION_LEVEL: PermissionLevel = "important";

/** What a card is about, as the launcher reads it. */
export const ACTION_CLASSES = [
  /** Reading files, or an app's read-only call. */
  "read",
  /** A web search. */
  "search",
  /** Fetching a web page. */
  "fetch",
  /** Editing a file in the Bot's own folder (never its persona or settings). */
  "edit",
  /** Editing the Bot's persona or settings in its folder. */
  "edit-protected",
  /** Editing a file outside the Bot's folder (where the owner's own files and keys live). */
  "edit-outside",
  /** A shell command in the sandbox, in the Bot's folder. */
  "shell",
  /** A sandboxed shell command that reaches outside the Bot's folder. */
  "shell-outside",
  /** A shell command OpenBots can't see running in the sandbox: it could read the owner's credentials. */
  "shell-unsandboxed",
  /** Creating or changing something in an app (a note, a draft, an event). */
  "app-write",
  /** Sending or posting: an email, a message, a post. */
  "send",
  /** Deleting something in an app. */
  "delete",
  /** Paying or moving money. */
  "pay",
  /** Anything OpenBots can't tell apart. */
  "other",
  /** Creating or changing one of the Bot's own routines (T3's schedule_task, through the launcher's T3 guard). */
  "routine-save",
  /** Starting a helper: a T3 delegated task in the Bot's own folder (delegate_task). */
  "helper",
  /** Showing a page in the Bot's own chat (html_render): it changes only what that chat shows. */
  "page",
  /** Asking the owner for a secret on a card (request_secret, which the T3 guard keeps closed): the card itself is the consent. */
  "secret-card",
] as const;
export type ActionClass = (typeof ACTION_CLASSES)[number];

export type PermissionVerdict = "run" | "ask";

/**
 * Level × action → whether it runs without a card. Reads run at every level (they always have), and
 * so do a page and a secret card: one changes only the Bot's own chat, the other is a card itself.
 */
export const PERMISSION_TABLE: Readonly<Record<ActionClass, Readonly<Record<PermissionLevel, PermissionVerdict>>>> = {
  read: { ask: "run", important: "run", everything: "run" },
  search: { ask: "ask", important: "run", everything: "run" },
  fetch: { ask: "ask", important: "run", everything: "run" },
  edit: { ask: "ask", important: "run", everything: "run" },
  "edit-protected": { ask: "ask", important: "ask", everything: "run" },
  "edit-outside": { ask: "ask", important: "ask", everything: "ask" },
  shell: { ask: "ask", important: "run", everything: "run" },
  "shell-outside": { ask: "ask", important: "ask", everything: "run" },
  "shell-unsandboxed": { ask: "ask", important: "ask", everything: "ask" },
  "app-write": { ask: "ask", important: "run", everything: "run" },
  send: { ask: "ask", important: "ask", everything: "run" },
  delete: { ask: "ask", important: "ask", everything: "run" },
  pay: { ask: "ask", important: "ask", everything: "ask" },
  other: { ask: "ask", important: "ask", everything: "run" },
  "routine-save": { ask: "ask", important: "run", everything: "run" },
  helper: { ask: "ask", important: "run", everything: "run" },
  page: { ask: "run", important: "run", everything: "run" },
  "secret-card": { ask: "run", important: "run", everything: "run" },
};

export function permissionVerdict(level: PermissionLevel, action: ActionClass): PermissionVerdict {
  return PERMISSION_TABLE[action][level];
}

export const isPermissionLevel = (value: unknown): value is PermissionLevel => typeof value === "string" && (PERMISSION_LEVELS as ReadonlyArray<string>).includes(value);

/** A connector tool's class (connectors-mcp, bot-kit chat `ConnectorClass`) as an action. */
export function connectorAction(cls: "read" | "write" | "outbound" | "destructive" | "financial"): ActionClass {
  switch (cls) {
    case "read":
      return "read";
    case "write":
      return "app-write";
    case "outbound":
      return "send";
    case "destructive":
      return "delete";
    case "financial":
      return "pay";
  }
}

/** The launcher's permissions file (`<state>/control/permissions.json`) and its API's answer. */
export interface PermissionsView {
  readonly defaultLevel: PermissionLevel;
  /** Bot slug → its own level; a Bot not listed follows `defaultLevel`. */
  readonly bots: Readonly<Record<string, PermissionLevel>>;
}

export const EMPTY_PERMISSIONS: PermissionsView = Object.freeze({ defaultLevel: DEFAULT_PERMISSION_LEVEL, bots: Object.freeze({}) });

/** Reads a stored or sent view; anything unknown falls back to the default (an unknown level is dropped). */
export function parsePermissions(value: unknown): PermissionsView {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return EMPTY_PERMISSIONS;
  const record = value as { readonly defaultLevel?: unknown; readonly bots?: unknown };
  const bots: Record<string, PermissionLevel> = {};
  if (typeof record.bots === "object" && record.bots !== null && !Array.isArray(record.bots)) {
    for (const [slug, level] of Object.entries(record.bots)) if (isPermissionLevel(level)) bots[slug] = level;
  }
  return { defaultLevel: isPermissionLevel(record.defaultLevel) ? record.defaultLevel : DEFAULT_PERMISSION_LEVEL, bots };
}

/** The level a Bot runs at. */
export function levelOf(view: PermissionsView, slug: string): PermissionLevel {
  return Object.hasOwn(view.bots, slug) ? view.bots[slug]! : view.defaultLevel;
}

/**
 * A card a level answered reads like a rule's use, with this id prefix (`level:important`: the
 * launcher's `GET …/rules/uses`): the feed says "Allowed by its permissions", and there is no rule to
 * suspend or revoke.
 */
export const LEVEL_RULE_PREFIX = "level:";
export const isLevelRuleId = (ruleId: string | null | undefined): boolean => typeof ruleId === "string" && ruleId.startsWith(LEVEL_RULE_PREFIX);

/**
 * The words for each level: `line` is its one name wherever a person reads it (Settings ›
 * Permissions, the Bot panel, the chat's safety line), `summary` what runs and what asks, `apps`
 * what it does in an app ("Scout asks before sending or deleting anything").
 */
export const PERMISSION_LEVEL_COPY: Readonly<Record<PermissionLevel, { readonly line: string; readonly summary: string; readonly apps: string }>> = {
  ask: {
    line: "Asks every time",
    summary: "Reads run. Everything else asks first.",
    apps: "asks before making changes",
  },
  important: {
    line: "Asks for important things",
    summary: "Reads, searches, edits in its folder and makes changes in your apps without asking. Asks before sending, deleting, paying, and commands outside its folder.",
    apps: "asks before sending or deleting anything",
  },
  everything: {
    line: "Acts without asking",
    summary: "Runs without asking, except payments, edits outside its folder and commands outside the sandbox. It still can't read your own passwords and keys.",
    apps: "acts without asking, except payments",
  },
};

/**
 * QA only (a dev launcher, the fake agent's "/approve <text>" cards): the action a fake card's words
 * stand for, so each level can be seen on the fake agent. Never used for a real Bot's card.
 */
export function fakeAction(text: string): ActionClass {
  const words = text.toLowerCase();
  // Word edges are letters and digits only, so tool names split on "_" or "-" count ("gmail_users_drafts_create").
  const says = (list: string) => new RegExp(`(?<![a-z0-9])(?:${list})s?(?![a-z0-9])`).test(words);
  if (says("pay|buy|purchase|charge|transfer|refund")) return "pay";
  if (says("delete|remove|erase|drop|trash|rm|rmdir|unlink|truncate")) return "delete";
  // Anything that would leave this computer reads as a send, even said as a draft ("draft an email to Dana").
  if (says("send|sent|post|reply|email|e-mail|mail|message|tweet|publish|share|invite|draft|gmail|outlook|slack")) return "send";
  if (says("read|look|search|find|list|check|open")) return "read";
  if (says("edit|write|save|create|update|note")) return "app-write";
  return "other";
}

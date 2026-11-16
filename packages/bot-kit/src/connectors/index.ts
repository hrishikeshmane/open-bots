/**
 * Per-Bot connector grants, as bot-web edits them (F5). Pure: the editor's state, what each
 * class lets a Bot do in words, the v1 policy (read always, financial never), the spec's ceiling
 * for imported Bots, the allowlist the launcher applies (`PUT /v1/connectors/:botId/grants`),
 * and the audit as rows. The launcher enforces the same policy; this module never decides alone.
 *
 *   const draft = draftFromAllowlist(state.allowlist);          // GrantDraft[]
 *   const next = setClass(draft, "gmail", "outbound", true);
 *   const allowlist = toAllowlist(next);                       // { version: 1, apps }
 *   classConsequence("outbound", connectorApp("gmail"), "important");  // "Can send email as you…"
 */
import { connectorActionLabel, connectorApp, connectorTool, type ConnectorApp } from "../chat/connectors.ts";
import type { CatalogApp, CatalogTool, ConnectorAllowlist, ConnectorAuditEntry, ConnectorSandboxPolicy, ConnectorsOverview, ToolClassName } from "../control/index.ts";
import type { BotSpec } from "../domain/botSpec.ts";
import type { BotState } from "../domain/botState.ts";
import { connectorAction, permissionVerdict, type PermissionLevel } from "../permissions/index.ts";
import { classLabel } from "./access.ts";
import { CODEX_NO_APPS } from "./appsSetup.ts";

export { connectorApp, type ConnectorApp };
export * from "./access.ts";
export * from "./appRequest.ts";
export * from "./appsSetup.ts";
export * from "./appsCatalog.ts";
export * from "./appsCopy.ts";
export * from "./customApi.ts";

/** Every class, least to most consequential. */
export const CLASS_ORDER: ReadonlyArray<ToolClassName> = ["read", "write", "outbound", "destructive", "financial"];
/** What an owner can grant in v1: read is always on, financial is off. */
export const GRANTABLE_CLASSES: ReadonlyArray<ToolClassName> = ["read", "write", "outbound", "destructive"];
export const DENIED_CLASSES_V1: ReadonlyArray<ToolClassName> = ["financial"];

/**
 * Each class in the "Can access" line's words, for any app ("Read", "Change", "Send", "Delete",
 * "Move money"); `classLabel(cls, kind)` gives an app's own ("Post" in Slack).
 */
export const CLASS_LABEL: Readonly<Record<ToolClassName, string>> = {
  read: classLabel("read"),
  write: classLabel("write"),
  outbound: classLabel("outbound"),
  destructive: classLabel("destructive"),
  financial: classLabel("financial"),
};

const sortClasses = (classes: Iterable<ToolClassName>): Array<ToolClassName> => CLASS_ORDER.filter((cls) => new Set(classes).has(cls));

/**
 * One honest line: what a Bot could do in this app with this class, and whether it asks first at
 * the Bot's permission level (`connectorAction`, the launcher's table). Read runs without asking
 * at every level; `level` null (not read yet) says only what the class lets it do.
 */
export function classConsequence(cls: ToolClassName, app: Pick<ConnectorApp, "label" | "kind">, level: PermissionLevel | null): string {
  const name = app.label;
  if (cls === "read") return app.kind === "email" ? `Reads your mail in ${name} without asking.` : app.kind === "calendar" ? `Reads your calendar without asking.` : app.kind === "chat" ? `Reads channels and messages in ${name} without asking.` : `Reads ${name} without asking.`;
  if (cls === "financial") return "Moving money is off for now.";
  const can =
    cls === "write"
      ? app.kind === "email"
        ? `Can save drafts and change labels in ${name}.`
        : app.kind === "chat" || app.kind === "calendar"
          ? `Can change things in ${name} that only you see.`
          : `Can create and change things in ${name}.`
      : cls === "outbound"
        ? app.kind === "email"
          ? "Can send email as you and set up forwarding."
          : app.kind === "chat"
            ? "Can post messages as you."
            : app.kind === "calendar"
              ? "Can create events and invite people as you."
              : app.kind === "code"
                ? "Can open issues and post comments others see."
                : "Can send or share things others see, as you."
        : `Can delete or trash things in ${name}, possibly for good.`;
  if (level === null) return can;
  if (permissionVerdict(level, connectorAction(cls)) === "run") return `${can} Its permission level lets it do this without asking.`;
  const shows = cls === "outbound" && app.kind === "email" ? "Shows you the draft and asks first." : cls === "outbound" && app.kind === "chat" ? "Shows you the message and asks first." : "Asks you first.";
  return `${can} ${shows}`;
}

/** One app in the grant editor. */
export interface GrantDraft {
  readonly slug: string;
  readonly account?: string;
  readonly classes: ReadonlyArray<ToolClassName>;
  /** Executor tool names turned off for this Bot. */
  readonly off?: ReadonlyArray<string>;
}

/** Sorted, unique tool names; none is `{}` so an empty list and no list are the same grant. */
const offField = (off: ReadonlyArray<string> | undefined): { readonly off?: ReadonlyArray<string> } => {
  const names = [...new Set(off ?? [])].sort();
  return names.length === 0 ? {} : { off: names };
};

/** The stored allowlist (or none) as editor state; read is always on, financial dropped. */
export function draftFromAllowlist(allowlist: ConnectorAllowlist | null | undefined): ReadonlyArray<GrantDraft> {
  return (allowlist?.apps ?? []).map((app) => ({
    slug: app.slug,
    ...(app.account === undefined ? {} : { account: app.account }),
    classes: sortClasses(["read", ...app.classes.filter((cls) => !DENIED_CLASSES_V1.includes(cls))]),
    ...offField(app.off),
  }));
}

/** What the launcher applies: each app once, read included, classes in order, financial never. */
export function toAllowlist(drafts: ReadonlyArray<GrantDraft>): ConnectorAllowlist {
  const seen = new Set<string>();
  const apps: Array<ConnectorAllowlist["apps"][number]> = [];
  for (const draft of drafts) {
    if (seen.has(draft.slug)) continue;
    seen.add(draft.slug);
    const classes = sortClasses(["read", ...draft.classes.filter((cls) => GRANTABLE_CLASSES.includes(cls))]);
    apps.push({ slug: draft.slug, ...(draft.account === undefined ? {} : { account: draft.account }), classes, ...offField(draft.off) });
  }
  return { version: 1, apps };
}

/** Adds an app (read only) unless it is there. */
export function addApp(drafts: ReadonlyArray<GrantDraft>, slug: string, account?: string): ReadonlyArray<GrantDraft> {
  if (drafts.some((draft) => draft.slug === slug)) return drafts;
  return [...drafts, { slug, ...(account === undefined ? {} : { account }), classes: ["read"] }];
}

export function removeApp(drafts: ReadonlyArray<GrantDraft>, slug: string): ReadonlyArray<GrantDraft> {
  return drafts.filter((draft) => draft.slug !== slug);
}

/** Turns a class on or off for one app. Read cannot be turned off (remove the app instead); financial cannot be turned on. */
export function setClass(drafts: ReadonlyArray<GrantDraft>, slug: string, cls: ToolClassName, on: boolean): ReadonlyArray<GrantDraft> {
  if (cls === "read" || DENIED_CLASSES_V1.includes(cls)) return drafts;
  return drafts.map((draft) => {
    if (draft.slug !== slug) return draft;
    const classes = new Set(draft.classes);
    if (on) classes.add(cls);
    else classes.delete(cls);
    return { ...draft, classes: sortClasses(classes) };
  });
}

/** Pins (or unpins with null) the app to one Executor account. */
export function setAccount(drafts: ReadonlyArray<GrantDraft>, slug: string, account: string | null): ReadonlyArray<GrantDraft> {
  return drafts.map((draft) => {
    if (draft.slug !== slug) return draft;
    const { account: _old, ...rest } = draft;
    return account === null ? rest : { ...rest, account };
  });
}

/** Turns one tool (its Executor name) off or back on for this Bot. */
export function setToolOff(drafts: ReadonlyArray<GrantDraft>, slug: string, appTool: string, off: boolean): ReadonlyArray<GrantDraft> {
  return drafts.map((draft) => {
    if (draft.slug !== slug) return draft;
    const { off: current, ...rest } = draft;
    const names = new Set(current ?? []);
    if (off) names.add(appTool);
    else names.delete(appTool);
    return { ...rest, ...offField([...names]) };
  });
}

/**
 * Why a tool's switch can't be turned on here: `class` (this Bot's grant leaves its class off;
 * the class ceiling still applies), `every-bot` (turned off on the app's page, for every Bot).
 */
export type ToolLock = "class" | "every-bot";

export interface ToolSwitch {
  readonly tool: CatalogTool;
  readonly on: boolean;
  readonly lock: ToolLock | null;
}

/**
 * An app's tools as on/off switches, grouped by class in CLASS_ORDER. `off`: turned off where
 * the switches are (the app's page: for every Bot; a Bot's apps: for that Bot). On a Bot's apps,
 * `everyBot` and the grant's `classes` lock the tools they leave out.
 */
export function toolSwitches(
  tools: ReadonlyArray<CatalogTool>,
  scope: { readonly off: ReadonlyArray<string>; readonly everyBot?: ReadonlyArray<string>; readonly classes?: ReadonlyArray<ToolClassName> },
): ReadonlyArray<{ readonly cls: ToolClassName; readonly tools: ReadonlyArray<ToolSwitch> }> {
  const off = new Set(scope.off);
  const everyBot = new Set(scope.everyBot ?? []);
  const row = (tool: CatalogTool): ToolSwitch => {
    if (scope.classes !== undefined && !scope.classes.includes(tool.class)) return { tool, on: false, lock: "class" };
    if (everyBot.has(tool.appTool)) return { tool, on: false, lock: "every-bot" };
    return { tool, on: !off.has(tool.appTool), lock: null };
  };
  return CLASS_ORDER.map((cls) => ({ cls, tools: tools.filter((tool) => tool.class === cls).map(row) })).filter((group) => group.tools.length > 0);
}

/** True when two grants would install the same thing. */
export function sameGrant(a: ReadonlyArray<GrantDraft>, b: ReadonlyArray<GrantDraft>): boolean {
  return JSON.stringify(toAllowlist(a)) === JSON.stringify(toAllowlist(b));
}

// ---------------------------------------------------------------- the sandbox rule

/** Classes that act (write, send, delete): what needs Bash in the sandbox, or the opt-in. */
export const ACTING_CLASSES: ReadonlyArray<ToolClassName> = ["write", "outbound", "destructive"];

/** The classes of `classes` that act. */
export const actingClasses = (classes: ReadonlyArray<ToolClassName>): ReadonlyArray<ToolClassName> => classes.filter((cls) => ACTING_CLASSES.includes(cls));

/** The grant with every acting class off (what may be saved while acting grants are not allowed). */
export function readOnly(drafts: ReadonlyArray<GrantDraft>): ReadonlyArray<GrantDraft> {
  return drafts.map((draft) => ({ ...draft, classes: ["read"] }));
}

/** Whether the grant writes, sends or deletes anywhere. */
export const grantActs = (drafts: ReadonlyArray<GrantDraft>): boolean => drafts.some((draft) => actingClasses(draft.classes).length > 0);

// ---------------------------------------------------------------- what the Bot asks for

/**
 * The spec's connector requirements as limits. An imported Bot (not promoted) may get at most
 * what its publisher declared (`requiredConnectors`, BotSpec ceilings): other apps and classes are
 * refused. A Bot authored here only gets suggestions: its owner wrote the spec.
 */
export interface GrantCeiling {
  readonly enforced: boolean;
  readonly byApp: ReadonlyMap<string, { readonly classes: ReadonlyArray<ToolClassName>; readonly reason: string; readonly optional: boolean }>;
}

export function grantCeiling(spec: Pick<BotSpec, "requiredConnectors"> | null, state: Pick<BotState, "trust"> | null): GrantCeiling {
  const enforced = state?.trust.origin === "imported" && state.trust.promotedAt === undefined;
  return {
    enforced,
    byApp: new Map((spec?.requiredConnectors ?? []).map((req) => [req.app, { classes: sortClasses(req.classes), reason: req.reason, optional: req.optional === true }])),
  };
}

export type GrantIssue =
  | { readonly kind: "not-requested"; readonly slug: string; readonly message: string }
  | { readonly kind: "above-ceiling"; readonly slug: string; readonly classes: ReadonlyArray<ToolClassName>; readonly message: string }
  | { readonly kind: "needs-sandbox"; readonly slug: string; readonly classes: ReadonlyArray<ToolClassName>; readonly message: string }
  | { readonly kind: "not-connected"; readonly slug: string; readonly message: string }
  | { readonly kind: "not-installed"; readonly slug: string; readonly message: string };

/**
 * Why a grant can't be saved as is (`blocking`) or deserves a note: an imported Bot getting more
 * than it asked for, an acting class while acting grants are not allowed (no sandbox, no
 * opt-in: `policy`), both blocking; or an app that is not connected yet (its tools appear once it is).
 */
export function grantIssues(
  drafts: ReadonlyArray<GrantDraft>,
  ceiling: GrantCeiling,
  catalog: ReadonlyArray<CatalogApp> | null,
  policy: Pick<ConnectorSandboxPolicy, "nonReadAllowed" | "warning"> | null = null,
): { readonly blocking: ReadonlyArray<GrantIssue>; readonly notes: ReadonlyArray<GrantIssue> } {
  const blocking: Array<GrantIssue> = [];
  const notes: Array<GrantIssue> = [];
  for (const draft of drafts) {
    const acting = actingClasses(draft.classes);
    if (policy !== null && !policy.nonReadAllowed && acting.length > 0) {
      blocking.push({ kind: "needs-sandbox", slug: draft.slug, classes: acting, message: policy.warning });
    }
    const label = connectorApp(draft.slug).label;
    const limit = ceiling.byApp.get(draft.slug);
    if (ceiling.enforced && limit === undefined) {
      blocking.push({ kind: "not-requested", slug: draft.slug, message: `This imported Bot did not ask for ${label}.` });
    } else if (ceiling.enforced && limit !== undefined) {
      const extra = draft.classes.filter((cls) => !limit.classes.includes(cls));
      if (extra.length > 0) {
        blocking.push({ kind: "above-ceiling", slug: draft.slug, classes: extra, message: `This imported Bot asked for ${limit.classes.map((cls) => CLASS_LABEL[cls].toLowerCase()).join(", ")} in ${label}, not ${extra.map((cls) => CLASS_LABEL[cls].toLowerCase()).join(", ")}.` });
      }
    }
    const app = catalog?.find((candidate) => candidate.slug === draft.slug);
    if (catalog !== null && app === undefined) notes.push({ kind: "not-installed", slug: draft.slug, message: `${label} isn't added yet: add it on Connect apps, then connect it.` });
    else if (app !== undefined && app.state !== "connected") notes.push({ kind: "not-connected", slug: draft.slug, message: `${app.name} is not connected yet: the Bot gets its tools once you connect it.` });
  }
  return { blocking, notes };
}

/** The template's (spec's) suggested apps, with where each stands in Executor and in the grant. */
export function suggestedApps(
  spec: Pick<BotSpec, "requiredConnectors"> | null,
  catalog: ReadonlyArray<CatalogApp> | null,
  drafts: ReadonlyArray<GrantDraft>,
): ReadonlyArray<{ readonly slug: string; readonly label: string; readonly classes: ReadonlyArray<ToolClassName>; readonly reason: string; readonly optional: boolean; readonly app: CatalogApp | null; readonly granted: boolean }> {
  return (spec?.requiredConnectors ?? []).map((req) => ({
    slug: req.app,
    label: catalog?.find((app) => app.slug === req.app)?.name ?? connectorApp(req.app).label,
    // What it asks for, within what v1 can grant.
    classes: sortClasses(["read", ...req.classes.filter((cls) => GRANTABLE_CLASSES.includes(cls))]),
    reason: req.reason,
    optional: req.optional === true,
    app: catalog?.find((app) => app.slug === req.app) ?? null,
    granted: drafts.some((draft) => draft.slug === req.app),
  }));
}

/** Tools per class this app would give the Bot under the draft (counts from the catalog). */
export function toolCounts(app: CatalogApp | null, classes: ReadonlyArray<ToolClassName>): { readonly granted: number; readonly hidden: number } {
  if (app === null) return { granted: 0, hidden: 0 };
  let granted = 0;
  let hidden = 0;
  for (const cls of CLASS_ORDER) (classes.includes(cls) ? (granted += app.classes[cls] ?? 0) : (hidden += app.classes[cls] ?? 0));
  return { granted, hidden };
}

// ---------------------------------------------------------------- which Bots may have connectors

/**
 * Connectors are for Claude Bots only (Codex's sandbox can't keep the Executor key from the
 * agent). The fake agent counts in dev for QA. `driver` is T3's provider driver for the Bot's instance.
 */
export function connectorSupport(input: { readonly driver: string | null; readonly instanceId: string | null; readonly dev?: boolean }): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  if (input.driver === "claudeAgent") return { ok: true };
  if (input.dev === true && (input.instanceId === "fake" || input.driver === "acpRegistry")) return { ok: true };
  if (input.driver === null && input.instanceId === null) return { ok: false, reason: "Pick a provider for this Bot first." };
  // A Codex Bot is told by name that it can't have apps.
  if (input.driver === "codex" || input.instanceId === "codex-bots") return { ok: false, reason: CODEX_NO_APPS };
  return { ok: false, reason: "Apps work with Claude Bots only." };
}

/** Bots granted an app (`slug`), from the launcher's overview. */
export function botsUsingApp(overview: ConnectorsOverview | null, slug: string): ReadonlyArray<string> {
  return (overview?.bots ?? []).filter((bot) => bot.installed && bot.allowlist?.apps.some((app) => app.slug === slug)).map((bot) => bot.botId);
}

/**
 * Apps a Bot is granted that don't work now (disconnected, sign-in expired, not installed…), by
 * name: what the sidebar's "Connect apps" row flags. An app nobody uses is not urgent.
 */
export function appsNeedingAttention(apps: ReadonlyArray<CatalogApp> | null, overview: ConnectorsOverview | null): ReadonlyArray<string> {
  const granted = new Set((overview?.bots ?? []).filter((bot) => bot.installed).flatMap((bot) => bot.allowlist?.apps.map((app) => app.slug) ?? []));
  return (apps ?? []).filter((app) => granted.has(app.slug) && app.state !== "connected").map((app) => app.name);
}

/** What fixes an app that needs attention: sign in again, add it again in Connect apps, or nothing to do here. */
export type AttentionAction = "reconnect" | "add-in-executor" | null;

/** Executor error tags that mean the sign-in itself is the problem (expired, revoked, missing). */
const SIGN_IN_TAG = /auth|oauth|credential|expired|revoked|unauthori[sz]ed|forbidden|accountnotfound|token/i;

/**
 * An app that is not connected and not merely waiting for a first sign-in, in words: what is wrong
 * (never Executor's internal tag) and the one action that can fix it.
 */
export function appAttention(app: Pick<CatalogApp, "state" | "reason" | "name">): { readonly line: string; readonly action: AttentionAction } {
  const reason = app.reason ?? "";
  switch (app.state) {
    case "not_installed":
      return { line: "Not set up yet: add it in Connect apps", action: "add-in-executor" };
    case "blocked":
      return { line: "The apps vault's own management app: never given to Bots", action: null };
    case "unhealthy":
      if (reason === "AppNotDeployed") return { line: "Not set up yet: add it in Connect apps", action: "add-in-executor" };
      if (reason === "account_mismatch") return { line: "The account a Bot is pinned to is no longer signed in", action: "reconnect" };
      if (reason === "ambiguous_slug") return { line: "Two apps have this name: remove one in Connect apps", action: null };
      if (reason.startsWith("router_errors")) return { line: "This app can't be reached right now: try again later", action: null };
      if (SIGN_IN_TAG.test(reason)) return { line: "Sign-in expired: connect it again", action: "reconnect" };
      return { line: "Unavailable right now: try again later", action: null };
    default:
      return { line: "Unavailable right now: try again later", action: null };
  }
}

// ---------------------------------------------------------------- the audit

export type AuditOutcome = "ran" | "approved" | "declined" | "refused" | "failed" | "proposed" | "unknown";

export interface AuditRow {
  readonly key: string;
  readonly at: string;
  /** The app's slug (from the audit line, else the tool name's prefix), or null for the adapter's own tools. */
  readonly appSlug: string | null;
  /** "Gmail" (from the app slug), or "Connectors" for the adapter's own status tool. */
  readonly app: string;
  /** "send message", "list messages". */
  readonly action: string;
  readonly cls: ToolClassName | null;
  readonly outcome: AuditOutcome;
  /** Short words for the outcome ("Ran", "Approved and ran", "Refused: rules_stale"…). */
  readonly label: string;
  readonly tone: "neutral" | "good" | "warning" | "bad";
  readonly durationMs: number | null;
}

/** One audit line in words. Nothing in the audit is the call's content (inputs are hashes). */
export function auditRow(entry: ConnectorAuditEntry, index = 0): AuditRow {
  // The tool name as the adapter names it (`<app>_<tool>`); a refused unknown tool has no `app` field.
  const parsed = entry.tool.startsWith("connectors_") ? null : connectorTool(entry.tool, "mcp:connectors");
  const look = entry.app !== undefined ? connectorApp(entry.app) : (parsed?.app ?? null);
  const appSlug = entry.app ?? parsed?.app.slug ?? null;
  const action = entry.tool === "connectors_status" ? "check status" : connectorActionLabel({ action: parsed?.action || entry.tool.replace(/^connectors_/, "") });
  const outcome: AuditOutcome =
    // An intent line with no outcome: about to be sent when the adapter stopped; it may have gone out.
    entry.result === "pending"
      ? "unknown"
      : entry.decision === "refused" || entry.result === "refused"
      ? "refused"
      : entry.decision === "proposed"
        ? "proposed"
        : entry.result === "denied"
          ? "declined"
          : entry.result === "error" || entry.result === "tool_error"
            ? "failed"
            : entry.decision === "approved"
              ? "approved"
              : "ran";
  const label = {
    ran: "Ran",
    approved: "Approved · ran",
    declined: "Declined",
    refused: `Refused${entry.errorCode ? `: ${entry.errorCode.replace(/_/g, " ")}` : ""}`,
    failed: `Failed${entry.errorCode ? `: ${entry.errorCode.replace(/_/g, " ")}` : ""}`,
    proposed: "Proposed",
    unknown: "No outcome recorded (it may have been sent)",
  }[outcome];
  const tone = outcome === "ran" ? "neutral" : outcome === "approved" ? "good" : outcome === "failed" || outcome === "declined" || outcome === "unknown" ? "warning" : outcome === "refused" ? "bad" : "neutral";
  return {
    key: `${entry.ts}:${entry.tool}:${index}`,
    at: entry.ts,
    appSlug: appSlug,
    app: look?.label ?? "Connectors",
    action,
    cls: entry.class ?? null,
    outcome,
    label,
    tone,
    durationMs: typeof entry.durationMs === "number" ? entry.durationMs : null,
  };
}

/**
 * The apps a Bot uses that need the owner now (shell design §2, the owner row's amber line): granted
 * to an installed Bot and not connected, or signed out. In catalog order.
 */
export function appsNeedingYou(apps: ReadonlyArray<CatalogApp> | null, overview: ConnectorsOverview | null): ReadonlyArray<CatalogApp> {
  const granted = new Set((overview?.bots ?? []).filter((bot) => bot.installed).flatMap((bot) => bot.allowlist?.apps.map((app) => app.slug) ?? []));
  return (apps ?? []).filter((app) => granted.has(app.slug) && (app.state !== "connected" || app.status === "signed_out"));
}

/**
 * The owner row's amber line for those apps, or null with none: "Gmail is signed out", "Gmail needs
 * you", "Gmail and Notion need you", "3 apps need you".
 */
export function appsNeedingYouLine(apps: ReadonlyArray<Pick<CatalogApp, "name" | "status">>): string | null {
  if (apps.length === 0) return null;
  if (apps.length === 1) return apps[0]!.status === "signed_out" ? `${apps[0]!.name} is signed out` : `${apps[0]!.name} needs you`;
  if (apps.length === 2) return `${apps[0]!.name} and ${apps[1]!.name} need you`;
  return `${apps.length} apps need you`;
}

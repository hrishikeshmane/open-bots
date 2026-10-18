/**
 * "Can access": what a Bot can reach, in one plain line, wherever its identity shows (details,
 * chat header, roster tooltip). Pure; derived from the launcher's view of the Bot's grant
 * (`GET /v1/connectors`: allowlist, paused) plus its sandbox policy, never from the spec.
 *
 *   botAccess({ allowlist, paused: null })
 *     .line     "Can access: Gmail (reads freely; asks before changing or sending) · Slack (reads freely)"
 *     .compact  "Gmail · Slack"
 *   botAccess({ allowlist: null }).line                  "No apps"
 *   botAccess({ allowlist, paused: "sandbox" }).line     "Apps paused: sandbox off"
 *
 * Honest about asking: reads run without asking (the launcher allows read tools by exact name),
 * and every other class asks first, every time (its managed `ask` rules), so each granted one is
 * named after "asks before". An app that can't run says so instead ("not connected").
 */
import { classVerb, connectorApp, type ConnectorAppKind } from "../chat/connectors.ts";

// The verb table lives with the app kinds (chat/connectors.ts), so draft cards share it without the control client.
export { classVerb };
import type { CatalogApp, ConnectorAllowlist, ConnectorSandboxPolicy, ConnectorsOverview, ToolClassName } from "../control/index.ts";

/** Why a Bot's apps are off: the launcher's `paused`, or a grant that never installed. */
export type AccessPause = "sandbox" | "mcp_json_changed" | "above_ceiling" | "app_held" | "not_installed";

export interface BotAccessInput {
  readonly allowlist: ConnectorAllowlist | null | undefined;
  /** The launcher's `paused` for this Bot (overview). */
  readonly paused?: "sandbox" | "mcp_json_changed" | "above_ceiling" | "app_held" | null | undefined;
  /** False when a grant is stored but not installed (its sessions get no apps). */
  readonly installed?: boolean | undefined;
  /** The launcher's policy: an acting grant pauses while acting grants are not allowed. */
  readonly policy?: Pick<ConnectorSandboxPolicy, "nonReadAllowed"> | null | undefined;
  /** Executor's apps (display names, connection state), when loaded. */
  readonly catalog?: ReadonlyArray<Pick<CatalogApp, "slug" | "name" | "state">> | null | undefined;
}

export interface BotAccessApp {
  readonly slug: string;
  /** "Gmail", or the catalog's name ("Google Calendar"). */
  readonly label: string;
  /** Exactly the granted classes, in order (financial included: it is named as off in v1). */
  readonly classes: ReadonlyArray<ToolClassName>;
  /** "reads freely", "asks before changing or sending"; only "not connected" while Executor has no account. */
  readonly words: ReadonlyArray<string>;
  /** "Gmail (reads freely; asks before changing or sending)". */
  readonly text: string;
  /** False while the app is granted but not connected in Executor; null when the catalog isn't known. */
  readonly connected: boolean | null;
}

export interface BotAccess {
  readonly state: "none" | "apps" | "paused";
  readonly apps: ReadonlyArray<BotAccessApp>;
  readonly paused: AccessPause | null;
  /** The full line: "Can access: …", "No apps" or "Apps paused: sandbox off". */
  readonly line: string;
  /** The chat header's form: "Gmail · Slack", "Gmail · Slack +2", "No apps", "Apps paused". */
  readonly compact: string;
  /** The phone pill's shorter form (its half of a 44px pill): "Gmail +1", "No apps", "Apps paused". */
  readonly short: string;
}

const ORDER: ReadonlyArray<ToolClassName> = ["read", "write", "outbound", "destructive", "financial"];

/** A class as a chip or switch label: "Read", "Change", "Send" ("Post" in Slack), "Delete". */
export function classLabel(cls: ToolClassName, kind: ConnectorAppKind = "other"): string {
  const [verb] = classVerb(cls, kind);
  return verb[0]!.toUpperCase() + verb.slice(1);
}

/** "changing", "changing or sending", "changing, sending or deleting". */
const orList = (items: ReadonlyArray<string>) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} or ${items.at(-1)}`);

/**
 * One app's words, exactly as granted: reading never asks ("reads freely", only when read is
 * granted), every acting class asks first ("asks before changing or sending"), and moving money
 * is named as off, never dropped ("move money: off for now").
 */
export function accessWords(classes: ReadonlyArray<ToolClassName>, kind: ConnectorAppKind): ReadonlyArray<string> {
  const has = new Set(classes);
  const asks = (["write", "outbound", "destructive"] as const).filter((cls) => has.has(cls)).map((cls) => classVerb(cls, kind)[1]);
  return [...(has.has("read") ? ["reads freely"] : []), ...(asks.length > 0 ? [`asks before ${orList(asks)}`] : []), ...(has.has("financial") ? ["move money: off for now"] : [])];
}

const PAUSE_TEXT: Readonly<Record<AccessPause, string>> = {
  sandbox: "Apps paused: sandbox off",
  mcp_json_changed: "Apps paused: .mcp.json edited",
  above_ceiling: "Apps paused: more than this imported Bot asked for",
  app_held: "Apps paused: an app in Executor took one of their names",
  not_installed: "Apps paused: not installed",
};

/** At most `max` names, then "+N". */
function compactNames(labels: ReadonlyArray<string>, max = 2): string {
  if (labels.length <= max + 1) return labels.join(" · ");
  return `${labels.slice(0, max).join(" · ")} +${labels.length - max}`;
}

const ACTING: ReadonlySet<ToolClassName> = new Set(["write", "outbound", "destructive"]);

/** The "Can access" summary for one Bot (see the module comment). */
export function botAccess(input: BotAccessInput): BotAccess {
  const seen = new Set<string>();
  const apps: Array<BotAccessApp> = [];
  for (const grant of input.allowlist?.apps ?? []) {
    if (seen.has(grant.slug)) continue;
    seen.add(grant.slug);
    const look = connectorApp(grant.slug);
    const known = input.catalog?.find((app) => app.slug === grant.slug) ?? null;
    const classes = ORDER.filter((cls) => grant.classes.includes(cls));
    const connected = input.catalog === null || input.catalog === undefined ? null : known?.state === "connected";
    // Not connected, nothing runs (reads included): say only that.
    const words = connected === false ? ["not connected"] : accessWords(classes, look.kind);
    const label = known?.name ?? look.label;
    apps.push({ slug: grant.slug, label, classes, words, text: `${label} (${words.join("; ")})`, connected });
  }
  if (apps.length === 0) return { state: "none", apps, paused: null, line: "No apps", compact: "No apps", short: "No apps" };
  const acts = apps.some((app) => app.classes.some((cls) => ACTING.has(cls)));
  const paused: AccessPause | null =
    input.paused ?? (input.installed === false ? "not_installed" : input.policy?.nonReadAllowed === false && acts ? "sandbox" : null);
  if (paused !== null) return { state: "paused", apps, paused, line: PAUSE_TEXT[paused], compact: "Apps paused", short: "Apps paused" };
  return {
    state: "apps",
    apps,
    paused: null,
    line: `Can access: ${apps.map((app) => app.text).join(" · ")}`,
    compact: compactNames(apps.map((app) => app.label)),
    short: apps.length === 1 ? apps[0]!.label : `${apps[0]!.label} +${apps.length - 1}`,
  };
}

const snake = (slug: string) => slug.replace(/[^a-z0-9]+/gi, "_").toLowerCase();

/**
 * The account an app acts as for this Bot, for a draft's "From"/"As" row: the pinned account's
 * label, else the only linked one; with several and none pinned, Executor picks (`accounts`).
 * `appSlug` may be Executor's (`google-calendar`) or the chat's snake form (`google_calendar`).
 */
export function grantAccount(
  allowlist: ConnectorAllowlist | null | undefined,
  catalog: ReadonlyArray<Pick<CatalogApp, "slug" | "accounts">> | null | undefined,
  appSlug: string,
): { readonly account: string | null; readonly accounts: number } {
  const want = snake(appSlug);
  const grant = allowlist?.apps.find((app) => snake(app.slug) === want);
  const accounts = catalog?.find((app) => snake(app.slug) === want)?.accounts ?? [];
  const pinned = grant?.account === undefined ? undefined : accounts.find((account) => account.id === grant.account);
  if (pinned !== undefined) return { account: pinned.label, accounts: 1 };
  if (accounts.length === 1) return { account: accounts[0]!.label, accounts: 1 };
  return { account: null, accounts: accounts.length };
}

/** One Bot's summary straight from the launcher's overview (and Executor's catalog). */
export function botAccessFromOverview(overview: ConnectorsOverview, botId: string, catalog?: ReadonlyArray<Pick<CatalogApp, "slug" | "name" | "state">> | null): BotAccess {
  const bot = overview.bots.find((entry) => entry.botId === botId) ?? null;
  return botAccess({
    allowlist: bot?.allowlist ?? null,
    paused: bot?.paused ?? null,
    installed: bot === null || bot.allowlist === null ? undefined : bot.installed,
    policy: overview.policy ?? null,
    catalog: catalog ?? null,
  });
}

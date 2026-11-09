/**
 * Connect apps as OpenBots' own (docs/design/apps-v2.md §1): the one grid of cards built from the
 * apps catalog (the feed Executor reads, `GET /v1/executor/available`), the apps already added
 * (`GET /v1/executor/catalog`) and the one-tap vendor apps (`MCP_PRESETS`). Pure; bot-web draws it.
 *
 *   const cards = buildAppCards({ entries, apps, presets: MCP_PRESETS });
 *   recommendedCards(cards)             // ≤ 6 not yet connected: first-run, templates', one-tap, the feed's head
 *   filterCards(cards, { query, group }) // search name, line and category; a chip
 *   connectedCards(cards)               // "N connected" and Your apps (signed-out first)
 *   appsListedHere({ status, entries, apps }) // what a new Bot's intro may name (bots/intro.ts)
 */
import type { AppIcon, AvailableAppEntry, CatalogApp, CatalogRequirement, ExecutorStatus, SignInMethod } from "../control/index.ts";
import { connectorApp } from "../chat/connectors.ts";
import { appsHostProblem, MCP_PRESETS } from "./appsSetup.ts";

// ---------------------------------------------------------------- chips (apps-v2 §1)

export type AppGroupId = "email" | "calendar" | "docs" | "work" | "code" | "ai" | "marketing" | "commerce" | "media" | "other";

/** The chips in one row, then "More" (a menu) for the rest. */
export const APP_GROUPS: ReadonlyArray<{ readonly id: AppGroupId; readonly label: string }> = [
  { id: "email", label: "Email & chat" },
  { id: "calendar", label: "Calendar" },
  { id: "docs", label: "Docs & files" },
  { id: "work", label: "Work" },
  { id: "code", label: "Code" },
];
export const MORE_GROUPS: ReadonlyArray<{ readonly id: AppGroupId; readonly label: string }> = [
  { id: "ai", label: "AI" },
  { id: "marketing", label: "Marketing & social" },
  { id: "commerce", label: "Money & commerce" },
  { id: "media", label: "Design & media" },
  { id: "other", label: "Other" },
];

// The feed's free-text categories (40+, 2026-10-20) on our chips; an unknown one is "Other".
const GROUP_OF: ReadonlyArray<readonly [AppGroupId, RegExp]> = [
  ["email", /^(email|team chat|communication|phone & sms|transactional email|email newsletters|notifications|customer support|video conferencing)$/],
  ["calendar", /^(scheduling & booking|calendar|event management|time tracking software)$/],
  ["docs", /^(documents|notes|file management & storage|spreadsheets|signatures|ai document extraction|knowledge base|docs)$/],
  ["work", /^(project management|crm|sales & crm|productivity|task management|team collaboration|human resources|hr talent & recruitment|accounting|contact management|business intelligence|forms & surveys|analytics|it operations|work)$/],
  ["code", /^(developer tools|databases|server monitoring|security & identity tools|model context protocol|code)$/],
  ["ai", /^(artificial intelligence|ai .*)$/],
  ["marketing", /^(marketing.*|social media.*|url shortener|news & lifestyle)$/],
  ["commerce", /^(ecommerce|commerce|payment processing|fundraising|accounting software)$/],
  ["media", /^(images & design|video & audio|transcription|website builders)$/],
];

/** Which chip a feed category belongs to. */
export function appGroup(category: string | null | undefined): AppGroupId {
  const value = (category ?? "").trim().toLowerCase();
  if (value.length === 0) return "other";
  return GROUP_OF.find(([, pattern]) => pattern.test(value))?.[0] ?? "other";
}

export const groupLabel = (id: AppGroupId | "all"): string => (id === "all" ? "All" : ([...APP_GROUPS, ...MORE_GROUPS].find((group) => group.id === id)?.label ?? "Other"));

// ---------------------------------------------------------------- cards (apps-v2 §1.1)

/**
 * A card's state, which picks its end control and line:
 *   connect        in the catalog, needs a sign-in       Connect (adds it, then signs in)
 *   add            in the catalog, no sign-in            Add
 *   not_signed_in  added, no account yet                 Connect · "Not signed in"
 *   connected      signed in                             Connected · the account ("+1")
 *   signed_out     expired or revoked                    Sign in again · "Signed out"
 *   down           its server isn't answering            none · "Not answering right now"
 *   no_sign_in     added, needs no account               Connected-like ("No sign-in needed"); its card opens the detail
 *   unavailable    added but not running (not deployed, blocked)
 */
export type AppCardState = "connect" | "add" | "not_signed_in" | "connected" | "signed_out" | "down" | "no_sign_in" | "unavailable";

export interface AppPreset {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  readonly line?: string;
  /** The feed's category for it, when the feed doesn't list it (apps not set up; Atlassian never). */
  readonly category?: string;
  /** Its logo when neither its added app nor the catalog has one (apps not set up yet). */
  readonly icons?: ReadonlyArray<AppIcon>;
  /** Names its app was added under before a rename: that app is still this preset's card. */
  readonly formerly?: ReadonlyArray<string>;
}

export interface AppCard {
  /** Stable across the catalog and the app list: `entry:<id>`, `app:<id>` or `preset:<id>`. */
  readonly key: string;
  readonly name: string;
  /** The catalog's one line ("Read, search, send…"), or the app's. */
  readonly description: string;
  readonly category: string | null;
  readonly group: AppGroupId;
  /** The look when it has no icon (bot-ui `AppTile`): a slug bot-kit knows. */
  readonly tile: string;
  readonly icons: ReadonlyArray<AppIcon>;
  readonly state: AppCardState;
  /** Its feed position (null: not in the feed). */
  readonly rank: number | null;
  readonly entry: AvailableAppEntry | null;
  readonly app: CatalogApp | null;
  readonly preset: AppPreset | null;
}

/** An app's state as a card, from the launcher's status (else connectors-mcp's state, an older launcher). */
export function installedState(app: CatalogApp): AppCardState {
  const status = app.status ?? (app.state === "connected" ? "connected" : app.state === "not_connected" ? (app.requirements.length > 0 ? "not_signed_in" : "no_sign_in") : "not_deployed");
  switch (status) {
    case "connected":
      return app.requirements.length === 0 ? "no_sign_in" : "connected";
    case "not_signed_in":
      return "not_signed_in";
    case "signed_out":
      return "signed_out";
    case "down":
      return "down";
    case "no_sign_in":
      return "no_sign_in";
    default:
      return "unavailable";
  }
}

const needsSignIn = (entry: AvailableAppEntry) => entry.auth.length > 0;

/** Lower-case, accents gone: what search compares. */
const fold = (value: string) => value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/**
 * Every card: each catalog entry (the app made from it, once added), each preset (it stands in for
 * the catalog's entry of the same name: one tap, no client to make), then each added app nothing
 * else names (a custom one). The management app is never a card.
 */
export function buildAppCards(input: { readonly entries: ReadonlyArray<AvailableAppEntry>; readonly apps: ReadonlyArray<CatalogApp>; readonly presets?: ReadonlyArray<AppPreset> }): Array<AppCard> {
  const apps = input.apps.filter((app) => app.slug !== "executor" && app.state !== "blocked");
  const presets = input.presets ?? [];
  const byPackage = new Map(apps.filter((app) => typeof app.copiedFrom === "string").map((app) => [app.copiedFrom as string, app]));
  const used = new Set<string>();
  const cards: Array<AppCard> = [];
  const presetNames = new Set(presets.map((preset) => fold(preset.name)));
  for (const preset of presets) {
    // The preset's app once added (a custom MCP app on its slug, its name or a name it had).
    const names = new Set([preset.name, ...(preset.formerly ?? [])].map(fold));
    const app = apps.find((candidate) => !used.has(candidate.id) && candidate.copiedFrom == null && (candidate.slug === preset.id || names.has(fold(candidate.name)))) ?? null;
    if (app) used.add(app.id);
    const entry = input.entries.find((candidate) => fold(candidate.name) === fold(preset.name)) ?? null;
    const category = entry?.category ?? preset.category ?? null;
    cards.push({
      key: `preset:${preset.id}`,
      name: preset.name,
      description: preset.line ?? entry?.description ?? `Run by ${preset.name.split(" ")[0]}`,
      category,
      group: appGroup(category),
      tile: preset.id,
      icons: app?.icons?.length ? app.icons : entry?.icons?.length ? entry.icons : (preset.icons ?? []),
      state: app ? installedState(app) : "connect",
      rank: entry?.rank ?? null,
      entry,
      app,
      preset,
    });
  }
  for (const entry of input.entries) {
    if (presetNames.has(fold(entry.name))) continue;
    const app = byPackage.get(entry.package) ?? null;
    if (app) used.add(app.id);
    cards.push({
      key: `entry:${entry.id}`,
      name: entry.name,
      description: entry.description,
      category: entry.category,
      group: appGroup(entry.category),
      tile: entry.id,
      icons: entry.icons ?? [],
      state: app ? installedState(app) : needsSignIn(entry) ? "connect" : "add",
      rank: entry.rank ?? null,
      entry,
      app,
      preset: null,
    });
  }
  for (const app of apps) {
    if (used.has(app.id)) continue;
    cards.push({ key: `app:${app.id}`, name: app.name, description: "", category: null, group: "other", tile: app.slug, icons: app.icons ?? [], state: installedState(app), rank: null, entry: null, app, preset: null });
  }
  return cards;
}

/** Added and signed in (or needing no sign-in), signed out or down: what "N connected" counts. */
const ADDED: ReadonlySet<AppCardState> = new Set(["connected", "signed_out", "down", "no_sign_in", "not_signed_in"]);

/** Your apps (Grok's installed view): signed-out apps first, then down, then the rest A–Z. */
export function connectedCards(cards: ReadonlyArray<AppCard>): Array<AppCard> {
  const order: Partial<Record<AppCardState, number>> = { signed_out: 0, down: 1, not_signed_in: 2 };
  return cards.filter((card) => card.app !== null && ADDED.has(card.state)).sort((a, b) => (order[a.state] ?? 3) - (order[b.state] ?? 3) || a.name.localeCompare(b.name));
}

/** "N connected": apps signed in (or that need no sign-in). */
export const connectedCount = (cards: ReadonlyArray<AppCard>) => cards.filter((card) => card.state === "connected" || card.state === "no_sign_in").length;

/** Apps OpenBots puts first, in order (apps-v2 §1): OpenBot's first-run apps, templates' suggestions, the one-tap vendor apps. */
export const RECOMMENDED_FIRST: ReadonlyArray<string> = ["gmail", "google-calendar", "notion", "linear", "slack", "google-drive", "airtable", "atlassian"];

/** A card's app id: the preset's, the feed entry's or the added app's slug (what templates and RECOMMENDED_FIRST name). */
export const cardAppId = (card: AppCard): string => card.preset?.id ?? card.entry?.id ?? card.app?.slug ?? card.key;

/** Recommended (≤ 6, not yet connected): our list first, then the feed's hand-picked head (its first 45). */
export function recommendedCards(cards: ReadonlyArray<AppCard>, { limit = 6, first = RECOMMENDED_FIRST }: { readonly limit?: number; readonly first?: ReadonlyArray<string> } = {}): Array<AppCard> {
  const open = cards.filter((card) => card.state === "connect" || card.state === "add" || card.state === "not_signed_in");
  const idOf = cardAppId;
  const picked: Array<AppCard> = [];
  for (const id of first) {
    const card = open.find((candidate) => idOf(candidate) === id);
    if (card && !picked.includes(card)) picked.push(card);
  }
  for (const card of open.filter((candidate) => candidate.rank !== null && candidate.rank < 45).sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0))) {
    if (picked.length >= limit) break;
    if (!picked.includes(card)) picked.push(card);
  }
  return picked.slice(0, limit);
}

/**
 * What Connect apps can offer on this install, for a new Bot's intro (bots/intro.ts `IntroAppsHere`),
 * read the way Connect apps reads it: null when Executor's status is unknown (the read failed);
 * `canRun` false when this computer can't run apps (`appsHostProblem`: nothing may be promised);
 * `listed` its cards (`buildAppCards` over the feed, the apps added and the one-tap apps), or null
 * while apps are off or a read failed (it lists the whole feed once they are on).
 */
export function appsListedHere(input: {
  readonly status: ExecutorStatus | null;
  readonly entries: ReadonlyArray<AvailableAppEntry> | null;
  readonly apps: ReadonlyArray<CatalogApp> | null;
}): { readonly canRun: boolean; readonly listed: ReadonlyArray<{ readonly id: string; readonly name: string }> | null } | null {
  const { status } = input;
  if (status === null) return null;
  if (appsHostProblem(status) !== null) return { canRun: false, listed: [] };
  if (status.configured !== true || !status.reachable || input.entries === null || input.apps === null) return { canRun: true, listed: null };
  const cards = buildAppCards({ entries: input.entries, apps: input.apps, presets: MCP_PRESETS });
  return { canRun: true, listed: cards.map((card) => ({ id: cardAppId(card), name: card.name })) };
}

/** A pasted address (the search box takes a URL too): the URL, or null. */
export function pastedUrl(query: string): string | null {
  const value = query.trim();
  if (!/^https?:\/\/\S+$/i.test(value)) return null;
  try {
    return new URL(value).href;
  } catch {
    return null;
  }
}

/** The grid as filtered: by a search over name, line and category, and a chip ("all" for every one). A–Z. */
export function filterCards(cards: ReadonlyArray<AppCard>, { query = "", group = "all" }: { readonly query?: string; readonly group?: AppGroupId | "all" } = {}): Array<AppCard> {
  const needle = fold(query.trim());
  const scored = cards
    .filter((card) => group === "all" || card.group === group)
    .flatMap((card) => {
      if (needle.length === 0) return [{ card, score: 0 }];
      const name = fold(card.name);
      const score = name === needle ? 0 : name.startsWith(needle) ? 1 : name.includes(needle) ? 2 : fold(`${card.description} ${card.category ?? ""} ${groupLabel(card.group)}`).includes(needle) ? 3 : -1;
      return score < 0 ? [] : [{ card, score }];
    });
  return scored.sort((a, b) => a.score - b.score || a.card.name.localeCompare(b.card.name)).map((entry) => entry.card);
}

/** The card's one line under its name (apps-v2 §1.1). */
export function cardLine(card: AppCard): string {
  const accounts = card.app?.accounts ?? [];
  switch (card.state) {
    case "connected":
      return accounts.length === 0 ? (card.description || "Connected") : accounts.length === 1 ? (accounts[0]?.label ?? "") : `${accounts[0]?.label ?? ""} +${accounts.length - 1}`;
    case "not_signed_in":
      return "Not signed in";
    case "signed_out":
      return "Signed out";
    case "down":
      return "Not answering right now";
    case "no_sign_in":
      return card.description || "No sign-in needed";
    case "unavailable":
      return "Not working right now";
    default:
      return card.description;
  }
}

/** The card's look when it has no icon: bot-kit's tile for its slug. */
export const cardTile = (card: AppCard) => connectorApp(card.tile);

/** The icon for a theme: its own for that theme, else one without a theme, else any. */
export function iconFor(icons: ReadonlyArray<AppIcon>, theme: "light" | "dark"): AppIcon | null {
  return icons.find((icon) => icon.theme === theme) ?? icons.find((icon) => icon.theme === null) ?? icons[0] ?? null;
}

// ---------------------------------------------------------------- signing in (apps-v2 §2)

/** The methods a requirement offers, a browser sign-in first (§2: "Two methods: a ToggleGroup, sign-in first"). */
export function signInMethods(requirement: CatalogRequirement | null | undefined): Array<SignInMethod> {
  const methods = [...(requirement?.methods ?? [])];
  return methods.sort((a, b) => Number(a.type !== "oauth2" || a.grant === "client_credentials") - Number(b.type !== "oauth2" || b.grant === "client_credentials"));
}

/** What a catalog entry signs in with before it is added (its `auth[]` kinds): `browser`, `key`, both, or nothing. */
export function entrySignIn(entry: AvailableAppEntry | null): { readonly browser: boolean; readonly key: boolean } {
  const kinds = new Set((entry?.auth ?? []).map((auth) => auth.kind));
  return { browser: kinds.has("oauth2"), key: kinds.has("secrets") };
}

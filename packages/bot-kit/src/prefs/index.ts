/**
 * Local preferences of this browser (or app install): what new Bots start
 * with, first-run state, roster layout. One versioned JSON document
 * under `openbots.prefs.v1` in the host's key/value storage (localStorage in
 * bot-web, via the adapter's `KeyValueStorage`). Theme stays with bot-ui
 * (`openbots:theme`).
 *
 * Reading never fails: a missing, corrupt or partly invalid document falls
 * back field by field to the defaults. Writing merges a patch and stores the
 * whole document.
 *
 *   const prefs = readPrefs(storage);                  // Prefs
 *   writePrefs(storage, { defaultModel: { instanceId: "claude-bots", model: "claude-sonnet-5-5" } });
 *   const store = makePrefsStore(storage);             // get / set / subscribe (useSyncExternalStore)
 *
 * bot-web: `usePrefs()`, `readPrefs()`, `writePrefs()` in `~/lib/prefs`.
 *
 * Older documents may carry `notifications` and `bots`: the in-browser notification switches,
 * which never showed anything and were removed for the phone loop's Web Push ("This device",
 * docs/hld/phone-loop.md §5.5; research 18 bug 1). They stay in storage, untouched and unread.
 * `chat.tintedBubbles` is the "Colored bubbles" switch that `accent` replaced (2026-11-09). Its
 * default was ON in every release (v0.2.0, v0.4.0, v0.5.0) and OFF only in unreleased builds from
 * 2026-10-20 to 11-09, which also stored `welcome.openBotAt` (added the same day). So in a document
 * with no `accent` whose `welcome` has no `openBotAt`, a stored `false` is the person's "off" and
 * reads as the neutral accent (`legacyAccent`); the next write stores `accent`, which wins from
 * then on (the old field stays in storage, unread, as `notifications` does). Anywhere else it is not read: a `false` there was a default as often as a choice.
 */
import type { KeyValueStorage, ModelEffortView, ModelOptionView, ModelRef, ProviderView } from "@open-bots/t3-adapter/types";
import { SIDEBAR_ORDERS, type SidebarOrder } from "../roster/view.ts";

export const PREFS_KEY = "openbots.prefs.v1";
export const PREFS_VERSION = 1 as const;

/** The roster's local layout (this browser): what the sidebar shows and in which order. */
export interface RosterPrefs {
  /** Power users: list the server's raw T3 projects and threads under the Bots. */
  readonly showRawT3Projects: boolean;
  /** Section names in the user's order; sections not listed follow alphabetically. */
  readonly sectionOrder: ReadonlyArray<string>;
  /** Pinned Bots' slugs in pin order (phone home avatars, ⌘1…9); BotState says which are pinned. */
  readonly pinOrder: ReadonlyArray<string>;
  /** Settings › Advanced › Sidebar order (this device): unpinned Bots by news ("recent") or by name ("yours"). */
  readonly sidebarOrder: SidebarOrder;
}

/** Settings › Appearance › Accent (Grok's): your messages take the open Bot's color, or the neutral one. */
export const ACCENTS = ["bot", "neutral"] as const;
export type Accent = (typeof ACCENTS)[number];

/**
 * Settings › General › Chat width (settings-plus §1.3): how wide the feed and the composer may get
 * on a computer or tablet (bot-ui theme.css `data-chat-width`). A phone is always full width.
 */
export const CHAT_WIDTHS = ["narrow", "medium", "wide"] as const;
export type ChatWidth = (typeof CHAT_WIDTHS)[number];

/** Settings › General › Motion (§1.4): as this computer asks, or reduced here whatever it asks. */
export const MOTIONS = ["system", "reduced"] as const;
export type Motion = (typeof MOTIONS)[number];

export interface Prefs {
  readonly version: typeof PREFS_VERSION;
  /** Provider instance and model for new Bots; null means the bots instance's own default. */
  readonly defaultModel: ModelRef | null;
  /**
   * New Bots start with the intro turn (bot-kit `bots/intro.ts`): the create form's "Skip intro"
   * starts from this. Added within v1: older documents read true.
   */
  readonly newBotIntro: boolean;
  /**
   * The first-run readiness checklist: when it was finished or skipped (ISO), null until then.
   * `openBotAt`: when this browser made OpenBot for an install with no Bots (once: a Bot deleted
   * later is not made again).
   */
  readonly welcome: { readonly seenAt: string | null; readonly openBotAt: string | null };
  /** Added in v1 without a version bump: older documents read the defaults. */
  readonly roster: RosterPrefs;
  /** Added in v1 without a version bump: older documents read "bot" (see the note on `chat` above). */
  readonly accent: Accent;
  /** The browser checks spelling in text fields (Settings › Appearance). Added in v1: older documents read true. */
  readonly spellcheck: boolean;
  /** Added in v1: older documents read "medium". */
  readonly chatWidth: ChatWidth;
  /** Added in v1: older documents read "system". */
  readonly motion: Motion;
}

export interface PrefsPatch {
  readonly defaultModel?: ModelRef | null;
  readonly newBotIntro?: boolean;
  readonly welcome?: Partial<Prefs["welcome"]>;
  readonly roster?: Partial<RosterPrefs>;
  readonly accent?: Accent;
  readonly spellcheck?: boolean;
  readonly chatWidth?: ChatWidth;
  readonly motion?: Motion;
}

export const DEFAULT_PREFS: Prefs = Object.freeze({
  version: PREFS_VERSION,
  defaultModel: null,
  newBotIntro: true,
  welcome: Object.freeze({ seenAt: null, openBotAt: null }),
  roster: Object.freeze({ showRawT3Projects: false, sectionOrder: Object.freeze([]), pinOrder: Object.freeze([]), sidebarOrder: "recent" as SidebarOrder }),
  accent: "bot",
  spellcheck: true,
  chatWidth: "medium",
  motion: "system",
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const nonEmpty = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

function decodeModel(value: unknown): ModelRef | null {
  if (!isRecord(value) || !nonEmpty(value.instanceId) || !nonEmpty(value.model)) return null;
  const options = decodeOptions(value.options);
  return { instanceId: value.instanceId.trim(), model: value.model.trim(), ...(options.length > 0 ? { options } : {}) };
}

/** A starting model's options (its effort, Settings › Starting model): at most a few, short ids and values. */
function decodeOptions(value: unknown): ReadonlyArray<ModelOptionView> {
  if (!Array.isArray(value)) return [];
  const options: Array<ModelOptionView> = [];
  for (const item of value.slice(0, 8)) {
    if (!isRecord(item) || !nonEmpty(item.id) || item.id.length > 64) continue;
    const option = item.value;
    if (typeof option === "boolean" || (typeof option === "string" && option.length > 0 && option.length <= 64)) options.push({ id: item.id, value: option });
  }
  return options;
}

/** At most this many names in a roster order list; enough for any roster, small in storage. */
const MAX_ORDER = 500;

/** A list of distinct non-blank strings (trimmed), or [] for anything else. */
function decodeNames(value: unknown): ReadonlyArray<string> {
  if (!Array.isArray(value)) return [];
  const names: Array<string> = [];
  for (const item of value) {
    if (!nonEmpty(item)) continue;
    const name = item.trim().slice(0, 200);
    if (!names.includes(name)) names.push(name);
    if (names.length >= MAX_ORDER) break;
  }
  return names;
}

function decodeRoster(value: unknown): RosterPrefs {
  const raw = isRecord(value) ? value : {};
  return {
    showRawT3Projects: typeof raw.showRawT3Projects === "boolean" ? raw.showRawT3Projects : DEFAULT_PREFS.roster.showRawT3Projects,
    sectionOrder: decodeNames(raw.sectionOrder),
    pinOrder: decodeNames(raw.pinOrder),
    sidebarOrder: SIDEBAR_ORDERS.find((order) => order === raw.sidebarOrder) ?? DEFAULT_PREFS.roster.sidebarOrder,
  };
}

/**
 * The accent a document from a release before `accent` existed (v0.5.0 and older) chose with its
 * "Colored bubbles" switch: off is "neutral". Null for anything else (see the note at the top).
 */
function legacyAccent(value: Record<string, unknown>): Accent | null {
  if (value.accent !== undefined || !isRecord(value.chat) || value.chat.tintedBubbles !== false) return null;
  return isRecord(value.welcome) && !("openBotAt" in value.welcome) ? "neutral" : null;
}

/**
 * Any stored value → valid Prefs. Unknown keys are dropped; a document from a newer
 * version is read for the fields this version knows (and rewritten as v1 on the next write).
 */
export function decodePrefs(value: unknown): Prefs {
  if (!isRecord(value)) return DEFAULT_PREFS;
  const welcome = isRecord(value.welcome) ? value.welcome : {};
  return {
    version: PREFS_VERSION,
    defaultModel: decodeModel(value.defaultModel),
    newBotIntro: typeof value.newBotIntro === "boolean" ? value.newBotIntro : DEFAULT_PREFS.newBotIntro,
    welcome: { seenAt: nonEmpty(welcome.seenAt) ? welcome.seenAt : null, openBotAt: nonEmpty(welcome.openBotAt) ? welcome.openBotAt : null },
    roster: decodeRoster(value.roster),
    accent: ACCENTS.find((accent) => accent === value.accent) ?? legacyAccent(value) ?? DEFAULT_PREFS.accent,
    spellcheck: typeof value.spellcheck === "boolean" ? value.spellcheck : DEFAULT_PREFS.spellcheck,
    chatWidth: CHAT_WIDTHS.find((width) => width === value.chatWidth) ?? DEFAULT_PREFS.chatWidth,
    motion: MOTIONS.find((motion) => motion === value.motion) ?? DEFAULT_PREFS.motion,
  };
}

/** Parses the stored JSON; corrupt or missing → defaults. */
export function parsePrefs(raw: string | null): Prefs {
  if (raw === null || raw.trim() === "") return DEFAULT_PREFS;
  try {
    return decodePrefs(JSON.parse(raw));
  } catch {
    return DEFAULT_PREFS;
  }
}

export function mergePrefs(current: Prefs, patch: PrefsPatch): Prefs {
  return decodePrefs({
    ...current,
    ...(patch.defaultModel === undefined ? {} : { defaultModel: patch.defaultModel }),
    ...(patch.newBotIntro === undefined ? {} : { newBotIntro: patch.newBotIntro }),
    welcome: { ...current.welcome, ...patch.welcome },
    roster: { ...current.roster, ...patch.roster },
    ...(patch.accent === undefined ? {} : { accent: patch.accent }),
    ...(patch.spellcheck === undefined ? {} : { spellcheck: patch.spellcheck }),
    ...(patch.chatWidth === undefined ? {} : { chatWidth: patch.chatWidth }),
    ...(patch.motion === undefined ? {} : { motion: patch.motion }),
  });
}

function safeGet(storage: KeyValueStorage): string | null {
  try {
    return storage.getItem(PREFS_KEY);
  } catch {
    return null;
  }
}

export function readPrefs(storage: KeyValueStorage): Prefs {
  return parsePrefs(safeGet(storage));
}

function storedObject(raw: string | null): Record<string, unknown> {
  if (raw === null) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Merges `patch` into the stored prefs and saves them. Returns the merged prefs (storage errors are
 * swallowed). Keys this version does not know, at the top level and inside `welcome` and
 * `roster`, are kept, and so is a newer `version`: an older bot-web never erases a newer one's prefs.
 */
export function writePrefs(storage: KeyValueStorage, patch: PrefsPatch): Prefs {
  const raw = safeGet(storage);
  const stored = storedObject(raw);
  const next = mergePrefs(parsePrefs(raw), patch);
  const document = {
    ...stored,
    ...next,
    version: typeof stored.version === "number" && stored.version > PREFS_VERSION ? stored.version : PREFS_VERSION,
    welcome: { ...(isRecord(stored.welcome) ? stored.welcome : {}), ...next.welcome },
    roster: { ...(isRecord(stored.roster) ? stored.roster : {}), ...next.roster },
  };
  try {
    storage.setItem(PREFS_KEY, JSON.stringify(document));
  } catch {
    // Storage full or blocked: the change still applies to this read.
  }
  return next;
}

export interface PrefsStore {
  /** The current prefs; the same object until the stored JSON changes (safe for useSyncExternalStore). */
  readonly get: () => Prefs;
  readonly set: (patch: PrefsPatch) => Prefs;
  readonly subscribe: (listener: () => void) => () => void;
  /** Re-reads storage and notifies when it changed elsewhere (another tab's `storage` event). */
  readonly refresh: () => void;
}

/** A subscribable prefs store over one storage (one per app). */
export function makePrefsStore(storage: KeyValueStorage): PrefsStore {
  const listeners = new Set<() => void>();
  let cached: { readonly raw: string | null; readonly prefs: Prefs } = { raw: safeGet(storage), prefs: readPrefs(storage) };
  const get = () => {
    const raw = safeGet(storage);
    if (raw !== cached.raw) cached = { raw, prefs: parsePrefs(raw) };
    return cached.prefs;
  };
  const notify = () => {
    for (const listener of listeners) listener();
  };
  return {
    get,
    set: (patch) => {
      const next = writePrefs(storage, patch);
      notify();
      return next;
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refresh: () => {
      const before = cached.prefs;
      if (get() !== before) notify();
    },
  };
}

/**
 * What a new Bot runs on when nobody picked a default (QA-044; owner, 2026-12-13: "for all bots"):
 * Claude Sonnet 5.5 on the bots instance at DEFAULT_BOT_EFFORT, balanced for a teammate that runs
 * routines all day. T3's own instance default is
 * the costliest model (Fable), so it is only the fallback when the instance doesn't list Sonnet.
 */
export const RECOMMENDED_BOT_MODEL = "claude-sonnet-5-5";

/**
 * The reasoning effort every Bot starts on when the owner hasn't picked one (owner, 2026-12-13:
 * "default model as sonnet 5.5", "for all bots", "with medium effort level"). Given only where the
 * model takes that level: Claude's `effort`, Codex's `reasoningEffort` and an ACP agent's
 * `thought_level` all have it; a model without a reasoning control is sent no option.
 */
export const DEFAULT_BOT_EFFORT = "medium";

/**
 * Stored for "Default effort" picked on purpose (Settings › Starting model): the provider decides,
 * so no level is sent. Never sent itself: `withDefaultEffort` turns it into no option.
 */
export const PROVIDER_EFFORT = "default";

type EffortModel = { readonly slug: string; readonly name?: string; readonly effort?: ModelEffortView | null };

/** The model's reasoning control on `models` (T3's descriptor), or null when it has none or isn't listed. */
export function effortControlOf(ref: Pick<ModelRef, "model">, models: ReadonlyArray<EffortModel>): ModelEffortView | null {
  return models.find((model) => model.slug === ref.model)?.effort ?? null;
}

/**
 * `ref` with the effort a new Bot starts on: the level it names when the model takes it (the
 * owner's choice), none for `PROVIDER_EFFORT` (the owner chose the provider's own), else
 * DEFAULT_BOT_EFFORT when the model takes it, else none. Its other options stay. A model without
 * a reasoning control (or not listed) is returned as it is.
 */
export function withDefaultEffort(ref: ModelRef, models: ReadonlyArray<EffortModel>): ModelRef {
  const effort = effortControlOf(ref, models);
  if (effort === null) return ref;
  const chosen = ref.options?.find((option) => option.id === effort.id)?.value;
  const takes = (level: unknown): level is string => typeof level === "string" && effort.levels.some((candidate) => candidate.id === level);
  const level = chosen === PROVIDER_EFFORT ? null : takes(chosen) ? chosen : takes(DEFAULT_BOT_EFFORT) ? DEFAULT_BOT_EFFORT : null;
  const others = (ref.options ?? []).filter((option) => option.id !== effort.id);
  const options = level === null ? others : [...others, { id: effort.id, value: level }];
  const { options: _dropped, ...base } = ref;
  return options.length > 0 ? { ...base, options } : base;
}

/** `withDefaultEffort` on the instance `ref` names (its models as the server lists them). */
export function withStartingEffort(ref: ModelRef, providers: ReadonlyArray<Pick<ProviderView, "instanceId" | "models">>): ModelRef {
  return withDefaultEffort(ref, providers.find((provider) => provider.instanceId === ref.instanceId)?.models ?? []);
}

/** The effort level `ref` runs on, by its label ("Medium"), or null for none (the provider's own). */
export function effortLabelOf(ref: ModelRef, models: ReadonlyArray<EffortModel>): string | null {
  const effort = effortControlOf(ref, models);
  const value = effort ? ref.options?.find((option) => option.id === effort.id)?.value : undefined;
  return effort?.levels.find((level) => level.id === value)?.label ?? null;
}

/** "Claude Sonnet 5.5 · Medium": the model's name and its effort, as Settings › Starting model shows it. */
export function startingModelLabel(ref: ModelRef, providers: ReadonlyArray<Pick<ProviderView, "instanceId" | "models">>): string {
  const models = providers.find((provider) => provider.instanceId === ref.instanceId)?.models ?? [];
  const name = models.find((model) => model.slug === ref.model)?.name ?? ref.model;
  const effort = effortLabelOf(ref, models);
  return effort ? `${name} · ${effort}` : name;
}

/**
 * What Settings › Starting model stores for a pick (`current`: the starting model in effect, with
 * its effort). Another model starts on the default effort, so it is stored without one. The same
 * model with a level stores that level; the same model with none is "Default effort" picked on
 * purpose, stored as `PROVIDER_EFFORT` so the default effort doesn't come back on the next read.
 */
export function startingModelChoice(current: ModelRef | null, next: ModelRef, models: ReadonlyArray<EffortModel>): ModelRef {
  const base = { instanceId: next.instanceId, model: next.model };
  const effort = effortControlOf(next, models);
  const same = current !== null && current.instanceId === next.instanceId && current.model === next.model;
  if (!same || effort === null) return base;
  const value = next.options?.find((option) => option.id === effort.id)?.value;
  const level = typeof value === "string" && effort.levels.some((candidate) => candidate.id === value) ? value : PROVIDER_EFFORT;
  return { ...base, options: [{ id: effort.id, value: level }] };
}

const effortKey = (ref: ModelRef): string =>
  JSON.stringify([...(ref.options ?? [])].filter((option) => option.value !== PROVIDER_EFFORT).map((option) => [option.id, option.value]).toSorted(([a], [b]) => String(a).localeCompare(String(b))));

/**
 * The Bots that run on something other than the starting model (`starting`, with its effort):
 * another model or another effort on the same instance. A Bot on another instance (a Codex Bot
 * when the starting model is Claude's) is not counted: it can't run that model, and moving it
 * would move its provider. Settings › Starting model offers to move these, on a tap.
 */
export function botsOffStartingModel(
  bots: ReadonlyArray<{ readonly slug: string; readonly model: ModelRef | null }>,
  starting: ModelRef | null,
): ReadonlyArray<string> {
  if (starting === null) return [];
  return bots
    .filter((bot) => bot.model !== null && bot.model.instanceId === starting.instanceId && (bot.model.model !== starting.model || effortKey(bot.model) !== effortKey(starting)))
    .map((bot) => bot.slug);
}

export interface ResolvedBotModel {
  /** The model to create the Bot with, or null when no usable instance offers one. */
  readonly model: ModelRef | null;
  /**
   * "prefs": the saved default; "recommended": RECOMMENDED_BOT_MODEL on the bots instance;
   * "instance-default": the bots instance's own default (it doesn't list the recommended one).
   */
  readonly source: "prefs" | "recommended" | "instance-default" | "none";
  /** The saved default exists but cannot be used here (instance missing/disabled, model gone, not the bots instance). */
  readonly stale: boolean;
}

/** The model a Bot starts on with no saved default: the recommended one when listed, else the instance's default. */
function recommendedSlugOf(provider: ProviderView): { readonly slug: string; readonly recommended: boolean } | null {
  if (provider.models.some((model) => model.slug === RECOMMENDED_BOT_MODEL)) return { slug: RECOMMENDED_BOT_MODEL, recommended: true };
  const fallback = provider.models.find((model) => model.isDefault) ?? provider.models[0];
  return fallback ? { slug: fallback.slug, recommended: false } : null;
}

/**
 * The model a new Bot starts with: the saved default when the server still offers it (and, unless
 * `allowAnyProvider`, it is on the bots instance), else RECOMMENDED_BOT_MODEL on the bots
 * instance, else (not listed there) the bots instance's default model.
 */
export function resolveDefaultBotModel(
  prefs: Prefs,
  providers: ReadonlyArray<ProviderView>,
  options: { readonly botsInstanceId: string; readonly allowAnyProvider?: boolean; readonly extraInstanceIds?: ReadonlyArray<string> },
): ResolvedBotModel {
  const usable = (ref: ModelRef) => {
    // Another Bots instance (codex-bots) may hold the saved default too; never a non-Bots one.
    if (!options.allowAnyProvider && ref.instanceId !== options.botsInstanceId && !(options.extraInstanceIds ?? []).includes(ref.instanceId)) return false;
    const provider = providers.find((candidate) => candidate.instanceId === ref.instanceId);
    return provider !== undefined && provider.enabled && provider.models.some((model) => model.slug === ref.model);
  };
  const saved = prefs.defaultModel;
  if (saved !== null && usable(saved)) return { model: withStartingEffort(saved, providers), source: "prefs", stale: false };
  const bots = providers.find((candidate) => candidate.instanceId === options.botsInstanceId && candidate.enabled);
  const fallback = bots ? recommendedSlugOf(bots) : null;
  return {
    model: bots && fallback ? withStartingEffort({ instanceId: bots.instanceId, model: fallback.slug }, providers) : null,
    source: bots && fallback ? (fallback.recommended ? "recommended" : "instance-default") : "none",
    stale: saved !== null,
  };
}

type ModelEntry = { readonly slug: string; readonly name?: string };

/** "haiku-5-5", "haiku-4-5-20251001", "Haiku 4.5": one- or two-digit parts (never a date). */
const HAIKU_VERSION = /haiku[-_ ](\d{1,2})(?!\d)(?:[-_.](\d{1,2})(?!\d))?/i;

/**
 * A Haiku's version from its slug or name (`claude-haiku-5-5`, `claude-haiku-4-5-20251001`,
 * "Claude Haiku 4.5") as [major, minor], or null for anything that isn't a Haiku.
 */
export function haikuVersion(model: ModelEntry): readonly [number, number] | null {
  const match = HAIKU_VERSION.exec(model.slug) ?? HAIKU_VERSION.exec(model.name ?? "");
  return match ? [Number(match[1]), Number(match[2] ?? 0)] : null;
}

/** The newest Haiku in a list (its slug; the plain id before a 1M-context variant), or null. */
export function newestHaiku(models: ReadonlyArray<ModelEntry>): string | null {
  let best: { readonly slug: string; readonly version: readonly [number, number]; readonly long: boolean } | null = null;
  for (const model of models) {
    const version = haikuVersion(model);
    if (version === null) continue;
    const long = /\[1m\]$/i.test(model.slug);
    const newer = best === null || version[0] > best.version[0] || (version[0] === best.version[0] && (version[1] > best.version[1] || (version[1] === best.version[1] && best.long && !long)));
    if (newer) best = { slug: model.slug, version, long };
  }
  return best?.slug ?? null;
}

/**
 * The model pickers' one-line hints (QA-044), for a whole list: the newest Haiku is the lightest,
 * an older Haiku says so, Sonnet is balanced, Opus and Fable use the most; null for anything else
 * (the fake agent). A host's model list is no proof a model runs (fresh-install QA FI-02: the
 * host's Bedrock routing mapped Haiku 4.5 to a profile its account rejected), so the plan wording ("on your
 * plan") is only for a model that has completed a turn on this host (`proven`: usage `provenModels`);
 * every other one says "not tried here yet", gently: the proof can be gone without the model
 * having failed (a deleted Bot's transcripts T3 never scanned, real-Claude QA RC3-07). `proven`
 * null: not known (yet), so neither is said.
 */
/**
 * Whether a model has completed a turn here (`proven`: usage `provenModels`, the model ids Claude
 * records): the slug itself, or, for a 1M-context variant (`…[1m]`), its base model, which is
 * what a transcript names for it.
 */
export function ranHere(proven: ReadonlySet<string>, slug: string): boolean {
  return proven.has(slug) || (/\[1m\]$/i.test(slug) && proven.has(slug.replace(/\[1m\]$/i, "")));
}

export function modelCostHints(models: ReadonlyArray<ModelEntry>, options: { readonly proven: ReadonlySet<string> | null }): ReadonlyMap<string, string | null> {
  const newest = newestHaiku(models);
  const lightestCodex = lightestCodexModel(models);
  const hints = new Map<string, string | null>();
  for (const model of models) {
    const text = `${model.slug} ${model.name ?? ""}`;
    const proven = options.proven === null ? null : ranHere(options.proven, model.slug);
    let base: string | null = null;
    if (/haiku/i.test(text)) base = model.slug === newest ? (proven === true ? "lightest on your plan" : "lightest") : "light, older model";
    else if (/sonnet/i.test(text)) base = "balanced";
    else if (/opus|fable/i.test(text)) base = proven === true ? "uses the most of your plan" : "uses the most";
    else {
      // Codex's tiers (CP-08). T3's usage scan proves Claude models only, so no plan wording here.
      const tier = codexTier(model);
      hints.set(model.slug, tier === "light" ? (model.slug === lightestCodex ? "lightest" : "light") : tier === "medium" ? "balanced" : tier === "heavy" ? "uses the most" : null);
      continue;
    }
    hints.set(model.slug, base === null ? null : proven === false ? `${base} · not tried here yet` : base);
  }
  return hints;
}

/** Codex's tiers by name: light (`luna`, `nano`, `mini`), medium (`terra`), heavy (`sol`, `astra`). */
const CODEX_TIERS: ReadonlyArray<readonly ["light" | "medium" | "heavy", RegExp]> = [
  ["light", /(?:^|[-_.\s])(?:luna|mini|nano)(?:$|[-_.\s])/i],
  ["medium", /(?:^|[-_.\s])terra(?:$|[-_.\s])/i],
  ["heavy", /(?:^|[-_.\s])(?:sol|astra)(?:$|[-_.\s])/i],
];
function codexTier(model: ModelEntry): "light" | "medium" | "heavy" | null {
  return CODEX_TIERS.find(([, pattern]) => pattern.test(model.slug) || pattern.test(model.name ?? ""))?.[0] ?? null;
}

/**
 * Codex's lightest model: a `luna`, else a `nano`, else a `mini`; of several, the LAST listed.
 * Codex lists newest (and priciest) first, and the newest light tier is not always served: on
 * Bedrock gpt-6-luna was refused while gpt-5.6-luna, the design's model, ran (v0.6 V5, codex-bots.md Q8).
 */
function lightestCodexModel(models: ReadonlyArray<ModelEntry>): string | null {
  for (const name of ["luna", "nano", "mini"]) {
    const pattern = new RegExp(`(?:^|[-_.\\s])${name}(?:$|[-_.\\s])`, "i");
    const hit = models.findLast((model) => pattern.test(model.slug) || pattern.test(model.name ?? ""));
    if (hit) return hit.slug;
  }
  return null;
}

/**
 * The lightest model in a list: the newest Haiku, else Codex's lightest tier (`lightestCodexModel`),
 * else null. Codex lists its priciest first, so the first listed is no fallback for cost (v0.6 V5:
 * a refused gpt-6-luna's card offered GPT-6.1 Sol).
 */
export function lightestModel(models: ReadonlyArray<ModelEntry>): string | null {
  return newestHaiku(models) ?? lightestCodexModel(models);
}

/**
 * The model a Bot runs on after it moves to another instance (Edit's provider select, the
 * "provider isn't allowed" one-click move; CP-04): the lightest there, one that completed a turn
 * here first (`proven`), else the instance's default, else the first listed. A move never lands on
 * the priciest model by accident; the Sonnet default of QA-044 is for a new Bot only (`creating`:
 * RECOMMENDED_BOT_MODEL when listed).
 */
export function movedBotModel(
  models: ReadonlyArray<{ readonly slug: string; readonly name?: string; readonly isDefault?: boolean }>,
  options: { readonly proven?: ReadonlySet<string> | null; readonly creating?: boolean } = {},
): string {
  if (options.creating && models.some((model) => model.slug === RECOMMENDED_BOT_MODEL)) return RECOMMENDED_BOT_MODEL;
  const proven = options.proven ? models.filter((model) => ranHere(options.proven!, model.slug)) : [];
  return lightestModel(proven) ?? lightestModel(models) ?? (models.find((model) => model.isDefault) ?? models[0])?.slug ?? "default";
}

/**
 * The models that completed a run in this chat on `instanceId` (T3 keeps each run's model): proof
 * a model works here that needs no transcript scan (T3's usage summary proves Claude's only).
 */
export function modelsRanInChat(runs: ReadonlyArray<{ readonly status: string; readonly instanceId?: string | null; readonly model?: string | null }>, instanceId: string): ReadonlySet<string> {
  const ran = new Set<string>();
  for (const run of runs) if (run.status === "completed" && run.instanceId === instanceId && run.model) ran.add(run.model);
  return ran;
}

/**
 * What a "Switch model" offers after a run failed because its model isn't available (bot-kit
 * chat `modelUnavailable`): another model of the same instance, in this order: one that has
 * completed a turn on this host (`proven`; the first of `preferred` among them, else the lightest,
 * else the first listed), then the first of `preferred` (the Settings default, the host's own
 * default Haiku, the recommended model) that is listed, then the lightest (`lightestModel`), then
 * the first listed. `proven` says whether it has run here. Null when the list has no other model.
 */
export function switchTargetModel(input: {
  readonly failed: string;
  readonly models: ReadonlyArray<{ readonly slug: string; readonly name: string }>;
  readonly proven: ReadonlySet<string> | null;
  readonly preferred: ReadonlyArray<string | null | undefined>;
}): { readonly slug: string; readonly name: string; readonly proven: boolean } | null {
  const candidates = input.models.filter((model) => model.slug !== input.failed && model.slug !== "default");
  if (candidates.length === 0) return null;
  const pick = (pool: ReadonlyArray<{ readonly slug: string; readonly name: string }>) => {
    for (const slug of input.preferred) {
      const hit = slug ? pool.find((model) => model.slug === slug) : undefined;
      if (hit) return hit;
    }
    const light = lightestModel(pool);
    return pool.find((model) => model.slug === light) ?? pool[0] ?? null;
  };
  const proven = input.proven === null ? [] : candidates.filter((model) => ranHere(input.proven!, model.slug));
  const chosen = proven.length > 0 ? pick(proven) : pick(candidates);
  return chosen === null ? null : { slug: chosen.slug, name: chosen.name, proven: input.proven !== null && ranHere(input.proven, chosen.slug) };
}

/** When the bots instance doesn't list the recommended model: the sentence that says so, else null. */
export function recommendedMissingNote(providers: ReadonlyArray<ProviderView>, botsInstanceId: string): string | null {
  const bots = providers.find((candidate) => candidate.instanceId === botsInstanceId && candidate.enabled);
  if (bots === undefined || bots.models.length === 0 || bots.models.some((model) => model.slug === RECOMMENDED_BOT_MODEL)) return null;
  const fallback = recommendedSlugOf(bots);
  const name = fallback ? (bots.models.find((model) => model.slug === fallback.slug)?.name ?? fallback.slug) : "its default";
  return `${bots.displayName ?? botsInstanceId} doesn't offer Claude Sonnet 5.5, so new Bots start on its default, ${name}.`;
}

/** Logged in and not erroring: a Bot can run on this instance now (the fallback agent needs no login). */
export function canRunBots(provider: ProviderView, fallbackInstanceId?: string): boolean {
  if (provider.instanceId === fallbackInstanceId) return provider.enabled;
  return provider.enabled && provider.authStatus === "authenticated" && provider.status !== "error" && provider.status !== "disabled";
}

/**
 * `providers` with the bots instance's models cut to the ones that resolve on this host (the
 * launcher's `models`, real-Claude QA RC-03: Claude silently runs its own default, Opus, for any
 * other). Unrestricted (`models` null or not `restricted`): unchanged. Other instances: unchanged.
 */
export function restrictBotsModels(
  providers: ReadonlyArray<ProviderView>,
  botsInstanceId: string,
  models: { readonly restricted: boolean; readonly available: ReadonlyArray<string> } | null | undefined,
): ReadonlyArray<ProviderView> {
  if (!models?.restricted) return providers;
  const available = new Set(models.available);
  return providers.map((provider) =>
    provider.instanceId === botsInstanceId ? { ...provider, models: provider.models.filter((model) => available.has(model.slug)) } : provider,
  );
}

/**
 * Whether a model on the bots instance can't run on this host: the host's models are restricted
 * (the launcher's `models`, from the bots settings' `modelOverrides`, as on Bedrock) and it isn't
 * one of them, so Claude would quietly run its own default (Opus) instead (RC-03, QA-2 B3). False
 * for another instance, an unrestricted host or an unknown list (nothing says it can't run).
 */
export function modelUnavailableHere(
  model: ModelRef | null,
  botsInstanceId: string,
  models: { readonly restricted: boolean; readonly available: ReadonlyArray<string> } | null | undefined,
): boolean {
  return model !== null && model.instanceId === botsInstanceId && models?.restricted === true && !models.available.includes(model.model);
}

/** A Bot on the bots instance whose model does not resolve here: the sentence to show, else null. */
export function unavailableModelNote(
  model: ModelRef | null,
  botsInstanceId: string,
  models: { readonly restricted: boolean; readonly available: ReadonlyArray<string> } | null | undefined,
): string | null {
  if (model === null || !modelUnavailableHere(model, botsInstanceId, models)) return null;
  return `${model.model} doesn't run on this server: Claude would quietly use its own default model (Opus, the priciest) instead. Pick another model.`;
}

export interface NewBotModel {
  /** The model a new Bot starts with, or null when nothing here can run one. */
  readonly model: ModelRef | null;
  /** The default Settings shows (saved, or the bots instance's), when a new Bot can't start on it. */
  readonly passedOver: { readonly model: ModelRef; readonly why: string } | null;
  /** One sentence for the create form: what it picked and why, or null when it is the default. */
  readonly note: string | null;
}

const defaultSlugOf = (provider: ProviderView): string => (provider.models.find((model) => model.isDefault) ?? provider.models[0])?.slug ?? "default";

/** "Claude Haiku 5.5 · Bots (Claude)", as Settings and the form's selects name a model. */
export function modelLabel(ref: ModelRef, providers: ReadonlyArray<ProviderView>): string {
  const provider = providers.find((candidate) => candidate.instanceId === ref.instanceId);
  const model = provider?.models.find((candidate) => candidate.slug === ref.model);
  return `${model?.name ?? ref.model} · ${provider?.displayName ?? ref.instanceId}`;
}

/**
 * The model the create and import forms start a new Bot on: the saved default (Settings) when its
 * instance can run Bots now, else the bots instance's default when T3 verified its login, else
 * (dev, `allowAnyProvider`) the fallback agent, then any ready instance. When that is not what
 * Settings shows, `note` says which model it picked and why ("Bots (Claude) isn't logged in
 * yet…"), so the fallback is never silent. `providers`: the instances offered to Bots here.
 */
export function pickNewBotModel(
  prefs: Prefs,
  providers: ReadonlyArray<ProviderView>,
  options: {
    readonly botsInstanceId: string;
    /** Other Bots instances (codex-bots) the saved default may name; they run Bots once logged in. */
    readonly extraInstanceIds?: ReadonlyArray<string>;
    readonly allowAnyProvider?: boolean;
    /** T3's verdict on the bots instance (`providerStatusAtom`: enabled and authenticated). */
    readonly botsVerified: boolean;
    /** The dev agent that needs no login (the fake). */
    readonly fallbackInstanceId?: string;
  },
): NewBotModel {
  const ready = (instanceId: string) => {
    const provider = providers.find((candidate) => candidate.instanceId === instanceId);
    if (provider === undefined || !canRunBots(provider, options.fallbackInstanceId)) return false;
    return instanceId !== options.botsInstanceId || options.botsVerified;
  };
  const wanted = resolveDefaultBotModel(prefs, providers, { botsInstanceId: options.botsInstanceId, allowAnyProvider: options.allowAnyProvider ?? false, extraInstanceIds: options.extraInstanceIds ?? [] });
  if (wanted.model !== null && ready(wanted.model.instanceId)) {
    return { model: wanted.model, passedOver: null, note: wanted.source === "instance-default" ? recommendedMissingNote(providers, options.botsInstanceId) : null };
  }
  const pickOf = (provider: ProviderView | undefined): ModelRef | null =>
    provider
      ? withStartingEffort({ instanceId: provider.instanceId, model: provider.instanceId === options.botsInstanceId ? (recommendedSlugOf(provider)?.slug ?? "default") : defaultSlugOf(provider) }, providers)
      : null;
  const bots = providers.find((candidate) => candidate.instanceId === options.botsInstanceId);
  const any = options.allowAnyProvider === true;
  const model =
    (bots && ready(bots.instanceId) ? pickOf(bots) : null) ??
    (any ? pickOf(providers.find((candidate) => candidate.instanceId === options.fallbackInstanceId && ready(candidate.instanceId))) : null) ??
    (any ? pickOf(providers.find((candidate) => ready(candidate.instanceId))) : null);
  // A saved default on an instance that can't run Bots now (disabled, say) is passed over out loud too.
  const passed = wanted.model ?? (wanted.stale ? prefs.defaultModel : null);
  if (passed === null) return { model, passedOver: null, note: null };
  const source = wanted.model === null ? "prefs" : wanted.source;
  const provider = providers.find((candidate) => candidate.instanceId === passed.instanceId);
  const why =
    provider === undefined
      ? "isn't on this server"
      : !provider.enabled
        ? "is disabled on this server"
        : provider.authStatus !== "authenticated"
          ? "isn't logged in yet"
          : provider.status === "error"
            ? "reports an error"
            : "hasn't confirmed its login yet";
  const name = provider?.displayName ?? passed.instanceId;
  const yours = source === "prefs" ? "your default from Settings" : "the default";
  const note =
    model === null
      ? `${name} ${why}, so ${yours} (${modelLabel(passed, providers)}) can't run Bots yet.`
      : `Starts on ${modelLabel(model, providers)}: ${name} ${why}, so ${yours} (${modelLabel(passed, providers)}) can't run Bots yet.`;
  return { model, passedOver: { model: passed, why }, note };
}

/**
 * @open-bots/bot-kit/fallback: a Bot's fallback models (docs/design/fallback.md). When a turn fails
 * on a usage limit, a sign-out or a provider failure before it did anything, another model answers.
 *
 *   shape       BotFallback (Automatic / None / an ordered list of up to five) and a chat's
 *               override (ChatFallback: "Same as the Bot" or its own), lenient decode, encode
 *   label       the settings rows' value ("Automatic", "Claude Haiku 5.5, then 2 more")
 *   decision    shouldFallBack: a classified failure (chat-feel's failureAction) and whether the
 *               turn did anything (turnDidWork) -> switch or not, and why
 *   candidates  fallbackCandidates: which models to try, in order, never the same sign-in after a
 *               usage limit or a sign-out, never a model that failed in the last ten minutes
 *   back        shouldGoBack: when the chat returns to its own model
 *   notice      fallbackNotice: the one chat line when it switches, and the one when it is back
 *
 * Pure, with type-only imports, so the launcher can load it under Node's type stripping (kit.mjs),
 * like bot-kit/limits.
 */
import type { ModelOptionView, ModelRef } from "@open-bots/t3-adapter/types";

/** The longest fallback list a Bot or chat keeps. */
export const MAX_FALLBACK_MODELS = 5;
/** A model that failed is skipped for this long. */
export const FAILED_SKIP_MS = 10 * 60_000;
/** At most this many switches for one failed message: each failed attempt waits out the provider's own retries. */
export const MAX_FALLBACK_HOPS = 2;
/** A usage limit that gave no reset time is tried again after this long. */
export const USAGE_PROBE_MS = 60 * 60_000;

const MAX_INSTANCE_ID = 128;
const MAX_MODEL = 200;
const MAX_OPTIONS = 16;

// ---------------------------------------------------------------- shape

/** A Bot's fallback. Automatic (not set): the other ready providers' default models. None: never switch. */
export type BotFallback =
  | { readonly kind: "automatic" }
  | { readonly kind: "none" }
  | { readonly kind: "list"; readonly models: ReadonlyArray<ModelRef> };

/** A chat's fallback: the Bot's ("Same as {Bot}"), or its own. */
export type ChatFallback = { readonly kind: "same-as-bot" } | BotFallback;

/** A Bot's fallback as BotState stores it: absent is Automatic, so Automatic is never written. */
export type StoredBotFallback = Exclude<BotFallback, { readonly kind: "automatic" }>;
/** A chat's override as BotState `chatFallbacks` stores it: absent is "Same as the Bot". */
export type StoredChatFallback = BotFallback;

const AUTOMATIC: BotFallback = { kind: "automatic" };
const NONE: BotFallback = { kind: "none" };
const SAME_AS_BOT: ChatFallback = { kind: "same-as-bot" };

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown, max: number): value is string => typeof value === "string" && value.trim().length > 0 && value.length <= max;

/** One model is another when instance and model match; options (its effort) don't make it a different one. */
export const sameModel = (a: Pick<ModelRef, "instanceId" | "model">, b: Pick<ModelRef, "instanceId" | "model">): boolean => a.instanceId === b.instanceId && a.model === b.model;

function decodeOption(raw: unknown): ModelOptionView | null {
  if (!isRecord(raw) || !text(raw.id, 64)) return null;
  const value = raw.value;
  if (typeof value === "boolean" || (typeof value === "string" && value.length <= 64)) return { id: raw.id, value };
  return null;
}

/** A ModelRef from stored JSON, or null. Options that don't read are dropped, never the model. */
function decodeModelRef(raw: unknown): ModelRef | null {
  if (!isRecord(raw) || !text(raw.instanceId, MAX_INSTANCE_ID) || !text(raw.model, MAX_MODEL)) return null;
  const options = Array.isArray(raw.options) ? raw.options.slice(0, MAX_OPTIONS).map(decodeOption).filter((option) => option !== null) : [];
  return options.length > 0 ? { instanceId: raw.instanceId, model: raw.model, options } : { instanceId: raw.instanceId, model: raw.model };
}

/** Distinct (by instance and model), never `primary`, at most MAX_FALLBACK_MODELS, first kept. */
function cleanList(models: ReadonlyArray<ModelRef>, primary: ModelRef | null): ReadonlyArray<ModelRef> {
  const kept: Array<ModelRef> = [];
  for (const model of models) {
    if (primary !== null && sameModel(model, primary)) continue;
    if (kept.some((other) => sameModel(other, model))) continue;
    kept.push(model);
    if (kept.length === MAX_FALLBACK_MODELS) break;
  }
  return kept;
}

/** The Bot-level kinds from JSON, or null when it reads as none of them. */
function decodeOwn(raw: unknown, primary: ModelRef | null): BotFallback | null {
  if (!isRecord(raw)) return null;
  if (raw.kind === "automatic") return AUTOMATIC;
  if (raw.kind === "none") return NONE;
  if (raw.kind !== "list" || !Array.isArray(raw.models)) return null;
  const models = cleanList(
    raw.models.map(decodeModelRef).filter((model) => model !== null),
    primary,
  );
  return models.length > 0 ? { kind: "list", models } : null;
}

/**
 * A Bot's fallback from its stored value. Lenient: absent or anything that doesn't read is
 * Automatic, a list keeps its good entries (distinct, at most five, never `primary`) and is
 * Automatic when none are left.
 */
export function decodeBotFallback(raw: unknown, primary: ModelRef | null = null): BotFallback {
  return decodeOwn(raw, primary) ?? AUTOMATIC;
}

/** What BotState stores for `fallback`: undefined for Automatic (leave the field out). An emptied list is None. */
export function encodeBotFallback(fallback: BotFallback, primary: ModelRef | null = null): StoredBotFallback | undefined {
  if (fallback.kind === "automatic") return undefined;
  if (fallback.kind === "none") return { kind: "none" };
  const models = cleanList(fallback.models, primary);
  return models.length > 0 ? { kind: "list", models: models.map(plainModel) } : { kind: "none" };
}

/** A chat's override from BotState `chatFallbacks[threadId]`. Lenient: absent or unreadable follows the Bot. */
export function decodeChatFallback(raw: unknown, primary: ModelRef | null = null): ChatFallback {
  if (isRecord(raw) && raw.kind === "same-as-bot") return SAME_AS_BOT;
  return decodeOwn(raw, primary) ?? SAME_AS_BOT;
}

/** What BotState stores for a chat: undefined for "Same as the Bot" (remove the key). */
export function encodeChatFallback(fallback: ChatFallback, primary: ModelRef | null = null): StoredChatFallback | undefined {
  if (fallback.kind === "same-as-bot") return undefined;
  if (fallback.kind === "automatic") return { kind: "automatic" };
  return encodeBotFallback(fallback, primary);
}

/** The fallback a chat uses: its own, else its Bot's. */
export function effectiveFallback(chat: ChatFallback | null | undefined, bot: BotFallback): BotFallback {
  return chat === null || chat === undefined || chat.kind === "same-as-bot" ? bot : chat;
}

const plainModel = (model: ModelRef): ModelRef =>
  model.options !== undefined && model.options.length > 0
    ? { instanceId: model.instanceId, model: model.model, options: model.options.map((option) => ({ id: option.id, value: option.value })) }
    : { instanceId: model.instanceId, model: model.model };

// ---------------------------------------------------------------- label

/**
 * A settings row's value: "Automatic", "None", "Same as Scout", "Claude Haiku 5.5",
 * "Claude Haiku 5.5, then GPT-5.5", "Claude Haiku 5.5, then 2 more". `nameOf` names a model as
 * the picker does.
 */
export function fallbackLabel(fallback: ChatFallback, nameOf: (model: ModelRef) => string, botName?: string | null): string {
  switch (fallback.kind) {
    case "same-as-bot":
      return botName ? `Same as ${botName}` : "Same as the Bot";
    case "automatic":
      return "Automatic";
    case "none":
      return "None";
    case "list": {
      const [first, second] = fallback.models;
      if (first === undefined) return "None";
      if (second === undefined) return nameOf(first);
      if (fallback.models.length === 2) return `${nameOf(first)}, then ${nameOf(second)}`;
      return `${nameOf(first)}, then ${fallback.models.length - 1} more`;
    }
  }
}

// ---------------------------------------------------------------- decision

/**
 * The one thing a failed turn's card asks for: chat-feel's `FailureAction`
 * (bot-kit chat/providerErrors.ts `failureAction`, branch takeover/chat-feel-errors), declared
 * here until it lands. The fallback reads that classification; it never makes its own.
 */
export type FallbackFailureAction = "sign-in" | "switch-model" | "see-usage" | "check-connection" | "retry";

/** Why a chat moved to a fallback. */
export type FallbackReason = "usage-limit" | "signed-out" | "provider-down";

/**
 * Which actions switch. A refused model (`switch-model`) does not: it is a setup fault every turn
 * meets again, and its card offers a one-click switch, so the card wins over a silent move.
 */
const REASON_OF: Readonly<Record<FallbackFailureAction, FallbackReason | null>> = {
  "see-usage": "usage-limit",
  "sign-in": "signed-out",
  "check-connection": "provider-down",
  retry: "provider-down",
  "switch-model": null,
};

/**
 * Whether a failed turn moves to a fallback: only on a usage limit, a sign-out or a provider
 * failure, and only when it was not stopped and did nothing yet (no tool, no streamed text).
 * `action` null (chat-feel: nothing helps, e.g. a refusal the same message meets again): no.
 */
export function shouldFallBack(input: { readonly action: FallbackFailureAction | null; readonly didWork: boolean; readonly cancelled: boolean }): {
  readonly switch: boolean;
  readonly reason: FallbackReason | null;
} {
  // The launcher passes what it read: an action this table doesn't own never switches.
  const reason = input.action !== null && Object.hasOwn(REASON_OF, input.action) ? REASON_OF[input.action] : null;
  if (input.cancelled || input.didWork || reason === null) return { switch: false, reason: null };
  return { switch: true, reason };
}

/**
 * Item kinds (the adapter's ChatItem `kind`) that are not work: the prompt, the failure itself,
 * T3's own notes and context handoff, and reasoning, which has no effect. Any other kind, one this
 * build doesn't know included, is work: when unsure, it never switches.
 */
const NOT_WORK = new Set(["user", "error", "notice", "reasoning", "checkpoint", "interrupt_request", "interrupt_result", "handoff", "compaction"]);

/** Whether a run's items show it did anything: a tool, a file change, a question, any assistant text. */
export function turnDidWork(items: ReadonlyArray<{ readonly kind: string; readonly text?: string | null; readonly attachments?: ReadonlyArray<unknown> }>): boolean {
  return items.some((item) => {
    if (item.kind === "assistant") return (item.text ?? "").trim().length > 0 || (item.attachments?.length ?? 0) > 0;
    return !NOT_WORK.has(item.kind);
  });
}

// ---------------------------------------------------------------- candidates

/**
 * Who a provider instance is signed in as, so two instances on one subscription compare equal:
 * its driver and login (T3's `authType` and `authLabel`), else its home folder, else only itself.
 * A label T3 shares across accounts ("Claude Max Subscription") makes them equal, which only ever
 * skips a fallback, never adds one.
 */
export function signInKeyOf(provider: {
  readonly instanceId: string;
  readonly driver: string;
  readonly authType?: string | null;
  readonly authLabel?: string | null;
  readonly homePath?: string | null;
}): string {
  const label = provider.authLabel?.trim().toLowerCase() ?? "";
  if (label !== "") return `${provider.driver}|${provider.authType ?? ""}|${label}`;
  if (provider.homePath) return `${provider.driver}|home|${provider.homePath}`;
  return `instance|${provider.instanceId}`;
}

/** A provider instance a Bot may run on now: signed in, enabled, not spent (the caller decides). */
export interface ReadyInstance {
  readonly instanceId: string;
  readonly driver: string;
  /** `signInKeyOf` its provider. */
  readonly signInKey: string;
  readonly models: ReadonlyArray<{ readonly slug: string; readonly isDefault?: boolean }>;
}

/** A model that failed, and when (epoch ms). */
export interface FailedModel {
  readonly instanceId: string;
  readonly model: string;
  readonly at: number;
}

/**
 * The models to try for a failed turn, best first, at most MAX_FALLBACK_MODELS. `primary` is the
 * model that just failed; `primaryInstance` names its driver and sign-in when it is not in
 * `ready` (a signed-out instance is not ready).
 *
 *   list       its models in order
 *   automatic  each other ready instance's default model, another driver first
 *   never      an instance not ready, a model it no longer lists, the failed model, one that
 *              failed in the last FAILED_SKIP_MS, and after a usage limit or a sign-out anything
 *              on the same sign-in (same instance, or same `signInKey`)
 */
export function fallbackCandidates(input: {
  readonly fallback: BotFallback;
  readonly primary: ModelRef;
  readonly reason: FallbackReason;
  readonly ready: ReadonlyArray<ReadyInstance>;
  readonly primaryInstance?: { readonly driver: string; readonly signInKey: string } | null;
  readonly failedAt?: ReadonlyArray<FailedModel>;
  readonly now: number;
}): ReadonlyArray<ModelRef> {
  const { fallback, primary, reason, ready, now } = input;
  if (fallback.kind === "none") return [];
  const own = input.primaryInstance ?? ready.find((instance) => instance.instanceId === primary.instanceId) ?? null;
  const sameSignIn = (instance: ReadyInstance) => instance.instanceId === primary.instanceId || (own !== null && instance.signInKey === own.signInKey);
  const failedLately = (model: ModelRef) => (input.failedAt ?? []).some((failed) => sameModel(failed, model) && now - failed.at < FAILED_SKIP_MS);
  const usable = (model: ModelRef) => {
    const instance = ready.find((entry) => entry.instanceId === model.instanceId);
    if (instance === undefined) return false;
    if (instance.models.length > 0 && !instance.models.some((entry) => entry.slug === model.model)) return false;
    if (sameModel(model, primary) || failedLately(model)) return false;
    return reason === "provider-down" || !sameSignIn(instance);
  };
  let models: ReadonlyArray<ModelRef>;
  if (fallback.kind === "list") {
    models = fallback.models;
  } else {
    const others = ready.filter((instance) => instance.instanceId !== primary.instanceId);
    const ordered = own === null ? others : [...others.filter((instance) => instance.driver !== own.driver), ...others.filter((instance) => instance.driver === own.driver)];
    models = ordered.flatMap((instance) => {
      const slug = (instance.models.find((entry) => entry.isDefault === true) ?? instance.models[0])?.slug;
      return slug === undefined ? [] : [{ instanceId: instance.instanceId, model: slug }];
    });
  }
  return cleanList(models.filter(usable), null);
}

// ---------------------------------------------------------------- going back

/** A chat on a fallback: what it moved from and to, why, when (epoch ms), and the reset when one came. */
export interface FallbackEpisode {
  readonly reason: FallbackReason;
  readonly from: ModelRef;
  readonly to: ModelRef;
  readonly at: number;
  /** The usage limit's reset (the error's `resetAt`), epoch ms; null when none came. */
  readonly until: number | null;
}

/**
 * Whether a chat on a fallback goes back to its own model now (checked while it is idle, never
 * mid-turn). Only once that model's provider is ready again; then a usage limit at its reset (or
 * after USAGE_PROBE_MS when none came), a sign-out at once, a provider failure after FAILED_SKIP_MS.
 */
export function shouldGoBack(input: { readonly episode: FallbackEpisode; readonly now: number; readonly primaryReady: boolean }): boolean {
  const { episode, now } = input;
  if (!input.primaryReady) return false;
  switch (episode.reason) {
    case "usage-limit":
      return now >= (episode.until ?? episode.at + USAGE_PROBE_MS);
    case "signed-out":
      return true;
    case "provider-down":
      return now >= episode.at + FAILED_SKIP_MS;
  }
}

// ---------------------------------------------------------------- notice

/** A model as the chat names it: its provider ("Claude", "Codex") and the model ("GPT-5.5"). */
export interface NoticeModel {
  readonly provider: string;
  readonly model: string;
}

const named = (model: NoticeModel) => (model.model === "" || model.model === model.provider ? model.provider : `${model.provider} (${model.model})`);

/**
 * The one chat line when a chat moves to a fallback, or comes back. `until`: the reset as the
 * person reads it ("Thu 9:00 AM"). Within one provider the models are named instead.
 */
export function fallbackNotice(
  input:
    | { readonly kind: "switch"; readonly reason: FallbackReason; readonly from: NoticeModel; readonly to: NoticeModel; readonly until?: string | null }
    | { readonly kind: "back"; readonly to: NoticeModel },
): string {
  if (input.kind === "back") return `Back on ${named(input.to)}.`;
  const sameProvider = input.from.provider === input.to.provider;
  const who = sameProvider ? input.from.model : input.from.provider;
  const answered = sameProvider ? input.to.model : named(input.to);
  switch (input.reason) {
    case "usage-limit":
      return `${who} reached its usage limit${input.until ? ` until ${input.until}` : ""}, so ${answered} answered.`;
    case "signed-out":
      return `${who} is signed out, so ${answered} answered. Sign in again to switch back.`;
    case "provider-down":
      return `${who} couldn't answer just now, so ${answered} answered.`;
  }
}

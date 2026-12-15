/**
 * @open-bots/bot-kit/fallback: a Bot's fallback models (docs/design/fallback.md). When a turn fails
 * for a named cause (a usage or rate limit, a sign-out, an overload, the network) before it did
 * anything, the next model the owner picked answers that one message, and the chat says so.
 *
 *   shape       BotFallback (None, the default, or an ordered list of up to five the owner picked)
 *               and a chat's override (ChatFallback: "Same as the Bot" or its own), lenient decode, encode
 *   label       the settings rows' value ("None", "Claude Haiku 5.5, then 2 more")
 *   decision    shouldFallBack: a named cause (bot-kit chat `fallbackCause`) and whether the
 *               turn did anything (turnDidWork) -> switch or not, and why
 *   candidates  fallbackCandidates: which picked models to try, in order, never one not signed in,
 *               never the same sign-in after a usage limit or a sign-out, never one that failed lately
 *   plan        planFallback: one failed run -> switch to which model, or why not (one hop per
 *               message, a cap per chat per hour, never twice for one message)
 *   back        shouldGoBack: whether the next message goes to the Bot's own model again
 *   notice      fallbackNotice: the one chat line where it switched
 *
 * Pure. Its one value import (chat/providerErrors.ts) imports nothing, so the launcher can load it
 * under Node's type stripping (kit.mjs), like bot-kit/limits.
 */
import type { ModelOptionView, ModelRef } from "@open-bots/t3-adapter/types";

import { fallbackCause, type FallbackCause, type ProviderFailure } from "../chat/providerErrors.ts";

/** The longest fallback list a Bot or chat keeps. */
export const MAX_FALLBACK_MODELS = 5;
/** A model that failed is skipped for this long. */
export const FAILED_SKIP_MS = 10 * 60_000;
/** At most this many switches for one message: one. The retry itself never switches again. */
export const MAX_FALLBACK_HOPS = 1;
/** At most this many switches in one chat within SWITCH_WINDOW_MS. */
export const MAX_SWITCHES_PER_HOUR = 3;
/** The window MAX_SWITCHES_PER_HOUR counts in. */
export const SWITCH_WINDOW_MS = 60 * 60_000;
/** The id prefix of a fallback's retry of a failed message: `fallback:<failed message id>`. */
export const FALLBACK_RETRY_PREFIX = "fallback:";

const MAX_INSTANCE_ID = 128;
const MAX_MODEL = 200;
const MAX_OPTIONS = 16;

// ---------------------------------------------------------------- shape

/**
 * A Bot's fallback. None (the default: nothing set): never switch. A list: the models the owner
 * picked, in order. There is no automatic choice: a fallback never answers on a model the owner
 * did not pick.
 */
export type BotFallback = { readonly kind: "none" } | { readonly kind: "list"; readonly models: ReadonlyArray<ModelRef> };

/** A chat's fallback: the Bot's ("Same as {Bot}"), or its own. */
export type ChatFallback = { readonly kind: "same-as-bot" } | BotFallback;

/** A Bot's fallback as BotState stores it: absent is None, so None is never written. */
export type StoredBotFallback = Extract<BotFallback, { readonly kind: "list" }>;
/** A chat's override as BotState `chatFallbacks` stores it: absent is "Same as the Bot". */
export type StoredChatFallback = BotFallback;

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
  // "automatic" was a design draft's kind, never stored: it reads as None (never a model nobody picked).
  if (raw.kind === "none" || raw.kind === "automatic") return NONE;
  if (raw.kind !== "list" || !Array.isArray(raw.models)) return null;
  const models = cleanList(
    raw.models.map(decodeModelRef).filter((model) => model !== null),
    primary,
  );
  return models.length > 0 ? { kind: "list", models } : null;
}

/**
 * A Bot's fallback from its stored value. Lenient: absent or anything that doesn't read is None
 * (off), a list keeps its good entries (distinct, at most five, never `primary`) and is None when
 * none are left.
 */
export function decodeBotFallback(raw: unknown, primary: ModelRef | null = null): BotFallback {
  return decodeOwn(raw, primary) ?? NONE;
}

/** What BotState stores for `fallback`: undefined for None (leave the field out), and for an emptied list. */
export function encodeBotFallback(fallback: BotFallback, primary: ModelRef | null = null): StoredBotFallback | undefined {
  if (fallback.kind === "none") return undefined;
  const models = cleanList(fallback.models, primary);
  return models.length > 0 ? { kind: "list", models: models.map(plainModel) } : undefined;
}

/** A chat's override from BotState `chatFallbacks[threadId]`. Lenient: absent or unreadable follows the Bot. */
export function decodeChatFallback(raw: unknown, primary: ModelRef | null = null): ChatFallback {
  if (isRecord(raw) && raw.kind === "same-as-bot") return SAME_AS_BOT;
  return decodeOwn(raw, primary) ?? SAME_AS_BOT;
}

/** What BotState stores for a chat: undefined for "Same as the Bot" (remove the key). */
export function encodeChatFallback(fallback: ChatFallback, primary: ModelRef | null = null): StoredChatFallback | undefined {
  if (fallback.kind === "same-as-bot") return undefined;
  return encodeBotFallback(fallback, primary) ?? NONE;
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
 * A settings row's value: "None", "Same as Scout", "Claude Haiku 5.5",
 * "Claude Haiku 5.5, then GPT-5.5", "Claude Haiku 5.5, then 2 more". `nameOf` names a model as
 * the picker does.
 */
export function fallbackLabel(fallback: ChatFallback, nameOf: (model: ModelRef) => string, botName?: string | null): string {
  switch (fallback.kind) {
    case "same-as-bot":
      return botName ? `Same as ${botName}` : "Same as the Bot";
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

/** Why a chat moved to a fallback. */
export type FallbackReason = "usage-limit" | "signed-out" | "provider-down";

/**
 * Which named causes switch (bot-kit chat `fallbackCause`, D128). Anything it does not name (an
 * unnamed failure, a refused model, a refusal the same message meets again) is null and never
 * switches: a failure that happens every time would otherwise walk every candidate and bill each.
 */
const REASON_OF: Readonly<Record<FallbackCause, FallbackReason>> = {
  "usage-limit": "usage-limit",
  "signed-out": "signed-out",
  overloaded: "provider-down",
  network: "provider-down",
};

/**
 * Whether a failed turn moves to a fallback: only for a named cause (a usage or rate limit, a
 * sign-out, an overload, the network), and only when it was not stopped and did nothing yet (no
 * tool, no streamed text). `cause` null (`fallbackCause` named nothing): no.
 */
export function shouldFallBack(input: { readonly cause: FallbackCause | null; readonly didWork: boolean; readonly cancelled: boolean }): {
  readonly switch: boolean;
  readonly reason: FallbackReason | null;
} {
  // The launcher passes what it read: a cause this table doesn't own never switches.
  const reason = input.cause !== null && Object.hasOwn(REASON_OF, input.cause) ? REASON_OF[input.cause] : null;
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
 *   list       its models in the owner's order; None tries nothing
 *   never      an instance not ready (signed out, off, spent), a model it no longer lists, the
 *              failed model, one that failed in the last FAILED_SKIP_MS, and after a usage limit
 *              or a sign-out anything on the same sign-in (same instance, or same `signInKey`)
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
  if (fallback.kind !== "list") return [];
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
  return cleanList(fallback.models.filter(usable), null);
}

// ---------------------------------------------------------------- plan

/** The retry's message id for a failed message: fixed, so a second look (a restart) sends nothing new. */
export const fallbackRetryId = (messageId: string): string => `${FALLBACK_RETRY_PREFIX}${messageId}`;
/**
 * The retry's command id: fixed too. T3 replays a command it already accepted by its command id
 * only; a new command with the same message id is a second run (fallback-mechanics-probe,
 * measured), so a restart that rebuilt the command would answer the message twice.
 */
export const fallbackRetryCommandId = (messageId: string): string => `fallback-command:${messageId}`;
/** Whether a message is a fallback's retry (so its own failure never switches again: one hop per message). */
export const isFallbackRetry = (messageId: string | null | undefined): boolean => typeof messageId === "string" && messageId.startsWith(FALLBACK_RETRY_PREFIX);

/** A switch the launcher made, as its ledger keeps it (the fields the plan reads). */
export interface FallbackSwitchRecord {
  readonly threadId: string;
  /** The failed message's id (never the retry's). */
  readonly messageId: string;
  readonly at: number;
}

/** Why a failed run does not switch. */
export type FallbackStay =
  | "not-failed" // it did not fail (it answered, or still works)
  | "stopped" // a Stop, an interrupt, a cancel
  | "is-retry" // it was the fallback's own retry: one hop per message
  | "off" // the chat's fallback is None
  | "unnamed" // fallbackCause named nothing (an unnamed or deterministic failure, a refused model)
  | "did-work" // it did something before it failed (a tool, text): repeating it could repeat that
  | "already-switched" // this message switched once already (the ledger says so)
  | "cap" // this chat switched MAX_SWITCHES_PER_HOUR times in the last hour
  | "no-candidate"; // no picked model is signed in and usable

export type FallbackPlan =
  | {
      readonly switch: true;
      readonly to: ModelRef;
      readonly reason: FallbackReason;
      readonly cause: FallbackCause;
      /** The usage limit's reset (epoch ms) when the error carried one. */
      readonly until: number | null;
      /** The ids to send the failed message again with (`fallbackRetryId`, `fallbackRetryCommandId`). */
      readonly retryMessageId: string;
      readonly retryCommandId: string;
    }
  | { readonly switch: false; readonly why: FallbackStay };

/** A run's statuses that mean someone stopped it. */
const STOPPED = new Set(["interrupted", "cancelled"]);

/**
 * What to do about one finished run of a chat. Switches only when every rule holds, in this order:
 * the run failed (not stopped); it was not itself a fallback's retry; the chat has a fallback; the
 * failure has a named cause; the run did nothing; this message never switched; the chat is under
 * its hourly cap; a picked model is signed in and usable (`fallbackCandidates`). Pure.
 */
export function planFallback(input: {
  readonly threadId: string;
  /** The run's user message id. */
  readonly messageId: string;
  /** The run's status (the adapter's ChatRun `status`). */
  readonly runStatus: string;
  /** The run's error item as a failure, or null when it has none. */
  readonly failure: ProviderFailure | null;
  /** The error's reset time (epoch ms), or null. */
  readonly resetAt?: number | null;
  /** The run's items (to tell whether it did anything). */
  readonly items: ReadonlyArray<{ readonly kind: string; readonly text?: string | null; readonly attachments?: ReadonlyArray<unknown> }>;
  /** The chat's effective fallback (`effectiveFallback`). */
  readonly fallback: BotFallback;
  /** The model the run failed on. */
  readonly primary: ModelRef;
  readonly primaryInstance?: { readonly driver: string; readonly signInKey: string } | null;
  readonly ready: ReadonlyArray<ReadyInstance>;
  /** Every switch the ledger keeps (any chat; the plan filters). */
  readonly switches: ReadonlyArray<FallbackSwitchRecord>;
  readonly failedAt?: ReadonlyArray<FailedModel>;
  readonly now: number;
}): FallbackPlan {
  const stay = (why: FallbackStay): FallbackPlan => ({ switch: false, why });
  if (STOPPED.has(input.runStatus)) return stay("stopped");
  if (input.runStatus !== "failed") return stay("not-failed");
  if (isFallbackRetry(input.messageId)) return stay("is-retry");
  if (input.fallback.kind !== "list") return stay("off");
  const cause = input.failure === null ? null : fallbackCause(input.failure);
  const decision = shouldFallBack({ cause, didWork: turnDidWork(input.items), cancelled: false });
  if (cause === null) return stay("unnamed");
  if (!decision.switch || decision.reason === null) return stay("did-work");
  if (input.switches.some((entry) => entry.threadId === input.threadId && entry.messageId === input.messageId)) return stay("already-switched");
  const lately = input.switches.filter((entry) => entry.threadId === input.threadId && input.now - entry.at < SWITCH_WINDOW_MS && entry.at <= input.now);
  if (lately.length >= MAX_SWITCHES_PER_HOUR) return stay("cap");
  const [to] = fallbackCandidates({
    fallback: input.fallback,
    primary: input.primary,
    reason: decision.reason,
    ready: input.ready,
    primaryInstance: input.primaryInstance ?? null,
    failedAt: input.failedAt ?? [],
    now: input.now,
  });
  if (to === undefined) return stay("no-candidate");
  const until = decision.reason === "usage-limit" && typeof input.resetAt === "number" && Number.isFinite(input.resetAt) && input.resetAt > input.now ? input.resetAt : null;
  return { switch: true, to, reason: decision.reason, cause, until, retryMessageId: fallbackRetryId(input.messageId), retryCommandId: fallbackRetryCommandId(input.messageId) };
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
 * Whether a chat that a fallback answered goes back to its own model for the next message
 * (checked while it is idle, never mid-turn). A switch is for one message: the next goes to the
 * Bot's own model again, and if that fails the same way it switches again (within the cap). Two
 * exceptions keep it on the fallback, so it does not knock on a door it knows is shut: a usage
 * limit before the reset it named, and an own model whose provider is not ready (signed out).
 */
export function shouldGoBack(input: { readonly episode: FallbackEpisode; readonly now: number; readonly primaryReady: boolean }): boolean {
  if (!input.primaryReady) return false;
  const { episode, now } = input;
  return !(episode.reason === "usage-limit" && episode.until !== null && now < episode.until);
}

// ---------------------------------------------------------------- notice

const WHY: Readonly<Record<FallbackCause, string>> = {
  "usage-limit": "usage limit",
  "signed-out": "signed out",
  overloaded: "overloaded",
  network: "no connection",
};

/**
 * The one chat line where a fallback answered: "Claude Sonnet 5.5 could not answer (usage limit
 * until 3:40 PM). Claude Opus 5.5 answered this one." `from` and `to` are the models as the picker
 * names them; `until` is the reset as the person reads it. Never an error: it is a note.
 */
export function fallbackNotice(input: { readonly cause: FallbackCause; readonly from: string; readonly to: string; readonly until?: string | null }): string {
  const why = input.cause === "usage-limit" && input.until ? `${WHY[input.cause]} until ${input.until}` : WHY[input.cause];
  return `${input.from} could not answer (${why}). ${input.to} answered this one.`;
}

// ---------------------------------------------------------------- feed

/** What the feed needs to know about the chat's fallback switches (`fallbackFeedMarks`). */
export interface FallbackFeedMarks {
  /** Failed runs a fallback answered again: their error card goes (the retry's own card shows if it fails). */
  readonly retriedRuns: ReadonlySet<string>;
  /** A retry's user message id → the one note shown in its place ("… could not answer (…). … answered this one."). */
  readonly notices: ReadonlyMap<string, string>;
  /** The server's "Switched to" items a switch and its way back made: the note says it, once. */
  readonly quietItems: ReadonlySet<string>;
}

const NO_MARKS: FallbackFeedMarks = { retriedRuns: new Set(), notices: new Map(), quietItems: new Set() };

/**
 * The chat's fallback switches as the feed shows them (docs/design/fallback.md "What the chat
 * shows"), read from the chat alone: a retry is a user message with a `fallback:` id, its failed
 * message is the one it names, and why is that run's error (`fallbackCause`). `nameOf` names a
 * model as the picker does. Pure.
 */
export function fallbackFeedMarks(chat: {
  readonly runs: ReadonlyArray<{ readonly id: string; readonly userMessageId: string; readonly instanceId?: string | null; readonly model?: string | null }>;
  readonly items: ReadonlyArray<
    { readonly id: string; readonly kind: string; readonly runId?: string | null; readonly messageId?: string; readonly toProviderInstanceId?: string } & Partial<ProviderFailure> & { readonly resetAt?: string | null; readonly retry?: unknown }
  >;
}, nameOf: (instanceId: string, model: string) => string, untilOf: (resetAt: string) => string | null = () => null): FallbackFeedMarks {
  const retries = chat.runs.filter((run) => isFallbackRetry(run.userMessageId));
  if (retries.length === 0) return NO_MARKS;
  const retriedRuns = new Set<string>();
  const notices = new Map<string, string>();
  const quietItems = new Set<string>();
  for (const retry of retries) {
    const failedMessageId = retry.userMessageId.slice(FALLBACK_RETRY_PREFIX.length);
    const failed = chat.runs.find((run) => run.userMessageId === failedMessageId);
    if (failed === undefined) continue;
    // A Try again that reached the server before the switch ran on the same model: an ordinary retry, shown as one.
    if ((retry.instanceId ?? null) === (failed.instanceId ?? null) && (retry.model ?? null) === (failed.model ?? null)) continue;
    retriedRuns.add(failed.id);
    const error = chat.items.findLast((item) => item.kind === "error" && item.runId === failed.id && (item.retry === null || item.retry === undefined));
    const cause =
      error === undefined ? null : fallbackCause({ failureClass: error.failureClass ?? "unknown", code: error.code ?? null, message: error.message ?? null, retryable: error.retryable ?? null });
    const name = (run: typeof failed) => (run.instanceId && run.model ? nameOf(run.instanceId, run.model) : (run.model ?? "Its model"));
    const until = cause === "usage-limit" && typeof error?.resetAt === "string" ? untilOf(error.resetAt) : null;
    // Two sign-ins can list a model under one name: then the second one is said to be another sign-in.
    const to = name(retry) === name(failed) ? `The same model on another sign-in` : name(retry);
    notices.set(retry.userMessageId, cause === null ? `${name(failed)} could not answer. ${to} answered this one.` : fallbackNotice({ cause, from: name(failed), to, until }));
    // The server's own "Switched to" items around it: the one just before the retry, and the way back after it.
    const retryAt = chat.items.findIndex((item) => item.kind === "user" && item.messageId === retry.userMessageId);
    if (retryAt < 0) continue;
    for (let index = retryAt - 1; index >= 0; index -= 1) {
      const item = chat.items[index]!;
      if (item.kind === "user") break;
      if (item.kind === "handoff") {
        quietItems.add(item.id);
        break;
      }
    }
    for (let index = retryAt + 1; index < chat.items.length; index += 1) {
      const item = chat.items[index]!;
      if (item.kind === "handoff") {
        if (item.toProviderInstanceId === failed.instanceId) quietItems.add(item.id);
        break;
      }
      // The way back's handoff comes before the next message; a message with none before it ends the look.
      if (item.kind === "user") break;
    }
  }
  return { retriedRuns, notices, quietItems };
}

// ---------------------------------------------------------------- the failed message, as the app and the worker read it

/** How long the chat waits for the launcher's switch before the failure card offers Try again again. */
export const FALLBACK_ANSWER_WAIT_MS = 30_000;

type ChatLike = {
  readonly runs: ReadonlyArray<{ readonly id: string; readonly status: string; readonly userMessageId: string; readonly instanceId?: string | null; readonly model?: string | null; readonly completedAt?: string | null; readonly startedAt?: string | null; readonly requestedAt?: string | null }>;
  readonly items: ReadonlyArray<
    {
      readonly id?: string;
      readonly kind: string;
      readonly runId?: string | null;
      readonly messageId?: string;
      readonly text?: string | null;
      readonly attachments?: ReadonlyArray<unknown>;
      readonly createdBy?: string | null;
      readonly creationSource?: string | null;
      readonly scheduledTaskId?: string | null;
      readonly senderThreadId?: string | null;
      readonly resetAt?: string | null;
      readonly retry?: unknown;
      readonly status?: string;
      readonly completedAt?: string | null;
      readonly updatedAt?: string | null;
    } & Partial<ProviderFailure>
  >;
};

/**
 * The chat's newest run, when it is a failed message a fallback may answer: one the owner typed in
 * the app (no routine, no other chat's delivery, no attachments the retry would drop), not itself a
 * retry, whose failure has a named cause and that did nothing first, in a chat with a fallback
 * picked. The worker then asks `planFallback` (with the ledger and the ready providers); the app
 * reads the same answer for the failure card (`fallbackAnswering`, `fallbackTryAgainIds`). Pure.
 */
export function fallbackFailedMessage(chat: ChatLike, fallback: BotFallback | null | undefined) {
  if (fallback?.kind !== "list") return null;
  const run = chat.runs.at(-1);
  if (run === undefined || run.status !== "failed" || isFallbackRetry(run.userMessageId)) return null;
  const user = chat.items.find((item) => item.kind === "user" && item.messageId === run.userMessageId);
  if (user === undefined || user.createdBy !== "user" || user.creationSource !== "web" || (user.scheduledTaskId ?? null) !== null || (user.senderThreadId ?? null) !== null) return null;
  if ((user.attachments ?? []).length > 0 || typeof user.text !== "string" || user.text.trim() === "") return null;
  const items = chat.items.filter((item) => item.runId === run.id || item === user);
  if (turnDidWork(items)) return null;
  const error = items.findLast((item) => item.kind === "error" && (item.retry === null || item.retry === undefined)) ?? items.findLast((item) => item.kind === "error");
  if (error === undefined) return null;
  const failure: ProviderFailure = { failureClass: error.failureClass ?? "unknown", code: error.code ?? null, message: error.message ?? null, retryable: error.retryable ?? null };
  const cause = fallbackCause(failure);
  if (cause === null) return null;
  const resetAt = typeof error.resetAt === "string" ? Date.parse(error.resetAt) : Number.NaN;
  const endedAt = Date.parse(String(run.completedAt ?? run.startedAt ?? run.requestedAt ?? ""));
  return { run, user, items, failure, cause, resetAt: Number.isFinite(resetAt) ? resetAt : null, endedAt: Number.isFinite(endedAt) ? endedAt : null };
}

/** ChatRun.status values of a run that has not ended. */
const LIVE_RUN = new Set(["preparing", "queued", "starting", "running", "waiting"]);

/**
 * The chat with its newest run read as failed when that run is still live but its last item is a
 * failed error: T3's error item comes a render before the run's own status, and in that beat the
 * failure card offered Try again for a frame (qa-5: in 15 of 20 runs of fallback-e2e's race). For
 * the app's reading only: the launcher's switch waits for the run itself (`fallbackFailedMessage`).
 */
function endingAsEnded(chat: ChatLike): ChatLike {
  const run = chat.runs.at(-1);
  if (run === undefined || !LIVE_RUN.has(run.status)) return chat;
  const last = chat.items.findLast((item) => item.runId === run.id);
  if (last === undefined || last.kind !== "error" || last.status !== "failed") return chat;
  return { ...chat, runs: [...chat.runs.slice(0, -1), { ...run, status: "failed", completedAt: last.completedAt ?? last.updatedAt ?? run.completedAt ?? null }] };
}

/**
 * While the launcher's switch is due (the failure is named, the chat has a fallback, it ended less
 * than FALLBACK_ANSWER_WAIT_MS ago): the failed run, why, and when the wait is over. The failure card
 * then offers no Try again, so a press can't race the switch; after the wait, today's card. Pure.
 */
export function fallbackAnswering(chat: ChatLike, fallback: BotFallback | null | undefined, now: number): { readonly runId: string; readonly cause: FallbackCause; readonly until: number } | null {
  const failed = fallbackFailedMessage(endingAsEnded(chat), fallback);
  if (failed === null || failed.endedAt === null) return null;
  const until = failed.endedAt + FALLBACK_ANSWER_WAIT_MS;
  return now < until ? { runId: failed.run.id, cause: failed.cause, until } : null;
}

/**
 * The ids Try again sends with on a failed message a fallback may answer: the worker's own
 * (`fallbackRetryId`, `fallbackRetryCommandId`). The server replays a command it already accepted by
 * its command id, so a press and the switch are one message whichever comes first, never two
 * answers. Null: Try again sends a new message, as before. Pure.
 */
export function fallbackTryAgainIds(chat: ChatLike, fallback: BotFallback | null | undefined): { readonly messageId: string; readonly commandId: string } | null {
  const failed = fallbackFailedMessage(chat, fallback);
  return failed === null ? null : { messageId: fallbackRetryId(failed.run.userMessageId), commandId: fallbackRetryCommandId(failed.run.userMessageId) };
}

/** The chat line while the fallback is being asked: "Claude Sonnet 5.5 could not answer (usage limit). Asking GPT-5.5…" */
export function fallbackAskingNotice(input: { readonly cause: FallbackCause; readonly from: string; readonly to: string }): string {
  return `${input.from} could not answer (${WHY[input.cause]}). Asking ${input.to}…`;
}

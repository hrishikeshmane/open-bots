/**
 * The handoff policy, phase 1 (docs/hld/handoffs-rooms.md §2.3, §2.7, §2.9; Fable r1 changes 3-5):
 * pure decisions over the launcher's ledger. The worker does the I/O.
 *
 *   admitHandoff   a block just seen: refused (depth, a missing or paused Bot, a cap, the pair's
 *                  loop guard, one still open), queued by the pair's rule (owner-rooted chains
 *                  only, at most RULE_DAILY_DELIVERIES a day), or waiting for the owner's tap;
 *   admitTap       Send once on a waiting card: the same caps, again, now;
 *   onRunFinished  the target's handoff run ended: stopped, done, or an answer that waits for the
 *                  owner (every answer does, Fable r1 change 3);
 *   expire         taps that never came, targets that stayed busy;
 *   receiverBusy   whether a Bot is working on something else now (a card waiting on the owner isn't);
 *   handoffView    what a card says and offers (bot-web).
 *
 * Depth 1: a block from a run a handoff or an answer started is refused ("one Bot at a time for
 * now"), and so is one whose run nobody can attribute (fail closed). Routine-rooted chains always
 * ask; there is no `all` scope. Every refusal has a reason the owner sees.
 */
import type { ThreadSummary } from "@open-bots/t3-adapter/types";

import { chatWorks } from "../bots/chats.ts";
import { dayKey, epochOf, isoAt } from "../chat/format.ts";
import { modelUnavailable } from "../chat/providerErrors.ts";
import { quietReply } from "../routines/outcome.ts";
import { answerText } from "./envelope.ts";
import { OPEN_HANDOFF_STATES, type HandoffRecord, type HandoffState } from "./record.ts";

export interface HandoffCaps {
  /** Handoffs a Bot may send a day (the owner's day, in the install's zone). */
  readonly sentPerBot: number;
  readonly receivedPerBot: number;
  /** One direction of one pair. */
  readonly perPair: number;
}
export interface HandoffSettings {
  /** Pause: nothing is reserved, released or delivered (queued ones stay queued) until the owner turns it off. */
  readonly paused: boolean;
  /** Who paused: the owner in Settings, or a Stop (Stop all, a roster Stop: Fable as-built r1 F2). Null when not paused. */
  readonly pausedBy: "settings" | "stop" | null;
  readonly caps: HandoffCaps;
}
export const DEFAULT_HANDOFF_CAPS: HandoffCaps = { sentPerBot: 20, receivedPerBot: 20, perPair: 10 };
export const DEFAULT_HANDOFF_SETTINGS: HandoffSettings = { paused: false, pausedBy: null, caps: DEFAULT_HANDOFF_CAPS };
/** No cap goes above this. */
export const MAX_HANDOFF_CAP = 50;
/** A pair's rule delivers at most this many a day by itself; then the cards ask again. */
export const RULE_DAILY_DELIVERIES = 10;
/** The pair-loop guard: this many deliveries of one pair within the window trips it for the cooldown. */
export const PAIR_LOOP = { deliveries: 6, windowMs: 10 * 60_000, cooldownMs: 30 * 60_000 } as const;
/** A waiting card shows "expired" after a day; Send still works for a week. Answers the same. */
export const TAP_STALE_MS = 24 * 60 * 60_000;
export const TAP_KEEP_MS = 7 * 24 * 60 * 60_000;
/** A consented handoff whose target stays busy this long expires ("send it again"). */
export const BUSY_EXPIRES_MS = 6 * 60 * 60_000;
/**
 * At most this many records a day from one Bot's replies, whatever becomes of them (refused ones
 * included): the ledger can't be grown by a Bot that writes a block in every reply (security r1 MEDIUM-2).
 */
export const MAX_RECORDS_PER_BOT_PER_DAY = 100;
/** How long a delivery's send may take to show its run before it is tried again later (freshDelivery.mjs). */
export const RESERVATION_TIMEOUT_MS = 30_000;

/** Settings from storage or a request: every cap a whole number from 1 to MAX_HANDOFF_CAP, or the default. */
export function normalizeHandoffSettings(raw: unknown): HandoffSettings {
  const record = raw !== null && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const caps = record.caps !== null && typeof record.caps === "object" && !Array.isArray(record.caps) ? (record.caps as Record<string, unknown>) : {};
  const cap = (value: unknown, fallback: number) => (Number.isInteger(value) && (value as number) >= 1 && (value as number) <= MAX_HANDOFF_CAP ? (value as number) : fallback);
  const paused = record.paused === true;
  return {
    paused,
    pausedBy: !paused ? null : record.pausedBy === "stop" ? "stop" : "settings",
    caps: {
      sentPerBot: cap(caps.sentPerBot, DEFAULT_HANDOFF_CAPS.sentPerBot),
      receivedPerBot: cap(caps.receivedPerBot, DEFAULT_HANDOFF_CAPS.receivedPerBot),
      perPair: cap(caps.perPair, DEFAULT_HANDOFF_CAPS.perPair),
    },
  };
}

/** Who started the run a block came from (the worker reads its triggering message and the ledger). */
export type HandoffRoot = "owner" | "routine" | "handoff" | "unknown";

export type HandoffRefusal =
  | "depth"
  | "unknown-root"
  | "target-missing"
  | "target-paused"
  | "open"
  | "sent-cap"
  | "received-cap"
  | "pair-cap"
  | "loop"
  | "fresh"
  | "deleted";

export type HandoffAdmission =
  | { readonly state: "refused"; readonly code: HandoffRefusal; readonly reason: string }
  | { readonly state: "queued"; readonly consent: { readonly by: "rule"; readonly ruleId: string } }
  | { readonly state: "awaiting-owner"; readonly note: string | null };

const consented = (record: HandoffRecord) => record.consent !== null;
/** Whether `iso` falls on the owner's day of `nowMs` (the install's zone). */
export function sameDay(iso: string | null | undefined, nowMs: number, timeZone: string): boolean {
  const at = epochOf(iso ?? null);
  return at !== null && dayKey(at, timeZone) === dayKey(nowMs, timeZone);
}

/** Handoffs sent today (consented: by a tap or a rule) matching `which`. */
function countToday(records: ReadonlyArray<HandoffRecord>, which: (record: HandoffRecord) => boolean, nowMs: number, timeZone: string, excludeId: string | null): number {
  return records.filter((record) => record.id !== excludeId && consented(record) && which(record) && sameDay(record.consent?.at, nowMs, timeZone)).length;
}

/** Whether the pair's loop guard holds now: the reason, or null. */
function loopGuard(records: ReadonlyArray<HandoffRecord>, from: string, to: string, nowMs: number): string | null {
  const times = records
    .filter((record) => record.source.botId === from && record.target.botId === to && record.delivery?.startedAt)
    .map((record) => epochOf(record.delivery!.startedAt) ?? 0)
    .toSorted((a, b) => a - b);
  for (let index = times.length - 1; index >= PAIR_LOOP.deliveries - 1; index -= 1) {
    if (times[index]! - times[index - (PAIR_LOOP.deliveries - 1)]! <= PAIR_LOOP.windowMs && nowMs - times[index]! < PAIR_LOOP.cooldownMs) {
      const minutes = Math.ceil((PAIR_LOOP.cooldownMs - (nowMs - times[index]!)) / 60_000);
      return `These two Bots passed ${PAIR_LOOP.deliveries} handoffs in ${PAIR_LOOP.windowMs / 60_000} minutes; try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`;
    }
  }
  return null;
}

/** The caps and guards that hold for one more delivery from `from` to `to` now (null: none), counting every record but `excludeId`. */
export function capRefusal(input: {
  readonly records: ReadonlyArray<HandoffRecord>;
  readonly from: string;
  readonly to: string;
  readonly fromName: string;
  readonly toName: string;
  readonly settings: HandoffSettings;
  readonly nowMs: number;
  readonly timeZone: string;
  readonly excludeId?: string | null;
}): Extract<HandoffAdmission, { state: "refused" }> | null {
  const exclude = input.excludeId ?? null;
  const pair = (record: HandoffRecord) => record.source.botId === input.from && record.target.botId === input.to;
  const open = input.records.find((record) => record.id !== exclude && pair(record) && OPEN_HANDOFF_STATES.has(record.state));
  if (open !== undefined) return { state: "refused", code: "open", reason: `${input.fromName} already has a handoff open with ${input.toName}; one at a time.` };
  const { caps } = input.settings;
  if (countToday(input.records, (record) => record.source.botId === input.from, input.nowMs, input.timeZone, exclude) >= caps.sentPerBot) {
    return { state: "refused", code: "sent-cap", reason: `${input.fromName} has sent ${caps.sentPerBot} handoffs today, its daily cap.` };
  }
  if (countToday(input.records, (record) => record.target.botId === input.to, input.nowMs, input.timeZone, exclude) >= caps.receivedPerBot) {
    return { state: "refused", code: "received-cap", reason: `${input.toName} has received ${caps.receivedPerBot} handoffs today, its daily cap.` };
  }
  if (countToday(input.records, pair, input.nowMs, input.timeZone, exclude) >= caps.perPair) {
    return { state: "refused", code: "pair-cap", reason: `${input.fromName} has handed ${caps.perPair} things to ${input.toName} today, the daily cap for a pair.` };
  }
  const loop = loopGuard(input.records, input.from, input.to, input.nowMs);
  if (loop !== null) return { state: "refused", code: "loop", reason: loop };
  return null;
}

/** A block just seen in `from`'s reply: what happens to it. */
export function admitHandoff(input: {
  readonly records: ReadonlyArray<HandoffRecord>;
  readonly from: string;
  readonly to: string;
  readonly fromName: string;
  readonly toName: string;
  readonly root: HandoffRoot;
  /** Whether the target exists with a stored state and a home chat; why it can't take work now (its limits pause, its model not on this computer), if so. */
  readonly target: { readonly exists: boolean; readonly paused: string | null };
  /** The sender's identity-bound handoff rule for this target, if it has one that is active. */
  readonly rule: { readonly id: string } | null;
  readonly settings: HandoffSettings;
  readonly nowMs: number;
  readonly timeZone: string;
}): HandoffAdmission {
  if (input.root === "handoff") return { state: "refused", code: "depth", reason: "One Bot at a time for now: a Bot can't hand on work it was handed." };
  if (input.root === "unknown") return { state: "refused", code: "unknown-root", reason: "OpenBots couldn't tell what started this, so it can't be sent." };
  if (!input.target.exists) return { state: "refused", code: "target-missing", reason: `${input.toName} isn't set up to receive handoffs.` };
  if (input.target.paused !== null) return { state: "refused", code: "target-paused", reason: input.target.paused };
  const capped = capRefusal(input);
  if (capped !== null) return capped;
  if (input.rule !== null && input.root === "owner") {
    const used = countToday(input.records, (record) => record.consent?.by === "rule" && record.consent.ruleId === input.rule!.id, input.nowMs, input.timeZone, null);
    if (used < RULE_DAILY_DELIVERIES) return { state: "queued", consent: { by: "rule", ruleId: input.rule.id } };
    return { state: "awaiting-owner", note: `Your rule sent ${RULE_DAILY_DELIVERIES} today, its daily limit, so this one asks.` };
  }
  if (input.rule !== null) return { state: "awaiting-owner", note: "A routine started this, so it asks even with your rule." };
  return { state: "awaiting-owner", note: null };
}

/** Send once (or Always allow) on a waiting card: null when it may go now, else the refusal. */
export function admitTap(input: {
  readonly record: HandoffRecord;
  readonly records: ReadonlyArray<HandoffRecord>;
  readonly fromName: string;
  readonly toName: string;
  readonly target: { readonly exists: boolean; readonly paused: string | null };
  readonly settings: HandoffSettings;
  readonly nowMs: number;
  readonly timeZone: string;
}): Extract<HandoffAdmission, { state: "refused" }> | { readonly state: "too-late" } | { readonly state: "not-waiting" } | null {
  const { record } = input;
  if (record.state !== "awaiting-owner") return { state: "not-waiting" };
  if (input.nowMs - (epochOf(record.createdAt) ?? 0) > TAP_KEEP_MS) return { state: "too-late" };
  if (!input.target.exists) return { state: "refused", code: "target-missing", reason: `${input.toName} isn't set up to receive handoffs.` };
  if (input.target.paused !== null) return { state: "refused", code: "target-paused", reason: input.target.paused };
  return capRefusal({ records: input.records, from: record.source.botId, to: record.target.botId, fromName: input.fromName, toName: input.toName, settings: input.settings, nowMs: input.nowMs, timeZone: input.timeZone, excludeId: record.id });
}

/** The target's handoff run ended: the record's next state and answer. `apps`: connector apps the run called; `restarted`: a restart of OpenBots cut it (chat `isServerCutNotice`). */
export function onRunFinished(
  record: HandoffRecord,
  input: { readonly status: string; readonly reply: { readonly itemId: string; readonly text: string } | null; /** The run's failed error item's message, if any. */ readonly error?: string | null; readonly restarted?: boolean; readonly runId: string; readonly usedApps: ReadonlyArray<string>; readonly nowIso: string; readonly targetName: string },
): HandoffRecord {
  if (record.state !== "working") return record;
  const at = { updatedAt: input.nowIso };
  if (input.restarted === true && input.status !== "completed") return { ...record, ...at, state: "done", reason: `OpenBots restarted before ${input.targetName} finished; nothing goes back.` };
  if (input.status === "interrupted" || input.status === "cancelled") return { ...record, ...at, state: "stopped", reason: `Stopped in ${input.targetName}'s chat.` };
  if (input.status !== "completed") return { ...record, ...at, state: "done", reason: input.status === "failed" ? (modelUnavailable(input.error) ? `${input.targetName} failed: model not available; nothing goes back.` : `${input.targetName} stopped with an error; nothing goes back.`) : `${input.targetName} stopped before it finished; nothing goes back.` };
  if (!record.reply) return { ...record, ...at, state: "done", reason: null };
  const text = input.reply?.text ?? "";
  if (text.trim() === "" || quietReply(text) !== null) return { ...record, ...at, state: "done", reason: `${input.targetName} had nothing to send back.` };
  const answer = answerText(text);
  return {
    ...record,
    ...at,
    state: "answer-awaiting-owner",
    reason: null,
    answer: { text: answer.text, truncated: answer.truncated, itemId: input.reply!.itemId, runId: input.runId, usedApps: [...input.usedApps], at: input.nowIso, consent: null, delivery: null },
  };
}

/** A chat as T3's shell has it, as much as `receiverBusy` reads. */
export interface ShellChat {
  readonly id: string;
  readonly projectId: string;
  readonly activeRunId?: string | null;
  readonly pendingRuntimeRequest?: ThreadSummary["pendingRuntimeRequest"] | null;
}

/**
 * Whether the Bot a delivery goes to is working on something else, so the delivery waits ("<Bot>
 * is busy; it's next"). A Bot works on one thing at a time (Fable side chats change 4, security
 * L1): a chat of its project or its home chat working, a handoff run of its own (`handoffWorking`),
 * or one started this tick. A run that only waits on the owner (a card: its questions, an approval)
 * is not work: the Bot does nothing until the owner answers, and every step of a handoff run asks
 * the owner first anyway, so the delivery starts in its own chat (qa-fresh Q-04: every template
 * Bot opens with questions, and handoffs waited on them for good). The delivery's own chat (a
 * retry) holds it while any run is there.
 */
export function receiverBusy(input: {
  readonly chats: Iterable<ShellChat>;
  readonly receiver: { readonly projectId: string; readonly homeThreadId: string | null } | undefined;
  readonly ownThreadId: string | undefined;
  readonly handoffWorking: boolean;
  readonly startedThisTick: boolean;
}): boolean {
  if (input.handoffWorking || input.startedThisTick) return true;
  const { receiver, ownThreadId } = input;
  for (const chat of input.chats) {
    if (chat.activeRunId == null) continue;
    if (chat.id === ownThreadId) return true;
    const theirs = receiver !== undefined && (chat.projectId === receiver.projectId || chat.id === receiver.homeThreadId);
    if (theirs && chatWorks(chat)) return true;
  }
  return false;
}

/** Taps that never came and targets that stayed busy: the record's next state, or the same record. */
export function expire(record: HandoffRecord, nowMs: number): HandoffRecord {
  const nowIso = isoAt(nowMs);
  const age = (iso: string | null | undefined) => nowMs - (epochOf(iso ?? null) ?? nowMs);
  if (record.state === "awaiting-owner" && age(record.createdAt) > TAP_KEEP_MS) return { ...record, state: "expired", reason: "Nobody tapped it within a week.", updatedAt: nowIso };
  if (record.state === "queued" && record.delivery === null && age(record.consent?.at) > BUSY_EXPIRES_MS) return { ...record, state: "expired", reason: "The other Bot stayed busy for six hours; send it again.", updatedAt: nowIso };
  if (record.state === "answer-awaiting-owner" && age(record.answer?.at) > TAP_KEEP_MS) return { ...record, state: "kept", reason: "Nobody sent the answer back within a week; it stays in the other Bot's chat.", updatedAt: nowIso };
  if (record.state === "answer-queued" && record.answer?.delivery === null && age(record.answer?.consent?.at) > BUSY_EXPIRES_MS) return { ...record, state: "kept", reason: "This Bot stayed busy for six hours, so the answer wasn't sent; it stays in the other Bot's chat.", updatedAt: nowIso };
  return record;
}

/** What a card offers. */
export type HandoffAction = "send" | "always" | "decline" | "stop" | "send-answer" | "keep-answer";

export interface HandoffView {
  readonly state: HandoffState;
  /** A short status line ("Inbox Concierge is on it"). */
  readonly status: string;
  readonly tone: "waiting" | "active" | "done" | "refused";
  readonly actions: ReadonlyArray<HandoffAction>;
  /** The card waited a day without a tap ("expired"; Send still works within the week). */
  readonly stale: boolean;
  /** Why it was refused or stopped, when it was. */
  readonly reason: string | null;
}

/**
 * The pause, as the roster's note and a Stop's toast say it (QA v0.2: stopping one Bot pausing
 * every handoff surprised; Fable as-built r1 F2 keeps the rule, the words make it legible).
 */
export const HANDOFFS_PAUSED_FOR_ALL = "Handoffs are paused for all Bots until you turn them back on";

/** A queued card's line while handoffs are paused (never "thread" or "run"); the card links to Settings under it. */
export function pausedLine(pausedBy: HandoffSettings["pausedBy"]): string {
  return pausedBy === "stop" ? "Paused for all Bots when you stopped a Bot" : "Paused for all Bots in Settings";
}

/** What the card in the sender's chat says, from the ledger only. */
export function handoffView(record: HandoffRecord, input: { readonly nowMs: number; readonly targetName: string; readonly sourceName: string; readonly paused: boolean; readonly pausedBy?: HandoffSettings["pausedBy"] }): HandoffView {
  const target = input.targetName;
  const base = { state: record.state, reason: record.reason, stale: false };
  const pausedStatus = pausedLine(input.pausedBy ?? (input.paused ? "settings" : null));
  switch (record.state) {
    case "awaiting-owner": {
      const stale = input.nowMs - (epochOf(record.createdAt) ?? input.nowMs) > TAP_STALE_MS;
      return { ...base, stale, status: stale ? "Waited a day for you; Send still works this week" : "Waiting for you", tone: "waiting", actions: ["send", "always", "decline"] };
    }
    case "queued":
      // Busy only when the worker found it so (QA v0.2 H4: it said so right after Send into an idle chat).
      return { ...base, status: input.paused ? pausedStatus : record.delivery?.reservedAt ? `Starting in ${target}'s chat` : record.busySince ? `${target} is busy; it's next` : `Sending to ${target}`, tone: "active", actions: ["stop"] };
    case "working":
      return { ...base, status: `${target} is on it`, tone: "active", actions: ["stop"] };
    case "answer-awaiting-owner": {
      const stale = input.nowMs - (epochOf(record.answer?.at ?? null) ?? input.nowMs) > TAP_STALE_MS;
      return { ...base, stale, status: `${target} answered; the answer waits for you`, tone: "waiting", actions: ["send-answer", "keep-answer"] };
    }
    case "answer-queued":
      // The card is in the chat the answer goes back to: "here".
      return { ...base, status: input.paused ? pausedStatus : record.busySince && !record.answer?.delivery?.reservedAt ? "This chat is busy; the answer comes back here next" : "Sending the answer back here", tone: "active", actions: [] };
    case "answer-delivered": {
      // As built, the answer goes into a new chat of the sender, and its chip says where: the card says it once (design r2).
      const own = typeof record.answer?.delivery?.threadId === "string" && record.answer.delivery.threadId !== record.source.threadId;
      return { ...base, status: own ? "Answered" : "Answered · sent back here", tone: "done", actions: [] };
    }
    case "done":
      return { ...base, status: record.reason ?? (record.reply ? `${target} finished` : `${target} finished · no answer back`), tone: "done", actions: [] };
    case "kept":
      return { ...base, status: record.reason ?? `Answered · kept in ${target}'s chat`, tone: "done", actions: [] };
    case "declined":
      return { ...base, status: "Not sent", tone: "done", actions: [] };
    case "refused":
      return { ...base, status: "Couldn't send", tone: "refused", actions: [] };
    case "stopped":
      return { ...base, status: "Stopped", tone: "done", actions: [] };
    case "expired":
      return { ...base, status: "Expired", tone: "done", actions: [] };
  }
}

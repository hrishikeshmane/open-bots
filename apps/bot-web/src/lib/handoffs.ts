/**
 * Handoffs between Bots (docs/hld/handoffs-rooms.md) as bot-web sees them: the launcher's ledger
 * is the ONLY source of who handed what to whom, so peer bubbles, the cards' states, the chips and
 * the "is this a handoff run?" answer all come from `GET /v1/handoffs` (bot-kit handoffs). A chat
 * reads its Bot's records (both directions) as it opens, again while one of them is open (or a card
 * waits for its record: `useAwaitedHandoff`), and on focus. The roster and the needs-you badge read every Bot's OPEN records in one call
 * (`useOpenHandoffs`, `?open=1`): a tap the owner owes there makes the Bot's row need you.
 * Each read is a topic of the launcher's stream (connection/launcherEvents `followTopic`): the
 * launcher re-reads the ledger and pushes a change, so an idle tab sends nothing. From an older
 * launcher whose stream can't watch them, they are read on the beats below instead.
 * Fail closed: without a launcher, while it hasn't answered yet, or when its ledger can't be read,
 * `readable` is false and every run of a Bot chat counts as a handoff run (no "Allow this session",
 * no edit grant).
 */
import { handoffList, handoffSettingsOf, type ControlResult, type HandoffList } from "@open-bots/bot-kit/control";
import { ledgerAttributionOf, OPEN_HANDOFF_STATES, runOrigin, type HandoffRecord, type HandoffSettings, type LedgerAttribution, type RunOrigin } from "@open-bots/bot-kit/handoffs";
import type { ThreadChatView } from "@open-bots/t3-adapter";
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";

import { launcherControlClient } from "~/connection/control";
import { followTopic, type TopicFollow } from "~/connection/launcherEvents";
import { notifyRulesChanged } from "~/lib/savedRules";

export interface BotHandoffs {
  /** `ready`: the ledger answered and reads; `broken`: it can't be read (`problem`); `off`: no launcher here; `loading`: not yet. */
  readonly status: "loading" | "ready" | "broken" | "off" | "error";
  readonly records: ReadonlyArray<HandoffRecord>;
  /** The chats the ledger names (they outlive their records): every run in one is handoff-class. */
  readonly chats: HandoffList["chats"];
  readonly settings: HandoffSettings | null;
  readonly problem: string | null;
  readonly timeZone: string | null;
}

const LOADING: BotHandoffs = { status: "loading", records: [], chats: [], settings: null, problem: null, timeZone: null };
const OFF: BotHandoffs = { status: "off", records: [], chats: [], settings: null, problem: null, timeZone: null };
/** From an older launcher (no stream for these): while a chat shows an open handoff, it is read this often; the roster's read while any is open, this; otherwise this. */
const OPEN_POLL_MS = 2_500;
const ROSTER_OPEN_POLL_MS = 5_000;
const IDLE_POLL_MS = 15_000;

/** A launcher's answer as what a screen shows: an error keeps what was there, trusted by nothing. */
function asHandoffs(result: ControlResult<HandoffList>, before: BotHandoffs): BotHandoffs {
  // An older launcher (no route) or none reachable: nothing here, and nothing is trusted.
  if (!result.ok) return { ...before, status: "error", problem: result.error };
  const value = result.value;
  return { status: value.status === "broken" ? "broken" : "ready", records: value.records, chats: value.chats ?? [], settings: value.settings, problem: value.problem, timeZone: value.timeZone };
}

/**
 * A value that tells its listeners only when it changed: every field counts (a delivery's ids are
 * what peer bubbles and run origins read), never a timestamp alone.
 */
function changed(previous: { readonly serialized: string } | undefined, next: BotHandoffs): string | null {
  const serialized = JSON.stringify(next);
  return previous !== undefined && previous.serialized === serialized ? null : serialized;
}

const SETTINGS_TOPIC = "/v1/handoffs/settings";
const OPEN_TOPIC = "/v1/handoffs?open=1";
/** The same path the control client reads (one launcher-side read serves both). */
const botTopic = (slug: string) => `/v1/handoffs?bot=${encodeURIComponent(slug)}`;

// ---- the switch, for every screen (QA v0.2 H5: a Stop's pause showed only in a 5.5 s toast) ----

let settingsValue: HandoffSettings | null = null;
const settingsListeners = new Set<() => void>();
let settingsTimer: number | null = null;
let settingsInflight: Promise<void> | null = null;
let settingsFollow: TopicFollow | null = null;

function publishSettings(next: HandoffSettings) {
  if (settingsValue !== null && settingsValue.paused === next.paused && settingsValue.pausedBy === next.pausedBy && JSON.stringify(settingsValue.caps) === JSON.stringify(next.caps)) return;
  settingsValue = next;
  for (const listener of settingsListeners) listener();
}

function refreshSettings(): Promise<void> {
  if (settingsInflight !== null) return settingsInflight;
  const control = launcherControlClient();
  if (control === null) return Promise.resolve();
  settingsInflight = control.handoffs
    .settings()
    .then((result) => {
      if (result.ok) publishSettings(result.value);
    })
    .finally(() => {
      settingsInflight = null;
    });
  return settingsInflight;
}

function scheduleSettings() {
  if (settingsTimer !== null || settingsListeners.size === 0 || settingsFollow?.streamed()) return;
  settingsTimer = window.setTimeout(() => {
    settingsTimer = null;
    if (document.visibilityState === "visible") void refreshSettings().finally(scheduleSettings);
    else scheduleSettings();
  }, IDLE_POLL_MS);
}

function subscribeSettings(listener: () => void): () => void {
  settingsListeners.add(listener);
  settingsFollow ??= followTopic(
    SETTINGS_TOPIC,
    (result) => {
      const settings = handoffSettingsOf(result);
      if (settings.ok) publishSettings(settings.value);
    },
    () => void refreshSettings().finally(scheduleSettings),
  );
  const onFocus = () => {
    if (!settingsFollow?.streamed()) void refreshSettings();
  };
  window.addEventListener("focus", onFocus);
  return () => {
    settingsListeners.delete(listener);
    window.removeEventListener("focus", onFocus);
    if (settingsListeners.size > 0) return;
    settingsFollow?.stop();
    settingsFollow = null;
    if (settingsTimer !== null) {
      window.clearTimeout(settingsTimer);
      settingsTimer = null;
    }
  };
}

/** The launcher's handoff settings (the pause switch), read on every screen that shows them; null until read, or with no launcher. */
export function useHandoffSettings(): HandoffSettings | null {
  return useSyncExternalStore(subscribeSettings, () => settingsValue);
}

// ---- one Bot's records, for its chat --------------------------------------------------------------

const values = new Map<string, BotHandoffs>();
const published = new Map<string, { readonly serialized: string }>();
const listeners = new Map<string, Set<() => void>>();
const timers = new Map<string, number>();
const inflight = new Map<string, Promise<void>>();
const follows = new Map<string, TopicFollow>();

/** Counts every Bot's published changes (`useHandoffsOf` reads several Bots at once). */
let generation = 0;
const publish = (slug: string, next: BotHandoffs) => {
  const serialized = changed(published.get(slug), next);
  if (serialized === null) return;
  generation += 1;
  values.set(slug, next);
  published.set(slug, { serialized });
  for (const listener of listeners.get(slug) ?? []) listener();
  if (next.settings !== null) publishSettings(next.settings);
};

/** Reads one Bot's handoffs again (one request at a time per Bot). */
export function refreshHandoffs(slug: string): Promise<void> {
  const running = inflight.get(slug);
  if (running) return running;
  const control = launcherControlClient();
  if (control === null) {
    publish(slug, OFF);
    return Promise.resolve();
  }
  const task = control.handoffs
    .list(slug)
    .then((result) => publish(slug, asHandoffs(result, values.get(slug) ?? LOADING)))
    .finally(() => inflight.delete(slug));
  inflight.set(slug, task);
  return task;
}

/** How long until the next read: fast while what is read holds an open handoff (`roster`: the roster's one read, a little slower). */
export function pollDelay(open: boolean, roster = false): number {
  return open ? (roster ? ROSTER_OPEN_POLL_MS : OPEN_POLL_MS) : IDLE_POLL_MS;
}

/**
 * Per Bot: until when (ms) a chat shows a handoff card the ledger has no record of yet ("Waiting for
 * OpenBots…"). The launcher records a block a tick after its run ends, so the chat reads on the fast
 * beat meanwhile instead of the 15 s one (QA alpha.13: the card waited 12.6 s to dock).
 */
const awaiting = new Map<string, Map<symbol, number>>();
const awaitsRecord = (slug: string) => [...(awaiting.get(slug)?.values() ?? [])].some((until) => until > Date.now());

function schedule(slug: string) {
  if (timers.has(slug) || (listeners.get(slug)?.size ?? 0) === 0 || follows.get(slug)?.streamed()) return;
  const open = (values.get(slug)?.records ?? []).some((record) => OPEN_HANDOFF_STATES.has(record.state)) || awaitsRecord(slug);
  timers.set(
    slug,
    window.setTimeout(() => {
      timers.delete(slug);
      if (document.visibilityState === "visible") void refreshHandoffs(slug).finally(() => schedule(slug));
      else schedule(slug);
    }, pollDelay(open)),
  );
}

/**
 * A chat shows a handoff card of this Bot's that the ledger hasn't recorded yet: read now, then on the
 * fast beat until `until` (ms) or until it unmounts (the record came, or the chat closed).
 */
export function useAwaitedHandoff(slug: string | null, until: number | null): void {
  useEffect(() => {
    if (slug === null || until === null) return;
    const token = Symbol(slug);
    const mine = awaiting.get(slug) ?? new Map<symbol, number>();
    mine.set(token, until);
    awaiting.set(slug, mine);
    // Cut a slow wait short: read now and reschedule on the fast beat.
    const timer = timers.get(slug);
    if (timer !== undefined) window.clearTimeout(timer);
    timers.delete(slug);
    void refreshHandoffs(slug).finally(() => schedule(slug));
    return () => {
      mine.delete(token);
      if (mine.size === 0) awaiting.delete(slug);
    };
  }, [slug, until]);
}

/** A chat of this Bot: its records from the stream (an older launcher: read now, then on its beat and on focus). */
function subscribe(slug: string, listener: () => void): () => void {
  const set = listeners.get(slug) ?? new Set();
  set.add(listener);
  listeners.set(slug, set);
  if (!follows.has(slug)) {
    follows.set(
      slug,
      followTopic(
        botTopic(slug),
        (result) => publish(slug, asHandoffs(handoffList(result), values.get(slug) ?? LOADING)),
        () => void refreshHandoffs(slug).finally(() => schedule(slug)),
      ),
    );
  }
  const onFocus = () => {
    if (!follows.get(slug)?.streamed()) void refreshHandoffs(slug);
  };
  window.addEventListener("focus", onFocus);
  return () => {
    set.delete(listener);
    window.removeEventListener("focus", onFocus);
    if (set.size === 0) {
      follows.get(slug)?.stop();
      follows.delete(slug);
      const timer = timers.get(slug);
      if (timer !== undefined) window.clearTimeout(timer);
      timers.delete(slug);
    }
  };
}

/** A Bot's handoffs, sent and received; null slug: none. Subscribed once per Bot (a new subscription reads fresh). */
export function useBotHandoffs(slug: string | null): BotHandoffs {
  const subscribeSlug = useCallback((listener: () => void) => (slug === null ? () => {} : subscribe(slug, listener)), [slug]);
  const snapshot = useCallback(() => (slug === null ? OFF : (values.get(slug) ?? LOADING)), [slug]);
  return useSyncExternalStore(subscribeSlug, snapshot);
}

/**
 * Several Bots' handoffs at once (search results that are handed-over messages: whose they are),
 * read like a chat's; the map keeps its identity until one of them changed.
 */
export function useHandoffsOf(slugs: ReadonlyArray<string>): ReadonlyMap<string, BotHandoffs> {
  const key = [...new Set(slugs)].sort().join("\n");
  const subscribeAll = useCallback((listener: () => void) => {
    const offs = key === "" ? [] : key.split("\n").map((slug) => subscribe(slug, listener));
    return () => offs.forEach((off) => off());
  }, [key]);
  const version = useSyncExternalStore(subscribeAll, () => generation);
  return useMemo(() => new Map(key === "" ? [] : key.split("\n").map((slug) => [slug, version >= 0 ? (values.get(slug) ?? LOADING) : LOADING])), [key, version]);
}

// ---- every Bot's open records, for the roster and the badge (review of v0.3 polish: one read) ----

let openValue: BotHandoffs = LOADING;
let openPublished: { readonly serialized: string } | undefined;
const openListeners = new Set<() => void>();
let openTimer: number | null = null;
let openInflight: Promise<void> | null = null;
let openFollow: TopicFollow | null = null;

function publishOpen(next: BotHandoffs) {
  const serialized = changed(openPublished, next);
  if (serialized === null) return;
  openValue = next;
  openPublished = { serialized };
  for (const listener of openListeners) listener();
  if (next.settings !== null) publishSettings(next.settings);
}

/** Reads every Bot's open handoffs again (one request at a time). */
export function refreshOpenHandoffs(): Promise<void> {
  if (openInflight !== null) return openInflight;
  const control = launcherControlClient();
  if (control === null) {
    publishOpen(OFF);
    return Promise.resolve();
  }
  openInflight = control.handoffs
    .listOpen()
    // An answer that failed shows nothing: the roster's lines are only what the ledger says now.
    .then((result) => publishOpen(result.ok ? asHandoffs(result, openValue) : { ...LOADING, status: "error", problem: result.error }))
    .finally(() => {
      openInflight = null;
    });
  return openInflight;
}

function scheduleOpen() {
  if (openTimer !== null || openListeners.size === 0 || openFollow?.streamed()) return;
  openTimer = window.setTimeout(
    () => {
      openTimer = null;
      if (document.visibilityState === "visible") void refreshOpenHandoffs().finally(scheduleOpen);
      else scheduleOpen();
    },
    pollDelay(openValue.records.length > 0, true),
  );
}

function onOpenFocus() {
  if (!openFollow?.streamed()) void refreshOpenHandoffs();
}

function subscribeOpen(listener: () => void): () => void {
  openListeners.add(listener);
  if (openListeners.size === 1) {
    openFollow = followTopic(
      OPEN_TOPIC,
      (result) => {
        const list = handoffList(result);
        publishOpen(list.ok ? asHandoffs(list, openValue) : { ...LOADING, status: "error", problem: list.error });
      },
      () => void refreshOpenHandoffs().finally(scheduleOpen),
    );
    window.addEventListener("focus", onOpenFocus);
  }
  return () => {
    openListeners.delete(listener);
    if (openListeners.size > 0) return;
    openFollow?.stop();
    openFollow = null;
    window.removeEventListener("focus", onOpenFocus);
    if (openTimer !== null) window.clearTimeout(openTimer);
    openTimer = null;
  };
}

/**
 * Every Bot's open handoffs, in one read (`GET /v1/handoffs?open=1`, a phone's `read` scope), for
 * the roster's lines (bot-kit handoffs `rosterHandoffs`) and the needs-you badge
 * (`botsWaitingOnOwner`): live from the stream (an older launcher: every 15 s, 5 s while any is
 * open, and on focus). The same object until the answer changes.
 */
/** Whether a handoff (or its answer) runs now in a chat of its own, by the last open read: Stop all reaches it (security review M2). */
export function handoffRunsWorking(): boolean {
  return openValue.records.some((record) => record.state === "working");
}

export function useOpenHandoffs(): BotHandoffs {
  return useSyncExternalStore(subscribeOpen, () => openValue);
}

/** What the ledger lets this chat know (bot-kit handoffs `runOrigin`). */
export function ledgerAttribution(handoffs: BotHandoffs): LedgerAttribution {
  return ledgerAttributionOf(handoffs.records, handoffs.status === "ready", handoffs.chats.map((chat) => chat.threadId));
}

/** Who started a run of this chat, by the ledger (unknown while it can't be read: fail closed). */
export function useRunOrigin(chat: ThreadChatView | null, handoffs: BotHandoffs): (runId: string | null) => RunOrigin {
  const attribution = useMemo(() => ledgerAttribution(handoffs), [handoffs]);
  return useMemo(() => (runId: string | null) => runOrigin(chat, runId, attribution), [chat, attribution]);
}

/** Refreshes both Bots of a record after a tap (the other chat shows it too), and the roster's read. */
const refreshBoth = (record: HandoffRecord | null, slug: string) => {
  void refreshHandoffs(slug);
  if (record !== null) {
    if (record.source.botId !== slug) void refreshHandoffs(record.source.botId);
    if (record.target.botId !== slug) void refreshHandoffs(record.target.botId);
  }
  if (openListeners.size > 0) void refreshOpenHandoffs();
};

/** Every read on screen again (after the switch moved). */
const refreshAll = () => {
  for (const slug of values.keys()) void refreshHandoffs(slug);
  if (openListeners.size > 0) void refreshOpenHandoffs();
};

export type HandoffTap = "send" | "always" | "decline" | "answer" | "keep" | "stop";

/** One of the owner's taps on a handoff card: null when done, else why not. */
export async function tapHandoff(record: HandoffRecord, tap: HandoffTap, slug: string): Promise<string | null> {
  const control = launcherControlClient();
  if (control === null) return "Connect this browser again to answer handoffs.";
  const result =
    tap === "send" || tap === "always"
      ? await control.handoffs.send(record.id, { always: tap === "always" })
      : tap === "decline" || tap === "keep"
        ? await control.handoffs.decline(record.id)
        : tap === "answer"
          ? await control.handoffs.sendAnswer(record.id)
          : await control.handoffs.stop(record.id);
  refreshBoth(record, slug);
  // Always allow saved the pair's rule: every Rules list and the chat header's "· 1 rule" read again (QA v0.4 bug 7).
  if (tap === "always" && result.ok) for (const bot of new Set([slug, record.source.botId])) notifyRulesChanged(bot);
  return result.ok ? null : result.error;
}

/**
 * Stop all, or a roster Stop (Fable as-built r1 F2): handoffs pause until the owner turns them back
 * on in Settings, so nothing queued starts a new run seconds after the panic button. Null when
 * paused, else why not.
 */
export async function pauseHandoffs(options: { readonly stopRuns?: boolean } = {}): Promise<string | null> {
  const control = launcherControlClient();
  if (control === null) return "this browser needs to connect again";
  const result = await control.handoffs.pause(options);
  if (result.ok) publishSettings(result.value);
  refreshAll();
  return result.ok ? null : result.error;
}

/** Settings › Handoffs: the pause switch and the caps. */
export async function saveHandoffSettings(patch: { readonly paused?: boolean; readonly caps?: Partial<HandoffSettings["caps"]> }): Promise<{ readonly ok: true; readonly settings: HandoffSettings } | { readonly ok: false; readonly error: string }> {
  const control = launcherControlClient();
  if (control === null) return { ok: false, error: "Connect this browser again to change handoffs." };
  const result = await control.handoffs.saveSettings(patch);
  if (result.ok) {
    publishSettings(result.value);
    refreshAll();
  }
  return result.ok ? { ok: true, settings: result.value } : { ok: false, error: result.error };
}

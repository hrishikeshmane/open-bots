/**
 * `~/lib/events`: routines that run "When something happens in…" GitHub, Linear or Sentry
 * (research 25 §5 row 6; bot-kit `events`, the launcher's `src/events/`). Read through the control
 * API, cached per launcher, re-read every 30 s while something shows it.
 *
 *   useEventSources()                 the connected apps a trigger can watch (none: the option is absent)
 *   useBotEvents(slug)                the Bot's triggers, by routine id
 *   saveEventRoutine(slug, input)     create or change the routine and its trigger (the launcher writes the T3 row)
 *   removeEventTrigger(slug, id)      the trigger goes (the routine was deleted, or runs on a time now)
 *   eventDeliveries / eventDelivery   what a routine received (T3's log, through the launcher)
 */
import type { BotEvents, EventDelivery, EventDeliverySummary, EventRoutineInput, EventSources, EventTriggerView, SavedEventRoutine } from "@open-bots/bot-kit/events";
import { useEffect, useSyncExternalStore } from "react";

import { launcherControlClient, readLauncherControl, useLauncherControl } from "../connection/control";

export type EventsResult<A> = { readonly ok: true; readonly value: A } | { readonly ok: false; readonly error: string; readonly code?: string };

const REFRESH_MS = 30_000;
const NO_SOURCES: EventSources = Object.freeze({ configured: false, sources: [] });
const NO_TRIGGERS: ReadonlyMap<string, EventTriggerView> = new Map();

const sources = new Map<string, EventSources>();
const triggers = new Map<string, ReadonlyMap<string, EventTriggerView>>();
const inflight = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const ownerOf = (control: ReturnType<typeof readLauncherControl>) => (control === null ? null : `${control.environmentId} ${control.url}`);

function once(key: string, run: () => Promise<void>): Promise<void> {
  const pending = inflight.get(key);
  if (pending) return pending;
  const settled = run().finally(() => inflight.delete(key));
  inflight.set(key, settled);
  return settled;
}

function loadSources(): Promise<void> {
  const control = readLauncherControl();
  const owner = ownerOf(control);
  const client = launcherControlClient(control);
  if (owner === null || client === null) return Promise.resolve();
  return once(`sources ${owner}`, async () => {
    const result = await client.events.sources();
    // A launcher without event routines (404/503) or apps not answering: no sources, the option stays absent.
    sources.set(owner, result.ok ? result.value : NO_SOURCES);
    emit();
  });
}

function loadBot(slug: string): Promise<void> {
  const control = readLauncherControl();
  const owner = ownerOf(control);
  const client = launcherControlClient(control);
  if (owner === null || client === null) return Promise.resolve();
  return once(`bot ${owner} ${slug}`, async () => {
    const result = await client.events.list(slug);
    if (result.ok) triggers.set(`${owner} ${slug}`, new Map((result.value as BotEvents).triggers.map((trigger) => [trigger.routineId, trigger])));
    else if (!triggers.has(`${owner} ${slug}`)) triggers.set(`${owner} ${slug}`, NO_TRIGGERS);
    emit();
  });
}

function useRefresh(key: string | null, run: () => Promise<void>) {
  useEffect(() => {
    if (key === null) return;
    void run();
    const timer = window.setInterval(() => void run(), REFRESH_MS);
    return () => window.clearInterval(timer);
    // `run` is identified by `key`.
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** The connected GitHub, Linear and Sentry apps (empty without a launcher or apps). */
export function useEventSources(): EventSources {
  const owner = ownerOf(useLauncherControl());
  const value = useSyncExternalStore(subscribe, () => (owner === null ? NO_SOURCES : (sources.get(owner) ?? NO_SOURCES)));
  useRefresh(owner, loadSources);
  return value;
}

/** The Bot's event triggers by routine id. */
export function useBotEvents(slug: string): ReadonlyMap<string, EventTriggerView> {
  const owner = ownerOf(useLauncherControl());
  const key = owner === null ? null : `${owner} ${slug}`;
  const value = useSyncExternalStore(subscribe, () => (key === null ? NO_TRIGGERS : (triggers.get(key) ?? NO_TRIGGERS)));
  useRefresh(key, () => loadBot(slug));
  return value;
}

export const refreshBotEvents = (slug: string) => loadBot(slug);

const NO_CLIENT = { ok: false as const, error: "Pair with this computer's launcher to make event routines." };

export async function saveEventRoutine(slug: string, input: EventRoutineInput): Promise<EventsResult<SavedEventRoutine>> {
  const client = launcherControlClient();
  if (client === null) return NO_CLIENT;
  const result = await client.events.save(slug, input);
  void loadBot(slug);
  return result.ok ? { ok: true, value: result.value } : { ok: false, error: result.error, ...(result.code === undefined ? {} : { code: result.code }) };
}

export async function removeEventTrigger(slug: string, routineId: string): Promise<EventsResult<null>> {
  const client = launcherControlClient();
  if (client === null) return NO_CLIENT;
  const result = await client.events.remove(slug, routineId);
  void loadBot(slug);
  // Already gone (the worker dropped it): fine.
  return result.ok || result.status === 404 ? { ok: true, value: null } : { ok: false, error: result.error };
}

export async function eventDeliveries(slug: string, routineId: string): Promise<EventsResult<ReadonlyArray<EventDeliverySummary>>> {
  const client = launcherControlClient();
  if (client === null) return NO_CLIENT;
  const result = await client.events.deliveries(slug, routineId);
  return result.ok ? { ok: true, value: result.value.deliveries } : { ok: false, error: result.error };
}

export async function eventDelivery(slug: string, routineId: string, deliveryId: string): Promise<EventsResult<EventDelivery>> {
  const client = launcherControlClient();
  if (client === null) return NO_CLIENT;
  const result = await client.events.delivery(slug, routineId, deliveryId);
  return result.ok ? { ok: true, value: result.value.delivery } : { ok: false, error: result.error };
}

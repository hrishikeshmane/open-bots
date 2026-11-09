/**
 * `~/lib/events`: routines that run "When something happens in…" GitHub, Linear or Sentry
 * (research 25 §5 row 6; bot-kit `events`, the launcher's `src/events/`). Read through the control
 * API, topics of the launcher's stream while something shows them.
 *
 *   useEventSources()                 the connected apps a trigger can watch (none: the option is absent)
 *   useBotEvents(slug)                the Bot's triggers, by routine id
 *   saveEventRoutine(slug, input)     create or change the routine and its trigger (the launcher writes the T3 row)
 *   removeEventTrigger(slug, id)      the trigger goes (the routine was deleted, or runs on a time now)
 *   eventDeliveries / eventDelivery   what a routine received (T3's log, through the launcher)
 */
import type { EventDelivery, EventDeliverySummary, EventRoutineInput, EventSources, EventTriggerView, SavedEventRoutine } from "@open-bots/bot-kit/events";
import { useMemo } from "react";

import { launcherControlClient } from "../connection/control";
import { refreshTopic, useLauncherTopic } from "../connection/launcherEvents";
import { botEventsTopic, eventSourcesTopic } from "../connection/launcherTopics";

export type EventsResult<A> = { readonly ok: true; readonly value: A } | { readonly ok: false; readonly error: string; readonly code?: string };

const NO_SOURCES: EventSources = Object.freeze({ configured: false, sources: [] });
const NO_TRIGGERS: ReadonlyMap<string, EventTriggerView> = new Map();

/** The connected GitHub, Linear and Sentry apps (empty without a launcher or apps). */
export function useEventSources(): EventSources {
  const sources = useLauncherTopic(eventSourcesTopic, true);
  // A launcher without event routines (404/503) or apps not answering: no sources, the option stays absent.
  return sources.status === "ready" ? sources.value : NO_SOURCES;
}

/** The Bot's event triggers by routine id. */
export function useBotEvents(slug: string): ReadonlyMap<string, EventTriggerView> {
  const events = useLauncherTopic(botEventsTopic, slug);
  const value = events.status === "ready" || events.status === "error" ? events.value : null;
  return useMemo(() => (value === null ? NO_TRIGGERS : new Map(value.triggers.map((trigger) => [trigger.routineId, trigger]))), [value]);
}

export const refreshBotEvents = (slug: string): Promise<void> => refreshTopic(botEventsTopic, slug);

const NO_CLIENT = { ok: false as const, error: "Pair with this computer's launcher to make event routines." };

export async function saveEventRoutine(slug: string, input: EventRoutineInput): Promise<EventsResult<SavedEventRoutine>> {
  const client = launcherControlClient();
  if (client === null) return NO_CLIENT;
  const result = await client.events.save(slug, input);
  void refreshBotEvents(slug);
  return result.ok ? { ok: true, value: result.value } : { ok: false, error: result.error, ...(result.code === undefined ? {} : { code: result.code }) };
}

export async function removeEventTrigger(slug: string, routineId: string): Promise<EventsResult<null>> {
  const client = launcherControlClient();
  if (client === null) return NO_CLIENT;
  const result = await client.events.remove(slug, routineId);
  void refreshBotEvents(slug);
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

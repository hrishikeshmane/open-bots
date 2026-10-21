/**
 * "Events received": T3's webhook deliveries dialog (bot-ui `WebhookDeliveriesDialog`, copied
 * whole), loaded through the launcher (T3's deliveries log of the routine, read with its own
 * session) and in our words: an event routine's received events, what the Bot got, the event.
 */
import { DELIVERY_OUTCOME_WORDS, EVENT_APP_NAMES, type EventDelivery, type EventDeliverySummary, type EventTriggerView } from "@open-bots/bot-kit/events";
import { relativeAt, routineTitle } from "@open-bots/bot-kit/routines";
import { WebhookDeliveriesDialog, type WebhookDeliveriesCopy } from "@open-bots/bot-ui/components/WebhookDeliveriesDialog";
import { useCallback, useEffect, useState } from "react";

import { eventDeliveries, eventDelivery } from "../../lib/events";
import { browserZone } from "./ui";

/** The event the worker posted, as its lines (the body's `event`), else the body as it came. */
function eventOf(body: string): string {
  try {
    const parsed = JSON.parse(body) as { event?: unknown };
    return typeof parsed.event === "string" ? parsed.event : body;
  } catch {
    return body;
  }
}

export function EventsReceived(props: { readonly slug: string; readonly routineId: string; readonly title: string; readonly trigger: EventTriggerView; readonly onClose: () => void }) {
  const { slug, routineId } = props;
  const [deliveries, setDeliveries] = useState<ReadonlyArray<EventDeliverySummary> | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selected, setSelected] = useState<EventDelivery | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const refresh = useCallback(async () => {
    setPending(true);
    const result = await eventDeliveries(slug, routineId);
    setPending(false);
    if (result.ok) {
      setDeliveries(result.value);
      setError(null);
    } else setError(result.error);
  }, [slug, routineId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    setSelected(null);
    if (selectedId === null) return;
    let live = true;
    void eventDelivery(slug, routineId, selectedId).then((result) => {
      if (!live) return;
      if (result.ok) {
        setSelected({ ...result.value, body: eventOf(result.value.body) });
        setError(null);
      } else setError(result.error);
    });
    return () => {
      live = false;
    };
  }, [slug, routineId, selectedId]);

  const app = EVENT_APP_NAMES[props.trigger.filter.app];
  const copy: WebhookDeliveriesCopy = {
    title: `Events received · ${routineTitle(props.title)}`,
    description: `What ${app} sent this routine lately.`,
    loadingOne: "Loading…",
    loadingAll: "Loading…",
    none: `Nothing yet. ${props.trigger.line}, it runs.`,
    signatureVerified: "Came from OpenBots",
    prompt: "What the Bot got",
    noRun: "It didn't run for this one.",
    emptyPlaceholders: (fields) => `Missing: ${fields.join(", ")}`,
    headers: "Headers",
    query: "Query",
    body: (truncated) => (truncated ? "The event (cut short)" : "The event"),
    emptyBody: "(empty)",
    back: "Back",
    refresh: "Refresh",
    done: "Done",
    outcomes: DELIVERY_OUTCOME_WORDS,
  };
  const nowMs = Date.now();
  return (
    <WebhookDeliveriesDialog
      copy={copy}
      data-testid="events-received"
      deliveries={deliveries}
      error={error}
      onClose={props.onClose}
      onRefresh={() => void refresh()}
      onSelect={setSelectedId}
      pending={pending}
      rowLabel={(delivery) => props.trigger.posted.find((post) => post.deliveryId === delivery.id)?.title ?? app}
      relative={(iso) => relativeAt(iso, { nowMs, timeZone: browserZone() })}
      selected={selected}
      selectedId={selectedId}
      showHeaders={false}
    />
  );
}

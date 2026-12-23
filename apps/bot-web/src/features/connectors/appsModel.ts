/**
 * The Connect apps grid's data (apps-v2 Appendix A): the catalog feed, the apps added, the one-tap
 * vendor apps, as bot-kit's cards; and what a card's Connect does when its app isn't added yet
 * (apps set up if they aren't, the app added, then its sign-in).
 */
import { buildAppCards, MCP_PRESETS, type AppCard } from "@open-bots/bot-kit/connectors";
import type { CatalogApp, ExecutorStatus } from "@open-bots/bot-kit/control";
import { useMemo } from "react";

import { addCatalogApp, addCustomApp, appsOnNow, readConnectorCatalog, useAvailableApps, useConnectorCatalog, type ActionResult } from "../../lib/connectors";

/**
 * The grid's cards, null until both lists have answered (or failed): the feed of apps to add and
 * the apps added. With one of them alone the grid would be drawn short, or with Connect on an app
 * that is connected, and drawn again a moment later under a person's pointer.
 */
export function useAppCards(status: ExecutorStatus | null): { readonly cards: ReadonlyArray<AppCard> | null; readonly error: string | null; readonly apps: ReadonlyArray<CatalogApp> } {
  const on = status?.configured === true && status.reachable;
  const available = useAvailableApps(on);
  const catalog = useConnectorCatalog();
  const entries = "value" in available ? (available.value?.entries ?? null) : null;
  const apps = useMemo(() => (on && "value" in catalog ? (catalog.value?.apps ?? []) : []), [on, catalog]);
  const cards = useMemo(() => {
    if (!on) return buildAppCards({ entries: [], apps: [], presets: MCP_PRESETS });
    if (available.status === "loading" || catalog.status === "loading") return null;
    if (entries === null && catalog.status !== "ready") return null;
    return buildAppCards({ entries: entries ?? [], apps, presets: MCP_PRESETS });
  }, [on, entries, apps, available.status, catalog.status]);
  const error = available.status === "error" && on ? available.error : catalog.status === "error" && on ? catalog.error : null;
  return { cards, error, apps };
}

/**
 * Adds a card's app (apps set up first if needed: one tap). The app as the catalog lists it once
 * added, or why not. `setUp`: apps had to be set up first, so no click is left to open a window with.
 */
export async function addCardApp(card: AppCard): Promise<ActionResult<{ readonly app: CatalogApp | null; readonly setUp: boolean }>> {
  const before = await appsOnNow();
  if (!before.ok) return before;
  if (card.app !== null) return { ok: true, value: { app: card.app, setUp: before.value } };
  const added = card.preset !== null ? await addCustomApp(card.preset.name, card.preset.url) : card.entry !== null ? await addCatalogApp(card.entry.id) : null;
  if (added === null) return { ok: false, error: "Nothing to add.", status: 0 };
  if (!added.ok) return added;
  const listed = await readConnectorCatalog();
  const app = listed?.apps.find((candidate) => candidate.id === added.value.app.id) ?? null;
  return { ok: true, value: { app, setUp: before.value } };
}


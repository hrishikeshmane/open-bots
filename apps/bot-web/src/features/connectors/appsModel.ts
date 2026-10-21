/**
 * The Connect apps grid's data (apps-v2 Appendix A): the catalog feed, the apps added, the one-tap
 * vendor apps, as bot-kit's cards; and what a card's Connect does when its app isn't added yet
 * (apps set up if they aren't, the app added, then its sign-in).
 */
import { buildAppCards, MCP_PRESETS, type AppCard } from "@open-bots/bot-kit/connectors";
import type { CatalogApp, ExecutorStatus } from "@open-bots/bot-kit/control";
import { useMemo } from "react";

import { addCatalogApp, addCustomApp, appsOnNow, readConnectorCatalog, useAvailableApps, useConnectorCatalog, type ActionResult } from "../../lib/connectors";

/** One-line descriptions of the one-tap vendor apps (their own servers, signing in with no key to make). */
export const PRESETS = MCP_PRESETS.map((preset) => ({ ...preset, line: preset.id === "notion" ? "Pages and databases" : preset.id === "linear" ? "Issues and projects" : "Jira and Confluence" }));

export function useAppCards(status: ExecutorStatus | null): { readonly cards: ReadonlyArray<AppCard> | null; readonly error: string | null; readonly apps: ReadonlyArray<CatalogApp> } {
  const on = status?.configured === true && status.reachable;
  const available = useAvailableApps(on);
  const catalog = useConnectorCatalog();
  const entries = "value" in available ? (available.value?.entries ?? null) : null;
  const apps = useMemo(() => (on && "value" in catalog ? (catalog.value?.apps ?? []) : []), [on, catalog]);
  const cards = useMemo(() => {
    if (!on) return buildAppCards({ entries: [], apps: [], presets: PRESETS });
    if (entries === null && catalog.status !== "ready") return null;
    return buildAppCards({ entries: entries ?? [], apps, presets: PRESETS });
  }, [on, entries, apps, catalog.status]);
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


import { Suspense, type ComponentProps } from "react";

import type { DetailsSectionProps } from "../../app/registry/types";
import { chunk } from "../chat/chunk";
import { DetailsLoading } from "./useSelectedBot";

/**
 * The Bot panel's code (./BotPanel with its sub-pages, editors and mounts) is a chunk of its own:
 * the panel is closed until a person opens it (app/shell/panel), so a chat's first load neither
 * fetches nor runs it. A Bot's chat asks for it at the first idle moment after its rows are in
 * (`preloadBotPanelWhenIdle`, from features/chat/ChatHeader), ./panelOpener a while after the shell
 * first draws on any other page, and the chat header's panel pill as soon as a pointer rests on it,
 * is pressed or takes the focus; a panel opened before the chunk is in shows its loading lines for
 * the fetch, and after it draws in the tap's own commit (`chunk`).
 */
const panel = chunk(() => import("./BotPanel"));
const Section = panel.page((module) => module.BotPanelSection);
const Share = panel.page((module) => module.PanelShare);

/** Fetches the panel's chunk (once; a failed fetch is asked again next time). */
export function preloadBotPanel(): void {
  panel.load().catch(() => undefined);
}

/**
 * The longest a fetch asked for at idle waits for an idle moment: a page that keeps the main thread
 * busy (a reply streaming in on a slow computer) still gets the panel's code a moment later.
 */
export const PANEL_IDLE_TIMEOUT_MS = 2000;
/** A browser with no idle callbacks (Safari) waits this long instead. */
export const PANEL_IDLE_FALLBACK_MS = 200;
let preloadAsked = false;

/**
 * Fetches the panel's chunk at the page's next idle moment, never in the caller's own task: the chat
 * that asks has just drawn its rows, and the fetch must not compete with them. Asked once per page
 * load (the first caller's idle moment wins); `preloadBotPanel` still fetches at once.
 */
export function preloadBotPanelWhenIdle(): void {
  if (preloadAsked) return;
  preloadAsked = true;
  if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(() => preloadBotPanel(), { timeout: PANEL_IDLE_TIMEOUT_MS });
  else window.setTimeout(preloadBotPanel, PANEL_IDLE_FALLBACK_MS);
}

/** The panel's section (./BotPanel `BotPanelSection`), with its loading lines while the chunk comes. */
export function BotPanelSlot(props: DetailsSectionProps) {
  return (
    <Suspense fallback={<DetailsLoading state={{ status: "loading" }} />}>
      <Section {...props} />
    </Suspense>
  );
}

/** The panel's Share in the shell's header row (./mounts `PanelShare`): nothing until the chunk is in. */
export function PanelShareSlot(props: ComponentProps<typeof Share>) {
  return (
    <Suspense fallback={null}>
      <Share {...props} />
    </Suspense>
  );
}

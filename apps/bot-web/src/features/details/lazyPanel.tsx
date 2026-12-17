import { Suspense, useSyncExternalStore, type ComponentProps } from "react";

import type { DetailsSectionProps } from "../../app/registry/types";
import { layoutModeForWidth } from "../../app/shell/layout";
import { PANEL_OPEN_KEY, storedPanelOpen } from "../../app/shell/panel";
import { chunk } from "../chat/chunk";
import { DetailsLoading } from "./useSelectedBot";

/**
 * The Bot panel's code (./BotPanel with its sub-pages, editors and mounts) is a chunk of its own:
 * the panel is closed until a person opens it (app/shell/panel), so a chat's first load neither
 * fetches nor runs it. A Bot's chat asks for it at the first idle moment after its rows are in
 * (`preloadBotPanelWhenIdle`, from features/chat/ChatHeader), ./panelOpener a while after the shell
 * first draws on any other page, and the chat header's panel pill as soon as a pointer rests on it,
 * is pressed or takes the focus; a panel opened before the chunk is in shows its loading lines for
 * the fetch, and after it draws in the tap's own commit (`chunk`). A page that opens with the panel
 * already open fetches it together with the chat's code (`withOpenPanel`).
 */
const panel = chunk(() => import("./BotPanel"));
const Section = panel.page((module) => module.BotPanelSection);
const Share = panel.page((module) => module.PanelShare);

/** Fetches the panel's chunk (once; a failed fetch is asked again next time). */
export function preloadBotPanel(): void {
  panel.load().catch(() => undefined);
}

/** Whether a page drawn now shows the panel from its first frame: a desktop window, the column left open (app/shell/panel). */
function panelShowsAtLoad(): boolean {
  let stored: string | null;
  try {
    stored = window.localStorage.getItem(PANEL_OPEN_KEY);
  } catch {
    return false; // storage unavailable: the panel starts closed
  }
  return storedPanelOpen(stored) && layoutModeForWidth(window.innerWidth) === "desktop";
}

/**
 * A Bot's route chunk (`load`, the one the router waits for before the route first draws), and with
 * it the panel's when the panel will show open: the panel is then in the shell's first commit, an
 * ordinary component. Fetched after, it would be drawn by React's Suspense retry, which every update
 * of the chat loading beside it puts off, so the loading lines stayed until the chat's first full
 * draw (0.6 s, and 3.2 s on a slow computer). A failed panel fetch never holds the chat: the panel
 * then fetches it itself, behind its loading lines.
 */
export function withOpenPanel<T>(load: () => Promise<T>): () => Promise<T> {
  return () => {
    if (!panelShowsAtLoad()) return load();
    openedWithChat = true;
    return Promise.all([load(), panel.load().catch(() => undefined)]).then(([page]) => page);
  };
}
/** The panel showed with a Bot's chat as it loaded (`withOpenPanel`): its contents wait for that chat. */
let openedWithChat = false;

/**
 * The longest a fetch asked for at idle waits for an idle moment: a page that keeps the main thread
 * busy (a reply streaming in on a slow computer) still gets the panel's code a moment later.
 */
export const PANEL_IDLE_TIMEOUT_MS = 2000;
/** A browser with no idle callbacks (Safari) waits this long instead. */
export const PANEL_IDLE_FALLBACK_MS = 200;
let preloadAsked = false;
let preloadDone = false;
/** What else waits for that moment (`afterChatPreload`, `usePanelContentsWait`). */
const waiting = new Set<() => void>();
const watchers = new Set<() => void>();

/**
 * Fetches the panel's chunk at the page's next idle moment, never in the caller's own task: the chat
 * that asks has just drawn its rows, and the fetch must not compete with them. Asked once per page
 * load (the first caller's idle moment wins); `preloadBotPanel` still fetches at once. What waits
 * for the same moment (`afterChatPreload`) runs with it.
 */
export function preloadBotPanelWhenIdle(): void {
  if (preloadAsked) return;
  preloadAsked = true;
  const run = () => {
    preloadDone = true;
    preloadBotPanel();
    for (const task of waiting) task();
    waiting.clear();
    for (const watcher of watchers) watcher();
  };
  if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(run, { timeout: PANEL_IDLE_TIMEOUT_MS });
  else window.setTimeout(run, PANEL_IDLE_FALLBACK_MS);
}

/**
 * Runs `task` at the moment the panel's code is fetched (`preloadBotPanelWhenIdle`: the first idle
 * moment once a Bot's chat is in, else ./panelOpener's fallback on a page that is not a chat), or at
 * once when that moment has passed: code fetched for later (Settings) never competes with the
 * chat's first load. Returns a cancel.
 */
export function afterChatPreload(task: () => void): () => void {
  if (preloadDone) {
    task();
    return () => undefined;
  }
  waiting.add(task);
  return () => void waiting.delete(task);
}

const watchMoment = (watcher: () => void) => {
  watchers.add(watcher);
  return () => void watchers.delete(watcher);
};
/**
 * Whether the panel's tab contents wait (./BotPanel: its face, name and tabs draw at once): only on a
 * page that opened with the panel beside a loading chat, until the moment the chat is in
 * (`preloadBotPanelWhenIdle`). Mounted with the chat, they made it take typing about 100 to 200 ms
 * later; any other time the panel opens they draw with it.
 */
export function usePanelContentsWait(): boolean {
  return useSyncExternalStore(watchMoment, () => openedWithChat && !preloadDone, () => false);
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

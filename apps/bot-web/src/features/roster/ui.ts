/**
 * The roster's overlay state, set from anywhere (commands run outside React) and rendered by the
 * roster overlay: the shortcut sheet, the Stop all confirmation, the new-section prompt; and the
 * short status notices (toasts).
 */
import type { RosterRow } from "@open-bots/bot-kit/roster";
import { closeToast, showToast, toastLane, toastShown, type ToastAction } from "@open-bots/bot-ui/components/toast";
import { useSyncExternalStore } from "react";

interface Store<T> {
  readonly get: () => T;
  readonly set: (next: T) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

function store<T>(initial: T): Store<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next) => {
      value = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function use<T>(s: Store<T>): T {
  return useSyncExternalStore(s.subscribe, s.get, s.get);
}

export const shortcutSheet = store(false);
export const useShortcutSheet = () => use(shortcutSheet);

/**
 * The Bots (slugs) that were running when Stop all asked for confirmation. The dialog shows which
 * of them still run, and Stop decides again from the live roster (actions.stopBots).
 */
export const stopAllPrompt = store<ReadonlyArray<string> | null>(null);
export const useStopAllPrompt = () => use(stopAllPrompt);

/** A one-line prompt for a Bot: a new section to move it to, or its tag (the chip by its name). */
export interface TextPrompt {
  readonly kind: "section" | "tag";
  readonly bot: Pick<RosterRow, "slug" | "name">;
  readonly initial: string;
}
export const textPrompt = store<TextPrompt | null>(null);
export const useTextPrompt = () => use(textPrompt);
export const promptNewSection = (bot: Pick<RosterRow, "slug" | "name">) => textPrompt.set({ kind: "section", bot: { slug: bot.slug, name: bot.name }, initial: "" });
export const promptTag = (bot: Pick<RosterRow, "slug" | "name" | "label">) => textPrompt.set({ kind: "tag", bot: { slug: bot.slug, name: bot.name }, initial: bot.label ?? "" });

/** An action on a toast (the hide toast's Undo). */
export type NoticeAction = ToastAction;

/**
 * How far above the bottom edge a chat's composer starts (0 when none is on screen), for the
 * toast viewport when no screen set a toast lane (the chat sets one: bot-ui `setToastLane`).
 * Measured when a toast shows; the composer only moves when it grows a line.
 */
function composerGap(): number {
  if (toastLane() !== null) return 0;
  const composer = document.querySelector('[data-testid="composer"]');
  if (composer === null) return 0;
  // 12px of air above the composer, less the viewport's own 16px.
  return Math.max(0, Math.round(window.innerHeight - composer.getBoundingClientRect().top - 4));
}

/**
 * A one-line toast at the bottom of the window, above the chat's composer (bot-ui `Toaster`, a
 * Base UI toast: announced politely, errors assertively), gone after a few seconds.
 */
export function notify(text: string, tone: "info" | "error" = "info", action?: NoticeAction, description?: string): void {
  placeToasts();
  if (!followingResizes) {
    // A window resized (or a tablet turned) while a toast shows: it moves with the pane, not off screen.
    followingResizes = true;
    window.addEventListener("resize", () => {
      if (toastShown()) placeToasts();
    });
  }
  showToast(text, tone, action, description);
}

let followingResizes = false;

function placeToasts(): void {
  const root = document.documentElement.style;
  root.setProperty("--toast-composer-gap", `${composerGap()}px`);
  // Centred over the main pane (the chat), not the window: on a tablet the window's centre is
  // over the sidebar's footer. The whole window when there is no main pane (the phone home).
  const pane = document.querySelector('[data-testid="main-pane"]')?.getBoundingClientRect();
  const area = pane && pane.width > 0 ? pane : null;
  root.setProperty("--toast-area-left", `${area ? Math.round(area.left) : 0}px`);
  root.setProperty("--toast-area-width", area ? `${Math.round(area.width)}px` : "100%");
}

export function dismissNotice(): void {
  closeToast();
}

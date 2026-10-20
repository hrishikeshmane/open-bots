/**
 * The roster's overlay state, set from anywhere (commands run outside React) and rendered by the
 * roster overlay: the shortcut sheet, the Stop all confirmation, the new-section prompt. Toasts
 * are `~/lib/toast`.
 */
import type { RosterRow } from "@open-bots/bot-kit/roster";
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

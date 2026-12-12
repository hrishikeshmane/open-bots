/**
 * bot-web's local preferences (@open-bots/bot-kit/prefs over localStorage,
 * key `openbots.prefs.v1`): default model for new Bots, the accent, spelling,
 * chat width, motion, first-run state. One store per app; other tabs' writes arrive
 * through the `storage` event.
 *
 *   const prefs = usePrefs();                        // re-renders on change
 *   writePrefs({ defaultModel: { instanceId, model } });
 *   readPrefs().defaultModel                         // outside React (e.g. F2's create flow)
 */
import { makePrefsStore, PREFS_KEY, type Prefs, type PrefsPatch } from "@open-bots/bot-kit/prefs";
import { memoryStorage } from "@open-bots/t3-adapter";
import { useSyncExternalStore } from "react";

export type { Prefs, PrefsPatch } from "@open-bots/bot-kit/prefs";

function browserStorage() {
  try {
    return typeof window === "undefined" ? memoryStorage() : window.localStorage;
  } catch {
    // Site data blocked: this tab's prefs live in memory (the page still draws, in the defaults).
    return memoryStorage();
  }
}

const store = makePrefsStore(browserStorage());

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === null || event.key === PREFS_KEY) store.refresh();
  });
  // Settings › General › Appearance, on <html> (index.html's pre-paint script sets the same two
  // attributes before the first frame): Check spelling (every text field without its own setting
  // follows it), Chat width (bot-ui theme.css `data-chat-width`; Medium sets nothing) and Motion
  // (`data-motion`, read by theme.css's motion-reduce variant and bot-ui lib/reducedMotion).
  const applyAppearance = () => {
    const prefs = store.get();
    const root = document.documentElement;
    root.spellcheck = prefs.spellcheck;
    if (prefs.chatWidth === "medium") delete root.dataset.chatWidth;
    else root.dataset.chatWidth = prefs.chatWidth;
    if (prefs.motion === "reduced") root.dataset.motion = "reduced";
    else delete root.dataset.motion;
  };
  applyAppearance();
  store.subscribe(applyAppearance);
}

export function readPrefs(): Prefs {
  return store.get();
}

export function writePrefs(patch: PrefsPatch): Prefs {
  return store.set(patch);
}

export function usePrefs(): Prefs {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

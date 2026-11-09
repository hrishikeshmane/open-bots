/**
 * bot-web's local preferences (@open-bots/bot-kit/prefs over localStorage,
 * key `openbots.prefs.v1`): default model for new Bots, the accent, spelling,
 * first-run state. One store per app; other tabs' writes arrive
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

const store = makePrefsStore(typeof window === "undefined" ? memoryStorage() : window.localStorage);

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === null || event.key === PREFS_KEY) store.refresh();
  });
  // Settings › Appearance › Check spelling, on <html>: every text field without its own setting follows it.
  const applySpellcheck = () => {
    document.documentElement.spellcheck = store.get().spellcheck;
  };
  applySpellcheck();
  store.subscribe(applySpellcheck);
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

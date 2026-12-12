/**
 * Your reactions, kept in this browser (bot-kit `REACTIONS_KEY`): an acknowledgement for you, never
 * sent to the model or the server. Other tabs follow through the `storage` event.
 */
import { decodeReactions, REACTIONS_KEY, toggleReaction, type Reaction, type ReactionsDoc } from "@open-bots/bot-kit/chat";
import { useSyncExternalStore } from "react";

let doc: ReactionsDoc | null = null;
const listeners = new Set<() => void>();
/** Reactions you just made on this page: their pill pops in once (a reload or a scroll shows it still). */
const fresh = new Set<string>();

function read(): ReactionsDoc {
  if (doc === null) {
    try {
      doc = decodeReactions(window.localStorage.getItem(REACTIONS_KEY));
    } catch {
      doc = decodeReactions(null);
    }
  }
  return doc;
}

function notify() {
  for (const listener of listeners) listener();
}

let watching = false;

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!watching) {
    watching = true;
    window.addEventListener("storage", (event) => {
      if (event.key !== REACTIONS_KEY) return;
      doc = null;
      notify();
    });
  }
  return () => {
    listeners.delete(listener);
  };
}

/** Your reaction to one message (its `reactionKey`), or null. */
export function useReaction(key: string): Reaction | null {
  return useSyncExternalStore(
    subscribe,
    () => read().reactions[key]?.emoji ?? null,
    () => null,
  );
}

/** Every reaction of yours by its `reactionKey` (the feed leaves room under a joined bubble that has one). */
export function useReactions(): ReactionsDoc["reactions"] {
  return useSyncExternalStore(
    subscribe,
    () => read().reactions,
    () => NO_REACTIONS,
  );
}
const NO_REACTIONS: ReactionsDoc["reactions"] = {};

/** Reacts (the same emoji again takes it back). */
export function toggleMessageReaction(key: string, emoji: Reaction): void {
  doc = toggleReaction(read(), key, emoji, Date.now());
  if (doc.reactions[key]) fresh.add(key);
  else fresh.delete(key);
  try {
    window.localStorage.setItem(REACTIONS_KEY, JSON.stringify(doc));
  } catch {
    // Storage full or blocked: the reaction still shows until the page reloads.
  }
  notify();
}

/** True once for a reaction you just made (its pill animates in); false for one that was already there. */
export function takeFreshReaction(key: string): boolean {
  return fresh.delete(key);
}

/**
 * Suggested's "Hide", per Bot and kept in this browser (localStorage `openbots:suggested-hidden`,
 * the slugs whose Suggested card was hidden).
 */
import { useSyncExternalStore } from "react";

const KEY = "openbots:suggested-hidden";
const listeners = new Set<() => void>();
let hidden: ReadonlySet<string> | null = null;

function read(): ReadonlySet<string> {
  if (hidden !== null) return hidden;
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? "[]");
    hidden = new Set(Array.isArray(parsed) ? parsed.filter((slug): slug is string => typeof slug === "string") : []);
  } catch {
    hidden = new Set();
  }
  return hidden;
}

export function hideSuggestions(slug: string): void {
  const next = new Set(read()).add(slug);
  hidden = next;
  try {
    window.localStorage.setItem(KEY, JSON.stringify([...next]));
  } catch {
    // Private mode: hidden for this page load only.
  }
  for (const listener of listeners) listener();
}

export function useSuggestionsHidden(slug: string): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => read().has(slug),
    () => false,
  );
}

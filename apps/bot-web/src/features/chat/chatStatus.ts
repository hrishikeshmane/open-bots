/**
 * The chat header's status, as a word in a fixed slot (T3's P3, docs/design/simplify-v04.md change
 * 2): "Needs you" while a card waits, "Working" while a run goes, and nothing at rest: no "Idle"
 * (T3 shows nothing either), no "Offline" (the reconnect banner says that).
 */
export interface ChatStatus {
  readonly word: "Needs you" | "Working";
  readonly tone: "needs" | "working";
}

export function chatStatus(input: { readonly offline: boolean; readonly pendingCards: number; readonly running: boolean }): ChatStatus | null {
  if (input.offline) return null;
  if (input.pendingCards > 0) return { word: "Needs you", tone: "needs" };
  if (input.running) return { word: "Working", tone: "working" };
  return null;
}

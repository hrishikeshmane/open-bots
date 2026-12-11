import type { BotFeedRow } from "@open-bots/bot-kit/chat";

/**
 * Vertical rhythm of the feed (shell design §3): turns sit 16px apart, and a run's time stamp
 * 12px under what came before it (16px under it to the next turn); inside one Bot turn its bubbles
 * stack 4px apart, the fold leads its body by 8px, cards follow text by 8px, lines by 8px. Your
 * messages in a row stack 4px apart, as a turn's replies do (Grok's runs).
 * Returns a Tailwind margin-top class for `row` after `previous`.
 */
export function rowSpacing(row: BotFeedRow, previous: BotFeedRow | null): string {
  if (previous === null) return "";
  if (row.kind === "caption") return "mt-3";
  if (row.kind === "user" && previous.kind === "user") return "mt-1";
  if (!("continues" in row) || !row.continues) return "mt-4";
  if (previous.kind === "worked") return row.kind === "steps" ? "mt-0" : "mt-0 max-md:mt-1";
  switch (row.kind) {
    case "draft":
    case "approval":
    case "question":
    case "secret":
    case "error":
    case "plan":
    case "artifact":
      return "mt-2";
    case "steps":
      return "mt-2";
    case "outcome":
      return previous.kind === "outcome" ? "mt-1.5" : "mt-2.5";
    case "assistant":
      return previous.kind === "assistant" ? "mt-1" : previous.kind === "outcome" || previous.kind === "steps" ? "mt-2.5" : "mt-3";
    case "first-run":
      // OpenBot's first-run lines stack as a turn's replies; its card, and the bubble after it, stand a little apart.
      if (previous.kind !== "first-run") return "mt-3";
      return row.bubble.id === "jobs" || row.bubble.id === "imported" ? "mt-2.5" : "mt-1";
    default:
      return "mt-3";
  }
}

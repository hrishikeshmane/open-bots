import type { BotFeedRow } from "@open-bots/bot-kit/chat";

/**
 * Vertical rhythm of the feed (docs/hld/mockup.html): blocks sit 20px apart (16px on phones);
 * inside one Bot turn the fold leads its body by 8px, cards follow text by 12px, lines by 8px.
 * Returns a Tailwind margin-top class for `row` after `previous`.
 */
export function rowSpacing(row: BotFeedRow, previous: BotFeedRow | null): string {
  if (previous === null) return "";
  if (!("continues" in row) || !row.continues) return "mt-5 max-md:mt-4";
  if (previous.kind === "worked") return row.kind === "steps" ? "mt-0" : "mt-0 max-md:mt-1";
  switch (row.kind) {
    case "draft":
    case "approval":
    case "question":
    case "secret":
    case "error":
    case "plan":
    case "artifact":
      return "mt-3";
    case "steps":
      return "mt-2";
    case "outcome":
      return previous.kind === "outcome" ? "mt-1.5" : "mt-2.5";
    case "assistant":
      return previous.kind === "assistant" ? "mt-3" : previous.kind === "outcome" || previous.kind === "steps" ? "mt-2.5" : "mt-3";
    default:
      return "mt-3";
  }
}

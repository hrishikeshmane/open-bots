/**
 * Needs-you pings in a channel (docs/hld/channels.md §3.5): a third notify sink beside ntfy and
 * Web Push, never a replacement. A card raised in a channel run always pings the channel with a
 * deep link ("…needs you. Open the app to answer."); other notifications only with "Also send my
 * notifications here". Privacy per surface, like ntfy's: `title-only` (the default: who needs you,
 * nothing of what), `summary` (what kind of thing it asks), `full` (the same for a card: a card's
 * own words never leave the app).
 * A card that stopped waiting gets one short line where its ping went (`cardClosedLine`; the
 * gateways edit nothing, so it is a new line, never an edit), and never a second ping.
 * Pure.
 */
import { closedPhrase, type RequestClosed } from "../notify/closed.ts";

export type ChannelPrivacy = "title-only" | "summary" | "full";
export const CHANNEL_PRIVACY: ReadonlyArray<ChannelPrivacy> = ["title-only", "summary", "full"];

/**
 * A card raised in a channel run, as the ping words it. `summary`: what it asks in a few words
 * (notify's `needsYouDetail`: "Wants to run a command"). Never the card's own content (a command
 * line, a patch, a recipient): `full` says what `summary` says, as the notify sink does for cards.
 */
export function cardPing(input: { readonly botName: string; readonly privacy: ChannelPrivacy; readonly summary: string | null; readonly link: string | null }): string {
  const head = `${input.botName} needs you. Open the app to answer${input.link ? `: ${input.link}` : "."}`;
  if (input.privacy === "title-only" || !input.summary?.trim()) return head;
  return `${head}\n${input.summary.trim().replace(/[.!]+$/u, "")}.`;
}

/** A notification the notifier composed (its ntfy shape: title, message, click), as one channel line. */
export function notificationLine(message: { readonly title: string | null; readonly message: string; readonly click: string | null }): string {
  const text = [message.title, message.message].filter((part): part is string => typeof part === "string" && part.trim() !== "").join("\n");
  return message.click ? `${text}\n${message.click}` : text;
}

/** A pinged card answered elsewhere, or gone stale: "Ana: answered by a rule you saved.", "Ana: answered.", "Ana: that request is no longer waiting." */
export function cardClosedLine(input: { readonly botName: string; readonly event: Pick<RequestClosed, "kind" | "answeredFrom"> }): string {
  return `${input.botName}: ${closedPhrase(input.event)}.`;
}

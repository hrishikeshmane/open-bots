/**
 * The Bot panel's Suggested card (docs/design/grok-visual-gap.md §7): the next steps a Bot is
 * missing, from what this install knows about it. A step shows only while it is known to be
 * undone: anything still loading (or unknowable here) suggests nothing, so a done step never
 * flashes in. Pure: the panel reads the facts, this decides.
 */
import type { ChannelSurface } from "@open-bots/bot-kit/control";

export type SuggestionId = "connect-apps" | "create-routine" | "add-to-slack" | "add-to-telegram";

export interface Readiness {
  /** Setting a Bot up happens on the computer: a phone's token is offered nothing. */
  readonly onComputer: boolean;
  /** Apps granted to the Bot; null while unknown (no launcher, still loading). */
  readonly apps: number | null;
  /** The Bot's routines; null while loading. */
  readonly routines: number | null;
  /**
   * The chat channels (Slack, Telegram); null while unknown or when the launcher has none.
   * `bound`: the Bot answers on one of them. `connected`: the surfaces set up on this install, in order.
   */
  readonly channels: { readonly bound: boolean; readonly connected: ReadonlyArray<ChannelSurface> } | null;
}

export interface Suggestion {
  readonly id: SuggestionId;
  readonly title: string;
}

/** Grok shows two: the card stays a nudge, never a checklist. */
export const MAX_SUGGESTIONS = 2;

const TITLES: Readonly<Record<SuggestionId, string>> = {
  "connect-apps": "Connect apps",
  "create-routine": "Create a routine",
  "add-to-slack": "Add to Slack",
  "add-to-telegram": "Add to Telegram",
};

/** In the order they help: apps give it reach, a routine gives it a job, a channel meets you elsewhere. */
export function suggestedSteps(readiness: Readiness): ReadonlyArray<Suggestion> {
  if (!readiness.onComputer) return [];
  const ids: Array<SuggestionId> = [];
  if (readiness.apps === 0) ids.push("connect-apps");
  if (readiness.routines === 0) ids.push("create-routine");
  const channels = readiness.channels;
  // A surface already set up is the one to join; with none, Slack.
  if (channels !== null && !channels.bound) ids.push(channels.connected[0] === "telegram" ? "add-to-telegram" : "add-to-slack");
  return ids.slice(0, MAX_SUGGESTIONS).map((id) => ({ id, title: TITLES[id] }));
}

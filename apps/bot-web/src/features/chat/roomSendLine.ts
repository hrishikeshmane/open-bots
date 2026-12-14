/**
 * The quiet line under a group chat's composer (research 25 §6.5): who a message wakes and what
 * today's spend comes to with it, before you send. Who comes from bot-kit's `roomWakes` (the room
 * host's own rule) and the numbers from the room's budget as the host reports it (`spent`, `limit`,
 * and `perTurn`, the host's `wakeEstimate`): nothing here counts tokens itself.
 */
import { roomWakes, scanMentions } from "@open-bots/bot-kit/rooms";
import { splitQuote } from "@open-bots/bot-kit/chat";

import { shortTokens, type RoomView } from "../../lib/rooms";

type LineRoom = Pick<RoomView, "members" | "budget">;

const listed = (names: ReadonlyArray<string>) => (names.length <= 1 ? (names[0] ?? "the lead") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** "Goes to Writer and Editor · about 38k of 1M tokens today"; with nothing typed, who only. A name nobody answers to goes first. */
export function roomSendLine(room: LineRoom, text: string, options: { readonly replyTo?: string | null | undefined; readonly nameOf: (slug: string) => string }): string {
  const members = room.members.map((member) => ({ slug: member.slug, mentionName: member.mentionName, lead: member.role === "lead" }));
  const wakes = roomWakes(text, members, { replyTo: options.replyTo ?? null });
  // Nobody named answers: the lead, else the first member (the router's `leadOf`).
  const fallback = (room.members.find((member) => member.role === "lead") ?? room.members[0])?.slug;
  const slugs = wakes.mentions.length > 0 ? wakes.mentions : fallback === undefined ? [] : [fallback];
  const who = wakes.everyone ? `all ${slugs.length}` : listed(slugs.map(options.nameOf));
  // The name's own reason ("@Wrtier isn't in this group chat."), without the "answers instead" the line already says.
  const stray = wakes.unknown.length === 0 ? null : (scanMentions(splitQuote(text).text, members).unknown[0]?.reason.replace(/\.$/, "") ?? null);
  const goes = stray === null ? `Goes to ${who}` : `${stray} · Goes to ${who}`;
  if (text.trim() === "") return goes;
  const about = room.budget.spent + slugs.length * room.budget.perTurn;
  return `${goes} · about ${shortTokens(about)} of ${shortTokens(room.budget.limit)} tokens today`;
}

/** While a member works a message waits its turn: "Sends after Writer finishes · 20k of 1M tokens today". */
export function roomWaitLine(room: Pick<RoomView, "budget">, workingName: string): string {
  return `Sends after ${workingName} finishes · ${shortTokens(room.budget.spent)} of ${shortTokens(room.budget.limit)} tokens today`;
}

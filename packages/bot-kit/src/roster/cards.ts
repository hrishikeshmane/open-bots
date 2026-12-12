/**
 * The cards waiting on the owner in a Bot's chats (T3's shell: a chat's pending request): one
 * rule for the Tasks page's card rows (tasks `buildTasks`) and the sidebar's marks (`sideCards`
 * into the roster), so the page, its count, the badge and a Bot's row cannot disagree.
 *
 *   waitingCards(input)  every card, in the chats' order: its Bot, its chat, home or not, its room
 *   sideCards(cards)     per Bot, the oldest card outside its home chat and outside any group chat
 *
 * A helper's chat is the Bot's own work, not a place the owner goes: its cards are left out, as
 * the page leaves them out. A group chat's seat keeps its card on the group chat's own row.
 */
import type { AttentionInput, ThreadPendingPreview } from "@open-bots/t3-adapter/types";

import { epochOf } from "../chat/format.ts";

export type PendingCard = NonNullable<AttentionInput["pendingRuntimeRequest"]>;

/** A chat as T3's shell lists it (an adapter `ThreadSummary` fits). */
export interface CardChat {
  readonly id: string;
  readonly projectId: string;
  readonly helperOf?: string | null;
  readonly pendingRuntimeRequest: AttentionInput["pendingRuntimeRequest"];
}

export interface CardBot {
  readonly slug: string;
  readonly projectId: string | null;
  readonly homeThreadId: string | null;
}

export interface WaitingCard<C extends CardChat = CardChat> {
  readonly slug: string;
  readonly chat: C;
  readonly request: PendingCard;
  /** In the Bot's home chat. */
  readonly home: boolean;
  /** The group chat this chat is a seat of, or null. */
  readonly room: { readonly slug: string; readonly name: string } | null;
  /** Held out of sight for now (the caller's first-seen hold): neither listed nor counted. */
  readonly held: boolean;
}

export function waitingCards<C extends CardChat>(input: {
  readonly bots: ReadonlyArray<CardBot>;
  readonly chats: ReadonlyArray<C>;
  readonly roomOf?: ((threadId: string) => { readonly slug: string; readonly name: string } | null) | undefined;
  readonly heldCards?: ReadonlySet<string> | undefined;
}): ReadonlyArray<WaitingCard<C>> {
  const byProject = new Map<string, CardBot>();
  for (const bot of input.bots) if (bot.projectId !== null) byProject.set(bot.projectId, bot);
  const cards: Array<WaitingCard<C>> = [];
  for (const chat of input.chats) {
    const bot = byProject.get(chat.projectId);
    const request = chat.pendingRuntimeRequest;
    if (bot === undefined || chat.helperOf || request === null) continue;
    cards.push({ slug: bot.slug, chat, request, home: chat.id === bot.homeThreadId, room: input.roomOf?.(chat.id) ?? null, held: input.heldCards?.has(request.id) === true });
  }
  return cards;
}

/** A card a Bot's row shows although its home chat has none: where it waits, and what it is. */
export interface RosterSideCard {
  readonly threadId: string;
  readonly request: PendingCard;
  /** What it is about, read from that chat (`fetchPreview` with the request's id), when read. */
  readonly detail?: ThreadPendingPreview | null;
}

/**
 * Per Bot, the card its row stands for when its home chat has none: the oldest one waiting in
 * another of its chats (an unknown time last), never a group chat's (that row is the room's).
 */
export function sideCards(cards: ReadonlyArray<WaitingCard>): ReadonlyMap<string, RosterSideCard> {
  const oldest = new Map<string, WaitingCard>();
  const at = (card: WaitingCard) => epochOf(card.request.createdAt) ?? Number.POSITIVE_INFINITY;
  for (const card of cards) {
    if (card.home || card.room !== null || card.held) continue;
    const before = oldest.get(card.slug);
    if (before === undefined || at(card) < at(before)) oldest.set(card.slug, card);
  }
  return new Map([...oldest].map(([slug, card]) => [slug, { threadId: card.chat.id, request: card.request }] as const));
}

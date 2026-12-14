/**
 * The owner's @mentions in a room (handoffs-rooms.md R8). Only the owner's mentions route; the
 * router never reads a Bot's text for them. `@Name` resolves case-insensitively against the room's
 * mention names (and slugs); a name drawn like another (another script's letters, hidden
 * characters) never resolves and says why. `@everyone` (or `@all`, both reserved: no Bot can take
 * them) is every member, the lead last so it can sum up (research 25 §6.5). Pure.
 */
import { findHiddenChars } from "../bots/hidden.ts";
import { lookalikeProblem } from "../chat/destination.ts";
import { splitQuote } from "../chat/messageActions.ts";

export interface RoomMemberName {
  readonly slug: string;
  readonly mentionName: string;
  /** The lead answers last for `@everyone`. */
  readonly lead?: boolean | undefined;
}

export interface MentionScan {
  /** Resolved member slugs, in the order first mentioned, each once (`@everyone`: the roster, the lead last). */
  readonly mentions: ReadonlyArray<string>;
  /** Names that matched nobody, or were refused, with the reason the composer shows. */
  readonly unknown: ReadonlyArray<{ readonly name: string; readonly reason: string }>;
  /** `@everyone` or `@all` was written. */
  readonly everyone: boolean;
}

/** The words that mean every member of the room. */
export const EVERYONE_MENTIONS = ["everyone", "all"] as const;

/** Every member in roster order, the lead last. */
export const everyoneOrder = (members: ReadonlyArray<RoomMemberName>): ReadonlyArray<string> => [...members.filter((member) => member.lead !== true), ...members.filter((member) => member.lead === true)].map((member) => member.slug);

/** `@` at the start or after a character that can't be part of an address or a word, then a name of letters, digits, `_`, `-` and any hidden characters inside it. */
const MENTION = /(^|[^\p{L}\p{N}_@.\-])@([\p{L}\p{N}_\-\p{Cf}\p{Mn}]{1,40})/gu;
const ASCII_NAME = /^[A-Za-z][A-Za-z0-9_-]{1,23}$/u;
/** A name no member answers to (a Bot outside this room, or no Bot at all). */
const notHere = (name: string) => `@${name} isn't in this group chat.`;

export function scanMentions(text: string, members: ReadonlyArray<RoomMemberName>): MentionScan {
  const mentions: Array<string> = [];
  const unknown: Array<{ name: string; reason: string }> = [];
  let everyone = false;
  for (const match of text.matchAll(MENTION)) {
    const raw = match[2]!.replace(/[-_]+$/u, "");
    if (raw === "") continue;
    if (findHiddenChars(raw).length > 0 || !ASCII_NAME.test(raw)) {
      const lookalike = lookalikeProblem(raw);
      unknown.push({ name: raw, reason: lookalike !== null ? `@${lookalike}, so it wakes nobody.` : notHere(raw) });
      continue;
    }
    const folded = raw.toLowerCase();
    if ((EVERYONE_MENTIONS as ReadonlyArray<string>).includes(folded)) {
      everyone = true;
      continue;
    }
    const member = members.find((candidate) => candidate.mentionName.toLowerCase() === folded) ?? members.find((candidate) => candidate.slug === folded);
    if (member === undefined) {
      if (!unknown.some((entry) => entry.name.toLowerCase() === folded)) unknown.push({ name: raw, reason: notHere(raw) });
      continue;
    }
    if (!mentions.includes(member.slug)) mentions.push(member.slug);
  }
  return { mentions: everyone ? everyoneOrder(members) : mentions, unknown, everyone };
}

/**
 * Who an owner's message wakes (the room host's one rule): the mentions in what the owner wrote,
 * never in a quote at its top (a quoted Bot's `@Name` is the Bot's text, I11); `@everyone` wakes
 * every member; with no mention, a Reply wakes the Bot it quotes (`replyTo`, a member's slug), else
 * the lead (`mentions` empty: the router picks the lead). When every name written matched nobody,
 * each `unknown` reason also says who answers instead, so a mention never silently goes to someone
 * else (qa-2 c-04).
 */
export function roomWakes(text: string, members: ReadonlyArray<RoomMemberName>, options: { readonly replyTo?: string | null | undefined } = {}): MentionScan & { readonly replyTo: string | null } {
  const scan = scanMentions(splitQuote(text).text, members);
  const replyTo = options.replyTo != null && members.some((member) => member.slug === options.replyTo) ? options.replyTo : null;
  if (scan.mentions.length > 0) return { ...scan, replyTo: null };
  // Nobody named answers: the Reply's Bot, else the lead (the router's `leadOf`: the lead, else the first member).
  const instead = members.find((member) => member.slug === replyTo) ?? members.find((member) => member.lead === true) ?? members[0];
  const unknown = instead === undefined ? scan.unknown : scan.unknown.map((entry) => ({ ...entry, reason: `${entry.reason} @${instead.mentionName} answers instead.` }));
  return replyTo === null ? { ...scan, unknown, replyTo: null } : { ...scan, unknown, mentions: [replyTo], replyTo };
}

/** A mention name for a Bot from its display name: its words joined in CamelCase, ASCII letters and digits only, else from its slug. */
export function defaultMentionName(name: string, slug: string, taken: ReadonlyArray<string> = []): string {
  const fromName = name
    .normalize("NFKD")
    .replace(/[^\x20-\x7e]/gu, "")
    .split(/[^A-Za-z0-9]+/u)
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase() + word.slice(1))
    .join("");
  const fromSlug = slug
    .split("-")
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase() + word.slice(1))
    .join("");
  const base = [fromName, fromSlug, "Bot"].map((candidate) => candidate.replace(/^[^A-Za-z]+/u, "").slice(0, 22)).find((candidate) => ASCII_NAME.test(candidate)) ?? "Bot";
  const used = new Set(taken.map((entry) => entry.toLowerCase()));
  if (!used.has(base.toLowerCase()) && !["all", "here", "everyone", "channel", "owner", "system"].includes(base.toLowerCase())) return base;
  for (let n = 2; n < 100; n += 1) {
    const candidate = `${base.slice(0, 21)}${n}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
  return base;
}

/**
 * The owner's @mentions in a room (handoffs-rooms.md R8). Only the owner's mentions route; the
 * router never reads a Bot's text for them. `@Name` resolves case-insensitively against the room's
 * mention names (and slugs); a name drawn like another (another script's letters, hidden
 * characters) never resolves and says why. Pure.
 */
import { findHiddenChars } from "../bots/hidden.ts";
import { lookalikeProblem } from "../chat/destination.ts";

export interface RoomMemberName {
  readonly slug: string;
  readonly mentionName: string;
}

export interface MentionScan {
  /** Resolved member slugs, in the order first mentioned, each once. */
  readonly mentions: ReadonlyArray<string>;
  /** Names that matched nobody, or were refused, with the reason the composer shows. */
  readonly unknown: ReadonlyArray<{ readonly name: string; readonly reason: string }>;
}

/** `@` at the start or after a character that can't be part of an address or a word, then a name of letters, digits, `_`, `-` and any hidden characters inside it. */
const MENTION = /(^|[^\p{L}\p{N}_@.\-])@([\p{L}\p{N}_\-\p{Cf}\p{Mn}]{1,40})/gu;
const ASCII_NAME = /^[A-Za-z][A-Za-z0-9_-]{1,23}$/u;

export function scanMentions(text: string, members: ReadonlyArray<RoomMemberName>): MentionScan {
  const mentions: Array<string> = [];
  const unknown: Array<{ name: string; reason: string }> = [];
  for (const match of text.matchAll(MENTION)) {
    const raw = match[2]!.replace(/[-_]+$/u, "");
    if (raw === "") continue;
    if (findHiddenChars(raw).length > 0 || !ASCII_NAME.test(raw)) {
      const lookalike = lookalikeProblem(raw);
      unknown.push({ name: raw, reason: lookalike !== null ? `@${lookalike}, so it wakes nobody.` : `No one here is called @${raw}.` });
      continue;
    }
    const folded = raw.toLowerCase();
    const member = members.find((candidate) => candidate.mentionName.toLowerCase() === folded) ?? members.find((candidate) => candidate.slug === folded);
    if (member === undefined) {
      if (!unknown.some((entry) => entry.name.toLowerCase() === folded)) unknown.push({ name: raw, reason: `No one here is called @${raw}.` });
      continue;
    }
    if (!mentions.includes(member.slug)) mentions.push(member.slug);
  }
  return { mentions, unknown };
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

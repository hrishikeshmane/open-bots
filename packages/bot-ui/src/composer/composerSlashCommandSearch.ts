/**
 * The composer menu's items and its search: an adapted port of T3's
 * components/chat/composerSlashCommandSearch.ts (the ranking, its bases and tie-breaks) over
 * OpenBots' items. `/` lists the chat's actions (Start fresh, New routine…: the host's), and what the
 * model itself takes as a slash prompt (its commands and skills); `@` in a room lists its members.
 */
import { insertRankedSearchResult, normalizeSearchQuery, scoreQueryMatch } from "@open-bots/t3-adapter/shared/searchRanking";
import type { ReactNode } from "react";

export type ComposerMenuItem =
  /** Runs at once; the `/query` it was picked with leaves the field. */
  | { readonly id: string; readonly type: "action"; readonly label: string; readonly description: string; readonly keywords?: ReadonlyArray<string>; readonly icon?: ReactNode; readonly run: () => void }
  /** Written into the field as `/name `: a provider command (`/compact`) or a skill the model runs. */
  | { readonly id: string; readonly type: "prompt"; readonly kind: "command" | "skill"; readonly name: string; readonly label: string; readonly description: string; readonly icon?: ReactNode }
  /** A room member, written as `@mention `. */
  | { readonly id: string; readonly type: "mention"; readonly mention: string; readonly label: string; readonly description: string; readonly icon?: ReactNode };

export type ComposerTriggerKind = "slash" | "mention";

/** The `/` or `@` token the caret ends: what the menu searches and what a pick replaces. */
export interface ComposerTrigger {
  readonly kind: ComposerTriggerKind;
  readonly query: string;
  /** Where the token starts (its `/` or `@`). */
  readonly start: number;
  /** The caret. */
  readonly end: number;
}

/**
 * The trigger before the caret, or null. `/` only opens at the start of the message (T3 runs
 * provider commands only there; a path like `a/b` never opens it); `@` after a space or `(` too.
 * A space ends a `/` token (what follows a command is its words), except while what is typed is
 * the start of one of `phrases`, the chat's own actions named in more than one word ("/start
 * fresh" picks Start fresh, never goes to the Bot as a message).
 */
export function detectComposerTrigger(text: string, caret: number, options: { readonly mentions: boolean; readonly phrases?: ReadonlyArray<string> }): ComposerTrigger | null {
  const before = text.slice(0, caret);
  const spaced = /^\s*\/(\S[^/]{0,63})$/u.exec(before);
  const phrase = spaced !== null && (options.phrases ?? []).some((label) => label.toLowerCase().startsWith(spaced[1]!.toLowerCase())) ? spaced : null;
  const slash = /^\s*\/([^\s/]{0,64})$/u.exec(before) ?? phrase;
  if (slash) return { kind: "slash", query: slash[1] ?? "", start: caret - (slash[1]?.length ?? 0) - 1, end: caret };
  if (!options.mentions) return null;
  const mention = /(?:^|[\s(])@([A-Za-z0-9_-]{0,24})$/u.exec(before);
  if (mention) return { kind: "mention", query: mention[1] ?? "", start: caret - (mention[1]?.length ?? 0) - 1, end: caret };
  return null;
}

function scoreItem(item: ComposerMenuItem, rawQuery: string): number | null {
  // Names and descriptions can arrive decomposed (NFD accents); compose both sides (upstream #48611).
  const query = rawQuery.normalize("NFC");
  const primary = (item.type === "prompt" ? item.name : item.type === "mention" ? item.mention : item.label).normalize("NFC").toLowerCase();
  const scores = [
    scoreQueryMatch({ value: primary, query, exactBase: 0, prefixBase: 2, boundaryBase: 4, includesBase: 6, fuzzyBase: 100, boundaryMarkers: [" ", "-", "_", "/"] }),
    item.type === "prompt" || item.type === "mention" ? scoreQueryMatch({ value: item.label.normalize("NFC").toLowerCase(), query, exactBase: 1, prefixBase: 3, boundaryBase: 5, includesBase: 7 }) : null,
    scoreQueryMatch({ value: item.description.normalize("NFC").toLowerCase(), query, exactBase: 20, prefixBase: 22, boundaryBase: 24, includesBase: 26 }),
    ...(item.type === "action" ? (item.keywords ?? []).map((keyword) => scoreQueryMatch({ value: keyword.toLowerCase(), query, exactBase: 10, prefixBase: 12 })) : []),
  ].filter((score): score is number => score !== null);
  return scores.length === 0 ? null : Math.min(...scores);
}

const ORDER: Readonly<Record<ComposerMenuItem["type"], number>> = { action: 0, prompt: 1, mention: 0 };

/** The items that match `query`, best first (an empty query: all of them, as given). */
export function searchComposerMenuItems(items: ReadonlyArray<ComposerMenuItem>, query: string): ComposerMenuItem[] {
  const normalized = normalizeSearchQuery(query, { trimLeadingPattern: /^[/@]+/u });
  if (!normalized) return [...items];
  const ranked: Array<{ item: ComposerMenuItem; score: number; tieBreaker: string }> = [];
  for (const item of items) {
    const score = scoreItem(item, normalized);
    if (score === null) continue;
    insertRankedSearchResult(ranked, { item, score, tieBreaker: `${ORDER[item.type]}\u0000${item.label.toLowerCase()}` }, Number.POSITIVE_INFINITY);
  }
  return ranked.map((entry) => entry.item);
}

/** What a pick does to the field: the token replaced (an action clears it), and the caret after. */
export function applyComposerMenuItem(text: string, trigger: ComposerTrigger, item: ComposerMenuItem): { readonly text: string; readonly caret: number } {
  const insert = item.type === "prompt" ? `/${item.name} ` : item.type === "mention" ? `@${item.mention} ` : "";
  // A space already after the caret is kept, never doubled.
  const rest = text.slice(trigger.end);
  const replaced = insert !== "" && rest.startsWith(" ") ? insert.slice(0, -1) : insert;
  const next = `${text.slice(0, trigger.start)}${replaced}${rest}`;
  return { text: next, caret: trigger.start + replaced.length + (insert !== replaced ? 1 : 0) };
}

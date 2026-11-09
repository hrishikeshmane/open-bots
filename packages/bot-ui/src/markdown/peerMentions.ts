/**
 * The other Bots a group chat message names (grok-visual-gap §10): `@MentionName` or `@slug` in any
 * case, or the Bot's display name as written, each a whole word. Pure: the text comes back in
 * pieces, every character kept in order (PeerMarkdown draws all of it), the named pieces marked.
 */

/** A member a message may name. */
export interface PeerMention {
  readonly slug: string;
  /** The display name ("Account Manager"). */
  readonly name: string;
  /** The room's mention name ("AccountManager"). */
  readonly mentionName: string;
  readonly color?: string | null | undefined;
  readonly shape?: string | null | undefined;
}

export type MentionPiece = string | { readonly text: string; readonly mention: PeerMention };

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const EDGE_BEFORE = "(?<![\\p{L}\\p{N}_@.\\-])";
const EDGE_AFTER = "(?![\\p{L}\\p{N}_])";

export interface MentionMatcher {
  readonly split: (text: string) => ReadonlyArray<MentionPiece>;
}

/** A matcher for these members (build once per room, not per text run). */
export function mentionMatcher(mentions: ReadonlyArray<PeerMention>): MentionMatcher | null {
  const usable = mentions.filter((mention) => mention.name.trim() !== "" || mention.mentionName !== "");
  if (usable.length === 0) return null;
  const handles = new Map<string, PeerMention>();
  for (const mention of usable) {
    for (const handle of [mention.mentionName, mention.slug]) if (handle !== "" && !handles.has(handle.toLowerCase())) handles.set(handle.toLowerCase(), mention);
  }
  const names = new Map<string, PeerMention>();
  for (const mention of usable) if (mention.name.trim() !== "" && !names.has(mention.name)) names.set(mention.name, mention);
  // Longest first, so "Account Manager" wins over a member called "Account".
  const byLength = (a: string, b: string) => b.length - a.length;
  const atPattern = new RegExp(`${EDGE_BEFORE}@(${[...handles.keys()].sort(byLength).map(escape).join("|")})${EDGE_AFTER}`, "giu");
  const namePattern = names.size === 0 ? null : new RegExp(`${EDGE_BEFORE}(${[...names.keys()].sort(byLength).map(escape).join("|")})${EDGE_AFTER}`, "gu");

  const splitBy = (text: string, pattern: RegExp, find: (match: RegExpExecArray) => PeerMention | undefined, rest: (text: string) => ReadonlyArray<MentionPiece>): Array<MentionPiece> => {
    const pieces: Array<MentionPiece> = [];
    let last = 0;
    pattern.lastIndex = 0;
    for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
      const mention = find(match);
      if (mention === undefined) continue;
      if (match.index > last) pieces.push(...rest(text.slice(last, match.index)));
      pieces.push({ text: match[0], mention });
      last = match.index + match[0].length;
    }
    if (last < text.length) pieces.push(...rest(text.slice(last)));
    return pieces;
  };
  const byName = (text: string): ReadonlyArray<MentionPiece> => (namePattern === null ? [text] : splitBy(text, namePattern, (match) => names.get(match[1]!), (plain) => [plain]));
  return { split: (text) => splitBy(text, atPattern, (match) => handles.get(match[1]!.toLowerCase()), byName) };
}

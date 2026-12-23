/**
 * Where a message's words stand in the field while its files upload. The person can go on typing
 * then, and only the words that went may leave once it is sent. The two texts alone can't say which
 * those are (sent "ok", the field now "Can you look"), so each edit is followed from Send on. An edit
 * inside them, or one that can't be placed, and nothing leaves: sent twice is seen, lost is not.
 */
export interface SentWords {
  readonly from: number;
  readonly to: number;
  /** The field's whole text at the last edit followed. */
  readonly text: string;
}

export const sentWordsAt = (text: string): SentWords => ({ from: 0, to: text.length, text });

/** After an edit that left `text` with the caret at `caret`; null once the sent words are no longer certain. */
export function followSentWords(sent: SentWords | null, text: string, caret: number): SentWords | null {
  if (sent === null || text === sent.text) return sent;
  // What follows the caret was not edited, so the edit is what stands before it.
  const end = sent.text.length - (text.length - caret);
  if (end < 0 || text.slice(caret) !== sent.text.slice(end)) return null;
  let start = 0;
  while (start < Math.min(caret, end) && text[start] === sent.text[start]) start += 1;
  if (start >= sent.to) return { ...sent, text };
  if (end > sent.from) return null;
  const moved = text.length - sent.text.length;
  return { from: sent.from + moved, to: sent.to + moved, text };
}

/** What stays in the field, now `text`, once the message went. A word typed onto the sent ones ("ok" made "okay") changed them: all of it stays. */
export function leftAfterSend(sent: SentWords | null, text: string): string {
  if (sent === null || sent.text !== text) return text;
  const before = text.slice(0, sent.from);
  const after = text.slice(sent.to);
  const joined = (at: number) => at > 0 && at < text.length && /^\S\S$/u.test(text.slice(at - 1, at + 1));
  if (sent.from < sent.to && (joined(sent.from) || joined(sent.to))) return text;
  return [before.trim(), after.trim()].filter((part) => part !== "").join("\n");
}

/**
 * "Messages from A and B" (DESIGN §7): the caption before messages other Bots sent, worded here
 * for the Bot's chat (feed.ts `peers` rows) and a room's feed alike.
 */

/** Up to three by name; four or more name the first two and count the rest ("A, B and 2 others"). */
export function peerCaptionParts<T>(senders: ReadonlyArray<T>): { readonly named: ReadonlyArray<T>; readonly others: number } {
  return senders.length <= 3 ? { named: senders, others: 0 } : { named: senders.slice(0, 2), others: senders.length - 2 };
}

/** The caption as words: "Messages from A", "… A and B", "… A, B and C", "… A, B and 2 others". */
export function peerCaptionText(names: ReadonlyArray<string>): string {
  const { named, others } = peerCaptionParts(names);
  const parts = others > 0 ? [...named, `${others} others`] : [...named];
  const last = parts.pop() ?? "";
  return `Messages from ${parts.length > 0 ? `${parts.join(", ")} and ${last}` : last}`;
}

/**
 * A room's captions: each run of consecutive lines from Bots (`senderOf` names a line's Bot, or
 * null for a line that ends the run: yours, a notice) that has at least `minSenders` different
 * Bots gets one, before its first line: line index -> its senders' ids in order of first
 * appearance. A room names every Bot on its own line already, so one Bot answering you needs none.
 */
export function roomCaptionRuns<T>(lines: ReadonlyArray<T>, senderOf: (line: T) => string | null, minSenders = 2): ReadonlyMap<number, ReadonlyArray<string>> {
  const runs = new Map<number, ReadonlyArray<string>>();
  for (let start = 0; start < lines.length; start += 1) {
    if (senderOf(lines[start]!) === null) continue;
    const senders: Array<string> = [];
    let end = start;
    for (; end < lines.length; end += 1) {
      const sender = senderOf(lines[end]!);
      if (sender === null) break;
      if (!senders.includes(sender)) senders.push(sender);
    }
    if (senders.length >= minSenders) runs.set(start, senders);
    start = end - 1;
  }
  return runs;
}

/**
 * A group chat's feed in the DM's rhythm (bot-kit chat `feed.ts`, bot-web features/chat/spacing.ts):
 * blocks 20px apart (16px on phones), a run of one author's messages 4px apart, and the DM's time
 * caption ("Today 3:40 PM", as a Bot's own chat says it) over a message on a new day or after a half-hour gap, never between
 * two Bots' replies and never over the room's own event lines. A reply that continues its Bot's run
 * carries no name label. Pure.
 */
import { dayCaption, dayKey, epochOf, formatClock, TIME_GAP_MS } from "@open-bots/bot-kit/chat";

import type { RoomLine } from "../../lib/rooms";

export interface RoomFeedLayout {
  /** Each line's top margin (Tailwind), by index. */
  readonly spacing: ReadonlyArray<string>;
  /** The time caption over a line, by index. */
  readonly captions: ReadonlyMap<number, string>;
  /** Replies that continue the same Bot's run (no name above them). */
  readonly continued: ReadonlySet<number>;
}

const BLOCK = "mt-5 max-md:mt-4";
const RUN = "mt-1";

type Author = "owner" | `bot:${string}` | null;
const authorOf = (line: Pick<RoomLine, "kind" | "author">): Author => (line.kind === "owner" ? "owner" : line.kind === "reply" && line.author.kind === "bot" ? `bot:${line.author.slug}` : null);

export function roomFeedLayout(lines: ReadonlyArray<Pick<RoomLine, "kind" | "author" | "createdAt">>, now: number, options: { readonly locale?: string; readonly timeZone?: string } = {}): RoomFeedLayout {
  const spacing: Array<string> = [];
  const captions = new Map<number, string>();
  const continued = new Set<number>();
  let captionDay: string | null = null;
  let lastEpoch: number | null = null;
  let previous: Author = null;
  lines.forEach((line, index) => {
    const author = authorOf(line);
    const bot = author !== null && author !== "owner";
    // Only messages are timed: an event line neither takes a caption nor moves the clock.
    const epoch = author === null ? null : epochOf(line.createdAt);
    let captioned = false;
    if (epoch !== null && !(bot && previous !== null && previous !== "owner")) {
      const day = dayKey(epoch, options.timeZone);
      if (day !== captionDay || (lastEpoch !== null && epoch - lastEpoch > TIME_GAP_MS)) {
        captionDay = day;
        const clock = formatClock(line.createdAt, options.locale, options.timeZone);
        captions.set(index, clock === null ? dayCaption(epoch, now, options.locale, options.timeZone) : `${dayCaption(epoch, now, options.locale, options.timeZone)} ${clock}`);
        captioned = true;
      }
    }
    if (epoch !== null) lastEpoch = epoch;
    const run = !captioned && author !== null && author === previous;
    if (run && bot) continued.add(index);
    spacing.push(index === 0 ? "" : run ? RUN : BLOCK);
    previous = author;
  });
  return { spacing, captions, continued };
}

/**
 * The pause line the room's card stands for while it is paused (`reason`: budget or usage): the
 * newest event line of that kind, or null. Earlier pauses stay in the history (QA automation-08: a
 * second pause hid the first one's line, leaving only "going again").
 */
export function pauseLineInCard(lines: ReadonlyArray<Pick<RoomLine, "id" | "kind" | "event">>, reason: "budget" | "usage" | null): string | null {
  if (reason === null) return null;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index]!;
    if (line.kind === "event" && line.event?.code === reason) return line.id;
  }
  return null;
}

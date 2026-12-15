/**
 * What changed between two derives, for the deriver's patch path (feed.ts `createBotFeedDeriver`):
 * the chat fields it reads, whether only a streaming reply's text grew, whether a day caption still
 * reads the same. Pure comparisons; no rows are made here.
 */
import type {
  ThreadChatView,
} from "@open-bots/t3-adapter/types";

import type { AssistantItem, FeedOptions } from "./feedRows.ts";

/**
 * Whether the derive reads the same of the chat in both, but `except`: every FEED_READS field the
 * same object, the history by what it says (the adapter makes it anew each update) and the queue
 * only while a message of yours waits to be echoed (its only use).
 */
export function sameReads(before: ThreadChatView, after: ThreadChatView, options: FeedOptions, except: "items" | null): boolean {
  const queueRead = (options.localMessages ?? []).length > 0;
  for (const field of FEED_READS) {
    if (field === except || before[field] === after[field]) continue;
    if (field === "history" && before.history.hasMore === after.history.hasMore) continue;
    if (field === "queue" && !queueRead) continue;
    return false;
  }
  return true;
}

/**
 * The same options but the clock, and your messages the server has not echoed yet in `chat` (an
 * echoed one is never a row, so it going from the list changes nothing).
 */
export function sameOptions(before: FeedOptions, after: FeedOptions, chat: ThreadChatView): boolean {
  if (sameExcept(before, after, "now")) return true;
  if (!sameExcept({ ...before, localMessages: undefined }, { ...after, localMessages: undefined }, "now")) return false;
  const echoed = new Set(chat.queue.messages.map((queued) => queued.messageId));
  for (const item of chat.items) if (item.kind === "user") echoed.add(item.messageId);
  const waiting = (options: FeedOptions) => (options.localMessages ?? []).filter((local) => !echoed.has(local.messageId));
  const was = waiting(before);
  const now = waiting(after);
  return was.length === now.length && was.every((local, index) => local === now[index]);
}

/**
 * Every field of the chat the derive reads (the test checks it reads no other): a change to any
 * other (the provider session, the context window, the title) leaves the rows as they are.
 */
export const FEED_READS = ["items", "runs", "requests", "pending", "activity", "queue", "history", "model", "threadId", "helperOf"] as const satisfies ReadonlyArray<keyof ThreadChatView>;

/** Every field of the two the same object, but `except`. */
function sameExcept<T extends object>(before: T, after: T, except: keyof T): boolean {
  if (before === after) return true;
  const keys = Object.keys(after) as Array<keyof T>;
  if (keys.length !== Object.keys(before).length) return false;
  for (const key of keys) if (key !== except && (!Object.hasOwn(before, key) || before[key] !== after[key])) return false;
  return true;
}

/**
 * The change a streamed token makes: every part of the chat the same object (the adapter shares
 * structure) but replies still being written, whose text (and the time they were updated) is new.
 * What reads only who did what (a run's origin, its cards) reads the same in both.
 */
export function onlyStreamedTextChanged(before: ThreadChatView, after: ThreadChatView): boolean {
  if (before === after) return true;
  if (!sameExcept(before, after, "items") || before.items.length !== after.items.length) return false;
  for (let index = 0; index < after.items.length; index += 1) {
    const left = before.items[index]!;
    const right = after.items[index]!;
    if (left === right) continue;
    if (left.kind !== "assistant" || right.kind !== "assistant" || left.id !== right.id || !left.streaming || !right.streaming) return false;
    if (!sameExcept({ ...left, text: "", updatedAt: null }, { ...right, text: "", updatedAt: null }, "text")) return false;
  }
  return true;
}

/**
 * `onlyStreamedTextChanged`, or a reply still being written that finished in this change (its
 * text, status, completion and update time new, `streaming` now false), read as the derive reads
 * the chat (`sameReads`).
 */
export function onlyRepliesChanged(before: ThreadChatView, after: ThreadChatView, options: FeedOptions): boolean {
  if (before === after) return true;
  if (!sameReads(before, after, options, "items") || before.items.length !== after.items.length) return false;
  const settled = (item: AssistantItem) => ({ ...item, text: "", updatedAt: null, streaming: true, status: "", completedAt: null });
  for (let index = 0; index < after.items.length; index += 1) {
    const left = before.items[index]!;
    const right = after.items[index]!;
    if (left === right) continue;
    if (left.kind !== "assistant" || right.kind !== "assistant" || left.id !== right.id || !left.streaming) return false;
    if (right.streaming ? !sameExcept({ ...left, text: "", updatedAt: null }, { ...right, text: "", updatedAt: null }, "text") : !sameExcept(settled(left), settled(right), "text")) return false;
  }
  return true;
}

const DAY_MS = 86_400_000;

/**
 * True when `dayCaption(epoch, after)` is sure to read as `dayCaption(epoch, before)` (format.ts;
 * the test checks the two agree): it reads `now` only through today's date, whether today is the
 * epoch's day or the next, and whether the epoch is less than six days back. `beforeDay` and
 * `afterDay` are `dayKey` of the two clocks.
 */
export function dayCaptionHolds(epoch: number, before: number, after: number, beforeDay: string, afterDay: string): boolean {
  if (beforeDay !== afterDay) return false;
  const thisWeek = (now: number) => now - epoch < 6 * DAY_MS && epoch < now;
  return thisWeek(before) === thisWeek(after);
}

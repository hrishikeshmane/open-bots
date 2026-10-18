/**
 * Reminder pushes for a card that still waits (docs/hld/phone-loop.md §8.3; phase 2). The server
 * never expires a pending approval, so OpenBots reminds instead, at most twice, and never answers
 * for you: once 15 minutes after the request arrived, once 2 hours after, each only while it is
 * still the pending one and nobody has seen it. "Seen" means a signed-in OpenBots tab showed that
 * Bot's chat, visible and in use, while the request was pending (the launcher's presence, short
 * TTL); a seen card is never reminded about, and a push is never sent while you watch.
 *
 *   dueReminders(thread, { now, handled })   which reminders are due, which are past, when to look again
 *   reminderKey(requestId, n), seenKey(requestId)   the push-log keys (handled across restarts)
 */
import type { PushCandidate, PushThread } from "./events.ts";

/** After the request arrived: the first reminder, then the second. */
export const REMINDER_DELAYS_MS: readonly [number, number] = Object.freeze([15 * 60_000, 2 * 60 * 60_000]) as readonly [number, number];
/** A reminder found more than this late (the launcher was off) is history: handled without a push. */
export const REMINDER_GRACE_MS = 30 * 60_000;

export const reminderKey = (requestId: string, n: 1 | 2): string => `remind:${requestId}:${n}`;
export const seenKey = (requestId: string): string => `seen:${requestId}`;

export type ReminderCandidate = Extract<PushCandidate, { kind: "reminder" }>;

/**
 * For one home thread: `due` reminders to queue now (at most one: when both are due, only the
 * later one is sent and the earlier is `stale`), `stale` keys to mark handled without a push, and
 * `nextAt`, when the next one comes due (null: none left). `handled(key)` reads the push log.
 */
export function dueReminders(
  thread: PushThread,
  options: { readonly now: number; readonly handled: (key: string) => boolean; readonly delaysMs?: readonly [number, number]; readonly graceMs?: number },
): { readonly due: ReadonlyArray<ReminderCandidate>; readonly stale: ReadonlyArray<string>; readonly nextAt: number | null } {
  const request = thread.pendingRuntimeRequest ?? null;
  const since = request ? Date.parse(request.createdAt ?? "") : Number.NaN;
  if (request === null || !Number.isFinite(since) || options.handled(seenKey(request.id))) return { due: [], stale: [], nextAt: null };
  const delays = options.delaysMs ?? REMINDER_DELAYS_MS;
  const grace = options.graceMs ?? REMINDER_GRACE_MS;
  const due: Array<ReminderCandidate> = [];
  const stale: Array<string> = [];
  let nextAt: number | null = null;
  for (const n of [1, 2] as const) {
    const key = reminderKey(request.id, n);
    if (options.handled(key)) continue;
    const at = since + (n === 1 ? delays[0] : delays[1]);
    if (options.now < at) {
      nextAt = nextAt === null ? at : Math.min(nextAt, at);
      continue;
    }
    if (options.now - at > grace) {
      stale.push(key);
      continue;
    }
    due.push({ kind: "reminder", key, threadId: thread.id, requestId: request.id, requestKind: request.kind, at, n, since });
  }
  // Both due at once (the launcher was off between them): the later one says it all.
  if (due.length > 1) stale.push(...due.splice(0, due.length - 1).map((candidate) => candidate.key));
  return { due, stale, nextAt };
}

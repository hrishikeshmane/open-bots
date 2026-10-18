/**
 * Who made a thread's older user messages, from T3's history pages (the live window holds only
 * the latest turns): the launcher's handoff worker reads it for a run it never saw in view before
 * counting it as automatic work (docs/hld/handoffs-rooms.md, QA v0.2 H1). Pure; contracts types only.
 */
import type { UserMessageOrigin } from "./types.ts";

const str = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);

/**
 * The user messages among `wanted` in rows of turn items: a history page's `items` (projected
 * rows, `{ item }`) or a projection's `turnItems` (the items themselves), and a projection's
 * `messages`. Unknown shapes are skipped.
 */
export function userMessagesIn(rows: ReadonlyArray<unknown>, wanted: ReadonlySet<string>, into: Map<string, UserMessageOrigin> = new Map()): Map<string, UserMessageOrigin> {
  for (const row of rows) {
    if (row === null || typeof row !== "object") continue;
    const record = row as Record<string, unknown>;
    const item = (record.item !== null && typeof record.item === "object" ? record.item : record) as Record<string, unknown>;
    // A turn item (`user_message`, with `messageId`) or a conversation message (`role: "user"`, with `id`).
    const messageId = item.type === "user_message" ? str(item.messageId) : item.role === "user" ? str(item.id) : null;
    if (messageId === null || !wanted.has(messageId) || into.has(messageId)) continue;
    into.set(messageId, { createdBy: str(item.createdBy), creationSource: str(item.creationSource), senderThreadId: str(item.senderThreadId), scheduledTaskId: str(item.scheduledTaskId) });
  }
  return into;
}

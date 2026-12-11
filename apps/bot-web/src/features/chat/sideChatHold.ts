/**
 * What a side chat's page shows while the server catches up (QA v0.6 P2): a chat that leaves the
 * active list on its way into the archive (a handoff's answer chat right after Send back), or one
 * the archive read before it was made, is in neither list for a moment. The page keeps the chat it
 * showed, or a quiet loading state, and asks again; only past `SIDE_CHAT_GRACE_MS` of missing does
 * it say the chat isn't the Bot's. A chat this page never showed (an old or mistyped address) waits
 * only `SIDE_CHAT_UNSEEN_GRACE_MS`, one read of the archive: a link to a chat that is gone says so
 * at once instead of loading for good (QA Q-11).
 */
export const SIDE_CHAT_GRACE_MS = 15_000;
export const SIDE_CHAT_UNSEEN_GRACE_MS = 2_000;
/** How often the archive is read again meanwhile. */
export const SIDE_CHAT_RETRY_MS = 2_000;

export type SideChatLookup<C> =
  | { readonly kind: "chat"; readonly chat: C; readonly held: boolean }
  | { readonly kind: "waiting" }
  | { readonly kind: "missing" };

export function sideChatLookup<C>(input: {
  /** The chat in the lists now. */
  readonly found: C | null;
  /** The chat this page last showed for the same id. */
  readonly lastSeen: C | null;
  /** The lists are loaded (or can't tell): a miss means something. */
  readonly settled: boolean;
  /** Since when a settled read has missed it (null: not missing). */
  readonly missingSinceMs: number | null;
  readonly nowMs: number;
}): SideChatLookup<C> {
  if (input.found !== null) return { kind: "chat", chat: input.found, held: false };
  const grace = input.lastSeen !== null ? SIDE_CHAT_GRACE_MS : SIDE_CHAT_UNSEEN_GRACE_MS;
  const graceOver = input.settled && input.missingSinceMs !== null && input.nowMs - input.missingSinceMs >= grace;
  if (graceOver) return { kind: "missing" };
  if (input.lastSeen !== null) return { kind: "chat", chat: input.lastSeen, held: true };
  return { kind: "waiting" };
}

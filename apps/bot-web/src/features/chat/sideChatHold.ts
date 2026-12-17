/**
 * What a side chat's page shows while the server catches up (QA v0.6 P2): a chat that leaves the
 * active list on its way into the archive (a handoff's answer chat right after Send back), or one
 * the archive read before it was made, is in neither list for a moment. The page keeps the chat it
 * showed, or a quiet loading state, and asks again; only past `SIDE_CHAT_GRACE_MS` of missing does
 * it say the chat isn't the Bot's. A chat this page never showed (an old or mistyped address) waits
 * only for one read of the archive asked since it couldn't find it (asked at once, beside the
 * page's first reads): once the lists are loaded and that read has answered without it, the page
 * says so (QA Q-11), with no timer on top.
 */
export const SIDE_CHAT_GRACE_MS = 15_000;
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
  /** A read of the archive asked for since the page couldn't find it has answered (and the lists still miss it). */
  readonly readSinceMiss: boolean;
  readonly nowMs: number;
}): SideChatLookup<C> {
  if (input.found !== null) return { kind: "chat", chat: input.found, held: false };
  const since = input.settled ? input.missingSinceMs : null;
  const graceOver = since !== null && input.nowMs - since >= SIDE_CHAT_GRACE_MS;
  // One it never showed: the fresh read is all there is to wait for.
  const readOver = since !== null && input.lastSeen === null && input.readSinceMiss;
  if (graceOver || readOver) return { kind: "missing" };
  if (input.lastSeen !== null) return { kind: "chat", chat: input.lastSeen, held: true };
  return { kind: "waiting" };
}

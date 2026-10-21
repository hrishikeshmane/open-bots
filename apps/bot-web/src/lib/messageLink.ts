/**
 * Links to one message (research 25 §5 #12): `/bots/<slug>#message=<id>` for the home chat,
 * `/bots/<slug>/chats/<thread>#message=<id>` for a side chat. The chat reads the hash, scrolls to the
 * message and highlights it briefly (features/chat/MessageLink.tsx); the Library links its files to
 * the reply that made them with the same paths.
 */
export const MESSAGE_HASH_KEY = "message";

/** The in-app path of a message (no origin). `threadId` only for a side chat. */
export function messagePath(input: { readonly slug: string; readonly messageId: string; readonly threadId?: string | null }): string {
  const base = input.threadId ? `/bots/${encodeURIComponent(input.slug)}/chats/${encodeURIComponent(input.threadId)}` : `/bots/${encodeURIComponent(input.slug)}`;
  return `${base}#${MESSAGE_HASH_KEY}=${encodeURIComponent(input.messageId)}`;
}

/** The message id a hash names (`#message=<id>`), or null. */
export function messageIdFromHash(hash: string): string | null {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  const params = new URLSearchParams(raw);
  const id = params.get(MESSAGE_HASH_KEY);
  return id !== null && id.length > 0 && id.length <= 200 ? id : null;
}

/** The hash without its message key (`#message=a&x=1` → `#x=1`; only the message: no hash at all). */
export function withoutMessageHash(hash: string): string {
  const params = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
  if (!params.has(MESSAGE_HASH_KEY)) return hash;
  params.delete(MESSAGE_HASH_KEY);
  const rest = params.toString();
  return rest === "" ? "" : `#${rest}`;
}

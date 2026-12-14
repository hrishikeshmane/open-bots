/**
 * Links to one message (research 25 §5 #12): `/bots/<slug>#message=<id>` for the home chat,
 * `/bots/<slug>/chats/<thread>#message=<id>` for a side chat. The chat reads the hash, scrolls to the
 * message and highlights it briefly (features/chat/MessageLink.tsx); the Library links its files to
 * the reply that made them with the same paths.
 */
import { chatIdOfSegment } from "@open-bots/bot-kit/bots";
import { botPath } from "../app/shell/selection";

export const MESSAGE_HASH_KEY = "message";

/** The in-app path of a message (no origin). `threadId` only for a side chat. */
export function messagePath(input: { readonly slug: string; readonly messageId: string; readonly threadId?: string | null }): string {
  const base = input.threadId ? botPath(input.slug, `chats/${encodeURIComponent(input.threadId)}`) : botPath(input.slug);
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

const decoded = (part: string) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};

/**
 * Whether an address is this chat's own (`messagePath`'s base: the home chat's `/bots/<slug>`, a side
 * chat's `/bots/<slug>/chats/<segment>`, the segment either spelling of its id). A chat answers a
 * `#message=` link only on its own address: while a link from the open chat's Bot panel moves to a
 * side chat, the chat still on screen must not take the hash (and drop it as "not in this chat").
 */
export function isChatPath(pathname: string, chat: { readonly slug: string; readonly threadId: string | null }): boolean {
  const parts = pathname.replace(/\/+$/, "").split("/").map(decoded);
  if (parts[0] !== "" || parts[1] !== "bots" || parts[2] !== chat.slug) return false;
  if (chat.threadId === null) return parts.length === 3;
  return parts.length === 5 && parts[3] === "chats" && chatIdOfSegment(parts[4]!) === chat.threadId;
}

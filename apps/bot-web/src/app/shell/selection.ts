import { isReservedSegment, slugOfSegment, slugSegmentOf } from "@open-bots/bot-kit/domain";

/**
 * What the shell is "looking at", derived from the URL. The details pane and
 * commands use it. Routes for roster items must use these path shapes:
 *   /bots/:slug             a Bot (its home chat)
 *   /rooms/:slug            a Room (group chat)
 *   /threads/:env/:thread   a raw T3 thread (debug/power-user view)
 */
export type ShellSelection =
  | { readonly kind: "none" }
  | { readonly kind: "bot"; readonly slug: string }
  | { readonly kind: "room"; readonly slug: string }
  | { readonly kind: "thread"; readonly environmentId: string; readonly threadId: string };

export const NO_SELECTION: ShellSelection = { kind: "none" };

/**
 * Second segments under /bots and /rooms that are system pages, never slugs
 * (e.g. /bots/new). They live in bot-kit's slug module, whose `uniqueSlug`
 * never hands one out.
 */
export { isReservedSegment, RESERVED_SEGMENTS } from "@open-bots/bot-kit/domain";

/**
 * A Bot's or a room's segment in its address (bot-kit `slugSegmentOf`). New ones never get a
 * reserved slug, but a Bot folder made by hand ("new") or a room saved before the words were
 * reserved can have one: its address carries a "~" first, which no slug has (`/bots/~new`,
 * `/rooms/~new`), so it never opens the system page. Every other slug is its own segment.
 */
export const roomSegmentOf = slugSegmentOf;
/** The slug a room's address segment names (`roomSegmentOf` undone). */
export const roomSlugOfSegment = slugOfSegment;
/** A room's address, `/rooms/<segment>` (TanStack's own links get it from the route's `params`). */
export const roomPath = (slug: string): string => `/rooms/${encodeURIComponent(slugSegmentOf(slug))}`;
/**
 * A Bot's address, `/bots/<segment>`, and a page under it (`rest`, already a path: "edit",
 * "chats/<id>"). TanStack's own links (`to: "/bots/$slug…", params`) get it from the routes' `params`.
 */
export const botPath = (slug: string, rest?: string): string => `/bots/${encodeURIComponent(slugSegmentOf(slug))}${rest === undefined || rest === "" ? "" : `/${rest}`}`;
/** The params of every `/rooms/$slug…` and `/bots/$slug…` route: the slug in, the segment out. */
export const SLUG_PARAMS = {
  parse: (raw: Record<string, string>) => ({ ...raw, slug: slugOfSegment(raw.slug ?? "") }),
  stringify: (params: { slug: string }) => ({ ...params, slug: slugSegmentOf(params.slug) }),
};
export const ROOM_PARAMS = SLUG_PARAMS;
export const BOT_PARAMS = SLUG_PARAMS;
/** `/bots/$slug/chats/$threadId`'s params (`BOT_PARAMS` with the chat's id). */
export const BOT_CHAT_PARAMS = {
  parse: (raw: Record<string, string>) => ({ slug: slugOfSegment(raw.slug ?? ""), threadId: raw.threadId ?? "" }),
  stringify: (params: { slug: string; threadId: string }) => ({ slug: slugSegmentOf(params.slug), threadId: params.threadId }),
};

function safeDecode(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null; // malformed escape such as "%E0%A4%A"
  }
}

export function selectionFromPath(pathname: string): ShellSelection {
  const decoded = pathname.split("/").filter(Boolean).map(safeDecode);
  if (decoded.some((part) => part === null)) return NO_SELECTION;
  const parts = decoded as Array<string>;
  if (parts[0] === "bots" && parts[1] && !isReservedSegment(parts[1])) return { kind: "bot", slug: slugOfSegment(parts[1]) };
  if (parts[0] === "rooms" && parts[1] && !isReservedSegment(parts[1])) return { kind: "room", slug: roomSlugOfSegment(parts[1]) };
  if (parts[0] === "threads" && parts[1] && parts[2]) {
    return { kind: "thread", environmentId: parts[1], threadId: parts[2] };
  }
  return NO_SELECTION;
}

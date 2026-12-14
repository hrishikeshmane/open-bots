import { isReservedSegment } from "@open-bots/bot-kit/domain";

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
 * A room's segment in its address. New rooms never get a reserved slug (the launcher's
 * `roomSlugOf`), but one saved before that (a group chat named "New" was `new`) would open the
 * system page, so its address carries a "~" first, which no slug has: `/rooms/~new`.
 */
export const roomSegmentOf = (slug: string): string => (isReservedSegment(slug) ? `~${slug}` : slug);
/** The slug a room's address segment names (`roomSegmentOf` undone). */
export const roomSlugOfSegment = (segment: string): string => (segment.startsWith("~") ? segment.slice(1) : segment);
/** A room's address, `/rooms/<segment>` (TanStack's own links get it from the route's `params`). */
export const roomPath = (slug: string): string => `/rooms/${encodeURIComponent(roomSegmentOf(slug))}`;
/** The `/rooms/$slug` routes' params: the slug in, the segment out. */
export const ROOM_PARAMS = {
  parse: (raw: Record<string, string>) => ({ ...raw, slug: roomSlugOfSegment(raw.slug ?? "") }),
  stringify: (params: { slug: string }) => ({ ...params, slug: roomSegmentOf(params.slug) }),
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
  if (parts[0] === "bots" && parts[1] && !isReservedSegment(parts[1])) return { kind: "bot", slug: parts[1] };
  if (parts[0] === "rooms" && parts[1] && !isReservedSegment(parts[1])) return { kind: "room", slug: roomSlugOfSegment(parts[1]) };
  if (parts[0] === "threads" && parts[1] && parts[2]) {
    return { kind: "thread", environmentId: parts[1], threadId: parts[2] };
  }
  return NO_SELECTION;
}

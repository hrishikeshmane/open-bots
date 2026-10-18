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
  if (parts[0] === "rooms" && parts[1] && !isReservedSegment(parts[1])) return { kind: "room", slug: parts[1] };
  if (parts[0] === "threads" && parts[1] && parts[2]) {
    return { kind: "thread", environmentId: parts[1], threadId: parts[2] };
  }
  return NO_SELECTION;
}

/**
 * The sidebar's order for the keys and the palette (A5): its Bots, then its group chats, as the
 * sidebar lists them. ⌥↑/↓, ⌃Tab and ⌘1…⌘9 walk this one list, so a group chat is a step like
 * any Bot. A room's key is `room:<slug>`, apart from any Bot's slug. Pure.
 */
import type { ShellSelection } from "../../app/shell/selection";

export interface NavTarget {
  /** The Bot's slug, or `room:<slug>`. */
  readonly slug: string;
  readonly path: string;
}

export const roomNavKey = (slug: string) => `room:${slug}`;

export function navTargets(bots: ReadonlyArray<{ readonly slug: string }>, rooms: ReadonlyArray<{ readonly slug: string }>): ReadonlyArray<NavTarget> {
  return [
    ...bots.map((bot) => ({ slug: bot.slug, path: `/bots/${encodeURIComponent(bot.slug)}` })),
    ...rooms.map((room) => ({ slug: roomNavKey(room.slug), path: `/rooms/${encodeURIComponent(room.slug)}` })),
  ];
}

/** Where the open page sits in that list (`null`: neither a Bot nor a group chat). */
export function navKeyOf(selection: ShellSelection): string | null {
  return selection.kind === "bot" ? selection.slug : selection.kind === "room" ? roomNavKey(selection.slug) : null;
}

/**
 * A group chat's rows arrive as a DM's do (features/chat/rowMotion.ts, PLANS/003): a line that
 * lands while you watch from the bottom rises in, your bubble 8px (`--motion-rise-lg`), a reply or
 * an event 4px (`--motion-rise`), over `--duration-enter` on `--ease-out`; the working row only
 * fades. Nothing on first render, after you scrolled up, or in a burst (a reconnect). WAAPI:
 * transform and opacity only, so bottom anchoring holds. Reduced motion: the fade alone.
 */
import { MAX_ENTERING_ROWS, type RowMotion } from "../chat/rowMotion";

export type RoomRowKind = "owner" | "reply" | "event" | "pending";

/** The keys that entered since the last live commit (`null`: there was none, so nothing enters). */
export function enteringKeys(previous: ReadonlySet<string> | null, next: ReadonlyArray<string>, atBottom: boolean): ReadonlyArray<string> {
  if (previous === null || !atBottom) return [];
  const fresh = next.filter((key) => !previous.has(key));
  return fresh.length > MAX_ENTERING_ROWS ? [] : fresh;
}

export function animateRoomRow(node: HTMLElement, kind: RoomRowKind, motion: RowMotion): void {
  if (typeof node.animate !== "function") return; // jsdom (tests) has no WAAPI
  const timing = { duration: motion.enterMs, easing: motion.easeOut };
  if (motion.reduced || kind === "pending") {
    node.animate([{ opacity: 0 }, { opacity: 1 }], timing);
    return;
  }
  const rise = kind === "owner" ? motion.riseLg : motion.rise;
  node.animate([{ opacity: 0, transform: `translateY(${rise}px)` }, { opacity: 1, transform: "translateY(0)" }], timing);
}

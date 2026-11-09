/**
 * The feed's messages by keyboard (FLOW-WALK A14), in a Bot's chat (Feed) and a group chat
 * (RoomChatPage) alike: one message is in the tab order (the newest, then the one you last moved
 * to), not every button of every message's tray. ↑ and ↓ move between messages, Home and End to
 * the ends, → into its tray (React, Reply, ⋯), whose ← and Esc come back (bot-ui MessageActions),
 * and Esc on a message goes back to the chat's composer (the shell's contract: it never takes keys
 * from a focused message). A message is a `[data-message-row]` (bot-ui FeedRows `ROW_FOCUS`).
 */

const ROW = "[data-message-row]";

/** Puts the newest message in the tab order when none is (a chat just opened, the one there went away). */
export function seatRovingRow(feed: HTMLElement): void {
  const rows = feed.querySelectorAll<HTMLElement>(ROW);
  if (rows.length === 0 || [...rows].some((row) => row.tabIndex === 0)) return;
  rows[rows.length - 1]!.tabIndex = 0;
}

/** Handles a key on a focused message; true when it moved the focus. */
export function roveMessages(event: Pick<KeyboardEvent, "key" | "target" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "preventDefault">, feed: HTMLElement): boolean {
  const target = event.target;
  if (!(target instanceof HTMLElement) || !target.matches(ROW) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
  if (event.key === "Escape") {
    const field = feed.closest("[data-testid=chat-view], [data-testid=room-view]")?.querySelector<HTMLElement>("[data-testid=composer-input]");
    if (!field) return false;
    event.preventDefault();
    field.focus();
    return true;
  }
  if (event.key === "ArrowRight") {
    const first = target.closest("[data-row-key]")?.querySelector<HTMLElement>("[data-testid=message-toolbar] button");
    if (!first) return false;
    event.preventDefault();
    first.focus();
    return true;
  }
  const rows = [...feed.querySelectorAll<HTMLElement>(ROW)];
  const at = rows.indexOf(target);
  const next = event.key === "ArrowUp" ? rows[at - 1] : event.key === "ArrowDown" ? rows[at + 1] : event.key === "Home" ? rows[0] : event.key === "End" ? rows.at(-1) : undefined;
  if (next === undefined) return false;
  event.preventDefault();
  target.tabIndex = -1;
  next.tabIndex = 0;
  next.focus();
  next.scrollIntoView?.({ block: "nearest" });
  return true;
}

/** The Tasks list's keys and times (docs/design/tasks.md "Keys"). */
import { optionLetter } from "@open-bots/bot-kit/chat";
import { rowTime } from "@open-bots/bot-kit/roster";

import type { TaskAction } from "./actions";

export const optionKey = (index: number): string => optionLetter(index);

/** A key on a focused row: Enter opens, A–D pick an option, Y allows once, S stops; null for any other. */
export function rowKeyAction(key: string, actions: ReadonlyArray<TaskAction>): TaskAction | null {
  if (key === "Enter") return { kind: "open" };
  if (key.length !== 1) return null;
  const upper = key.toUpperCase();
  if (upper === "Y") return actions.find((action) => action.kind === "allow") ?? null;
  if (upper === "S") return actions.find((action) => action.kind === "stop") ?? null;
  const index = upper.charCodeAt(0) - 65;
  return actions.find((action) => action.kind === "answer" && action.index === index) ?? null;
}

/**
 * A row's time. `clock`: when it happened ("10:42 AM", "Yesterday"); else how long it has waited
 * or worked ("now", "42 min", "3 h", "Yesterday", "Mon").
 */
export function whenText(at: number, now: number, clock: boolean, timeZone?: string): string {
  if (clock) return rowTime(at, now, undefined, timeZone) ?? "";
  const minutes = Math.max(0, Math.floor((now - at) / 60_000));
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h`;
  return rowTime(at, now, undefined, timeZone) ?? "";
}

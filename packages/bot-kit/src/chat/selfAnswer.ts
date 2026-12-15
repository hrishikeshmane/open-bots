/**
 * Cards the Bot's permission level answers by itself (docs/design/permissions-v07.md). The
 * launcher's answerer allows such a card a moment after it arrives (about 70 ms on an idle machine,
 * up to most of a second on a loaded one), so the dock would flash a card that was never the
 * owner's. A card that arrives while the chat is open and that the level could run waits out of
 * sight for up to SELF_ANSWER_GRACE_MS, the run's working line in its place; one still open then
 * docks as any other. The verdict stays the launcher's (rulesLevel.mjs reads the files and the
 * sandbox): this only asks whether it could be "run" for a card of this shape.
 */
import { connectorAction, fakeAction, permissionVerdict, type ActionClass, type PermissionLevel } from "../permissions/index.ts";
import { COMPUTER_CONFIRM_TOOL } from "./computer.ts";
import type { BotFeedRow } from "./feedRows.ts";

/** How long an arriving card the level may answer stays out of sight before it docks anyway. */
export const SELF_ANSWER_GRACE_MS = 1_000;

type CardRow = Extract<BotFeedRow, { readonly kind: "approval" | "draft" }>;

/**
 * The actions a card can stand for, as the launcher would name them (rulesLevel.mjs `cardAction`).
 * `fakeWords`: on a dev launcher's fake agent, the message that started the run, read the
 * launcher's way (bot-kit `fakeAction`); null for a real Bot's card. Empty: the card is always the owner's.
 */
export function cardActions(row: CardRow, fakeWords: string | null): ReadonlyArray<ActionClass> {
  if (fakeWords !== null) return [fakeAction(fakeWords)];
  if (row.kind === "draft") return ["send"];
  if (row.toolName !== null && COMPUTER_CONFIRM_TOOL.test(row.toolName)) return [];
  if (row.connector) return row.toolClass === null ? [] : [connectorAction(row.toolClass)];
  if (row.web === "fetch") return ["fetch"];
  if (row.web === "search") return ["search"];
  switch (row.approval.requestKind) {
    case "file-change":
      return ["edit", "edit-protected"];
    case "command":
      return ["shell", "shell-outside", "delete"];
    default:
      return [];
  }
}

/** Whether the Bot's level could answer this card itself; never while the level is unknown. */
export function levelMayAnswer(row: CardRow, level: PermissionLevel | null, fakeWords: string | null): boolean {
  return level !== null && cardActions(row, fakeWords).some((action) => permissionVerdict(level, action) === "run");
}

/**
 * The cards still out of sight at `now`, and when the next one is due (null: none waits). Only a
 * card with an arrival time counts: one already open when the chat opened shows at once.
 */
export function heldArrivals(mayAnswer: ReadonlyArray<string>, arrivedAt: ReadonlyMap<string, number>, now: number, graceMs = SELF_ANSWER_GRACE_MS): { readonly held: ReadonlySet<string>; readonly nextAt: number | null } {
  const held = new Set<string>();
  let nextAt: number | null = null;
  for (const key of mayAnswer) {
    const arrived = arrivedAt.get(key);
    if (arrived === undefined || now - arrived >= graceMs) continue;
    held.add(key);
    nextAt = Math.min(nextAt ?? Number.POSITIVE_INFINITY, arrived + graceMs);
  }
  return { held, nextAt };
}

/**
 * The chat's rows while cards are held: without them, and with the run's working line kept in
 * their place (`pending`, the line as it last showed: a waiting card takes it away).
 */
export function withCardsHeld(rows: ReadonlyArray<BotFeedRow>, held: ReadonlySet<string>, pending: Extract<BotFeedRow, { readonly kind: "pending" }> | null): ReadonlyArray<BotFeedRow> {
  if (held.size === 0) return rows;
  const kept = rows.filter((row) => !held.has(row.key));
  return pending === null || kept.some((row) => row.kind === "pending") ? kept : [...kept, pending];
}

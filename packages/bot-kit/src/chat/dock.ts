/**
 * The decisions dock (simplify-v04 change 5): a card that waits on you leaves the feed and docks
 * above the composer, where it can't scroll away, until it is answered; then the feed's one-line
 * outcome takes its place. Pure: which rows dock, and which buttons stay visible on an approval.
 */
import type { ApprovalAction } from "./approvals.ts";
import type { BotFeedRow } from "./feedRows.ts";
import type { HelperRow } from "./helperRows.ts";

export type DockedRow = Extract<BotFeedRow, { readonly kind: "approval" | "draft" | "question" | "secret" | "handoff" | "handoff-answer" }>;

/**
 * Whether a row is a decision still waiting on you: a live approval or draft the server hasn't
 * closed, a question or secret this chat can answer, or a handoff (or its answer) waiting for the
 * owner's tap (`handoffWaits`: the launcher's ledger, which only the chat can read).
 */
export function waitsOnYou(row: BotFeedRow, handoffWaits: (row: Extract<BotFeedRow, { readonly kind: "handoff" | "handoff-answer" }>) => boolean): row is DockedRow {
  switch (row.kind) {
    case "approval":
    case "draft":
      return row.ended === null && row.approval.live;
    case "question":
      return row.answerable && row.request.live;
    case "secret":
      return row.answerable;
    case "handoff":
    case "handoff-answer":
      return handoffWaits(row);
    default:
      return false;
  }
}

/** The feed without the waiting decisions, and those decisions, oldest first (the dock's order). */
export function splitDecisions(rows: ReadonlyArray<BotFeedRow>, handoffWaits: Parameters<typeof waitsOnYou>[1]): { readonly feed: ReadonlyArray<BotFeedRow>; readonly dock: ReadonlyArray<DockedRow> } {
  const dock: Array<DockedRow> = [];
  const feed: Array<BotFeedRow> = [];
  for (const row of rows) {
    if (waitsOnYou(row, handoffWaits)) dock.push(row);
    else feed.push(row);
  }
  return dock.length === 0 ? { feed: rows, dock } : { feed, dock };
}

/**
 * The helper whose cards the dock shows (design B2): none while this chat's own cards wait (they
 * hold its turn, and the dock shows one card at a time), else the first helper waiting on you. Its
 * cards are answered in its own chat, under `helperDockNote`.
 */
export function helperInDock(parentWaiting: number, helpers: ReadonlyArray<HelperRow>): HelperRow | null {
  return parentWaiting > 0 ? null : (helpers.find((helper) => helper.state === "needs-you") ?? null);
}

/** "Helper: Compare venues": whose card the dock shows when it is a helper's. */
export const helperDockNote = (helper: Pick<HelperRow, "name">): string => `Helper: ${helper.name}`;

/**
 * Whether Enter is "Deny and send" (research 29 WP7, T3 #21503): a run waits only on approvals or
 * drafts, and a send would deny at least one (`denies`: the adapter's `redirectPlan` count). A
 * question or a secret request in the dock keeps the queue (a typed line is no answer, and a secret
 * is never declined for you); so does Edit on a draft. The draft cards, for "Asked for changes".
 */
export function redirectsSend(dock: ReadonlyArray<DockedRow>, input: { readonly running: boolean; readonly editing: boolean; readonly denies: number }): { readonly redirect: boolean; readonly drafts: ReadonlySet<string> } {
  const drafts = new Set(dock.flatMap((row) => (row.kind === "draft" ? [row.approval.requestId] : [])));
  const holdsAnswer = dock.some((row) => row.kind === "question" || row.kind === "secret");
  return { redirect: input.running && !input.editing && !holdsAnswer && input.denies > 0, drafts };
}

/**
 * An approval's buttons as the dock shows them (T3's ComposerPendingApprovalActions): Deny and
 * Allow once stay visible, in that order; everything else ("Allow edits this session") goes into
 * "⋯". Deny is never in "⋯" (simplify §6 row 2).
 */
export function splitApprovalActions(actions: ReadonlyArray<ApprovalAction>): { readonly visible: ReadonlyArray<ApprovalAction>; readonly more: ReadonlyArray<ApprovalAction> } {
  const visible = (["decline", "accept"] as const).flatMap((decision) => actions.filter((action) => action.decision === decision));
  return { visible, more: actions.filter((action) => action.decision !== "decline" && action.decision !== "accept") };
}

/**
 * "Always allow" with its exact scope in its own label (simplify §6 row 4): "Always allow edits to
 * notes/today.md", "Always allow running git status", "Always allow fetching from docs.example.com".
 * From the launcher's offer (`summary`, `exact`, `kind`); the full bytes go in the item's description.
 */
export function alwaysAllowLabel(offer: { readonly kind?: string | null; readonly summary?: string | null; readonly exact: string }): string {
  const summary = offer.summary?.trim() || null;
  switch (offer.kind) {
    case "edit":
      return `Always allow edits to ${summary?.replace(/^Edit /, "") ?? offer.exact}`;
    case "command":
      return `Always allow running ${offer.exact}`;
    case "web-host":
      return `Always allow fetching from ${offer.exact}`;
    default:
      return summary === null ? `Always allow ${offer.exact}` : `Always allow: ${summary}`;
  }
}

/** What a waiting decision is about, in a few words, for the dock's and the chat's live region. */
export function decisionLabel(row: DockedRow): string {
  switch (row.kind) {
    case "approval":
      return row.title.replace(/\?$/, "");
    case "draft":
      // A card's title leaves its app to the chip; a line with no chip beside it names it.
      return row.draft.kind === "generic" ? `Send via ${row.draft.app.label}` : row.draft.title;
    case "question":
      return row.request.questions.length === 1 ? (row.request.questions[0]?.header ?? "A question") : `${row.request.questions.length} questions`;
    case "secret":
      return row.label;
    case "handoff":
      return "A handoff";
    case "handoff-answer":
      return "An answer to send back";
  }
}

/** "Change files (1 of 2)": the front decision and how many wait. */
export function decisionAnnouncement(rows: ReadonlyArray<DockedRow>): string | null {
  const first = rows[0];
  if (first === undefined) return null;
  return rows.length > 1 ? `${decisionLabel(first)} (1 of ${rows.length})` : decisionLabel(first);
}

/**
 * The dock's "Also waiting" line (research 29 WP4, arena A: T3 deleted the peeking stack, #25401):
 * what waits behind the card in front, the next one by name ("Edit notes/today.md", "A handoff and
 * 2 more"), or null when nothing does. `rest` is the labels in the order the dock shows them.
 */
export function alsoWaitingText(rest: ReadonlyArray<string>): string | null {
  const [next, ...more] = rest;
  if (next === undefined) return null;
  return more.length === 0 ? next : `${next} and ${more.length} more`;
}

/**
 * The dock's live region (review WP4 r1): the card in front with the place it shows ("Change files
 * (2 of 3)"), and a card that just came behind it by name, since no peek shows it ("… Also waiting:
 * Offsite venue"). Empty when nothing waits.
 */
export function dockAnnouncement(front: { readonly label: string; readonly position: { readonly index: number; readonly count: number } } | null, arrived: string | null): string {
  if (front === null) return "";
  const head = `Waiting on you: ${front.label}${front.position.count > 1 ? ` (${dockPositionLabel(front.position)})` : ""}`;
  return arrived === null ? head : `${head}. Also waiting: ${arrived}`;
}

/**
 * A docked decision's place among those waiting, in the order they came ("1 of 2"): the same card
 * keeps its number whichever is in front, and it never reads as a count of the card's own
 * questions ("2 questions · 1/2", QA v0.4 B6).
 */
export function dockPositionLabel(position: { readonly index: number; readonly count: number }): string {
  return `${position.index + 1} of ${position.count}`;
}

/**
 * Batch approvals (research 25 §5 #8): when a Bot's turn asks for several things of the same kind
 * in a row (3 file writes, 5 sends through one app), the decisions dock shows ONE card listing them
 * instead of N cards. Each item stays its own request underneath: the card answers them one by one,
 * through the same path a single card uses. Pure: which docked rows group, and in what order.
 *
 * What may batch (fail closed, every other card stays a card of its own):
 * - file changes (`file-change` approvals): the path is the target, shown in full on the row;
 * - sends (outbound drafts) through one app, whose destination resolved: the recipient is the target.
 * Never commands (what runs is the whole risk, and a rule or the session grant answers them
 * differently), deletes, app writes, web calls, questions, secrets or handoffs. Never an item that
 * can only be denied (the codex-bots gate before it answers), one still loading its full input, one
 * the server closed, one from another run (a handoff's run is the owner's to answer one at a time),
 * and never across chats or Bots (`scopeOf`).
 */
import type { DockedRow } from "./dock.ts";
import { FILE_CONTENT_NOTE, NO_COMMAND_DETAIL, NO_DETAIL } from "./feedRules.ts";

/** The most items one batch card lists; more start a second batch. */
export const BATCH_MAX = 20;

export type BatchRow = Extract<DockedRow, { readonly kind: "approval" | "draft" }>;

export interface DecisionBatch {
  readonly kind: "batch";
  /** Stable while its first item waits: `batch:<first item's key>`. */
  readonly key: string;
  /** "file-change", or "send:<app slug>". */
  readonly batchKind: string;
  readonly rows: ReadonlyArray<BatchRow>;
}

export type DockEntry = { readonly kind: "single"; readonly key: string; readonly row: DockedRow } | DecisionBatch;

/**
 * What a row batches as ("file-change", "send:gmail"), or null when it must stay a card of its
 * own. Only a live, unanswered item whose target is fully known and that can be allowed once.
 */
export function batchKindOf(row: DockedRow): string | null {
  if (row.kind === "draft") {
    if (row.ended !== null || !row.approval.live || row.needsFullInput) return null;
    if (row.draft.destination.status !== "resolved") return null;
    return `send:${row.draft.app.slug}`;
  }
  if (row.kind !== "approval") return null;
  if (row.ended !== null || !row.approval.live || row.needsFullInput) return null;
  if (row.approval.requestKind !== "file-change" || row.via !== "approval" || row.connector || row.web !== null) return null;
  if (row.detail === null || row.detail === NO_DETAIL || row.detail === NO_COMMAND_DETAIL || row.detail.trim() === "") return null;
  // A note says why the card is unusual (a handoff's run, a gate): that card is answered on its own.
  if (row.note !== null && row.note !== FILE_CONTENT_NOTE) return null;
  const decisions = new Set(row.actions.map((action) => action.decision));
  if (!decisions.has("accept") || !decisions.has("decline")) return null;
  return "file-change";
}

/**
 * The dock's entries, oldest first: consecutive rows of one batch kind, one run and one chat
 * become a batch (at most `max` each); a lone item, and every other card, stays single.
 * `batchable` lets the caller keep an item single for what only it knows (a draft whose
 * destination needs the full request read first).
 */
export function groupDecisions(
  rows: ReadonlyArray<DockedRow>,
  options: {
    readonly batchable?: ((row: BatchRow) => boolean) | undefined;
    /** The chat (or Bot) a row belongs to; rows of different scopes never batch. Default: one chat. */
    readonly scopeOf?: ((row: DockedRow) => string) | undefined;
    readonly max?: number | undefined;
  } = {},
): ReadonlyArray<DockEntry> {
  const max = Math.max(1, Math.min(options.max ?? BATCH_MAX, BATCH_MAX));
  const entries: Array<DockEntry> = [];
  let run: { key: string; batchKind: string; rows: Array<BatchRow> } | null = null;
  const flush = () => {
    if (run === null) return;
    for (let start = 0; start < run.rows.length; start += max) {
      const chunk = run.rows.slice(start, start + max);
      if (chunk.length === 1) entries.push({ kind: "single", key: chunk[0]!.key, row: chunk[0]! });
      else entries.push({ kind: "batch", key: `batch:${chunk[0]!.key}`, batchKind: run.batchKind, rows: chunk });
    }
    run = null;
  };
  for (const row of rows) {
    const batchKind = batchKindOf(row);
    if (batchKind === null || !(row.kind === "approval" || row.kind === "draft") || (options.batchable !== undefined && !options.batchable(row))) {
      flush();
      entries.push({ kind: "single", key: row.key, row });
      continue;
    }
    const key = `${options.scopeOf?.(row) ?? ""}\n${row.approval.runId ?? ""}\n${batchKind}`;
    if (run !== null && run.key !== key) flush();
    if (run === null) run = { key, batchKind, rows: [] };
    run.rows.push(row);
  }
  flush();
  return entries;
}

/** The batch card's title: "Change 3 files?", "Send 5 emails?", "Post 2 messages?". */
export function batchTitle(batch: Pick<DecisionBatch, "batchKind" | "rows">): string {
  const count = batch.rows.length;
  if (batch.batchKind === "file-change") return `Change ${count} files?`;
  const first = batch.rows[0];
  const draft = first?.kind === "draft" ? first.draft : null;
  if (draft?.kind === "email") return `Send ${count} emails?`;
  if (draft?.kind === "message") return `Post ${count} messages?`;
  return `Send ${count} drafts?`;
}

/** What Allow all does, said beside it when some rows are left out: "Allows 2, denies 1"; with none ticked, how to allow any. */
export function batchPlanLabel(included: number, total: number): string | null {
  const excluded = total - included;
  if (excluded <= 0) return null;
  // Nothing ticked: Allow all is off (Deny all still works), so the line says how to turn it on.
  return included === 0 ? "Tick the ones to allow" : `Allows ${included}, denies ${excluded}`;
}

/** One item's outcome on the batch card. */
/** `open`: its Allow was taken back, so it still waits. */
export type BatchItemResult = { readonly status: "allowed" | "denied" | "open" } | { readonly status: "failed"; readonly reason: string };

/** "Allowed", "Denied", "Failed: the Bot's session ended". */
export function batchResultLabel(result: BatchItemResult): string {
  if (result.status === "failed") return `Failed: ${result.reason}`;
  return result.status === "allowed" ? "Allowed" : result.status === "denied" ? "Denied" : "Not answered";
}

/** The card's summary once answered: "2 allowed, 1 denied", "1 failed". */
export function batchResultSummary(results: ReadonlyArray<BatchItemResult>): string {
  const count = (status: BatchItemResult["status"]) => results.filter((result) => result.status === status).length;
  return (
    [
      [count("allowed"), "allowed"],
      [count("denied"), "denied"],
      [count("failed"), "failed"],
      [count("open"), "not answered"],
    ] as const
  )
    .filter(([n]) => n > 0)
    .map(([n, word]) => `${n} ${word}`)
    .join(", ");
}

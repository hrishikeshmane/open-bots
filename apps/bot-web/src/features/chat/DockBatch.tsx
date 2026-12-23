/**
 * Batch approvals in the decisions dock (research 25 §5 #8; bot-kit `groupDecisions`, bot-ui
 * `BatchApproval`). The card answers its items one by one, in order, through the very functions a
 * single card runs (FeedRow.tsx `respondToApproval`, `respondToDraft`: controller.respond, so the
 * user's claim across tabs and at the launcher, the saved-rule check after an answer, the adapter's
 * own checks per item), never a shortcut. An item answered elsewhere meanwhile (a saved rule, the
 * edit grant, another tab) is not answered again: its row says so. Once Allow all or Deny all runs,
 * the batch is held here with its rows as they were, so the card keeps every row's result until
 * Done, even after its items left the dock.
 */
import { batchTitle, clampWords, FILE_CONTENT_NOTE, folderRelativeTarget, type BatchItemResult, type BatchRow, type ConnectorApp, type DecisionBatch } from "@open-bots/bot-kit/chat";
import type { BatchItemView, BatchPhase } from "@open-bots/bot-ui/chat/BatchApproval";
import { useCallback, useRef, useState } from "react";

import { visibleText } from "@open-bots/bot-kit/bots";
import { assessDraft, respondToApproval, respondToDraft, type DraftDestinationContext, type RowController } from "./FeedRow";
import { TAKEN_BACK } from "./heldCards";
import type { ChatController } from "./useChat";

/** A batch being answered, or answered and still on screen with its results. */
export interface HeldBatch {
  readonly batch: DecisionBatch;
  readonly results: Readonly<Record<string, BatchItemResult>>;
  readonly phase: BatchPhase;
}

/** Said on a row whose item closed before its turn came. */
export const ANSWERED_ELSEWHERE = "it was answered already (a rule, a session grant or another tab)";

export function useBatchAnswers(controller: Pick<ChatController, "chat"> & Pick<RowController, "respond" | "answer" | "stop">, drafts: DraftDestinationContext | null) {
  const [held, setHeld] = useState<ReadonlyArray<HeldBatch>>([]);
  const latest = useRef({ controller, drafts });
  latest.current = { controller, drafts };
  const running = useRef(new Set<string>());
  const update = (key: string, change: (entry: HeldBatch) => HeldBatch) => setHeld((current) => current.map((entry) => (entry.batch.key === key ? change(entry) : entry)));

  /** Allow all (`included`: the rows to allow, the rest denied) or Deny all (null). */
  const answer = useCallback(async (batch: DecisionBatch, included: ReadonlySet<string> | null) => {
    if (running.current.has(batch.key)) return;
    running.current.add(batch.key);
    setHeld((current) => [...current.filter((entry) => entry.batch.key !== batch.key), { batch, results: {}, phase: { kind: "running", current: batch.rows[0]?.key ?? null } }]);
    try {
      for (const row of batch.rows) {
        update(batch.key, (entry) => ({ ...entry, phase: { kind: "running", current: row.key } }));
        const decision = included?.has(row.key) === true ? "accept" : "decline";
        const result = await answerOne(row, decision);
        update(batch.key, (entry) => ({ ...entry, results: { ...entry.results, [row.key]: result } }));
        // Taken back: the rest isn't answered either (each is back as its own card after Done).
        if (result.status === "open") break;
      }
    } finally {
      running.current.delete(batch.key);
      update(batch.key, (entry) => ({ ...entry, phase: { kind: "done" } }));
    }
  }, []);

  /** One item, as its own card would answer it. */
  const answerOne = async (row: BatchRow, decision: "accept" | "decline"): Promise<BatchItemResult> => {
    const { controller: current, drafts: context } = latest.current;
    const pending = current.chat?.pending.approvals.find((approval) => approval.requestId === row.approval.requestId);
    if (pending === undefined || !pending.live) return { status: "failed", reason: ANSWERED_ELSEWHERE };
    try {
      const failure = row.kind === "draft" ? await respondToDraft(current, context, row, assessDraft(row, context).keys, decision) : await respondToApproval(current, row, decision);
      if (failure === TAKEN_BACK) return { status: "open" };
      return failure === null ? { status: decision === "accept" ? "allowed" : "denied" } : { status: "failed", reason: failure };
    } catch (cause) {
      return { status: "failed", reason: cause instanceof Error ? cause.message : String(cause) };
    }
  };

  /** Done: the answered card leaves. */
  const dismiss = useCallback((key: string) => setHeld((current) => current.filter((entry) => entry.batch.key !== key || entry.phase.kind !== "done")), []);
  return { held, answer, dismiss };
}

/** A batch's rows as the card shows them: the target in full, one line, what a single card would ask you to confirm. */
export function batchItemViews(batch: DecisionBatch, context: { readonly drafts: DraftDestinationContext | null; readonly botFolder: string | null; readonly leadsTo?: (requestId: string) => string | null }): ReadonlyArray<BatchItemView> {
  return batch.rows.map((row): BatchItemView => {
    if (row.kind === "draft") {
      const where = assessDraft(row, context.drafts);
      const to = where.rows.filter((entry) => entry.label !== "From" && entry.label !== "As");
      const target = to.map((entry) => `${to.length > 1 || entry.label !== "To" ? `${entry.label} ` : ""}${entry.items.map((item) => item.primary).join(", ")}`).join(" · ") || where.summary;
      const { draft, request } = row;
      return {
        key: row.key,
        requestId: row.approval.requestId,
        targetLabel: "To",
        target,
        summary: draft.subject ?? (draft.body ? clampWords(draft.body, 80) : null),
        // A destination a single card would make you tap first: the row starts excluded, ticking it is that tap.
        flags: where.needsConfirm ? where.flags.map((flag) => flag.text) : [],
        needsTick: where.needsConfirm,
        detail: (
          <div className="grid gap-1.5 text-12.5">
            {draft.subject ? <p className="font-medium text-foreground">{draft.subject}</p> : null}
            {draft.body ? (
              <p className="whitespace-pre-line text-foreground" dir="auto">
                {draft.body}
              </p>
            ) : null}
            {request.input !== null ? (
              <pre className="rounded-lg bg-control px-2.5 py-2 font-mono text-12 leading-relaxed whitespace-pre-wrap break-all text-foreground" data-testid="batch-row-input">
                {request.input}
              </pre>
            ) : null}
          </div>
        ),
      };
    }
    const target = context.botFolder !== null ? folderRelativeTarget(row.detail ?? "", context.botFolder) : (row.detail ?? "");
    const outside = context.botFolder !== null && target.split("\n").some((line) => line.startsWith("/"));
    const { request } = row;
    const place = context.leadsTo?.(row.approval.requestId) ?? null;
    return {
      key: row.key,
      requestId: row.approval.requestId,
      targetLabel: target.includes("\n") ? "Paths" : "Path",
      target: visibleText(target),
      // T3's own words for a file change ("Changed files") say nothing a row doesn't.
      summary: request.prompt !== null && !/^(changed?|edit|write)\s+files?\.?$/i.test(request.prompt.trim()) && !request.prompt.includes(target) ? request.prompt : null,
      flags: [...(outside ? ["Outside the Bot's folder"] : []), ...(place === null ? [] : [`A link leads to ${visibleText(place)}`])],
      needsTick: false,
      detail: (
        <div className="grid gap-1.5 text-12.5">
          {row.note === FILE_CONTENT_NOTE ? <p>{row.note}</p> : null}
          {request.input !== null ? (
            <div className="grid gap-1">
              <span className="text-12 text-muted-foreground">{request.inputLabel}</span>
              <pre className="rounded-lg bg-control px-2.5 py-2 font-mono text-12 leading-relaxed whitespace-pre-wrap break-all text-foreground" data-testid="batch-row-input">
                {request.input}
              </pre>
            </div>
          ) : (
            <p>The provider sent no arguments with this request.</p>
          )}
        </div>
      ),
    };
  });
}

/** The card's icon and app chip. */
export function batchLook(batch: DecisionBatch): { readonly title: string; readonly icon: "file" | "email" | "message"; readonly app: ConnectorApp | null } {
  const first = batch.rows[0];
  if (first?.kind === "draft") return { title: batchTitle(batch), icon: first.draft.kind === "message" ? "message" : "email", app: first.draft.app };
  return { title: batchTitle(batch), icon: "file", app: null };
}

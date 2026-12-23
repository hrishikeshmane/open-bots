/**
 * The chat screen's rows: bot-kit's feed deriver (`createBotFeedDeriver`, the one bot-web's chats
 * use), narrowed to what this v1 shows, and the phone's rule for answering an approval card.
 *
 * The phone offers the deriver's own Allow once only for what it shows exactly: a live, plain
 * approval whose target is an exact command or file change (bot-kit status `cardTarget`, the rule
 * `openbots answer` uses: "allow only what you saw"). Anything else (no target, an app's action, a
 * cut or masked target, a draft to edit, a form-style approval) offers Deny with "Answer this on your
 * computer", where bot-web's full card lives. Denying never widens anything. "Allow this session"
 * stays on the computer (it needs the handoff ledger's word that the run is the owner's).
 */
import type { ApprovalAction, BotFeedRow } from "@open-bots/bot-kit/chat";
import type { CardTarget } from "@open-bots/bot-kit/status";

const SHOWN = new Set<BotFeedRow["kind"]>(["caption", "user", "assistant", "worked", "steps", "chip", "approval", "question", "draft", "outcome", "error", "pending", "secret"]);

export type PhoneRow = Extract<BotFeedRow, { readonly kind: "caption" | "user" | "assistant" | "worked" | "steps" | "chip" | "approval" | "question" | "draft" | "outcome" | "error" | "pending" | "secret" }>;

export function phoneRows(rows: ReadonlyArray<BotFeedRow>): ReadonlyArray<PhoneRow> {
  return rows.filter((row): row is PhoneRow => SHOWN.has(row.kind));
}

export const ON_COMPUTER = "Answer this on your computer, where you can see everything it would do.";

export interface PhoneApproval {
  readonly actions: ReadonlyArray<ApprovalAction>;
  /** Why some or all of the card's answers aren't here, or null. */
  readonly note: string | null;
}

/** What the phone offers on an approval row (see the header); `target`: bot-kit `cardTarget` for its request. */
/** `waits`: it was allowed, and waits for a command to end: what is left to say is Deny. */
export function phoneApproval(row: Extract<BotFeedRow, { readonly kind: "approval" }>, target: CardTarget | null, waits = false): PhoneApproval {
  if (row.ended !== null || !row.approval.live) return { actions: [], note: row.ended ?? "This request ended before anyone answered it." };
  const deny = row.actions.filter((action) => action.decision === "decline");
  const plain = row.via === "approval" && (row.editable ?? null) === null;
  const shownExactly = target !== null && target.exact && (target.kind === "command" || target.kind === "files");
  if (!plain || !shownExactly) return { actions: deny, note: ON_COMPUTER };
  if (waits) return { actions: deny, note: row.note };
  return { actions: row.actions.filter((action) => action.decision === "accept" || action.decision === "decline"), note: row.note };
}

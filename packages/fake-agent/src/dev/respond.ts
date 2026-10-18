/**
 * Answers a script's requests headlessly, the way a user would in the UI:
 * approvals (`t3.respond`), questions (`t3.answer`) and secret cards
 * (`t3.answerSecret`) of the adapter's script client. Pure bookkeeping;
 * smoke.ts sends them.
 */
import type { ApprovalDecision } from "@open-bots/t3-adapter/types";

import type { QaResponses } from "../script/types.ts";
import type { ViewLike } from "./projection.ts";

/** The value smoke saves for secret cards. It must never show up in a fixture. */
export const FAKE_SECRET_VALUE = "fake-secret-value-0d6e";

export type Decision = ApprovalDecision;

export type ResponseAction =
  | { readonly type: "approval"; readonly requestId: string; readonly decision: Decision }
  | { readonly type: "answers"; readonly requestId: string; readonly answers: Readonly<Record<string, string>> }
  | { readonly type: "secret"; readonly turnItemId: string; readonly answer: { readonly save: string } | "decline" };

const pick = <T>(list: ReadonlyArray<T> | undefined, index: number, fallback: T): T =>
  list === undefined || list.length === 0 ? fallback : (list[Math.min(index, list.length - 1)] ?? fallback);

export class Responder {
  readonly respond: QaResponses;
  readonly answered = new Set<string>();
  approvals = 0;
  questions = 0;
  secrets = 0;

  constructor(respond: QaResponses = {}) {
    this.respond = respond;
  }

  /** The actions to send for requests that are pending in `view` and not yet answered. */
  next(view: ViewLike): ReadonlyArray<ResponseAction> {
    const actions: Array<ResponseAction> = [];
    for (const request of view.requests) {
      if (request.status !== "pending" || this.answered.has(request.id)) continue;
      if (request.kind === "user_input") {
        const item = view.items.find((candidate) => candidate.type === "user_input_request" && candidate.requestId === request.id);
        // The item can trail the request by an event; answer once it is visible.
        if (item === undefined) continue;
        const answers: Record<string, string> = {};
        for (const question of item.questions ?? []) {
          const first = question.options[0];
          answers[question.id] = this.respond.answers?.[question.id] ?? first?.value ?? first?.label ?? "fake answer";
        }
        this.answered.add(request.id);
        this.questions += 1;
        actions.push({ type: "answers", requestId: request.id, answers });
      } else if (request.kind !== "auth_refresh" && request.kind !== "dynamic_tool_call") {
        this.answered.add(request.id);
        actions.push({ type: "approval", requestId: request.id, decision: pick(this.respond.approvals, this.approvals, "accept") });
        this.approvals += 1;
      }
    }
    for (const item of view.items) {
      if (item.type !== "secret_request" || item.secretStatus !== "pending" || this.answered.has(item.id)) continue;
      this.answered.add(item.id);
      const choice = pick(this.respond.secrets, this.secrets, "save");
      this.secrets += 1;
      actions.push({ type: "secret", turnItemId: item.id, answer: choice === "save" ? { save: FAKE_SECRET_VALUE } : "decline" });
    }
    return actions;
  }
}

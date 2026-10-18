/** Checks a finished run against a script's `qa[].expect` block. */
import type { QaExpect } from "../script/types.ts";
import { summarize, type ViewLike } from "./projection.ts";

export interface TurnStats {
  readonly streamingEvents: number;
  readonly approvals: number;
  readonly questions: number;
  readonly secrets: number;
}

/** Returns one message per unmet expectation (empty = pass). */
export function checkExpect(view: ViewLike, stats: TurnStats, expect: QaExpect): ReadonlyArray<string> {
  const summary = summarize(view);
  const failures: Array<string> = [];
  const wantRun = expect.run ?? "completed";
  if (summary.runStatus !== wantRun) failures.push(`run ended ${summary.runStatus ?? "never"}, expected ${wantRun}`);
  for (const type of expect.items ?? []) {
    if (!summary.itemTypes.includes(type)) failures.push(`no ${type} item`);
  }
  for (const type of expect.absent ?? []) {
    if (summary.itemTypes.includes(type)) failures.push(`unexpected ${type} item`);
  }
  for (const tool of expect.tools ?? []) {
    if (!summary.tools.includes(tool)) failures.push(`no dynamic_tool ${tool} (saw ${summary.tools.join(", ") || "none"})`);
  }
  for (const tool of expect.linked ?? []) {
    if (!summary.linkedApprovals.includes(tool)) {
      failures.push(`no approval linked to ${tool} by native tool-call id`);
    }
  }
  const counts = [
    ["approvals", expect.approvals, stats.approvals],
    ["questions", expect.questions, stats.questions],
    ["secrets", expect.secrets, stats.secrets],
  ] as const;
  for (const [label, want, got] of counts) {
    if (want !== undefined && want !== got) failures.push(`answered ${got} ${label}, expected ${want}`);
  }
  for (const text of expect.text ?? []) {
    if (!summary.text.includes(text)) failures.push(`assistant text lacks ${JSON.stringify(text)}`);
  }
  for (const text of expect.notText ?? []) {
    if (summary.text.includes(text)) failures.push(`assistant text contains ${JSON.stringify(text)}`);
  }
  return failures;
}

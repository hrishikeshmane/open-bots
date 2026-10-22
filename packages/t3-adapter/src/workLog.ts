/**
 * T3's work-log summary ("Read 3 files and ran 2 commands") over our plain step lines
 * (simplify-v04 change 6): `summarizeToolGroup` from client-runtime, fed the few fields it reads.
 * The chat's steps are bot-kit `StepRow`s; this takes only their kind, label, code part and
 * outcome, so the adapter needs nothing of bot-kit.
 */
import { summarizeToolGroup, type WorkLogPresentationEntry } from "@t3tools/client-runtime/work-log/presentation";

/** One step line as the summary needs it (bot-kit `StepRow`'s icon, label, mono, status, app). */
export interface WorkStepInput {
  readonly id: string;
  /** bot-kit `StepIcon`: thought, command, edit, search, web, browser, read, tool, app, t3, helper, approval, question, compaction, unknown. */
  readonly kind: string;
  readonly label: string;
  /** The code part (a program, a file, a pattern). */
  readonly mono: string | null;
  readonly failed: boolean;
  /** A connector step's app (counted as "Used <app> integration"). */
  readonly app: { readonly slug: string; readonly label: string } | null;
  /** An edit's files: each one counts ("changed 2 files"); else the code part is the one file. */
  readonly files?: ReadonlyArray<string>;
}

const EPOCH = "1970-01-01T00:00:00.000Z";

function toEntry(step: WorkStepInput): WorkLogPresentationEntry {
  const base = { id: step.id, createdAt: EPOCH, label: step.label, ...(step.failed ? { toolLifecycleStatus: "failed" as const } : { toolLifecycleStatus: "completed" as const }) };
  switch (step.kind) {
    case "thought":
      return { ...base, tone: "thinking", itemType: "reasoning" };
    case "command":
      return { ...base, tone: "tool", itemType: "command_execution", command: step.mono ?? step.label };
    case "edit":
      return { ...base, tone: "tool", itemType: "file_change", ...(step.files && step.files.length > 0 ? { changedFiles: step.files } : step.mono ? { changedFiles: [step.mono] } : {}) };
    case "read":
      return { ...base, tone: "tool", requestKind: "file-read" };
    case "search":
      return { ...base, tone: "tool", itemType: "file_search" };
    case "web":
      return { ...base, tone: "tool", itemType: "web_search" };
    case "browser":
      // The Bot's own browser: T3 counts its preview_* tools as the browser ("Used browser 2 times"), not a web search.
      return { ...base, tone: "tool", itemType: "dynamic_tool", toolTitle: "preview_navigate" };
    case "app":
      return step.app ? { ...base, tone: "tool", itemType: "dynamic_tool", toolSource: { key: step.app.slug, name: step.app.label, kind: "integration" } } : { ...base, tone: "tool", itemType: "dynamic_tool" };
    case "approval":
      return { ...base, tone: "info", itemType: "approval_request" };
    case "question":
      return { ...base, tone: "info", itemType: "user_input_request" };
    default:
      return { ...base, tone: "tool", itemType: "dynamic_tool", toolTitle: step.label };
  }
}

/** T3's one line for consecutive steps ("Read 3 files and ran 2 commands"), and whether one failed. */
export function summarizeWorkSteps(steps: ReadonlyArray<WorkStepInput>): { readonly summary: string; readonly hasFailure: boolean } {
  return summarizeToolGroup(steps.map(toEntry));
}

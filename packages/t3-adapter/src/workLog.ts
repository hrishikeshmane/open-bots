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
  /**
   * It never ran: the person said no to it ("declined"), a Stop cancelled it while it asked
   * ("stopped"), or the provider refused it before it started ("refused": a lock-down, a deny rule).
   */
  readonly declined?: "declined" | "stopped" | "refused" | null;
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

/** What a step that never ran was ("a command", "an edit", "an action"), counted. */
function notRunNoun(kind: string, count: number): string {
  const [one, many] = kind === "command" ? ["a command", "commands"] : kind === "edit" ? ["an edit", "edits"] : ["an action", "actions"];
  return count === 1 ? one : `${count} ${many}`;
}

/**
 * Steps that never ran, as clauses ("declined a command", "didn't run 2 edits", "couldn't run a command"). T3 would count a
 * declined command as one it ran ("ran 1 command"): on a refused `rm -rf` that line is the one a
 * person reads to know whether it ran.
 */
function notRunClauses(steps: ReadonlyArray<WorkStepInput>): string[] {
  const counts = new Map<string, number>();
  for (const step of steps) {
    if (!step.declined) continue;
    const noun = step.kind === "command" || step.kind === "edit" ? step.kind : "other";
    const key = `${step.declined}:${noun}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].map(([key, count]) => {
    const [how, noun] = key.split(":") as [string, string];
    return `${how === "declined" ? "declined" : how === "refused" ? "couldn't run" : "didn't run"} ${notRunNoun(noun, count)}`;
  });
}

/** T3's one line for consecutive steps ("Read 3 files and ran 2 commands"), and whether one failed. */
export function summarizeWorkSteps(steps: ReadonlyArray<WorkStepInput>): { readonly summary: string; readonly hasFailure: boolean } {
  const ran = steps.filter((step) => !step.declined);
  const notRun = notRunClauses(steps);
  if (notRun.length === 0) return summarizeToolGroup(steps.map(toEntry));
  // A no is the person's choice, never a failure.
  const done = ran.length === 0 ? { summary: "", hasFailure: false } : summarizeToolGroup(ran.map(toEntry));
  const clauses = done.summary === "" ? notRun : [done.summary, ...notRun];
  const last = clauses.at(-1)!;
  const joined = clauses.length === 1 ? last : `${clauses.slice(0, -1).join(", ")}${clauses.length > 2 || / and /.test(clauses[0]!) ? "," : ""} and ${last}`;
  return { summary: `${joined.charAt(0).toUpperCase()}${joined.slice(1)}`, hasFailure: done.hasFailure };
}

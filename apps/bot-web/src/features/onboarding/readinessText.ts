/** The readiness report in words: the verdict sentence and the "N of M ready" line. */
import { setupWizard, wizardTitle, type ReadinessCheck, type ReadinessReport } from "@open-bots/bot-kit/readiness";

const titles = (items: ReadonlyArray<ReadinessCheck>) => items.map((item) => item.title).join(", ");

/** One sentence: can Bots run, and if not, what stands in the way (or what cannot be verified). */
export function readinessVerdict(report: Pick<ReadinessReport, "blocked" | "unverified" | "attention">): string {
  if (report.blocked.length > 0) return `Bots can't run yet: ${titles(report.blocked)} ${report.blocked.length === 1 ? "needs" : "need"} attention.`;
  if (report.unverified.length > 0) return `Not confirmed yet: ${titles(report.unverified)} ${report.unverified.length === 1 ? "is" : "are"} unverified.`;
  return report.attention > 0 ? "Bots can run on this server; a few things are worth a look." : "Bots can run on this server.";
}

/**
 * Home's line while something keeps Bots from running (QA v0.4 B8), in the setup wizard's words:
 * the first thing to do as the wizard titles it ("Next: Sign your Bots in to Claude"), or
 * "Checking…" while that is still being answered. No counts and no check names from Diagnostics.
 */
export function setupNextLine(report: Pick<ReadinessReport, "checks" | "blocked" | "unverified">): string {
  const wizard = setupWizard(report);
  const step = wizard.steps[wizard.current];
  if (step !== undefined && step.id !== "first-bot" && step.rows.length > 0) {
    if (step.state === "checking") return "Checking…";
    const row = step.rows.find((check) => check.status === "error" || check.status === "todo") ?? step.rows[0]!;
    return `Next: ${wizardTitle(row)}`;
  }
  // What the wizard leaves to Diagnostics (the server's own checks).
  const first = report.blocked[0];
  return first === undefined ? "Checking…" : `Next: ${wizardTitle(first)}`;
}

/**
 * "4 of 8 ready · 1 needs you": only what keeps Bots from running needs you, the count the setup
 * wizard shows (QA MVP: "5 need you" beside one blocker); the rest is "3 to look at".
 */
export function readinessSummary(report: Pick<ReadinessReport, "done" | "total" | "attention" | "blocked">): string {
  const needing = report.blocked.length;
  const look = Math.max(0, report.attention - needing);
  const tail = needing > 0 ? ` · ${needing} need${needing === 1 ? "s" : ""} you` : look > 0 ? ` · ${look} to look at` : "";
  return `${report.done} of ${report.total} ready${tail}`;
}

/** "2026-10-14 09:46 UTC · -long-project-dir/eaa9….jsonl" → the time and the last path segment (the full text is the title). */
export function itemTail(item: string): string {
  const split = item.lastIndexOf(" · ");
  const head = split === -1 ? "" : item.slice(0, split + 3);
  const rest = split === -1 ? item : item.slice(split + 3);
  if (!rest.includes("/") || / in \//.test(rest)) return item;
  const last = rest.split("/").filter(Boolean).at(-1) ?? rest;
  return `${head}…/${last}`;
}

/** The readiness report in words: the verdict sentence and the "N of M ready" line. */
import { isLockedDownCheck } from "@open-bots/bot-kit/bots";
import { isProviderCheck, setupScreen, wizardTitle, type ReadinessCheck, type ReadinessReport } from "@open-bots/bot-kit/readiness";

const titles = (items: ReadonlyArray<ReadinessCheck>) => items.map((item) => item.title).join(", ");

/** One sentence: can Bots run, and if not, what stands in the way (or what cannot be verified). */
export function readinessVerdict(report: Pick<ReadinessReport, "blocked" | "unverified" | "attention">): string {
  if (report.blocked.length > 0) return `Bots can't run yet: ${titles(report.blocked)} ${report.blocked.length === 1 ? "needs" : "need"} attention.`;
  if (report.unverified.length > 0) return `Not confirmed yet: ${titles(report.unverified)} ${report.unverified.length === 1 ? "is" : "are"} unverified.`;
  return report.attention > 0 ? "Bots can run on this server; a few things are worth a look." : "Bots can run on this server.";
}

/**
 * Home's line while something keeps Bots from running (QA v0.4 B8), in the setup screen's words:
 * "Next: Connect Claude", the one other thing it shows, or "Checking…" while that is still being
 * answered. No counts and no check names from Diagnostics.
 */
export function setupNextLine(report: Pick<ReadinessReport, "checks" | "blocked" | "unverified">): string {
  const screen = setupScreen(report);
  if (screen.kind === "claude") return "Next: Connect Claude";
  if (screen.kind === "fix") return `Next: ${wizardTitle(screen.check)}`;
  // What the setup screen leaves to Diagnostics (the server's own checks).
  const first = report.blocked[0];
  return first === undefined ? "Checking…" : `Next: ${wizardTitle(first)}`;
}

/**
 * The sidebar's and Home's row while something keeps Bots from running: "Finish setting up · Next: …",
 * or, while every Bot is locked down (more Bots than OpenBots can keep apart: nothing to set up), the
 * lock-down's own short name and what to do. Both open /welcome, the setup screen that says the same.
 */
export function setupRowWords(report: Pick<ReadinessReport, "checks" | "blocked" | "unverified">): { readonly lead: string; readonly next: string } {
  const screen = setupScreen(report);
  // Short: the sidebar's row is about 30 characters wide; the screen it opens says the rest.
  if (screen.kind === "fix" && isLockedDownCheck(screen.check)) return { lead: "Too many Bots", next: "Delete one" };
  return { lead: "Finish setting up", next: setupNextLine(report) };
}

/**
 * Optional: what comes after Bots can run (Push to your phone, the first Bot), not what they need.
 * It counts only while it reports a problem (a push that fails, a Bot on a model this computer
 * lacks); not set up yet, or fine, it's no "1 to look at".
 */
const optional = (check: ReadinessCheck) => check.group === "next" && !check.blocking;
const counts = (check: ReadinessCheck) => check.status !== "off" && (!optional(check) || check.status === "error" || check.status === "warning");
const wantsYou = (check: ReadinessCheck) => check.status === "error" || check.status === "warning" || check.status === "todo" || check.status === "unknown";

/** "1 needs you", "2 to look at", or "": only what keeps Bots from running needs you. */
function attentionText(checks: ReadonlyArray<ReadinessCheck>, blocked: ReadonlyArray<ReadinessCheck>): string {
  const needing = blocked.length;
  const look = Math.max(0, checks.filter(wantsYou).length - needing);
  return needing > 0 ? `${needing} need${needing === 1 ? "s" : ""} you` : look > 0 ? `${look} to look at` : "";
}

/**
 * Diagnostics' line, "4 of 8 ready · 1 needs you": what its list shows, counted as the setup
 * wizard counts (QA MVP: "5 need you" beside one blocker). Optional checks stay out unless they
 * report a problem. The providers' checks are Settings › Models and usage's (ReadinessChecklist
 * leaves them out), so they are counted there, and the line says so when one wants you.
 */
export function readinessSummary(report: Pick<ReadinessReport, "checks" | "blocked">): string {
  const counted = report.checks.filter(counts);
  const shown = counted.filter((check) => !isProviderCheck(check));
  const providers = counted.filter(isProviderCheck);
  const here = attentionText(shown, report.blocked.filter((check) => !isProviderCheck(check)));
  const there = attentionText(providers, report.blocked.filter(isProviderCheck));
  const tail = [here, there === "" ? "" : `${there} in Models and usage`].filter((part) => part !== "");
  const ok = shown.filter((check) => check.status === "ok").length;
  // Every check here passes and the one to look at is elsewhere: say so, not "5 of 5 ready · 1 to look at" (QA).
  const head = ok === shown.length && shown.length > 0 ? (here === "" && tail.length > 0 ? `All ${ok} ready here` : `All ${ok} ready`) : `${ok} of ${shown.length} ready`;
  return [head, ...tail].join(" · ");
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

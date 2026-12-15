/**
 * The setup wizard (simplify-v04 change 7): the readiness report as three steps, Connect → Sign
 * Bots in → First Bot, shown only while something blocks Bots. `openbots setup` handles the
 * machine; the web wizard shows what is left of it, one step at a time, and folds what passed.
 * The full checklist stays in Settings › Advanced › Diagnostics.
 */
import type { ReadinessCheck, ReadinessReport } from "./reportTypes.ts";
import { SAFETY_CHECK_IDS } from "./safetyChecks.ts";

export type SetupStepId = "connect" | "sign-in" | "first-bot";

/** done: nothing left · checking: only waiting on an answer · current: needs the user · todo: after the current one. */
export type SetupStepState = "done" | "checking" | "current" | "todo";

export interface SetupStep {
  readonly id: SetupStepId;
  readonly title: string;
  readonly state: SetupStepState;
  /** What this step shows: the checks that block or can't be verified, and a safety check that warns. */
  readonly rows: ReadonlyArray<ReadinessCheck>;
}

export interface SetupWizard {
  readonly steps: ReadonlyArray<SetupStep>;
  /** The first step that isn't done; `steps.length` when all are. */
  readonly current: number;
  /** Connect or Sign Bots in isn't done: the wizard has something to show (a missing first Bot alone doesn't open it). */
  readonly needed: boolean;
  /** Every blocking check has answered (none pending): safe to decide whether to show the wizard. */
  readonly settled: boolean;
  /** The checks that passed, for "N checks passed ›". */
  readonly passed: ReadonlyArray<ReadinessCheck>;
}

export const SETUP_STEP_TITLES: Readonly<Record<SetupStepId, string>> = {
  connect: "Connect",
  "sign-in": "Sign Bots in",
  "first-bot": "First Bot",
};

/** One line under the wizard's title; Connect's rows speak for themselves. */
export const SETUP_STEP_LINES: Readonly<Record<SetupStepId, string | undefined>> = {
  connect: undefined,
  // The launcher points the Bots' Claude at the owner's login only (CLAUDE_SECURESTORAGE_CONFIG_DIR).
  "sign-in": "Your Bots use your own Claude Code sign-in and provider, never its hooks, tools or other settings.",
  "first-bot": "OpenBot is your assistant. One tap makes it and opens its chat.",
};

/** Plainer titles in the wizard than the checklist's (no plumbing words). */
const WIZARD_TITLES: Readonly<Record<string, string>> = {
  server: "Reach your computer",
  control: "Connect this browser to your computer",
  "bots-instance": "Set up your Bots' own Claude",
  "bots-login": "Sign your Bots in to Claude",
  mcp: "Tools from other apps",
  executor: "Apps",
  sandbox: "Sandbox for Bots' commands",
  "first-bot": "Create your first Bot",
};

export function wizardTitle(check: ReadinessCheck): string {
  // "Your Bots" once there is one: only the to-do reads "Create your first Bot".
  if (check.id === "first-bot" && check.status !== "todo") return check.title;
  return WIZARD_TITLES[check.id] ?? check.title;
}

const stepOf = (check: ReadinessCheck): SetupStepId | null => {
  if (check.id === "bots-login") return "sign-in";
  if (check.id === "first-bot") return "first-bot";
  // The server's own providers, its version and push never hold setup (Diagnostics has them).
  if (check.group === "providers" || check.id === "version" || check.id === "push") return null;
  return "connect";
};

const failing = (check: ReadinessCheck) => check.status === "error" || check.status === "todo";
const waiting = (check: ReadinessCheck) => check.status === "pending";
/** Blocking and not answered yes: error, todo, pending, or unknown (an unverified login is never ready). */
const holds = (check: ReadinessCheck) => check.blocking && (failing(check) || waiting(check) || check.status === "unknown");
/** A safety cue (simplify-v04 §6 row 12): a sandbox that is off or broken shows in the wizard, never only in Advanced. */
const safetyLook = (check: ReadinessCheck) => SAFETY_CHECK_IDS.has(check.id) && (check.status === "warning" || check.status === "error");

export function setupWizard(report: Pick<ReadinessReport, "checks">): SetupWizard {
  const ids: ReadonlyArray<SetupStepId> = ["connect", "sign-in", "first-bot"];
  let currentFound = false;
  let current = ids.length;
  const steps = ids.map((id, index): SetupStep => {
    const mine = report.checks.filter((check) => stepOf(check) === id);
    // No Bots yet is the first-bot step's own "todo" (never blocking in the report).
    const open = id === "first-bot" ? mine.filter((check) => check.status === "todo") : mine.filter(holds);
    // What fails outright first (a red sandbox before a Set up click), then the rest, then safety warnings.
    const rank = (check: ReadinessCheck) => (check.status === "error" ? 0 : 1);
    const rows = [...open.toSorted((a, b) => rank(a) - rank(b)), ...mine.filter((check) => !open.includes(check) && safetyLook(check))];
    let state: SetupStepState;
    if (open.length === 0) state = "done";
    else if (currentFound) state = "todo";
    else {
      currentFound = true;
      current = index;
      state = open.every(waiting) ? "checking" : "current";
    }
    return { id, title: SETUP_STEP_TITLES[id], state, rows };
  });
  return {
    steps,
    current,
    needed: steps[0]!.state !== "done" || steps[1]!.state !== "done",
    settled: !report.checks.some((check) => check.blocking && waiting(check)),
    passed: report.checks.filter((check) => check.status === "ok" && check.group !== "providers"),
  };
}

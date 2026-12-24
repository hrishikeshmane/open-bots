/**
 * The readiness blocker that stops a Bot's sessions, in the chat's words (botRunBlocker), and the
 * sandbox words the sandbox check and the blocker share.
 */
import type { RunBlocker } from "./runFailure.ts";
import type { ReadinessReport } from "./reportTypes.ts";
import { LOCKED_DOWN_HINT, LOCKED_DOWN_SUMMARY } from "../bots/capacity.ts";

/**
 * The sandbox row's summary when AppArmor blocks it (the launcher sent a SandboxFix). Claude Code
 * starts all the same where a bwrap is found, and refuses each command itself; it refuses to start
 * only with no bwrap at all (measured on 2.1.352).
 */
export const SANDBOX_APPARMOR_SUMMARY = "Bots can't run commands: this computer's AppArmor blocks their sandbox.";

/**
 * The sandbox row's summary when OpenBots' folder is too deep for the sandbox (the launcher's
 * `botTmpTooLong` line in `missing`): no tool fixes a path, only a shorter folder does.
 */
export const SANDBOX_FOLDER_TOO_LONG_SUMMARY = "Bots can't run commands: the folder OpenBots keeps its data in is too deep for their sandbox.";

/**
 * The sandbox row's summary when the launcher's trial found that Claude Code's own seccomp stage
 * can't start inside the sandbox (its NESTED_USERNS_REFUSED line in `missing`): AppArmor gives the
 * sandbox's commands no capabilities, so every command a Bot runs fails. No tool or step fixes it.
 */
export const SANDBOX_NESTED_USERNS_SUMMARY = "Bots can't run commands on this computer: its AppArmor keeps Claude Code's sandbox from starting them.";

/**
 * The sandbox row's summaries when the bwrap Claude Code would run for the Bots' commands is a
 * distribution's below 0.12.0, or one that doesn't say its version (the launcher's
 * oldClaudeBwrapProblem). The Bots' settings refuse every command meanwhile; they still answer.
 */
export const SANDBOX_OLD_BWRAP_SUMMARY = "Bots can't run commands: the sandbox tool Claude Code would run them in has a known flaw (bubblewrap older than 0.12.0, CVE-2026-87766).";
export const SANDBOX_UNREAD_BWRAP_SUMMARY = "Bots can't run commands: the sandbox tool Claude Code would run them in doesn't say its version, so it may have a known flaw (CVE-2026-87766).";
/** Either of those two. */
export const isRefusedBwrapSummary = (summary: string): boolean => summary === SANDBOX_OLD_BWRAP_SUMMARY || summary === SANDBOX_UNREAD_BWRAP_SUMMARY;

/**
 * The sandbox row's summary when the launcher's check of the tools ran out of time (`sandbox.timedOut`):
 * nothing is known to be missing. Bots still run no command until a check has passed.
 */
export const SANDBOX_TIMED_OUT_SUMMARY = "Your Bots can't run commands yet: checking their sandbox took too long. This computer may be busy.";

/** The launcher's words for a bwrap whose version it could not read (sandbox.mjs refusedBwrapWords). */
export const UNREAD_BWRAP_MARK = "doesn't say its version";

/** The words of the launcher's oldClaudeBwrapProblem line this side reads it by (sandbox.mjs OLD_CLAUDE_BWRAP_MARK). */
export const OLD_BWRAP_MARK = "and Claude Code runs it for the Bots' commands";

/** The words of the launcher's NESTED_USERNS_REFUSED line this side reads it by. */
export const NESTED_USERNS_MARK = "can't make a user namespace of their own with capabilities";

/** Where the guide explains it. */
export const NESTED_USERNS_GUIDE = "docs/guide/troubleshooting.md, \"Every command a Bot runs fails\"";

/** The first sentence of a sandbox row's hint: what to do, without the launcher's line after it. */
export const firstSentence = (text: string | null): string => (text ?? "").split(/(?<=\.) /u)[0] ?? "";

// ---- run failures a readiness blocker explains (QA-045) ---------------------------------------
// RunBlocker and explainRunFailure live in runFailure.ts (no imports), so the chat feed and the
// roster can use them without pulling in the control client.

/** Blockers of Bot sessions themselves (the server and launcher checks stop everything, not a run). */
const RUN_BLOCKERS = ["sandbox", "bots-instance", "bots-login", "mcp"];

/**
 * The launcher's status word and next step for missing sandbox tools, as `openbots` prints them
 * (`[openbots] … (TOOLS_MISSING)`, apps/openbots/src/statusWords.mjs; docs/guide/troubleshooting.md
 * "Status words"): the chat says the same thing as the launcher (H7). A test holds it to the launcher's.
 */
export const SANDBOX_TOOLS_STATUS = "Install bubblewrap and socat, or run `openbots tools install` (docs/guide/sandbox-without-root.md). (TOOLS_MISSING)";

/**
 * The readiness blocker that stops Bot sessions on the bots instance, if any; the sandbox first:
 * with it required and missing, Claude refuses to start a session, and T3 reports that as a
 * login failure ("Claude could not authenticate… run claude auth login"), or since 0.1.15 as its
 * own "The provider could not start this turn…" (runFailure.ts). The sandbox's words are the
 * launcher's: `openbots status` says "the sandbox isn't ready", and missing tools are TOOLS_MISSING.
 */
export function botRunBlocker(report: Pick<ReadinessReport, "blocked"> | null, since: Readonly<Record<string, string>> = {}): RunBlocker | null {
  if (report === null) return null;
  // A sign-in Claude refused is learned from the failed turn itself, whose card already says to sign in again in its own words.
  const blocked = RUN_BLOCKERS.map((id) => report.blocked.find((item) => item.id === id && item.action !== "sign-in-again")).find((item) => item !== undefined);
  if (!blocked) return null;
  // When readiness first reported it (`trackBlockerSince`): only failures from then on are its (R3-013).
  const from = since[blocked.id] ?? null;
  if (blocked.id === "sandbox" && blocked.summary === LOCKED_DOWN_SUMMARY) {
    // Every Bot locked down (too many to keep apart): what to do, not the sandbox's install words.
    return { checkId: "sandbox", title: "Too many Bots to keep apart", message: `${LOCKED_DOWN_SUMMARY} ${LOCKED_DOWN_HINT}`, details: null, action: blocked.action, since: from };
  }
  if (blocked.id === "sandbox" && blocked.summary === SANDBOX_FOLDER_TOO_LONG_SUMMARY) {
    return { checkId: "sandbox", title: "The sandbox isn't ready", message: `${SANDBOX_FOLDER_TOO_LONG_SUMMARY} ${firstSentence(blocked.hint).replaceAll("`", "")}`, details: null, action: blocked.action, since: from };
  }
  if (blocked.id === "sandbox" && blocked.summary === SANDBOX_NESTED_USERNS_SUMMARY) {
    return { checkId: "sandbox", title: "Bots can't run commands here", message: `${SANDBOX_NESTED_USERNS_SUMMARY} See ${NESTED_USERNS_GUIDE}.`, details: null, action: blocked.action, since: from };
  }
  if (blocked.id === "sandbox" && blocked.summary === SANDBOX_TIMED_OUT_SUMMARY) {
    return { checkId: "sandbox", title: "The sandbox isn't ready", message: `${SANDBOX_TIMED_OUT_SUMMARY} Run ${blocked.commands[0] ?? "openbots setup"} on it to check again.`, details: null, action: blocked.action, since: from };
  }
  if (blocked.id === "sandbox" && isRefusedBwrapSummary(blocked.summary)) {
    const step = blocked.commands[0] ?? null;
    const next = step === null ? firstSentence(blocked.hint).replaceAll("`", "") : `Run ${step} once on the computer your Bots run on, then try again.`;
    return { checkId: "sandbox", title: "Bots can't run commands here", message: `${blocked.summary} ${next}`, details: null, action: blocked.action, since: from };
  }
  if (blocked.id === "sandbox") {
    // Missing or flawed tools: the command the sandbox check offers (`openbots tools install`, or the
    // dev checkout's). Anything else (macOS's sandbox failing its check) points at the check itself.
    const install = blocked.commands.find((command) => /\btools install$/u.test(command)) ?? null;
    const appArmorStep = blocked.summary === SANDBOX_APPARMOR_SUMMARY ? (blocked.commands[0] ?? null) : null;
    if (appArmorStep !== null) {
      return {
        checkId: "sandbox",
        title: "The sandbox isn't ready",
        message: `Bots can't run commands until the sandbox is ready: this computer's AppArmor blocks it. Run ${appArmorStep} once on the computer your Bots run on, then try again.`,
        details: null,
        action: blocked.action,
        since: from,
      };
    }
    return {
      checkId: "sandbox",
      title: "The sandbox isn't ready",
      message:
        install !== null
          ? `Bots can't start until the sandbox is ready. Install bubblewrap and socat, or run ${install} on the computer your Bots run on, then try again.`
          : "Bots can't start until the sandbox is ready. See Settings › Computer › Sandbox and tools.",
      details: install !== null ? SANDBOX_TOOLS_STATUS : null,
      action: blocked.action,
      since: from,
    };
  }
  const summary = blocked.summary.trim().replace(/[.\s]+$/u, "");
  return { checkId: blocked.id, title: blocked.title, message: `${blocked.title}: ${summary}. See Settings › ${blocked.id === "mcp" ? "Computer › Sandbox and tools" : "Models and usage"}.`, action: blocked.action, since: from };
}

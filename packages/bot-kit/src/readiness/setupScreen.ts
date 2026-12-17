/**
 * The one setup screen (bot-web `/welcome`): only what still keeps Bots from running, one thing at
 * a time, from the readiness report, most basic first: reaching your computer, then the commands'
 * safety check (without it no Bot starts, and a sign-in can't be seen to work), then Claude (the
 * "Connect Claude" card: install, sign in), then anything else that blocks. When nothing blocks
 * there is no screen: the first Bot's chat opens.
 */
import type { ClaudeSetupState } from "../control/claudeSetup.ts";
import type { ReadinessCheck, ReadinessReport } from "./reportTypes.ts";
import type { BotsClaudeNeed } from "./openBotStart.ts";

export type SetupScreen =
  /** Still waiting on an answer: nothing to show yet. */
  | { readonly kind: "checking" }
  /** Nothing blocks, and a Bot exists or OpenBot is being made: go to the chat. */
  | { readonly kind: "ready" }
  /** The Connect Claude card. */
  | { readonly kind: "claude" }
  /** One other thing blocks, with its one action. */
  | { readonly kind: "fix"; readonly check: ReadinessCheck };

const REACH = new Set(["server", "control"]);
const CLAUDE = new Set(["bots-instance", "bots-login"]);
// The server's own providers, its version and push never hold setup (Diagnostics has them).
const counts = (check: ReadinessCheck) => check.group !== "providers" && check.id !== "version" && check.id !== "push" && check.id !== "first-bot";
const pending = (check: ReadinessCheck) => check.status === "pending";
const holds = (check: ReadinessCheck) => check.blocking && (check.status === "error" || check.status === "todo" || check.status === "unknown" || pending(check));

export function setupScreen(report: Pick<ReadinessReport, "checks">): SetupScreen {
  const holding = report.checks.filter((check) => counts(check) && holds(check));
  const reach = holding.find((check) => REACH.has(check.id));
  if (reach !== undefined) return pending(reach) ? { kind: "checking" } : { kind: "fix", check: reach };
  // A check this browser can't read until the launcher knows it ("unknown") is no failure to fix:
  // connecting this browser is the one thing to do (paired with the code alone, the sandbox is unread).
  const control = report.checks.find((check) => check.id === "control");
  if (control !== undefined && control.status !== "ok" && holding.some((check) => check.status === "unknown")) {
    return pending(control) ? { kind: "checking" } : { kind: "fix", check: control };
  }
  // A safety check that failed comes before Claude (a pending one never holds the Claude card back).
  const safety = holding.find((check) => check.id === "sandbox" && !pending(check));
  if (safety !== undefined) return { kind: "fix", check: safety };
  // A sign-in Claude refused while T3 still reads it as there is no Connect Claude (that card says
  // connected): it is the one thing to fix, with its Sign in again.
  const claude = holding.filter((check) => CLAUDE.has(check.id) && check.action !== "sign-in-again");
  if (claude.length > 0) {
    if (claude.every(pending)) return { kind: "checking" };
    // Connecting Claude needs this browser connected to OpenBots on the computer.
    if (control !== undefined && control.status !== "ok") return control.status === "pending" ? { kind: "checking" } : { kind: "fix", check: control };
    return { kind: "claude" };
  }
  const other = holding.find((check) => !pending(check));
  if (other !== undefined) return { kind: "fix", check: other };
  return holding.length > 0 ? { kind: "checking" } : { kind: "ready" };
}

/** What the Connect Claude card shows: one step, and at most one primary action. */
export type ConnectClaudeStep =
  /** The button. `then`: what it does first (it carries on by itself after). */
  | { readonly kind: "start"; readonly then: "set-up" | "install" | "sign-in" }
  | { readonly kind: "downloading"; readonly receivedBytes: number; readonly totalBytes: number | null }
  | { readonly kind: "verifying" }
  | { readonly kind: "opening" }
  /** Waiting for you on Claude's sign-in page (`needsCode`: it shows a code to paste here). */
  | { readonly kind: "browser"; readonly url: string; readonly needsCode: boolean }
  | { readonly kind: "confirming" }
  | { readonly kind: "failed"; readonly message: string; readonly next: string; readonly retry: "install" | "sign-in" }
  | { readonly kind: "connected" };

export function connectClaudeStep(input: { readonly need: BotsClaudeNeed; readonly setup: ClaudeSetupState | null }): ConnectClaudeStep {
  const { need, setup } = input;
  if (need === "ready") return { kind: "connected" };
  if (setup === null) return need === "checking" ? { kind: "confirming" } : { kind: "start", then: need === "set-up" ? "set-up" : need === "install" ? "install" : "sign-in" };
  const { install, signIn } = setup;
  if (install.phase === "downloading") return { kind: "downloading", receivedBytes: install.receivedBytes, totalBytes: install.totalBytes };
  if (install.phase === "checking") return { kind: "verifying" };
  if (signIn.phase === "starting") return { kind: "opening" };
  if (signIn.phase === "waiting" && signIn.url !== null) return { kind: "browser", url: signIn.url, needsCode: signIn.needsCode };
  if (signIn.phase === "waiting" || signIn.phase === "checking" || signIn.phase === "connected") return signIn.phase === "waiting" ? { kind: "opening" } : { kind: "confirming" };
  if (install.phase === "failed" && !setup.installed && install.failure !== null) return { kind: "failed", message: install.failure.message, next: install.failure.next, retry: "install" };
  if ((signIn.phase === "failed" || signIn.phase === "cancelled") && signIn.failure !== null) return { kind: "failed", message: signIn.failure.message, next: signIn.failure.next, retry: "sign-in" };
  // Installed just now: the sign-in starts next by itself.
  if (install.phase === "ready" && signIn.phase === "idle" && need !== "set-up") return { kind: "opening" };
  if (need === "checking") return { kind: "confirming" };
  return { kind: "start", then: need === "set-up" ? "set-up" : setup.installed ? "sign-in" : "install" };
}

/** "41 of 402 MB" (or "41 MB" without a total). */
export function downloadLine(receivedBytes: number, totalBytes: number | null): string {
  const mb = (bytes: number) => Math.round(bytes / 1_000_000);
  return totalBytes === null ? `${mb(receivedBytes)} MB` : `${mb(receivedBytes)} of ${mb(totalBytes)} MB`;
}

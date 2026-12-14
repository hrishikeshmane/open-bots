/**
 * Connect Claude as the launcher reports it (`GET /v1/providers/claude`): Claude Code installed into
 * OpenBots' own folder, and the Bots signed in with Claude Code's own login. Parsed at the boundary;
 * anything unexpected reads as idle.
 */
import type { ControlResult, Transport } from "./transport.ts";


export interface ClaudeSetupFailure {
  readonly reason: string;
  /** One sentence: what went wrong. */
  readonly message: string;
  /** The one next step. */
  readonly next: string;
}

export type ClaudeInstallPhase = "idle" | "downloading" | "checking" | "ready" | "failed";
export type ClaudeSignInPhase = "idle" | "starting" | "waiting" | "checking" | "connected" | "failed" | "cancelled";

export interface ClaudeInstallState {
  readonly phase: ClaudeInstallPhase;
  readonly receivedBytes: number;
  readonly totalBytes: number | null;
  readonly version: string | null;
  readonly failure: ClaudeSetupFailure | null;
}

export interface ClaudeSignInState {
  readonly phase: ClaudeSignInPhase;
  /** Claude's sign-in page (https, on Claude's own hosts), while it waits for you. */
  readonly url: string | null;
  /** The CLI asks for the code the sign-in page shows. */
  readonly needsCode: boolean;
  readonly failure: ClaudeSetupFailure | null;
}

export interface ClaudeSetupState {
  /** The launcher finds a `claude` (yours, or the one it installed). */
  readonly installed: boolean;
  readonly install: ClaudeInstallState;
  readonly signIn: ClaudeSignInState;
}

const INSTALL_PHASES: ReadonlyArray<ClaudeInstallPhase> = ["idle", "downloading", "checking", "ready", "failed"];
const SIGN_IN_PHASES: ReadonlyArray<ClaudeSignInPhase> = ["idle", "starting", "waiting", "checking", "connected", "failed", "cancelled"];

const record = (value: unknown): Record<string, unknown> => (value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const count = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0);

function failureOf(value: unknown): ClaudeSetupFailure | null {
  const raw = record(value);
  return typeof raw.message === "string" && typeof raw.next === "string" ? { reason: typeof raw.reason === "string" ? raw.reason : "failed", message: raw.message, next: raw.next } : null;
}

function httpsUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    return new URL(value).protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

export function normalizeClaudeSetup(value: unknown): ClaudeSetupState {
  const raw = record(value);
  const install = record(raw.install);
  const signIn = record(raw.signIn);
  const installPhase = INSTALL_PHASES.find((phase) => phase === install.phase) ?? "idle";
  const signInPhase = SIGN_IN_PHASES.find((phase) => phase === signIn.phase) ?? "idle";
  return {
    installed: raw.installed === true,
    install: {
      phase: installPhase,
      receivedBytes: count(install.receivedBytes),
      totalBytes: typeof install.totalBytes === "number" && install.totalBytes > 0 ? install.totalBytes : null,
      version: typeof install.version === "string" ? install.version : null,
      failure: installPhase === "failed" ? failureOf(install.failure) : null,
    },
    signIn: {
      phase: signInPhase,
      url: signInPhase === "waiting" ? httpsUrl(signIn.url) : null,
      needsCode: signInPhase === "waiting" && signIn.needsCode === true,
      failure: signInPhase === "failed" || signInPhase === "cancelled" ? failureOf(signIn.failure) : null,
    },
  };
}

/** The control client's calls for this area (`makeControlClient` composes them). */
export function claudeSetupCalls({ call, mapped }: Transport) {
  return {
    /** Connect Claude (`/v1/providers/claude`): install Claude Code into OpenBots' own folder, sign the Bots in. */
    claudeSetup: {
      get: (): Promise<ControlResult<ClaudeSetupState>> => mapped(call<unknown>("GET", "/v1/providers/claude"), normalizeClaudeSetup),
      install: (): Promise<ControlResult<ClaudeSetupState>> => mapped(call<unknown>("POST", "/v1/providers/claude/install", { json: {} }), normalizeClaudeSetup),
      signIn: (): Promise<ControlResult<ClaudeSetupState>> => mapped(call<unknown>("POST", "/v1/providers/claude/sign-in", { json: {} }), normalizeClaudeSetup),
      /** Types the code Claude's sign-in page shows into the sign-in. */
      code: (code: string): Promise<ControlResult<ClaudeSetupState>> => mapped(call<unknown>("POST", "/v1/providers/claude/sign-in/code", { json: { code } }), normalizeClaudeSetup),
      cancel: (): Promise<ControlResult<ClaudeSetupState>> => mapped(call<unknown>("POST", "/v1/providers/claude/sign-in/cancel", { json: {} }), normalizeClaudeSetup),
    },
  };
}

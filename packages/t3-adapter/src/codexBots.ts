/**
 * The codex-bots provider instance and its approval gate (docs/hld/codex-bots.md, Fable round 1).
 * Pure (contracts-free types only): thread.ts uses it in the browser, scripts under Node.
 *
 * Bots on Codex run on T3 instance `codex-bots` (driver `codex`) whose CODEX_HOME is the
 * launcher-managed `<state>/codex-bots/` (never ~/.codex). T3 sends Codex `untrusted` +
 * `readOnly` + reviewer `user` on every Supervised turn, so every command and file change asks.
 * What T3's approval request cannot say is whether accepting a command runs it in the sandbox or
 * with the user's full write access (`require_escalated`): the launcher reads the model's own call
 * from the session's rollout (`POST /v1/codex-bots/approval-check`) and this gate refuses
 * everything but a sandboxed command or a file change that stays out of the persona.
 */
import { launcherEnvironmentMatches, launcherEnvironmentRefusal, withLauncherEnvironment } from "./botsInstance.ts";
import { RUNTIME_MODES, type ApprovalDecision, type InstanceEnvironmentEntry, type ProviderInstanceInput } from "./types.ts";

/** The T3 provider instance Codex Bots run on. */
export const CODEX_BOTS_INSTANCE_ID = "codex-bots";

/**
 * The instance's `launchArgs` (T3: `codex app-server <launchArgs>`). Must equal the launcher's
 * (apps/openbots/src/control/codexBotsConfig.mjs CODEX_LAUNCH_ARGS; a test compares them):
 * unknown config keys stop Codex instead of silently weakening a Bot, and the keys a wrapper may
 * rewrite in config.toml (prompt logging, the reviewer, OTel exporters pointed at the user's own
 * ~/.codex collector) are pinned above every config layer. So is our permission profile: Codex
 * refuses a config.toml that lacks it, where it would else run without our read denies.
 */
export const CODEX_LAUNCH_ARGS = `--strict-config -c otel.log_user_prompt=false -c 'otel.exporter="none"' -c 'otel.metrics_exporter="none"' -c 'otel.trace_exporter="none"' -c 'approvals_reviewer="user"' -c 'default_permissions="openbots"'`;

/**
 * Environment names the launcher always manages for codex-bots (control API `providerEnvironment`).
 * Every other name in the launcher's list (the host's `$OPEN_BOTS_HOME_POINTERS` and
 * `$OPEN_BOTS_PROVIDER_ENV`) is managed too while it is sent (botsInstance.ts
 * managedEnvironmentNames), so Set up writes the instance a launcher start writes.
 */
export const MANAGED_CODEX_ENVIRONMENT: ReadonlyArray<string> = ["PATH", "AWS_CONFIG_FILE", "AWS_SHARED_CREDENTIALS_FILE", "TMPDIR"];

/** The instance's own environment entries without the managed names, then the launcher's. */
export function codexBotsInstanceEnvironment(
  current: ReadonlyArray<InstanceEnvironmentEntry>,
  managed: ReadonlyArray<InstanceEnvironmentEntry>,
): ReadonlyArray<InstanceEnvironmentEntry> {
  return withLauncherEnvironment(MANAGED_CODEX_ENVIRONMENT, current, managed);
}

/**
 * The settings envelope T3 gets for codex-bots: driver codex, its own CODEX_HOME, the launch args.
 * `enabled: false`: registered off (a dev launcher without `--with-codex`).
 */
export function codexBotsProviderInstanceConfig(codexHome: string, environment: ReadonlyArray<InstanceEnvironmentEntry> = [], enabled = true): ProviderInstanceInput {
  return {
    driver: "codex",
    displayName: "Bots (Codex)",
    enabled,
    ...(environment.length > 0 ? { environment } : {}),
    config: { homePath: codexHome, launchArgs: CODEX_LAUNCH_ARGS },
  };
}

/** A codex instance as T3's settings hold it (the fields this check reads). */
export interface CodexInstanceSettings {
  readonly driver?: unknown;
  readonly enabled?: unknown;
  readonly environment?: ReadonlyArray<{ readonly name: string; readonly value?: string }> | unknown;
  readonly config?: unknown;
}

/**
 * Why T3's codex-bots entry is not exactly the hardened one, or null. With an empty `homePath`
 * or any `shadowHomePath` T3 would use ~/.codex (CodexHomeLayout), a `binaryPath` would bypass
 * the built PATH, and other `launchArgs` would drop the pins. `enabled: false` (a dev launcher
 * without `--with-codex`): the managed entry is off, and an entry that is on is the problem.
 */
export function codexBotsInstanceProblem(
  instance: CodexInstanceSettings | null | undefined,
  codexHome: string,
  managed: ReadonlyArray<InstanceEnvironmentEntry> = [],
  { enabled = true }: { readonly enabled?: boolean } = {},
): string | null {
  const refused = launcherEnvironmentRefusal(managed);
  if (refused !== null) return refused;
  if (instance === null || instance === undefined) return "not registered";
  if (instance.driver !== "codex") return `driver is ${String(instance.driver)}, not codex`;
  if (enabled && instance.enabled === false) return "disabled";
  if (!enabled && instance.enabled !== false) return "enabled, but this dev launcher runs without --with-codex";
  const config = (instance.config ?? {}) as Record<string, unknown>;
  if (config.homePath !== codexHome) return `its CODEX_HOME is ${String(config.homePath ?? "unset (that is ~/.codex)")}, not ${codexHome}`;
  if (typeof config.shadowHomePath === "string" && config.shadowHomePath.trim() !== "") return "it has a shadow home (that links ~/.codex)";
  if (typeof config.binaryPath === "string" && config.binaryPath.trim() !== "" && config.binaryPath !== "codex") return "it names its own codex binary";
  if (config.launchArgs !== CODEX_LAUNCH_ARGS) return "its launch args are not the managed ones";
  const entries = Array.isArray(instance.environment) ? (instance.environment as ReadonlyArray<{ readonly name: string; readonly value?: string }>) : [];
  if (!launcherEnvironmentMatches(MANAGED_CODEX_ENVIRONMENT, entries, managed)) return "its managed environment (PATH, the home pointers, TMPDIR) is not the launcher's";
  return null;
}

// ------------------------------------------------------------------------ the approval gate

/** What the launcher says an approval would do (control API `POST /v1/codex-bots/approval-check`). */
export type CodexApprovalVerdict = "sandboxed" | "escalated" | "stdin" | "allowed" | "protected" | "unknown";
export interface CodexApprovalCheckResult {
  readonly verdict: CodexApprovalVerdict | string;
  readonly reason: string;
  readonly paths?: ReadonlyArray<string>;
  /**
   * "Allow this session" may be sent. For a command, only while the installed Codex is the binary
   * the offline suite last passed on (e2: its session cache keeps the escalation bit); the
   * launcher decides (codexVerify.mjs). Missing means no.
   */
  readonly sessionAllowed?: boolean;
}
/** The hook the adapter calls for a codex-bots approval (bot-web: the launcher control client). */
/**
 * `folder`: the asking thread's Bot folder (its project's workspace root). The launcher answers
 * only for a call made by a session running there (security review: bound to the asking session).
 */
export type CodexApprovalCheck = (input: {
  readonly callId: string;
  readonly kind: "command" | "file-change";
  readonly folder: string;
  /**
   * The answer is an accept: the launcher makes an allowed file change's missing parent folders
   * (Codex applies an approved patch with only its files writable, so it can't, RC4-01).
   */
  readonly prepare?: boolean;
}) => Promise<CodexApprovalCheckResult>;

/**
 * "Allow this session" for a sandboxed Codex command: off. Codex itself caches only the exact
 * command line (with the escalation bit, verify:codex-bots-offline e2), but since T3 39aeaf40
 * (#19635, v0.1.1-nightly.20261016.3190) T3's Codex adapter remembers the request KIND for the
 * thread and answers every later command (or file change) `acceptForSession` itself, with no
 * runtime request: no card and no gate, so an escalated command or a persona edit would go
 * through. Every codex-bots accept stays "Allow once" until T3 scopes that allowance.
 */
export const CODEX_SESSION_ALLOW_COMMANDS = false;

export const CODEX_OUTSIDE_SANDBOX =
  "This command asks to run outside the sandbox, where it could change any file you can. OpenBots never runs a Bot's command outside the sandbox.";
export const CODEX_STDIN =
  "This sends input to a command that is already running outside the sandbox. OpenBots only approves commands that run inside the sandbox.";
export const CODEX_UNVERIFIED = "OpenBots couldn't confirm this command runs in the sandbox, so it can only be denied";
export const CODEX_FILES_UNKNOWN = "OpenBots couldn't see which files this change touches, so it can only be denied";
export const CODEX_NO_LAUNCHER = "Pair with the launcher to approve a Codex Bot's commands and file changes";
export const CODEX_EXTRA_PERMISSIONS = "Codex Bots don't grant extra permissions";
export const CODEX_ASKED_AGAIN = "Codex asked about this call again; OpenBots approves only the first request for one call";
/** An accept for a request whose thread view isn't loaded (the gate can't see the instance or the call). */
export const CODEX_NO_VIEW = "This chat isn't loaded here, so this approval can't be checked. Open the chat and answer it there.";
/** "Allow this session" on a command while the installed Codex is not the one the offline suite passed on. */
// Kept (it and `sessionAllowed` fail closed); re-enabling Allow this session depends on the upstream fix to T3 #19635.
export const CODEX_SESSION_UNVERIFIED =
  "Allow once only: Codex changed (or was never checked here) since the offline Codex checks last passed. Run the offline Codex checks (the Codex row in Settings › Models and usage has the command) to turn Allow this session back on.";
export const CODEX_ANSWERED = "This request was already answered";
/** "Allow this session" on any codex-bots command or file change (see CODEX_SESSION_ALLOW_COMMANDS). */
export const CODEX_SESSION_WIDE =
  "Allow once only: for a Codex Bot, Allow this session would let every later request of this kind in the chat through without asking, outside the sandbox too.";

/**
 * Why `decision` may not be sent to a codex-bots approval, or null. Pure: the card and the
 * adapter's gate call it with the launcher's verdict. Deny and Stop are always allowed.
 */
export function codexDecisionRefusal(input: {
  readonly decision: ApprovalDecision | string;
  readonly requestKind: string;
  readonly verdict: CodexApprovalCheckResult | null;
  /** Another runtime request of this thread has the same native id (a retry, or a stdin callback). */
  readonly repeated?: boolean;
  /** This request was answered (accepted) before. */
  readonly answered?: boolean;
}): string | null {
  if (input.decision === "decline" || input.decision === "cancel") return null;
  if (input.answered === true) return CODEX_ANSWERED;
  if (input.requestKind === "mcp-elicitation") return null; // policy.ts: one call at a time, nothing that persists
  if (input.requestKind !== "command" && input.requestKind !== "file-change") return CODEX_EXTRA_PERMISSIONS;
  if (input.repeated === true) return CODEX_ASKED_AGAIN;
  const verdict = input.verdict;
  if (verdict === null) return CODEX_NO_LAUNCHER;
  if (input.requestKind === "command") {
    if (verdict.verdict === "sandboxed") {
      if (input.decision !== "acceptForSession") return null;
      if (!CODEX_SESSION_ALLOW_COMMANDS) return CODEX_SESSION_WIDE;
      return verdict.sessionAllowed === true ? null : CODEX_SESSION_UNVERIFIED;
    }
    if (verdict.verdict === "escalated") return CODEX_OUTSIDE_SANDBOX;
    if (verdict.verdict === "stdin") return CODEX_STDIN;
    return `${CODEX_UNVERIFIED} (${verdict.reason}).`;
  }
  if (verdict.verdict === "allowed") return input.decision === "acceptForSession" ? CODEX_SESSION_WIDE : null;
  if (verdict.verdict === "protected") return `This change touches files the Bot can't change: ${verdict.reason}.`;
  return `${CODEX_FILES_UNKNOWN} (${verdict.reason}).`;
}

/** The only runtime mode a codex-bots (or claude-bots) Bot thread may run in. */
export const CODEX_BOT_RUNTIME_MODE = RUNTIME_MODES.supervised;

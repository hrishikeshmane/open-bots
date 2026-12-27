/**
 * The "bots" provider instance: one `claudeAgent` instance whose
 * CLAUDE_CONFIG_DIR is the launcher-managed `<home>/claude-bots/` (never the
 * user's ~/.claude). Pure (contracts types only): bots.ts uses it in the
 * browser, the verify script under Node.
 */
import { RUNTIME_MODES, type BotsProviderStatus, type InstanceEnvironmentEntry, type ProviderInstanceInput, type ServerInfo } from "./types.ts";

/** The T3 provider instance every Bot runs on. */
export const BOTS_PROVIDER_INSTANCE_ID = "claude-bots";
/** The scripted dev/QA agent (packages/fake-agent): Bots may use it in dev builds only. */
export const FAKE_PROVIDER_INSTANCE_ID = "fake";
/**
 * A worktree's own copy of that agent, registered by `npm run smoke:fake -- --worktree-agent`
 * (`fake-wt-<checkout hash>[-<pid>]`, exactly the pattern packages/fake-agent/src/dev/instance.ts
 * enforces), so a branch can QA its own fake-agent scripts in bot-web. Dev builds only, like `fake`.
 */
export const WORKTREE_FAKE_INSTANCE = /^fake-wt-[0-9a-f]{8}(?:-\d+)?$/;

/** The fake agent: `fake`, or a worktree's own `fake-wt-…` instance. */
export const isFakeAgentInstance = (instanceId: string): boolean => instanceId === FAKE_PROVIDER_INSTANCE_ID || WORKTREE_FAKE_INSTANCE.test(instanceId);
/** The control API's error code (409) when a Bot would run on another instance. */
export const PROVIDER_NOT_ALLOWED = "provider_not_allowed";

/** The hardened Codex instance (codexBots.ts; kept here too so this file has no imports beyond types). */
const CODEX_BOTS = "codex-bots";

/**
 * Why a Bot may not run on `instanceId`, or null. Bots run ONLY on the two locked-down instances:
 * `claude-bots` (its own CLAUDE_CONFIG_DIR, deny and ask rules, the MCP allowlist, the sandbox)
 * and `codex-bots` (its own CODEX_HOME, ChatGPT apps off (GHSA-gqqj-85qm-8qhf), Codex's sandbox
 * with the read denies, the escalation gate; docs/hld/codex-bots.md), plus the fake agent in dev
 * builds (`dev`: `fake` or a worktree's `fake-wt-…`, isFakeAgentInstance). Never the user's own
 * `claudeAgent` or `codex`. Enforced by the adapter (createWorkspace, update, a Bot thread's
 * setModel) and the launcher (BotState writes).
 */
export function botProviderRefusal(instanceId: string, options: { readonly dev?: boolean } = {}): string | null {
  if (instanceId === BOTS_PROVIDER_INSTANCE_ID || instanceId === CODEX_BOTS || (options.dev === true && isFakeAgentInstance(instanceId))) return null;
  return `Bots run only on "${BOTS_PROVIDER_INSTANCE_ID}" or "${CODEX_BOTS}"${options.dev === true ? ` (or "${FAKE_PROVIDER_INSTANCE_ID}" in dev builds)` : ""}, not "${instanceId}".`;
}
/**
 * Bot threads run Supervised: an act that asks raises a card, and the owner, a saved rule or the
 * Bot's permission level answers it (the launcher's rulesAnswerer.mjs).
 */
export const BOT_RUNTIME_MODE = RUNTIME_MODES.supervised;

/**
 * Instance variables the launcher always manages (control API `providerEnvironment`; the launcher's
 * sandbox.mjs MANAGED_BOTS_ENVIRONMENT lists the same): `PATH`, which it builds (its checked
 * bwrap/socat, root-owned system dirs, node's and claude's dirs; nothing else a Bot could plant a
 * program in; T3 SETS an instance variable, no `$PATH` expansion, so the launcher sends the whole
 * value); with the dedicated `$HOME` the pointers to the user's AWS profiles (`AWS_CONFIG_FILE`,
 * `AWS_SHARED_CREDENTIALS_FILE`); and `TMPDIR`/`CLAUDE_CODE_TMPDIR`, the Bots' temp root (never
 * the user's `/tmp/claude-<uid>`); and `CLAUDE_SECURESTORAGE_CONFIG_DIR`, the owner's own Claude
 * login (sandbox.mjs ownerLoginStore: the Bots sign in as T3's Claude does); and on macOS
 * `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB`, which keeps credentials out of Bot shells and hooks. One of these names the launcher stops sending is removed. Every
 * other name in the launcher's list (the host's `$OPEN_BOTS_HOME_POINTERS` and
 * `$OPEN_BOTS_PROVIDER_ENV`) is managed too while the launcher sends it (`managedEnvironmentNames`),
 * as the launcher's own start-time write treats it (t3Settings.mjs withManagedEnvironment): Set up
 * and a launcher start write the same instance. Such an extra name the operator later drops from
 * those variables is NOT removed: it stays on the instance as the user's own and is never flagged
 * (the launcher's start keeps it too). Only the fixed names above are always reconciled.
 */
export const MANAGED_BOTS_ENVIRONMENT: ReadonlyArray<string> = ["PATH", "AWS_CONFIG_FILE", "AWS_SHARED_CREDENTIALS_FILE", "TMPDIR", "CLAUDE_CODE_TMPDIR", "CLAUDE_SECURESTORAGE_CONFIG_DIR", "CLAUDE_CODE_SUBPROCESS_ENV_SCRUB", "OPEN_BOTS_SETTINGS_ID"];

/**
 * Names no launcher list may set on a Bots instance, refused here again (sandbox.mjs
 * RESERVED_ENV_NAMES and LOADER_ENV_NAME): the homes T3 sets per instance, and the names that
 * change how a program loads or which startup file a shell runs.
 */
const NEVER_MANAGED = new Set(["HOME", "CODEX_HOME", "CLAUDE_CONFIG_DIR", "ZDOTDIR"]);
const LOADER_NAME = /^(LD_|DYLD_)|^(NODE_OPTIONS|BASH_ENV|ENV)$/;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Why the launcher's list `managed` can't be applied at all, or null. Our launcher never sends an
 * invalid, home or loader name (sandbox.mjs extraEnvPairs drops them), so one proves the answer did
 * not come from it (another install's, or anything else on a loopback port): fail closed, nothing
 * of it (its PATH neither) reaches T3.
 */
export function launcherEnvironmentRefusal(managed: ReadonlyArray<InstanceEnvironmentEntry>): string | null {
  const refused = [...new Set(managed.map((entry) => entry.name).filter((name) => !ENV_NAME.test(name) || NEVER_MANAGED.has(name) || LOADER_NAME.test(name)))];
  if (refused.length === 0) return null;
  return `The launcher's answer sets ${refused.map((name) => JSON.stringify(name)).join(", ")}, which OpenBots' launcher never sends, so the Bots instance was not changed. Pair again with a link from this computer's \`openbots pair\`.`;
}

/**
 * The names an instance's managed environment covers: `fixed` (the instance's always-managed
 * names) and every name of the launcher's list `managed` (checked by `launcherEnvironmentRefusal`
 * first). Only the launcher's list adds names; never the browser's or the user's environment.
 */
export function managedEnvironmentNames(fixed: ReadonlyArray<string>, managed: ReadonlyArray<InstanceEnvironmentEntry>): ReadonlySet<string> {
  return new Set([...fixed, ...managed.map((entry) => entry.name)]);
}

/**
 * An instance environment with the launcher's: `current`'s own entries (a user's variables,
 * secrets kept redacted) without the managed names, then the launcher's managed entries. Throws
 * when the list is refused (`launcherEnvironmentRefusal`): no partial environment.
 */
export function withLauncherEnvironment(
  fixed: ReadonlyArray<string>,
  current: ReadonlyArray<InstanceEnvironmentEntry>,
  managed: ReadonlyArray<InstanceEnvironmentEntry>,
): ReadonlyArray<InstanceEnvironmentEntry> {
  const refusal = launcherEnvironmentRefusal(managed);
  if (refusal !== null) throw new Error(refusal);
  const names = managedEnvironmentNames(fixed, managed);
  return [...current.filter((entry) => !names.has(entry.name)), ...managed.filter((entry) => names.has(entry.name)).map((entry) => ({ name: entry.name, value: entry.value, ...(entry.sensitive === true ? { sensitive: true } : {}) }))];
}

/** `current` carries exactly the launcher's managed entries (and no other fixed managed name); never for a refused list. */
export function launcherEnvironmentMatches(
  fixed: ReadonlyArray<string>,
  current: ReadonlyArray<{ readonly name: string; readonly value?: InstanceEnvironmentEntry["value"] }>,
  managed: ReadonlyArray<InstanceEnvironmentEntry>,
): boolean {
  if (launcherEnvironmentRefusal(managed) !== null) return false;
  const names = managedEnvironmentNames(fixed, managed);
  const key = (entries: ReadonlyArray<{ readonly name: string; readonly value?: InstanceEnvironmentEntry["value"] }>) =>
    JSON.stringify(
      entries
        .filter((entry) => names.has(entry.name))
        .map((entry) => [entry.name, entry.value ?? null])
        .sort(),
    );
  return key(current) === key(managed);
}

/** The bots instance environment (`withLauncherEnvironment` with MANAGED_BOTS_ENVIRONMENT). */
export function botsInstanceEnvironment(
  current: ReadonlyArray<InstanceEnvironmentEntry>,
  managed: ReadonlyArray<InstanceEnvironmentEntry>,
): ReadonlyArray<InstanceEnvironmentEntry> {
  return withLauncherEnvironment(MANAGED_BOTS_ENVIRONMENT, current, managed);
}

/** The bots instance already carries exactly the launcher's managed entries. */
export function botsEnvironmentMatches(current: ReadonlyArray<InstanceEnvironmentEntry>, managed: ReadonlyArray<InstanceEnvironmentEntry>): boolean {
  return launcherEnvironmentMatches(MANAGED_BOTS_ENVIRONMENT, current, managed);
}

/**
 * How claude-bots compacts an idle chat (T3 instance `idleCompaction`): just before Claude's prompt
 * cache expires, over 200,000 tokens, so a long home chat's next message skips a full uncached read.
 * The launcher's start writes the same (t3Settings.mjs BOTS_IDLE_COMPACTION).
 */
export const BOTS_IDLE_COMPACTION = "beforeCacheExpires";

/**
 * claude-bots' launch args: the Bots' gate (the launcher's botsGate.mjs), a settings file of the
 * launcher's beside `configDir` whose hook stops every turn while the Bots' own settings are missing or
 * don't hold. The server starts no session without that file. The launcher's start writes the same.
 */
export function botsLaunchArgs(configDir: string): string {
  const root = configDir.replace(/\/+$/u, "").replace(/\/[^/]*$/u, "");
  return `--settings "${`${root}/control/bots-gate/gate.json`.replace(/["\\$`]/gu, "\\$&")}"`;
}

/**
 * The settings envelope for the bots instance (driver claudeAgent, its own CLAUDE_CONFIG_DIR),
 * with `environment` when there is any (see `botsInstanceEnvironment`). `enabled: false`: registered
 * off (a dev launcher without `--with-claude`).
 */
export function botsProviderInstanceConfig(configDir: string, environment: ReadonlyArray<InstanceEnvironmentEntry> = [], enabled = true): ProviderInstanceInput {
  return {
    driver: "claudeAgent",
    displayName: "Bots (Claude)",
    enabled,
    ...(environment.length > 0 ? { environment } : {}),
    config: { homePath: configDir, idleCompaction: BOTS_IDLE_COMPACTION, launchArgs: botsLaunchArgs(configDir) },
  };
}

export function botsProviderStatus(info: ServerInfo | null, instanceId: string = BOTS_PROVIDER_INSTANCE_ID): BotsProviderStatus {
  const provider = info?.providers.find((candidate) => candidate.instanceId === instanceId) ?? null;
  return {
    instanceId,
    configured: provider !== null,
    enabled: provider?.enabled ?? false,
    authenticated: provider?.authStatus === "authenticated",
    authStatus: provider?.authStatus ?? null,
    authType: provider?.authType ?? null,
    authLabel: provider?.authLabel ?? null,
    installed: provider?.installed ?? null,
    status: provider?.status ?? null,
    message: provider?.message ?? null,
    homePath: provider?.homePath ?? null,
  };
}

/** The cheapest model the instance offers: a Haiku if listed, else null. */
export function cheapestClaudeModel(models: ReadonlyArray<{ readonly slug: string }>): string | null {
  const haiku = models.filter((model) => /haiku/i.test(model.slug));
  return haiku[0]?.slug ?? null;
}

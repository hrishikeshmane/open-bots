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
/** Bot threads always ask before acting ("Supervised"). */
export const BOT_RUNTIME_MODE = RUNTIME_MODES.supervised;

/**
 * Instance variables the launcher manages (control API `providerEnvironment`; the launcher's
 * sandbox.mjs MANAGED_BOTS_ENVIRONMENT lists the same): `PATH`, which it builds (its checked
 * bwrap/socat, root-owned system dirs, node's and claude's dirs; nothing else a Bot could plant a
 * program in; T3 SETS an instance variable, no `$PATH` expansion, so the launcher sends the whole
 * value); with the dedicated `$HOME` the pointers to the user's AWS profiles (`AWS_CONFIG_FILE`,
 * `AWS_SHARED_CREDENTIALS_FILE`); and `TMPDIR`/`CLAUDE_CODE_TMPDIR`, the Bots' temp root (never
 * the user's `/tmp/claude-<uid>`). A managed name the launcher stops sending is removed. Only
 * these names are taken from the launcher's list: the host's own (`$OPEN_BOTS_HOME_POINTERS`,
 * `$OPEN_BOTS_PROVIDER_ENV`) are written by the launcher at its start and stay as the instance's.
 */
export const MANAGED_BOTS_ENVIRONMENT: ReadonlyArray<string> = ["PATH", "AWS_CONFIG_FILE", "AWS_SHARED_CREDENTIALS_FILE", "TMPDIR", "CLAUDE_CODE_TMPDIR"];
const managedName = (name: string) => MANAGED_BOTS_ENVIRONMENT.includes(name);

/**
 * The bots instance environment: the instance's own entries (a user's variables, secrets kept
 * redacted) without the managed names, then the launcher's managed entries.
 */
export function botsInstanceEnvironment(
  current: ReadonlyArray<InstanceEnvironmentEntry>,
  managed: ReadonlyArray<InstanceEnvironmentEntry>,
): ReadonlyArray<InstanceEnvironmentEntry> {
  return [
    ...current.filter((entry) => !managedName(entry.name)),
    ...managed.filter((entry) => managedName(entry.name)).map((entry) => ({ name: entry.name, value: entry.value })),
  ];
}

/** The instance already carries exactly the launcher's managed entries (and no other managed name). */
export function botsEnvironmentMatches(current: ReadonlyArray<InstanceEnvironmentEntry>, managed: ReadonlyArray<InstanceEnvironmentEntry>): boolean {
  const key = (entries: ReadonlyArray<InstanceEnvironmentEntry>) =>
    JSON.stringify(
      entries
        .filter((entry) => managedName(entry.name))
        .map((entry) => [entry.name, entry.value])
        .sort(),
    );
  return key(current) === key(managed);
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
    config: { homePath: configDir },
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

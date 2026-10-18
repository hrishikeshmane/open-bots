/**
 * CLI configuration from argv and environment (argv wins). Node-specific; the core (gateway,
 * catalog, rules) takes plain values and never reads the environment itself.
 */
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { isInside, pathForms, realPath as real } from "./paths.ts";
import { parseArgs } from "node:util";
import { parseAllowlist, parseBotId, parseMode } from "./scope.ts";
import { DEFAULT_SERVER_NAME, validateServerName } from "./naming.ts";
import { CODEX_DISABLED } from "./rules.ts";
import type { AllowedApp, ConnectorMode } from "./types.ts";

export type Command = "serve" | "rules" | "status" | "catalog";

export interface ResolvedConfig {
  readonly command: Command;
  readonly botId: string;
  readonly apps: readonly AllowedApp[];
  readonly botDir: string;
  readonly mode: ConnectorMode;
  /** Base MCP server key; the unattended entry is `<base>-unattended`. */
  readonly serverName: string;
  readonly backend: "executor" | "fake";
  readonly executorUrl: string;
  readonly executorKeyFile?: string;
  /** Executor's data dir (keys.json, encrypted vault); always denied to the agent. */
  readonly executorDataDir: string;
  readonly allowRemoteExecutor: boolean;
  readonly owner: string;
  readonly overridesFile?: string;
  readonly auditFile?: string;
  readonly auditHmacKeyFile?: string;
  readonly proposalsFile?: string;
  /** serve: the manifest to enforce (required). */
  readonly rulesManifest?: string;
  /** serve: the snapshot id the launch config was generated with (checked against the manifest). */
  readonly rulesSnapshot?: string;
  /** rules: the bundle directory to write. */
  readonly outDir?: string;
  /** rules: also emit the `<server>-unattended` entry (v1.1, off by default). */
  readonly withUnattended: boolean;
  /** serve: extra (user-level) Claude settings files to check for ask rules. */
  readonly claudeSettings: readonly string[];
  readonly fakeFixture?: string;
  readonly connectUrl?: string;
  readonly protectPaths: readonly string[];
  readonly timeoutMs: number;
}

export const ENV = {
  bot: "CONNECTORS_BOT_ID",
  apps: "CONNECTORS_APPS",
  botDir: "CONNECTORS_BOT_DIR",
  mode: "CONNECTORS_MODE",
  serverName: "CONNECTORS_SERVER_NAME",
  backend: "CONNECTORS_BACKEND",
  executorUrl: "CONNECTORS_EXECUTOR_URL",
  executorKeyFile: "CONNECTORS_EXECUTOR_KEY_FILE",
  executorDataDir: "CONNECTORS_EXECUTOR_DATA_DIR",
  allowRemote: "CONNECTORS_ALLOW_REMOTE_EXECUTOR",
  owner: "CONNECTORS_EXECUTOR_OWNER",
  overrides: "CONNECTORS_OVERRIDES_FILE",
  audit: "CONNECTORS_AUDIT_FILE",
  auditHmacKey: "CONNECTORS_AUDIT_HMAC_KEY_FILE",
  proposals: "CONNECTORS_PROPOSALS_FILE",
  rulesManifest: "CONNECTORS_RULES_MANIFEST",
  rulesSnapshot: "CONNECTORS_RULES_SNAPSHOT",
  claudeSettings: "CONNECTORS_CLAUDE_SETTINGS",
  fixture: "CONNECTORS_FAKE_FIXTURE",
  connectUrl: "CONNECTORS_CONNECT_URL",
  protect: "CONNECTORS_PROTECTED_PATHS",
  timeout: "CONNECTORS_TIMEOUT_MS",
} as const;

/**
 * The only variables a generated `.mcp.json` entry sets (`rules` writes them; paths and the
 * snapshot, never a key). `serve` refuses an entry that sets anything else: `NODE_OPTIONS`,
 * `CONNECTORS_ALLOW_REMOTE_EXECUTOR` or a `CONNECTORS_PROTECTED_PATHS` override would change
 * what runs or what is protected while the command line still matches its pin.
 */
export const LAUNCH_ENV_KEYS: ReadonlySet<string> = new Set([
  ENV.backend,
  ENV.fixture,
  ENV.executorUrl,
  ENV.executorKeyFile,
  ENV.audit,
  ENV.rulesManifest,
  ENV.rulesSnapshot,
  ENV.owner,
  ENV.proposals,
  ENV.overrides,
  ENV.auditHmacKey,
  ENV.connectUrl,
  ENV.claudeSettings,
]);

export const USAGE = `connectors-mcp — per-Bot MCP adapter in front of Executor

Usage:
  connectors-mcp [serve] [options]       Run the stdio MCP server (what .mcp.json launches)
  connectors-mcp rules --out <dir> [options]
                                         Write the Bot's bundle from one catalog snapshot: manifest.json,
                                         claude-settings.json, mcp.json, mcp.unattended.json, bundle.json
  connectors-mcp status [options]        Print connector status as JSON
  connectors-mcp catalog [options]       Print every app the user could grant (owner's apps, management app
                                         excluded) with its tools, names and classes, as JSON (no --bot needed)
  connectors-mcp check-host [options]    Warn about unsafe host set-ups (Codex Bots next to an Executor vault)
  connectors-mcp help

Options (environment variable in brackets; options win):
  --bot <id>                  Bot id                                  [${ENV.bot}]
  --apps <list>               Allowed apps, comma-separated; empty = none [${ENV.apps}]
                              slug[@accountId][:classes], classes '+'-joined; default read only;
                              financial must be explicit, e.g. gmail:read+write+outbound,stripe:read
  --bot-dir <path>            The Bot's folder (default: cwd)         [${ENV.botDir}]
  --mode <m>                  interactive | unattended                [${ENV.mode}]
  --executor-url <url>        Loopback Executor URL (default http://127.0.0.1:4312) [${ENV.executorUrl}]
  --executor-key-file <path>  File holding only the Executor API key; outside the Bot folder [${ENV.executorKeyFile}]
  --executor-data-dir <path>  Executor's data dir, always denied to the agent (default ~/.executor) [${ENV.executorDataDir}]
  --audit-file <path>         JSONL audit log, outside the Bot folder (required for serve and rules) [${ENV.audit}]
  --audit-hmac-key-file <p>   Key for HMAC input hashes in audit/proposals, outside the Bot folder [${ENV.auditHmacKey}]
  --proposals-file <path>     JSONL sink for unattended proposals, outside the Bot folder [${ENV.proposals}]
  --overrides <path>          Classification overrides JSON, outside the Bot folder [${ENV.overrides}]
  --rules-manifest <path>     serve: manifest.json from the Bot's bundle (required), outside the Bot folder [${ENV.rulesManifest}]
  --out <dir>                 rules: bundle directory, outside the Bot folder
  --with-unattended           rules: also emit the <server>-unattended entry (v1.1; off by default)
  --claude-settings <file>    serve: extra Claude settings file to check for ask rules, e.g. the Bot
                              provider instance's user settings (repeatable) [${ENV.claudeSettings}, colon-separated]
  --server-name <name>        Base MCP server key (default ${DEFAULT_SERVER_NAME}; unattended is <name>-unattended) [${ENV.serverName}]
  --connect-url <template>    Connect link for status hints, {app} = slug [${ENV.connectUrl}]
  --protect <path>            Extra path the agent may not read (repeatable) [${ENV.protect}, colon-separated]
  --owner <id>                Executor owner of the user's apps (default local) [${ENV.owner}]
  --timeout-ms <n>            Executor request timeout (default 600000) [${ENV.timeout}]
  --allow-remote-executor     Allow an https non-loopback Executor     [${ENV.allowRemote}=1]
  --backend <b>               executor (default) | fake (tests/demos, needs --fixture) [${ENV.backend}]
  --fixture <path>            FakeBackend fixture JSON                [${ENV.fixture}]
  --codex                     rules: emit Codex config (refused in v1; see docs)

The Executor key is only ever read from --executor-key-file. It is never accepted as a value.
`;

export { pathForms };

/** Paths that hold secrets, policy or audit state must not live where the agent works. */
export const assertOutsideBotDir = (label: string, path: string, botDir: string): string => {
  const absolute = resolve(path);
  if (isInside(real(absolute), real(botDir)) || isInside(absolute, resolve(botDir))) {
    throw new Error(`${label} must be outside the Bot folder`);
  }
  return absolute;
};

/** Every CLI option. Only `protect` and `claude-settings` may repeat. */
export const CLI_OPTIONS = {
  bot: { type: "string" },
  apps: { type: "string" },
  "bot-dir": { type: "string" },
  mode: { type: "string" },
  "executor-url": { type: "string" },
  "executor-key-file": { type: "string" },
  "executor-data-dir": { type: "string" },
  "audit-file": { type: "string" },
  "audit-hmac-key-file": { type: "string" },
  "proposals-file": { type: "string" },
  overrides: { type: "string" },
  "rules-manifest": { type: "string" },
  out: { type: "string" },
  "server-name": { type: "string" },
  "connect-url": { type: "string" },
  protect: { type: "string", multiple: true },
  owner: { type: "string" },
  "timeout-ms": { type: "string" },
  "allow-remote-executor": { type: "boolean" },
  backend: { type: "string" },
  fixture: { type: "string" },
  codex: { type: "boolean" },
  "with-unattended": { type: "boolean" },
  "claude-settings": { type: "string", multiple: true },
} as const;

const COMMANDS: readonly string[] = ["serve", "rules", "status", "catalog"];

/** Option names given more than once although they take one value (`--apps a --apps b`, `--mode=x --mode y`). */
export const repeatedOptions = (tokens: ReadonlyArray<{ readonly kind: string; readonly name?: string }>): string[] => {
  const counts = new Map<string, number>();
  for (const token of tokens) {
    if (token.kind !== "option" || token.name === undefined) continue;
    counts.set(token.name, (counts.get(token.name) ?? 0) + 1);
  }
  return [...counts]
    .filter(([name, count]) => count > 1 && !(CLI_OPTIONS as Record<string, { multiple?: boolean }>)[name]?.multiple)
    .map(([name]) => name);
};

const env = (source: NodeJS.ProcessEnv, key: string): string | undefined => {
  const value = source[key];
  return value === undefined || value === "" ? undefined : value;
};

export const resolveConfig = (argv: readonly string[], source: NodeJS.ProcessEnv, cwd: string): ResolvedConfig => {
  for (const arg of argv) {
    if (/^--(executor-)?(api-)?key(=|$)/.test(arg) || /^--token(=|$)/.test(arg)) {
      throw new Error("Pass the Executor key as a file path with --executor-key-file, never as a value");
    }
  }
  const { values, positionals, tokens } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    strict: true,
    tokens: true,
    options: CLI_OPTIONS,
  });
  // parseArgs keeps the LAST value of a repeated single-value option, while anything that reads
  // the argv another way (checkMcpJson, a reviewer) may see the first: never let them disagree.
  const repeated = repeatedOptions(tokens);
  if (repeated.length > 0) throw new Error(`Option --${repeated[0]} is given more than once`);
  if (positionals.length > 1) throw new Error("Unexpected extra argument (values are never echoed)");
  const first = positionals[0];
  const command = (first ?? "serve") as Command;
  if (!COMMANDS.includes(command)) throw new Error("Unknown command (expected serve, rules, status, catalog or help)");
  if (values.codex === true) throw new Error(CODEX_DISABLED);

  const botDir = resolve(cwd, values["bot-dir"] ?? env(source, ENV.botDir) ?? cwd);
  if (!existsSync(botDir) || !statSync(botDir).isDirectory()) throw new Error("The Bot folder does not exist");
  const outside = (label: string, path: string | undefined) =>
    path === undefined ? undefined : assertOutsideBotDir(label, resolve(cwd, path), botDir);

  const backend = values.backend ?? env(source, ENV.backend) ?? "executor";
  if (backend !== "executor" && backend !== "fake") throw new Error('Backend must be "executor" or "fake"');
  const executorKeyFile = outside("The Executor key file", values["executor-key-file"] ?? env(source, ENV.executorKeyFile));
  if (backend === "executor" && executorKeyFile === undefined) {
    throw new Error(`An Executor key file is required (--executor-key-file or ${ENV.executorKeyFile})`);
  }
  const executorDataDir = resolve(cwd, values["executor-data-dir"] ?? env(source, ENV.executorDataDir) ?? join(homedir(), ".executor"));
  const fakeFixture = values.fixture ?? env(source, ENV.fixture);
  if (backend === "fake" && fakeFixture === undefined) throw new Error("The fake backend needs --fixture");

  const auditFile = outside("The audit file", values["audit-file"] ?? env(source, ENV.audit));
  if ((command === "serve" || command === "rules") && auditFile === undefined) {
    throw new Error(`An audit file is required (--audit-file or ${ENV.audit})`);
  }
  const rulesManifest = outside("The rules manifest", values["rules-manifest"] ?? env(source, ENV.rulesManifest));
  if (command === "serve" && rulesManifest === undefined) {
    throw new Error(`A rules manifest is required (--rules-manifest or ${ENV.rulesManifest}); generate it with \`connectors-mcp rules --out\``);
  }
  const rulesSnapshot = env(source, ENV.rulesSnapshot);
  if (command === "serve" && rulesSnapshot === undefined) {
    throw new Error(`${ENV.rulesSnapshot} is required; launch the adapter from the bundle's mcp.json`);
  }
  const outDir = outside("The rules bundle directory", values.out);
  if (command === "rules" && outDir === undefined) throw new Error("rules needs --out <dir> (outside the Bot folder)");

  const timeoutRaw = values["timeout-ms"] ?? env(source, ENV.timeout);
  const timeoutMs = timeoutRaw === undefined ? 600_000 : Number(timeoutRaw);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000) throw new Error("Timeout must be an integer of at least 1000 ms");

  const overridesFile = outside("The overrides file", values.overrides ?? env(source, ENV.overrides));
  const proposalsFile = outside("The proposals file", values["proposals-file"] ?? env(source, ENV.proposals));
  const auditHmacKeyFile = outside("The audit HMAC key file", values["audit-hmac-key-file"] ?? env(source, ENV.auditHmacKey));
  const mode = parseMode(values.mode ?? env(source, ENV.mode));
  if (command === "serve" && mode === "unattended" && proposalsFile === undefined) {
    throw new Error(`Unattended mode needs a proposals file (--proposals-file or ${ENV.proposals})`);
  }
  const claudeSettings = [
    ...(values["claude-settings"] ?? []),
    ...(env(source, ENV.claudeSettings)?.split(":").filter((p) => p.length > 0) ?? []),
  ].map((path) => resolve(cwd, path));
  const connectUrl = values["connect-url"] ?? env(source, ENV.connectUrl);
  const protectPaths = [
    ...(values.protect ?? []),
    ...(env(source, ENV.protect)?.split(":").filter((p) => p.length > 0) ?? []),
  ].map((path) => resolve(cwd, path));

  return {
    command,
    botId: command === "catalog" && (values.bot ?? env(source, ENV.bot)) === undefined ? "catalog" : parseBotId(values.bot ?? env(source, ENV.bot)),
    apps: parseAllowlist(values.apps ?? env(source, ENV.apps)),
    botDir,
    mode,
    serverName: validateServerName(values["server-name"] ?? env(source, ENV.serverName) ?? DEFAULT_SERVER_NAME),
    backend,
    executorUrl: values["executor-url"] ?? env(source, ENV.executorUrl) ?? "http://127.0.0.1:4312",
    ...(executorKeyFile === undefined ? {} : { executorKeyFile }),
    executorDataDir,
    allowRemoteExecutor: values["allow-remote-executor"] === true || env(source, ENV.allowRemote) === "1",
    owner: values.owner ?? env(source, ENV.owner) ?? "local",
    ...(overridesFile === undefined ? {} : { overridesFile }),
    ...(auditFile === undefined ? {} : { auditFile }),
    ...(auditHmacKeyFile === undefined ? {} : { auditHmacKeyFile }),
    ...(proposalsFile === undefined ? {} : { proposalsFile }),
    ...(rulesManifest === undefined ? {} : { rulesManifest }),
    ...(rulesSnapshot === undefined ? {} : { rulesSnapshot }),
    ...(outDir === undefined ? {} : { outDir }),
    withUnattended: values["with-unattended"] === true,
    claudeSettings,
    ...(fakeFixture === undefined ? {} : { fakeFixture: resolve(cwd, fakeFixture) }),
    ...(connectUrl === undefined ? {} : { connectUrl }),
    protectPaths,
    timeoutMs,
  };
};

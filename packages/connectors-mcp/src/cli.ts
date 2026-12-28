#!/usr/bin/env node
/**
 * `connectors-mcp` entry point (Node 24 runs this TypeScript directly).
 *
 *   connectors-mcp serve   stdio MCP server, launched per Bot by the agent CLI via `.mcp.json`
 *   connectors-mcp rules   write the Bot's bundle (rules, launch config, manifest) from one snapshot
 *   connectors-mcp status  connector status as JSON
 *   connectors-mcp check-host  warn about unsafe host set-ups (Codex Bots next to Executor)
 */
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { ExecutorBackend, validateExecutorUrl } from "./backend/executor.ts";
import { FakeBackend, type FakeBackendOptions } from "./backend/fake.ts";
import type { ConnectorBackend } from "./backend/backend.ts";
import { FileAuditSink, hmacInputHash, MemoryAuditSink, readHmacKey } from "./audit.ts";
import { FileProposalSink } from "./proposals.ts";
import { EDITS_DIR, FileEditStore } from "./edits.ts";
import { loadOverrides } from "./classify.ts";
import { buildCatalog, grantableCatalog } from "./catalog.ts";
import { ConnectorGateway } from "./gateway.ts";
import { McpStdioServer } from "./mcp/server.ts";
import { ENV, LAUNCH_ENV_KEYS, pathForms, resolveConfig, USAGE, type ResolvedConfig } from "./config.ts";
import { checkClaudeConfigDir, checkMcpJson, claudeInstalledRules, claudeSettingsFiles } from "./installed-rules.ts";
import { checkHost } from "./host-check.ts";
import { BUNDLE_FILES, manifestWatcher, namingServer, parseRulesGate, renderBundle, serverKeys, snapshotId, writeBundle, type LaunchSpec, type RulesContext } from "./rules.ts";
import { DEFAULT_SERVER_NAME } from "./naming.ts";
import { formatAllowlist } from "./scope.ts";
import { realPath } from "./paths.ts";
// The launcher's own check of who holds the vault's port, not a second copy of it (check-layers.mjs KNOWN_BREAKS).
import { isManagedVault, vaultFetch } from "../../../apps/openbots/src/vaultConnection.mjs";
import type { ConnectorMode } from "./types.ts";

const log = (message: string): void => {
  process.stderr.write(`[connectors-mcp] ${message}\n`);
};

const makeBackend = (config: ResolvedConfig): ConnectorBackend => {
  if (config.backend === "fake") {
    const fixture = JSON.parse(readFileSync(config.fakeFixture as string, "utf8")) as FakeBackendOptions;
    return new FakeBackend(fixture);
  }
  const keyFile = config.executorKeyFile as string;
  const mode = statSync(keyFile).mode;
  if ((mode & 0o077) !== 0) log("warning: the Executor key file is readable by group or others; chmod 600 it");
  return new ExecutorBackend({
    url: config.executorUrl,
    keyFile,
    allowRemote: config.allowRemoteExecutor,
    timeoutMs: config.timeoutMs,
    ...(isManagedVault(keyFile, config.executorUrl) ? { fetch: vaultFetch(keyFile) } : {}),
  });
};

/** How the agent CLI launches the adapter for one server entry (paths only, never the key). */
const launchSpec = (config: ResolvedConfig, mode: ConnectorMode, snapshot: string): LaunchSpec => {
  const env: Record<string, string> = {};
  if (config.backend === "fake") {
    env[ENV.backend] = "fake";
    env[ENV.fixture] = config.fakeFixture as string;
  } else {
    env[ENV.executorUrl] = config.executorUrl;
    env[ENV.executorKeyFile] = config.executorKeyFile as string;
  }
  env[ENV.audit] = config.auditFile as string;
  env[ENV.rulesManifest] = join(config.outDir as string, BUNDLE_FILES.manifest);
  env[ENV.rulesSnapshot] = snapshot;
  if (config.owner !== "local") env[ENV.owner] = config.owner;
  if (config.proposalsFile !== undefined) env[ENV.proposals] = config.proposalsFile;
  if (config.overridesFile !== undefined) env[ENV.overrides] = config.overridesFile;
  if (config.auditHmacKeyFile !== undefined) env[ENV.auditHmacKey] = config.auditHmacKeyFile;
  if (config.connectUrl !== undefined) env[ENV.connectUrl] = config.connectUrl;
  if (config.claudeSettings.length > 0) env[ENV.claudeSettings] = config.claudeSettings.join(":");
  const stray = Object.keys(env).filter((key) => !LAUNCH_ENV_KEYS.has(key));
  if (stray.length > 0) throw new Error(`internal: launch env keys missing from LAUNCH_ENV_KEYS: ${stray.join(", ")}`);
  return {
    command: process.execPath,
    args: [
      fileURLToPath(import.meta.url),
      "serve",
      "--bot",
      config.botId,
      "--apps",
      formatAllowlist(config.apps),
      "--bot-dir",
      config.botDir,
      "--mode",
      mode,
      ...(config.serverName === DEFAULT_SERVER_NAME ? [] : ["--server-name", config.serverName]),
    ],
    env,
  };
};

/** Owner edits handed over before an Allow (edits.ts): beside the audit file, never in the Bot folder. */
const editsDir = (config: ResolvedConfig): string | undefined => (config.auditFile === undefined ? undefined : join(dirname(config.auditFile), EDITS_DIR));

const rulesContext = (config: ResolvedConfig, snapshot: string): RulesContext => {
  // Every protected path in both forms: as typed and resolved through symlinks (/home -> /local/home).
  const optional = (...paths: (string | undefined)[]) =>
    [...new Set(paths.filter((path): path is string => path !== undefined).flatMap(pathForms))];
  return {
    botId: config.botId,
    serverName: config.serverName,
    allowlist: formatAllowlist(config.apps),
    withUnattended: config.withUnattended,
    launch: { interactive: launchSpec(config, "interactive", snapshot), unattended: launchSpec(config, "unattended", snapshot) },
    protectRead: optional(config.executorKeyFile, config.executorDataDir, config.auditHmacKeyFile, config.proposalsFile, editsDir(config), ...config.protectPaths),
    protectWrite: optional(
      config.auditFile,
      editsDir(config),
      config.proposalsFile,
      config.overridesFile,
      config.outDir,
      config.executorKeyFile,
      config.executorDataDir,
      config.auditHmacKeyFile,
    ),
    executorHosts: config.backend === "executor" ? [validateExecutorUrl(config.executorUrl, config.allowRemoteExecutor).host] : [],
  };
};

const main = async (argv: readonly string[]): Promise<number> => {
  if (argv[0] === "help" || argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(USAGE);
    return 0;
  }
  if (argv[0] === "check-host") {
    const { values } = parseArgs({
      args: [...argv.slice(1)],
      strict: true,
      options: { "executor-data-dir": { type: "string" }, "executor-key-file": { type: "string" }, "bots-root": { type: "string" }, "t3-settings": { type: "string" } },
    });
    const findings = checkHost({
      executorDataDir: resolve(values["executor-data-dir"] ?? process.env[ENV.executorDataDir] ?? join(homedir(), ".executor")),
      ...(values["executor-key-file"] === undefined ? {} : { executorKeyFile: resolve(values["executor-key-file"]) }),
      ...(values["bots-root"] === undefined ? {} : { botsRoot: resolve(values["bots-root"]) }),
      // t3-copy-ok: a flag name (the internal check-host CLI), never prose
      ...(values["t3-settings"] === undefined ? {} : { t3Settings: resolve(values["t3-settings"]) }),
    });
    process.stdout.write(`${JSON.stringify({ findings }, null, 2)}\n`);
    return findings.some((finding) => finding.level === "warn") ? 1 : 0;
  }
  const config = resolveConfig(argv, process.env, process.cwd());
  const backend = makeBackend(config);
  const overrides = loadOverrides(config.overridesFile);
  const catalogOptions = {
    overrides,
    serverName: namingServer(config.serverName),
    owner: config.owner,
    ...(config.connectUrl === undefined ? {} : { connectUrl: config.connectUrl }),
  };

  if (config.command === "rules") {
    // One catalog snapshot; every file in the bundle is rendered from it and written together.
    const catalog = await buildCatalog(backend, config.apps, catalogOptions);
    for (const app of catalog.apps) if (app.state !== "connected") log(`${app.app}: ${app.state}${app.reason ? ` (${app.reason})` : ""}`);
    const snapshot = snapshotId(catalog);
    const files = renderBundle(catalog, rulesContext(config, snapshot));
    writeBundle(config.outDir as string, files);
    process.stdout.write(`${JSON.stringify({ out: config.outDir, snapshot, files: [...files.keys()] }, null, 2)}\n`);
    return 0;
  }

  if (config.command === "catalog") {
    // What the app's grant editor shows: every app the user could grant, with the names and
    // classes a Bot granted that app alone would see (management app excluded).
    process.stdout.write(`${JSON.stringify(await grantableCatalog(backend, catalogOptions), null, 2)}\n`);
    return 0;
  }

  const hashInput = config.auditHmacKeyFile === undefined ? undefined : hmacInputHash(readHmacKey(config.auditHmacKeyFile));
  const scope = { botId: config.botId, apps: config.apps, mode: config.mode };

  if (config.command === "status") {
    const gateway = new ConnectorGateway({
      backend,
      scope,
      audit: new MemoryAuditSink(),
      rulesGate: { mode: config.mode, tools: new Map(), apps: new Set() },
      installedRules: { asks: () => false },
      serverKey: serverKeys(config.serverName)[config.mode],
      ...catalogOptions,
    });
    process.stdout.write(`${JSON.stringify(await gateway.status(), null, 2)}\n`);
    return 0;
  }

  const server = serverKeys(config.serverName)[config.mode];
  const expected = {
    bot: config.botId,
    server,
    mode: config.mode,
    snapshot: config.rulesSnapshot as string,
    allowlist: formatAllowlist(config.apps),
  };
  const rulesGate = parseRulesGate(JSON.parse(readFileSync(config.rulesManifest as string, "utf8")), expected);
  // Claude starts stdio MCP servers in the session's cwd: this adapter serves only the Bot folder
  // it was registered for, so a Bot whose session picked up another Bot's entry (a parent
  // folder's .mcp.json) gets nothing.
  if (realPath(process.cwd()) !== realPath(config.botDir)) {
    throw new Error("This adapter runs only in the Bot folder it was registered for (--bot-dir); the session's folder is another one");
  }
  // The ask rules this adapter relies on are the user settings it was installed with: only a
  // Claude session running under THAT config dir (Claude passes CLAUDE_CONFIG_DIR to stdio
  // servers) applies them. Another session in the Bot folder (T3's own Claude, a terminal
  // `claude` in auto mode) has its own rules and gets nothing.
  checkClaudeConfigDir(process.env.CLAUDE_CONFIG_DIR, config.claudeSettings);
  // The CLI must launch exactly this process (argv and environment) under the key it enforces.
  checkMcpJson(config.botDir, {
    botId: config.botId,
    cliPath: fileURLToPath(import.meta.url),
    serverKey: server,
    self: { execPath: process.execPath, execArgv: process.execArgv, argv: process.argv.slice(1), env: process.env },
  });
  const installedRules = claudeInstalledRules(claudeSettingsFiles(config.botDir, config.claudeSettings));
  // Revoking or changing the Bot's apps regenerates (or removes) its bundle: from then on this
  // process refuses every call, reads included, instead of running on the old grant until its
  // session ends.
  const rulesCurrent = manifestWatcher(config.rulesManifest as string, expected);
  const audit = new FileAuditSink(config.auditFile as string);
  const proposals = config.proposalsFile === undefined ? undefined : new FileProposalSink(config.proposalsFile);
  const gateway = new ConnectorGateway({
    backend,
    scope,
    audit,
    rulesGate,
    installedRules,
    rulesCurrent,
    serverKey: server,
    ...(proposals === undefined ? {} : { proposals }),
    ...(hashInput === undefined ? {} : { hashInput }),
    // Interactive only: an unattended call never had a card to edit.
    ...(config.mode === "interactive" && editsDir(config) !== undefined ? { edits: new FileEditStore(editsDir(config) as string) } : {}),
    ...catalogOptions,
  });
  const mcp = new McpStdioServer({
    gateway,
    input: process.stdin,
    output: process.stdout,
    log,
    onClient: (client) => {
      gateway.setClient(client.name);
      // v1 connectors are Claude-only: Codex's sandbox cannot keep the key file from the agent.
      if (/codex/i.test(client.name)) {
        gateway.blockClient("codex_not_supported_v1");
        log("client is Codex: connector tools disabled (v1 is Claude-only)");
      }
    },
  });
  mcp.start();
  log(`serving bot=${config.botId} server=${server} apps=${config.apps.length} mode=${config.mode} backend=${backend.kind}`);
  for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, () => process.exit(0));
  await mcp.closed;
  audit.close();
  proposals?.close();
  return 0;
};

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    log(`error: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 2;
  },
);

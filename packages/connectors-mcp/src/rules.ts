/**
 * Permission rules, launch config and manifest for one Bot, all rendered from ONE catalog snapshot
 * and written together as one bundle (`connectors-mcp rules --out <dir>`), so the CLI gate, the
 * `.mcp.json` entries and the adapter's manifest can never disagree.
 *
 * Bundle files:
 * - `claude-settings.json` → the Bot's `.claude/settings.json`. Read tools in permissions.allow,
 *   every other class in permissions.ask, filtered tools denied. Plus deny rules that keep the agent
 *   away from Executor's key and data dir, the audit/proposal logs and the files that configure it,
 *   and a sandbox block on loopback so the shell cannot reach Executor directly.
 * - `mcp.json` → the Bot's `.mcp.json`: the interactive `<server>` entry only.
 * - With `withUnattended` (opt-in): a `<server>-unattended` entry whose non-read tools return
 *   proposals, its allow rules, and `mcp.unattended.json` (that entry alone, for a routine
 *   workspace). Off by default, and the launcher never asks for it: routines run in the home
 *   thread on the interactive entry.
 * - `manifest.json` → read by the adapter (`--rules-manifest`, required) and by the app (draft cards).
 * - `bundle.json` → snapshot id and SHA-256 of every file, so the app can check it copied a
 *   consistent set.
 *
 * Codex: `codexToml` is for when key isolation exists; nothing emits it (CODEX_DISABLED).
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, fsyncSync, closeSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { namingServer, qualifiedToolName, serverKeys, STATUS_TOOL } from "./naming.ts";

export { namingServer, serverKeys };
import { canonicalJson } from "./audit.ts";
import type { Catalog } from "./catalog.ts";
import type { RulesGate } from "./gateway.ts";
import { isToolClass, type ConnectorMode, type JsonObject, type Permission, type ToolClass } from "./types.ts";

/** Why `rules` never emits Codex config in v1 (see docs/build/CONNECTORS.md §5, caveat 1). */
export const CODEX_DISABLED =
  "Codex connectors are disabled in v1: Codex's sandbox restricts writes and network but not reads, so a Codex Bot " +
  "could read the Executor key file. They stay off until a key broker (adapter under a separate Unix user) or a " +
  "verified Codex deny_read rule exists.";


export interface LaunchSpec {
  readonly command: string;
  readonly args: readonly string[];
  /** Paths and switches only. The Executor key never appears here, only the path to its file. */
  readonly env: Readonly<Record<string, string>>;
}

export interface RulesContext {
  readonly botId: string;
  /** Base server key; the unattended entry is `<base>-unattended`. */
  readonly serverName: string;
  /** Canonical allowlist (`formatAllowlist`) the bundle was generated for; serve must match it. */
  readonly allowlist: string;
  /** Emit the `<server>-unattended` entry (v1.1, off by default). */
  readonly withUnattended?: boolean;
  readonly launch: Readonly<Record<ConnectorMode, LaunchSpec>>;
  /** Absolute paths the agent must not read (Executor key file, Executor data dir…). */
  readonly protectRead: readonly string[];
  /** Absolute paths the agent must not write (audit, proposals, overrides, the bundle…). */
  readonly protectWrite: readonly string[];
  /** Executor's loopback host:port, blocked for the agent's own network access. */
  readonly executorHosts: readonly string[];
  readonly generatedAt?: string;
  /** Codex `tool_timeout_sec`; approval-gated calls wait on the backend. */
  readonly toolTimeoutSec?: number;
}

export interface ManifestTool {
  readonly name: string;
  readonly qualifiedName: string;
  readonly app: string;
  readonly appTool: string;
  readonly class: ToolClass;
  readonly tags: readonly ToolClass[];
  readonly permission: Permission;
  readonly reasons: readonly string[];
}

export interface ManifestFiltered {
  readonly name: string;
  readonly qualifiedName: string;
  readonly app: string;
  readonly appTool: string;
  readonly class: ToolClass;
  readonly reason: string;
}

export interface ManifestServer {
  readonly mode: ConnectorMode;
  readonly tools: readonly ManifestTool[];
  readonly filtered: readonly ManifestFiltered[];
}

export interface RulesManifest {
  readonly version: 2;
  readonly bot: string;
  /** The canonical allowlist the bundle was generated for. */
  readonly allowlist: string;
  /** SHA-256 of the catalog snapshot every file in the bundle was rendered from. */
  readonly snapshot: string;
  readonly generatedAt: string;
  readonly servers: Readonly<Record<string, ManifestServer>>;
  readonly apps: Catalog["apps"];
}

/** Claude path rules: `//abs` is an absolute filesystem path, `/x` is relative to the project. */
const claudeAbs = (path: string): string => `/${path.startsWith("/") ? path : `/${path}`}`;
const uniq = (values: readonly string[]): string[] => [...new Set(values)];
const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

/** Identity of a catalog snapshot: what is exposed, how it is classified, what is filtered. */
export const snapshotId = (catalog: Catalog): string =>
  `sha256:${sha256(
    canonicalJson({
      tools: catalog.tools.map((t) => [t.name, t.app, t.appTool, t.classification.class, t.permission]),
      filtered: catalog.filtered.map((t) => [t.name, t.app, t.appTool, t.class, t.reason]),
      apps: catalog.apps.map((a) => [a.app, a.state, a.tools]),
    }),
  )}`;

const permissionIn = (mode: ConnectorMode, cls: ToolClass): Permission =>
  cls === "read" || mode === "unattended" ? "allow" : "ask";

export const buildManifest = (catalog: Catalog, context: RulesContext): RulesManifest => {
  const keys = serverKeys(context.serverName);
  const server = (mode: ConnectorMode): ManifestServer => ({
    mode,
    tools: [
      {
        name: STATUS_TOOL,
        qualifiedName: qualifiedToolName(keys[mode], STATUS_TOOL),
        app: "connectors",
        appTool: "status",
        class: "read",
        tags: ["read"],
        permission: "allow",
        reasons: ["adapter status tool"],
      },
      ...catalog.tools.map((tool) => ({
        name: tool.name,
        qualifiedName: qualifiedToolName(keys[mode], tool.name),
        app: tool.app,
        appTool: tool.appTool,
        class: tool.classification.class,
        tags: tool.classification.tags,
        permission: permissionIn(mode, tool.classification.class),
        reasons: tool.classification.reasons,
      })),
    ],
    filtered: catalog.filtered.map((tool) => ({
      name: tool.name,
      qualifiedName: qualifiedToolName(keys[mode], tool.name),
      app: tool.app,
      appTool: tool.appTool,
      class: tool.class,
      reason: tool.reason,
    })),
  });
  return {
    version: 2,
    bot: context.botId,
    allowlist: context.allowlist,
    snapshot: snapshotId(catalog),
    generatedAt: context.generatedAt ?? new Date().toISOString(),
    servers: context.withUnattended === true
      ? { [keys.interactive]: server("interactive"), [keys.unattended]: server("unattended") }
      : { [keys.interactive]: server("interactive") },
    apps: catalog.apps,
  };
};

/** Parse a manifest into the gate one adapter process enforces (`--rules-manifest`). */
export const parseRulesGate = (
  value: unknown,
  expected: { bot: string; server: string; mode: ConnectorMode; snapshot?: string; allowlist?: string },
): RulesGate => {
  if (typeof value !== "object" || value === null) throw new Error("Rules manifest must be a JSON object");
  const doc = value as Partial<RulesManifest>;
  if (doc.version !== 2 || typeof doc.servers !== "object" || doc.servers === null) throw new Error("Unsupported rules manifest");
  if (doc.bot !== expected.bot) throw new Error("Rules manifest belongs to another Bot");
  if (expected.allowlist !== undefined && doc.allowlist !== expected.allowlist) {
    throw new Error("The app allowlist in this launch config differs from the one the rules were generated for; regenerate the bundle");
  }
  if (expected.snapshot !== undefined && doc.snapshot !== expected.snapshot) {
    throw new Error("Rules manifest is from a different snapshot than this launch config; regenerate the bundle");
  }
  const server = (doc.servers as Record<string, Partial<ManifestServer>>)[expected.server];
  if (server === undefined || !Array.isArray(server.tools)) throw new Error("Rules manifest has no entry for this server name");
  if (server.mode !== expected.mode) throw new Error(`Rules manifest entry is for ${String(server.mode)} mode, not ${expected.mode}`);
  const tools = new Map<string, { permission: Permission; class: ToolClass }>();
  for (const tool of server.tools) {
    if (typeof tool?.name !== "string" || !isToolClass(tool.class)) continue;
    const permission: Permission = tool.permission === "allow" || tool.permission === "ask" ? tool.permission : "deny";
    tools.set(tool.name, { permission, class: tool.class });
  }
  for (const tool of server.filtered ?? []) {
    if (typeof tool?.name === "string") tools.set(tool.name, { permission: "deny", class: isToolClass(tool.class) ? tool.class : "write" });
  }
  // Apps the rules cover: those connected when the bundle was generated. Tools of any other app
  // (connected later, or added to the allowlist by hand) are refused until the bundle is regenerated.
  const apps = new Set(
    (Array.isArray(doc.apps) ? doc.apps : []).filter((app) => app?.state === "connected" && typeof app.app === "string").map((app) => app.app),
  );
  return { mode: expected.mode, tools, apps };
};

/**
 * Whether the manifest at `path` is still the one this process was started with (same Bot,
 * server, mode, snapshot and allowlist). Re-read only when the file's identity or size changes, so
 * a call costs one `stat`. A missing, unreadable or regenerated-for-another-grant manifest is
 * `false`: the app revoked or changed this Bot's apps, and this session must stop using them.
 */
export const manifestWatcher = (
  path: string,
  expected: { bot: string; server: string; mode: ConnectorMode; snapshot?: string; allowlist?: string },
): (() => boolean) => {
  let seen: string | undefined;
  let current = true;
  return () => {
    let stat;
    try {
      stat = statSync(path);
    } catch {
      seen = undefined;
      return false;
    }
    const identity = `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}`;
    if (identity === seen) return current;
    seen = identity;
    try {
      parseRulesGate(JSON.parse(readFileSync(path, "utf8")), expected);
      current = true;
    } catch {
      current = false;
    }
    return current;
  };
};

export const claudeSettings = (catalog: Catalog, context: RulesContext): JsonObject => {
  const keys = serverKeys(context.serverName);
  const allow: string[] = [];
  const ask: string[] = [];
  const deny: string[] = [];
  const modes: ConnectorMode[] = context.withUnattended === true ? ["interactive", "unattended"] : ["interactive"];
  // Without the unattended entry, deny its whole server key, so a hand-added entry can't use allow-all.
  if (context.withUnattended !== true) deny.push(`mcp__${keys.unattended}`);
  for (const mode of modes) {
    const q = (name: string) => qualifiedToolName(keys[mode], name);
    allow.push(q(STATUS_TOOL));
    for (const tool of catalog.tools) (permissionIn(mode, tool.classification.class) === "allow" ? allow : ask).push(q(tool.name));
    for (const tool of catalog.filtered) deny.push(q(tool.name));
  }
  deny.push(
    // Secrets and state the agent must never read. Read() denies also feed the sandbox's denyRead.
    ...context.protectRead.flatMap((path) => [`Read(${claudeAbs(path)})`, `Read(${claudeAbs(path)}/**)`]),
    // Logs, policy and the bundle the agent must never rewrite. Edit() denies feed denyWrite.
    ...context.protectWrite.flatMap((path) => [`Edit(${claudeAbs(path)})`, `Edit(${claudeAbs(path)}/**)`]),
    // The files that decide what this Bot may do, relative to the Bot folder.
    // `.claude/**` also covers skills and commands, whose `allowed-tools` could pre-approve tools.
    "Edit(/.mcp.json)",
    "Edit(/.claude/**)",
    "Edit(/.claude/settings.json)",
    "Edit(/.claude/settings.local.json)",
    // Executor's API, from WebFetch.
    ...context.executorHosts.map((host) => `WebFetch(domain:${host.split(":")[0]})`),
  );
  return {
    $schema: "https://json.schemastore.org/claude-code-settings.json",
    permissions: { allow: uniq(allow), ask: uniq(ask), deny: uniq(deny) },
    enabledMcpjsonServers: modes.map((mode) => keys[mode]),
    sandbox: {
      enabled: true,
      // No `dangerouslyDisableSandbox` escape hatch for the agent.
      allowUnsandboxedCommands: false,
      network: {
        // The sandbox already denies hosts that aren't allowed; this keeps loopback denied even if
        // a broader allowlist is added later. Executor listens on loopback only.
        deniedDomains: uniq(["127.0.0.1", "localhost", "::1", ...context.executorHosts.map((h) => h.split(":")[0] ?? h)]),
        allowLocalBinding: false,
      },
    },
  };
};

/** `.mcp.json`: both entries (the Bot's own folder), or only the unattended one (routine workspace). */
export const claudeMcpJson = (context: RulesContext, which: "home" | "unattended" = "home"): JsonObject => {
  const keys = serverKeys(context.serverName);
  const entry = (mode: ConnectorMode) => ({
    type: "stdio",
    command: context.launch[mode].command,
    args: [...context.launch[mode].args],
    env: { ...context.launch[mode].env },
  });
  return {
    mcpServers:
      which === "unattended"
        ? { [keys.unattended]: entry("unattended") }
        : context.withUnattended === true
          ? { [keys.interactive]: entry("interactive"), [keys.unattended]: entry("unattended") }
          : { [keys.interactive]: entry("interactive") },
  };
};

// --- TOML (Codex; not emitted in v1) ------------------------------------------------------------

const tomlString = (value: string): string =>
  `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t").replace(/[\u0000-\u001f\u007f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`)}"`;
const tomlKey = (key: string): string => (/^[A-Za-z0-9_-]+$/.test(key) ? key : tomlString(key));
const tomlArray = (values: readonly string[]): string =>
  values.length === 0 ? "[]" : `[\n${values.map((v) => `  ${tomlString(v)},`).join("\n")}\n]`;

/**
 * Codex `config.toml` fragment for the interactive server. Codex 0.162's parser accepts
 * `default_tools_approval_mode`, `enabled_tools`, `disabled_tools` and
 * `[mcp_servers.<s>.tools.<t>] approval_mode = auto|prompt|writes|approve` (verified with
 * `codex mcp get`). NOT emitted by the CLI in v1: see CODEX_DISABLED.
 */
export const codexToml = (catalog: Catalog, context: RulesContext): string => {
  const server = tomlKey(serverKeys(context.serverName).interactive);
  const launch = context.launch.interactive;
  const lines: string[] = [];
  lines.push(`# Generated by @open-bots/connectors-mcp for Bot "${context.botId}" at ${context.generatedAt ?? new Date().toISOString()}.`);
  lines.push("# Read tools run without asking; every other class prompts; filtered tools are disabled.");
  lines.push(`[mcp_servers.${server}]`);
  lines.push(`command = ${tomlString(launch.command)}`);
  lines.push(`args = ${tomlArray(launch.args)}`);
  lines.push(`tool_timeout_sec = ${context.toolTimeoutSec ?? 900}`);
  lines.push("startup_timeout_sec = 30");
  lines.push("# Anything not listed below (e.g. a tool added after generation) prompts.");
  lines.push('default_tools_approval_mode = "prompt"');
  lines.push(`enabled_tools = ${tomlArray([STATUS_TOOL, ...catalog.tools.map((t) => t.name)])}`);
  lines.push(`disabled_tools = ${tomlArray(catalog.filtered.map((t) => t.name))}`);
  lines.push("");
  lines.push(`[mcp_servers.${server}.env]`);
  for (const [key, value] of Object.entries(launch.env)) lines.push(`${tomlKey(key)} = ${tomlString(value)}`);
  const perTool: { name: string; mode: string; cls: string }[] = [
    { name: STATUS_TOOL, mode: "approve", cls: "read" },
    ...catalog.tools.map((t) => ({ name: t.name, mode: t.permission === "allow" ? "approve" : "prompt", cls: t.classification.class })),
  ];
  for (const tool of perTool) {
    lines.push("");
    lines.push(`[mcp_servers.${server}.tools.${tomlKey(tool.name)}]`);
    lines.push(`approval_mode = ${tomlString(tool.mode)} # ${tool.cls}`);
  }
  lines.push("");
  lines.push("[sandbox_workspace_write]");
  lines.push("network_access = false");
  return `${lines.join("\n")}\n`;
};

// --- Bundle ---------------------------------------------------------------------------------------

export const BUNDLE_FILES = {
  manifest: "manifest.json",
  claudeSettings: "claude-settings.json",
  mcp: "mcp.json",
  mcpUnattended: "mcp.unattended.json",
  index: "bundle.json",
} as const;

/** Render every bundle file from one catalog snapshot. */
export const renderBundle = (catalog: Catalog, context: RulesContext): Map<string, string> => {
  const generatedAt = context.generatedAt ?? new Date().toISOString();
  const ctx = { ...context, generatedAt };
  const manifest = buildManifest(catalog, ctx);
  const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
  const files = new Map<string, string>([
    [BUNDLE_FILES.manifest, json(manifest)],
    [BUNDLE_FILES.claudeSettings, json(claudeSettings(catalog, ctx))],
    [BUNDLE_FILES.mcp, json(claudeMcpJson(ctx, "home"))],
  ]);
  if (context.withUnattended === true) files.set(BUNDLE_FILES.mcpUnattended, json(claudeMcpJson(ctx, "unattended")));
  const index = {
    version: 1,
    bot: context.botId,
    snapshot: manifest.snapshot,
    generatedAt,
    install: {
      [BUNDLE_FILES.claudeSettings]: ".claude/settings.json",
      [BUNDLE_FILES.mcp]: ".mcp.json",
      ...(context.withUnattended === true ? { [BUNDLE_FILES.mcpUnattended]: ".mcp.json (routine-only workspace)" } : {}),
    },
    files: Object.fromEntries([...files].map(([name, text]) => [name, `sha256:${sha256(text)}`])),
  };
  files.set(BUNDLE_FILES.index, json(index));
  return files;
};

/**
 * Write a bundle so readers never see a mix of snapshots: files go into a fresh sibling staging
 * directory (0700, files 0600, fsynced), which then replaces `outDir` by rename.
 */
export const writeBundle = (outDir: string, files: ReadonlyMap<string, string>): void => {
  const parent = dirname(outDir);
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const tag = randomBytes(6).toString("hex");
  const staging = join(parent, `.${basename(outDir)}.staging-${tag}`);
  mkdirSync(staging, { mode: 0o700 });
  try {
    for (const [name, text] of files) {
      const fd = openSync(join(staging, name), "wx", 0o600);
      try {
        writeSync(fd, text);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
    }
    const old = join(parent, `.${basename(outDir)}.old-${tag}`);
    const hadOld = existsSync(outDir);
    if (hadOld) renameSync(outDir, old);
    renameSync(staging, outDir);
    if (hadOld) rmSync(old, { recursive: true, force: true });
  } catch (error) {
    rmSync(staging, { recursive: true, force: true });
    throw error;
  }
};

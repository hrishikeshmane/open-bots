// Per-Bot connector grants: what a Bot may do in which app (F5). One request applies a grant
// end to end, server-side, so nothing half-applied is left by a closed tab and nothing the
// browser sends is ever installed as a command:
//
//   PUT /v1/connectors/:botId/grants { version: 1, apps: [{ slug, account?, classes }] }
//     1. checks: a Bot folder with a stored state on a Claude provider instance (Codex Bots get
//        no connectors in v1), Executor set up, classes a subset of read/write/outbound/
//        destructive (financial is off in v1), read always included; an imported Bot only what
//        its bot.json requiredConnectors asks for (409 `above_ceiling`); a grant that writes,
//        sends or deletes only while Bash runs in the required sandbox, or with the explicit
//        `unsandboxedConnectors` opt-in (409 `sandbox_required` otherwise);
//     2. `connectors-mcp rules --out <state>/connectors/<botId>/bundle` from one catalog
//        snapshot (manifest, mcp.json, claude-settings.json, bundle.json), with
//        `--claude-settings <bots settings.json>`: the adapter checks the managed ask rules, and
//        serves only under that CLAUDE_CONFIG_DIR;
//     3. the bundle is checked (hashes from bundle.json) and its `connectors` entry must be
//        exactly the command line this launcher would generate (its node, this checkout's
//        adapter, `serve --bot <id> --apps <grant> --bot-dir <folder> --mode interactive`, the
//        expected env): only then is it written to the Bot folder's `.mcp.json` (bots.mjs). Any
//        failure up to here puts the previous bundle back and keeps the previous allowlist;
//     4. then allowlist.json (the grant a refresh re-applies), the manifest copy for bot-web and
//        installed.json (the entry); the bots settings get every installed Bot's connector rules
//        (ask for non-read tools, allow for reads by exact name) and, in Claude's
//        `allowedMcpServers`, each installed `connectors` command line (`serverCommand`) and
//        T3's own MCP URL (`serverUrl`), so stdio and remote servers are matched exactly.
//   DELETE /v1/connectors/:botId   revoke: `.mcp.json` entry, bundle, allowlist, manifest and
//     install record go, the audit moves to <state>/connectors-archive/<botId>/<ts>.jsonl, the
//     rules are recomputed. New sessions get no connectors; a running adapter sees its
//     manifest gone and refuses every call from then on (rules_changed).
//   POST /v1/connectors/refresh { app? }  regenerate every installed Bot (granted that app),
//     e.g. after an account was connected or disconnected.
//   PUT /v1/connectors/tools-off { slug, off }  the app's tools turned off for every Bot
//     (tools-off.json), then every installed Bot granted it regenerated. A grant's own `off`
//     turns tools off for that Bot. Both reach the adapter as connectors-mcp `--overrides` deny
//     rules (<botId>/overrides.json): an off tool is not listed to the Bot at all.
//   GET /v1/connectors/:botId/audit?limit=N  the adapter's JSONL audit, newest first (a revoked Bot: its newest archive).
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { nodeCommand } from "../env.mjs";
import { botFolder, botIdentity, ceilingViolation, importCeiling, storedBotState, writeBotMcpConnectors } from "./bots.mjs";
import { ensureBotsSettingsWhenFree } from "./botsSettings.mjs";
import { connectorEnsureState, connectorSandboxPolicy, UNSANDBOXED_CONNECTORS_CONFIRM, UNSANDBOXED_CONNECTORS_WARNING } from "./botsSettingsState.mjs";
import {
  assertBotId,
  connectorBotIds,
  getAllowlist,
  grantOverrides,
  installedApps,
  INSTALLED_FILE,
  NON_READ,
  readInstalled,
  readToolsOff,
  removeConnectors,
  TOOL_CLASSES,
  validateAllowlist,
  writeInstalled,
  writeToolsOff,
} from "./connectors.mjs";
import { quarantineViolation, withoutQuarantined } from "./appQuarantine.mjs";
import { auditChainStatus, moveHeadsToArchive, recordAuditHeads } from "./auditChain.mjs";
import { backendArgs, CONNECTORS_CLI, readExecutorConfig, runConnectorsCli } from "./executor.mjs";
import { ensureRoot, GuardError, listManaged, readManaged, removeManaged, resolveManaged, writeManaged } from "./fsguard.mjs";
import { withLock } from "../lock.mjs";

/** Provider instances whose Bots may have connectors: the bots instance (Claude); a dev launcher adds the fake agent for QA. */
export const CONNECTOR_INSTANCES = Object.freeze({ prod: ["claude-bots"], dev: ["claude-bots", "fake"] });
/** v1: never granted (CONNECTORS.md: financial must be explicit; the product keeps it off). */
export const DENIED_CLASSES_V1 = ["financial"];
const BUNDLE = "bundle";
const AUDIT_FILE = "audit.jsonl";
const OVERRIDES_FILE = "overrides.json";
const MAX_AUDIT_TAIL = 512 * 1024;
const MAX_AUDIT_LIMIT = 500;
const FORMATTED = (apps) => apps.map((app) => `${app.slug}${app.account === undefined ? "" : `@${app.account}`}:${app.classes.join("+")}`).join(",");

const sha256 = (text) => `sha256:${createHash("sha256").update(text).digest("hex")}`;
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** One task per key at a time in this process (two tabs saving the same Bot run one after the other). */
const queues = new Map();
function serialized(botId, task) {
  const previous = queues.get(botId) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(task);
  queues.set(botId, next);
  const done = () => {
    if (queues.get(botId) === next) queues.delete(botId);
  };
  // The caller handles `next`'s rejection; this branch only cleans up.
  next.then(done, done);
  return next;
}

/**
 * The lock in the control dir a Bot's grant write holds, from its read of what to apply to its last
 * write (the `rules` run, the bundle, `.mcp.json`, allowlist, manifest, install record and the
 * ensure that ends it). More than one process writes a Bot's grant: the launcher (apply, revoke,
 * refresh) and the CLI beside it (`openbots executor start` after Executor moved refreshes every
 * installed Bot: executorCli.mjs followAddress). Without it, a refresh that read a grant before it
 * was narrowed or revoked and wrote after put the wider grant back (test/grantsWriters.test.mjs).
 * Lock order: lock.mjs.
 */
export const grantLockFile = (paths, botId) => path.join(paths.controlDir, `grant-${assertBotId(botId)}.lock`);
/** How long a grant write waits for another process's write of the same Bot before it gives up, writing nothing. */
export const GRANT_LOCK_WAIT_MS = 60_000;

/**
 * Runs `task` as the one grant write of `botId`: after the writes queued before it in this process,
 * holding grantLockFile against every other process. A lock not taken in time is a 409
 * `grant_busy`, before anything is read or written.
 */
function grantWrite(paths, botId, task, { lockTimeoutMs = GRANT_LOCK_WAIT_MS } = {}) {
  return serialized(botId, async () => {
    ensureRoot(paths.controlDir);
    const file = grantLockFile(paths, botId);
    let holder = null;
    let started = false;
    return withLock(
      file,
      () => {
        started = true;
        return task();
      },
      { timeoutMs: lockTimeoutMs, onWait: (pid) => (holder = pid) },
    ).catch((error) => {
      if (started || error?.word !== "TIMEOUT") throw error;
      throw new GuardError(409, `Another OpenBots command${holder ? ` (pid ${holder})` : ""} is changing this Bot's apps; nothing was changed: try again once it ends`, "grant_busy");
    });
  });
}

/** The grant as v1 allows it: read always, financial never. */
export function validateGrant(value) {
  const allowlist = validateAllowlist(value);
  for (const app of allowlist.apps) {
    const denied = app.classes.filter((cls) => DENIED_CLASSES_V1.includes(cls));
    if (denied.length > 0) throw new GuardError(409, `${app.slug}: ${denied.join(", ")} actions are off for now`);
    if (!app.classes.includes("read")) throw new GuardError(400, `${app.slug}: a grant always includes read`);
  }
  return allowlist;
}

/** The Bot may have connectors: a Bot folder, a stored state, on a Claude instance. */
function assertConnectorBot(paths, botId, { dev }) {
  const { folder } = botFolder(paths, botId);
  const state = storedBotState(paths, botId);
  if (state === null) throw new GuardError(409, "save the Bot first (it has no stored state)");
  const allowed = dev ? CONNECTOR_INSTANCES.dev : CONNECTOR_INSTANCES.prod;
  if (!allowed.includes(state.providerInstanceId)) {
    throw new GuardError(409, `Connectors need a Claude Bot for now: this Bot runs on "${state.providerInstanceId ?? "no provider"}"`);
  }
  return { folder, state };
}

/** 409 `above_ceiling` for anything an imported Bot's spec did not ask for (bots.mjs importCeiling). */
function assertWithinCeiling(paths, botId, state, allowlist) {
  const problem = ceilingViolation(importCeiling(paths, botId, state), allowlist.apps);
  if (problem !== null) throw new GuardError(409, problem, "above_ceiling");
}

const dirsOf = (paths, botId) => ({
  dir: path.join(paths.connectorsDir, botId),
  bundle: path.join(paths.connectorsDir, botId, BUNDLE),
  audit: path.join(paths.connectorsDir, botId, AUDIT_FILE),
  overrides: path.join(paths.connectorsDir, botId, OVERRIDES_FILE),
});

/** The connectors entry this launcher generates for a Bot: the only one it installs. */
export function expectedEntry(paths, config, { botId, folder, apps, snapshot }) {
  const dirs = dirsOf(paths, botId);
  const env =
    config.mode === "fake"
      ? { CONNECTORS_BACKEND: "fake", CONNECTORS_FAKE_FIXTURE: config.fixture }
      : { CONNECTORS_EXECUTOR_URL: config.url, CONNECTORS_EXECUTOR_KEY_FILE: config.keyFile };
  return {
    command: nodeCommand(),
    args: [CONNECTORS_CLI, "serve", "--bot", botId, "--apps", FORMATTED(apps), "--bot-dir", folder, "--mode", "interactive"],
    env: {
      ...env,
      CONNECTORS_AUDIT_FILE: dirs.audit,
      CONNECTORS_RULES_MANIFEST: path.join(dirs.bundle, "manifest.json"),
      CONNECTORS_RULES_SNAPSHOT: snapshot,
      CONNECTORS_CLAUDE_SETTINGS: path.join(paths.claudeBotsDir, "settings.json"),
      CONNECTORS_OVERRIDES_FILE: dirs.overrides,
    },
  };
}

const sameEntry = (a, b) =>
  a?.type === "stdio" &&
  a.command === b.command &&
  Array.isArray(a.args) &&
  a.args.length === b.args.length &&
  a.args.every((arg, index) => arg === b.args[index]) &&
  isRecord(a.env) &&
  Object.keys(a.env).length === Object.keys(b.env).length &&
  Object.entries(b.env).every(([key, value]) => a.env[key] === value);

/** Reads and checks the bundle `rules` just wrote: every file's hash from bundle.json, one Bot, one snapshot. */
function readBundle(paths, botId) {
  const read = (name) => {
    const raw = readManaged(paths.connectorsDir, [botId, BUNDLE, name], { maxBytes: 4 * 1024 * 1024 });
    if (raw === null) throw new GuardError(500, `the rules bundle has no ${name}`);
    return raw.toString("utf8");
  };
  const index = JSON.parse(read("bundle.json"));
  if (index?.version !== 1 || index.bot !== botId || typeof index.snapshot !== "string" || !isRecord(index.files)) throw new GuardError(500, "the rules bundle index is not for this Bot");
  const files = {};
  for (const [name, digest] of Object.entries(index.files)) {
    const text = read(name);
    if (sha256(text) !== digest) throw new GuardError(500, `the rules bundle's ${name} does not match its hash`);
    files[name] = text;
  }
  for (const name of ["manifest.json", "mcp.json"]) if (!(name in files)) throw new GuardError(500, `the rules bundle has no ${name}`);
  const manifest = JSON.parse(files["manifest.json"]);
  if (manifest.bot !== botId || manifest.snapshot !== index.snapshot) throw new GuardError(500, "the rules manifest is not this bundle's");
  return { snapshot: index.snapshot, manifest, mcp: JSON.parse(files["mcp.json"]), claudeSettings: files["claude-settings.json"] ? JSON.parse(files["claude-settings.json"]) : null };
}

/** Recomputes the managed connector rules (every installed Bot) into the bots settings; another process's ensure is waited for off the thread. */
export function syncConnectorRules(paths) {
  return ensureBotsSettingsWhenFree(paths);
}

/** What the bundle's own per-Bot rules deny on paths that the bots settings (global) must cover too. */
function uncoveredBundleDenies(paths, claudeSettings) {
  if (!isRecord(claudeSettings)) return [];
  let globalDeny = [];
  try {
    const raw = readManaged(paths.claudeBotsDir, ["settings.json"], { maxBytes: 4 * 1024 * 1024 });
    globalDeny = raw === null ? [] : (JSON.parse(raw.toString("utf8"))?.permissions?.deny ?? []);
  } catch {
    globalDeny = [];
  }
  const rules = new Set(globalDeny);
  const covered = (tool, target) => {
    if (rules.has(`${tool}(/${target})`)) return true;
    for (let dir = target; dir !== path.dirname(dir); dir = path.dirname(dir)) if (rules.has(`${tool}(/${dir}/**)`)) return true;
    return false;
  };
  const out = [];
  for (const rule of claudeSettings.permissions?.deny ?? []) {
    const match = /^(Read|Edit)\(\/\/(.+?)(\/\*\*)?\)$/.exec(String(rule));
    if (!match) continue;
    const target = `/${match[2]}`;
    if (!covered(match[1], target)) out.push(rule);
  }
  return [...new Set(out)];
}

/** A grant that writes, sends or deletes somewhere. */
const acts = (allowlist) => allowlist.apps.some((app) => app.classes.some((cls) => NON_READ.has(cls)));

/** The Bot's current bundle files, to put back if a save fails half way. */
function snapshotBundle(paths, botId) {
  const files = new Map();
  for (const { name } of listManaged(paths.connectorsDir, [botId, BUNDLE])) {
    const raw = readManaged(paths.connectorsDir, [botId, BUNDLE, name], { maxBytes: 4 * 1024 * 1024 });
    if (raw !== null) files.set(name, raw);
  }
  return files;
}

function restoreBundle(paths, botId, files) {
  removeManaged(paths.connectorsDir, [botId, BUNDLE], { recursive: true });
  for (const [name, raw] of files) writeManaged(paths.connectorsDir, [botId, BUNDLE, name], raw);
}

async function applyUnlocked(paths, botId, allowlist, { dev }) {
  const { folder, state } = assertConnectorBot(paths, botId, { dev });
  try {
    assertWithinCeiling(paths, botId, state, allowlist);
  } catch (error) {
    // What is installed may be above the cap too (it was lowered): paused at once, not at the next ensure.
    if (readInstalled(paths.connectorsDir, botId) !== null) await syncConnectorRules(paths);
    throw error;
  }
  const { config, problem } = readExecutorConfig(paths, { dev });
  if (config === null) throw new GuardError(409, problem ?? "Apps aren't running: start them on Connect apps first");
  // A held-back slug (appQuarantine.mjs) is installed for no Bot; the saved allowlist keeps it.
  const apps = withoutQuarantined(paths, allowlist.apps);
  // Without the sandbox, approving any shell command hands out the Executor key: no acting grant
  // then, unless the user opted in with its own confirm (botsSettings.mjs).
  const policy = connectorSandboxPolicy(paths);
  if (acts(allowlist) && !policy.nonReadAllowed) {
    // The remedy that fits: installed but optional only needs the requirement back.
    const remedy =
      policy.escapes.length > 0
        ? `remove ${policy.escapes.join(", ")} from the bots settings.json (they run commands outside the sandbox)`
        : policy.available
          ? "set the sandbox back to required (Settings › Computer › Bot's computer)"
          : policy.missing.every((entry) => entry === "bwrap" || entry === "socat")
            ? `install ${policy.missing.join(" and ") || "bubblewrap and socat"} on the server host`
            : "do what `openbots setup` says about the Bots' sandbox";
    throw new GuardError(409, `${UNSANDBOXED_CONNECTORS_WARNING} Grant read only, ${remedy}, or allow unsandboxed connectors.`, "sandbox_required");
  }
  ensureRoot(paths.connectorsDir);
  const dirs = dirsOf(paths, botId);
  const hadState = fs.existsSync(dirs.dir);
  resolveManaged(paths.connectorsDir, [botId, BUNDLE], { create: true });
  // Nothing of this save counts until its bundle passed every check: the allowlist (what a
  // refresh re-applies), the manifest, the Bot's .mcp.json and install record are written
  // after; a failure puts the previous bundle back, so a running adapter keeps its grant.
  const previous = snapshotBundle(paths, botId);
  const previousOverrides = readManaged(paths.connectorsDir, [botId, OVERRIDES_FILE], { maxBytes: 4 * 1024 * 1024 });
  writeManaged(paths.connectorsDir, [botId, OVERRIDES_FILE], `${JSON.stringify(grantOverrides(allowlist, readToolsOff(paths.connectorsDir)), null, 2)}\n`);
  let bundle;
  let expected;
  let installed;
  try {
    const run = await runConnectorsCli(
      [
        "rules",
        "--bot",
        botId,
        "--apps",
        FORMATTED(apps),
        "--bot-dir",
        folder,
        ...backendArgs(config),
        "--audit-file",
        dirs.audit,
        "--claude-settings",
        path.join(paths.claudeBotsDir, "settings.json"),
        "--overrides",
        dirs.overrides,
        "--out",
        dirs.bundle,
      ],
      { cwd: dirs.dir },
    );
    if (run.code !== 0) throw new GuardError(502, `connectors-mcp rules failed: ${run.stderr.trim().split("\n").at(-1) ?? "error"}`);
    bundle = readBundle(paths, botId);
    const servers = isRecord(bundle.mcp?.mcpServers) ? bundle.mcp.mcpServers : {};
    expected = expectedEntry(paths, config, { botId, folder, apps, snapshot: bundle.snapshot });
    if (Object.keys(servers).join(",") !== "connectors" || !sameEntry(servers.connectors, expected)) {
      throw new GuardError(500, "the generated .mcp.json entry is not the one this launcher expects; nothing was installed");
    }
    // Claude expands ${VAR} in a server's command line on both sides of the serverCommand match.
    if ([expected.command, ...expected.args].some((part) => part.includes("$"))) throw new GuardError(409, "a path in the connectors command line contains '$'; refusing to install it");
    installed = writeBotMcpConnectors(paths, botId, { type: "stdio", command: expected.command, args: expected.args, env: expected.env });
  } catch (error) {
    if (hadState) {
      restoreBundle(paths, botId, previous);
      if (previousOverrides === null) removeManaged(paths.connectorsDir, [botId, OVERRIDES_FILE]);
      else writeManaged(paths.connectorsDir, [botId, OVERRIDES_FILE], previousOverrides);
    } else removeConnectors(paths.connectorsDir, botId);
    throw error;
  }
  const entry = { type: "stdio", command: expected.command, args: expected.args, env: expected.env };
  writeManaged(paths.connectorsDir, [botId, "allowlist.json"], `${JSON.stringify(allowlist, null, 2)}\n`);
  writeManaged(paths.connectorsDir, [botId, "manifest.json"], `${JSON.stringify(bundle.manifest, null, 2)}\n`);
  writeInstalled(paths.connectorsDir, botId, { entry, snapshot: bundle.snapshot, mcpJson: installed.path, installedAt: new Date().toISOString() });
  const info = await syncConnectorRules(paths);
  const tools = bundle.manifest.servers?.connectors?.tools ?? [];
  return {
    botId,
    allowlist,
    snapshot: bundle.snapshot,
    apps: bundle.manifest.apps ?? [],
    tools: { read: tools.filter((tool) => tool.permission === "allow").length, ask: tools.filter((tool) => tool.permission === "ask").length },
    mcpJson: installed.path,
    otherServers: installed.kept,
    uncoveredDenies: uncoveredBundleDenies(paths, bundle.claudeSettings),
    rules: { ask: info.connectorRules?.ask?.length ?? 0, allow: info.connectorRules?.allow?.length ?? 0, pins: info.mcpServers?.pinned?.length ?? 0 },
  };
}

/** PUT /v1/connectors/:botId/grants. An empty grant revokes everything. */
export function applyGrants(paths, botId, value, { dev = false, lockTimeoutMs } = {}) {
  assertBotId(botId);
  const allowlist = validateGrant(value);
  if (allowlist.apps.length === 0) return revokeAll(paths, botId);
  return grantWrite(paths, botId, () => applyUnlocked(paths, botId, allowlist, { dev }), { lockTimeoutMs });
}

/**
 * DELETE /v1/connectors/:botId: removes the Bot's connectors entry from its `.mcp.json` (when
 * the folder still exists), then all its connector state, then recomputes the rules.
 */
export function revokeAll(paths, botId) {
  assertBotId(botId);
  return grantWrite(paths, botId, async () => {
    let mcpJson = null;
    try {
      mcpJson = writeBotMcpConnectors(paths, botId, null);
    } catch (error) {
      // The Bot folder is already gone (a deleted Bot): nothing to uninstall there.
      if (!(error instanceof GuardError && error.status === 404)) throw error;
    }
    // The audit outlives the grant: what the Bot did with its apps stays readable.
    const archived = archiveAudit(paths, botId);
    const deleted = removeConnectors(paths.connectorsDir, botId);
    await syncConnectorRules(paths);
    return { deleted, uninstalled: mcpJson?.removed ?? false, mcpJson: mcpJson?.path ?? null, archivedAudit: archived };
  });
}

const archiveRoot = (paths) => paths.connectorsArchiveDir ?? path.join(paths.root, "connectors-archive");

// Which Bot an archive belongs to: bots.mjs `botIdentity` (the stored state's project and creation
// time, hashed), shared with the automatic-work limits. Null: no stored state (nothing to serve to).

/** `<timestamp>--<identity>.jsonl` → the archive time as ISO (null for another name). */
function archivedAt(name) {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z--[0-9a-f]{12}\.jsonl$/.exec(name);
  return match ? `${match[1]}T${match[2]}:${match[3]}:${match[4]}.${match[5]}Z` : null;
}

/**
 * Moves the Bot's audit to <state>/connectors-archive/<botId>/<timestamp>--<identity>.jsonl
 * (0600, never through a symlink) before its connector state goes. Returns the archive path, or
 * null when there was nothing to keep.
 */
function archiveAudit(paths, botId) {
  const source = resolveManaged(paths.connectorsDir, [botId, AUDIT_FILE]);
  if (!source.exists) return null;
  const stat = fs.lstatSync(source.path);
  if (!stat.isFile() || stat.size === 0) return null;
  const root = ensureRoot(archiveRoot(paths));
  // A Bot without a stored state gets an identity no Bot has: its archive is kept, never served.
  const identity = botIdentity(paths, botId) ?? createHash("sha256").update(`orphan\n${Date.now()}\n${Math.random()}`).digest("hex").slice(0, 12);
  const name = `${new Date().toISOString().replace(/[:.]/g, "-")}--${identity}.jsonl`;
  const target = resolveManaged(root, [botId, name], { create: true });
  // The chain heads recorded for the live file now belong to its archive.
  moveHeadsToArchive(paths, botId, name);
  if (target.exists) throw new GuardError(409, "an audit archive with this timestamp already exists; try again");
  try {
    fs.renameSync(source.path, target.path);
  } catch (error) {
    if (error.code !== "EXDEV") throw error;
    fs.copyFileSync(source.path, target.path, fs.constants.COPYFILE_EXCL);
    fs.unlinkSync(source.path);
  }
  fs.chmodSync(target.path, 0o600);
  return target.path;
}

/**
 * The newest archived audit of THIS Bot (same slug and same identity), or null: a new Bot that
 * reuses a deleted one's slug never sees the old Bot's calls (C-010).
 */
function latestArchive(paths, botId) {
  const root = archiveRoot(paths);
  if (!fs.existsSync(root)) return null;
  const identity = botIdentity(paths, botId);
  if (identity === null) return null;
  const files = listManaged(root, [botId]).filter((file) => file.name.endsWith(`--${identity}.jsonl`) && archivedAt(file.name) !== null);
  return files.length === 0 ? null : { file: path.join(root, botId, files.at(-1).name), at: archivedAt(files.at(-1).name) };
}

/** POST /v1/connectors/refresh { app? }: regenerate every installed Bot (that has `app`), e.g. after connecting it. */
export async function refreshGrants(paths, { app } = {}, { dev = false, beforeApply } = {}) {
  const refreshed = [];
  const failed = [];
  for (const botId of connectorBotIds(paths.connectorsDir)) {
    try {
      // Read inside the Bot's grant write: a grant narrowed or revoked while this refresh waited for
      // it is re-applied as it is now, never as it was before.
      const applied = await grantWrite(paths, botId, async () => {
        if (readInstalled(paths.connectorsDir, botId) === null) return false;
        const allowlist = getAllowlist(paths.connectorsDir, botId);
        if (allowlist === null || (app !== undefined && !allowlist.apps.some((entry) => entry.slug === app))) return false;
        // Tests only: what to apply is read, nothing written yet (test/grantsWriters.test.mjs).
        await beforeApply?.(botId);
        await applyUnlocked(paths, botId, validateGrant(allowlist), { dev });
        return true;
      });
      if (applied) refreshed.push(botId);
    } catch (error) {
      failed.push({ botId, error: error.message });
    }
  }
  // A refresh refused (e.g. above a lowered cap) must not leave the installed grant running: the
  // ensure pauses what is installed above its cap.
  if (failed.length > 0) await syncConnectorRules(paths);
  return { refreshed, failed };
}

/**
 * PUT /v1/connectors/tools-off { slug, off }: the app's tools turned off for every Bot, then
 * every installed Bot granted the app regenerated (its sessions get the new list; a running one
 * is refused from its next call, rules_changed).
 */
export async function setToolsOff(paths, value, { dev = false } = {}) {
  if (!isRecord(value)) throw new GuardError(400, "expected { slug, off: [tool names] }");
  ensureRoot(paths.connectorsDir);
  // One write at a time (two apps' pages saving at once); the key is no Bot id (it has a dot).
  const off = await serialized("tools-off.json", () => writeToolsOff(paths.connectorsDir, value.slug, value.off ?? []));
  const { refreshed, failed } = await refreshGrants(paths, { app: value.slug }, { dev });
  return { slug: value.slug, off, refreshed, failed };
}

/** Every Bot's grant and install state, for Connect apps ("which Bots use each"). */
export function connectorsOverview(paths) {
  const bots = [];
  const { suspended, mismatched, aboveCap } = connectorEnsureState(paths);
  const policy = connectorSandboxPolicy(paths);
  for (const botId of connectorBotIds(paths.connectorsDir)) {
    // `paused`: the last ensure did not pin this Bot (an acting grant without the sandbox, or a
    // changed .mcp.json entry): its sessions start without apps until that is fixed.
    const held = (() => {
      try {
        const record = readInstalled(paths.connectorsDir, botId);
        return record !== null && quarantineViolation(paths, installedApps(record.entry)) !== null;
      } catch {
        return false;
      }
    })();
    const flags = { paused: held ? "app_held" : aboveCap.includes(botId) ? "above_ceiling" : suspended.includes(botId) ? "sandbox" : mismatched.includes(botId) ? "mcp_json_changed" : null };
    try {
      const installed = readInstalled(paths.connectorsDir, botId);
      bots.push({ botId, allowlist: getAllowlist(paths.connectorsDir, botId), installed: installed !== null, snapshot: installed?.snapshot ?? null, installedAt: installed?.installedAt ?? null, problem: null, ...flags });
    } catch (error) {
      bots.push({ botId, allowlist: null, installed: false, snapshot: null, installedAt: null, problem: error.message, ...flags });
    }
  }
  return {
    bots,
    /** Tools turned off for every Bot, by app slug (PUT /v1/connectors/tools-off). */
    toolsOff: readToolsOff(paths.connectorsDir).apps,
    /** Whether a grant may write, send or delete now; `warning` is the line every acting-grant surface shows. */
    // `available` and `required` tell the remedy apart: install bwrap/socat, or require the sandbox again.
    policy: {
      nonReadAllowed: policy.nonReadAllowed,
      sandboxed: policy.sandboxed,
      unsandboxedOptIn: policy.unsandboxedOptIn,
      available: policy.available,
      required: policy.required,
      missing: policy.missing,
      escapes: policy.escapes,
      warning: UNSANDBOXED_CONNECTORS_WARNING,
      confirm: UNSANDBOXED_CONNECTORS_CONFIRM,
    },
  };
}

/** GET /v1/connectors/:botId/audit?limit=N: the adapter's audit lines (no inputs: hashes only), newest first. */
export function readAudit(paths, botId, { limit = 50 } = {}) {
  assertBotId(botId);
  const count = Math.max(1, Math.min(MAX_AUDIT_LIMIT, Number.isInteger(limit) ? limit : 50));
  const live = path.join(paths.connectorsDir, botId, AUDIT_FILE);
  // A revoked Bot has no live audit: its newest archive answers instead.
  const archived = fs.existsSync(live) ? null : latestArchive(paths, botId);
  const file = archived?.file ?? live;
  let fd;
  try {
    // The adapter appends with O_APPEND | O_NOFOLLOW; read it the same way (never a symlink).
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  } catch (error) {
    if (error.code === "ENOENT") return { entries: [], total: 0, truncated: false, file, archived: false, archivedAt: null };
    if (error.code === "ELOOP") throw new GuardError(403, "refusing to read the audit through a symlink");
    throw error;
  }
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) throw new GuardError(409, "the audit is not a regular file");
    const start = Math.max(0, stat.size - MAX_AUDIT_TAIL);
    const buffer = Buffer.alloc(stat.size - start);
    fs.readSync(fd, buffer, 0, buffer.length, start);
    let lines = buffer.toString("utf8").split("\n");
    if (start > 0) lines = lines.slice(1);
    const parsed = [];
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const entry = JSON.parse(line);
        if (isRecord(entry) && typeof entry.ts === "string" && typeof entry.tool === "string") parsed.push(entry);
      } catch {
        // a torn last line while the adapter writes
      }
    }
    // An acting call writes an intent line before it is sent and an outcome line after: one call
    // shows once (its outcome). An intent with no outcome (the adapter died mid-call) stays,
    // as `pending`: it may have been sent.
    const finished = new Set(parsed.filter((entry) => entry.phase === "outcome" && typeof entry.callId === "string").map((entry) => entry.callId));
    const entries = parsed.filter((entry) => !(entry.phase === "intent" && finished.has(entry.callId))).map(pickAudit);
    entries.reverse();
    // archived: the Bot's apps were removed; `archivedAt` says when (bot-web shows it as earlier, not current).
    // chain: the whole file against its hash chain and the heads recorded on each ensure.
    const chain = auditChainStatus(paths, botId, file);
    // Checked first, then recorded: a line logged since the last ensure can't be cut unnoticed after this read.
    if (archived === null) recordAuditHeads(paths);
    return { entries: entries.slice(0, count), total: entries.length, truncated: start > 0, file, archived: archived !== null, archivedAt: archived?.at ?? null, chain };
  } finally {
    fs.closeSync(fd);
  }
}

const AUDIT_FIELDS = ["ts", "bot", "mode", "phase", "callId", "client", "tool", "app", "appTool", "class", "inputHash", "decision", "result", "backendApproval", "errorCode", "durationMs", "editedFrom"];
const pickAudit = (entry) => Object.fromEntries(AUDIT_FIELDS.filter((key) => entry[key] !== undefined).map((key) => [key, entry[key]]));

export { INSTALLED_FILE, TOOL_CLASSES };

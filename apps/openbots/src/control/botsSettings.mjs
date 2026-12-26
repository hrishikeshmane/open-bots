// The user-level Claude settings of the "bots" provider instance
// (<state>/claude-bots/settings.json, its CLAUDE_CONFIG_DIR). Bots run on
// their own config dir, never the user's ~/.claude (plan-gate decision 3),
// with:
//   - bypass and auto mode disabled, reads outside the working dirs blocked;
//   - T3's cross-thread tools denied (an agent must not message other
//     threads or answer approval cards); the T3 tools a Bot may use (its own
//     routines, helpers, Pages) open only behind the T3 guard (t3Guard/);
//     T3's browser and device tools denied (they reach the network and
//     local files);
//   - Edit/Write denied on persona and harness files (CLAUDE.md, AGENTS.md,
//     SOUL.md, .mcp.json, .claude/**, .openbots/** where BotState lived), on
//     T3's home and the live installs, and on the launcher's own state, for
//     every spelling of each path ($HOME here is a symlink: /home/u -> /local/home/u);
//   - Read denied on Executor's data, connector state, Bot state, secrets and T3's state DB;
//   - Bash denied for the launcher and T3 CLIs (pairing codes, tokens);
//   - MCP servers: only `t3-code`, `connectors`, `computer` (while a Bot's
//     Computer is on) and opted-in names, fail-closed
//     through Claude's `allowedMcpServers` (every source: user, project and
//     ancestor `.mcp.json`, plugins, --mcp-config); every other name we learn
//     (a wrapper's seeded server, one in ~/.mcp.json, `$OPEN_BOTS_DENY_MCP`,
//     session transcripts) is denied as well, because a deny beats any allowlist
//     a project file adds (mcpPolicy.mjs); user-scope entries are stripped;
//   - the Bash sandbox required (`failIfUnavailable`), with an explicit opt-out;
//   - connector tools on `permissions.ask` (bot-web sets them through the API).
//
// Merge-friendly: entries the user (or the connectors bundle) added by hand
// survive; entries this launcher wrote last time are replaced, tracked in
// <state>/control/bots-settings.state.json. Our required keys always win.
// Options a super user may change live in <state>/control/bots-options.json.
//
// The parts, one direction of calls (ensureBotsSettings here uses all of them):
//   botsPolicy.mjs          the fixed lists (tools by class, persona files, local hosts, MCP names)
//   botsSettingsState.mjs   the launcher's own files and their readers (state, options, models)
//   botsRules.mjs           managedRules: every rule, from paths and what the scans found (pure)
//   botsSettingsMerge.mjs   buildBotsSettings: the rules written into the file found (pure)
//   botsProviderInfo.mjs    botsProviderInfo: what the control API shows about the dir
// This file keeps the writer (ensureBotsSettings).
import * as fs from "node:fs";
import * as path from "node:path";

import { recordAuditHeads } from "./auditChain.mjs";
import { recordFolderFiles } from "./botFolderRecord.mjs";
import { MAX_DENIED_TEMP_DIRS, writeBotFolderSettings } from "./botFolderSettings.mjs";
import { botFolderScan, ceilingViolation, importCeiling, MAX_BOTS, readBotMcpJson, storedBotState } from "./bots.mjs";
import { roomSeatFolders } from "./roomSeats.mjs";
import { quarantineViolation } from "./appQuarantine.mjs";
import { installedConnectorRules } from "./connectors.mjs";
import { endpointProblems, readEndpoints, t3McpUrl } from "./endpoints.mjs";
import { executorDenyPaths } from "./executor.mjs";
import { chmodManaged, ensureRoot, GuardError, readManaged, removeManaged, writeManaged } from "./fsguard.mjs";
import { ADMITTED_SIGNALS, auditSessions, configuredOptInServers, discoverConfiguredMcpServers } from "./mcpPolicy.mjs";
import { dropInvalidPreservedSettings } from "./settingsShape.mjs";
import { discoverHostAgents, discoverHostSkills, discoverNestedBotSkills, hostMemoryExcludes } from "./hostContext.mjs";
import { botsPath, botsPathReadAllowed, botsPathWriteDenied, botsSandboxSupport, refusedOnServerPath, sandboxFacts, sandboxToolsBin } from "./sandbox.mjs";
import { readT3Settings } from "../t3Settings.mjs";
import { claudeComputerRules, ensureComputerRoot } from "../computer/enable.mjs";
import { COMPUTER_SERVER } from "../computer/tools.mjs";
import { T3_GUARDED_TOOLS as GUARDED_TOOL_NAMES } from "./t3Guard/index.mjs";
import { folderHooksProblem, t3GuardInstall } from "./t3Guard/api.mjs";
import { ASK_RULE, RESERVED_MCP_SERVERS } from "./botsPolicy.mjs";
import { BOTS_SETTINGS_CREATE_LIMIT, BOTS_SETTINGS_LOCK, CLAUDE_SETTINGS_MAX_BYTES, CLAUDE_STATE_FILE, connectorSandboxPolicy, lockdownProblem, MAX_SETTINGS_BYTES, OPTIONS_FILE, readJson, readOptions, readState, SETTINGS_FILE, settingsSizeOf, STATE_FILE, uncoveredBotFolders, validateAskRules, validateOptions } from "./botsSettingsState.mjs";
import { allowedMcpServerNames, botRootDenyWrites, denyWriteBytes, LAST_RESORT_MAX_BYTES, lastResortRules, lockdownRules, managedRules, spellings } from "./botsRules.mjs";
import { withCanonicalPaths } from "../paths.mjs";
import { isLockTimeout, lockTimeout, tryAcquireLock, waitForLockFree, withLockSync } from "../lock.mjs";
import { ensuresStopped, inTurn, notWriting, runInThread, settingsIdleNow, whileWriting } from "./botsSettingsThread.mjs";
import { buildBotsSettings } from "./botsSettingsMerge.mjs";
import { botsProviderInfo } from "./botsProviderInfo.mjs";
import { beginGate, finishGate, markSettings } from "./botsGate.mjs";
import { MAC_DEV_TOOLS_MISSING, macDeveloperTools } from "../macDevTools.mjs";

// Names the verify suites (scripts/verify-*.mjs), the T3 guard's late import (t3Guard/helpers.mjs)
// and the handoff worker still take from here; everything else is imported from its part.
export { CWD_MOVING_TOOLS, MANAGED_ENV, SELF_DRIVING_TOOLS, T3_ALLOWED_TOOLS, T3_ASK_TOOLS, T3_BROWSER_TOOLS, T3_GUARDED_TOOLS } from "./botsPolicy.mjs";
export { DEFAULT_OPTIONS, readBotsModels, readOptions, settingsLockBusy, settingsLockProblem, SETTINGS_LOCK_SLOW_MS } from "./botsSettingsState.mjs";
export { hostClaudeTempRules, managedRules, spellings } from "./botsRules.mjs";
export { buildBotsSettings } from "./botsSettingsMerge.mjs";

const unique = (values) => [...new Set(values)];
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Makes `dir` the empty, read-only ZDOTDIR (shellStartupEnv): anything found in it is removed and
 * reported, as for codex-bots' (codexBotsConfig.mjs). Returns the problems.
 */
export function ensureEmptyZdotdir(dir) {
  ensureRoot(dir);
  const problems = [];
  if ((fs.statSync(dir).mode & 0o200) === 0) fs.chmodSync(dir, 0o755);
  for (const name of fs.readdirSync(dir)) {
    problems.push(`${dir} held ${name}; removed (it must stay empty)`);
    removeManaged(dir, [name], { recursive: true, allowDot: true });
  }
  fs.chmodSync(dir, 0o555);
  return problems;
}
const MCP_SERVER_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const MAX_UNEXPECTED_EVENTS = 50;
/**
 * Learned names kept (a Bot must not grow the state file without bound); the injected seeds
 * are always denied. Names a transcript shows Claude ADMITTED (servers that got past the
 * allowlist) are kept in their own list, ahead of the rest and never evicted by host-config
 * names; host-config and older names share the second cap.
 */
export const MAX_ADMITTED_MCP_SERVERS = 256;
export const MAX_SEEN_MCP_SERVERS = 512;
const MAX_DROPPED_SETTINGS_HISTORY = 20;

/**
 * Removes MCP servers Bots may not inherit from the config dir's .claude.json (user scope,
 * and local scope under `projects`): everything but `keep` (the super user's opt-ins; an
 * entry named t3-code or connectors there is an impostor). Returns what it found and removed.
 */
export function scrubUserMcpServers(configDir, keep) {
  const file = readJson(configDir, [CLAUDE_STATE_FILE], { allowDot: true });
  if (file.problem) throw new GuardError(409, file.problem);
  if (!isRecord(file.value)) return { found: [], removed: [] };
  const state = file.value;
  const found = [];
  const removed = [];
  const scrub = (holder) => {
    if (!isRecord(holder?.mcpServers)) return;
    for (const name of Object.keys(holder.mcpServers)) {
      found.push(name);
      if (!keep.has(name)) {
        delete holder.mcpServers[name];
        removed.push(name);
      }
    }
  };
  scrub(state);
  if (isRecord(state.projects)) for (const project of Object.values(state.projects)) scrub(project);
  if (removed.length > 0) writeManaged(configDir, [CLAUDE_STATE_FILE], `${JSON.stringify(state, null, 2)}\n`, { allowDot: true });
  else chmodManaged(configDir, [CLAUDE_STATE_FILE], 0o600, { allowDot: true });
  return { found: unique(found), removed: unique(removed) };
}

/** Names a transcript shows Claude admitted (`called` alone is the model's say-so and is ignored). */
const admittedNames = (sessions) =>
  sessions.flatMap(({ servers }) => [...servers].filter(([, signals]) => [...signals].some((signal) => ADMITTED_SIGNALS.has(signal))).map(([name]) => name));

/**
 * MCP server names Bot sessions actually got despite the policy, from the transcript audit:
 * `[{ name, session, signals, at }]`, newest last, capped. Each name is also learned (denied).
 */
function unexpectedEvents(previous, sessions, allowed, at) {
  const events = Array.isArray(previous) ? previous.filter((event) => isRecord(event) && typeof event.name === "string") : [];
  for (const { session, servers } of sessions) {
    for (const [name, signals] of servers) {
      if (allowed.has(name) || ![...signals].some((signal) => ADMITTED_SIGNALS.has(signal))) continue;
      events.push({ name, session, signals: [...signals].sort(), at });
    }
  }
  return events.slice(-MAX_UNEXPECTED_EVENTS);
}

/**
 * Ensures the bots config dir exists (0700, a plain directory), strips user-scope MCP
 * servers it may not inherit, learns the names of servers configured where Bot sessions
 * would pick them up (ancestor and Bot-folder `.mcp.json`, Bot-folder settings) and of any
 * that reached a session (transcript audit), and writes its settings.json (0600).
 * `askRules` replaces the managed connector ask rules; `options` patches the super-user options.
 */
export function ensureBotsSettings(paths, options) {
  // Never inside itself: the lock below would wait for its own holder until it timed out.
  if (ensuring) throw new Error("an ensure of the Bots' settings is already under way in this process; it does not run inside itself");
  ensureRoot(paths.controlDir);
  ensuring = true;
  try {
    // One writer at a time across processes, from its first read to its last write (BOTS_SETTINGS_LOCK).
    // A lock it cannot take in time throws before anything is read or written: the files stay as the
    // last ensure left them. One pass: each path it names is resolved once.
    return withLockSync(path.join(paths.controlDir, BOTS_SETTINGS_LOCK), () => ensureUnderLock(paths, options), {
      timeoutMs: options?.lockTimeoutMs ?? BOTS_SETTINGS_LOCK_WAIT_MS,
    });
  } finally {
    ensuring = false;
  }
}

/** The ensure's one pass, for a caller that holds BOTS_SETTINGS_LOCK (ensureBotsSettings, and the launcher's: botsSettingsThread.mjs). */
export const ensureUnderLock = (paths, options) => withCanonicalPaths(() => ensureOnce(paths, options));

/**
 * ensureBotsSettings for the launcher, whose one thread answers every request and every Bot's
 * permission check: nothing of it holds that thread. The ensures of this process run one at a time
 * (botsSettingsThread.mjs `inTurn`), another process's is waited for off the thread
 * (waitForLockFree), and the pass itself runs in a worker thread while this one holds the lock. The
 * lock is tried once, and waited for again if another took it first. `prepare()` runs right before
 * each try and returns options to merge (the launcher's probes, so what is written is as fresh as
 * the write). A lock still not taken after `waitMs` throws before anything is read or written, as
 * ensureBotsSettings does: the files stay as the last ensure left them.
 */
export async function ensureBotsSettingsWhenFree(paths, { prepare = async () => ({}), waitMs = BOTS_SETTINGS_LOCK_WAIT_MS, worker, ...options } = {}) {
  const file = path.join(paths.controlDir, BOTS_SETTINGS_LOCK);
  return inTurn(file, async () => {
    ensureRoot(paths.controlDir);
    const deadline = Date.now() + waitMs;
    for (;;) {
      await waitForLockFree(file, { timeoutMs: Math.max(0, deadline - Date.now()) });
      const asked = { ...options, ...(await prepare()) };
      // The launcher is stopping: nothing is started that its exit would cut in the middle.
      if (ensuresStopped()) throw new Error("OpenBots is stopping: the Bots' settings stay as they are, and its next start writes them");
      const release = tryAcquireLock(file);
      if (release === null) {
        if (Date.now() >= deadline) throw lockTimeout(file);
        // Also a lock that names this process and that nothing here holds (one an earlier launcher left, whose pid
        // is ours now, as in a container): waitForLockFree takes it for our own and never waits for it.
        await new Promise((resolve) => setTimeout(resolve, 100));
        continue;
      }
      try {
        return await whileWriting(file, async () => {
          const before = passFiles(paths);
          const answer = await runInThread({ paths, options: asked, facts: sandboxFacts.read() }, worker === undefined ? {} : { worker });
          if (answer === null) {
            undoCutPass(paths, before);
            return ensureUnderLock(paths, asked);
          }
          sandboxFacts.adopt(answer.facts);
          return answer.info;
        });
      } finally {
        release();
      }
    }
  });
}

/** The two files a pass writes last, as they are: the settings, then the record of what the launcher put in them. */
function passFiles(paths) {
  const read = (root, name) => {
    try {
      return readManaged(root, [name], { maxBytes: MAX_SETTINGS_BYTES })?.toString("utf8") ?? null;
    } catch {
      return null; // a link or a file too large: the pass itself says so
    }
  };
  return { settings: read(paths.claudeBotsDir, SETTINGS_FILE), record: read(paths.controlDir, STATE_FILE) };
}

/**
 * A worker that ended between those two writes left settings nothing recorded: the next pass would
 * keep its rules as the person's own, for good. The settings of before are put back for the pass
 * that follows in the same turn. (None before: what it wrote stays; no settings would be worse.)
 */
function undoCutPass(paths, before) {
  const now = passFiles(paths);
  if (before.settings === null || now.settings === before.settings || now.record !== before.record) return;
  writeManaged(paths.claudeBotsDir, [SETTINGS_FILE], before.settings, { mode: 0o600 });
}

/** Whether an ensure of this process is under way or waiting its turn. */
export const settingsBusy = (paths) => !settingsIdleNow(path.join(paths.controlDir, BOTS_SETTINGS_LOCK));

/**
 * Before the launcher makes or removes a folder the ensure writes into (a Bot's, a group chat
 * seat's), or reads what an ensure writes in two steps: `act` (synchronous) runs once none of its own
 * ensures is writing, never in the middle of one. Resolves to what `act` returned.
 */
export const settingsSettled = (paths, act) => notWriting(path.join(paths.controlDir, BOTS_SETTINGS_LOCK), act);

/** How long a new Bot waits for another process's ensure before it is refused (409 settings_busy; a test sets `paths.createLockWaitMs`). */
export const CREATE_LOCK_WAIT_MS = 20_000;

/**
 * Before a new Bot is made (POST /v1/bots/:botId/folder): another process's ensure is waited for
 * off the thread, up to `waitMs`; still held, the Bot is refused before anything is made (409
 * `settings_busy`), since its own folder's denies could not be written and its shell could write
 * its persona files until they are.
 */
export async function awaitSettingsWritable(paths, { waitMs = CREATE_LOCK_WAIT_MS, act } = {}) {
  try {
    await waitForLockFree(path.join(paths.controlDir, BOTS_SETTINGS_LOCK), { timeoutMs: waitMs });
  } catch (error) {
    if (!isLockTimeout(error, path.join(paths.controlDir, BOTS_SETTINGS_LOCK))) throw error;
    const pid = error.lock.pid === null ? "" : ` (pid ${error.lock.pid})`;
    throw new GuardError(409, `Another OpenBots command${pid} is changing the Bots' safety settings, so a new Bot can't be kept apart yet: try again once it ends. If it is stuck, stop it${pid}.`, "settings_busy");
  }
  return settingsSettled(paths, act);
}

/**
 * The lock in the control dir that every ensure holds while it reads, computes and writes the Bots'
 * settings, their state file and the Bot folders' settings. More than one process writes them: the
 * launcher, and the CLI beside it (`openbots executor setup` and `executor off` re-apply them,
 * executorCli.mjs `reapply`; `executor start` after Executor moved, through grants.mjs). Without it, an
 * ensure that read before another process's change and wrote after that process's ensure put back what
 * was true before: a Bot just made lost its literal write denies, a deleted Bot's or a revoked app's
 * rules came back (test/botsSettingsWriters.test.mjs). lock.mjs: a holder that died is taken over (its
 * pid is gone, or it was taken before this boot), so a crash in the middle never stops the next ensure.
 */
export { BOTS_SETTINGS_LOCK };
/** How long an ensure waits for another process's to finish before it gives up, writing nothing. */
export const BOTS_SETTINGS_LOCK_WAIT_MS = 60_000;
let ensuring = false;

function ensureOnce(paths, { askRules, options: optionsPatch, env = process.env, t3Probe, t3GuardProbe, maxSettingsBytes = CLAUDE_SETTINGS_MAX_BYTES, maxBotFolders, platform = process.platform, devTools = macDeveloperTools, beforeWrite } = {}) {
  ensureRoot(paths.claudeBotsDir);
  // The saved rules' store and the handoff ledger's dir exist before any deny names them (an absent path binds no mount).
  if (typeof paths.rulesDir === "string") ensureRoot(paths.rulesDir);
  if (typeof paths.handoffsDir === "string") ensureRoot(paths.handoffsDir);
  const zdotdirProblems = typeof paths.botsZdotdir === "string" ? ensureEmptyZdotdir(paths.botsZdotdir) : [];
  // Whatever goes wrong below short of the dir itself is reported, never a reason to skip
  // writing the policy: an unreadable state, settings or .claude.json must not leave Bots
  // without their allowlist.
  const problems = [...zdotdirProblems];
  const state = readState(paths.controlDir);
  if (state.problem) problems.push(`launcher state reset (${state.problem})`);
  let options = readOptions(paths.controlDir);
  const optionsFile = readJson(paths.controlDir, [OPTIONS_FILE]);
  if (optionsFile.problem) problems.push(`options at their defaults (${optionsFile.problem})`);
  if (optionsPatch !== undefined) {
    options = validateOptions(optionsPatch, options);
    writeManaged(paths.controlDir, [OPTIONS_FILE], `${JSON.stringify(options, null, 2)}\n`);
  }
  const nextAsk =
    askRules === undefined ? (Array.isArray(state.askRules) ? state.askRules.filter((rule) => ASK_RULE.test(rule)) : []) : validateAskRules(askRules);
  // `computer` counts as allowed here (the Bot folders' own entries are the launcher's); the
  // settings allowlist names it only while a Computer is on (managedRules).
  const allowed = new Set([...allowedMcpServerNames(options), COMPUTER_SERVER]);
  let scrubbed = { found: [], removed: [] };
  try {
    scrubbed = scrubUserMcpServers(paths.claudeBotsDir, new Set(options.userMcpServers));
  } catch (error) {
    problems.push(`${CLAUDE_STATE_FILE} not scrubbed (${error.message}); the allowlist still applies`);
  }
  const discovered = discoverConfiguredMcpServers({ projectsDirs: [paths.projectsDir, paths.roomsDir].filter(Boolean).flatMap(spellings), allowed, top: paths.ancestorsTop ?? null });
  const previousAudit = isRecord(state.mcpAudit) ? state.mcpAudit : {};
  const audit = auditSessions(paths.claudeBotsDir, isRecord(previousAudit.cursor) ? previousAudit.cursor : {}, {
    doneBefore: Number.isFinite(previousAudit.doneBefore) ? previousAudit.doneBefore : 0,
  });
  const now = new Date().toISOString();
  const mcpAudit = {
    cursor: audit.cursor,
    doneBefore: audit.doneBefore,
    unexpected: unexpectedEvents(previousAudit.unexpected, audit.sessions, allowed, now),
    configured: discovered.sources,
    widening: discovered.widening,
    at: now,
  };
  // Two capped lists, so names a Bot makes up cannot grow the state without bound and host
  // config cannot push out what really connected: admitted names (earlier ones first) come
  // ahead of everything; then what the host configures right now (re-learned on every
  // ensure), then names seen before. The injected seeds are denied regardless (managedRules).
  // Opted-in names stay learned (an opt-out denies them again); t3-code, connectors and computer never can be denied.
  const validName = (name) => typeof name === "string" && MCP_SERVER_NAME.test(name) && !RESERVED_MCP_SERVERS.includes(name);
  const admittedAll = unique([...(Array.isArray(state.admittedMcpServers) ? state.admittedMcpServers : []), ...admittedNames(audit.sessions)]).filter(validName);
  if (admittedAll.length > MAX_ADMITTED_MCP_SERVERS) {
    problems.push(`${admittedAll.length - MAX_ADMITTED_MCP_SERVERS} admitted MCP server names over the cap of ${MAX_ADMITTED_MCP_SERVERS} not kept`);
  }
  const admittedMcpServers = admittedAll.slice(0, MAX_ADMITTED_MCP_SERVERS);
  const admittedSet = new Set(admittedMcpServers);
  const seenAll = unique([...scrubbed.found, ...discovered.names, ...(Array.isArray(state.seenMcpServers) ? state.seenMcpServers : [])]).filter(
    (name) => validName(name) && !admittedSet.has(name),
  );
  if (seenAll.length > MAX_SEEN_MCP_SERVERS) problems.push(`${seenAll.length - MAX_SEEN_MCP_SERVERS} learned MCP server names over the cap of ${MAX_SEEN_MCP_SERVERS} not kept`);
  const seenMcpServers = seenAll.slice(0, MAX_SEEN_MCP_SERVERS);
  const support = botsSandboxSupport(paths, { env });
  // The bwrap a session would really get counts too: the server may still hold the PATH of before.
  const serverRefused = support.refusedBwrap || platform !== "linux" ? null : refusedOnServerPath(readT3Settings(paths.t3SettingsFile), { toolsBin: support.toolsBin, versionOf: paths.sandboxTrials?.versionOf });
  const sandbox = serverRefused === null ? support : { ...support, refusedBwrap: serverRefused };
  const policy = connectorSandboxPolicy(paths, { env, options });
  // The connectors audit's chain heads, as of now (auditChain.mjs): a later edit shows as altered.
  try {
    recordAuditHeads(paths);
  } catch (error) {
    problems.push(`connector audit heads not recorded (${error.message})`);
  }
  if (policy.escapes.length > 0) {
    problems.push(`settings.json keeps ${policy.escapes.join(", ")}: what they cover runs outside the sandbox, so connector grants that write, send or delete count as unsandboxed (kept as you set them)`);
  }
  // Where T3 listens (the t3-code URL pin): recorded by `openbots start`, and probed by the server
  // routes that ensure (probeT3); sync callers (t3Probe undefined) reuse the last probe; null: not
  // probed this time (the launcher's own start, T3 still booting), so no earlier verdict is kept.
  const endpoints = readEndpoints(paths);
  const lastProbe = t3Probe === undefined ? (isRecord(state.t3Probe) ? state.t3Probe : null) : t3Probe;
  problems.push(...endpointProblems(endpoints, lastProbe));
  // Recomputed from disk on every ensure, never stored: what every installed Bot's bundle needs,
  // each Bot's installed entry checked against its folder's .mcp.json (command, args and env),
  // acting grants paused while Bash runs unsandboxed (unless opted in).
  const installed = paths.connectorsDir
    ? installedConnectorRules(paths.connectorsDir, {
        mcpEntry: (botId) => readBotMcpJson(paths, botId).doc?.mcpServers?.connectors ?? null,
        allowNonRead: policy.nonReadAllowed,
        // Above an imported Bot's cap, or carrying a held-back app slug (appQuarantine.mjs): paused.
        aboveCeiling: (botId, apps) => ceilingViolation(importCeiling(paths, botId), apps) ?? quarantineViolation(paths, apps),
      })
    : { ask: [], allow: [], pins: [], bots: [], problems: [], mismatched: [], suspended: [], aboveCap: [], pinMode: false };
  problems.push(...installed.problems.map((problem) => `connectors: ${problem}`));
  // The Bots whose Computer is on (BotState) with their `.mcp.json` entry exactly ours: pinned.
  const computerProblem = ensureComputerRoot(paths);
  if (computerProblem !== null) problems.push(`computer state dir: ${computerProblem}`);
  const computer = claudeComputerRules(paths);
  if (computer.mismatched.length > 0) problems.push(`computer: the .mcp.json entry is missing or changed for ${computer.mismatched.join(", ")}; their browser does not start until it is turned off and on again`);
  const optIns = !installed.pinMode && computer.pins.length === 0
    ? { commands: [], urls: [], unpinned: [] }
    : configuredOptInServers({ configDir: paths.claudeBotsDir, projectsDirs: [paths.projectsDir, paths.roomsDir].filter(Boolean).flatMap(spellings), names: options.userMcpServers, top: paths.ancestorsTop ?? null });
  if (optIns.unpinned.length > 0) problems.push(`opted-in MCP servers found in no config the launcher reads, so nothing is pinned for them (they cannot start while connectors are pinned): ${optIns.unpinned.join(", ")}`);
  // Host skills Bot folders would inherit (re-read on every ensure: the host adds and removes them).
  const hostSkills = discoverHostSkills(paths);
  if (hostSkills.truncated) problems.push(`more host skills than the ${hostSkills.names.length} hidden from Bots; the rest still list`);
  // Host agent definitions Bot folders would inherit: `Agent(<name>)` denies (same reasoning as the skills).
  const hostAgents = discoverHostAgents(paths);
  if (hostAgents.reasons.length > 0) {
    problems.push(`the Agent and Workflow tools are denied to Bots until this is fixed (host agents that names alone cannot deny): ${hostAgents.reasons.join("; ")}`);
  }
  const memoryExcludes = hostMemoryExcludes(paths);
  // Every Bot folder (with or without bot.json yet): literal sandbox write denies for its root
  // files, and skills or commands someone put in a `.claude` below its root turned off.
  // Room seats (roomSeats.mjs) are folders like Bot folders here: the same literal write denies,
  // the same per-folder transcript and temp denies, plus their own (R3).
  // `maxSettingsBytes` and `maxBotFolders`: tests only (Claude's limit, the scan's cap). Never under
  // what the last resort takes: then a file under the limit always exists.
  if (!(maxSettingsBytes >= LAST_RESORT_MAX_BYTES)) throw new RangeError(`maxSettingsBytes ${maxSettingsBytes} is under the last resort's ${LAST_RESORT_MAX_BYTES} bytes`);
  const scan = botFolderScan(paths, maxBotFolders === undefined ? {} : { max: maxBotFolders });
  const botFolders = [...scan.folders, ...roomSeatFolders(paths)];
  // Each Bot folder's own project settings deny it the OTHER Bots' transcripts and tool outputs (§11f)
  // and temp dirs, and start its shell in a home and temp dir of its own (§11j).
  // A Bot whose Computer was turned off (BotState computer.enabled false, not merely never on) denies its tools.
  const computerOff = new Set(
    botFolders
      .map((folder) => path.basename(folder))
      .filter((botId) => {
        try {
          return storedBotState(paths, botId)?.computer?.enabled === false;
        } catch {
          return false;
        }
      }),
  );
  const wasLocked = new Set(Array.isArray(state.folderLockdown?.folders) ? state.folderLockdown.folders.filter((folder) => typeof folder === "string") : []);
  const folderSettings = writeBotFolderSettings(paths, botFolders, { computerOff, wasLocked });
  problems.push(...folderSettings.problems);
  recordFolderFiles(paths, folderSettings);
  const nestedSkills = discoverNestedBotSkills(botFolders);
  for (const { dir, names } of nestedSkills.found) problems.push(`skills or commands below a Bot folder's root (${dir}: ${names.join(", ")}): hidden from Bots`);
  // Agent definitions below the root are not loaded by Claude 2.1.296 (verify:bots-offline (t)); reported in case a newer one does.
  for (const { dir, names } of nestedSkills.agents) problems.push(`agent definitions below a Bot folder's root (${dir}: ${names.join(", ")}): not loaded by Claude 2.1.296 (verify:bots-offline (t)), reported in case a newer one reads them`);
  if (nestedSkills.truncated) problems.push("Bot folders too large to scan for nested skills in full");
  // The Bots' PATH (built, never copied; sandbox.mjs): its non-system dirs are write-denied.
  const builtPath = botsPath({ env, toolsBin: sandboxToolsBin(paths) });
  problems.push(...builtPath.problems, ...builtPath.toolsProblems.map((problem) => `sandbox tools changed: ${problem}`));
  // A Mac without Apple's command line tools: a Bot's git and python3 are stand-ins that fail
  // (macDevTools.mjs). `openbots setup` and `status` say so in a terminal; this is what the web app
  // shows (its warnings), for a person who opened the desktop app and never runs one.
  if (platform === "darwin" && devTools({ platform }).state === "missing") problems.push(MAC_DEV_TOOLS_MISSING);
  if (memoryExcludes.unsafe.length > 0) problems.push(`host instructions above Bot folders not excluded (glob syntax in the path): ${memoryExcludes.unsafe.join(", ")}`);
  // The T3 guard (t3Guard/index.mjs): its hook whenever it can be installed; its tools only once the
  // probe of exactly that command passed (the server probes after it listens: t3GuardProbe; sync
  // callers reuse the last one; null: not probed this time, so no earlier verdict is kept).
  const guardInstall = t3GuardInstall(paths);
  const lastGuardProbe = t3GuardProbe === undefined ? (isRecord(state.t3GuardProbe) ? state.t3GuardProbe : null) : t3GuardProbe;
  const guardCommand = guardInstall.hook?.hooks[0].command ?? null;
  const guardProblem =
    guardInstall.problem ??
    folderHooksProblem(botFolders) ??
    (lastGuardProbe === null ? "not checked yet" : lastGuardProbe.command !== guardCommand ? "the hook changed since its last check" : lastGuardProbe.ok === true ? null : `its check failed (${lastGuardProbe.detail ?? "no answer"})`);
  if (guardProblem !== null && GUARDED_TOOL_NAMES.length > 0) problems.push(`Tool guard missing (${guardProblem}): ${GUARDED_TOOL_NAMES.join(", ")} stay denied to Bots`);
  const rules = managedRules(paths, {
    askRules: nextAsk,
    options,
    seenMcpServers: [...admittedMcpServers, ...seenMcpServers],
    sandbox,
    connectorRules: installed,
    computerRules: computer,
    optInCommands: optIns.commands,
    optInUrls: optIns.urls,
    t3Mcp: t3McpUrl(endpoints),
    executorPaths: executorDenyPaths(paths, { dev: paths.dev === true }),
    hostSkills: [...hostSkills.names, ...nestedSkills.names],
    hostAgents: hostAgents.names,
    agentToolReasons: hostAgents.reasons,
    pathWriteDenied: botsPathWriteDenied(builtPath),
    pathReadAllowed: botsPathReadAllowed(builtPath),
    botFolders,
    t3Guard: { hook: guardInstall.hook, ready: guardProblem === null, problem: guardProblem },
  });
  for (const dir of rules.sandboxAllowReadSkipped) problems.push(`node at ${dir} stays unreadable to Bot shells (its install folder holds or is something Bots must not read): install node outside the home`);
  if (rules.unsafeMcpNames.length > 0) problems.push(`MCP server names with "__" denied by name only (no mcp__ rule): ${rules.unsafeMcpNames.join(", ")}`);
  const existing = readJson(paths.claudeBotsDir, [SETTINGS_FILE]);
  if (existing.problem) problems.push(`settings.json rewritten from scratch (${existing.problem})`);
  if (existing.invalid) {
    // Keep the unreadable file for the user instead of silently dropping their edits.
    writeManaged(paths.claudeBotsDir, [`${SETTINGS_FILE}.invalid`], existing.raw, { mode: 0o600 });
  }
  const base = isRecord(existing.value) ? structuredClone(existing.value) : null;
  const droppedSettings = dropInvalidPreservedSettings(base).map((drop) => ({ ...drop, at: now }));
  for (const { key, expected } of droppedSettings) {
    problems.push(`settings.json ${key} dropped permanently: it was not ${expected}, and Claude ignores the whole file over one invalid value; nothing re-adds it, restore a valid value by hand if it is needed`);
  }
  // Drops are permanent, so they stay visible after this ensure's problems are replaced.
  const droppedHistory = [...(Array.isArray(state.droppedSettings) ? state.droppedSettings.filter(isRecord) : []), ...droppedSettings].slice(
    -MAX_DROPPED_SETTINGS_HISTORY,
  );
  /** The settings for `held` rules over `found`: the text, and those rules with the command of the mark's hook (botsGate.mjs), which the record keeps. */
  const settingsFor = (found, held) => {
    const { settings, command } = markSettings(paths, buildBotsSettings(found, state.managed, held));
    return { text: `${JSON.stringify(settings, null, 2)}\n`, rules: { ...held, gateMark: command } };
  };
  const full = settingsFor(base, rules);
  const fullBytes = Buffer.byteLength(full.text);
  // Never a file Claude would ignore (CLAUDE_SETTINGS_MAX_BYTES): it would take the sandbox, every
  // deny and the guard with it, and a Bot's shell would run unsandboxed. Over the limit, or with
  // Bot folders past the scan's cap (they would get no literal denies), the lock-down instead
  // (botsRules.mjs lockdownRules): the found file's own entries kept if it fits, else without them,
  // else the minimal one. The person is told why (lockdownProblem, readiness).
  let written = full;
  if (fullBytes > maxSettingsBytes || scan.truncated) {
    // The last try is the last resort (lastResortRules): a constant under LAST_RESORT_MAX_BYTES, so
    // one of the four always fits.
    const tries = [
      { found: base, minimal: false },
      { found: null, minimal: false },
      { found: null, minimal: true },
      { found: null, lastResort: true },
    ];
    for (const { found, minimal, lastResort } of tries) {
      const locked = lastResort ? lastResortRules(rules) : lockdownRules(paths, rules, { minimal });
      written = settingsFor(found === null ? null : structuredClone(found), locked);
      if (Buffer.byteLength(written.text) <= maxSettingsBytes) break;
    }
    problems.push(scan.truncated ? `Every Bot is stopped from using tools: there are more than ${scan.folders.length} Bot folders, more than OpenBots can keep apart. Delete Bots you no longer use, and they work again.` : lockdownProblem(fullBytes, maxSettingsBytes));
  }
  // Tests only: everything is read and computed, nothing written yet (test/botsSettingsWriters.test.mjs).
  beforeWrite?.();
  // Sessions that ran while there were no settings (or none Claude reads) stay stopped (botsGate.mjs).
  beginGate(paths, existing.value, written.rules.gateMark);
  // Written only when it says something else: each write has every open session read it again, and a wrapper
  // that lays it out in its own way would take turns with this. 0600 again even if one rewrote it 0644.
  const settingsPath = path.join(paths.claudeBotsDir, SETTINGS_FILE);
  const same = isRecord(existing.value) && JSON.stringify(existing.value) === JSON.stringify(JSON.parse(written.text));
  if (!same) writeManaged(paths.claudeBotsDir, [SETTINGS_FILE], written.text, { mode: 0o600 });
  else if ((fs.statSync(settingsPath).mode & 0o777) !== 0o600) fs.chmodSync(settingsPath, 0o600);
  finishGate(paths, JSON.parse(written.text));
  const lastScrub = { removed: scrubbed.removed, at: now };
  writeManaged(
    paths.controlDir,
    [STATE_FILE],
    `${JSON.stringify(
      {
        askRules: nextAsk,
        // What this file holds now (the lock-down's rules when that was written), so the next write replaces exactly it.
        managed: written.rules,
        connectorBots: installed.bots,
        connectorsSuspended: installed.suspended,
        connectorsMismatched: installed.mismatched,
        connectorsAboveCap: installed.aboveCap,
        computerMismatched: computer.mismatched,
        admittedMcpServers,
        seenMcpServers,
        lastScrub,
        mcpAudit,
        droppedSettings: droppedHistory,
        t3Probe: lastProbe,
        t3GuardProbe: lastGuardProbe,
        // Some Bots' temp dirs readable to other Bots (over the per-Bot cap): readiness says so plainly.
        tempIsolation: { cap: MAX_DENIED_TEMP_DIRS, notDenied: folderSettings.tempNotDenied ?? 0, at: now },
        // Room seats whose deny plans a cap cut (Fable rooms r1 change 5): the room host won't wake them.
        seatIsolation: { truncated: folderSettings.seatsTruncated ?? [], at: now },
        // Bot folders written as their own lock-down (their settings would be larger than Claude reads).
        folderLockdown: { folders: folderSettings.lockedFolders ?? [], at: now },
        // The full settings' size against Claude's limit (the create's refusal and readiness read it: settingsSizeOf).
        settingsSize: { bytes: fullBytes, written: Buffer.byteLength(written.text), limit: maxSettingsBytes, createLimit: BOTS_SETTINGS_CREATE_LIMIT - (CLAUDE_SETTINGS_MAX_BYTES - maxSettingsBytes), locked: written !== full, folders: botFolders.length, at: now },
        lastEnsure: { problems, at: now },
      },
      null,
      2,
    )}\n`,
    { mode: 0o600 },
  );
  return botsProviderInfo(paths, { env });
}

/**
 * Refuses a new Bot (POST /v1/bots/:botId/folder, before anything is made) that would pass what
 * OpenBots can keep apart: 409 `bots_limit` at MAX_BOTS Bot folders; 409 `sandbox_limit` when the
 * bots settings would pass BOTS_SETTINGS_CREATE_LIMIT with it (the last ensure's full size,
 * settingsSizeOf, plus the literal denies of this Bot's folder and of folders that ensure did not
 * list yet). bot-web says what to do by the code. A host already past either (Bots made before the
 * cap, long paths) keeps its Bots: the ensure locks them down past Claude's limit, never this.
 */
export function assertRoomForBot(paths, botId) {
  const scan = botFolderScan(paths);
  const folder = path.join(path.resolve(paths.projectsDir), botId);
  const others = scan.folders.filter((entry) => entry !== folder);
  if (others.length >= MAX_BOTS) {
    throw new GuardError(409, `you have ${others.length} Bots, the most OpenBots keeps apart on one computer; delete a Bot you no longer use first`, "bots_limit");
  }
  const size = settingsSizeOf(readState(paths.controlDir));
  let recorded = size?.bytes ?? null;
  if (recorded === null) {
    try {
      recorded = fs.statSync(path.join(paths.claudeBotsDir, SETTINGS_FILE)).size;
    } catch {
      recorded = 0;
    }
  }
  const pending = unique([folder, ...uncoveredBotFolders(paths)]);
  const projected = recorded + denyWriteBytes(botRootDenyWrites(paths, pending));
  const limit = size?.createLimit ?? BOTS_SETTINGS_CREATE_LIMIT;
  if (projected > limit) {
    throw new GuardError(409, `OpenBots can't keep another Bot apart on this computer: the Bots' safety settings would be ${projected} bytes, over the ${limit} it keeps them under so Claude reads them; delete a Bot you no longer use first`, "sandbox_limit");
  }
}

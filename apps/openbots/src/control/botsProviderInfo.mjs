// botsProviderInfo: what GET /v1/bots-provider (and readiness, and bot-web's settings) shows about
// the bots config dir, read from the files the last ensure wrote (botsSettings.mjs) and the host:
// the sandbox, the connector and computer rules, the MCP policy, T3's own settings. Reads only.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { folderChangeProblems } from "./botFolderRecord.mjs";
import { homeShort } from "../paths.mjs";
import { setAsideFiles } from "../setAside.mjs";
import { MAX_DENIED_TEMP_DIRS } from "./botFolderSettings.mjs";
import { botFolderPaths, botIdentity } from "./bots.mjs";
import { rulesDir, usableRules } from "./rules.mjs";
import { BOTS_INSTANCE_ID } from "./config.mjs";
import { botsSettingsId, botsSettingsState } from "./botsGate.mjs";
import { ensureRoot, plainRootThere } from "./fsguard.mjs";
import { VALIDATED_KEYS } from "./settingsShape.mjs";
import { botsProviderEnvironment, botsSandboxSupport, cliInstallDirs, cliSearchPath, findOnPath, sandboxToolsBin } from "./sandbox.mjs";
import { agentBrowserStatus, builtInInstanceHomes, builtInInstancesStatus, pinnedOffHistory, pinnedSettingsStatus, readT3Settings, textGenerationStatus } from "../t3Settings.mjs";
import { COMPUTER_ALLOW_RULE, SELF_DRIVING_TOOLS, SKILL_TOOL_DENY } from "./botsPolicy.mjs";
import { botsModelsInfo, connectorSandboxPolicy, readBotsSettings, readOptions, readState, SETTINGS_FILE, settingsLockProblem, settingsSizeOf, UNSANDBOXED_CONNECTORS_CONFIRM, UNSANDBOXED_CONNECTORS_WARNING } from "./botsSettingsState.mjs";
import { allowedMcpServerNames } from "./botsRules.mjs";
import { currentSignInRefusal } from "./signInRefusal.mjs";

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** Whether something is at the Bot's rules store path (any type: a link or a folder there is a broken store, still looked at). */
function ruleStoreThere(paths, botId) {
  try {
    fs.lstatSync(path.join(rulesDir(paths), `${botId}.json`));
    return true;
  } catch (error) {
    return error?.code !== "ENOENT";
  }
}

/** Every Bot whose saved rules answer nothing now, and why: `[{ botId, reason }]`. */
function brokenRuleStores(paths) {
  if (typeof paths.rulesDir !== "string") return [];
  const broken = [];
  for (const folder of botFolderPaths(paths)) {
    const botId = path.basename(folder);
    // No store at all is a usable one (rules.mjs usableRules: "none" answers with no rules): the
    // Bot's state (its identity) is read only for a Bot that has a store, so a report at 200 Bots
    // does not read 200 states for none.
    if (!ruleStoreThere(paths, botId)) continue;
    let identity = null;
    try {
      identity = botIdentity(paths, botId);
    } catch {
      identity = null;
    }
    if (identity === null) continue;
    const usable = usableRules(paths, botId, { identity });
    if (!usable.ok) broken.push({ botId, reason: usable.reason });
  }
  return broken;
}

/** How far back a server that reached a Bot session still counts against readiness. */
export const UNEXPECTED_WINDOW_MS = 7 * 24 * 3600 * 1000;

/** A verify run's Claude project dir (`<projects>/verify-bots-permissions-<stamp>`, scripts/verify-bots-permissions.mjs): never a Bot. */
const VERIFY_PROJECT_DIR = /-verify-bots-permissions-[^/]*$/;

/**
 * The audit's unexpected-server events that still say something about Bots now (real-Claude QA
 * RC3-06): seen in the last 7 days, not in a verify run's project dir (a leftover
 * `verify-bots-permissions-*` session is no Bot's), and with the transcript still on disk (a
 * deleted Bot's are removed with it). Any other session on claude-bots counts: a Bot outside the
 * projects root, or a thread of another project on the instance. So readiness can be green again,
 * and a live leak on a Bot is never hidden. Every event still taught its name to the deny list.
 */
export function currentUnexpected(paths, events, { nowMs = Date.now() } = {}) {
  const list = Array.isArray(events) ? events.filter((event) => isRecord(event) && typeof event.name === "string" && typeof event.session === "string") : [];
  if (list.length === 0 || typeof paths.claudeBotsDir !== "string") return [];
  const projects = path.join(paths.claudeBotsDir, "projects");
  const onDisk = (session) => {
    const segments = session.split("/");
    // The audit's own keys (`<project dir>/<session>.jsonl`, or a subagent's below it); anything else is none.
    if (segments.length < 2 || segments.some((segment) => segment === "" || segment === "." || segment === ".." || segment.includes("\0"))) return false;
    try {
      return fs.lstatSync(path.join(projects, ...segments)).isFile();
    } catch {
      return false;
    }
  };
  return list.filter((event) => {
    const at = Date.parse(event.at);
    if (!Number.isFinite(at) || nowMs - at > UNEXPECTED_WINDOW_MS) return false;
    return !VERIFY_PROJECT_DIR.test(event.session.split("/")[0]) && onDisk(event.session);
  });
}

/** A fixed name in the dir exists (plain lstat: never a read, never following a link). */
function fileExists(dir, name) {
  try {
    fs.lstatSync(path.join(dir, name));
    return true;
  } catch {
    return false;
  }
}

/** Top-level settings keys in the dir that this launcher does not manage (e.g. a wrapper's statusLine). */
const MANAGED_KEYS = new Set([
  "permissions",
  "disableAutoMode",
  "enabledMcpjsonServers",
  "allowedMcpServers",
  "deniedMcpServers",
  "disabledMcpjsonServers",
  "sandbox",
  "claudeMdExcludes",
  "skillOverrides",
  // Owned since real-Claude QA RC-01/RC-03: our env entries win, no default or fallback model, the default output style.
  "env",
  // The T3 guard's PreToolUse entry (others' entries kept), and hooks never turned off.
  "hooks",
  "disableAllHooks",
  "model",
  "fallbackModel",
  "outputStyle",
]);

/**
 * What bot-web shows about the bots dir. Whether the instance is logged in is T3's call
 * (its provider auth status: a /login, an API key or inherited Bedrock all count), so this
 * only reports whether a credentials file exists, never reading it.
 */
/** `CLAUDE_CODE_USE_BEDROCK` turned on in any of these env objects (the launcher's, the bots settings' `env`, the instance's). */
export function usesBedrock(envs) {
  return envs.some((env) => isRecord(env) && typeof env.CLAUDE_CODE_USE_BEDROCK === "string" && /^(1|true|yes|on)$/i.test(env.CLAUDE_CODE_USE_BEDROCK.trim()));
}

/** Whether the last recorded check of T3's address failed (so a GET may look again). */
export function lastProbeFailed(paths) {
  try {
    const probe = readState(paths.controlDir).t3Probe;
    return isRecord(probe) && probe.ok === false;
  } catch {
    return false;
  }
}

/**
 * The command that opens Claude Code in a terminal, for "Try another way" and the Bots login row:
 * `claude` when one is on the launcher's PATH, else the one the launcher found where it also looks
 * (Claude's installer's folders, the Node version managers', last OpenBots' own `cli/bin`, where
 * Connect Claude installs it), by its path (`~/…` when under the home): a bare `claude` there is
 * "command not found". Its `/login` signs in the owner's own Claude Code, which the Bots use.
 */
export function claudeLoginCommand({ env = process.env, home = env.HOME ?? os.homedir(), installDirs = cliInstallDirs() } = {}) {
  if (findOnPath("claude", env.PATH) !== null) return "claude";
  const found = findOnPath("claude", cliSearchPath("", home, installDirs));
  if (found === null) return "claude";
  const shown = homeShort(found, home);
  return /^[\w~./+-]+$/u.test(shown) ? shown : `'${found.replaceAll("'", "'\\''")}'`;
}

export function botsProviderInfo(paths, { env = process.env } = {}) {
  ensureRoot(paths.controlDir);
  const present = fs.existsSync(paths.claudeBotsDir) && plainRootThere(paths.claudeBotsDir); // refuses a planted symlink
  const state = readState(paths.controlDir);
  // Another process paused or stuck while it holds the Bots' settings: said first, with who.
  const settingsLock = settingsLockProblem(paths);
  const options = readOptions(paths.controlDir);
  const settings = readBotsSettings(paths);
  const t3Settings = paths.t3SettingsFile ? readT3Settings(paths.t3SettingsFile) : null;
  const sandbox = botsSandboxSupport(paths, { env });
  const audit = isRecord(state.mcpAudit) ? state.mcpAudit : {};
  const list = (value) => (Array.isArray(value) ? value : []);
  const unmanaged = isRecord(settings.value) ? Object.keys(settings.value).filter((key) => !MANAGED_KEYS.has(key)) : [];
  const providerEnvironment = botsProviderEnvironment({ env, toolsBin: sandboxToolsBin(paths), home: paths.homes?.[0], serverHome: paths.serverHome, botTmp: paths.botTmpDir, settingsId: botsSettingsId(paths) });
  return {
    instanceId: BOTS_INSTANCE_ID,
    configDir: paths.claudeBotsDir,
    settingsPath: path.join(paths.claudeBotsDir, SETTINGS_FILE),
    /** Settings that hold a Bot to the launcher's rules: without them no turn of a Claude Bot starts (botsGate.mjs). */
    settingsPresent: ["ok", "moved"].includes(botsSettingsState(paths)),
    credentialsFile: present && fileExists(paths.claudeBotsDir, ".credentials.json"),
    /** A turn ended with Claude refusing the Bots' sign-in, since their last sign-in and last turn that worked (signInRefusal.mjs): `{ at }`, or null. */
    signInRefused: currentSignInRefusal(paths, { env }),
    /** The owner's own Claude Code sign-in is the Bots' (sandbox.mjs ownerLoginStore): `claude` (or where it is), then /login. */
    loginCommand: claudeLoginCommand({ env }),
    managedAskRules: Array.isArray(state.askRules) ? state.askRules : [],
    /** The T3 guard (t3Guard/index.mjs): `ok` while its tools are open to Bots, else `missing` (`t3GuardProblem` says why). */
    t3Guard: state.managed?.t3Guard?.ready === true ? "ok" : "missing",
    t3GuardProblem: state.managed?.t3Guard?.ready === true ? null : (state.managed?.t3Guard?.problem ?? "not installed"),
    /** The installed Bots' connector rules, as the last ensure wrote them (grants.mjs). */
    connectorRules: {
      bots: list(state.connectorBots),
      ask: list(state.managed?.ask).filter((rule) => rule.startsWith("mcp__connectors__")),
      allow: list(state.managed?.allow).filter((rule) => rule.startsWith("mcp__connectors__")),
      /** Bots whose acting grant is paused: Bash runs unsandboxed and there is no opt-in. */
      suspended: list(state.connectorsSuspended),
      /** Bots whose folder's .mcp.json entry is not the installed one (not pinned, does not start). */
      mismatched: list(state.connectorsMismatched),
      /** Imported Bots whose installed grant is above what their spec allows now (paused). */
      aboveCap: list(state.connectorsAboveCap),
    },
    /** The Bots' browsers, as the last ensure wrote the rules: pinned Bots, their allow/ask rules, Bots on but not pinned. */
    computerRules: {
      bots: list(state.managed?.computerBots),
      allow: list(state.managed?.allow).filter((rule) => COMPUTER_ALLOW_RULE.test(rule)),
      ask: list(state.managed?.ask).filter((rule) => COMPUTER_ALLOW_RULE.test(rule)),
      mismatched: list(state.computerMismatched),
    },
    /** Whether connector grants may write, send or delete now (the sandbox, or the opt-in). */
    connectors: (() => {
      const policy = connectorSandboxPolicy(paths, { env, options });
      return { nonReadAllowed: policy.nonReadAllowed, sandboxed: policy.sandboxed, unsandboxedOptIn: policy.unsandboxedOptIn, available: policy.available, required: policy.required, escapes: policy.escapes, warning: UNSANDBOXED_CONNECTORS_WARNING, confirm: UNSANDBOXED_CONNECTORS_CONFIRM };
    })(),
    options,
    sandbox: {
      available: sandbox.available,
      missing: sandbox.missing,
      /** What works but should change: a bwrap older than 0.12.0 (sandbox.mjs BWRAP_MIN_VERSION). */
      warnings: sandbox.warnings ?? [],
      required: options.sandbox === "required",
      /** Where Bot sessions find bwrap and socat (null: not found), and the launcher's tools dir when it is on their PATH. */
      binaries: sandbox.binaries,
      toolsBin: sandbox.toolsBin,
      /** The one step that makes it work here, when that is AppArmor's user-namespace rule (sandbox.mjs sandboxFix), else null. */
      fix: sandbox.fix ?? null,
      /** The check of the tools ran out of time: nothing is known to be missing, and setup checks again. */
      timedOut: sandbox.timedOut === true,
    },
    /**
     * The claude-bots T3 instance `environment` the launcher manages (the adapter's
     * ensureProviderInstance sets it): the Bots' built `PATH` (sandbox.mjs botsPath: the checked
     * tools/bin, root-owned system dirs, node's bin and the dir of the server's `claude`; never
     * the rest of this process's PATH), with the dedicated `$HOME` the pointers to the user's
     * AWS profiles and tools (sandbox.mjs homePointers), `$OPEN_BOTS_PROVIDER_ENV`, and `TMPDIR` and
     * `CLAUDE_CODE_TMPDIR` set to the Bots' temp root (FOUNDATION §11j); refreshed
     * whenever bot-web sets the instance up again, and by the launcher at every start.
     */
    providerEnvironment,
    /** Whether the Bots sign in through inherited Amazon Bedrock (`usesBedrock`): readiness names Bedrock only then. */
    bedrock: usesBedrock([env, isRecord(settings.value) ? settings.value.env : null, Object.fromEntries(providerEnvironment.map((entry) => [entry.name, entry.value]))]),
    /**
     * A dev launcher's `--with-claude` (claude-bots on), null in prod or when not known. False: the
     * launcher keeps claude-bots off (Bots run on the fake agent, titles go nowhere), and bot-web's
     * Set up registers the instance off instead of turning it on (real-Claude QA RC2-03).
     */
    devWithClaude: typeof paths.devWithClaude === "boolean" ? paths.devWithClaude : null,
    /** A dev launcher's QA instances whose cards get "Always allow" offers too (OPEN_BOTS_DEV_FAKE_RULE_OFFERS); [] in prod. */
    devRuleOfferInstances: Array.isArray(paths.devRuleOfferInstances) ? paths.devRuleOfferInstances : [],
    /** A dev launcher's QA instances bot-web offers Tidy up on (OPEN_BOTS_DEV_FAKE_COMPACT); [] in prod. */
    devCompactInstances: Array.isArray(paths.devCompactInstances) ? paths.devCompactInstances : [],
    /**
     * Whether every Bot's temp dir (task outputs, shell home) is denied to every other Bot's shell,
     * as of the last ensure: `notDenied` > 0 when there are more than `cap` of them, and a Bot is
     * denied only `cap` (botFolderSettings.mjs MAX_DENIED_TEMP_DIRS, FOUNDATION §11j).
     */
    /**
     * The bots settings' size against what Claude reads (settingsSizeOf), as of the last ensure, or
     * null before one recorded it: `locked`, every Bot is locked down (readiness blocks with words);
     * `lockedFolders`, Bots locked down by their own folder's settings.
     */
    settingsLimit: (() => {
      const size = settingsSizeOf(state);
      return size === null ? null : { bytes: size.bytes, limit: size.limit, createLimit: size.createLimit, locked: size.locked, lockedFolders: list(state.folderLockdown?.folders).length };
    })(),
    tempIsolation: {
      cap: MAX_DENIED_TEMP_DIRS,
      notDenied: isRecord(state.tempIsolation) && Number.isInteger(state.tempIsolation.notDenied) ? state.tempIsolation.notDenied : 0,
    },
    /**
     * Saved approval rules that answer nothing right now (rules.mjs `usableRules`: a store that is
     * not a regular 0600 file or does not parse, an audit that does not verify): readiness names
     * each Bot and why (step 3 review).
     */
    savedRules: { broken: brokenRuleStores(paths) },
    /**
     * The `$HOME` OpenBots' T3 and every Bot session run with: `dedicated` (`<state>/home`), or the
     * user's own (`OPEN_BOTS_DEDICATED_HOME=0`).
     */
    serverHome: { path: paths.serverHome ?? null, dedicated: paths.dedicatedHome === true },
    /** Host instructions and skills kept out of Bot sessions, as the last ensure wrote them (hostContext.mjs). */
    hostContext: {
      claudeMdExcludes: list(state.managed?.claudeMdExcludes).length,
      hiddenSkills: list(state.managed?.skillOverrides).length,
      /** Host agent definitions denied (`Agent(<name>)`). */
      hiddenAgents: list(state.managed?.deny).filter((rule) => /^Agent\(/.test(rule)).length,
      /** `denied` (the Agent and Workflow tools, with `agentToolReasons`) when the host's agents cannot all be denied by name; restored by the next ensure when they can. */
      agentTool: list(state.managed?.agentToolReasons).length > 0 ? "denied" : "enabled",
      agentToolReasons: list(state.managed?.agentToolReasons),
      /** `denied`: no skill (the Skill tool is off) can pre-approve tools or run hooks in a Bot session (SKILL_TOOL_DENY). */
      skillTool: list(state.managed?.deny).includes(SKILL_TOOL_DENY) ? "denied" : "enabled",
      /** `denied`: no Cron, wakeup or cross-session messaging tool (SELF_DRIVING_TOOLS). */
      selfDrivingTools: SELF_DRIVING_TOOLS.every((tool) => list(state.managed?.deny).includes(tool)) ? "denied" : "enabled",
    },
    mcpServers: {
      /** What settings.json allowlists (Claude refuses every other server). */
      allowed: allowedMcpServerNames(options),
      /** Names denied on top (learned or known to be injected). */
      denied: list(state.managed?.deniedMcpServers),
      removedLastEnsure: list(state.lastScrub?.removed),
      /** Where the host configures servers Bots would otherwise inherit, e.g. ~/.mcp.json (as of the last ensure). */
      configuredElsewhere: list(audit.configured),
      /** Bot-folder settings that widen the allowlist (their names are denied; command/url entries cannot be). */
      widening: list(audit.widening),
      /**
       * Servers a Bot session got despite the policy (transcript audit, admitted signals only):
       * should stay empty. Nothing reads it yet; bot-web's settings page shows it in F4.
       */
      unexpected: currentUnexpected(paths, list(audit.unexpected)),
      /** Denied names that cannot be `mcp__` permission rules (they contain `__`). */
      unsafeNames: list(state.managed?.unsafeMcpNames),
      /**
       * `serverCommand` pins (with any installed connectors): Claude then starts a stdio server only
       * when its exact command line is listed, so a `connectors` defined elsewhere does not start.
       */
      pinned: list(state.managed?.allowedMcpCommands),
      /** `serverUrl` pins (same condition): T3's own `t3-code` endpoint and opted-in remote servers. */
      pinnedUrls: list(state.managed?.allowedMcpUrls),
      auditedAt: typeof audit.at === "string" ? audit.at : null,
    },
    /**
     * Where T3 runs its own text generation (thread titles, git texts), from its settings.json
     * (t3Settings.mjs): the launcher pins it to the bots instance; `warning` when Bot text could
     * reach an instance OpenBots does not harden (another selection, a disabled or missing bots
     * instance, a project override).
     */
    textGeneration: textGenerationStatus(t3Settings, { models: botsModelsInfo(settings.value, { env }) }),
    /**
     * T3's agent browser: `allowed: false` (its preview tools are denied, §11e; a Bot's own browser is
     * the `computer` server), plus T3's own `enableAgentBrowserAccess` as its settings.json has it (`agentBrowserStatus`).
     */
    agentBrowser: { allowed: false, ...agentBrowserStatus(t3Settings) },
    /**
     * T3's linked environments and guest sharing, which the launcher keeps off (`pinnedSettingsStatus`): `on` lists any
     * that are on; `lastTurnedOffAt`, `lastKeys` and `turnedOffLastHour` when the supervisor last turned one back off
     * (`pinnedOffHistory`, the last day).
     */
    pinnedOff: { ...pinnedSettingsStatus(t3Settings), ...pinnedOffHistory(paths.controlDir) },
    /**
     * T3's built-in `codex` and `claudeAgent` instances (`builtInInstancesStatus`): the launcher keeps
     * them off, each on an empty home of its own, so nothing in OpenBots' T3 runs on the user's own
     * ~/.codex or ~/.claude; `warning` when T3's settings (or a project override) turned one back on.
     */
    builtInInstances: builtInInstancesStatus(t3Settings, { homes: paths.builtInHomesDir ? builtInInstanceHomes(paths.builtInHomesDir) : null }),
    /**
     * The models that resolve for Bots on this host (`restricted`: only `available`, the slugs the
     * host's `modelOverrides` map; any other is silently replaced by Claude's default). bot-web's
     * pickers offer only these.
     */
    models: botsModelsInfo(settings.value, { env }),
    unmanagedSettingsKeys: unmanaged,
    /** Unmanaged keys whose shape this launcher cannot check (an invalid value there would void the whole file). */
    unvalidatedSettingsKeys: unmanaged.filter((key) => !VALIDATED_KEYS.has(key)),
    /** What the last ensure could not do cleanly (reset state, dropped settings keys, …). */
    problems: [...(state.problem ? [`launcher state unreadable (${state.problem})`] : []), ...(settingsLock === null ? [] : [settingsLock]), ...folderChangeProblems(paths), ...list(state.lastEnsure?.problems)],
    /** Every preserved settings key an ensure dropped (permanent: nothing re-adds them), last 20: `{ key, expected, at }`. */
    droppedSettings: list(state.droppedSettings),
    /** The server's settings a start set aside as cut (`settings.json.cut-<time>`, setAside.mjs), until the person deletes them. */
    setAside: paths.t3SettingsFile ? setAsideFiles([paths.t3SettingsFile]).map(({ file, at }) => ({ file: homeShort(file), at })) : [],
  };
}

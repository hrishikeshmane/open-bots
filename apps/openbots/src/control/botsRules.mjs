// managedRules: every rule the bots settings carry, from the launcher's paths, options and what
// the last scan found (botsSettings.mjs ensureBotsSettings gathers the inputs, botsSettingsMerge.mjs
// writes the rules into the file). Pure: no file is read or written here.
import * as path from "node:path";

import { canonicalPath } from "../paths.mjs";
import { projectsTempDir } from "./bots.mjs";
import { MCP_POLICY_NAME } from "./mcpPolicy.mjs";
import { AGENT_RULE_NAME, hostMemoryExcludes, MEMORY_DIRS, MEMORY_FILES } from "./hostContext.mjs";
import { computerRoot, NO_COMPUTER_RULES } from "../computer/enable.mjs";
import { claudeToolRule, COMPUTER_SERVER, CONFIRM } from "../computer/tools.mjs";
import { guardAllowRead } from "./t3Guard/index.mjs";
import { HOOK_SCRIPT } from "./t3Guard/api.mjs";
import {
  AGENT_TOOL_DENY,
  ALWAYS_ALLOWED_MCP_SERVERS,
  ASK_RULE,
  BOT_ROOT_ONLY,
  CLAUDE_SHARED_DATA_DIRS,
  CLAUDE_SHARED_DATA_FILES,
  COMPUTER_ALLOW_RULE,
  CONNECTOR_ALLOW_RULE,
  CWD_MOVING_TOOLS,
  LOCAL_HOSTS,
  LOCKDOWN_TOOLS,
  PERSONA_FILES,
  PROTECTED_DIRS,
  SELF_DRIVING_TOOLS,
  SKILL_TOOL_DENY,
  SHELL_TOOLS,
  T3_ASK_TOOLS,
  T3_ALLOWED_TOOLS,
  T3_DENIED_TOOLS,
  T3_GUARDED_TOOLS,
  WEBFETCH_LOCAL_HOSTS,
} from "./botsPolicy.mjs";
import { DEFAULT_OPTIONS } from "./botsSettingsState.mjs";

const unique = (values) => [...new Set(values)];
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** preview_confirm by its rule name: never allowed (the owner's card). */
const CONFIRM_RULES = CONFIRM.map(claudeToolRule);
/**
 * The shell startup files a Bot command's shells read, pinned (Fable review of the saved-rules
 * design, fix/bot-shell-rc). A Bot's shell `$HOME` is its own and writable (botFolderSettings.mjs,
 * `CLAUDE_ENV_FILE`), and zsh sources `${ZDOTDIR:-$HOME}/.zshenv` for every shell, `-c` ones
 * included; bash sources `$BASH_ENV`, sh `$ENV`. Measured on 2.1.296 (verify:bots-offline (rc)):
 * Claude's own shell for a command starts with the dedicated `$HOME`, which the sandbox hides,
 * but a zsh the command starts (`zsh -c …`, a `#!/bin/zsh` script) ran the `.zshenv` the Bot had
 * planted in its shell home. ZDOTDIR is an empty dir the Bot can't write (`paths.botsZdotdir`,
 * made by every ensure), BASH_ENV and ENV are /dev/null. codex-bots pins ZDOTDIR the same way.
 */
export function shellStartupEnv(paths) {
  return {
    ...(typeof paths.botsZdotdir === "string" ? { ZDOTDIR: canonicalPath(paths.botsZdotdir) } : {}),
    BASH_ENV: "/dev/null",
    ENV: "/dev/null",
  };
}
/**
 * A name usable in an `mcp__<name>` permission rule: one with `__` would match another
 * server's tools (`mcp__connectors__gmail_send` is connectors' gmail_send), so it gets the
 * name-based denies (deniedMcpServers, disabledMcpjsonServers) only, and is reported.
 */
const ruleSafe = (name) => !name.includes("__");
/** A `serverCommand` Claude accepts: a non-empty array of non-empty strings. */
const validCommand = (command) => Array.isArray(command) && command.length > 0 && command.every((part) => typeof part === "string" && part.length > 0);
/** Valid command lines, each once, in order. */
function uniqueCommands(commands) {
  const seen = new Set();
  return commands.filter((command) => {
    if (!validCommand(command)) return false;
    const key = JSON.stringify(command);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The path as typed and as resolved (symlinks), e.g. /home/u/x and /local/home/u/x. */
export function spellings(p) {
  return unique([path.resolve(p), canonicalPath(p)]);
}

/**
 * A dir as typed, resolved, and under every spelling of `paths.homes` (a realpath like
 * /local/home/u/x is also denied as /home/u/x).
 */
export function homeSpellingsOf(paths, dir) {
  const real = canonicalPath(dir);
  const viaHomes = (paths.homes ?? []).flatMap((home) => {
    const realHome = canonicalPath(home);
    return real.startsWith(`${realHome}${path.sep}`) ? [path.join(home, real.slice(realHome.length + 1))] : [];
  });
  return unique([...spellings(dir), ...viaHomes.flatMap(spellings)]);
}

/**
 * The literal sandbox write denies of Bot folders' root files (managedRules' `sandboxDenyWrite`):
 * each persona file, protected dir and git file of every folder, in every spelling. Claude's Linux
 * sandbox skips glob entries ("Skipping glob pattern on Linux/WSL"), and a Bot folder is the
 * sandbox's writable cwd, so each is listed (a missing one is blocked from being created). This is
 * what grows the bots settings with every Bot (about 1.2 KB a Bot per spelling of its folder:
 * BOTS_SETTINGS_CREATE_LIMIT, the create's refusal). Checked offline: verify:bots-offline (w).
 */
export function botRootDenyWrites(paths, botFolders) {
  return botFolders.filter(Boolean).flatMap((folder) => homeSpellingsOf(paths, folder)).flatMap((folder) => [...PERSONA_FILES, ...PROTECTED_DIRS, ...BOT_ROOT_ONLY].map((name) => path.join(folder, name)));
}

/** The bytes `entries` take in the bots settings' `sandbox.filesystem.denyWrite` as written (2-space JSON: six spaces, the string, a comma and a newline each). */
export function denyWriteBytes(entries) {
  return entries.reduce((total, entry) => total + 6 + Buffer.byteLength(JSON.stringify(entry)) + 2, 0);
}

/**
 * The user's own Claude temp dirs a Bot must not read (RC2-06, FOUNDATION §11j): `dirs`, each
 * `<root>/claude-<uid>` in its spellings (sandbox denyRead and Read/Edit/Write denies). Never one
 * that is, holds or lies inside the Bots' own temp root (`paths.botTmpDir`, the instance's TMPDIR):
 * the Bots' sessions keep their task outputs there. Literal dirs only, never a `claude-*` glob:
 * Claude 2.1.296 hands a `Read()` deny glob to its Linux sandbox, which expands it with ripgrep
 * into one mount per matching file, following links (measured: `/tmp/claude-*\/**` became ~500
 * mounts per command, through the user's task-output links into their ~/.claude), and past 9000
 * bwrap arguments every Bot command fails. Other uids' `claude-<uid>` dirs are theirs, 0700.
 */
export function hostClaudeTempRules(paths) {
  const temps = isRecord(paths.hostClaudeTemps) ? paths.hostClaudeTemps : { dirs: [] };
  const own = paths.botTmpDir ? spellings(paths.botTmpDir).map(canonicalPath) : [];
  const inside = (child, parent) => child === parent || child.startsWith(`${parent}${path.sep}`);
  const near = (dir) => own.some((tmp) => inside(tmp, canonicalPath(dir)) || inside(canonicalPath(dir), tmp));
  const absolute = (list) => (Array.isArray(list) ? list : []).filter((entry) => typeof entry === "string" && path.isAbsolute(entry));
  return { dirs: unique(absolute(temps.dirs).filter((dir) => !near(dir)).flatMap(spellings)) };
}

/** Bash prefix rules for the launcher and T3 CLIs: an approved one would print a pairing code or the control token. */
function bashDenies(paths) {
  const prefixes = [
    "openbots",
    "npx openbots", // npx-ok: a deny rule, never shown
    // The checkout's scripts that run the launcher: `npm run openbots` and its older name.
    "npm run openbots",
    "npm run -s openbots",
    "npm run --silent openbots",
    "npm run t3", // t3-copy-ok: a command prefix, never shown
    "npm run -s t3", // t3-copy-ok: a command prefix, never shown
    "npm run --silent t3", // t3-copy-ok: a command prefix, never shown
    "npm --prefix apps/openbots",
    "npx t3",
    "t3",
    "node apps/openbots",
    "apps/openbots/",
    "./apps/openbots/",
  ];
  for (const dir of (paths.launcherDirs ?? []).flatMap(spellings)) prefixes.push(dir, `node ${dir}`);
  return unique(prefixes).map((prefix) => `Bash(${prefix}:*)`);
}

/** No connector rules: no Bot has its apps installed. */
export const NO_CONNECTOR_RULES = Object.freeze({ ask: [], allow: [], pins: [], pinMode: false });
/**
 * A `serverCommand` no server has (not an absolute path, so nothing can be launched as it):
 * listed when pin mode has no real command to pin, so stdio servers stay matched by command.
 */
export const NO_STDIO_SERVER = Object.freeze(["openbots-no-stdio-server-is-pinned"]);

/**
 * Every managed rule, given the launcher's paths, options and the MCP servers seen in the dir. Pure.
 *
 * `connectorRules` are the installed Bots' connector rules (grants.mjs, from each Bot's bundle):
 * `ask` (every non-read tool), `allow` (read tools and connectors_status, by exact name) and
 * `pins` (each Bot's `.mcp.json` connectors command line). With any pin, Claude's allowlist
 * also matches stdio servers by command (`serverCommand`): only those exact command lines (and
 * the opted-in stdio servers' configured ones, `optInCommands`) start, so a `connectors` from a
 * parent folder's `.mcp.json` no longer gets the read allows. `executorPaths` are the configured
 * Executor key file and data dir when they sit outside the default Executor dirs.
 */
export function managedRules(
  paths,
  {
    askRules = [],
    options = DEFAULT_OPTIONS,
    seenMcpServers = [],
    sandbox = { available: true },
    connectorRules = NO_CONNECTOR_RULES,
    computerRules = NO_COMPUTER_RULES,
    optInCommands = [],
    optInUrls = [],
    t3Mcp = null,
    executorPaths = { dirs: [], files: [] },
    hostSkills = [],
    hostAgents = [],
    agentToolReasons = [],
    pathWriteDenied = [],
    pathReadAllowed = [],
    botFolders = [],
    t3Guard = NO_T3_GUARD,
  } = {},
) {
  const guardReady = t3Guard.ready === true && t3Guard.hook !== null;
  // A dir as typed, resolved, and under every spelling of $HOME.
  const homeSpellings = (dir) => homeSpellingsOf(paths, dir);
  // A PATH-derived deny must never cover a home or the Bot folders (e.g. the prefix of ~/bin is ~).
  const within = (child, parent) => child === parent || child.startsWith(`${parent}${path.sep}`);
  const coversBots = (dir) => {
    const real = canonicalPath(dir);
    return [...paths.homes, paths.projectsDir, paths.root].filter(Boolean).some((protectedDir) => within(canonicalPath(protectedDir), real));
  };
  const projectBases = unique([paths.projectsDir, paths.roomsDir].filter(Boolean).flatMap(spellings));
  const bases = unique([...paths.homes.flatMap(spellings), ...projectBases]);
  // `.openbots/` only inside Bot folders: home-wide, `~/**/.openbots/**` would match the
  // prod state root ~/.openbots itself and with it every Bot folder under ~/.openbots/projects.
  const dirBases = (dir) => (dir === ".openbots" ? projectBases : bases);
  const executorDirs = [...paths.executorDirs, ...(executorPaths.dirs ?? [])];
  // The Bots' browsers (computer/): profiles with sign-ins, the host's sockets, shots and audits.
  // Every Bot, always, whether or not any Computer is on.
  const computerDir = typeof paths.root === "string" && paths.root !== "" ? computerRoot(paths) : null;
  const writeDenied = unique(
    [
      computerDir,
      paths.claudeBotsDir,
      paths.connectorsDir,
      paths.connectorsArchiveDir,
      paths.botsStateDir,
      // Saved approval rules (rules.mjs): a Bot that could write them would approve its own calls.
      paths.rulesDir,
      // The handoff ledger (handoffs.mjs): it alone says which runs get no rules, no session allow
      // and no edit grant (Fable r1 change 6). Inside controlDir too, but named on its own.
      paths.handoffsDir,
      paths.controlDir,
      // The fallback temp dir of the launcher's writes into Bot folders (bots.mjs botFolderTempDirs).
      projectsTempDir(paths),
      // Push notifications: a Bot that could edit the config would choose where pushes go.
      paths.notificationsDir,
      // Channels: a Bot that could write here would pair itself, post as the owner or read the tokens.
      paths.channelsDir,
      // The empty ZDOTDIR every Bot shell gets: a file planted there would run in every zsh.
      paths.botsZdotdir,
      paths.t3Home,
      // tools/bin is first on the Bots' PATH: a bwrap planted there would wrap every command.
      paths.toolsDir,
      // The installed releases: the launcher's own code (install-v04 §3.5).
      paths.appDir,
      // Claude Code as "Connect Claude" installs it (providerInstall.mjs): the Bots run it, and its
      // tmp/ holds a download before it is checked, so nothing may be planted in either.
      paths.cliDir,
      // The T3 guard's hook script (outside the sandbox, every T3 call): its folder, wherever the launcher runs from.
      t3Guard.hook === null ? null : path.dirname(HOOK_SCRIPT),
      ...(paths.liveT3Dirs ?? []),
      ...executorDirs,
      ...paths.secretDirs,
    ]
      .filter(Boolean)
      .flatMap(spellings)
      // Every non-system dir on the Bots' PATH (sandbox.mjs botsPath): Claude runs programs from
      // it outside the sandbox (git at session start), so nothing may be planted there.
      .concat(pathWriteDenied.filter((dir) => dir && !coversBots(dir)).flatMap(homeSpellings))
      // The native binaries' dirs the host names (config.mjs nativeBinaryDirs): a wrapper runs them outside the sandbox.
      .concat((paths.nativeBinaryDirs ?? []).filter((dir) => !coversBots(dir)).flatMap(homeSpellings)),
  );
  const hostSecretDirs = (paths.hostSecretDirs ?? []).filter(Boolean).flatMap(homeSpellings);
  const readDenied = unique([
    ...[computerDir, paths.connectorsDir, paths.connectorsArchiveDir, paths.botsStateDir, paths.rulesDir, paths.handoffsDir, paths.controlDir, projectsTempDir(paths), paths.notificationsDir, paths.channelsDir, paths.codexTmpDir, paths.appDir, ...executorDirs, ...paths.secretDirs].filter(Boolean).flatMap(spellings),
    ...hostSecretDirs,
  ]);
  const executorFiles = unique((executorPaths.files ?? []).filter(Boolean).flatMap(spellings));
  // The ntfy access token and config by name too, not only through their directory's rule.
  // The ntfy token, the Web Push key and the subscribed browsers' endpoints too.
  const notificationFiles = paths.notificationsDir
    ? [path.join(paths.notificationsDir, "config.json"), ...["ntfy-token", "vapid.json", "webpush.json"].map((name) => path.join(paths.notificationsDir, "secrets", name))]
    : [];
  // The channels' tokens and the continue links' key by name too.
  const channelFiles = paths.channelsDir ? ["slack.json", "telegram.json", "link-key"].map((name) => path.join(paths.channelsDir, "secrets", name)) : [];
  const readDeniedFiles = unique([
    ...[...paths.credentialFiles, ...(paths.t3StateFiles ?? []), ...executorFiles, ...notificationFiles, ...channelFiles].flatMap(spellings),
    ...(paths.hostSecretFiles ?? []).filter(Boolean).flatMap(homeSpellings),
  ]);

  const computerPins = uniqueCommands(computerRules.pins ?? []);
  const computerOn = computerPins.length > 0;
  // A Bot turned off keeps the read and act tools allowed (claudeComputerRules `off`): its running
  // session's next call answers "off" instead of asking; no server starts for a new one.
  const computerAllowed = computerOn || (computerRules.off ?? []).length > 0;
  const allowedMcp = new Set([...allowedMcpServerNames(options), ...(computerOn ? [COMPUTER_SERVER] : [])]);
  // Servers the host is known to slip into Bot sessions (controlPaths `injectedMcpServers`: a
  // wrapper seeding a user-scope server into every new config dir, a server in ~/.mcp.json, which
  // Claude reads as a project server for every folder under $HOME), and every name seen since.
  const deniedMcp = unique([...(paths.injectedMcpServers ?? []), ...seenMcpServers]).filter((name) => !allowedMcp.has(name));

  const shellDenied = options.sandbox === "required" && Boolean(sandbox.refusedBwrap);
  const deny = [
    ...T3_DENIED_TOOLS,
    // Fail closed: a guarded tool runs only while the hook entry is written and its probe answered.
    ...(guardReady ? [] : T3_GUARDED_TOOLS),
    // With no hook at all nothing would refuse one of these a linked machine (its `environmentId`).
    ...(t3Guard.hook === null ? T3_ALLOWED_TOOLS : []),
    SKILL_TOOL_DENY,
    ...SELF_DRIVING_TOOLS,
    ...CWD_MOVING_TOOLS,
    ...deniedMcp.filter(ruleSafe).map((name) => `mcp__${name}`),
    // The host's own agent definitions (hostContext.mjs): not launchable, their text never reaches the model.
    ...hostAgents.filter((name) => typeof name === "string" && AGENT_RULE_NAME.test(name)).map((name) => `Agent(${name})`),
    // Fail closed: when names cannot cover the host's agents (a name that cannot be a rule, a
    // folder the scan could not read or bound), no subagent can start for this ensure. `Workflow`
    // goes too: its `agent({ agentType })` resolves host agents from the same registry and a bare
    // `Agent` deny does not stop it (checked on 2.1.296).
    ...(agentToolReasons.length > 0 ? AGENT_TOOL_DENY : []),
    // Claude Code would run the Bots' commands in a bwrap OpenBots does not take: no commands.
    ...(shellDenied ? SHELL_TOOLS : []),
  ];
  // Claude matches these with node-ignore, whose default ignores case: `agents.md` and `.CLAUDE/…`
  // are denied too, as a case-insensitive filesystem needs (verify:bots-offline (b-case), measured
  // on a case-sensitive disk, so it is the rule that matches, not the disk).
  for (const tool of ["Edit", "Write"]) {
    for (const file of PERSONA_FILES) {
      deny.push(`${tool}(**/${file})`);
      for (const base of bases) deny.push(`${tool}(/${base}/**/${file})`);
    }
    for (const dir of PROTECTED_DIRS) {
      deny.push(`${tool}(**/${dir}/**)`);
      for (const base of dirBases(dir)) deny.push(`${tool}(/${base}/**/${dir}/**)`);
    }
    for (const dir of writeDenied) deny.push(`${tool}(/${dir}/**)`);
    for (const file of executorFiles) deny.push(`${tool}(/${file})`);
  }
  for (const dir of readDenied) deny.push(`Read(/${dir}/**)`);
  for (const file of readDeniedFiles) deny.push(`Read(/${file})`);
  // Every Bot shares the bots config dir, so one Bot must not read what Claude keeps there for the
  // others (FOUNDATION.md §11f): the shared per-session data by name. Not `projects/` as a whole: a
  // session reads its own large tool outputs back from `projects/<cwd>/<session>/tool-results/`
  // with the Read tool, and a deny there would block that too (measured). The other Bots' whole
  // project dirs are denied per Bot, in each Bot folder's own `.claude/settings.json`
  // (botFolderReadDenies), and the sandbox denies the whole dir. No `Read()` glob, ever: Claude
  // 2.1.296 hands a Read deny glob to its Linux sandbox, which expands it into one bwrap mount per
  // matching file ("Expanded denyRead glob …: N matches -> N mounts"; the transcript globs here
  // were one mount per transcript of every Bot), and past 9000 bwrap arguments every Bot command
  // fails (verify:bots-offline (q)). Literal paths only (FOUNDATION §11j, the glob audit).
  if (paths.claudeBotsDir) {
    for (const dir of spellings(paths.claudeBotsDir)) {
      for (const name of CLAUDE_SHARED_DATA_DIRS) deny.push(`Read(/${path.join(dir, name)}/**)`);
      for (const name of CLAUDE_SHARED_DATA_FILES) deny.push(`Read(/${path.join(dir, name)})`);
    }
  }
  // The T3 server, Executor and this API listen on loopback.
  for (const host of WEBFETCH_LOCAL_HOSTS) deny.push(`WebFetch(domain:${host})`);
  deny.push(...bashDenies(paths));

  const sandboxDenyWrite = unique([
    ...writeDenied,
    ...executorFiles,
    // Literal paths for every Bot folder the launcher knows (bots.mjs botFolderPaths): each
    // persona file and the .claude/.openbots dirs as directories (they cover their children).
    ...botRootDenyWrites(paths, botFolders),
    // The globs still bind on macOS.
    ...bases.flatMap((base) => PERSONA_FILES.map((file) => `${base}/**/${file}`)),
    ...PROTECTED_DIRS.flatMap((dir) => dirBases(dir).map((base) => `${base}/**/${dir}`)),
  ]);
  // A sandboxed shell never needs the bots config dir (checked: commands run, the session's own
  // tool outputs still read through the Read tool), and Claude would otherwise bind its
  // `session-env/` and `shell-snapshots/` back into the shell for every session of every Bot.
  //
  // The user's whole home, when Bot sessions run with the dedicated $HOME (FOUNDATION.md §11h):
  // blockReadsOutsideWorkingDirectories hides `$HOME` from a sandboxed shell (a tmpfs, the Bot
  // folder bound back), which is then the dedicated home, and leaves the user's home readable outside
  // the named secrets (checked on 2.1.296: verify:bots-offline (r-home)). A denyRead on it binds the
  // same way: the home hidden, the Bot folder (inside it) still read and written. Not as a Read()
  // rule, which has no exception for the Bot folder.
  const userHome = paths.dedicatedHome === true && Array.isArray(paths.homes) && paths.homes.length > 0 ? spellings(paths.homes[0]) : [];
  const hostTemps = hostClaudeTempRules(paths);
  const sandboxDenyRead = unique([...readDenied, ...readDeniedFiles, ...(paths.claudeBotsDir ? spellings(paths.claudeBotsDir) : []), ...userHome, ...hostTemps.dirs]);
  for (const dir of hostTemps.dirs) deny.push(`Read(/${dir}/**)`, `Edit(/${dir}/**)`, `Write(/${dir}/**)`);
  // Node's install prefix, read-only, inside the hidden home (RC2-08): only when it holds nothing
  // denied above, is no home or state folder, and is not a wrapper's install (`wrapperDirs`).
  const readAllowed = [];
  const readAllowSkipped = [];
  const guarded = unique([...readDenied, ...readDeniedFiles, ...hostTemps.dirs, ...(paths.claudeBotsDir ? spellings(paths.claudeBotsDir) : []), ...(paths.wrapperDirs ?? []).flatMap(spellings)]);
  for (const dir of unique(pathReadAllowed.filter((entry) => typeof entry === "string" && path.isAbsolute(entry)))) {
    const real = canonicalPath(dir);
    const clash = real === path.parse(real).root || coversBots(dir) || guarded.some((other) => within(canonicalPath(other), real) || within(real, canonicalPath(other)));
    if (clash) readAllowSkipped.push(dir);
    else readAllowed.push(...homeSpellings(dir));
  }
  // macOS: Seatbelt lets the user-home denyRead win over a Bot session's working dir (measured on
  // 2.1.319: `cat` of a file in the Bot folder "Operation not permitted"), where bubblewrap binds
  // it back. So the Bot folders' roots and the Bots temp root are re-allowed by name; the denies
  // inside them (persona files, .openbots-tmp) still hold there (measured). That opens every Bot's
  // folder to every Bot's shell, so each folder's own file denies it the others by name
  // (botFolderSettings.mjs otherFolderDenies, roomSeats.mjs seatDenyPlan). Not narrower here: an
  // allow only in the Bot's own file, or of the roots' children (`<root>/*`), broke the Bot's own
  // folder ("Operation not permitted", measured on Claude Code 2.1.352).
  if (userHome.length > 0 && (paths.platform ?? process.platform) === "darwin") {
    readAllowed.push(...[paths.projectsDir, paths.roomsDir, paths.botTmpDir].filter((dir) => typeof dir === "string").flatMap(homeSpellings));
  }
  const pins = uniqueCommands(connectorRules.pins ?? []);
  // Pinned while any Bot has connectors installed, even when every pin was dropped (a tampered
  // or paused Bot): name matching would let that Bot's entry start again. A Computer that is on
  // pins too: its server starts only as `node <launcher>/src/computer/mcp.mjs --socket <its sock>`.
  const pinMode = (connectorRules.pinMode ?? pins.length > 0) || computerOn;
  const commandPins = uniqueCommands([...pins, ...computerPins, ...optInCommands]);
  const urlPins = unique([...(t3Mcp ? [t3Mcp] : []), ...optInUrls].filter((url) => typeof url === "string" && url.length > 0));

  return {
    deny: unique(deny),
    ask: unique([
      ...T3_ASK_TOOLS,
      ...askRules,
      ...(connectorRules.ask ?? []).filter((rule) => ASK_RULE.test(rule)),
      // preview_confirm: the owner's card for a gated browser step (Allow once / Deny).
      ...(computerOn ? (computerRules.ask ?? []).filter((rule) => COMPUTER_ALLOW_RULE.test(rule)) : []),
    ]),
    /**
     * Connector read tools by exact name: the only `mcp__connectors…` allow rules that stay. The
     * computer's read and act tools by exact name while a Computer is on (the host gates the acts),
     * or one was turned off (its running session's calls answer "off"); never preview_confirm.
     */
    allow: unique([
      ...(connectorRules.allow ?? []).filter((rule) => CONNECTOR_ALLOW_RULE.test(rule)),
      ...(computerAllowed ? (computerRules.allow ?? []).filter((rule) => COMPUTER_ALLOW_RULE.test(rule) && !CONFIRM_RULES.includes(rule) && !(computerRules.ask ?? []).includes(rule)) : []),
    ]),
    /**
     * `serverCommand` allowlist entries (pin mode only): each installed Bot's connectors command
     * line and the opted-in stdio servers'; NO_STDIO_SERVER when none is left, so Claude still
     * matches stdio servers by command (and starts none) instead of falling back to names.
     */
    allowedMcpCommands: !pinMode ? [] : commandPins.length > 0 ? commandPins : [NO_STDIO_SERVER],
    /**
     * `serverUrl` allowlist entries (pin mode only): T3's own `t3-code` endpoint and the opted-in
     * remote servers'. With any, Claude matches remote servers by URL (checked on 2.1.296), so a
     * remote server named `connectors` (or `t3-code`) elsewhere does not connect.
     */
    allowedMcpUrls: pinMode ? urlPins : [],
    sandboxDenyWrite: unique([...sandboxDenyWrite, ...hostTemps.dirs]),
    sandboxDenyRead,
    /** Read-only re-allows inside the denied home: node's install prefix (sandbox.mjs botsPathReadAllowed), and what open guard groups ask for. */
    sandboxAllowRead: unique([...readAllowed, ...(guardReady ? guardAllowRead(paths) : [])]),
    /** PATH install prefixes not re-allowed (they hold or are something denied): node stays unreadable to Bot shells. */
    sandboxAllowReadSkipped: unique(readAllowSkipped),
    deniedDomains: [...LOCAL_HOSTS],
    /** ZDOTDIR, BASH_ENV and ENV for every Bot shell (shellStartupEnv). */
    shellEnv: shellStartupEnv(paths),
    enabledMcpjsonServers: ["connectors", ...(computerOn ? [COMPUTER_SERVER] : [])],
    /** The Bots whose Computer is on and pinned (computer/enable.mjs claudeComputerRules). */
    computerBots: computerOn ? unique(computerRules.bots ?? []) : [],
    failIfUnavailable: options.sandbox === "required",
    // Claude's own MCP policy: a name allowlist over every non-managed source, plus
    // name denies (a deny beats every allowlist, including one a project file adds).
    allowedMcpServers: [...allowedMcp],
    deniedMcpServers: deniedMcp,
    disabledMcpjsonServers: deniedMcp,
    /** Denied names that cannot be `mcp__` permission rules (they contain `__`). */
    unsafeMcpNames: deniedMcp.filter((name) => !ruleSafe(name)),
    sandboxAvailable: sandbox.available,
    /** Only while the shell is denied for a refused bwrap: what the provider pickup compares with now (providerPickup.mjs). */
    ...(shellDenied ? { shellDenied } : {}),
    // The host's own instructions and skills stay out of Bot sessions (hostContext.mjs).
    claudeMdExcludes: hostMemoryExcludes(paths).globs,
    skillOverrides: unique(hostSkills.filter((name) => typeof name === "string" && name.length > 0 && name !== "__proto__")),
    /** Why the Agent tool is denied outright for this ensure (empty: it is not). */
    agentToolReasons: unique(agentToolReasons.filter((reason) => typeof reason === "string")),
    /** The Bot folders whose root files the sandbox write denies list literally (as of this ensure). */
    botFolders: unique(botFolders.filter(Boolean)),
    /** The T3 guard's PreToolUse entry (t3Guard/api.mjs t3GuardInstall), or null. */
    t3GuardHook: t3Guard.hook,
    /** Whether the guarded T3 tools are open (`ready`), and why not. */
    t3Guard: { ready: guardReady, problem: guardReady ? null : (t3Guard.problem ?? "not installed") },
  };
}

/**
 * The rules of the bots settings' lock-down, from managedRules' `rules`: what botsSettings.mjs
 * writes instead of the full file when that would be larger than Claude reads
 * (botsSettingsState.mjs CLAUDE_SETTINGS_MAX_BYTES). Claude ignores such a file whole, and with it
 * the sandbox, every deny and the tool guard: measured on 2.1.345 at 700 Bots, a Bot's shell ran
 * with no sandbox and read other Bots' MEMORY.md. The lock-down denies every tool (LOCKDOWN_TOOLS)
 * and allows no MCP server, so no session can run a command, read or change a file; and it keeps
 * the sandbox on and required (whatever the options say) with every other deny, all but the Bot
 * folders' root-file literals (botRootDenyWrites: what makes the file too large; only a shell
 * could write those, and Bash is denied). `minimal`: without the lists a host can grow (learned MCP
 * names, which the empty allowlist covers; host skills, which the Skill deny covers), for a host
 * where even the lock-down would be too large. A stale older file would not do: it lacks the
 * newer Bots' denies.
 */
export function lockdownRules(paths, rules, { minimal = false } = {}) {
  const perBot = new Set(botRootDenyWrites(paths, rules.botFolders ?? []));
  return {
    ...rules,
    deny: unique([...LOCKDOWN_TOOLS, ...(minimal ? [] : rules.deny)]),
    ask: [],
    allow: [],
    allowedMcpServers: [],
    allowedMcpCommands: [],
    allowedMcpUrls: [],
    enabledMcpjsonServers: [],
    deniedMcpServers: minimal ? [] : rules.deniedMcpServers,
    disabledMcpjsonServers: minimal ? [] : rules.disabledMcpjsonServers,
    skillOverrides: minimal ? [] : rules.skillOverrides,
    sandboxDenyWrite: rules.sandboxDenyWrite.filter((entry) => !perBot.has(entry)),
    failIfUnavailable: true,
    computerBots: [],
    t3GuardHook: null,
    t3Guard: { ready: false, problem: "every Bot is locked down" },
    lockdown: true,
  };
}

/**
 * The most the last resort's settings file takes (lastResortRules, measured about 2 KB): a constant,
 * whatever the host, so the launcher never leaves a file Claude would ignore by construction, not by
 * the size of today's host lists. ensureBotsSettings takes no `maxSettingsBytes` under it, and
 * test/botsSettingsBound.test.mjs holds the file under it.
 */
export const LAST_RESORT_MAX_BYTES = 8 * 1024;

/**
 * The last resort, written when even the minimal lock-down would be larger than Claude reads (the
 * minimal one still carries the host's own lists: secret dirs, instruction excludes, PATH dirs, and
 * nothing bounds those). No host list at all: every tool denied (LOCKDOWN_TOOLS), no MCP server
 * allowed, bypass and auto mode off (buildBotsSettings), the sandbox on and required, no
 * unsandboxed commands, the local hosts denied to it, every memory file excluded by name
 * (LAST_RESORT_MEMORY_EXCLUDES); no hooks but the gate's mark, so a host's own (a wrapper's SessionStart) never runs. With no tool, nothing a deny
 * covered can be reached. `botFolders` stays for the launcher's own state (never in the file), so
 * the next ensure neither loops nor misses a folder; the state's `managed` is this object, so that
 * ensure replaces exactly what the file holds.
 */
/**
 * The last resort's instruction excludes: every memory file and rules dir Claude loads, anywhere
 * (the full settings exclude them by the host's own paths, hostMemoryExcludes, a host list). A
 * locked-down Bot still answers, in the app and on a channel, so the host's instructions must stay
 * out of its context as they do under the full settings. Measured on Claude 2.1.345
 * (verify:bots-offline (size-lock-context)): under the last resort nothing of the host reaches the
 * model request. These globs hold by themselves; the bare `Read` deny stops the memory files of the
 * Bot folder and its parents loading but NOT the bots config dir's own `rules/` (they load with the
 * Read deny alone), so the globs are what keep those out; without both, the host's CLAUDE.md,
 * CLAUDE.local.md and rules in the home, the state folder and the Bots root load too.
 */
export const LAST_RESORT_MEMORY_EXCLUDES = Object.freeze([...MEMORY_FILES.map((file) => `**/${file}`), ...MEMORY_DIRS.map((dir) => `**/${dir}/**`), "**/rules/**"]);

export function lastResortRules(rules) {
  return {
    deny: [...LOCKDOWN_TOOLS],
    ask: [],
    allow: [],
    allowedMcpServers: [],
    allowedMcpCommands: [],
    allowedMcpUrls: [],
    enabledMcpjsonServers: [],
    deniedMcpServers: [],
    disabledMcpjsonServers: [],
    unsafeMcpNames: [],
    claudeMdExcludes: [...LAST_RESORT_MEMORY_EXCLUDES],
    skillOverrides: [],
    sandboxDenyWrite: [],
    sandboxDenyRead: [],
    sandboxAllowRead: [],
    sandboxAllowReadSkipped: [],
    deniedDomains: [...LOCAL_HOSTS],
    shellEnv: {},
    failIfUnavailable: true,
    sandboxAvailable: rules.sandboxAvailable,
    agentToolReasons: [],
    computerBots: [],
    botFolders: rules.botFolders ?? [],
    t3GuardHook: null,
    t3Guard: { ready: false, problem: "every Bot is locked down" },
    lockdown: true,
    lastResort: true,
  };
}

/** managedRules' default: no hook, every guarded tool denied. */
export const NO_T3_GUARD = Object.freeze({ hook: null, ready: false, problem: "not installed" });

/** The MCP server names Bots may use: t3-code, connectors and the super user's opt-ins. */
export function allowedMcpServerNames(options = DEFAULT_OPTIONS) {
  return unique([...ALWAYS_ALLOWED_MCP_SERVERS, ...(options.userMcpServers ?? []).filter((name) => name !== COMPUTER_SERVER)]).filter((name) => MCP_POLICY_NAME.test(name));
}

// Always on (docs/design/install-v04.md §4): a service that runs `openbots run` and brings it back
// after a crash or a reboot. The renderers, the linger probe and the problem words are copied as
// patterns from T3's boot service (vendor/t3code/apps/server/src/cloud/bootService.ts:
// renderBootServiceUnit, renderBootServicePlist, readSystemdProblems, formatBootServiceProblem),
// renamed: T3's own `t3 service install` writes the fixed t3code.service / com.t3tools.t3code
// label and runs T3's launcher, so it would overwrite the user's own T3 service. Every name here
// starts with "openbots" (serviceNameRefusal), so nothing of T3's is ever written or stopped.
//
// Kinds:
//   systemd-user  ~/.config/systemd/user/<name>.service + lingering (Linux with a user manager)
//   launchd       ~/Library/LaunchAgents/<label>.plist, wrapped in caffeinate (macOS)
//   cron          `@reboot` plus a watchdog line every 2 minutes, tagged `# <name> state=<id>` (Linux without
//                 a user manager, such as Amazon Linux 2's systemd 219). Best effort: a supervisor
//                 that dies comes back within ~2 minutes; a stop leaves a marker the watchdog obeys.
import { spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { shQuote } from "./install.mjs";
import { withLock } from "./lock.mjs";
import { canonicalPath } from "./paths.mjs";
import { wslInfo } from "./wsl.mjs";

export const SERVICE_NAME = "openbots";
export const KINDS = Object.freeze(["systemd-user", "launchd", "cron"]);
/** The cron watchdog's period: well inside the "back within 5 minutes" promise, with a start's time to spare. */
export const CRON_EVERY_MINUTES = 2;
/** A stop through the service: the cron watchdog leaves the install stopped until a start (or a reboot). */
export const STOP_MARKER = "stopped-by-user";

/**
 * Why `name` may not be a service's name, or null: it must be `openbots` or `openbots-<word>` (a
 * throwaway name for a test install), so it can never be T3's `t3code` or another program's.
 */
export function serviceNameRefusal(name) {
  return /^openbots(-[a-z0-9][a-z0-9-]{0,39})?$/.test(String(name)) ? null : `a service name is "openbots" or "openbots-<letters, digits, dashes>", not ${JSON.stringify(name)}`;
}

export const unitFile = (name) => `${name}.service`;
/** macOS label: dev.openbots.service (the domain is a placeholder until the project has one), or dev.openbots.service.<suffix>. */
export const launchdLabel = (name) => (name === SERVICE_NAME ? "dev.openbots.service" : `dev.openbots.service.${name.slice(SERVICE_NAME.length + 1)}`);

/** Where each kind keeps its file (cron keeps lines in the crontab instead). */
export function serviceFile(kind, name, home = os.homedir()) {
  if (kind === "systemd-user") return path.join(home, ".config", "systemd", "user", unitFile(name));
  if (kind === "launchd") return path.join(home, "Library", "LaunchAgents", `${launchdLabel(name)}.plist`);
  return null;
}

/** systemd expands `%` specifiers, including in unquoted append-log paths (T3's escapeSystemdSpecifiers). */
const escapeSystemdSpecifiers = (value) => value.replaceAll("%", "%%");
/** T3's quoteSystemdValue. */
export function quoteSystemdValue(value) {
  const escaped = escapeSystemdSpecifiers(String(value));
  return /[\s"'\\]/.test(escaped) ? `"${escaped.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"` : escaped;
}

/**
 * The systemd user unit (T3's renderBootServiceUnit, renamed). `program`: the argv that runs
 * `openbots run` (absolute Node, the install's current launcher). The launcher reads
 * <root>/config/service.env itself (every kind the same way), so no EnvironmentFile. T3's
 * CPUWeight/IOWeight/ManagedOOMPreference are left out until we measure a need (§4.1).
 * `Restart=always` brings back a supervisor that exits (repeated uncaught errors, a crash, a kill);
 * `systemctl --user stop` is not a failure, so a stop sticks.
 */
export function renderSystemdUnit({ program, root, logPath }) {
  return [
    "# written by `openbots setup` (`openbots service uninstall` removes it)",
    "[Unit]",
    "Description=OpenBots",
    "StartLimitIntervalSec=300",
    "StartLimitBurst=5",
    "",
    "[Service]",
    "Type=simple",
    "WorkingDirectory=%h",
    `Environment=OPEN_BOTS_HOME=${quoteSystemdValue(root)}`,
    `ExecStart=${program.map(quoteSystemdValue).join(" ")}`,
    // The run process stops the supervisor (which stops the server) before systemd cleans up the cgroup.
    "KillMode=mixed",
    "TimeoutStopSec=30",
    "Restart=always",
    "RestartSec=5",
    "OOMPolicy=continue",
    `StandardOutput=append:${escapeSystemdSpecifiers(logPath)}`,
    `StandardError=append:${escapeSystemdSpecifiers(logPath)}`,
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n");
}

const escapeXmlText = (value) => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/**
 * The LaunchAgent (T3's renderBootServicePlist, renamed): RunAtLoad, KeepAlive, ThrottleInterval
 * 5, ExitTimeOut 90, ProcessType Interactive, PATH baked in, output to the service log. One
 * addition (§4.5): `caffeinate -i -s` holds "no idle sleep" for as long as OpenBots runs.
 */
export function renderLaunchdPlist({ label, program, root, logPath, homeDir, environmentPath }) {
  const args = ["/usr/bin/caffeinate", "-i", "-s", "--", ...program];
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">`,
    `<!-- written by \`openbots setup\` (\`openbots service uninstall\` removes it) -->`,
    `<plist version="1.0">`,
    `<dict>`,
    `  <key>Label</key>`,
    `  <string>${escapeXmlText(label)}</string>`,
    `  <key>ProgramArguments</key>`,
    `  <array>`,
    ...args.map((argument) => `    <string>${escapeXmlText(argument)}</string>`),
    `  </array>`,
    `  <key>EnvironmentVariables</key>`,
    `  <dict>`,
    `    <key>PATH</key>`,
    `    <string>${escapeXmlText(environmentPath)}</string>`,
    `    <key>OPEN_BOTS_HOME</key>`,
    `    <string>${escapeXmlText(root)}</string>`,
    `  </dict>`,
    `  <key>WorkingDirectory</key>`,
    `  <string>${escapeXmlText(homeDir)}</string>`,
    `  <key>RunAtLoad</key>`,
    `  <true/>`,
    `  <key>KeepAlive</key>`,
    `  <true/>`,
    `  <key>ThrottleInterval</key>`,
    `  <integer>5</integer>`,
    `  <key>ExitTimeOut</key>`,
    `  <integer>90</integer>`,
    `  <key>ProcessType</key>`,
    `  <string>Interactive</string>`,
    `  <key>StandardOutPath</key>`,
    `  <string>${escapeXmlText(logPath)}</string>`,
    `  <key>StandardErrorPath</key>`,
    `  <string>${escapeXmlText(logPath)}</string>`,
    `</dict>`,
    `</plist>`,
    ``,
  ].join("\n");
}

/** A state dir's id in its crontab lines: the first 16 hex of the sha256 of its canonical path. */
export const stateId = (root) => crypto.createHash("sha256").update(canonicalPath(root)).digest("hex").slice(0, 16);
/** The tag that ends each of a state dir's crontab lines: `# <name> state=<id>`. */
export const cronTag = (name, root) => `# ${name} state=${stateId(root)}`;

/** cron turns an unescaped `%` in a command into a newline (crontab(5)): every one is escaped. */
const cronEscape = (text) => text.replaceAll("%", "\\%");

/**
 * The two crontab lines, tagged per state dir (`cronTag`): at boot a plain start (a stop before
 * the reboot is forgotten, as systemd starts an enabled unit at boot), and the watchdog, which
 * starts only an install that is down without a stop marker. Output goes to the service log;
 * `--quiet` never prints a pairing link there.
 */
export function renderCronLines({ name, node, launcher, root, logPath, everyMinutes = CRON_EVERY_MINUTES }) {
  const command = cronEscape(`OPEN_BOTS_HOME=${shQuote(root)} ${shQuote(node)} ${shQuote(launcher)}`);
  const log = cronEscape(`>> ${shQuote(logPath)} 2>&1`);
  const tag = cronTag(name, root);
  return [`@reboot ${command} start --quiet --from-service ${log} ${tag}`, `*/${everyMinutes} * * * * ${command} start --if-stopped --quiet --from-service ${log} ${tag}`];
}

/** A crontab line is one of state dir `root`'s (any service name; the tag's state id decides). */
export function cronLineOf(line, root) {
  const text = line.replace(/\r$/, "");
  return / # openbots(-[a-z0-9][a-z0-9-]*)? state=[0-9a-f]{16}$/.test(text) && text.endsWith(` state=${stateId(root)}`);
}

/** The crontab's lines, each with its own line end (nothing lost: CRs, blank lines, a last line without one). */
const crontabLines = (text) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

/**
 * The crontab without state dir `root`'s lines, plus `lines` (none: removal). Every other line is
 * kept byte for byte, in order; only a final newline is added when the kept text lacks one and
 * something follows (crontab refuses a last line without one).
 */
export function mergeCrontab(current, root, lines = []) {
  let kept = crontabLines(current)
    .filter((line) => !cronLineOf(line.replace(/\n$/, ""), root))
    .join("");
  if (lines.length === 0) return kept;
  if (kept !== "" && !kept.endsWith("\n")) kept += "\n";
  return `${kept}${lines.join("\n")}\n`;
}

/** State dir `root`'s lines in a crontab. */
export const cronLinesOf = (crontab, root) => crontabLines(crontab).map((line) => line.replace(/\r?\n$/, "")).filter((line) => cronLineOf(line, root));

/** `run(command, args, { input })` -> `{ status, stdout, stderr }` (spawnSync, 30 s). */
export const defaultRun = (command, args, options = {}) => {
  const result = spawnSync(command, args, { encoding: "utf8", timeout: options.timeout ?? 30_000, input: options.input, stdio: options.inherit ? "inherit" : undefined });
  return { status: result.error ? null : result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? (result.error?.message ?? "") };
};

/**
 * The user's crontab ("" only when crontab says they have none), or null when it can't be read
 * for any other reason (an error, a timeout): a caller then writes nothing, since writing would
 * replace a crontab it never saw.
 */
export function readCrontab(run = defaultRun) {
  const listed = run("crontab", ["-l"], { timeout: 10_000 });
  if (listed.status === 0) return listed.stdout;
  if (listed.status === 1 && /^no crontab for \S+\s*$/i.test(listed.stderr.trim()) && listed.stdout === "") return "";
  return null;
}

/** Writes the crontab; an empty one is removed (`crontab -r`), as it was before any line of ours. */
export function writeCrontab(text, run = defaultRun) {
  const result = text.trim() === "" ? run("crontab", ["-r"]) : run("crontab", ["-"], { input: text });
  if (result.status !== 0 && !(text.trim() === "" && /no crontab/i.test(result.stderr))) throw new Error(`crontab failed: ${result.stderr.trim() || result.status}`);
}

/** How many crontab backups a state dir keeps (config/crontab.backup-<time>). */
export const CRONTAB_BACKUPS = 5;

/**
 * Saves `text` (the crontab before a change) as config/crontab.backup-<time> (0600, created new,
 * never over another), keeping the newest few. A second change in the same millisecond gets
 * `-01`, `-02`…, so the names still sort by time. Returns the file.
 */
export function backupCrontab(root, text, now = new Date()) {
  const dir = path.join(root, "config");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stamp = `crontab.backup-${now.toISOString().replaceAll(":", "-")}`;
  let file = null;
  for (let index = 0; file === null; index += 1) {
    const candidate = path.join(dir, index === 0 ? stamp : `${stamp}-${String(index).padStart(2, "0")}`);
    try {
      fs.writeFileSync(candidate, text, { mode: 0o600, flag: "wx" });
      file = candidate;
    } catch (error) {
      if (error?.code !== "EEXIST" || index >= 99) throw error;
    }
  }
  const backups = fs.readdirSync(dir).filter((name) => name.startsWith("crontab.backup-")).sort();
  for (const old of backups.slice(0, Math.max(0, backups.length - CRONTAB_BACKUPS))) fs.rmSync(path.join(dir, old), { force: true });
  return file;
}

/** The per-user lock around a crontab read-and-write (every state dir of this user shares the crontab). */
export const crontabLockFile = (env = process.env, home = os.homedir()) => path.join(env.XDG_CACHE_HOME ? path.resolve(env.XDG_CACHE_HOME) : path.join(home, ".cache"), "openbots", "crontab.lock");

/**
 * Changes state dir `root`'s crontab lines to `lines` (none: removes them), under the crontab
 * lock: a strict read (refusing when the crontab can't be read), a 0600 backup of what was there,
 * the merge (every other line byte for byte), the write, and a read back that must match. Returns
 * `{ changed, backup }`.
 */
export async function updateCrontab(root, lines, { run = defaultRun, lockFile = crontabLockFile() } = {}) {
  fs.mkdirSync(path.dirname(lockFile), { recursive: true, mode: 0o700 });
  return withLock(lockFile, async () => {
    const before = readCrontab(run);
    if (before === null) throw new Error("couldn't read your crontab (`crontab -l` failed); nothing was changed");
    const next = mergeCrontab(before, root, lines);
    if (next === before) return { changed: false, backup: null };
    const backup = before === "" ? null : backupCrontab(root, before);
    writeCrontab(next, run);
    const after = readCrontab(run);
    if (after !== next) {
      if (before !== "") writeCrontab(before, run);
      throw new Error(`the crontab didn't read back as written; ${backup ? `put back from ${backup}` : "removed again"}`);
    }
    return { changed: true, backup };
  });
}

/**
 * systemd's user manager and lingering (T3's readSystemdProblems): `user-manager-unavailable`,
 * `linger-disabled` or `linger-unavailable`. `loginctl … --value` is missing on systemd 219, so
 * the `Linger=` line is parsed instead.
 */
export function systemdProblems(run = defaultRun, uid = process.getuid?.()) {
  const problems = [];
  if (run("systemctl", ["--user", "show-environment"]).status !== 0) problems.push("user-manager-unavailable");
  const linger = run("loginctl", ["show-user", ...(uid === undefined ? [] : [String(uid)]), "--property=Linger"]);
  const value = /Linger=(yes|no)/.exec(linger.stdout)?.[1] ?? null;
  if (value !== "yes") problems.push(value === "no" ? "linger-disabled" : "linger-unavailable");
  return problems;
}

/** One line per problem, with its fix (T3's formatBootServiceProblem, in OpenBots' words). */
export function serviceProblemText(problem, { name = SERVICE_NAME } = {}) {
  switch (problem) {
    case "user-manager-unavailable":
      return "this computer has no per-user service manager (systemctl --user), so OpenBots keeps itself running with cron instead";
    case "linger-disabled":
      return 'lingering is off: OpenBots stops when you log out and doesn\'t start at boot. Run: sudo loginctl enable-linger "$(id -un)"';
    case "linger-unavailable":
      return 'can\'t tell whether OpenBots may run after you log out. Run: loginctl show-user "$(id -un)" --property=Linger';
    case "service-disabled":
      return `the service isn't set to start at boot. Run: openbots service install`;
    case "service-stopped":
      return `the service isn't running. See \`openbots logs --service\`, then: openbots start`;
    case "cron-missing":
      return `the crontab no longer has OpenBots' lines (# ${name} state=…). Run: openbots service install`;
    case "boot-off":
      return "turned off for restarts (Settings › Computer): it runs until this computer restarts. `openbots service install` turns it back on";
    case "stopped-by-user":
      return "stopped with `openbots stop`: it starts again with `openbots start`, or at the next boot";
    default:
      return problem;
  }
}

/**
 * Which kind this computer supports: launchd on macOS, systemd-user with a user manager, else cron (if
 * crontab works), else null. Inside WSL without systemd, null: nothing runs a cron daemon there, so a
 * crontab line would be installed and never fire (wsl.mjs). `wsl` is read from this computer only with
 * the real `run`; a test's fake computer is not WSL unless it says so.
 */
export function detectKind({ platform = process.platform, run = defaultRun, wsl = run === defaultRun ? wslInfo({ platform }) : null } = {}) {
  if (platform === "darwin") return "launchd";
  if (platform !== "linux") return null;
  if (wsl && !wsl.systemd) return null;
  if (run("systemctl", ["--user", "show-environment"]).status === 0) return "systemd-user";
  return readCrontab(run) === null ? null : "cron";
}

/** The service manager's commands for `name` of `kind` (data, so tests and `service show` read them). */
export function managerCommands(kind, name, { uid = process.getuid?.() ?? 0, file = serviceFile(kind, name) } = {}) {
  if (kind === "systemd-user") {
    const unit = unitFile(name);
    return {
      activate: [["systemctl", ["--user", "daemon-reload"]], ["systemctl", ["--user", "enable", unit]], ["systemctl", ["--user", "restart", unit]]],
      // Settings' switch and setup's default: on at boot, and started now without a restart (a
      // running OpenBots is adopted: the unit's `openbots run` watches it, bin/openbots.mjs runForeground).
      adopt: [["systemctl", ["--user", "daemon-reload"]], ["systemctl", ["--user", "enable", unit]], ["systemctl", ["--user", "start", unit]]],
      // Not at the next boot; what runs now keeps running (no --now).
      bootOff: [["systemctl", ["--user", "disable", unit]]],
      start: [["systemctl", ["--user", "start", unit]]],
      stop: [["systemctl", ["--user", "stop", unit]]],
      restart: [["systemctl", ["--user", "restart", unit]]],
      deactivate: [["systemctl", ["--user", "disable", "--now", unit]]],
      finalize: [["systemctl", ["--user", "daemon-reload"]]],
      enabled: ["systemctl", ["--user", "is-enabled", unit]],
      active: ["systemctl", ["--user", "is-active", unit]],
    };
  }
  if (kind === "launchd") {
    const domain = `gui/${uid}`;
    const target = `${domain}/${launchdLabel(name)}`;
    // As T3's launchdManager: bootout --wait before a bootstrap; bootstrap is also the start.
    // Never `launchctl enable` or `disable` as a matter of course: either writes an override into
    // launchd's own database (launchctl(1): "This state persists across boots") that no uninstall
    // can clear and only root can remove. What launchd loads at login is the plist in
    // ~/Library/LaunchAgents, so Off moves the plist out of there (serviceCli turnOff,
    // parkedPlistFile) and uninstall removes it: both leave nothing behind in launchd.
    return {
      activate: [["launchctl", ["bootout", "--wait", target], { optional: true }], ["launchctl", ["bootstrap", domain, file]]],
      // No bootout (it would stop a loaded job): loaded unless it is already.
      adopt: [["launchctl", ["bootstrap", domain, file], { optional: true }]],
      // Only for a label an older OpenBots turned off with `launchctl disable` (launchdDisabled):
      // it can't be loaded again until enabled, and its override already exists.
      enable: [["launchctl", ["enable", target]]],
      // Settings' off is a move of the plist, not a launchctl call (serviceCli turnOff).
      bootOff: [],
      disabled: ["launchctl", ["print-disabled", domain]],
      label: launchdLabel(name),
      start: [["launchctl", ["bootstrap", domain, file]]],
      stop: [["launchctl", ["bootout", "--wait", target]]],
      restart: [["launchctl", ["kickstart", "-k", target]]],
      deactivate: [["launchctl", ["bootout", "--wait", target], { optional: true }]],
      finalize: [],
      enabled: null,
      active: ["launchctl", ["print", target]],
    };
  }
  return null;
}

/**
 * Where Settings' off keeps a launchd plist: in the state dir, which launchd never reads at login,
 * so `openbots start` and `stop` can still load and unload the job from it until the next restart.
 */
export const parkedPlistFile = (root, label) => path.join(root, "service", `${label}.plist`);

/** Whether `file` is where launchd loads a user's agents from at login (~/Library/LaunchAgents). */
export const loadedAtLogin = (file) => typeof file === "string" && path.basename(path.dirname(file)) === "LaunchAgents" && path.basename(path.dirname(path.dirname(file))) === "Library";

/** Whether `launchctl print-disabled` lists `label` as disabled (`=> disabled`, or `=> true` on older macOS). */
export function launchdDisabled(text, label) {
  const line = String(text).split("\n").find((each) => each.includes(`"${label}"`));
  return line !== undefined && /=>\s*(disabled|true)\b/.test(line);
}

/**
 * Whether OpenBots starts by itself after a restart, read from the manager (never from the record
 * alone): systemd's `is-enabled`, launchd's plist and its disabled list, or cron's two lines.
 */
export function startsAtBoot(record, { run = defaultRun, root, uid } = {}) {
  if (!record || !KINDS.includes(record.kind)) return false;
  if (record.kind === "cron") {
    const crontab = readCrontab(run);
    return crontab !== null && cronLinesOf(crontab, root).length === 2;
  }
  if (record.file && !fs.existsSync(record.file)) return false;
  const commands = managerCommands(record.kind, record.name, { uid, file: record.file });
  if (record.kind === "systemd-user") {
    const enabled = run(...commands.enabled);
    return enabled.status === 0 && enabled.stdout.trim() === "enabled";
  }
  // Off moved the plist into the state dir (parkedPlistFile): launchd won't load it at login.
  if (!loadedAtLogin(record.file)) return false;
  const listed = run(...commands.disabled);
  return listed.status === 0 && !launchdDisabled(listed.stdout, commands.label);
}

/** Whether the manager runs `record`'s service now (systemd is-active, launchd print); cron runs nothing. */
export function managerActive(record, { run = defaultRun, uid } = {}) {
  if (!record || (record.kind !== "systemd-user" && record.kind !== "launchd")) return false;
  return run(...managerCommands(record.kind, record.name, { uid, file: record.file }).active).status === 0;
}

/** Runs a list of manager steps; an `optional` step may fail. Throws with the step that failed. */
export function runSteps(steps, run = defaultRun) {
  for (const [command, args, options] of steps) {
    const result = run(command, args, { timeout: 120_000 });
    if (result.status !== 0 && !options?.optional) throw new Error(`\`${command} ${args.join(" ")}\` failed: ${(result.stderr || result.stdout).trim().slice(0, 300) || `exit ${result.status}`}`);
  }
}

export const stopMarkerFile = (runDir) => path.join(runDir, STOP_MARKER);
export const stopMarked = (runDir) => fs.existsSync(stopMarkerFile(runDir));
export function markStopped(runDir, stopped) {
  if (stopped) fs.writeFileSync(stopMarkerFile(runDir), `${new Date().toISOString()}\n`, { mode: 0o600 });
  else fs.rmSync(stopMarkerFile(runDir), { force: true });
}

/**
 * The service as installed for this state dir: `record` from install.json (`{ kind, name, file }`),
 * checked against the manager. `{ kind, name, installed, active, problems }`; `kind: null` for none.
 */
export function serviceStatus(record, { run = defaultRun, runDir, root = runDir ? path.dirname(runDir) : null, supervisorUp = false, uid } = {}) {
  if (!record || !KINDS.includes(record.kind)) return { kind: null, name: null, installed: false, active: supervisorUp, problems: [] };
  const { kind, name } = record;
  const problems = [];
  let installed = true;
  let active = supervisorUp;
  if (kind === "cron") {
    const crontab = readCrontab(run);
    installed = crontab !== null && root !== null && cronLinesOf(crontab, root).length === 2;
    if (!installed) problems.push("cron-missing");
  } else {
    const commands = managerCommands(kind, name, { uid, file: record.file });
    installed = record.file ? fs.existsSync(record.file) : true;
    if (!installed) problems.push("service-disabled");
    if (kind === "systemd-user") {
      problems.push(...systemdProblems(run, uid).filter((problem) => problem !== "user-manager-unavailable" || installed));
      const enabled = run(...commands.enabled);
      // Turned off for restarts on purpose (Settings' switch): said as that, not as something broken.
      if (installed && (enabled.status !== 0 || enabled.stdout.trim() !== "enabled")) problems.push(record.boot === false ? "boot-off" : "service-disabled");
    } else if (record.boot === false) problems.push("boot-off");
    active = run(...commands.active).status === 0;
  }
  if (runDir && stopMarked(runDir) && !supervisorUp) problems.push("stopped-by-user");
  else if (installed && !active && !supervisorUp) problems.push("service-stopped");
  return { kind, name, installed, active: active || supervisorUp, problems: [...new Set(problems)] };
}

/** The login user's home from the password database (not $HOME), or null where it can't be read. */
export function loginHome() {
  try {
    return os.userInfo().homedir || null;
  } catch {
    return null;
  }
}

/**
 * Why setup leaves the always-on service off by default here, or null on a real install. A service
 * belongs to the login user's service manager (their systemd, launchd or crontab), so only an
 * installed copy in the login user's own `~/.openbots` gets one without being asked: never a dev
 * stack, a checkout, CI, a throwaway HOME (a test's), or a state dir of its own (OPEN_BOTS_HOME, as
 * the QA and release scripts run). Every one of those still gets it with `--service` or Settings.
 * `OPEN_BOTS_SERVICE_DEFAULT=on` lifts the last three for a test with a fake manager, never a dev stack or CI.
 */
export function defaultServiceRefusal({ dev = false, packaged, root, env = process.env, home = os.homedir(), login = loginHome() }) {
  if (dev || env.OPEN_BOTS_DEV_DIR) return "a dev stack";
  if (env.CI) return "a CI run";
  // A test that brings its own fake service manager on PATH (docs/dev/qa.md) may count as real.
  if (env.OPEN_BOTS_SERVICE_DEFAULT === "on") return null;
  if (!packaged) return "a checkout";
  if (login === null || path.resolve(home) !== path.resolve(login)) return "a HOME that isn't the login user's";
  if (path.resolve(root) !== path.join(path.resolve(home), ".openbots")) return "a state dir of its own (OPEN_BOTS_HOME)";
  return null;
}

/** How `status` says the kind, in a few words. */
export function serviceWords(kind) {
  if (kind === "systemd-user") return "user service (systemd), starts at boot, restarts if it stops";
  if (kind === "launchd") return "login item (launchd), while you're logged in at this Mac";
  if (kind === "cron") return `cron, starts at boot and restarts within ${CRON_EVERY_MINUTES + 1} minutes if it stops`;
  return "off (it stops at a reboot; `openbots service install` keeps it running)";
}

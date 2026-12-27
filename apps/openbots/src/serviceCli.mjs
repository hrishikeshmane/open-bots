// `openbots service install | show | status | restart | uninstall`, and `start`/`stop`/`restart`
// through the service manager when a service is installed (docs/design/install-v04.md §3.8 item 2,
// §4.1). The pieces are service.mjs's (renderers, probes, the crontab); this file is the flow: the
// handover from a detached supervisor to the service, the install record, the waits.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { appPaths, readInstall, writeInstall } from "./install.mjs";
import { nodeCommand } from "./env.mjs";
import { PACKAGED } from "./kit.mjs";
import { APP_DIR } from "./paths.mjs";
import { wslAlwaysOnWords, wslInfo } from "./wsl.mjs";
import {
  KINDS,
  SERVICE_NAME,
  crontabLockFile,
  cronLinesOf,
  defaultRun,
  detectKind,
  launchdDisabled,
  launchdLabel,
  managerActive,
  managerCommands,
  markStopped,
  parkedPlistFile,
  readCrontab,
  renderCronLines,
  renderLaunchdPlist,
  renderSystemdUnit,
  runSteps,
  serviceFile,
  serviceNameRefusal,
  serviceProblemText,
  serviceStatus,
  serviceWords,
  startsAtBoot,
  stateId,
  systemdProblems,
  updateCrontab,
} from "./service.mjs";
import { servicePath } from "./serviceEnv.mjs";

const MANAGED = new Set(["systemd-user", "launchd"]);

/**
 * Why a service can't run the Node this launcher runs on, or null. Only the desktop app's binary
 * (Electron) has a reason: it is Node only through `<state>/node/bin/node` (install.mjs
 * writeNodeShim, `$OPEN_BOTS_NODE`), which sets ELECTRON_RUN_AS_NODE itself; without that a
 * service would open the app's window instead, at every boot. And the binary must stay where it
 * is: a Mac app run from its disk image or from the copy macOS makes of a downloaded app
 * (App Translocation), or an AppImage's own mount, is gone after the next restart. An AppImage's
 * launcher runs from its unpacked copy (apps/desktop appImage.mjs), which stays.
 */
export function serviceNodeProblem({ electron = Boolean(process.versions.electron), node = nodeCommand(), execPath = process.execPath, platform = process.platform } = {}) {
  if (!electron) return null;
  if (node === execPath) return "this OpenBots was started before its command was set up. Quit OpenBots with Quit and Stop Bots, open it again, then turn this on";
  if (platform === "darwin" && (execPath.startsWith("/Volumes/") || execPath.includes("/AppTranslocation/"))) {
    return "OpenBots is running from its disk image or from a copy macOS made for this one open, which is gone after a restart. Move OpenBots to Applications, open it from there, then turn this on";
  }
  if (platform === "linux" && /\/\.mount_[^/]+\//u.test(execPath)) return "OpenBots is running from its AppImage's mount, which is gone when the app quits. Open the AppImage again, then turn this on";
  return null;
}

/**
 * `ops` (from the launcher's CLI): `running()`, `waitRunning(ms)` (`{ up, disk }`: `disk` the full disk that keeps it down, else null), `waitStopped(ms)`,
 * `startDetached()`, `endLeftovers()` (dies when one stays), `stopDetached()` (`{ gone, pids }`, lifecycle.mjs stopUnlocked); `ask(question, yes)` for a sudo step. `lockFile`: the
 * crontab lock (per user by default).
 */
export function createServiceCli({ layout, values = {}, say, die, ops, run = defaultRun, home = os.homedir(), platform = process.platform, uid = process.getuid?.(), lockFile = crontabLockFile(), runtime = {} }) {
  /** serviceNodeProblem for this launcher (`runtime`: a test's `{ electron, node, execPath }`). */
  const nodeProblem = () => serviceNodeProblem({ platform, ...runtime });
  const logPath = path.join(layout.logDir, "service.log");
  const record = () => {
    const service = readInstall(layout)?.service;
    return service && typeof service === "object" ? service : null;
  };
  /** The service is on and OpenBots didn't come up: a full disk said as one. */
  const notUp = ({ disk = null }, otherwise) =>
    disk === null ? die(otherwise, "SERVICE_FAILED") : die(`${disk}, so OpenBots couldn't start. Your chats are kept`, "DISK_FULL");
  /** Stops a supervisor the manager doesn't run, before the manager starts one: never a second beside one that could not be stopped. */
  const stopBeforeStart = async (so) => {
    const { gone, pids } = await ops.stopDetached();
    if (!gone) die(`OpenBots${pids === null ? "" : ` (pid ${pids.join(", ")})`} could not be stopped, so ${so}`, "SERVER_NOT_STOPPED");
  };
  const nameOf = () => {
    const name = values.name ?? record()?.name ?? SERVICE_NAME;
    const refusal = serviceNameRefusal(name);
    if (refusal !== null) die(refusal, "WRONG_INSTALL");
    return name;
  };

  /** The launcher the service runs: the install's `current` one, or (a contributor's checkout) this one. */
  function launcherPath() {
    const installed = appPaths(layout).launcher;
    if (fs.existsSync(installed)) return installed;
    if (!PACKAGED) return path.join(APP_DIR, "bin", "openbots.mjs");
    return die("this copy of OpenBots isn't installed (npx keeps it in a cache that can go): run `openbots setup` first, which installs it and offers the service", "WRONG_INSTALL");
  }

  /** What `install` would write for `kind`: `{ kind, name, file, text, lines, commands }`. */
  function plan(kind, name = nameOf()) {
    const launcher = launcherPath();
    // The desktop app's Electron needs its `node` shim (env.mjs nodeCommand): launchd and cron start it with no ELECTRON_RUN_AS_NODE.
    // Never a service that can't start (serviceNodeProblem): it says why instead.
    const problem = nodeProblem();
    if (problem !== null) return die(problem, "SERVICE_FAILED");
    const node = runtime.node ?? nodeCommand();
    const program = [node, launcher, "run"];
    const file = serviceFile(kind, name, home);
    if (kind === "systemd-user") return { kind, name, file, text: renderSystemdUnit({ program, root: layout.root, logPath }), commands: managerCommands(kind, name, { uid, file }) };
    if (kind === "launchd") {
      const text = renderLaunchdPlist({ label: launchdLabel(name), program, root: layout.root, logPath, homeDir: home, environmentPath: servicePath() });
      return { kind, name, file, text, commands: managerCommands(kind, name, { uid, file }) };
    }
    if (kind === "cron") return { kind, name, file: null, lines: renderCronLines({ name, node, launcher, root: layout.root, logPath }), commands: null };
    return die(`no service kind ${JSON.stringify(kind)}`, "USAGE");
  }

  const chosenKind = () => {
    if (values.cron) return "cron";
    const wsl = run === defaultRun ? wslInfo({ platform }) : null;
    const kind = detectKind({ platform, run, wsl });
    if (kind === null && wsl && !wsl.systemd) die(wslAlwaysOnWords(wsl).none, "NO_SERVICE_MANAGER");
    if (kind === null) die("this computer has neither a service manager OpenBots knows (systemd's user manager, launchd) nor cron: OpenBots runs until a reboot (`openbots start`)", "NO_SERVICE_MANAGER");
    return kind;
  };

  /** Up to date: the file (or the crontab lines) as `plan` writes them. */
  function current(planned) {
    if (planned.kind === "cron") {
      const crontab = readCrontab(run);
      return crontab !== null && cronLinesOf(crontab, layout.root).join("\n") === planned.lines.join("\n");
    }
    try {
      return fs.readFileSync(planned.file, "utf8") === planned.text;
    } catch {
      return false;
    }
  }

  /**
   * systemd: lingering on (T3's requireSystemdPrerequisites: loginctl without a password, else the
   * sudo line, asked first). `quiet` (setup's default, Settings): never sudo, nothing said; the
   * caller says what is left from `problems`.
   */
  async function ensureLinger({ ask, interactive, quiet = false }) {
    const problems = systemdProblems(run, uid);
    if (!problems.includes("linger-disabled")) return { enabled: false, problems };
    if (run("loginctl", ["enable-linger", "--no-ask-password", ...(uid === undefined ? [] : [String(uid)])]).status === 0) return { enabled: true, problems: [] };
    const user = os.userInfo().username;
    if (interactive && (await ask(`  Lingering needs an administrator once: sudo loginctl enable-linger ${user}. Run it? [Y/n] `, true))) {
      if (run("sudo", ["loginctl", "enable-linger", user], { inherit: true }).status === 0) return { enabled: true, problems: [] };
    }
    if (!quiet) say(`  ! ${serviceProblemText("linger-disabled")}`);
    return { enabled: false, problems: ["linger-disabled"] };
  }

  /**
   * Installs (or repairs) the service and starts OpenBots through it. A supervisor started detached
   * (`openbots start`) is stopped first for systemd and launchd (they must own the process); cron
   * watches it as it is. `adopt` (setup's default and Settings' switch): nothing is stopped, the
   * service is started beside a running OpenBots and its `openbots run` watches that one
   * (bin/openbots.mjs runForeground), so the page that asked keeps working. `{ changed, kind, name, linger }`:
   * `linger`, what lingering still needs (["linger-disabled"]: an administrator's `loginctl enable-linger`).
   */
  async function install({ ask = async () => true, interactive = false, quietIfCurrent = false, adopt = false } = {}) {
    const kind = record()?.kind && !values.cron && MANAGED.has(record().kind) ? record().kind : chosenKind();
    const name = nameOf();
    const planned = plan(kind, name);
    const before = record();
    const upToDate = before?.kind === kind && before?.name === name && current(planned);
    let linger = { enabled: before?.lingerEnabled === true, problems: [] };
    if (kind === "systemd-user") {
      const result = await ensureLinger({ ask, interactive, quiet: adopt });
      linger = { enabled: linger.enabled || result.enabled, problems: result.problems };
    }
    // The owner asked for it: their earlier "no" (Settings' switch, `setup --no-service`) is gone.
    if (readInstall(layout)?.serviceOff) writeInstall(layout, { serviceOff: null });
    if (upToDate && ops.running() && startsAtBoot(before, { run, root: layout.root, uid })) {
      if (!quietIfCurrent) say(`service ${name} (${kind}) is installed and running`);
      return { changed: false, kind, name, linger: linger.problems };
    }
    // A service of another kind or name for this state dir goes first (one per install).
    if (before && (before.kind !== kind || before.name !== name)) await uninstall({ quiet: true });
    if (kind === "cron") {
      // Locked, read strictly (an unreadable crontab is never replaced), backed up, merged line by line.
      let result;
      try {
        result = await updateCrontab(layout.root, planned.lines, { run, lockFile });
      } catch (error) {
        return die(`${error.message}. Your crontab is as it was.`, "SERVICE_FAILED");
      }
      if (result.backup) say(`your crontab as it was is saved in ${result.backup}`);
      writeInstall(layout, { service: { kind, name, file: null, installedAt: new Date().toISOString() } });
      markStopped(layout.runDir, false);
      if (!ops.running()) await ops.startDetached();
    } else {
      fs.mkdirSync(path.dirname(planned.file), { recursive: true });
      const tmp = `${planned.file}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, planned.text, { mode: 0o644 });
      fs.chmodSync(tmp, 0o644);
      fs.renameSync(tmp, planned.file);
      writeInstall(layout, { service: { kind, name, file: planned.file, lingerEnabled: linger.enabled, installedAt: before?.kind === kind && before?.name === name && before.installedAt ? before.installedAt : new Date().toISOString() } });
      markStopped(layout.runDir, false);
      // A label an older OpenBots turned off with `launchctl disable` can't be loaded until it is
      // enabled again; that override exists already, so this adds nothing new to launchd.
      if (kind === "launchd") {
        const listed = run(...planned.commands.disabled);
        if (listed.status === 0 && launchdDisabled(listed.stdout, planned.commands.label)) runSteps(planned.commands.enable, run);
      }
      // Turned off before (turnOff): the copy it kept in the state dir isn't needed now.
      if (kind === "launchd" && before?.file && before.file !== planned.file && before.file === parkedPlistFile(layout.root, launchdLabel(name))) fs.rmSync(before.file, { force: true });
      if (adopt) runSteps(planned.commands.adopt, run);
      else {
        if (ops.running()) {
          say("handing the running OpenBots over to the service (a few seconds' pause)");
          await stopBeforeStart(`the service ${name} is written but not turned on`);
        }
        runSteps(planned.commands.activate, run);
      }
    }
    const seen = adopt && ops.running() ? { up: true } : await ops.waitRunning(120_000);
    if (!seen.up) notUp(seen, `the service ${name} was installed but OpenBots didn't come up within 2 minutes. See ${logPath} (\`openbots logs --service\`)`);
    say(`service ${name} installed (${kind}): ${serviceWords(kind)}`);
    return { changed: true, kind, name, linger: linger.problems };
  }

  /**
   * Settings' switch off: OpenBots won't start by itself after the next restart, and what runs now
   * keeps running. cron: its two lines go (the watchdog with them). systemd: disabled
   * (`systemctl --user disable`), never stopped. launchd: the plist moves out of
   * ~/Library/LaunchAgents into the state dir (parkedPlistFile), never stopped and never
   * `launchctl disable`d (that writes an override in launchd's database that only root can
   * remove); a loaded job doesn't read its plist again, so it keeps running until the next
   * restart, and at login launchd finds nothing to start. The unit or plist and the record stay
   * (`boot: false`), so `openbots stop` and `restart` still go through the manager and a stop
   * sticks. The owner's "no" is kept (`serviceOff`) so setup never turns it back on itself.
   */
  async function turnOff({ by = "settings" } = {}) {
    const recorded = record();
    const crontab = readCrontab(run);
    if (crontab !== null && cronLinesOf(crontab, layout.root).length > 0) {
      try {
        await updateCrontab(layout.root, [], { run, lockFile });
      } catch (error) {
        return die(`${error.message}. Remove the lines ending in "state=${stateId(layout.root)}" with \`crontab -e\`.`, "SERVICE_FAILED");
      }
    }
    if (recorded?.kind === "launchd") {
      const parked = parkedPlistFile(layout.root, launchdLabel(recorded.name));
      if (recorded.file && recorded.file !== parked && fs.existsSync(recorded.file)) {
        fs.mkdirSync(path.dirname(parked), { recursive: true, mode: 0o700 });
        // Copied, then removed: the state dir may be on another disk than the home.
        fs.copyFileSync(recorded.file, parked);
        fs.chmodSync(parked, 0o644);
        fs.rmSync(recorded.file, { force: true });
      }
      writeInstall(layout, { service: { ...recorded, file: fs.existsSync(parked) ? parked : recorded.file, boot: false } });
    } else if (MANAGED.has(recorded?.kind)) {
      runSteps(managerCommands(recorded.kind, recorded.name, { uid, file: recorded.file }).bootOff, run);
      writeInstall(layout, { service: { ...recorded, boot: false } });
    } else if (recorded) writeInstall(layout, { service: null });
    writeInstall(layout, { serviceOff: { by, at: new Date().toISOString() } });
  }

  /**
   * What Settings' switch shows, read from the manager: `{ on, kind, name, available, blocked,
   * installedAt, lingerNeeded }`. `on`: OpenBots starts by itself after a restart. `available`: this
   * computer has a manager OpenBots can use (an installed record counts) and nothing `blocked` it
   * (serviceNodeProblem: why a service couldn't run this OpenBots, or null).
   */
  function bootState() {
    const recorded = record();
    const kind = recorded && KINDS.includes(recorded.kind) ? recorded.kind : null;
    const on = startsAtBoot(recorded, { run, root: layout.root, uid });
    // A service this launcher's Node can't run is never offered (one that is on can still be turned off).
    const blocked = on ? null : nodeProblem();
    const available = blocked === null && (kind !== null || detectKind({ platform, run }) !== null);
    const lingerNeeded = on && kind === "systemd-user" && systemdProblems(run, uid).includes("linger-disabled");
    return { on, kind, name: recorded?.name ?? null, available, blocked, installedAt: typeof recorded?.installedAt === "string" ? recorded.installedAt : null, lingerNeeded };
  }

  /** Removes the service for this state dir (or `--name`'s cron lines). OpenBots itself stops with a systemd or launchd service. */
  async function uninstall({ quiet = false } = {}) {
    const recorded = record();
    const name = values.name ?? recorded?.name ?? SERVICE_NAME;
    if (serviceNameRefusal(name) !== null) die(serviceNameRefusal(name), "USAGE");
    const kind = recorded?.name === name ? recorded.kind : null;
    let removed = false;
    // This state dir's crontab lines go whatever the record says (its tag names the state dir).
    const crontab = readCrontab(run);
    if (crontab !== null && cronLinesOf(crontab, layout.root).length > 0) {
      // Stopped by hand first, so the watchdog can't start it again between the stop and the removal.
      markStopped(layout.runDir, true);
      try {
        const result = await updateCrontab(layout.root, [], { run, lockFile });
        if (result.backup && !quiet) say(`your crontab as it was is saved in ${result.backup}`);
      } catch (error) {
        return die(`${error.message}. Remove the lines ending in "state=${stateId(layout.root)}" with \`crontab -e\`.`, "SERVICE_FAILED");
      }
      removed = true;
    }
    if (MANAGED.has(kind)) {
      const commands = managerCommands(kind, name, { uid, file: recorded.file });
      runSteps(commands.deactivate.map(([command, args]) => [command, args, { optional: true }]), run);
      if (recorded.file && fs.existsSync(recorded.file)) fs.rmSync(recorded.file, { force: true });
      // Turned off first: the plist was in the state dir; one put back in LaunchAgents goes too.
      const loginFile = serviceFile(kind, name, home);
      if (loginFile && loginFile !== recorded.file && fs.existsSync(loginFile)) fs.rmSync(loginFile, { force: true });
      runSteps(commands.finalize.map(([command, args]) => [command, args, { optional: true }]), run);
      removed = true;
    }
    if (recorded?.name === name) writeInstall(layout, { service: null });
    markStopped(layout.runDir, false);
    if (!quiet) {
      // Only while it still runs (uninstall stops it first: "keeps running" would be wrong then, QA v0.4 bug 12).
      const stillUp = (kind === "cron" || kind === null) && ops.running?.() === true;
      say(removed ? `service ${name} removed${stillUp ? "; OpenBots keeps running until `openbots stop` or a reboot" : ""}` : `no service ${name} to remove`);
      // Lingering is per user: another service of yours may rely on it, so it stays as it is.
      if (kind === "systemd-user") say('lingering stays on for your user (other services may use it); `loginctl disable-linger "$(id -un)"` turns it off');
    }
    return removed;
  }

  function status() {
    return serviceStatus(record(), { run, runDir: layout.runDir, root: layout.root, supervisorUp: ops.running(), uid });
  }

  /** `start`/`stop`/`restart` through systemd or launchd (null when there is none: the caller acts itself). */
  async function through(action) {
    const recorded = record();
    if (!recorded || !MANAGED.has(recorded.kind)) return null;
    const commands = managerCommands(recorded.kind, recorded.name, { uid, file: recorded.file });
    if (action !== "stop") markStopped(layout.runDir, false);
    if (action === "start" && ops.running()) return true;
    // Said here at once: the manager would start `openbots run` again and again, which refuses beside a server that stays.
    if (action === "start") await ops.endLeftovers?.();
    // A supervisor the manager doesn't run (started before the service, or by `start` while the
    // unit was off): a stop stops it directly (the manager has nothing to stop, and waiting on it
    // would time out); a restart stops it first, as it would hold the ports, then the manager starts.
    const detached = ops.running() && !managerActive(recorded, { run, uid });
    if (action === "stop" && detached) {
      await ops.stopDetached();
      return true;
    }
    if (detached) await stopBeforeStart("the service did not start another");
    // `kickstart -k` needs a loaded job: one that isn't loaded is bootstrapped.
    const steps = action === "restart" && recorded.kind === "launchd" && !managerActive(recorded, { run, uid }) ? commands.start : commands[action];
    runSteps(steps, run);
    const settled = action === "stop" ? { up: await ops.waitStopped(60_000) } : await ops.waitRunning(120_000);
    if (!settled.up) notUp(settled, `\`${steps.map(([command, args]) => [command, ...args].join(" ")).join("; ")}\` ran, but OpenBots didn't ${action === "stop" ? "stop" : "come up"} in time. See ${logPath}`);
    if (action === "stop" && ops.running()) await ops.stopDetached();
    return true;
  }

  function show() {
    const kind = record()?.kind ?? chosenKind();
    const planned = plan(kind);
    if (planned.kind === "cron") {
      say(`cron: these lines in your crontab (\`crontab -l\`), tagged with this state dir (state=${stateId(layout.root)}); every other line stays as it is:`);
      process.stdout.write(`${planned.lines.join("\n")}\n`);
      return;
    }
    say(`${planned.kind}: ${planned.file}`);
    process.stdout.write(planned.text);
    say(`then: ${planned.commands.activate.map(([command, args]) => [command, ...args].join(" ")).join(" && ")}`);
  }

  return { record, plan, install, uninstall, turnOff, bootState, status, through, show, launcherPath, logPath };
}

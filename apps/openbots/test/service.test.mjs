// Always on (service.mjs, serviceCli.mjs, serviceEnv.mjs), the supervisor's error budget and log
// rotation, with a fake service manager and crontab (nothing on this machine is installed).
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { CLI_INSTALL_DIRS } from "../src/control/sandbox.mjs";

import { createErrorBudget } from "../src/errorBudget.mjs";
import { appPaths, readInstall, writeInstall } from "../src/install.mjs";
import { rotateLog } from "../src/logRotate.mjs";
import {
  backupCrontab,
  CRON_EVERY_MINUTES,
  CRONTAB_BACKUPS,
  cronLineOf,
  cronLinesOf,
  stateId,
  updateCrontab,
  detectKind,
  launchdLabel,
  managerCommands,
  markStopped,
  mergeCrontab,
  quoteSystemdValue,
  readCrontab,
  renderCronLines,
  renderLaunchdPlist,
  renderSystemdUnit,
  serviceFile,
  serviceNameRefusal,
  serviceStatus,
  stopMarked,
  systemdProblems,
  writeCrontab,
} from "../src/service.mjs";
import { createServiceCli } from "../src/serviceCli.mjs";
import { applyHostEnv, applyServiceEnv, mergeServiceEnv, readServiceEnv, serviceEnvChanges, serviceEnvText, servicePath, writeServiceEnv } from "../src/serviceEnv.mjs";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-service-test-"));
after(() => fs.rmSync(scratch, { recursive: true, force: true }));
let counter = 0;
const layoutFor = () => {
  const root = path.join(scratch, `state-${(counter += 1)}`);
  const layout = { root, runDir: path.join(root, "run"), logDir: path.join(root, "logs"), t3Home: path.join(root, "t3"), dev: false };
  fs.mkdirSync(layout.runDir, { recursive: true });
  return layout;
};

/** A fake `run` for systemctl, loginctl, launchctl and crontab: answers from `state`, records every call. */
function fakeManager({ userManager = true, linger = "yes", crontab = "", enabled = true, active = true } = {}) {
  const state = { crontab, calls: [], userManager, linger, enabled, active };
  const run = (command, args, options = {}) => {
    state.calls.push([command, ...args].join(" "));
    if (command === "systemctl" && args[1] === "show-environment") return { status: state.userManager ? 0 : 1, stdout: "", stderr: "Failed to get D-Bus connection" };
    if (command === "systemctl" && args[1] === "is-enabled") return { status: state.enabled ? 0 : 1, stdout: state.enabled ? "enabled\n" : "disabled\n", stderr: "" };
    if (command === "systemctl" && args[1] === "is-active") return { status: state.active ? 0 : 3, stdout: "", stderr: "" };
    if (command === "loginctl" && args[0] === "show-user") return { status: 0, stdout: `Linger=${state.linger}\n`, stderr: "" };
    if (command === "loginctl" && args[0] === "enable-linger") {
      state.linger = "yes";
      return { status: 0, stdout: "", stderr: "" };
    }
    if (command === "crontab" && args[0] === "-l") return state.crontab === null ? { status: 1, stdout: "", stderr: "no crontab for user" } : { status: 0, stdout: state.crontab, stderr: "" };
    if (command === "crontab" && args[0] === "-") {
      state.crontab = options.input;
      return { status: 0, stdout: "", stderr: "" };
    }
    if (command === "crontab" && args[0] === "-r") {
      state.crontab = null;
      return { status: 0, stdout: "", stderr: "" };
    }
    return { status: 0, stdout: "", stderr: "" };
  };
  return { state, run };
}

describe("service.mjs renderers (T3's unit and plist, renamed)", () => {
  it("never names T3's own unit or label, and refuses any name but openbots[-word]", () => {
    assert.equal(serviceNameRefusal("openbots"), null);
    assert.equal(serviceNameRefusal("openbots-e2e-123"), null);
    for (const name of ["t3code", "t3code.service", "openbots/../t3code", "OpenBots", "openbots-", ""]) assert.notEqual(serviceNameRefusal(name), null, name);
    assert.equal(serviceFile("systemd-user", "openbots", "/h"), "/h/.config/systemd/user/openbots.service");
    assert.equal(serviceFile("launchd", "openbots", "/h"), "/h/Library/LaunchAgents/dev.openbots.service.plist");
    assert.equal(launchdLabel("openbots-e2e"), "dev.openbots.service.e2e");
    assert.equal(serviceFile("cron", "openbots", "/h"), null);
  });

  it("renders the systemd user unit: run in the foreground, restart always, stop sticks, logs appended", () => {
    const unit = renderSystemdUnit({ program: ["/opt/node 24/bin/node", "/s/app/current/bin/openbots.mjs", "run"], root: "/s/state", logPath: "/s/state/logs/service%.log" });
    assert.match(unit, /^ExecStart="\/opt\/node 24\/bin\/node" \/s\/app\/current\/bin\/openbots\.mjs run$/m);
    assert.match(unit, /^Environment=OPEN_BOTS_HOME=\/s\/state$/m);
    for (const line of ["Restart=always", "RestartSec=5", "KillMode=mixed", "StartLimitBurst=5", "WantedBy=default.target", "StandardOutput=append:/s/state/logs/service%%.log"]) assert.ok(unit.includes(line), line);
    assert.doesNotMatch(unit, /t3code|T3CODE/);
    assert.equal(quoteSystemdValue('a "b"'), '"a \\"b\\""');
  });

  it("renders the LaunchAgent wrapped in caffeinate, with XML escaped", () => {
    const plist = renderLaunchdPlist({ label: "dev.openbots.service", program: ["/n/node", "/a&b/openbots.mjs", "run"], root: "/s", logPath: "/s/logs/service.log", homeDir: "/Users/me", environmentPath: "/usr/bin" });
    assert.match(plist, /<string>\/usr\/bin\/caffeinate<\/string>\s*<string>-i<\/string>\s*<string>-s<\/string>\s*<string>--<\/string>\s*<string>\/n\/node<\/string>/);
    assert.match(plist, /<string>\/a&amp;b\/openbots\.mjs<\/string>/);
    for (const key of ["RunAtLoad", "KeepAlive", "ThrottleInterval", "ExitTimeOut", "ProcessType"]) assert.ok(plist.includes(`<key>${key}</key>`), key);
  });

  it("renders two cron lines tagged with the state dir: a start at boot, a watchdog that leaves a stopped install alone", () => {
    const [boot, watchdog] = renderCronLines({ name: "openbots", node: "/n/node", launcher: "/s/app/current/bin/openbots.mjs", root: "/s/it's", logPath: "/s/logs/service.log" });
    const tag = `# openbots state=${stateId("/s/it's")}`;
    assert.equal(boot, `@reboot OPEN_BOTS_HOME='/s/it'\\''s' '/n/node' '/s/app/current/bin/openbots.mjs' start --quiet --from-service >> '/s/logs/service.log' 2>&1 ${tag}`);
    assert.match(watchdog, new RegExp(`^\\*/${CRON_EVERY_MINUTES} \\* \\* \\* \\* .* start --if-stopped --quiet --from-service .* ${tag}$`));
    assert.equal(cronLineOf(watchdog, "/s/it's"), true);
    assert.equal(cronLineOf(watchdog, "/s/other"), false, "another state dir's lines are not ours");
    assert.equal(cronLineOf("0 * * * * my backup # openbots", "/s/it's"), false, "a line that only mentions openbots is the user's");
  });

  it("escapes every % (cron would cut the command there)", () => {
    const [boot] = renderCronLines({ name: "openbots", node: "/n/node%x", launcher: "/s/100%/openbots.mjs", root: "/s/%h", logPath: "/s/logs/service.log" });
    assert.equal(boot.match(/(?<!\\)%/g), null);
    assert.ok(boot.includes("'/n/node\\%x' '/s/100\\%/openbots.mjs'"));
  });

  it("merges the crontab: only this state dir's lines change; every other line stays byte for byte", () => {
    const root = "/s/state";
    const mine = renderCronLines({ name: "openbots", node: "/n", launcher: "/l", root, logPath: "/log" });
    const other = renderCronLines({ name: "openbots", node: "/n", launcher: "/l2", root: "/s/other", logPath: "/log2" });
    // CRLF lines, blank lines, comments that say openbots, another state dir's lines, no final newline.
    const theirs = `MAILTO=me\r\n\n# keep: 0 * * * * x # openbots\n0 * * * * backup # openbots\n  \n${other.join("\n")}\n@hourly last`;
    const merged = mergeCrontab(theirs, root, mine);
    assert.equal(merged, `${theirs}\n${mine.join("\n")}\n`);
    assert.equal(mergeCrontab(merged, root, mine), merged, "idempotent");
    assert.equal(mergeCrontab(merged, root), `${theirs}\n`, "removal keeps every other byte (the final newline crontab needs stays)");
    assert.deepEqual(cronLinesOf(merged, root), mine);
    assert.deepEqual(cronLinesOf(merged, "/s/other"), other);
    assert.equal(mergeCrontab(mine.join("\n"), root), "");
  });

  it("reads the crontab strictly: only crontab's own 'no crontab' is empty; an error or a timeout is unreadable", () => {
    const answer = (result) => () => ({ stdout: "", stderr: "", ...result });
    assert.equal(readCrontab(answer({ status: 0, stdout: "x\n" })), "x\n");
    assert.equal(readCrontab(answer({ status: 1, stderr: "no crontab for me\n" })), "");
    assert.equal(readCrontab(answer({ status: 1, stderr: "crontab: can't open your crontab file\n" })), null);
    assert.equal(readCrontab(answer({ status: null, stderr: "ETIMEDOUT" })), null);
    assert.equal(readCrontab(answer({ status: 1, stderr: "no crontab for me", stdout: "partial" })), null);
  });

  it("changes the crontab under a lock, backs the old one up 0600, refuses an unreadable one, and checks the read back", async () => {
    const root = layoutFor().root;
    const lockFile = path.join(root, "crontab.lock");
    const lines = renderCronLines({ name: "openbots", node: "/n", launcher: "/l", root, logPath: "/log" });
    const manager = fakeManager({ crontab: "MAILTO=me\n0 1 * * * mine\n" });
    const first = await updateCrontab(root, lines, { run: manager.run, lockFile });
    assert.equal(first.changed, true);
    assert.equal(fs.readFileSync(first.backup, "utf8"), "MAILTO=me\n0 1 * * * mine\n");
    assert.equal(fs.statSync(first.backup).mode & 0o777, 0o600);
    assert.equal(manager.state.crontab, `MAILTO=me\n0 1 * * * mine\n${lines.join("\n")}\n`);
    assert.deepEqual(await updateCrontab(root, lines, { run: manager.run, lockFile }), { changed: false, backup: null });
    const broken = fakeManager({ crontab: "MAILTO=me\n" });
    const calls = broken.state.calls;
    const failingRun = (command, args, options) => (args[0] === "-l" ? { status: 1, stdout: "", stderr: "crontab: permission denied" } : broken.run(command, args, options));
    await assert.rejects(updateCrontab(root, lines, { run: failingRun, lockFile }), /couldn't read your crontab/);
    assert.equal(broken.state.crontab, "MAILTO=me\n", "nothing written");
    assert.ok(!calls.some((call) => call.startsWith("crontab -")), "no write was even tried");
    const lying = fakeManager({ crontab: "A=1\n" });
    let writes = 0;
    const lyingRun = (command, args, options) => {
      const result = lying.run(command, args, options);
      if (command === "crontab" && args[0] === "-" && (writes += 1) === 1) lying.state.crontab = "garbled\n";
      return result;
    };
    await assert.rejects(updateCrontab(root, lines, { run: lyingRun, lockFile }), /didn't read back as written; put back/);
    assert.equal(lying.state.crontab, "A=1\n", "the old crontab is put back");
  });
});

describe("service.mjs crontab backups", () => {
  it("two changes in the same millisecond each get their own backup, and the newest five are kept in order", () => {
    const { root } = layoutFor();
    const now = new Date("2026-12-12T01:33:06.594Z");
    const first = backupCrontab(root, "first\n", now);
    const second = backupCrontab(root, "second\n", now);
    assert.notEqual(first, second);
    assert.equal(fs.readFileSync(first, "utf8"), "first\n");
    assert.equal(fs.readFileSync(second, "utf8"), "second\n");
    for (const file of [first, second]) assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    // Five more, two of them in the same millisecond again and one a millisecond later: only the newest five stay, oldest first by name.
    const later = new Date("2026-12-12T01:33:06.595Z");
    const made = [backupCrontab(root, "3\n", now), backupCrontab(root, "4\n", now), backupCrontab(root, "5\n", later), backupCrontab(root, "6\n", later), backupCrontab(root, "7\n", later)];
    const kept = fs.readdirSync(path.join(root, "config")).filter((name) => name.startsWith("crontab.backup-")).sort();
    assert.equal(kept.length, CRONTAB_BACKUPS);
    assert.deepEqual(kept.map((name) => fs.readFileSync(path.join(root, "config", name), "utf8")), ["second\n", "3\n", "4\n", "5\n", "6\n", "7\n"].slice(-CRONTAB_BACKUPS));
    assert.deepEqual(kept, made.map((file) => path.basename(file)));
  });
});

describe("service.mjs probes (T3's linger and user-manager problems)", () => {
  it("parses Linger= from loginctl (systemd 219 has no --value) and the user manager", () => {
    assert.deepEqual(systemdProblems(fakeManager().run, 1000), []);
    assert.deepEqual(systemdProblems(fakeManager({ linger: "no" }).run, 1000), ["linger-disabled"]);
    assert.deepEqual(systemdProblems(fakeManager({ userManager: false, linger: "?" }).run, 1000), ["user-manager-unavailable", "linger-unavailable"]);
  });

  it("detects launchd on macOS, systemd with a user manager, cron without one", () => {
    assert.equal(detectKind({ platform: "darwin", run: fakeManager().run }), "launchd");
    assert.equal(detectKind({ platform: "linux", run: fakeManager().run }), "systemd-user");
    assert.equal(detectKind({ platform: "linux", run: fakeManager({ userManager: false, crontab: null }).run }), "cron");
    assert.equal(detectKind({ platform: "win32", run: fakeManager().run }), null);
  });

  it("reads and writes the crontab, removing an empty one as there was none", () => {
    const manager = fakeManager({ crontab: null });
    assert.equal(readCrontab(manager.run), "");
    writeCrontab("x # openbots\n", manager.run);
    assert.equal(manager.state.crontab, "x # openbots\n");
    writeCrontab("", manager.run);
    assert.equal(manager.state.crontab, null);
  });

  it("starts, stops and restarts through systemd or launchd by the unit's own name", () => {
    const systemd = managerCommands("systemd-user", "openbots");
    assert.deepEqual(systemd.stop, [["systemctl", ["--user", "stop", "openbots.service"]]]);
    assert.deepEqual(systemd.activate.map(([, args]) => args.join(" ")), ["--user daemon-reload", "--user enable openbots.service", "--user restart openbots.service"]);
    const launchd = managerCommands("launchd", "openbots", { uid: 501, file: "/p.plist" });
    assert.deepEqual(launchd.stop, [["launchctl", ["bootout", "--wait", "gui/501/dev.openbots.service"]]]);
    assert.deepEqual(launchd.start, [["launchctl", ["bootstrap", "gui/501", "/p.plist"]]]);
  });

  it("says what is wrong: cron lines gone, a stop by hand, a stopped or disabled unit", () => {
    const layout = layoutFor();
    const cron = fakeManager({ crontab: "" });
    assert.deepEqual(serviceStatus({ kind: "cron", name: "openbots" }, { run: cron.run, runDir: layout.runDir }).problems, ["cron-missing"]);
    cron.state.crontab = `${renderCronLines({ name: "openbots", node: "/n", launcher: "/l", root: layout.root, logPath: "/log" }).join("\n")}\n`;
    markStopped(layout.runDir, true);
    assert.deepEqual(serviceStatus({ kind: "cron", name: "openbots" }, { run: cron.run, runDir: layout.runDir }).problems, ["stopped-by-user"]);
    markStopped(layout.runDir, false);
    assert.deepEqual(serviceStatus({ kind: "cron", name: "openbots" }, { run: cron.run, runDir: layout.runDir, supervisorUp: true }), { kind: "cron", name: "openbots", installed: true, active: true, problems: [] });
    const unitFile = path.join(scratch, `unit-${(counter += 1)}.service`);
    fs.writeFileSync(unitFile, "x");
    const systemd = fakeManager({ enabled: false, active: false });
    assert.deepEqual(serviceStatus({ kind: "systemd-user", name: "openbots", file: unitFile }, { run: systemd.run, runDir: layout.runDir, uid: 1 }).problems, ["service-disabled", "service-stopped"]);
    assert.deepEqual(serviceStatus(null, { run: systemd.run }), { kind: null, name: null, installed: false, active: false, problems: [] });
  });
});

describe("serviceCli.mjs: install, stop that sticks, uninstall (fake manager)", () => {
  const cliFor = (layout, manager, { running = false, values = {}, stuck = false, left = false, seen = { up: true } } = {}) => {
    const events = [];
    let up = running;
    const home = path.join(layout.root, "home");
    // An installed copy, as setup leaves it: the service runs it (an uninstalled package copy is refused).
    fs.mkdirSync(path.dirname(appPaths(layout).launcher), { recursive: true });
    fs.writeFileSync(appPaths(layout).launcher, "");
    const cli = createServiceCli({
      layout,
      values,
      say: (line) => events.push(`say ${line}`),
      die: (message) => {
        throw new Error(message);
      },
      run: manager.run,
      home,
      platform: "linux",
      uid: 1000,
      // The crontab lock stays in the scratch dir (never the user's ~/.cache).
      lockFile: path.join(layout.root, "crontab.lock"),
      ops: {
        running: () => up,
        waitRunning: async () => {
          up = seen.up;
          return seen;
        },
        waitStopped: async () => {
          up = false;
          return true;
        },
        endLeftovers: async () => {
          if (left) throw new Error("it stays");
        },
        startDetached: async () => {
          events.push("startDetached");
          up = true;
        },
        stopDetached: async () => {
          events.push("stopDetached");
          if (stuck) return { gone: false, pids: [4242] };
          up = false;
          return { gone: true, pids: [] };
        },
      },
    });
    return { cli, events, home };
  };

  it("an OpenBots that could not be stopped: neither install nor restart has the manager start a second one", async () => {
    const layout = layoutFor();
    const manager = fakeManager({ active: false });
    const { cli } = cliFor(layout, manager, { running: true, stuck: true });
    await assert.rejects(cli.install(), /OpenBots \(pid 4242\) could not be stopped, so the service openbots is written but not turned on/);
    await assert.rejects(cli.through("restart"), /OpenBots \(pid 4242\) could not be stopped, so the service did not start another/);
    assert.deepEqual(manager.state.calls.filter((call) => /--user (restart|start|enable) /.test(call)), []);
  });

  it("a service whose OpenBots can't start on a full disk: the disk is said; any other reason as before", async () => {
    for (const [seen, expected] of [
      [{ up: false, disk: "the disk holding ~/s is full (no room left)" }, /^Error: the disk holding ~\/s is full \(no room left\), so OpenBots couldn't start\. Your chats are kept$/],
      [{ up: false, disk: null }, /didn't come up (within 2 minutes|in time)\. See /],
    ]) {
      const layout = layoutFor();
      const { cli } = cliFor(layout, fakeManager({ active: false }), { seen });
      await assert.rejects(cli.install(), expected);
      writeInstall(layout, { service: { kind: "systemd-user", name: "openbots", file: "/none" } });
      for (const action of ["start", "restart"]) await assert.rejects(cli.through(action), expected, action);
    }
  });

  it("`start` beside a server that stays refuses before the manager is asked", async () => {
    const layout = layoutFor();
    const manager = fakeManager({ active: false });
    const { cli } = cliFor(layout, manager, { left: true });
    writeInstall(layout, { service: { kind: "systemd-user", name: "openbots", file: "/none" } });
    await assert.rejects(cli.through("start"), /it stays/);
    assert.deepEqual(manager.state.calls.filter((call) => /--user start /.test(call)), []);
  });

  it("installs the systemd user unit, turns lingering on, hands a detached supervisor over, and is idempotent", async () => {
    const layout = layoutFor();
    const manager = fakeManager({ linger: "no" });
    const { cli, events, home } = cliFor(layout, manager, { running: true });
    const first = await cli.install();
    assert.deepEqual([first.changed, first.kind], [true, "systemd-user"]);
    const unit = path.join(home, ".config", "systemd", "user", "openbots.service");
    assert.match(fs.readFileSync(unit, "utf8"), /ExecStart=.* run$/m);
    assert.ok(manager.state.calls.includes("loginctl enable-linger --no-ask-password 1000"));
    assert.ok(events.includes("stopDetached"), "the detached supervisor goes before systemd starts its own");
    assert.ok(manager.state.calls.includes("systemctl --user restart openbots.service"));
    assert.deepEqual(readInstall(layout).service, { ...readInstall(layout).service, kind: "systemd-user", name: "openbots", file: unit, lingerEnabled: true });
    assert.equal((await cli.install()).changed, false);
    await cli.through("stop");
    assert.ok(manager.state.calls.includes("systemctl --user stop openbots.service"), "a stop goes through systemd, so Restart=always doesn't undo it");
    await cli.uninstall();
    assert.ok(manager.state.calls.includes("systemctl --user disable --now openbots.service"));
    assert.ok(!manager.state.calls.some((call) => call.startsWith("loginctl disable-linger")), "lingering stays on: another service of the user's may rely on it");
    assert.ok(events.some((event) => /lingering stays on/.test(event)), "and uninstall says so");
    assert.equal(fs.existsSync(unit), false);
    assert.equal(readInstall(layout).service, null);
  });

  it("falls back to cron: two lines tagged with its state dir, every other line kept, a backup, a stop marker the watchdog obeys", async () => {
    const layout = layoutFor();
    const theirs = "MAILTO=me\r\n\n0 * * * * backup # openbots\n@hourly no-newline";
    const manager = fakeManager({ userManager: false, crontab: theirs });
    const { cli, events } = cliFor(layout, manager, { values: { name: "openbots-e2e" } });
    const result = await cli.install();
    assert.deepEqual([result.changed, result.kind], [true, "cron"]);
    assert.equal(cronLinesOf(manager.state.crontab, layout.root).length, 2);
    assert.ok(manager.state.crontab.startsWith(`${theirs}\n`), "the user's lines byte for byte");
    const backup = events.find((event) => event.includes("is saved in"))?.split("is saved in ")[1];
    assert.equal(fs.readFileSync(backup, "utf8"), theirs);
    assert.ok(events.includes("startDetached"));
    assert.equal(await cli.through("stop"), null, "cron has no manager: the CLI stops it and marks it");
    markStopped(layout.runDir, true);
    assert.equal(stopMarked(layout.runDir), true);
    assert.equal((await cli.install()).changed, false);
    await cli.uninstall();
    assert.equal(manager.state.crontab, `${theirs}\n`);
    assert.equal(stopMarked(layout.runDir), false);
  });

  it("never writes a crontab it couldn't read, even with --cron", async () => {
    const layout = layoutFor();
    const manager = fakeManager({ userManager: false, crontab: "MAILTO=me\n" });
    const run = (command, args, options) => (command === "crontab" && args[0] === "-l" ? { status: null, stdout: "", stderr: "ETIMEDOUT" } : manager.run(command, args, options));
    const { cli } = cliFor(layout, { ...manager, run }, { values: { cron: true } });
    await assert.rejects(cli.install(), /couldn't read your crontab.*Your crontab is as it was/);
    assert.equal(manager.state.crontab, "MAILTO=me\n");
    assert.ok(!manager.state.calls.some((call) => call === "crontab -" || call === "crontab -r"));
  });

  it("keeps another state dir's lines, and removes its own even without a record", async () => {
    const layout = layoutFor();
    const other = layoutFor();
    const theirs = renderCronLines({ name: "openbots", node: "/n", launcher: "/l", root: other.root, logPath: "/log" });
    const mine = renderCronLines({ name: "openbots-x", node: "/n", launcher: "/l", root: layout.root, logPath: "/log" });
    const manager = fakeManager({ userManager: false, crontab: `${theirs.join("\n")}\n${mine.join("\n")}\n` });
    const { cli } = cliFor(layout, manager, { values: { name: "openbots-x" } });
    assert.equal(await cli.uninstall(), true);
    assert.equal(manager.state.crontab, `${theirs.join("\n")}\n`);
    writeInstall(layout, {});
  });
});

describe("serviceEnv.mjs", () => {
  it("keeps what is saved when this shell lacks it, asks only about new or changed values, removes only when told", () => {
    const saved = { PATH: "/old", AWS_PROFILE: "work", ANTHROPIC_API_KEY: "sk-saved", AWS_REGION: "us-east-1" };
    const shell = { AWS_REGION: "us-east-1", CLAUDE_CODE_USE_BEDROCK: "1", ANTHROPIC_API_KEY: "sk-new" };
    assert.deepEqual(serviceEnvChanges(saved, shell), { provider: ["CLAUDE_CODE_USE_BEDROCK"], secrets: ["ANTHROPIC_API_KEY"] });
    assert.deepEqual(serviceEnvChanges({}, { CODEX_HOME: "/own/codex", CLAUDE_CONFIG_DIR: "/own/claude" }).provider.sort(), ["CLAUDE_CONFIG_DIR", "CODEX_HOME"], "where the person's own sign-ins are, which the Bots share");
    assert.deepEqual(mergeServiceEnv(saved, {}), { AWS_PROFILE: "work", ANTHROPIC_API_KEY: "sk-saved", AWS_REGION: "us-east-1" }, "a shell without AWS_PROFILE or the key drops neither");
    assert.deepEqual(mergeServiceEnv(saved, { set: { CLAUDE_CODE_USE_BEDROCK: "1" }, forget: ["ANTHROPIC_API_KEY"] }), { AWS_PROFILE: "work", AWS_REGION: "us-east-1", CLAUDE_CODE_USE_BEDROCK: "1" });
  });

  it("writes NAME=value lines once, 0600, refuses line breaks, and applies them", () => {
    const layout = layoutFor();
    assert.equal(readServiceEnv(layout), null);
    assert.equal(writeServiceEnv(layout, { AWS_REGION: "us-west-2", PATH: "/a:/b" }), true);
    assert.equal(writeServiceEnv(layout, { PATH: "/a:/b", AWS_REGION: "us-west-2" }), false);
    assert.deepEqual(readServiceEnv(layout), { PATH: "/a:/b", AWS_REGION: "us-west-2" });
    assert.equal(fs.statSync(path.join(layout.root, "config", "service.env")).mode & 0o777, 0o600);
    assert.throws(() => serviceEnvText({ X: "a\nb" }), /line break/);
    const target = {};
    assert.deepEqual(applyServiceEnv(layout, target).sort(), ["AWS_REGION", "PATH"]);
    assert.equal(target.PATH, "/a:/b");
  });

  it("applies host.env over the shell's values, never the root's names, and only a private file of ours", () => {
    const layout = layoutFor();
    const target = { OPEN_BOTS_DENY_MCP: "from-shell" };
    assert.deepEqual(applyHostEnv(layout, target), [], "no file: nothing");
    const file = path.join(layout.root, "config", "host.env");
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, "# this machine\nOPEN_BOTS_DENY_MCP=corp-mcp\nOPEN_BOTS_SECRET_DIRS=.corp-sso:.cache/corp\nOPEN_BOTS_HOME=/elsewhere\nnot a line\n", { mode: 0o600 });
    assert.deepEqual(applyHostEnv(layout, target), ["OPEN_BOTS_DENY_MCP", "OPEN_BOTS_SECRET_DIRS"]);
    assert.deepEqual(target, { OPEN_BOTS_DENY_MCP: "corp-mcp", OPEN_BOTS_SECRET_DIRS: ".corp-sso:.cache/corp" });
    fs.chmodSync(file, 0o644);
    assert.throws(() => applyHostEnv(layout, {}), /chmod 600/);
    fs.chmodSync(file, 0o600);
    assert.throws(() => applyHostEnv(layout, {}, { uid: fs.statSync(file).uid + 1 }), /another user/);
  });

  it("keeps loopback off a proxy that host.env or service.env sets, after the files are applied", () => {
    // As the command builds it (bin/openbots.mjs): the guard at its start, then service.env, then
    // host.env. Every program the launcher starts inherits this: its calls to this computer, bearer
    // tokens and all, must never go to the proxy.
    const layout = layoutFor();
    const dir = path.join(layout.root, "config");
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(dir, "service.env"), "HTTPS_PROXY=http://proxy.example:3128\nNO_PROXY=internal.example\n", { mode: 0o600 });
    fs.writeFileSync(path.join(dir, "host.env"), "HTTP_PROXY=http://proxy.example:3128\nNO_PROXY=corp.example\nno_proxy=corp.example\nNODE_USE_ENV_PROXY=1\n", { mode: 0o600 });
    const loopback = (value) => ["127.0.0.1", "localhost", "::1", "[::1]"].every((name) => (value ?? "").split(",").includes(name));
    const fromService = { NO_PROXY: "127.0.0.1,localhost,::1,[::1]", no_proxy: "127.0.0.1,localhost,::1,[::1]" };
    applyServiceEnv(layout, fromService);
    assert.ok(loopback(fromService.NO_PROXY) && loopback(fromService.no_proxy), `service.env: ${fromService.NO_PROXY} / ${fromService.no_proxy}`);
    assert.ok(fromService.NO_PROXY.split(",").includes("internal.example"), "the file's own entries stay");
    const fromHost = { ...fromService };
    applyHostEnv(layout, fromHost);
    assert.ok(loopback(fromHost.NO_PROXY) && loopback(fromHost.no_proxy), `host.env: ${fromHost.NO_PROXY} / ${fromHost.no_proxy}`);
    assert.ok(fromHost.NO_PROXY.split(",").includes("corp.example"), "the file's own entries stay");
    assert.equal(fromHost.HTTP_PROXY, "http://proxy.example:3128", "the proxy itself is the person's: kept");
  });

  it("reads host.env and service.env only from a private file in a private dir, never through a link, and drops a CRLF's \\r (review L1, L5)", () => {
    const layout = layoutFor();
    const dir = path.join(layout.root, "config");
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, "host.env");
    fs.writeFileSync(file, "OPEN_BOTS_DENY_MCP=corp-mcp\r\nOPEN_BOTS_SECRET_DIRS=.corp-sso\r\n", { mode: 0o600 });
    const target = {};
    applyHostEnv(layout, target);
    assert.deepEqual(target, { OPEN_BOTS_DENY_MCP: "corp-mcp", OPEN_BOTS_SECRET_DIRS: ".corp-sso" });
    fs.writeFileSync(path.join(dir, "service.env"), "A=1\n", { mode: 0o600 });
    fs.chmodSync(dir, 0o755);
    assert.throws(() => applyHostEnv(layout, {}), /chmod 700/);
    assert.throws(() => readServiceEnv(layout), /chmod 700/);
    fs.chmodSync(dir, 0o700);
    fs.rmSync(path.join(dir, "service.env"));
    const elsewhere = path.join(layout.root, "elsewhere.env");
    fs.writeFileSync(elsewhere, "OPEN_BOTS_DENY_MCP=x\n", { mode: 0o600 });
    fs.rmSync(file);
    fs.symlinkSync(elsewhere, file);
    assert.throws(() => applyHostEnv(layout, {}), /is a link/);
    fs.symlinkSync(elsewhere, path.join(dir, "service.env"));
    assert.throws(() => readServiceEnv(layout), /is a link/);
  });

  it("builds the PATH from node's, claude's and the command's dirs plus the system dirs, nothing else of the shell's", () => {
    const bin = path.join(scratch, `tools-${(counter += 1)}`);
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "claude"), "#!/bin/sh\n", { mode: 0o755 });
    const home = path.join(scratch, `home-${counter}`);
    // The install dirs under this scratch home only: /opt/homebrew/bin and /usr/local/bin are the host's (a Mac with Homebrew's codex).
    const installDirs = CLI_INSTALL_DIRS.filter((dir) => !path.isAbsolute(dir));
    const value = servicePath({ nodePath: "/opt/node/bin/node", pathValue: `/home/me/junk:${bin}`, binDir: "/home/me/.local/bin", home, installDirs }).split(":");
    assert.deepEqual(value.slice(0, 3), ["/opt/node/bin", bin, "/home/me/.local/bin"]);
    assert.ok(!value.includes("/home/me/junk"));
    assert.ok(value.includes("/usr/bin"));
    // An app opened from the Finder has no nvm on its PATH: claude is found where nvm put it.
    const nvm = path.join(home, ".nvm", "versions", "node", "v24.13.0", "bin");
    fs.mkdirSync(nvm, { recursive: true });
    fs.writeFileSync(path.join(nvm, "claude"), "#!/bin/sh\n", { mode: 0o755 });
    assert.deepEqual(servicePath({ nodePath: "/opt/node/bin/node", pathValue: "/usr/bin:/bin", home, installDirs }).split(":").slice(0, 2), ["/opt/node/bin", nvm]);
  });
});

describe("the supervisor's error budget and log rotation", () => {
  it("survives a few uncaught errors and gives up on five within a minute", () => {
    const budget = createErrorBudget();
    assert.equal([0, 1, 2, 3].map((second) => budget.note(second * 1000)).some(Boolean), false);
    assert.equal(budget.note(4_000), true);
    const spread = createErrorBudget();
    assert.equal([0, 20, 40, 61, 82].map((second) => spread.note(second * 1000)).some(Boolean), false, "errors spread over minutes are survived");
  });

  it("rotates at the size, keeps two copies 0600, truncates in place and never follows a link", async () => {
    const dir = path.join(scratch, `logs-${(counter += 1)}`);
    fs.mkdirSync(dir);
    const log = path.join(dir, "server.log");
    fs.writeFileSync(log, "a".repeat(100), { mode: 0o600 });
    const fd = fs.openSync(log, "a");
    assert.equal(await rotateLog(log, { maxBytes: 1000 }), false);
    for (const fill of ["first", "second", "third"]) {
      fs.writeFileSync(log, fill.repeat(300));
      assert.equal(await rotateLog(log, { maxBytes: 1000 }), true);
    }
    assert.equal(fs.statSync(log).size, 0);
    assert.ok(fs.readFileSync(`${log}.1`, "utf8").startsWith("third"));
    assert.ok(fs.readFileSync(`${log}.2`, "utf8").startsWith("second"));
    assert.equal(fs.existsSync(`${log}.3`), false);
    for (const file of [log, `${log}.1`, `${log}.2`]) assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    fs.writeSync(fd, "after");
    fs.closeSync(fd);
    assert.equal(fs.readFileSync(log, "utf8"), "after", "a writer in append mode goes on at the new end");
    const target = path.join(dir, "target");
    fs.writeFileSync(target, "x".repeat(2000));
    fs.symlinkSync(target, path.join(dir, "link.log"));
    assert.equal(await rotateLog(path.join(dir, "link.log"), { maxBytes: 1000 }), false);
    assert.equal(fs.statSync(target).size, 2000);
  });
});

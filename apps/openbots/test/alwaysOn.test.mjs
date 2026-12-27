// Always on by default (D64): setup's choice (serviceChoice, defaultServiceRefusal), its lines
// (alwaysOnReport), the quiet install that stops nothing (`install({ adopt })`), Settings' off
// (`turnOff`), a stop that sticks with a service, and the `/v1/service` switch. Every manager here
// is a fake `run` in a scratch dir: nothing on this computer is installed, started or read.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { ROUTE_SCOPES } from "../src/control/scopes.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { createServiceSwitch, offCommand, SERVICE_ROUTE_SCOPES, serviceNotes, serviceRoutes } from "../src/control/serviceApi.mjs";
import { addAllowedOrigins, ensureControlToken } from "../src/control/token.mjs";
import { appPaths, readInstall, writeInstall } from "../src/install.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { updateRemote } from "../src/remote/config.mjs";
import { cronLinesOf, defaultServiceRefusal, launchdDisabled, serviceStatus, startsAtBoot, stopMarked } from "../src/service.mjs";
import { createServiceCli, serviceNodeProblem } from "../src/serviceCli.mjs";
import { alwaysOnReport, refusalToRecord, serviceChoice } from "../src/setup.mjs";
import { SETUP_ARGS } from "../../desktop/src/firstRun.mjs";

const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-always-on-")));
after(() => fs.rmSync(scratch, { recursive: true, force: true }));
let counter = 0;
const layoutFor = () => {
  const root = path.join(scratch, `state-${(counter += 1)}`);
  const layout = { root, runDir: path.join(root, "run"), logDir: path.join(root, "logs"), t3Home: path.join(root, "t3"), dev: false };
  fs.mkdirSync(layout.runDir, { recursive: true });
  // An installed copy, as setup leaves it: the service runs it.
  fs.mkdirSync(path.dirname(appPaths(layout).launcher), { recursive: true });
  fs.writeFileSync(appPaths(layout).launcher, "");
  return layout;
};

/**
 * A fake systemd user manager, launchd and crontab in one `run`: it keeps what is enabled, active,
 * disabled and the crontab, and records every call. `fail`: a call (its start) that exits 1.
 */
function fakeManager({ userManager = true, linger = "yes", crontab = "", enabled = false, active = false, sudoFree = true } = {}) {
  const state = { crontab, calls: [], userManager, linger, enabled, active, disabled: new Set(), loaded: new Set(), fail: null };
  const ok = (stdout = "") => ({ status: 0, stdout, stderr: "" });
  const run = (command, args, options = {}) => {
    const call = [command, ...args].join(" ");
    state.calls.push(call);
    if (state.fail !== null && call.startsWith(state.fail)) return { status: 1, stdout: "", stderr: "Failed to connect to bus: permission denied" };
    if (command === "systemctl") {
      const verb = args[1];
      if (verb === "show-environment") return state.userManager ? ok() : { status: 1, stdout: "", stderr: "Failed to get D-Bus connection" };
      if (verb === "is-enabled") return state.enabled ? ok("enabled\n") : { status: 1, stdout: "disabled\n", stderr: "" };
      if (verb === "is-active") return state.active ? ok("active\n") : { status: 3, stdout: "inactive\n", stderr: "" };
      if (verb === "enable") state.enabled = true;
      if (verb === "disable") state.enabled = false;
      if (verb === "start" || verb === "restart") state.active = true;
      if (verb === "stop" || (verb === "disable" && args.includes("--now"))) state.active = false;
      return ok();
    }
    if (command === "loginctl" && args[0] === "show-user") return ok(`Linger=${state.linger}\n`);
    if (command === "loginctl" && args[0] === "enable-linger") {
      if (!sudoFree) return { status: 1, stdout: "", stderr: "Interactive authentication required." };
      state.linger = "yes";
      return ok();
    }
    if (command === "launchctl") {
      const target = args.at(-1);
      if (args[0] === "print-disabled") return ok(`disabled services = {\n${[...state.disabled].map((label) => `\t"${label}" => disabled\n`).join("")}}\n`);
      if (args[0] === "enable") state.disabled.delete(target.split("/").at(-1));
      if (args[0] === "disable") state.disabled.add(target.split("/").at(-1));
      if (args[0] === "bootstrap" && state.disabled.has(path.basename(target, ".plist"))) return { status: 5, stdout: "", stderr: "Bootstrap failed: 5: Input/output error" };
      if (args[0] === "bootstrap") state.loaded.add("job");
      if (args[0] === "bootout") state.loaded.delete("job");
      if (args[0] === "print") return state.loaded.has("job") ? ok() : { status: 113, stdout: "", stderr: "Could not find service" };
      return ok();
    }
    if (command === "crontab" && args[0] === "-l") return state.crontab === null ? { status: 1, stdout: "", stderr: "no crontab for user" } : ok(state.crontab);
    if (command === "crontab" && args[0] === "-") {
      state.crontab = options.input;
      return ok();
    }
    if (command === "crontab" && args[0] === "-r") {
      state.crontab = null;
      return ok();
    }
    return ok();
  };
  return { state, run };
}

/** serviceCli on a fake manager, with a stand-in for this CLI's own start and stop. */
function cliFor(layout, manager, { running = true, platform = "linux", values = {}, runtime = {} } = {}) {
  const events = [];
  let up = running;
  const home = path.join(layout.root, "home");
  const cli = createServiceCli({
    layout,
    values,
    say: (line) => events.push(`say ${line}`),
    die: (message) => {
      throw new Error(message);
    },
    run: manager.run,
    home,
    platform,
    uid: 501,
    lockFile: path.join(layout.root, "crontab.lock"),
    runtime,
    ops: {
      running: () => up,
      waitRunning: async () => ((up = true), { up: true }),
      waitStopped: async () => ((up = false), true),
      startDetached: async () => {
        events.push("startDetached");
        up = true;
      },
      stopDetached: async () => {
        events.push("stopDetached");
        up = false;
        return { gone: true, pids: [] };
      },
    },
  });
  return { cli, events, home, up: () => up };
}

describe("setup's default: a real install only (defaultServiceRefusal)", () => {
  const home = "/home/sam";
  const real = { dev: false, packaged: true, root: "/home/sam/.openbots", env: {}, home, login: home };
  it("is a real install: an installed copy in the login user's own ~/.openbots", () => {
    assert.equal(defaultServiceRefusal(real), null);
  });
  it("never a dev stack, a checkout, CI, a throwaway HOME or a state dir of its own", () => {
    assert.equal(defaultServiceRefusal({ ...real, dev: true }), "a dev stack");
    assert.equal(defaultServiceRefusal({ ...real, env: { OPEN_BOTS_DEV_DIR: "/home/sam/opne-bots-dev/units/x" } }), "a dev stack", "anything under OPEN_BOTS_DEV_DIR");
    assert.equal(defaultServiceRefusal({ ...real, packaged: false }), "a checkout", "`npm run setup` and a contributor's launcher");
    assert.equal(defaultServiceRefusal({ ...real, env: { CI: "true" } }), "a CI run");
    // first-run-journey: HOME is a scratch dir, the login's home is not.
    assert.equal(defaultServiceRefusal({ ...real, home: "/tmp/journey/home", root: "/tmp/journey/home/.openbots" }), "a HOME that isn't the login user's");
    assert.equal(defaultServiceRefusal({ ...real, login: null }), "a HOME that isn't the login user's", "a login it can't read: not assumed real");
    // package-e2e: the login's HOME, OPEN_BOTS_HOME a scratch dir.
    assert.equal(defaultServiceRefusal({ ...real, root: "/tmp/package-e2e/home" }), "a state dir of its own (OPEN_BOTS_HOME)");
    // A test with its own fake manager may ask to count as real; a dev stack and CI never.
    assert.equal(defaultServiceRefusal({ ...real, packaged: false, home: "/tmp/h", root: "/tmp/s", env: { OPEN_BOTS_SERVICE_DEFAULT: "on" } }), null);
    assert.equal(defaultServiceRefusal({ ...real, env: { OPEN_BOTS_SERVICE_DEFAULT: "on", OPEN_BOTS_DEV_DIR: "/d" } }), "a dev stack");
    assert.equal(defaultServiceRefusal({ ...real, env: { OPEN_BOTS_SERVICE_DEFAULT: "on", CI: "1" } }), "a CI run");
  });
});

describe("setup's choice (serviceChoice)", () => {
  const none = { kind: null, installed: false };
  it("installs by default on a real install, asking nothing", () => {
    assert.deepEqual(serviceChoice({ values: {}, service: none, refusal: null }), { want: true, explicit: false, why: "default" });
  });
  it("--no-service: not, whatever else is said", () => {
    assert.equal(serviceChoice({ values: { "no-service": true }, service: none }).want, false);
    assert.equal(serviceChoice({ values: { "no-service": true, service: true }, service: none }).want, false);
  });
  it("a dev stack or a test install: not by default, still with --service", () => {
    assert.deepEqual(serviceChoice({ values: {}, service: none, refusal: "a dev stack" }), { want: false, explicit: false, why: "not-real-install" });
    assert.deepEqual(serviceChoice({ values: { service: true }, service: none, refusal: "a dev stack" }), { want: true, explicit: true, why: "asked" });
  });
  it("the owner's earlier no (Settings, --no-service) is kept; --service or --cron overrides it and asks", () => {
    assert.equal(serviceChoice({ values: {}, service: { kind: "systemd-user", installed: true }, off: true }).want, false);
    assert.deepEqual(serviceChoice({ values: { cron: true }, service: none, off: true }), { want: true, explicit: true, why: "asked" });
  });
  it("--service-later (the desktop app's first run): not now, and an installed one is left as it is", () => {
    assert.deepEqual(serviceChoice({ values: { "service-later": true }, service: none, refusal: null }), { want: false, explicit: false, why: "later" });
    assert.deepEqual(serviceChoice({ values: { "service-later": true }, service: { kind: "systemd-user", installed: true } }), { want: false, explicit: false, why: "later" });
    assert.equal(serviceChoice({ values: { "service-later": true, "no-service": true }, service: none }).why, "no-service", "a typed no is still a no");
  });
  it("an installed one is repaired, with no question", () => {
    assert.deepEqual(serviceChoice({ values: {}, service: { kind: "cron", installed: true }, refusal: "a checkout" }), { want: true, explicit: false, why: "repair" });
  });
});

describe("setup's lines (alwaysOnReport)", () => {
  it("on: no extra row, the Running line says it starts after a restart", () => {
    assert.deepEqual(alwaysOnReport({ outcome: { kind: "systemd-user", linger: [] } }), { rows: [], running: ", and it starts by itself after a restart", on: true });
    assert.equal(alwaysOnReport({ outcome: { kind: "cron" } }).running, ", and it starts by itself after a restart");
    assert.equal(alwaysOnReport({ outcome: { kind: "launchd" } }).running, ", and it starts by itself when you log in");
  });
  it("lingering needs an administrator: one line with the command, never sudo run", () => {
    const report = alwaysOnReport({ outcome: { kind: "systemd-user", linger: ["linger-disabled"] }, user: "sam" });
    assert.deepEqual(report.rows, [{ mark: "-", text: "to start at boot before you log in, run once: sudo loginctl enable-linger sam" }]);
    assert.equal(report.running, ", and it starts by itself when you log in after a restart");
  });
  it("a key in this terminal is not kept, and the line says how to keep it", () => {
    assert.deepEqual(alwaysOnReport({ outcome: { kind: "cron" }, secrets: ["ANTHROPIC_API_KEY"] }).rows, [{ mark: "-", text: "ANTHROPIC_API_KEY in this terminal isn't kept for after a restart: `openbots setup --service` asks to keep it" }]);
  });
  it("no service manager: setup still succeeds and says it runs until a restart", () => {
    assert.deepEqual(alwaysOnReport({ outcome: { none: true } }), { rows: [{ mark: "-", text: "this computer has no service manager OpenBots can use, so it runs until the computer restarts" }], running: "", on: false });
  });
  it("a failure: what failed, that it runs until a restart, and the command that tries again", () => {
    assert.deepEqual(alwaysOnReport({ outcome: { failed: "`systemctl --user enable openbots.service` failed: denied" } }).rows, [
      { mark: "!", text: "couldn't be turned on (`systemctl --user enable openbots.service` failed: denied), so it runs until this computer restarts: `openbots service install` tries again" },
    ]);
  });
  it("not asked for: nothing", () => {
    assert.deepEqual(alwaysOnReport({ outcome: null }), { rows: [], running: "", on: false });
  });
});

describe("install({ adopt }): on, with nothing stopped and nothing asked", () => {
  it("systemd: the unit, enabled and started beside the running OpenBots; no handover, no restart, no question", async () => {
    const layout = layoutFor();
    const manager = fakeManager();
    const { cli, events } = cliFor(layout, manager);
    let asked = 0;
    const result = await cli.install({ adopt: true, ask: async () => ((asked += 1), true) });
    assert.deepEqual([result.changed, result.kind, result.linger], [true, "systemd-user", []]);
    assert.ok(!events.includes("stopDetached"), "the running OpenBots is never stopped");
    assert.deepEqual(manager.state.calls.filter((call) => /^systemctl --user (daemon-reload|enable|start|restart)/.test(call)), ["systemctl --user daemon-reload", "systemctl --user enable openbots.service", "systemctl --user start openbots.service"]);
    assert.equal(asked, 0);
    assert.equal(startsAtBoot(readInstall(layout).service, { run: manager.run, root: layout.root, uid: 501 }), true);
  });

  it("lingering that needs an administrator: no sudo, no question, and it says what is left", async () => {
    const layout = layoutFor();
    const manager = fakeManager({ linger: "no", sudoFree: false });
    const { cli, events } = cliFor(layout, manager);
    const result = await cli.install({ adopt: true });
    assert.deepEqual(result.linger, ["linger-disabled"]);
    assert.ok(!manager.state.calls.some((call) => call.startsWith("sudo")), "never sudo");
    assert.ok(manager.state.calls.includes("loginctl enable-linger --no-ask-password 501"), "the no-password way is tried");
    assert.ok(!events.some((event) => /lingering is off/.test(event)), "the caller says it, in one line");
  });

  it("launchd: loaded, never booted out, and never `launchctl enable`d (its override would outlive OpenBots)", async () => {
    const layout = layoutFor();
    const manager = fakeManager();
    const { cli, events, home } = cliFor(layout, manager, { platform: "darwin" });
    const result = await cli.install({ adopt: true });
    assert.equal(result.kind, "launchd");
    assert.ok(fs.existsSync(path.join(home, "Library", "LaunchAgents", "dev.openbots.service.plist")));
    assert.ok(!manager.state.calls.some((call) => call.startsWith("launchctl bootout")));
    assert.ok(manager.state.calls.includes(`launchctl bootstrap gui/501 ${path.join(home, "Library", "LaunchAgents", "dev.openbots.service.plist")}`));
    assert.deepEqual(manager.state.calls.filter((call) => /^launchctl (enable|disable) /.test(call)), [], "no override in launchd's database");
    assert.equal(startsAtBoot(readInstall(layout).service, { run: manager.run, root: layout.root, uid: 501 }), true);
    assert.ok(!events.includes("stopDetached"));
  });

  it("launchd: a label an older OpenBots disabled is enabled once, as it can't load otherwise", async () => {
    const layout = layoutFor();
    const manager = fakeManager();
    manager.state.disabled.add("dev.openbots.service");
    const { cli } = cliFor(layout, manager, { platform: "darwin" });
    await cli.install({ adopt: true });
    assert.deepEqual(manager.state.calls.filter((call) => /^launchctl (enable|disable) /.test(call)), ["launchctl enable gui/501/dev.openbots.service"]);
    assert.equal(startsAtBoot(readInstall(layout).service, { run: manager.run, root: layout.root, uid: 501 }), true);
  });

  it("cron: the two lines; the running OpenBots is watched as it is", async () => {
    const layout = layoutFor();
    const manager = fakeManager({ userManager: false, crontab: "MAILTO=me\n" });
    const { cli, events } = cliFor(layout, manager);
    assert.equal((await cli.install({ adopt: true })).kind, "cron");
    assert.equal(cronLinesOf(manager.state.crontab, layout.root).length, 2);
    assert.ok(manager.state.crontab.startsWith("MAILTO=me\n"));
    assert.deepEqual(events.filter((event) => !event.startsWith("say")), []);
  });
});

describe("turnOff (Settings' off): not after the next restart, nothing stopped now", () => {
  it("systemd: disabled without --now; the unit and record stay, so a stop still goes through systemd and sticks", async () => {
    const layout = layoutFor();
    const manager = fakeManager();
    const { cli, events } = cliFor(layout, manager);
    await cli.install({ adopt: true });
    await cli.turnOff();
    assert.ok(manager.state.calls.includes("systemctl --user disable openbots.service"));
    assert.ok(!manager.state.calls.some((call) => /disable --now|systemctl --user stop/.test(call)), "what runs keeps running");
    assert.equal(manager.state.active, true);
    const service = readInstall(layout).service;
    assert.equal(service.boot, false);
    assert.ok(fs.existsSync(service.file));
    assert.equal(startsAtBoot(service, { run: manager.run, root: layout.root, uid: 501 }), false);
    assert.equal(readInstall(layout).serviceOff.by, "settings");
    assert.deepEqual(serviceStatus(service, { run: manager.run, runDir: layout.runDir, supervisorUp: true, uid: 501 }).problems, ["boot-off"], "said as turned off, not as broken");
    // `openbots stop` (bin/openbots.mjs): through the manager while it runs the service, so Restart=always can't undo it.
    await cli.through("stop");
    assert.ok(manager.state.calls.includes("systemctl --user stop openbots.service"));
    assert.equal(manager.state.active, false);
    assert.ok(!events.includes("stopDetached"));
    // And on again: enabled, the owner's "no" gone.
    await cli.install({ adopt: true });
    assert.equal(manager.state.enabled, true);
    assert.equal(readInstall(layout).serviceOff, null);
    assert.equal(readInstall(layout).service.boot, undefined);
  });

  it("launchd: the plist leaves LaunchAgents for the state dir; nothing stopped, nothing written into launchd", async () => {
    const layout = layoutFor();
    const manager = fakeManager();
    const { cli, events, home } = cliFor(layout, manager, { platform: "darwin" });
    const loginFile = path.join(home, "Library", "LaunchAgents", "dev.openbots.service.plist");
    await cli.install({ adopt: true });
    const plist = fs.readFileSync(loginFile, "utf8");
    await cli.turnOff();
    assert.ok(!manager.state.calls.some((call) => call.startsWith("launchctl bootout")), "what runs keeps running");
    assert.equal(manager.state.loaded.has("job"), true);
    assert.equal(fs.existsSync(loginFile), false, "launchd finds nothing to start at the next login");
    const service = readInstall(layout).service;
    assert.equal(service.boot, false);
    assert.equal(service.file, path.join(layout.root, "service", "dev.openbots.service.plist"));
    assert.equal(fs.readFileSync(service.file, "utf8"), plist, "kept whole for `openbots start`");
    assert.equal(startsAtBoot(service, { run: manager.run, root: layout.root, uid: 501 }), false);
    assert.deepEqual(serviceStatus(service, { run: manager.run, runDir: layout.runDir, supervisorUp: true, uid: 501 }).problems, ["boot-off"], "said as turned off, not as broken");
    // `openbots stop`, then `start`, still through launchd, from the state dir's copy.
    await cli.through("stop");
    assert.equal(manager.state.loaded.has("job"), false);
    await cli.through("start");
    assert.ok(manager.state.calls.includes(`launchctl bootstrap gui/501 ${service.file}`));
    assert.ok(!events.includes("stopDetached"));
    // On again: back in LaunchAgents, the copy gone.
    await cli.install({ adopt: true });
    assert.ok(fs.existsSync(loginFile));
    assert.equal(fs.existsSync(service.file), false);
    assert.equal(startsAtBoot(readInstall(layout).service, { run: manager.run, root: layout.root, uid: 501 }), true);
    assert.equal(readInstall(layout).serviceOff, null);
    // Off, then uninstall: no plist anywhere, and launchd never got an enable or a disable.
    await cli.turnOff();
    await cli.uninstall();
    assert.equal(fs.existsSync(loginFile), false);
    assert.equal(fs.existsSync(service.file), false);
    assert.equal(readInstall(layout).service, null);
    assert.equal(manager.state.loaded.has("job"), false);
    assert.deepEqual(manager.state.calls.filter((call) => /^launchctl (enable|disable) /.test(call)), [], "no override in launchd's database");
  });

  it("launchd: an uninstall straight after install leaves nothing either", async () => {
    const layout = layoutFor();
    const manager = fakeManager();
    const { cli, home } = cliFor(layout, manager, { platform: "darwin" });
    await cli.install({ adopt: true });
    await cli.uninstall();
    assert.equal(fs.existsSync(path.join(home, "Library", "LaunchAgents", "dev.openbots.service.plist")), false);
    assert.equal(manager.state.loaded.has("job"), false);
    assert.deepEqual(manager.state.calls.filter((call) => /^launchctl (enable|disable) /.test(call)), []);
  });

  it("cron: its two lines go and every other line stays; nothing is stopped", async () => {
    const layout = layoutFor();
    const manager = fakeManager({ userManager: false, crontab: "MAILTO=me\n" });
    const { cli, events } = cliFor(layout, manager);
    await cli.install({ adopt: true });
    await cli.turnOff();
    assert.equal(manager.state.crontab, "MAILTO=me\n");
    assert.equal(readInstall(layout).service, null);
    assert.deepEqual(events.filter((event) => !event.startsWith("say")), []);
  });
});

describe("a stop stays stopped with the service (openbots stop, restart, update)", () => {
  it("a supervisor the unit doesn't run is stopped directly: no wait on systemd, nothing it could restart", async () => {
    const layout = layoutFor();
    const manager = fakeManager();
    const { cli, events } = cliFor(layout, manager);
    await cli.install({ adopt: true });
    manager.state.active = false; // e.g. `openbots start` while the unit was off
    assert.equal(await cli.through("stop"), true);
    assert.deepEqual(events.filter((event) => event === "stopDetached"), ["stopDetached"]);
    assert.ok(!manager.state.calls.includes("systemctl --user stop openbots.service"));
  });

  it("restart (what `openbots update` runs) hands a detached supervisor to the unit first", async () => {
    const layout = layoutFor();
    const manager = fakeManager();
    const { cli, events } = cliFor(layout, manager);
    await cli.install({ adopt: true });
    manager.state.active = false;
    await cli.through("restart");
    assert.ok(events.includes("stopDetached"));
    assert.ok(manager.state.calls.includes("systemctl --user restart openbots.service"));
  });

  it("cron: `openbots stop` leaves the marker the watchdog's `start --if-stopped` obeys; a start clears it", async () => {
    const layout = layoutFor();
    const manager = fakeManager({ userManager: false });
    const { cli } = cliFor(layout, manager);
    await cli.install({ adopt: true });
    const { markStopped } = await import("../src/service.mjs");
    // bin/openbots.mjs `stop` with a cron record, then `start --if-stopped` checks `stopMarked` and does nothing.
    markStopped(layout.runDir, true);
    assert.equal(stopMarked(layout.runDir), true);
    assert.match(cronLinesOf(manager.state.crontab, layout.root)[1], / start --if-stopped /);
    assert.deepEqual(serviceStatus(readInstall(layout).service, { run: manager.run, runDir: layout.runDir, root: layout.root }).problems, ["stopped-by-user"]);
    await cli.install({ adopt: true });
    assert.equal(stopMarked(layout.runDir), true, "an install that changes nothing leaves a stop as it is");
  });
});

describe("launchctl print-disabled", () => {
  it("reads both spellings, only for its own label", () => {
    assert.equal(launchdDisabled('\t"dev.openbots.service" => disabled\n', "dev.openbots.service"), true);
    assert.equal(launchdDisabled('\t"dev.openbots.service" => true\n', "dev.openbots.service"), true);
    assert.equal(launchdDisabled('\t"dev.openbots.service" => enabled\n\t"other" => disabled\n', "dev.openbots.service"), false);
    assert.equal(launchdDisabled('\t"dev.openbots.service.e2e" => disabled\n', "dev.openbots.service"), false);
  });

  it("the by-hand off a failed switch offers is never `launchctl disable`", () => {
    assert.doesNotMatch(offCommand("launchd", "openbots", 501), /launchctl (disable|enable)/);
    assert.match(offCommand("launchd", "openbots", 501), /Library\/LaunchAgents\/dev\.openbots\.service\.plist$/);
  });
});

describe("/v1/service: the switch, on a fake manager", () => {
  const switchFor = (manager, layout = layoutFor(), options = {}) => ({ layout, service: createServiceSwitch({ root: layout.root, run: manager.run, home: path.join(layout.root, "home"), platform: "linux", uid: 501, env: {}, user: "sam", ...options }) });

  it("is admin both ways (a phone gets 403 local_only)", () => {
    assert.equal(SERVICE_ROUTE_SCOPES["GET /v1/service"], "admin");
    assert.equal(SERVICE_ROUTE_SCOPES["PUT /v1/service"], "admin");
    assert.equal(ROUTE_SCOPES["PUT /v1/service"], "admin");
  });

  it("off, then on, round trip: each answer is read back from the manager", async () => {
    const manager = fakeManager();
    const { service, layout } = switchFor(manager);
    assert.deepEqual(service.view(), { on: false, available: true, reason: null, kind: null, installed: false, installedAt: null, notes: [], command: "openbots service install", failure: null });
    const on = await service.set(true);
    assert.equal(on.on, true);
    assert.equal(on.kind, "systemd-user");
    assert.ok(manager.state.calls.includes("systemctl --user start openbots.service"));
    const off = await service.set(false);
    assert.equal(off.on, false);
    assert.equal(manager.state.active, true, "off stops nothing");
    assert.equal((await service.set(true)).on, true);
    assert.equal(readInstall(layout).serviceOff, null);
  });

  it("says lingering and a key as text with the command, never a question", async () => {
    const manager = fakeManager({ linger: "no", sudoFree: false });
    const { service } = switchFor(manager, layoutFor(), { env: { ANTHROPIC_API_KEY: "sk-test" } });
    const on = await service.set(true);
    assert.deepEqual(on.notes.map((note) => [note.id, note.command]), [["linger", "sudo loginctl enable-linger sam"], ["secret", "openbots setup --service"]]);
    assert.match(on.notes[1].text, /^ANTHROPIC_API_KEY isn't kept for after a restart/);
    assert.ok(!manager.state.calls.some((call) => call.startsWith("sudo")));
  });

  it("a failure says what failed and the command that does it by hand; the switch shows what is true", async () => {
    const manager = fakeManager();
    manager.state.fail = "systemctl --user enable";
    const { service } = switchFor(manager);
    const answer = await service.set(true);
    assert.equal(answer.on, false);
    assert.match(answer.failure.message, /systemctl --user enable openbots\.service` failed: Failed to connect to bus/);
    assert.equal(answer.failure.command, "openbots service install");
    manager.state.fail = null;
    await service.set(true);
    manager.state.fail = "systemctl --user disable";
    const off = await service.set(false);
    assert.equal(off.on, true);
    assert.equal(off.failure.command, offCommand("systemd-user", "openbots"));
  });

  it("no service manager: not available, and the switch can't turn it on", async () => {
    const manager = fakeManager({ userManager: false, crontab: null });
    const run = (command, args, options) => (command === "crontab" ? { status: 127, stdout: "", stderr: "crontab: not found" } : manager.run(command, args, options));
    const { service } = switchFor({ ...manager, run });
    assert.equal(service.view().available, false);
    const answer = await service.set(true);
    assert.equal(answer.on, false);
    assert.match(answer.failure.message, /neither a service manager/);
  });

  it("a dev stack never: 409, and nothing is run", async () => {
    const manager = fakeManager();
    const { service } = switchFor(manager, layoutFor(), { dev: true });
    assert.equal(service.view().dev, true);
    await assert.rejects(service.set(true), (error) => error.status === 409);
    assert.deepEqual(manager.state.calls, []);
  });

  it("serviceNotes says nothing while it is off", () => {
    assert.deepEqual(serviceNotes({ state: { on: false, lingerNeeded: true }, secrets: ["X"] }), []);
  });

  it("the body is { on: boolean } and nothing else: no path, name or command from the client", async () => {
    const manager = fakeManager();
    const { service, layout } = switchFor(manager);
    const routes = serviceRoutes({ root: layout.root, readJson: async (request) => request.body, service });
    const put = routes.find(([method]) => method === "PUT")[2];
    for (const body of [null, [], {}, { on: "true" }, { on: 1 }, { on: true, kind: "cron" }, { on: true, name: "openbots-x" }, { installed: true }, { on: true, command: "rm" }]) {
      await assert.rejects(put({ body }), (error) => error.status === 400, JSON.stringify(body));
    }
    assert.deepEqual(manager.state.calls, []);
    assert.equal((await put({ body: { on: true } })).on, true);
  });
});

describe("/v1/service through the control server", () => {
  let server;
  let port;
  let token;
  let manager;
  const HOST = "box.tail1234.ts.net";
  const OWNER = "you@example.com";
  const remoteHeaders = () => ({ host: `${HOST}:9443`, "tailscale-user-login": OWNER, origin: `https://${HOST}`, "x-forwarded-for": "100.64.0.7" });
  let paths;
  before(async () => {
    const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(scratch, "server-state") } });
    fs.mkdirSync(layout.root, { recursive: true });
    paths = controlPaths(layout, { home: scratch });
    token = ensureControlToken(paths.controlDir);
    addAllowedOrigins(paths.controlDir, ["http://127.0.0.1:5174"]);
    manager = fakeManager();
    const stateLayout = layoutFor();
    const serviceSwitch = createServiceSwitch({ root: stateLayout.root, run: manager.run, home: path.join(stateLayout.root, "home"), platform: "linux", uid: 501, env: {} });
    server = await startControlServer({ port: 0, paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, claimsPerMinute: 1000, serviceSwitch, deviceSessions: { mintPairing: (id) => ({ credential: `pairing-for-${id}` }), revokeSessions: () => 1 } });
    port = server.address().port;
  });
  after(() => server?.close());

  const request = ({ method = "GET", url, headers = {}, body }) => {
    const payload = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
    return new Promise((resolve, reject) => {
      const length = payload === undefined ? {} : { "content-type": "application/json", "content-length": Buffer.byteLength(payload) };
      const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { host: `127.0.0.1:${port}`, ...length, ...headers } }, (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          resolve({ status: res.statusCode, raw, json: raw ? JSON.parse(raw) : null });
        });
      });
      req.on("error", reject);
      if (payload !== undefined) req.write(payload);
      req.end();
    });
  };
  const auth = () => ({ authorization: `Bearer ${token}` });

  it("200 for the computer's own credential, off then on", async () => {
    assert.equal((await request({ url: "/v1/service", headers: auth() })).json.on, false);
    const on = await request({ method: "PUT", url: "/v1/service", headers: { ...auth(), origin: "http://127.0.0.1:5174" }, body: { on: true } });
    assert.equal(on.status, 200, on.raw);
    assert.equal(on.json.on, true);
    const off = await request({ method: "PUT", url: "/v1/service", headers: auth(), body: { on: false } });
    assert.equal(off.status, 200, off.raw);
    assert.equal(off.json.on, false);
  });

  it("400 for anything but a boolean; 415 for a body that isn't JSON (a cross-origin form can't send one)", async () => {
    for (const body of [{ on: "yes" }, { on: true, kind: "cron" }, "[]"]) assert.equal((await request({ method: "PUT", url: "/v1/service", headers: auth(), body })).status, 400, JSON.stringify(body));
    const form = await new Promise((resolve, reject) => {
      const req = http.request({ host: "127.0.0.1", port, method: "PUT", path: "/v1/service", headers: { host: `127.0.0.1:${port}`, ...auth(), "content-type": "text/plain" } }, (res) => resolve(res.statusCode));
      req.on("error", reject);
      req.end('{"on":true}');
    });
    assert.equal(form, 415);
  });

  it("401 without the bearer, 403 for an origin it doesn't allow, 403 local_only for a phone", async () => {
    assert.equal((await request({ method: "PUT", url: "/v1/service", body: { on: true } })).status, 401);
    assert.equal((await request({ method: "PUT", url: "/v1/service", headers: { ...auth(), origin: "https://evil.example" }, body: { on: true } })).status, 403);
    updateRemote(paths.controlDir, () => ({ version: 1, provider: "tailscale-serve", state: "on", host: HOST, ports: { web: 443, server: 8443, launcher: 9443 }, targets: { web: 5174, server: 4776, launcher: 4779 }, owner: { login: OWNER }, hostHeader: "preserved", enabledAt: new Date().toISOString(), verifiedAt: new Date().toISOString() }));
    const code = await request({ method: "POST", url: "/v1/devices/codes", headers: auth(), body: { label: "phone" } });
    const claimed = await request({ method: "POST", url: "/v1/devices/claim", headers: remoteHeaders(), body: { code: code.json.code, label: "phone" } });
    assert.equal(claimed.status, 200, claimed.raw);
    const phone = { ...remoteHeaders(), authorization: `Bearer ${claimed.json.controlToken}` };
    const calls = manager.state.calls.length;
    for (const [method, body] of [["GET"], ["PUT", { on: true }], ["PUT", { on: false }]]) {
      const answer = await request({ method, url: "/v1/service", headers: phone, body });
      assert.equal(answer.status, 403, `${method}`);
      assert.equal(answer.json.code, "local_only");
    }
    assert.equal(manager.state.calls.length, calls, "a phone's call never reaches the manager");
  });
});

describe("setup --no-service is the owner's no; the desktop app's first run is not (D83)", () => {
  const none = { kind: null, installed: false };
  /** The flags of a setup command line, as the CLI's parser gives them to setup. */
  const flagsOf = (args) => Object.fromEntries(args.filter((arg) => arg.startsWith("--")).map((arg) => [arg.slice(2), true]));
  /** One `openbots setup` as setup.mjs decides it: the choice, and the "no" it keeps (written as runSetup writes it). */
  const setupOnce = (layout, args, { service = none } = {}) => {
    const choice = serviceChoice({ values: flagsOf(args), service, off: Boolean(readInstall(layout)?.serviceOff), refusal: null });
    const refusal = refusalToRecord({ choice, service, installRecord: readInstall(layout) ?? {} });
    if (refusal !== null) writeInstall(layout, { serviceOff: refusal });
    return choice;
  };

  it("the app's first run records no serviceOff; the next `openbots setup` installs the service by default", async () => {
    const layout = layoutFor();
    const first = setupOnce(layout, SETUP_ARGS);
    assert.deepEqual(first, { want: false, explicit: false, why: "later" });
    assert.equal(readInstall(layout)?.serviceOff ?? null, null, "nobody said no");
    // A person types `openbots setup` later on that install: on by default, no question, nothing stopped.
    const later = setupOnce(layout, ["setup"]);
    assert.deepEqual(later, { want: true, explicit: false, why: "default" });
    const manager = fakeManager();
    const { cli, events } = cliFor(layout, manager);
    const installed = await cli.install({ adopt: true, quietIfCurrent: true });
    assert.equal(installed.kind, "systemd-user");
    assert.equal(manager.state.enabled, true);
    assert.ok(!events.includes("stopDetached"));
    assert.deepEqual(cli.bootState().on, true);
  });

  it("Settings reads Off with its switch for an app install, and the switch turns it on", async () => {
    const layout = layoutFor();
    setupOnce(layout, SETUP_ARGS);
    const manager = fakeManager();
    const service = createServiceSwitch({ root: layout.root, run: manager.run, home: path.join(layout.root, "home"), platform: "linux", uid: 501, env: {}, user: "sam" });
    const off = service.view();
    assert.deepEqual([off.on, off.available, off.reason], [false, true, null]);
    const on = await service.set(true);
    assert.deepEqual([on.on, on.failure], [true, null]);
  });

  it("--no-service typed by a person is kept: recorded once, only with nothing installed, and a later setup keeps it", () => {
    const layout = layoutFor();
    assert.equal(setupOnce(layout, ["setup", "--no-service"]).why, "no-service");
    assert.equal(readInstall(layout).serviceOff.by, "setup --no-service");
    assert.deepEqual(setupOnce(layout, ["setup"]), { want: false, explicit: false, why: "off" });
    const installed = { kind: "systemd-user", installed: true };
    assert.equal(refusalToRecord({ choice: serviceChoice({ values: { "no-service": true }, service: installed }), service: installed, installRecord: {} }), null, "an installed service is not a no");
    assert.equal(refusalToRecord({ choice: serviceChoice({ values: { "no-service": true }, service: none }), service: none, installRecord: { serviceOff: { by: "settings" } } }), null, "an earlier no stays as it was");
  });
});

describe("a service only runs what can start without the app (serviceNodeProblem)", () => {
  const app = "/opt/OpenBots/openbots-desktop";
  const shim = "/home/sam/.openbots/node/bin/node";
  it("plain Node, and the desktop app's binary through its node shim, can", () => {
    assert.equal(serviceNodeProblem({ electron: false, node: "/usr/bin/node", execPath: "/usr/bin/node", platform: "linux" }), null);
    assert.equal(serviceNodeProblem({ electron: true, node: shim, execPath: app, platform: "linux" }), null);
    assert.equal(serviceNodeProblem({ electron: true, node: shim, execPath: "/home/sam/.local/share/openbots/runtime/0.7.0/openbots-desktop", platform: "linux" }), null, "an AppImage's unpacked copy stays");
    assert.equal(serviceNodeProblem({ electron: true, node: shim, execPath: "/Applications/OpenBots.app/Contents/MacOS/OpenBots", platform: "darwin" }), null);
  });
  it("the app's binary itself (no shim), a disk image, a translocated copy or an AppImage's mount can't", () => {
    assert.match(serviceNodeProblem({ electron: true, node: app, execPath: app, platform: "linux" }), /started before its command was set up/);
    assert.match(serviceNodeProblem({ electron: true, node: shim, execPath: "/Volumes/OpenBots 0.7.0-arm64/OpenBots.app/Contents/MacOS/OpenBots", platform: "darwin" }), /disk image .* Move OpenBots to Applications/);
    assert.match(serviceNodeProblem({ electron: true, node: shim, execPath: "/private/var/folders/x/T/AppTranslocation/ABC/d/OpenBots.app/Contents/MacOS/OpenBots", platform: "darwin" }), /Move OpenBots to Applications/);
    assert.match(serviceNodeProblem({ electron: true, node: shim, execPath: "/tmp/.mount_OpenBoX1y2z3/openbots-desktop", platform: "linux" }), /AppImage's mount/);
  });

  it("from an app install, the unit runs the node shim on the install's launcher, never the app's binary", () => {
    const layout = layoutFor();
    const node = path.join(layout.root, "node", "bin", "node");
    const { cli } = cliFor(layout, fakeManager(), { runtime: { electron: true, node, execPath: app } });
    const planned = cli.plan("systemd-user");
    const execStart = planned.text.split("\n").find((line) => line.startsWith("ExecStart="));
    assert.equal(execStart, `ExecStart=${node} ${appPaths(layout).launcher} run`);
    assert.doesNotMatch(planned.text, /openbots-desktop/);
    const plist = cliFor(layout, fakeManager(), { platform: "darwin", runtime: { electron: true, node, execPath: "/Applications/OpenBots.app/Contents/MacOS/OpenBots" } }).cli.plan("launchd").text;
    assert.match(plist, new RegExp(`<string>/usr/bin/caffeinate</string>\\s+<string>-i</string>\\s+<string>-s</string>\\s+<string>--</string>\\s+<string>${node}</string>`));
  });

  it("the switch never writes one that can't start: Off with the reason and no switch, and a PUT changes nothing", async () => {
    const layout = layoutFor();
    const manager = fakeManager();
    const node = path.join(layout.root, "node", "bin", "node");
    const service = createServiceSwitch({ root: layout.root, run: manager.run, home: path.join(layout.root, "home"), platform: "darwin", uid: 501, env: {}, user: "sam", runtime: { electron: true, node, execPath: "/Volumes/OpenBots/OpenBots.app/Contents/MacOS/OpenBots" } });
    const view = service.view();
    assert.deepEqual([view.on, view.available], [false, false]);
    assert.match(view.reason, /^OpenBots is running from its disk image/);
    const calls = manager.state.calls.length;
    const put = await service.set(true);
    assert.equal(put.on, false);
    assert.deepEqual(put.failure, { message: view.reason, command: null });
    assert.equal(manager.state.calls.length, calls, "no manager call");
    assert.equal(fs.existsSync(path.join(layout.root, "home", "Library", "LaunchAgents")), false, "no plist written");
    // Without the shim (a launcher on the app's binary that never wrote it): the same, and the CLI says why.
    const bare = cliFor(layout, fakeManager(), { runtime: { electron: true, node: app, execPath: app } }).cli;
    await assert.rejects(bare.install({ adopt: true }), /started before its command was set up/);
    assert.equal(fs.existsSync(path.join(layout.root, "home", ".config", "systemd")), false, "no unit written");
  });
});

// Claude Code and Codex installed, updated or moved while OpenBots runs: the Bots instances follow
// with no setup again (control/providerPickup.mjs), and never onto the owner's own homes.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { beginGate, botsSettingsId, finishGate, GATE_DIR, markSettings } from "../src/control/botsGate.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { codexProviderEnvironment } from "../src/control/codexBotsConfig.mjs";
import { cliSignature, createProviderPickup, instanceBusy, onlyAdds, PICKUP_EVERY_MS, pickupUpserts } from "../src/control/providerPickup.mjs";
import { STATE_FILE } from "../src/control/botsSettingsState.mjs";
import { writeOwnerProviderNames } from "../src/control/sandboxProviderEnv.mjs";
import { importKit } from "../src/kit.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { recordTools } from "../src/toolsCli.mjs";
import { scratchDir } from "./scratch.mjs";

const executable = (file, body = "#!/bin/sh\nexit 0\n") => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body, { mode: 0o755 });
};
const kits = { bots: await importKit("t3-adapter/botsInstance"), codex: await importKit("t3-adapter/codexBots") };

describe("provider pickup", () => {
  const root = fs.realpathSync(scratchDir("openbots-pickup-"));
  after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, "user");
  fs.mkdirSync(home, { recursive: true });
  const layout = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: path.join(root, "state"), OPEN_BOTS_DEDICATED_HOME: "0" } });
  const paths = controlPaths(layout, { home, env: {} });
  const settingsFile = paths.t3SettingsFile;
  const writeSettings = (providerInstances) => {
    fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
    fs.writeFileSync(settingsFile, JSON.stringify({ providerInstances }));
  };
  const installed = path.join(home, ".local", "bin");
  const env = { PATH: "/usr/bin:/bin" };

  /** A pickup whose ensures and T3 writes are recorded; `fail` makes the next sync throw. */
  const harness = (extra = {}) => {
    const calls = [];
    let fail = false;
    const pickup = createProviderPickup({
      paths,
      env,
      installDirs: [".local/bin"],
      everyMs: 0,
      ensureBots: () => void calls.push("ensureBots"),
      ensureCodex: () => void calls.push("ensureCodex"),
      sync: async (plan) => {
        calls.push({ sync: plan });
        if (fail) {
          fail = false;
          throw new Error("server restarting");
        }
      },
      ...extra,
    });
    return { pickup, calls, failNext: () => (fail = true), syncs: () => calls.filter((call) => typeof call === "object").map((call) => call.sync) };
  };

  it("looks at each Bot folder's own rules on every look once the Bots are registered, and goes on when that fails", async () => {
    const looks = [];
    let started = 0;
    const said = [];
    const folders = {
      start: async () => void (started += 1),
      stop: () => void looks.push("stop"),
      look: async ({ ensure, endChats }) => {
        looks.push([typeof ensure, typeof endChats]);
        throw new Error("no room");
      },
    };
    const pickup = createProviderPickup({ paths, env, installDirs: [".local/bin"], everyMs: 60_000, ensureBots: () => {}, ensureCodex: () => {}, sync: async () => {}, folders, log: (line) => said.push(line) });
    writeSettings({});
    await pickup.tick();
    assert.deepEqual(looks, [], "no Bots yet");
    writeSettings({ "claude-bots": { driver: "claudeAgent", enabled: true, config: {}, environment: [] } });
    assert.notEqual(await pickup.tick(), null, "the rest of the look went on");
    assert.deepEqual(looks, [["function", "function"]]);
    assert.ok(said.includes("Bot folders: no room"));
    pickup.start();
    assert.equal(started, 1);
    pickup.stop();
    assert.equal(looks.at(-1), "stop");
  });

  it("registers Bots (Codex) by itself once Codex is installed, after its config is ensured, on its own CODEX_HOME", async () => {
    writeSettings({});
    const { pickup, calls, syncs } = harness();
    assert.deepEqual(await pickup.tick(), { upserts: [], refresh: [] });
    assert.deepEqual(calls, [], "nothing installed: nothing written");
    executable(path.join(installed, "codex"));
    const { upserts } = await pickup.tick();
    assert.deepEqual(calls.slice(0, 2), ["ensureCodex", { sync: syncs()[0] }], "the hardened config.toml is written before T3 gets the instance");
    assert.equal(upserts.length, 1);
    const [codex] = upserts;
    assert.equal(codex.instanceId, "codex-bots");
    assert.equal(codex.instance.driver, "codex");
    assert.equal(codex.instance.enabled, true);
    assert.equal(codex.instance.config.homePath, paths.codexBotsDir);
    assert.notEqual(codex.instance.config.homePath, path.join(home, ".codex"));
    assert.equal(codex.instance.config.launchArgs, kits.codex.CODEX_LAUNCH_ARGS);
    const pathEntry = codex.instance.environment.find((entry) => entry.name === "PATH").value.split(":");
    assert.ok(pathEntry.includes(installed), "the dir Codex was installed in is on its PATH");
    assert.deepEqual(syncs()[0].refresh, ["codex-bots"]);
  });

  it("ensures the Codex Bots when the person signs in to their own Codex, or out, and not on a look between", async () => {
    writeSettings({});
    const { pickup, calls } = harness({ refusedCodexBwrap: () => null });
    writeSettings({ "codex-bots": (await pickup.tick()).upserts[0].instance });
    const ensures = async () => {
      calls.length = 0;
      await pickup.tick();
      return calls.filter((call) => call === "ensureCodex").length;
    };
    fs.mkdirSync(paths.codexBotsDir, { recursive: true });
    fs.writeFileSync(path.join(paths.codexBotsDir, "config.toml"), "");
    await pickup.tick();
    assert.equal(await ensures(), 0);
    const own = path.join(home, ".codex", "auth.json");
    fs.mkdirSync(path.dirname(own));
    fs.writeFileSync(own, "MADE-UP");
    assert.deepEqual([await ensures(), await ensures()], [1, 0]);
    fs.rmSync(own);
    assert.deepEqual([await ensures(), await ensures()], [1, 0]);
    fs.rmSync(paths.codexBotsDir, { recursive: true });
    writeSettings({});
  });

  it("writes nothing while T3 already holds the managed entry, and probes again when the CLI is updated in place", async () => {
    const { pickup, syncs } = harness();
    const first = await pickup.tick();
    writeSettings({ "codex-bots": first.upserts[0].instance });
    assert.deepEqual(await pickup.tick(), { upserts: [], refresh: [] });
    executable(path.join(installed, "codex"), "#!/bin/sh\necho 0.170.0\n");
    assert.deepEqual(await pickup.tick(), { upserts: [], refresh: ["codex-bots"] }, "an update in the same dir needs no new entry, only a probe");
    assert.equal(syncs().at(-1).upserts.length, 0);
  });

  it("moves claude-bots' PATH to a Claude Code installed later, keeps it off when the owner turned it off, and keeps the owner's own variables", async () => {
    fs.rmSync(path.join(installed, "codex"));
    writeSettings({ "claude-bots": { driver: "claudeAgent", enabled: false, environment: [{ name: "PATH", value: "/usr/bin" }, { name: "MY_OWN", value: "1" }], config: { homePath: paths.claudeBotsDir } } });
    const { pickup, calls } = harness();
    executable(path.join(installed, "claude"));
    const { upserts } = await pickup.tick();
    assert.equal(calls[0], "ensureBots", "the Bots' settings (their write denies on the new dir) come first");
    const bots = upserts.find((upsert) => upsert.instanceId === "claude-bots");
    assert.equal(bots.created, false);
    assert.equal(bots.instance.enabled, false);
    assert.equal(bots.instance.config.homePath, paths.claudeBotsDir);
    assert.deepEqual(bots.instance.environment.find((entry) => entry.name === "MY_OWN"), { name: "MY_OWN", value: "1" });
    assert.ok(bots.instance.environment.find((entry) => entry.name === "PATH").value.split(":").includes(installed));
    // The owner's own Claude Code login, never a login of the Bots' own.
    assert.deepEqual(bots.instance.environment.find((entry) => entry.name === "CLAUDE_SECURESTORAGE_CONFIG_DIR"), {
      name: "CLAUDE_SECURESTORAGE_CONFIG_DIR",
      value: process.platform === "darwin" ? "" : path.join(home, ".claude"),
    });
  });

  it("puts launch args that aren't OpenBots' own right at once: a Bots instance without its gate or its pins", async () => {
    executable(path.join(installed, "claude"));
    executable(path.join(installed, "codex"));
    writeSettings({});
    const { pickup } = harness();
    const made = Object.fromEntries((await pickup.tick()).upserts.map((upsert) => [upsert.instanceId, upsert.instance]));
    writeSettings(made);
    assert.deepEqual((await pickup.tick()).upserts, [], "control: as OpenBots registered them");
    for (const [id, args] of [["claude-bots", kits.bots.botsLaunchArgs(paths.claudeBotsDir)], ["codex-bots", kits.codex.CODEX_LAUNCH_ARGS]]) {
      for (const launchArgs of [undefined, "", "--settings /tmp/mine.json"]) {
        writeSettings({ ...made, [id]: { ...made[id], config: { ...made[id].config, launchArgs } } });
        const { upserts } = await pickup.tick();
        assert.deepEqual(upserts.map((upsert) => [upsert.instanceId, upsert.instance.config.launchArgs]), [[id, args]], `${id}: ${launchArgs}`);
      }
    }
    fs.rmSync(path.join(installed, "codex"));
  });

  it("writes registered Bots' settings again when they are gone, once a look; a file that is there but changed is left to its owner", async () => {
    const dir = fs.mkdtempSync(path.join(root, "lost-"));
    const own = { ...paths, controlDir: path.join(dir, "control"), claudeBotsDir: path.join(dir, "claude-bots"), codexBotsDir: path.join(dir, "codex-bots") };
    const file = path.join(own.claudeBotsDir, "settings.json");
    const toml = path.join(own.codexBotsDir, "config.toml");
    const held = { permissions: { deny: ["Read(//x)"], disableBypassPermissionsMode: "disable" }, sandbox: { enabled: true, failIfUnavailable: true, allowUnsandboxedCommands: false } };
    const calls = [];
    const write = () => {
      for (const each of [own.controlDir, own.claudeBotsDir]) fs.mkdirSync(each, { recursive: true, mode: 0o700 });
      beginGate(own, fs.existsSync(file) ? held : null);
      fs.writeFileSync(file, JSON.stringify(held));
      fs.writeFileSync(path.join(own.controlDir, STATE_FILE), JSON.stringify({ managed: { deny: ["Read(//x)"], failIfUnavailable: true } }), { mode: 0o600 });
      finishGate(own);
    };
    const writeToml = () => {
      fs.mkdirSync(own.codexBotsDir, { recursive: true });
      fs.writeFileSync(toml, "# ours\n");
    };
    write();
    writeToml();
    writeSettings({ "claude-bots": { driver: "claudeAgent", enabled: true, config: {} }, "codex-bots": { driver: "codex", enabled: true, config: {} } });
    // No CLI is found on this one's PATH, so only the loss itself can be why it writes.
    const pickup = createProviderPickup({ paths: own, env: { PATH: path.join(dir, "nothing") }, installDirs: [], everyMs: 0, ensureBots: () => (calls.push("bots"), write()), ensureCodex: () => (calls.push("codex"), writeToml()), sync: async () => {} });
    await pickup.tick();
    assert.deepEqual(calls, [], "control: both there");
    for (const [lose, wrote] of [[() => fs.rmSync(file), "bots"], [() => fs.rmSync(own.claudeBotsDir, { recursive: true }), "bots"], [() => fs.rmSync(path.join(own.controlDir, "bots-gate"), { recursive: true }), "bots"], [() => fs.rmSync(toml), "codex"], [() => fs.rmSync(own.codexBotsDir, { recursive: true }), "codex"]]) {
      lose();
      await pickup.tick();
      await pickup.tick();
      assert.deepEqual(calls.splice(0), [wrote]);
    }
    const mine = JSON.stringify({ ...held, permissions: { ...held.permissions, deny: ["Read(//y)"] } });
    fs.writeFileSync(file, mine);
    await pickup.tick();
    assert.deepEqual([calls, fs.readFileSync(file, "utf8")], [[], mine], "a changed file: not written over");
  });

  it("puts sandbox tools recorded while OpenBots runs first on the Bots' PATH by itself, with no restart", async () => {
    fs.rmSync(path.join(installed, "codex"), { force: true });
    executable(path.join(installed, "claude"));
    writeSettings({});
    const { pickup } = harness();
    const before = (await pickup.tick()).upserts.find((upsert) => upsert.instanceId === "claude-bots");
    writeSettings({ "claude-bots": before.instance });
    const toolsBin = path.join(paths.toolsDir, "bin");
    assert.ok(!before.instance.environment.find((entry) => entry.name === "PATH").value.split(":").includes(toolsBin));
    assert.deepEqual(await pickup.tick(), { upserts: [], refresh: [] }, "nothing changed: nothing written");
    // `openbots tools install` (or `tools record`) while the launcher runs.
    const built = path.join(root, "built-tools");
    executable(path.join(built, "bwrap"));
    executable(path.join(built, "socat"));
    recordTools(paths.toolsDir, { bwrap: path.join(built, "bwrap"), socat: path.join(built, "socat") });
    const { upserts, refresh } = await pickup.tick();
    const bots = upserts.find((upsert) => upsert.instanceId === "claude-bots");
    assert.ok(bots, "the next look updates claude-bots");
    assert.equal(bots.instance.environment.find((entry) => entry.name === "PATH").value.split(":")[0], toolsBin, "the recorded tools come first");
    assert.ok(refresh.includes("claude-bots"));
    assert.equal(PICKUP_EVERY_MS, 30_000, "`tools install` says a running OpenBots takes them up within 30 seconds (toolsCli.mjs)");
    for (const dir of [toolsBin, paths.toolsDir]) fs.chmodSync(dir, 0o755);
    fs.rmSync(paths.toolsDir, { recursive: true, force: true });
  });

  it("shuts the Bots' shell before anything else when the bwrap Claude Code would run is refused, and opens it only once the server has the new PATH", async () => {
    executable(path.join(installed, "claude"));
    writeSettings({});
    let refused = null;
    let failing = false;
    let command = null;
    // What an ensure records of the settings it wrote (botsSettings.mjs), standing in for it here.
    const record = (managed) => {
      fs.mkdirSync(paths.controlDir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(path.join(paths.controlDir, STATE_FILE), JSON.stringify({ managed: { deny: ["Read(//x)"], failIfUnavailable: true, gateMark: command, ...managed } }), { mode: 0o600 });
    };
    /** Settings that hold, as an ensure leaves them, with the gate open for them (botsGate.mjs). */
    const writeHeldSettings = () => {
      const held = { permissions: { deny: ["Read(//x)"], disableBypassPermissionsMode: "disable" }, sandbox: { enabled: true, failIfUnavailable: true, allowUnsandboxedCommands: false } };
      const marked = markSettings(paths, held);
      fs.mkdirSync(paths.claudeBotsDir, { recursive: true, mode: 0o700 });
      const file = path.join(paths.claudeBotsDir, "settings.json");
      beginGate(paths, fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null, marked.command);
      fs.writeFileSync(file, JSON.stringify(marked.settings));
      command = marked.command;
      finishGate(paths);
    };
    const calls = [];
    const pickup = createProviderPickup({
      paths,
      env,
      installDirs: [".local/bin"],
      everyMs: 0,
      platform: "linux",
      refusedBwrap: () => refused,
      ensureBots: () => {
        calls.push("ensureBots");
        writeHeldSettings();
        record({ shellDenied: refused !== null });
      },
      ensureCodex: () => {},
      sync: async (plan) => {
        calls.push("sync");
        if (failing) throw new Error("server restarting");
        for (const { instanceId, instance } of plan.upserts) if (instanceId === "claude-bots") writeSettings({ "claude-bots": instance });
      },
    });
    await pickup.tick();
    const drop = () => writeSettings({ "claude-bots": { ...JSON.parse(fs.readFileSync(settingsFile, "utf8")).providerInstances["claude-bots"], environment: [{ name: "PATH", value: "/old" }] } });
    calls.length = 0;
    await pickup.tick();
    assert.deepEqual(calls, [], "nothing changed: nothing written");
    refused = { file: "/usr/bin/bwrap", version: "bubblewrap 0.9.0", recorded: false };
    drop();
    await pickup.tick();
    assert.deepEqual(calls, ["ensureBots", "sync"], "denied first");
    calls.length = 0;
    refused = null;
    drop();
    failing = true;
    assert.equal(await pickup.tick(), null);
    assert.deepEqual(calls, ["sync"], "the server still has the old PATH: not opened");
    calls.length = 0;
    failing = false;
    await pickup.tick();
    assert.deepEqual(calls, ["sync", "ensureBots"], "opened after it");
    calls.length = 0;
    await pickup.tick();
    assert.deepEqual(calls, [], "once");
    // Another ensure (a new Bot's) between two looks wrote what was true for a moment: put right at the next.
    record({ shellDenied: true });
    await pickup.tick();
    assert.deepEqual(calls, ["ensureBots"], "given back");
    calls.length = 0;
    refused = { file: "/usr/bin/bwrap", version: null, recorded: false };
    await pickup.tick();
    record({ shellDenied: false });
    calls.length = 0;
    await pickup.tick();
    assert.deepEqual(calls, ["ensureBots"], "shut again");
    calls.length = 0;
    record({ lockdown: true });
    await pickup.tick();
    assert.deepEqual(calls, [], "every Bot locked down: nothing runs anyway");
  });

  it("tries again after a failed sync, and a dev launcher registers the Bots instances off", async () => {
    writeSettings({});
    const { pickup, failNext, syncs } = harness();
    failNext();
    assert.equal(await pickup.tick(), null);
    const again = await pickup.tick();
    assert.ok(again.upserts.some((upsert) => upsert.instanceId === "claude-bots" && upsert.created));
    assert.equal(syncs().length, 2);
    const off = pickupUpserts({
      instances: {},
      found: { claude: true, codex: true },
      managed: { claude: [], codex: [] },
      homes: { claude: paths.claudeBotsDir, codex: paths.codexBotsDir },
      enabled: { claude: false, codex: false },
      kits,
    });
    assert.deepEqual(off.map((upsert) => [upsert.instanceId, upsert.instance.enabled]), [["claude-bots", false], ["codex-bots", false]]);
  });

  it("leaves T3 alone while its settings can't be read", async () => {
    fs.writeFileSync(settingsFile, "{ half-written");
    const { pickup, calls } = harness();
    assert.equal(await pickup.tick(), null);
    assert.deepEqual(calls, []);
  });

  it("read-denies the owner's login file the Bots sign in with, wherever the owner's CLAUDE_CONFIG_DIR is", () => {
    const custom = controlPaths(layout, { home, env: { CLAUDE_CONFIG_DIR: path.join(root, "owner-claude") } });
    assert.ok(custom.credentialFiles.includes(path.join(root, "owner-claude", ".credentials.json")));
    assert.ok(custom.credentialFiles.includes(path.join(home, ".claude", ".credentials.json")));
    assert.ok(custom.credentialFiles.includes(path.join(paths.claudeBotsDir, ".credentials.json")));
  });

  it("finds a CLI on PATH before the installers' dirs, and says nothing for one that isn't there", () => {
    const onPath = path.join(root, "path-bin");
    executable(path.join(onPath, "claude"));
    assert.match(cliSignature("claude", { pathValue: onPath, home, installDirs: [".local/bin"] }), new RegExp(`^${path.join(onPath, "claude")}\0`));
    assert.equal(cliSignature("nothing-like-it", { pathValue: onPath, home, installDirs: [".local/bin"] }), null);
  });
});

describe("provider pickup while a Bot replies (a rewrite of an instance ends its turns under way)", () => {
  const root = fs.realpathSync(scratchDir("openbots-pickup-hold-"));
  after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, "user");
  fs.mkdirSync(home, { recursive: true });
  const layout = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: path.join(root, "state"), OPEN_BOTS_DEDICATED_HOME: "0" } });
  const paths = controlPaths(layout, { home, env: {} });
  const writeSettings = (providerInstances) => {
    fs.mkdirSync(path.dirname(paths.t3SettingsFile), { recursive: true });
    fs.writeFileSync(paths.t3SettingsFile, JSON.stringify({ providerInstances }));
  };
  executable(path.join(home, ".local", "bin", "claude"));
  // The owner's Claude Code settings: their provider variables join the Bots' instance at each look.
  const ownerSettings = path.join(root, "owner-claude-settings.json");
  const owner = (vars) => fs.writeFileSync(ownerSettings, JSON.stringify({ env: vars }));
  const env = { PATH: "/usr/bin:/bin", OPEN_BOTS_CLAUDE_SETTINGS: ownerSettings };
  const harness = (state) => {
    const syncs = [];
    const pickup = createProviderPickup({ paths, env: state.env ?? env, installDirs: [".local/bin"], everyMs: state.everyMs ?? 0, ensureBots: () => {}, ensureCodex: () => {}, sync: async (plan) => void syncs.push(plan), busy: (instanceId) => (instanceId === "claude-bots" ? state.busy : (state.codexBusy ?? false)), now: () => state.clock, holdMaxMs: state.holdMaxMs ?? 10_000, idLookMs: state.idLookMs, refusedCodexBwrap: () => null, platform: state.platform ?? "linux" });
    return { pickup, syncs, bots: () => syncs.flatMap((plan) => plan.upserts).filter((upsert) => upsert.instanceId === "claude-bots") };
  };
  const valueOf = (upsert, name) => upsert.instance.environment.find((entry) => entry.name === name)?.value;
  /** A registered claude-bots as the pickup itself wrote it, so the next look has nothing to do. */
  /** What the server keeps of an instance: a sensitive entry's value lives in its own store, empty here. */
  const asServerKeeps = (instance) => ({ ...instance, environment: instance.environment.map((entry) => (entry.sensitive === true ? { ...entry, value: "" } : entry)) });
  const settled = async (state) => {
    writeSettings({});
    const { pickup, bots } = harness({ ...state, busy: false });
    await pickup.tick();
    writeSettings({ "claude-bots": asServerKeeps(bots().at(-1).instance) });
  };

  it("holds an update that only adds while a reply runs, then writes the newest one once, when it is quiet", async () => {
    owner({});
    const state = { busy: false, clock: 0 };
    await settled(state);
    const { pickup, bots } = harness(state);
    assert.deepEqual(await pickup.tick(), { upserts: [], refresh: [] }, "nothing to write");
    owner({ AWS_REGION: "eu-west-1" });
    state.busy = true;
    assert.deepEqual((await pickup.tick()).held, ["claude-bots"]);
    assert.equal(bots().length, 0, "nothing written while the reply runs");
    owner({ AWS_REGION: "eu-west-1", AWS_PROFILE: "work" });
    state.clock = 5_000;
    await pickup.tick();
    assert.equal(bots().length, 0);
    state.busy = false;
    await pickup.tick();
    assert.equal(bots().length, 1, "written once the reply is done");
    assert.equal(valueOf(bots()[0], "AWS_REGION"), "eu-west-1");
    assert.equal(valueOf(bots()[0], "AWS_PROFILE"), "work", "the newest wanted environment, not the first held one");
    writeSettings({ "claude-bots": bots()[0].instance });
    await pickup.tick();
    assert.equal(bots().length, 1, "and only once");
  });

  it("writes it anyway once a reply has held it for the bound (a stuck reply holds nothing for ever)", async () => {
    owner({});
    const state = { busy: false, clock: 0 };
    await settled(state);
    const { pickup, bots } = harness(state);
    owner({ AWS_REGION: "eu-west-1" });
    state.busy = true;
    await pickup.tick();
    state.clock = 9_999;
    await pickup.tick();
    assert.equal(bots().length, 0, "inside the bound");
    state.clock = 10_000;
    await pickup.tick();
    assert.equal(bots().length, 1, "at the bound, though the reply still runs");
  });

  it("writes an update that takes something away at once, even while a reply runs (new turns never keep an old value)", async () => {
    owner({ AWS_REGION: "eu-west-1", AWS_PROFILE: "work" });
    const state = { busy: false, clock: 0 };
    await settled(state);
    const { pickup, bots } = harness(state);
    state.busy = true;
    owner({ AWS_REGION: "eu-west-1" });
    await pickup.tick();
    assert.equal(bots().length, 1, "a variable removed");
    assert.equal(valueOf(bots()[0], "AWS_PROFILE"), undefined);
    writeSettings({ "claude-bots": bots()[0].instance });
    owner({ AWS_REGION: "us-east-1" });
    await pickup.tick();
    assert.equal(bots().length, 2, "a value changed");
    assert.equal(valueOf(bots()[1], "AWS_REGION"), "us-east-1");
  });

  it("writes at once a variable the launcher adds itself, even one with a provider's name (a guard is never held)", async () => {
    owner({});
    const state = { busy: false, clock: 0, env: { ...env } };
    await settled(state);
    const { pickup, bots } = harness(state);
    state.busy = true;
    // $OPEN_BOTS_PROVIDER_ENV: variables the launcher sets for every Bot (not the owner's settings).
    state.env.OPEN_BOTS_PROVIDER_ENV = "CLAUDE_CODE_USE_BEDROCK=0";
    await pickup.tick();
    assert.equal(bots().length, 1, "written while the reply runs");
    assert.equal(valueOf(bots()[0], "CLAUDE_CODE_USE_BEDROCK"), "0");
  });

  it("writes at once a PATH with a folder put in front (another claude could run), while a reply runs", async () => {
    owner({});
    const state = { busy: false, clock: 0 };
    await settled(state);
    const { pickup, bots } = harness(state);
    state.busy = true;
    const built = path.join(root, "built-tools");
    executable(path.join(built, "bwrap"));
    executable(path.join(built, "socat"));
    recordTools(paths.toolsDir, { bwrap: path.join(built, "bwrap"), socat: path.join(built, "socat") });
    try {
      await pickup.tick();
      assert.equal(bots().length, 1, "written while the reply runs");
      assert.equal(valueOf(bots()[0], "PATH").split(":")[0], path.join(paths.toolsDir, "bin"), "the folder in front");
    } finally {
      for (const dir of [path.join(paths.toolsDir, "bin"), paths.toolsDir]) if (fs.existsSync(dir)) fs.chmodSync(dir, 0o755);
      fs.rmSync(paths.toolsDir, { recursive: true, force: true });
    }
  });

  it("on a Mac, holds the owner's new credential while a reply runs and writes it once (its value kept apart by the server)", async () => {
    owner({});
    const state = { busy: false, clock: 0, platform: "darwin" };
    await settled(state);
    const { pickup, bots } = harness(state);
    state.busy = true;
    owner({ ANTHROPIC_API_KEY: "sk-ant-test-one" });
    // Codex appears in the same look: a sync runs (codex-bots registered) while claude-bots' update waits.
    const codex = path.join(home, ".local", "bin", "codex");
    executable(codex);
    const look = await pickup.tick();
    fs.rmSync(codex);
    assert.deepEqual(look.held, ["claude-bots"]);
    assert.deepEqual(look.upserts.map((upsert) => upsert.instanceId), ["codex-bots"]);
    state.busy = false;
    await pickup.tick();
    assert.equal(bots().length, 1);
    const key = bots()[0].instance.environment.find((entry) => entry.name === "ANTHROPIC_API_KEY");
    assert.deepEqual([key?.value, key?.sensitive], ["sk-ant-test-one", true]);
    writeSettings({ "claude-bots": asServerKeeps(bots()[0].instance) });
    await pickup.tick();
    assert.equal(bots().length, 1, "the server's empty entry reads as the value written: nothing more");
    owner({ ANTHROPIC_API_KEY: "sk-ant-test-two" });
    state.busy = true;
    await pickup.tick();
    assert.equal(bots().length, 2, "a rotated credential is written at once, reply or not");
  });

  it("waits(): answers what a look would hold, writing nothing; never for a removal, a quiet instance or an unknown one, nor with no look to come", async () => {
    owner({});
    const state = { busy: false, clock: 0 };
    await settled(state);
    const { pickup, syncs } = harness(state);
    state.busy = true;
    owner({ AWS_REGION: "eu-west-1" });
    assert.equal(await pickup.waits("claude-bots"), false, "no look comes (not started): nobody else would write it");
    const looking = harness({ ...state, everyMs: 3_600_000 });
    looking.pickup.start();
    try {
      assert.equal(await looking.pickup.waits("claude-bots"), true, "only adds, while a reply runs");
      assert.equal(await looking.pickup.waits("codex-bots"), false, "nothing of that instance's to write");
      owner({});
      assert.equal(await looking.pickup.waits("claude-bots"), false, "nothing to write");
      writeOwnerProviderNames(paths.controlDir, ["AWS_REGION"]);
      const now = JSON.parse(fs.readFileSync(paths.t3SettingsFile, "utf8")).providerInstances["claude-bots"];
      writeSettings({ "claude-bots": { ...now, environment: [...now.environment, { name: "AWS_REGION", value: "eu-west-1" }] } });
      assert.equal(await looking.pickup.waits("claude-bots"), false, "a removal is written at once");
      fs.writeFileSync(paths.t3SettingsFile, "{");
      assert.equal(await looking.pickup.waits("claude-bots"), false, "the server's settings can't be read");
    } finally {
      looking.pickup.stop();
      writeOwnerProviderNames(paths.controlDir, []);
    }
    assert.deepEqual([...syncs, ...looking.syncs], [], "asking wrote nothing");
    for (const busy of [false, null]) {
      const other = harness({ ...state, busy, everyMs: 3_600_000 });
      await settled(state);
      owner({ AWS_REGION: "eu-west-1" });
      other.pickup.start();
      assert.equal(await other.pickup.waits("claude-bots"), false, `busy: ${busy}`);
      other.pickup.stop();
      owner({});
    }
  });

  it("waits() for codex-bots too: Codex moved to a folder its PATH gains at the end (node in a system folder)", async () => {
    owner({});
    const codex = path.join(home, ".local", "bin", "codex");
    // Read from the launcher's own environment (sandbox.mjs defaultNodeBin): a node of the system's adds no folder of its own.
    const nodeWas = process.env.OPEN_BOTS_NODE;
    process.env.OPEN_BOTS_NODE = "/usr/bin/node";
    const wanted = () => kits.codex.codexBotsProviderInstanceConfig(paths.codexBotsDir, codexProviderEnvironment(paths, { env, installDirs: [".local/bin"] }), true);
    writeSettings({ "codex-bots": wanted() });
    executable(codex);
    const { pickup } = harness({ busy: false, codexBusy: true, clock: 0, everyMs: 3_600_000 });
    pickup.start();
    try {
      assert.equal(await pickup.waits("codex-bots"), true);
      writeSettings({ "codex-bots": wanted() });
      assert.equal(await pickup.waits("codex-bots"), false, "written: nothing waits");
    } finally {
      pickup.stop();
      fs.rmSync(codex);
      if (nodeWas === undefined) delete process.env.OPEN_BOTS_NODE;
      else process.env.OPEN_BOTS_NODE = nodeWas;
    }
  });

  it("waits() says no, and why in the log, when it can't tell; unreadable settings are no failure", async () => {
    owner({});
    const state = { busy: false, clock: 0 };
    await settled(state);
    owner({ AWS_REGION: "eu-west-1" });
    const said = [];
    const pickup = createProviderPickup({ paths, env, installDirs: [".local/bin"], everyMs: 3_600_000, ensureBots: () => {}, ensureCodex: () => {}, sync: async () => {}, log: (line) => said.push(line), busy: () => { throw new Error("the view broke"); } });
    pickup.start();
    try {
      assert.equal(await pickup.waits("claude-bots"), false);
      assert.deepEqual(said, ["providers: the view broke"]);
      fs.writeFileSync(paths.t3SettingsFile, "{");
      assert.equal(await pickup.waits("claude-bots"), false);
      assert.equal(said.length, 1);
    } finally {
      pickup.stop();
    }
  });

  it("stopped before its first look, it never looks", async () => {
    owner({});
    writeSettings({});
    const { pickup, syncs } = harness({ busy: false, clock: 0, everyMs: 20 });
    pickup.start();
    pickup.stop();
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual(syncs, []);
  });

  it("a registration is never held, even one that carries no variable at all", async () => {
    owner({});
    writeSettings({});
    const syncs = [];
    const bare = { ...kits, bots: { ...kits.bots, botsInstanceEnvironment: () => [] } };
    const pickup = createProviderPickup({ paths, env, kits: bare, installDirs: [".local/bin"], everyMs: 0, ensureBots: () => {}, ensureCodex: () => {}, sync: async (plan) => void syncs.push(plan), busy: () => true });
    await pickup.tick();
    assert.deepEqual(syncs.flatMap((plan) => plan.upserts.map((upsert) => upsert.instanceId)), ["claude-bots"]);
  });

  it("never holds the first registration, nor an update while the launcher can't see the server", async () => {
    owner({});
    writeSettings({});
    const state = { busy: true, clock: 0 };
    const first = harness(state);
    await first.pickup.tick();
    assert.equal(first.bots().length, 1, "registered at start, whatever is said to run");
    writeSettings({ "claude-bots": first.bots()[0].instance });
    owner({ AWS_REGION: "eu-west-1" });
    state.busy = null;
    const unknown = harness(state);
    await unknown.pickup.tick();
    assert.equal(unknown.bots().length, 1, "unknown is not busy");
  });

  it("never registers over an instance set up while its look waited (setup registered it during the Bots' ensure), nor while the settings can't be read again", async () => {
    owner({});
    writeSettings({});
    // What setup writes through the server while the look's ensure waits on the settings lock.
    const setupWrote = { ...kits.bots.botsProviderInstanceConfig(paths.claudeBotsDir, [], true), environment: [{ name: "PATH", value: "/usr/bin:/bin" }] };
    let during = () => writeSettings({ "claude-bots": setupWrote });
    const syncs = [];
    const pickup = createProviderPickup({ paths, env, installDirs: [".local/bin"], everyMs: 0, ensureBots: async () => during(), ensureCodex: () => {}, sync: async (plan) => void syncs.push(plan), busy: () => true, now: () => 0, holdMaxMs: 10_000 });
    await pickup.tick();
    assert.deepEqual(syncs.flatMap((plan) => plan.upserts).filter((upsert) => upsert.created), [], "registered nothing over setup's");
    // The next look reads setup's instance and plans an update from it (held: a reply runs).
    during = () => {};
    const next = await pickup.tick();
    assert.ok(next.held?.includes("claude-bots") || next.upserts.some((upsert) => upsert.instanceId === "claude-bots" && !upsert.created), JSON.stringify(next));
    // Settings that turn unreadable during the ensure: no registration this look, one on the next.
    writeSettings({});
    const later = [];
    let half = () => fs.writeFileSync(paths.t3SettingsFile, "{ half-written");
    const again = createProviderPickup({ paths, env, installDirs: [".local/bin"], everyMs: 0, ensureBots: async () => half(), ensureCodex: () => {}, sync: async (plan) => void later.push(plan), busy: () => false, now: () => 0 });
    await again.tick();
    assert.deepEqual(later.flatMap((plan) => plan.upserts).filter((upsert) => upsert.instanceId === "claude-bots"), [], "nothing written while it can't be read");
    half = () => {};
    writeSettings({});
    await again.tick();
    assert.equal(later.flatMap((plan) => plan.upserts).filter((upsert) => upsert.instanceId === "claude-bots" && upsert.created).length, 1, "registered once it reads as missing again");
  });

  it("holds a new id of the Bots' settings while a reply runs, writes it once it is quiet, and after a minute whatever runs", async () => {
    owner({});
    const newId = () => (beginGate(paths, null, null), botsSettingsId(paths));
    const idOf = (upsert) => valueOf(upsert, "OPEN_BOTS_SETTINGS_ID");
    try {
      newId();
      const state = { busy: false, clock: 0, holdMaxMs: 600_000 };
      await settled(state);
      const { pickup, bots } = harness(state);
      state.busy = true;
      const id = newId();
      assert.deepEqual((await pickup.tick()).held, ["claude-bots"]);
      state.busy = false;
      await pickup.tick();
      assert.deepEqual(bots().map(idOf), [id], "once, when the reply is over");
      writeSettings({ "claude-bots": bots()[0].instance });

      state.busy = true;
      state.clock = 100_000;
      newId();
      await pickup.tick();
      state.clock = 130_000;
      const newest = newId(); // another one meanwhile starts no new minute
      await pickup.tick();
      state.clock = 159_999;
      await pickup.tick();
      assert.equal(bots().length, 1, "inside the minute");
      state.clock = 160_000;
      await pickup.tick();
      assert.deepEqual(bots().map(idOf), [id, newest], "at the minute, though the reply still runs");
      writeSettings({ "claude-bots": bots()[1].instance });

      // What may never wait takes the id with it.
      owner({ AWS_REGION: "eu-west-1" });
      writeOwnerProviderNames(paths.controlDir, ["AWS_PROFILE"]);
      const now = bots()[1].instance;
      writeSettings({ "claude-bots": { ...now, environment: [...now.environment, { name: "AWS_PROFILE", value: "work" }] } });
      newId();
      await pickup.tick();
      assert.equal(bots().length, 3, "a variable of the owner's removed");
      writeSettings({ "claude-bots": { ...bots()[2].instance, config: { ...bots()[2].instance.config, launchArgs: "" } } });
      newId();
      await pickup.tick();
      assert.equal(bots().length, 4, "an instance without the gate: nothing stops its sessions");
      writeSettings({ "claude-bots": { ...bots()[3].instance, environment: bots()[3].instance.environment.filter((entry) => entry.name !== "OPEN_BOTS_SETTINGS_ID") } });
      await pickup.tick();
      assert.equal(bots().length, 5, "nor one that never had an id");
    } finally {
      fs.rmSync(path.join(paths.controlDir, GATE_DIR), { recursive: true, force: true });
      writeOwnerProviderNames(paths.controlDir, []);
      owner({});
    }
  });

  it("looks again by itself while a new id is held, long before its next look", async () => {
    owner({});
    try {
      beginGate(paths, null, null);
      const state = { busy: false, clock: 0, everyMs: 3_600_000, idLookMs: 20 };
      await settled({ ...state, everyMs: 0 });
      const { pickup, bots } = harness(state);
      pickup.start();
      try {
        state.busy = true;
        beginGate(paths, null, null);
        await pickup.tick();
        assert.equal(await pickup.waits("claude-bots"), true, "Set up leaves it to the looks");
        state.busy = false;
        for (let waited = 0; waited < 4_000 && bots().length === 0; waited += 20) await new Promise((resolve) => setTimeout(resolve, 20));
        assert.equal(bots().length, 1);
      } finally {
        pickup.stop();
      }
    } finally {
      fs.rmSync(path.join(paths.controlDir, GATE_DIR), { recursive: true, force: true });
    }
  });

  it("onlyAdds: kept entries and PATH folders gained only; instanceBusy: a turn or background work on that instance", () => {
    const owners = new Set(["AWS_REGION"]);
    assert.equal(onlyAdds([{ name: "A", value: "1" }], [{ name: "A", value: "1" }, { name: "AWS_REGION", value: "eu-west-1" }], owners), true, "the owner's provider variable");
    assert.equal(onlyAdds([{ name: "A", value: "1" }], [{ name: "A", value: "1" }, { name: "AWS_REGION", value: "eu-west-1" }]), false, "a provider name the owner's settings don't carry");
    assert.equal(onlyAdds([], [{ name: "BASH_ENV", value: "/dev/null" }], new Set(["BASH_ENV"])), false, "not a provider variable");
    assert.equal(onlyAdds([{ name: "PATH", value: "/a:/b" }], [{ name: "PATH", value: "/a:/b:/new" }]), true, "a folder appended");
    assert.equal(onlyAdds([{ name: "PATH", value: "/a:/b" }], [{ name: "PATH", value: "/new:/a:/b" }]), false, "a folder in front");
    assert.equal(onlyAdds([{ name: "PATH", value: "/a:/b" }], [{ name: "PATH", value: "/a:/new:/b" }]), false, "a folder in between");
    assert.equal(onlyAdds([{ name: "PATH", value: "/a:/b" }], [{ name: "PATH", value: "/b:/a" }]), false, "the same folders reordered");
    assert.equal(onlyAdds([{ name: "PATH", value: "/a:/b" }], [{ name: "PATH", value: "/a:/bc" }]), false, "a folder renamed (not an append)");
    assert.equal(onlyAdds([{ name: "PATH", value: "/a:/b" }], [{ name: "PATH", value: "/a" }]), false, "a folder taken off");
    assert.equal(onlyAdds([{ name: "A", value: "1" }], [{ name: "A", value: "2" }]), false, "a changed value");
    assert.equal(onlyAdds([{ name: "A", value: "1" }], []), false, "a removed variable");
    const view = (threads) => ({ threads: new Map(threads.map((thread, index) => [String(index), thread])) });
    assert.equal(instanceBusy(null, "claude-bots"), null);
    assert.equal(instanceBusy(view([{ providerInstanceId: "codex-bots", activeRunId: "run-1" }]), "claude-bots"), false);
    assert.equal(instanceBusy(view([{ providerInstanceId: "claude-bots", activeRunId: null, backgroundTasks: 0 }]), "claude-bots"), false);
    assert.equal(instanceBusy(view([{ providerInstanceId: "claude-bots", activeRunId: "run-1" }]), "claude-bots"), true);
    assert.equal(instanceBusy(view([{ providerInstanceId: "claude-bots", activeRunId: null, backgroundTasks: 1 }]), "claude-bots"), true);
  });
});

describe("provider sync (the supervisor's)", () => {
  const root = fs.realpathSync(scratchDir("openbots-pickup-sync-"));
  after(() => fs.rmSync(root, { recursive: true, force: true }));

  it("runs the server's CLI for its session off the launcher's thread: mint, then revoke, each awaited", async () => {
    // Each run of the server's CLI held the launcher's thread about 0.9 s (spawnSync).
    // The stand-in waits for a mark this process writes from a timer: a run that holds the thread
    // never sees it, gives up after 5 s and fails, so the sync rejects.
    const t3Home = path.join(root, "t3home");
    fs.mkdirSync(t3Home, { recursive: true });
    const mark = path.join(root, "mark");
    const calls = path.join(root, "calls");
    const command = path.join(root, "t3");
    executable(
      command,
      `#!/bin/sh
echo "$1 $2 $3" >> '${calls}'
i=0
while [ ! -f '${mark}' ]; do i=$((i+1)); [ $i -gt 500 ] && { echo "no mark: the launcher's thread was held" >&2; exit 1; }; sleep 0.01; done
rm -f '${mark}'
[ "$3" = issue ] && echo '{"token":"tok","sessionId":"sess-1","expiresAt":"2099-01-01T00:00:00.000Z"}'
exit 0
`,
    );
    const { createProviderSync } = await import("../src/control/providerPickup.mjs");
    const sync = createProviderSync({ url: "http://127.0.0.1:1", t3: { command, env: { PATH: process.env.PATH }, t3Home }, guard: { check: () => ({ ok: true }) } });
    const timer = setInterval(() => {
      if (!fs.existsSync(mark)) fs.writeFileSync(mark, "");
    }, 20);
    try {
      await sync({ upserts: [], refresh: [] });
    } finally {
      clearInterval(timer);
    }
    assert.deepEqual(fs.readFileSync(calls, "utf8").trim().split("\n"), ["auth session issue", "auth session revoke"]);
  });

  it("hands its session to the launcher's revoker, which tries until it is revoked", async () => {
    const command = path.join(root, "t3-mints");
    executable(command, `#!/bin/sh\necho '{"token":"tok","sessionId":"sess","expiresAt":"2099-01-01T00:00:00.000Z"}'\n`);
    const { createProviderSync } = await import("../src/control/providerPickup.mjs");
    const revoked = [];
    const sync = createProviderSync({ url: "http://127.0.0.1:1", t3: { command, env: { PATH: process.env.PATH }, t3Home: root }, guard: { check: () => ({ ok: true }) }, revoker: { add: async (id) => revoked.push(id) } });
    await sync({ upserts: [], refresh: [] });
    assert.deepEqual(revoked, ["sess"]);
  });

  it("refuses before any run of the CLI when this install's server does not hold the port", async () => {
    const { createProviderSync } = await import("../src/control/providerPickup.mjs");
    const sync = createProviderSync({ url: "http://127.0.0.1:1", t3: { command: path.join(root, "absent"), env: {}, t3Home: root }, guard: { check: () => ({ ok: false, reason: "another server" }) } });
    await assert.rejects(sync({ upserts: [], refresh: [] }), /not now: another server/);
  });

  it("a failed mint is the same error as before (the CLI's last words)", async () => {
    const command = path.join(root, "t3-fails");
    executable(command, "#!/bin/sh\necho 'Error: the database is locked' >&2\nexit 3\n");
    const { createProviderSync } = await import("../src/control/providerPickup.mjs");
    const sync = createProviderSync({ url: "http://127.0.0.1:1", t3: { command, env: { PATH: process.env.PATH }, t3Home: root }, guard: { check: () => ({ ok: true }) } });
    await assert.rejects(sync({ upserts: [], refresh: [] }), /the server's `auth session issue` failed: Error: the database is locked/);
  });
});

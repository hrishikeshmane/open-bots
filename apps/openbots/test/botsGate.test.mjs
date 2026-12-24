// The Bots' gate (control/botsGate.mjs): no turn and no tool call of a Claude Bot goes on while the Bots'
// settings are missing, can't be read, or don't hold what the launcher wrote. The hook's command runs
// here as Claude Code runs it (`sh -c`, the call on stdin): 0 is "go on", anything it must stop is 2, or
// a block for a prompt. The launcher is never asked, so every case here is one with it down.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { botsLaunchArgs, botsSettingsId, botsSettingsState, finishGate, GATE_FAILED, GATE_DIR, prepareGate } from "../src/control/botsGate.mjs";
import { ensureBotsSettings } from "../src/control/botsSettings.mjs";
import { botsProviderInfo } from "../src/control/botsProviderInfo.mjs";
import { CODEX_LAUNCH_ARGS } from "../src/control/codexBotsConfig.mjs";
import { inFolder } from "../src/control/botsGateRules.cjs";
import { STATE_FILE as RECORD_FILE } from "../src/control/botsSettingsState.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { launcherT3Settings } from "../src/t3Settings.mjs";

const ENV = { PATH: "/usr/bin:/bin" };
const roots = [];
after(() => roots.forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

/** A host with one Bot, set up: its settings, and the gate as the ensure left it. */
function host({ name = "openbots-gate-", setUp = true } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), name)));
  roots.push(root);
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "dev") } });
  const paths = controlPaths(layout, { home: path.join(root, "home"), env: {} });
  fs.mkdirSync(path.join(layout.projectsDir, "alpha"), { recursive: true });
  fs.writeFileSync(path.join(layout.projectsDir, "alpha", "bot.json"), "{}\n");
  const h = { root, paths, settings: path.join(paths.claudeBotsDir, "settings.json"), gate: (file = "") => path.join(paths.controlDir, GATE_DIR, file), record: path.join(paths.controlDir, RECORD_FILE) };
  h.ensure = (options = {}) => ensureBotsSettings(paths, { env: ENV, ...options });
  h.command = () => JSON.parse(fs.readFileSync(h.gate("gate.json"), "utf8")).hooks.PreToolUse[0].hooks[0].command;
  h.edit = (change) => {
    const value = JSON.parse(fs.readFileSync(h.settings, "utf8"));
    change(value);
    fs.writeFileSync(h.settings, JSON.stringify(value));
  };
  if (setUp) h.ensure();
  return h;
}
/** The command as Claude Code runs it: whether the call goes on, and what is said. */
async function run(command, event = "PreToolUse", env = ENV) {
  const child = spawn("/bin/sh", ["-c", command], { env, timeout: 20_000 });
  let [stdout, stderr] = ["", ""];
  child.stdout.on("data", (chunk) => (stdout += chunk));
  child.stderr.on("data", (chunk) => (stderr += chunk));
  child.stdin.on("error", () => {});
  child.stdin.end(JSON.stringify({ hook_event_name: event, tool_name: "Bash", tool_input: {} }));
  const status = await new Promise((resolve) => child.on("close", resolve));
  const block = stdout.trim() === "" ? null : JSON.parse(stdout);
  // A script that couldn't run leaves Node's own lines before ours: the chat takes the words from the mark (gateStop.ts).
  const at = stderr.lastIndexOf("Your Bots' safety settings");
  return { goesOn: status === 0 && block?.decision !== "block", status, said: block?.reason ?? stderr.slice(Math.max(at, 0)).trim() };
}
const stops = async (command, pattern, note) => {
  const [tool, prompt] = await Promise.all([run(command), run(command, "UserPromptSubmit")]);
  assert.deepEqual([tool.goesOn, tool.status], [false, 2], `${note}: a tool call`);
  assert.match(tool.said, pattern, note);
  assert.equal(prompt.goesOn, false, `${note}: a prompt`);
  assert.match(prompt.said, pattern, note);
};
const GONE = /^Your Bots' safety settings were missing, so this didn't start\./;
const BROKEN = /^Your Bots' safety settings can't be used as they are, so this didn't start\./;

describe("the Bots' gate", { concurrency: 6 }, () => {
  it("lets every prompt and tool call go on while the settings are the launcher's, whatever a person added to them", async () => {
    const h = host();
    const { hooks } = JSON.parse(fs.readFileSync(h.gate("gate.json"), "utf8"));
    assert.deepEqual([Object.keys(hooks), hooks.PreToolUse[0].matcher], [["UserPromptSubmit", "PreToolUse"], "*"]);
    assert.ok((await run(h.command())).goesOn);
    assert.ok((await run(h.command(), "UserPromptSubmit")).goesOn);
    h.edit((s) => {
      s.permissions.deny.push("Read(//mine/**)");
      s.permissions.ask = [...(s.permissions.ask ?? []), "Bash"];
      s.statusLine = { type: "command", command: "date" };
      s.hooks.PreToolUse.unshift({ matcher: "Bash", hooks: [{ type: "command", command: "true" }] });
    });
    assert.ok((await run(h.command())).goesOn, "a person's own entries stay theirs");
    assert.equal(botsSettingsState(h.paths), "ok");
  });

  for (const [name, spoil, pattern, state] of [
    ["the folder deleted", (h) => fs.rmSync(h.paths.claudeBotsDir, { recursive: true }), GONE, "missing"],
    ["settings.json deleted", (h) => fs.rmSync(h.settings), GONE, "missing"],
    ["settings.json cut", (h) => fs.truncateSync(h.settings, 200), BROKEN, "broken"],
    ["settings.json empty", (h) => fs.writeFileSync(h.settings, ""), BROKEN, "broken"],
    ["settings.json a folder", (h) => (fs.rmSync(h.settings), fs.mkdirSync(h.settings)), BROKEN, "broken"],
    ["settings.json a FIFO nobody writes", (h) => (fs.rmSync(h.settings), execFileSync("mkfifo", [h.settings])), BROKEN, "broken"],
    ["one of our denies gone", (h) => h.edit((s) => s.permissions.deny.shift()), BROKEN, "broken"],
    ["every deny gone", (h) => h.edit((s) => (s.permissions.deny = [])), BROKEN, "broken"],
    ["the sandbox off", (h) => h.edit((s) => (s.sandbox.enabled = false)), BROKEN, "broken"],
    ["the sandbox no longer required", (h) => h.edit((s) => (s.sandbox.failIfUnavailable = false)), BROKEN, "broken"],
    ["commands let out of the sandbox", (h) => h.edit((s) => (s.sandbox.allowUnsandboxedCommands = true)), BROKEN, "broken"],
    ["bypass allowed", (h) => h.edit((s) => delete s.permissions.disableBypassPermissionsMode), BROKEN, "broken"],
    ["the guard's hook gone", (h) => h.edit((s) => delete s.hooks), BROKEN, "broken"],
    ["every hook turned off", (h) => h.edit((s) => (s.disableAllHooks = true)), BROKEN, "broken"],
  ]) {
    it(`${name}: stopped, and OpenBots knows it`, async () => {
      const h = host();
      const command = h.command();
      spoil(h);
      await stops(command, pattern, name);
      assert.equal(botsSettingsState(h.paths), state);
      assert.equal(botsProviderInfo(h.paths, { env: ENV }).settingsPresent, false);
    });
  }

  it("can't be read (its permissions): stopped", { skip: process.getuid?.() === 0 && "root reads anything" }, async () => {
    const h = host();
    fs.chmodSync(h.settings, 0);
    await stops(h.command(), BROKEN, "mode 0");
  });

  for (const [name, spoil] of [
    ["the hook script gone", (h) => fs.rmSync(h.gate("hook.cjs"))],
    ["its rules gone", (h) => fs.rmSync(h.gate("rules.cjs"))],
    ["the hook script broken", (h) => fs.writeFileSync(h.gate("hook.cjs"), "throw new Error('x')")],
    ["the hook killed", (h) => fs.writeFileSync(h.gate("hook.cjs"), "process.kill(process.pid, 'SIGKILL')")],
    ["its state gone", (h) => fs.rmSync(h.gate("state.json"))],
    ["its state cut", (h) => fs.truncateSync(h.gate("state.json"), 40)],
    ["its state a FIFO", (h) => (fs.rmSync(h.gate("state.json")), execFileSync("mkfifo", [h.gate("state.json")]))],
    ["the whole gate gone", (h) => fs.rmSync(h.gate(), { recursive: true })],
    ["the launcher's record of its rules gone", (h) => fs.rmSync(h.record)],
    ["that record cut", (h) => fs.truncateSync(h.record, 40)],
    ["that record without a rule", (h) => fs.writeFileSync(h.record, JSON.stringify({ managed: { deny: [] } }))],
  ]) {
    it(`${name}: stopped, in words, and the next look puts it right`, async () => {
      const h = host();
      const command = h.command();
      spoil(h);
      await stops(command, /^Your Bots' safety settings (couldn't be checked|can't be used)/, name);
      assert.equal(botsSettingsState(h.paths), "moved");
      h.ensure();
      assert.equal(botsSettingsState(h.paths), "ok");
      assert.ok((await run(h.command())).goesOn);
    });
  }

  it("a check that never gets its input stops by itself, long before Claude Code would let the call go on", async () => {
    const h = host();
    const child = spawn("/bin/sh", ["-c", h.command()], { stdio: ["pipe", "ignore", "pipe"], env: ENV });
    const started = Date.now();
    const code = await new Promise((resolve) => child.on("exit", resolve));
    child.stdin.destroy();
    assert.equal(code, 2);
    assert.ok(Date.now() - started < 15_000, `${Date.now() - started} ms`);
  });

  it("the launcher's Node gone (an update): the Bots' own node runs it, and none at all stops", async () => {
    const h = host();
    const command = h.command().replace(/^n='[^']*'/, "n='/gone/node'");
    assert.ok((await run(command, "PreToolUse", { PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin` })).goesOn);
    const none = path.join(h.root, "no-node");
    fs.mkdirSync(none);
    const without = await run(command, "PreToolUse", { PATH: none });
    assert.deepEqual([without.goesOn, without.status, without.said.endsWith(GATE_FAILED)], [false, 2, true]);
  });

  it("holds with quotes, spaces and a $ in the paths", async () => {
    const h = host({ name: "it's a $HOME \"q\" " });
    assert.ok((await run(h.command())).goesOn);
    fs.rmSync(h.settings);
    await stops(h.command(), GONE, "odd paths");
  });
});

describe("settings written again after they were gone", { concurrency: 4 }, () => {
  for (const [name, lose] of [
    ["the folder", (h) => fs.rmSync(h.paths.claudeBotsDir, { recursive: true })],
    ["the file", (h) => fs.rmSync(h.settings)],
    ["a rule of ours", (h) => h.edit((s) => s.permissions.deny.pop())],
  ]) {
    it(`${name}: sessions from before stay stopped, new ones go on, and the instance's variable changed with it`, async () => {
      const h = host();
      const before = h.command();
      const id = botsSettingsId(h.paths);
      assert.equal(botsProviderInfo(h.paths, { env: ENV }).providerEnvironment.find((entry) => entry.name === "OPEN_BOTS_SETTINGS_ID")?.value, id);
      lose(h);
      h.ensure();
      await stops(before, GONE, "a session from before");
      assert.ok((await run(h.command())).goesOn, "a new session");
      assert.notEqual(botsSettingsId(h.paths), id);
      assert.equal(botsProviderInfo(h.paths, { env: ENV }).providerEnvironment.find((entry) => entry.name === "OPEN_BOTS_SETTINGS_ID")?.value, botsSettingsId(h.paths));
    });
  }

  it("put back by hand, folder and all: a session from before stays stopped", async () => {
    const h = host();
    const kept = fs.readFileSync(h.settings, "utf8");
    fs.rmSync(h.paths.claudeBotsDir, { recursive: true });
    fs.mkdirSync(h.paths.claudeBotsDir, { mode: 0o700 });
    fs.writeFileSync(h.settings, kept);
    await stops(h.command(), GONE, "another folder");
    assert.equal(botsSettingsState(h.paths), "moved");
  });

  it("knows the folder again where the system can't say when it was made (Node gives its last change)", () => {
    const at = (ino, birthtimeNs, ctimeNs) => () => ({ ino, birthtimeNs, ctimeNs });
    assert.equal(inFolder("7:100", "/x/settings.json", at(7n, 100n, 900n)), true);
    assert.equal(inFolder("7:100", "/x/settings.json", at(7n, 500n, 900n)), false, "made again on the same inode");
    assert.equal(inFolder("7:100", "/x/settings.json", at(8n, 100n, 900n)), false);
    assert.equal(inFolder("7:100", "/x/settings.json", at(7n, 900n, 900n)), true, "a write moved it: still the same folder");
    for (const none of [null, undefined, 7]) assert.equal(inFolder(none, "/x/settings.json", at(7n, 100n, 900n)), false);
    assert.equal(inFolder("7:100", "/x/settings.json", () => { throw new Error("gone"); }), false);
  });

  it("an ordinary write changes nothing for a session: a new Bot, a rule given, a rule taken back", async () => {
    const h = host();
    const before = h.command();
    const files = () => fs.readdirSync(h.gate()).map((name) => [name, fs.statSync(h.gate(name)).ino]);
    const was = files();
    h.ensure();
    assert.deepEqual(files(), was, "nothing written over while nothing changed");
    fs.mkdirSync(path.join(h.paths.projectsDir, "beta"));
    fs.writeFileSync(path.join(h.paths.projectsDir, "beta", "bot.json"), "{}\n");
    h.ensure({ askRules: ["mcp__connectors__gmail_send"] });
    h.ensure({ askRules: [] });
    assert.ok((await run(before)).goesOn);
    assert.equal(h.command(), before);
  });

  it("a call checked in the middle of a write waits for it instead of stopping", async () => {
    const h = host();
    // Between an ensure's two writes: the settings no longer hold a deny its record from before still names.
    h.edit((s) => s.permissions.deny.pop());
    const child = spawn("/bin/sh", ["-c", h.command()], { stdio: ["pipe", "ignore", "ignore"], env: ENV });
    child.stdin.end("{}");
    const ended = new Promise((resolve) => child.on("exit", resolve));
    await new Promise((resolve) => setTimeout(resolve, 400));
    const record = JSON.parse(fs.readFileSync(h.record, "utf8"));
    fs.writeFileSync(h.record, JSON.stringify({ ...record, managed: { ...record.managed, deny: record.managed.deny.slice(0, -1) } }));
    assert.equal(await ended, 0);
  });

  it("an older OpenBots put back is held to the rules it wrote itself: its Bots run, and one of them gone stops", async () => {
    const h = host();
    const command = h.command();
    // As its ensure leaves both files: other rules and another hook path, the gate as this version left it.
    const older = (list) => list.slice(3).concat("Read(//older/**)");
    const record = JSON.parse(fs.readFileSync(h.record, "utf8"));
    const hook = structuredClone(record.managed.t3GuardHook);
    hook.hooks[0].command = hook.hooks[0].command.replaceAll("t3GuardHook.mjs", "older/t3GuardHook.mjs");
    fs.writeFileSync(h.record, JSON.stringify({ ...record, managed: { ...record.managed, deny: older(record.managed.deny), t3GuardHook: hook } }));
    h.edit((s) => {
      s.permissions.deny = older(s.permissions.deny);
      s.hooks.PreToolUse = [hook];
    });
    assert.ok((await run(command)).goesOn);
    h.edit((s) => s.permissions.deny.pop());
    await stops(command, BROKEN, "one of the older one's own rules");
  });

  it("the lock-down and the last resort are settings that hold: the Bots still answer", async () => {
    const h = host();
    h.ensure({ maxSettingsBytes: 8 * 1024 });
    assert.ok((await run(h.command())).goesOn);
    assert.equal(botsSettingsState(h.paths), "ok");
  });
});

describe("an install from before the gate", () => {
  it("gets it at its next start, before the server: launch args, id and files, and the start's own write leaves the id", async () => {
    const h = host();
    fs.rmSync(h.gate(), { recursive: true });
    prepareGate(h.paths);
    const id = botsSettingsId(h.paths);
    assert.ok((await run(h.command())).goesOn, "the settings its older OpenBots wrote");
    h.ensure();
    assert.equal(botsSettingsId(h.paths), id, "a first message meanwhile is not stopped");
    const old = { providerInstances: { "claude-bots": { driver: "claudeAgent", config: { homePath: h.paths.claudeBotsDir } }, "codex-bots": { driver: "codex", config: { homePath: h.paths.codexBotsDir, launchArgs: "--strict-config" } } } };
    const next = launcherT3Settings(old, { launchArgs: { claude: botsLaunchArgs(h.paths), codex: CODEX_LAUNCH_ARGS } }).providerInstances;
    assert.equal(next["claude-bots"].config.launchArgs, botsLaunchArgs(h.paths));
    assert.equal(next["codex-bots"].config.launchArgs, CODEX_LAUNCH_ARGS);
    assert.match(CODEX_LAUNCH_ARGS, /default_permissions="openbots"/);
  });

  it("not set up yet: nothing is made", async () => {
    const h = host({ setUp: false });
    prepareGate(h.paths);
    finishGate(h.paths);
    assert.equal(fs.existsSync(h.gate()), false);
    assert.equal(fs.existsSync(h.paths.claudeBotsDir), false);
  });

  it("the launch args are the ones the web app's Set up writes, odd folder names included", async () => {
    const kit = await import("../../../packages/t3-adapter/src/botsInstance.ts");
    for (const root of ["/s", "/home/a b/.openbots", '/it\'s "q" $x `y` \\z']) assert.equal(botsLaunchArgs({ controlDir: `${root}/control` }), kit.botsLaunchArgs(`${root}/claude-bots`), root);
  });

  it("the chat knows the hook's words", async () => {
    const { GATE_STOP_MARK, gateStopWords } = await import("../../../packages/t3-adapter/src/gateStop.ts");
    const h = host();
    fs.rmSync(h.settings);
    const { said } = await run(h.command(), "UserPromptSubmit");
    assert.ok(said.startsWith(GATE_STOP_MARK));
    assert.ok(GATE_FAILED.startsWith(GATE_STOP_MARK));
    assert.equal(gateStopWords(`UserPromptSubmit operation blocked by hook:\n${said}\n\n\nOriginal prompt: hello`), said);
    const kit = await import("../../../packages/bot-kit/src/chat/providerErrors.ts");
    const { GATE_STOP_CODE } = await import("../../../packages/t3-adapter/src/gateStop.ts");
    assert.equal(kit.GATE_STOP_CODE, GATE_STOP_CODE);
    assert.equal(gateStopWords(`UserPromptSubmit operation blocked by hook:\n[${h.command()}]: ${GATE_FAILED}\n\n\nOriginal prompt: hello`), GATE_FAILED);
  });
});

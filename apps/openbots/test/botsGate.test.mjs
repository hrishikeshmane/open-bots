// The Bots' gate (control/botsGate.mjs): no turn and no tool call of a Claude Bot goes on while the Bots'
// settings are missing, can't be read, or don't hold what the launcher wrote. The hook's command runs
// here as Claude Code runs it (`sh -c`, the call on stdin): 0 is "go on", anything it must stop is 2, or
// a block for a prompt; beside it the settings' own hook, which a session runs only while it holds them.
// The launcher is never asked, so every case here is one with it down.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { botsLaunchArgs, botsSettingsId, botsSettingsState, botsSettingsTouched, finishGate, GATE_DIR, GATE_FAILED, GATE_NO_NODE, prepareGate, runningNode, WAS_MAX } from "../src/control/botsGate.mjs";
import { writeInstalled } from "../src/control/connectors.mjs";
import { ensureBotsSettings } from "../src/control/botsSettings.mjs";
import { botsProviderInfo } from "../src/control/botsProviderInfo.mjs";
import { CODEX_LAUNCH_ARGS } from "../src/control/codexBotsConfig.mjs";
import { epoch, folderIdentity, inFolder, QUIET_MS, takeMark, tellsBirth, ticks } from "../src/control/botsGateRules.cjs";
import { STATE_FILE as RECORD_FILE, UNSANDBOXED_CONNECTORS_CONFIRM } from "../src/control/botsSettingsState.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { BOTS_SETTINGS_LOCK } from "../src/control/botsSettingsState.mjs";
import { createProviderPickup } from "../src/control/providerPickup.mjs";
import { tryAcquireLock } from "../src/lock.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { launcherT3Settings } from "../src/t3Settings.mjs";

const ENV = { PATH: "/usr/bin:/bin" };
const roots = [];
const hosts = [];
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
  hosts.push(h);
  /** The mark's hook of the settings as they are; once they are gone, the last there were. */
  h.mark = () => {
    try {
      if (fs.statSync(h.settings).isFile()) h.last = JSON.parse(fs.readFileSync(h.settings, "utf8")).hooks.UserPromptSubmit.at(-1).hooks[0].command;
    } catch {
      // the one a session still holds
    }
    return h.last;
  };
  h.state = (change) => {
    const value = JSON.parse(fs.readFileSync(h.gate("state.json"), "utf8"));
    if (change === undefined) return value;
    change(value);
    fs.writeFileSync(h.gate("state.json"), JSON.stringify(value));
  };
  h.write = (name) => h.ensure({ askRules: [`mcp__connectors__${name}`] });
  if (setUp) (h.ensure(), h.mark());
  return h;
}
const quoted = (word) => `'${word.replaceAll("'", "'\\''")}'`;
/** One call's input, as Claude Code gives it to each of the call's hooks. */
const callInput = (event = "PreToolUse", more = {}) => JSON.stringify({ session_id: "s-1", hook_event_name: event, ...(event === "PreToolUse" ? { tool_name: "Bash", tool_input: {}, tool_use_id: crypto.randomUUID() } : { prompt_id: crypto.randomUUID(), prompt: "hello" }), ...more });
const hook = (command, input, env) => {
  const child = spawn("/bin/sh", ["-c", command], { env, timeout: 30_000 });
  let [stdout, stderr] = ["", ""];
  child.stdout.on("data", (chunk) => (stdout += chunk));
  child.stderr.on("data", (chunk) => (stderr += chunk));
  child.stdin.on("error", () => {});
  child.stdin.end(input);
  return new Promise((resolve) => child.on("close", (status) => resolve({ status, stdout, stderr })));
};
/**
 * The gate's command as Claude Code runs it: whether the call goes on, and what is said. `held`: whether
 * the session holds the settings, so their own hook runs beside it; `late`: ms it starts after the gate.
 */
async function run(command, event = "PreToolUse", env = ENV, { held = true, late = 0, input = callInput(event), mark: markOf = null } = {}) {
  const h = hosts.find((each) => command.includes(quoted(each.gate("hook.cjs"))));
  const mark = held ? new Promise((resolve) => setTimeout(resolve, late)).then(() => hook(markOf ?? h.mark(), input, env)) : null;
  const { status, stdout, stderr } = await hook(command, input, env);
  if (mark !== null) assert.deepEqual(await mark.then(({ status: code, stdout: out }) => [code, out]), [0, ""], "the mark's hook never stops a call itself");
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
const OLD = /^Your Bots' safety settings were changed or moved while this chat was open, so this didn't start\. The chat takes them up again by itself/;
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
    assert.ok(Date.now() - started < 20_000, `${Date.now() - started} ms`);
  });

  it("the launcher's Node gone (an update): the Bots' own node runs it, and none at all stops", async () => {
    const h = host();
    const command = h.command().replace(/^n='[^']*'/, "n='/gone/node'");
    assert.ok((await run(command, "PreToolUse", { PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin` })).goesOn);
    const none = path.join(h.root, "no-node");
    fs.mkdirSync(none);
    const without = await run(command, "PreToolUse", { PATH: none });
    assert.deepEqual([without.goesOn, without.status, without.said.endsWith(GATE_NO_NODE)], [false, 2, true]);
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
    const ended = run(h.command());
    await new Promise((resolve) => setTimeout(resolve, 400));
    const record = JSON.parse(fs.readFileSync(h.record, "utf8"));
    fs.writeFileSync(h.record, JSON.stringify({ ...record, managed: { ...record.managed, deny: record.managed.deny.slice(0, -1) } }));
    assert.ok((await ended).goesOn);
  });

  it("an older OpenBots put back is held to the rules it wrote itself: its Bots run, and one of them gone stops", async () => {
    const h = host();
    const command = h.command();
    // As its ensure leaves both files: other rules and another hook path, the gate as this version left it.
    const older = (list) => list.slice(3).concat("Read(//older/**)");
    const record = JSON.parse(fs.readFileSync(h.record, "utf8"));
    const guard = structuredClone(record.managed.t3GuardHook);
    guard.hooks[0].command = guard.hooks[0].command.replaceAll("t3GuardHook.mjs", "older/t3GuardHook.mjs");
    fs.writeFileSync(h.record, JSON.stringify({ ...record, managed: { ...record.managed, deny: older(record.managed.deny), t3GuardHook: guard, gateMark: undefined } }));
    h.edit((s) => {
      s.permissions.deny = older(s.permissions.deny);
      s.hooks = { PreToolUse: [guard] };
    });
    assert.ok((await run(command, "PreToolUse", ENV, { held: false })).goesOn, "its settings leave no marks: none is asked for");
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

// One after another: they hold this process, and a hook of another test would wait for it.
describe("which folder the settings are in", () => {
  // On the disk this repo is on and the temp dir's, both ways of knowing a folder.
  for (const [disk, base] of [["the temp dir", os.tmpdir()], ["the repo's disk", path.resolve(import.meta.dirname, "../node_modules")]]) {
    for (const [how, born] of [["by when it was made", undefined], ["without such a time", () => false]]) {
      it(`a folder deleted and put back at once is never taken for the old one: ${disk}, ${how}`, () => {
        fs.mkdirSync(base, { recursive: true });
        const root = fs.mkdtempSync(path.join(base, "openbots-gate-again-"));
        roots.push(root);
        const [dir, kept] = [path.join(root, "claude-bots"), path.join(root, "kept")];
        const file = path.join(dir, "settings.json");
        const ways = {
          write: () => (fs.mkdirSync(dir), fs.writeFileSync(file, "{}")),
          "cp -r": () => execFileSync("cp", ["-r", kept, dir]),
          "cp -a": () => execFileSync("cp", ["-a", kept, dir]),
          tar: () => (fs.mkdirSync(dir), execFileSync("sh", ["-c", 'tar -C "$1" -cf - . | tar -C "$2" -xpf -', "sh", kept, dir])),
        };
        for (const [way, putBack] of Object.entries(ways)) {
          let [taken, sameInode] = [0, 0];
          const rounds = way === "write" ? 200 : 40;
          for (let round = 0; round < rounds; round += 1) {
            fs.rmSync(dir, { recursive: true, force: true });
            fs.rmSync(kept, { recursive: true, force: true });
            fs.mkdirSync(dir);
            fs.writeFileSync(file, "{}");
            const was = folderIdentity(file, { born });
            assert.equal(inFolder(was, file), true, "the folder it was taken from");
            execFileSync("cp", ["-a", dir, kept]);
            const { ino } = fs.statSync(dir);
            fs.rmSync(dir, { recursive: true });
            putBack();
            if (fs.statSync(dir).ino === ino) sameInode += 1;
            if (inFolder(was, file)) taken += 1;
          }
          assert.equal(taken, 0, `${way}: ${taken} of ${rounds} (the same inode ${sameInode} times)`);
        }
      });
    }
  }

  it("knows a folder through every ordinary change to it, and through a rename away and back", () => {
    for (const born of [undefined, () => false]) {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-gate-same-"));
      roots.push(root);
      const dir = path.join(root, "claude-bots");
      const file = path.join(dir, "settings.json");
      fs.mkdirSync(dir);
      const was = folderIdentity(file, { born });
      for (let write = 0; write < 100; write += 1) {
        fs.writeFileSync(path.join(dir, `f${write}`), "x");
        if (write % 3 === 0) fs.rmSync(path.join(dir, `f${write}`));
        fs.chmodSync(dir, write % 2 ? 0o700 : 0o755);
        assert.equal(inFolder(was, file), true);
      }
      fs.renameSync(dir, `${dir}.away`);
      assert.equal(inFolder(was, file), false);
      fs.renameSync(`${dir}.away`, dir);
      assert.equal(inFolder(was, file), true, "the same folder: what a session holds after that, its mark says");
    }
  });

  it("whether a disk keeps the time a folder was made is tried once, on a change that moves the other time, never guessed from two equal ones", () => {
    // A stand-in folder: `made` as Node says it after `changes` changes.
    const disk = (made) => {
      let changes = 0;
      return { stat: () => ({ mode: 0o700n, ctimeNs: BigInt(100 + changes), birthtimeNs: BigInt(made(changes)) }), touch: () => void (changes += 1) };
    };
    assert.equal(tellsBirth("/x", disk(() => 100)), true, "made and filled in one tick, and told apart by the first change");
    assert.equal(tellsBirth("/x", disk(() => 40)), true);
    assert.equal(tellsBirth("/x", disk((changes) => 100 + changes)), false, "the last change in its place");
    assert.equal(tellsBirth("/x", disk((changes) => 50 + changes)), false, "a time of its own that moves with each change");
    assert.equal(tellsBirth("/x", disk(() => 0)), false, "0 in its place");
    assert.equal(tellsBirth("/x", { ...disk(() => 40), touch: () => { throw new Error("EPERM"); } }), false);
    for (const none of [null, undefined, 7, "", "7", "7:100"]) assert.equal(inFolder(none, "/x/settings.json", () => ({ ino: 7n, birthtimeNs: 900n, ctimeNs: 900n })), false);
    assert.equal(inFolder("7:100", "/x/settings.json", () => { throw new Error("gone"); }), false);
    assert.equal(inFolder("7:100", "/x/settings.json", () => ({ ino: 7n, birthtimeNs: 100n })), true);
    assert.equal(inFolder("7:100", "/x/settings.json", () => ({ ino: 8n, birthtimeNs: 100n })), false, "another folder made in the same tick");
  });

  it("never writes through a link someone left under its file's name", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-gate-link-"));
    roots.push(root);
    const dir = path.join(root, "claude-bots");
    const file = path.join(dir, "settings.json");
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(root, "theirs"), "theirs");
    fs.symlinkSync(path.join(root, "theirs"), path.join(dir, ".openbots-folder"));
    assert.equal(inFolder(folderIdentity(file, { born: () => false }), file), true);
    assert.equal(fs.readFileSync(path.join(root, "theirs"), "utf8"), "theirs");
  });
});

describe("a call's mark", { concurrency: 6 }, () => {
  const marks = (h) => fs.readdirSync(h.gate("marks"));

  it("a session that let the settings go is stopped with every file right, and the next look ends it", async () => {
    await Promise.all([["the folder renamed away and back", (h) => [h.paths.claudeBotsDir, `${h.paths.claudeBotsDir}.away`]], ["the file moved away and back", (h) => [h.settings, `${h.settings}.away`]]].map(async ([name, away]) => {
      const h = host();
      const [from, to] = away(h);
      fs.renameSync(from, to);
      fs.renameSync(to, from);
      assert.equal(botsSettingsState(h.paths), "ok", "nothing to see from outside");
      assert.ok((await run(h.command())).goesOn, "a session that held on to them");
      const [tool, prompt] = await Promise.all([run(h.command(), "PreToolUse", ENV, { held: false }), run(h.command(), "UserPromptSubmit", ENV, { held: false })]);
      assert.deepEqual([tool.goesOn, prompt.goesOn], [false, false], name);
      for (const { said } of [tool, prompt]) assert.match(said, OLD);
      assert.equal(botsSettingsState(h.paths), "moved");
      const id = botsSettingsId(h.paths);
      h.ensure();
      assert.notEqual(botsSettingsId(h.paths), id, "a new id ends it");
      assert.equal(botsSettingsState(h.paths), "ok");
      assert.ok((await run(h.command())).goesOn, "the session after it");
    }));
  });

  it("one late by 6, 10 or 20 seconds is waited for, and the call goes on", async () => {
    await Promise.all([6_000, 10_000, 20_000].map(async (late) => {
      const h = host();
      assert.ok((await run(h.command(), "PreToolUse", ENV, { late })).goesOn, `${late} ms`);
      assert.equal(botsSettingsState(h.paths), "ok");
    }));
  });

  it("left long before the gate's own start (that one was late), it still counts for its call, once, and only by its own settings", async () => {
    const h = host();
    /** The settings' hook now, the gate's `ms` later. */
    const lateGate = async (input, ms) => {
      await hook(h.mark(), input, ENV);
      const at = (Date.now() - ms) / 1000;
      for (const name of marks(h)) fs.utimesSync(h.gate(`marks/${name}`), at, at);
    };
    const input = callInput();
    await lateGate(input, 40_000);
    assert.ok((await run(h.command(), "PreToolUse", ENV, { held: false, input })).goesOn);
    assert.deepEqual(marks(h), [], "used up");
    assert.equal((await run(h.command(), "PreToolUse", ENV, { held: false, input })).goesOn, false, "not twice");
    // A prompt that doesn't say which one it is: the same words again may be another one.
    const words = JSON.stringify({ session_id: "s-1", hook_event_name: "UserPromptSubmit", prompt: "yes" });
    await lateGate(words, 40_000);
    assert.equal((await run(h.command(), "UserPromptSubmit", ENV, { held: false, input: words })).goesOn, false);
    const other = host();
    const old = callInput();
    await hook(other.mark(), old, ENV);
    other.write("a");
    other.state((s) => (s.was = s.was.map((each) => ({ ...each, at: each.at - QUIET_MS }))));
    assert.equal((await run(other.command(), "PreToolUse", ENV, { held: false, input: old })).goesOn, false, "left under settings replaced since");
  });

  it("is one call's alone: not another chat's, not another call's, not an older one, not twice", () => {
    const h = host();
    const dir = h.gate("marks");
    const input = Buffer.from(callInput());
    const leave = (name, bytes, at = Date.now()) => {
      fs.writeFileSync(path.join(dir, name), bytes);
      fs.utimesSync(path.join(dir, name), at / 1000, at / 1000);
    };
    const call = JSON.parse(input);
    for (const other of [{ ...call, session_id: "s-2" }, { ...call, tool_use_id: crypto.randomUUID() }, { ...call, tool_input: { command: "id" } }]) leave(crypto.randomUUID(), JSON.stringify(other));
    leave("cut", input.subarray(0, 20));
    assert.equal(takeMark(dir, input, Date.now()), null);
    leave("old", input, Date.now() - 15_000);
    assert.equal(takeMark(dir, input, Date.now()), null, "left long before this check");
    leave("7-0123456789abcdef", input);
    assert.equal(takeMark(dir, input, Date.now()), "0123456789abcdef", "the version in its name");
    assert.equal(takeMark(dir, input, Date.now()), null, "used");
    leave("8", input);
    assert.equal(takeMark(dir, input, Date.now()), "", "one that names none");
  });

  it("twenty calls side by side each find their own, and none is left", async () => {
    const h = host();
    const all = await Promise.all(Array.from({ length: 20 }, () => run(h.command())));
    assert.deepEqual(all.filter((each) => !each.goesOn), []);
    assert.deepEqual(marks(h), []);
  });

  it("marks nobody took go: at the next call after a minute, and at a start", async () => {
    const h = host();
    const old = h.gate("marks/left");
    fs.writeFileSync(old, "x");
    fs.utimesSync(old, Date.now() / 1000 - 120, Date.now() / 1000 - 120);
    assert.ok((await run(h.command())).goesOn);
    assert.deepEqual(marks(h), []);
    fs.writeFileSync(old, "x");
    prepareGate(h.paths);
    assert.deepEqual(marks(h), []);
  });

  it("a stop for another reason takes its mark away too", async () => {
    const h = host();
    h.edit((s) => s.permissions.deny.pop());
    await stops(h.command(), BROKEN, "a deny gone");
    assert.deepEqual(marks(h), []);
  });

  it("no room for a mark is a stop that says so, and no reason to end a session", { skip: process.getuid?.() === 0 && "root writes anywhere" }, async () => {
    const h = host();
    const id = botsSettingsId(h.paths);
    fs.chmodSync(h.gate("marks"), 0o500);
    try {
      const [tool, prompt] = await Promise.all([run(h.command()), run(h.command(), "UserPromptSubmit")]);
      for (const { goesOn, said } of [tool, prompt]) {
        assert.equal(goesOn, false);
        assert.match(said, /^Your Bots' safety settings couldn't be checked, because OpenBots can't write in its own folder/);
      }
      assert.equal(fs.existsSync(h.gate("lapsed")), false);
      assert.equal(botsSettingsId(h.paths), id);
    } finally {
      fs.chmodSync(h.gate("marks"), 0o700);
    }
  });

  it("the marks' folder gone, or something else in its place: stopped, and the next look puts it right", async () => {
    for (const put of [() => {}, (at) => fs.writeFileSync(at, "")]) {
      const h = host();
      fs.rmSync(h.gate("marks"), { recursive: true });
      put(h.gate("marks"));
      await stops(h.command(), BROKEN, "no folder for marks");
      assert.equal(botsSettingsState(h.paths), "moved");
      h.ensure();
      assert.equal(botsSettingsState(h.paths), "ok");
      assert.ok((await run(h.command())).goesOn);
    }
  });

  it("a call that names no session or no call of its own is stopped, whatever mark there is", async () => {
    const h = host();
    for (const input of ["{}", "", "not json", JSON.stringify({ session_id: "s-1", hook_event_name: "PreToolUse", tool_name: "Bash" })]) assert.equal((await run(h.command(), "PreToolUse", ENV, { input })).goesOn, false, input);
  });

  it("the settings without the mark's hook on either event don't hold", async () => {
    for (const event of ["PreToolUse", "UserPromptSubmit"]) {
      const h = host();
      h.edit((s) => (s.hooks[event] = s.hooks[event].filter((entry) => !entry.hooks[0].command.includes("/marks'"))));
      await stops(h.command(), BROKEN, event);
      assert.equal(botsSettingsState(h.paths), "broken");
    }
  });
});

describe("the version a mark names", { concurrency: 8 }, () => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const from = (h, mark, more = {}) => run(h.command(), "PreToolUse", ENV, { mark, ...more });

  it("a write leaves the version it replaced good for its own few seconds, and no longer", async () => {
    const h = host();
    const first = h.mark();
    h.write("a");
    assert.notEqual(h.mark(), first);
    assert.ok((await from(h, first)).goesOn, "a session that hasn't read it yet");
    await wait(QUIET_MS);
    const late = await from(h, first);
    assert.equal(late.goesOn, false);
    assert.match(late.said, OLD);
    assert.equal(botsSettingsState(h.paths), "moved", "the next look ends that session");
    fs.rmSync(h.gate("lapsed"));
    assert.ok((await from(h, h.mark())).goesOn);
  });

  it("a row of writes stops no session that reads in time, and keeps no older version alive", async () => {
    const h = host();
    const marks = [h.mark()];
    const went = [];
    for (let write = 0; write < 11; write += 1) {
      h.write(`w${write}`);
      marks.push(h.mark());
      const [first, before] = await Promise.all([from(h, marks[0]), from(h, marks.at(-3) ?? marks[0])]);
      went.push(first.goesOn);
      assert.ok(before.goesOn, `write ${write}: two back`);
      fs.rmSync(h.gate("lapsed"), { force: true });
      await wait(700);
    }
    assert.equal(went[0], true);
    assert.equal(went.at(-1), false, "the first is over though the writes go on");
    assert.ok(h.state().was.length < 11, "those that are over are dropped");
  });

  it("the same content again replaces nothing and touches no file; one that comes back counts anew", async () => {
    const h = host();
    const first = h.mark();
    const at = fs.statSync(h.settings, { bigint: true }).ctimeNs;
    h.ensure();
    assert.equal(fs.statSync(h.settings, { bigint: true }).ctimeNs, at);
    assert.deepEqual(h.state().was, []);
    h.write("b");
    h.ensure({ askRules: [] });
    assert.equal(h.mark(), first, "the first again");
    await wait(QUIET_MS);
    assert.ok((await from(h, first)).goesOn, "current, however long");
    h.write("b");
    assert.ok((await from(h, first)).goesOn, "replaced again: its own few seconds");
  });

  it("over the cap the oldest goes, and an entry of the future is none", async () => {
    const h = host();
    const first = h.mark();
    const version = h.state().next;
    h.write("a");
    const now = ticks();
    h.state((state) => (state.was = [{ version, at: now }, ...Array.from({ length: WAS_MAX - 1 }, (_, index) => ({ version: `v${index}`, at: now }))]));
    h.write("b");
    assert.equal(h.state().was.length, WAS_MAX);
    assert.equal(h.state().was.some((old) => old.version === version), false);
    assert.equal((await from(h, first)).goesOn, false, "a stop, never a pass");
    fs.rmSync(h.gate("lapsed"));
    h.state((state) => (state.was = [{ version, at: ticks() + 60_000 }]));
    assert.equal((await from(h, first)).goesOn, false, "the future");
  });

  it("one nobody wrote, or none, is stopped", async () => {
    for (const [name, change] of [["unknown", "-0123456789abcdef"], ["none", ""]]) {
      const h = host();
      assert.equal((await from(h, h.mark().replace(/-[0-9a-f]{16}/, change))).goesOn, false, name);
    }
  });

  it("a launcher that ends between its writes stops no session, whichever it had written", async () => {
    // The state (with the version to come) first, then the settings, then the record.
    const cut = (h, keep) => {
      const before = Object.fromEntries(["settings", "record"].map((name) => [name, fs.readFileSync(h[name])]));
      const old = h.mark();
      h.write("a");
      const fresh = h.mark();
      for (const name of ["settings", "record"]) if (!keep.includes(name)) fs.writeFileSync(h[name], before[name]);
      return { old, fresh };
    };
    const state = host();
    const one = cut(state, []);
    assert.ok((await from(state, one.old)).goesOn, "only the state: the old settings are still the ones");
    const settings = host();
    const two = cut(settings, ["settings"]);
    assert.ok((await from(settings, two.fresh)).goesOn, "the new settings, not on the record yet: a new session");
    assert.ok((await from(settings, two.old)).goesOn, "and one from before, for its few seconds");
    settings.ensure();
    assert.equal(botsSettingsState(settings.paths), "ok");
    // What isn't word for word what the launcher meant to write is held to the record.
    const other = host();
    const three = cut(other, ["settings"]);
    other.edit((s) => s.permissions.deny.pop());
    assert.equal((await from(other, three.fresh)).goesOn, false);
  });

  it("the state names the version before any session can read the settings with it", () => {
    const h = host();
    const real = fs.renameSync;
    const order = [];
    const builtin = createRequire(import.meta.url)("node:fs");
    builtin.renameSync = (a, b) => (real(a, b), void order.push([path.basename(b), h.state().next, /-([0-9a-f]{16}) /.exec(h.mark())[1]]));
    syncBuiltinESMExports();
    try {
      h.write("a");
    } finally {
      builtin.renameSync = real;
      syncBuiltinESMExports();
    }
    const at = (name) => order.findIndex(([file]) => file === name);
    assert.ok(at("state.json") !== -1 && at("state.json") < at("settings.json") && at("settings.json") < at(RECORD_FILE), JSON.stringify(order.map(([file]) => file)));
    const [, next, written] = order[at("settings.json")];
    assert.equal(next, written);
  });

  it("goes back with the settings of an older OpenBots, and the update after it gives them a version again", async () => {
    const h = host();
    h.edit((s) => (delete s.hooks.UserPromptSubmit, (s.hooks.PreToolUse = s.hooks.PreToolUse.filter((entry) => !entry.hooks[0].command.includes("/marks'")))));
    const record = JSON.parse(fs.readFileSync(h.record, "utf8"));
    delete record.managed.gateMark;
    fs.writeFileSync(h.record, JSON.stringify(record));
    assert.ok((await run(h.command(), "PreToolUse", ENV, { held: false })).goesOn);
    prepareGate(h.paths);
    assert.ok((await from(h, h.mark())).goesOn);
    assert.equal((await run(h.command(), "PreToolUse", ENV, { held: false })).goesOn, false);
  });
});

describe("settings another hand just changed", { concurrency: 8 }, () => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  /** The hook with a clock `ms` off, as after someone set it: what is written from then on (a mark) has the new time. */
  const clockOff = (h, ms) => {
    const file = h.gate("hook.cjs");
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace('"use strict";', `"use strict"; { const real = Date.now; Date.now = () => real() + ${ms}; const fs = require("node:fs"); const lstat = fs.lstatSync; fs.lstatSync = (...args) => { const stat = lstat(...args); if (typeof stat.mtimeMs === "number") stat.mtimeMs += ${ms}; return stat; }; }`));
  };
  const timed = async (h) => {
    const at = Date.now();
    const { goesOn } = await run(h.command());
    return { goesOn, ms: Date.now() - at };
  };

  it("a call waits until they have been still for long enough that every open session has read them", async () => {
    const h = host();
    assert.ok((await timed(h)).ms < 3_000, "the launcher's own: no wait");
    h.edit((s) => s.permissions.deny.push("Read(//mine/**)"));
    const waited = await timed(h);
    assert.ok(waited.goesOn && waited.ms > QUIET_MS - 500, `${waited.ms} ms`);
    assert.ok((await timed(h)).ms < 3_000, "still: no wait");
  });

  it("an ensure right after the edit doesn't hide it", async () => {
    const h = host();
    h.edit((s) => (s.x = 1));
    h.write("a");
    const waited = await timed(h);
    assert.ok(waited.goesOn && waited.ms > QUIET_MS - 1_500, `${waited.ms} ms`);
  });

  for (const [name, drop] of [
    ["one of our denies", (s) => s.permissions.deny.shift()],
    ["the sandbox", (s) => (s.sandbox.enabled = false)],
    ["a path the sandbox hides", (s) => s.sandbox.filesystem.denyRead.shift()],
    ["a path the sandbox keeps from being written", (s) => s.sandbox.filesystem.denyWrite.shift()],
    ["a host the sandbox can't reach", (s) => s.sandbox.network.deniedDomains.shift()],
    ["the guard's hook", (s) => (s.hooks.PreToolUse = s.hooks.PreToolUse.filter((entry) => !entry.hooks[0].command.includes("t3GuardHook")))],
    ["the mark's hook", (s) => delete s.hooks.UserPromptSubmit],
  ]) {
    it(`an edit that drops ${name} is never the accepted version: stopped at the next call, and an ensure puts ours back first`, async () => {
      const h = host();
      const [before, version] = [fs.readFileSync(h.settings, "utf8"), h.state().next];
      const id = botsSettingsId(h.paths);
      h.edit(drop);
      assert.equal(botsSettingsState(h.paths), "broken", "the look leaves it alone");
      const { goesOn, said } = await run(h.command());
      assert.equal(goesOn, false);
      assert.match(said, BROKEN);
      h.ensure();
      assert.deepEqual(JSON.parse(fs.readFileSync(h.settings, "utf8")).permissions.deny.toSorted(), JSON.parse(before).permissions.deny.toSorted());
      assert.equal(h.state().next, version, "the version of ours, whole");
      assert.deepEqual(h.state().was, [], "the edited one is no version a session may still name");
      assert.notEqual(botsSettingsId(h.paths), id, "and the sessions that may have read it end");
    });
  }

  const SEND = "mcp__connectors__gmail_send";
  for (const [name, edit] of [
    ["one of our ask rules gone", (s) => (s.permissions.ask = s.permissions.ask.filter((rule) => rule !== SEND))],
    ["every ask rule gone, list and all", (s) => delete s.permissions.ask],
    ["a connector allowed that OpenBots didn't", (s) => (s.permissions.allow = [...(s.permissions.allow ?? []), SEND])],
    ["the ask rule gone and the send allowed", (s) => ((s.permissions.ask = []), (s.permissions.allow = [SEND]))],
    ["all connectors allowed", (s) => (s.permissions.allow = ["mcp__connectors__*"])],
    ["the unattended key's connectors allowed", (s) => (s.permissions.allow = ["mcp__connectors-unattended"])],
    ["auto mode no longer off", (s) => (delete s.permissions.disableAutoMode, delete s.disableAutoMode)],
    ["the computer's confirm step allowed", (s) => (s.permissions.allow = ["mcp__computer__preview_confirm"])],
  ]) {
    it(`${name}: stopped at the next call, and the next look puts it back by itself with a new id`, async () => {
      const h = host();
      h.ensure({ askRules: [SEND] });
      const [before, id, open] = [JSON.parse(fs.readFileSync(h.settings, "utf8")), botsSettingsId(h.paths), h.command()];
      h.edit((s) => (edit(s), s.permissions.deny.push("Read(//mine/**)")));
      await stops(open, OLD, "at once, not after the wait");
      assert.equal(botsSettingsState(h.paths), "moved", "the look writes them again");
      h.ensure();
      const after = JSON.parse(fs.readFileSync(h.settings, "utf8"));
      assert.deepEqual([after.permissions.ask, after.permissions.allow ?? []], [before.permissions.ask, before.permissions.allow ?? []]);
      assert.ok(after.permissions.deny.includes("Read(//mine/**)"), "what a person added stays");
      assert.notEqual(botsSettingsId(h.paths), id);
      await stops(open, GONE, "a session that may have read the edit");
      assert.ok((await run(h.command())).goesOn, "the session after it");
      assert.equal(botsSettingsState(h.paths), "ok");
    });
  }

  it("a person's own ask and allow rules are no reason to stop", async () => {
    const h = host();
    h.edit((s) => ((s.permissions.ask = [...(s.permissions.ask ?? []), "Bash(git push *)"]), (s.permissions.allow = [...(s.permissions.allow ?? []), "Bash(ls *)", "mcp__mine__read"])));
    assert.equal(botsSettingsState(h.paths), "ok");
    assert.ok((await run(h.command())).goesOn);
  });

  it("connectors given, taken away and given again while calls run stop none of them, wherever the launcher is in its writes", async () => {
    const h = host();
    const dir = path.join(h.paths.connectorsDir, "alpha");
    const READ = "mcp__connectors__gmail_search";
    const entry = { command: "/usr/bin/node", args: ["/x/adapter.mjs", "--apps", "gmail:read+outbound"], env: {} };
    const give = (on) => {
      fs.rmSync(dir, { recursive: true, force: true });
      if (on) {
        fs.mkdirSync(path.join(dir, "bundle"), { recursive: true });
        writeInstalled(h.paths.connectorsDir, "alpha", { snapshot: "s1", entry });
        fs.writeFileSync(path.join(dir, "bundle", "manifest.json"), JSON.stringify({ bot: "alpha", snapshot: "s1", servers: { connectors: { tools: [{ qualifiedName: READ, permission: "allow", class: "read" }, { qualifiedName: SEND, permission: "ask", class: "outbound" }] } } }));
        fs.writeFileSync(path.join(h.paths.projectsDir, "alpha", ".mcp.json"), JSON.stringify({ mcpServers: { connectors: entry } }));
      }
    };
    const open = h.command();
    const rules = () => JSON.parse(fs.readFileSync(h.settings, "utf8")).permissions;
    const settled = [];
    for (const on of [true, false, true, false, true]) {
      give(on);
      const record = fs.readFileSync(h.record);
      const mark = h.mark(); // what an open session runs until it has read the new settings
      const calls = [run(open, "PreToolUse", ENV, { mark }), run(open, "UserPromptSubmit", ENV, { mark })];
      h.ensure({ options: { unsandboxedConnectors: true, confirm: UNSANDBOXED_CONNECTORS_CONFIRM } });
      assert.equal((rules().allow ?? []).includes(READ), on, `the read tool ${on ? "allowed" : "no longer allowed"}`);
      // As a check sees it between the ensure's two writes: the new settings, the record still the old one.
      const now = fs.readFileSync(h.record);
      fs.writeFileSync(h.record, record);
      calls.push(run(open), run(open, "PreToolUse", ENV, { mark }));
      settled.push(...(await Promise.all(calls)));
      fs.writeFileSync(h.record, now);
      settled.push(await run(open));
    }
    assert.deepEqual(settled.filter((each) => !each.goesOn), []);
    assert.equal(h.command(), open, "one id throughout");
  });

  it("an edit that lands between an ensure's read and its record is not taken for the launcher's own", async () => {
    for (const [name, change, goes] of [
      ["one that drops a hidden path", (s) => s.sandbox.filesystem.denyRead.shift(), false],
      ["one that drops a deny", (s) => s.permissions.deny.shift(), false],
      ["one of a person's own", (s) => s.permissions.deny.push("Read(//mine/**)"), true],
    ]) {
      const h = host();
      h.ensure({ beforeWrite: () => h.edit(change) });
      assert.equal(botsSettingsTouched(h.paths), true, `${name}: the next look sees it`);
      assert.equal(h.state().file, null);
      const { goesOn, ms } = await timed(h);
      assert.equal(goesOn, goes, name);
      if (goes) assert.ok(ms > QUIET_MS - 1_500, `${name}: waited for, ${ms} ms`);
      h.ensure();
      assert.equal(botsSettingsState(h.paths), "ok");
      assert.equal(botsSettingsTouched(h.paths), false);
    }
  });

  it("only their mode changed, or laid out another way (a wrapper at each start): the launcher rewrites nothing", async () => {
    const h = host();
    const bytes = JSON.stringify(JSON.parse(fs.readFileSync(h.settings, "utf8")));
    fs.writeFileSync(h.settings, bytes, { mode: 0o644 });
    fs.chmodSync(h.settings, 0o644);
    h.ensure();
    assert.equal(fs.readFileSync(h.settings, "utf8"), bytes);
    assert.equal(fs.statSync(h.settings).mode & 0o777, 0o600);
    assert.ok((await timed(h)).goesOn);
  });

  it("changing for ever: stopped after a while, in words", async () => {
    const h = host();
    fs.chmodSync(h.settings, 0o600);
    const again = setInterval(() => fs.chmodSync(h.settings, 0o600), 1_000);
    try {
      const { goesOn, said } = await run(h.command());
      assert.equal(goesOn, false);
      assert.match(said, /^Your Bots' safety settings keep changing, so this didn't start\./);
      assert.equal(fs.existsSync(h.gate("lapsed")), false, "no session's fault");
    } finally {
      clearInterval(again);
    }
  });

  for (const [name, off] of [["back", -3_600_000], ["forward", 3_600_000]]) {
    it(`the clock set an hour ${name}: the edit is waited for all the same, once, and a healthy Bot goes on`, async () => {
      const h = host();
      clockOff(h, off);
      h.edit((s) => (s.x = 1));
      const waited = await timed(h);
      assert.ok(waited.goesOn && waited.ms > QUIET_MS - 500, `${waited.ms} ms`);
      const after = await timed(h);
      assert.ok(after.goesOn && after.ms < 3_000, `${after.ms} ms`);
    });
  }

  it("a change in the future is watched like one just made", async () => {
    const h = host();
    h.edit((s) => (s.x = 1));
    h.state((state) => (state.epoch = epoch() + 3_600_000));
    const waited = await timed(h);
    assert.ok(waited.goesOn && waited.ms > QUIET_MS - 500);
    await wait(1);
  });
});

describe("the launcher's Node, as people have it", { concurrency: 4 }, () => {
  /** A version manager's `node`: a script that finds the real one, and its libraries, beside itself. */
  const wrapped = (root) => {
    const bin = path.join(root, "installs", "node 26", "bin");
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, "node_real"), `#!/bin/sh\nexec '${process.execPath}' "$@"\n`, { mode: 0o755 });
    fs.writeFileSync(path.join(bin, "node"), '#!/bin/bash\nroot=$(cd "$(/usr/bin/dirname "$0")" && pwd)\nexec "$root/node_real" "$@"\n', { mode: 0o755 });
    return path.join(bin, "node");
  };
  const link = (root, to, name = "node") => {
    const dir = fs.mkdtempSync(path.join(root, "linked "));
    fs.symlinkSync(to, path.join(dir, name));
    return path.join(dir, name);
  };
  const shapes = {
    "a plain node": () => process.execPath,
    "a version manager's script": wrapped,
    "a link to that script": (root) => link(root, wrapped(root)),
    "a link to a link to it": (root) => link(root, link(root, wrapped(root))),
    "a shim that goes by the name it is called": (root) => {
      const shim = path.join(root, "shims");
      fs.writeFileSync(shim, `#!/bin/sh\n[ "$(basename "$0")" = node ] || exit 9\nexec '${process.execPath}' "$@"\n`, { mode: 0o755 });
      return link(root, shim);
    },
    "a path with spaces, a quote and a $": (root) => {
      const dir = path.join(root, `it's $HOME "q"`);
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, "node"), `#!/bin/sh\nexec '${process.execPath}' "$@"\n`, { mode: 0o755 });
      return path.join(dir, "node");
    },
    "the desktop app's own": (root) => {
      const app = path.join(root, "Open Bots.app", "node");
      fs.mkdirSync(path.dirname(app));
      fs.writeFileSync(app, `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec '${process.execPath}' "$@"\n`, { mode: 0o755 });
      return app;
    },
  };
  for (const [name, make] of Object.entries(shapes)) {
    it(`${name}: a healthy call goes on, and settings that are gone still stop`, async () => {
      const h = host();
      const node = make(h.root);
      const { gateSettings } = await import("../src/control/botsGate.mjs");
      const command = gateSettings(h.paths, botsSettingsId(h.paths), { node: runningNode(node) }).hooks.PreToolUse[0].hooks[0].command;
      // The Bots' PATH as a namespace leaves it: no system folder.
      for (const env of [ENV, { PATH: path.dirname(node) }]) assert.ok((await run(command, "PreToolUse", env)).goesOn, env.PATH);
      fs.rmSync(h.settings);
      await stops(command, GONE, name);
    });
  }
});

describe("the Node the launcher runs on, removed under it", () => {
  it("the next look names another one and ends the chats that still name the old one; with none, the words say what to do", async () => {
    const h = host({ setUp: false });
    const node = (dir) => {
      const file = path.join(dir, "bin", "node");
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, `#!/bin/sh\nexec ${quoted(process.execPath)} "$@"\n`, { mode: 0o755 });
      return file;
    };
    const was = process.env.OPEN_BOTS_NODE;
    const gone = node(path.join(h.root, "node-1"));
    process.env.OPEN_BOTS_NODE = gone;
    try {
      h.ensure();
      const named = () => /^n='([^']*)'/.exec(h.command())[1];
      assert.equal(named(), gone);
      const [old, id] = [h.command(), botsSettingsId(h.paths)];
      fs.mkdirSync(path.dirname(h.paths.t3SettingsFile), { recursive: true });
      fs.writeFileSync(h.paths.t3SettingsFile, JSON.stringify({ providerInstances: { "claude-bots": { driver: "claudeAgent", enabled: true, config: { homePath: h.paths.claudeBotsDir, launchArgs: botsLaunchArgs(h.paths) }, environment: [{ name: "OPEN_BOTS_SETTINGS_ID", value: id, sensitive: false }] } } }));
      const sent = [];
      const pickup = createProviderPickup({ paths: h.paths, env: ENV, installDirs: [], everyMs: 0, platform: "darwin", ensureBots: async () => h.ensure(), ensureCodex: async () => {}, sync: async ({ upserts }) => void sent.push(...upserts) });
      fs.rmSync(gone);
      const stopped = await run(old, "PreToolUse", { PATH: path.join(h.root, "none") });
      assert.deepEqual([stopped.goesOn, stopped.said], [false, GATE_NO_NODE], "never on without the check");
      assert.doesNotMatch(GATE_NO_NODE, /Set up|Settings/, "no button brings a Node back");
      // One is brought back (or was there all along): the next look finds it.
      node(path.join(h.paths.root, "node-runtime", "v99.0.0"));
      await pickup.tick();
      assert.notEqual(named(), gone);
      fs.accessSync(named(), fs.constants.X_OK);
      assert.ok((await run(h.command(), "PreToolUse", ENV)).goesOn);
      assert.notEqual(botsSettingsId(h.paths), id, "a chat open meanwhile keeps the old command, so it is ended");
      assert.equal(sent[0]?.instance.environment.find((entry) => entry.name === "OPEN_BOTS_SETTINGS_ID")?.value, botsSettingsId(h.paths));
      const [now, settled] = [botsSettingsId(h.paths), h.command()];
      h.ensure();
      assert.deepEqual([botsSettingsState(h.paths), botsSettingsId(h.paths), h.command()], ["ok", now, settled], "once");
    } finally {
      if (was === undefined) delete process.env.OPEN_BOTS_NODE;
      else process.env.OPEN_BOTS_NODE = was;
    }
  });
});

describe("a start while another process holds the settings", () => {
  const busy = (h) => {
    const release = tryAcquireLock(path.join(h.paths.controlDir, BOTS_SETTINGS_LOCK));
    try {
      prepareGate(h.paths, { lockWaitMs: 100 });
    } finally {
      release();
    }
  };
  it("goes on, and the gate still stops what it must", async () => {
    const h = host();
    busy(h);
    assert.ok((await run(h.command())).goesOn);
    fs.rmSync(h.settings);
    await stops(h.command(), GONE, "settings gone");
  });

  it("where no mark is asked for yet, no session can start until the settings were written", () => {
    const h = host();
    const record = JSON.parse(fs.readFileSync(h.record, "utf8"));
    delete record.managed.gateMark;
    fs.writeFileSync(h.record, JSON.stringify(record));
    busy(h);
    assert.equal(fs.existsSync(h.gate("gate.json")), false, "the server starts no session without it");
    assert.equal(botsSettingsState(h.paths), "moved", "so the next look writes");
    h.ensure();
    assert.deepEqual([fs.existsSync(h.gate("gate.json")), botsSettingsState(h.paths)], [true, "ok"]);
  });
});

describe("an install from before the gate", () => {
  it("gets it at its next start, before the server: launch args, id and files, and the start's own write leaves the id", async () => {
    const h = host();
    // As an older OpenBots left it: no gate, no mark in the settings, none on its record.
    fs.rmSync(h.gate(), { recursive: true });
    h.edit((s) => (delete s.hooks.UserPromptSubmit, (s.hooks.PreToolUse = s.hooks.PreToolUse.filter((entry) => !entry.hooks[0].command.includes("/marks'")))));
    const record = JSON.parse(fs.readFileSync(h.record, "utf8"));
    delete record.managed.gateMark;
    fs.writeFileSync(h.record, JSON.stringify(record));
    prepareGate(h.paths);
    const written = fs.readFileSync(h.settings, "utf8");
    const id = botsSettingsId(h.paths);
    assert.ok((await run(h.command())).goesOn, "the settings its older OpenBots wrote");
    assert.equal((await run(h.command(), "PreToolUse", ENV, { held: false })).goesOn, false, "the mark is asked for from the first session on");
    fs.rmSync(h.gate("lapsed"));
    h.ensure();
    assert.equal(fs.readFileSync(h.settings, "utf8"), written, "and the ensure after it writes the same bytes");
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
    for (const words of [GATE_FAILED, GATE_NO_NODE]) assert.equal(gateStopWords(`UserPromptSubmit operation blocked by hook:\n[${h.command()}]: ${words}\n\n\nOriginal prompt: hello`), words);
    assert.equal(gateStopWords(`UserPromptSubmit operation blocked by hook:\n${said}\n\n\nOriginal prompt: hello`), said);
    const kit = await import("../../../packages/bot-kit/src/chat/providerErrors.ts");
    const { GATE_STOP_CODE } = await import("../../../packages/t3-adapter/src/gateStop.ts");
    assert.equal(kit.GATE_STOP_CODE, GATE_STOP_CODE);
  });
});

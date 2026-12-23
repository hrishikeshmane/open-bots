// The Bots' settings ensure in the launcher runs in a worker thread (control/botsSettingsThread.mjs):
// the launcher's own thread keeps answering, one ensure runs at a time in the order asked for, what
// is written is the same bytes, a stop waits for the pass, and with no worker the pass still runs.
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import { after, describe, it } from "node:test";

import { BOTS_SETTINGS_LOCK, ensureBotsSettings, ensureBotsSettingsWhenFree, settingsBusy, settingsSettled } from "../src/control/botsSettings.mjs";
import { botsProviderRoutes } from "../src/control/botsProviderApi.mjs";
import { botsProviderInfo } from "../src/control/botsProviderInfo.mjs";
import { inTurn, notWriting, runInThread, whileWriting } from "../src/control/botsSettingsThread.mjs";
import { scanCodexFolders, scanCodexFoldersAsync } from "../src/control/codexBotsConfig.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { GuardError } from "../src/control/fsguard.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { scratchDir } from "./scratch.mjs";

const root = fs.realpathSync(scratchDir("openbots-settings-thread-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const ENV = { PATH: "/usr/bin:/bin" };
let machines = 0;

function machine(bots) {
  const base = path.join(root, `m${(machines += 1)}`);
  const home = path.join(base, "home");
  fs.mkdirSync(home, { recursive: true });
  const paths = controlPaths(resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(home, "dev") } }), { home, ancestorsTop: base });
  fs.mkdirSync(paths.claudeBotsDir, { recursive: true });
  for (let i = 0; i < bots; i += 1) {
    const folder = path.join(paths.projectsDir, `bot-${String(i).padStart(3, "0")}`);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "bot.json"), "{}\n");
  }
  return paths;
}

/** Every settings file the ensure manages, hashed. */
function written(paths) {
  const files = [path.join(paths.claudeBotsDir, "settings.json"), ...fs.readdirSync(paths.projectsDir).sort().map((name) => path.join(paths.projectsDir, name, ".claude", "settings.json"))];
  return files.map((file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"));
}

/** The longest stretch this thread went without running a timer while `work` ran. */
async function longestSilence(work) {
  let last = performance.now();
  let longest = 0;
  const look = () => {
    const now = performance.now();
    longest = Math.max(longest, now - last);
    last = now;
  };
  const timer = setInterval(look, 2);
  await work();
  look();
  clearInterval(timer);
  return longest;
}

describe("the Bots' settings ensure off the launcher's thread", () => {
  it("keeps the launcher's thread free while it writes, and writes the same bytes as the pass on the thread", async () => {
    const paths = machine(120);
    const started = performance.now();
    ensureBotsSettings(paths, { env: ENV });
    const onThread = performance.now() - started;
    const direct = written(paths);
    for (const name of fs.readdirSync(paths.projectsDir)) fs.rmSync(path.join(paths.projectsDir, name, ".claude"), { recursive: true });
    fs.rmSync(path.join(paths.claudeBotsDir, "settings.json"));
    const silence = await longestSilence(() => ensureBotsSettingsWhenFree(paths, { env: ENV }));
    assert.deepEqual(written(paths), direct);
    assert.ok(silence < onThread / 3, `the thread was held ${Math.round(silence)} ms; the pass takes ${Math.round(onThread)} ms on it`);
  });

  it("runs one at a time in the order asked for, and `settingsSettled` waits for the one that is writing", async () => {
    const paths = machine(6);
    const lock = path.join(paths.controlDir, BOTS_SETTINGS_LOCK);
    const order = [];
    // The lock is held for a pass's whole length, so one that begins under another would see it.
    const ensure = (name) => ensureBotsSettingsWhenFree(paths, { env: ENV, prepare: async () => (order.push(name, fs.existsSync(lock)), {}) });
    let all = Promise.all([ensure("a"), ensure("b"), ensure("c")]).finally(() => (all = null));
    all.catch(() => {});
    const ended = all;
    assert.equal(settingsBusy(paths), true);
    let waits = 0;
    while (all !== null) {
      await settingsSettled(paths);
      assert.equal(fs.existsSync(lock), false, "nothing is being written once it is settled");
      waits += 1;
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    await ended;
    assert.ok(waits > 1);
    assert.deepEqual(order, ["a", false, "b", false, "c", false]);
    assert.equal(settingsBusy(paths), false);
  });

  it("what a caller does once no pass is writing is never in the middle of the next one, however soon that begins", async () => {
    const file = path.join(root, "same-turn.lock");
    for (let steps = 0; steps < 12; steps += 1) {
      let release;
      let writing = false;
      const first = inTurn(file, () => whileWriting(file, () => new Promise((resolve) => (release = resolve))));
      while (release === undefined) await null;
      const acted = notWriting(file, () => writing);
      const next = inTurn(file, async () => {
        for (let step = 0; step < steps; step += 1) await null;
        return whileWriting(file, async () => {
          writing = true;
          await new Promise((resolve) => setTimeout(resolve, 5));
          writing = false;
        });
      });
      release();
      assert.equal(await acted, false, `the next pass began ${steps} steps after the first was let go`);
      await Promise.all([first, next]);
    }
  });

  it("with no pass writing yet, a caller acts before one asked for in the same event begins", async () => {
    const file = path.join(root, "same-event.lock");
    let writing = false;
    const acted = notWriting(file, () => writing);
    await Promise.all([whileWriting(file, async () => (writing = true)), acted]);
    assert.equal(await acted, false);
  });

  it("nothing waits for an ensure that is itself waiting for another process's lock", async () => {
    const paths = machine(2);
    const holder = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    fs.mkdirSync(paths.controlDir, { recursive: true });
    const lock = path.join(paths.controlDir, BOTS_SETTINGS_LOCK);
    fs.writeFileSync(lock, `${holder.pid} held ${new Date().toISOString()}\n`);
    const waiting = ensureBotsSettingsWhenFree(paths, { env: ENV });
    try {
      const started = Date.now();
      await settingsSettled(paths);
      assert.ok(Date.now() - started < 1_000);
      assert.equal(settingsBusy(paths), true, "(witness) it is still waiting");
    } finally {
      const gone = new Promise((resolve) => holder.once("exit", resolve));
      holder.kill("SIGKILL");
      await gone;
      fs.rmSync(lock, { force: true });
      await waiting;
    }
  });

  it("GET /v1/bots-provider answers after an ensure under way, never from between its writes", async () => {
    const paths = machine(6);
    const routes = botsProviderRoutes({ paths, readJson: async () => ({}), ensure: async () => ({}), refreshPersonas: async () => {} });
    const get = routes.find(([method, at]) => method === "GET" && at.join("/") === "v1/bots-provider")[2];
    const lock = path.join(paths.controlDir, BOTS_SETTINGS_LOCK);
    const ensured = ensureBotsSettingsWhenFree(paths, { env: ENV });
    while (!fs.existsSync(lock)) await new Promise((resolve) => setImmediate(resolve));
    const info = await get();
    assert.equal(fs.existsSync(lock), false, "the pass had ended");
    assert.deepEqual(info, botsProviderInfo(paths));
    await ensured;
  });

  it("one that fails gives its own error and does not stop the next", async () => {
    const file = path.join(root, "x.lock");
    const failed = inTurn(file, async () => {
      throw new Error("the disk is full");
    });
    const next = inTurn(file, async () => "ran");
    await assert.rejects(failed, /the disk is full/);
    assert.equal(await next, "ran");
  });

  it("an error the pass throws comes back as it was thrown (class, status, code)", async () => {
    const paths = machine(2);
    const direct = (() => {
      try {
        ensureBotsSettings(paths, { env: ENV, maxSettingsBytes: 10 });
      } catch (error) {
        return error;
      }
      return assert.fail("the pass takes no such limit");
    })();
    await assert.rejects(ensureBotsSettingsWhenFree(paths, { env: ENV, maxSettingsBytes: 10 }), (error) => {
      assert.deepEqual([error.constructor.name, error.message, error.status, error.code], [direct.constructor.name, direct.message, direct.status, direct.code]);
      return true;
    });
    // The lock was let go: the next one writes.
    await ensureBotsSettingsWhenFree(paths, { env: ENV });
    assert.ok(fs.existsSync(path.join(paths.claudeBotsDir, "settings.json")));
  });

  it("a folder the pass refuses (a symbolic link in its way) comes back as the GuardError it was, so a route answers its status", async () => {
    const paths = machine(2);
    const elsewhere = path.join(root, "elsewhere");
    fs.mkdirSync(elsewhere, { recursive: true });
    fs.rmSync(paths.claudeBotsDir, { recursive: true });
    fs.symlinkSync(elsewhere, paths.claudeBotsDir);
    const direct = (() => {
      try {
        ensureBotsSettings(paths, { env: ENV });
      } catch (error) {
        return error;
      }
      return assert.fail("the pass follows no link");
    })();
    assert.ok(direct instanceof GuardError, "(witness)");
    await assert.rejects(ensureBotsSettingsWhenFree(paths, { env: ENV }), (error) => error instanceof GuardError && error.message === direct.message && error.status === direct.status && error.code === direct.code);
  });

  it("an ensure whose options can't cross to a worker still writes the settings", async () => {
    const paths = machine(2);
    const info = await ensureBotsSettingsWhenFree(paths, { env: ENV, unsendable: () => {} });
    assert.equal(info?.configDir, paths.claudeBotsDir);
    assert.ok(fs.existsSync(path.join(paths.claudeBotsDir, "settings.json")));
  });

  it("with no answer from a worker the caller is told to run the pass itself, and it is said", async () => {
    const dead = path.join(root, "dead.mjs");
    fs.writeFileSync(dead, "process.exit(3);\n");
    const said = [];
    assert.equal(await runInThread({}, { worker: pathToFileURL(dead), warn: (line) => said.push(line) }), null);
    assert.equal(said.length, 1);
    assert.match(said[0], /written by the launcher itself this time.*their writer ended without an answer \(exit 3\)/);
    // A message that can't cross threads (a test's stand-in function): the same, with nothing to say.
    const quiet = [];
    assert.equal(await runInThread({ probe: () => {} }, { warn: (line) => quiet.push(line) }), null);
    assert.deepEqual(quiet, []);
  });

  it("a worker cut between the settings and the record of them: what it wrote is never kept as the person's own", async () => {
    const paths = machine(3);
    await ensureBotsSettingsWhenFree(paths, { env: ENV });
    const settings = path.join(paths.claudeBotsDir, "settings.json");
    const mine = JSON.parse(fs.readFileSync(settings, "utf8"));
    mine.permissions.deny.push("Read(/mine/**)");
    fs.writeFileSync(settings, JSON.stringify(mine));
    // A pass while a fourth Bot was there, cut before its record; the Bot is gone when the next one runs.
    const cut = path.join(root, "cut.mjs");
    fs.writeFileSync(
      cut,
      `import * as fs from "node:fs";
import { workerData } from "node:worker_threads";
import { ensureUnderLock } from ${JSON.stringify(new URL("../src/control/botsSettings.mjs", import.meta.url).href)};
// In a later turn, as the real one: see "a worker that ends in the middle of a pass".
setImmediate(() => {
const { paths, options } = workerData;
const record = paths.controlDir + "/bots-settings.state.json";
const before = fs.readFileSync(record);
const folder = paths.projectsDir + "/bot-cut";
fs.mkdirSync(folder);
ensureUnderLock(paths, options);
fs.writeFileSync(paths.projectsDir + "/../cut-wrote.json", fs.readFileSync(paths.claudeBotsDir + "/settings.json"));
fs.writeFileSync(record, before);
fs.rmSync(folder, { recursive: true });
process.exit(3);
});
`,
    );
    await ensureBotsSettingsWhenFree(paths, { env: ENV, worker: pathToFileURL(cut) });
    assert.match(fs.readFileSync(path.join(paths.projectsDir, "..", "cut-wrote.json"), "utf8"), /bot-cut/, "(witness) the cut pass wrote that Bot's rules");
    const now = fs.readFileSync(settings, "utf8");
    assert.doesNotMatch(now, /bot-cut/);
    assert.match(now, /\/mine\//, "the person's own rule stays");
  });

  it("a worker that ends in the middle of a pass never takes this process with it: the pass isn't part of loading its file", () => {
    // Node ends the whole process when a worker ends while its own file is still being evaluated and a
    // module that awaits is among its imports: so that file imports nothing of ours and runs in a later turn.
    const code = fs.readFileSync(new URL("../src/control/botsSettingsWorker.mjs", import.meta.url), "utf8");
    assert.deepEqual([...code.matchAll(/^import .* from "(.*)";$/gm)].map((match) => match[1]), ["node:worker_threads"]);
    assert.match(code, /^setImmediate\(async \(\) => \{$/m);
    assert.doesNotMatch(code, /^(const .*await|await )/m);
  });

  it("the caller's own pass begins only once the worker's code has ended, its exit handlers too", async () => {
    const left = path.join(root, "left.txt");
    const slow = path.join(root, "slow-end.mjs");
    fs.writeFileSync(slow, `import * as fs from "node:fs";\nprocess.on("exit", () => { const until = Date.now() + 300; while (Date.now() < until); fs.writeFileSync(${JSON.stringify(left)}, "ended"); });\nthrow new Error("no memory");\n`);
    const said = [];
    assert.equal(await runInThread({}, { worker: pathToFileURL(slow), warn: (line) => said.push(line) }), null);
    assert.equal(fs.existsSync(left), true, "what the thread still did came first");
    assert.match(said.join("\n"), /ended without an answer \(no memory\)/);
  });

  it("a lock that names this process and nothing here holds is waited for without a spin, then said", async () => {
    const paths = machine(1);
    fs.mkdirSync(paths.controlDir, { recursive: true });
    const lock = path.join(paths.controlDir, BOTS_SETTINGS_LOCK);
    fs.writeFileSync(lock, `${process.pid} left ${new Date().toISOString()}\n`);
    let tries = 0;
    await assert.rejects(ensureBotsSettingsWhenFree(paths, { env: ENV, waitMs: 600, prepare: async () => ((tries += 1), {}) }), /timed out waiting for .*bots-settings\.lock/);
    assert.ok(tries >= 2 && tries <= 8, `${tries} tries in 0.6 s`);
    assert.equal(fs.existsSync(path.join(paths.claudeBotsDir, "settings.json")), false, "nothing was written without the lock");
  });

  it("a stop waits for the pass under way, and starts no other", () => {
    const paths = machine(40);
    const script = `
      import { ensureBotsSettingsWhenFree } from ${JSON.stringify(new URL("../src/control/botsSettings.mjs", import.meta.url).href)};
      import { stopEnsures } from ${JSON.stringify(new URL("../src/control/botsSettingsThread.mjs", import.meta.url).href)};
      import * as fs from "node:fs";
      const paths = ${JSON.stringify(paths)};
      let began;
      const running = new Promise((resolve) => (began = resolve));
      const first = ensureBotsSettingsWhenFree(paths, { env: ${JSON.stringify(ENV)}, prepare: async () => (setTimeout(began, 20), {}) });
      const second = ensureBotsSettingsWhenFree(paths, { env: ${JSON.stringify(ENV)} }).then(() => "ran", (error) => error.message);
      await running;
      await stopEnsures();
      const whole = fs.readdirSync(paths.projectsDir).every((name) => fs.existsSync(paths.projectsDir + "/" + name + "/.claude/settings.json")) && fs.existsSync(paths.claudeBotsDir + "/settings.json");
      await first;
      console.log(JSON.stringify({ whole, second: await second }));
    `;
    const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", timeout: 60_000 });
    assert.equal(result.status, 0, result.stderr);
    const { whole, second } = JSON.parse(result.stdout);
    assert.equal(whole, true, "every file was written when the stop went on");
    assert.match(second, /OpenBots is stopping/);
  });

  it("the Codex scan that gives the thread back finds what the one in one go finds", async () => {
    const paths = machine(30);
    const folders = fs.readdirSync(paths.projectsDir).map((name) => path.join(paths.projectsDir, name));
    fs.mkdirSync(path.join(folders[3], ".codex"));
    fs.mkdirSync(path.join(folders[7], ".git"));
    fs.writeFileSync(path.join(folders[7], ".git", "config"), "[core]\n");
    const found = scanCodexFolders(folders);
    assert.ok(found.length >= 2);
    assert.deepEqual(await scanCodexFoldersAsync(folders), found);
  });
});

// While the bwrap Codex would run for the Codex Bots is one OpenBots does not take (older than
// 0.12.0, or of unknown version, Codex's own bundled one included), every Codex Bot is stopped by the
// PATH its instance gets, whatever starts it. scripts/qa/refused-codex-bwrap-e2e.ts tries each road
// through the real server and native Codex.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { after, beforeEach, describe, it } from "node:test";

import { codexBotsInfo, codexBotsPath, codexBotsStopped, codexPathValue, codexProviderEnvironment, codexRefused, codexRefusedNow, codexSandboxTrial, codexStopDir, codexStopped, CODEX_STOP_MARK, ensureCodexBotsConfig, syncCodexStop, workdirHidesBwrap, writeCodexStop } from "../src/control/codexBotsConfig.mjs";
import { codexApprovalCheck } from "../src/control/codexRollout.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { ensureBotsSettings } from "../src/control/botsSettings.mjs";
import { createProviderPickup } from "../src/control/providerPickup.mjs";
import { refusedCodexBwrap, refusedCodexBwrapProblem, sandboxToolsBin } from "../src/control/sandbox.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { statusBlockers } from "../src/statusBlockers.mjs";
import { recordTools } from "../src/toolsCli.mjs";
import { writeExecutable } from "./sandboxStandIns.mjs";
import { scratchDir } from "./scratch.mjs";

const linux = { skip: process.platform === "linux" ? false : "Linux only: macOS runs Codex Bots' commands under Seatbelt" };
const NO_PINS = {};
const PINS = { fake64: { tools: { bwrap: { sha256: "0".repeat(64) } } } };

describe("the words for a bwrap Codex may not run", () => {
  const words = (refused, arch) => refusedCodexBwrapProblem(refused, { arch, pins: PINS });

  it("name the file, its version and what fixes it here: OpenBots' build where there is one, else the package or a build of your own", () => {
    const old = { file: "/usr/bin/bwrap", version: "bubblewrap 0.9.0", recorded: false };
    assert.equal(words(old, "fake64"), "/usr/bin/bwrap is 0.9.0, older than 0.12.0, which fixed CVE-2026-87766, and Codex would run it for the Bots' commands: run `openbots tools install`, which puts OpenBots' own build first");
    assert.equal(
      words(old, "arm64"),
      "/usr/bin/bwrap is 0.9.0, older than 0.12.0, which fixed CVE-2026-87766, and Codex would run it for the Bots' commands: update this computer's bubblewrap package (0.12.0 or newer), or build 0.12.0 or newer and record it (docs/guide/sandbox-without-root.md). Removing it doesn't help: Codex's own bundled one is no newer",
    );
    assert.match(words({ ...old, version: null }, "arm64"), /^\/usr\/bin\/bwrap doesn't say its version, .*: update this computer's bubblewrap package/);
  });

  it("say it of a recorded one, and of Codex's own bundled one, which has no version to read", () => {
    assert.equal(
      words({ file: "/s/tools/bin/bwrap", version: "bubblewrap 0.11.0", recorded: true }, "arm64"),
      "/s/tools/bin/bwrap is 0.11.0, older than 0.12.0, which fixed CVE-2026-87766, so OpenBots leaves it off the Codex Bots' PATH: build 0.12.0 or newer and record it (docs/guide/sandbox-without-root.md)",
    );
    const bundled = words({ file: null, version: null, recorded: false, bundled: true }, "arm64");
    assert.match(bundled, /^there is no bubblewrap on the Codex Bots' PATH, so Codex would run its own bundled one, which doesn't say its version/);
    assert.match(bundled, /install this computer's bubblewrap package \(0\.12\.0 or newer\)/);
    assert.doesNotMatch(bundled, /Removing/);
  });
});

describe("Codex Bots while Codex would run a refused bwrap", linux, () => {
  const root = fs.realpathSync(scratchDir("openbots-refused-codex-"));
  after(() => fs.rmSync(root, { recursive: true, force: true }));
  let serial = 0;
  let m;
  beforeEach(() => {
    serial += 1;
    const home = path.join(root, `m${serial}`);
    const bin = path.join(home, "bin");
    // A bwrap and `codex` in one folder of the person's: the only ones this PATH leads to.
    for (const name of ["codex", "bwrap"]) writeExecutable(path.join(bin, name), "#!/bin/sh\nexit 0\n");
    const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(home, "state") } });
    const says = { version: "bubblewrap 0.13.1" };
    // As on a computer OpenBots carries no build for: no pins, whatever this one is.
    const paths = { ...controlPaths(layout, { home, env: {} }), sandboxTrials: { versionOf: () => says.version, arch: "arm64", pins: NO_PINS } };
    m = { home, bin, paths, says, env: { PATH: bin }, bwrap: path.join(bin, "bwrap") };
  });
  // The host's own bwrap in a system folder would come first; the same answer, for `versionOf` is given.
  const built = () => codexBotsPath({ env: m.env, toolsBin: sandboxToolsBin(m.paths), home: m.home });
  const heldBy = (value) => {
    fs.mkdirSync(path.dirname(m.paths.t3SettingsFile), { recursive: true });
    fs.writeFileSync(m.paths.t3SettingsFile, JSON.stringify({ providerInstances: { "codex-bots": { environment: [{ name: "PATH", value }] } } }));
  };
  const ensure = (options = {}) => {
    const ran = [];
    const info = ensureCodexBotsConfig(m.paths, { env: m.env, versionRun: () => ({ status: 1, stdout: "" }), trialRun: (...command) => (ran.push(command), { status: 0, stderr: "" }), ...options });
    return { info, ran };
  };

  it("an old one, one that doesn't say, and none at all (Codex's bundled one) are refused; a new enough one is not", () => {
    const refused = () => codexRefused(m.paths, built());
    assert.equal(refused(), null);
    for (const version of ["bubblewrap 0.9.0", null]) {
      m.says.version = version;
      assert.equal(refused().version, version);
      assert.equal(refused().bundled, undefined);
    }
    assert.deepEqual(refusedCodexBwrap(path.join(m.home, "nothing-here")), { file: null, version: null, recorded: false, bundled: true });
    assert.equal(codexRefused(m.paths, built(), { platform: "darwin" }), null);
  });

  it("an old one the person recorded counts, and is the one named", () => {
    const old = path.join(m.home, "built", "bwrap");
    writeExecutable(old, "#!/bin/sh\necho 'bubblewrap 0.11.0'\n");
    recordTools(m.paths.toolsDir, { bwrap: old });
    // Off the PATH already (checkToolsBin), with no other there.
    const alone = { value: path.join(m.home, "nothing-here"), toolsBin: null, toolsOutdated: "older" };
    assert.deepEqual(codexRefused(m.paths, alone), { file: path.join(m.paths.toolsDir, "bin", "bwrap"), version: "bubblewrap 0.11.0", recorded: true });
    fs.chmodSync(path.join(m.paths.toolsDir, "bin"), 0o755);
  });

  it("the PATH the server still holds counts too, and the stop's folder alone does not", () => {
    const old = path.join(m.home, "old");
    writeExecutable(path.join(old, "bwrap"), "#!/bin/sh\nexit 0\n");
    m.paths.sandboxTrials.versionOf = (file) => (file.startsWith(old) ? "bubblewrap 0.9.0" : "bubblewrap 0.13.1");
    heldBy(`${codexStopDir(m.paths)}:${old}:${m.bin}`);
    assert.equal(codexRefused(m.paths, built())?.file, path.join(old, "bwrap"));
    heldBy(codexStopDir(m.paths));
    assert.equal(codexRefused(m.paths, built()), null);
  });

  it("the ensure fails the check without a trial, puts the stop in, and gives the instance that folder alone; a new enough one ends it", () => {
    const pathOf = (info) => info.providerEnvironment.find((entry) => entry.name === "PATH").value;
    const before = ensure().info;
    assert.equal(before.sandbox.available, true);
    assert.equal(before.sandbox.refused, undefined);
    assert.equal(pathOf(before), codexPathValue(m.paths, built()));
    assert.equal(pathOf(before).split(":")[0], codexStopDir(m.paths));
    assert.ok(pathOf(before).split(":").includes(m.bin));
    assert.equal(fs.existsSync(path.join(codexStopDir(m.paths), "bwrap")), false, "nothing in the folder while all is well");

    m.says.version = "bubblewrap 0.9.0";
    // The periodic ensure too (trial: false), which keeps the last trial's answer when nothing is refused.
    const { info, ran } = ensure({ trial: false });
    assert.equal(ran.length, 0);
    assert.deepEqual([info.sandbox.available, info.sandbox.refused], [false, true]);
    assert.match(info.sandbox.problem, /bwrap is 0\.9\.0, older than 0\.12\.0.*: update this computer's bubblewrap package/);
    assert.equal(pathOf(info), codexStopDir(m.paths));
    assert.equal(codexStopped(m.paths), true);
    assert.equal(ensure({ trial: true, freshTrial: true }).ran.length, 0, "Codex is not run at all, asked for or not");

    m.says.version = "bubblewrap 0.12.0";
    const after = ensure({ trial: false });
    assert.equal(after.info.sandbox.available, true);
    assert.equal(after.info.sandbox.refused, undefined);
    assert.equal(pathOf(after.info), pathOf(before));
    assert.equal(codexStopped(m.paths), false);
    assert.equal(fs.existsSync(path.join(codexStopDir(m.paths), "bwrap")), false);
  });

  it("the stop's two programs refuse with the reason; only its bwrap's --help answers, with what Codex looks for", () => {
    writeCodexStop(m.paths, { file: "/it's/bwrap", version: "bubblewrap 0.9.0", recorded: false }, { arch: "arm64", pins: NO_PINS });
    for (const [name, args] of [["codex", ["app-server"]], ["bwrap", ["--ro-bind", "/", "/", "--", "true"]]]) {
      const run = spawnSync(path.join(codexStopDir(m.paths), name), args, { encoding: "utf8", env: {} });
      assert.equal(run.status, 1);
      assert.equal(run.stdout, "");
      assert.match(run.stderr, new RegExp(`^${CODEX_STOP_MARK}: /it's/bwrap is 0\\.9\\.0`));
    }
    const help = spawnSync(path.join(codexStopDir(m.paths), "bwrap"), ["--help"], { encoding: "utf8", env: {} });
    assert.equal(help.status, 0);
    // What makes Codex 0.166 take a bwrap it finds; without the first two it runs its bundled one instead.
    for (const flag of ["--as-pid-1", "--perms", "--argv0", "--ro-bind-fd"]) assert.ok(help.stdout.split(/\s+/).includes(flag), flag);
  });

  it("a start puts the stop in before the server's settings get the PATH, and takes it away", () => {
    m.says.version = "bubblewrap 0.9.0";
    // The settings on disk are of the last run: the PATH this start writes is what counts.
    heldBy("/usr/bin");
    syncCodexStop(m.paths, { env: m.env });
    assert.equal(codexProviderEnvironment(m.paths, { env: m.env }).find((entry) => entry.name === "PATH").value, codexStopDir(m.paths));
    m.says.version = "bubblewrap 0.13.1";
    syncCodexStop(m.paths, { env: m.env });
    assert.equal(codexStopped(m.paths), false);
    const start = fs.readFileSync(new URL("../src/cli/lifecycle.mjs", import.meta.url), "utf8");
    assert.ok(start.indexOf("syncCodexStop(paths") < start.indexOf("= codexProviderEnvironment(paths") && start.includes("syncCodexStop(paths"));
  });

  it("a trial that passed in one bwrap doesn't answer for another", () => {
    const codex = { path: path.join(m.bin, "codex"), realpath: path.join(m.bin, "codex") };
    const answers = [{ status: 0, stderr: "" }, { status: 1, stderr: "bwrap: no" }];
    const trial = () => codexSandboxTrial({ codex, environment: { PATH: m.bin, HOME: m.home, CODEX_HOME: m.home }, configHash: `h${serial}`, run: () => answers[0], sleep: () => {} });
    assert.equal(trial(), null);
    answers.shift();
    assert.equal(trial(), null, "the same one: the answer stands");
    fs.writeFileSync(m.bwrap, "#!/bin/sh\n# another build\nexit 0\n");
    assert.equal(trial(), "bwrap: no");
  });

  it("`openbots status` names it, from what the ensure recorded, while the stop is in place", () => {
    m.says.version = "bubblewrap 0.9.0";
    ensure();
    assert.match(codexBotsStopped(m.paths), /is 0\.9\.0/);
    assert.equal(codexBotsInfo(m.paths, { env: m.env }).sandbox.refused, true);
    writeCodexStop(m.paths, null);
    assert.equal(codexBotsStopped(m.paths), null);
    const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(m.home, "state") } });
    const texts = (codexStopped) => statusBlockers(layout, { env: m.env, platform: "linux", sandbox: { available: true, missing: [], warnings: [] }, executorTrouble: () => null, codexTooOld: () => null, codexStopped }).map((entry) => entry.text);
    assert.deepEqual(texts(() => "the reason"), ["Codex Bots are stopped: the reason"]);
    assert.deepEqual(texts(() => null), []);
  });

  it("no card is allowed for a working folder that makes Codex pass over the bwrap it runs here", () => {
    const { paths, bin, env } = m;
    fs.mkdirSync(path.join(m.home, "elsewhere"));
    // The host's own system folder may hold the bwrap that is found first: judged by whichever it is.
    const found = built().entries.map((entry) => path.join(entry.dir, "bwrap")).find((file) => fs.existsSync(file));
    assert.equal(workdirHidesBwrap(paths, path.dirname(found), { env }), true);
    assert.equal(workdirHidesBwrap(paths, path.dirname(path.dirname(found)), { env }), path.dirname(path.dirname(found)) !== "/");
    for (const dir of ["/", path.join(m.home, "elsewhere"), `${path.dirname(found)}-other`]) assert.equal(workdirHidesBwrap(paths, dir, { env }), false, dir);
    assert.equal(workdirHidesBwrap(paths, bin, { env, platform: "darwin" }), false);
    const bot = path.join(m.home, "bots", "alpha");
    const day = new Date().toISOString().slice(0, 10).split("-");
    const sessions = path.join(paths.codexBotsDir, "sessions", ...day);
    fs.mkdirSync(sessions, { recursive: true });
    fs.mkdirSync(bot, { recursive: true });
    const patch = (dir) => `cd ${dir} && apply_patch <<'P'\n*** Begin Patch\n*** Add File: ${bot}/x.md\n+x\n*** End Patch\nP\n`;
    const call = (id, args) => ({ type: "response_item", payload: { type: "function_call", name: "exec_command", call_id: id, arguments: JSON.stringify(args) } });
    fs.writeFileSync(path.join(sessions, "rollout-1.jsonl"), [{ type: "session_meta", payload: { cwd: bot } }, { type: "turn_context", payload: { permission_profile: { file_system: { entries: [{ access: "deny" }] } } } }, call("plain", { cmd: "ls" }), call("inside", { cmd: "ls", workdir: "notes" }), call("above", { cmd: "ls", workdir: "../.." }), call("patch", { cmd: patch(m.home) }), call("fair", { cmd: patch("notes") }), call("looks", { cmd: `${patch("/")}true\nP`, workdir: "../.." })].map((line) => `${JSON.stringify(line)}\n`).join(""));
    const asked = [];
    const verdict = (callId, kind = "command") => codexApprovalCheck(paths, { callId, kind, folder: bot }, { botFolders: [bot], hidesBwrap: (dir) => (asked.push(dir), dir === m.home) });
    assert.equal(verdict("plain").verdict, "sandboxed");
    assert.equal(verdict("inside").verdict, "sandboxed");
    assert.equal(verdict("above").verdict, "unknown");
    assert.match(verdict("above").reason, /its working folder \.\.\/\.\. holds this computer's sandbox tool/);
    assert.deepEqual(asked.slice(0, 2), [path.join(bot, "notes"), m.home]);
    // The folder a patch goes to first counts too (its files are in the Bot's folder here), and the
    // call's own when the script only looks like a patch: Codex runs that one as a command.
    assert.match(verdict("patch", "file-change").reason, /holds this computer's sandbox tool/);
    assert.equal(verdict("fair", "file-change").verdict, "allowed");
    assert.match(verdict("looks").reason, /holds this computer's sandbox tool/);
    assert.ok(codexApprovalCheck.toString().includes("workdirHidesBwrap(paths, dir)"), "asked of this computer when nothing stands in");
  });

  // ---- the pickup, with the real refusal and the real records --------------------------------------

  const pickup = (calls, ensures = {}, options = {}) =>
    createProviderPickup({
      ...options,
      paths: m.paths,
      env: m.env,
      installDirs: [],
      everyMs: options.everyMs ?? 0,
      platform: options.mac ? "darwin" : "linux",
      ensureBots: () => (calls.push("ensureBots"), ensures.bots?.()),
      ensureCodex: () => (calls.push("ensureCodex"), ensures.codex?.()),
      sync: async ({ upserts }) => {
        calls.push("sync");
        const now = JSON.parse(fs.readFileSync(m.paths.t3SettingsFile, "utf8"));
        for (const { instanceId, instance } of upserts) now.providerInstances[instanceId] = instance;
        fs.writeFileSync(m.paths.t3SettingsFile, JSON.stringify(now));
      },
    });
  const empty = () => {
    fs.mkdirSync(path.dirname(m.paths.t3SettingsFile), { recursive: true });
    fs.writeFileSync(m.paths.t3SettingsFile, JSON.stringify({ providerInstances: {} }));
  };
  const serverPath = (id) => JSON.parse(fs.readFileSync(m.paths.t3SettingsFile, "utf8")).providerInstances[id].environment.find((entry) => entry.name === "PATH").value;

  it("the pickup stops Codex and writes the server the stop's PATH, then lets it go again, each at the next look and once", async () => {
    empty();
    const calls = [];
    const look = pickup(calls, { codex: () => ensure({ trial: false }) });
    await look.tick();
    assert.equal(serverPath("codex-bots"), codexPathValue(m.paths, built()));
    calls.length = 0;
    await look.tick();
    assert.deepEqual(calls, []);
    m.says.version = "bubblewrap 0.9.0";
    await look.tick();
    assert.deepEqual(calls, ["ensureCodex", "sync"]);
    assert.equal(serverPath("codex-bots"), codexStopDir(m.paths));
    calls.length = 0;
    await look.tick();
    assert.deepEqual(calls, []);
    m.says.version = "bubblewrap 0.13.1";
    await look.tick();
    assert.deepEqual(calls, ["ensureCodex", "sync"]);
    assert.ok(serverPath("codex-bots").split(":").includes(m.bin));
    assert.equal(codexRefusedNow(m.paths, { env: m.env }), null);
  });

  /** Asks a pickup whose looks come (an hour apart: none runs by itself here). */
  const asking = async (look, body) => {
    look.start();
    try {
      return await body();
    } finally {
      look.stop();
    }
  };

  it("the stop never waits for a reply: a look writes its PATH at once, and Set up is never told to leave it", async () => {
    empty();
    const calls = [];
    const look = pickup(calls, { codex: () => ensure({ trial: false }) }, { busy: () => true, everyMs: 3_600_000 });
    await look.tick();
    // Something that does wait, so that nothing below passes because nothing ever would.
    const held = serverPath("codex-bots");
    pathHeld("codex-bots", held.split(":").slice(0, -1).join(":"));
    assert.deepEqual((await look.tick()).held, ["codex-bots"], "a folder at the end waits for the reply");
    await asking(look, async () => {
      assert.equal(await look.waits("codex-bots"), true);
      m.says.version = "bubblewrap 0.9.0";
      assert.equal(await look.waits("codex-bots"), false, "Codex must be stopped, and isn't yet");
      // Set up's own ensure puts the stop in; its PATH is Set up's to write then, not left to a look.
      ensure({ trial: false });
      assert.equal(codexStopped(m.paths), true);
      assert.equal(await look.waits("codex-bots"), false, "the stop's PATH");
      writeCodexStop(m.paths, null);
    });
    calls.length = 0;
    const stopped = await look.tick();
    assert.deepEqual(calls, ["ensureCodex", "sync"], "while the reply runs, though an update of it was being held");
    assert.equal(stopped.held, undefined);
    assert.equal(serverPath("codex-bots"), codexStopDir(m.paths));
  });

  it("the end of the stop never waits either: nothing can be replying on the stop's folder alone", async () => {
    empty();
    const calls = [];
    const look = pickup(calls, { codex: () => ensure({ trial: false }) }, { busy: () => true, everyMs: 3_600_000 });
    m.says.version = "bubblewrap 0.9.0";
    await look.tick();
    assert.equal(serverPath("codex-bots"), codexStopDir(m.paths));
    // A turn tried meanwhile: the server starts `codex` from this PATH, which ends at once with the reason.
    const run = spawnSync("codex", ["app-server"], { encoding: "utf8", env: { PATH: serverPath("codex-bots") } });
    assert.equal(run.status, 1);
    assert.match(run.stderr, new RegExp(CODEX_STOP_MARK));
    m.says.version = "bubblewrap 0.13.1";
    await asking(look, async () => {
      ensure({ trial: false });
      assert.equal(await look.waits("codex-bots"), false, "Set up writes it now");
    });
    calls.length = 0;
    const released = await look.tick();
    assert.deepEqual(calls, ["sync"], "that failing turn holds nothing");
    assert.equal(released.held, undefined);
    assert.ok(serverPath("codex-bots").split(":").includes(m.bin));
  });

  it("the shell is shut at once while a reply runs, by the look that holds the instance's PATH for it", async () => {
    fs.rmSync(path.join(m.bin, "codex"));
    writeExecutable(path.join(m.bin, "claude"), "#!/bin/sh\nexit 0\n");
    writeExecutable(path.join(m.bin, "socat"), "#!/bin/sh\nexit 0\n");
    empty();
    const calls = [];
    const look = pickup(calls, { bots }, { busy: () => true, everyMs: 3_600_000 });
    await look.tick();
    assert.equal(denied(), false);
    const was = serverPath("claude-bots");
    pathHeld("claude-bots", was.split(":").slice(0, -1).join(":"));
    m.says.version = "bubblewrap 0.9.0";
    calls.length = 0;
    assert.deepEqual((await look.tick()).held, ["claude-bots"]);
    assert.deepEqual([calls, denied()], [["ensureBots"], true]);
    // Set up is told the same: its own ensure (the look's) shut the shell already, and the PATH alone is left.
    await asking(look, async () => assert.equal(await look.waits("claude-bots"), true));
    assert.equal(denied(), true);
  });

  it("the pickup shuts the shell and puts the stop in while the server's settings can't be read, and does nothing else then", async () => {
    writeExecutable(path.join(m.bin, "claude"), "#!/bin/sh\nexit 0\n");
    fs.mkdirSync(path.dirname(m.paths.t3SettingsFile), { recursive: true });
    fs.writeFileSync(m.paths.t3SettingsFile, "{ half-written");
    const calls = [];
    const said = [];
    const look = pickup(calls, { bots: () => bots(), codex: () => ensure({ trial: false }) }, { log: (line) => said.push(line) });
    assert.equal(await look.tick(), null);
    assert.deepEqual(calls, []);
    m.says.version = "bubblewrap 0.9.0";
    assert.equal(await look.tick(), null);
    assert.deepEqual(calls, ["ensureBots", "ensureCodex"]);
    assert.equal(codexStopped(m.paths), true);
    assert.equal(denied(), true);
    calls.length = 0;
    assert.equal(await look.tick(), null);
    assert.deepEqual(calls, [], "once");
    assert.deepEqual(said, [], "a look that ends there, not one that fails there");
  });

  it("the stop goes in while only the PATH the server holds leads to a refused bwrap, and out once the server has the stop's", async () => {
    const old = path.join(m.home, "old");
    writeExecutable(path.join(old, "bwrap"), "#!/bin/sh\nexit 0\n");
    m.paths.sandboxTrials.versionOf = (file) => (file.startsWith(old) ? "bubblewrap 0.9.0" : "bubblewrap 0.13.1");
    empty();
    const calls = [];
    const look = pickup(calls, { codex: () => ensure({ trial: false }) });
    await look.tick();
    const right = serverPath("codex-bots");
    pathHeld("codex-bots", `${codexStopDir(m.paths)}:${old}:${m.bin}`);
    calls.length = 0;
    await look.tick();
    assert.deepEqual(calls, ["ensureCodex", "sync"]);
    assert.equal(serverPath("codex-bots"), codexStopDir(m.paths));
    await look.tick();
    assert.equal(serverPath("codex-bots"), right);
  });

  it("nothing is stopped on a Mac, whatever is said of a bwrap", async () => {
    empty();
    const calls = [];
    const look = pickup(calls, { codex: () => ensure({ trial: false }) }, { mac: true, refusedCodexBwrap: () => ({ file: "/old", version: null, recorded: false }) });
    await look.tick();
    calls.length = 0;
    await look.tick();
    assert.deepEqual(calls, []);
  });

  const bots = () => ensureBotsSettings({ ...m.paths, sandboxTrials: { ...m.paths.sandboxTrials, trial: () => null, relayTrial: () => null, rootTools: null } }, { env: m.env });
  const denied = () => JSON.parse(fs.readFileSync(path.join(m.paths.claudeBotsDir, "settings.json"), "utf8")).permissions.deny.includes("Bash");
  /** The server's settings hold `value` as that instance's PATH, the rest of it as it was. */
  const pathHeld = (id, value) => {
    const now = JSON.parse(fs.readFileSync(m.paths.t3SettingsFile, "utf8"));
    now.providerInstances[id].environment = now.providerInstances[id].environment.map((entry) => (entry.name === "PATH" ? { ...entry, value } : entry));
    fs.writeFileSync(m.paths.t3SettingsFile, JSON.stringify(now));
  };

  it("the pickup reads what the settings it wrote say of the shell: shut on a refused bwrap, and given back when that ends", async () => {
    fs.rmSync(path.join(m.bin, "codex"));
    writeExecutable(path.join(m.bin, "claude"), "#!/bin/sh\nexit 0\n");
    writeExecutable(path.join(m.bin, "socat"), "#!/bin/sh\nexit 0\n");
    empty();
    const calls = [];
    const look = pickup(calls, { bots });
    await look.tick();
    assert.equal(denied(), false);
    m.says.version = "bubblewrap 0.9.0";
    await look.tick();
    assert.equal(denied(), true);
    m.says.version = "bubblewrap 0.13.1";
    calls.length = 0;
    await look.tick();
    assert.deepEqual([calls, denied()], [["ensureBots"], false], "given back by the pickup itself, from the settings' own record");
  });

  it("the pickup shuts the shell while only the PATH the server holds leads to a refused one, and opens it after that PATH is written", async () => {
    fs.rmSync(path.join(m.bin, "codex"));
    writeExecutable(path.join(m.bin, "claude"), "#!/bin/sh\nexit 0\n");
    writeExecutable(path.join(m.bin, "socat"), "#!/bin/sh\nexit 0\n");
    const old = path.join(m.home, "old");
    writeExecutable(path.join(old, "bwrap"), "#!/bin/sh\nexit 0\n");
    m.paths.sandboxTrials.versionOf = (file) => (file.startsWith(old) ? "bubblewrap 0.9.0" : "bubblewrap 0.13.1");
    empty();
    const calls = [];
    let shutAtSync = null;
    const look = createProviderPickup({
      paths: m.paths,
      env: m.env,
      installDirs: [],
      everyMs: 0,
      platform: "linux",
      ensureBots: () => (calls.push("ensureBots"), bots()),
      ensureCodex: () => {},
      sync: async ({ upserts }) => {
        calls.push("sync");
        shutAtSync = denied();
        const now = JSON.parse(fs.readFileSync(m.paths.t3SettingsFile, "utf8"));
        for (const { instanceId, instance } of upserts) now.providerInstances[instanceId] = instance;
        fs.writeFileSync(m.paths.t3SettingsFile, JSON.stringify(now));
      },
    });
    await look.tick();
    assert.equal(denied(), false);
    calls.length = 0;
    // The server's settings hold a PATH that leads to the old one; the one built now does not.
    pathHeld("claude-bots", `${old}:${m.bin}`);
    await look.tick();
    assert.deepEqual(calls, ["ensureBots", "sync", "ensureBots"]);
    assert.equal(shutAtSync, true, "shut before the server's PATH moves");
    assert.equal(denied(), false);
  });
});

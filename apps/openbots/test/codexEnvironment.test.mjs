// One environment for every `codex` OpenBots starts for the Codex Bots (codexBotsConfig.mjs
// codexEnvironment): the server's own, the sandbox check's and both reads of a wrapper's version. A
// stand-in `codex` writes down what it receives in each. The server's part is T3's own code
// (provider-core), so this fails when a T3 update changes what a provider's CLI is started with.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { codexBotsVerify, codexEnvironment, codexProviderEnvironment, codexSandboxTrial, codexSandboxTrialAsync, codexStopDir, codexStopped, ensureCodexBotsConfig, ensureCodexBotsConfigAsync, ownWords, writeCodexStop } from "../src/control/codexBotsConfig.mjs";
import { childAnswer } from "../src/control/childAnswer.mjs";
import { codexVerifyStatus, codexVersionLine, codexVersionLineAsync, writeCodexVerifyStamp } from "../src/control/codexVerify.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { serverEnv } from "../src/env.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { cliVersionLine } from "../src/setup.mjs";
import { scratchDir } from "./scratch.mjs";

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src");
const VENDOR = path.resolve(SRC, "../../../vendor/t3code");
const T3_MERGE = path.join(VENDOR, "packages/provider-core/src/server/instanceEnvironment.ts");
const { mergeProviderInstanceEnvironment, withVendorCliInstallPath } = await import(pathToFileURL(T3_MERGE).href);
const Effect = await import(pathToFileURL(createRequire(T3_MERGE).resolve("effect/Effect")).href);

const root = fs.realpathSync(scratchDir("openbots-codex-env-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));

let machines = 0;
/** A person's home with a tool's install in it, OpenBots' state, and a `codex` first on PATH whose body is `body(install)`. */
function machine(body, { setting = () => ({}), dedicated = true } = {}) {
  const base = path.join(root, `m${(machines += 1)}`);
  const home = path.join(base, "person");
  const state = path.join(base, "state");
  const install = path.join(home, ".corp-tool");
  const bin = path.join(base, "bin");
  for (const dir of [install, state, bin]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(install, "ok"), "");
  const file = path.join(bin, "codex");
  fs.writeFileSync(file, `#!/bin/sh\n${body(install, base)}\n`, { mode: 0o755 });
  // A bwrap OpenBots takes: on Codex's own bundled one there is no check (refusedCodexBwrap.test.mjs).
  fs.writeFileSync(path.join(bin, "bwrap"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const env = { PATH: `${bin}:/usr/bin:/bin`, HOME: home, ...(dedicated ? {} : { OPEN_BOTS_DEDICATED_HOME: "0" }), ...setting(install) };
  const layout = resolveLayout({ dev: true, env: { ...env, OPEN_BOTS_DEV_DIR: state }, home });
  const paths = { ...controlPaths(layout, { home, env }), sandboxTrials: { versionOf: () => "bubblewrap 0.13.1" } };
  fs.mkdirSync(paths.serverHome, { recursive: true });
  return { base, home, install, bin, file, env, paths };
}

/** What T3's server starts this instance's Codex with: the server's environment (supervisor.mjs), T3's own merge, then what its Codex adapter adds. */
async function serverStarts(m) {
  const server = serverEnv({ NODE_PATH: "/runtime/node_modules", HOME: m.paths.serverHome, T3CODE_TELEMETRY_ENABLED: "false" }, m.env);
  const merged = await Effect.runPromise(mergeProviderInstanceEnvironment(codexProviderEnvironment(m.paths, { env: m.env }), server));
  const withInstalls = await Effect.runPromise(withVendorCliInstallPath(merged));
  return { CODEX_INTERNAL_ORIGINATOR_OVERRIDE: "T3 Code", ...withInstalls, CODEX_HOME: m.paths.codexBotsDir };
}
/** What only the server's own process gets, each for the reason codexEnvironment gives. */
const ONLY_THE_SERVERS = ["NODE_PATH", "T3CODE_TELEMETRY_ENABLED", "CODEX_INTERNAL_ORIGINATOR_OVERRIDE"];
/** `value` (a PATH) without the stop's folder, which holds nothing unless a Codex is stopped. */
const withoutStop = (m, value) => value.split(":").filter((dir) => dir !== codexStopDir(m.paths)).join(":");
const runsForServer = async (m) => spawnSync(m.file, ["app-server"], { env: await serverStarts(m), encoding: "utf8" }).status === 0;

/** A wrapper that writes down its whole environment, a file per command. */
const RECORDS = (_install, base) => `/usr/bin/env -0 > "${base}/got-$1-$$"\necho "codex-cli 0.200.0"\n[ "$1" = sandbox ] && [ -e "${base}/fail" ] && exit 1\nexit 0`;
/** Every environment the stand-in got for `command` so far, without what the shell itself sets; read once. */
function received(m, command) {
  return fs
    .readdirSync(m.base)
    .filter((name) => name.startsWith(`got-${command}-`))
    .map((name) => {
      const file = path.join(m.base, name);
      const text = fs.readFileSync(file, "utf8");
      fs.rmSync(file);
      return Object.fromEntries(text.split("\0").filter(Boolean).map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]).filter(([name]) => !["PWD", "SHLVL", "_", "OLDPWD"].includes(name)));
    });
}

describe("what a `codex` is started with", () => {
  // A shell with a bit of everything: a wrapper's own variable and pointer, provider variables, keys, and what the server never gets.
  const FULL = (install) => ({
    CORP_REGION: "north",
    OPEN_BOTS_HOME_POINTERS: "CORP_HOME=.corp-tool",
    OPEN_BOTS_PROVIDER_ENV: "CORP_SWITCH=on",
    ANTHROPIC_API_KEY: "sk-ant-api03-planted-by-a-test-000000",
    LANG: "C.UTF-8",
    TMPDIR: path.join(path.dirname(install), "tmp"),
    CODEX_HOME: path.join(path.dirname(install), ".codex"),
    NODE_OPTIONS: "--no-warnings",
    LD_PRELOAD: "",
    T3CODE_HOME: "/live",
    CLAUDECODE: "1",
    ELECTRON_RUN_AS_NODE: "1",
    APPIMAGE: "/apps/OpenBots.AppImage",
    APPDIR: "/tmp/.mount_x",
    LD_LIBRARY_PATH: "/tmp/.mount_x/usr/lib:/opt/lib",
  });

  it("is the same for the server, the sandbox check and both reads of a wrapper's version", async () => {
    const m = machine(RECORDS, { setting: FULL });
    const wanted = await serverStarts(m);
    assert.equal(spawnSync(m.file, ["app-server"], { env: wanted }).status, 0);
    const [server] = received(m, "app-server");
    for (const name of ONLY_THE_SERVERS) {
      assert.notEqual(server[name], undefined, `${name} is a difference that must stay`);
      delete server[name];
    }
    // The stand-in got it all, and from the right places.
    assert.deepEqual(
      [server.HOME, server.CODEX_HOME, server.TMPDIR, server.CORP_HOME, server.CORP_SWITCH, server.CORP_REGION, server.LD_LIBRARY_PATH],
      [m.paths.serverHome, m.paths.codexBotsDir, fs.realpathSync(path.dirname(m.paths.codexTmpDir)) + path.sep + path.basename(m.paths.codexTmpDir), m.install, "on", "north", "/opt/lib"],
    );
    for (const name of ["NODE_OPTIONS", "LD_PRELOAD", "T3CODE_HOME", "CLAUDECODE", "ELECTRON_RUN_AS_NODE", "APPIMAGE", "APPDIR"]) assert.equal(server[name], undefined, name);
    assert.ok(server.PATH.endsWith(`:${m.paths.serverHome}/.local/bin`), "T3's own install folder is last");

    // The launcher: the version it reads at an ensure, then the check, off its thread and on it.
    // A version is read without the stop's own folder on PATH, and that is all that differs.
    const read = () => ({ ...server, PATH: withoutStop(m, server.PATH) });
    assert.notEqual(read().PATH, server.PATH);
    await ensureCodexBotsConfigAsync(m.paths, { env: m.env });
    assert.deepEqual(received(m, "sandbox"), [server]);
    assert.deepEqual(received(m, "--version"), [read()], "the ensure's read");
    m.env.CORP_REGION = server.CORP_REGION = "south";
    ensureCodexBotsConfig(m.paths, { env: m.env });
    assert.deepEqual(received(m, "sandbox"), [server]);
    assert.deepEqual(received(m, "--version"), [read()], "the ensure's read, on the thread");
    // The verify gate, with a native binary named: the wrapper's `--version` again.
    const native = path.join(m.base, "native", "codex");
    fs.mkdirSync(path.dirname(native));
    fs.copyFileSync("/bin/true", native);
    fs.chmodSync(native, 0o755);
    m.env.OPEN_BOTS_CODEX_NATIVE = server.OPEN_BOTS_CODEX_NATIVE = native;
    writeCodexVerifyStamp(m.paths.controlDir, { binary: native, codexVersion: "0.200.0", checks: 1 });
    codexBotsVerify(m.paths, { env: m.env });
    assert.deepEqual(received(m, "--version"), [read()], "the verify gate's read");
  });

  it("is the same with OpenBots' own HOME turned off: then the server's is the person's", async () => {
    const m = machine(RECORDS, { setting: FULL, dedicated: false });
    assert.equal(spawnSync(m.file, ["app-server"], { env: await serverStarts(m) }).status, 0);
    const [server] = received(m, "app-server");
    for (const name of ONLY_THE_SERVERS) delete server[name];
    assert.deepEqual([server.HOME, server.CORP_HOME], [m.home, undefined]);
    await ensureCodexBotsConfigAsync(m.paths, { env: m.env });
    assert.deepEqual([...received(m, "sandbox"), ...received(m, "--version")], [server, { ...server, PATH: withoutStop(m, server.PATH) }]);
  });

  it("reads the version of a stopped Codex past the stop, which would answer for it", async () => {
    const m = machine(RECORDS);
    const past = () => codexEnvironment(m.paths, { env: m.env, pastStop: true });
    const free = past();
    fs.mkdirSync(m.paths.controlDir, { recursive: true });
    writeCodexStop(m.paths, { file: "/usr/bin/bwrap", version: "0.9.0" });
    assert.ok(!codexEnvironment(m.paths, { env: m.env }).PATH.includes(m.bin));
    assert.ok(past().PATH.split(":").includes(m.bin));
    assert.deepEqual(past(), free, "the very same with the stop and without");
  });
});

// Where a wrapper may look for what it runs, and where the person says it.
const WRAPPERS = {
  "$HOME only": () => 'd="$HOME/.corp-tool"',
  "$CORP_HOME, else $HOME": () => 'd="${CORP_HOME:-$HOME/.corp-tool}"',
  "$CORP_HOME only": () => 'd="${CORP_HOME:-/nowhere}"',
  nothing: (install) => `d="${install}"`,
};
const SETTINGS = {
  "a home pointer": () => ({ OPEN_BOTS_HOME_POINTERS: "CORP_HOME=.corp-tool" }),
  "a shell variable": (install) => ({ CORP_HOME: install }),
  "the provider setting": (install) => ({ OPEN_BOTS_PROVIDER_ENV: `CORP_HOME=${install}` }),
  neither: () => ({}),
};
const STARTS = {
  "$HOME only": [false, false, false, false],
  "$CORP_HOME, else $HOME": [true, true, true, false],
  "$CORP_HOME only": [true, true, true, false],
  nothing: [true, true, true, true],
};
const FINDS = (line) => (install) => `${line(install)}\n[ -e "$d/ok" ] || { echo "corp-tool: no install in $d" >&2; exit 9; }\necho "codex-cli 0.200.0"`;

describe("the sandbox check answers as the server's Codex does", () => {
  for (const [wrapper, line] of Object.entries(WRAPPERS))
    for (const [index, [set, setting]] of Object.entries(SETTINGS).entries()) {
      const starts = STARTS[wrapper][index];
      it(`a wrapper that needs ${wrapper}, with ${set}: ${starts ? "both start" : "neither starts, and it says what to do"}`, async () => {
        const m = machine(FINDS(line), { setting });
        assert.equal(await runsForServer(m), starts, "the server's own");
        const info = await ensureCodexBotsConfigAsync(m.paths, { env: m.env, trialSleep: async () => {} });
        assert.equal(info.sandbox.available, starts, info.sandbox.problem ?? "");
        assert.equal(codexVersionLine(m.file, { wrapper: true, environment: codexEnvironment(m.paths, { env: m.env }) }), starts ? "codex-cli 0.200.0" : null);
        assert.equal(info.sandbox.wrapperStuck, starts ? undefined : true);
        const said = info.problems.filter((problem) => problem.startsWith("Codex sandbox unavailable"));
        assert.equal(said.length, starts ? 0 : 1);
        if (!starts) {
          assert.match(info.sandbox.problem, /^corp-tool: no install in /, "the wrapper's own words");
          assert.match(said[0], /OPEN_BOTS_HOME_POINTERS \(docs\/guide\/install\.md, "A codex that looks for its files in your home"\)$/);
        }
      });
    }

  // The three that this makes "available": each wrapper starts for the server, and in the environment the check had before it didn't.
  const NOW_AVAILABLE = {
    "its own variable only, by a home pointer": [WRAPPERS["$CORP_HOME only"], SETTINGS["a home pointer"]],
    "its own variable only, by the shell": [WRAPPERS["$CORP_HOME only"], SETTINGS["a shell variable"]],
    "a person's home without what breaks it there": [(install) => `[ -e "$HOME/.corp-tool" ] && { echo "corp-tool: bad settings" >&2; exit 8; }\nd="${install}"`, SETTINGS.neither],
  };
  for (const [name, [line, setting]] of Object.entries(NOW_AVAILABLE)) {
    it(`a wrapper that needs ${name} is available only once the sandbox ran: not when it merely starts`, async () => {
      const start = (sandbox) => machine((install) => `${line(install)}\n[ -e "$d/ok" ] || { echo "corp-tool: no install in $d" >&2; exit 9; }\n[ "$1" = sandbox ] && { ${sandbox}; }\necho "codex-cli 0.200.0"`, { setting });
      const look = (m, options = {}) => ensureCodexBotsConfigAsync(m.paths, { env: m.env, trialSleep: async () => {}, ...options });
      const passes = start("exit 0");
      // What the check ran with before: the person's home, the provider setting and PATH alone.
      const before = codexEnvironment(passes.paths, { env: passes.env });
      assert.notEqual(spawnSync(passes.file, ["--version"], { env: { PATH: before.PATH, HOME: passes.home, CODEX_HOME: passes.paths.codexBotsDir } }).status, 0);
      assert.equal(await runsForServer(passes), true);
      const ran = await look(passes);
      assert.deepEqual([ran.sandbox.available, ran.sandbox.problem], [true, null]);

      for (const [sandbox, says] of [['echo "bwrap: No permissions to create a new namespace" >&2; exit 1', /^bwrap: No permissions/], ["exit 101", /^exit 101$/], ["kill -9 $$", /^exit SIGKILL$/]]) {
        const m = start(sandbox);
        assert.equal(await runsForServer(m), true, "it starts");
        const info = await look(m);
        assert.equal(info.sandbox.available, false, sandbox);
        assert.match(info.sandbox.problem, says);
        assert.equal(info.sandbox.wrapperStuck, undefined, "it does start: the sandbox is what failed");
        assert.equal((await look(m, { trial: false })).sandbox.available, false, "nor at the next look");
      }
      // One that never answers: the run is ended, and an ended run is no pass.
      const hangs = start("exec sleep 30");
      const timedOut = await look(hangs, { trialRun: (file, args, options) => childAnswer(file, args, { ...options, timeout: 150, killAfterMs: 100, pipeGraceMs: 50 }) });
      assert.deepEqual([timedOut.sandbox.available, timedOut.sandbox.problem], [false, "exit SIGTERM"]);
    });
  }

  it("runs again by itself once the folder a pointer names is there: at the periodic look, not only at a restart", async () => {
    const m = machine(FINDS(WRAPPERS["$CORP_HOME, else $HOME"]), { setting: SETTINGS["a home pointer"] });
    const away = `${m.install}-away`;
    const look = (options = {}) => ensureCodexBotsConfigAsync(m.paths, { env: m.env, trial: false, trialSleep: async () => {}, ...options });
    fs.renameSync(m.install, away);
    assert.equal((await look({ trial: true })).sandbox.available, false);
    fs.renameSync(away, m.install);
    assert.equal((await look()).sandbox.available, true, "a failure under another environment doesn't answer for this one");
    // And the other way: a pass doesn't outlive the folder it needed.
    fs.renameSync(m.install, away);
    assert.equal(await runsForServer(m), false);
    assert.equal((await look()).sandbox.available, false);
  });

  it("is the sandbox's own failure when the wrapper does start: no word of pointers", async () => {
    const m = machine(() => '[ "$1" = sandbox ] && { echo "bwrap: No permissions to create a new namespace" >&2; exit 1; }\necho "codex-cli 0.200.0"');
    const info = await ensureCodexBotsConfigAsync(m.paths, { env: m.env, trialSleep: async () => {} });
    assert.deepEqual([info.sandbox.available, info.sandbox.problem, info.sandbox.wrapperStuck], [false, "bwrap: No permissions to create a new namespace", undefined]);
    assert.ok(!info.problems.some((problem) => problem.includes("OPEN_BOTS_HOME_POINTERS")));
  });

  it("says nothing of pointers where the Bots have the person's own home", () => {
    const m = machine(() => "exit 9", { dedicated: false });
    const info = ensureCodexBotsConfig(m.paths, { env: m.env, trialRun: () => ({ status: 9, stderr: "no\n" }) });
    assert.deepEqual([info.sandbox.available, info.sandbox.wrapperStuck], [false, undefined]);
  });
});

describe("a pass of the sandbox check", () => {
  // The first look at a computer puts the stop in place where no bubblewrap is fit; that alone must not ask the Codex again.
  for (const [what, version, checks] of [["a bubblewrap OpenBots takes", "bubblewrap 0.13.1", 1], ["one that is too old, so the Codex is stopped", "bubblewrap 0.9.0", 0]])
    it(`with ${what}: a wrapper is asked its version once and checked ${checks === 1 ? "once" : "never"}, over every look within 30 s`, async () => {
      const m = machine(RECORDS);
      m.paths.sandboxTrials = { versionOf: () => version };
      const runs = { "--version": 0, sandbox: 0 };
      for (const trial of [false, true, false, false]) {
        await ensureCodexBotsConfigAsync(m.paths, { env: m.env, trial });
        ensureCodexBotsConfig(m.paths, { env: m.env, trial: false });
        for (const command of Object.keys(runs)) runs[command] += received(m, command).length;
      }
      assert.equal(codexStopped(m.paths), checks === 0);
      assert.deepEqual(runs, { "--version": 1, sandbox: checks });
    });
  it("is not run again when the stop goes: the environment is the one it passed with", async () => {
    const m = machine(RECORDS);
    let version = "bubblewrap 0.13.1";
    m.paths.sandboxTrials = { versionOf: () => version };
    const look = async (trial = false) => (await ensureCodexBotsConfigAsync(m.paths, { env: m.env, trial }), received(m, "sandbox").length);
    assert.equal(await look(true), 1);
    version = "bubblewrap 0.9.0";
    assert.deepEqual([await look(), codexStopped(m.paths)], [0, true]);
    version = "bubblewrap 0.13.1";
    assert.deepEqual([await look(), await look(), codexStopped(m.paths)], [0, 0, false]);
  });

  it("stands for the environment it ran with only: any variable, the home, a pointer or PATH makes it another check", async () => {
    const m = machine(() => "exit 0");
    const codex = { path: m.file, realpath: m.file, wrapper: true };
    const base = codexEnvironment(m.paths, { env: { ...m.env, CORP_HOME: m.install } });
    let runs = 0;
    const answer = { status: 0, stderr: "" };
    const check = (environment) => {
      const before = runs;
      codexSandboxTrial({ codex, environment, configHash: "keyed", run: () => ((runs += 1), answer), sleep: () => {} });
      return runs - before;
    };
    assert.deepEqual([check(base), check(base), check(Object.fromEntries(Object.entries(base).reverse()))], [1, 0, 0]);
    for (const change of [{ HOME: m.home }, { CORP_HOME: "/elsewhere" }, { CODEX_HOME: m.base }, { TMPDIR: "/other" }, { PATH: `${base.PATH}:/opt` }, { NEW_ONE: "1" }]) {
      assert.deepEqual([check({ ...base, ...change }), check({ ...base, ...change })], [1, 0], JSON.stringify(change));
    }
    const { CORP_HOME: _gone, ...less } = base;
    assert.equal(check(less), 1, "a variable taken away");
    assert.equal(await codexSandboxTrialAsync({ codex, environment: base, configHash: "keyed", run: async () => assert.fail("the pass stands") }), null);
  });
});

describe("the words of a failed check", () => {
  const KEY = "sk-ant-api03-planted-by-a-test-000000";
  const environment = {
    ANTHROPIC_API_KEY: KEY,
    CORP_PASSWD: "hunter2-planted",
    CORP_AUTH: "plain words planted",
    CORP_URL: "https://ada:p%40ss-planted@proxy.example/x",
    CORP_TOKEN_FILE: SRC,
    CORP_HOME: "/opt/corp-tool",
    SHORT_KEY: "1",
  };

  it("are the wrapper's own: no secret of the environment it was given, in no spelling", () => {
    const said = (line) => ownWords(line, environment);
    assert.equal(said(`bad key ${KEY}, login hunter2-planted or plain words planted`), "bad key [redacted], login [redacted] or [redacted]");
    for (const line of [`proxy ${environment.CORP_URL} refused`, "proxy ada:p%40ss-planted refused", "proxy p@ss-planted refused"]) assert.equal(said(line), "proxy [redacted] refused");
    assert.equal(said("Bearer abcdefghijklmnop and ghp_abcdefghijklmnopqrstuvwxyz0123456789"), "Bearer [redacted] and [redacted]", "one it wasn't given");
    assert.equal(said(`no install in /opt/corp-tool, ${SRC} is there, line 1`), `no install in /opt/corp-tool, ${SRC} is there, line 1`, "what helps stays");
    // A key across the cut is taken out before the cut.
    const long = said(`${"x".repeat(290)} ${KEY}`);
    assert.ok(!long.includes("sk-ant") && long.length <= 301, long);
  });

  it("the short names of a secret count as whole words only: a folder, a search path or a switch stays readable", () => {
    const value = "plain-planted-words";
    for (const name of ["PAT", "GH_PAT", "PAT_GITHUB", "CORP_PAT_FILE", "gh_pat", "PASSPHRASE", "SSH_PASSPHRASE", "DSN", "DATABASE_DSN", "DB_PWD", "MYSQL_PWD", "PWD_DB", "CORP_PWD_1"]) assert.equal(ownWords(`said ${value} here`, { [name]: value }), "said [redacted] here", name);
    for (const name of ["PATH", "GOPATH", "CORP_PATH", "PATTERN", "PWD", "OLDPWD", "GLIBC_COMPAT", "COMPAT", "CORP_PATCH", "DSNAME"]) assert.equal(ownWords(`said ${value} here`, { [name]: value }), `said ${value} here`, name);
  });

  it("reach the app, the launcher's file and its log without one, though the wrapper prints its whole environment", async () => {
    const m = machine(() => '/usr/bin/env | tr "\\n" " " >&2\nexit 7', { setting: () => ({ ANTHROPIC_API_KEY: KEY, CORP_PASSWD: "hunter2-planted" }) });
    const info = await ensureCodexBotsConfigAsync(m.paths, { env: m.env, trialSleep: async () => {} });
    assert.equal(info.sandbox.available, false);
    assert.match(info.sandbox.problem, /\S/);
    const everywhere = [JSON.stringify(info), ...fs.readdirSync(m.paths.controlDir).map((name) => path.join(m.paths.controlDir, name)).filter((file) => fs.statSync(file).isFile()).map((file) => fs.readFileSync(file, "utf8"))];
    assert.equal(everywhere.some((text) => text.includes("planted")), false);
    // On the thread, and an error's own message.
    const codex = { path: m.file, realpath: m.file, wrapper: true };
    assert.equal(codexSandboxTrial({ codex, environment: { ...codexEnvironment(m.paths, { env: m.env }) }, configHash: "error", sleep: () => {}, run: () => ({ status: null, error: new Error(`spawn failed with ${KEY}`) }) }), "spawn failed with [redacted]");
  });
});

describe("setup's look at a CLI, before OpenBots' own home is there", () => {
  const person = () => {
    const base = path.join(root, `setup${(machines += 1)}`);
    const home = path.join(base, "home");
    fs.mkdirSync(home, { recursive: true });
    return { base, home, env: { HOME: home, PATH: "/usr/bin:/bin", CODEX_HOME: path.join(home, ".codex"), CLAUDE_CONFIG_DIR: path.join(home, ".claude") } };
  };

  it("gives a native program an empty home that goes again, and nothing of the person's", () => {
    for (const command of ["codex", "claude"]) {
      const { base, env, home } = person();
      const file = path.join(base, command);
      fs.writeFileSync(file, "\x7fELF stand-in", { mode: 0o755 });
      let given;
      const run = (_file, args, options) => {
        given = options.env;
        assert.deepEqual(args, ["--version"]);
        assert.deepEqual(fs.readdirSync(given.HOME), []);
        return { status: 0, stdout: "1.2.3 (stand-in)\n" };
      };
      assert.equal(cliVersionLine(command, file, { env, run }), "1.2.3 (stand-in)");
      assert.ok(!JSON.stringify(given).includes(home), JSON.stringify(given));
      assert.deepEqual([given.CODEX_HOME, given.CLAUDE_CONFIG_DIR], [given.HOME, given.HOME]);
      assert.equal(fs.existsSync(given.HOME), false);
    }
  });

  /** An npm install of `name` as npm lays it out: the package, its bin linked from `<prefix>/bin`. */
  const npmInstalled = (base, command, name, bin, text) => {
    const pkg = path.join(base, "prefix", "lib", "node_modules", ...name.split("/"));
    const script = path.join(pkg, bin);
    fs.mkdirSync(path.dirname(script), { recursive: true });
    fs.mkdirSync(path.join(base, "prefix", "bin"), { recursive: true });
    fs.writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ name, version: "0.200.0", type: "module", bin: { [command]: bin } }));
    fs.writeFileSync(script, text, { mode: 0o755 });
    const link = path.join(base, "prefix", "bin", command);
    fs.symlinkSync(path.relative(path.dirname(link), script), link);
    return { pkg, script, link };
  };
  const TELLS = '#!/usr/bin/env node\nconsole.log(`1.2.3 ${process.env.HOME}`);\n';
  const NPM = [["codex", "@openai/codex", "bin/codex.js"], ["claude", "@anthropic-ai/claude-code", "cli.js"]];

  it("gives the CLI's own npm launcher the empty home too, through npm's link and by its own path, with no node on PATH", () => {
    for (const [command, name, bin] of NPM) {
      const { base, env, home } = person();
      const { script, link } = npmInstalled(base, command, name, bin, TELLS);
      for (const file of [link, script]) {
        const said = cliVersionLine(command, file, { env: { ...env, PATH: "/nowhere" } });
        assert.match(said, /^1\.2\.3 \//, `${file} ran`);
        assert.ok(!said.includes(home), said);
      }
    }
  });

  it("leaves everything that only looks like it the person's: another package, a script beside it, a shell script, and a link to each", () => {
    for (const [command, name, bin] of NPM) {
      const kinds = {
        "another package": (base) => npmInstalled(base, command, "@corp/cli", bin, TELLS).link,
        "the package's name in another CLI's": (base) => npmInstalled(base, command, name === "@openai/codex" ? "@anthropic-ai/claude-code" : "@openai/codex", bin, TELLS).link,
        "another file of the package": (base) => {
          const { pkg, link } = npmInstalled(base, command, name, bin, TELLS);
          fs.writeFileSync(path.join(pkg, "mine.js"), TELLS, { mode: 0o755 });
          fs.rmSync(link);
          fs.symlinkSync(path.join(pkg, "mine.js"), link);
          return link;
        },
        "a shell script in its place": (base) => npmInstalled(base, command, name, bin, '#!/bin/sh\necho "1.2.3 $HOME"\n').link,
        "a wrapper script": (base) => {
          const file = path.join(base, command);
          fs.writeFileSync(file, '#!/bin/sh\necho "1.2.3 $HOME"\n', { mode: 0o755 });
          return file;
        },
      };
      for (const [kind, make] of Object.entries(kinds)) {
        const { base, env, home } = person();
        const file = make(base);
        const link = path.join(base, "elsewhere", command);
        fs.mkdirSync(path.dirname(link));
        fs.symlinkSync(file, link);
        const PATH = `${path.dirname(process.execPath)}:${env.PATH}`;
        for (const each of [file, link]) assert.equal(cliVersionLine(command, each, { env: { ...env, PATH } }), `1.2.3 ${home}`, `${command}: ${kind}`);
      }
    }
  });

  it("leaves a version manager's shim the person's: a binary that finds the tool through their home", () => {
    for (const command of ["codex", "claude"]) {
      const { base, env, home } = person();
      const homes = [];
      const run = (_file, _args, options) => (homes.push(options.env.HOME === home), { status: 0, stdout: "x\n" });
      const at = (name) => {
        const file = path.join(base, name);
        fs.writeFileSync(file, "\x7fELF stand-in", { mode: 0o755 });
        return file;
      };
      const shim = path.join(base, "bin", command);
      fs.mkdirSync(path.dirname(shim));
      for (const manager of ["volta-shim", "mise"]) {
        fs.rmSync(shim, { force: true });
        fs.symlinkSync(at(manager), shim);
        cliVersionLine(command, shim, { env, run });
      }
      // The tool itself, as its installers and releases name it.
      for (const own of command === "codex" ? ["codex-x86_64-unknown-linux-musl", "0.200.0"] : ["claude.exe", "2.1.300"]) {
        fs.rmSync(shim, { force: true });
        fs.symlinkSync(at(own), shim);
        cliVersionLine(command, shim, { env, run });
      }
      assert.deepEqual(homes, [true, true, false, false], command);
    }
  });

  it("leaves a wrapper the person's: it finds what it runs through it", () => {
    const { base, env, home } = person();
    fs.writeFileSync(path.join(home, "ok"), "");
    const file = path.join(base, "codex");
    fs.writeFileSync(file, '#!/bin/sh\n[ -e "$HOME/ok" ] && echo "codex-cli 0.200.0"\n', { mode: 0o755 });
    assert.equal(cliVersionLine("codex", file, { env }), "codex-cli 0.200.0");
    // A program that isn't a script, which the person says is a wrapper by naming the real binary.
    fs.writeFileSync(file, "\x7fELF stand-in", { mode: 0o755 });
    const homes = [];
    const run = (_file, _args, options) => (homes.push(options.env.HOME), { status: 0, stdout: "x\n" });
    cliVersionLine("codex", file, { env: { ...env, OPEN_BOTS_CODEX_NATIVE: "/opt/codex" }, run });
    assert.deepEqual(homes, [home]);
  });
});

describe("no way to start a Codex with the person's home by leaving something out", () => {
  it("refuses a wrapper without an environment of its own, in each function", async () => {
    const m = machine(RECORDS);
    const codex = { path: m.file, realpath: m.file, wrapper: true };
    const whole = codexEnvironment(m.paths, { env: m.env });
    for (const name of ["HOME", "CODEX_HOME", "PATH"]) {
      const { [name]: _left, ...environment } = whole;
      const refused = new RegExp(`${name} is missing`);
      assert.throws(() => codexVersionLine(m.file, { wrapper: true, environment }), refused);
      await assert.rejects(codexVersionLineAsync(m.file, { wrapper: true, environment }), refused);
      assert.throws(() => codexSandboxTrial({ codex, environment }), refused);
      await assert.rejects(codexSandboxTrialAsync({ codex, environment }), refused);
      assert.throws(() => codexVerifyStatus(m.paths.controlDir, codex, { environment }), refused);
    }
    assert.throws(() => codexVerifyStatus(m.paths.controlDir, codex), /HOME is missing/);
    assert.deepEqual([...received(m, "sandbox"), ...received(m, "--version")], []);
  });

  // The functions that start a CLI here: none may name the home by itself. `os.homedir()` stays where a path is only worked out.
  const START = /\b(?:spawn|spawnSync|execFile|execFileSync|childAnswer|spawnAnswer|spawnOutput)\s*\(|\brun\s*=\s*(?:spawn|exec|child)/u;
  const HOMES = /os\.homedir\(\)|process\.env\.HOME\b/u;
  /** Each top-level function (or arrow) of `text` that both starts something and names the person's home. */
  const problems = (text) =>
    text
      .replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gmu, "")
      .split(/^(?=(?:export )?(?:async )?(?:function|const)\b)/mu)
      .filter((part) => START.test(part) && HOMES.test(part))
      .map((part) => part.split("\n")[0]);

  it("holds for all of the launcher's control code, and for setup's version read", () => {
    const files = fs.readdirSync(path.join(SRC, "control"), { recursive: true }).filter((name) => name.endsWith(".mjs"));
    assert.ok(files.length > 50, `${files.length} files read`);
    assert.deepEqual(files.flatMap((name) => problems(fs.readFileSync(path.join(SRC, "control", name), "utf8")).map((line) => `${name}: ${line}`)), []);
    const setup = fs.readFileSync(path.join(SRC, "setup.mjs"), "utf8");
    assert.deepEqual(problems(setup).filter((line) => /version/iu.test(line)), []);
    assert.equal(setup.match(/encoding: "utf8", timeout: 15_000/gu).length, 1, "one place in setup asks a CLI its version");
    assert.equal(problems("export function versionLine(file, { home = os.homedir(), run = spawnSync } = {}) {\n  return run(file);\n}\n").length, 1, "and it finds one");
  });
});

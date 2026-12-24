// Connected apps on an older Linux with no container (executorCompat.mjs): the pinned release,
// checked by sha256, then its executables patched to load OpenBots' own glibc 2.36 before the
// trial; the decision (glibc × the switch × the architecture), the words setup and status say.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { compatLine, executorCompat, executorHostProblem, executorStatus } from "../src/control/executor.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { compatTools, compatTrial, interpreterFiles, patchExecutorTree, systemLibDirs } from "../src/executorCompat.mjs";
import { compatWords, managedRuntime } from "../src/executorCli.mjs";
import { scratchDir } from "./scratch.mjs";
import { baseEnv, cli } from "./standInServer.mjs";
import { ensureExecutorRuntime, executorRuntimeDir, installedExecutorRuntime } from "../src/executorFetch.mjs";
import { resolveLayout } from "../src/paths.mjs";

const VERSION = "9.9.9-test.1";
const KEY = "linux-x64";
const sha = (buffer) => crypto.createHash("sha256").update(buffer).digest("hex");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-executor-compat-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));

/** A minimal ELF64 LE header with `phnum` program headers of the given types (enough for hasInterpreter). */
function elf(types) {
  const phentsize = 56;
  const buffer = Buffer.alloc(64 + phentsize * types.length + 16);
  buffer.writeUInt32BE(0x7f454c46, 0);
  buffer[4] = 2; // 64-bit
  buffer[5] = 1; // little-endian
  buffer.writeBigUInt64LE(64n, 32);
  buffer.writeUInt16LE(phentsize, 54);
  buffer.writeUInt16LE(types.length, 56);
  types.forEach((type, i) => buffer.writeUInt32LE(type, 64 + i * phentsize));
  return buffer;
}

/** A release like Executor's: `executor` and a workerd with an interpreter, a static program, a script and a data file. */
function makeArchive() {
  const src = fs.mkdtempSync(path.join(root, "src-"));
  const pkg = path.join(src, "package");
  const workerd = path.join(pkg, "runtime", "node_modules", "@cloudflare", "workerd-linux-64", "bin");
  fs.mkdirSync(workerd, { recursive: true });
  fs.writeFileSync(path.join(pkg, "executor"), elf([6, 3, 1]), { mode: 0o755 });
  fs.writeFileSync(path.join(workerd, "workerd"), elf([3, 1]), { mode: 0o755 });
  fs.writeFileSync(path.join(pkg, "runtime", "static-tool"), elf([1, 1]), { mode: 0o755 });
  fs.writeFileSync(path.join(pkg, "runtime", "hook.sh"), "#!/bin/sh\necho hi\n".padEnd(200, " "), { mode: 0o755 });
  fs.writeFileSync(path.join(pkg, "README.md"), "x".repeat(500));
  const file = path.join(root, `archive-${crypto.randomBytes(3).toString("hex")}.tgz`);
  assert.equal(spawnSync("tar", ["-czf", file, "-C", src, "package"]).status, 0);
  return { file, bytes: fs.readFileSync(file) };
}

describe("apps on an older Linux: the decision", () => {
  it("runs with OpenBots' own libraries on Linux x64/arm64 with a glibc older than 2.35, never elsewhere", () => {
    assert.deepEqual(executorCompat({ glibc: "2.26", env: {}, arch: "x64", platform: "linux" }), { glibc: "2.26" });
    assert.deepEqual(executorCompat({ glibc: "2.34", env: {}, arch: "arm64", platform: "linux" }), { glibc: "2.34" });
    assert.equal(executorCompat({ glibc: "2.35", env: {}, arch: "x64", platform: "linux" }), null, "new enough: native");
    assert.equal(executorCompat({ glibc: "2.39", env: {}, arch: "x64", platform: "linux" }), null);
    assert.equal(executorCompat({ glibc: null, env: {}, arch: "x64", platform: "linux" }), null, "musl or unknown: never");
    assert.equal(executorCompat({ glibc: "2.26", env: {}, arch: "riscv64", platform: "linux" }), null, "no pinned glibc for it");
    assert.equal(executorCompat({ glibc: "2.26", env: {}, arch: "x64", platform: "darwin" }), null);
    assert.equal(executorCompat({ glibc: "2.26", env: { OPEN_BOTS_EXECUTOR_COMPAT: "0" }, arch: "x64", platform: "linux" }), null, "turned off");
    assert.deepEqual(executorCompat({ glibc: "2.39", env: { OPEN_BOTS_EXECUTOR_COMPAT: "1" }, arch: "x64", platform: "linux" }), { glibc: "2.39" }, "forced (QA)");
  });

  it("an old glibc is a host problem only when the compat libraries can't stand in", () => {
    assert.equal(executorHostProblem({ glibc: "2.26", compat: true }), null);
    assert.equal(executorHostProblem({ glibc: "2.26", compat: false }), "Connected apps need a newer system (glibc 2.35+); this machine has glibc 2.26");
    assert.match(executorHostProblem({ glibc: null, musl: true, compat: false }), /musl/);
  });

  it("says one plain line, with the system's glibc, and no Executor or T3 in it", () => {
    assert.equal(compatLine("2.26"), "Apps run with OpenBots' own system libraries on this computer (its glibc 2.26 is older than they need).");
    assert.equal(compatWords({ glibc: "2.26" }), "running with OpenBots' own system libraries (this system's glibc 2.26 is older than they need)");
    assert.equal(compatWords(null), null);
    for (const text of [compatLine("2.26"), compatWords({ glibc: "2.26" })]) assert.doesNotMatch(text, /Executor|T3|thread/);
  });

  it("GET /v1/executor has no compat line while nothing is set up", async () => {
    const paths = controlPaths(resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: path.join(root, "status-state") } }));
    assert.equal((await executorStatus(paths, { hostProblem: null, compat: { glibc: "2.26" } })).compat, undefined, "not set up: no field yet");
  });
});

describe("apps on an older Linux: the patched release", () => {
  it("finds every ELF executable with an interpreter, and only those", () => {
    const dir = fs.mkdtempSync(path.join(root, "scan-"));
    fs.mkdirSync(path.join(dir, "a", "b"), { recursive: true });
    fs.writeFileSync(path.join(dir, "executor"), elf([6, 3]));
    fs.writeFileSync(path.join(dir, "a", "b", "workerd"), elf([3]));
    fs.writeFileSync(path.join(dir, "a", "static"), elf([1]));
    fs.writeFileSync(path.join(dir, "a", "big-endian"), Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 2]), Buffer.alloc(200)]));
    fs.writeFileSync(path.join(dir, "a", "text"), "x".repeat(300));
    assert.deepEqual(interpreterFiles(dir), ["a/b/workerd", "executor"]);
  });

  it("patches each to the glibc tree first, then the system's own lib dirs, and refuses a release without executor", () => {
    const dir = fs.mkdtempSync(path.join(root, "patch-"));
    fs.writeFileSync(path.join(dir, "executor"), elf([3]));
    fs.mkdirSync(path.join(dir, "bin"));
    fs.writeFileSync(path.join(dir, "bin", "git"), elf([3]));
    const calls = [];
    const patched = patchExecutorTree(dir, { glibc: "/s/compat/glibc", patchelf: "/s/tools/patchelf", patch: (...args) => calls.push(args) });
    assert.deepEqual(patched, ["bin/git", "executor"]);
    assert.deepEqual(calls.map(([patchelf, glibc, file, { libDirs }]) => [patchelf, glibc, path.relative(dir, file), libDirs[0]]), [
      ["/s/tools/patchelf", "/s/compat/glibc", "bin/git", "/lib64"],
      ["/s/tools/patchelf", "/s/compat/glibc", "executor", "/lib64"],
    ]);
    assert.deepEqual(systemLibDirs("x64"), ["/lib64", "/usr/lib64", "/lib/x86_64-linux-gnu", "/usr/lib/x86_64-linux-gnu"]);
    fs.rmSync(path.join(dir, "executor"));
    assert.throws(() => patchExecutorTree(dir, { glibc: "/g", patchelf: "/p", patch: () => {} }), /no dynamically linked `executor`/);
    assert.throws(() => patchExecutorTree(fs.mkdtempSync(path.join(root, "bad-")), { glibc: "/g", patchelf: "/p", patch: () => {} }), /no dynamically linked/);
  });

  it("checks the archive's sha256 before anything is patched, patches in staging, tries it, installs it apart from the native copy", async () => {
    const { file, bytes } = makeArchive();
    const paths = { root: path.join(root, "state"), executorDir: path.join(root, "state", "executor") };
    const cache = fs.mkdtempSync(path.join(root, "cache-"));
    fs.chmodSync(cache, 0o700);
    const pin = { version: VERSION, sumsSha256: "0".repeat(64), archives: { [KEY]: { sha256: sha(bytes), size: bytes.length } } };
    const compat = { glibc: "/s/compat/glibc-bookworm-x64", patchelf: "/s/tools/patchelf" };
    const order = [];
    const options = { pin, key: KEY, cache, offline: file, compat, patchTree: (dir, given) => (order.push(["patch", given]), patchExecutorTree(dir, { ...given, patch: () => {} })), trial: (binary) => order.push(["trial", path.basename(path.dirname(binary)).startsWith(".executor-staging-")]) };

    const bad = { ...pin, archives: { [KEY]: { sha256: "1".repeat(64), size: bytes.length } } };
    await assert.rejects(ensureExecutorRuntime(paths, { ...options, pin: bad }), /sha256/);
    assert.deepEqual(order, [], "a bad checksum patches nothing");

    const installed = await ensureExecutorRuntime(paths, options);
    assert.deepEqual(order, [["patch", compat], ["trial", true]], "patched, then tried, both in staging");
    assert.equal(installed.dir, executorRuntimeDir(paths, { version: VERSION, key: KEY }, compat.glibc));
    assert.match(installed.dir, /-glibc-compat$/);
    assert.equal(installed.compat, compat.glibc);
    assert.notEqual(installedExecutorRuntime(paths, { version: VERSION, key: KEY, sha256: sha(bytes) }, compat.glibc), null);
    assert.equal(installedExecutorRuntime(paths, { version: VERSION, key: KEY, sha256: sha(bytes) }), null, "never taken for the native copy");
    assert.equal(installedExecutorRuntime(paths, { version: VERSION, key: KEY, sha256: sha(bytes) }, "/another/glibc"), null, "nor for another glibc tree");
    const again = await ensureExecutorRuntime(paths, options);
    assert.equal(again.installed, false);
    assert.equal(order.length, 2, "installed once");
  });

  it("a trial that fails installs nothing", async () => {
    const { file, bytes } = makeArchive();
    const paths = { root: path.join(root, "state-2"), executorDir: path.join(root, "state-2", "executor") };
    const cache = fs.mkdtempSync(path.join(root, "cache-"));
    fs.chmodSync(cache, 0o700);
    const pin = { version: VERSION, sumsSha256: "0".repeat(64), archives: { [KEY]: { sha256: sha(bytes), size: bytes.length } } };
    await assert.rejects(
      ensureExecutorRuntime(paths, { pin, key: KEY, cache, offline: file, compat: { glibc: "/g", patchelf: "/p" }, patchTree: () => ["executor"], trial: () => { throw new Error("app runtime didn't start"); } }),
      /app runtime didn't start/,
    );
    assert.deepEqual(fs.readdirSync(path.join(paths.executorDir, "runtime")), []);
  });

  it("the trial needs the pinned version from executor and a start from workerd", async () => {
    const dir = fs.mkdtempSync(path.join(root, "trial-"));
    fs.writeFileSync(path.join(dir, "executor"), elf([3]));
    fs.mkdirSync(path.join(dir, "rt"));
    fs.writeFileSync(path.join(dir, "rt", "workerd"), elf([3]));
    const want = { version: VERSION };
    const ok = (file) => (path.basename(file) === "executor" ? { status: 0, stdout: `executor v${VERSION}\n` } : { status: 0, stdout: "workerd 2026-09-18\n" });
    await compatTrial(path.join(dir, "executor"), want, { run: ok });
    await assert.rejects(compatTrial(path.join(dir, "executor"), want, { run: (file) => (path.basename(file) === "executor" ? ok(file) : { status: 1, stdout: "", stderr: "/lib64/libm.so.6: version `GLIBC_2.27' not found" }) }), /app runtime didn't start .*GLIBC_2\.27/);
    await assert.rejects(compatTrial(path.join(dir, "executor"), want, { run: () => ({ status: 1, stdout: "", stderr: "boom" }) }), /didn't start with OpenBots' system libraries: boom/);
  });

  it("the glibc tree and patchelf are the server's, fetched once by sha256 only when missing", async () => {
    const paths = { root: path.join(root, "tools-state") };
    const fetched = [];
    const fetchGlibc = async (dir) => {
      fetched.push("glibc");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "ld-linux-x86-64.so.2"), "");
      fs.writeFileSync(path.join(dir, "ld-linux-aarch64.so.1"), "");
    };
    const fetchTool = async (dir) => {
      fetched.push("patchelf");
      fs.mkdirSync(path.join(dir, "bin"), { recursive: true });
      fs.writeFileSync(path.join(dir, "bin", "patchelf"), "");
      return path.join(dir, "bin", "patchelf");
    };
    const said = [];
    const tools = await compatTools(paths, { env: {}, arch: "x64", fetchGlibc, fetchTool, log: (line) => said.push(line) });
    assert.equal(tools.glibc, path.join(paths.root, "compat", "glibc-bookworm-x64"));
    assert.match(tools.patchelf, /tools\/patchelf-[^/]+\/bin\/patchelf$/);
    assert.deepEqual(fetched, ["glibc", "patchelf"]);
    assert.ok(said.some((line) => /glibc 2\.36 from Debian bookworm .*pinned by sha256/.test(line)), said.join("\n"));
    await compatTools(paths, { env: {}, arch: "x64", fetchGlibc, fetchTool });
    assert.deepEqual(fetched, ["glibc", "patchelf"], "nothing fetched the second time");
    await assert.rejects(compatTools(paths, { env: { OPEN_BOTS_GLIBC_DIR: path.join(root, "nowhere") }, arch: "x64" }), /OPEN_BOTS_GLIBC_DIR=.* has no ld-linux/);
  });

  it("the launcher's runtime step asks for the tools only when this system needs them", async () => {
    const seen = [];
    const ensure = async (_paths, options) => seen.push(options.compat);
    const tools = async () => ({ glibc: "/g", patchelf: "/p" });
    await managedRuntime({ root }, { compat: { glibc: "2.26" }, tools, ensure });
    await managedRuntime({ root }, { compat: null, tools: () => assert.fail("not fetched on a new system"), ensure });
    assert.deepEqual(seen, [{ glibc: "/g", patchelf: "/p" }, null]);
  });
});

describe("`openbots status` on an older Linux", () => {
  it("says which system libraries the apps run with only with --verbose; the exit code and --json are as before", async () => {
    const { setUpExecutor } = await import("../src/executorCli.mjs");
    const base = scratchDir("openbots-compat-status-");
    const state = path.join(base, "state");
    setUpExecutor(controlPaths(resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: state } })), { port: 45998 });
    const env = { ...baseEnv(), HOME: base, OPEN_BOTS_HOME: state, OPEN_BOTS_DEV_DIR: path.join(base, "dev"), OPEN_BOTS_EXECUTOR_COMPAT: "1" };
    const plain = await cli(["status"], env);
    assert.equal(plain.status, 1, plain.stderr);
    assert.doesNotMatch(plain.stdout, /system libraries|glibc/);
    const verbose = await cli(["status", "--verbose"], env);
    assert.equal(verbose.status, 1);
    assert.match(verbose.stdout, /^\[openbots\] apps: stopped; they run with OpenBots' own system libraries here \(glibc [\d.]+\)$/m);
    const json = await cli(["status", "--json"], env);
    assert.equal(json.status, 1);
    assert.deepEqual(Object.keys(JSON.parse(json.stdout)), Object.keys(JSON.parse((await cli(["status", "--json", "--verbose"], env)).stdout)));
  });
});

describe("apps on an older Linux: supervised like the native one", () => {
  it("the sidecar starts the patched runtime, a restart for new origins runs it again, and stop ends it", async () => {
    const { setUpExecutor } = await import("../src/executorCli.mjs");
    const { sidecarStatus, startSidecar, stopSidecar } = await import("../src/control/executorSidecar.mjs");
    const paths = controlPaths(resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: path.join(root, "sidecar-state") } }));
    const { config } = setUpExecutor(paths, { port: 45999 });
    const dir = path.join(paths.executorDir, "runtime", `${VERSION}-${KEY}-glibc-compat`);
    fs.mkdirSync(dir, { recursive: true });
    const binary = path.join(dir, "executor");
    fs.writeFileSync(binary, "#!/bin/sh\nexec sleep 300\n", { mode: 0o755 });
    const sidecarConfig = path.join(paths.executorDir, "run", "sidecar.json");
    try {
      const first = await startSidecar(paths, { runtime: { dir, binary, compat: "/g" }, timeoutMs: 0 });
      assert.equal(first.started, true);
      const saved = JSON.parse(fs.readFileSync(sidecarConfig, "utf8"));
      assert.equal(saved.command, binary);
      assert.deepEqual(saved.runtime, { dir, binary, compat: "/g" });
      assert.equal(saved.env.EXECUTOR_PORT, "45999");
      assert.equal(saved.env.EXECUTOR_URL_ALLOW_LOOPBACK_HTTP, "false");
      assert.ok(!JSON.stringify(saved).includes(fs.readFileSync(config.keyFile, "utf8").trim()), "no key in the sidecar config");
      assert.equal((await stopSidecar(paths)).stopped, true);
      assert.equal(sidecarStatus(paths, config).running, false);
      const again = await startSidecar(paths, { timeoutMs: 0 });
      assert.equal(again.started, true, "no runtime given: the last one runs again");
      assert.equal(JSON.parse(fs.readFileSync(sidecarConfig, "utf8")).command, binary);
    } finally {
      await stopSidecar(paths);
    }
    assert.equal(sidecarStatus(paths, config).running, false);
  });
});

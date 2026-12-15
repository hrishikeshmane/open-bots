// The managed Executor from its pinned release (executorFetch.mjs; one tap, 2026-10-20): the pin
// in executor-pin.json, the release's SHA256SUMS checked against it, the archive checked before
// anything reads it, unpacked and tried, then installed. A bad checksum installs nothing.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import { EXECUTOR_VERSION } from "../src/control/executor.mjs";
import { turnOnExecutor } from "../src/executorCli.mjs";
import { ensureExecutorRuntime, executorArchivePin, executorPinFromSums, executorRuntimeDir, installedExecutorRuntime, parseExecutorSums, readExecutorPin } from "../src/executorFetch.mjs";

const VERSION = "9.9.9-test.1";
const KEY = "linux-x64";
const sha = (buffer) => crypto.createHash("sha256").update(buffer).digest("hex");

/** A release archive like Executor's (`package/executor` and a runtime dir), its `--version` saying `said`. */
function makeArchive(dir, { said = `executor v${VERSION}`, link = false } = {}) {
  const pkg = path.join(dir, "src", "package");
  fs.mkdirSync(path.join(pkg, "runtime"), { recursive: true });
  fs.writeFileSync(path.join(pkg, "executor"), `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "${said}"; exit 0; fi\nexit 3\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(pkg, "runtime", "README"), "workerd and git would be here\n");
  if (link) fs.symlinkSync("/etc/passwd", path.join(pkg, "runtime", "passwd"));
  const file = path.join(dir, `archive-${crypto.randomBytes(3).toString("hex")}.tgz`);
  const tar = spawnSync("tar", ["-czf", file, "-C", path.join(dir, "src"), "package"]);
  assert.equal(tar.status, 0, String(tar.stderr));
  fs.rmSync(path.join(dir, "src"), { recursive: true, force: true });
  return fs.readFileSync(file);
}

/** A release served from memory: SHA256SUMS (executor.sh's `./` spelling) and the archive. Counts each GET. */
function release(archive, { sumsFor = archive } = {}) {
  const name = `executor-${VERSION}-${KEY}.tgz`;
  const sums = Buffer.from(`${sha(sumsFor)}  ./${name}\n${"a".repeat(64)}  ./executor-${VERSION}-linux-arm64.tgz\n${"b".repeat(64)}  ./executor-${VERSION}-darwin-arm64.tgz\n`);
  const gets = [];
  const fetchImpl = async (url) => {
    gets.push(url);
    const body = url.endsWith("/SHA256SUMS") ? sums : url.endsWith(`/${name}`) ? archive : null;
    if (body === null) return new Response("no", { status: 404 });
    return new Response(body, { status: 200, headers: { "content-length": String(body.length) } });
  };
  return { sums, gets, fetchImpl };
}

function scratch() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-executor-fetch-"));
  const cache = path.join(root, "cache");
  fs.mkdirSync(cache, { mode: 0o700 });
  const paths = { root: path.join(root, "state"), executorDir: path.join(root, "state", "executor") };
  return { root, cache, paths, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

const pinFor = (archive, sums) => ({ version: VERSION, sumsSha256: sha(sums), archives: { [KEY]: { sha256: sha(archive), size: archive.length } } });
const leftovers = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir) : []);

describe("the pinned Executor release", () => {
  it("the committed pin names this launcher's version and every platform, by sha256", () => {
    const pin = readExecutorPin();
    assert.equal(pin.version, EXECUTOR_VERSION, "executor-pin.json and EXECUTOR_VERSION move together");
    for (const key of ["linux-x64", "linux-arm64", "darwin-arm64", "darwin-x64"]) {
      const want = executorArchivePin(pin, key);
      assert.match(want.sha256, /^[0-9a-f]{64}$/);
      assert.equal(want.url, `https://github.com/UsefulSoftwareCo/executor/releases/download/executor@${EXECUTOR_VERSION}/executor-${EXECUTOR_VERSION}-${key}.tgz`);
    }
    assert.throws(() => executorArchivePin(pin, "linux-riscv64"), /isn't a platform/);
  });

  it("a pin is made from the release's SHA256SUMS (its ./ spelling), and a release missing a platform is refused", () => {
    const text = `${"1".repeat(64)}  ./executor-${VERSION}-linux-x64.tgz\n${"2".repeat(64)}  ./executor-${VERSION}-linux-arm64.tgz\n${"3".repeat(64)}  ./executor-${VERSION}-darwin-arm64.tgz\n`;
    const pin = executorPinFromSums(VERSION, text, { pinnedAt: "2026-10-20" });
    assert.deepEqual(Object.keys(pin.archives), ["linux-x64", "linux-arm64", "darwin-arm64"]);
    assert.equal(pin.sumsSha256, sha(Buffer.from(text)));
    assert.equal(parseExecutorSums(text).get(`executor-${VERSION}-linux-x64.tgz`), "1".repeat(64));
    assert.throws(() => executorPinFromSums(VERSION, text.split("\n").slice(1).join("\n")), /no archive for linux-x64/);
  });

  it("downloads, checks the sums and the archive, tries it and installs it; then it's used as it is", async () => {
    const s = scratch();
    try {
      const archive = makeArchive(s.root);
      const served = release(archive);
      const progress = [];
      const installed = await ensureExecutorRuntime(s.paths, { pin: pinFor(archive, served.sums), key: KEY, cache: s.cache, fetchImpl: served.fetchImpl, offline: null, onProgress: (step) => progress.push(step) });
      assert.equal(installed.installed, true);
      assert.equal(installed.binary, path.join(executorRuntimeDir(s.paths, { version: VERSION, key: KEY }), "executor"));
      assert.equal(spawnSync(installed.binary, ["--version"], { encoding: "utf8" }).stdout.trim(), `executor v${VERSION}`);
      assert.deepEqual(served.gets.map((url) => url.split("/").pop()), ["SHA256SUMS", `executor-${VERSION}-${KEY}.tgz`], "the sums first, then the archive");
      assert.deepEqual([progress[0], progress.at(-1)], [{ phase: "download", percent: 0 }, { phase: "check", percent: 100 }]);
      assert.ok(progress.some((step) => step.phase === "download" && step.percent === 100));
      assert.equal(fs.readdirSync(path.join(s.cache, "executor")).length, 1, "cached by sha256 for the next state root");

      const again = await ensureExecutorRuntime(s.paths, { pin: pinFor(archive, served.sums), key: KEY, cache: s.cache, fetchImpl: served.fetchImpl, offline: null });
      assert.equal(again.installed, false);
      assert.equal(served.gets.length, 2, "nothing downloaded again");
      // Another state root installs from the cache, offline.
      const other = { root: path.join(s.root, "other"), executorDir: path.join(s.root, "other", "executor") };
      const fromCache = await ensureExecutorRuntime(other, { pin: pinFor(archive, served.sums), key: KEY, cache: s.cache, fetchImpl: async () => assert.fail("no download"), offline: null });
      assert.equal(fromCache.installed, true);
    } finally {
      s.cleanup();
    }
  });

  it("an unpack stopped by a signal (`openbots stop` during a first start) says so: the reason is never empty", async () => {
    const s = scratch();
    const savedPath = process.env.PATH;
    try {
      const archive = makeArchive(s.root);
      const served = release(archive);
      // The stop signals the launcher's whole process group, tar with it: a tar that is stopped mid-unpack and prints nothing.
      const bin = path.join(s.root, "bin");
      fs.mkdirSync(bin);
      fs.writeFileSync(path.join(bin, "tar"), "#!/bin/sh\nkill -TERM $$\n", { mode: 0o755 });
      process.env.PATH = `${bin}${path.delimiter}${savedPath}`;
      await assert.rejects(
        ensureExecutorRuntime(s.paths, { pin: pinFor(archive, served.sums), key: KEY, cache: s.cache, fetchImpl: served.fetchImpl, offline: null }),
        (error) => {
          assert.match(error.message, /doesn't unpack: tar was stopped by SIGTERM before it finished$/);
          return true;
        },
      );
      fs.writeFileSync(path.join(bin, "tar"), "#!/bin/sh\nexit 2\n", { mode: 0o755 });
      await assert.rejects(ensureExecutorRuntime(s.paths, { pin: pinFor(archive, served.sums), key: KEY, cache: s.cache, fetchImpl: served.fetchImpl, offline: null }), /doesn't unpack: tar exited 2 and printed nothing$/);
      assert.equal(installedExecutorRuntime(s.paths, executorArchivePin(pinFor(archive, served.sums), KEY)), null);
      assert.deepEqual(leftovers(path.join(s.paths.executorDir, "runtime")).filter((name) => name.startsWith(".executor-staging-")), [], "no staging dir left");
    } finally {
      process.env.PATH = savedPath;
      s.cleanup();
    }
  });

  it("a bad checksum installs nothing: no runtime, no staging dir, nothing in the cache", async () => {
    const s = scratch();
    try {
      const archive = makeArchive(s.root);
      const tampered = Buffer.concat([archive, Buffer.from("x")]);
      // The release lists the tampered bytes too (a swapped release): the pin still refuses it.
      const served = release(tampered, { sumsFor: archive });
      const pin = { ...pinFor(archive, served.sums), archives: { [KEY]: { sha256: sha(archive) } } };
      await assert.rejects(ensureExecutorRuntime(s.paths, { pin, key: KEY, cache: s.cache, fetchImpl: served.fetchImpl, offline: null }), /sha256 .* not the pinned/);
      assert.equal(installedExecutorRuntime(s.paths, executorArchivePin(pin, KEY)), null);
      assert.deepEqual(leftovers(path.join(s.paths.executorDir, "runtime")), []);
      assert.deepEqual(leftovers(path.join(s.cache, "executor")), [], "no temp file left either");
    } finally {
      s.cleanup();
    }
  });

  it("SHA256SUMS that isn't the pinned one stops before the archive is fetched", async () => {
    const s = scratch();
    try {
      const archive = makeArchive(s.root);
      const served = release(archive);
      const pin = { ...pinFor(archive, served.sums), sumsSha256: "0".repeat(64) };
      await assert.rejects(ensureExecutorRuntime(s.paths, { pin, key: KEY, cache: s.cache, fetchImpl: served.fetchImpl, offline: null }), /SHA256SUMS has sha256/);
      assert.deepEqual(served.gets.map((url) => url.split("/").pop()), ["SHA256SUMS"]);
      assert.deepEqual(leftovers(path.join(s.paths.executorDir, "runtime")), []);
    } finally {
      s.cleanup();
    }
  });

  it("an archive that doesn't run here, or holds a link, installs nothing", async () => {
    for (const [options, message] of [
      [{ said: "executor v0.0.1" }, /didn't start on this computer/],
      [{ link: true }, /symbolic link/],
    ]) {
      const s = scratch();
      try {
        const archive = makeArchive(s.root, options);
        const served = release(archive);
        await assert.rejects(ensureExecutorRuntime(s.paths, { pin: pinFor(archive, served.sums), key: KEY, cache: s.cache, fetchImpl: served.fetchImpl, offline: null }), message);
        assert.deepEqual(leftovers(path.join(s.paths.executorDir, "runtime")), []);
      } finally {
        s.cleanup();
      }
    }
  });

  it("an offline archive (OPEN_BOTS_EXECUTOR_ARCHIVE) is checked against the same pin", async () => {
    const s = scratch();
    try {
      const archive = makeArchive(s.root);
      const file = path.join(s.root, "offline.tgz");
      fs.writeFileSync(file, Buffer.concat([archive, Buffer.from("x")]));
      const served = release(archive);
      await assert.rejects(ensureExecutorRuntime(s.paths, { pin: pinFor(archive, served.sums), key: KEY, cache: s.cache, fetchImpl: served.fetchImpl, offline: file }), /bytes, the pinned/);
      fs.writeFileSync(file, archive);
      assert.equal((await ensureExecutorRuntime(s.paths, { pin: pinFor(archive, served.sums), key: KEY, cache: s.cache, fetchImpl: served.fetchImpl, offline: file })).installed, true);
      assert.equal(served.gets.length, 0);
    } finally {
      s.cleanup();
    }
  });

  it("set up apps: a failed install starts nothing and is told apart (`install`: another computer is the way on)", async () => {
    const s = scratch();
    try {
      const paths = { ...s.paths, controlDir: path.join(s.root, "state", "control"), claudeBotsDir: path.join(s.root, "state", "claude-bots"), projectsDir: path.join(s.root, "projects") };
      const progress = [];
      await assert.rejects(
        turnOnExecutor(paths, { dev: true, hostProblem: null, onProgress: (percent) => progress.push(percent), ensureRuntime: async (_paths, { onProgress }) => {
          onProgress({ phase: "download", percent: 50 });
          throw new Error("couldn't reach github.com (no network?)");
        } }),
        (error) => error.reason === "install" && /github\.com/.test(error.message),
      );
      assert.deepEqual(progress, [45], "the download is 90 % of setting up");
      assert.equal(fs.existsSync(path.join(paths.executorDir, "run", "sidecar.pid")), false, "no sidecar started");
    } finally {
      s.cleanup();
    }
  });
});

// The launcher gets Executor ready in the process that serves its API: nothing it does then may
// hold that thread, or `openbots setup` finds its own launcher "busy" for seconds. Each step runs
// slow stand-in programs here; the order and what a failure leaves are checked in the same runs.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { ensureExecutorRuntime } from "../src/executorFetch.mjs";

const VERSION = "9.9.9-test.1";
const KEY = "linux-x64";
/** What a slow stand-in program takes, and the longest hold of the thread allowed while it runs. */
const SLOW_MS = 1_500;
const HELD_MS = 750;
const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-executor-aside-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));

/** The longest this process's thread was held while `work` ran: a timer due every 10 ms came that late. */
async function longestHold(work) {
  let held = 0;
  let last = performance.now();
  const look = () => {
    const now = performance.now();
    held = Math.max(held, now - last);
    last = now;
  };
  const timer = setInterval(look, 10);
  try {
    await work();
  } finally {
    look();
    clearInterval(timer);
  }
  return held;
}

/** A shell program: it runs, and patching passes it over (no ELF header). */
const script = (lines) => `#!/bin/sh\n${lines.join("\n")}\n`;

/** An ELF64 header with one PT_INTERP entry: what patching looks for. It can't be run. */
function elfWithInterpreter() {
  const buffer = Buffer.alloc(256);
  Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1]).copy(buffer);
  buffer.writeBigUInt64LE(64n, 32);
  buffer.writeUInt16LE(56, 54);
  buffer.writeUInt16LE(1, 56);
  buffer.writeUInt32LE(3, 64);
  return buffer;
}

/** A release archive (`package/…`) of `files`, its pin, and a state dir to install it in. */
function release(files) {
  const dir = fs.mkdtempSync(path.join(root, "release-"));
  for (const [rel, content] of Object.entries(files)) {
    const file = path.join(dir, "src", "package", rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content, { mode: 0o755 });
  }
  const archive = path.join(dir, "executor.tgz");
  assert.equal(spawnSync("tar", ["-czf", archive, "-C", path.join(dir, "src"), "package"]).status, 0);
  const bytes = fs.readFileSync(archive);
  const cache = path.join(dir, "cache");
  fs.mkdirSync(cache, { mode: 0o700 });
  const executorDir = path.join(dir, "state", "executor");
  return {
    dir,
    options: { pin: { version: VERSION, sumsSha256: "0".repeat(64), archives: { [KEY]: { sha256: crypto.createHash("sha256").update(bytes).digest("hex"), size: bytes.length } } }, key: KEY, cache, offline: archive },
    paths: { root: path.join(dir, "state"), executorDir },
    installed: () => fs.readdirSync(path.join(executorDir, "runtime")),
  };
}

const says = (line) => script([`[ "$1" = --version ] && echo '${line}'`]);
const saysSlowly = (line) => script([`sleep ${SLOW_MS / 1000}`, `[ "$1" = --version ] && echo '${line}'`]);

describe("getting Executor ready never holds the launcher's thread", () => {
  it("while a slow `executor --version` is tried, and it is installed only once that has answered", async () => {
    const made = release({ executor: saysSlowly(`executor v${VERSION}`) });
    let during = null;
    const looking = setTimeout(() => (during = made.installed().filter((name) => !name.startsWith("."))), SLOW_MS / 2);
    const held = await longestHold(() => ensureExecutorRuntime(made.paths, made.options));
    clearTimeout(looking);
    assert.ok(held < HELD_MS, `held for ${Math.round(held)} ms`);
    assert.deepEqual(during, [], "nothing is installed before its trial has answered");
    assert.deepEqual(made.installed(), [`${VERSION}-${KEY}`]);
  });

  it("while a slow patchelf points its programs at our libraries: one call at a time, all before the trial", async () => {
    const made = release({ executor: elfWithInterpreter(), "runtime/workerd": elfWithInterpreter() });
    const said = path.join(made.dir, "calls");
    const patchelf = path.join(made.dir, "patchelf");
    fs.writeFileSync(patchelf, script([`for last; do :; done`, `echo "begin $1 $(basename "$last")" >> '${said}'`, "sleep 0.8", `echo "end $1 $(basename "$last")" >> '${said}'`]), { mode: 0o755 });
    const held = await longestHold(() =>
      ensureExecutorRuntime(made.paths, { ...made.options, compat: { glibc: "/s/glibc", patchelf }, trial: () => fs.appendFileSync(said, "trial\n") }),
    );
    assert.ok(held < HELD_MS, `held for ${Math.round(held)} ms`);
    const calls = ["executor", "workerd"].flatMap((name) => ["--force-rpath", "--set-interpreter"].flatMap((flag) => [`begin ${flag} ${name}`, `end ${flag} ${name}`]));
    assert.deepEqual(fs.readFileSync(said, "utf8").trim().split("\n"), [...calls, "trial"]);
  });

  it("while the patched `executor` and its app runtime are tried slowly", async () => {
    const made = release({ executor: elfWithInterpreter(), "runtime/workerd": elfWithInterpreter() });
    // The stand-in "patches" each program into one that answers slowly, and leaves workerd an ELF for the trial to find.
    const patchTree = (dir) => {
      fs.writeFileSync(path.join(dir, "executor"), saysSlowly(`executor v${VERSION}`), { mode: 0o755 });
      return ["executor", "runtime/workerd"];
    };
    let error = null;
    const held = await longestHold(() => ensureExecutorRuntime(made.paths, { ...made.options, compat: { glibc: "/s/glibc", patchelf: "/s/patchelf" }, patchTree }).catch((caught) => (error = caught)));
    assert.ok(held < HELD_MS, `held for ${Math.round(held)} ms`);
    assert.match(String(error?.message), /^Executor's app runtime didn't start with OpenBots' system libraries/, "an app runtime that can't run still refuses the whole install");
    assert.deepEqual(made.installed(), [], "and nothing is left of it");
  });

  it("while the archive's sha256 is read: the thread is free between any two reads, and tar still gets every byte", async () => {
    const made = release({ executor: says(`executor v${VERSION}`), filler: crypto.randomBytes(12 * 1024 * 1024) });
    let turns = 0;
    let phase = "download";
    const count = () => {
      if (phase !== "download") return;
      turns += 1;
      setImmediate(count);
    };
    setImmediate(count);
    await ensureExecutorRuntime(made.paths, { ...made.options, onProgress: (step) => (phase = step.phase) });
    assert.ok(turns >= 12, `${turns} turns of the event loop while 12 MB were checked`);
    assert.equal(fs.statSync(path.join(made.paths.executorDir, "runtime", `${VERSION}-${KEY}`, "filler")).size, 12 * 1024 * 1024);
  });

  it("each check of the archive has answered before the next step begins", async () => {
    const good = release({ executor: says(`executor v${VERSION}`) });
    const other = fs.readFileSync(release({ executor: says(`executor v${VERSION}`), extra: "not the pinned release" }).options.offline);
    const steps = [];
    const onProgress = (step) => steps.push(step.phase);

    // Another archive from the start: the first check refuses it, so nothing goes on to unpack it.
    const swapped = path.join(good.dir, "other.tgz");
    fs.writeFileSync(swapped, other);
    const sized = { ...good.options.pin, archives: { [KEY]: { ...good.options.pin.archives[KEY], size: other.length } } };
    await assert.rejects(ensureExecutorRuntime(good.paths, { ...good.options, pin: sized, offline: swapped, onProgress }), /sha256/);
    assert.deepEqual([...new Set(steps)], ["download"]);

    // The same in the download cache: found damaged, thrown away, and downloaded again.
    const cached = path.join(good.options.cache, "executor", `${good.options.pin.archives[KEY].sha256}.tgz`);
    fs.writeFileSync(cached, other, { mode: 0o600 });
    const asked = [];
    await assert.rejects(ensureExecutorRuntime(good.paths, { ...good.options, pin: sized, offline: null, log: (line) => asked.push(line), fetchImpl: async () => new Response("no", { status: 404 }) }), /SHA256SUMS/);
    assert.match(asked.join("\n"), /the cached Executor archive is damaged .*downloading it again/);

    // Swapped between the two checks: what tar would read is checked again, before tar starts.
    const file = path.join(good.dir, "swapped.tgz");
    fs.copyFileSync(good.options.offline, file);
    const bin = path.join(good.dir, "bin");
    const ran = path.join(good.dir, "tar-ran");
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "tar"), script([`: > '${ran}'`, "exit 1"]), { mode: 0o755 });
    const before = process.env.PATH;
    process.env.PATH = `${bin}${path.delimiter}${before}`;
    try {
      const swap = (step) => step.phase === "unpack" && fs.writeFileSync(file, other);
      await assert.rejects(ensureExecutorRuntime(good.paths, { ...good.options, pin: { ...good.options.pin, archives: { [KEY]: { ...good.options.pin.archives[KEY], size: null } } }, offline: file, onProgress: swap }), /sha256/);
    } finally {
      process.env.PATH = before;
    }
    assert.equal(fs.existsSync(ran), false, "tar never ran on an unchecked archive");
    assert.deepEqual(good.installed(), []);
  });

  it("a patchelf that fails, or a trial that says another version, still installs nothing and says why", async () => {
    const patched = release({ executor: elfWithInterpreter() });
    const patchelf = path.join(patched.dir, "patchelf");
    fs.writeFileSync(patchelf, script(["echo 'cannot find section .dynamic' >&2", "exit 1"]), { mode: 0o755 });
    await assert.rejects(
      ensureExecutorRuntime(patched.paths, { ...patched.options, compat: { glibc: "/s/glibc", patchelf }, trial: () => assert.fail("tried a program that wasn't patched") }),
      /^Error: could not point executor at OpenBots' system libraries: patchelf --force-rpath .* failed: cannot find section \.dynamic$/,
    );
    assert.deepEqual(patched.installed(), []);
    const other = release({ executor: says("executor v0.0.1") });
    await assert.rejects(ensureExecutorRuntime(other.paths, other.options), new RegExp(`Executor ${VERSION} didn't start on this computer`));
    assert.deepEqual(other.installed(), []);
  });
});

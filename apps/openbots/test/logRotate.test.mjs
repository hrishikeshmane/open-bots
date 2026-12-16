// Log rotation (src/logRotate.mjs): copy-truncate that keeps what a writer appends while it copies.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { rotateLog, rotateLogs } from "../src/logRotate.mjs";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-logrotate-"));
after(() => fs.rmSync(scratch, { recursive: true, force: true }));
let counter = 0;
const freshDir = () => {
  const dir = path.join(scratch, `logs-${(counter += 1)}`);
  fs.mkdirSync(dir);
  return dir;
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const lineNumbers = (text, into) => {
  for (const line of text.split("\n")) if (line.length === 99) into.add(Number(line.slice(0, 8)));
};

describe("log rotation", () => {
  it("keeps the lines a writer appends while the copy runs (a plain copy then truncate dropped them)", async () => {
    const dir = freshDir();
    const log = path.join(dir, "server.log");
    // Another process appends numbered 100-byte lines to the log in append mode, as the server
    // does, about 5 kB a millisecond, until it has written `total`.
    const total = 120_000;
    const out = fs.openSync(log, "a", 0o600);
    const script = `let i = 0; const tick = () => { for (let k = 0; k < 50 && i < ${total}; k += 1) process.stdout.write(String(i++).padStart(8, "0") + "x".repeat(91) + "\\n"); if (i < ${total}) setTimeout(tick, 1); }; tick();`;
    const writer = spawn(process.execPath, ["-e", script], { stdio: ["ignore", out, out] });
    fs.closeSync(out);
    const exited = new Promise((resolve) => writer.once("exit", resolve));
    let running = true;
    exited.then(() => (running = false));
    const seen = new Set();
    let rotations = 0;
    while (running) {
      await sleep(5);
      if (await rotateLog(log, { maxBytes: 1_000_000 })) {
        rotations += 1;
        lineNumbers(fs.readFileSync(`${log}.1`, "utf8"), seen);
      }
    }
    await exited;
    lineNumbers(fs.readFileSync(log, "utf8"), seen);
    const missing = [];
    for (let n = 0; n < total; n += 1) if (!seen.has(n)) missing.push(n);
    assert.ok(rotations >= 3, `rotated ${rotations} times`);
    // Only what is written between the last read and the truncate is lost (measured with
    // the rotation harness: about 1 line a rotation; logRotate.mjs and docs/design/install-v04.md);
    // the plain copy then truncate lost 459 lines over 11 rotations here.
    assert.ok(missing.length <= 60, `${missing.length} of ${total} lines lost over ${rotations} rotations (first: ${missing.slice(0, 5).join(", ")})`);
  });

  it("copies what a writer added past the bulk's bound in the last pass, at most one chunk more (it was dropped)", async () => {
    const dir = freshDir();
    const log = path.join(dir, "server.log");
    const lines = (from, count) => Array.from({ length: count }, (_, index) => `${String(from + index).padStart(8, "0")}${"x".repeat(91)}\n`).join("");
    // As when a writer outpaced the bulk: the bulk stops at its bound (100 KB of a 300 KB file).
    fs.writeFileSync(log, lines(0, 3000), { mode: 0o600 });
    assert.equal(await rotateLog(log, { maxBytes: 1000, copyLimitBytes: 100_000 }), true);
    assert.equal(fs.readFileSync(`${log}.1`, "utf8"), lines(0, 3000), "every line copied");
    assert.equal(fs.statSync(log).size, 0);
    // The pass that keeps the thread is bounded: one chunk (1 MiB) past where the bulk stopped.
    fs.writeFileSync(log, "z".repeat(3 * 1024 * 1024), { mode: 0o600 });
    assert.equal(await rotateLog(log, { maxBytes: 1000, copyLimitBytes: 100_000 }), true);
    assert.equal(fs.statSync(`${log}.1`).size, 100_000 + 1024 * 1024);
  });

  it("never writes through a link planted where its copy goes", async () => {
    const dir = freshDir();
    const log = path.join(dir, "server.log");
    fs.writeFileSync(log, "a".repeat(2000), { mode: 0o600 });
    const target = path.join(dir, "target");
    fs.writeFileSync(target, "keep");
    fs.symlinkSync(target, `${log}.1`);
    // With one copy kept nothing renames `.1` away first: the copy is opened where the link is.
    assert.equal(await rotateLog(log, { maxBytes: 1000, keep: 1 }), false);
    assert.equal(fs.readFileSync(target, "utf8"), "keep", "the link's target is untouched");
    assert.equal(fs.statSync(log).size, 2000, "and the live log is not truncated without its copy");
  });

  it("rotates a file once when asked twice at the same time", async () => {
    const dir = freshDir();
    const log = path.join(dir, "server.log");
    fs.writeFileSync(log, "b".repeat(3 * 1024 * 1024), { mode: 0o600 });
    const results = await Promise.all([rotateLog(log, { maxBytes: 1000 }), rotateLog(log, { maxBytes: 1000 })]);
    assert.deepEqual(results.sort(), [false, true]);
    assert.equal(fs.statSync(`${log}.1`).size, 3 * 1024 * 1024, "the copy is whole");
    assert.equal(fs.existsSync(`${log}.2`), false, "a half-made copy was never pushed down to .2");
  });

  it("rotates a list one file after another and names those it rotated", async () => {
    const dir = freshDir();
    const big = path.join(dir, "big.log");
    const small = path.join(dir, "small.log");
    fs.writeFileSync(big, "c".repeat(2000), { mode: 0o600 });
    fs.writeFileSync(small, "c", { mode: 0o600 });
    assert.deepEqual(await rotateLogs([big, small, path.join(dir, "missing.log")], { maxBytes: 1000 }), [big]);
    assert.equal(fs.statSync(big).size, 0);
    assert.equal(fs.statSync(`${big}.1`).mode & 0o777, 0o600);
  });
});

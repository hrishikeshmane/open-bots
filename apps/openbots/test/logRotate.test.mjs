// Log rotation (src/logRotate.mjs): copy-truncate that keeps what a writer appends while it copies.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import nodeFs, * as fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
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
  it("loses only lines that land between its last empty read and the truncate (a plain copy then truncate lost those written while it copied)", async (t) => {
    const dir = freshDir();
    const log = path.join(dir, "server.log");
    const journal = path.join(dir, "journal");
    // The gap the code documents, per rotation, on the monotonic clock every process on the host
    // shares: from the start of the last read (the one that found nothing more) to the end of the
    // truncate. Each edge is taken outside its system call, so a process paused inside either one
    // still finds the moment the file ended or was cut inside the window.
    const gaps = [];
    let emptyRead;
    const { readSync, ftruncateSync } = nodeFs;
    nodeFs.readSync = (...args) => {
      const began = process.hrtime.bigint();
      const read = readSync(...args);
      if (read === 0) emptyRead = began;
      return read;
    };
    nodeFs.ftruncateSync = (...args) => {
      const result = ftruncateSync(...args);
      gaps.push({ from: emptyRead, to: process.hrtime.bigint(), lost: 0 });
      return result;
    };
    syncBuiltinESMExports();
    t.after(() => {
      Object.assign(nodeFs, { readSync, ftruncateSync });
      syncBuiltinESMExports();
    });
    // Another process appends numbered 100-byte lines to the log in append mode, as the server
    // does, about 5 kB a millisecond, until it has written `total`. It reads the same clock before
    // and after each write and saves the readings at the end: a lost line landed between them.
    const total = 120_000;
    const out = fs.openSync(log, "a", 0o600);
    const script = `const fs = require("node:fs"); const at = new BigInt64Array(${total} * 2); let i = 0; const tick = () => { for (let k = 0; k < 50 && i < ${total}; k += 1, i += 1) { at[2 * i] = process.hrtime.bigint(); fs.writeSync(1, String(i).padStart(8, "0") + "x".repeat(91) + "\\n"); at[2 * i + 1] = process.hrtime.bigint(); } if (i < ${total}) setTimeout(tick, 1); else fs.writeFileSync(process.argv[1], Buffer.from(at.buffer)); }; tick();`;
    const writer = spawn(process.execPath, ["-e", script, journal], { stdio: ["ignore", out, out] });
    fs.closeSync(out);
    const exited = new Promise((resolve) => writer.once("exit", resolve));
    let running = true;
    exited.then(() => (running = false));
    const seen = new Set();
    const turns = [];
    let rotations = 0;
    while (running) {
      await sleep(5);
      emptyRead = undefined;
      // Every turn this thread takes while the rotation is under way: none may fall inside a gap
      // (the last pass and the truncate keep the thread, so the gap is one system call long).
      let rotatingNow = true;
      const tick = () => {
        if (!rotatingNow) return;
        turns.push(process.hrtime.bigint());
        setImmediate(tick);
      };
      setImmediate(tick);
      const rotated = await rotateLog(log, { maxBytes: 1_000_000 });
      rotatingNow = false;
      if (rotated) {
        rotations += 1;
        lineNumbers(fs.readFileSync(`${log}.1`, "utf8"), seen);
      }
    }
    assert.equal(await exited, 0, "the writer finished");
    lineNumbers(fs.readFileSync(log, "utf8"), seen);
    const at = new BigInt64Array(new Uint8Array(fs.readFileSync(journal)).buffer);
    // A lost line belongs to the first truncate that ended after its write began, and its write must
    // have ended after that rotation's last read began: however long a busy host keeps either
    // process waiting, that holds. A line written while the copy still had it to read does not.
    const outside = [];
    for (let n = 0; n < total; n += 1) {
      if (seen.has(n)) continue;
      const gap = gaps.find((candidate) => candidate.to > at[2 * n]);
      if (gap?.from !== undefined && at[2 * n + 1] > gap.from) gap.lost += 1;
      else outside.push(n);
    }
    t.diagnostic(`lost ${gaps.reduce((sum, gap) => sum + gap.lost, 0) + outside.length} of ${total} lines over ${rotations} rotations, per rotation ${gaps.map((gap) => gap.lost).join(", ")}; ${outside.length} outside the gap`);
    assert.ok(rotations >= 3, `rotated ${rotations} times`);
    assert.deepEqual(outside.slice(0, 5), [], `${outside.length} lost lines landed outside the gap between a last empty read and its truncate`);
    assert.equal(gaps.length, rotations, "each rotation truncated once, through its descriptor");
    assert.ok(gaps.every((gap) => gap.from !== undefined), "each truncate came after a read that found nothing more, in the pass that keeps the thread");
    const yielded = gaps.filter((gap) => turns.some((turn) => turn > gap.from && turn < gap.to));
    assert.equal(yielded.length, 0, `${yielded.length} rotations gave the thread back between their last empty read and the truncate`);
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

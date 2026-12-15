// A download's temp file in the shared download cache (src/downloadTemp.mjs): a launcher stopped
// mid-download removes its own on the way out, and a sweep removes only a temp of its cache's exact
// pattern whose writer's pid is gone (mac-2: `openbots stop` cut the Executor download and left
// `<sha256>.tgz.tmp-<pid>-<ms>` in the cache). Every pid here is a child this test started.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { sweepDeadTemps } from "../src/downloadTemp.mjs";
import { scratchDir } from "./scratch.mjs";

const CHILD = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "download-stop-child.mjs");
const PATTERN = /^[0-9a-f]{64}\.tgz\.tmp-(\d+)-\d+$/;

/** A pid that was this test's child and has exited. */
async function deadPid() {
  const child = spawn(process.execPath, ["-e", "0"]);
  await new Promise((resolve) => child.once("exit", resolve));
  return child.pid;
}

/** Runs `which`'s download in a child until it has written its first piece, then SIGTERMs it (by its own handle). */
async function stopMidDownload(which, dir) {
  const child = spawn(process.execPath, [CHILD, which, dir], { stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => (stdout += chunk));
  child.stderr.on("data", (chunk) => (stderr += chunk));
  const exited = new Promise((resolve) => child.once("exit", (code, signal) => resolve({ code, signal })));
  const streaming = new Promise((resolve, reject) => {
    child.stdout.on("data", () => stdout.includes("STREAMING") && resolve());
    exited.then(() => reject(new Error(`the ${which} download child exited before STREAMING: ${stderr}`)));
  });
  try {
    await streaming;
    const during = fs.readdirSync(dir);
    child.kill("SIGTERM");
    return { during, ...(await exited) };
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }
}

describe("a download stopped by the launcher's own shutdown", () => {
  for (const [which, ext] of [["executor", "tgz"], ["server", "tar.gz"]]) {
    it(`${which}: its temp file is gone once the process has exited`, { timeout: 30_000 }, async () => {
      const dir = scratchDir(`openbots-download-stop-${which}-`);
      const { during, code } = await stopMidDownload(which, dir);
      assert.equal(during.length, 1, `one temp file while it streams: ${during}`);
      assert.match(during[0], new RegExp(`^a{64}\\.${ext.replace(".", "\\.")}\\.tmp-\\d+-\\d+$`));
      assert.equal(code, 0, "it stopped through its SIGTERM handler's process.exit");
      assert.deepEqual(fs.readdirSync(dir), [], "nothing left in the cache");
    });
  }
});

describe("sweepDeadTemps", () => {
  it("removes a dead writer's temp only: a live writer's (however old), another pattern's and a folder stay", async () => {
    const dir = scratchDir("openbots-download-sweep-");
    const dead = await deadPid();
    const live = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"]);
    try {
      const sha = "b".repeat(64);
      const gone = `${sha}.tgz.tmp-${dead}-${Date.now()}`;
      const kept = [
        `${sha}.tgz.tmp-${live.pid}-${Date.now() - 40 * 60_000}`, // a live writer's, 40 minutes quiet
        `${sha}.tgz.tmp-${process.pid}-${Date.now()}`, // this process's own
        `${sha}.tgz.tmp-${dead}-1.keep`, // more after the pattern
        `notes.tgz.tmp-${dead}-1`, // not a sha256 before it
        `${sha}.tar.gz.tmp-${dead}-1`, // another cache's pattern
        `${sha}.tgz`, // the archive itself
      ];
      for (const name of [gone, ...kept]) fs.writeFileSync(path.join(dir, name), "partial");
      const then = new Date(Date.now() - 40 * 60_000);
      fs.utimesSync(path.join(dir, kept[0]), then, then);
      const folder = `${sha}.tgz.tmp-${dead}-2`;
      fs.mkdirSync(path.join(dir, folder));
      sweepDeadTemps(dir, PATTERN);
      assert.deepEqual(fs.readdirSync(dir).sort(), [...kept, folder].sort());
    } finally {
      live.kill();
    }
  });

  it("a cache that isn't there yet is nothing to sweep", () => {
    assert.doesNotThrow(() => sweepDeadTemps(path.join(scratchDir("openbots-download-sweep-"), "missing"), PATTERN));
  });
});

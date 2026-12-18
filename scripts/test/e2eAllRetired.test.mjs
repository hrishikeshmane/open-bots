// scripts/qa/e2e-all.mjs: when the only lane is retired before a script runs (a port of it held by
// something the run did not start), the script is "not run" and the run exits 1, never 0.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const RUNNER = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "qa", "e2e-all.mjs");

/** The runner as a child, waited for without blocking this process (its listener answers the runner's port check). */
function run(args, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [RUNNER, ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

test("a run whose lane was retired before its script ran fails, and names the script", async () => {
  // A listener of this test's own on the lane's first port: the runner did not start it.
  const holder = net.createServer();
  await new Promise((resolve) => holder.listen(0, "127.0.0.1", resolve));
  const base = holder.address().port;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "e2e-all-retired-"));
  try {
    const env = { ...process.env, OPEN_BOTS_DEV_DIR: path.join(dir, "dev") };
    fs.mkdirSync(env.OPEN_BOTS_DEV_DIR);
    const result = await run(["--out", path.join(dir, "out"), "--lanes", "1", "--port-base", String(base), "--only", "ftux"], env);
    assert.match(result.stdout, /retired: port \d+ is in use by something this run did not start/, result.stdout + result.stderr);
    assert.match(result.stdout, /NOT RUN\s+ftux-e2e\.ts/);
    assert.match(result.stdout, /not run because their lanes were retired \(the run fails: re-run them on free ports\): ftux-e2e\.ts/);
    assert.equal(result.code, 1, result.stdout + result.stderr);
  } finally {
    holder.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

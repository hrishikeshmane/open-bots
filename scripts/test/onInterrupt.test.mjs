// A QA script that is stopped by a signal stops what it started (scripts/lib/onInterrupt.mjs): its
// dev server is detached, and pnpm runs that in a group of its own, so nothing else would end it.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const lib = (name) => JSON.stringify(fileURLToPath(new URL(`../lib/${name}`, import.meta.url)));
const alive = (pid) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
/** A script with a detached server that starts one more in a group of its own; `stop` is what it does when interrupted. */
const script = (stop) => `import { spawn } from "node:child_process";
import { onInterrupt } from ${lib("onInterrupt.mjs")};
import { signalGroup } from ${lib("ownProcesses.mjs")};
const inner = "process.stdout.write('up'); setInterval(() => {}, 1000)";
const code = \`const c = require("node:child_process").spawn(process.execPath, ["-e", \${JSON.stringify(inner)}], { stdio: ["ignore", "pipe", "ignore"], detached: true }); c.stdout.once("data", () => process.stdout.write(String(c.pid))); setInterval(() => {}, 1000)\`;
const server = spawn(process.execPath, ["-e", code], { stdio: ["ignore", "pipe", "ignore"], detached: true });
let stops = 0;
onInterrupt(() => { stops += 1; ${stop} });
process.on("exit", (code) => process.stdout.write("\\n" + JSON.stringify({ stops, code })));
server.stdout.once("data", (pid) => process.stdout.write(server.pid + " " + pid + "\\n"));
setInterval(() => {}, 1000);`;

describe("onInterrupt", () => {
  for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]]) {
    it(`${signal} stops the server and what it moved to a group of its own, once, and exits ${code}`, async () => {
      const run = spawn(process.execPath, ["--input-type=module", "-e", script("signalGroup(server);")], { stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      const ended = new Promise((resolve) => run.once("close", resolve));
      const pids = await new Promise((resolve) => run.stdout.on("data", (chunk) => (out += chunk).includes("\n") && resolve(out.split("\n")[0].split(" ").map(Number))));
      assert.ok(pids.length === 2 && pids.every(alive), out);
      run.kill(signal);
      run.kill(signal);
      assert.equal(await ended, code);
      assert.deepEqual(JSON.parse(out.trim().split("\n").at(-1)), { stops: 1, code });
      for (let tries = 0; pids.some(alive) && tries < 250; tries += 1) await new Promise((resolve) => setTimeout(resolve, 20));
      assert.deepEqual(pids.filter(alive), []);
    });
  }

  it("says what it could not stop, and still exits as the signal would", async () => {
    const run = spawn(process.execPath, ["--input-type=module", "-e", script("signalGroup(server); throw new Error('no answer');")], { stdio: ["ignore", "pipe", "pipe"] });
    let said = "";
    run.stderr.on("data", (chunk) => (said += chunk));
    const ended = new Promise((resolve) => run.once("close", resolve));
    await new Promise((resolve) => run.stdout.once("data", resolve));
    run.kill("SIGTERM");
    assert.equal(await ended, 143);
    assert.match(said, /could not stop everything this run started: no answer/);
  });
});

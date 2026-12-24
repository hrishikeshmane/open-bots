// A command that holds its own thread (a sandbox trial is a synchronous run) still says, after about
// a second, what it is doing; a quick one says nothing, and nothing is ever left on the screen.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import * as path from "node:path";

const MODULE = pathToFileURL(path.join(import.meta.dirname, "..", "src", "slowNotice.mjs")).href;

/** Runs a script that says it is slow, holds its thread for `heldMs`, then prints `done`; what came on each pipe, and when. */
function held(heldMs, { tty = false, afterMs = 300 } = {}) {
  const script = `import { slowNotice } from ${JSON.stringify(MODULE)};
const notice = slowNotice("checking OpenBots …", { afterMs: ${afterMs}, stdout: { fd: 1, isTTY: ${tty} } });
await new Promise((resolve) => setTimeout(resolve, 150));
const began = Date.now();
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${heldMs});
notice.done();
console.log("done " + began + " " + Date.now());`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: ["ignore", "pipe", "pipe"] });
  const got = { stdout: "", stderr: "", saidAt: null };
  for (const name of ["stdout", "stderr"]) {
    child[name].setEncoding("utf8");
    child[name].on("data", (text) => {
      if (got.saidAt === null && text.includes("checking")) got.saidAt = Date.now();
      got[name] += text;
    });
  }
  return new Promise((resolve) => child.once("close", (code) => resolve({ ...got, code })));
}

describe("a command that takes a while says so, even while its thread is held", () => {
  it("one plain line on stderr when it isn't a terminal, while the thread is still held", async () => {
    const ran = await held(2_500);
    assert.equal(ran.code, 0);
    assert.equal(ran.stderr, "[openbots] checking OpenBots …\n");
    const [, , ended] = /^done (\d+) (\d+)\n$/.exec(ran.stdout) ?? assert.fail(ran.stdout);
    assert.ok(ran.saidAt < Number(ended), `said ${ran.saidAt - Number(ended)} ms after the thread was free`);
  });

  it("at a terminal, a live line that is taken away before the next one", async () => {
    const ran = await held(2_500, { tty: true });
    assert.match(ran.stdout, /^\r\x1b\[2K\[openbots\] checking OpenBots …\r\x1b\[2Kdone /);
    assert.equal(ran.stderr, "");
  });

  it("nothing at all when it was quick, and the command ends at once", async () => {
    const began = Date.now();
    const ran = await held(0, { afterMs: 60_000, tty: true });
    assert.match(ran.stdout, /^done /);
    assert.equal(ran.stderr, "");
    assert.ok(Date.now() - began < 20_000, "an unsaid line never holds the process");
  });
});

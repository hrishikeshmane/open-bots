// Ctrl-C during `openbots setup` before setup's own handler is set (src/setupInterrupt.mjs): while
// the launcher is still loading, while a downloaded copy installs itself, and in the installed
// copy's first moments. Each case sends a REAL SIGINT to a child Node and reads what it printed and
// how it ended.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { pathToFileURL } from "node:url";

import { firstWord, handedExit, SETUP_STOPPED, setupStoppedLine } from "../src/setupInterrupt.mjs";
import { spawnStandIn } from "./standInSupervisor.mjs";

const app = path.resolve(import.meta.dirname, "..");
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "ob-setup-interrupt-"));
after(() => fs.rmSync(scratch, { recursive: true, force: true }));
const env = { ...process.env, HOME: scratch, OPEN_BOTS_HOME: path.join(scratch, "state"), OPEN_BOTS_DEV: "0" };
delete env.NODE_OPTIONS;

// A real Ctrl-C at the moment the launcher asks for the rest of itself (context.mjs, which every
// command loads): Node's module resolution, before any command runs.
const onLoad = path.join(scratch, "sigint-on-load.mjs");
fs.writeFileSync(
  onLoad,
  `import { registerHooks } from "node:module";
let sent = false;
registerHooks({ resolve(specifier, context, next) {
  if (!sent && specifier.endsWith("/cli/context.mjs")) { sent = true; process.kill(process.pid, "SIGINT"); }
  return next(specifier, context);
} });
`,
);
const launcher = (...args) => spawnSync(process.execPath, ["--import", pathToFileURL(onLoad).href, path.join(app, "bin", "openbots.mjs"), ...args], { encoding: "utf8", env, timeout: 30_000 });

describe("Ctrl-C while the launcher is still loading", () => {
  it("a setup says setup's own line and exits 130, not a bare ^C", () => {
    const run = launcher("setup", "--check");
    assert.equal(run.signal, null, `died of ${run.signal} with nothing said: ${run.stdout}${run.stderr}`);
    assert.equal(run.status, 130, run.stdout + run.stderr);
    assert.equal(run.stdout, `${SETUP_STOPPED}\n`);
  });

  it("any other command ends as it always did (nothing of setup's is said)", () => {
    const run = launcher("status");
    assert.equal(run.signal, "SIGINT", run.stdout + run.stderr);
    assert.doesNotMatch(run.stdout, /Setup stopped/);
  });

  it("the command is the first word that isn't an option", () => {
    assert.equal(firstWord(["--verbose", "setup", "--check"]), "setup");
    assert.equal(firstWord(["status", "setup"]), "status");
    assert.equal(firstWord(["--yes"]), undefined);
  });
});

// The hand-over (cli/install.mjs): a child Node runs installAndHandOver as `<child> setup`, with
// stand-ins for the install, its failure and the installed copy, and says which of them ran.
const child = path.join(scratch, "hand-over.mjs");
fs.writeFileSync(
  child,
  `import { installAndHandOver } from ${JSON.stringify(pathToFileURL(path.join(app, "src", "setupInterrupt.mjs")).href)};
const kind = process.env.CASE;
const sync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const code = await installAndHandOver({
  install: () => {
    if (kind === "during-install" || kind === "trial-died") process.kill(process.pid, "SIGINT");
    sync(30);
    if (kind === "trial-died") throw new Error("the installed launcher does not run: ");
    if (kind === "fails") throw new Error("can't put the openbots command in /x");
    return { changes: [] };
  },
  failed: (error) => { process.stdout.write("DIED " + error.message + "\\n"); process.exit(1); },
  handOver: () => {
    process.stdout.write("HANDED\\n");
    if (kind === "copy-died") { process.kill(process.pid, "SIGINT"); sync(30); return { status: null, signal: "SIGINT" }; }
    return { status: kind === "copy-stopped" ? 130 : 0, signal: null };
  },
});
process.stdout.write("EXIT " + code + "\\n");
process.exit(code);
`,
);
const handOver = (kind) => spawnSync(process.execPath, [child, "setup"], { encoding: "utf8", env: { ...env, CASE: kind }, timeout: 30_000 });

describe("Ctrl-C while a downloaded copy installs itself and hands over", () => {
  it("during the install: setup's line once the copy is whole, and nothing is handed over", () => {
    const run = handOver("during-install");
    assert.equal(run.status, 130, run.stdout + run.stderr);
    assert.equal(run.stdout, `${SETUP_STOPPED}\n`);
  });

  it("a failure that the Ctrl-C caused (the copy's trial died of it) reads as the stop, not as that failure", () => {
    const run = handOver("trial-died");
    assert.equal(run.status, 130, run.stdout + run.stderr);
    assert.equal(run.stdout, `${SETUP_STOPPED}\n`);
  });

  it("a failure without a Ctrl-C is said as it was", () => {
    const run = handOver("fails");
    assert.equal(run.status, 1);
    assert.equal(run.stdout, "DIED can't put the openbots command in /x\n");
  });

  it("the installed copy has Ctrl-C after the hand-over: this one says nothing over it and waits", () => {
    const run = handOver("copy-stopped");
    assert.equal(run.stdout, "HANDED\nEXIT 130\n");
    assert.equal(run.status, 130);
  });

  it("an installed copy that a Ctrl-C ended before it could say so gets setup's line from this one", () => {
    const run = handOver("copy-died");
    assert.equal(run.stdout, `HANDED\n${SETUP_STOPPED}\nEXIT 130\n`);
    assert.equal(run.status, 130);
  });

  it("the copy's own exit otherwise", () => {
    assert.equal(handOver("ok").stdout, "HANDED\nEXIT 0\n");
    const said = [];
    assert.equal(handedExit({ status: 2, signal: null }, (text) => said.push(text)), 2);
    assert.equal(handedExit({ status: null, signal: "SIGTERM" }, (text) => said.push(text)), 1);
    assert.deepEqual(said, []);
  });
});

// Setup's own handler, in the real CLI: a real Ctrl-C right after setup's first line, with and
// without a live supervisor of this install (a stand-in process whose command line names the
// install's supervisor.json, as the launcher's own check reads it).
const onHeader = path.join(scratch, "sigint-on-header.mjs");
fs.writeFileSync(
  onHeader,
  `const write = process.stdout.write.bind(process.stdout);
let sent = false;
process.stdout.write = (chunk, ...rest) => {
  if (!sent && String(chunk).startsWith("OpenBots ")) { sent = true; process.kill(process.pid, "SIGINT"); }
  return write(chunk, ...rest);
};
`,
);

describe("Ctrl-C in setup once OpenBots is running", () => {
  const setupStopped = (home) =>
    spawnSync(process.execPath, ["--import", pathToFileURL(onHeader).href, path.join(app, "bin", "openbots.mjs"), "setup", "--check"], { encoding: "utf8", env: { ...env, OPEN_BOTS_HOME: home }, timeout: 30_000 });

  it("says OpenBots keeps running when this install's supervisor is alive, and the plain line when it isn't", async () => {
    const home = path.join(scratch, "running");
    const runDir = path.join(home, "run");
    fs.mkdirSync(runDir, { recursive: true });
    const before = setupStopped(home);
    assert.equal(before.status, 130, before.stdout + before.stderr);
    assert.match(before.stdout, new RegExp(`^${SETUP_STOPPED.replace(/[.]/g, "\\.")}$`, "m"));
    assert.doesNotMatch(before.stdout, /keeps running/);

    const supervisor = spawnStandIn(path.join(runDir, "supervisor.json"), "setInterval(() => {}, 1000)", { stdio: "ignore" });
    const gone = new Promise((resolve) => supervisor.once("exit", resolve));
    try {
      fs.writeFileSync(path.join(runDir, "supervisor.pid"), `${supervisor.pid}\n`);
      const after = setupStopped(home);
      assert.equal(after.status, 130, after.stdout + after.stderr);
      assert.ok(after.stdout.split("\n").includes(setupStoppedLine({ running: true })), after.stdout);
      assert.ok(fs.existsSync(`/proc/${supervisor.pid}`) || process.platform !== "linux", "the Ctrl-C stopped setup only");
    } finally {
      supervisor.kill();
      await gone;
    }
  });
});

// A launcher API that doesn't answer while this install's own supervisor runs is busy or still
// starting: the CLI says so and waits, and never tells a person to start what is running.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { launcherLine } from "../src/cli/status.mjs";
import { challengeProof } from "../src/control/challenge.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { busySignal, launcherState, proveLauncher, silentWords } from "../src/launcherBusy.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { freePorts } from "./freePorts.mjs";
import { scratchDir } from "./scratch.mjs";
import { baseEnv, BIN, cli, plantStandInServer } from "./standInServer.mjs";
import { spawnStandIn } from "./standInSupervisor.mjs";

const root = fs.realpathSync(scratchDir("openbots-busy-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const linux = { skip: process.platform !== "linux" && "reads /proc" };
let installs = 0;

/** A stand-in supervisor (its argv names supervisor.json, as the real one's), listening on `listen` or nowhere. */
async function install({ port, listen = null, said = null }) {
  const runDir = path.join(root, `run-${(installs += 1)}`);
  fs.mkdirSync(runDir);
  const marker = path.join(runDir, "supervisor.json");
  fs.writeFileSync(marker, JSON.stringify({ control: { port } }));
  const child = spawnStandIn(marker, `const s = require("node:net").createServer(); ${listen === null ? "setInterval(() => {}, 1000); console.log('up');" : `s.listen(${listen}, "127.0.0.1", () => console.log("up"));`}`, { stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((resolve) => child.stdout.once("data", resolve));
  fs.writeFileSync(path.join(runDir, "supervisor.pid"), `${child.pid}\n`);
  if (said !== null) fs.writeFileSync(path.join(runDir, "state.json"), JSON.stringify({ supervisorPid: child.pid, listeners: said }));
  const gone = new Promise((resolve) => child.once("exit", resolve));
  return { layout: { runDir }, stop: () => (child.kill("SIGKILL"), gone) };
}

describe("what this install's supervisor says about a silent launcher API", linux, () => {
  it("holds the port: busy; runs with nobody there: starting; said it couldn't: failed; none runs: null", async () => {
    const [port] = await freePorts(1);
    for (const [options, expected] of [
      [{ port, listen: port }, "busy"],
      [{ port }, "starting"],
      [{ port, said: { control: { ok: false } } }, "failed"],
      [{ port: port + 1, listen: port }, "silent"],
    ]) {
      const made = await install(options);
      try {
        assert.equal(launcherState(made.layout, port), expected);
      } finally {
        await made.stop();
      }
      assert.equal(launcherState(made.layout, port), null, "its supervisor is gone");
    }
  });

  it("nobody seen on the port, where another account's program could not be: still starting, never taken", async () => {
    const [port] = await freePorts(1);
    const made = await install({ port });
    try {
      assert.equal(launcherState(made.layout, port, { check: () => ({ supported: true, listening: null, ok: false, reason: "", holders: [] }) }), "starting");
    } finally {
      await made.stop();
    }
  });

  it("another program on the port is never waited for, and never called busy", async () => {
    const other = net.createServer();
    await new Promise((resolve) => other.listen(0, "127.0.0.1", resolve));
    const { port } = other.address();
    const made = await install({ port });
    try {
      assert.equal(launcherState(made.layout, port), "taken");
      let tried = 0;
      const proof = await proveLauncher(port, "t", { look: () => launcherState(made.layout, port), attempts: 2, waitMs: 60_000, onWait: () => assert.fail("it waits"), challenge: async () => ((tried += 1), { answer: "none" }) });
      assert.deepEqual([proof, tried], [{ answer: "none", state: "taken" }, 2]);
      assert.equal(silentWords("taken", "u")[1], "NOT_THIS_INSTALL");
    } finally {
      await made.stop();
      other.close();
    }
  });
});

describe("what status says of whoever answers on the launcher's port", () => {
  it("nothing of this install's own; another program that answers there is named as one", async () => {
    const state = fs.mkdtempSync(path.join(root, "state-"));
    const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
    const token = ensureControlToken(path.join(state, "control"));
    let ours = true;
    const server = http.createServer((request, response) => {
      const nonce = new URL(request.url, "http://x").searchParams.get("nonce");
      response.end(JSON.stringify(ours ? { proof: challengeProof(token, { port: server.address().port, nonce }) } : { hello: "world" }));
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const asked = { layout, ctlPort: port };
    try {
      assert.equal(await launcherLine(asked), null);
      ours = false;
      assert.match(await launcherLine(asked), new RegExp(`^! another program holds http://127\\.0\\.0\\.1:${port}\\b.*nothing was sent to it`));
    } finally {
      server.close();
    }
  });
});

describe("waiting for a busy launcher", () => {
  it("goes on past the usual tries while it is busy, says so once, and takes the answer", async () => {
    let tried = 0;
    const said = [];
    const proof = await proveLauncher(1, "t", { look: () => "busy", attempts: 1, onWait: (state) => said.push(state), challenge: async () => ((tried += 1) < 3 ? { answer: "none" } : { answer: "ours" }) });
    assert.deepEqual([proof, tried, said], [{ answer: "ours" }, 3, ["busy"]]);
  });

  it("gives up after its wait, and one that stopped meanwhile is no longer waited for", async () => {
    const none = async () => ({ answer: "none" });
    assert.deepEqual(await proveLauncher(1, "t", { look: () => "starting", waitMs: 0, challenge: none }), { answer: "none", state: "starting" });
    let looks = 0;
    assert.deepEqual(await proveLauncher(1, "t", { look: () => ((looks += 1) < 2 ? "busy" : null), attempts: 1, challenge: none }), { answer: "none", state: null });
  });

  it("a request's limit is put off only while the launcher is busy", async () => {
    const ended = (look, waitMs) => {
      const began = Date.now();
      const { signal } = busySignal({ look, afterMs: 50, waitMs });
      return new Promise((resolve) => signal.addEventListener("abort", () => resolve(Date.now() - began)));
    };
    const [gone, busy] = await Promise.all([ended(() => null, 5_000), ended(() => "busy", 1_200)]);
    assert.ok(gone < 1_000, `${gone} ms`);
    assert.ok(busy >= 1_100, `${busy} ms`);
  });

  it("never says to start what is running", () => {
    for (const state of ["busy", "starting", "failed", "silent", "taken"]) assert.doesNotMatch(silentWords(state, "http://127.0.0.1:1")[0], /openbots start/);
    assert.match(silentWords(null, "u")[0], /openbots start/);
  });
});

/** What `openbots <args>` writes to a terminal (util-linux `script` gives it one). */
const atTerminal = (args, env) =>
  new Promise((resolve, reject) => {
    const command = [process.execPath, BIN, ...args].map((part) => `'${part}'`).join(" ");
    const child = spawn("script", ["-qec", command, "/dev/null"], { env: { ...env, TERM: "xterm" }, stdio: ["ignore", "pipe", "inherit"] });
    let shown = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (text) => (shown += text));
    child.once("error", reject);
    child.once("close", () => resolve(shown));
  });

/** Whose child process `pid` is (Linux). */
const parentOf = (pid) => Number(/^PPid:\s+(\d+)$/m.exec(fs.readFileSync(`/proc/${pid}/status`, "utf8"))?.[1]);

describe("the commands, with a launcher that is up and doesn't answer", linux, () => {
  it("`status` says it is busy; `pair` and `restart`'s check wait for it", { timeout: 180_000 }, async () => {
    const base = scratchDir("openbots-busy-cli-");
    const state = path.join(base, "state");
    const [t3, web, control] = await freePorts(3);
    const env = { ...baseEnv(), OPEN_BOTS_HOME: state, OPEN_BOTS_DEV_DIR: path.join(base, "dev"), OPEN_BOTS_GLIBC_COMPAT: "0", OPEN_BOTS_TEST_DEFAULT_PORTS: `${t3},${web},${control}` };
    plantStandInServer(state);
    let pid = null;
    try {
      const first = await cli(["start", "--no-web"], env);
      assert.equal(first.status, 0, first.stdout + first.stderr);
      pid = Number(fs.readFileSync(path.join(state, "run", "supervisor.pid"), "utf8"));
      assert.ok(fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").includes(path.join(state, "run", "supervisor.json")), "(witness) it is this test's own");
      // Its server holds an answer back: at a terminal `status` says what it does meanwhile, on a line it takes away.
      const serverPid = JSON.parse(fs.readFileSync(path.join(state, "run", "state.json"), "utf8")).t3Pid;
      assert.equal(parentOf(serverPid), pid, "(witness) the server is this test's own OpenBots' child");
      process.kill(serverPid, "SIGSTOP");
      try {
        const shown = await atTerminal(["status"], env);
        assert.match(shown, /\r\x1b\[2K\[openbots\] checking OpenBots …\r\x1b\[2K/);
      } finally {
        process.kill(serverPid, "SIGCONT");
      }
      // The whole process is held: its port still takes connections and nothing answers, as with a busy thread.
      process.kill(pid, "SIGSTOP");
      const status = await cli(["status"], env);
      assert.match(status.stdout, /OpenBots is running but busy: its launcher API/);
      assert.match(status.stderr, /^\[openbots\] waiting for OpenBots to answer …$/m, "it says what it waits for, beside its own output");
      assert.doesNotMatch(status.stdout + status.stderr, /openbots start/);
      const pairing = cli(["pair"], env);
      const listing = cli(["status", "--bots"], env);
      await new Promise((resolve) => setTimeout(resolve, 14_000));
      process.kill(pid, "SIGCONT");
      const [paired, bots] = await Promise.all([pairing, listing]);
      assert.equal(paired.status, 0, paired.stdout + paired.stderr);
      assert.match(paired.stdout, /OpenBots is running but busy; waiting for it to answer/);
      assert.match(paired.stdout, /open: http/);
      // The stand-in server has no Bots to list, so what comes back is the launcher's own failure: it answered.
      assert.doesNotMatch(bots.stderr, /still doesn't answer|didn't prove|openbots start/);
      assert.match(bots.stderr, /busy; waiting for it to answer/);
      assert.doesNotMatch(bots.stdout, /busy/, "a command's own output stays its own");
    } finally {
      if (pid !== null) {
        try {
          process.kill(pid, "SIGCONT");
        } catch {
          // it never started, or is gone
        }
      }
      const stopped = await cli(["stop"], env);
      assert.equal(stopped.status, 0, stopped.stdout + stopped.stderr);
    }
  });
});

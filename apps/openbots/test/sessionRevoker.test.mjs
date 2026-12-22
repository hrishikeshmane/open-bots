// The launcher's old server sessions are revoked for certain (limits/sessionRevoker.mjs), and
// before the server that would take them runs again (supervisor.mjs, on a stand-in server).
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { createSessionRevoker, QUIET_WAIT_MS } from "../src/limits/sessionRevoker.mjs";
import { launcherSession } from "../src/limits/t3.mjs";
import { freePorts } from "./freePorts.mjs";
import { scratchDir } from "./scratch.mjs";
import { baseEnv, cli, plantStandInServer, processesNaming } from "./standInServer.mjs";

const root = fs.realpathSync(scratchDir("openbots-session-revoker-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what, test, ms = 30_000) {
  for (const end = Date.now() + ms; ; await sleep(20)) {
    const value = test();
    if (value) return value;
    if (Date.now() > end) throw new Error(`never: ${what}`);
  }
}
const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "");

describe("the revoker", () => {
  it("tries a failed revoke again until it works, says so once, and says when it is done", async () => {
    const lines = [];
    let calls = 0;
    const revoker = createSessionRevoker({ revoke: async () => { calls += 1; if (calls < 3) throw new Error("the disk is full"); }, log: (line) => lines.push(line) });
    assert.equal(await revoker.add("s1"), false, "tried, not revoked");
    await until("it is revoked", () => revoker.pending().length === 0);
    assert.equal(calls, 3);
    assert.equal(lines.length, 2, lines.join("\n"));
    assert.match(lines[0], /could not be revoked yet \(the disk is full\).*no longer uses it/);
    assert.match(lines[1], /the old session is revoked/);
  });

  it("says nothing when it works at once, and several go at the same time", async () => {
    const lines = [];
    let most = 0;
    let now = 0;
    const revoker = createSessionRevoker({ revoke: async () => { most = Math.max(most, (now += 1)); await sleep(30); now -= 1; }, log: (line) => lines.push(line) });
    void revoker.add("s1");
    void revoker.add("s2");
    assert.equal(await revoker.settled(5_000), true);
    assert.equal(most, 2);
    assert.deepEqual(lines, []);
  });

  it("keeps what is left for the next launcher: ids, never a bearer, in an owner-only file", async () => {
    const file = path.join(root, "left.json");
    const first = createSessionRevoker({ file, revoke: async () => { throw new Error("no"); } });
    await first.add("s1");
    first.leave("s2");
    assert.deepEqual(JSON.parse(read(file)), ["s1", "s2"]);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    const revoked = [];
    const next = createSessionRevoker({ file, revoke: async (id) => revoked.push(id) });
    assert.equal(await next.settled(5_000), true);
    assert.deepEqual(revoked, ["s1", "s2"]);
    assert.equal(fs.existsSync(file), false);
  });

  it("a held start is let go at its limit, with no run going on and none beginning before the server was started", async () => {
    const runs = [];
    const revoker = createSessionRevoker({ revoke: async (_id, ms) => { runs.push(ms); throw new Error("no"); } });
    void revoker.add("s1");
    assert.equal(await revoker.settled(700), false);
    assert.ok(runs.slice(1).every((ms) => ms <= 700), "a run is over by the limit");
    const before = runs.length;
    await sleep(1_500);
    assert.equal(runs.length, before, "none while the server may be starting");
    revoker.started();
    await until("it tries on", () => runs.length > before);
  });

  /** A revoker on a clock of the test's, its server in `box.state`. */
  function rig({ state, fail = () => null }) {
    const box = { state, at: 0, runs: 0, lines: [] };
    box.revoker = createSessionRevoker({
      now: () => box.at,
      server: () => box.state,
      log: (line) => box.lines.push(line),
      revoke: async () => {
        box.runs += 1;
        const why = fail(box);
        if (why !== null) throw new Error(why);
      },
    });
    return box;
  }

  it("a server that ended or is starting is waited for in silence, and never sent anything; then it is revoked", async () => {
    const box = rig({ state: "away" });
    assert.equal(await box.revoker.add("s1"), false);
    await sleep(700);
    assert.equal(box.runs, 0, "no run while nobody of ours holds the port");
    box.state = "ours";
    await until("it is revoked", () => box.revoker.pending().length === 0);
    assert.equal(box.runs, 1);
    assert.deepEqual(box.lines, []);
  });

  it("a server that has just begun to listen turns the CLI away: that is a wait too", async () => {
    const box = rig({ state: "ours", fail: ({ runs }) => (runs < 3 ? "ServerAlreadyRunningError: a server already owns it" : null) });
    await box.revoker.add("s1");
    await until("it is revoked", () => box.revoker.pending().length === 0);
    assert.equal(box.runs, 3);
    assert.deepEqual(box.lines, []);
  });

  it("a wait that goes on past the limit is said, once", async () => {
    const box = rig({ state: "away" });
    await box.revoker.add("s1");
    await sleep(600);
    assert.deepEqual(box.lines, []);
    box.at = QUIET_WAIT_MS;
    await until("it is said", () => box.lines.length > 0);
    await sleep(2_500);
    assert.equal(box.lines.length, 1, box.lines.join("\n"));
    assert.match(box.lines[0], /could not be revoked yet \(this install's server doesn't answer on its port\)/);
  });

  it("another program on the port is said at the second look, and nothing is run", async () => {
    const box = rig({ state: "taken" });
    await Promise.all([box.revoker.add("s1"), box.revoker.add("s2")]);
    assert.deepEqual(box.lines, [], "the first look: the server may have ended this moment");
    await until("it is said", () => box.lines.length > 0, 3_000);
    assert.match(box.lines[0], /could not be revoked yet \(another program holds the server's port\)/);
    assert.equal(box.runs, 0);
  });

  it("another program there for one look only is not said: the server had ended, and the CLI revokes", async () => {
    const box = rig({ state: "taken" });
    await box.revoker.add("s1");
    box.state = "none";
    await until("it is revoked", () => box.revoker.pending().length === 0);
    assert.deepEqual(box.lines, []);
  });

  it("a session an earlier launcher left in its file (it was killed) is dropped and revoked, never used", async () => {
    const file = path.join(root, "launcher-t3-session.json");
    fs.writeFileSync(file, JSON.stringify({ token: "old", sessionId: "s-old", expiresAt: "2099-01-01T00:00:00.000Z" }));
    const revoked = [];
    const session = launcherSession({ command: "/bin/false", env: {}, t3Home: root }, { file, revoker: createSessionRevoker({ revoke: async (id) => revoked.push(id) }) });
    assert.equal(session.issued(), false);
    assert.equal(fs.existsSync(file), false);
    await until("it is revoked", () => revoked.length === 1);
    assert.deepEqual(revoked, ["s-old"]);
  });
});

/** An install on a stand-in server whose CLI logs each session it makes and revokes; a file named `fail` in `base` makes every revoke fail. */
async function install(name) {
  const base = path.join(root, name);
  const state = path.join(base, "state");
  fs.mkdirSync(path.join(base, "home"), { recursive: true });
  plantStandInServer(state, {
    auth: `const fs = require("node:fs"), base = ${JSON.stringify(base)}, log = (line) => fs.appendFileSync(base + "/cli.log", Date.now() + " " + line + "\\n");
  if (process.argv[3] === "session" && process.argv[4] === "issue") { const id = "s" + process.pid; log("issue " + id); console.log(JSON.stringify({ token: "bearer-" + id, sessionId: id, expiresAt: "2099-01-01T00:00:00.000Z" })); process.exit(0); }
  if (process.argv[3] === "session" && process.argv[4] === "revoke") { const failing = fs.existsSync(base + "/fail"); log((failing ? "refused " : "revoked ") + process.argv[5]); if (failing) console.error("the disk is full"); process.exit(failing ? 1 : 0); }
  console.log(JSON.stringify({ credential: "stand-in-pairing-code" }));
`,
  });
  const ports = await freePorts(2);
  const env = { ...baseEnv(), HOME: path.join(base, "home"), OPEN_BOTS_HOME: state, OPEN_BOTS_DEV_DIR: path.join(base, "dev"), OPEN_BOTS_GLIBC_COMPAT: "0" };
  const args = ["--no-web", "--port", String(ports[0]), "--control-port", String(ports[1])];
  const lines = () => read(path.join(base, "cli.log")).split("\n").filter(Boolean).map((line) => { const [at, what, id] = line.split(" "); return { at: Number(at), what, id }; });
  const log = () => read(path.join(state, "logs", "supervisor.log"));
  const session = () => { try { return JSON.parse(read(path.join(state, "run", "launcher-t3-session.json"))).sessionId; } catch { return null; } };
  return {
    base, state, lines, log, session,
    start: async () => { const up = await cli(["start", ...args], env); assert.equal(up.status, 0, up.stdout + up.stderr); },
    server: () => JSON.parse(read(path.join(state, "run", "state.json"))).t3Pid,
    starts: () => [...log().matchAll(/^\[([^\]]+)\] supervisor: server started/gm)].map((match) => Date.parse(match[1])),
    stop: async () => {
      fs.rmSync(path.join(base, "fail"), { force: true });
      const down = await cli(["stop"], env);
      assert.equal(down.status, 0, down.stdout + down.stderr);
      assert.deepEqual(processesNaming(path.join(state, "run", "supervisor.json")), [], "no supervisor left");
    },
  };
}

describe("the server isn't started again before the old session is revoked", { skip: process.platform !== "linux" }, () => {
  it("an ordinary restart: revoked before the server's start, a new session after it, and nothing about it in the log", async () => {
    const box = await install("plain");
    try {
      await box.start();
      const old = await until("the launcher's session", box.session);
      const from = box.log().length;
      process.kill(box.server(), "SIGKILL");
      await until("the server's second start", () => box.starts().length === 2);
      const revoked = box.lines().find((line) => line.what === "revoked" && line.id === old);
      assert.ok(revoked && revoked.at <= box.starts()[1], "revoked first");
      const next = await until("a new session", () => box.session() !== old && box.session());
      assert.notEqual(next, old);
      const said = box.log().slice(from).split("\n").filter((line) => / supervisor: /.test(line)).map((line) => line.replace(/^\[[^\]]+\] supervisor: /, "").replace(/\d+/g, "N"));
      assert.deepEqual(said.filter((line) => /session|revoke/.test(line)), [], "nothing new in the log");
    } finally {
      await box.stop();
    }
  });

  it("a revoke that keeps failing holds the start for 10 s, then the server starts; the old session is never used again, and is revoked once that works", async () => {
    const box = await install("failing");
    try {
      await box.start();
      const old = await until("the launcher's session", box.session);
      const from = box.log().length;
      fs.writeFileSync(path.join(box.base, "fail"), "");
      const killed = Date.now();
      process.kill(box.server(), "SIGKILL");
      await until("the server's second start", () => box.starts().length === 2, 40_000);
      const held = box.starts()[1] - killed;
      assert.ok(held > 9_000 && held < 20_000, `held ${held} ms`);
      const next = await until("a new session", () => box.session() !== old && box.session());
      assert.notEqual(next, old);
      const said = (words) => box.log().slice(from).split("\n").filter((line) => words.test(line)).length;
      assert.equal(said(/could not be revoked yet \(.*the disk is full/), 1, "said once, not per try");
      assert.equal(said(/starting the server before its old session is revoked/), 1);
      assert.ok(box.lines().filter((line) => line.what === "refused" && line.id === old).length > 1, "(witness) tried more than once");
      fs.rmSync(path.join(box.base, "fail"));
      await until("it is revoked at last", () => box.lines().some((line) => line.what === "revoked" && line.id === old), 70_000);
      await until("the log says so", () => said(/the old session is revoked$/) === 1);
    } finally {
      await box.stop();
    }
  });
});

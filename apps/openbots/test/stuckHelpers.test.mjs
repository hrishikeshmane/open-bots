// A sandbox helper of the server's Claude Code that waits for good (src/stuckHelpers.mjs): `stop` and
// `restart` end it, known by the mark its server gave it, and leave every other process alone. The
// real CLI and supervisor with a stand-in server; the helper is a `bwrap` by name that waits as the
// real one does (an eventfd that blocks), its parent gone. Linux only: no bwrap runs elsewhere.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { cleanEnv } from "../src/env.mjs";
import { lookAt, signalOurs } from "../src/ownProcess.mjs";
import { ourProcess } from "../src/pidFile.mjs";
import { endStuckHelpers, newServerMark, SERVER_MARK_ENV } from "../src/stuckHelpers.mjs";
import { freePorts } from "./freePorts.mjs";
import { scratchDir } from "./scratch.mjs";
import { baseEnv, cli, plantStandInServer } from "./standInServer.mjs";
import { until } from "./until.mjs";

const EVENTFD2 = { x64: 290, arm64: 19 }[process.arch];
const PERL = "/usr/bin/perl";
const skip = (process.platform !== "linux" || EVENTFD2 === undefined || !fs.existsSync(PERL)) && "it needs Linux and perl";
const NONBLOCK = 0o4000;

const started = [];
after(() => {
  for (const seen of started) signalOurs(seen, "SIGKILL");
});

/** A copy of perl under `name`, so the process runs a program of that name. */
function program(name, dir = scratchDir("openbots-stuck-")) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(fs.realpathSync(dir), name);
  if (!fs.existsSync(file)) fs.copyFileSync(PERL, file);
  fs.chmodSync(file, 0o755);
  return file;
}
/** What the helper runs: it holds an eventfd (`flags`) and sleeps; `orphan`: in a session of its own, its parent gone. */
const script = ({ flags = 0, orphan = true } = {}) =>
  `use POSIX; $| = 1; ${orphan ? "exit 0 if fork(); POSIX::setsid(); " : ""}my $fd = syscall(${EVENTFD2}, 0, ${flags}); die if $fd < 0; print "$$\\n"; close STDOUT; sleep 120;`;
/** Starts one with `mark` in its environment (null: none); resolves it as lookAt gives it. */
async function helper({ file = program("bwrap"), mark = null, ...how } = {}) {
  const child = spawn(file, ["-e", script(how)], { env: { PATH: "/usr/bin:/bin", ...(mark === null ? {} : { [SERVER_MARK_ENV]: mark }) }, stdio: ["ignore", "pipe", "ignore"] });
  const pid = Number(await new Promise((resolve) => child.stdout.once("data", (chunk) => resolve(String(chunk)))));
  if (how.orphan !== false) await until("its parent is gone", () => lookAt(pid)?.ppid !== child.pid);
  const seen = lookAt(pid);
  started.push(seen);
  return seen;
}
const runs = (seen) => lookAt(seen.pid)?.start === seen.start;
const runDir = () => {
  const dir = path.join(scratchDir("openbots-stuck-"), "run");
  fs.mkdirSync(dir);
  return dir;
};

describe("sandbox helpers that wait for good", { skip }, () => {
  it("ends the marked one alone: not the same process without the mark, nor one with another install's", async () => {
    const run = runDir();
    const mark = newServerMark(run);
    const [ours, nobodys, anothers] = await Promise.all([helper({ mark }), helper(), helper({ mark: newServerMark(runDir()) })]);
    assert.deepEqual(await endStuckHelpers(run), { ended: [ours.pid], left: [], unproven: [] });
    assert.deepEqual([ours, nobodys, anothers].map(runs), [false, true, true]);
    assert.equal(fs.existsSync(path.join(run, "server-marks.json")), false, "nothing of that server is left to look for");
  });

  it("one that waits and runs this install's own bwrap, without a mark, is named and left", async () => {
    const run = runDir();
    newServerMark(run);
    const own = program("bwrap");
    const [older, others] = await Promise.all([helper({ file: own }), helper()]);
    assert.deepEqual(await endStuckHelpers(run, { ownBwrap: own }), { ended: [], left: [], unproven: [older.pid] });
    assert.deepEqual([older, others].map(runs), [true, true]);
  });

  it("leaves a marked process that got to run: another program, a bwrap that runs one, one whose bwrap still runs", async () => {
    const run = runDir();
    const mark = newServerMark(run);
    const file = program("bwrap");
    // The last: a bwrap whose child is in the wait, as in every start.
    const parent = spawn(file, ["-e", `$| = 1; my $pid = fork(); if (!$pid) { ${script({ orphan: false })} } waitpid($pid, 0);`], { env: { PATH: "/usr/bin:/bin", [SERVER_MARK_ENV]: mark }, stdio: ["ignore", "pipe", "ignore"] });
    const starting = lookAt(Number(await new Promise((resolve) => parent.stdout.once("data", (chunk) => resolve(String(chunk))))));
    started.push(starting, lookAt(parent.pid));
    const kept = [await helper({ file: program("editor"), mark }), await helper({ file, mark, flags: NONBLOCK }), starting];
    assert.deepEqual(await endStuckHelpers(run), { ended: [], left: [], unproven: [] });
    assert.deepEqual(kept.map(runs), [true, true, true]);
  });

  it("one that can't be ended is said, and the next stop still knows it", async () => {
    const run = runDir();
    const ours = await helper({ mark: newServerMark(run) });
    const none = () => {};
    assert.deepEqual(await endStuckHelpers(run, { waitMs: 50, step: 10, kill: none }), { ended: [], left: [ours.pid], unproven: [] });
    newServerMark(run); // a start in between
    assert.deepEqual((await endStuckHelpers(run)).ended, [ours.pid]);
  });

  it("a mark that can't be recorded keeps no server down, and proves nothing", async () => {
    const run = path.join(runDir(), "gone");
    const mark = newServerMark(run);
    assert.match(mark, /^[0-9a-f-]{36}$/);
    const theirs = await helper({ mark });
    assert.deepEqual(await endStuckHelpers(run), { ended: [], left: [], unproven: [] });
    assert.equal(runs(theirs), true);
  });

  it("a mark from outside is not passed on", () => {
    assert.equal(SERVER_MARK_ENV in cleanEnv({}, { [SERVER_MARK_ENV]: "another's", PATH: "/bin" }), false);
  });

  it("`restart`, a start after a service manager's stop, and `stop` end what their server's children left, say what they can't prove, and touch nothing else", async () => {
    const state = path.join(fs.realpathSync(scratchDir("openbots-stuck-")), "state");
    plantStandInServer(state);
    const own = program("bwrap", path.join(state, "tools", "bin"));
    const pids = path.join(path.dirname(state), "pids");
    // The server starts one helper as it comes up, as its check of Claude Code does.
    const [runtime] = fs.readdirSync(path.join(state, "runtime")).filter((name) => name.startsWith("t3-"));
    const server = path.join(state, "runtime", runtime, "t3");
    fs.chmodSync(server, 0o755);
    fs.writeFileSync(server, `#!/usr/bin/env node\nif (process.argv[2] === "serve") require("node:child_process").spawn(${JSON.stringify(own)}, ["-e", ${JSON.stringify(script())}], { stdio: ["ignore", require("node:fs").openSync(${JSON.stringify(pids)}, "a"), "ignore"] });\nrequire(${JSON.stringify(path.join(path.dirname(state), "server-package", "stand-in.cjs"))});\n`);
    const ports = await freePorts(3);
    const env = { ...baseEnv(), OPEN_BOTS_HOME: state, OPEN_BOTS_DEV_DIR: path.join(path.dirname(state), "dev"), OPEN_BOTS_GLIBC_COMPAT: "0", OPEN_BOTS_TEST_DEFAULT_PORTS: ports.join(",") };
    const left = async (count) => {
      const listed = () => (fs.existsSync(pids) ? fs.readFileSync(pids, "utf8").split("\n").filter(Boolean).map(Number) : []);
      await until("the server's helper waits", () => listed().length === count && lookAt(listed().at(-1)) !== null);
      const seen = lookAt(listed().at(-1));
      started.push(seen);
      return seen;
    };
    const [elsewhere, unproven] = await Promise.all([helper(), helper({ file: own })]);
    try {
      const up = await cli(["start", "--no-web"], env);
      assert.equal(up.status, 0, up.stdout + up.stderr);
      const first = await left(1);
      const again = await cli(["restart", "--no-web"], env);
      assert.equal(again.status, 0, again.stdout + again.stderr);
      assert.equal(runs(first), false, "a restart ends the one before it");
      const second = await left(2);
      assert.equal(runs(second), true);
      // As a service manager restarts it: the supervisor alone is told to stop, then the next one starts.
      const run = path.join(state, "run");
      const supervisor = ourProcess(Number(fs.readFileSync(path.join(run, "supervisor.pid"), "utf8")), path.join(run, "supervisor.json"));
      assert.equal(signalOurs(supervisor, "SIGTERM"), "process");
      await until("the supervisor has stopped", () => !runs(supervisor));
      assert.equal(runs(second), true, "(witness) that alone leaves it");
      const next = await cli(["start", "--no-web"], env);
      assert.equal(next.status, 0, next.stdout + next.stderr);
      assert.equal(runs(second), false, "the next start ends it");
      const third = await left(3);
      const stopped = await cli(["stop"], env);
      assert.equal(stopped.status, 0, stopped.stdout + stopped.stderr);
      assert.equal(runs(third), false);
      assert.match(stopped.stdout, new RegExp(`left alone: a sandbox process that waits for nothing \\(pid ${unproven.pid}\\)`));
      assert.match(stopped.stdout, /OpenBots stopped/);
      assert.doesNotMatch(stopped.stdout, new RegExp(`\\b${elsewhere.pid}\\b`));
      assert.deepEqual([elsewhere, unproven].map(runs), [true, true]);
    } finally {
      await cli(["stop"], env);
    }
  });
});

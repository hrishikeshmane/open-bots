// Which process a recorded pid is, before it is signalled (src/ownProcess.mjs). Every process here is
// one this file starts, the bystanders too.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { orphanedT3, signalSupervisor } from "../src/cli/lifecycle.mjs";
import { killBox } from "../src/computer/box.mjs";
import { endsWithArgs, fromPs, groupIsOurs, isRecorded, lookAt, signalOurs, startOf } from "../src/ownProcess.mjs";
import { ourLivePid, ourProcess } from "../src/pidFile.mjs";
import { scratchDir } from "./scratch.mjs";
import { spawnStandIn } from "./standInSupervisor.mjs";
import { until } from "./until.mjs";

const linux = fs.existsSync("/proc/self/stat");
const children = [];
const runs = (child) => child.exitCode === null && child.signalCode === null;
const gone = (child) => (runs(child) ? new Promise((resolve) => child.once("exit", resolve)) : Promise.resolve());
after(async () => {
  for (const child of children) child.kill("SIGKILL");
  await Promise.all(children.map(gone));
});
const keep = (child) => (children.push(child), child);
const WAIT = "process.stdout.write('up\\n'); setInterval(() => {}, 1000);";
const up = async (child) => (await new Promise((resolve) => child.stdout.once("data", resolve)), child);
/** A program of the test's own that waits, started with `args`. */
const program = (args, { name = "editor.cjs", options = {} } = {}) => {
  const file = path.join(scratchDir("openbots-own-"), name);
  fs.writeFileSync(file, WAIT);
  return up(keep(spawn(process.execPath, [file, ...args], { stdio: ["ignore", "pipe", "ignore"], ...options })));
};
/** Signals noted instead of sent. */
const noted = () => {
  const sent = [];
  return { sent, kill: (pid, signal) => void sent.push([pid, signal]) };
};
/** The options that hide /proc, as on a Mac: `ps` answers. */
const ways = linux ? [["/proc", {}], ["ps", { procRoot: "/nowhere" }]] : [["ps", {}]];

/** An install's run folder with a recorded server: `cli` as orphanedT3 reads it. */
function install({ command = "/opt/t3", record }) {
  const runDir = path.join(scratchDir("openbots-own-"), "run");
  fs.mkdirSync(runDir);
  const t3Home = path.join(path.dirname(runDir), "t3");
  const args = ["serve", "--host", "127.0.0.1", "--port", "1", "--base-dir", t3Home];
  fs.writeFileSync(path.join(runDir, "supervisor.json"), JSON.stringify({ command, args }));
  const cli = { statePath: path.join(runDir, "state.json"), layout: { runDir, t3Home } };
  const write = (state) => fs.writeFileSync(cli.statePath, JSON.stringify(state));
  if (record) write(record);
  return { cli, args, t3Home, runDir, write };
}

describe("the process that has a pid", () => {
  for (const [way, options] of ways) {
    it(`is told by when it began, by ${way}: the same one again, another start is another process`, async () => {
      const child = await program(["one"]);
      const seen = lookAt(child.pid, options);
      assert.equal(seen.pid, child.pid);
      assert.equal(seen.ppid, process.pid);
      assert.equal(isRecorded(lookAt(child.pid, options), seen.start), true);
      assert.equal(startOf(child.pid, options), seen.start);
      for (const other of ["1", "1@x", "", null, undefined, 5, "Thu Dec 24 01:02:03 2026"]) assert.equal(isRecorded(seen, other), false, String(other));
      child.kill("SIGKILL");
      await gone(child);
      assert.equal(lookAt(child.pid, options), null);
      for (const pid of [0, 1, -5, 1.5, null, undefined, "7"]) assert.equal(lookAt(pid, options), null, String(pid));
    });
  }

  for (const [way, options] of ways) {
    it(`one that ended and nobody collected yet is none, by ${way}`, async () => {
      const parent = keep(spawn("perl", ["-e", '$| = 1; my $p = fork(); exit 0 if !$p; print "$p\\n"; sleep 60;'], { stdio: ["ignore", "pipe", "ignore"] }));
      const pid = Number(await new Promise((resolve) => parent.stdout.once("data", (chunk) => resolve(String(chunk)))));
      await until("it has ended", () => lookAt(pid, options) === null);
      assert.doesNotThrow(() => process.kill(pid, 0), "(witness) the system still lists it");
    });
  }

  it("a start from before a restart of the computer names no process now", () => {
    assert.equal(isRecorded({ start: "500@boot-b" }, "500@boot-a"), false);
    assert.equal(isRecorded({ start: "500@boot-b" }, "500@boot-b"), true);
    assert.equal(isRecorded({ start: "500" }, "500@boot-a"), true, "where the boot can't be read, the time alone");
  });

  it("reads ps lines, the date in the C locale and a command with spaces; not a line it can't read", () => {
    assert.deepEqual(fromPs("  812     1   700 S+   Thu Dec  3 10:00:00 2026     /Applications/My App/node a b\n  9 1 9 Z Thu Dec 24 01:02:03 2026 (node)\nPID PPID\n"), [
      { pid: 812, ppid: 1, pgid: 700, session: null, start: "2026-12-03T10:00:00.000Z", ended: false, command: "/Applications/My App/node a b" },
      { pid: 9, ppid: 1, pgid: 9, session: null, start: "2026-12-24T01:02:03.000Z", ended: true, command: "(node)" },
    ]);
  });

  it("a command line ends with the arguments only as arguments of their own", () => {
    const args = ["/s/t3", "serve", "--base-dir", "/s/home"];
    for (const seen of [{ args: ["/bin/node", ...args] }, { args }, { command: `/bin/node ${args.join(" ")}` }]) assert.equal(endsWithArgs(seen, args), true, JSON.stringify(seen));
    for (const seen of [{ args: [...args, "more"] }, { args: args.slice(1) }, { args: ["x/s/t3", ...args.slice(1)] }, { args: ["vim", args.join(" ")] }, { command: `x${args.join(" ")}` }, { command: `${args.join(" ")}/log` }, null]) assert.equal(endsWithArgs(seen, args), false, JSON.stringify(seen));
    assert.equal(endsWithArgs({ args: ["a"] }, []), false);
  });
});

describe("the recorded server, after its supervisor died", () => {
  it("is the process with the recorded pid AND start: one that got the pid later is left alone", async () => {
    const server = await program(["anything"]);
    const record = { t3Pid: server.pid, t3Started: startOf(server.pid), supervisorPid: 4242 };
    assert.equal(orphanedT3(install({ record }).cli)?.pid, server.pid);
    assert.equal(orphanedT3(install({ record: { ...record, t3Started: "1" } }).cli), null, "another start: a pid used again");
    // Even one whose command line is the server's own.
    const made = install({});
    const twin = await program(made.args, { name: "t3" });
    made.write({ t3Pid: twin.pid, t3Started: "1", supervisorPid: 4242 });
    assert.equal(orphanedT3(made.cli), null);
  });

  it("from an older version's record, without a start: only the server's own program and folder, as arguments of their own", async () => {
    const file = path.join(scratchDir("openbots-own-"), "t3");
    fs.writeFileSync(file, WAIT);
    const made = install({ command: file });
    const server = await up(keep(spawn(process.execPath, [file, ...made.args], { stdio: ["ignore", "pipe", "ignore"] })));
    made.write({ t3Pid: server.pid, supervisorPid: 4242 });
    assert.equal(orphanedT3(made.cli)?.pid, server.pid);
    const bystanders = {
      "an editor on the server's folder": await program([made.t3Home]),
      "a tail on a file in it": await program(["-f", path.join(made.t3Home, "server.log")]),
      "another program with the server's arguments": await program(made.args),
      "the server's program on another folder": await up(keep(spawn(process.execPath, [file, ...made.args.slice(0, -1), `${made.t3Home}-2`], { stdio: ["ignore", "pipe", "ignore"] }))),
      "its whole command line as one argument": await program([[file, ...made.args].join(" ")]),
    };
    for (const [what, child] of Object.entries(bystanders)) {
      // The last one is told apart from the server only by the split arguments, which `ps` doesn't give.
      if (!linux && what.startsWith("its whole")) continue;
      made.write({ t3Pid: child.pid, supervisorPid: 4242 });
      assert.equal(orphanedT3(made.cli), null, what);
    }
    fs.rmSync(path.join(made.runDir, "supervisor.json"));
    made.write({ t3Pid: server.pid, supervisorPid: 4242 });
    assert.equal(orphanedT3(made.cli), null, "nothing says what the server was started with");
  });

  it("no record, a broken one or no pid is no server", () => {
    assert.equal(orphanedT3(install({}).cli), null);
    for (const record of [null, [], { t3Pid: null }, { t3Pid: "12" }, { t3Pid: 1 }, { t3Pid: 0 }]) assert.equal(orphanedT3(install({ record }).cli), null, JSON.stringify(record));
  });
});

/** A `code` leader in a session and group of its own that starts one member and then stays or exits: `{ leader, member }`. */
async function group({ stays }) {
  const code = `const child = require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(WAIT)}], { stdio: ["ignore", "pipe", "ignore"] });
child.stdout.once("data", () => process.stdout.write(child.pid + "\\n", () => ${stays ? "setInterval(() => {}, 1000)" : "process.exit(0)"}));`;
  const leader = keep(spawn(process.execPath, ["-e", code], { stdio: ["ignore", "pipe", "ignore"], detached: true }));
  const member = Number(await new Promise((resolve) => leader.stdout.once("data", (chunk) => resolve(String(chunk)))));
  if (!stays) await gone(leader);
  return { leader, member };
}
/**
 * A terminal's job that isn't a supervisor's group: its first process starts `server` and ends, and
 * the terminal itself puts an editor in the same group. Perl, as Node can't move a process between groups.
 */
async function job() {
  const terminal = keep(spawn("perl", ["-e", `$| = 1; pipe(R, W);
my $first = fork(); if (!$first) { setpgrp(0, 0); my $server = fork(); if (!$server) { exec "sleep", "60" } syswrite(W, "$server\\n"); exit 0; }
my $server = <R>; chomp $server;
my $editor = fork(); if (!$editor) { setpgrp(0, $first); exec "sleep", "61" }
waitpid($first, 0); $SIG{TERM} = sub { kill "KILL", $server, $editor; waitpid($editor, 0); exit 0 };
print "$first $server $editor\\n"; sleep 60;`], { stdio: ["ignore", "pipe", "inherit"], detached: true }));
  const [first, server, editor] = String(await new Promise((resolve) => terminal.stdout.once("data", resolve))).trim().split(" ").map(Number);
  await until("both in the job's group", () => [server, editor].every((pid) => lookAt(pid)?.pgid === first));
  return { first, server, editor, end: () => (terminal.kill("SIGTERM"), gone(terminal)) };
}

describe("the group a signal reaches", () => {
  for (const [way, options] of ways) {
    it(`by ${way}: the leader's own, with the leader there or gone`, async () => {
      for (const stays of [true, false]) {
        const { leader, member } = await group({ stays });
        const server = lookAt(member, options);
        assert.equal(server.pgid, leader.pid);
        assert.equal(groupIsOurs(leader.pid, server, options), true, `stays ${stays}`);
        const { sent, kill } = noted();
        assert.equal(signalOurs(server, "SIGTERM", { leader: leader.pid, kill, ...options }), "group");
        assert.deepEqual(sent, [[-leader.pid, "SIGTERM"]]);
        assert.equal(signalOurs(server, "SIGKILL", { leader: leader.pid, ...options }), "group");
        await until("the group ends", () => lookAt(member, options) === null);
        if (stays) await gone(leader);
      }
    });

    it(`by ${way}: a group with someone else in it is never signalled: the server alone`, async () => {
      const { first, server, editor, end } = await job();
      const seen = lookAt(server, options);
      assert.equal(groupIsOurs(first, seen, options), false);
      assert.equal(signalOurs(seen, "SIGKILL", { leader: first, ...options }), "process");
      await until("the server ends", () => lookAt(server, options) === null);
      assert.notEqual(lookAt(editor, options), null, "the editor in the same group still runs");
      const { sent, kill } = noted();
      signalOurs(lookAt(editor, options), "SIGKILL", { leader: 999_999, kill, ...options });
      assert.deepEqual(sent, [[editor, "SIGKILL"]], "nor a group it isn't in");
      await end();
    });
  }

  it("a group is ours only with the very process in it that is known to be ours", async () => {
    const { leader, member } = await group({ stays: true });
    const server = lookAt(member);
    assert.equal(groupIsOurs(leader.pid, { ...server, start: "1" }), false, "another process has its pid");
    assert.equal(groupIsOurs(leader.pid, lookAt(process.pid)), false, "one that isn't in it");
    for (const id of [0, 1, -3, null]) assert.equal(groupIsOurs(id, server), false);
    assert.equal(groupIsOurs(leader.pid, server, { procRoot: "/nowhere", run: () => ({ error: new Error("ENOENT") }) }), null, "nothing says who is in it");
    assert.equal(signalOurs(server, "SIGKILL", { leader: leader.pid }), "group");
    await gone(leader);
    await until("the member ends", () => lookAt(member) === null);
  });

  it("looks again right before each signal: a pid that changed hands is left alone", async () => {
    const child = await program([]);
    const seen = lookAt(child.pid);
    const { sent, kill } = noted();
    assert.equal(signalOurs({ ...seen, start: "1" }, "SIGKILL", { kill }), null);
    assert.equal(signalOurs(seen, "SIGKILL", { kill }), "process");
    child.kill("SIGKILL");
    await gone(child);
    assert.equal(signalOurs(seen, "SIGKILL", { kill }), null);
    assert.deepEqual(sent, [[child.pid, "SIGKILL"]]);
  });
});

describe("the background process of a pid file", () => {
  const files = (name) => {
    const dir = path.join(scratchDir("openbots-own-"), "run");
    fs.mkdirSync(dir);
    const config = path.join(dir, `${name}.json`);
    fs.writeFileSync(config, "{}");
    return { config, dir, record: (state) => fs.writeFileSync(path.join(dir, "state.json"), JSON.stringify(state)) };
  };
  for (const name of ["supervisor", "sidecar"]) {
    it(`the ${name}: by its record's start, and without one by its own script and config`, async () => {
      const { config, dir, record } = files(name);
      const ours = await up(keep(spawnStandIn(config, WAIT, { stdio: ["ignore", "pipe", "ignore"], detached: true })));
      assert.equal(ourLivePid(ours.pid, config), ours.pid, "still starting: no record yet");
      record({ [`${name}Pid`]: ours.pid });
      assert.equal(ourLivePid(ours.pid, config), ours.pid, "an older version's record");
      record({ [`${name}Pid`]: ours.pid, [`${name}Started`]: startOf(ours.pid) });
      assert.equal(ourProcess(ours.pid, config)?.pid, ours.pid);
      record({ [`${name}Pid`]: ours.pid, [`${name}Started`]: "1" });
      assert.equal(ourProcess(ours.pid, config), null, "the pid went to another process, whatever it is called");
      record({ [`${name}Pid`]: ours.pid + 1, [`${name}Started`]: "1" });
      assert.equal(ourLivePid(ours.pid, config), ours.pid, "a record of an earlier one says nothing of this one");
      fs.rmSync(path.join(dir, "state.json"));
      for (const args of [[config], ["-f", config], [`${dir}/${name}.mjs`, config, "more"], [`other-${name}.mjs`, config], [`${name}.mjs`, `${config}.bak`]]) assert.equal(ourLivePid((await program(args)).pid, config), null, args.join(" "));
      if (name === "supervisor") {
        const cli = { layout: { runDir: dir } };
        const editor = await program([config], { options: { detached: true } });
        assert.equal(signalSupervisor(cli, editor.pid, "SIGKILL"), null);
        assert.equal(signalSupervisor(cli, null, "SIGKILL"), null);
        assert.equal(signalSupervisor(cli, ours.pid, "SIGKILL"), "group");
        await gone(ours);
        assert.ok(runs(editor));
      }
    });
  }

  it("a Bot's browser box: only the process it was at launch", async () => {
    const box = await program([], { options: { detached: true } });
    const seen = lookAt(box.pid);
    killBox(null);
    killBox({ ...seen, start: "1" });
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.ok(runs(box));
    killBox(seen);
    await gone(box);
    assert.equal(box.signalCode, "SIGKILL");
  });
});

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";

import { settleAndNote, stillLeft } from "../src/leftBehind.mjs";
import { hasEnded, lookAt } from "../src/ownProcess.mjs";
import { groupAlive, groupMembers, leftWords, settleGroup } from "../src/processGroup.mjs";
import { scratchDir } from "./scratch.mjs";

const nap = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const gone = (pid) => {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return error.code === "ESRCH";
  }
};
const until = async (test, ms = 5000) => {
  for (const at = Date.now(); Date.now() - at < ms; await nap(20)) if (test()) return true;
  return test();
};

/**
 * What `stop` meets: a group whose leader (the supervisor) has exited and left one member running
 * `code`, as the notifier's revoke outlived it. `{ pgid, member }`: the group id is the leader's pid.
 */
const leftover = async (code) => {
  const start = `const child = require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(code)}], { stdio: "ignore" }); child.unref(); process.stdout.write(String(child.pid), () => process.exit(0));`;
  const leader = spawn(process.execPath, ["-e", start], { stdio: ["ignore", "pipe", "ignore"], detached: true });
  let out = "";
  leader.stdout.on("data", (chunk) => (out += chunk));
  await new Promise((resolve) => leader.once("close", resolve));
  const member = Number(out);
  assert.ok(Number.isInteger(member) && member > 1, `the member's pid (${out})`);
  assert.ok(await until(() => gone(leader.pid)), "the leader has exited");
  return { pgid: leader.pid, member };
};
const stop = async (pid) => {
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // gone already
  }
  await until(() => gone(pid));
};

/** process.kill, recording every signal it sends (0 is a look, not a signal). */
const recording = () => {
  const sent = [];
  const kill = (pid, signal) => {
    if (signal !== 0) sent.push(signal);
    return process.kill(pid, signal);
  };
  return { sent, kill };
};
const esrch = () => Object.assign(new Error("no such process"), { code: "ESRCH" });

describe("settleGroup: what is left of a group once its leader exited", () => {
  it("answers at once for a group that is gone, and signals nothing", async () => {
    const sent = [];
    const left = await settleGroup(424242, {
      kill: (pid, signal) => {
        if (signal !== 0) sent.push(signal);
        throw esrch();
      },
    });
    assert.deepEqual(left, []);
    assert.deepEqual(sent, []);
  });

  it("waits for a member that ends by itself, and signals nothing", async () => {
    const { pgid, member } = await leftover("setTimeout(() => {}, 1000)");
    const { sent, kill } = recording();
    try {
      assert.equal(groupAlive(pgid), true, "the member is there to wait for");
      assert.deepEqual(await settleGroup(pgid, { settleMs: 10_000, kill }), []);
      assert.deepEqual(sent, []);
      assert.ok(gone(member), "it returned once the member was gone");
      assert.equal(groupAlive(pgid), false);
    } finally {
      await stop(member);
    }
  });

  it("past its wait, ends a member that stays with SIGTERM", async () => {
    const { pgid, member } = await leftover("setInterval(() => {}, 1000)");
    const { sent, kill } = recording();
    try {
      assert.deepEqual(await settleGroup(pgid, { settleMs: 200, termMs: 5000, kill }), []);
      assert.deepEqual(sent, ["SIGTERM"]);
      assert.ok(await until(() => gone(member)));
    } finally {
      await stop(member);
    }
  });

  it("then with SIGKILL when SIGTERM is not enough", async () => {
    const ready = path.join(scratchDir("openbots-group-"), "ready");
    const { pgid, member } = await leftover(`process.on('SIGTERM', () => {}); setInterval(() => {}, 1000); require("node:fs").writeFileSync(${JSON.stringify(ready)}, "")`);
    const { sent, kill } = recording();
    try {
      // Its SIGTERM handler is in place before it is signalled.
      assert.ok(await until(() => fs.existsSync(ready), 10_000), "the member takes SIGTERM");
      const told = [];
      assert.deepEqual(await settleGroup(pgid, { settleMs: 100, termMs: 300, killMs: 5000, kill, onSignal: (signal) => told.push(signal) }), []);
      assert.deepEqual(sent, ["SIGTERM", "SIGKILL"]);
      assert.deepEqual(told, ["SIGTERM", "SIGKILL"], "stop's timings are told each signal it sent");
    } finally {
      await stop(member);
    }
  });

  it("never signals a group whose leader pid is alive: that id is someone else's now", async () => {
    // A process that got the pid and leads a group of its own (an editor, a build).
    const stranger = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", detached: true });
    await new Promise((resolve) => stranger.once("spawn", resolve));
    const { sent, kill } = recording();
    try {
      assert.deepEqual(await settleGroup(stranger.pid, { settleMs: 100, termMs: 100, killMs: 100, kill }), []);
      assert.deepEqual(sent, []);
      assert.equal(gone(stranger.pid), false, "the stranger still runs");
    } finally {
      await stop(stranger.pid);
    }
  });

  it("never signals a group whose members our leader did not start: its number was used again", async () => {
    const { pgid, member } = await leftover("setInterval(() => {}, 1000)");
    const { sent, kill } = recording();
    try {
      assert.deepEqual(await settleGroup(pgid, { settleMs: 100, kill, mine: () => false }), []);
      assert.deepEqual(await settleGroup(pgid, { settleMs: 100, kill, mine: () => null }), [member], "can't be told: named, not signalled");
      assert.deepEqual(sent, []);
      assert.equal(gone(member), false);
    } finally {
      await stop(member);
    }
  });

  it("never signals when the id is reused between two looks, even after its wait ran out", async () => {
    // Our group's last member exits and a stranger takes the id as the wait runs out: the look just
    // before the signal sees a live process with that pid.
    let looks = 0;
    const sent = [];
    const kill = (pid, signal) => {
      if (signal !== 0) return void sent.push(signal);
      if (pid === -5150) return; // a group 5150 has members (first ours, then the stranger's)
      looks += 1;
      if (looks <= 3) throw esrch(); // our leader is gone
    };
    assert.deepEqual(await settleGroup(5150, { settleMs: 20, termMs: 20, killMs: 20, step: 10, kill, mine: () => true, members: () => [5151] }), []);
    assert.deepEqual(sent, []);
  });

  it("names what is still there when nothing removes it, and says when it can't tell", async () => {
    const sent = [];
    const kill = (pid, signal) => {
      if (signal !== 0) return void sent.push(signal);
      if (pid > 0) throw esrch(); // the leader is gone; the group answers
    };
    assert.deepEqual(await settleGroup(5150, { settleMs: 20, termMs: 20, killMs: 20, step: 10, kill, mine: () => true, members: () => [5151, 5152] }), [5151, 5152]);
    assert.deepEqual(sent, ["SIGTERM", "SIGKILL"]);
    assert.equal(await settleGroup(5150, { settleMs: 20, termMs: 20, killMs: 20, step: 10, kill, mine: () => true, members: () => null }), null);
  });

  it("signals nothing more once what is there is someone else's (EPERM), and names it", async () => {
    const sent = [];
    const kill = (pid, signal) => {
      if (signal === 0 && pid > 0) throw esrch();
      if (signal !== 0) sent.push(signal);
      throw Object.assign(new Error("not permitted"), { code: "EPERM" });
    };
    assert.deepEqual(await settleGroup(5150, { settleMs: 20, step: 10, members: () => [5151], kill, mine: () => true }), [5151]);
    assert.deepEqual(sent, ["SIGTERM"]);
  });
});

describe("settleGroup: a leader that ended and that nobody collects, as in a container without an init", () => {
  /**
   * A leader with one member running, both started by a parent that is then stopped, so that it can't
   * collect the leader when that ends. `{ pgid, member, end }`.
   */
  const uncollected = async () => {
    const lead = `const child = require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" }); process.stdout.write(process.pid + " " + child.pid + "\\n"); setInterval(() => {}, 1000);`;
    const parent = spawn(process.execPath, ["-e", `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(lead)}], { stdio: ["ignore", "inherit", "ignore"], detached: true }); setInterval(() => {}, 1000);`], { stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    parent.stdout.on("data", (chunk) => (out += chunk));
    assert.ok(await until(() => out.endsWith("\n"), 10_000), "both run");
    const [pgid, member] = out.trim().split(" ").map(Number);
    parent.kill("SIGSTOP");
    process.kill(pgid, "SIGKILL");
    assert.ok(await until(() => hasEnded(pgid)), "the leader has ended and is not collected");
    assert.equal(gone(pgid), false, "(witness) its pid still answers");
    return { pgid, member, end: async () => (await stop(member), parent.kill("SIGKILL")) };
  };

  it("ends the member that stays, and records nothing as left", async () => {
    const { pgid, member, end } = await uncollected();
    try {
      const run = scratchDir("openbots-group-");
      assert.deepEqual(await settleAndNote(run, pgid, { settleMs: 200, termMs: 5000 }), []);
      assert.equal(lookAt(member), null, "all gone is said only once it is");
      assert.deepEqual(stillLeft(run), []);
    } finally {
      await end();
    }
  });

  it("names the member when nothing ends it, and keeps it on record", async () => {
    const { pgid, member, end } = await uncollected();
    try {
      const run = scratchDir("openbots-group-");
      const held = (pid, signal) => (signal === 0 ? process.kill(pid, 0) : true);
      assert.deepEqual(await settleAndNote(run, pgid, { settleMs: 50, termMs: 50, killMs: 50, step: 10, kill: held }), [member]);
      assert.deepEqual(stillLeft(run).map(({ pid }) => pid), [member]);
    } finally {
      await end();
    }
  });

  it("answers at once when nobody else is in the group, and signals nothing", async () => {
    const { pgid, member, end } = await uncollected();
    try {
      process.kill(member, "SIGKILL");
      assert.ok(await until(() => lookAt(member) === null));
      const { sent, kill } = recording();
      const began = Date.now();
      assert.deepEqual(await settleGroup(pgid, { settleMs: 10_000, kill }), []);
      assert.ok(Date.now() - began < 5000, "it doesn't wait for a leader that nobody collects");
      assert.deepEqual(sent, []);
    } finally {
      await end();
    }
  });

  it("a pid that can't be read is not called ended", () => {
    assert.equal(hasEnded(process.pid), false);
    assert.equal(hasEnded(424242, { procRoot: scratchDir("openbots-group-"), run: () => ({ error: new Error("ENOENT") }) }), false);
  });
});

describe("groupMembers", () => {
  it("reads the pids of one group from ps", () => {
    const run = () => ({ status: 0, stdout: "  101   100\n  102   100\n  200   200\n  7   1\n" });
    assert.deepEqual(groupMembers(100, run), [101, 102]);
  });

  it("can't tell (null) when ps can't be run or fails, never an empty list", () => {
    assert.equal(groupMembers(100, () => ({ error: new Error("ENOENT") })), null);
    assert.equal(groupMembers(100, () => ({ status: 1, stdout: "" })), null);
  });

  it("finds a real group's member", async () => {
    const { pgid, member } = await leftover("setInterval(() => {}, 1000)");
    try {
      assert.deepEqual(groupMembers(pgid), [member]);
    } finally {
      await stop(member);
    }
  });
});

describe("leftWords", () => {
  it("says what did not stop and the command that stops it", () => {
    assert.equal(leftWords([4321], 4000), "One of its processes did not stop (pid 4321): `kill 4321` stops it.");
    assert.equal(leftWords([4321, 4322], 4000), "2 of its processes did not stop (pid 4321, 4322): `kill 4321 4322` stops them.");
  });

  it("says it couldn't tell, and how to look, when ps would not list them", () => {
    assert.equal(leftWords(null, 4000), "Some of its processes may still be running, and this computer would not list them: `ps -ax -o pid,pgid,command` shows them as group 4000.");
  });
});

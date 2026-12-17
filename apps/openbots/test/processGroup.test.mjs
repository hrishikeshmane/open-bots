import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { describe, it } from "node:test";

import { groupAlive, groupMembers, leftWords, settleGroup } from "../src/processGroup.mjs";

/** A process leading a group of its own (as the supervisor does), running `code`. */
const leader = async (code) => {
  const child = spawn(process.execPath, ["-e", code], { stdio: "ignore", detached: true });
  await new Promise((resolve) => child.once("spawn", resolve));
  const exited = new Promise((resolve) => (child.exitCode !== null || child.signalCode !== null ? resolve() : child.once("exit", resolve)));
  return { child, exited };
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

describe("settleGroup: what is left of a group once its leader exited", () => {
  it("answers at once for a group that is gone, and signals nothing", async () => {
    const sent = [];
    const left = await settleGroup(424242, { kill: (pid, signal) => {
      if (signal !== 0) sent.push(signal);
      throw Object.assign(new Error("no such process"), { code: "ESRCH" });
    } });
    assert.deepEqual(left, []);
    assert.deepEqual(sent, []);
  });

  it("waits for a member that ends by itself, and signals nothing", async () => {
    const { child, exited } = await leader("setTimeout(() => {}, 400)");
    const { sent, kill } = recording();
    const started = Date.now();
    const left = await settleGroup(child.pid, { settleMs: 5000, kill });
    await exited;
    assert.deepEqual(left, []);
    assert.deepEqual(sent, []);
    assert.ok(Date.now() - started >= 300, "it waited for the member");
    assert.equal(groupAlive(child.pid), false);
  });

  it("past its wait, ends a member that stays with SIGTERM", async () => {
    const { child, exited } = await leader("setInterval(() => {}, 1000)");
    const { sent, kill } = recording();
    try {
      const left = await settleGroup(child.pid, { settleMs: 200, termMs: 5000, kill });
      assert.deepEqual(left, []);
      assert.deepEqual(sent, ["SIGTERM"]);
    } finally {
      child.kill("SIGKILL");
      await exited;
    }
  });

  it("then with SIGKILL when SIGTERM is not enough", async () => {
    const { child, exited } = await leader("process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)");
    const { sent, kill } = recording();
    try {
      // Its SIGTERM handler is in place before the wait runs out.
      await new Promise((resolve) => setTimeout(resolve, 300));
      const left = await settleGroup(child.pid, { settleMs: 100, termMs: 300, killMs: 5000, kill });
      assert.deepEqual(left, []);
      assert.deepEqual(sent, ["SIGTERM", "SIGKILL"]);
    } finally {
      child.kill("SIGKILL");
      await exited;
    }
  });

  it("says which pids are still there when nothing removes them", async () => {
    const sent = [];
    const left = await settleGroup(5150, { settleMs: 20, termMs: 20, killMs: 20, step: 10, kill: (pid, signal) => void sent.push(signal), members: (pgid) => (pgid === 5150 ? [5151, 5152] : []) });
    assert.deepEqual(left, [5151, 5152]);
    assert.deepEqual(sent.filter((signal) => signal !== 0), ["SIGTERM", "SIGKILL"]);
  });

  it("signals nothing more once what is there is someone else's (EPERM), and names it", async () => {
    const sent = [];
    const left = await settleGroup(5150, { settleMs: 20, step: 10, members: () => [5151], kill: (pid, signal) => {
      if (signal !== 0) sent.push(signal);
      throw Object.assign(new Error("not permitted"), { code: "EPERM" });
    } });
    assert.deepEqual(left, [5151]);
    assert.deepEqual(sent, ["SIGTERM"]);
  });
});

describe("groupMembers", () => {
  it("reads the pids of one group from ps", () => {
    const run = () => ({ status: 0, stdout: "  101   100\n  102   100\n  200   200\n  7   1\n" });
    assert.deepEqual(groupMembers(100, run), [101, 102]);
  });

  it("is empty when ps can't be run", () => {
    assert.deepEqual(groupMembers(100, () => ({ error: new Error("ENOENT") })), []);
  });

  it("finds a real group's leader", async () => {
    const { child, exited } = await leader("setInterval(() => {}, 1000)");
    try {
      assert.deepEqual(groupMembers(child.pid), [child.pid]);
    } finally {
      child.kill("SIGKILL");
      await exited;
    }
  });
});

describe("leftWords", () => {
  it("says what did not stop and the command that stops it", () => {
    assert.equal(leftWords([4321]), "One of its processes did not stop (pid 4321): `kill 4321` stops it.");
    assert.equal(leftWords([4321, 4322]), "2 of its processes did not stop (pid 4321, 4322): `kill 4321 4322` stops them.");
  });
});

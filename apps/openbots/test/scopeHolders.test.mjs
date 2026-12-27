// The sleep the chat server keeps beside each agent in a systemd scope (src/stuckHelpers.mjs): a stop ends it when
// it carries this install's mark, is word for word that sleep, is in an agent's scope and has it to itself. On a
// made-up /proc: no scope can be made on every computer, and no process here is a real one. The real thing:
// scripts/qa/agent-scopes-e2e.ts, on a runner with a user systemd.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";

import { endStuckHelpers, newServerMark, SERVER_MARK_ENV } from "../src/stuckHelpers.mjs";
import { scratchDir } from "./scratch.mjs";

const SLICE = "/user.slice/user-1001.slice/user@1001.service/app.slice/app-t3code.slice/app-t3code-agents.slice/app-t3code-agents-0123456789ab.slice";
const SCOPE = `${SLICE}/t3code-claude-89abcdef.scope`;
const SLEEP = ["sleep", "2147483647"];

/** A /proc of processes that aren't: `add` puts one there, `kill` takes it away and keeps what it was sent. */
function proc() {
  const root = scratchDir("openbots-proc-");
  fs.mkdirSync(path.join(root, "self"));
  fs.writeFileSync(path.join(root, "self", "stat"), "");
  const sent = [];
  let next = 5000;
  const add = ({ args = SLEEP, scope = SCOPE, mark = null, cgroup = `0::${scope}\n`, state = "S" } = {}) => {
    const pid = (next += 1);
    const dir = path.join(root, String(pid));
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, "stat"), `${pid} (${path.basename(args[0])}) ${state} 1 ${pid} ${pid} 0 -1 0 0 0 0 0 0 0 0 0 20 0 1 0 ${pid} 0\n`);
    fs.writeFileSync(path.join(dir, "cmdline"), `${args.join("\0")}\0`);
    fs.writeFileSync(path.join(dir, "environ"), `PATH=/usr/bin\0${mark === null ? "" : `${SERVER_MARK_ENV}=${mark}\0`}`);
    fs.writeFileSync(path.join(dir, "cgroup"), cgroup);
    return pid;
  };
  const remove = (pid) => fs.rmSync(path.join(root, String(pid)), { recursive: true });
  return { root, sent, add, remove, kill: (pid, signal) => (sent.push([pid, signal]), remove(pid)) };
}
const install = () => {
  const run = path.join(scratchDir("openbots-stuck-"), "run");
  fs.mkdirSync(run);
  return { run, mark: newServerMark(run), known: () => fs.existsSync(path.join(run, "server-marks.json")) };
};
const sweep = (run, made, more = {}) => endStuckHelpers(run, { procRoot: made.root, kill: made.kill, waitMs: 60, step: 5, platform: "linux", ...more });

describe("the sleep an agent's scope is held with", () => {
  it("is ended when it is ours and alone in its scope, and the mark is then forgotten", async () => {
    const [ours, made] = [install(), proc()];
    const pid = made.add({ mark: ours.mark });
    assert.deepEqual(await sweep(ours.run, made), { ended: [pid], left: [], unproven: [] });
    assert.deepEqual(made.sent, [[pid, "SIGKILL"]]);
    assert.equal(ours.known(), false);
  });

  it("is found on a computer that still has cgroup v1 beside it", async () => {
    const [ours, made] = [install(), proc()];
    const pid = made.add({ mark: ours.mark, cgroup: `11:memory:/user.slice\n1:name=systemd:${SCOPE}\n0::/user.slice\n` });
    assert.deepEqual((await sweep(ours.run, made)).ended, [pid]);
  });

  it("without the mark, or with another install's, it is left: the person's own server makes the same one", async () => {
    const [ours, others, made] = [install(), install(), proc()];
    made.add();
    made.add({ mark: others.mark, scope: `${SLICE}/t3code-codex-01234567.scope` });
    assert.deepEqual(await sweep(ours.run, made), { ended: [], left: [], unproven: [] });
    assert.deepEqual(made.sent, []);
  });

  for (const [what, args] of [["another time", ["sleep", "60"]], ["another program", ["claude", "2147483647"]], ["one word more", [...SLEEP, "1"]], ["a shell that names it", ["sh", "-c", "sleep 2147483647"]]]) {
    it(`a marked process alone in such a scope that is not word for word that sleep is left: ${what}`, async () => {
      const [ours, made] = [install(), proc()];
      made.add({ mark: ours.mark, args });
      assert.deepEqual(await sweep(ours.run, made), { ended: [], left: [], unproven: [] });
      assert.deepEqual(made.sent, []);
    });
  }

  for (const [what, scope] of [["no scope", "/user.slice/user-1001.slice/session-2.scope"], ["another scope in that slice", `${SLICE}/run-r0123.scope`], ["a group below an agent's scope", `${SCOPE}/podman`], ["a scope of that name elsewhere", "/user.slice/t3code-claude-89abcdef.scope"]]) {
    it(`the same marked sleep outside an agent's scope is a command's, and is left: ${what}`, async () => {
      const [ours, made] = [install(), proc()];
      made.add({ mark: ours.mark, scope });
      assert.deepEqual(await sweep(ours.run, made), { ended: [], left: [], unproven: [] });
      assert.deepEqual(made.sent, []);
    });
  }

  for (const [what, beside] of [["an agent", { args: ["claude"] }], ["a command with no mark (its sandbox cleared it)", { args: ["perl", "-e", "1"] }], ["one in a group below", { args: ["node"], scope: `${SCOPE}/podman` }], ["a second sleep like it", {}]]) {
    it(`with something beside it, it and that are left, and the next stop still knows the mark: ${what}`, async () => {
      const [ours, made] = [install(), proc()];
      made.add({ mark: ours.mark });
      made.add(beside);
      assert.deepEqual(await sweep(ours.run, made), { ended: [], left: [], unproven: [] });
      assert.deepEqual(made.sent, []);
      assert.equal(ours.known(), true);
    });
  }

  it("one whose neighbour has ended but isn't collected yet is alone, and so is one beside another scope", async () => {
    const [ours, made] = [install(), proc()];
    const pid = made.add({ mark: ours.mark });
    made.add({ args: ["claude"], state: "Z" });
    made.add({ args: ["claude"], scope: `${SCOPE.slice(0, -14)}00000000.scope` });
    assert.deepEqual((await sweep(ours.run, made)).ended, [pid]);
  });

  it("an agent that is still ending is waited for, then the sleep goes", async () => {
    const [ours, made] = [install(), proc()];
    const [pid, agent] = [made.add({ mark: ours.mark }), made.add({ mark: ours.mark, args: ["claude"] })];
    setTimeout(() => made.remove(agent), 30);
    assert.deepEqual(await sweep(ours.run, made, { waitMs: 2_000 }), { ended: [pid], left: [], unproven: [] });
    assert.deepEqual(made.sent, [[pid, "SIGKILL"]]);
  });

  it("one that can't be ended is said, and the next stop still knows it", async () => {
    const [ours, made] = [install(), proc()];
    const pid = made.add({ mark: ours.mark });
    assert.deepEqual(await sweep(ours.run, made, { kill: () => {} }), { ended: [], left: [pid], unproven: [] });
    assert.equal(ours.known(), true);
    assert.deepEqual((await sweep(ours.run, made)).ended, [pid]);
  });
});

// `openbots restart` and the pairing link (qa-3 owner question 3, decided by the coordinator): open
// tabs reconnect by themselves after a restart, so it prints no fresh link, only one line saying so
// and that `openbots pair` gives a link for a new browser. A first start still prints its link, and
// a restart that moves the install to other ports does too (tabs on the old ports can't follow).
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";

import { freePorts } from "./freePorts.mjs";
import { scratchDir } from "./scratch.mjs";
import { baseEnv, cli, executorTraces, plantStandInServer, processesNaming } from "./standInServer.mjs";

const RECONNECT = "[openbots] open tabs reconnect by themselves; for a new browser, `openbots pair` gives a link";
/** A pairing link or code in `output` (printPairing's lines). */
const LINK = /^\[openbots\] (open: http|pairing code|or type its pairing code)/m;

describe("openbots restart and the pairing link", { skip: process.platform === "win32" }, () => {
  it("a first start prints its link; a restart says open tabs reconnect, and `pair` gives a link", { timeout: 180_000 }, async () => {
    const base = scratchDir("openbots-restart-link-");
    const state = path.join(base, "state");
    const [t3, web, control, movedT3] = await freePorts(4);
    const env = { ...baseEnv(), OPEN_BOTS_HOME: state, OPEN_BOTS_DEV_DIR: path.join(base, "dev"), OPEN_BOTS_GLIBC_COMPAT: "0", OPEN_BOTS_TEST_DEFAULT_PORTS: `${t3},${web},${control}` };
    plantStandInServer(state);
    try {
      const first = await cli(["start", "--no-web"], env);
      assert.equal(first.status, 0, first.stdout + first.stderr);
      assert.match(first.stdout, LINK, "a first start keeps its link");
      assert.doesNotMatch(first.stdout, /reconnect by themselves/);

      const restarted = await cli(["restart", "--no-web"], env);
      assert.equal(restarted.status, 0, restarted.stdout + restarted.stderr);
      assert.doesNotMatch(restarted.stdout + restarted.stderr, LINK, "no fresh link");
      assert.doesNotMatch(restarted.stdout + restarted.stderr, /#token=|stand-in-pairing-code/, "no pairing code minted");
      assert.equal(restarted.stdout.split("\n").filter((line) => line === RECONNECT).length, 1, restarted.stdout);
      assert.match(restarted.stdout, new RegExp(`is up: http://127\\.0\\.0\\.1:${t3} `));
      assert.equal(JSON.parse((await cli(["status", "--json"], env)).stdout).running, true);

      // --quiet says neither.
      const quiet = await cli(["restart", "--no-web", "--quiet"], env);
      assert.equal(quiet.status, 0, quiet.stdout + quiet.stderr);
      assert.doesNotMatch(quiet.stdout, /reconnect by themselves/);
      assert.doesNotMatch(quiet.stdout, LINK);

      // Moved to another port: the open tabs are on the old one, so the link comes back.
      const moved = await cli(["restart", "--no-web", "--port", String(movedT3)], env);
      assert.equal(moved.status, 0, moved.stdout + moved.stderr);
      assert.match(moved.stdout, new RegExp(`moving this install: server :${t3} -> :${movedT3}`));
      assert.match(moved.stdout, LINK);
      assert.doesNotMatch(moved.stdout, /reconnect by themselves/);

      // `pair` still gives a link for a new browser.
      const paired = await cli(["pair"], env);
      assert.equal(paired.status, 0, paired.stdout + paired.stderr);
      assert.match(paired.stdout, LINK);
    } finally {
      const stopped = await cli(["stop"], env);
      assert.equal(stopped.status, 0, stopped.stdout + stopped.stderr);
    }
    assert.deepEqual(processesNaming(path.join(state, "run", "supervisor.json")), [], "no supervisor left");
    assert.deepEqual(executorTraces(state), [], "apps stayed off: nothing of Executor was set up, downloaded or left running");
    assert.deepEqual(processesNaming(path.join(base, "server-package", "stand-in.cjs")), [], "no server left");
  });
});

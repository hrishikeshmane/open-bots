// `openbots start` and `openbots status` spell the state folder the same way, `~/…`, when the home is
// reached through a link (mac-2: a Mac's /var/… home is /private/var/…, and `start` printed the whole
// followed path while `status` printed `~/…`). The state folder is named in its followed spelling and
// one of its folders is left open to others, so `start` also says it made the state owner-only.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";

import { freePorts } from "./freePorts.mjs";
import { scratchDir } from "./scratch.mjs";
import { baseEnv, cli, executorTraces, plantStandInServer, processesNaming } from "./standInServer.mjs";

describe("the state folder in `start` and `status`, with a home reached through a link", { skip: process.platform === "win32" }, () => {
  it("is `~/…` in both", { timeout: 120_000 }, async () => {
    const base = scratchDir("openbots-start-path-");
    fs.mkdirSync(path.join(base, "real-home"));
    const real = fs.realpathSync(path.join(base, "real-home"));
    const link = path.join(base, "home");
    fs.symlinkSync(real, link);
    const state = path.join(real, "state");
    const [t3, web, control] = await freePorts(3);
    const env = { ...baseEnv(), HOME: link, OPEN_BOTS_HOME: state, OPEN_BOTS_DEV_DIR: path.join(base, "dev"), OPEN_BOTS_GLIBC_COMPAT: "0", OPEN_BOTS_TEST_DEFAULT_PORTS: `${t3},${web},${control}` };
    plantStandInServer(state);
    fs.mkdirSync(path.join(state, "projects"), { recursive: true });
    fs.chmodSync(path.join(state, "projects"), 0o755);
    try {
      const started = await cli(["start", "--no-web"], env);
      assert.equal(started.status, 0, started.stdout + started.stderr);
      assert.match(started.stdout, /state path\(s\) owner-only \(0700 dirs, 0600 files\) under ~\/state\n/);
      assert.match(started.stdout, /\[openbots\] state ~\/state \(the server's data and the Bot folders are in it\); logs ~\/state\/logs\n/);
      assert.ok(!started.stdout.includes(real), started.stdout);
      const status = await cli(["status"], env);
      assert.match(status.stdout, /\[openbots\] state ~\/state \(the server's data and the Bot folders are in it\)\n/);
    } finally {
      const stopped = await cli(["stop"], env);
      assert.equal(stopped.status, 0, stopped.stdout + stopped.stderr);
    }
    assert.deepEqual(processesNaming(path.join(state, "run", "supervisor.json")), [], "no supervisor left");
    assert.deepEqual(processesNaming(path.join(base, "server-package", "stand-in.cjs")), [], "no server left");
    assert.deepEqual(executorTraces(state), [], "apps stayed off: nothing of Executor was set up, downloaded or left running");
  });
});

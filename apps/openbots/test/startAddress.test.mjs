// The address `start` (a first and a second one) and `status` give a person is the page they open (the web app), never the
// server's or the launcher API's port; those are for `status --verbose`.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";

import { freePorts } from "./freePorts.mjs";
import { scratchDir } from "./scratch.mjs";
import { baseEnv, cli, plantStandInServer, processesNaming } from "./standInServer.mjs";

describe("the address start and status give", { skip: process.platform === "win32" }, () => {
  it("is the web app's page; the server's and the launcher API's ports only with --verbose", { timeout: 180_000 }, async () => {
    const base = scratchDir("openbots-start-address-");
    const state = path.join(base, "state");
    const webRoot = path.join(base, "web");
    fs.mkdirSync(webRoot);
    fs.writeFileSync(path.join(webRoot, "index.html"), "<!doctype html><title>OpenBots</title>\n");
    const [t3, web, control] = await freePorts(3);
    const env = { ...baseEnv(), OPEN_BOTS_HOME: state, OPEN_BOTS_DEV_DIR: path.join(base, "dev"), OPEN_BOTS_GLIBC_COMPAT: "0", OPEN_BOTS_TEST_DEFAULT_PORTS: `${t3},${web},${control}` };
    plantStandInServer(state);
    try {
      const started = await cli(["start", "--print", "--web-root", webRoot], env);
      assert.equal(started.status, 0, started.stdout + started.stderr);
      assert.match(started.stdout, new RegExp(`^\\[openbots\\] OpenBots \\S+ is up: http://127\\.0\\.0\\.1:${web}$`, "m"));
      assert.doesNotMatch(started.stdout, new RegExp(`OpenBots web app|127\\.0\\.0\\.1:${t3}\\b`), "one address, the page's");

      const status = await cli(["status"], env);
      assert.match(status.stdout, new RegExp(`^\\[openbots\\] running: OpenBots \\S+ at http://127\\.0\\.0\\.1:${web}$`, "m"));
      assert.doesNotMatch(status.stdout, new RegExp(`launcher API|ports: |OpenBots web app|:${t3}\\b|:${control}\\b`));

      // A second start says the same page, never the server's address.
      const again = await cli(["start", "--print", "--web-root", webRoot], env);
      assert.equal(again.status, 0, again.stdout + again.stderr);
      assert.match(again.stdout, new RegExp(`^\\[openbots\\] already running: OpenBots \\S+ at http://127\\.0\\.0\\.1:${web}$`, "m"));
      assert.doesNotMatch(again.stdout, new RegExp(`127\\.0\\.0\\.1:${t3}\\b`));

      // An update that wasn't restarted into: both name the version that runs, and what switches to the new one.
      const file = path.join(state, "run", "state.json");
      const recorded = JSON.parse(fs.readFileSync(file, "utf8"));
      fs.writeFileSync(file, JSON.stringify({ ...recorded, appDir: path.join(state, "app", "versions", "0.0.1") }));
      const next = /^\[openbots\] ! OpenBots \S+ is installed but not running yet: `openbots restart` switches to it/m;
      const old = await cli(["status"], env);
      assert.match(old.stdout, /^\[openbots\] running: OpenBots 0\.0\.1 at /m);
      assert.match(old.stdout, next);
      assert.equal(JSON.parse((await cli(["status", "--json"], env)).stdout).runningVersion, "0.0.1");
      const oldStart = await cli(["start", "--print", "--web-root", webRoot], env);
      assert.match(oldStart.stdout, /already running: OpenBots 0\.0\.1 at /);
      assert.match(oldStart.stdout, next);
      fs.writeFileSync(file, JSON.stringify(recorded));
      assert.doesNotMatch(status.stdout, next);

      const verbose = await cli(["status", "--verbose"], env);
      assert.match(verbose.stdout, new RegExp(`running: OpenBots \\S+ at http://127\\.0\\.0\\.1:${web}, server \\S+ at http://127\\.0\\.0\\.1:${t3}, environment `));
      assert.match(verbose.stdout, new RegExp(`ports: server :${t3}, web app :${web}, launcher API :${control}`));
    } finally {
      const stopped = await cli(["stop"], env);
      assert.equal(stopped.status, 0, stopped.stdout + stopped.stderr);
    }
    assert.deepEqual(processesNaming(path.join(state, "run", "supervisor.json")), [], "no supervisor left");
  });
});

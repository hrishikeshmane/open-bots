// A page's second question, "is it still the server that ran when I asked first?", against a real
// launcher whose server ends and is started again (control/browserProof.mjs). The page counts an open
// connection as the server's own on that answer alone, so it may not depend on how soon the launcher
// starts the next one, or on how late the page asks.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";

import { askServerPort } from "../../../packages/bot-kit/src/control/serverProof.ts";
import { createBrowsers } from "../src/control/browsers.mjs";
import { addAllowedOrigins } from "../src/control/token.mjs";
import { freePorts } from "./freePorts.mjs";
import { scratchDir } from "./scratch.mjs";
import { baseEnv, cli, plantStandInServer } from "./standInServer.mjs";

const WEB = "http://127.0.0.1:5174";

describe("still the same server", { skip: process.platform === "win32" }, () => {
  it("until it ends: the next one, and one after `openbots restart`, are a yes and not a still", { timeout: 180_000 }, async () => {
    const base = scratchDir("openbots-same-server-");
    const state = path.join(base, "state");
    const [t3, web, control] = await freePorts(3);
    const env = { ...baseEnv(), OPEN_BOTS_HOME: state, OPEN_BOTS_DEV_DIR: path.join(base, "dev"), OPEN_BOTS_GLIBC_COMPAT: "0", OPEN_BOTS_TEST_DEFAULT_PORTS: `${t3},${web},${control}` };
    plantStandInServer(state);
    const controlDir = path.join(state, "control");
    const serverPid = () => JSON.parse(fs.readFileSync(path.join(state, "run", "state.json"), "utf8")).t3Pid;
    try {
      const started = await cli(["start", "--no-web"], env);
      assert.equal(started.status, 0, started.stdout + started.stderr);
      addAllowedOrigins(controlDir, [WEB]);
      const { token } = createBrowsers({ controlDir }).issue({ agent: "Chrome/140 Linux", origin: WEB });
      const ask = (since) => askServerPort({ launcherUrl: `http://127.0.0.1:${control}`, token, origin: WEB, serverPort: t3, since }, (url, init) => fetch(url, { ...init, headers: { ...init.headers, origin: WEB } }));
      const untilUp = async (since) => {
        const seen = [];
        for (const from = Date.now(); Date.now() - from < 60_000; ) {
          const reply = await ask(since);
          seen.push(reply.answer);
          if (reply.since !== null && (reply.answer === "yes" || reply.answer === "still")) return { ...reply, seen };
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
        throw new Error(`no yes in a minute: ${[...new Set(seen)].join(", ")}`);
      };

      const first = await untilUp(undefined);
      assert.equal((await ask(first.since)).answer, "still");
      const ended = serverPid();
      process.kill(ended, "SIGKILL");
      const next = await untilUp(first.since);
      assert.notEqual(serverPid(), ended);
      assert.equal(next.answer, "yes");
      assert.ok(!next.seen.includes("still"), next.seen.join(" "));
      assert.equal((await ask(next.since)).answer, "still");

      const restarted = await cli(["restart", "--no-web"], env);
      assert.equal(restarted.status, 0, restarted.stdout + restarted.stderr);
      const after = await untilUp(next.since);
      assert.equal(after.answer, "yes");
      assert.equal((await ask(after.since)).answer, "still");
    } finally {
      const stopped = await cli(["stop"], env);
      assert.equal(stopped.status, 0, stopped.stdout + stopped.stderr);
    }
  });
});

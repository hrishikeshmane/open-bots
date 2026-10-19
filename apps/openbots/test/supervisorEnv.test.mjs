// The supervisor never starts a server without every one of OpenBots' "nothing leaves by itself"
// switches (runtime.mjs SERVER_ENV; QA v0.6 P1).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { SERVER_ENV } from "../src/runtime.mjs";
import { scratchDir } from "./scratch.mjs";

const SUPERVISOR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "supervisor.mjs");

/** The supervisor with a config whose server would be `marker`'s writer: it only runs if launched. */
function supervise(extraEnv) {
  const root = scratchDir("openbots-supervisor-env-");
  const marker = path.join(root, "launched");
  const config = {
    runDir: root,
    logFile: path.join(root, "server.log"),
    pidFile: path.join(root, "supervisor.pid"),
    command: process.execPath,
    args: ["-e", `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "yes")`],
    t3Url: "http://127.0.0.1:1",
    t3Home: root,
    extraEnv,
  };
  fs.writeFileSync(path.join(root, "config.json"), JSON.stringify(config));
  const result = spawnSync(process.execPath, [SUPERVISOR, path.join(root, "config.json")], { encoding: "utf8", timeout: 20_000 });
  return { result, launched: fs.existsSync(marker) };
}

describe("the supervisor's launch guard", () => {
  for (const name of Object.keys(SERVER_ENV)) {
    it(`refuses a server environment without ${name}=${SERVER_ENV[name]}, and starts nothing`, () => {
      const { [name]: _dropped, ...rest } = SERVER_ENV;
      for (const extraEnv of [rest, { ...rest, [name]: "" }]) {
        const { result, launched } = supervise(extraEnv);
        assert.equal(result.status, 1, result.stdout + result.stderr);
        assert.match(result.stdout, new RegExp(`refusing to start the server: its environment does not turn telemetry off \\(${name}\\)`));
        assert.equal(launched, false);
      }
    });
  }
});

// The supervisor never starts a server without every one of OpenBots' "nothing leaves by itself"
// switches (runtime.mjs SERVER_ENV; QA v0.6 P1), nor one that continues cut-off chats by itself.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { controlPaths } from "../src/control/config.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { SERVER_ENV } from "../src/runtime.mjs";
import { scratchDir } from "./scratch.mjs";
import { until } from "./until.mjs";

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

describe("the supervisor and the server's continuing of cut-off chats", () => {
  it("is off before the first start, before the one after a crash, and again as soon as the running server turns it on", { timeout: 60_000 }, async () => {
    const root = scratchDir("openbots-supervisor-pin-");
    const paths = controlPaths(resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: root }, home: root }));
    const file = paths.t3SettingsFile;
    const seen = path.join(root, "seen");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ theme: "dark" }));
    // The "server": notes what it starts with, turns the setting on as the real one does (left out
    // of the file: on is its default), and dies the first time.
    const server = `const fs = require("node:fs"); const file = ${JSON.stringify(file)}; const seen = ${JSON.stringify(seen)};
      fs.appendFileSync(seen, JSON.parse(fs.readFileSync(file, "utf8")).continueThreadsAfterServerUpdate + "\\n");
      fs.writeFileSync(file + ".new", JSON.stringify({ theme: "light" })); fs.renameSync(file + ".new", file);
      if (fs.readFileSync(seen, "utf8").split("\\n").length > 2) setInterval(() => {}, 1000);`;
    const config = { runDir: root, logFile: path.join(root, "server.log"), pidFile: path.join(root, "supervisor.pid"), command: process.execPath, args: ["-e", server], t3Url: "http://127.0.0.1:1", t3Home: root, extraEnv: SERVER_ENV, control: { port: 0, paths } };
    fs.writeFileSync(path.join(root, "config.json"), JSON.stringify(config));
    const out = fs.openSync(path.join(root, "supervisor.log"), "a");
    const child = spawn(process.execPath, [SUPERVISOR, path.join(root, "config.json")], { stdio: ["ignore", out, out] });
    fs.closeSync(out);
    const ended = new Promise((resolve) => child.once("exit", resolve));
    try {
      await until("the server started twice", () => fs.existsSync(seen) && fs.readFileSync(seen, "utf8").split("\n").length > 2, 30_000);
      assert.equal(fs.readFileSync(seen, "utf8"), "false\nfalse\n");
      const now = () => JSON.parse(fs.readFileSync(file, "utf8"));
      await until("the setting is off again", () => now().theme === "light" && now().continueThreadsAfterServerUpdate === false);
    } finally {
      child.kill("SIGTERM");
      await ended;
    }
  });
});

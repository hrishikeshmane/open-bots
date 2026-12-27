import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { stopTimesLine } from "../src/cli/lifecycle.mjs";
import { scratchDir } from "./scratch.mjs";
import { until } from "./until.mjs";
import { spawnStandIn } from "./standInSupervisor.mjs";

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "openbots.mjs");

function stopCli(args, env) {
  const { OPEN_BOTS_DEV: _dev, ...shell } = process.env;
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [BIN, ...args], { env: { ...shell, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

describe("stop --verbose says how long each of its waits took", () => {
  // A stand-in supervisor that leads its own group, as the real one does: on SIGTERM it takes
  // `exitMs` to exit and leaves a child in its group that runs `childMs` more (the notifier's revoke).
  const stopWith = async ({ args, exitMs, childMs }) => {
    const base = scratchDir("openbots-stop-times-");
    const state = path.join(base, "state");
    const { resolveLayout } = await import("../src/paths.mjs");
    const layout = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: state } });
    fs.mkdirSync(layout.runDir, { recursive: true });
    const ready = path.join(base, "supervisor.ready");
    const child = `setTimeout(() => {}, ${childMs})`;
    const stand = `process.on("SIGTERM", () => setTimeout(() => { require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(child)}], { stdio: "ignore" }).unref(); process.exit(0); }, ${exitMs})); setInterval(() => {}, 1000); require("node:fs").writeFileSync(${JSON.stringify(ready)}, "");`;
    const supervisor = spawnStandIn(path.join(layout.runDir, "supervisor.json"), stand, { stdio: "ignore", detached: true });
    fs.writeFileSync(path.join(layout.runDir, "supervisor.pid"), `${supervisor.pid}\n`);
    try {
      // Its handler is in place before the stop signals it.
      await until("the stand-in supervisor takes SIGTERM", () => fs.existsSync(ready));
      return await stopCli(args, { OPEN_BOTS_HOME: state, OPEN_BOTS_DEV: "", OPEN_BOTS_SERVER_PORT: "", OPEN_BOTS_WEB_PORT: "", OPEN_BOTS_CONTROL_PORT: "" });
    } finally {
      supervisor.kill("SIGKILL");
      fs.rmSync(base, { recursive: true, force: true });
    }
  };

  it("names the supervisor's exit and the wait for what it started, each as long as it took", async () => {
    const result = await stopWith({ args: ["stop", "--verbose"], exitMs: 700, childMs: 900 });
    assert.equal(result.status, 0, result.stderr);
    const line = result.stdout.split("\n").find((text) => text.includes("stop took"));
    const parts = line?.match(/^\[openbots\] stop took (\d+\.\d\d) s: the supervisor exited in (\d+\.\d\d) s, what it started was gone (\d+\.\d\d) s after, the phone URL \d+\.\d\d s, the apps vault \d+\.\d\d s$/);
    assert.ok(parts, result.stdout);
    // In whole hundredths, as printed: 0.75 + 0.91 is 1.6600000000000001 in floating point, above a
    // printed 1.66. Each printed figure is rounded on its own (at most half a hundredth off), so the
    // sum of two may pass the printed total by one hundredth and no more.
    const [total, supervisor, group] = parts.slice(1).map((value) => Math.round(Number(value) * 100));
    assert.ok(supervisor >= 70, `the supervisor's 0.7 s exit (${line})`);
    assert.ok(group >= 50, `the child's 0.9 s, less what of it the supervisor's last poll took (${line})`);
    assert.ok(total + 1 >= supervisor + group, line);
  });

  it("says nothing of it without --verbose", async () => {
    const result = await stopWith({ args: ["stop"], exitMs: 0, childMs: 0 });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.stdout.split("\n").filter((text) => text !== ""), ["[openbots] OpenBots stopped"]);
  });

  it("says which signal what was left needed, and the service manager's own stop", () => {
    const base = { totalMs: 13_420, remoteMs: 10, vaultMs: 0 };
    assert.equal(
      stopTimesLine({ ...base, stopped: { supervisorMs: 1_000, supervisorKilled: false, groupMs: 10_000, termMs: 400, killMs: null } }),
      "stop took 13.42 s: the supervisor exited in 1.00 s, what it started still ran 10.00 s after, then stopped 0.40 s after SIGTERM, the phone URL 0.01 s, the apps vault 0.00 s",
    );
    assert.equal(
      stopTimesLine({ ...base, stopped: { supervisorMs: 20_500, supervisorKilled: true, groupMs: 10_000, termMs: 2_000, killMs: 100 } }),
      "stop took 13.42 s: the supervisor didn't exit and was killed after 20.50 s, what it started still ran 10.00 s after, then stopped only 2.10 s after SIGTERM and SIGKILL (0.10 s after it), the phone URL 0.01 s, the apps vault 0.00 s",
    );
    assert.equal(stopTimesLine({ ...base, serviceMs: 2_500 }), "stop took 13.42 s: the service manager's stop 2.50 s, the phone URL 0.01 s, the apps vault 0.00 s");
    assert.equal(stopTimesLine({ ...base }), "stop took 13.42 s: nothing was running, the phone URL 0.01 s, the apps vault 0.00 s");
  });
});

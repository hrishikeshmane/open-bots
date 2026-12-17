import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { launcherStatus } from "../lib/launcherStatus.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const failed = (status, stdout, stderr = "") => () => {
  throw Object.assign(new Error(`exited ${status}`), { status, stdout, stderr });
};

describe("launcherStatus: what a QA script reads before it starts the stack", () => {
  it("a stopped stack (status --json exits 1) is read, so the script can start it", () => {
    assert.deepEqual(launcherStatus(failed(1, '{"running":false,"supervisorPid":null}')), { running: false, supervisorPid: null });
  });

  it("a running one reads the same way", () => {
    assert.equal(launcherStatus(() => '{"running":true,"supervisorPid":42}').supervisorPid, 42);
  });

  it("any other failure is the launcher's and is thrown as it was", () => {
    assert.throws(() => launcherStatus(failed(2, '{"running":false}')), /exited 2/);
    assert.throws(() => launcherStatus(failed(1, "", "refused: port 3773")), /exited 1/);
    assert.throws(() => launcherStatus(() => "not json"), /printed no status: not json/);
  });

  it("the real launcher on a state that never started: exit 1, and read as not running", () => {
    const state = fs.mkdtempSync(path.join(os.tmpdir(), "launcher-status-"));
    try {
      const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: state, OPEN_BOTS_SERVER_PORT: "7975", OPEN_BOTS_CONTROL_PORT: "7976", OPEN_BOTS_WEB_PORT: "7977" };
      const exec = (args) => execFileSync(process.execPath, [path.join(repoRoot, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] });
      assert.throws(() => JSON.parse(exec(["status", "--json"])), (error) => error.status === 1, "the bare read throws: what the script did before");
      const status = launcherStatus(exec);
      assert.equal(status.running, false);
      assert.equal(status.supervisorPid, null);
    } finally {
      fs.rmSync(state, { recursive: true, force: true });
    }
  });
});

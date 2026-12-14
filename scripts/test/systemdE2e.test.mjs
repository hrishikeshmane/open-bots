// scripts/qa/systemd-e2e.mjs makes a user and restarts its service manager, so it must refuse to
// run anywhere but a throwaway GitHub runner, and only when told so: before it reads anything else.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "qa", "systemd-e2e.mjs");
const runWith = (env, args = []) => {
  const clean = { ...process.env };
  delete clean.GITHUB_ACTIONS;
  return spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env: { ...clean, ...env }, timeout: 30_000 });
};

describe("systemd-e2e's guard", () => {
  it("refuses off a GitHub runner, even with the flag", () => {
    const result = runWith({}, ["--on-a-throwaway-runner", "--tarball", "/nonexistent.tgz"]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /^systemd-e2e: refusing: .*GITHUB_ACTIONS=true/);
    assert.equal(result.stdout, "");
  });

  it("refuses on a runner without --on-a-throwaway-runner", () => {
    const result = runWith({ GITHUB_ACTIONS: "true" }, ["--tarball", "/nonexistent.tgz"]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /^systemd-e2e: refusing: pass --on-a-throwaway-runner/);
    assert.equal(result.stdout, "");
  });
});

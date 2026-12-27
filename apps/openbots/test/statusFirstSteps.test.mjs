// What `openbots status`, `open` and `pair` send a person to before OpenBots runs: the command that works then.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { NOT_SET_UP, notRunningWords, notSetUp } from "../src/cli/context.mjs";
import { blockerWords } from "../src/cli/status.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { NOT_SIGNED_IN_BLOCKER, SIGN_IN_BLOCKER, SIGN_IN_ENDED_BLOCKER } from "../src/statusBlockers.mjs";
import { freePort } from "./freePorts.mjs";
import { scratchDir } from "./scratch.mjs";

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "openbots.mjs");

describe("status' sign-in line", () => {
  const signIn = { id: "sign-in", text: SIGN_IN_BLOCKER };

  it("sends a stopped install to `openbots start`, which opens the first screen (`openbots open` refuses a stopped one)", () => {
    const words = blockerWords(signIn, { running: false });
    assert.match(words, /`openbots start`, and its first screen signs you in/);
    assert.doesNotMatch(words, /`openbots open`/);
  });

  it("so does one with a login file that the server says isn't signed in", () => {
    const none = { id: "sign-in", text: NOT_SIGNED_IN_BLOCKER };
    assert.match(blockerWords(none, { running: false }), /`openbots start`, and its first screen signs you in/);
    assert.equal(blockerWords(none, { running: true }), NOT_SIGNED_IN_BLOCKER);
  });

  it("an ended sign-in sends a stopped install to `openbots start` too", () => {
    const ended = { id: "sign-in", text: SIGN_IN_ENDED_BLOCKER };
    assert.match(blockerWords(ended, { running: false }), /`openbots start`, and its first screen signs you in again/);
    assert.equal(blockerWords(ended, { running: true }), SIGN_IN_ENDED_BLOCKER);
  });

  it("keeps `openbots open` while it runs, and every other blocker as it is", () => {
    assert.equal(blockerWords(signIn, { running: true }), SIGN_IN_BLOCKER);
    const setUp = { id: "sign-in", text: "the Bots aren't set up yet: `openbots setup`" };
    assert.equal(blockerWords(setUp, { running: false }), setUp.text);
  });

  // macOS keeps the login in the keychain, so the sign-in isn't judged there (statusBlockers.mjs).
  it("`openbots status` on a stopped, signed-out install says `openbots start`", { skip: process.platform === "darwin" }, async () => {
    const base = scratchDir("openbots-status-signin-");
    try {
      const state = path.join(base, "state");
      const layout = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: state } });
      fs.mkdirSync(controlPaths(layout).claudeBotsDir, { recursive: true });
      // Started once and stopped since (its ports are recorded), as after setup and `openbots stop`.
      fs.mkdirSync(layout.runDir, { recursive: true });
      fs.writeFileSync(path.join(layout.runDir, "ports.json"), JSON.stringify({ t3: await freePort(), web: await freePort(), control: await freePort() }));
      const owner = path.join(base, "owner-claude");
      fs.mkdirSync(owner);
      const { OPEN_BOTS_DEV: _dev, ANTHROPIC_API_KEY: _key, CLAUDE_CODE_OAUTH_TOKEN: _token, CLAUDE_CODE_USE_BEDROCK: _bedrock, CLAUDE_CODE_USE_VERTEX: _vertex, ...shell } = process.env;
      const env = { ...shell, OPEN_BOTS_HOME: state, CLAUDE_CONFIG_DIR: owner, OPEN_BOTS_SERVER_PORT: "", OPEN_BOTS_WEB_PORT: "", OPEN_BOTS_CONTROL_PORT: "" };
      const result = spawnSync(process.execPath, [BIN, "status"], { encoding: "utf8", env });
      const line = result.stdout.split("\n").find((each) => each.includes("aren't signed in to Claude yet"));
      assert.ok(line, result.stdout + result.stderr);
      assert.match(line, /`openbots start`, and its first screen signs you in/);
      assert.match(result.stdout, /not running/);
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });
});

describe("an install setup never finished", () => {
  const cli = (overrides = {}) => ({ layout: { dev: false }, recordedPorts: null, ...overrides });
  const installed = (yes) => () => ({ installed: yes });

  it("is one that never started and has no server: its commands say `openbots setup`", () => {
    assert.equal(notSetUp(cli(), { serverStatus: installed(false) }), true);
  });

  it("is not one with the server installed (`openbots start` works), one that started once, or the dev stack", () => {
    assert.equal(notSetUp(cli(), { serverStatus: installed(true) }), false);
    assert.equal(notSetUp(cli({ recordedPorts: { t3: 1, web: 2, control: 3 } }), { serverStatus: installed(false) }), false);
    assert.equal(notSetUp(cli({ layout: { dev: true } }), { serverStatus: installed(false) }), false);
  });

  it("sends a command that needs OpenBots running to setup only there; once it started, to its own `start` line", () => {
    const line = "this install isn't running: `openbots start` first";
    // An empty state folder of a release-like layout: no server installed, no recorded ports.
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-not-set-up-"));
    try {
      const layout = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: path.join(base, "state") }, home: base });
      assert.deepEqual(notRunningWords({ layout, recordedPorts: null }, line), [NOT_SET_UP, "SERVER_MISSING"]);
      assert.deepEqual(notRunningWords({ layout, recordedPorts: { t3: 1, web: 2, control: 3 } }, line), [line, "SERVER_NOT_RUNNING"]);
      assert.deepEqual(notRunningWords({ layout: { ...layout, dev: true }, recordedPorts: null }, line), [line, "SERVER_NOT_RUNNING"]);
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });

  it("keeps the old words when the server's pin can't be read", () => {
    assert.equal(notSetUp(cli(), { serverStatus: () => { throw new Error("no pin"); } }), false);
  });
});

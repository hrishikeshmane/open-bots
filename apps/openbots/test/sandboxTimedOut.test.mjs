// A check of the Bots' sandbox tools that ran out of time is said as that, everywhere: setup's row,
// `openbots status`, and what the launcher reports to the app. It changes words and the next step
// only: the sandbox stays unavailable, and Bots run no command, until a check has passed.
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { botsSandboxSupport, noteSandboxCheck, ranOutOfTime, SANDBOX_CHECK_FILE } from "../src/control/sandbox.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { statusBlockers } from "../src/statusBlockers.mjs";
import { ensureSandboxTools } from "../src/toolsCli.mjs";
import { openUp, scratchDir } from "./scratch.mjs";

const TIMED_OUT = "timed out after 5 s";
const linux = { skip: process.platform !== "linux" && "the Linux tools" };

const made = [];
// Installed tools are read-only on purpose: opened up, so the scratch home can go.
after(() => made.forEach(openUp));

function install() {
  const root = path.join(scratchDir("sto-"), "s");
  made.push(path.dirname(root));
  const layout = resolveLayout({ dev: false, env: { ...process.env, OPEN_BOTS_HOME: root, OPEN_BOTS_DEV: "0" } });
  return { layout, paths: controlPaths(layout) };
}

/** This package's tools as `openbots setup` finds them, with stand-in files and `trials`. */
function setUp(layout, trials) {
  const from = scratchDir("sto-from-");
  const tools = {};
  for (const name of ["bwrap", "socat"]) {
    const bytes = Buffer.from(`#!/bin/sh\necho "${name === "bwrap" ? "bubblewrap 9.9.9" : "socat version 9.9.9"}"\n`);
    fs.writeFileSync(path.join(from, name), bytes, { mode: 0o755 });
    tools[name] = { version: "9.9.9", size: bytes.length, sha256: crypto.createHash("sha256").update(bytes).digest("hex") };
  }
  fs.writeFileSync(path.join(from, "sandbox-tools-build.json"), JSON.stringify({ schema: 1, tools, build: {} }));
  return ensureSandboxTools(layout, { from, force: true, arch: "x64", platform: "linux", pins: { x64: { url: null, tools, sources: [], builder: "a test" } }, trials, versionOf: () => "bubblewrap 9.9.9", fetchImpl: () => assert.fail("nothing is downloaded") });
}
/** What the launcher reports with no working tool on the Bots' PATH. */
const support = (paths, over = {}) => botsSandboxSupport(paths, { platform: "linux", env: { PATH: "" }, systemDirs: [], rootTools: null, fixOptions: { restricted: false }, ...over });

describe("a check of the sandbox tools that ran out of time", linux, () => {
  it("is what the launcher and `status` say after setup gave up on it; the sandbox stays unavailable", async () => {
    const { layout, paths } = install();
    assert.equal(support(paths).timedOut, undefined, "a new install: the tools are missing");
    const result = await setUp(layout, { bwrap: () => TIMED_OUT, socat: () => null });
    assert.deepEqual([result.action, result.problem], ["trial-failed", `bwrap: ${TIMED_OUT}`]);
    const after = support(paths);
    assert.deepEqual([after.available, after.timedOut, after.missing], [false, true, ["bwrap", "socat"]]);
    const [first] = statusBlockers(layout, { env: {}, platform: "linux", sandbox: after, executorTrouble: () => null, serviceEnv: {} });
    assert.deepEqual(first, { id: "sandbox", text: "Bots' commands weren't checked in time (this computer may be busy): `openbots setup` checks again" });
  });

  it("is forgotten once a later try ended another way", async () => {
    for (const next of [{ bwrap: () => "exit 1", socat: () => null }, { bwrap: () => null, socat: () => null }]) {
      const { layout, paths } = install();
      await setUp(layout, { bwrap: () => TIMED_OUT, socat: () => null });
      assert.ok(fs.existsSync(path.join(paths.toolsDir, SANDBOX_CHECK_FILE)));
      await setUp(layout, next);
      assert.equal(fs.existsSync(path.join(paths.toolsDir, SANDBOX_CHECK_FILE)), false);
    }
  });

  it("the note alone never makes the sandbox available, and only a whole, plain file counts", () => {
    const { paths } = install();
    noteSandboxCheck(paths.toolsDir, true);
    assert.equal(support(paths).available, false);
    const file = path.join(paths.toolsDir, SANDBOX_CHECK_FILE);
    for (const text of ["", '{"timedOut"', '{"timedOut":"yes"}', "null"]) {
      fs.writeFileSync(file, text);
      assert.equal(support(paths).timedOut, undefined, JSON.stringify(text));
    }
    fs.rmSync(file);
    fs.writeFileSync(path.join(paths.toolsDir, "elsewhere"), '{"timedOut":true}');
    fs.symlinkSync("elsewhere", file);
    assert.equal(support(paths).timedOut, undefined, "a link");
  });

  it("only a time limit counts: any other reason beside it keeps that reason's words", () => {
    assert.ok(ranOutOfTime(`bwrap: ${TIMED_OUT}`));
    assert.ok(ranOutOfTime(TIMED_OUT));
    for (const why of [null, "", "bwrap: exit 1", `bwrap: exit 1; socat: ${TIMED_OUT}`, `bwrap: ${TIMED_OUT}; socat: nothing arrived`, "bwrap: it timed out after 5 s, it said"]) assert.equal(ranOutOfTime(why), false, String(why));
  });

  it("a tool that is there and whose trial ran out of time, on Linux and on a Mac", () => {
    const { paths } = install();
    // (No temp folder: a test's own is deeper than a Mac allows, which is said first.)
    const mac = (reason) => botsSandboxSupport({ ...paths, botTmpDir: null }, { platform: "darwin", macTrial: () => reason });
    assert.deepEqual([mac(TIMED_OUT).available, mac(TIMED_OUT).timedOut], [false, true]);
    assert.equal(mac("no file isolation").timedOut, undefined);
    assert.deepEqual([mac(null).available, mac(null).timedOut], [true, undefined]);
  });
});

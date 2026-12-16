// scripts/qa/offline-suites.mjs: the nightly's reading of a safety suite's run, and the Codex pin it installs.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { installSet, pinnedCodexRelease, readSuiteOutput } from "../qa/offline-suites.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const installation = path.join(repo, "vendor/t3code/apps/server/src/provider/CodexInstallation.ts");

describe("reading a suite's run", () => {
  const run = (...lines) => lines.join("\n");
  it("passes only a run that exited 0 and skipped nothing", () => {
    const clean = readSuiteOutput(run("codex 0.177.4 (/x/codex), no wrapper", "PASS  netns: …", "INFO  p1 …", "59/59 checks passed (3 info)"), 0);
    assert.equal(clean.passed, true);
    assert.deepEqual(clean.header, ["codex 0.177.4 (/x/codex), no wrapper"]);
    assert.equal(clean.summary, "59/59 checks passed (3 info)");
  });

  it("a run with a SKIP line is not a pass, even when it exits 0", () => {
    const skipped = readSuiteOutput(run("Claude Code 2.1.345 (/x/claude)", "SKIP  no sandbox tools", "PASS  a", "1/1 passed"), 0);
    assert.equal(skipped.passed, false);
    assert.deepEqual(skipped.skips, ["SKIP  no sandbox tools"]);
  });

  it("reads past the `[openbots] ` prefix some suites print on every line", () => {
    const prefixed = readSuiteOutput(run("[openbots] Claude Code 2.1.345 (/x/claude)", "[openbots] sandbox: bubblewrap from /x/tools/bin", "[openbots] SKIP  (e) no tools", "[openbots] PASS  (a) …", "[openbots] 1/1 checks passed"), 0);
    assert.equal(prefixed.passed, false, "its SKIP line is seen");
    assert.deepEqual(prefixed.header, ["Claude Code 2.1.345 (/x/claude)", "sandbox: bubblewrap from /x/tools/bin"]);
    assert.equal(prefixed.summary, "1/1 checks passed");
  });

  it("a failing exit is never a pass, and its FAIL lines are kept", () => {
    const failed = readSuiteOutput(run("header", "FAIL  i1 control: …", "RETRY FAIL  r1: …", "57/58 checks passed"), 1);
    assert.equal(failed.passed, false);
    assert.deepEqual(failed.fails, ["FAIL  i1 control: …", "RETRY FAIL  r1: …"]);
  });

  it("a run that printed no check at all is all header and passes only on its exit and skips", () => {
    const early = readSuiteOutput(run("FAIL-free header line", "no native Codex found"), 2);
    assert.equal(early.passed, false);
    assert.equal(early.summary, "no native Codex found");
  });
});

describe("what it installs", () => {
  it("both providers by default, one with --only, nothing it does not know", () => {
    assert.deepEqual(installSet(undefined), ["claude", "codex"]);
    assert.deepEqual(installSet("claude"), ["claude"], "the macOS leg: no Codex");
    assert.deepEqual(installSet("codex"), ["codex"]);
    assert.equal(installSet("Claude"), null);
    assert.equal(installSet(""), null);
  });
});

describe("the Codex it installs", () => {
  const sample = `const RELEASES = {
  "linux-x64": {
    version: "0.166.0",
    target: "x86_64-unknown-linux-musl",
    url: "https://github.com/openai/codex/releases/download/rust-v0.166.0/codex-package-x86_64-unknown-linux-musl.tar.gz",
    sha256: "${"a".repeat(64)}",
    archiveBytes: 199694962,
  },
};`;
  it("reads the version, archive, sha256 and size the server pins", () => {
    assert.deepEqual(pinnedCodexRelease(sample, "linux-x64"), {
      version: "0.166.0",
      url: "https://github.com/openai/codex/releases/download/rust-v0.166.0/codex-package-x86_64-unknown-linux-musl.tar.gz",
      sha256: "a".repeat(64),
      archiveBytes: 199694962,
    });
    assert.equal(pinnedCodexRelease(sample, "linux-arm64"), null, "no pin for this platform: nothing to install");
  });

  it("refuses a pin without a full sha256 or from anywhere but Codex's own releases", () => {
    assert.equal(pinnedCodexRelease(sample.replace("a".repeat(64), "a".repeat(63)), "linux-x64"), null);
    assert.equal(pinnedCodexRelease(sample.replace("https://github.com/openai/codex/releases/download/", "https://example.com/"), "linux-x64"), null);
  });

  it("finds the pinned server's own macOS (Apple silicon) pin", { skip: fs.existsSync(installation) ? false : "no vendor/t3code checkout (npm run setup)" }, () => {
    const release = pinnedCodexRelease(fs.readFileSync(installation, "utf8"), "darwin-arm64");
    assert.ok(release !== null && /^\d+\.\d+\.\d+$/u.test(release.version) && release.archiveBytes > 0, JSON.stringify(release));
  });

  it("finds the pinned server's own Linux pin", { skip: fs.existsSync(installation) ? false : "no vendor/t3code checkout (npm run setup)" }, () => {
    const release = pinnedCodexRelease(fs.readFileSync(installation, "utf8"), "linux-x64");
    assert.ok(release !== null && /^\d+\.\d+\.\d+$/u.test(release.version) && release.archiveBytes > 0, JSON.stringify(release));
  });
});

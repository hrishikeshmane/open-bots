// Every workflow says its token's permissions at the top, read-only (sec-beta P3): a job that
// needs more asks for it on the job, and only the jobs listed here may. Every action is pinned to a
// full commit with its version in a comment, so a moved tag cannot change what CI runs, and no
// checkout leaves the token in the repo's git config.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

const WORKFLOWS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", ".github", "workflows");
const files = fs.readdirSync(WORKFLOWS).filter((name) => /\.ya?ml$/u.test(name));
const read = (name) => fs.readFileSync(path.join(WORKFLOWS, name), "utf8");

// The jobs that write: one attaches the built files to a draft release and one changes that draft's title,
// both on a pushed tag only, and neither runs the built app; the third keeps the canary's one issue, and never runs upstream's code (canary-issue.test.mjs).
const JOB_PERMISSIONS = { "release.yml": { release: ["contents: write"], title: ["contents: write"] }, "t3-canary.yml": { notice: ["contents: read", "issues: write"] } };

/** Each job's own `permissions:` block, as trimmed lines, keyed by job id. */
const jobPermissions = (text) => {
  const out = {};
  const jobs = text.slice(text.search(/^jobs:\n/mu));
  for (const match of jobs.matchAll(/^ {2}([\w-]+):\n((?: {4,}.*\n|\s*\n)+)/gmu)) {
    const block = /^ {4}permissions:\n((?: {6,}\S.*\n)+)/mu.exec(match[2]);
    if (block) out[match[1]] = block[1].trim().split("\n").map((line) => line.trim());
  }
  return out;
};

describe("CI workflows", () => {
  it("each has a top-level permissions block granting only contents: read", () => {
    assert.ok(files.length > 0);
    for (const name of files) {
      const block = /^permissions:\n((?:[ \t]+\S.*\n)+)/mu.exec(read(name));
      assert.ok(block, `${name}: no top-level permissions block`);
      assert.deepEqual(block[1].trim().split("\n").map((line) => line.trim()), ["contents: read"], name);
    }
  });

  it("only the listed jobs ask for more on the job", () => {
    for (const name of files) assert.deepEqual(jobPermissions(read(name)), JOB_PERMISSIONS[name] ?? {}, name);
  });

  it("finds a job's own permissions block", () => {
    const text = "jobs:\n  a:\n    runs-on: x\n    permissions:\n      contents: write\n    steps:\n      - run: y\n  b:\n    runs-on: x\n";
    assert.deepEqual(jobPermissions(text), { a: ["contents: write"] });
  });

  it("pins every action to a full commit with its version in a comment", () => {
    for (const name of files) {
      const uses = [...read(name).matchAll(/^\s*(?:- )?uses:\s*(.+)$/gmu)].map((match) => match[1].trim());
      assert.ok(uses.length > 0, name);
      for (const action of uses) {
        assert.match(action, /^[\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+(?:\.\d+)*$/u, `${name}: ${action} isn't pinned to a commit with its version`);
      }
    }
  });

  it("one version of each action across the workflows", () => {
    const seen = new Map();
    for (const name of files) {
      for (const match of read(name).matchAll(/uses:\s*([\w.-]+\/[\w./-]+)@([0-9a-f]{40})/gu)) {
        const before = seen.get(match[1]);
        assert.ok(!before || before === match[2], `${name}: ${match[1]} pinned to ${match[2]}, elsewhere ${before}`);
        seen.set(match[1], match[2]);
      }
    }
  });

  it("no checkout keeps the token in the repo's git config", () => {
    for (const name of files) {
      const text = read(name);
      for (const match of text.matchAll(/uses: actions\/checkout@.*\n((?: {8,}.*\n)*)/gu)) {
        assert.match(match[1], /persist-credentials: false/u, `${name}: a checkout without persist-credentials: false`);
      }
    }
  });
});

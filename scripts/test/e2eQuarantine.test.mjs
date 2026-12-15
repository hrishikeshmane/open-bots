// The e2e suite's quarantine (scripts/qa/e2eQuarantine.mjs): every entry names its script, its
// check, its cause and its fix, and only a failure of named checks is excused.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { QUARANTINE, applyQuarantine, quarantineProblems } from "../qa/e2eQuarantine.mjs";

const qa = path.join(path.dirname(fileURLToPath(import.meta.url)), "../qa");
const scripts = fs.readdirSync(qa).filter((name) => /-e2e\.(ts|mjs)$/.test(name));

test("every quarantined check names its script, the check, the cause and the PR or issue that fixes it", () => {
  assert.deepEqual(quarantineProblems(QUARANTINE, scripts), []);
});

test("an entry without a cause, a check or a fix is refused", () => {
  const problems = quarantineProblems([{ script: "cold-cache-e2e.ts", check: "computer stopped", cause: "", fix: "later" }, { script: "nope-e2e.ts", check: "x", cause: "a cause long enough to say", fix: "#1" }], scripts);
  assert.ok(problems.some((line) => /entry 1.*cause/.test(line)));
  assert.ok(problems.some((line) => /entry 1.*PR or issue/.test(line)));
  assert.ok(problems.some((line) => /entry 2.*no such script/.test(line)));
  assert.ok(problems.some((line) => /entry 2.*name the check/.test(line)));
});

const entry = { script: "cold-cache-e2e.ts", check: "computer stopped, confirmed a minute ago", cause: "measured: the kept copy is gone (2 of 12)", fix: "#999" };
const failed = (fails) => ({ script: "cold-cache-e2e.ts", status: "fail", why: fails.join(" ;; ") });

test("a failure of named checks only reads quarantined, with the cause and the fix", () => {
  const row = applyQuarantine(failed(["FAIL computer stopped, confirmed a minute ago: the second browser still shows its last chat"]), ["FAIL computer stopped, confirmed a minute ago: the second browser still shows its last chat"], [entry]);
  assert.equal(row.status, "quarantined");
  assert.match(row.why, /#999/);
});

test("any other failed check, a crash with no FAIL line, a timeout or another script still fails", () => {
  const two = ["FAIL computer stopped, confirmed a minute ago: …", "FAIL signed out: the cache database is empty"];
  assert.equal(applyQuarantine(failed(two), two, [entry]).status, "fail");
  assert.equal(applyQuarantine(failed([]), [], [entry]).status, "fail");
  assert.equal(applyQuarantine({ ...failed([]), status: "timeout" }, [], [entry]).status, "timeout");
  assert.equal(applyQuarantine({ script: "files-e2e.ts", status: "fail" }, ["FAIL computer stopped, confirmed a minute ago"], [entry]).status, "fail");
});

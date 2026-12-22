// scripts/qa/e2eEnd.mjs: how a run of the end-to-end suite ends (its last lines and its exit code).
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { skipSaid, suiteEnd } from "../qa/e2eEnd.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const left = { count: 2, names: ["userdata/", "userdata/state.sqlite"], holders: ["pid 4242 [cwd] node server.mjs"], said: [] };
const passed = (script) => ({ script, status: "pass", checks: 12 });

test("a run whose scripts all passed and one left scratch exits 1, and names that script and what it left", () => {
  const { code, lines } = suiteEnd([passed("dock-e2e.ts"), { ...passed("handoffs-e2e.ts"), scratchLeft: left }, passed("tasks-e2e.ts")], { out: "/runs/1" });
  assert.equal(code, 1);
  assert.deepEqual(JSON.parse(lines[0]), { pass: 3, fail: 0, timeout: 0, skip: 0, notRun: 0, quarantined: 0, scratchLeft: 1 });
  assert.equal(lines[1], "scratch left by 1 script (their temp folders after they exited and their stacks were stopped):");
  assert.match(lines[2], /^LEFT\s+handoffs-e2e\.ts\s+2 entries in its temp folder \(userdata\/, userdata\/state\.sqlite\); named by pid 4242 \[cwd\] node server\.mjs$/);
  assert.equal(lines.length, 3, "no re-run line: no script failed");
  assert.ok(!lines.some((line) => /dock-e2e|tasks-e2e/.test(line)), "only the script that left something is named");
});

test("a leftover a script only said (its own state left: line) fails the run too", () => {
  const { code, lines } = suiteEnd([{ ...passed("rooms-e2e.ts"), scratchLeft: { count: 0, names: [], holders: [], said: ["state left: /tmp/x: 1 entry; no process names it (ENOTEMPTY)"] } }], { out: "/runs/1" });
  assert.equal(code, 1);
  assert.match(lines[2], /^LEFT\s+rooms-e2e\.ts\s+state left: \/tmp\/x/);
});

test("nothing left, nothing failed and nothing skipped exits 0, with the counts only", () => {
  const { code, lines } = suiteEnd([passed("dock-e2e.ts")], { out: "/runs/1" });
  assert.equal(code, 0);
  assert.deepEqual(lines, [JSON.stringify({ pass: 1, fail: 0, timeout: 0, skip: 0, notRun: 0, quarantined: 0, scratchLeft: 0 })]);
});

test("every skipped script is named with its reason, by name; one that failed checks first says so", () => {
  const rows = [{ script: "refused-codex-bwrap-e2e.ts", status: "skip", failed: 3, why: "this computer's Codex 0.144.3 is too old" }, passed("dock-e2e.ts"), { script: "computer-e2e.ts", status: "skip", why: "no native Claude here" }, { script: "rules-e2e.ts", status: "skip" }, { script: "tasks-e2e.ts", status: "skip", failed: 1, why: "gone" }];
  const { code, lines } = suiteEnd(rows, { out: "/runs/1" });
  assert.equal(code, 0, "a skip alone fails no run, as before");
  assert.deepEqual(lines.slice(1), [
    "skipped, so nothing is known about these 4 scripts:",
    "SKIP    computer-e2e.ts  no native Claude here",
    "SKIP    refused-codex-bwrap-e2e.ts  AFTER 3 FAILED CHECKS (read its log): this computer's Codex 0.144.3 is too old",
    "SKIP    rules-e2e.ts  it said nothing",
    "SKIP    tasks-e2e.ts  AFTER 1 FAILED CHECK (read its log): gone",
  ]);
  assert.equal(suiteEnd([rows[2]], { out: "/runs/1" }).lines[1], "skipped, so nothing is known about this script:");
});

test("what a skipped script said: its last SKIP line, else its last line, and how many checks failed before it", () => {
  assert.deepEqual(skipSaid("PASS  a\nFAIL  b  (x)\n  FAIL  c\nSKIP  first\nSKIP  Codex is too old\nkept /x\n"), { reason: "Codex is too old", failed: 2 });
  assert.deepEqual(skipSaid("[openbots] FAIL  a\n[openbots] SKIP: no namespace here\n"), { reason: "no namespace here", failed: 1 });
  assert.deepEqual(skipSaid("no native Codex here: nothing to check\n\n"), { reason: "no native Codex here: nothing to check", failed: 0 });
  assert.deepEqual(skipSaid("\n"), { reason: "it said nothing", failed: 0 });
});

test("a failure or a timeout exits 1 with the re-run line; a quarantined script alone does not", () => {
  for (const status of ["fail", "timeout"]) {
    const { code, lines } = suiteEnd([passed("dock-e2e.ts"), { script: "tasks-e2e.ts", status }], { out: "/runs/7" });
    assert.equal(code, 1, status);
    assert.equal(lines.at(-1), "re-run the failures: node scripts/qa/e2e-all.mjs --out <new dir> --rerun /runs/7 <the same lanes>");
  }
  const quarantined = suiteEnd([passed("dock-e2e.ts"), { script: "apps-v2-e2e.ts", status: "quarantined" }], { out: "/runs/7" });
  assert.equal(quarantined.code, 0);
  assert.equal(quarantined.lines.at(-1), "quarantined (failed only on named checks, e2eQuarantine.mjs): apps-v2-e2e.ts");
});

test("a script its retired lanes never ran fails the run and is named; one not run for want of ports alone does not", () => {
  const { code, lines } = suiteEnd([passed("dock-e2e.ts"), { script: "ftux-e2e.ts", status: "not run", laneRetired: true, why: "needs 6 ports; no lane left had them (retired: port 5100 is in use)" }], { out: "/runs/3" });
  assert.equal(code, 1);
  assert.deepEqual(JSON.parse(lines[0]), { pass: 1, fail: 0, timeout: 0, skip: 0, notRun: 1, quarantined: 0, scratchLeft: 0 });
  assert.equal(lines.at(-1), "not run because their lanes were retired (the run fails: re-run them on free ports): ftux-e2e.ts");
  const noLanes = suiteEnd([passed("dock-e2e.ts"), { script: "ftux-e2e.ts", status: "not run", why: "needs 6 ports in a row; no lane left had them" }], { out: "/runs/3" });
  assert.equal(noLanes.code, 0, "not run with no lane retired: as before");
  assert.ok(!noLanes.lines.some((line) => line.startsWith("not run because")));
});

test("e2e-all gives a skipped row the script's own reason, not its FAIL lines", () => {
  const source = fs.readFileSync(path.join(here, "..", "qa", "e2e-all.mjs"), "utf8");
  assert.match(source, /const skip = skipSaid\(text\);[^]*status === "skip" \? skip\.reason/);
  assert.match(source, /failed: summary && status !== "skip" \?/);
});

test("e2e-all ends with suiteEnd's lines and code, nothing of its own", () => {
  const source = fs.readFileSync(path.join(here, "..", "qa", "e2e-all.mjs"), "utf8").trimEnd().split("\n");
  assert.deepEqual(source.slice(-3), ["const end = suiteEnd(results, { out });", 'process.stdout.write(`${end.lines.join("\\n")}\\n`);', "process.exit(end.code);"]);
  assert.equal(source.filter((line) => /process\.exit\(/.test(line) && !/process\.exit\((0|2)\);/.test(line)).length, 1, "the one exit that isn't a usage answer is suiteEnd's");
});

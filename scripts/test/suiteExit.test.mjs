// scripts/lib/offlineSandbox.mjs suiteExit: an offline safety suite exits 0 only when every check ran
// and passed; a run with skipped checks proves less and exits 2 (verify:bots-offline).
import assert from "node:assert/strict";
import { test } from "node:test";

import { suiteExit } from "../lib/offlineSandbox.mjs";

test("every check ran and passed: 0", () => {
  assert.equal(suiteExit({ failed: 0, skipped: 0 }), 0);
  assert.equal(suiteExit({ failed: 0 }), 0);
});

test("some checks skipped, none failed: 2, never 0", () => {
  assert.equal(suiteExit({ failed: 0, skipped: 17 }), 2);
  assert.equal(suiteExit({ failed: 0, skipped: 1 }), 2);
});

test("a failed check: 1, whatever was skipped", () => {
  assert.equal(suiteExit({ failed: 1, skipped: 0 }), 1);
  assert.equal(suiteExit({ failed: 3, skipped: 17 }), 1);
});

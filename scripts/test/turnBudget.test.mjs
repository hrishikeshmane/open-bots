// A real-model QA run's turn cap (scripts/lib/turnBudget.mjs; codex-parity-real.ts): held in code.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { turnBudget, turnCap } from "../lib/turnBudget.mjs";

describe("turnCap", () => {
  it("clamps a whole number to the ceiling", () => {
    assert.equal(turnCap("6", 8), 6);
    assert.equal(turnCap("0", 8), 0);
    assert.equal(turnCap("99", 8), 8);
    assert.equal(turnCap(" 3 ", 8), 3);
  });

  it("refuses anything else, so a typo never lifts the cap", () => {
    for (const value of ["abc", "", "2.5", "-1", "1e3", "Infinity", "NaN", undefined, null]) assert.throws(() => turnCap(value, 8), /whole number from 0 to 8/, String(value));
  });
});

describe("turnBudget", () => {
  it("gives exactly cap turns, then refuses every later call", () => {
    const budget = turnBudget(turnCap("2", 8));
    assert.deepEqual([budget.take(), budget.take(), budget.take(), budget.take()], [true, true, false, false]);
    assert.equal(budget.used, 2);
    assert.equal(turnBudget(0).take(), false);
    assert.throws(() => turnBudget(Number.NaN), /bad cap/);
  });
});

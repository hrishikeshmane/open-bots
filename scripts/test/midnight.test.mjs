// scripts/qa/midnight.mjs: a browser script waits past a midnight its next stretch would cross, and only then.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { midnightWait } from "../qa/midnight.mjs";

const MIN = 60_000;
const wait = (iso, minutes, zone) => midnightWait(Date.parse(iso), minutes * MIN, zone);

describe("midnightWait", () => {
  it("is 0 when the stretch ends before midnight", () => {
    assert.equal(wait("2026-12-23T12:00:00Z", 5, "UTC"), 0);
    assert.equal(wait("2026-12-23T23:54:59Z", 5, "UTC"), 0);
    assert.equal(wait("2026-12-23T00:00:00Z", 5, "UTC"), 0);
  });
  it("is until 2 s past a midnight the stretch would reach", () => {
    assert.equal(wait("2026-12-23T23:55:00Z", 5, "UTC"), 5 * MIN + 2_000);
    assert.equal(wait("2026-12-23T23:59:59Z", 5, "UTC"), 3_000);
  });
  it("goes by the zone it is given, a day of 23 hours included", () => {
    assert.equal(wait("2026-12-24T01:58:00Z", 5, "Etc/GMT+2"), 2 * MIN + 2_000);
    assert.equal(wait("2026-12-24T01:58:00Z", 5, "UTC"), 0);
    assert.equal(wait("2026-03-09T03:58:00Z", 5, "America/New_York"), 2 * MIN + 2_000);
  });
});

import assert from "node:assert/strict";
import { test } from "node:test";

import { parseReport, quickAskTarget } from "../src/report.mjs";

test("a report keeps only well-formed Bots", () => {
  const report = parseReport({ connection: "ready", openSlug: "ana", watching: true, bots: [{ slug: "ana", name: "Ana", status: "idle" }, { slug: "x", status: "bogus" }, null] });
  assert.deepEqual(report, { connection: "ready", openSlug: "ana", watching: true, bots: [{ slug: "ana", name: "Ana", status: "idle", unread: false, primary: false }] });
  assert.equal(parseReport({ connection: "maybe", bots: [] }), null);
  assert.equal(parseReport("ready"), null);
});

test("a quick ask goes to the last Bot, else the primary, else the first", () => {
  const bots = [
    { slug: "ana", name: "Ana", primary: false },
    { slug: "ben", name: "Ben", primary: true },
  ];
  assert.deepEqual(quickAskTarget(bots, "ana"), { slug: "ana", name: "Ana" });
  assert.deepEqual(quickAskTarget(bots, "gone"), { slug: "ben", name: "Ben" });
  assert.deepEqual(quickAskTarget([bots[0]], null), { slug: "ana", name: "Ana" });
  assert.equal(quickAskTarget([], "ana"), null);
});

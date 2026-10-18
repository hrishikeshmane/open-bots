// The connectors audit's hash chain as the launcher checks it (auditChain.mjs): per-process
// segments, `prev` = the SHA-256 of the segment's previous line, heads recorded on ensure.
import assert from "node:assert/strict";
import { test } from "node:test";

import { lineHash, verifyAuditChain } from "../src/control/auditChain.mjs";

/** Lines the way connectors-mcp's FileAuditSink writes them. */
function chain(seg, tools, start = { seq: 0, prev: null }) {
  const lines = [];
  let prev = start.prev;
  tools.forEach((tool, index) => {
    const line = JSON.stringify({ ts: "2026-10-14T12:00:00.000Z", bot: "chief", tool, decision: "auto", result: "ok", seg, seq: start.seq + index, prev });
    lines.push(line);
    prev = lineHash(line);
  });
  return lines;
}
const text = (lines) => `${lines.join("\n")}\n`;

test("two interleaved segments verify; their heads are where each ends", () => {
  const a = chain("aaaaaaaaaaaa", ["a0", "a1", "a2"]);
  const b = chain("bbbbbbbbbbbb", ["b0", "b1"]);
  const result = verifyAuditChain(text([a[0], b[0], a[1], b[1], a[2]]));
  assert.equal(result.status, "verified");
  assert.deepEqual(result.breaks, []);
  assert.deepEqual(result.heads, { aaaaaaaaaaaa: { seq: 2, hash: lineHash(a[2]) }, bbbbbbbbbbbb: { seq: 1, hash: lineHash(b[1]) } });
});

test("a changed, removed or reordered line is altered; so is a cut end or a vanished segment against recorded heads", () => {
  const a = chain("aaaaaaaaaaaa", ["a0", "a1", "a2"]);
  const changed = [a[0], a[1].replace('"tool":"a1"', '"tool":"aX"'), a[2]];
  assert.equal(verifyAuditChain(text(changed)).status, "altered", "the next line no longer follows it");
  assert.match(verifyAuditChain(text([a[0], a[2]])).breaks[0], /#2, but #1 comes next/);
  assert.equal(verifyAuditChain(text([a[1], a[0], a[2]])).status, "altered");
  const recorded = verifyAuditChain(text(a)).heads;
  assert.match(verifyAuditChain(text([a[0], a[1]]), recorded).breaks[0], /lines cut from its end/);
  assert.match(verifyAuditChain(text([]), recorded).breaks[0], /all 3 of its recorded lines are gone/);
  // The last line rewritten consistently with its own chain still differs from the recorded head.
  const rewritten = chain("aaaaaaaaaaaa", ["a0", "a1", "SENT NOTHING"]);
  assert.match(verifyAuditChain(text(rewritten), recorded).breaks[0], /line #2 is not the one recorded/);
});

test("lines from before chaining are counted, not judged; a torn last line (being written) is skipped", () => {
  const old = JSON.stringify({ ts: "2026-10-13T12:00:00.000Z", tool: "x", decision: "auto", result: "ok" });
  assert.equal(verifyAuditChain(text([old])).status, "unchained");
  const a = chain("aaaaaaaaaaaa", ["a0"]);
  const result = verifyAuditChain(`${old}\n${a[0]}\n{"ts":"2026-10-14`);
  assert.deepEqual([result.status, result.unchained, result.chained], ["verified", 1, 1]);
  assert.equal(verifyAuditChain(`${a[0]}\nnot json\n`).status, "altered", "a broken line in the middle is not torn");
});

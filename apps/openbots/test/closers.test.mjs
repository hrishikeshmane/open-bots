// Who closed a card (control/closers.mjs, review round 2): the away decliner and a saved rule from
// the Bot's rules audit, `openbots answer` from its own record; nobody else is guessed.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import { closerOf, closersOf, forgetTerminalAnswer, IN_FLIGHT_MS, markTerminalAnswerSent, recordTerminalAnswer, TERMINAL_ANSWERS_DIR } from "../src/control/closers.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { appendRuleAudit } from "../src/control/rules.mjs";
import { resolveLayout } from "../src/paths.mjs";

// Real request ids, as T3 gives them (a stub Claude card in an e2e chat): ~280 characters with `:` and `%`.
const realId = (tool, uuid) =>
  `runtime-request:provider:claudeAgent:provider-turn:provider-turn%3Aprovider%3AclaudeAgent%3Anative-turn%3Aturn%253Arun-attempt%253Arun%253Arun%25253Athread%25253Aa9a53a19-b975-4f5d-822a-884bdabec647%25253Aordinal%25253A1%253Aattempt%253A1:native-request:${tool}:${uuid}`;
const AWAY = realId("toolu_stub_edit_0_1", "e99810b3-cb4f-4fe5-96c2-51faa3edda42");
const RULE = realId("toolu_stub_edit_2_3", "489f1c9e-6f25-4b1e-b7fd-ff78903e1b74");
const TERM = realId("toolu_stub_edit_3_4", "d0aa438d-d151-402d-9ba9-61992a86bab5");
const APP = realId("toolu_stub_bash_4_5", "5d1f0c6e-2b8a-4c9e-9f3d-7a6b5c4d3e2f");

function machine() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-closers-")));
  return { root, paths: controlPaths(resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "state") } }), { home: root }) };
}

describe("closerOf", () => {
  it("names the away decliner, a saved rule and the terminal on real request ids, and nobody else", () => {
    const { root, paths } = machine();
    assert.ok(AWAY.length > 255, "longer than a file name may be");
    appendRuleAudit(paths, "ana", { event: "away-declined", threadId: "t1", requestId: AWAY, runId: "run-1", what: "run `x` (command)" });
    appendRuleAudit(paths, "ana", { event: "used", threadId: "t1", requestId: RULE, summary: "send to sam" });
    recordTerminalAnswer(paths, { botId: "ana", threadId: "t1", requestId: TERM, decision: "decline" });
    assert.equal(closerOf(paths, "ana", AWAY), "away");
    assert.equal(closerOf(paths, "ana", RULE), "rule");
    assert.equal(closerOf(paths, "ana", TERM), "terminal");
    assert.equal(closerOf(paths, "ana", APP), null, "an answer nobody recorded is nobody's");
    assert.equal(closerOf(paths, "ops", TERM), null, "another Bot's terminal answer isn't this one's");
    assert.equal(closerOf(paths, "../x", TERM), null, "never throws");
    const [file, ...more] = fs.readdirSync(path.join(paths.controlDir, TERMINAL_ANSWERS_DIR));
    assert.deepEqual(more, []);
    assert.match(file, /^[0-9a-f]{64}\.json$/u, "keyed by the id's hash");
    assert.equal(fs.statSync(path.join(paths.controlDir, TERMINAL_ANSWERS_DIR, file)).mode & 0o777, 0o600);
    forgetTerminalAnswer(paths, { requestId: TERM });
    assert.equal(closerOf(paths, "ana", TERM), null, "a send that failed is taken back");
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("keeps path safety: no slash, no '..', no other characters", () => {
    const { root, paths } = machine();
    for (const bad of ["../../etc/passwd", `${TERM}/x`, "a/b", "..", ".hidden", "req id", "req\nid", "", "x".repeat(2049)]) {
      recordTerminalAnswer(paths, { botId: "ana", threadId: "t1", requestId: bad, decision: "decline" });
      assert.equal(closerOf(paths, "ana", bad), null, JSON.stringify(bad.slice(0, 40)));
    }
    recordTerminalAnswer(paths, { botId: "../ana", threadId: "t1", requestId: TERM, decision: "decline" });
    assert.equal(fs.existsSync(path.join(paths.controlDir, TERMINAL_ANSWERS_DIR)), false, "nothing was written");
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("forgets terminal answers after a week", () => {
    const { root, paths } = machine();
    const old = Date.parse("2026-10-01T00:00:00Z");
    recordTerminalAnswer(paths, { botId: "ana", threadId: "t1", requestId: "req-old", decision: "accept", now: old });
    assert.equal(closerOf(paths, "ana", "req-old", { now: old + 60_000 }), "terminal");
    assert.equal(closerOf(paths, "ana", "req-old", { now: old + 8 * 86_400_000 }), null);
    recordTerminalAnswer(paths, { botId: "ana", threadId: "t1", requestId: "req-new", decision: "accept", now: old + 8 * 86_400_000 });
    assert.equal(fs.existsSync(path.join(paths.controlDir, TERMINAL_ANSWERS_DIR, `${createHash("sha256").update("req-old").digest("hex")}.json`)), false, "a new answer prunes old ones");
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("lists a thread's closers for the chat's lines (closersOf: \"Declined while you were away\", not \"Denied\")", () => {
    const { root, paths } = machine();
    appendRuleAudit(paths, "ana", { event: "away-declined", threadId: "t1", requestId: AWAY, runId: "run-1", what: "run `x` (command)" });
    appendRuleAudit(paths, "ana", { event: "used", threadId: "t1", requestId: RULE, summary: "send to sam" });
    appendRuleAudit(paths, "ana", { event: "away-declined", threadId: "t2", requestId: APP, runId: "run-2", what: "run `y` (command)" });
    recordTerminalAnswer(paths, { botId: "ana", threadId: "t1", requestId: TERM, decision: "decline" });
    recordTerminalAnswer(paths, { botId: "ops", threadId: "t1", requestId: APP, decision: "decline" });
    assert.deepEqual(closersOf(paths, "ana", "t1"), { [AWAY]: "away", [RULE]: "rule", [TERM]: "terminal" });
    assert.deepEqual(closersOf(paths, "ana", "t2"), { [APP]: "away" });
    assert.deepEqual(closersOf(paths, "ana", "../t1"), {}, "never a path");
    assert.deepEqual(closersOf(paths, "nobody", "t1"), {});
    fs.rmSync(root, { recursive: true, force: true });
  });

  // Review of fix/tots-qa: a Ctrl-C while the session opened leaves no lasting record; the launcher's audit wins.
  it("an in-flight record names the terminal only briefly; marked sent, for a week; away and rule entries win", () => {
    const { root, paths } = machine();
    const t0 = Date.parse("2026-10-29T08:00:00Z");
    recordTerminalAnswer(paths, { botId: "ana", threadId: "t1", requestId: TERM, decision: "decline", now: t0 });
    assert.equal(closerOf(paths, "ana", TERM, { now: t0 + 10_000 }), "terminal", "in flight: the notifier may see the card close first");
    assert.equal(closerOf(paths, "ana", TERM, { now: t0 + IN_FLIGHT_MS + 1000 }), null, "never marked sent: a send that didn't finish names nobody");
    assert.deepEqual(closersOf(paths, "ana", "t1", { now: t0 + IN_FLIGHT_MS + 1000 }), {});
    markTerminalAnswerSent(paths, { botId: "ana", threadId: "t1", requestId: TERM, decision: "decline" }, { now: t0 + 20_000 });
    assert.equal(closerOf(paths, "ana", TERM, { now: t0 + 3 * 86_400_000 }), "terminal");
    // A terminal record for a card the away decliner (or a rule) closed: the audit wins.
    recordTerminalAnswer(paths, { botId: "ana", threadId: "t1", requestId: AWAY, decision: "decline", now: t0, sent: true });
    appendRuleAudit(paths, "ana", { event: "away-declined", threadId: "t1", requestId: AWAY, runId: "run-1", what: "run `x` (command)" });
    recordTerminalAnswer(paths, { botId: "ana", threadId: "t1", requestId: RULE, decision: "accept", now: t0, sent: true });
    appendRuleAudit(paths, "ana", { event: "used", threadId: "t1", requestId: RULE, summary: "send to sam" });
    assert.equal(closerOf(paths, "ana", AWAY, { now: t0 + 60_000 }), "away");
    assert.equal(closerOf(paths, "ana", RULE, { now: t0 + 60_000 }), "rule");
    assert.deepEqual(closersOf(paths, "ana", "t1", { now: t0 + 60_000 }), { [AWAY]: "away", [RULE]: "rule", [TERM]: "terminal" });
    fs.rmSync(root, { recursive: true, force: true });
  });
});

// Who closed a card (control/closers.mjs, review round 2): the away decliner and a saved rule from
// the Bot's rules audit, `openbots answer` from its own record; nobody else is guessed.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import { closerOf, recordTerminalAnswer, TERMINAL_ANSWERS_DIR } from "../src/control/closers.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { appendRuleAudit } from "../src/control/rules.mjs";
import { resolveLayout } from "../src/paths.mjs";

function machine() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-closers-")));
  return { root, paths: controlPaths(resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "state") } }), { home: root }) };
}

describe("closerOf", () => {
  it("names the away decliner, a saved rule and the terminal, and nobody else", () => {
    const { root, paths } = machine();
    appendRuleAudit(paths, "ana", { event: "away-declined", threadId: "t1", requestId: "req-away", runId: "run-1", what: "run `x` (command)" });
    appendRuleAudit(paths, "ana", { event: "used", threadId: "t1", requestId: "req-rule", summary: "send to sam" });
    recordTerminalAnswer(paths, { botId: "ana", threadId: "t1", requestId: "req-term", decision: "decline" });
    assert.equal(closerOf(paths, "ana", "req-away"), "away");
    assert.equal(closerOf(paths, "ana", "req-rule"), "rule");
    assert.equal(closerOf(paths, "ana", "req-term"), "terminal");
    assert.equal(closerOf(paths, "ana", "req-app"), null, "an answer nobody recorded is nobody's");
    assert.equal(closerOf(paths, "ops", "req-term"), null, "another Bot's terminal answer isn't this one's");
    assert.equal(closerOf(paths, "../x", "req-term"), null, "never throws");
    const file = path.join(paths.controlDir, TERMINAL_ANSWERS_DIR, "req-term.json");
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("forgets terminal answers after a week", () => {
    const { root, paths } = machine();
    const old = Date.parse("2026-10-01T00:00:00Z");
    recordTerminalAnswer(paths, { botId: "ana", threadId: "t1", requestId: "req-old", decision: "accept", now: old });
    assert.equal(closerOf(paths, "ana", "req-old", { now: old + 60_000 }), "terminal");
    assert.equal(closerOf(paths, "ana", "req-old", { now: old + 8 * 86_400_000 }), null);
    recordTerminalAnswer(paths, { botId: "ana", threadId: "t1", requestId: "req-new", decision: "accept", now: old + 8 * 86_400_000 });
    assert.equal(fs.existsSync(path.join(paths.controlDir, TERMINAL_ANSWERS_DIR, "req-old.json")), false, "a new answer prunes old ones");
    fs.rmSync(root, { recursive: true, force: true });
  });
});

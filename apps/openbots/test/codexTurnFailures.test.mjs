import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { after, describe, it } from "node:test";

import { createCodexTurnWatch, rolloutTurnFailure } from "../src/control/codexTurnFailures.mjs";
import { loadScriptClient } from "../src/limits/kit.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
// Codex 0.165's rollout of a reply, then a turn on a model the provider refuses (the task_complete line verbatim).
const FIXTURE = fs.readFileSync(path.join(here, "fixtures", "codex-0165-model-not-found.jsonl"), "utf8");
const OK_TURN = "01a185d6-0710-7d63-9c4b-9b2a62e8b6c1";
const REFUSED_TURN = "01a185d6-2259-7bd3-97b2-854028c11b3a";
const ENDED_AT = 1793246765 * 1000;
const CODES = { model_not_found: "modelNotFound" };
const MESSAGE = "The model `gpt-6.1-sol` does not exist or you do not have access to it.";

const roots = [];
after(() => roots.forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

function scratch(text = FIXTURE) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-codex-turns-")));
  roots.push(root);
  const codexBotsDir = path.join(root, "codex-bots");
  const day = path.join(codexBotsDir, "sessions", "2026", "10", "29");
  fs.mkdirSync(day, { recursive: true });
  const bot = path.join(root, "projects", "honest-codex");
  fs.mkdirSync(bot, { recursive: true });
  fs.writeFileSync(path.join(day, "rollout-2026-10-29T04-05-57-01a185d6-02b1-70e0-ac0f-bcf86c5f9bc7.jsonl"), text.replaceAll("__BOT__", bot));
  return { root, paths: { codexBotsDir } };
}

describe("rolloutTurnFailure", () => {
  it("reads Codex 0.165's model_not_found end of a turn as modelNotFound", () => {
    const { paths } = scratch();
    assert.deepEqual(rolloutTurnFailure(paths.codexBotsDir, REFUSED_TURN, { codes: CODES }), { code: "modelNotFound", message: MESSAGE, endedAt: ENDED_AT });
  });

  it("is null for a turn that ended well, one not in the log, and a malformed id", () => {
    const { paths } = scratch();
    assert.equal(rolloutTurnFailure(paths.codexBotsDir, OK_TURN, { codes: CODES }), null);
    assert.equal(rolloutTurnFailure(paths.codexBotsDir, "01a185d6-ffff-7bd3-97b2-854028c11b3a", { codes: CODES }), null);
    assert.equal(rolloutTurnFailure(paths.codexBotsDir, `${REFUSED_TURN}","x":"`, { codes: CODES }), null);
  });

  it("acts only on a code the adapter reads back", () => {
    const { paths } = scratch(FIXTURE.replace('"codex_error_info":"model_not_found"', '"codex_error_info":"context_window_exceeded"'));
    assert.equal(rolloutTurnFailure(paths.codexBotsDir, REFUSED_TURN, { codes: CODES }), null);
  });

  it("skips rollouts last written before the run started", () => {
    const { paths } = scratch();
    assert.equal(rolloutTurnFailure(paths.codexBotsDir, REFUSED_TURN, { codes: CODES, sinceMs: Date.now() + 60_000 }), null);
  });
});

describe("createCodexTurnWatch", () => {
  const RUN = "run:thread:t1:ordinal:2";
  const projectionOf = (status, turns = [REFUSED_TURN]) => ({
    runs: [{ id: RUN, status, providerInstanceId: "codex-bots", startedAt: new Date(Date.now() - 5_000).toISOString() }],
    attempts: [{ id: "attempt:1", runId: RUN }],
    providerTurns: turns.map((nativeId) => ({ runAttemptId: "attempt:1", nativeTurnRef: { driver: "codex", nativeId, strength: "strong" } })),
  });
  function harness({ status = () => "running", instance = "codex-bots", text, turns = () => [REFUSED_TURN], interrupt = async () => {} } = {}) {
    const { paths } = scratch(text);
    const interrupts = [];
    let clock = ENDED_AT + 10_000;
    const lookups = {
      projection: async () => projectionOf(status(), turns()),
      interruptRun: async (...args) => {
        interrupts.push(args);
        await interrupt(interrupts.length);
      },
    };
    const watch = createCodexTurnWatch({ paths, lookups: () => lookups, now: () => clock });
    watch.observe({ id: "t1", providerInstanceId: instance, activeRunId: RUN });
    return { watch, interrupts, advance: (ms) => (clock += ms) };
  }

  it("stops a running codex-bots run Codex ended on a refused model, once, with the reason the adapter reads back", async () => {
    const { watch, interrupts, advance } = harness();
    await watch.tick();
    assert.deepEqual(interrupts, [], "not within the grace after it was first seen");
    advance(3_000);
    await watch.tick();
    const { codexTurnFailureReason } = await loadScriptClient();
    assert.deepEqual(interrupts, [["t1", RUN, codexTurnFailureReason({ code: "modelNotFound", message: MESSAGE })]]);
    assert.match(interrupts[0][2], /^Codex ended this turn \(modelNotFound\): The model `gpt-6\.1-sol` does not exist/);
    // The shell still lists it as active until T3 settles it: never stopped twice.
    watch.observe({ id: "t1", providerInstanceId: "codex-bots", activeRunId: RUN });
    advance(3_000);
    await watch.tick();
    assert.equal(interrupts.length, 1);
    assert.deepEqual(watch.status(), { watching: 0, stopped: 1 });
  });

  it("leaves a run T3 already settled (a Codex whose turn end T3 reads)", async () => {
    const { watch, interrupts, advance } = harness({ status: () => "failed" });
    advance(3_000);
    await watch.tick();
    assert.deepEqual(interrupts, []);
  });

  it("leaves a run whose turn ended well, and a claude-bots thread", async () => {
    const ok = harness({ text: FIXTURE.replace(/,"error":\{[^}]*\}/, "") });
    ok.advance(3_000);
    await ok.watch.tick();
    assert.deepEqual(ok.interrupts, []);
    const claude = harness({ instance: "claude-bots" });
    claude.advance(3_000);
    await claude.watch.tick();
    assert.deepEqual(claude.interrupts, []);
  });

  it("never stops a run for an earlier turn: a Codex goal's later turn is the one that counts (review R1)", async () => {
    // The refused turn first, then a later turn of the same run still going (no end in the log).
    const later = "01a185d6-9999-7bd3-97b2-854028c11b3a";
    const goal = harness({ turns: () => [REFUSED_TURN, later] });
    goal.advance(3_000);
    await goal.watch.tick();
    assert.deepEqual(goal.interrupts, []);
    // A later turn T3 learned of after the ids were read: the stale last id doesn't count either.
    let turns = [REFUSED_TURN];
    const grew = harness({ turns: () => turns });
    grew.advance(3_000);
    turns = [REFUSED_TURN, later];
    await grew.watch.tick();
    assert.deepEqual(grew.interrupts, []);
  });

  it("tries a refused stop once more on the next sweep, then gives up (review R2)", async () => {
    const flaky = harness({ interrupt: async (n) => { if (n === 1) throw new Error("server busy"); } });
    flaky.advance(3_000);
    await flaky.watch.tick();
    assert.equal(flaky.interrupts.length, 1);
    assert.deepEqual(flaky.watch.status(), { watching: 1, stopped: 0 });
    flaky.advance(3_000);
    await flaky.watch.tick();
    assert.equal(flaky.interrupts.length, 2);
    assert.deepEqual(flaky.watch.status(), { watching: 0, stopped: 1 });
    const refused = harness({ interrupt: async () => { throw new Error("no"); } });
    for (let sweep = 0; sweep < 4; sweep += 1) {
      refused.advance(3_000);
      await refused.watch.tick();
    }
    assert.equal(refused.interrupts.length, 2);
    // The shell still lists it: not watched again.
    refused.watch.observe({ id: "t1", providerInstanceId: "codex-bots", activeRunId: RUN });
    assert.deepEqual(refused.watch.status(), { watching: 0, stopped: 0 });
  });
});

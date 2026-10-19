// "Catch up on start" in the limits worker (v0.5 I3): a daily routine with the switch on, whose slot
// T3 skipped while the computer was off, runs once at the worker's start, counted as automatic work.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, beforeEach, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { writeClock } from "../src/limits/clock.mjs";
import { loadLimitsKit } from "../src/limits/kit.mjs";
import { CATCH_UP_WINDOW_MS, catchUpBlockedByFolder, createLimitsService, devCatchUpAfterMs } from "../src/limits/service.mjs";
import { readLimitsLedger, writeLimitsLedger } from "../src/limits/store.mjs";
import { resolveLayout } from "../src/paths.mjs";

const LA = "America/Los_Angeles";

function tempState() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-catchup-")));
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "state") } });
  fs.mkdirSync(layout.root, { recursive: true });
  return { paths: controlPaths(layout, { home: root }), cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

function clock(iso) {
  let nowMs = Date.parse(iso);
  return { now: () => nowMs, set: (value) => (nowMs = Date.parse(value)), iso: () => new Date(nowMs).toISOString() };
}

// Every day at 7:30 AM in Los Angeles (14:30Z in October).
const daily = (overrides) => ({
  title: "Morning brief",
  enabled: true,
  schedule: { type: "daily", timeOfDay: "07:30", weekdays: null },
  projectId: "project-a",
  threadId: "thread-a",
  model: { instanceId: "fake", model: "default" },
  runCount: 4,
  lastRunAt: "2026-10-14T14:30:02.000Z",
  lastRunStatus: "succeeded",
  nextRunAt: "2026-10-15T14:30:00.000Z",
  createdAt: "2026-10-05T15:00:00.000Z",
  updatedAt: "2026-10-14T14:30:05.000Z",
  ...overrides,
});

/** A fake T3 with Run now (it records the call; `failFirst` makes the first call fail). */
function fakeT3(time, routines, { failFirst = false } = {}) {
  const runs = [];
  let failed = false;
  const session = {
    listRoutines: async () => routines.map((row) => ({ ...row })),
    routineRuns: async () => [],
    setEnabled: async (id, enabled) => {
      const row = routines.find((candidate) => candidate.id === id);
      row.enabled = enabled;
      row.updatedAt = time.iso();
      return { ...row };
    },
    runNow: async (id) => {
      runs.push(id);
      if (failFirst && !failed) {
        failed = true;
        throw new Error("the server went away");
      }
      const row = routines.find((candidate) => candidate.id === id);
      row.lastRunAt = time.iso();
      row.runCount += 1;
      return { ...row };
    },
  };
  return { runs, routines, connect: async (body) => body(session) };
}

const entry = (catchUp) => ({ botId: "ada", timeZone: LA, when: { kind: "daily", time: "07:30", weekdays: null }, source: null, baseRunCount: 0, wrote: { timeOfDay: "07:30", weekdays: null }, state: null, catchUp, savedAt: "2026-10-05T15:00:00.000Z" });

describe("Catch up on start", () => {
  let state;
  let time;
  const bots = [{ botId: "ada", projectId: "project-a", homeThreadId: "thread-a" }];
  const make = (t3, extra = {}) => createLimitsService({ paths: state.paths, connect: t3.connect, listBots: () => bots, now: time.now, timeZone: LA, ...extra });

  /** Wednesday 9:00 AM: the launcher runs and sees both routines armed; then the computer is off over Thursday's 7:30. */
  async function seenBeforeTheGap(rows) {
    time = clock("2026-10-14T16:00:00Z");
    const before = fakeT3(time, rows.map((row) => ({ ...row })));
    await make(before).cycle();
    // Thursday 9:00 AM: T3 started again and skipped the 7:30 slot (its next run is Friday's).
    time.set("2026-10-15T16:00:00Z");
    return rows.map((row) => ({ ...row, nextRunAt: "2026-10-16T14:30:00.000Z" }));
  }

  beforeEach(() => {
    state?.cleanup();
    state = tempState();
    writeClock(state.paths, { version: 1, timeZone: LA, routines: { on: entry(true), off: entry(false) } });
  });
  after(() => state?.cleanup());

  it("runs a missed routine once when its switch is on, never one whose switch is off, and counts it as automatic work", async () => {
    const rows = await seenBeforeTheGap([daily({ id: "on" }), daily({ id: "off", title: "Evening wrap" })]);
    const t3 = fakeT3(time, rows);
    const service = make(t3);
    await service.cycle();
    assert.deepEqual(t3.runs, ["on"]);
    const kit = await loadLimitsKit();
    const ada = readLimitsLedger(state.paths, kit).bots.ada;
    assert.deepEqual(kit.dayCounts(ada, { nowMs: time.now(), timeZone: LA }), { day: "2026-10-15", automaticRuns: 1, manualRuns: 0, weightedTokens: 0, runsWithoutTokens: 1 });
    const status = await service.botStatus("ada");
    assert.deepEqual(status.caughtUp, { on: "2026-10-15T16:00:00.000Z" });
    // Later looks of the same start don't run it again.
    time.set("2026-10-15T16:00:30Z");
    await service.cycle();
    assert.deepEqual(t3.runs, ["on"]);
  });

  it("at most once per routine per start, even when the call failed", async () => {
    const rows = await seenBeforeTheGap([daily({ id: "on" })]);
    const t3 = fakeT3(time, rows, { failFirst: true });
    const service = make(t3);
    await service.cycle();
    time.set("2026-10-15T16:00:30Z");
    await service.cycle();
    assert.deepEqual(t3.runs, ["on"]);
  });

  it("reads each row again right before its Run now: a routine paused during the look isn't run", async () => {
    const rows = await seenBeforeTheGap([daily({ id: "on" })]);
    const t3 = fakeT3(time, rows);
    // The owner pauses it after the look's list (the second list is the fresh read).
    let lists = 0;
    const connect = (body) =>
      t3.connect((session) =>
        body({
          ...session,
          listRoutines: async () => {
            lists += 1;
            if (lists === 2) rows[0].enabled = false;
            return session.listRoutines();
          },
        }),
      );
    await make({ ...t3, connect }).cycle();
    assert.deepEqual(t3.runs, []);
  });

  it("saves the catch-up in the ledger at once: a look that fails after it still counted it", async () => {
    const rows = await seenBeforeTheGap([daily({ id: "on" })]);
    const t3 = fakeT3(time, rows);
    await make(t3, { handoffRuns: async () => { throw new Error("the look fails after the catch-up"); } }).cycle();
    assert.deepEqual(t3.runs, ["on"]);
    const kit = await loadLimitsKit();
    const ada = readLimitsLedger(state.paths, kit).bots.ada;
    assert.equal(kit.dayCounts(ada, { nowMs: time.now(), timeZone: LA }).automaticRuns, 1);
  });

  it("only in the minutes after the start", async () => {
    const rows = await seenBeforeTheGap([daily({ id: "on" })]);
    const t3 = fakeT3(time, rows);
    const service = make(t3);
    time.set(new Date(time.now() + CATCH_UP_WINDOW_MS + 60_000).toISOString());
    await service.cycle();
    assert.deepEqual(t3.runs, []);
  });

  it("never at or over the cap; the catch-up that reaches the cap is counted and the same look pauses", async () => {
    const rows = await seenBeforeTheGap([daily({ id: "on" })]);
    const t3 = fakeT3(time, rows);
    const service = make(t3);
    await service.putBot("ada", { runsPerDay: 1 });
    await service.cycle();
    assert.deepEqual(t3.runs, ["on"]);
    const status = await service.botStatus("ada");
    assert.equal(status.today.automaticRuns, 1);
    assert.equal(status.pause?.metric, "runs", "the cap paused the Bot's routines in the same look");
    assert.equal(rows[0].enabled, false);

    // A Bot already at its cap catches nothing up.
    state.cleanup();
    state = tempState();
    writeClock(state.paths, { version: 1, timeZone: LA, routines: { on: entry(true) } });
    const again = await seenBeforeTheGap([daily({ id: "on" })]);
    // Today's one automatic run already happened (another routine fired at 8:00).
    const kit = await loadLimitsKit();
    const ledger = readLimitsLedger(state.paths, kit);
    const fired = { key: "other:1", routineId: "other", runId: null, at: "2026-10-15T15:00:00.000Z", trigger: "scheduled", weighted: null, settled: true };
    writeLimitsLedger(state.paths, { version: 1, bots: { ada: { ...ledger.bots.ada, runs: [...ledger.bots.ada.runs, fired] } } });
    const full = fakeT3(time, again);
    const capped = make(full);
    await capped.putBot("ada", { runsPerDay: 1 });
    await capped.cycle();
    assert.deepEqual(full.runs, []);
  });

  it("not for a routine on a model this host lacks, nor a Codex Bot whose folder holds Codex's own files", async () => {
    const rows = await seenBeforeTheGap([daily({ id: "on", model: { instanceId: "claude-bots", model: "claude-made-up-9" } })]);
    const t3 = fakeT3(time, rows);
    await make(t3, { readModels: () => ({ restricted: true, available: ["claude-sonnet-5-5"] }) }).cycle();
    assert.deepEqual(t3.runs, []);

    const codexRows = rows.map((row) => ({ ...row, model: { instanceId: "codex-bots", model: "gpt-6" }, enabled: true }));
    const codex = fakeT3(time, codexRows);
    const logged = [];
    await make(codex, { catchUpBlocked: () => "its folder holds .codex", log: (line) => logged.push(line) }).cycle();
    assert.deepEqual(codex.runs, []);
    assert.ok(logged.some((line) => line.includes("not catching up on: its folder holds .codex")), logged.join("\n"));
  });

  it("checks a Codex Bot's folder by lstat (and leaves other Bots alone)", () => {
    fs.mkdirSync(path.join(state.paths.projectsDir, "ada", ".codex"), { recursive: true });
    assert.match(catchUpBlockedByFolder(state.paths, { botId: "ada" }, { model: { instanceId: "codex-bots" } }), /\.codex/);
    assert.equal(catchUpBlockedByFolder(state.paths, { botId: "ada" }, { model: { instanceId: "claude-bots" } }), null);
  });

  it("takes QA's shorter threshold on a dev launcher only", async () => {
    assert.equal(devCatchUpAfterMs({ dev: true, env: { OPEN_BOTS_DEV_CATCH_UP_AFTER_MS: "120000" } }), 120_000);
    assert.equal(devCatchUpAfterMs({ dev: false, env: { OPEN_BOTS_DEV_CATCH_UP_AFTER_MS: "120000" } }), null);
    for (const raw of ["", "5", "1e5", "-60000", String(13 * 3_600_000)]) assert.equal(devCatchUpAfterMs({ dev: true, env: { OPEN_BOTS_DEV_CATCH_UP_AFTER_MS: raw } }), null, raw);
    // Run by hand at 3:00 AM, before the skipped 7:30: 6 hours behind, so no catch-up, unless QA shortens it.
    const rows = await seenBeforeTheGap([daily({ id: "on", lastRunAt: "2026-10-15T10:00:00.000Z" })]);
    const plain = fakeT3(time, rows.map((row) => ({ ...row })));
    await make(plain).cycle();
    assert.deepEqual(plain.runs, []);
    const short = fakeT3(time, rows.map((row) => ({ ...row })));
    await make(short, { catchUpAfterMs: 120_000 }).cycle();
    assert.deepEqual(short.runs, ["on"]);
  });
});

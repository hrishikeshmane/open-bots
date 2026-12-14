// An occurrence no time on this computer's clock can name (qa-4 t-03): a routine kept on Berlin
// time on a New York computer, whose 07:30 on Nov 1 2026 is 01:30 EST, the SECOND 01:30. T3 fires
// a wall time's first reading only, so the server is given the day after and the limits worker
// runs that one itself with T3's Run now, once, at its instant, counted as automatic work.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, beforeEach, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { applyClock, readClock, writeClock } from "../src/limits/clock.mjs";
import { loadLimitsKit } from "../src/limits/kit.mjs";
import { createLimitsService, nextLookDelay } from "../src/limits/service.mjs";
import { readLimitsLedger } from "../src/limits/store.mjs";
import { resolveLayout } from "../src/paths.mjs";

const NY = "America/New_York";

function tempState() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-clockrun-")));
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "state") } });
  fs.mkdirSync(layout.root, { recursive: true });
  return { paths: controlPaths(layout, { home: root }), cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

function clock(iso) {
  let nowMs = Date.parse(iso);
  return { now: () => nowMs, set: (value) => (nowMs = Date.parse(value)), iso: () => new Date(nowMs).toISOString() };
}

// Saturday Oct 31 after its 06:30Z run (07:30 Berlin, 02:30 EDT): the row is New York's 02:30, which
// on Nov 1 would fire at 02:30 EST (07:30Z, 08:30 Berlin: an hour late) and is re-timed meanwhile.
const row = (overrides = {}) => ({
  id: "brief",
  title: "Morning brief",
  enabled: true,
  schedule: { type: "daily", timeOfDay: "02:30", weekdays: null },
  projectId: "project-a",
  threadId: "thread-a",
  model: { instanceId: "fake", model: "default" },
  runCount: 9,
  lastRunAt: "2026-10-31T06:30:01.000Z",
  lastRunStatus: "succeeded",
  nextRunAt: "2026-11-01T07:30:00.000Z",
  createdAt: "2026-10-05T15:00:00.000Z",
  updatedAt: "2026-10-31T06:30:05.000Z",
  ...overrides,
});
const entry = { botId: "ada", timeZone: "Europe/Berlin", when: { kind: "daily", time: "07:30", weekdays: null }, source: null, baseRunCount: 0, wrote: { timeOfDay: "02:30", weekdays: null }, state: null, catchUp: false, savedAt: "2026-10-05T15:00:00.000Z" };

/** A fake T3: rows, setSchedule, Run now (each call recorded). */
function fakeT3(time, routines) {
  const calls = [];
  const session = {
    listRoutines: async () => routines.map((routine) => ({ ...routine })),
    routineRuns: async () => [],
    setEnabled: async (id, enabled) => {
      calls.push(["setEnabled", id, enabled]);
      const found = routines.find((candidate) => candidate.id === id);
      found.enabled = enabled;
      return { ...found };
    },
    setSchedule: async (routine, schedule) => {
      calls.push(["setSchedule", routine.id, schedule]);
      const found = routines.find((candidate) => candidate.id === routine.id);
      found.schedule = { ...schedule, weekdays: schedule.weekdays ?? null };
      found.updatedAt = time.iso();
      return { ...found };
    },
    runNow: async (id) => {
      calls.push(["runNow", id]);
      const found = routines.find((candidate) => candidate.id === id);
      found.lastRunAt = time.iso();
      found.runCount += 1;
      return { ...found };
    },
  };
  return { calls, routines, session, connect: async (body) => body(session) };
}

describe("the routine clock runs an occurrence no server time can name", () => {
  let state;
  beforeEach(() => {
    state?.cleanup();
    state = tempState();
    writeClock(state.paths, { version: 1, timeZone: "Europe/Berlin", routines: { brief: entry } });
  });
  after(() => state?.cleanup());

  it("skips the row past that day, runs it once at its instant, and says when to wake", async () => {
    const time = clock("2026-10-31T07:00:00Z");
    const t3 = fakeT3(time, [row()]);
    const wakes = [];
    const runs = [];
    const look = async (iso, extra = {}) => {
      time.set(iso);
      return applyClock({ paths: state.paths, t3: t3.session, routines: await t3.session.listRoutines(), serverZone: NY, nowMs: time.now(), onWake: (at) => wakes.push(at), onRun: (run) => runs.push(run), ran: new Set(), ...extra });
    };
    // The day before: the row goes to Monday's 01:30 only (T3 fires nothing on Sunday), and the worker will wake at the instant.
    assert.equal(await look("2026-10-31T07:00:00Z"), 1);
    assert.deepEqual(t3.calls, [["setSchedule", "brief", { type: "daily", timeOfDay: "01:30", weekdays: [1] }]]);
    assert.deepEqual(wakes, [Date.parse("2026-11-01T06:30:00Z")]);
    // Just before it: nothing to run.
    await look("2026-11-01T05:59:00Z");
    assert.equal(t3.calls.filter(([call]) => call === "runNow").length, 0);
    // At the instant: run, once.
    await look("2026-11-01T06:30:00Z");
    assert.equal(t3.calls.filter(([call]) => call === "runNow").length, 1);
    assert.deepEqual(runs, [{ id: "brief", botId: "ada", at: "2026-11-01T06:30:00.000Z" }]);
    assert.deepEqual((await readClock(state.paths)).routines.brief.wrote, { timeOfDay: "01:30", weekdays: null });
    // Every look after: never again (the row says it ran), and T3's own next run is Monday 07:30 Berlin.
    await look("2026-11-01T06:30:30Z");
    await look("2026-11-01T06:35:00Z");
    assert.equal(t3.calls.filter(([call]) => call === "runNow").length, 1);
    assert.equal(wakes.at(-1), null);
  });

  it("never runs it twice from one process, even when Run now failed, nor when the row changed since the look", async () => {
    const time = clock("2026-11-01T06:30:00Z");
    const t3 = fakeT3(time, [row({ schedule: { type: "daily", timeOfDay: "01:30", weekdays: [1] } })]);
    writeClock(state.paths, { version: 1, timeZone: "Europe/Berlin", routines: { brief: { ...entry, wrote: { timeOfDay: "01:30", weekdays: [1] } } } });
    let failing = true;
    const runNow = t3.session.runNow;
    t3.session.runNow = async (id) => {
      t3.calls.push(["runNow", id]);
      if (failing) throw new Error("the server went away");
      return runNow(id);
    };
    const ran = new Set();
    const logs = [];
    const look = async () => applyClock({ paths: state.paths, t3: t3.session, routines: await t3.session.listRoutines(), serverZone: NY, nowMs: time.now(), ran, log: (line) => logs.push(line) });
    await look();
    failing = false;
    time.set("2026-11-01T06:30:30Z");
    await look();
    assert.equal(t3.calls.filter(([call]) => call === "runNow").length, 1);
    assert.ok(logs.some((line) => /could not apply run/.test(line)), logs.join("\n"));
    // A pause between the look's list and the fresh read: not run.
    const paused = fakeT3(time, [row({ schedule: { type: "daily", timeOfDay: "01:30", weekdays: null } })]);
    writeClock(state.paths, { version: 1, timeZone: "Europe/Berlin", routines: { brief: { ...entry, wrote: { timeOfDay: "01:30", weekdays: null } } } });
    const listed = await paused.session.listRoutines();
    paused.routines[0].enabled = false;
    await applyClock({ paths: state.paths, t3: paused.session, routines: listed, serverZone: NY, nowMs: time.now(), ran: new Set(), log: (line) => logs.push(line) });
    assert.equal(paused.calls.filter(([call]) => call === "runNow").length, 0);
    assert.ok(logs.some((line) => /not running brief .* it changed since this look/.test(line)), logs.join("\n"));
  });

  it("never runs one the server is running right now", async () => {
    const time = clock("2026-11-01T06:30:00Z");
    const t3 = fakeT3(time, [row({ id: "busy", schedule: { type: "daily", timeOfDay: "01:30", weekdays: null } })]);
    writeClock(state.paths, { version: 1, timeZone: "Europe/Berlin", routines: { busy: { ...entry, wrote: { timeOfDay: "01:30", weekdays: null } } } });
    const listed = await t3.session.listRoutines();
    t3.routines[0].lastRunStatus = "running";
    await applyClock({ paths: state.paths, t3: t3.session, routines: listed, serverZone: NY, nowMs: time.now(), ran: new Set() });
    assert.equal(t3.calls.filter(([call]) => call === "runNow").length, 0);
  });

  it("asks the service's checks first: a blocked run is not made, and says why", async () => {
    const time = clock("2026-11-01T06:30:00Z");
    const t3 = fakeT3(time, [row({ schedule: { type: "daily", timeOfDay: "01:30", weekdays: null } })]);
    writeClock(state.paths, { version: 1, timeZone: "Europe/Berlin", routines: { brief: { ...entry, wrote: { timeOfDay: "01:30", weekdays: null } } } });
    const logs = [];
    await applyClock({ paths: state.paths, t3: t3.session, routines: await t3.session.listRoutines(), serverZone: NY, nowMs: time.now(), ran: new Set(), mayRun: () => "its model can't run on this computer", log: (line) => logs.push(line) });
    assert.equal(t3.calls.filter(([call]) => call === "runNow").length, 0);
    assert.ok(logs.some((line) => /not running brief for 2026-11-01T06:30:00.000Z: its model can't run/.test(line)), logs.join("\n"));
  });

  it("the limits worker runs it once and counts it as automatic work", async () => {
    const time = clock("2026-10-31T07:00:00Z");
    const t3 = fakeT3(time, [row()]);
    const bots = [{ botId: "ada", projectId: "project-a", homeThreadId: "thread-a" }];
    const service = createLimitsService({ paths: state.paths, connect: t3.connect, listBots: () => bots, now: time.now, timeZone: NY });
    await service.cycle();
    time.set("2026-11-01T06:30:00Z");
    await service.cycle();
    time.set("2026-11-01T06:30:30Z");
    await service.cycle();
    assert.equal(t3.calls.filter(([call]) => call === "runNow").length, 1);
    const kit = await loadLimitsKit();
    const ada = readLimitsLedger(state.paths, kit).bots.ada;
    assert.equal(kit.dayCounts(ada, { nowMs: time.now(), timeZone: NY }).automaticRuns, 1);
    assert.deepEqual(ada.runs.filter((run) => run.trigger === "clock").map((run) => run.at), ["2026-11-01T06:30:00.000Z"]);
  });

  it("the limits worker never runs it on a model this host lacks, or for a Codex Bot whose folder holds what Codex would load", async () => {
    const bots = [{ botId: "ada", projectId: "project-a", homeThreadId: "thread-a" }];
    // Each case its own routine (the worker's at-most-once mark is per routine and instant).
    const cases = [
      ["folder", {}, { catchUpBlocked: () => "its folder holds AGENTS.md" }, /its folder holds AGENTS\.md/],
      ["model", { model: { instanceId: "claude-bots", model: "gone-model" } }, { readModels: () => ({ restricted: true, available: ["opus"] }) }, /its model can't run on this computer/],
    ];
    for (const [id, rowPatch, options, reason] of cases) {
      writeClock(state.paths, { version: 1, timeZone: "Europe/Berlin", routines: { [id]: { ...entry, wrote: { timeOfDay: "01:30", weekdays: [1] } } } });
      const time = clock("2026-11-01T06:30:00Z");
      const t3 = fakeT3(time, [row({ id, schedule: { type: "daily", timeOfDay: "01:30", weekdays: [1] }, ...rowPatch })]);
      const logs = [];
      await createLimitsService({ paths: state.paths, connect: t3.connect, listBots: () => bots, now: time.now, timeZone: NY, log: (line) => logs.push(line), ...options }).cycle();
      assert.equal(t3.calls.filter(([call]) => call === "runNow").length, 0, id);
      assert.ok(logs.some((line) => reason.test(line)), logs.join("\n"));
    }
  });

  it("looks again at the instant rather than up to a look late, never in a busy loop", () => {
    assert.equal(nextLookDelay(30_000, null, 0), 30_000);
    assert.equal(nextLookDelay(30_000, 10_000, 0), 10_250);
    assert.equal(nextLookDelay(30_000, 90_000, 0), 30_000);
    assert.equal(nextLookDelay(30_000, -5_000, 0), 1_000);
  });
});

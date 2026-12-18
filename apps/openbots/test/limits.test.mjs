import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";

import { onChanged } from "../src/control/changed.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { touches } from "../src/control/launcherEvents.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { onLimitEvent } from "../src/limits/events.mjs";
import { createLimitsService } from "../src/limits/service.mjs";
import { readLimitsLedger, takeWorkerLock } from "../src/limits/store.mjs";
import { cachedSession } from "../src/limits/t3.mjs";
import { loadLimitsKit } from "../src/limits/kit.mjs";
import { resolveLayout } from "../src/paths.mjs";

const LA = "America/Los_Angeles";

function tempState() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-limits-")));
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "state") } });
  fs.mkdirSync(layout.root, { recursive: true });
  return { paths: controlPaths(layout, { home: root }), cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

/** A clock the test moves. */
function clock(iso) {
  let nowMs = Date.parse(iso);
  return { now: () => nowMs, set: (value) => (nowMs = Date.parse(value)), iso: () => new Date(nowMs).toISOString() };
}

const routine = (overrides) => ({
  title: "Morning scan",
  enabled: true,
  schedule: { type: "interval", everyMs: 1_800_000 },
  runCount: 0,
  lastRunAt: null,
  nextRunAt: "2026-10-14T16:30:00.000Z",
  updatedAt: "2026-10-14T08:00:00.000Z",
  threadId: "thread-a",
  ...overrides,
});

/** A fake T3: routine rows, routine runs per thread, and setEnabled like ScheduledTaskService's. */
function fakeT3(time, routines, runsByThread = new Map()) {
  const calls = [];
  const session = {
    listRoutines: async () => routines.map((row) => ({ ...row })),
    routineRuns: async (threadId) => runsByThread.get(threadId) ?? [],
    setEnabled: async (id, enabled) => {
      const row = routines.find((candidate) => candidate.id === id);
      if (!row) throw new Error("Schedule task not found.");
      calls.push([id, enabled]);
      if (row.enabled !== enabled) {
        row.enabled = enabled;
        row.updatedAt = time.iso();
        row.nextRunAt = enabled ? new Date(time.now() + 1_800_000).toISOString() : null;
      }
      return { ...row };
    },
  };
  return { calls, routines, runsByThread, connect: async (body) => body(session) };
}

const fire = (routineId, firedAt, overrides = {}) => ({ runId: `run-${routineId}-${firedAt}`, routineId, trigger: "scheduled", firedAt, status: "completed", settled: true, turns: [], ...overrides });

describe("the limits worker", () => {
  let state;
  let time;
  let t3;
  let service;
  let events;
  const bots = [
    { botId: "ada", projectId: "project-a", homeThreadId: "thread-a" },
    { botId: "bea", projectId: "project-b", homeThreadId: "thread-b" },
  ];

  beforeEach(async () => {
    state?.cleanup();
    state = tempState();
    time = clock("2026-10-14T16:00:00Z");
    t3 = fakeT3(time, [
      routine({ id: "a1", projectId: "project-a", runCount: 3, lastRunAt: "2026-10-14T15:30:00.000Z" }),
      routine({ id: "a2", projectId: "project-a", title: "Inbox sweep", runCount: 0 }),
      routine({ id: "a3", projectId: "project-a", title: "Recap", enabled: false }),
      routine({ id: "b1", projectId: "project-b", threadId: "thread-b", runCount: 1, lastRunAt: "2026-10-14T15:30:00.000Z" }),
    ], new Map([
      ["thread-a", [fire("a1", "2026-10-14T14:30:00.000Z"), fire("a1", "2026-10-14T15:00:00.000Z"), fire("a1", "2026-10-14T15:30:00.000Z"), fire("a1", "2026-10-14T15:45:00.000Z", { trigger: "manual" })]],
      ["thread-b", [fire("b1", "2026-10-14T15:30:00.000Z")]],
    ]));
    events = [];
    service = createLimitsService({ paths: state.paths, connect: t3.connect, listBots: () => bots, now: time.now, timeZone: LA });
    service.subscribe((event) => events.push(event));
    // Ada's cap is 3 automatic runs a day; Bea keeps the default 48.
    await service.putBot("ada", { runsPerDay: 3 });
  });
  after(() => state?.cleanup());

  it("pauses the Bot's enabled routines at the cap, and no other Bot's", async () => {
    const shared = [];
    const marks = [];
    const off = onLimitEvent((event) => shared.push(event));
    const offMarks = onChanged((segments) => marks.push(segments));
    await service.cycle();
    off();
    offMarks();
    assert.ok(marks.some((segments) => touches(segments, "/v1/bots/ada/limits")), "a cycle marks every Bot's limits for the stream");
    assert.deepEqual(shared.map((event) => [event.botId, event.type, event.count, event.cap]), [["ada", "paused", 3, 3]], "other launcher modules (pushes) get it too");
    assert.deepEqual(t3.calls, [["a1", false], ["a2", false]]);
    assert.equal(service.status().state, "running");
    const ada = await service.botStatus("ada");
    assert.equal(ada.today.automaticRuns, 3);
    assert.equal(ada.today.manualRuns, 1, "your own Run now is counted apart and never capped");
    assert.deepEqual(ada.pause.routines.map((paused) => paused.id), ["a1", "a2"]);
    assert.equal(ada.pause.count, 3);
    assert.equal(ada.resetsAt, "2026-10-15T07:00:00.000Z");
    assert.equal((await service.botStatus("bea")).pause, null);
    assert.deepEqual(events.map((event) => [event.botId, event.type, event.text]), [["ada", "paused", "Paused automatic work: 3 runs today (Morning scan, Inbox sweep)"]]);
    // A second look changes nothing.
    await service.cycle();
    assert.equal(t3.calls.length, 2);
    assert.equal(events.length, 1);
  });

  it("answers many Bots' status from one Bot list, each equal to botStatus", async () => {
    let listed = 0;
    const counted = createLimitsService({ paths: state.paths, connect: t3.connect, listBots: () => ((listed += 1), bots), now: time.now, timeZone: LA });
    await counted.cycle();
    const expected = { ada: await counted.botStatus("ada"), bea: await counted.botStatus("bea"), cyd: await counted.botStatus("cyd") };
    listed = 0;
    const read = await counted.botStatusReader();
    assert.deepEqual({ ada: read("ada"), bea: read("bea"), cyd: read("cyd") }, expected, "the same answer as asking each Bot, an unknown one too");
    assert.equal(expected.ada.pause.count, 3, "a paused Bot reads as paused");
    assert.equal(listed, 1, "the Bot list is read once for every Bot, not once per Bot");
  });

  it("counts a routine the Bot made itself (T3 schedule_task) and pauses it at the cap like the owner's", async () => {
    const made = routine({ id: "a9", projectId: "project-a", title: "Bot's own check", createdBy: "agent", creationSource: "mcp", runCount: 2, lastRunAt: "2026-10-14T15:40:00.000Z" });
    const mixed = fakeT3(time, [made, routine({ id: "a2", projectId: "project-a", title: "Inbox sweep" })], new Map([["thread-a", [fire("a9", "2026-10-14T15:10:00.000Z"), fire("a9", "2026-10-14T15:40:00.000Z"), fire("a2", "2026-10-14T15:20:00.000Z")]]]));
    const worker = createLimitsService({ paths: state.paths, connect: mixed.connect, listBots: () => bots, now: time.now, timeZone: LA });
    await worker.putBot("ada", { runsPerDay: 3 });
    await worker.cycle();
    const ada = await worker.botStatus("ada");
    assert.equal(ada.today.automaticRuns, 3, "both of the Bot's own runs count");
    assert.deepEqual(mixed.calls, [["a9", false], ["a2", false]]);
    assert.deepEqual(ada.pause.routines.map((paused) => paused.id).sort(), ["a2", "a9"]);
  });

  it("serves each routine's cost (last settled run, 7-day average) and the week's totals from eight days of runs", async () => {
    const tokens = (uncachedInput) => [{ tokens: { uncachedInput, cachedInput: 0, cacheCreation: 0, output: 0, reasoning: 0 } }];
    const costT3 = fakeT3(time, [routine({ id: "b1", projectId: "project-b", threadId: "thread-b", runCount: 5, lastRunAt: "2026-10-14T15:30:00.000Z" })], new Map([
      [
        "thread-b",
        [
          fire("b1", "2026-10-05T17:00:00.000Z", { turns: tokens(9_000) }),
          fire("b1", "2026-10-07T17:00:00.000Z", { turns: tokens(7_000) }),
          fire("b1", "2026-10-09T17:00:00.000Z", { turns: tokens(5_000) }),
          fire("b1", "2026-10-13T17:00:00.000Z", { turns: tokens(2_000) }),
          fire("b1", "2026-10-14T15:00:00.000Z", { turns: tokens(4_000) }),
          fire("b1", "2026-10-14T15:30:00.000Z", { trigger: "manual", settled: false, status: "running", turns: tokens(1_000) }),
        ],
      ],
    ]));
    const costs = createLimitsService({ paths: state.paths, connect: costT3.connect, listBots: () => bots, now: time.now, timeZone: LA });
    await costs.cycle();
    const bea = await costs.botStatus("bea");
    const kept = readLimitsLedger(state.paths, await loadLimitsKit()).bots.bea.runs.map((run) => run.at);
    assert.ok(!kept.includes("2026-10-05T17:00:00.000Z"), "older than eight days: not kept");
    assert.ok(kept.includes("2026-10-07T17:00:00.000Z"), "eight days back: kept (the cap needed only three)");
    // The running Run now is a run of the week, never part of the average; the last cost is the newest settled run's.
    assert.deepEqual(bea.routineCosts.b1, { lastRunAt: "2026-10-14T15:30:00.000Z", last: 4_000, average: 3_667, runs: 4, measured: 3 });
    assert.deepEqual(bea.week, { from: "2026-10-08", to: "2026-10-14", timeZone: LA, runs: 4, weightedTokens: 11_000, runsWithoutTokens: 1 });
  });

  it("counts a fresh-chat routine's runs in the Bot's other threads (side chats), and pauses it at the cap", async () => {
    // Bea's routine runs in a new chat each time (no thread): its runs are in threads of its project.
    const freshT3 = fakeT3(time, [routine({ id: "b2", projectId: "project-b", threadId: null, runCount: 3, lastRunAt: "2026-10-14T15:30:00.000Z" })], new Map([
      ["thread-b", []],
      ["thread-b-run-1", [fire("b2", "2026-10-14T14:30:00.000Z")]],
      ["thread-b-run-2", [fire("b2", "2026-10-14T15:00:00.000Z")]],
      ["thread-b-run-3", [fire("b2", "2026-10-14T15:30:00.000Z")]],
    ]));
    const asked = [];
    const connect = (body) =>
      freshT3.connect((session) =>
        body({
          ...session,
          projectThreadIds: async (projectId) => {
            asked.push(projectId);
            return projectId === "project-b" ? ["thread-b", "thread-b-run-1", "thread-b-run-2", "thread-b-run-3"] : [];
          },
        }),
      );
    const fresh = createLimitsService({ paths: state.paths, connect, listBots: () => bots, now: time.now, timeZone: LA });
    await fresh.putBot("bea", { runsPerDay: 3 });
    await fresh.cycle();
    assert.deepEqual(asked, ["project-b"], "only the Bot with a fresh-chat routine lists its threads");
    assert.equal((await fresh.botStatus("bea")).today.automaticRuns, 3);
    assert.deepEqual(freshT3.calls, [["b2", false]], "the cap holds across fresh chats");
  });

  it("counts a fresh-chat routine's runs in archived chats too, and counts the rest when the archived list fails", async () => {
    const runs = new Map([
      ["thread-b", []],
      ["thread-b-run-1", [fire("b2", "2026-10-14T14:30:00.000Z")]],
      ["thread-b-run-2", [fire("b2", "2026-10-14T15:00:00.000Z")]],
      ["thread-b-run-3", [fire("b2", "2026-10-14T15:30:00.000Z")]],
    ]);
    const run = async (fails) => {
      const local = tempState();
      try {
        const freshT3 = fakeT3(time, [routine({ id: "b2", projectId: "project-b", threadId: null, runCount: 3, lastRunAt: "2026-10-14T15:30:00.000Z" })], runs);
        const asked = [];
        // The owner archived the first two runs' chats in Chats: the server lists them apart.
        const connect = (body) =>
          freshT3.connect((session) =>
            body({
              ...session,
              projectThreadIds: async (projectId) => (projectId === "project-b" ? ["thread-b", "thread-b-run-3"] : []),
              archivedThreadIds: async (projectId) => {
                asked.push(projectId);
                if (fails) throw new Error("the archive didn't answer");
                return projectId === "project-b" ? ["thread-b-run-1", "thread-b-run-2"] : [];
              },
            }),
          );
        const logged = [];
        const fresh = createLimitsService({ paths: local.paths, connect, listBots: () => bots, now: time.now, timeZone: LA, log: (line) => logged.push(line) });
        await fresh.putBot("bea", { runsPerDay: 3 });
        await fresh.cycle();
        return { counted: (await fresh.botStatus("bea")).today.automaticRuns, paused: freshT3.calls, asked, logged };
      } finally {
        local.cleanup();
      }
    };
    const counted = await run(false);
    assert.deepEqual(counted.asked, ["project-b"], "only the Bot with a fresh-chat routine lists its archived chats");
    assert.equal(counted.counted, 3, "the runs in archived chats count");
    assert.deepEqual(counted.paused, [["b2", false]], "so the cap holds");
    const failed = await run(true);
    assert.equal(failed.counted, 1, "a failed archived list still counts the active chats' runs");
    assert.deepEqual(failed.paused, []);
    assert.ok(failed.logged.some((line) => /bea: archived chats not listed/.test(line)), failed.logged.join("\n"));
  });

  it("resumes at local midnight only what it paused and nobody touched", async () => {
    await service.cycle();
    // The owner edits Inbox sweep while it is paused (T3 bumps updatedAt).
    t3.routines.find((row) => row.id === "a2").updatedAt = "2026-10-14T20:00:00.000Z";
    time.set("2026-10-15T06:59:00Z");
    await service.cycle();
    assert.equal(t3.calls.length, 2, "still the same local day");
    time.set("2026-10-15T07:00:30Z");
    await service.cycle();
    assert.deepEqual(t3.calls.slice(2), [["a1", true]]);
    assert.equal(t3.routines.find((row) => row.id === "a2").enabled, false, "changed while paused: it stays paused");
    assert.equal(t3.routines.find((row) => row.id === "a3").enabled, false, "paused by you before the limit: never touched");
    const ada = await service.botStatus("ada");
    assert.equal(ada.pause, null);
    assert.equal(ada.today.automaticRuns, 0, "a new day counts from zero");
    assert.equal(events.at(-1).type, "resumed");
    assert.equal(events.at(-1).text, "Resumed automatic work: a new day; Inbox sweep stayed paused (changed while paused)");
  });

  it("leaves a once routine whose time passed while the limit paused it (the server can't resume it)", async () => {
    const a2 = t3.routines.find((row) => row.id === "a2");
    a2.schedule = { type: "once", runAt: "2026-10-15T03:00:00.000Z" };
    await service.cycle();
    assert.deepEqual(t3.calls, [["a1", false], ["a2", false]]);
    time.set("2026-10-15T07:00:30Z");
    await service.cycle();
    assert.deepEqual(t3.calls.slice(2), [["a1", true]]);
    assert.equal(a2.enabled, false);
  });

  it("re-pauses a routine resumed by hand once it fires again", async () => {
    await service.cycle();
    const a1 = t3.routines.find((row) => row.id === "a1");
    a1.enabled = true;
    await service.cycle();
    assert.equal(t3.calls.length, 2, "no new automatic run yet");
    time.set("2026-10-14T16:30:30Z");
    a1.runCount = 4;
    a1.lastRunAt = "2026-10-14T16:30:00.000Z";
    t3.runsByThread.get("thread-a").push(fire("a1", "2026-10-14T16:30:00.000Z"));
    await service.cycle();
    assert.deepEqual(t3.calls.at(-1), ["a1", false]);
    assert.equal((await service.botStatus("ada")).today.automaticRuns, 4);
    // R3-010: the re-pause counts today's 4 runs (its event, the pause the card reads).
    assert.equal((await service.botStatus("ada")).pause.count, 4);
    assert.deepEqual([events.at(-1).type, events.at(-1).count, events.at(-1).text], ["paused", 4, "Paused automatic work: 4 runs today (Morning scan)"]);
    await assert.rejects(service.putBot("ada", { runsPerDay: 4, resume: true }), (error) => error.status === 409 && error.message === "Raise the run cap above today's 4 first.");
  });

  it("Raise and resume brings back every routine the limit paused; Keep paused hides the card", async () => {
    await service.cycle();
    await assert.rejects(service.putBot("ada", { runsPerDay: 3, resume: true }), (error) => error.status === 409 && error.code === "still_over_cap");
    await service.putBot("ada", { acknowledge: true });
    assert.ok((await service.botStatus("ada")).pause.acknowledgedAt);
    t3.routines.find((row) => row.id === "a2").updatedAt = "2026-10-14T16:10:00.000Z";
    const raised = await service.putBot("ada", { runsPerDay: 5, resume: true });
    assert.deepEqual(t3.calls.slice(2), [["a1", true], ["a2", true]]);
    assert.equal(raised.pause, null);
    assert.equal(raised.limits.runsPerDay, 5);
    assert.deepEqual(raised.override, { runsPerDay: 5 });
    assert.equal(events.at(-1).text, "Resumed automatic work: limit raised to 5");
    await assert.rejects(service.putBot("ada", { resume: true }), (error) => error.status === 409);
  });

  it("serves the overview with the launcher's zone and the worker state", async () => {
    await service.cycle();
    const overview = await service.overview();
    assert.equal(overview.timeZone, LA);
    assert.equal(overview.day, "2026-10-14");
    assert.deepEqual(overview.defaults, { runsPerDay: 48, weightedTokensPerDay: null });
    assert.deepEqual(overview.bots.map((bot) => [bot.botId, bot.today.automaticRuns, bot.pause === null]), [["ada", 3, false], ["bea", 1, true]]);
    const ledger = readLimitsLedger(state.paths, await loadLimitsKit());
    assert.ok(ledger.bots.ada.pause);
    assert.equal(fs.statSync(path.join(state.paths.controlDir, "limits", "ledger.json")).mode & 0o777, 0o600);
  });

  it("records every routine it did pause when another vanished on the way", async () => {
    // a2 is deleted between the list and setEnabled: a1's pause must still be recorded.
    const real = t3.connect;
    t3.connect = (body) =>
      real((session) =>
        body({
          ...session,
          setEnabled: async (id, enabled) => {
            if (id === "a2") throw new Error("Schedule task not found.");
            return session.setEnabled(id, enabled);
          },
        }),
      );
    const flaky = createLimitsService({ paths: state.paths, connect: (body) => t3.connect(body), listBots: () => bots, now: time.now, timeZone: LA });
    await flaky.cycle();
    const ada = await flaky.botStatus("ada");
    assert.deepEqual(ada.pause.routines.map((paused) => paused.id), ["a1"]);
    time.set("2026-10-15T07:00:30Z");
    await flaky.cycle();
    assert.equal(t3.routines.find((row) => row.id === "a1").enabled, true, "it still resumes at midnight");
  });

  /** A service over the fake T3 whose session runs `hooks` (the owner acting mid-look). */
  const racing = (hooks) =>
    createLimitsService({
      paths: state.paths,
      connect: (body) =>
        t3.connect((session) => {
          let lists = 0;
          return body({
            ...session,
            listRoutines: async () => {
              const rows = await session.listRoutines();
              lists += 1;
              hooks.afterList?.(lists);
              return rows;
            },
            setEnabled: async (id, enabled) => {
              hooks.beforeSet?.(id, enabled);
              return session.setEnabled(id, enabled);
            },
          });
        }),
      listBots: () => bots,
      now: time.now,
      timeZone: LA,
    });
  const ownerPauses = (id) => {
    const row = t3.routines.find((candidate) => candidate.id === id);
    row.enabled = false;
    row.nextRunAt = null;
    row.updatedAt = "2026-10-14T15:59:59.000Z";
  };

  it("never takes a routine the owner paused after the cycle's list for its own", async () => {
    // The owner pauses Inbox sweep right after the worker listed it as enabled.
    const service = racing({ afterList: (count) => count === 1 && ownerPauses("a2") });
    await service.cycle();
    assert.deepEqual((await service.botStatus("ada")).pause.routines.map((paused) => paused.id), ["a1"], "the fresh read sees it off");
    assert.equal(t3.calls.some(([id]) => id === "a2"), false, "it never even called setEnabled on it");
    time.set("2026-10-15T07:00:30Z");
    await service.cycle();
    assert.equal(t3.routines.find((row) => row.id === "a1").enabled, true);
    assert.equal(t3.routines.find((row) => row.id === "a2").enabled, false, "the owner's pause stays");
  });

  it("records no pause when T3's answer shows the call changed nothing (the owner paused first)", async () => {
    // The owner pauses Inbox sweep between the worker's fresh read and its setEnabled: T3 returns
    // the row as it was, with the owner's updatedAt (older than the call).
    const service = racing({ beforeSet: (id, enabled) => id === "a2" && enabled === false && ownerPauses("a2") });
    await service.cycle();
    assert.deepEqual((await service.botStatus("ada")).pause.routines.map((paused) => paused.id), ["a1"]);
    time.set("2026-10-15T07:00:30Z");
    await service.cycle();
    assert.equal(t3.routines.find((row) => row.id === "a2").enabled, false, "the owner's pause stays");
  });

  it("re-reads before each midnight resume and leaves what changed since", async () => {
    await service.cycle();
    time.set("2026-10-15T07:00:30Z");
    // Just before the resume the owner edits Morning scan (still paused): updatedAt moves on.
    const resumer = racing({ afterList: (count) => count === 1 && (t3.routines.find((row) => row.id === "a1").updatedAt = "2026-10-15T07:00:10.000Z") });
    await resumer.cycle();
    assert.equal(t3.routines.find((row) => row.id === "a1").enabled, false, "changed since the limit paused it: kept");
    assert.equal(t3.routines.find((row) => row.id === "a2").enabled, true);
    const last = (await resumer.botStatus("ada")).events.at(-1);
    assert.deepEqual([last.type, last.routines, last.kept], ["resumed", ["Inbox sweep"], ["Morning scan"]]);
  });

  it("stops on a damaged ledger and leaves it as it is (a dropped pause would never resume)", async () => {
    const file = path.join(state.paths.controlDir, "limits", "ledger.json");
    await service.cycle();
    const good = JSON.parse(fs.readFileSync(file, "utf8"));
    // A pause record the validator would drop, then plain garbage, then a file too large to read.
    const damaged = [
      JSON.stringify({ ...good, bots: { ...good.bots, ada: { ...good.bots.ada, pause: { ...good.bots.ada.pause, day: 7 } } } }),
      "{ not json",
      " ".repeat(8 * 1024 * 1024 + 1),
    ];
    for (const contents of damaged) {
      fs.writeFileSync(file, contents, { mode: 0o600 });
      const calls = t3.calls.length;
      const marks = [];
      const offMarks = onChanged((segments) => marks.push(segments));
      await assert.rejects(service.cycle(), /ledger\.json is damaged/);
      offMarks();
      assert.ok(marks.some((segments) => touches(segments, "/v1/bots/ada/limits")), "a failed cycle marks the limits too (they say why)");
      assert.equal(fs.readFileSync(file, "utf8"), contents, "left as it is");
      assert.equal(t3.calls.length, calls, "nothing paused or resumed");
      assert.equal(service.status().state, "error");
      assert.match(service.status().error, /damaged/);
      const status = await service.botStatus("ada");
      assert.match(status.problem, /ledger\.json is damaged/);
      assert.match((await service.overview()).problem, /damaged/);
      await assert.rejects(service.putBot("ada", { acknowledge: true }), (error) => error.status === 503 && error.code === "limits_file_damaged");
    }
    fs.writeFileSync(file, JSON.stringify(good), { mode: 0o600 });
    await service.cycle();
    assert.equal(service.status().state, "running", "fixed: it counts again");
    assert.equal((await service.botStatus("ada")).problem, null);
  });

  it("stops on a damaged config too, without rewriting it", async () => {
    const file = path.join(state.paths.controlDir, "limits", "config.json");
    const contents = JSON.stringify({ version: 1, defaults: { runsPerDay: 48 }, bots: { ada: { runsPerDay: "three" } } });
    fs.writeFileSync(file, contents, { mode: 0o600 });
    await assert.rejects(service.cycle(), /config\.json is damaged/);
    await assert.rejects(service.putDefaults({ defaults: { runsPerDay: 10 } }), (error) => error.status === 503);
    assert.equal(fs.readFileSync(file, "utf8"), contents);
    assert.deepEqual(t3.calls, []);
  });

  it("touches only the Bots it was given (a QA sidecar)", async () => {
    const scoped = createLimitsService({ paths: state.paths, connect: t3.connect, listBots: () => bots, now: time.now, timeZone: LA, only: new Set(["bea"]) });
    await scoped.cycle();
    assert.deepEqual(t3.calls, []);
  });
});

describe("routines on a model this host can't run (QA-2 B3 review: they fell back to Opus)", () => {
  const OPUS_MODEL = { instanceId: "claude-bots", model: "claude-opus-4-1" };
  const HAIKU = { instanceId: "claude-bots", model: "claude-haiku-5-5" };
  const RESTRICTED = { restricted: true, available: ["claude-haiku-5-5"], source: "modelOverrides" };
  const bots = [
    { botId: "ada", projectId: "project-a", homeThreadId: "thread-a" },
    { botId: "bea", projectId: "project-b", homeThreadId: "thread-b" },
  ];
  let state;
  let time;
  let t3;
  let models;
  let events;
  let service;
  beforeEach(() => {
    state?.cleanup();
    state = tempState();
    time = clock("2026-10-14T16:00:00Z");
    t3 = fakeT3(time, [
      routine({ id: "g1", projectId: "project-a", title: "Digest", model: OPUS_MODEL }),
      routine({ id: "g2", projectId: "project-a", title: "Scan", model: HAIKU }),
      // Paused by the owner, on the same model: never touched.
      routine({ id: "g3", projectId: "project-a", title: "Old", model: OPUS_MODEL, enabled: false }),
      // Not a Bot's project, and another instance: not the guard's.
      routine({ id: "g4", projectId: "project-x", model: OPUS_MODEL }),
      routine({ id: "g5", projectId: "project-b", threadId: "thread-b", model: { instanceId: "fake", model: "default" } }),
    ]);
    models = RESTRICTED;
    events = [];
    service = createLimitsService({ paths: state.paths, connect: t3.connect, listBots: () => bots, now: time.now, timeZone: LA, readModels: () => models });
    service.subscribe((event) => events.push(event));
  });
  after(() => state?.cleanup());

  it("pauses an enabled routine whose own model isn't among the host's, says so once, and leaves the owner's and other models alone", async () => {
    const shared = [];
    const off = onLimitEvent((event) => shared.push(event));
    await service.cycle();
    off();
    assert.deepEqual(t3.calls, [["g1", false]]);
    assert.deepEqual(events, [
      { botId: "ada", key: "model:g1:claude-opus-4-1", type: "model-paused", at: "2026-10-14T16:00:00.000Z", routineId: "g1", model: "claude-opus-4-1", text: "A routine of ada is paused: claude-opus-4-1 isn't available on this computer." },
    ]);
    assert.deepEqual(shared.map((event) => [event.type, event.key]), [["model-paused", "model:g1:claude-opus-4-1"]], "pushes get it (one needs-you push per routine and model)");
    assert.ok(!JSON.stringify(events).includes("Digest"), "never the routine's title");
    // Nothing more while it stays paused.
    await service.cycle();
    assert.equal(t3.calls.length, 1);
    assert.equal(events.length, 1);
  });

  it("never resumes it: not when the host's models change, not at midnight, not on Raise and resume", async () => {
    await service.cycle();
    models = { restricted: false, available: [], source: null };
    await service.cycle();
    assert.deepEqual(t3.calls, [["g1", false]], "the owner resumes it, on a model that works");
    // The cap paused a routine that is now on a blocked model: midnight leaves it, and so does the owner's Raise and resume.
    models = RESTRICTED;
    await service.putBot("ada", { runsPerDay: 1 });
    t3.routines.find((row) => row.id === "g2").runCount = 1;
    t3.runsByThread.set("thread-a", [fire("g2", "2026-10-14T15:30:00.000Z")]);
    await service.cycle();
    assert.deepEqual(t3.calls.at(-1), ["g2", false], "the cap pauses Scan");
    t3.routines.find((row) => row.id === "g2").model = OPUS_MODEL;
    await service.putBot("ada", { runsPerDay: 5, resume: true });
    assert.equal(t3.routines.find((row) => row.id === "g2").enabled, false, "Raise and resume skips a routine on a model this host lacks");
    time.set("2026-10-15T07:00:30Z");
    await service.cycle();
    assert.equal(t3.routines.find((row) => row.id === "g2").enabled, false);
    assert.ok(!t3.calls.some(([, enabled]) => enabled === true), "no resume at all");
  });

  it("pauses it again (same key: still one push) when someone resumes it before it's switched; never a routine it can't verify it changed", async () => {
    await service.cycle();
    t3.routines.find((row) => row.id === "g1").enabled = true;
    time.set("2026-10-14T16:05:00Z");
    await service.cycle();
    assert.deepEqual(t3.calls, [["g1", false], ["g1", false]]);
    assert.deepEqual(events.map((event) => event.key), ["model:g1:claude-opus-4-1", "model:g1:claude-opus-4-1"]);
    // Switched to a model that works (the routine saved again on its Bot's): left as the owner sets it.
    const row = t3.routines.find((candidate) => candidate.id === "g1");
    row.model = HAIKU;
    row.enabled = true;
    await service.cycle();
    assert.equal(t3.calls.length, 2);
  });

  it("does nothing where the host's models are unrestricted (the Anthropic API fails a bad model at once)", async () => {
    models = { restricted: false, available: [], source: null };
    await service.cycle();
    assert.deepEqual(t3.calls, []);
    assert.deepEqual(events, []);
  });
});

describe("a deleted Bot's caps and counts (R3-015)", () => {
  let state;
  let time;
  let t3;
  let bots;
  let service;
  const OLD = "aaaaaaaaaaaa";
  const NEW = "bbbbbbbbbbbb";
  const files = () => ({
    config: JSON.parse(fs.readFileSync(path.join(state.paths.controlDir, "limits", "config.json"), "utf8")),
    ledger: JSON.parse(fs.readFileSync(path.join(state.paths.controlDir, "limits", "ledger.json"), "utf8")),
  });

  beforeEach(async () => {
    state?.cleanup();
    state = tempState();
    time = clock("2026-10-14T16:00:00Z");
    t3 = fakeT3(time, [routine({ id: "a1", projectId: "project-a", runCount: 3, lastRunAt: "2026-10-14T15:30:00.000Z" })], new Map([
      ["thread-a", [fire("a1", "2026-10-14T14:30:00.000Z"), fire("a1", "2026-10-14T15:00:00.000Z"), fire("a1", "2026-10-14T15:30:00.000Z")]],
    ]));
    bots = [{ botId: "ada", projectId: "project-a", homeThreadId: "thread-a", identity: OLD }];
    service = createLimitsService({ paths: state.paths, connect: t3.connect, listBots: () => bots, now: time.now, timeZone: LA });
    await service.putBot("ada", { runsPerDay: 3 });
    await service.cycle();
  });
  after(() => state?.cleanup());

  it("keys both entries by the Bot's identity", async () => {
    const { config, ledger } = files();
    assert.deepEqual(config.bots.ada, { runsPerDay: 3, identity: OLD });
    assert.equal(ledger.bots.ada.identity, OLD);
    assert.equal((await service.botStatus("ada")).pause.count, 3);
  });

  it("answers each Bot from the batch reader by its identity, as botStatus does: the old Bot's pause is its own, never a new Bot's on the slug", async () => {
    const before = await service.botStatusReader();
    assert.deepEqual(before("ada"), await service.botStatus("ada"));
    assert.equal(before("ada").pause.count, 3, "the Bot the ledger was kept for: its pause");
    bots = [{ botId: "ada", projectId: "project-a2", homeThreadId: "thread-a2", identity: NEW }];
    const after = await service.botStatusReader();
    assert.deepEqual(after("ada"), await service.botStatus("ada"));
    assert.deepEqual([after("ada").limits.runsPerDay, after("ada").override, after("ada").pause, after("ada").today.automaticRuns], [48, null, null, 0], "a new Bot on the slug: none of the old Bot's cap, pause or counts");
  });

  it("refuses caps for a slug no Bot has (404), and keeps nothing for it", async () => {
    await assert.rejects(service.putBot("ghost", { runsPerDay: 2 }), (error) => error.status === 404 && error.message === "no such Bot");
    assert.equal("ghost" in files().config.bots, false);
  });

  it("removes both entries when the Bot is deleted, so a new Bot on the slug starts on the defaults", async () => {
    assert.deepEqual(await service.removeBot("ada"), { removed: { config: true, ledger: true } });
    assert.equal("ada" in files().config.bots, false);
    assert.equal("ada" in files().ledger.bots, false);
    assert.deepEqual(await service.removeBot("ada"), { removed: { config: false, ledger: false } }, "again: nothing left, still fine");
    bots = [{ botId: "ada", projectId: "project-a2", homeThreadId: "thread-a2", identity: NEW }];
    const fresh = await service.botStatus("ada");
    assert.deepEqual([fresh.limits.runsPerDay, fresh.override, fresh.pause, fresh.today.automaticRuns], [48, null, null, 0]);
  });

  it("never lets a new Bot on the slug inherit a leftover it finds (the delete didn't reach the launcher)", async () => {
    bots = [{ botId: "ada", projectId: "project-a2", homeThreadId: "thread-a2", identity: NEW }];
    const status = await service.botStatus("ada");
    assert.deepEqual([status.limits.runsPerDay, status.override, status.pause, status.today.automaticRuns], [48, null, null, 0], "not the old Bot's cap, pause or counts");
    assert.deepEqual((await service.overview()).bots.map((bot) => [bot.botId, bot.limits.runsPerDay, bot.pause]), [["ada", 48, null]]);
    // Its own cap starts from the defaults, not the old Bot's override, and is keyed to it.
    const put = await service.putBot("ada", { weightedTokensPerDay: 1_000_000 });
    assert.deepEqual(put.override, { weightedTokensPerDay: 1_000_000, identity: NEW });
    assert.equal(put.limits.runsPerDay, 48);
    // Acknowledging the old Bot's pause is not the new Bot's to do.
    await assert.rejects(service.putBot("ada", { acknowledge: true }), (error) => error.status === 409);
    await service.cycle();
    assert.deepEqual(t3.calls, [["a1", false]], "the worker never resumes or pauses for the old Bot's pause");
  });

  it("stamps entries from before identities with the Bot on the slug, and drops those of slugs no Bot has", async () => {
    fs.writeFileSync(
      path.join(state.paths.controlDir, "limits", "config.json"),
      JSON.stringify({ version: 1, defaults: { runsPerDay: 48, weightedTokensPerDay: null }, bots: { ada: { runsPerDay: 3 }, gone: { runsPerDay: 2 } } }),
      { mode: 0o600 },
    );
    const { ledger } = files();
    const { identity: _identity, ...legacy } = ledger.bots.ada;
    fs.writeFileSync(path.join(state.paths.controlDir, "limits", "ledger.json"), JSON.stringify({ version: 1, bots: { ada: legacy } }), { mode: 0o600 });
    // Before the worker looks, the legacy entries still go with the slug (as they always did).
    assert.equal((await service.botStatus("ada")).limits.runsPerDay, 3);
    await service.cycle();
    assert.deepEqual(files().config.bots, { ada: { runsPerDay: 3, identity: OLD } });
    assert.equal(files().ledger.bots.ada.identity, OLD);
    assert.ok((await service.botStatus("ada")).pause, "the pause is still the Bot's");
  });
});

function request(port, { method = "GET", url, token, body } = {}) {
  return new Promise((resolve, reject) => {
    const headers = { host: `127.0.0.1:${port}`, authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) };
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(chunks).toString("utf8") || "null") }));
    });
    req.on("error", reject);
    if (body !== undefined) req.write(JSON.stringify(body));
    req.end();
  });
}

describe("the limits API", () => {
  let state;
  let server;
  let port;
  let token;
  before(async () => {
    state = tempState();
    token = ensureControlToken(state.paths.controlDir);
    // No T3 here: the routes serve and save the limits, and refuse resumes.
    const limits = createLimitsService({ paths: state.paths, listBots: () => [{ botId: "ada", projectId: "p", homeThreadId: "t" }], timeZone: LA });
    server = await startControlServer({ port: 0, paths: state.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, limits });
    port = server.address().port;
  });
  after(() => {
    server?.close();
    state?.cleanup();
  });

  it("GET /v1/limits and /v1/bots/:botId/limits", async () => {
    const overview = await request(port, { url: "/v1/limits", token });
    assert.equal(overview.status, 200);
    assert.equal(overview.json.timeZone, LA);
    assert.deepEqual(overview.json.worker, { state: "off", lastCycleAt: null, error: null });
    assert.deepEqual(overview.json.bots.map((bot) => bot.botId), ["ada"]);
    const bot = await request(port, { url: "/v1/bots/ada/limits", token });
    assert.equal(bot.status, 200);
    assert.deepEqual(bot.json.limits, { runsPerDay: 48, weightedTokensPerDay: null });
    assert.equal(bot.json.today.automaticRuns, 0);
    // The cost per routine rides on the same read (no run yet: none), the week on the owner's clock.
    assert.deepEqual(bot.json.routineCosts, {});
    assert.equal(bot.json.week.runs, 0);
    assert.equal(bot.json.week.timeZone, LA);
    assert.equal(overview.json.bots[0].week.timeZone, LA);
    assert.equal((await request(port, { url: "/v1/bots/Not_A_Slug/limits", token })).status, 400);
    assert.equal((await request(port, { url: "/v1/limits", token: "wrong" })).status, 401);
  });

  it("PUT saves per-Bot and global caps, and refuses bad bodies", async () => {
    const put = await request(port, { method: "PUT", url: "/v1/bots/ada/limits", token, body: { runsPerDay: 24, weightedTokensPerDay: 2_000_000 } });
    assert.equal(put.status, 200);
    assert.deepEqual(put.json.limits, { runsPerDay: 24, weightedTokensPerDay: 2_000_000 });
    const defaults = await request(port, { method: "PUT", url: "/v1/limits", token, body: { defaults: { runsPerDay: 60 } } });
    assert.equal(defaults.status, 200);
    assert.equal(defaults.json.defaults.runsPerDay, 60);
    assert.equal(defaults.json.bots.find((bot) => bot.botId === "ada").limits.runsPerDay, 24, "the Bot's own cap wins");
    const back = await request(port, { method: "PUT", url: "/v1/bots/ada/limits", token, body: { runsPerDay: null, weightedTokensPerDay: "default" } });
    assert.deepEqual(back.json.limits, { runsPerDay: 60, weightedTokensPerDay: null });
    assert.equal(back.json.override, null);
    for (const body of [{ runsPerDay: 0 }, { runsPerDay: "48" }, { cap: 3 }, { resume: "yes" }]) {
      const bad = await request(port, { method: "PUT", url: "/v1/bots/ada/limits", token, body });
      assert.equal(bad.status, 400, JSON.stringify(body));
    }
    assert.equal((await request(port, { method: "PUT", url: "/v1/limits", token, body: { runsPerDay: 5 } })).status, 400);
  });

  it("PUT refuses a Bot the launcher doesn't know (404); DELETE drops a Bot's entries (R3-015)", async () => {
    const ghost = await request(port, { method: "PUT", url: "/v1/bots/ghost/limits", token, body: { runsPerDay: 3 } });
    assert.equal(ghost.status, 404);
    assert.equal((await request(port, { url: "/v1/limits", token })).json.bots.some((bot) => bot.botId === "ghost"), false);
    await request(port, { method: "PUT", url: "/v1/bots/ada/limits", token, body: { runsPerDay: 30 } });
    const removed = await request(port, { method: "DELETE", url: "/v1/bots/ada/limits", token });
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.json.removed, { config: true, ledger: false });
    assert.equal((await request(port, { url: "/v1/bots/ada/limits", token })).json.override, null);
    assert.equal((await request(port, { method: "DELETE", url: "/v1/bots/Not_A_Slug/limits", token })).status, 400);
  });

  it("answers 409 with nothing paused and 503 for a resume without T3", async () => {
    assert.equal((await request(port, { method: "PUT", url: "/v1/bots/ada/limits", token, body: { resume: true } })).status, 409);
    // A pause in the ledger, but this launcher can't reach T3.
    const kit = await loadLimitsKit();
    const nowMs = Date.now();
    const paused = kit.recordPause(kit.EMPTY_BOT_LEDGER, { type: "pause", metric: "runs", count: 60, cap: 60, routineIds: ["r1"] }, [{ id: "r1", title: "Morning scan", updatedAt: "u" }], { nowMs, timeZone: LA });
    fs.writeFileSync(path.join(state.paths.controlDir, "limits", "ledger.json"), JSON.stringify({ version: 1, bots: { ada: paused } }), { mode: 0o600 });
    const resume = await request(port, { method: "PUT", url: "/v1/bots/ada/limits", token, body: { runsPerDay: 100, resume: true } });
    assert.equal(resume.status, 503);
    const keep = await request(port, { method: "PUT", url: "/v1/bots/ada/limits", token, body: { acknowledge: true } });
    assert.equal(keep.status, 200);
    assert.ok(keep.json.pause.acknowledgedAt);
  });
});

describe("the worker lock and the launcher's T3 session", () => {
  it("keeps a second worker off the same state", () => {
    const state = tempState();
    try {
      const release = takeWorkerLock(state.paths);
      // Another live process (our parent) holding it: refused.
      fs.writeFileSync(path.join(state.paths.controlDir, "limits", "worker.lock"), JSON.stringify({ pid: process.ppid }));
      assert.throws(() => takeWorkerLock(state.paths), /another limits worker/);
      // A dead holder is taken over.
      fs.writeFileSync(path.join(state.paths.controlDir, "limits", "worker.lock"), JSON.stringify({ pid: 2 ** 22 + 12345 }));
      takeWorkerLock(state.paths)();
      release();
    } finally {
      state.cleanup();
    }
  });

  it("mints a 24-hour session once, re-mints an hour before it ends or after a 401, and revokes each one it drops", async () => {
    let minted = 0;
    const revoked = [];
    let nowMs = Date.parse("2026-10-14T16:00:00Z");
    const session = cachedSession({
      mint: () => ({ token: `t${(minted += 1)}`, sessionId: `s${minted}`, expiresAt: new Date(nowMs + 86_400_000).toISOString() }),
      revoke: (id) => revoked.push(id),
      now: () => nowMs,
    });
    assert.equal(await session.token(), "t1");
    assert.equal(await session.token(), "t1");
    nowMs += 23.5 * 3_600_000;
    assert.equal(await session.token(), "t2");
    assert.deepEqual(revoked, ["s1"], "the one it replaced");
    session.invalidate();
    assert.equal(await session.token(), "t3");
    assert.deepEqual(revoked, ["s1", "s2"]);
    session.close();
    assert.deepEqual(revoked, ["s1", "s2", "s3"], "the launcher stopped");
  });

  it("creates the worker lock exclusively", () => {
    const state = tempState();
    try {
      takeWorkerLock(state.paths);
      const file = path.join(state.paths.controlDir, "limits", "worker.lock");
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
      assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).pid, process.pid);
      // A symlink planted at the name is never followed (O_NOFOLLOW): refused, not written through.
      fs.rmSync(file);
      fs.symlinkSync(path.join(state.paths.controlDir, "elsewhere"), file);
      assert.throws(() => takeWorkerLock(state.paths));
      assert.equal(fs.existsSync(path.join(state.paths.controlDir, "elsewhere")), false);
    } finally {
      state.cleanup();
    }
  });
});

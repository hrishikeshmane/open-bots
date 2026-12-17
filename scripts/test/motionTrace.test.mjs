// What scripts/qa/motion-trace.ts counts in an animation's window (scripts/lib/motionTrace.mjs), on
// hand-made trace events, and what the script refuses before it starts anything (no stack, no browser).
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { analyzeTrace, MARK_END, MARK_START } from "../lib/motionTrace.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PAGE = { pid: 7, tid: 1 };
const mark = (message, ts, where = PAGE) => ({ name: "TimeStamp", ph: "I", ...where, ts, args: { data: { message } } });
const frame = (state, ts, extra = {}) => ({ name: "PipelineReporter", ph: "b", ...PAGE, tid: 9, ts, args: { frame_reporter: { state, ...extra } } });
const task = (ts, ms, tid = PAGE.tid) => ({ name: "RunTask", ph: "X", pid: PAGE.pid, tid, ts, dur: ms * 1000 });

describe("motion-trace counts", () => {
  it("counts only what falls between the marks, in the marks' process and main thread", () => {
    const events = [
      frame("STATE_PRESENTED_ALL", 500),
      mark(MARK_START, 1_000),
      frame("STATE_PRESENTED_ALL", 2_000),
      frame("STATE_PRESENTED_PARTIAL", 3_000),
      frame("STATE_DROPPED", 4_000),
      frame("STATE_DROPPED", 5_000, { affects_smoothness: false }),
      frame("STATE_NO_UPDATE_DESIRED", 6_000),
      { ...frame("STATE_DROPPED", 7_000), pid: 8 },
      task(8_000, 60),
      task(9_000, 40),
      task(10_000, 120, 2),
      mark(MARK_END, 101_000),
      frame("STATE_DROPPED", 102_000),
      task(103_000, 500),
    ];
    assert.deepEqual(analyzeTrace(events, [16.7, 16.6, 33.4, 25, 25.1]), {
      windowMs: 100,
      ticks: 5,
      frames: 2,
      dropped: 1,
      late: 2,
      longestFrameMs: 33.4,
      longTasks: 1,
      longestTaskMs: 60,
    });
  });

  it("a window with no frames and no tasks is all zeros, not a failure", () => {
    assert.deepEqual(analyzeTrace([mark(MARK_START, 0), mark(MARK_END, 5_000)], []), { windowMs: 5, ticks: 0, frames: 0, dropped: 0, late: 0, longestFrameMs: 0, longTasks: 0, longestTaskMs: 0 });
  });

  it("says why when a mark is missing or out of order", () => {
    assert.match(analyzeTrace([mark(MARK_START, 0)], []), /no start or end mark/);
    assert.match(analyzeTrace([mark(MARK_END, 0)], []), /no start or end mark/);
    assert.match(analyzeTrace([mark(MARK_START, 10), mark(MARK_END, 5)], []), /before its start mark/);
  });
});

const run = (args) =>
  new Promise((resolve) => {
    const env = { ...process.env };
    for (const key of ["OPEN_BOTS_SERVER_PORT", "OPEN_BOTS_CONTROL_PORT", "OPEN_BOTS_WEB_PORT"]) delete env[key];
    execFile(process.execPath, [path.join(repo, "scripts/qa/motion-trace.ts"), ...args], { cwd: repo, env, timeout: 60_000 }, (error, stdout) => resolve({ code: error ? (error.code ?? 1) : 0, stdout }));
  });

describe("motion-trace refuses before it starts", () => {
  it("--help prints how to run it and exits 0", async () => {
    const { code, stdout } = await run(["--help"]);
    assert.equal(code, 0);
    assert.match(stdout, /--only sidebar,dialog,card,composer,tasks/);
  });

  it("an unknown scenario, shape or throttle exits 2 and names it", async () => {
    const { code, stdout } = await run(["--only", "sidebar,wobble", "--shapes", "1440,800", "--throttle", "0.5"]);
    assert.equal(code, 2);
    assert.match(stdout, /--only: no scenario "wobble"/);
    assert.match(stdout, /--shapes: no shape "800"/);
    assert.match(stdout, /--throttle: 0\.5 is not a rate of 1 or more/);
  });

  it("refuses the user's own ports and the shared stack's", async () => {
    for (const [flag, port] of [["--t3-port", "3773"], ["--control-port", "4779"], ["--web-port", "5174"]]) {
      const { code, stdout } = await run([flag, port]);
      assert.equal(code, 2, `${flag} ${port}`);
      assert.match(stdout, new RegExp(`port "${port}" is not this run's`));
    }
  });
});

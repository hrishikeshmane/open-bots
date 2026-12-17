// What scripts/qa/motion-trace.ts counts in one animation's window, from a DevTools trace and the
// page's own frame intervals. The window is the two console.timeStamp marks the page leaves in the
// trace (`TimeStamp` events in devtools.timeline); only the page's renderer (the marks' process) and
// its main thread (the marks' thread) count.
//
//   ticks     requestAnimationFrame callbacks the page ran in the window (its frame intervals)
//   frames    frames the compositor presented: PipelineReporter begin events whose state is PRESENTED_*
//   dropped   frames it dropped that affect smoothness: PipelineReporter STATE_DROPPED, unless the
//             reporter says `affects_smoothness: false`
//   late      frame intervals over LATE_MS: a frame that missed at least one 16.7 ms refresh
//   longest   the longest frame interval, ms
//   longTasks main-thread RunTask events over LONG_TASK_MS, and the longest main-thread task, ms

export const MARK_START = "motion-trace:start";
export const MARK_END = "motion-trace:end";
/** One and a half 60 Hz intervals: a gap this long missed a refresh (perf-page.mjs counts the same). */
export const LATE_MS = 25;
export const LONG_TASK_MS = 50;

const round = (ms) => Math.round(ms * 10) / 10;

/**
 * The window's numbers, or a sentence saying why there are none (a trace without both marks).
 * `events`: trace events as Tracing.dataCollected gives them; `gaps`: the page's frame intervals, ms.
 */
export function analyzeTrace(events, gaps) {
  const markOf = (name) => events.find((e) => e.name === "TimeStamp" && e.args?.data?.message === name);
  const start = markOf(MARK_START);
  const end = markOf(MARK_END);
  if (!start || !end) return "the trace has no start or end mark (console.timeStamp did not reach it)";
  if (end.ts < start.ts) return "the trace's end mark comes before its start mark";
  const inside = (e) => e.pid === start.pid && e.ts >= start.ts && e.ts <= end.ts;
  const reporters = events.filter((e) => e.name === "PipelineReporter" && e.ph === "b" && e.args?.frame_reporter && inside(e));
  const stateOf = (e) => String(e.args.frame_reporter.state);
  const tasks = events.filter((e) => e.name === "RunTask" && e.ph === "X" && e.tid === start.tid && inside(e));
  return {
    windowMs: Math.round((end.ts - start.ts) / 1000),
    ticks: gaps.length,
    frames: reporters.filter((e) => /PRESENTED/.test(stateOf(e))).length,
    dropped: reporters.filter((e) => /DROPPED/.test(stateOf(e)) && e.args.frame_reporter.affects_smoothness !== false).length,
    late: gaps.filter((gap) => gap > LATE_MS).length,
    longestFrameMs: round(Math.max(0, ...gaps)),
    longTasks: tasks.filter((e) => (e.dur ?? 0) > LONG_TASK_MS * 1000).length,
    longestTaskMs: round(Math.max(0, ...tasks.map((e) => (e.dur ?? 0) / 1000))),
  };
}

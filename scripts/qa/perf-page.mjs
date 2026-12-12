// The in-page half of scripts/qa/perf.ts: `pageProbe` runs before any page script (CDP
// Page.addScriptToEvaluateOnNewDocument) and leaves `window.__perf`. Everything it times is on the
// page's own clock (performance.now(), 0 at navigation start), read once per animation frame, so a
// mark is "the first frame in which this was true". It must stay self-contained: it is sent as text.
export function pageProbe() {
  if (window.__perf) return;
  const now = () => performance.now();
  const p = (window.__perf = {
    longTasks: [],
    paints: {},
    lcp: null,
    commits: 0,
    walk: false,
    commitLog: [],
    frames: null,
    keys: [],
    errors: 0,
  });
  window.addEventListener("error", () => (p.errors += 1));
  window.addEventListener("unhandledrejection", () => (p.errors += 1));

  // Long tasks (> 50 ms on the main thread), paints and the largest contentful paint.
  const observe = (type, fn) => {
    try {
      new PerformanceObserver((list) => list.getEntries().forEach(fn)).observe({ type, buffered: true });
    } catch {}
  };
  observe("longtask", (entry) => p.longTasks.push([entry.startTime, entry.duration]));
  observe("paint", (entry) => (p.paints[entry.name] = entry.startTime));
  observe("largest-contentful-paint", (entry) => (p.lcp = entry.startTime));

  // React commits, and (while `walk` is on) which feed rows had a component render in each commit.
  // Production React reports commits to a devtools hook when one exists before it loads.
  const COMPONENT = new Set([0, 1, 11, 14, 15]);
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,
    isDisabled: false,
    renderers: new Map(),
    checkDCE() {},
    inject(renderer) {
      const id = this.renderers.size + 1;
      this.renderers.set(id, renderer);
      return id;
    },
    onScheduleFiberRoot() {},
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    onCommitFiberRoot(_id, root) {
      p.commits += 1;
      if (!p.walk) return;
      let rendered = 0;
      const rows = new Set();
      const stack = [[root.current, null]];
      while (stack.length > 0) {
        const [fiber, inherited] = stack.pop();
        let row = inherited;
        if (fiber.tag === 5 && fiber.memoizedProps && fiber.memoizedProps["data-row-key"] !== undefined) row = fiber.memoizedProps["data-row-key"];
        const previous = fiber.alternate;
        if (COMPONENT.has(fiber.tag) && (previous === null || (fiber.flags & 1) === 1)) {
          rendered += 1;
          if (row !== null) rows.add(row);
        }
        if (previous !== null && fiber.child === previous.child) continue;
        for (let child = fiber.child; child !== null; child = child.sibling) stack.push([child, row]);
      }
      p.commitLog.push([rendered, rows.size]);
    },
  };

  /**
   * Resolves once every mark's expression has been true in some frame and the main thread has then
   * had no long task for `quietMs` (or after `timeoutMs`): `{ marks, interactive, longTasks,
   * longTaskMs, longestTask, timedOut, gaveUp }`, times in ms since `since` (navigation start by
   * default). `giveUp`: an expression that ends the wait at once when true (a page that can never
   * show the marks).
   */
  p.watch = (marks, { quietMs = 1000, timeoutMs = 90000, since = 0, giveUp = "false" } = {}) =>
    new Promise((resolve) => {
      const tests = Object.entries(marks).map(([name, source]) => [name, new Function(`return (${source});`)]);
      const lost = new Function(`return (${giveUp});`);
      let gaveUp = false;
      const seen = {};
      const begin = now();
      const finish = (timedOut) => {
        const tasks = p.longTasks.filter(([start, duration]) => start + duration >= since);
        const usable = Math.max(0, ...Object.values(seen));
        const lastEnd = tasks.reduce((latest, [start, duration]) => Math.max(latest, start + duration - since), 0);
        resolve(
          JSON.stringify({
            marks: seen,
            interactive: Math.max(usable, lastEnd),
            longTasks: tasks.length,
            longTaskMs: tasks.reduce((sum, [, duration]) => sum + duration, 0),
            longestTask: tasks.reduce((most, [, duration]) => Math.max(most, duration), 0),
            timedOut,
            gaveUp,
          }),
        );
      };
      const settle = () => {
        const lastEnd = p.longTasks.reduce((latest, [start, duration]) => Math.max(latest, start + duration), 0);
        const usable = Math.max(0, ...Object.values(seen)) + since;
        if (now() - Math.max(lastEnd, usable) >= quietMs) return finish(false);
        if (now() - begin > timeoutMs) return finish(true);
        setTimeout(settle, 50);
      };
      const frame = () => {
        const at = now() - since;
        let left = 0;
        for (const [name, test] of tests) {
          if (name in seen) continue;
          let ok = false;
          try {
            ok = Boolean(test());
          } catch {}
          if (ok) seen[name] = at;
          else left += 1;
        }
        if (left === 0) return settle();
        try {
          gaveUp = Boolean(lost());
        } catch {}
        if (gaveUp || now() - begin > timeoutMs) return finish(true);
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });

  // Frame times: the gap between animation frames while recording.
  p.framesStart = () => {
    const record = (p.frames = { gaps: [], last: now(), on: true, from: now(), tasksFrom: p.longTasks.length, commitsFrom: p.commits });
    p.commitLog = [];
    const tick = () => {
      if (!record.on) return;
      const at = now();
      record.gaps.push(at - record.last);
      record.last = at;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };
  p.framesStop = () => {
    const record = p.frames;
    if (!record) return "null";
    record.on = false;
    const gaps = record.gaps.slice(1).sort((a, b) => a - b);
    const at = (q) => (gaps.length === 0 ? 0 : gaps[Math.min(gaps.length - 1, Math.floor(q * gaps.length))]);
    const tasks = p.longTasks.slice(record.tasksFrom);
    const log = p.commitLog;
    const rowCounts = log.map(([, rows]) => rows).sort((a, b) => a - b);
    const rendered = log.map(([count]) => count).sort((a, b) => a - b);
    const mid = (list) => (list.length === 0 ? null : list[Math.floor(list.length / 2)]);
    return JSON.stringify({
      ms: now() - record.from,
      frames: gaps.length,
      p50: at(0.5),
      p95: at(0.95),
      p99: at(0.99),
      max: gaps.at(-1) ?? 0,
      // A frame that took more than one and a half 60 Hz intervals missed at least one refresh.
      dropped: gaps.filter((gap) => gap > 25).length,
      longTasks: tasks.length,
      longTaskMs: tasks.reduce((sum, [, duration]) => sum + duration, 0),
      longestTask: tasks.reduce((most, [, duration]) => Math.max(most, duration), 0),
      commits: p.commits - record.commitsFrom,
      rowsPerCommit: { median: mid(rowCounts), max: rowCounts.at(-1) ?? null, walked: log.length },
      componentsPerCommit: { median: mid(rendered), max: rendered.at(-1) ?? null },
    });
  };

  // Typing latency: from a key going down to the first frame after the field took the character.
  let keyAt = null;
  window.addEventListener("keydown", (event) => (keyAt = event.timeStamp), true);
  window.addEventListener(
    "input",
    () => {
      const from = keyAt;
      keyAt = null;
      if (from === null) return;
      requestAnimationFrame(() => p.keys.push(now() - from));
    },
    true,
  );
  p.keysTake = () => {
    const list = p.keys.splice(0).sort((a, b) => a - b);
    const at = (q) => (list.length === 0 ? null : list[Math.min(list.length - 1, Math.floor(q * list.length))]);
    return JSON.stringify({ keys: list.length, p50: at(0.5), p95: at(0.95), max: list.at(-1) ?? null });
  };
}

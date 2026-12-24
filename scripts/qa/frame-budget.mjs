#!/usr/bin/env node
// The frame budget of the whole app, measured: one paired headless Chrome per profile runs every
// scenario below under a DevTools trace (with V8 CPU samples and frame events) and an in-page
// logger (React commits and renders per component through a __REACT_DEVTOOLS_GLOBAL_HOOK__ stub,
// timers by call site, long animation frames with their scripts). Per scenario it reports the long
// tasks (> 50 ms) with the functions they spent their time in (symbolicated through the build's
// source maps), dropped frames, forced layouts, style recalcs, non-composited animations,
// commits, renders per component, network requests and WebSocket frames. Run it against the
// production build (`node scripts/ws.mjs build @open-bots/bot-web`, then
// `OPEN_BOTS_WEB_PORT=N npm run preview:web`): dev React is several times slower.
//
//   node scripts/qa/frame-budget.mjs --web-port 5292 [--profile desktop|slow|phone] [--only a,b]
//     [--out DIR] [--bot level-check] [--chat /bots/level-check/chats/<id>] [--idle-ms 60000]
//     [--soak-ms 300000] [--lean]
//   node scripts/qa/frame-budget.mjs --web-port 5292 --seed      (makes the long chat, prints --chat)
//   node scripts/qa/frame-budget.mjs --reanalyze DIR/desktop-report.json [--dist DIR]  (re-reads saved traces)
//   --css "<rules>" adds a stylesheet to every page first: an A/B of a CSS change without a build.
//   node scripts/qa/frame-budget.mjs --compare before/desktop-report.json --compare after/desktop-report.json
//     (one row per scenario: before → after for the numbers that decide)
//
// Scenarios: load, reconnect, hover, switch, panel, settings, palette, scroll, stream, typing,
// resize, idle, stream-long (only with --only: a 5,000-character prose reply with lists, bold and
// links, streamed word by word: the paced-streaming budget), soak (soak only with --only soak: a 5-minute streamed reply, heap and DOM sampled),
// worst (only with --only worst, on a dev server: /dev/worst-case?only=<--surface>&data=huge mounted).
// Profiles: desktop 1440x900 fine pointer; slow = desktop with CPU throttling x4; phone 390x844
// touch at DPR 3. --lean turns off the CPU sampler and the render walk (timing without observers).
// Messages go to the chat named by --chat (a side chat of --bot that --seed creates once).
import "../lib/privateHome.mjs";

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { parseArgs } from "node:util";

import { launchChrome } from "./cdp.mjs";
import { assertPort, pairingLink, repo } from "./roster-lib.mjs";
import { devRoot } from "../lib/ownHome.mjs";

// The stack that is already up: the dev root's, unless one is named.
process.env.OPEN_BOTS_DEV_DIR ||= devRoot();

const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: process.env.OPEN_BOTS_WEB_PORT ?? "5292" },
    profile: { type: "string", default: "desktop" },
    only: { type: "string" },
    out: { type: "string", default: "/tmp/openbots-ux/shots/perf/run" },
    bot: { type: "string", default: "level-check" },
    chat: { type: "string" },
    "idle-ms": { type: "string", default: "60000" },
    "soak-ms": { type: "string", default: "300000" },
    dist: { type: "string", default: path.join(repo, "apps/bot-web/dist") },
    lean: { type: "boolean", default: false },
    seed: { type: "boolean", default: false },
    reanalyze: { type: "string" },
    css: { type: "string" },
    compare: { type: "string", multiple: true },
    surface: { type: "string", default: "sidebar" },
  },
});
assertPort(values["web-port"]);
const origin = `http://127.0.0.1:${values["web-port"]}`;
const PROFILES = {
  desktop: { width: 1440, height: 900, mobile: false, throttle: 1 },
  slow: { width: 1440, height: 900, mobile: false, throttle: 4 },
  phone: { width: 390, height: 844, mobile: true, throttle: 1 },
};
const profile = PROFILES[values.profile];
if (!profile) throw new Error(`--profile is one of ${Object.keys(PROFILES).join(", ")}`);
const out = path.resolve(values.out);
fs.mkdirSync(out, { recursive: true });
const chatFile = path.join(os.tmpdir(), "openbots-frame-budget-chat.json");
const chatPath = values.chat ?? (fs.existsSync(chatFile) ? JSON.parse(fs.readFileSync(chatFile, "utf8")).chat : null);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const say = (text) => process.stdout.write(`${text}\n`);

// ---- the in-page logger ------------------------------------------------------------------------

function pageLogger(options) {
  if (window.__fb) return;
  const now = () => performance.now();
  const bump = (map, key, by = 1) => map.set(key, (map.get(key) ?? 0) + by);
  const fb = (window.__fb = { commits: [], causes: new Map(), renders: new Map(), sources: new Map(), timerSets: new Map(), timerFires: new Map(), rafs: 0, loaf: [], walk: options.walk, stacks: options.stacks === true });
  // What last ran before a commit (a timer, a socket message, a fetch answer, a stream chunk): its cause.
  let cause = "load";
  const because = (what) => {
    cause = what;
  };

  // React: every commit, and which components rendered in it (PerformedWork, skipping bailed-out subtrees).
  const COMPONENT = new Set([0, 1, 11, 14, 15]);
  const typeName = (type) => {
    if (type === null || typeof type !== "object" && typeof type !== "function") return null;
    return type.displayName || type.name || (type.render && (type.render.displayName || type.render.name)) || (type.type && typeName(type.type)) || null;
  };
  const sourceOf = (type) => {
    const fn = typeof type === "function" ? type : type?.render ?? type?.type;
    try {
      return typeof fn === "function" ? Function.prototype.toString.call(fn).slice(0, 160) : null;
    } catch {
      return null;
    }
  };
  const roots = new WeakMap();
  const typeKeys = new WeakMap();
  let rootCount = 0;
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
      if (!roots.has(root)) roots.set(root, ++rootCount);
      let rendered = 0;
      if (fb.walk) {
        const stack = [root.current];
        while (stack.length > 0) {
          const fiber = stack.pop();
          const previous = fiber.alternate;
          if (COMPONENT.has(fiber.tag) && (previous === null || (fiber.flags & 1) === 1)) {
            // One key per component type (minified names repeat across chunks).
            let key = typeKeys.get(fiber.type);
            if (key === undefined) {
              key = `${typeName(fiber.type) ?? "Anonymous"}#${typeKeys.size ?? 0}${Math.random().toString(36).slice(2, 6)}`;
              typeKeys.set(fiber.type, key);
              fb.sources.set(key, sourceOf(fiber.type));
            }
            rendered += 1;
            bump(fb.renders, key);
          }
          if (previous !== null && fiber.child === previous.child) continue;
          for (let child = fiber.child; child !== null; child = child.sibling) stack.push(child);
        }
      }
      fb.commits.push([Math.round(now()), roots.get(root), rendered]);
      bump(fb.causes, cause);
    },
  };

  // Timers by call site (the site only while `stacks` is on: capturing stacks costs time).
  const site = (kind) => {
    if (!fb.stacks) return kind;
    const lines = String(new Error().stack).split("\n").slice(3, 6).map((line) => line.trim().replace(/^at /, ""));
    return `${kind} ${lines.join(" < ")}`.slice(0, 300);
  };
  const setTimeoutOriginal = window.setTimeout;
  const setIntervalOriginal = window.setInterval;
  const rafOriginal = window.requestAnimationFrame;
  const wrap = (fn, key) =>
    typeof fn === "function"
      ? function (...args) {
          bump(fb.timerFires, key);
          because(key);
          return fn.apply(this, args);
        }
      : fn;
  const fetchOriginal = window.fetch;
  window.fetch = function (input, init) {
    const url = String(typeof input === "string" ? input : (input?.url ?? input)).replace(/^https?:\/\/[^/]+/, "").replace(/\?.*/, "");
    return fetchOriginal.call(this, input, init).then((response) => {
      because(`fetch ${url}`);
      return response;
    });
  };
  const readOriginal = ReadableStreamDefaultReader.prototype.read;
  ReadableStreamDefaultReader.prototype.read = function () {
    return readOriginal.call(this).then((chunk) => {
      because("stream chunk");
      return chunk;
    });
  };
  const listen = WebSocket.prototype.addEventListener;
  WebSocket.prototype.addEventListener = function (type, fn, opts) {
    if (type !== "message" || typeof fn !== "function") return listen.call(this, type, fn, opts);
    return listen.call(this, type, function (event) {
      because("websocket message");
      return fn.call(this, event);
    }, opts);
  };
  const onmessage = Object.getOwnPropertyDescriptor(WebSocket.prototype, "onmessage");
  Object.defineProperty(WebSocket.prototype, "onmessage", {
    configurable: true,
    get() {
      return onmessage.get.call(this);
    },
    set(fn) {
      onmessage.set.call(this, typeof fn === "function" ? function (event) {
        because("websocket message");
        return fn.call(this, event);
      } : fn);
    },
  });
  window.setTimeout = function (fn, ms, ...rest) {
    const key = site(`timeout(${ms ?? 0})`);
    bump(fb.timerSets, key);
    return setTimeoutOriginal.call(this, wrap(fn, key), ms, ...rest);
  };
  window.setInterval = function (fn, ms, ...rest) {
    const key = site(`interval(${ms ?? 0})`);
    bump(fb.timerSets, key);
    return setIntervalOriginal.call(this, wrap(fn, key), ms, ...rest);
  };
  window.requestAnimationFrame = function (fn) {
    fb.rafs += 1;
    return rafOriginal.call(this, fn);
  };

  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        fb.loaf.push({
          at: Math.round(entry.startTime),
          ms: Math.round(entry.duration),
          blockingMs: Math.round(entry.blockingDuration),
          styleLayoutMs: entry.styleAndLayoutStart ? Math.round(entry.startTime + entry.duration - entry.styleAndLayoutStart) : 0,
          scripts: entry.scripts.map((script) => ({ invoker: script.invoker, type: script.invokerType, url: script.sourceURL, fn: script.sourceFunctionName, at: script.sourceCharPosition, ms: Math.round(script.duration), forcedMs: Math.round(script.forcedStyleAndLayoutDuration) })),
        });
      }
    }).observe({ type: "long-animation-frame", buffered: true });
  } catch {}

  const top = (map, n) => [...map].sort((a, b) => b[1] - a[1]).slice(0, n);
  fb.take = () => {
    const taken = {
      commits: fb.commits.length,
      commitsByRoot: fb.commits.reduce((acc, [, root]) => ((acc[root] = (acc[root] ?? 0) + 1), acc), {}),
      commitCauses: top(fb.causes, 15),
      commitTimes: fb.commits.map(([at]) => at),
      rendered: fb.commits.reduce((sum, [, , n]) => sum + n, 0),
      renders: top(fb.renders, 30).map(([key, count]) => ({ name: key.replace(/#\w+$/, ""), count, source: fb.sources.get(key) })),
      timerFires: top(fb.timerFires, 20),
      timerSets: [...fb.timerSets.values()].reduce((a, b) => a + b, 0),
      rafs: fb.rafs,
      loaf: fb.loaf,
    };
    fb.commits = [];
    fb.causes = new Map();
    fb.renders = new Map();
    fb.timerFires = new Map();
    fb.timerSets = new Map();
    fb.rafs = 0;
    fb.loaf = [];
    return JSON.stringify(taken);
  };
}

// ---- source maps -------------------------------------------------------------------------------

const B64 = Object.fromEntries([..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"].map((char, index) => [char, index]));
function decodeMappings(mappings) {
  const lines = [];
  let source = 0;
  let sourceLine = 0;
  let sourceColumn = 0;
  let name = 0;
  for (const line of mappings.split(";")) {
    const segments = [];
    let column = 0;
    if (line !== "") {
      for (const segment of line.split(",")) {
        const fields = [];
        let value = 0;
        let shift = 0;
        for (const char of segment) {
          const digit = B64[char];
          value += (digit & 31) * 2 ** shift;
          if (digit & 32) shift += 5;
          else {
            fields.push(value % 2 === 1 ? -Math.floor(value / 2) : value / 2);
            value = 0;
            shift = 0;
          }
        }
        column += fields[0];
        if (fields.length >= 4) {
          source += fields[1];
          sourceLine += fields[2];
          sourceColumn += fields[3];
          if (fields.length >= 5) name += fields[4];
          segments.push([column, source, sourceLine, sourceColumn, fields.length >= 5 ? name : -1]);
        }
      }
    }
    lines.push(segments);
  }
  return lines;
}

const maps = new Map();
function sourceMapFor(url) {
  const match = /^https?:\/\/[^/]+\/(assets\/[^?#]+\.js)/.exec(url ?? "");
  if (!match) return null;
  if (!maps.has(match[1])) {
    const file = path.join(values.dist, `${match[1]}.map`);
    let map = null;
    if (fs.existsSync(file)) {
      const raw = JSON.parse(fs.readFileSync(file, "utf8"));
      map = { ...raw, lines: decodeMappings(raw.mappings), code: fs.readFileSync(path.join(values.dist, match[1]), "utf8") };
    }
    maps.set(match[1], map);
  }
  return maps.get(match[1]);
}

/** The original place of a 0-based line/column in a built chunk: "src/features/chat/Feed.tsx:120 name". */
function originalOf(url, line, column) {
  const map = sourceMapFor(url);
  if (map === null) return url ? `${url.replace(origin, "")}:${line + 1}` : "(native)";
  const segments = map.lines[line] ?? [];
  let low = 0;
  let high = segments.length - 1;
  let found = null;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (segments[mid][0] <= column) {
      found = segments[mid];
      low = mid + 1;
    } else high = mid - 1;
  }
  if (found === null) return `${url.replace(origin, "")}:${line + 1}`;
  const source = String(map.sources[found[1]] ?? "?")
    .replace(/^(\.\.\/)+/, "")
    .replace(/^.*node_modules\/\.pnpm\/[^/]+\/node_modules\//, "")
    .replace(/^.*?\/(apps|packages)\//, "$1/");
  return `${source}:${found[2] + 1}${found[4] >= 0 ? ` ${map.names[found[4]]}` : ""}`;
}

/** A character offset in a chunk (LoAF's sourceCharPosition, a component's source) as line/column. */
function lineColumnAt(code, offset) {
  let line = 0;
  let start = 0;
  for (let index = code.indexOf("\n"); index !== -1 && index < offset; index = code.indexOf("\n", index + 1)) {
    line += 1;
    start = index + 1;
  }
  return { line, column: offset - start };
}

function originalOfOffset(url, offset) {
  const map = sourceMapFor(url);
  if (map === null || offset < 0) return url ? `${url.replace(origin, "")}@${offset}` : "(unknown)";
  const { line, column } = lineColumnAt(map.code, offset);
  return originalOf(url, line, column);
}

/** Where a component is defined: its source text found in a chunk, mapped back. */
function componentSource(name, source) {
  if (!source) return name;
  for (const file of fs.existsSync(path.join(values.dist, "assets")) ? fs.readdirSync(path.join(values.dist, "assets")) : []) {
    if (!file.endsWith(".js")) continue;
    const url = `${origin}/assets/${file}`;
    const map = sourceMapFor(url);
    const offset = map?.code.indexOf(source) ?? -1;
    if (offset >= 0) {
      const place = originalOfOffset(url, offset);
      const original = /^(\S+):(\d+)/.exec(place);
      return original ? `${name} (${original[1]}:${original[2]})` : name;
    }
  }
  return name;
}

// ---- trace analysis ----------------------------------------------------------------------------

// Script that can force style or layout. Not a bare EventDispatch: typing into a field lays it out
// for the edit itself (the browser's, not a script's).
const JS_EVENTS = new Set(["FunctionCall", "EvaluateScript", "TimerFire", "FireAnimationFrame", "RunMicrotasks", "v8.callFunction", "V8.Execute", "FireIdleCallback", "XHRReadyStateChange"]);

function analyzeTrace(allEvents) {
  // Only what happened after the scenario's start marker (the CPU profiler's own start-up, which
  // blocks the main thread for a few hundred ms, falls before it).
  const marker = allEvents.find((e) => e.name === "TimeStamp" && e.args?.data?.message === "fb-start");
  const events = marker ? allEvents.filter((e) => e.ph === "M" || e.ts >= marker.ts || (e.name === "ProfileChunk") || e.name === "Profile") : allEvents;
  const threads = new Map(events.filter((e) => e.ph === "M" && e.name === "thread_name").map((e) => [`${e.pid}:${e.tid}`, e.args?.name]));
  const counts = new Map();
  for (const e of events) if (e.name === "RunTask" && threads.get(`${e.pid}:${e.tid}`) === "CrRendererMain") counts.set(`${e.pid}:${e.tid}`, (counts.get(`${e.pid}:${e.tid}`) ?? 0) + 1);
  const main = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!main) return { error: "no renderer main thread in the trace" };
  const [pid, tid] = main.split(":").map(Number);
  const mainEvents = events.filter((e) => e.pid === pid && e.tid === tid && e.ph === "X").sort((a, b) => a.ts - b.ts || b.dur - a.dur);

  // CPU samples (Profile / ProfileChunk), as [ts, nodeId] with a node table per profile.
  const nodes = new Map();
  const samples = [];
  const profiles = new Map();
  for (const e of events) {
    if (e.name === "Profile" && e.pid === pid) profiles.set(e.id, { at: e.args?.data?.startTime ?? e.ts });
    if (e.name !== "ProfileChunk" || e.pid !== pid) continue;
    const state = profiles.get(e.id) ?? { at: e.ts };
    profiles.set(e.id, state);
    const data = e.args?.data ?? {};
    for (const node of data.cpuProfile?.nodes ?? []) nodes.set(`${e.id}:${node.id}`, { ...node, parent: node.parent === undefined ? null : `${e.id}:${node.parent}` });
    const ids = data.cpuProfile?.samples ?? [];
    const deltas = data.timeDeltas ?? [];
    for (let index = 0; index < ids.length; index += 1) {
      state.at += deltas[index] ?? 0;
      samples.push([state.at, `${e.id}:${ids[index]}`]);
    }
  }
  samples.sort((a, b) => a[0] - b[0]);
  const frameName = (node) => {
    const frame = node.callFrame;
    if (!frame.url) return frame.functionName || `(${frame.functionName || "program"})`;
    return `${frame.functionName || "(anonymous)"} @ ${originalOf(frame.url, frame.lineNumber, frame.columnNumber)}`;
  };
  const IDLE = new Set(["(idle)", "(program)", "(garbage collector)", "(root)"]);
  function profileOf(start, end) {
    const self = new Map();
    const inclusive = new Map();
    const files = new Map();
    let total = 0;
    let first = samples.findIndex((sample) => sample[0] >= start);
    if (first === -1) return { self: [], app: [] };
    let previousAt = samples[first][0];
    for (let index = first; index < samples.length && samples[index][0] <= end; index += 1) {
      const [at, id] = samples[index];
      const ms = Math.max(0, (at - previousAt) / 1000);
      previousAt = at;
      let node = nodes.get(id);
      if (!node) continue;
      const leaf = frameName(node);
      if (IDLE.has(node.callFrame.functionName) && !node.callFrame.url) {
        self.set(leaf, (self.get(leaf) ?? 0) + ms);
        continue;
      }
      total += ms;
      self.set(leaf, (self.get(leaf) ?? 0) + ms);
      const seen = new Set();
      const seenFiles = new Set();
      for (; node; node = nodes.get(node.parent)) {
        const name = frameName(node);
        const fileOf = / @ (\S+?):\d+/.exec(name)?.[1];
        if (fileOf && !seenFiles.has(fileOf)) {
          seenFiles.add(fileOf);
          files.set(fileOf, (files.get(fileOf) ?? 0) + ms);
        }
        if (seen.has(name)) continue;
        seen.add(name);
        inclusive.set(name, (inclusive.get(name) ?? 0) + ms);
      }
    }
    const round = ([name, ms]) => ({ fn: name, ms: Math.round(ms * 10) / 10 });
    const ours = (name) => /@ \/?(apps|packages|src)\//.test(name);
    return {
      sampledMs: Math.round(total),
      self: [...self].sort((a, b) => b[1] - a[1]).slice(0, 6).map(round),
      app: [...inclusive].filter(([name]) => ours(name)).sort((a, b) => b[1] - a[1]).slice(0, 16).map(round),
      files: [...files].sort((a, b) => b[1] - a[1]).slice(0, 14).map(round),
    };
  }

  // Long tasks with their children by kind.
  const tasks = mainEvents.filter((e) => e.name === "RunTask" && e.dur > 50_000);
  const longTasks = tasks.map((task) => {
    const inside = mainEvents.filter((e) => e.ts >= task.ts && e.ts + e.dur <= task.ts + task.dur && e !== task);
    const byKind = new Map();
    for (const e of inside) if (["FunctionCall", "TimerFire", "EventDispatch", "FireAnimationFrame", "UpdateLayoutTree", "Layout", "Paint", "ParseHTML", "EvaluateScript", "v8.compile", "MajorGC", "MinorGC", "RunMicrotasks"].includes(e.name)) byKind.set(e.name, (byKind.get(e.name) ?? 0) + e.dur / 1000);
    const dispatch = inside.find((e) => e.name === "EventDispatch")?.args?.data?.type ?? null;
    return {
      ms: Math.round(task.dur / 1000),
      // The main thread's own CPU time in it: far below \`ms\` means the thread waited for a core (a busy machine).
      cpuMs: task.tdur === undefined ? null : Math.round(task.tdur / 1000),
      at: Math.round(task.ts / 1000),
      event: dispatch,
      kinds: Object.fromEntries([...byKind].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => [k, Math.round(v)])),
      ...profileOf(task.ts, task.ts + task.dur),
    };
  });

  // Forced layouts: style or layout run synchronously inside script.
  const forced = new Map();
  let forcedCount = 0;
  const open = [];
  for (const e of mainEvents) {
    while (open.length > 0 && open.at(-1).ts + open.at(-1).dur <= e.ts) open.pop();
    if ((e.name === "Layout" || e.name === "UpdateLayoutTree") && open.some((parent) => JS_EVENTS.has(parent.name))) {
      const stack = e.args?.beginData?.stackTrace ?? e.args?.data?.stackTrace ?? null;
      const call = stack?.[0] ?? [...open].reverse().find((parent) => parent.name === "FunctionCall")?.args?.data ?? null;
      // Trace stack frames are 1-based (line and column); the first frame is where layout was read.
      const place = (frame) => `${frame.functionName || "(anonymous)"} @ ${originalOf(frame.url, Math.max(0, (frame.lineNumber ?? 1) - 1), Math.max(0, (frame.columnNumber ?? 1) - 1))}`;
      const where = call ? [call, ...(stack ?? []).slice(1, 4)].map(place).filter((name, index) => index === 0 || /@ (apps|packages|src)\//.test(name)).slice(0, 2).join(" < ") : "(unknown)";
      const key = `${e.name} ${where}`;
      const entry = forced.get(key) ?? { count: 0, ms: 0 };
      entry.count += 1;
      entry.ms += e.dur / 1000;
      forced.set(key, entry);
      forcedCount += 1;
    }
    open.push(e);
  }

  const cpu = samples.length > 0 ? profileOf(marker?.ts ?? samples[0][0], samples.at(-1)[0]) : null;
  if (cpu !== null) cpu.app = [...cpu.app];
  const count = (name) => mainEvents.filter((e) => e.name === name).length;
  const sum = (name) => Math.round(mainEvents.filter((e) => e.name === name).reduce((ms, e) => ms + e.dur / 1000, 0));
  // Frames: the compositor's view (PipelineReporter states), else DevTools' frame events.
  const reporters = events.filter((e) => e.name === "PipelineReporter" && e.ph === "b" && e.pid === pid && e.args?.frame_reporter);
  const state = (e) => String(e.args.frame_reporter.state);
  const presented = reporters.filter((e) => /PRESENTED/.test(state(e))).length;
  const droppedFrames = reporters.filter((e) => /DROPPED/.test(state(e)) && e.args.frame_reporter.affects_smoothness !== false);
  const dropped = droppedFrames.length;
  // A dropped frame the main thread caused: a main-thread task over a frame (16.7 ms) overlapped it.
  // The rest waited on the compositor (in headless Chrome that is software raster: blur, big layers).
  const ends = new Map(events.filter((e) => e.name === "PipelineReporter" && e.ph === "e" && e.pid === pid).map((e) => [e.id2?.local ?? e.id, e.ts]));
  const busyTasks = mainEvents.filter((e) => e.name === "RunTask" && e.dur > 16_700);
  const mainBound = droppedFrames.filter((frame) => {
    const end = ends.get(frame.id2?.local ?? frame.id) ?? frame.ts + 16_700;
    return busyTasks.some((task) => task.ts < end && task.ts + task.dur > frame.ts);
  }).length;
  const vizMs = Math.round(
    events.filter((e) => e.ph === "X" && e.name === "ThreadControllerImpl::RunTask" && threads.get(`${e.pid}:${e.tid}`) === "VizCompositorThread").reduce((ms, e) => ms + e.dur / 1000, 0),
  );
  const animations = events.filter((e) => e.name === "Animation" && e.ph === "b");
  const named = new Map(animations.map((e) => [e.id2?.local ?? e.id, e.args?.data ?? {}]));
  const nonComposited = new Map();
  for (const e of events.filter((e) => e.name === "Animation" && e.ph === "n" && e.args?.data?.compositeFailed)) {
    const data = named.get(e.id2?.local ?? e.id) ?? {};
    const node = String(data.nodeName ?? "").replace(/ class='([^']{0,60})[^']*'/, " .$1");
    const key = `${data.displayName ?? "?"} on ${node} (${(e.args.data.unsupportedProperties ?? []).join(",") || `reason ${e.args.data.compositeFailed}`})`;
    nonComposited.set(key, (nonComposited.get(key) ?? 0) + 1);
  }
  const busyMs = Math.round(mainEvents.filter((e) => e.name === "RunTask").reduce((ms, e) => ms + e.dur / 1000, 0));
  return {
    longestTaskMs: Math.max(0, ...longTasks.map((task) => task.ms)),
    longestTaskCpuMs: Math.max(0, ...longTasks.map((task) => task.cpuMs ?? task.ms)),
    // Long by the thread's own CPU time too (wall-clock long tasks on a loaded machine include waiting).
    cpuLongTaskCount: mainEvents.filter((e) => e.name === "RunTask" && (e.tdur ?? e.dur) > 50_000).length,
    longTasks,
    cpu,
    busyMs,
    frames: { presented, dropped, mainBound, vizMs, noUpdate: reporters.filter((e) => /NO_UPDATE/.test(state(e))).length, beginMainFrame: events.filter((e) => e.name === "ProxyMain::BeginMainFrame" && e.pid === pid).length },
    styleRecalcs: count("UpdateLayoutTree"),
    styleMs: sum("UpdateLayoutTree"),
    layouts: count("Layout"),
    layoutMs: sum("Layout"),
    paints: count("Paint"),
    paintMs: sum("Paint"),
    forcedLayouts: forcedCount,
    forcedTop: [...forced].sort((a, b) => b[1].ms - a[1].ms).slice(0, 8).map(([where, v]) => ({ where, count: v.count, ms: Math.round(v.ms * 10) / 10 })),
    animations: animations.length,
    nonComposited: [...nonComposited].map(([what, n]) => ({ what, n })),
  };
}

/** A saved trace's events: one event per line as traceStop writes them (read in chunks: big runs pass 512 MB), else one JSON document. */
function readTrace(file) {
  const fd = fs.openSync(file, "r");
  const head = Buffer.alloc(20);
  fs.readSync(fd, head, 0, 20, 0);
  if (!head.toString("utf8").startsWith('{"traceEvents":[\n')) {
    fs.closeSync(fd);
    return JSON.parse(fs.readFileSync(file, "utf8")).traceEvents;
  }
  const events = [];
  const chunk = Buffer.alloc(64 * 1024 * 1024);
  const decoder = new StringDecoder("utf8");
  let rest = "";
  for (let read; (read = fs.readSync(fd, chunk, 0, chunk.length, null)) > 0; ) {
    const lines = (rest + decoder.write(chunk.subarray(0, read))).split("\n");
    rest = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.endsWith(",") ? line.slice(0, -1) : line;
      if (trimmed.startsWith("{") && trimmed !== '{"traceEvents":[') events.push(JSON.parse(trimmed));
    }
  }
  fs.closeSync(fd);
  return events;
}

/** The trace's numbers on a report row (also used to re-read saved traces: --reanalyze). */
function withTrace(row, trace) {
  Object.assign(row, {
    longestTaskMs: trace.longestTaskMs,
    longTaskCount: trace.longTasks?.length ?? 0,
    longestTaskCpuMs: trace.longestTaskCpuMs,
    cpuLongTaskCount: trace.cpuLongTaskCount,
    droppedFrames: trace.frames?.dropped ?? null,
    droppedMainBound: trace.frames?.mainBound ?? null,
    vizMs: trace.frames?.vizMs ?? null,
    presentedFrames: trace.frames?.presented ?? null,
    styleRecalcs: trace.styleRecalcs,
    layouts: trace.layouts,
    forcedLayouts: trace.forcedLayouts,
    paints: trace.paints,
    paintMs: trace.paintMs,
    busyMs: trace.busyMs,
  });
  Object.assign(row.detail, { cpu: trace.cpu, longTasks: trace.longTasks, frames: trace.frames, styleMs: trace.styleMs, layoutMs: trace.layoutMs, forcedTop: trace.forcedTop, animations: trace.animations, nonComposited: trace.nonComposited });
  return row;
}

function writeReport(rows, file) {
  fs.writeFileSync(file, JSON.stringify(rows, null, 2));
  const table = [
    "| profile | scenario | longest task ms (cpu) | long tasks (by cpu) | dropped / frames (main-bound) | commits | renders | requests | ws in/out | style recalcs | forced layouts |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows.map((row) => (row.error ? `| ${row.profile} | ${row.scenario} | error: ${row.error} |` : `| ${row.profile} | ${row.scenario}${row.streamDone === false ? " (no reply: invalid)" : ""} | ${row.longestTaskMs} (${row.longestTaskCpuMs ?? "?"}) | ${row.longTaskCount} (${row.cpuLongTaskCount ?? "?"}) | ${row.droppedFrames} / ${(row.presentedFrames ?? 0) + (row.droppedFrames ?? 0)} (${row.droppedMainBound}) | ${row.commits} | ${row.rendered} | ${row.requests} | ${row.wsIn}/${row.wsOut} | ${row.styleRecalcs} | ${row.forcedLayouts} |`)),
  ].join("\n");
  fs.writeFileSync(file.replace(/\.json$/, ".md"), `${table}\n`);
  say(`\n${table}\n\nreport: ${file}`);
}

if (values.compare) {
  const [before, after] = values.compare.map((file) => JSON.parse(fs.readFileSync(path.resolve(file), "utf8")));
  const cell = (row, pick) => (row === undefined || row.error ? "–" : pick(row));
  const pairs = [
    ["longest task ms (cpu)", (row) => `${row.longestTaskMs} (${row.longestTaskCpuMs ?? "?"})`],
    ["long tasks", (row) => `${row.longTaskCount}`],
    ["dropped (main-bound)", (row) => `${row.droppedFrames} (${row.droppedMainBound})`],
    ["commits", (row) => `${row.commits}`],
    ["requests", (row) => `${row.requests}`],
  ];
  const lines = [`| profile | scenario | ${pairs.map(([name]) => name).join(" | ")} |`, `| --- | --- | ${pairs.map(() => "---").join(" | ")} |`];
  for (const row of after) {
    const was = before.find((candidate) => candidate.scenario === row.scenario && candidate.profile === row.profile);
    lines.push(`| ${row.profile} | ${row.scenario} | ${pairs.map(([, pick]) => `${cell(was, pick)} → ${cell(row, pick)}`).join(" | ")} |`);
  }
  say(lines.join("\n"));
  process.exit(0);
}

if (values.reanalyze) {
  const file = path.resolve(values.reanalyze);
  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  for (const row of saved) if (row.trace && fs.existsSync(row.trace)) withTrace(row, analyzeTrace(readTrace(row.trace)));
  writeReport(saved, file);
  process.exit(0);
}

// ---- the browser -------------------------------------------------------------------------------

const fine = ["--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4"];
const chrome = await launchChrome({ args: [...(profile.mobile ? [] : fine), "--enable-precise-memory-info"], timeoutMs: 60_000 });
// A stopped run closes its browser (cdp.mjs cleans up on exit, which a signal skips).
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => process.exit(128 + os.constants.signals[signal]));
const page = await chrome.newPage({ width: profile.width, height: profile.height, mobile: profile.mobile });
// Timer call sites from the page's start (only for an idle-only run: capturing stacks costs time).
const timerStacks = values.only === "idle";
await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `(${pageLogger.toString()})(${JSON.stringify({ walk: !values.lean, stacks: timerStacks })})` });
if (values.css) {
  const css = JSON.stringify(values.css);
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `document.addEventListener("DOMContentLoaded", () => { const style = document.createElement("style"); style.textContent = ${css}; document.head.append(style); });` });
}

const network = [];
page.on((message) => {
  const at = Date.now();
  if (message.method === "Network.requestWillBeSent" && !/^data:|^blob:/.test(message.params.request.url)) network.push({ at, kind: "http", url: message.params.request.url, type: message.params.type });
  else if (message.method === "Network.webSocketCreated") network.push({ at, kind: "ws-open", url: message.params.url });
  else if (message.method === "Network.webSocketFrameReceived") network.push({ at, kind: "ws-in", bytes: message.params.response.payloadData.length, head: message.params.response.payloadData.slice(0, 120) });
  else if (message.method === "Network.webSocketFrameSent") network.push({ at, kind: "ws-out", bytes: message.params.response.payloadData.length, head: message.params.response.payloadData.slice(0, 120) });
});

const traceEvents = [];
chrome.onEvent((message) => {
  if (message.method === "Tracing.dataCollected") traceEvents.push(...message.params.value);
});
const CATEGORIES = ["devtools.timeline", "disabled-by-default-devtools.timeline", "disabled-by-default-devtools.timeline.frame", "disabled-by-default-devtools.timeline.stack", "blink.animations", "toplevel", "cc", "benchmark", ...(values.lean ? [] : ["disabled-by-default-v8.cpu_profiler"])];

async function traceStart() {
  traceEvents.length = 0;
  await chrome.send("Tracing.start", { traceConfig: { includedCategories: CATEGORIES, recordMode: "recordContinuously" }, transferMode: "ReportEvents" });
}
async function traceStop(file) {
  const complete = new Promise((resolve) => {
    const off = chrome.onEvent((message) => {
      if (message.method === "Tracing.tracingComplete") {
        off();
        resolve();
      }
    });
  });
  await chrome.send("Tracing.end");
  await complete;
  const events = [...traceEvents];
  // Event by event: a long throttled run's trace is too big for one JSON string.
  const fd = fs.openSync(file, "w");
  fs.writeSync(fd, '{"traceEvents":[\n');
  for (let index = 0; index < events.length; index += 1) fs.writeSync(fd, `${index === 0 ? "" : ",\n"}${JSON.stringify(events[index])}`);
  fs.writeSync(fd, "\n]}\n");
  fs.closeSync(fd);
  return events;
}

const center = (selector) =>
  page.evaluate(`(() => { const el = typeof ${JSON.stringify(selector)} === "string" ? document.querySelector(${JSON.stringify(selector)}) : null; if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height }; })()`);
const mouse = (type, x, y, extra = {}) => page.send("Input.dispatchMouseEvent", { type, x, y, button: "none", buttons: 0, ...extra });
async function click(selector) {
  await page.waitFor(selector);
  const at = await center(selector);
  if (profile.mobile) return tap(at);
  await mouse("mouseMoved", at.x, at.y);
  await mouse("mousePressed", at.x, at.y, { button: "left", buttons: 1, clickCount: 1 });
  await mouse("mouseReleased", at.x, at.y, { button: "left", buttons: 0, clickCount: 1 });
}
async function tap(at) {
  await page.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: at.x, y: at.y, id: 1, radiusX: 4, radiusY: 4, force: 1 }] });
  await sleep(60);
  await page.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}
const CODES = { Enter: ["Enter", 13, "\r"], Escape: ["Escape", 27, undefined], Backspace: ["Backspace", 8, undefined] };
async function press(key, modifiers = 0) {
  const [code, vk, text] = CODES[key] ?? [/^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : key === " " ? "Space" : undefined, key.toUpperCase().charCodeAt(0), key];
  await page.send("Input.dispatchKeyEvent", { type: modifiers ? "rawKeyDown" : "keyDown", key, code, windowsVirtualKeyCode: vk, modifiers, ...(modifiers || text === undefined ? {} : { text }) });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk, modifiers });
}
const META = process.platform === "darwin" ? 4 : 2;

async function appReady(selector = "[data-testid=composer-input], [data-testid=home], [data-testid=roster]") {
  // A busy host's first bot.json read can fail before the server connection is up, and the chat
  // then says there is no such Bot until the window is focused again (qa-fresh L-01): focus it.
  for (let tries = 0; tries < 30; tries += 1) {
    if (await page.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`)) return;
    if (await page.evaluate(`!!document.querySelector("[data-testid=chat-missing]")`)) await page.evaluate(`window.dispatchEvent(new Event("focus")), "noop"`);
    await sleep(1000);
  }
  await page.waitFor(selector, { timeout: 30_000 });
}
async function quiet(ms = 1000, max = 15_000) {
  // Until the main thread had no long animation frame for `ms`.
  await page.evaluate(`new Promise((resolve) => { const start = performance.now(); let last = start; const o = new PerformanceObserver((l) => { for (const e of l.getEntries()) last = Math.max(last, e.startTime + e.duration); }); o.observe({ type: "long-animation-frame" }); const tick = () => { const t = performance.now(); if (t - last >= ${ms} || t - start > ${max}) { o.disconnect(); resolve(); } else setTimeout(tick, 100); }; tick(); })`);
}

async function counters() {
  await page.send("HeapProfiler.collectGarbage").catch(() => {});
  const heap = await page.send("Runtime.getHeapUsage");
  const dom = await page.send("Memory.getDOMCounters").catch(() => ({}));
  return { heapMB: Math.round((heap.usedSize / 1048576) * 10) / 10, nodes: dom.nodes ?? null, listeners: dom.jsEventListeners ?? null, documents: dom.documents ?? null };
}

const rows = [];
async function scenario(name, run, { settleMs = 800, stacks = false } = {}) {
  await page.evaluate(`window.__fb && (window.__fb.stacks = ${stacks || timerStacks})`);
  await traceStart();
  await sleep(1200);
  await page.evaluate(`console.timeStamp("fb-start"), window.__fb && window.__fb.take()`);
  const startedAt = Date.now();
  const file = path.join(out, `${values.profile}-${name}.trace.json`);
  let extra;
  try {
    extra = (await run()) ?? {};
    await sleep(settleMs);
  } catch (error) {
    await traceStop(file).catch(() => {});
    throw error;
  }
  const events = await traceStop(file);
  const endedAt = Date.now();
  const logged = JSON.parse((await page.evaluate("window.__fb ? window.__fb.take() : '{}'")) || "{}");
  const net = network.filter((entry) => entry.at >= startedAt && entry.at <= endedAt);
  const row = {
    scenario: name,
    profile: values.profile,
    wallMs: endedAt - startedAt,
    ...extra,
    commits: logged.commits ?? null,
    rendered: logged.rendered ?? null,
    requests: net.filter((entry) => entry.kind === "http").length,
    wsIn: net.filter((entry) => entry.kind === "ws-in").length,
    wsOut: net.filter((entry) => entry.kind === "ws-out").length,
    trace: file,
    detail: {
      renders: (logged.renders ?? []).map((entry) => ({ name: componentSource(entry.name, entry.source), count: entry.count })),
      commitsByRoot: logged.commitsByRoot,
      commitCauses: logged.commitCauses,
      timerFires: logged.timerFires,
      timerSets: logged.timerSets,
      rafs: logged.rafs,
      loaf: (logged.loaf ?? []).map((frame) => ({ ...frame, scripts: frame.scripts.map((script) => ({ ...script, where: originalOfOffset(script.url, script.at) })) })),
      requests: net.filter((entry) => entry.kind === "http").map((entry) => `${entry.type} ${entry.url.replace(/^https?:\/\/127\.0\.0\.1:\d+/, "").replace(/([?&](token|ticket)=)[^&]+/g, "$1…").slice(0, 140)}`),
      wsSamples: net.filter((entry) => entry.kind !== "http").slice(0, 12).map((entry) => `${entry.kind} ${entry.bytes ?? ""} ${(entry.head ?? entry.url ?? "").slice(0, 100)}`),
    },
  };
  withTrace(row, analyzeTrace(events));
  rows.push(row);
  say(`${values.profile} ${name}: longest ${row.longestTaskMs} ms, ${row.longTaskCount} long, dropped ${row.droppedFrames}/${(row.presentedFrames ?? 0) + (row.droppedFrames ?? 0)}, commits ${row.commits}, renders ${row.rendered}, requests ${row.requests}, ws ${row.wsIn}/${row.wsOut}, style ${row.styleRecalcs}, forced ${row.forcedLayouts}`);
  return row;
}

// ---- the chat that gets messages -----------------------------------------------------------------

const CODE_REPLY = (marker) =>
  [
    "## Frame budget check",
    "",
    ...Array.from({ length: 6 }, (_, block) => [
      `Step ${block + 1}: the part of the plan that touches the feed, the composer and the roster, with enough words to wrap twice on a phone.`,
      "",
      "```ts",
      `export function step${block + 1}(rows: ReadonlyArray<string>): number {`,
      "  let total = 0;",
      "  for (const row of rows) total += row.length;",
      `  return total * ${block + 2};`,
      "}",
      "```",
      "",
    ]).flat(),
    `Done. ${marker}`,
  ].join("\n");
/** About 5,000 characters of prose with the marks paced streaming must not split: bold, links, lists. */
const LONG_REPLY = (marker) => {
  const paragraph = (index) =>
    `Paragraph ${index + 1} walks through the **plan for the week** with enough words to wrap several times, a [link to the notes](https://example.com/notes/${index}) and a short list of what matters most right now.`;
  const parts = ["## A long reply"];
  for (let index = 0; parts.join("\n\n").length < 4_900; index += 1) {
    parts.push(paragraph(index));
    if (index % 3 === 2) parts.push(`- first thing for step ${index}\n- second thing, with *a little emphasis*\n- third thing to check`);
  }
  parts.push(marker);
  return parts.join("\n\n");
};

const scriptMessage = (text, chunkMs) => `/script ${JSON.stringify({ chunkMs, steps: [{ say: text }] })}`;

async function send(text) {
  await page.waitFor("[data-testid=composer-input]:not(:disabled)");
  // An empty field first: a draft kept from an earlier scenario (typing) would join the message.
  await clearComposer();
  await page.send("Input.insertText", { text });
  await press("Enter");
}
async function clearComposer() {
  await page.evaluate(`(() => { const el = document.querySelector("[data-testid=composer-input]"); el.focus(); el.select(); })()`);
  await press("Backspace");
  const left = await page.evaluate(`document.querySelector("[data-testid=composer-input]").value.length`);
  if (left !== 0) throw new Error(`the composer kept ${left} characters`);
}
const feedHas = (marker) => page.evaluate(`!!document.querySelector("[data-testid=main-pane]")?.textContent.includes(${JSON.stringify(marker)})`);
async function waitForText(marker, timeout = 90_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await feedHas(marker)) return true;
    await sleep(250);
  }
  return false;
}

// ---- run -----------------------------------------------------------------------------------------

const link = pairingLink(values["web-port"]);
if (profile.throttle > 1) await page.send("Emulation.setCPUThrottlingRate", { rate: profile.throttle });
await page.goto(link);
await appReady();
await quiet(1500);

if (values.seed) {
  await page.goto(`${origin}/bots/${values.bot}`);
  await appReady("[data-testid=composer-input]");
  // A new chat: the pill in the chat's header opens the Bot's panel, its Chats page has New chat.
  await click("[data-testid=chat-header] [data-testid=chat-pill-toggle]");
  // The panel slides in: a click on its row while it moves lands beside it, so wait and try again.
  for (let tries = 0; tries < 5 && !(await page.evaluate(`!!document.querySelector('[data-testid=details-pane] [data-testid=details-chats] [data-testid=chat-new]')`)); tries += 1) {
    await sleep(1200);
    await click("[data-testid=details-pane] [data-testid=library-chats]");
    await sleep(600);
  }
  await click("[data-testid=details-pane] [data-testid=details-chats] [data-testid=chat-new]");
  await page.waitFor(() => location.pathname.includes("/chats/"), { timeout: 30_000 });
  await sleep(1500);
  for (let index = 0; index < 24; index += 1) {
    const marker = `seed-${index}-done`;
    await send(scriptMessage(CODE_REPLY(marker), 0));
    if (!(await waitForText(marker, 60_000))) {
      await page.screenshot(path.join(out, "seed-failed.png"));
      throw new Error(`seed reply ${index} never arrived (${path.join(out, "seed-failed.png")})`);
    }
  }
  const chat = await page.evaluate("location.pathname");
  fs.writeFileSync(chatFile, JSON.stringify({ chat }));
  say(`seeded ${chat} (saved in ${chatFile})`);
  await chrome.close();
  process.exit(0);
}

const all = ["load", "reconnect", "hover", "switch", "panel", "settings", "palette", "scroll", "stream", "typing", "resize", "idle"];
const only = values.only ? values.only.split(",") : all;
// No pointer hover, no sidebar to drag, no ⌘K, and Settings sits behind the phone's account sheet.
const phoneSkips = new Set(["hover", "resize", "palette", "settings"]);
const wanted = only.filter((name) => !(profile.mobile && phoneSkips.has(name)));
const botPath = `/bots/${values.bot}`;
/** Up to four Bots this stack's roster shows (the sidebar's, or the phone's home list), read when the scenario starts. */
const rosterBots = async (scope = "") =>
  [...new Set(await page.evaluate(`[...document.querySelectorAll('${scope} a[href^="/bots/"]')].map((a) => a.getAttribute("href")).filter((href) => /^\\/bots\\/[a-z0-9-]+$/.test(href) && !/^\\/bots\\/(new|import|hidden)$/.test(href))`))].slice(0, 4);
const chatTarget = chatPath ?? botPath;

for (const name of wanted) {
  try {
    if (name === "load") {
      await page.goto(`${origin}/`);
      await scenario("load", async () => {
        const started = Date.now();
        await page.goto(`${origin}${botPath}`, { wait: false });
        await appReady("[data-testid=composer-input]");
        const shownMs = Date.now() - started;
        await quiet(1000, 20_000);
        return { shownMs, interactiveMs: Date.now() - started - 1000 };
      });
    } else if (name === "reconnect") {
      await page.goto(`${origin}${botPath}`);
      await appReady("[data-testid=composer-input]");
      await quiet(1000);
      await scenario("reconnect", async () => {
        await page.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
        await sleep(4000);
        const started = Date.now();
        await page.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
        await page.evaluate("window.dispatchEvent(new Event('online'))");
        await quiet(1000, 20_000);
        return { settledMs: Date.now() - started - 1000 };
      });
    } else if (name === "hover") {
      await page.goto(`${origin}${botPath}`);
      await appReady("[data-testid=composer-input]");
      await quiet(1000);
      const anchors = await page.evaluate(`JSON.stringify([...document.querySelectorAll('[data-testid=sidebar] a[href^="/bots/"], [data-testid=sidebar] a[href^="/rooms/"]')].map((a) => { const r = a.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }))`);
      const points = JSON.parse(anchors);
      await scenario("hover", async () => {
        // 10 rows in 1 s, the pointer moving at 60 Hz between them (down the list and back).
        const path = [...points, ...[...points].reverse()].slice(0, 10);
        for (let index = 0; index < path.length - 1; index += 1) {
          const [x0, y0] = path[index];
          const [x1, y1] = path[index + 1];
          for (let step = 1; step <= 6; step += 1) {
            await mouse("mouseMoved", x0 + ((x1 - x0) * step) / 6, y0 + ((y1 - y0) * step) / 6);
            await sleep(16);
          }
        }
        await mouse("mouseMoved", profile.width / 2, profile.height / 2);
      });
    } else if (name === "switch") {
      // The phone starts on its home list (a tap pushes the chat; back is in-app), the desktop in a chat.
      await page.goto(`${origin}${profile.mobile ? "/" : botPath}`);
      await appReady(profile.mobile ? "[data-testid=roster-row]" : "[data-testid=composer-input]");
      await quiet(1000);
      if (profile.mobile) {
        const hrefs = await rosterBots();
        if (hrefs.length < 2) throw new Error(`switch needs two Bots on this stack, it has ${hrefs.length} (node scripts/qa/bots-scale.ts --count 3 makes some)`);
        await scenario("switch", async () => {
          const times = [];
          for (let index = 0; index < 10; index += 1) {
            const started = Date.now();
            const href = hrefs[index % hrefs.length];
            await click(`a[href="${href}"]`);
            await page.waitFor(new Function(`return location.pathname === ${JSON.stringify(href)} && !!document.querySelector("[data-testid=composer-input]")`));
            times.push(Date.now() - started);
            await sleep(400);
            await page.evaluate("history.back()");
            await appReady("[data-testid=roster-row]");
            await sleep(300);
          }
          return { switchMs: times };
        });
      } else {
        const hrefs = await rosterBots("[data-testid=sidebar]");
        if (hrefs.length < 2) throw new Error(`switch needs two Bots on this stack, it has ${hrefs.length} (node scripts/qa/bots-scale.ts --count 3 makes some)`);
        await scenario("switch", async () => {
          const times = [];
          for (let index = 0; index < 10; index += 1) {
            const href = hrefs[index % hrefs.length];
            const started = Date.now();
            await click(`[data-testid=sidebar] a[href="${href}"]`);
            await page.waitFor(new Function(`return location.pathname === ${JSON.stringify(href)} && !!document.querySelector("[data-testid=composer-input]")`));
            times.push(Date.now() - started);
            await sleep(400);
          }
          return { switchMs: times };
        });
      }
    } else if (name === "panel") {
      await page.goto(`${origin}${botPath}`);
      await appReady("[data-testid=composer-input]");
      await quiet(1000);
      await scenario("panel", async () => {
        for (let index = 0; index < 3; index += 1) {
          await click(profile.mobile ? 'button[aria-label="Toggle details"]' : 'button[aria-label$=": show panel"], button[aria-label$="show panel"]');
          await sleep(700);
          if (profile.mobile) await press("Escape");
          else await click('button[aria-label$=": hide panel"], button[aria-label$="hide panel"], button[aria-label$=": show panel"]');
          await sleep(700);
        }
      });
    } else if (name === "settings") {
      await page.goto(`${origin}${botPath}`);
      await appReady("[data-testid=composer-input]");
      await quiet(1000);
      await scenario("settings", async () => {
        for (let index = 0; index < 2; index += 1) {
          await click("[data-testid=account-button]");
          await sleep(400);
          await click("[data-testid=account-settings]");
          await page.waitFor("[data-testid=settings]");
          await sleep(900);
          await press("Escape");
          await sleep(700);
        }
      });
    } else if (name === "palette") {
      await page.goto(`${origin}${botPath}`);
      await appReady("[data-testid=composer-input]");
      await quiet(1000);
      await scenario("palette", async () => {
        for (let index = 0; index < 2; index += 1) {
          await press("k", META);
          await page.waitFor("[data-testid=command-palette]");
          for (const char of "level check") {
            await press(char);
            await sleep(60);
          }
          await sleep(300);
          await press("Escape");
          await sleep(500);
        }
      });
    } else if (name === "scroll") {
      await page.goto(`${origin}${chatTarget}`);
      await appReady("[data-testid=composer-input]");
      await quiet(1500);
      const feed = await center("[data-testid=main-pane]");
      await scenario("scroll", async () => {
        const height = await page.evaluate(`(() => { const s = [...document.querySelectorAll("[data-testid=main-pane] *")].find((el) => el.scrollHeight > el.clientHeight + 200 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)); return s ? s.scrollHeight : 0; })()`);
        if (profile.mobile) {
          for (const distance of [1600, 1600, -1600, -1600]) await page.send("Input.synthesizeScrollGesture", { x: Math.round(feed.x), y: Math.round(feed.y), yDistance: distance, speed: 1600, gestureSourceType: "touch", repeatCount: 1 });
        } else {
          // The wheel at 60 Hz: 1.5 s up, then 1.5 s down.
          for (const delta of [-100, 100]) {
            for (let index = 0; index < 90; index += 1) {
              await page.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: feed.x, y: feed.y, deltaX: 0, deltaY: delta });
              await sleep(16);
            }
          }
        }
        return { scrollHeight: height };
      });
    } else if (name === "stream") {
      await page.goto(`${origin}${chatTarget}`);
      await appReady("[data-testid=composer-input]");
      await quiet(1500);
      const marker = `stream-${Date.now().toString(36)}-end`;
      await scenario(
        "stream",
        async () => {
          const started = Date.now();
          await send(scriptMessage(CODE_REPLY(marker), 35));
          const done = await waitForText(marker, 120_000);
          return { streamMs: Date.now() - started, streamDone: done };
        },
        { settleMs: 1500 },
      );
    } else if (name === "stream-long") {
      await page.goto(`${origin}${chatTarget}`);
      await appReady("[data-testid=composer-input]");
      await quiet(1500);
      const marker = `long-${Date.now().toString(36)}-end`;
      await scenario(
        "stream-long",
        async () => {
          const started = Date.now();
          await send(scriptMessage(LONG_REPLY(marker), 35));
          const done = await waitForText(marker, 180_000);
          return { streamMs: Date.now() - started, streamDone: done, chars: LONG_REPLY(marker).length };
        },
        { settleMs: 1500 },
      );
    } else if (name === "typing") {
      await page.goto(`${origin}${chatTarget}`);
      await appReady("[data-testid=composer-input]");
      await quiet(1000);
      await page.evaluate(`document.querySelector("[data-testid=composer-input]").focus()`);
      await scenario("typing", async () => {
        const text = "the quick brown fox jumps over the lazy dog and keeps typing to see whether every keystroke stays inside the frame budget ".repeat(2).slice(0, 200);
        for (const char of text) {
          await press(char);
          await sleep(30);
        }
        return { chars: text.length };
      });
      await clearComposer();
    } else if (name === "resize") {
      await page.goto(`${origin}${botPath}`);
      await appReady("[data-testid=composer-input]");
      await quiet(1000);
      await scenario("resize", async () => {
        const at = await center("[data-testid=sidebar-resizer]");
        await mouse("mouseMoved", at.x, at.y);
        await mouse("mousePressed", at.x, at.y, { button: "left", buttons: 1, clickCount: 1 });
        for (const [from, to] of [[0, 120], [120, 0]]) {
          for (let step = 1; step <= 30; step += 1) {
            await mouse("mouseMoved", at.x + from + ((to - from) * step) / 30, at.y, { buttons: 1 });
            await sleep(16);
          }
        }
        await mouse("mouseReleased", at.x, at.y, { button: "left", buttons: 0, clickCount: 1 });
      });
    } else if (name === "idle") {
      await page.goto(`${origin}${botPath}`);
      await appReady("[data-testid=composer-input]");
      await quiet(2000);
      await sleep(5000);
      const idleMs = Number(values["idle-ms"]);
      await scenario(
        "idle",
        async () => {
          await sleep(idleMs);
          return { idleMs };
        },
        { settleMs: 0, stacks: true },
      );
    } else if (name === "worst") {
      await page.goto(`${origin}/`);
      await appReady();
      await quiet(1000);
      await scenario(
        `worst-${values.surface}`,
        async () => {
          const started = Date.now();
          await page.goto(`${origin}/dev/worst-case?only=${encodeURIComponent(values.surface)}&data=huge`, { wait: false });
          await page.waitFor("[data-testid=roster-row], [data-testid=file-row], [data-testid=chat-feed]", { timeout: 60_000 });
          const shownMs = Date.now() - started;
          await quiet(1000, 20_000);
          return { shownMs, rows: await page.evaluate(`document.querySelectorAll("[data-testid=roster-row], [data-testid=file-row], [data-row]").length`) };
        },
        { settleMs: 300 },
      );
    } else if (name === "soak") {
      await page.goto(`${origin}${chatTarget}`);
      await appReady("[data-testid=composer-input]");
      await quiet(1500);
      const soakMs = Number(values["soak-ms"]);
      const marker = `soak-${Date.now().toString(36)}-end`;
      const paragraph = "This sentence keeps the stream going so the heap and the DOM can be watched while a long reply grows, one word every so often.";
      const words = Math.round(soakMs / 60);
      const text = [...Array.from({ length: Math.ceil(words / 24) }, (_, index) => `${index + 1}. ${paragraph}`), marker].join("\n\n");
      const samples = [];
      await scenario(
        "soak",
        async () => {
          samples.push({ at: 0, ...(await counters()) });
          const started = Date.now();
          await send(scriptMessage(text, 60));
          while (Date.now() - started < soakMs + 60_000) {
            await sleep(30_000);
            samples.push({ at: Math.round((Date.now() - started) / 1000), ...(await counters()) });
            if (await feedHas(marker)) break;
          }
          await sleep(3000);
          samples.push({ at: Math.round((Date.now() - started) / 1000), done: true, ...(await counters()) });
          return { memory: samples };
        },
        { settleMs: 0 },
      );
    }
  } catch (error) {
    say(`${values.profile} ${name}: FAILED ${error.message}`);
    rows.push({ scenario: name, profile: values.profile, error: error.message });
  }
}

writeReport(rows, path.join(out, `${values.profile}-report.json`));
await chrome.close();
process.exit(0);

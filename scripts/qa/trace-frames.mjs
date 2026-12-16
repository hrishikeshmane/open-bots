#!/usr/bin/env node
// Reads a DevTools trace (perf.ts --trace writes `<label>-<what>-<n>.trace.json`) frame by frame:
// what the page's main thread did between one animation frame and the next, by phase (script,
// style, layout, paint, composite, gc, other), for every frame and for the slow ones.
//
//   node scripts/qa/trace-frames.mjs <file.trace.json> [--slow 34] [--top 12]
//
// A frame starts where the page's animation-frame callbacks run (`FireAnimationFrame`, the ones a
// rAF probe like perf-page.mjs's times) and ends where the next frame's start: the gap the probe
// counts. Each event's self time (less the events nested in it) goes to its phase. Layout or style
// asked for from script (nested in a script event) is also counted as "forced".
import * as fs from "node:fs";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { slow: { type: "string", default: "34" }, top: { type: "string", default: "12" } } });
const file = positionals[0];
if (!file) throw new Error("usage: trace-frames.mjs <file.trace.json> [--slow 34] [--top 12]");
const raw = JSON.parse(fs.readFileSync(file, "utf8"));
const events = Array.isArray(raw) ? raw : raw.traceEvents;
const slowMs = Number(values.slow);
const top = Number(values.top);

const PHASE = new Map(
  Object.entries({
    script: ["FunctionCall", "EvaluateScript", "TimerFire", "FireAnimationFrame", "EventDispatch", "RunMicrotasks", "FireIdleCallback", "v8.callFunction", "v8.run", "V8.Execute", "v8.compile", "v8.compileModule", "V8.DeserializeContext", "XHRReadyStateChange", "XHRLoad", "SerializedScriptValueFactory::create", "SerializedScriptValueFactory::deserialize", "ResourceReceivedData", "IntersectionObserverController::computeIntersections", "ParseHTML", "HandlePostMessage"],
    style: ["UpdateLayoutTree", "RecalculateStyles", "Document::recalcStyle", "Document::rebuildLayoutTree", "Document::updateStyleInvalidationIfNeeded", "ParseAuthorStyleSheet", "InvalidateLayout", "ScheduleStyleRecalculation"],
    layout: ["Layout", "UpdateLayerTree", "LocalFrameView::performLayout", "InlineNode::ShapeTextIncludingFirstLine", "Document::UpdateStyleAndLayout", "Blink.ForcedStyleAndLayout.UpdateTime", "IntersectionObserverController::computeIntersections::Layout"],
    paint: ["PrePaint", "Paint", "Blink.PrePaint.UpdateTime", "CullRectUpdate", "Blink.Paint.UpdateTime", "PaintImage", "UpdateLayer", "PaintSetup", "Decode Image", "Draw LazyPixelRef"],
    composite: ["Commit", "CompositeLayers", "PaintArtifactCompositor::Update", "Blink.CompositingInputs.UpdateTime", "Blink.CompositingCommit.UpdateTime", "Layerize", "ProxyMain::BeginMainFrame::commit", "LayerTreeHost::UpdateLayers"],
    gc: ["MinorGC", "MajorGC", "V8.GCScavenger", "V8.GCCompactor", "V8.GCFinalizeMC", "V8.GCIncrementalMarking", "BlinkGC.AtomicPhase", "ThreadState::performIdleLazySweep", "V8.GC_MC_BACKGROUND_EVACUATE_COPY", "CppGC.IncrementalSweep"],
  }).flatMap(([phase, names]) => names.map((name) => [name, phase])),
);
const phaseOf = (name) => PHASE.get(name) ?? (name.startsWith("V8.GC") || name.startsWith("BlinkGC") || name.startsWith("CppGC") ? "gc" : name.startsWith("v8.") || name.startsWith("V8.") ? "script" : "other");
const PHASES = ["script", "style", "layout", "paint", "composite", "gc", "other"];

const mains = events.filter((event) => event.ph === "M" && event.name === "thread_name" && event.args?.name === "CrRendererMain");
// The page's renderer: the main thread with the most animation frames.
const frameCount = (main) => events.filter((event) => event.name === "FireAnimationFrame" && event.pid === main.pid && event.tid === main.tid).length;
const main = mains.toSorted((a, b) => frameCount(b) - frameCount(a))[0];
if (!main) throw new Error("no renderer main thread in the trace");
const spans = events.filter((event) => event.ph === "X" && event.pid === main.pid && event.tid === main.tid && typeof event.dur === "number").toSorted((a, b) => a.ts - b.ts || b.dur - a.dur);

// Frame starts: the first animation-frame callback of each batch (callbacks of one frame run back to back).
const fired = spans.filter((event) => event.name === "FireAnimationFrame");
const starts = [];
for (const event of fired) if (starts.length === 0 || event.ts - starts.at(-1).end > 2000) starts.push({ ts: event.ts, end: event.ts + event.dur });
else starts.at(-1).end = Math.max(starts.at(-1).end, event.ts + event.dur);
if (starts.length < 3) throw new Error(`only ${starts.length} animation frames in the trace`);

// Self time per event, with the stack's names (for "forced" and for the functions under script).
const stack = [];
const items = [];
for (const event of spans) {
  while (stack.length > 0 && stack.at(-1).end <= event.ts) stack.pop();
  const item = { ts: event.ts, name: event.name, self: event.dur, phase: phaseOf(event.name), forced: false, label: event.args?.data?.functionName || event.args?.data?.url?.split("/").at(-1) || "" };
  const parent = stack.at(-1);
  if (parent !== undefined) parent.item.self -= event.dur;
  if ((item.phase === "layout" || item.phase === "style") && stack.some((entry) => entry.item.phase === "script")) item.forced = true;
  items.push(item);
  stack.push({ end: event.ts + event.dur, item });
}

const frames = [];
let at = 0;
for (let index = 0; index + 1 < starts.length; index += 1) {
  const [from, to] = [starts[index].ts, starts[index + 1].ts];
  const frame = { from, ms: (to - from) / 1000, phase: Object.fromEntries(PHASES.map((phase) => [phase, 0])), forced: 0, byName: new Map() };
  while (at < items.length && items[at].ts < from) at += 1;
  for (let cursor = at; cursor < items.length && items[cursor].ts < to; cursor += 1) {
    const item = items[cursor];
    frame.phase[item.phase] += item.self / 1000;
    if (item.forced) frame.forced += item.self / 1000;
    const key = item.label ? `${item.name} ${item.label}` : item.name;
    frame.byName.set(key, (frame.byName.get(key) ?? 0) + item.self / 1000);
  }
  frames.push(frame);
}

const r = (ms) => Math.round(ms * 10) / 10;
const sum = (list, pick) => list.reduce((total, frame) => total + pick(frame), 0);
const report = (title, list) => {
  console.log(`\n${title}: ${list.length} frames, ${r(sum(list, (frame) => frame.ms))} ms`);
  if (list.length === 0) return;
  const busy = sum(list, (frame) => PHASES.reduce((total, phase) => total + frame.phase[phase], 0));
  console.log(`  main thread busy ${r(busy)} ms (${Math.round((busy / sum(list, (frame) => frame.ms)) * 100)}%), per frame ${r(busy / list.length)} ms`);
  for (const phase of PHASES) console.log(`  ${phase.padEnd(9)} ${String(r(sum(list, (frame) => frame.phase[phase]))).padStart(8)} ms  ${String(r(sum(list, (frame) => frame.phase[phase]) / list.length)).padStart(6)} ms/frame`);
  console.log(`  forced (style/layout asked by script) ${r(sum(list, (frame) => frame.forced))} ms`);
  const names = new Map();
  for (const frame of list) for (const [name, ms] of frame.byName) names.set(name, (names.get(name) ?? 0) + ms);
  console.log("  top events by self time:");
  for (const [name, ms] of [...names].toSorted((a, b) => b[1] - a[1]).slice(0, top)) console.log(`    ${String(r(ms)).padStart(8)} ms  ${name}`);
};

const gaps = frames.map((frame) => frame.ms).toSorted((a, b) => a - b);
const q = (p) => gaps[Math.min(gaps.length - 1, Math.floor(p * gaps.length))];
console.log(`${file}\nframes ${frames.length}, gap p50 ${r(q(0.5))} ms, p95 ${r(q(0.95))} ms, max ${r(gaps.at(-1))} ms; over ${slowMs} ms: ${frames.filter((frame) => frame.ms > slowMs).length}`);
report("all frames", frames);
report(`frames over ${slowMs} ms`, frames.filter((frame) => frame.ms > slowMs));

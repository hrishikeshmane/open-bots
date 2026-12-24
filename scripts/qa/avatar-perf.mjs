#!/usr/bin/env node
// What the avatars' animation costs in the running app: a roster of Bots with one chat open, in one
// paired headless Chrome, measured with the animation on and off in alternating runs. "Off" blocks
// the player's script (the avatars stay their still drawing; nothing else in the app changes), so
// the difference is the animation alone. Seed the Bots first (scripts/qa/bots-scale.ts) and serve
// the production build (dev React is several times slower).
//
//   node scripts/qa/avatar-perf.mjs --slug crew-01 [--web-port N] [--runs 5] [--ms 8000] [--out file.json]
//   node scripts/qa/avatar-perf.mjs --slug crew-01 --cpu-profile [--only reply]   (where the script time goes)
//   node scripts/qa/avatar-perf.mjs --slug crew-01 --paint [--only idle,picker]       (adds paint and raster time)
//
// Scenarios: `idle` (the roster and an open chat with its panel, at rest), `reply` (the same while
// a fake-agent reply streams: `/slow`), `all-in-view` (a window tall enough to show every row), and
// `picker`, only when `--only` names it (Bot settings over the chat with the avatar picker open).
// Per run: frame intervals from requestAnimationFrame (median, p95, worst, frames over 25 ms),
// long tasks (over 50 ms), main-thread script, style and layout time (Performance.getMetrics), and
// how many avatars had a player and how many frames they drew (so "on" is known to have animated
// and "off" not to have). `--paint` also traces each window (`devtools.timeline`) and sums the
// main thread's Paint events (`paintMs`) and the raster workers' RasterTask events (`rasterMs`);
// tracing has a small cost of its own, so compare `--paint` runs only with `--paint` runs.
import "../lib/privateHome.mjs";

import * as fs from "node:fs";
import * as os from "node:os";
import { parseArgs } from "node:util";

import { launchChrome } from "./cdp.mjs";
import { assertPort, pairingLink } from "./roster-lib.mjs";
import { devRoot } from "../lib/ownHome.mjs";

// The stack that is already up: the dev root's, unless one is named.
process.env.OPEN_BOTS_DEV_DIR ||= devRoot();

const { values } = parseArgs({
  options: {
    slug: { type: "string" },
    "web-port": { type: "string", default: process.env.OPEN_BOTS_WEB_PORT ?? "5175" },
    runs: { type: "string", default: "5" },
    ms: { type: "string", default: "8000" },
    only: { type: "string" },
    out: { type: "string" },
    paint: { type: "boolean", default: false },
    // Instead of the runs: one window of the first scenario with the animation on, under V8's CPU
    // sampler, printing where the script time went. A profiled run is slower: never report its timings.
    "cpu-profile": { type: "boolean", default: false },
  },
});
if (!values.slug) throw new Error("--slug is required (a Bot whose chat to open)");
assertPort(values["web-port"]);
const web = `http://127.0.0.1:${values["web-port"]}`;
const runs = Number(values.runs);
const ms = Number(values.ms);
const sleep = (time) => new Promise((resolve) => setTimeout(resolve, time));

const SCENARIOS = [
  { name: "idle", width: 1440, height: 900, reply: false },
  { name: "reply", width: 1440, height: 900, reply: true },
  { name: "all-in-view", width: 1440, height: 2600, reply: false },
  { name: "picker", width: 1440, height: 900, reply: false, picker: true, optIn: true },
].filter((scenario) => (values.only ? values.only.split(",").includes(scenario.name) : !scenario.optIn));

/** In the page: frame intervals, long tasks and the avatars' drawn frames over `ms`. */
const sample = (time) => `new Promise((resolve) => {
  const frames = [];
  const tasks = [];
  let drawn = 0;
  const observer = new PerformanceObserver((list) => tasks.push(...list.getEntries().map((entry) => entry.duration)));
  try { observer.observe({ type: "longtask" }); } catch {}
  const stages = [...document.querySelectorAll("[data-avatar-stage]")];
  const mutations = new MutationObserver((records) => { drawn += records.length; });
  for (const stage of stages) mutations.observe(stage, { subtree: true, attributes: true });
  const begin = performance.now();
  let last = begin;
  const tick = (now) => {
    frames.push(now - last);
    last = now;
    if (now - begin < ${time}) return requestAnimationFrame(tick);
    observer.disconnect();
    mutations.disconnect();
    const sorted = frames.slice(1).toSorted((a, b) => a - b);
    const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
    resolve(JSON.stringify({
      frames: sorted.length,
      medianMs: +at(0.5).toFixed(2),
      p95Ms: +at(0.95).toFixed(2),
      worstMs: +sorted.at(-1).toFixed(1),
      over25: sorted.filter((value) => value > 25).length,
      longTasks: tasks.length,
      longTaskMs: Math.round(tasks.reduce((sum, value) => sum + value, 0)),
      avatars: document.querySelectorAll("[data-avatar-shape]").length,
      players: stages.filter((stage) => stage.querySelector("svg")).length,
      attributeWrites: drawn,
      states: Object.fromEntries(Object.entries(Object.groupBy([...document.querySelectorAll("[data-avatar-state]")], (element) => element.dataset.avatarState)).map(([state, list]) => [state, list.length])),
    }));
  };
  requestAnimationFrame(tick);
})`;

const chrome = await launchChrome({ timeoutMs: 60_000 });
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => process.exit(128 + os.constants.signals[signal]));
const page = await chrome.newPage({ width: 1440, height: 900, dark: true });
await page.send("Network.enable");
await page.send("Performance.enable");
await page.goto(pairingLink(values["web-port"]));
await page.waitFor("[data-testid=roster-row]");

if (values["cpu-profile"]) {
  const scenario = SCENARIOS[0];
  await page.send("Emulation.setDeviceMetricsOverride", { width: scenario.width, height: scenario.height, deviceScaleFactor: 1, mobile: false });
  await page.goto(`${web}/bots/${values.slug}`);
  await page.waitFor("[data-testid=composer-input]");
  await page.evaluate(`(() => { if (!document.querySelector("[data-testid=bot-panel]")) document.querySelector("[data-testid=chat-pill-toggle]")?.click(); return true; })()`);
  await sleep(3000);
  await page.send("Profiler.enable");
  await page.send("Profiler.setSamplingInterval", { interval: 200 });
  await page.send("Profiler.start");
  const sampled = JSON.parse(await page.evaluate(sample(ms)));
  const { profile } = await page.send("Profiler.stop");
  const self = new Map();
  const byId = new Map(profile.nodes.map((node) => [node.id, node]));
  profile.samples.forEach((id, index) => {
    const frame = byId.get(id).callFrame;
    const key = `${frame.functionName || "(anonymous)"} ${frame.url.split("/").at(-1).replace(/-[\w-]{8}\.js$/, ".js")}`;
    self.set(key, (self.get(key) ?? 0) + (profile.timeDeltas[index] ?? 0) / 1000);
  });
  const rows = [...self].toSorted((a, b) => b[1] - a[1]).slice(0, 14).map(([name, time]) => ({ function: name, selfMs: +time.toFixed(1) }));
  console.table(rows);
  console.log(JSON.stringify({ windowMs: ms, players: sampled.players, attributeWrites: sampled.attributeWrites }));
  await chrome.close();
  process.exit(0);
}

const metrics = async () => Object.fromEntries((await page.send("Performance.getMetrics")).metrics.map((metric) => [metric.name, metric.value]));
/** With --paint: runs `during` under a devtools.timeline trace; Paint and RasterTask time in ms. */
const traced = async (during) => {
  if (!values.paint) return { value: await during(), paint: {} };
  const events = [];
  const off = page.on((message) => {
    if (message.method === "Tracing.dataCollected") events.push(...message.params.value);
  });
  const complete = new Promise((resolve) => {
    const stop = page.on((message) => {
      if (message.method === "Tracing.tracingComplete") resolve(stop());
    });
  });
  await page.send("Tracing.start", { traceConfig: { includedCategories: ["devtools.timeline", "disabled-by-default-devtools.timeline"] }, transferMode: "ReportEvents" });
  const value = await during();
  await page.send("Tracing.end");
  await complete;
  off();
  const total = (name) => Math.round(events.filter((event) => event.name === name && event.ph === "X").reduce((sum, event) => sum + (event.dur ?? 0), 0) / 1000);
  return { value, paint: { paintMs: total("Paint"), rasterMs: total("RasterTask") } };
};
const results = [];
for (const scenario of SCENARIOS) {
  await page.send("Emulation.setDeviceMetricsOverride", { width: scenario.width, height: scenario.height, deviceScaleFactor: 1, mobile: false });
  for (let run = 0; run < runs; run += 1) {
    // Alternate, and swap which side goes first each run, so warm-up and drift favour neither.
    for (const animation of run % 2 === 0 ? ["on", "off"] : ["off", "on"]) {
      await page.send("Network.setBlockedURLs", { urls: animation === "off" ? ["*lottie-light*"] : [] });
      await page.goto(`${web}/bots/${values.slug}${scenario.picker ? "/edit" : ""}`);
      await page.waitFor(scenario.picker ? "[data-testid=avatar-button]" : "[data-testid=composer-input]");
      if (scenario.picker) {
        await page.click("[data-testid=avatar-button]");
        await page.waitFor("[data-testid=avatar-picker]");
      }
      // (An expression that yields a DOM node cannot be returned by value: yield a boolean.)
      if (!scenario.picker) await page.evaluate(`(() => { if (!document.querySelector("[data-testid=bot-panel]")) document.querySelector("[data-testid=chat-pill-toggle]")?.click(); return true; })()`);
      await sleep(3000);
      if (scenario.reply) {
        // A script's click() does not focus a textarea in headless Chrome: focus it, or the text goes nowhere.
        await page.evaluate(`(document.querySelector("[data-testid=composer-input]").focus(), true)`);
        await page.send("Input.insertText", { text: `/slow run ${run} ${animation}` });
        await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
        await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
        await sleep(800);
      }
      const before = await metrics();
      const { value: sampled, paint } = await traced(async () => JSON.parse(await page.evaluate(sample(ms))));
      const after = await metrics();
      const spent = (name) => Math.round((after[name] - before[name]) * 1000);
      results.push({ scenario: scenario.name, animation, run, ...sampled, scriptMs: spent("ScriptDuration"), styleMs: spent("RecalcStyleDuration"), layoutMs: spent("LayoutDuration"), taskMs: spent("TaskDuration"), ...paint, consoleErrors: page.consoleErrors.length });
      if (scenario.reply) await sleep(4000);
    }
  }
}
await chrome.close();

const median = (list) => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)];
const range = (list) => `${Math.min(...list)}–${Math.max(...list)}`;
const summary = [];
for (const scenario of SCENARIOS) {
  for (const animation of ["on", "off"]) {
    const rows = results.filter((row) => row.scenario === scenario.name && row.animation === animation);
    const of = (key) => rows.map((row) => row[key]);
    summary.push({
      scenario: scenario.name,
      animation,
      runs: rows.length,
      players: `${median(of("players"))} of ${median(of("avatars"))}`,
      attributeWrites: median(of("attributeWrites")),
      frames: median(of("frames")),
      medianFrameMs: median(of("medianMs")),
      p95FrameMs: `${median(of("p95Ms"))} (${range(of("p95Ms"))})`,
      worstFrameMs: `${median(of("worstMs"))} (${range(of("worstMs"))})`,
      framesOver25ms: `${median(of("over25"))} (${range(of("over25"))})`,
      longTasks: `${median(of("longTasks"))} (${range(of("longTasks"))})`,
      scriptMs: `${median(of("scriptMs"))} (${range(of("scriptMs"))})`,
      styleMs: `${median(of("styleMs"))} (${range(of("styleMs"))})`,
      taskMs: `${median(of("taskMs"))} (${range(of("taskMs"))})`,
      ...(values.paint ? { paintMs: `${median(of("paintMs"))} (${range(of("paintMs"))})`, rasterMs: `${median(of("rasterMs"))} (${range(of("rasterMs"))})` } : {}),
      consoleErrors: Math.max(...of("consoleErrors")),
    });
  }
}
const report = { windowMs: ms, load: os.loadavg().map((value) => +value.toFixed(1)), cores: os.cpus().length, summary, runs: results };
if (values.out) fs.writeFileSync(values.out, `${JSON.stringify(report, null, 2)}\n`);
console.table(summary);

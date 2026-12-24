#!/usr/bin/env node
// OpenBots' web app against the reference web app the server ships with, on ONE private stack and
// the SAME data: the pinned server (this checkout's launcher, its own state dir and ports, the fake
// agent; ports 3773/3774 and the shared dev stack are never touched) serves its own web client from
// its release archive, and each bot-web build is served beside it by the launcher's static handler.
// Every build gets its own headless Chrome, paired once; runs are interleaved (reference, build,
// reference, build …) so the machine's noise favours neither. Median and range over --runs.
//
//   node scripts/qa/perf.ts --bots 30 --only load --runs 1 --profiles fast --keep-running   (seeds once)
//   node scripts/qa/perf-vs-t3.ts [--runs 3] [--only start,load,routes,switch,settings,sidebar,typing,idle (the default), or panel]
//     [--web openbots=apps/bot-web/dist] [--web before=DIR …] [--memory-ms 600000] [--out DIR] [--keep-running]
//   add `memory` to --only for ten minutes of use per run (every build at once, in its own Chrome).
//   --net MBPS,RTT_MS: the load and routes rows over an emulated link (a phone on a remote link),
//     e.g. --net 20,40; loopback otherwise, where bytes cost only parse time.
//   --reduced-motion: every page as a person with "reduce motion" on sees it (no avatar players).
//   --cpu-profile DIR: a V8 CPU profile of each app's typing pass (`<label>-typing-<run>.cpuprofile`).
//   --load-profile DIR: a V8 CPU profile of each cold and warm chat load, from the page's first script
//     to the typeable mark (`<label>-load-<cold|warm>-<run>.cpuprofile`; scripts/qa/perf-profile.mjs reads
//     it). The profiler costs time: the load rows of that run are not results.
//
// The seed is perf.ts's (`<state>/perf-seed.json`: chats of 6, 200 and 2,000 messages, 30 Bots with
// `--bots 30`); this script reads it and never writes a turn, so both apps see the same chats.
//
// Rows (times in ms from navigation start or from the tap):
//   load      cold (no HTTP cache, no Cache Storage, no service worker, no IndexedDB: a first visit
//             after pairing) and warm (a reload) of the 200-message chat: first contentful paint, the
//             sidebar's first row, the chat's last message in view, typeable (the first frame with
//             the composer on screen, enabled and focusable AND the last message in view: the chat a
//             person can type in), interactive (no long task for 1 s after that), long task time;
//             JavaScript fetched (files, decoded and transferred kB: all of it, and what had arrived
//             by the typeable mark) and script time on the main thread (Performance.getMetrics).
//   routes    a cold load of home and of Settings: the same JavaScript counters, and time to content.
//   switch    a tap on the sidebar row of the other of two chats (6 and 200 messages) until its last
//             message is in view; the first open of the 2,000-message chat.
//   settings  a tap on Settings until its page shows: the first time in a page load, and again.
//   panel     (OpenBots builds only: the reference has no Bot panel) a tap on the chat's panel toggle
//             until the panel shows the Bot's name: right after a cold load of the chat (300 ms after
//             it could take typing, a script's click with no pointer before it), the same with a mouse
//             resting on the pill for 150 ms first, and 6 s after a load; then closed again.
//   sidebar   every one of the 30 rows in the DOM after a cold load; DOM nodes in the sidebar;
//             frames while the wheel scrolls it.
//   typing    40 keys into the composer of the open 200-message chat, 35 to 55 ms apart on a fixed
//             clock: key to next frame; the main thread's task, layout and style time, per key.
//   idle      30 s with the 200-message chat open and nothing happening: the page's main-thread time
//             per second, and the CPU of the server's processes and of the rest of the launcher's;
//             once per run, the same 30 s with no page open (the stack alone).
//   start     (once per run, not per build) `openbots stop`, then `openbots start`: the command's
//             own time, the server process start to its first answer, the control API's first answer.
//   walk      (only when named; needs a seed with perf.ts --chats N) 20 taps on 20 different Bots' rows,
//             each until that chat's last message is in view, no chat opened before; then the JS heap
//             and DOM nodes after a forced GC, against the page before the first tap.
//   memory    --memory-ms of use (switching chats, opening Settings, typing), then JS heap and DOM
//             nodes after a forced GC.
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

// @ts-ignore: plain JS launcher module
import { startStaticServer } from "../../apps/openbots/src/static.mjs";
// @ts-ignore: plain JS helpers
import { launchChrome } from "./cdp.mjs";
// @ts-ignore: plain JS helpers
import { pageProbe } from "./perf-page.mjs";
// @ts-ignore: plain JS helpers
import { devRoot } from "../lib/ownHome.mjs";
import { launcherStatus } from "../lib/launcherStatus.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: process.env.OPEN_BOTS_WEB_PORT ?? "5434" },
    "t3-port": { type: "string", default: process.env.OPEN_BOTS_SERVER_PORT ?? "5423" },
    "control-port": { type: "string", default: process.env.OPEN_BOTS_CONTROL_PORT ?? "5429" },
    state: { type: "string", default: process.env.OPEN_BOTS_DEV_DIR ?? path.join(os.tmpdir(), "openbots-perf-state") },
    web: { type: "string", multiple: true },
    out: { type: "string", default: path.join(os.tmpdir(), "openbots-perf-vs") },
    runs: { type: "string", default: "3" },
    only: { type: "string", default: "start,load,routes,switch,settings,sidebar,typing,idle" },
    "memory-ms": { type: "string", default: "600000" },
    "idle-ms": { type: "string", default: "30000" },
    net: { type: "string" },
    "reduced-motion": { type: "boolean", default: false },
    "cpu-profile": { type: "string" },
    "load-profile": { type: "string" },
    "typing-mutations": { type: "boolean", default: false },
    "typing-trace": { type: "string" },
    "no-reference": { type: "boolean", default: false },
    "keep-running": { type: "boolean", default: false },
  },
});

const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const round = (value: number) => (Math.abs(value) >= 100 ? Math.round(value) : Math.round(value * 10) / 10);

for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own, the others the shared dev stack's)`);
}
const state = path.resolve(values.state!);
if (/[\\/]\.t3([\\/]|$)/.test(state)) throw new Error("never under ~/.t3");
// The shared dev stack's state dir is never a perf run's (its seed would land in the shared stack), under any spelling of it.
const real = (dir: string) => { try { return fs.realpathSync(dir); } catch { return path.resolve(dir); } };
if (real(state) === real(devRoot())) throw new Error("not the shared dev stack's state dir: give this run its own (--state, or OPEN_BOTS_DEV_DIR)");
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: state, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]! };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
const controlUrl = `http://127.0.0.1:${values["control-port"]}`;

type Seeded = { readonly slug: string; readonly threadId: string; readonly marker: string; readonly turns: number };
type Seed = { readonly environmentId: string; readonly bots: Record<"short" | "mid" | "long", Seeded>; readonly fillers: number; readonly homes?: ReadonlyArray<Seeded>; readonly sides?: ReadonlyArray<Seeded> };
const seedFile = path.join(state, "perf-seed.json");
if (!fs.existsSync(seedFile)) throw new Error(`no seed at ${seedFile}: run \`node scripts/qa/perf.ts --bots 30 --only load --runs 1 --profiles fast --state ${state}\` once`);
const seed = JSON.parse(fs.readFileSync(seedFile, "utf8")) as Seed;
const BOTS = seed.fillers + 3;

// ---- the two apps ------------------------------------------------------------------------------

/** What differs between the apps: where things are and what they are called. Everything timed is the same. */
type App = {
  readonly label: string;
  readonly origin: string;
  readonly pair: (link: string) => string;
  /** A selector: the app is up after pairing. */
  readonly ready: string;
  readonly chatPath: (bot: Seeded) => string;
  /** A selector every message of the open chat is inside (the reference app has one per message). */
  readonly feed: string;
  readonly sidebarRows: string;
  readonly sidebarScroller: string;
  readonly sidebar: string;
  readonly row: (bot: Seeded) => string;
  readonly composer: string;
  /** Before the timed tap on Settings (a menu to open), and the tap itself. */
  readonly settingsPrepare: string;
  readonly settingsTap: string;
  readonly settingsShown: string;
  readonly home: string;
};

const reference: App = {
  label: "reference",
  origin: t3Url,
  pair: (link) => `${t3Url}/pair#token=${/#token=([^&\s]+)/.exec(link)![1]}`,
  ready: `[data-testid="sidebar-row-card"]`,
  chatPath: (bot) => `/${seed.environmentId}/${bot.threadId}`,
  feed: `[data-timeline-root]`,
  sidebarRows: `document.querySelectorAll('[data-testid="sidebar-row-card"]')`,
  sidebarScroller: `document.querySelector('[data-sidebar="content"]')`,
  sidebar: `document.querySelector('[data-sidebar="sidebar"]')`,
  row: (bot) => `document.querySelector('[data-sidebar-row="${seed.environmentId}:${bot.threadId}"]')`,
  composer: `document.querySelector('[data-testid="composer-editor"]')`,
  settingsPrepare: "0",
  settingsTap: `document.querySelector('button[aria-label="Settings"]').click()`,
  settingsShown: `location.pathname.startsWith("/settings") && !!document.querySelector('[data-slot="settings-row"]')`,
  home: "/",
};

const botWeb = (label: string, origin: string): App => ({
  label,
  origin,
  pair: (link) => link.replace(/^http:\/\/127\.0\.0\.1:\d+/, origin),
  ready: `[data-testid="app-shell"]`,
  chatPath: (bot) => `/bots/${bot.slug}`,
  feed: `[data-testid="main-pane"] [data-testid="chat-feed"]`,
  sidebarRows: `document.querySelectorAll('[data-testid="roster-row"], [data-testid="roster-pin"]')`,
  sidebarScroller: `document.querySelector('[data-testid="roster"]')`,
  sidebar: `document.querySelector('[data-testid="sidebar"]')`,
  row: (bot) => `(() => { const row = document.querySelector('[data-testid="roster-row"][data-slug="${bot.slug}"], [data-testid="roster-pin"][data-slug="${bot.slug}"]'); return row ? (row.matches('a') ? row : row.querySelector('a')) : null; })()`,
  composer: `document.querySelector('[data-testid="main-pane"] [data-testid="composer-input"]')`,
  settingsPrepare: `document.querySelector('[data-testid="account-button"]').click()`,
  settingsTap: `document.querySelector('[data-testid="account-settings"]').click()`,
  settingsShown: `location.pathname.startsWith("/settings") && !!document.querySelector('[data-testid="settings-nav-item"]')`,
  home: "/",
});

/**
 * True in a frame in which the composer can take typing: in the page, on screen, not disabled,
 * read-only, inert or hidden from assistive tech, and focusable (a textarea or input, or an element
 * that is editable). Read without focusing it, so the check changes nothing on the page.
 */
const composerTypeable = (app: App) =>
  `(() => { const el = ${app.composer}; if (!el || !el.isConnected) return false; if (el.disabled || el.readOnly || el.getAttribute('aria-disabled') === 'true' || el.closest('[inert], [aria-hidden="true"]')) return false; if (!(el.matches('textarea, input') || el.isContentEditable) || el.getAttribute('tabindex') === '-1') return false; if (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false; const box = el.getBoundingClientRect(); return box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < innerHeight; })()`;

/** True in the frame in which the chat's newest message holding `marker` is inside the view. */
const lastMessageShown = (app: App, marker: string) =>
  `(() => { const found = document.evaluate(${JSON.stringify(`.//*[contains(., '${marker}')][not(*[contains(., '${marker}')])]`)}, document.body, null, 7, null); for (let index = found.snapshotLength - 1; index >= 0; index -= 1) { const hit = found.snapshotItem(index); if (!hit.closest(${JSON.stringify(app.feed)})) continue; const box = hit.getBoundingClientRect(); return box.height > 0 && box.bottom > 0 && box.top < innerHeight; } return false; })()`;

// ---- page helpers --------------------------------------------------------------------------------

type Page = Awaited<ReturnType<Awaited<ReturnType<typeof launchChrome>>["newPage"]>>;
type Flat = Record<string, number>;
type Watched = { marks: Record<string, number>; interactive: number; longTasks: number; longTaskMs: number; longestTask: number; timedOut: boolean };
let errors = 0;
const fail = (what: string) => {
  errors += 1;
  say(`ERROR ${what}`);
};
let shots = 0;
async function evidence(page: Page, app: App, what: string) {
  shots += 1;
  const file = path.join(path.resolve(values.out!), `timeout-${app.label}-${shots}.png`);
  await page.screenshot(file).catch(() => undefined);
  fail(`${app.label}: timed out waiting for ${what} at ${await page.evaluate("location.pathname").catch(() => "?")} (${file})`);
}

async function navigate(page: Page, url: string) {
  await page.evaluate("window.__old = true, 0").catch(() => 0);
  await page.goto(url, { wait: false });
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (await page.evaluate("!window.__old && !!window.__perf").catch(() => false)) return;
    await sleep(5);
  }
  throw new Error(`the page never started loading ${url}`);
}

const metrics = async (page: Page) => {
  const { metrics: list } = (await page.send("Performance.getMetrics")) as { metrics: Array<{ name: string; value: number }> };
  const get = (name: string) => (list.find((metric) => metric.name === name)?.value ?? 0) * 1000;
  return { task: get("TaskDuration"), script: get("ScriptDuration"), compile: get("V8CompileDuration"), layout: get("LayoutDuration"), style: get("RecalcStyleDuration") };
};
/**
 * JavaScript this page load fetched from its own origin (Resource Timing): files, decoded and
 * transferred kB; with `by`, only what had arrived by then (ms from navigation start).
 */
const jsFetched = (by = Infinity) =>
  `JSON.stringify(performance.getEntriesByType("resource").filter((entry) => entry.name.startsWith(location.origin) && /\\.m?js(\\?|$)/.test(new URL(entry.name).pathname) && entry.responseEnd <= ${Number.isFinite(by) ? by : "Infinity"}).reduce((sum, entry) => ({ files: sum.files + 1, decoded: sum.decoded + entry.decodedBodySize / 1024, transfer: sum.transfer + entry.transferSize / 1024 }), { files: 0, decoded: 0, transfer: 0 }))`;
const JS_FETCHED = jsFetched();

const link = values.net === undefined ? null : (([mbps, rtt]) => ({ mbps: Number(mbps), rtt: Number(rtt ?? 0) }))(values.net.split(","));
const loadRuns = new Map<string, number>();
/** A load of `pathname` that waits for `marks`; `cold` clears everything but the pairing first. */
async function load(page: Page, app: App, pathname: string, marks: Record<string, string>, cold: boolean, quietMs = 1000) {
  await page.goto("about:blank");
  if (cold) {
    await page.send("Network.clearBrowserCache");
    await page.send("Storage.clearDataForOrigin", { origin: app.origin, storageTypes: "indexeddb,cache_storage,service_workers" }).catch(() => undefined);
  }
  await sleep(200);
  const before = await metrics(page);
  if (link !== null) await page.send("Network.emulateNetworkConditions", { offline: false, latency: link.rtt, downloadThroughput: (link.mbps * 1e6) / 8, uploadThroughput: (link.mbps * 1e6) / 8 });
  await navigate(page, `${app.origin}${pathname}`);
  const profiling = values["load-profile"] !== undefined && pathname === app.chatPath(seed.bots.mid);
  if (profiling) {
    await page.send("Profiler.enable");
    await page.send("Profiler.setSamplingInterval", { interval: 200 });
    await page.send("Profiler.start");
  }
  const seen = JSON.parse(await page.evaluate(`window.__perf.watch(${JSON.stringify(marks)}, { quietMs: ${quietMs}, timeoutMs: 60000, since: 0 })`)) as Watched;
  if (profiling) {
    const { profile } = (await page.send("Profiler.stop")) as { profile: unknown };
    const dir = path.resolve(values["load-profile"]!);
    fs.mkdirSync(dir, { recursive: true });
    const key = `${app.label}-load-${cold ? "cold" : "warm"}`;
    loadRuns.set(key, (loadRuns.get(key) ?? 0) + 1);
    fs.writeFileSync(path.join(dir, `${key}-${loadRuns.get(key)}.cpuprofile`), JSON.stringify(profile));
  }
  if (seen.timedOut) await evidence(page, app, Object.keys(marks).filter((name) => !(name in seen.marks)).join(", ") || "quiet");
  if (link !== null) await page.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  const after = await metrics(page);
  // A navigation may move the page to a new renderer, whose counters start at zero.
  const delta = (key: keyof typeof after) => (after[key] >= before[key] ? after[key] - before[key] : after[key]);
  const js = JSON.parse(await page.evaluate(JS_FETCHED)) as { files: number; decoded: number; transfer: number };
  const typeableAt = seen.marks.typeable;
  const jsByTypeable = typeableAt === undefined ? null : (JSON.parse(await page.evaluate(jsFetched(typeableAt))) as { files: number; decoded: number; transfer: number });
  const paints = JSON.parse(await page.evaluate("JSON.stringify(window.__perf.paints)")) as Record<string, number>;
  return { seen, js, jsByTypeable, compile: delta("compile"), script: delta("script"), task: delta("task"), fcp: paints["first-contentful-paint"] ?? Number.NaN };
}

/** Starts a watch from now and runs `act` in the page; await the result. */
async function timed(page: Page, app: App, marks: Record<string, string>, act: string, quietMs = 300) {
  await page.evaluate(`(() => { window.__armed = window.__perf.watch(${JSON.stringify(marks)}, { quietMs: ${quietMs}, timeoutMs: 60000, since: performance.now() }); ${act}; return 0; })()`);
  const seen = JSON.parse(await page.evaluate("window.__armed")) as Watched;
  if (seen.timedOut) await evidence(page, app, Object.keys(marks).filter((name) => !(name in seen.marks)).join(", ") || "quiet");
  return seen;
}

const openChat = (page: Page, app: App, bot: Seeded) => timed(page, app, { shown: lastMessageShown(app, bot.marker) }, `${app.row(bot)}.click()`);

/**
 * Opens every seeded chat, untimed, until each opens at its newest message: a chat never read opens
 * at its "New" line instead, and every row here waits for the newest one (a person's history is
 * mostly read). Opening one marks it read a moment later, so a chat is looked at again until it
 * holds. The cold loads clear what this leaves in the browser; what is read stays read.
 */
async function readEveryChat(page: Page, app: App) {
  await navigate(page, `${app.origin}${app.chatPath(seed.bots.short)}`);
  // The sidebar's rows come a moment after the shell.
  await page.evaluate(`window.__perf.watch(${JSON.stringify({ rows: `${app.sidebarRows}.length >= ${BOTS}` })}, { quietMs: 300, timeoutMs: 60000, since: 0 })`);
  let unread = [seed.bots.mid, seed.bots.long, ...(seed.homes ?? []), seed.bots.short];
  for (let pass = 0; pass < 4 && unread.length > 0; pass += 1) {
    const left: Array<Seeded> = [];
    for (const bot of unread) {
      await page.evaluate(`(${app.row(bot)}.click(), 0)`);
      const seen = JSON.parse(await page.evaluate(`window.__perf.watch(${JSON.stringify({ shown: lastMessageShown(app, bot.marker) })}, { quietMs: 200, timeoutMs: 3000, since: performance.now() })`)) as Watched;
      if (seen.timedOut) left.push(bot);
    }
    unread = left;
  }
  if (unread.length > 0) throw new Error(`${app.label}: ${unread.length} chats never opened at their newest message (${unread[0]!.slug} first)`);
}

async function openChatPage(page: Page, app: App, bot: Seeded) {
  await navigate(page, `${app.origin}${app.chatPath(bot)}`);
  const seen = JSON.parse(await page.evaluate(`window.__perf.watch(${JSON.stringify({ shown: lastMessageShown(app, bot.marker), rows: `${app.sidebarRows}.length >= ${BOTS}` })}, { quietMs: 800, timeoutMs: 60000, since: 0 })`)) as Watched;
  if (seen.timedOut) await evidence(page, app, "the chat page");
}

const CODES: Record<string, [string, number, string | undefined]> = { Backspace: ["Backspace", 8, undefined] };
async function press(page: Page, key: string, modifiers = 0) {
  const [code, vk, text] = CODES[key] ?? [/^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : key === " " ? "Space" : "", key.toUpperCase().charCodeAt(0), key];
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: vk, modifiers, ...(text === undefined || modifiers !== 0 ? {} : { text }) });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk, modifiers });
}
async function clearComposer(page: Page, app: App) {
  await page.evaluate(`(() => { const el = ${app.composer}; el.focus(); if (el.select) el.select(); else document.getSelection().selectAllChildren(el); return 0; })()`);
  await press(page, "Backspace");
}

async function wheelOver(page: Page, element: string, ms: number) {
  const at = JSON.parse(await page.evaluate(`(() => { const r = ${element}.getBoundingClientRect(); return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2]); })()`)) as [number, number];
  const steps = Math.round(ms / 32);
  for (const delta of [120, -120]) {
    for (let index = 0; index < steps; index += 1) {
      await page.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: at[0], y: at[1], deltaX: 0, deltaY: delta });
      await sleep(16);
    }
  }
}
const afterGc = async (page: Page) => {
  await page.send("HeapProfiler.collectGarbage");
  const dom = (await page.send("Memory.getDOMCounters")) as { nodes: number };
  const heap = (await page.send("Runtime.getHeapUsage")) as { usedSize: number };
  return { nodes: dom.nodes, heapMB: heap.usedSize / 1048576 };
};

// ---- processes ----------------------------------------------------------------------------------

const TICK = 100; // USER_HZ on Linux
function children(): Map<number, Array<number>> {
  const map = new Map<number, Array<number>>();
  for (const name of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const stat = fs.readFileSync(`/proc/${name}/stat`, "utf8");
      const ppid = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
      map.set(ppid, [...(map.get(ppid) ?? []), Number(name)]);
    } catch {
      // gone
    }
  }
  return map;
}
function tree(root: number, map = children()): Array<number> {
  const out = [root];
  for (let index = 0; index < out.length; index += 1) out.push(...(map.get(out[index]!) ?? []));
  return out;
}
const cpuTicks = (pid: number) => {
  try {
    const fields = fs.readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1]!.split(" ");
    return Number(fields[11]) + Number(fields[12]);
  } catch {
    return 0;
  }
};
const cmdline = (pid: number) => {
  try {
    return fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").replace(/\0/g, " ");
  } catch {
    return "";
  }
};
// A stopped stack (a seed's `--keep-running` left, then stopped) reads as null, so the run starts it.
const supervisorPid = () => (launcherStatus((args) => openbots(...args)) as { supervisorPid: number | null }).supervisorPid;
/** The server's processes (the runtime's `t3` and what it started) and the rest of the launcher's. */
function stackProcesses() {
  const map = children();
  const supervisor = supervisorPid();
  if (supervisor === null) throw new Error("the stack is not running");
  const all = tree(supervisor, map);
  const serverRoot = all.find((pid) => /[\\/]runtime[\\/]t3-[^ ]*/.test(cmdline(pid)) && pid !== supervisor);
  const server = serverRoot === undefined ? [] : tree(serverRoot, map);
  return { server, launcher: all.filter((pid) => !server.includes(pid)), serverRoot };
}

async function ok(url: string) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
    return response.status < 500;
  } catch {
    return false;
  }
}

// ---- scenarios ----------------------------------------------------------------------------------

async function startScenario(): Promise<Flat> {
  openbots("stop");
  const started = Date.now();
  const command = (async () => {
    openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--no-web");
    return Date.now() - started;
  })();
  // execFileSync blocks this thread: the command's time is all we can see while it runs, so the
  // server's own start is read afterwards from its process start time and its log of readiness.
  const commandMs = await command;
  const { serverRoot } = stackProcesses();
  const bootTime = Number(/btime (\d+)/.exec(fs.readFileSync("/proc/stat", "utf8"))![1]);
  const startTicks = serverRoot === undefined ? Number.NaN : Number(fs.readFileSync(`/proc/${serverRoot}/stat`, "utf8").split(") ")[1]!.split(" ")[19]);
  const serverStartedAt = bootTime * 1000 + (startTicks / TICK) * 1000;
  // The command returns once the server answers; probe again to be sure, then take the time it did.
  for (let tries = 0; !(await ok(`${t3Url}/.well-known/t3/environment`)) && tries < 600; tries += 1) await sleep(50);
  return {
    "start: `openbots start` returns, server answering (ms)": commandMs,
    "start: launcher work before the server process (ms)": serverStartedAt - started,
    "start: server process start to answering (ms)": started + commandMs - serverStartedAt,
  };
}

async function loadScenario(page: Page, app: App): Promise<Flat> {
  const out: Flat = {};
  const bot = seed.bots.mid;
  for (const kind of ["cold", "warm"] as const) {
    const shown = lastMessageShown(app, bot.marker);
    const result = await load(page, app, app.chatPath(bot), { sidebar: `${app.sidebarRows}.length > 0`, chat: shown, typeable: `(${composerTypeable(app)}) && (${shown})` }, kind === "cold");
    const name = `load ${kind}, 200-message chat`;
    out[`${name}: first contentful paint (ms)`] = result.fcp;
    out[`${name}: sidebar's first row (ms)`] = result.seen.marks.sidebar ?? Number.NaN;
    out[`${name}: last message in view (ms)`] = result.seen.marks.chat ?? Number.NaN;
    out[`${name}: typeable, composer ready and last message in view (ms)`] = result.seen.marks.typeable ?? Number.NaN;
    out[`${name}: interactive (ms)`] = result.seen.interactive;
    out[`${name}: long task time (ms)`] = result.seen.longTaskMs;
    out[`${name}: JS files fetched (count)`] = result.js.files;
    out[`${name}: JS decoded (kB)`] = result.js.decoded;
    out[`${name}: JS transferred (kB)`] = result.js.transfer;
    // What the chat needed before a person could type in it (code fetched later, after the mark, is left out).
    out[`${name}: JS files fetched by typeable (count)`] = result.jsByTypeable?.files ?? Number.NaN;
    out[`${name}: JS decoded by typeable (kB)`] = result.jsByTypeable?.decoded ?? Number.NaN;
    if (kind === "cold") out[`${name}: JS transferred by typeable (kB)`] = result.jsByTypeable?.transfer ?? Number.NaN;
    out[`${name}: script (ms)`] = result.script;
    out[`${name}: main-thread tasks (ms)`] = result.task;
  }
  return out;
}

async function routesScenario(page: Page, app: App): Promise<Flat> {
  const out: Flat = {};
  for (const [route, pathname, marks] of [
    ["home", app.home, { content: `${app.sidebarRows}.length > 0` }],
    ["Settings", "/settings", { content: app.settingsShown }],
  ] as const) {
    const result = await load(page, app, pathname, marks, true);
    const name = `route ${route}, cold`;
    out[`${name}: content (ms)`] = result.seen.marks.content ?? Number.NaN;
    out[`${name}: interactive (ms)`] = result.seen.interactive;
    out[`${name}: JS files fetched (count)`] = result.js.files;
    out[`${name}: JS decoded (kB)`] = result.js.decoded;
    out[`${name}: script (ms)`] = result.script;
  }
  return out;
}

async function switchScenario(page: Page, app: App): Promise<Flat> {
  const out: Flat = {};
  const { short, mid, long } = seed.bots;
  await openChatPage(page, app, mid);
  const first = await openChat(page, app, short);
  out["open 6-message chat, first time (ms)"] = first.marks.shown ?? Number.NaN;
  const toMid: Array<number> = [];
  const toShort: Array<number> = [];
  for (let round = 0; round < 3; round += 1) {
    toMid.push((await openChat(page, app, mid)).marks.shown ?? Number.NaN);
    toShort.push((await openChat(page, app, short)).marks.shown ?? Number.NaN);
  }
  const median = (list: Array<number>) => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)]!;
  out["switch to the 200-message chat (ms)"] = median(toMid);
  out["switch to the 6-message chat (ms)"] = median(toShort);
  const longOpen = await openChat(page, app, long);
  out["open 2,000-message chat, first time (ms)"] = longOpen.marks.shown ?? Number.NaN;
  out["open 2,000-message chat, first time: long task time (ms)"] = longOpen.longTaskMs;
  return out;
}

async function settingsScenario(page: Page, app: App): Promise<Flat> {
  const out: Flat = {};
  const bot = seed.bots.mid;
  await openChatPage(page, app, bot);
  // "again" is in the same page load: back to the chat by the browser's Back, then the tap again.
  for (const time of ["first time", "again"] as const) {
    await page.evaluate(`(${app.settingsPrepare}, 0)`);
    await sleep(400);
    const seen = await timed(page, app, { shown: app.settingsShown }, app.settingsTap);
    out[`open Settings, ${time} (ms)`] = seen.marks.shown ?? Number.NaN;
    out[`open Settings, ${time}: long task time (ms)`] = seen.longTaskMs;
    await timed(page, app, { shown: lastMessageShown(app, bot.marker) }, "history.back()");
  }
  return out;
}

const PANEL_SHOWN = `(() => { const name = document.querySelector('[data-testid=bot-panel-name]'); return !!name && name.getBoundingClientRect().height > 0; })()`;
async function panelScenario(page: Page, app: App): Promise<Flat> {
  const out: Flat = {};
  const bot = seed.bots.mid;
  // A tap with no pointer before it (a script's click: the worst case), and a mouse that rests on the pill for 150 ms first, as a hand does.
  for (const [when, waitMs, hoverMs] of [["right after a cold load", 300, 0], ["right after a cold load, pointer on the pill 150 ms first", 150, 150], ["6 s after a cold load", 6000, 0]] as const) {
    const shown = lastMessageShown(app, bot.marker);
    // The panel starts closed: a stored "open" from an earlier pass is cleared with the rest of the origin's storage.
    await page.goto("about:blank");
    await page.send("Network.clearBrowserCache");
    await page.send("Storage.clearDataForOrigin", { origin: app.origin, storageTypes: "indexeddb,cache_storage,service_workers" }).catch(() => undefined);
    await navigate(page, `${app.origin}${app.chatPath(bot)}`);
    await page.evaluate(`(() => { try { localStorage.removeItem("openbots:details-open"); } catch {} return 0; })()`);
    const loaded = JSON.parse(await page.evaluate(`window.__perf.watch(${JSON.stringify({ typeable: `(${composerTypeable(app)}) && (${shown})` })}, { quietMs: 0, timeoutMs: 60000, since: 0 })`)) as Watched;
    if (loaded.timedOut) await evidence(page, app, "the chat before the panel");
    await sleep(waitMs);
    if (hoverMs > 0) {
      const [x, y] = JSON.parse(await page.evaluate(`(() => { const r = document.querySelector('[data-testid=chat-pill-toggle]').getBoundingClientRect(); return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2]); })()`)) as [number, number];
      await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
      await sleep(hoverMs);
    }
    const seen = await timed(page, app, { shown: PANEL_SHOWN }, `document.querySelector('[data-testid=chat-pill-toggle]').click()`);
    out[`open the Bot panel, ${when} (ms)`] = seen.marks.shown ?? Number.NaN;
    await page.evaluate(`(() => { document.querySelector('[data-testid=chat-pill-toggle]')?.click(); try { localStorage.removeItem("openbots:details-open"); } catch {} return 0; })()`);
  }
  return out;
}

async function sidebarScenario(page: Page, app: App): Promise<Flat> {
  const out: Flat = {};
  const result = await load(page, app, app.chatPath(seed.bots.short), { all: `${app.sidebarRows}.length >= ${BOTS}` }, true);
  out[`sidebar, cold load: all ${BOTS} rows in the DOM (ms)`] = result.seen.marks.all ?? Number.NaN;
  out["sidebar: DOM nodes"] = await page.evaluate(`${app.sidebar}.querySelectorAll('*').length`);
  await page.evaluate("window.__perf.framesStart(), 0");
  await wheelOver(page, app.sidebarScroller, 1500);
  const frames = JSON.parse(await page.evaluate("window.__perf.framesStop()")) as { p95: number; dropped: number };
  out["sidebar: scroll frame p95 (ms)"] = frames.p95;
  out["sidebar: scroll frames over 25 ms (count)"] = frames.dropped;
  return out;
}

const typingRuns = new Map<string, number>();
async function typingScenario(page: Page, app: App): Promise<Flat> {
  const bot = seed.bots.mid;
  await openChatPage(page, app, bot);
  await page.evaluate(`(() => { ${app.composer}.focus(); return 0; })()`);
  await page.evaluate("window.__perf.keysTake(), 0");
  const profiling = values["cpu-profile"] !== undefined;
  if (profiling) {
    await page.send("Profiler.enable");
    await page.send("Profiler.setSamplingInterval", { interval: 100 });
    await page.send("Profiler.start");
  }
  if (values["typing-mutations"]) {
    await page.evaluate(`(() => { const seen = new Map(); window.__typingMutations = seen; const name = (el) => el && el.nodeType === 1 ? el.tagName.toLowerCase() + (el.dataset?.testid ? "[" + el.dataset.testid + "]" : "") + (el.id ? "#" + el.id : "") : String(el?.nodeName); new MutationObserver((list) => { for (const m of list) { const key = m.type + " " + (m.attributeName ?? "") + " on " + name(m.target) + " < " + name(m.target.parentElement) + " < " + name(m.target.parentElement?.parentElement); seen.set(key, (seen.get(key) ?? 0) + 1); } }).observe(document, { subtree: true, attributes: true, childList: true, characterData: true }); return 0; })()`);
  }
  const traceEvents: Array<unknown> = [];
  let traceOff: (() => void) | null = null;
  if (values["typing-trace"]) {
    traceOff = page.on((message: { method: string; params: { value: Array<unknown> } }) => {
      if (message.method === "Tracing.dataCollected") traceEvents.push(...message.params.value);
    });
    await page.send("Tracing.start", { traceConfig: { includedCategories: ["devtools.timeline", "disabled-by-default-devtools.timeline", "disabled-by-default-devtools.timeline.invalidationTracking"] }, transferMode: "ReportEvents" });
  }
  const before = await metrics(page);
  // Keys go down on a person's clock, the same for every app: 35 to 55 ms apart from a fixed seed,
  // never "when the page has taken the last one". A key sent a fixed sleep after the page's ack
  // lands at the same point of the display's 16.7 ms tick every time, so whether its frame waits a
  // whole tick depended on how long the page took over the key before, not on what this key cost.
  const text = "the quick brown fox jumps over the lazy dog";
  const startedAt = Date.now();
  let due = 0;
  let jitter = 0x2545f491;
  for (const key of text.slice(0, 40)) {
    await sleep(Math.max(0, startedAt + due - Date.now()));
    await press(page, key);
    jitter = (Math.imul(jitter ^ (jitter >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0;
    due += 35 + (jitter % 21);
  }
  await sleep(200);
  const spent = await metrics(page);
  if (traceOff !== null) {
    const complete = new Promise<void>((resolve) => {
      const stop = page.on((message: { method: string }) => {
        if (message.method === "Tracing.tracingComplete") {
          stop();
          resolve();
        }
      });
    });
    await page.send("Tracing.end");
    await complete;
    traceOff();
    const dir = path.resolve(values["typing-trace"]!);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${app.label}-typing-trace.json`), JSON.stringify(traceEvents));
  }
  // What else is moving while typing (a running animation asks for frames of its own).
  if (values["typing-mutations"]) say(`  ${app.label} animations running: ${await page.evaluate(`JSON.stringify(document.getAnimations().filter((a) => a.playState === "running").map((a) => { const el = a.effect?.target; const name = el ? el.tagName.toLowerCase() + (el.dataset?.testid ? "[" + el.dataset.testid + "]" : "") + (el.getAttribute("class") ? "." + el.getAttribute("class").slice(0, 60) : "") : "?"; return (a.animationName ?? a.transitionProperty ?? a.constructor.name) + " " + (a.effect?.getTiming?.().iterations ?? "") + " on " + name; }).slice(0, 20))`)}`);
  if (values["typing-mutations"]) say(`  ${app.label} mutations while typing: ${await page.evaluate(`JSON.stringify([...window.__typingMutations].sort((a, b) => b[1] - a[1]).slice(0, 25))`)}`);
  if (profiling) {
    const { profile } = (await page.send("Profiler.stop")) as { profile: unknown };
    const dir = path.resolve(values["cpu-profile"]!);
    fs.mkdirSync(dir, { recursive: true });
    const name = `${app.label}-typing-${(typingRuns.get(app.label) ?? 0) + 1}.cpuprofile`;
    typingRuns.set(app.label, (typingRuns.get(app.label) ?? 0) + 1);
    fs.writeFileSync(path.join(dir, name), JSON.stringify(profile));
  }
  const keys = JSON.parse(await page.evaluate("window.__perf.keysTake()")) as { keys: number; p50: number; p95: number; max: number };
  await clearComposer(page, app);
  if (keys.keys < 30) fail(`${app.label}: only ${keys.keys} of 40 keys reached the composer`);
  const perKey = (ms: number) => Math.round((ms / Math.max(1, keys.keys)) * 100) / 100;
  return {
    "typing in the composer: key to frame p50 (ms)": keys.p50,
    "typing in the composer: key to frame p95 (ms)": keys.p95,
    "typing in the composer: keys seen (count)": keys.keys,
    // Everything on the main thread while typing (an idle page's own work included), per key.
    "typing in the composer: main-thread tasks per key (ms)": perKey(spent.task - before.task),
    "typing in the composer: layout per key (ms)": perKey(spent.layout - before.layout),
    "typing in the composer: style per key (ms)": perKey(spent.style - before.style),
  };
}

async function idleScenario(page: Page, app: App): Promise<Flat> {
  await openChatPage(page, app, seed.bots.mid);
  await sleep(3000);
  const ms = Number(values["idle-ms"]);
  const before = await metrics(page);
  const cpu = await stackCpu(ms);
  const after = await metrics(page);
  const perSecond = (delta: number) => delta / (ms / 1000);
  return {
    "idle, chat open: page main-thread time (ms per s)": perSecond(after.task - before.task),
    "idle, chat open: page script (ms per s)": perSecond(after.script - before.script),
    "idle, chat open: page style and layout (ms per s)": perSecond(after.style + after.layout - before.style - before.layout),
    "idle, chat open: server CPU (ms per s)": cpu.server,
    "idle, chat open: rest of the launcher CPU (ms per s)": cpu.launcher,
  };
}

/** CPU of the server's processes and the rest of the launcher's over `ms`, in ms per second. */
async function stackCpu(ms: number) {
  const { server, launcher } = stackProcesses();
  const ticks = (pids: Array<number>) => pids.reduce((sum, pid) => sum + cpuTicks(pid), 0);
  const before = { server: ticks(server), launcher: ticks(launcher) };
  await sleep(ms);
  const perSecond = (delta: number) => ((delta / TICK) * 1000) / (ms / 1000);
  return { server: perSecond(ticks(server) - before.server), launcher: perSecond(ticks(launcher) - before.launcher) };
}

async function stackIdle(): Promise<Flat> {
  await sleep(3000);
  const cpu = await stackCpu(Number(values["idle-ms"]));
  return { "idle, no page open: server CPU (ms per s)": cpu.server, "idle, no page open: rest of the launcher CPU (ms per s)": cpu.launcher };
}

const WALK = 20;
async function walkScenario(page: Page, app: App): Promise<Flat> {
  const homes = seed.homes ?? [];
  if (homes.length < WALK) throw new Error(`the walk needs ${WALK} Bots with a history: run \`node scripts/qa/perf.ts --bots 30 --chats 200 --only load --runs 1 --profiles fast --state ${state}\` once`);
  await openChatPage(page, app, seed.bots.short);
  const before = await afterGc(page);
  const times: Array<number> = [];
  let longest = 0;
  for (const bot of homes.slice(0, WALK)) {
    const seen = await openChat(page, app, bot);
    times.push(seen.marks.shown ?? Number.NaN);
    longest = Math.max(longest, seen.longestTask);
  }
  const after = await afterGc(page);
  const sorted = times.toSorted((a, b) => a - b);
  return {
    [`walk, ${WALK} different chats: a switch, median (ms)`]: sorted[WALK / 2]!,
    [`walk, ${WALK} different chats: a switch, slowest (ms)`]: sorted.at(-1)!,
    [`walk, ${WALK} different chats: longest main-thread task (ms)`]: longest,
    [`walk, ${WALK} different chats: JS heap after (MB)`]: after.heapMB,
    [`walk, ${WALK} different chats: JS heap growth (MB)`]: after.heapMB - before.heapMB,
    [`walk, ${WALK} different chats: DOM nodes after`]: after.nodes,
  };
}

async function memoryScenario(page: Page, app: App): Promise<Flat> {
  const { short, mid, long } = seed.bots;
  await openChatPage(page, app, mid);
  const start = await afterGc(page);
  const until = Date.now() + Number(values["memory-ms"]);
  let rounds = 0;
  while (Date.now() < until) {
    for (const bot of [short, long, mid]) await openChat(page, app, bot);
    await page.evaluate(`(${app.settingsPrepare}, 0)`);
    await sleep(300);
    await timed(page, app, { shown: app.settingsShown }, app.settingsTap);
    await page.evaluate("history.back(), 0");
    await page.evaluate(`window.__perf.watch(${JSON.stringify({ shown: lastMessageShown(app, mid.marker) })}, { quietMs: 300, timeoutMs: 60000, since: performance.now() })`);
    await page.evaluate(`(() => { ${app.composer}.focus(); return 0; })()`);
    for (const key of "a short note") await press(page, key);
    await clearComposer(page, app);
    rounds += 1;
  }
  const end = await afterGc(page);
  return { "memory after use: JS heap (MB)": end.heapMB, "memory after use: JS heap growth (MB)": end.heapMB - start.heapMB, "memory after use: DOM nodes": end.nodes, "memory after use: rounds of use (count)": rounds };
}

// ---- run ------------------------------------------------------------------------------------------

const only = new Set(values.only!.split(","));
const runs = Number(values.runs);
const builds = (values.web ?? [`openbots=${path.join(repo, "apps/bot-web/dist")}`]).map((entry, index) => {
  const at = entry.indexOf("=");
  if (at < 1) throw new Error("--web takes label=DIR");
  const root = path.resolve(entry.slice(at + 1));
  if (!fs.existsSync(path.join(root, "index.html"))) throw new Error(`no built web app at ${root}: run \`node scripts/ws.mjs build @open-bots/bot-web\` first`);
  return { label: entry.slice(0, at), root, port: Number(values["web-port"]) + 1 + index };
});
const apps: Array<App> = [...(values["no-reference"] ? [] : [reference]), ...builds.map((build) => botWeb(build.label, `http://127.0.0.1:${build.port}`))];
const collected = new Map<string, Map<string, Array<number>>>(apps.map((app) => [app.label, new Map()]));
collected.set("stack", new Map());
const add = (label: string, flat: Flat) => {
  const table = collected.get(label)!;
  for (const [key, value] of Object.entries(flat)) {
    if (Number.isNaN(value)) fail(`${label}: no value for "${key}"`);
    else table.set(key, [...(table.get(key) ?? []), value]);
  }
};
// A stopped run still closes its Chromes (cdp.mjs cleans up on exit, which a signal skips).
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => process.exit(130));
const loadNow = () => os.loadavg().map(round);
const loadStart = loadNow();
say(`load average at the start: ${loadStart.join(" / ")} (${os.cpus().length} cores); ${BOTS} Bots, ${BOTS + (seed.sides?.length ?? 0)} chats`);

const servers: Array<{ close: () => void }> = [];
const browsers: Array<{ app: App; chrome: Awaited<ReturnType<typeof launchChrome>>; page: Page }> = [];
let exitCode = 0;
try {
  if (supervisorPid() === null) openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--no-web");
  const t3Version = /server (\S+) at/.exec(openbots("status"))?.[1];
  for (const build of builds) {
    servers.push(await startStaticServer({ root: build.root, host: "127.0.0.1", port: build.port, config: { defaultServerUrl: t3Url, ...(t3Version ? { t3Version } : {}), allowAnyBotProvider: true, controlUrl } }));
  }
  for (const app of apps) {
    const chrome = await launchChrome({ timeoutMs: 200_000 });
    const page: Page = await chrome.newPage({ width: 1440, height: 900 });
    browsers.push({ app, chrome, page });
    await page.send("Performance.enable");
    if (values["reduced-motion"]) await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `(${pageProbe.toString()})()` });
    // A bot-web build's pairing allows its own origin at the launcher's control API.
    const port = app === reference ? values["web-port"]! : new URL(app.origin).port;
    const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", port))?.[0];
    if (!link) throw new Error("no pairing link");
    await page.goto(app.pair(link));
    await page.waitFor(app.ready, { timeout: 60_000 });
    await sleep(1500);
    await readEveryChat(page, app);
    await page.goto("about:blank");
  }
  for (let run = 0; run < runs; run += 1) {
    say(`run ${run + 1}/${runs} (load average ${loadNow().join(" / ")})`);
    if (only.has("start")) {
      for (const { page } of browsers) await page.goto("about:blank");
      add("stack", await startScenario());
    }
    if (only.has("idle")) {
      for (const { page } of browsers) await page.goto("about:blank");
      add("stack", await stackIdle());
    }
    for (const { app, page } of browsers) {
      say(`  ${app.label}`);
      if (only.has("load")) add(app.label, await loadScenario(page, app));
      if (only.has("routes")) add(app.label, await routesScenario(page, app));
      if (only.has("switch")) add(app.label, await switchScenario(page, app));
      if (only.has("walk")) add(app.label, await walkScenario(page, app));
      if (only.has("settings")) add(app.label, await settingsScenario(page, app));
      if (only.has("panel") && app !== reference) add(app.label, await panelScenario(page, app));
      if (only.has("sidebar")) add(app.label, await sidebarScenario(page, app));
      if (only.has("typing")) add(app.label, await typingScenario(page, app));
      // One app's page at a time: the other rests on about:blank, so the stack serves one client.
      if (only.has("idle")) add(app.label, await idleScenario(page, app));
      errors += await page.evaluate("window.__perf ? window.__perf.errors : 0").catch(() => 0);
      await page.goto("about:blank");
    }
    if (only.has("memory")) {
      say(`  memory: ${Math.round(Number(values["memory-ms"]) / 60000)} minutes of use, every app at once`);
      const results = await Promise.all(browsers.map(({ app, page }) => memoryScenario(page, app)));
      browsers.forEach(({ app }, index) => add(app.label, results[index]!));
      for (const { page } of browsers) await page.goto("about:blank");
    }
  }
  for (const { app, page } of browsers) {
    for (const text of page.consoleErrors.slice(0, 5)) say(`page error (${app.label}): ${text}`);
    errors += page.consoleErrors.length;
  }
} catch (error) {
  exitCode = 1;
  fail(String((error as Error)?.stack ?? error));
} finally {
  for (const { chrome } of browsers) await chrome.close();
  for (const server of servers) server.close();
  if (!values["keep-running"]) {
    try {
      openbots("stop");
    } catch {
      // already stopped
    }
  }
}

type Stat = { readonly median: number; readonly min: number; readonly max: number; readonly n: number };
const report: Record<string, Record<string, Stat>> = {};
for (const [label, table] of collected) {
  report[label] = Object.fromEntries(
    [...table].map(([key, list]) => {
      const sorted = list.toSorted((a, b) => a - b);
      return [key, { median: sorted[Math.floor(sorted.length / 2)]!, min: sorted[0]!, max: sorted.at(-1)!, n: sorted.length }];
    }),
  );
}
const loadEnd = loadNow();
fs.mkdirSync(path.resolve(values.out!), { recursive: true });
const file = path.join(path.resolve(values.out!), "perf-vs-t3.json");
fs.writeFileSync(file, `${JSON.stringify({ when: new Date().toISOString(), runs, bots: BOTS, chats: BOTS + (seed.sides?.length ?? 0), host: { cores: os.cpus().length, loadStart, loadEnd }, errors, report }, null, 2)}\n`);
const cell = (stat: Stat | undefined) => (stat === undefined ? "" : `${round(stat.median)} (${round(stat.min)}–${round(stat.max)})`);
const labels = apps.map((app) => app.label);
say(`\nmedian of ${runs} (range); load average ${loadStart.join(" / ")} at the start, ${loadEnd.join(" / ")} at the end`);
say(`| metric | ${labels.join(" | ")} | ${labels.length > 1 ? `${labels[1]} / ${labels[0]}` : ""} |`);
say(`| --- | ${labels.map(() => "---").join(" | ")} | --- |`);
const names = [...new Set(apps.flatMap((app) => Object.keys(report[app.label]!)))];
for (const name of names) {
  const stats = labels.map((label) => report[label]![name]);
  const [a, b] = stats;
  const ratio = a && b && a.median !== 0 ? `${round(b.median / a.median)}x${b.max < a.min || b.min > a.max ? "" : " (ranges overlap)"}` : "";
  say(`| ${name} | ${stats.map(cell).join(" | ")} | ${ratio} |`);
}
for (const [name, stat] of Object.entries(report.stack ?? {})) say(`| ${name} | ${cell(stat)} (the stack) | | |`);
say(`\nerrors: ${errors}; report: ${file}`);
process.exit(errors > 0 || exitCode !== 0 ? 1 : 0);

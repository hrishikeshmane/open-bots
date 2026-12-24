#!/usr/bin/env node
// What grows when OpenBots runs for hours: a soak on a PRIVATE stack (this checkout's launcher, a
// fresh state folder of the run's own, its own ports; never 3773/3774 or the shared 4773/4779/5174)
// with this checkout's fake agent (no model call), the built web app in headless Chrome, and steady,
// ordinary traffic for --minutes:
//   - six Bots; an owner message to one of them every 20 s (a reasoning line every fifth);
//   - two routines on a one-minute schedule (one says something, one NO_REPLY) firing by themselves;
//   - an approval card asked and answered every 2 min (Allow once and Deny in turn);
//   - a question card asked and answered every 3 min;
//   - a handoff every 4 min: sent on the owner's tap, answered, the answer sent back;
//   - a group chat of three Bots: a message every 3 min;
//   - a file attached (uploaded into a Bot's inbox, named in the message) every 5 min;
//   - Telegram (the stub Bot API, scripts/qa/stubs/telegram.mjs): an owner message in and its reply
//     out every 2 min; pushes go to a fake ntfy;
//   - in the tab: another Bot's chat or the group chat (a click on its row: no page load), the Bot
//     panel opened and closed, Settings opened and closed, the open chat scrolled up and back down
//     with the wheel, the Tasks page opened from the sidebar and its list scrolled down and back up,
//     the tab hidden for 30 s and shown again
//     (document.visibilityState as a person's switch of tabs makes it), and a second tab that
//     connects, stays 20 s and leaves every 10 min;
//   - Executor (the pinned managed one, its catalog pointed at a closed loopback port) when the
//     download cache has it (--no-executor leaves it out).
// Every --sample-seconds it appends one JSON line to DIR/samples.jsonl: per process role (the
// launcher, the server, the server's process launcher, the Executor sidecar and Executor, the
// agents and every other helper) RSS, open fds, children, threads and the count of processes; the
// launcher's CPU ms per second and its event-loop delay (a 250 ms probe of GET /v1/health: the
// longest answer in the window is the longest block, give or take the probe's own 1-2 ms); for the
// page (CDP, after a forced GC) JS heap, DOM nodes in and out of the document, event listeners,
// documents and the layout count; on disk bytes and files per folder of the state folder (and per
// folder in logs, t3home, control and the Bots' folders) and by kind (databases, WAL, logs, temp,
// set-aside); the sockets and listeners the stack's processes hold. DIR/summary.json and
// DIR/summary.md give, per number, first, last, min, max and the slope per hour over the last half
// of the run. Then `openbots stop`: no process, socket or lock may be left; a second start is timed
// against the first, and stopped.
//
//   node scripts/qa/soak.mjs --out DIR --state DIR [--minutes 30] [--sample-seconds 30] \
//     [--t3-port 7083 --control-port 7089 --web-port 7094 --executor-port 7085] [--no-executor] [--keep] \
//     [--at-minutes 1,20,60]
//
// --at-minutes: the summary's table of the page's JS heap after GC, its DOM nodes and the launcher's
// RSS in the first sample at or after each of those minutes (default 1, 20, 60).
//
// --state must not exist yet (or be empty) and be short (a Bot's temp root must fit a Unix socket
// path). Build the web app first (`node scripts/ws.mjs build @open-bots/bot-web`). The soak is one
// stack and one Chrome: a few percent of a core. docs/dev/qa.md "A soak: what grows over hours".
import "../lib/privateHome.mjs";

import { execFileSync, spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import { createRequire } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { Worker } from "node:worker_threads";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";

import { launchChrome } from "./cdp.mjs";
import { atMinutes, descendants, diskSummary, grows, latencyStats, parentMap, parseNetTcp, parseNetUnix, processSample, roleOf, socketSummary, summarize } from "./soak-lib.mjs";
import { startTelegramStub } from "./stubs/telegram.mjs";
import { realHome } from "../lib/ownHome.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    out: { type: "string" },
    state: { type: "string" },
    minutes: { type: "string", default: "30" },
    "sample-seconds": { type: "string", default: "30" },
    "t3-port": { type: "string", default: "7083" },
    "control-port": { type: "string", default: "7089" },
    "web-port": { type: "string", default: "7094" },
    "executor-port": { type: "string", default: "7085" },
    "no-executor": { type: "boolean", default: false },
    keep: { type: "boolean", default: false },
    "heap-snapshot-minutes": { type: "string" },
    "at-minutes": { type: "string", default: "1,20,60" },
  },
});
if (!values.out || !values.state) throw new Error("--out DIR and --state DIR are required");
const ports = { t3: Number(values["t3-port"]), control: Number(values["control-port"]), web: Number(values["web-port"]), executor: Number(values["executor-port"]) };
for (const port of Object.values(ports)) if (["3773", "3774", "4773", "4779", "5174"].includes(String(port))) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
const busy = execFileSync("ss", ["-ltn"], { encoding: "utf8" });
for (const port of Object.values(ports)) if (new RegExp(`:${port}\\s`).test(busy)) throw new Error(`port ${port} is in use; pick others`);
const dist = path.join(repo, "apps/bot-web/dist");
if (!fs.existsSync(path.join(dist, "index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
const state = path.resolve(values.state);
const home = realHome();
for (const live of [path.join(home, ".t3")]) if (state === live || state.startsWith(`${live}${path.sep}`) || live.startsWith(`${state}${path.sep}`)) throw new Error(`--state ${state} is inside or holds ${live}`);
if (fs.existsSync(state) && fs.readdirSync(state).length > 0) throw new Error(`--state ${state} is not empty: a soak starts from a fresh state folder`);
if (state.length > 60) throw new Error(`--state ${state} is too long (a Bot's temp root must fit a Unix socket path): use a short one`);
fs.mkdirSync(state, { recursive: true, mode: 0o700 });
const out = path.resolve(values.out);
fs.mkdirSync(out, { recursive: true });
const minutes = Number(values.minutes);
const sampleMs = Number(values["sample-seconds"]) * 1000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const logFile = fs.createWriteStream(path.join(out, "soak.log"), { flags: "a" });
const say = (text) => {
  const line = `[${new Date().toISOString()}] ${text}`;
  process.stdout.write(`${line}\n`);
  logFile.write(`${line}\n`);
};

// Effect from the adapter's own copy (one long session for the whole soak, as the web app keeps one).
const { Effect } = await import(pathToFileURL(createRequire(path.join(repo, "packages/t3-adapter/package.json")).resolve("effect")).href);

// ---- the stubs: Telegram and ntfy, on loopback ----------------------------------------------------
const RUN = crypto.randomBytes(4).toString("hex");
const BOT_ID = "7000005151";
const TOKEN = `${BOT_ID}:AAsoakTelegram${RUN}secret0123456789ab`;
const OWNER = 5151;
const tg = await startTelegramStub({ botToken: TOKEN, username: "soak_bot", name: "Chief", holdMs: 25_000 });
let pushes = 0;
const ntfy = http.createServer((request, response) => {
  request.resume();
  request.on("end", () => {
    pushes += 1;
    response.writeHead(200, { "content-type": "application/json" });
    response.end('{"id":"soak","event":"message"}');
  });
});
await new Promise((resolve) => ntfy.listen(0, "127.0.0.1", resolve));
const ntfyPort = ntfy.address().port;

// ---- the stack ------------------------------------------------------------------------------------
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: state, OPEN_BOTS_SERVER_PORT: String(ports.t3), OPEN_BOTS_CONTROL_PORT: String(ports.control), OPEN_BOTS_WEB_PORT: String(ports.web), OPEN_BOTS_DEV_TELEGRAM_TEST_SERVICE: tg.url };
for (const key of Object.keys(env)) if (/^OPEN_BOTS_(T3_HOME|SERVER_HOME|T3_PORT|DEV_SLACK_TEST_SERVICE)$/.test(key) || /^(ANTHROPIC_|CLAUDE_CODE_USE_|AWS_)/.test(key)) delete env[key];
const openbots = (...args) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const portArgs = ["--port", String(ports.t3), "--control-port", String(ports.control), "--web-port", String(ports.web)];
const timedStart = () => {
  const started = Date.now();
  openbots("start", ...portArgs, "--web-root", dist, "--quiet");
  return Date.now() - started;
};
const supervisorPid = () => Number(fs.readFileSync(path.join(state, "run", "supervisor.pid"), "utf8").trim());
const sidecarPid = () => {
  try {
    return Number(fs.readFileSync(path.join(state, "executor", "run", "sidecar.pid"), "utf8").trim());
  } catch {
    return null;
  }
};

say(`private stack: server :${ports.t3}, launcher API :${ports.control}, web :${ports.web}, Executor :${ports.executor} (state ${state}); stub Telegram ${tg.url}; ntfy :${ntfyPort}; ${minutes} min, a sample every ${sampleMs / 1000} s`);
// The very first start installs the server's runtime copy (once per version): stopped and started
// again, the timed start is a warm one, as every later start is.
const installStartMs = timedStart();
openbots("stop");
const firstStartMs = timedStart();
say(`first start (installs the runtime): ${installStartMs} ms; then a warm start: ${firstStartMs} ms`);
const t3Url = `http://127.0.0.1:${ports.t3}`;
const controlUrl = `http://127.0.0.1:${ports.control}`;
const controlToken = fs.readFileSync(path.join(state, "control", "token"), "utf8").trim();
const control = makeControlClient({ url: controlUrl, token: controlToken });
const api = async (method, route, body) => {
  const response = await fetch(`${controlUrl}${route}`, { method, headers: { authorization: `Bearer ${controlToken}`, ...(body === undefined ? {} : { "content-type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await response.text();
  try {
    return { status: response.status, body: JSON.parse(text) };
  } catch {
    return { status: response.status, body: text };
  }
};
const scopes = ["orchestration:read", "orchestration:operate", "providers:manage", "filesystem:read", "filesystem:write"];
const t3Options = () => ({ url: t3Url, token: JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))).token });

/** One long RPC session (reopened if the server ends it): `run(client => effect)`. */
let session = null;
const openSession = () =>
  new Promise((resolve, reject) => {
    let release = () => {};
    const done = withT3Script(t3Options(), (client) =>
      Effect.callback((resume) => {
        release = () => resume(Effect.void);
        resolve({ client, done, close: () => (release(), done.catch(() => undefined)) });
      }),
    );
    done.then(
      () => {
        if (session?.done === done) session = null;
      },
      (error) => {
        if (session?.done === done) session = null;
        reject(error);
      },
    );
  });
const run = async (body) => {
  for (let attempt = 0; ; attempt += 1) {
    session ??= await openSession();
    try {
      return await Effect.runPromise(body(session.client));
    } catch (error) {
      // A closed session fails every call: open a new one once.
      if (attempt === 0 && /closed|socket|disconnect|ECONNRESET|connection/i.test(String(error?.message ?? error))) {
        await session?.close();
        session = null;
        continue;
      }
      throw error;
    }
  }
};

const FAKE = { instanceId: "fake", model: "default" };
await withT3Script(t3Options(), (client) => client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts"), "--resume"] }));
const environmentId = (await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()).environmentId;
const listing = await control.listBots();
if (!listing.ok) throw new Error(`private control API: ${listing.error}`);

const BOTS = [
  ["chief", "Chief of Staff", "#7c6cf2", "squircle", "Plans the week and keeps the team moving."],
  ["writer", "Writer", "#2f9e8f", "circle", "Writes short, clear posts."],
  ["editor", "Editor", "#d9822b", "hexagon", "Tightens drafts and checks facts."],
  ["research", "Research Analyst", "#3f8fd2", "squircle", "Finds options and facts."],
  ["inbox", "Inbox Concierge", "#c2557a", "circle", "Keeps the inbox in order."],
  ["ops", "Ops", "#6b8e23", "hexagon", "Watches the routines and the computer."],
];
const homes = {};
const projects = {};
for (const [slug, name, color, shape, role] of BOTS) {
  const made = await control.createBotFolder(slug);
  if (!made.ok) throw new Error(`folder ${slug}: ${made.error}`);
  const workspaceRoot = made.value.path ?? path.join(listing.value.root, slug);
  const spec = { specVersion: 1, id: slug, version: "1.0.0", name, description: role, avatar: { shape, color }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa soak" } };
  const botJson = `${JSON.stringify(spec, null, 2)}\n`;
  const projectId = await run((client) => client.ensureProject({ workspaceRoot, title: name }));
  await run((client) => client.writeFile(workspaceRoot, "bot.json", botJson));
  await run((client) => client.writeFile(workspaceRoot, "AGENTS.md", `# ${name}\n\n${role}\n`));
  const threadId = await run((client) => client.launchThread({ projectId, title: name, model: FAKE, runtimeMode: "approval-required" }));
  await run((client) => client.pinThread(threadId));
  const stateJson = { ...botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec, model: FAKE, now: new Date().toISOString() })), generated: { "bot.json": integrityOf(botJson) } };
  const saved = await control.putBotState(slug, stateJson, { create: true });
  if (!saved.ok) throw new Error(`BotState ${slug}: ${saved.error}`);
  // Automatic work (routines, handoffs, the group chat, Telegram) is capped per day; a soak's day is busier than a person's.
  await control.putBotLimits(slug, { runsPerDay: 10_000 });
  homes[slug] = threadId;
  projects[slug] = projectId;
}
await control.ensureBotsProvider();
const pushOn = await control.saveNotifications({ enabled: true, server: `http://127.0.0.1:${ntfyPort}`, allowPrivateNetwork: true, topic: `openbots-soak-${RUN}`, privacy: "summary", quietHours: { enabled: false } });
if (!pushOn.ok) say(`push config: ${pushOn.error}`);

// Routines on a one-minute schedule (the fastest a person can pick is minutes; the soak's is the busiest).
const inline = (steps) => `/script ${JSON.stringify({ steps })}`;
for (const [slug, title, prompt] of [
  ["ops", "Heartbeat", inline([{ say: "NO_REPLY - all quiet" }])],
  ["research", "News check", inline([{ think: "Checking the feeds." }, { say: "Two new items: a pricing change and a release note." }])],
]) {
  await run((client) => client.upsertScheduledTask({ title, prompt, enabled: true, schedule: { type: "interval", everyMs: 60_000 }, projectId: projects[slug], threadId: homes[slug], model: FAKE }));
}

// A group chat of three.
let roomSlug = null;
const room = await control.rooms.create({ name: "Weekly plan", purpose: "Plan the week", bots: ["chief", "writer", "editor"], lead: "chief" });
if (room.ok) roomSlug = room.value.slug;
else say(`group chat: ${room.error}`);

// Telegram: the token, the Bot, a pairing code, the owner's /start, Confirm.
let telegramOn = false;
{
  const saved = await api("PUT", "/v1/channels/telegram/tokens", { botToken: TOKEN });
  const bound = await api("PUT", "/v1/channels/telegram", { botId: "chief", transitAccepted: true });
  const pairing = await api("POST", "/v1/channels/telegram/pairing", {});
  const view = async () => (await api("GET", "/v1/channels")).body?.surfaces?.find((surface) => surface.surface === "telegram");
  for (let tries = 0; tries < 60 && (await view())?.gateway?.state !== "running"; tries += 1) await sleep(500);
  tg.message({ from: OWNER, text: `/start ${pairing.body?.code}`, username: "the_owner" });
  for (let tries = 0; tries < 60 && (await view())?.pairing?.state !== "candidate"; tries += 1) await sleep(500);
  const confirmed = await api("POST", "/v1/channels/telegram/pairing/confirm", { userId: String(OWNER) });
  telegramOn = confirmed.status === 200;
  say(`telegram: token ${saved.status}, bound ${bound.status}, paired ${confirmed.status}`);
}

// Executor, when its pinned archive is in the download cache (never a download for the soak).
let executorOn = false;
if (!values["no-executor"]) {
  try {
    openbots("executor", "setup", "--executor-port", String(ports.executor), "--catalog-url", `http://127.0.0.1:${ports.executor + 1}/catalog`);
    openbots("executor", "start");
    executorOn = sidecarPid() !== null;
  } catch (error) {
    say(`Executor not started: ${String(error.stderr ?? error.message).trim().split("\n").at(-1)}`);
  }
}
say(`Executor: ${executorOn ? `on (sidecar ${sidecarPid()})` : "off"}`);

// ---- the tab ---------------------------------------------------------------------------------------
const web = `http://127.0.0.1:${ports.web}`;
const chrome = await launchChrome({ timeoutMs: 120_000 });
// Stopped by a signal, the soak closes its Chrome (cdp.mjs closes it on exit; a signal alone skips that) and says what it left running.
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => {
  say(`${signal}: closing Chrome; the stack stays up (stop it with \`openbots stop\` for ${state})`);
  chrome.close();
  process.exit(130);
});
const page = await chrome.newPage({ width: 1440, height: 900 });
const pairLink = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", String(ports.web)))?.[0];
if (!pairLink) throw new Error("no pairing link");
await page.goto(pairLink);
await page.waitFor("[data-testid=app-shell]", { timeout: 60_000 });
await page.goto(`${web}/bots/chief`);
await page.waitFor("[data-testid=chat-feed]", { timeout: 60_000 });
await page.send("Performance.enable", { timeDomain: "timeTicks" });
say("tab open on Chief of Staff's chat");

// ---- the sampler -----------------------------------------------------------------------------------
const seenPids = new Map(); // pid -> { role, startTicks }
// The probe runs in a worker thread (scripts/qa/soak-probe.mjs): the soak's own work (its /proc scan,
// its CDP calls) would otherwise show up as the launcher's delay. The soak's own delay is kept too.
const probeWorker = new Worker(new URL("./soak-probe.mjs", import.meta.url), { workerData: { url: controlUrl, token: controlToken } });
probeWorker.unref();
const takeProbe = () => new Promise((resolve) => { probeWorker.once("message", resolve); probeWorker.postMessage("take"); });
const ownDelay = monitorEventLoopDelay({ resolution: 10 });
ownDelay.enable();

const CLK_TCK = Number(spawnSync("getconf", ["CLK_TCK"], { encoding: "utf8" }).stdout.trim()) || 100;
let lastTicks = null;
const pageMetrics = async () => {
  try {
    await page.send("HeapProfiler.collectGarbage");
    const heap = await page.send("Runtime.getHeapUsage");
    const perf = Object.fromEntries((await page.send("Performance.getMetrics")).metrics.map((metric) => [metric.name, metric.value]));
    const counters = await page.send("Memory.getDOMCounters").catch(() => null);
    const inDocument = await page.evaluate("(() => { let n = 0; const walker = document.createTreeWalker(document, NodeFilter.SHOW_ALL); while (walker.nextNode()) n += 1; return n + 1; })()");
    // No DOM-agent reading here (DOM.getDetachedDomNodes): the agent keeps every node it reports alive,
    // even after DOM.disable (a heap snapshot showed InspectorDOMAgent holding them), so it would grow
    // what it measures. Nodes alive outside the document stand in; --heap-snapshot-minutes and
    // scripts/qa/soak-heap.mjs name the detached ones and what holds them.
    const nodes = counters?.nodes ?? perf.Nodes ?? null;
    // The avatar players: lottie's registered animations (each holds its own SVG) against the avatars on the page.
    const avatars = await page.evaluate("(() => { const regs = window.bodymovin?.getRegisteredAnimations?.() ?? []; return { registered: regs.length, detachedWrappers: regs.filter((a) => a.wrapper && !a.wrapper.isConnected).length, stages: document.querySelectorAll('[data-avatar-stage]').length }; })()").catch(() => null);
    return {
      heapUsed: heap.usedSize,
      heapTotal: heap.totalSize,
      nodes,
      inDocument,
      outOfDocument: nodes === null ? null : nodes - inDocument,
      listeners: counters?.jsEventListeners ?? perf.JSEventListeners ?? null,
      documents: counters?.documents ?? perf.Documents ?? null,
      layoutCount: perf.LayoutCount ?? null,
      recalcStyleCount: perf.RecalcStyleCount ?? null,
      avatars,
    };
  } catch (error) {
    return { error: String(error.message ?? error).slice(0, 200) };
  }
};

const counts = {}; // activity -> { ok, failed, lastError }
const tally = (name, ok, error) => {
  const entry = (counts[name] ??= { ok: 0, failed: 0, lastError: null });
  if (ok) entry.ok += 1;
  else {
    entry.failed += 1;
    entry.lastError = String(error?.message ?? error).slice(0, 300);
  }
};

const startedAt = Date.now();
/** The activities that ended since the last sample (what the window's numbers saw). */
const ended = [];
const samples = [];
const samplesFile = path.join(out, "samples.jsonl");
const takeSample = async () => {
  const at = Date.now();
  const roots = [supervisorPid(), sidecarPid()].filter((pid) => Number.isInteger(pid));
  const parents = parentMap();
  const { pids, children } = descendants(roots, parents);
  const roles = {};
  const inodes = [];
  let launcher = null;
  for (const pid of pids) {
    const proc = processSample(pid);
    if (proc === null) continue;
    const role = roleOf(proc.cmdline);
    if (!seenPids.has(pid)) seenPids.set(pid, { role, startTicks: proc.startTicks, cmdline: proc.cmdline.slice(0, 200) });
    const entry = (roles[role] ??= { count: 0, rss: 0, fds: 0, threads: 0, children: 0 });
    entry.count += 1;
    entry.rss += proc.rss;
    entry.fds += proc.fds;
    entry.threads += proc.threads;
    entry.children += (children.get(pid) ?? []).length;
    inodes.push(...proc.sockets);
    if (role === "launcher") launcher = proc;
  }
  let cpuMsPerS = null;
  if (launcher !== null) {
    if (lastTicks !== null && lastTicks.pid === launcher.pid) cpuMsPerS = (((launcher.ticks - lastTicks.ticks) / CLK_TCK) * 1000) / ((at - lastTicks.at) / 1000);
    lastTicks = { pid: launcher.pid, ticks: launcher.ticks, at };
  }
  const probed = await takeProbe();
  const loop = latencyStats(probed.latencies);
  const own = { maxMs: ownDelay.max / 1e6, p99Ms: ownDelay.percentile(99) / 1e6 };
  ownDelay.reset();
  const read = (file) => {
    try {
      return fs.readFileSync(file, "utf8");
    } catch {
      return "";
    }
  };
  const sockets = socketSummary(inodes, { tcp: [...parseNetTcp(read("/proc/net/tcp")), ...parseNetTcp(read("/proc/net/tcp6"))], unix: parseNetUnix(read("/proc/net/unix")) });
  const disk = await diskSummary(state, { deeper: ["logs", "t3home", "control", "home", "bot-tmp", "executor", "channels"], skip: ["runtime", "compat", "tools"] });
  const pageNow = await pageMetrics();
  const sample = {
    at: new Date(at).toISOString(),
    elapsedS: Math.round((at - startedAt) / 1000),
    load: os.loadavg()[0],
    // The probe's answers over 50 ms (when each began, how long): not a metric, a pointer into a profile.
    launcherSlow: probed.slow ?? [],
    metrics: {
      proc: roles,
      launcher: { cpuMsPerS, loopMaxMs: loop.maxMs, loopP99Ms: loop.p99Ms, loopP50Ms: loop.p50Ms, probes: loop.count, probeErrors: probed.errors },
      soak: { loopMaxMs: own.maxMs, loopP99Ms: own.p99Ms },
      page: pageNow,
      disk: { bytes: disk.bytes, files: disk.files, top: disk.top, second: disk.second, kinds: disk.kinds },
      sockets: { tcp: sockets.tcp, unix: sockets.unix, unixListening: sockets.unixListening, listeners: sockets.listeners.length, ...Object.fromEntries(Object.entries(sockets.tcpByState).map(([key, n]) => [`tcp_${key}`, n])) },
      traffic: { pushes, telegramSent: tg.sent.length },
    },
    listeners: sockets.listeners,
    counts: structuredClone(counts),
    activities: ended.splice(0),
  };
  samples.push(sample);
  fs.appendFileSync(samplesFile, `${JSON.stringify(sample)}\n`);
  say(
    `sample ${samples.length} +${sample.elapsedS}s load ${sample.load.toFixed(1)}: launcher rss ${((roles.launcher?.rss ?? 0) / 1048576).toFixed(1)} MB fds ${roles.launcher?.fds} cpu ${cpuMsPerS?.toFixed(1)} ms/s loop max ${loop.maxMs?.toFixed(1)} ms; server rss ${((roles.server?.rss ?? 0) / 1048576).toFixed(1)} MB; page heap ${((pageNow.heapUsed ?? 0) / 1048576).toFixed(1)} MB nodes ${pageNow.nodes} listeners ${pageNow.listeners}; disk ${(disk.bytes / 1048576).toFixed(1)} MB ${disk.files} files; tcp ${sockets.tcp} unix ${sockets.unix}`,
  );
};

// ---- the traffic ----------------------------------------------------------------------------------
const chat = (slug) => run((client) => client.threadChat(homes[slug]));
const until = async (what, read, ok, ms = 90_000, step = 500) => {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (ok(value)) return value;
    if (Date.now() > deadline) throw new Error(`waited ${ms} ms for ${what}`);
    await sleep(step);
  }
};
const idle = (slug, threadId = homes[slug]) => until(`${slug} to be idle`, () => run((client) => client.threadChat(threadId)), (view) => view.activity?.working === false, 120_000);
const sendTo = async (slug, text) => {
  await idle(slug);
  await run((client) => client.send(homes[slug], text));
  await sleep(600);
  return idle(slug);
};
/** The wheel over `selector`'s middle for `ms`, one way and back (`first` -1: down first, 1: up first). */
const wheel = async (selector, ms, first = 1) => {
  const at = JSON.parse(await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return "null"; const r = el.getBoundingClientRect(); return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2]); })()`));
  if (at === null) throw new Error(`nothing to scroll at ${selector}`);
  for (const sign of [first, -first]) {
    for (let step = 0; step < Math.round(ms / 2 / 32); step += 1) {
      await page.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: at[0], y: at[1], deltaX: 0, deltaY: -sign * 120 });
      await sleep(32);
    }
  }
};
let serial = 0;
const slugs = BOTS.map(([slug]) => slug);
const nextSlug = () => slugs[serial++ % slugs.length];

const activities = {
  async message() {
    const slug = nextSlug();
    await sendTo(slug, serial % 5 === 0 ? `/think Plan item ${serial}: what is next?` : `Soak message ${serial}: a short note about the plan for today.`);
  },
  async approval() {
    const slug = nextSlug();
    await idle(slug);
    await run((client) => client.send(homes[slug], `/approve soak step ${serial}`));
    const view = await until(`${slug}'s card`, () => chat(slug), (value) => value.pending?.approvals?.some((card) => card.live), 60_000);
    const card = view.pending.approvals.find((entry) => entry.live);
    await run((client) => client.respond(homes[slug], card.requestId, serial % 2 === 0 ? "accept" : "decline"));
    await idle(slug);
  },
  async question() {
    const slug = nextSlug();
    await idle(slug);
    await run((client) => client.send(homes[slug], "/script question"));
    const view = await until(`${slug}'s question`, () => chat(slug), (value) => (value.pending?.questions?.length ?? 0) > 0, 60_000);
    await run((client) => client.answer(homes[slug], view.pending.questions[0].requestId, { venue: ["Lisbon", "Porto", "Remote"][serial % 3], notes: "none" }));
    await idle(slug);
  },
  async handoff() {
    const pairs = [["research", "inbox"], ["writer", "editor"], ["ops", "research"], ["inbox", "chief"]];
    const [from, to] = pairs[serial++ % pairs.length];
    const before = await control.handoffs.list(from);
    const known = new Set((before.ok ? before.value.records : []).map((record) => record.id));
    await sendTo(from, `/script handoff ${to}`);
    const record = await until(`a handoff from ${from}`, async () => {
      const list = await control.handoffs.list(from);
      return list.ok ? list.value.records.find((entry) => !known.has(entry.id) && entry.source.botId === from) ?? null : null;
    }, (value) => value !== null, 30_000);
    const sent = await control.handoffs.send(record.id);
    if (!sent.ok) throw new Error(`send: ${sent.error}`);
    // The target's run asks the owner before it acts (a handoff run's card: Allow once or Deny), as a person would answer it.
    const answered = await until(`${record.id}'s answer`, async () => {
      const list = await control.handoffs.list(from);
      const now = list.ok ? list.value.records.find((entry) => entry.id === record.id) ?? null : null;
      const chatId = now?.delivery?.threadId;
      if (now?.state === "working" && typeof chatId === "string") {
        const view = await run((client) => client.threadChat(chatId));
        const card = view.pending?.approvals?.find((entry) => entry.live);
        if (card) await run((client) => client.respond(chatId, card.requestId, "accept"));
      }
      return now;
    }, (value) => value !== null && !["awaiting-owner", "queued", "working"].includes(value.state), 120_000, 1000);
    if (answered.state === "answer-awaiting-owner") {
      const back = await control.handoffs.sendAnswer(record.id);
      if (!back.ok) throw new Error(`send back: ${back.error}`);
      await until(`${record.id} delivered`, async () => {
        const list = await control.handoffs.list(from);
        return list.ok ? list.value.records.find((entry) => entry.id === record.id) ?? null : null;
      }, (value) => value !== null && !["answer-awaiting-owner", "answer-queued"].includes(value.state), 120_000);
    }
    await idle(from);
  },
  async room() {
    if (roomSlug === null) throw new Error("no group chat");
    // A group chat that paused itself (its spend unread twice in a row, a fail-closed rule) is resumed from its card, as a person would.
    const before = await control.rooms.get(roomSlug);
    if (before.ok && before.value.state === "paused") {
      tally("roomResumed", true);
      say(`group chat paused (${before.value.pausedReason ?? "?"}): resumed`);
      const resumed = await control.rooms.resume(roomSlug);
      if (!resumed.ok) throw new Error(`resume: ${resumed.error}`);
    }
    const id = `rm_${Date.now().toString(32).toUpperCase().padStart(10, "0").replace(/[ILOU]/g, "0")}${String(++serial).padStart(16, "0")}`;
    const posted = await control.rooms.post(roomSlug, { id, text: serial % 3 === 0 ? `@Writer @Editor a short update for the week, please (${serial})` : `What is the plan for item ${serial}?` });
    if (!posted.ok) throw new Error(`post: ${posted.error}`);
    await until("the group chat to be idle", () => control.rooms.get(roomSlug), (value) => value.ok && value.value.working === null && value.value.pending.length === 0 && value.value.queued.length === 0, 180_000, 1000);
  },
  async file() {
    const slug = nextSlug();
    const name = `notes-${serial}.txt`;
    const bytes = Buffer.from(`Notes ${serial}\n${"A line of notes for the soak.\n".repeat(600)}`);
    const uploaded = await control.uploadFile(slug, name, bytes);
    if (!uploaded.ok) throw new Error(`upload: ${uploaded.error}`);
    await sendTo(slug, `Can you summarise these notes?\n\n[file] ${uploaded.value.path} · Text · ${Math.round(bytes.length / 1024)} KB`);
  },
  async telegram() {
    if (!telegramOn) throw new Error("telegram not paired");
    const mark = tg.sent.length;
    const text = `telegram soak ${++serial}`;
    tg.message({ from: OWNER, text, username: "the_owner" });
    await until("the Telegram reply", async () => tg.sent.slice(mark).some((entry) => String(entry.text).includes(text)), Boolean, 120_000, 1000);
  },
  async navigate() {
    const targets = [...slugs.map((slug) => `/bots/${slug}`), ...(roomSlug ? [`/rooms/${roomSlug}`] : [])];
    const target = targets[serial++ % targets.length];
    const clicked = await page.evaluate(`(() => { const link = document.querySelector(${JSON.stringify(`a[href="${target}"]`)}); if (link) { link.click(); return true; } history.pushState({}, "", ${JSON.stringify(target)}); dispatchEvent(new PopStateEvent("popstate")); return false; })()`);
    await page.waitFor(() => location.pathname !== "", { timeout: 10_000 });
    await sleep(1500);
    if (!clicked) tally("navigateByHistory", true);
  },
  async panel() {
    const slug = nextSlug();
    await page.evaluate(`(() => { const link = document.querySelector('a[href="/bots/${slug}"]'); link?.click(); return !!link; })()`);
    await page.waitFor("[data-testid=chat-pill-toggle]", { timeout: 15_000 });
    await sleep(800);
    // Open or not by the pill's own state: a panel left open shows its loading lines before its code is in.
    if ((await page.evaluate(`document.querySelector('[data-testid=chat-pill-toggle]')?.getAttribute('aria-pressed')`)) !== "true") await page.click("[data-testid=chat-pill-toggle]");
    await page.waitFor("[data-testid=bot-panel-name]", { timeout: 15_000 });
    await sleep(2000);
    await page.click("[data-testid=chat-pill-toggle]");
    await sleep(800);
  },
  async settings() {
    const MOD = process.platform === "darwin" ? 4 : 2;
    for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: ",", code: "Comma", modifiers: MOD, windowsVirtualKeyCode: 188 });
    await page.waitFor("[data-app-modal] [data-testid=app-modal-close]", { timeout: 15_000 });
    await sleep(2500);
    await page.click("[data-app-modal] [data-testid=app-modal-close]");
    await sleep(800);
  },
  async scroll() {
    // The open chat's feed under the wheel: up a few screens and back down, as a person reads back.
    // Off a chat (Tasks, the group chat's page), a Bot's row opens one first.
    if (!(await page.evaluate("!!document.querySelector('[data-testid=chat-feed]')"))) {
      await page.evaluate(`(() => { document.querySelector('a[href="/bots/${nextSlug()}"]')?.click(); return 0; })()`);
      await page.waitFor("[data-testid=chat-feed]", { timeout: 15_000 });
      await sleep(1000);
    }
    await wheel("[data-testid=chat-feed]", 2000);
  },
  async tasks() {
    // The Tasks page from the sidebar (a click: no page load), its list under the wheel down and back
    // up, then back to a chat by its row.
    const opened = await page.evaluate("(() => { const nav = document.querySelector('[data-testid=tasks-nav]'); nav?.click(); return !!nav; })()");
    if (!opened) throw new Error("no Tasks row in the sidebar");
    await page.waitFor("[data-testid=tasks-page]", { timeout: 15_000 });
    await sleep(1500);
    await wheel("[data-testid=tasks-page]", 3000, -1);
    await page.evaluate(`(() => { document.querySelector('a[href="/bots/${nextSlug()}"]')?.click(); return 0; })()`);
    await sleep(1000);
  },
  async hide() {
    const visibility = (hidden) => page.evaluate(`(() => { const hidden = ${hidden}; Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") }); Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden }); document.dispatchEvent(new Event("visibilitychange")); dispatchEvent(new Event(hidden ? "blur" : "focus")); return hidden; })()`);
    await visibility(true);
    setTimeout(() => void visibility(false).catch(() => undefined), 30_000).unref();
  },
  async secondTab() {
    const second = await chrome.newPage({ width: 1440, height: 900 });
    try {
      await second.goto(`${web}/bots/${nextSlug()}`);
      await second.waitFor("[data-testid=chat-feed]", { timeout: 60_000 });
      await sleep(20_000);
    } finally {
      await second.close();
    }
  },
};
// Every activity's period (ms) and its first run (ms after the start).
const schedule = [
  ["message", 20_000, 5_000],
  ["telegram", 120_000, 15_000],
  ["approval", 120_000, 40_000],
  ["question", 180_000, 70_000],
  ["handoff", 240_000, 100_000],
  ["room", 180_000, 130_000],
  ["file", 300_000, 160_000],
  ["navigate", 60_000, 30_000],
  ["panel", 300_000, 90_000],
  ["settings", 300_000, 210_000],
  ["scroll", 60_000, 45_000],
  ["tasks", 120_000, 75_000],
  ["hide", 300_000, 250_000],
  ["secondTab", 600_000, 280_000],
].map(([name, every, first]) => ({ name, every, due: startedAt + first }));

const deadline = startedAt + minutes * 60_000;
// --heap-snapshot-minutes M: the page's heap (after a GC) written to DIR/heap-<minute>.heapsnapshot every M minutes, to diff by hand.
const snapshotEvery = values["heap-snapshot-minutes"] ? Number(values["heap-snapshot-minutes"]) * 60_000 : null;
let nextSnapshot = snapshotEvery === null ? Infinity : startedAt + 60_000;
const heapSnapshot = async () => {
  const file = path.join(out, `heap-${Math.round((Date.now() - startedAt) / 60_000)}.heapsnapshot`);
  const stream = fs.createWriteStream(file);
  const off = page.on((message) => {
    if (message.method === "HeapProfiler.addHeapSnapshotChunk") stream.write(message.params.chunk);
  });
  await page.send("HeapProfiler.enable");
  await page.send("HeapProfiler.collectGarbage");
  await page.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false, captureNumericValue: false });
  off();
  await new Promise((resolve) => stream.end(resolve));
  say(`heap snapshot: ${file}`);
};
let sampling = Promise.resolve();
const sampler = setInterval(() => {
  sampling = sampling.then(takeSample).catch((error) => say(`sample failed: ${error.message}`));
}, sampleMs);
await takeSample();
let exitCode = 0;
try {
  while (Date.now() < deadline) {
    const now = Date.now();
    if (now >= nextSnapshot) {
      nextSnapshot = now + snapshotEvery;
      await heapSnapshot().catch((error) => say(`heap snapshot failed: ${error.message}`));
      continue;
    }
    const due = schedule.filter((entry) => entry.due <= now).sort((a, b) => a.due - b.due)[0];
    if (!due) {
      await sleep(500);
      continue;
    }
    due.due = Math.max(due.due + due.every, now);
    const started = Date.now();
    try {
      await Promise.race([activities[due.name](), sleep(240_000).then(() => Promise.reject(new Error("took over 4 minutes")))]);
      tally(due.name, true);
      ended.push(`${due.name} ${Date.now() - started}ms`);
    } catch (error) {
      tally(due.name, false, error);
      ended.push(`${due.name} FAILED ${Date.now() - started}ms`);
      say(`${due.name} failed after ${Date.now() - started} ms: ${String(error?.message ?? error).slice(0, 300)}`);
    }
  }
} finally {
  clearInterval(sampler);
  await sampling;
  await takeSample();
  probeWorker.postMessage("stop");
}

// ---- the summary ----------------------------------------------------------------------------------
const summary = summarize(samples);
// Counters that only go up by design, and numbers a run is meant to grow (a chat's history lives in
// the server's database; the Bots' folders take the uploads): named in the summary, judged by hand.
const MONOTONE = /^(page\.layoutCount|page\.recalcStyleCount|traffic\.|launcher\.probes|launcher\.probeErrors|soak\.)/;
const growing = Object.entries(summary.metrics)
  .filter(([key, metric]) => !MONOTONE.test(key) && grows(metric, { hours: 24, share: 0.1, floor: key.includes("bytes") || key.endsWith(".rss") || key.startsWith("page.heap") ? 1_000_000 : 1 }))
  .map(([key, metric]) => ({ key, ...metric }));
const marks = atMinutes(samples, values["at-minutes"].split(",").map(Number));
fs.writeFileSync(path.join(out, "summary.json"), `${JSON.stringify({ ...summary, minutes, firstStartMs, counts, growing, executorOn, telegramOn, pushes, atMinutes: marks.map((mark) => ({ minute: mark.minute, elapsedS: mark.sample?.elapsedS ?? null, page: mark.sample?.metrics.page ?? null, launcherRss: mark.sample?.metrics.proc?.launcher?.rss ?? null, load: mark.sample?.load ?? null })) }, null, 2)}\n`);
const mb = (n) => (Math.abs(n) >= 1_000_000 ? `${(n / 1048576).toFixed(2)} MB` : Number.isInteger(n) ? String(n) : n.toFixed(2));
const lines = [
  `# Soak summary: ${summary.samples} samples over ${(summary.durationS / 60).toFixed(1)} min`,
  "",
  `First start ${firstStartMs} ms. Executor ${executorOn ? "on" : "off"}, Telegram ${telegramOn ? "paired" : "off"}, ${pushes} pushes.`,
  "",
  "## Traffic",
  "",
  "| Activity | ok | failed | last error |",
  "| --- | --- | --- | --- |",
  ...Object.entries(counts).map(([name, entry]) => `| ${name} | ${entry.ok} | ${entry.failed} | ${entry.lastError ?? ""} |`),
  "",
  "## At minutes (the first sample at or after each)",
  "",
  "| minute | sample at | page JS heap after GC | page DOM nodes | in the document | listeners | launcher RSS | load |",
  "| --- | --- | --- | --- | --- | --- | --- | --- |",
  ...marks.map((mark) => (mark.sample === null ? `| ${mark.minute} | (no sample) | | | | | | |` : `| ${mark.minute} | +${mark.sample.elapsedS} s | ${mb(mark.sample.metrics.page?.heapUsed ?? 0)} | ${mark.sample.metrics.page?.nodes ?? ""} | ${mark.sample.metrics.page?.inDocument ?? ""} | ${mark.sample.metrics.page?.listeners ?? ""} | ${mb(mark.sample.metrics.proc?.launcher?.rss ?? 0)} | ${mark.sample.load.toFixed(1)} |`)),
  "",
  "## Numbers that grow (late-half slope adds over 10% in a day)",
  "",
  "| Number | first | last | min | max | slope per hour (late half) |",
  "| --- | --- | --- | --- | --- | --- |",
  ...growing.map((entry) => `| ${entry.key} | ${mb(entry.first)} | ${mb(entry.last)} | ${mb(entry.min)} | ${mb(entry.max)} | ${mb(entry.lateSlopePerHour)} |`),
  "",
  "## Every number",
  "",
  "| Number | first | last | min | max | slope per hour (late half) |",
  "| --- | --- | --- | --- | --- | --- |",
  ...Object.entries(summary.metrics).map(([key, entry]) => `| ${key} | ${mb(entry.first)} | ${mb(entry.last)} | ${mb(entry.min)} | ${mb(entry.max)} | ${entry.lateSlopePerHour === null ? "" : mb(entry.lateSlopePerHour)} |`),
  "",
];
fs.writeFileSync(path.join(out, "summary.md"), lines.join("\n"));
say(`summary: ${path.join(out, "summary.md")} (${growing.length} numbers grow)`);

// ---- after: stop, what is left, a second start ----------------------------------------------------
await session?.close().catch(() => undefined);
await chrome.close();
const alive = (pid, entry) => {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    // The same process only if its start time matches (a pid can be reused).
    return Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]) === entry.startTicks;
  } catch {
    return false;
  }
};
const leftovers = () => {
  const procs = [...seenPids].filter(([pid, entry]) => alive(pid, entry)).map(([pid, entry]) => ({ pid, role: entry.role, cmdline: entry.cmdline }));
  const listening = execFileSync("ss", ["-ltn"], { encoding: "utf8" });
  const portsLeft = Object.values(ports).filter((port) => new RegExp(`:${port}\\s`).test(listening));
  const runFiles = [path.join(state, "run"), path.join(state, "executor", "run")].flatMap((dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => /\.(lock|pid|sock)$|lock$/.test(name)).map((name) => path.join(path.relative(state, dir), name)) : []));
  return { procs, portsLeft, runFiles };
};
const after = { stops: [] };
if (!values.keep) {
  const stopStarted = Date.now();
  openbots("stop");
  await sleep(2000);
  after.stops.push({ ms: Date.now() - stopStarted, left: leftovers() });
  say(`after the first stop: ${JSON.stringify(after.stops[0])}`);
  // A second start, timed (Executor starts with it when it is set up), then stopped again.
  try {
    after.secondStartMs = timedStart();
    const pid = supervisorPid();
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    seenPids.set(pid, { role: "launcher", startTicks: Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]), cmdline: "second start" });
    await sleep(5000);
    for (const extra of [sidecarPid()].filter(Boolean)) {
      try {
        const extraStat = fs.readFileSync(`/proc/${extra}/stat`, "utf8");
        seenPids.set(extra, { role: "executor-sidecar", startTicks: Number(extraStat.slice(extraStat.lastIndexOf(")") + 2).split(" ")[19]), cmdline: "second start" });
      } catch {
        // gone already
      }
    }
    for (const [childPid] of descendants([pid, sidecarPid()].filter(Boolean), parentMap()).pids.map((p) => [p])) {
      const proc = processSample(childPid);
      if (proc !== null && !seenPids.has(childPid)) seenPids.set(childPid, { role: roleOf(proc.cmdline), startTicks: proc.startTicks, cmdline: proc.cmdline.slice(0, 200) });
    }
    const stopStarted2 = Date.now();
    openbots("stop");
    await sleep(2000);
    after.stops.push({ ms: Date.now() - stopStarted2, left: leftovers() });
  } catch (error) {
    after.secondStartError = String(error.stderr ?? error.message).slice(0, 500);
    exitCode = 1;
  }
  say(`second start ${after.secondStartMs} ms (first ${firstStartMs} ms); after the second stop: ${JSON.stringify(after.stops[1] ?? null)}`);
  const clean = after.stops.every((stop) => stop.left.procs.length === 0 && stop.left.portsLeft.length === 0 && stop.left.runFiles.length === 0);
  if (!clean) exitCode = 1;
}
fs.writeFileSync(path.join(out, "after.json"), `${JSON.stringify({ installStartMs, firstStartMs, ...after }, null, 2)}\n`);
await tg.close?.();
await new Promise((resolve) => ntfy.close(resolve));
logFile.end();
process.exit(exitCode);

#!/usr/bin/env node
// bot-web's speed, measured: load, opening a chat, scrolling, streaming, switching, reconnecting and
// memory, on the PRODUCTION build served by a PRIVATE stack (this checkout's launcher, its own state
// dir and ports, the fake agent; the shared stack and ports 3773/3774 are never touched), in headless
// Chrome through the DevTools protocol, with and without 4x CPU throttling. Several runs of each;
// the report gives the median and the range, an error count and a count of the work done.
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/perf.ts [--label after] [--runs 5] [--profiles fast,slow] [--only bundle,load,open,scroll,stream,ws]
//     [--t3-port 4923 --control-port 4929 --web-port 4934] [--state DIR] [--web-root DIR] [--out DIR]
//     [--soak-ms 600000] [--fresh] [--keep-running] [--bots 60] [--chats 200]
//   --chats N grows the seed to N chats in all (each Bot's own chat counted): a long history. The other
//     Bots' own chats get 10 turns each, the rest are side chats of 5 turns, a third of them on one Bot.
//     Those Bots' chats are what perf-vs-t3.ts --only walk switches through.
//   node scripts/qa/perf.ts --ab before=DIR --ab after=apps/bot-web/dist [--runs 5] …
//     two builds in ONE run, interleaved (before, after, before, after …) on the same stack and data,
//     so warm-up, drift and whatever else the machine is doing favour neither; prints the comparison.
//     --css "label=<rules>" adds a stylesheet to that build's pages: an A/B of a CSS change without
//     a build (the same DIR under two labels, one with --css).
//   node scripts/qa/perf.ts --compare before.json --compare after.json   (one row per metric: before → after)
//   --heap-snapshot DIR writes a V8 heap snapshot (after a GC) of the fully loaded 2,000-message chat
//     (`<label>-2000-message-chat-fully-loaded-<n>.heapsnapshot`), for a diff of what a build holds.
//   --cpu-profile DIR writes a V8 CPU profile of every measured stream and Tasks wheel (`<label>-<what>-<n>.cpuprofile`;
//     read it with scripts/qa/perf-profile.mjs). The profiler costs time: numbers from that run are not results.
//   --trace DIR writes a DevTools trace of every measured stream and Tasks wheel and its summary (main-thread
//     self time by event: script, style, layout, paint; `<label>-<what>-<n>.trace.json` and `.trace-summary.json`;
//     read the frames in it with scripts/qa/trace-frames.mjs). Tracing costs time too.
//
// Scenarios (--only; `soak` runs only when named):
//   bundle  what index.html makes a cold load fetch: the entry, its modulepreloads and CSS, raw and
//           gzip, per chunk, and what the largest chunks hold (from their source maps).
//   load    a cold load (no HTTP cache, no IndexedDB: a first visit after pairing) and a warm one
//           (a reload) of a Bot's chat: first contentful paint, a usable roster, the chat's last
//           message in view, interactive (no long task for 1 s after that), long tasks, requests,
//           bytes, sockets and subscriptions.
//   open    from another chat, a tap on a roster row until that chat's last message is in view:
//           the first open in this page load and a later switch back, for a 6-message chat, a
//           200-message chat and a 2,000-message chat; the roster holds 60 Bots.
//   scroll  the 2,000-message chat: the wheel for 2 s in the first window (frame times, long tasks),
//           paging to the very top, then the wheel again with every loaded row in the DOM. Then, in
//           that fully loaded chat: five round trips top to bottom and back (scrollTop moved one
//           screen per animation frame), with DOM nodes and JS heap after a forced GC at the start
//           and after each trip (start, end, max); a jump to the bottom; a reply streamed into it
//           (the stream scenario's numbers, labelled "2000-message chat fully loaded"); and typing
//           in the composer during a second such stream (key to frame).
//           "rows in the DOM" counts `[data-row-key]` (a windowed feed keeps one wrapper per row);
//           "mounted rows" counts the ones not marked `data-row-empty`. DOM nodes are counted
//           after `HeapProfiler.collectGarbage`, so detached nodes awaiting GC do not count.
//   stream  a streamed reply in a short chat and in the 2,000-message chat: main-thread time per
//           second of streaming, frame times, React commits, and (one instrumented pass) how many
//           feed rows render per commit; then typing in the composer during a second stream.
//   ws      sockets opened and bytes received on a load, the subscriptions sent, and recovery from a
//           server restart and a network drop (time to recover, duplicate subscriptions, a reply
//           sent meanwhile shown exactly once).
//   soak    --soak-ms of scripted use (switching, scrolling, streaming): heap and DOM nodes each minute.
//   tasks   the Tasks page with many rows, at each count in --tasks-rows (20,517,2000; a tenth waiting
//           on you, the rest done today, over 10 Bots): from a Bot's chat, a tap on the sidebar's
//           Tasks row until its rows and the whole waiting count show (the longest main-thread task,
//           long tasks, rows in the DOM, preview fetches started, DOM nodes after a GC), then End
//           (the last row focused), the wheel over the list, and a second later the faces alive in
//           the page's view (a face held still while the list moved is alive again). Runs only when named, alone
//           (`--only tasks`), on a state dir of its own: its Bots would change every other
//           scenario's numbers, so the others refuse a state dir that has them. Each count is seeded
//           once (the seed only grows: about 0.25 s a chat), then measured over every --runs and build.
//
// The state dir (--state, default $OPEN_BOTS_DEV_DIR as perf-vs-t3.ts reads it, else
// <tmp>/openbots-perf-state; never the shared dev stack's ~/opne-bots-dev) keeps the seeded Bots between runs, so
// a before and an after run read the same data; --fresh seeds it again (about 6 minutes: 1,000 turns).
// Loopback has no network cost, so bytes show up here only as parse and compile time.
// The host's load average (os.loadavg) is logged and kept in each report: for the whole invocation
// (`host.loadStart`, `host.loadEnd`) and for every run of every build (`runLoads`).
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import * as zlib from "node:zlib";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
// @ts-ignore: plain JS launcher module
import { startStaticServer } from "../../apps/openbots/src/static.mjs";
// @ts-ignore: plain JS helpers
import { launchChrome } from "./cdp.mjs";
// @ts-ignore: plain JS helpers
import { pageProbe } from "./perf-page.mjs";
import { devRoot } from "../lib/ownHome.mjs";
import { ownFolder, ownProcess, RUN_VAR, signalEach } from "../lib/ownProcesses.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: process.env.OPEN_BOTS_WEB_PORT ?? "5434" },
    "t3-port": { type: "string", default: process.env.OPEN_BOTS_SERVER_PORT ?? "5423" },
    "control-port": { type: "string", default: process.env.OPEN_BOTS_CONTROL_PORT ?? "5429" },
    state: { type: "string", default: process.env.OPEN_BOTS_DEV_DIR ?? path.join(os.tmpdir(), "openbots-perf-state") },
    "web-root": { type: "string", default: path.join(repo, "apps/bot-web/dist") },
    out: { type: "string", default: path.join(os.tmpdir(), "openbots-perf") },
    label: { type: "string", default: "run" },
    runs: { type: "string", default: "5" },
    profiles: { type: "string", default: "fast,slow" },
    only: { type: "string", default: "bundle,load,open,scroll,stream,ws" },
    "tasks-rows": { type: "string", default: "20,517,2000" },
    "soak-ms": { type: "string", default: "600000" },
    bots: { type: "string", default: "60" },
    chats: { type: "string", default: "0" },
    fresh: { type: "boolean", default: false },
    "keep-running": { type: "boolean", default: false },
    "cpu-profile": { type: "string" },
    "heap-snapshot": { type: "string" },
    trace: { type: "string" },
    compare: { type: "string", multiple: true },
    ab: { type: "string", multiple: true },
    css: { type: "string", multiple: true },
  },
});

type Stat = { readonly median: number; readonly min: number; readonly max: number; readonly n: number };
type RunLoad = { readonly profile: string; readonly run: number; readonly start: Array<number>; readonly end: Array<number> };
type Report = { readonly label: string; readonly commit: string; readonly when: string; readonly host: unknown; readonly runLoads?: Array<RunLoad>; readonly runs: number; readonly errors: number; readonly work: Record<string, number>; readonly bundle: unknown; readonly metrics: Record<string, Record<string, Stat>> };

const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const round = (value: number) => (Math.abs(value) >= 100 ? Math.round(value) : Math.round(value * 10) / 10);
const kb = (bytes: number) => `${round(bytes / 1024)} kB`;

// ---- --compare ---------------------------------------------------------------------------------

function compare(before: Report, after: Report) {
  say(`| profile | metric | ${before.label} (median, range) | ${after.label} (median, range) | change |`);
  say("| --- | --- | --- | --- | --- |");
  for (const profile of Object.keys(before.metrics)) {
    for (const [name, a] of Object.entries(before.metrics[profile]!)) {
      const b = after.metrics[profile]?.[name];
      if (!b) continue;
      const change = a.median === 0 ? (b.median === 0 ? "0" : "n/a") : `${b.median >= a.median ? "+" : ""}${round(((b.median - a.median) / a.median) * 100)}%`;
      // A gap inside either side's own run-to-run range is no measurable difference.
      const apart = b.max < a.min || b.min > a.max;
      say(`| ${profile} | ${name} | ${round(a.median)} (${round(a.min)}–${round(a.max)}) | ${round(b.median)} (${round(b.min)}–${round(b.max)}) | ${change}${apart ? "" : " (within range)"} |`);
    }
  }
}
if (values.compare) {
  const [before, after] = values.compare.map((file) => JSON.parse(fs.readFileSync(file, "utf8")) as Report);
  if (!before || !after) throw new Error("--compare takes two reports: --compare before.json --compare after.json");
  compare(before, after);
  process.exit(0);
}

// ---- the bundle --------------------------------------------------------------------------------

/** The builds this run measures: one (`--web-root`, `--label`), or several interleaved (`--ab label=DIR`). */
const variants = (values.ab ?? [`${values.label}=${values["web-root"]}`]).map((entry, index) => {
  const at = entry.indexOf("=");
  if (at < 1) throw new Error("--ab takes label=DIR");
  const port = Number(values["web-port"]) + index;
  const label = entry.slice(0, at);
  const css = (values.css ?? []).find((rule) => rule.startsWith(`${label}=`))?.slice(label.length + 1) ?? null;
  return { label, root: path.resolve(entry.slice(at + 1)), port, web: `http://127.0.0.1:${port}`, css };
});
for (const variant of variants) {
  if (!fs.existsSync(path.join(variant.root, "index.html"))) throw new Error(`no built web app at ${variant.root}: run \`node scripts/ws.mjs build @open-bots/bot-web\` first`);
}

/** Where a source-map source comes from: an npm package, or one of our folders. */
function ownerOf(source: string): string {
  const modules = source.lastIndexOf("node_modules/");
  if (modules >= 0) {
    const parts = source.slice(modules + "node_modules/".length).replace(/^\.pnpm\/[^/]+\/node_modules\//, "").split("/");
    return parts[0]!.startsWith("@") ? `${parts[0]}/${parts[1]}` : parts[0]!;
  }
  const ours = /(apps\/bot-web\/src\/(?:features\/[^/]+|[^/]+)|packages\/[^/]+(?:\/src\/[^/]+)?)/.exec(source);
  return ours ? ours[1]! : source.split("/").slice(-2).join("/");
}

function bundleReport(webRoot: string) {
  const html = fs.readFileSync(path.join(webRoot, "index.html"), "utf8");
  const refs = (pattern: RegExp) => [...html.matchAll(pattern)].map((match) => match[1]!);
  const entry = refs(/<script[^>]+type="module"[^>]+src="([^"]+)"/g);
  const preloads = refs(/<link[^>]+rel="modulepreload"[^>]+href="([^"]+)"/g);
  const styles = refs(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/g);
  const size = (ref: string) => {
    const data = fs.readFileSync(path.join(webRoot, ref));
    return { file: ref.replace(/^\/assets\//, ""), raw: data.length, gzip: zlib.gzipSync(data, { level: 9 }).length };
  };
  const js = [...entry, ...preloads].map(size).sort((a, b) => b.raw - a.raw);
  const css = styles.map(size);
  const sum = (list: ReadonlyArray<{ raw: number; gzip: number }>) => ({ files: list.length, raw: list.reduce((total, file) => total + file.raw, 0), gzip: list.reduce((total, file) => total + file.gzip, 0) });
  const largest = js.slice(0, 4).map((chunk) => {
    const mapFile = path.join(webRoot, "assets", `${chunk.file}.map`);
    if (!fs.existsSync(mapFile)) return { file: chunk.file, holds: [] as Array<string> };
    const map = JSON.parse(fs.readFileSync(mapFile, "utf8")) as { sources: Array<string>; sourcesContent?: Array<string | null> };
    const byOwner = new Map<string, number>();
    map.sources.forEach((source, index) => byOwner.set(ownerOf(source), (byOwner.get(ownerOf(source)) ?? 0) + (map.sourcesContent?.[index]?.length ?? 0)));
    const total = [...byOwner.values()].reduce((a, b) => a + b, 0) || 1;
    return { file: chunk.file, holds: [...byOwner].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([owner, bytes]) => `${owner} ${Math.round((bytes / total) * 100)}%`) };
  });
  const all = fs.readdirSync(path.join(webRoot, "assets")).filter((file) => file.endsWith(".js"));
  return { initialJs: sum(js), initialCss: sum(css), chunks: js.slice(0, 12), css, largest, allJsFiles: all.length };
}

// ---- the private stack and its seeded Bots ------------------------------------------------------

for (const port of [...variants.map((variant) => String(variant.port)), values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own, the others the shared dev stack's)`);
}
const state = path.resolve(values.state!);
if (/[\\/]\.t3([\\/]|$)/.test(state)) throw new Error("never under ~/.t3");
// The shared dev stack's state dir is never a perf run's (its seed would land in the shared stack), under any spelling of it.
const real = (dir: string) => { try { return fs.realpathSync(dir); } catch { return path.resolve(dir); } };
if (real(state) === real(devRoot())) throw new Error("not the shared dev stack's state dir: give this run its own (--state, or OPEN_BOTS_DEV_DIR)");
fs.mkdirSync(state, { recursive: true, mode: 0o700 });
/** Marks what this run starts: `--state` may be an earlier run's folder, so it doesn't. */
const runFolder = ownFolder(path.join(os.tmpdir(), "openbots-perf-run-"));
process.once("exit", () => fs.rmSync(runFolder, { recursive: true, force: true }));
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: state, [RUN_VAR]: runFolder, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]! };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
/** The build under measurement right now (scenarios read it). */
let web = variants[0]!.web;
/** The build under test now (for file names). */
let currentLabel = variants[0]!.label;
const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
const FAKE = { instanceId: "fake", model: "default" };
const SEED_VERSION = 2;
const FILLERS = Number(values.bots) - 3; // with the three chats below: a roster of --bots Bots (60)
const THREADS = { short: 3, mid: 100, long: 1000 } as const; // turns: 6, 200 and 2,000 messages
/** `marker`: text only the chat's last reply holds (a streamed reply into it moves the marker). */
type Seeded = { readonly slug: string; readonly threadId: string; readonly projectId: string; marker: string; readonly turns: number };
type Seed = { readonly version: number; readonly environmentId: string; readonly bots: Record<keyof typeof THREADS, Seeded>; readonly fillers: number; homes?: Array<Seeded>; sides?: Array<Seeded> };

let cachedToken: { readonly token: string; readonly at: number; readonly until: number } | null = null;
/** The server's URL and a session token, minted again 2 minutes before it expires (and at least every 10 minutes). */
const t3 = () => {
  if (cachedToken === null || Date.now() - cachedToken.at > 10 * 60_000 || Date.now() > cachedToken.until - 2 * 60_000) {
    const minted = JSON.parse(openbots("token", "--json")) as { token: string; expiresAt?: string };
    const until = Date.parse(minted.expiresAt ?? "");
    cachedToken = { token: minted.token, at: Date.now(), until: Number.isFinite(until) ? until : Infinity };
  }
  return { url: t3Url, token: cachedToken.token };
};
/**
 * `withT3Script` with this run's token; a call the server refuses as unauthenticated (401) is made
 * once more with a new token (a long seed, 300 Bots, outlived one).
 */
async function withT3<A, E>(use: Parameters<typeof withT3Script<A, E>>[1]): Promise<A> {
  try {
    return await withT3Script(t3(), use);
  } catch (error) {
    if (!/\b401\b/.test(String((error as Error)?.message ?? error))) throw error;
    cachedToken = null;
    return withT3Script(t3(), use);
  }
}
const scriptMessage = (text: string, chunkMs: number) => `/script ${JSON.stringify({ chunkMs, steps: [{ say: text }] })}`;

/** A reply as a Bot writes one: mostly a few sentences, now and then a list or a code block. */
function replyText(index: number, marker: string): string {
  const lines = [`Note ${index + 1}: the brief is updated and the two open items are tracked. ${marker}`];
  if (index % 3 === 1) lines.push("", "I checked the calendar and the inbox first, then compared this week's numbers with last week's; nothing needs you today.");
  if (index % 7 === 2) lines.push("", "- **Mon** planning moved to Thursday", "- **Tue** vendor call, notes attached", "- **Wed** the draft goes out for review", "- **Fri** retro, 30 minutes");
  if (index % 10 === 4) lines.push("", "```ts", `export function step${index}(rows: ReadonlyArray<string>): number {`, "  let total = 0;", "  for (const row of rows) {", "    if (row.trim().length === 0) continue;", "    total += row.length;", "  }", "  return total;", "}", "```");
  return lines.join("\n");
}

/** One turn through the script client: send, then wait until the run is done with `marker` in the reply. */
async function turn(threadId: string, text: string, marker: string, timeoutMs = 90_000) {
  await withT3((client) => client.send(threadId, text));
  const started = Date.now();
  for (;;) {
    const view = await withT3((client) => client.thread(threadId));
    if (!view.running && view.messages.at(-1)?.role === "assistant" && view.messages.at(-1)!.text.includes(marker)) return;
    if (Date.now() - started > timeoutMs) throw new Error(`a seeded turn did not finish in ${timeoutMs} ms (run ${view.runStatus})`);
    await sleep(40);
  }
}

async function makeBot(control: ReturnType<typeof makeControlClient>, root: string, environmentId: string, slug: string, name: string, index: number) {
  const workspaceRoot = path.join(root, slug);
  const folder = await control.createBotFolder(slug);
  if (!folder.ok) throw new Error(`${slug}: ${folder.error}`);
  const colors = ["#7c6cf2", "#2f9e77", "#d9822b", "#c2528b", "#3b82c4", "#8a8f98"];
  const spec = { specVersion: 1, id: slug, version: "1.0.0", name, description: "QA: speed measurements.", avatar: { shape: "squircle", color: colors[index % colors.length] }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa perf" } };
  const botJson = `${JSON.stringify(spec, null, 2)}\n`;
  const projectId = await withT3((client) => client.ensureProject({ workspaceRoot, title: name }));
  await withT3((client) => client.writeFile(workspaceRoot, "bot.json", botJson));
  const threadId = String(await withT3((client) => client.launchThread({ projectId, title: name, model: FAKE, runtimeMode: "approval-required" })));
  await withT3((client) => client.pinThread(threadId));
  await withT3((client) => client.setAutoSettle(threadId, false));
  const botState = { ...(botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
  const saved = await control.putBotState(slug, botState as never, { create: true });
  if (!saved.ok) throw new Error(`BotState ${slug}: ${saved.error}`);
  return { projectId, threadId };
}

async function removeBot(control: ReturnType<typeof makeControlClient>, slug: string, projectId: string) {
  if (projectId !== "") await withT3((client) => client.deleteProject(projectId)).catch(() => undefined);
  await control.removeBotFolder(slug);
  await control.removeBotState(slug);
}

/** Grows the seed to `chats` chats in all (it never shrinks), a few at a time, saved as it goes. */
async function seedChats(control: ReturnType<typeof makeControlClient>, seeded: Seed, chats: number) {
  const homes = (seeded.homes ??= []);
  const sides = (seeded.sides ??= []);
  const wanted = Math.max(0, chats - seeded.fillers - Object.keys(THREADS).length);
  if (homes.length >= seeded.fillers && sides.length >= wanted) return;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);
  const started = Date.now();
  say(`seeding a long history: ${seeded.fillers} Bots' own chats and ${wanted} side chats`);
  const fill = async (threadId: string, turns: number, marker: string) => {
    for (let index = 0; index < turns; index += 1) {
      const mark = index === turns - 1 ? marker : `m${index}`;
      await turn(threadId, scriptMessage(replyText(index, mark), 0), mark);
    }
  };
  // Each answered chat keeps an idle session, a process each: a restart now and then ends them, or
  // the server slows until a call to it times out (it did, at about 100).
  let sinceRestart = 0;
  const grow = async (list: Array<Seeded>, until: number, one: (index: number) => Promise<Seeded>) => {
    while (list.length < until) {
      const from = list.length;
      const batch = Math.min(6, until - from);
      list.push(...(await Promise.all(Array.from({ length: batch }, (_, offset) => one(from + offset)))));
      saveSeed(seeded);
      sinceRestart += batch;
      if (sinceRestart < 30) continue;
      await restartServer(seeded.bots.short.threadId);
      sinceRestart = 0;
    }
  };
  await grow(homes, seeded.fillers, async (index) => {
    const slug = `perf-bot-${String(index + 1).padStart(2, "0")}`;
    const stored = listing.value.bots.find((entry) => entry.botId === slug)?.state as { homeThreadId?: string; projectId?: string } | null | undefined;
    if (!stored?.homeThreadId || !stored.projectId) throw new Error(`${slug} has no chat of its own`);
    const marker = `last-home-${index}-${Date.now().toString(36)}`;
    await fill(stored.homeThreadId, 10, marker);
    return { slug, threadId: stored.homeThreadId, projectId: stored.projectId, marker, turns: 10 };
  });
  await grow(sides, wanted, async (index) => {
    const bot = index % 3 === 0 ? seeded.bots.mid : homes[index % homes.length]!;
    const threadId = String(await withT3((client) => client.launchThread({ projectId: bot.projectId, title: `Side chat ${index + 1}`, model: FAKE, runtimeMode: "approval-required" })));
    const marker = `last-side-${index}-${Date.now().toString(36)}`;
    await fill(threadId, 5, marker);
    return { slug: bot.slug, threadId, projectId: bot.projectId, marker, turns: 5 };
  });
  // No idle session left running: a person's computer has none after a night.
  await restartServer(seeded.bots.short.threadId);
  say(`a long history: ${seeded.fillers + 3 + sides.length} chats in ${Math.round((Date.now() - started) / 1000)} s`);
}

const seedFile = path.join(state, "perf-seed.json");
const saveSeed = (seeded: Seed) => fs.writeFileSync(seedFile, `${JSON.stringify(seeded, null, 2)}\n`, { mode: 0o600 });

async function seed(control: ReturnType<typeof makeControlClient>, environmentId: string): Promise<Seed> {
  if (fs.existsSync(tasksSeedFile)) throw new Error(`${state} holds the tasks scenario's Bots, which change every other scenario's numbers: give these scenarios their own --state`);
  const file = seedFile;
  if (!values.fresh && fs.existsSync(file)) {
    const saved = JSON.parse(fs.readFileSync(file, "utf8")) as Seed;
    if (saved.version === SEED_VERSION && saved.environmentId === environmentId && saved.fillers === FILLERS) return saved;
  }
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);
  const started = Date.now();
  say(`seeding ${FILLERS + 3} Bots and ${Object.values(THREADS).reduce((a, b) => a + b, 0)} turns (about 6 minutes, once per state dir)`);
  const bots = {} as Record<keyof typeof THREADS, Seeded>;
  await Promise.all(
    (Object.entries(THREADS) as Array<[keyof typeof THREADS, number]>).map(async ([kind, turns], order) => {
      const slug = `perf-${kind}`;
      const { projectId, threadId } = await makeBot(control, listing.value.root, environmentId, slug, `Perf ${kind}`, order);
      const marker = `last-${kind}-${Date.now().toString(36)}`;
      for (let index = 0; index < turns; index += 1) {
        const mark = index === turns - 1 ? marker : `m${index}`;
        await turn(threadId, scriptMessage(replyText(index, mark), 0), mark);
        if (index > 0 && index % 250 === 0) say(`  ${slug}: ${index}/${turns} turns`);
      }
      bots[kind] = { slug, threadId, projectId, marker, turns };
    }),
  );
  for (let index = 0; index < FILLERS; index += 1) await makeBot(control, listing.value.root, environmentId, `perf-bot-${String(index + 1).padStart(2, "0")}`, `Teammate ${String(index + 1).padStart(2, "0")}`, index);
  const result: Seed = { version: SEED_VERSION, environmentId, bots, fillers: FILLERS };
  saveSeed(result);
  say(`seeded in ${Math.round((Date.now() - started) / 1000)} s`);
  return result;
}

// ---- the browser -------------------------------------------------------------------------------

type Page = Awaited<ReturnType<Awaited<ReturnType<typeof launchChrome>>["newPage"]>>;
type Flat = Record<string, number>;
const PROFILES: Record<string, { readonly throttle: number }> = { fast: { throttle: 1 }, slow: { throttle: 4 } };
let errors = 0;
let work: Record<string, number> = {};
const did = (name: string, count = 1) => (work[name] = (work[name] ?? 0) + count);
const fail = (what: string) => {
  errors += 1;
  say(`ERROR ${what}`);
};

const FEED = `document.querySelector('[data-testid="main-pane"] [data-testid="chat-feed"]')`;
/** The feed's newest 30 rows: the content root's last children (older rows may sit in boxes there). */
const TAIL_ROWS = `(() => { const rows = []; for (let row = ${FEED}.firstElementChild.lastElementChild; row !== null && rows.length < 30; row = row.previousElementSibling) if (row.hasAttribute("data-row-key")) rows.push(row); return rows; })()`;
/** True in the frame in which the feed's last reply holds `marker` and is inside the view. */
const lastMessageShown = (marker: string) =>
  `(() => { const feed = ${FEED}; if (!feed) return false; const rows = feed.querySelectorAll('[data-row="assistant"]'); const last = rows[rows.length - 1]; if (!last || !last.textContent.includes(${JSON.stringify(marker)})) return false; const box = last.getBoundingClientRect(); return box.height > 0 && box.bottom > 0 && box.top < innerHeight; })()`;
const ROSTER_SHOWN = `document.querySelectorAll('[data-testid="roster-row"], [data-testid="roster-pin"]').length > 0`;
const rowLink = (slug: string) => `(() => { const row = document.querySelector('[data-testid="roster-row"][data-slug="${slug}"], [data-testid="roster-pin"][data-slug="${slug}"]'); return row ? (row.matches('a') ? row : row.querySelector('a')) : null; })()`;

class Net {
  sockets = 0;
  socketsClosed = 0;
  wsBytesIn = 0;
  wsFramesIn = 0;
  requests = 0;
  httpBytes = 0;
  sent: Array<string> = [];
  sentOn: Array<string> = [];
  private off: () => void;
  constructor(page: Page) {
    this.off = page.on((message: { method?: string; params?: any }) => {
      const params = message.params;
      if (message.method === "Network.webSocketCreated") this.sockets += 1;
      else if (message.method === "Network.webSocketClosed") this.socketsClosed += 1;
      else if (message.method === "Network.webSocketFrameReceived") {
        this.wsFramesIn += 1;
        this.wsBytesIn += params.response.payloadData.length;
      } else if (message.method === "Network.webSocketFrameSent") {
        // The RPC requests this page sends, one per subscription or command: "<tag> <thread>" and its socket.
        const text = String(params.response.payloadData);
        for (const tag of text.matchAll(/"tag":"([^"]+)"/g)) {
          const thread = /"threadId":"([^"]+)"/.exec(text)?.[1] ?? "";
          this.sent.push(`${tag[1]} ${thread}`.trim());
          this.sentOn.push(`${params.requestId} ${tag[1]} ${thread}`);
        }
      } else if (message.method === "Network.requestWillBeSent") this.requests += 1;
      else if (message.method === "Network.loadingFinished") this.httpBytes += params.encodedDataLength ?? 0;
    });
  }
  stop() {
    this.off();
    // A duplicate: the same subscription asked for twice on one socket.
    const counts = new Map<string, number>();
    for (const key of this.sentOn) counts.set(key, (counts.get(key) ?? 0) + 1);
    const subscribes = (list: ReadonlyArray<string>) => list.filter((tag) => /subscribe/i.test(tag));
    return { subscriptions: subscribes(this.sent).length, duplicateSubscriptions: [...counts].filter(([key, count]) => /subscribe/i.test(key) && count > 1).reduce((total, [, count]) => total + count - 1, 0), tags: [...new Set(subscribes(this.sent).map((tag) => tag.split(" ")[0]!))] };
  }
}

let shots = 0;
/** What the page showed when a wait gave up: a screenshot in --out and the main pane's first words. */
async function evidence(page: Page, what: string) {
  shots += 1;
  const file = path.join(path.resolve(values.out!), `timeout-${shots}.png`);
  const text = await page.evaluate(`(document.querySelector('[data-testid="main-pane"]') ?? document.body).innerText.replace(/\\s+/g, ' ').slice(0, 160)`).catch(() => "");
  await page.screenshot(file).catch(() => undefined);
  fail(`timed out waiting for ${what} at ${await page.evaluate("location.pathname").catch(() => "?")} (${file}; the page says: ${JSON.stringify(text)})`);
}

type Watched = { marks: Record<string, number>; interactive: number; longTasks: number; longTaskMs: number; longestTask: number; timedOut: boolean; gaveUp: boolean };
/** The chat page saying its Bot does not exist. */
const NO_BOT = `/There's no Bot called/.test((document.querySelector('[data-testid="main-pane"]') ?? document.body).textContent)`;
const KNOWN_NO_BOT = "page loads that said \"There's no Bot called …\" for a Bot that exists (retried)";

/**
 * Loads a Bot's chat and waits for `marks` (times since navigation start). A load that says the Bot
 * does not exist (a race between the first bot.json read and the connection, on any build) is
 * counted under "work done", not timed, and loaded again.
 */
async function loadBot(page: Page, slug: string, marks: Record<string, string>, options: { quietMs?: number; timeoutMs?: number; before?: () => Promise<unknown> } = {}): Promise<Watched> {
  for (let attempt = 0; ; attempt += 1) {
    await options.before?.();
    await navigate(page, `${web}/bots/${slug}`);
    const result = JSON.parse(await page.evaluate(`window.__perf.watch(${JSON.stringify(marks)}, { quietMs: ${options.quietMs ?? 1000}, timeoutMs: ${options.timeoutMs ?? 60_000}, since: 0, giveUp: ${JSON.stringify(NO_BOT)} })`)) as Watched;
    if (result.gaveUp && attempt < 4) {
      did(KNOWN_NO_BOT);
      continue;
    }
    if (result.timedOut) await evidence(page, Object.keys(marks).filter((name) => !(name in result.marks)).join(", ") || "the main thread to go quiet");
    return result;
  }
}

/** Starts a watch from now in the page without waiting for it; `await` the returned function after acting. */
async function arm(page: Page, marks: Record<string, string>, quietMs = 300, act = "") {
  await page.evaluate(`(() => { window.__armed = window.__perf.watch(${JSON.stringify(marks)}, { quietMs: ${quietMs}, timeoutMs: 120000, since: performance.now() }); ${act}; return 0; })()`);
  return async () => {
    const result = JSON.parse(await page.evaluate("window.__armed")) as Watched;
    if (result.timedOut) await evidence(page, Object.keys(marks).filter((name) => !(name in result.marks)).join(", ") || "quiet");
    return result;
  };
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

const CODES: Record<string, [string, number, string | undefined]> = { Enter: ["Enter", 13, "\r"], Backspace: ["Backspace", 8, undefined] };
async function press(page: Page, key: string) {
  const [code, vk, text] = CODES[key] ?? [/^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : key === " " ? "Space" : "", key.toUpperCase().charCodeAt(0), key];
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: vk, ...(text === undefined ? {} : { text }) });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk });
}
const COMPOSER = `document.querySelector('[data-testid="main-pane"] [data-testid="composer-input"]')`;
async function typeMessage(page: Page, text: string) {
  await page.evaluate(`(() => { const el = ${COMPOSER}; el.focus(); el.select(); return 0; })()`);
  await press(page, "Backspace");
  await page.send("Input.insertText", { text });
}
async function wheel(page: Page, ms: number) {
  const at = JSON.parse(await page.evaluate(`(() => { const r = ${FEED}.getBoundingClientRect(); return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2]); })()`)) as [number, number];
  const steps = Math.round(ms / 32);
  for (const delta of [-120, 120]) {
    for (let index = 0; index < steps; index += 1) {
      await page.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: at[0], y: at[1], deltaX: 0, deltaY: delta });
      await sleep(16);
    }
  }
}
const frames = async (page: Page, run: () => Promise<unknown>) => {
  await page.evaluate("window.__perf.framesStart(), 0");
  await run();
  return JSON.parse(await page.evaluate("window.__perf.framesStop()")) as { ms: number; frames: number; p50: number; p95: number; p99: number; max: number; dropped: number; longTasks: number; longTaskMs: number; longestTask: number; commits: number; rowsPerCommit: { median: number | null; max: number | null; walked: number }; componentsPerCommit: { median: number | null; max: number | null } };
};
type TraceEvent = { readonly name: string; readonly ph: string; readonly ts: number; readonly dur?: number; readonly pid: number; readonly tid: number; readonly args?: { readonly name?: string } };

/** `--trace`: a DevTools timeline trace from now until the returned stop is awaited. */
async function startTrace(page: Page): Promise<() => Promise<ReadonlyArray<TraceEvent>>> {
  const events: Array<TraceEvent> = [];
  const off = page.on((message: { method: string; params: { value: Array<TraceEvent> } }) => {
    if (message.method === "Tracing.dataCollected") events.push(...message.params.value);
  });
  await page.send("Tracing.start", { traceConfig: { includedCategories: ["devtools.timeline", "disabled-by-default-devtools.timeline", "v8", "blink"] }, transferMode: "ReportEvents" });
  return async () => {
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
    off();
    return events;
  };
}

/** Self time (ms) by event name on the page's main thread: each complete event less the events nested in it. */
function traceSummary(events: ReadonlyArray<TraceEvent>) {
  const main = events.find((event) => event.ph === "M" && event.name === "thread_name" && event.args?.name === "CrRendererMain");
  const spans = events.filter((event) => event.ph === "X" && main !== undefined && event.pid === main.pid && event.tid === main.tid && typeof event.dur === "number").toSorted((a, b) => a.ts - b.ts || b.dur! - a.dur!);
  const self = new Map<string, number>();
  // Where each kind of work was asked for: its enclosing events' names (outermost first), by total time.
  const within = new Map<string, Map<string, number>>();
  const stack: Array<{ readonly end: number; readonly name: string }> = [];
  for (const event of spans) {
    while (stack.length > 0 && stack.at(-1)!.end <= event.ts) stack.pop();
    const parent = stack.at(-1);
    if (parent !== undefined) self.set(parent.name, (self.get(parent.name) ?? 0) - event.dur!);
    self.set(event.name, (self.get(event.name) ?? 0) + event.dur!);
    const path = stack.map((entry) => entry.name).join(" > ");
    const paths = within.get(event.name) ?? new Map<string, number>();
    paths.set(path, (paths.get(path) ?? 0) + event.dur!);
    within.set(event.name, paths);
    stack.push({ end: event.ts + event.dur!, name: event.name });
  }
  const first = spans[0]?.ts ?? 0;
  const last = spans.reduce((end, event) => Math.max(end, event.ts + event.dur!), first);
  const top = [...self].map(([name, us]) => [name, Math.round(us / 100) / 10] as const).toSorted((a, b) => b[1] - a[1]).slice(0, 40);
  const ms = (us: number) => Math.round(us / 100) / 10;
  return {
    seconds: (last - first) / 1e6,
    selfMs: Object.fromEntries(top),
    within: Object.fromEntries(top.slice(0, 15).map(([name]) => [name, Object.fromEntries([...within.get(name)!].toSorted((a, b) => b[1] - a[1]).slice(0, 4).map(([path, us]) => [path, ms(us)] as const))] as const)),
  };
}

/** `--trace DIR`: the trace's summary (`<label>-<what>-<n>.trace-summary.json`) and the trace itself (`.trace.json`, for DevTools' Performance panel). */
function writeTrace(events: ReadonlyArray<TraceEvent>, what: string) {
  const dir = path.resolve(values.trace!);
  fs.mkdirSync(dir, { recursive: true });
  const base = `${currentLabel}-${what.replace(/[^a-z0-9]+/gi, "-")}`;
  let n = 1;
  while (fs.existsSync(path.join(dir, `${base}-${n}.trace-summary.json`))) n += 1;
  fs.writeFileSync(path.join(dir, `${base}-${n}.trace-summary.json`), JSON.stringify(traceSummary(events), null, 1));
  fs.writeFileSync(path.join(dir, `${base}-${n}.trace.json`), JSON.stringify({ traceEvents: events }));
}

const taskMs = async (page: Page) => {
  const { metrics } = (await page.send("Performance.getMetrics")) as { metrics: Array<{ name: string; value: number }> };
  const get = (name: string) => (metrics.find((metric) => metric.name === name)?.value ?? 0) * 1000;
  return { task: get("TaskDuration"), script: get("ScriptDuration"), layout: get("LayoutDuration"), style: get("RecalcStyleDuration") };
};
/** Feed rows loaded: their elements, and the rows a box drawn as one spacer holds (no element each: its `data-row-keys`). */
const LOADED_ROWS = `(${FEED}.querySelectorAll('[data-row-key]').length + [...${FEED}.querySelectorAll('[data-feed-spacer]')].reduce((sum, spacer) => sum + (spacer.dataset.rowKeys ? spacer.dataset.rowKeys.split(' ').length : 0), 0))`;
/** Feed rows with their content in the DOM: a windowed feed empties far rows and marks them `data-row-empty`. */
const MOUNTED_ROWS = `${FEED}.querySelectorAll('[data-row-key]:not([data-row-empty])').length`;
/** Live DOM nodes and JS heap after a full GC (detached nodes and garbage awaiting collection do not count). */
const afterGc = async (page: Page) => {
  await page.send("HeapProfiler.collectGarbage");
  const dom = (await page.send("Memory.getDOMCounters")) as { nodes: number };
  const heap = (await page.send("Runtime.getHeapUsage")) as { usedSize: number };
  return { nodes: dom.nodes, heapMB: heap.usedSize / 1048576 };
};
/** --heap-snapshot DIR: a V8 heap snapshot of the page (after a GC), `<label>-<what>-<n>.heapsnapshot`, for Chrome DevTools' Memory panel. */
const heapSnapshot = async (page: Page, what: string) => {
  const dir = path.resolve(values["heap-snapshot"]!);
  fs.mkdirSync(dir, { recursive: true });
  let n = 1;
  while (fs.existsSync(path.join(dir, `${currentLabel}-${what}-${n}.heapsnapshot`))) n += 1;
  const file = path.join(dir, `${currentLabel}-${what}-${n}.heapsnapshot`);
  const chunks: Array<string> = [];
  const off = page.on((message: { method?: string; params?: { chunk?: string } }) => {
    if (message.method === "HeapProfiler.addHeapSnapshotChunk") chunks.push(message.params!.chunk!);
  });
  await page.send("HeapProfiler.collectGarbage");
  await page.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false });
  off();
  fs.writeFileSync(file, chunks.join(""));
};
const openChat = async (page: Page, bot: Seeded, quietMs = 300) => {
  const done = await arm(page, { shown: lastMessageShown(bot.marker) }, quietMs, `${rowLink(bot.slug)}.click()`);
  return done();
};

// ---- scenarios ---------------------------------------------------------------------------------

async function loadScenario(page: Page, seeded: Seed): Promise<Flat> {
  const out: Flat = {};
  const bot = seeded.bots.short;
  for (const kind of ["cold", "warm"] as const) {
    let net: Net | null = null;
    const seen = await loadBot(page, bot.slug, { roster: ROSTER_SHOWN, chat: lastMessageShown(bot.marker) }, {
      before: async () => {
        net?.stop();
        // Cold: nothing kept from an earlier visit but the pairing (no HTTP cache, no IndexedDB).
        if (kind === "cold") {
          await page.send("Network.clearBrowserCache");
          await page.send("Storage.clearDataForOrigin", { origin: web, storageTypes: "indexeddb" }).catch(() => undefined);
        }
        net = new Net(page);
      },
    });
    const paints = JSON.parse(await page.evaluate("JSON.stringify(window.__perf.paints)")) as Record<string, number>;
    const traffic = net!.stop();
    const name = `load ${kind}`;
    out[`${name}: first contentful paint (ms)`] = paints["first-contentful-paint"] ?? Number.NaN;
    out[`${name}: usable roster (ms)`] = seen.marks.roster ?? Number.NaN;
    out[`${name}: chat's last message in view (ms)`] = seen.marks.chat ?? Number.NaN;
    out[`${name}: interactive (ms)`] = seen.interactive;
    out[`${name}: long tasks (count)`] = seen.longTasks;
    out[`${name}: long task time (ms)`] = seen.longTaskMs;
    out[`${name}: first paint (ms)`] = paints["first-paint"] ?? Number.NaN;
    const counted = net! as Net;
    out[`${name}: requests (count)`] = counted.requests;
    out[`${name}: bytes over HTTP (kB)`] = counted.httpBytes / 1024;
    out[`${name}: sockets opened (count)`] = counted.sockets;
    out[`${name}: subscriptions sent (count)`] = traffic.subscriptions;
    out[`${name}: bytes received over the socket (kB)`] = counted.wsBytesIn / 1024;
    did("loads");
  }
  return out;
}

async function openScenario(page: Page, seeded: Seed): Promise<Flat> {
  const out: Flat = {};
  // A fresh page load on a filler Bot, so each first open below is the first in this page.
  await loadBot(page, "perf-bot-01", { roster: ROSTER_SHOWN, composer: `!!${COMPOSER}` }, { quietMs: 800 });
  out["roster: rows in the DOM (count)"] = await page.evaluate(`document.querySelectorAll('[data-testid="roster-row"], [data-testid="roster-pin"]').length`);
  for (const kind of ["short", "mid", "long"] as const) {
    const bot = seeded.bots[kind];
    const first = await openChat(page, bot);
    out[`open ${bot.turns * 2}-message chat, first time: last message in view (ms)`] = first.marks.shown ?? Number.NaN;
    out[`open ${bot.turns * 2}-message chat, first time: long task time (ms)`] = first.longTaskMs;
    if (kind === "long") {
      out["open 2000-message chat: rows in the DOM (count)"] = await page.evaluate(`${FEED}.querySelectorAll('[data-row-key]').length`);
      out["open 2000-message chat: mounted rows (count)"] = await page.evaluate(MOUNTED_ROWS);
    }
    did("chats opened");
  }
  // Switching between chats this page has already shown.
  for (const kind of ["short", "mid", "long"] as const) {
    const bot = seeded.bots[kind];
    const again = await openChat(page, bot);
    out[`switch to ${bot.turns * 2}-message chat: last message in view (ms)`] = again.marks.shown ?? Number.NaN;
    out[`switch to ${bot.turns * 2}-message chat: long task time (ms)`] = again.longTaskMs;
    did("chats opened");
  }
  return out;
}

async function scrollScenario(page: Page, seeded: Seed): Promise<Flat> {
  const out: Flat = {};
  await loadBot(page, seeded.bots.long.slug, { chat: lastMessageShown(seeded.bots.long.marker) }, { quietMs: 800 });
  const windowed = await frames(page, () => wheel(page, 2000));
  out["scroll first window: frame p95 (ms)"] = windowed.p95;
  out["scroll first window: frames over 25 ms (count)"] = windowed.dropped;
  out["scroll first window: longest task (ms)"] = windowed.longestTask;
  // Page to the very top: hold the view at the top until no older page is left.
  const paged = JSON.parse(
    await page.evaluate(`(async () => {
      const feed = ${FEED};
      const from = window.__perf.longTasks.length;
      const t0 = performance.now();
      let rows = -1, changedAt = t0;
      for (;;) {
        feed.scrollTop = 0;
        const count = ${LOADED_ROWS};
        if (count !== rows) { rows = count; changedAt = performance.now(); }
        const more = feed.getAttribute('aria-busy') === 'true' || [...feed.querySelectorAll('button')].some((button) => /earlier/i.test(button.textContent));
        if ((!more && performance.now() - changedAt > 700) || performance.now() - changedAt > 10000 || performance.now() - t0 > 180000) break;
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
      const tasks = window.__perf.longTasks.slice(from);
      return JSON.stringify({ ms: changedAt - t0, rows, longest: tasks.reduce((most, [, d]) => Math.max(most, d), 0), longTaskMs: tasks.reduce((sum, [, d]) => sum + d, 0), stuck: performance.now() - changedAt > 10000 });
    })()`),
  ) as { ms: number; rows: number; longest: number; longTaskMs: number; stuck: boolean };
  if (paged.stuck) fail("paging to the top of the 2,000-message chat stalled");
  out["page to the top of 2000 messages: time (ms)"] = paged.ms;
  out["page to the top of 2000 messages: longest task (ms)"] = paged.longest;
  out["page to the top of 2000 messages: long task time (ms)"] = paged.longTaskMs;
  out["2000-message chat fully loaded: rows loaded (count)"] = paged.rows;
  out["2000-message chat fully loaded: rows in the DOM (count)"] = await page.evaluate(`${FEED}.querySelectorAll('[data-row-key]').length`);
  out["2000-message chat fully loaded: mounted rows (count)"] = await page.evaluate(MOUNTED_ROWS);
  out["2000-message chat fully loaded: DOM nodes (count)"] = (await afterGc(page)).nodes;
  if (values["heap-snapshot"] !== undefined) await heapSnapshot(page, "2000-message-chat-fully-loaded");
  did("rows paged in", paged.rows);
  const beforeWheel = await taskMs(page);
  const loaded = await frames(page, () => wheel(page, 2000));
  const afterWheel = await taskMs(page);
  out["scroll with every row loaded: style recalculation time per second (ms)"] = (afterWheel.style - beforeWheel.style) / (loaded.ms / 1000);
  out["scroll with every row loaded: layout time per second (ms)"] = (afterWheel.layout - beforeWheel.layout) / (loaded.ms / 1000);
  out["scroll with every row loaded: frame p95 (ms)"] = loaded.p95;
  out["scroll with every row loaded: frames over 25 ms (count)"] = loaded.dropped;
  out["scroll with every row loaded: longest task (ms)"] = loaded.longestTask;
  did("frames observed", windowed.frames + loaded.frames);
  Object.assign(out, await roundTrips(page, 5));
  Object.assign(out, await streamIntoLoaded(page, seeded, paged.rows));
  return out;
}

/** One trip through the fully loaded feed, in the page: down to the bottom, then back to the top, one screen per animation frame. */
const ROUND_TRIP = `(async () => {
  const feed = ${FEED};
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  const gaps = [];
  let mountedMax = 0, frames = 0, last = performance.now();
  const t0 = last;
  const tick = async () => {
    await frame();
    const at = performance.now();
    gaps.push(at - last);
    last = at;
    frames += 1;
    if (frames % 10 === 0) mountedMax = Math.max(mountedMax, ${MOUNTED_ROWS});
  };
  // "Held" for three frames in a row: a windowed feed may correct its heights as rows mount.
  let held = 0, stuck = false;
  for (const down of [true, false]) {
    held = 0;
    const from = performance.now();
    while (held < 3) {
      if (performance.now() - from > 120000) { stuck = true; break; }
      feed.scrollTop = down ? feed.scrollTop + feed.clientHeight : Math.max(0, feed.scrollTop - feed.clientHeight);
      await tick();
      const there = down ? feed.scrollHeight - feed.scrollTop - feed.clientHeight <= 1 : feed.scrollTop <= 0;
      held = there ? held + 1 : 0;
    }
  }
  mountedMax = Math.max(mountedMax, ${MOUNTED_ROWS});
  return JSON.stringify({ ms: performance.now() - t0, gaps, mountedMax, stuck });
})()`;

/** Memory in the fully loaded chat: `trips` round trips top to bottom and back, live DOM nodes and JS heap after GC at the start and after each. */
async function roundTrips(page: Page, trips: number): Promise<Flat> {
  const out: Flat = {};
  const name = "round trips in the fully loaded chat";
  await page.evaluate(`(async () => { const feed = ${FEED}; for (let i = 0; i < 3; i += 1) { feed.scrollTop = 0; await new Promise((r) => requestAnimationFrame(r)); } return 0; })()`);
  const samples = [await afterGc(page)];
  const times: Array<number> = [];
  const gaps: Array<number> = [];
  let mountedMax = 0;
  for (let trip = 0; trip < trips; trip += 1) {
    const result = JSON.parse(await page.evaluate(ROUND_TRIP)) as { ms: number; gaps: Array<number>; mountedMax: number; stuck: boolean };
    if (result.stuck) fail(`round trip ${trip + 1} through the fully loaded chat never reached its end`);
    times.push(result.ms);
    gaps.push(...result.gaps.slice(1));
    mountedMax = Math.max(mountedMax, result.mountedMax);
    samples.push(await afterGc(page));
    did("round trips");
  }
  const sorted = [...gaps].sort((a, b) => a - b);
  const median = (list: ReadonlyArray<number>) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]!;
  out[`${name}: DOM nodes at the start (count)`] = samples[0]!.nodes;
  out[`${name}: DOM nodes at the end (count)`] = samples.at(-1)!.nodes;
  out[`${name}: DOM nodes, max (count)`] = Math.max(...samples.map((sample) => sample.nodes));
  out[`${name}: JS heap at the start (MB)`] = samples[0]!.heapMB;
  out[`${name}: JS heap at the end (MB)`] = samples.at(-1)!.heapMB;
  out[`${name}: JS heap, max (MB)`] = Math.max(...samples.map((sample) => sample.heapMB));
  out[`${name}: mounted rows, max (count)`] = mountedMax;
  out[`${name}: time per round trip, median (ms)`] = median(times);
  out[`${name}: frame p95 (ms)`] = sorted.length === 0 ? Number.NaN : sorted[Math.min(sorted.length - 1, Math.floor(0.95 * sorted.length))]!;
  out[`${name}: frames over 25 ms (count)`] = gaps.filter((gap) => gap > 25).length;
  did("frames observed", gaps.length);
  return out;
}

/** Jump to the bottom of the fully loaded chat, then a streamed reply into it, then typing during a second one. */
async function streamIntoLoaded(page: Page, seeded: Seed, pagedRows: number): Promise<Flat> {
  const out: Flat = {};
  const label = "2000-message chat fully loaded";
  const atBottom = await page.evaluate(`(async () => {
    const feed = ${FEED};
    const t0 = performance.now();
    let held = 0;
    while (held < 5 && performance.now() - t0 < 30000) {
      feed.scrollTop = feed.scrollHeight;
      await new Promise((resolve) => requestAnimationFrame(resolve));
      held = feed.scrollHeight - feed.scrollTop - feed.clientHeight <= 1 ? held + 1 : 0;
    }
    return held >= 5;
  })()`);
  if (!atBottom) fail("the fully loaded chat never held at the bottom");
  await sleep(500);
  // The stream must run in the chat as paged in, not one the feed has trimmed back to a first window.
  const rows = (await page.evaluate(LOADED_ROWS)) as number;
  out[`stream, ${label}: rows loaded when it starts (count)`] = rows;
  out[`stream, ${label}: rows in the DOM when it starts (count)`] = await page.evaluate(`${FEED}.querySelectorAll('[data-row-key]').length`);
  if (rows < pagedRows) fail(`the fully loaded chat holds ${rows} rows before its stream, ${pagedRows} after paging`);
  Object.assign(out, await streamOnce(page, label, seeded.bots.long));
  Object.assign(out, await streamOnce(page, label, seeded.bots.long, { typing: true }));
  saveSeed(seeded);
  return out;
}

/** About 420 words in short paragraphs, a list and two code blocks: a reply that streams for several seconds. */
function streamText(marker: string): string {
  const parts: Array<string> = ["## Weekly brief", ""];
  for (let block = 0; block < 8; block += 1) {
    parts.push(`Step ${block + 1}: the part of the plan that touches the feed, the composer and the roster, with enough words to wrap twice on a phone and once on a wide screen.`, "");
    if (block % 3 === 0) parts.push("- the first thing that changed", "- the second, which depends on it", "- what is left for tomorrow", "");
    if (block % 4 === 1) parts.push("```ts", `export function part${block}(rows: ReadonlyArray<string>): number {`, "  return rows.filter((row) => row.trim().length > 0).length;", "}", "```", "");
  }
  parts.push(`That is everything for this week. ${marker}`);
  return parts.join("\n");
}

async function streamOnce(page: Page, label: string, bot: Seeded, options: { typing?: boolean; walk?: boolean } = {}): Promise<Flat> {
  const out: Flat = {};
  const marker = `stream-${Math.random().toString(36).slice(2, 8)}-end`;
  await page.evaluate(`window.__perf.walk = ${options.walk === true}, 0`);
  // The marks look only at the feed's last rows (the content root's last children): a count over
  // every row each frame cost the page time in proportion to the chat's length, which it then
  // reported as the stream's own (about 26 ms a second in the fully loaded chat).
  await page.evaluate(`window.__perf.tailBefore = new Set(${TAIL_ROWS}.map((row) => row.dataset.rowKey)), 0`);
  const fresh = (kind: string) => `${TAIL_ROWS}.some((row) => row.dataset.row === ${JSON.stringify(kind)} && !window.__perf.tailBefore.has(row.dataset.rowKey))`;
  await typeMessage(page, scriptMessage(streamText(marker), 12));
  const before = await taskMs(page);
  await page.evaluate("window.__perf.framesStart(), 0");
  const done = await arm(page, {
    sent: fresh("user"),
    firstText: fresh("assistant"),
    done: `${TAIL_ROWS}.some((row) => row.dataset.row === "assistant" && row.textContent.includes(${JSON.stringify(marker)}))`,
  });
  const profiling = values["cpu-profile"] !== undefined && !options.typing && !options.walk;
  const tracing = values.trace !== undefined && !options.typing && !options.walk ? await startTrace(page) : null;
  if (profiling) {
    await page.send("Profiler.enable");
    await page.send("Profiler.setSamplingInterval", { interval: 200 });
    await page.send("Profiler.start");
  }
  await press(page, "Enter");
  if (options.typing) {
    // Typing into the composer while the reply streams: 40 characters, one every 60 ms.
    await sleep(600);
    await page.evaluate(`${COMPOSER}.focus(), window.__perf.keysTake(), 0`);
    for (const char of "typing while the reply is still streaming ".slice(0, 40)) {
      await press(page, char);
      await sleep(60);
    }
  }
  const seen = await done();
  if (seen.marks.done !== undefined) bot.marker = marker;
  if (profiling) writeProfile(((await page.send("Profiler.stop")) as { profile: unknown }).profile, label);
  if (tracing !== null) writeTrace(await tracing(), label);
  const frame = JSON.parse(await page.evaluate("window.__perf.framesStop()")) as Awaited<ReturnType<typeof frames>>;
  const after = await taskMs(page);
  await page.evaluate("window.__perf.walk = false, 0");
  const streamSeconds = Math.max(0.001, ((seen.marks.done ?? 0) - (seen.marks.firstText ?? 0)) / 1000);
  if (options.typing) {
    const keys = JSON.parse(await page.evaluate("window.__perf.keysTake()")) as { keys: number; p50: number | null; p95: number | null; max: number | null };
    if (keys.keys < 30) fail(`only ${keys.keys} of 40 keystrokes reached the composer during the stream`);
    out[`typing during a stream, ${label}: key to next frame p50 (ms)`] = keys.p50 ?? Number.NaN;
    out[`typing during a stream, ${label}: key to next frame p95 (ms)`] = keys.p95 ?? Number.NaN;
    did("keys typed", keys.keys);
    await typeMessage(page, "");
  } else if (options.walk) {
    out[`stream, ${label}: feed rows rendered per commit, median (count)`] = frame.rowsPerCommit.median ?? Number.NaN;
    out[`stream, ${label}: feed rows rendered per commit, max (count)`] = frame.rowsPerCommit.max ?? Number.NaN;
    out[`stream, ${label}: components rendered per commit, median (count)`] = frame.componentsPerCommit.median ?? Number.NaN;
  } else {
    out[`stream, ${label}: send to your message shown (ms)`] = seen.marks.sent ?? Number.NaN;
    out[`stream, ${label}: send to first reply text (ms)`] = seen.marks.firstText ?? Number.NaN;
    out[`stream, ${label}: main-thread time per second of streaming (ms)`] = (after.task - before.task) / ((seen.marks.done ?? 1) / 1000);
    out[`stream, ${label}: script time per second of streaming (ms)`] = (after.script - before.script) / ((seen.marks.done ?? 1) / 1000);
    out[`stream, ${label}: layout and style time per second (ms)`] = (after.layout - before.layout + after.style - before.style) / ((seen.marks.done ?? 1) / 1000);
    out[`stream, ${label}: style recalculation time per second (ms)`] = (after.style - before.style) / ((seen.marks.done ?? 1) / 1000);
    out[`stream, ${label}: frame p95 (ms)`] = frame.p95;
    out[`stream, ${label}: frames over 25 ms (count)`] = frame.dropped;
    out[`stream, ${label}: longest task (ms)`] = frame.longestTask;
    out[`stream, ${label}: React commits per second (count)`] = frame.commits / streamSeconds;
    out[`stream, ${label}: reply streamed for (ms)`] = streamSeconds * 1000;
  }
  did("replies streamed");
  did("stream frames observed", frame.frames);
  return out;
}

async function streamScenario(page: Page, seeded: Seed, scratch: Seeded, instrumented: boolean): Promise<Flat> {
  const out: Flat = {};
  for (const [label, bot] of [["6-message chat", scratch], ["2000-message chat", seeded.bots.long]] as const) {
    await loadBot(page, bot.slug, { composer: `!!${COMPOSER}`, chat: lastMessageShown(bot.marker) }, { quietMs: 800 });
    Object.assign(out, await streamOnce(page, label, bot));
    if (instrumented) Object.assign(out, await streamOnce(page, label, bot, { walk: true }));
    if (label === "2000-message chat") Object.assign(out, await streamOnce(page, label, bot, { typing: true }));
  }
  saveSeed(seeded);
  return out;
}

/** The server of the stack this run started. */
function ownServer() {
  const match = /server pid (\d+)/.exec(openbots("status"));
  if (!match) throw new Error("the private stack reports no server pid");
  const server = ownProcess(runFolder, Number(match[1]));
  if (server === null) throw new Error("the private stack's server is not one this run started");
  return server;
}
const healthy = async () => {
  try {
    return (await fetch(`${t3Url}/.well-known/t3/environment`, { signal: AbortSignal.timeout(1000) })).ok;
  } catch {
    return false;
  }
};

async function wsScenario(page: Page, scratch: Seeded): Promise<Flat> {
  const out: Flat = {};
  const assistantWith = (marker: string) => `[...${FEED}.querySelectorAll('[data-row="assistant"]')].filter((row) => row.textContent.includes(${JSON.stringify(marker)})).length`;
  const STATE = `document.querySelector('[data-testid="connection-status"]')?.getAttribute('data-state')`;
  for (const kind of ["server restart", "network drop"] as const) {
    await loadBot(page, scratch.slug, { chat: lastMessageShown(scratch.marker), connected: `${STATE} === 'connected'` }, { quietMs: 800 });
    const marker = `recovered-${Math.random().toString(36).slice(2, 8)}`;
    // The page must be seen to lose the connection before "connected" counts as a recovery.
    await page.evaluate(`(() => { window.__sawDown = false; const tick = () => { if (${STATE} !== 'connected') window.__sawDown = true; else requestAnimationFrame(tick); }; tick(); return 0; })()`);
    const net = new Net(page);
    if (kind === "server restart") {
      // Our own stack's server (the pid `openbots status` names): its supervisor starts it again.
      const server = ownServer();
      const killedAt = Date.now();
      signalEach([server], "SIGTERM");
      while (await healthy()) await sleep(20);
      while (!(await healthy())) await sleep(50);
      out["server restart: server down for (ms)"] = Date.now() - killedAt;
    } else {
      await page.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      await page.evaluate("window.dispatchEvent(new Event('offline')), 0");
      await sleep(3000);
    }
    // A reply the page could not see arrive: sent once the server is back, while the page is still cut off.
    cachedToken = null;
    const sent = turn(scratch.threadId, scriptMessage(`A reply sent while this page was away. ${marker}`, 0), marker);
    if (kind === "network drop") await sent;
    // Timed from here: the server answers again, or the network is back.
    const done = await arm(page, { connected: `window.__sawDown && ${STATE} === 'connected'`, message: `${assistantWith(marker)} > 0` }, 1500);
    if (kind === "network drop") {
      await page.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      await page.evaluate("window.dispatchEvent(new Event('online')), 0");
    }
    const seen = await done();
    await sent;
    scratch.marker = marker;
    const traffic = net.stop();
    const copies = await page.evaluate(assistantWith(marker));
    const rowKeys = JSON.parse(await page.evaluate(`JSON.stringify([...${FEED}.querySelectorAll('[data-row-key]')].map((row) => row.getAttribute('data-row-key')))`)) as Array<string>;
    if (copies !== 1) fail(`${kind}: the reply sent meanwhile shows ${copies} times`);
    if (new Set(rowKeys).size !== rowKeys.length) fail(`${kind}: duplicate rows after recovery`);
    if (traffic.duplicateSubscriptions > 0) fail(`${kind}: ${traffic.duplicateSubscriptions} duplicate subscriptions`);
    out[`${kind}: reconnected after (ms)`] = seen.marks.connected ?? Number.NaN;
    out[`${kind}: the reply sent meanwhile in view after (ms)`] = seen.marks.message ?? Number.NaN;
    out[`${kind}: copies of that reply (count)`] = copies;
    out[`${kind}: sockets opened to recover (count)`] = net.sockets;
    out[`${kind}: subscriptions sent to recover (count)`] = traffic.subscriptions;
    out[`${kind}: duplicate subscriptions (count)`] = traffic.duplicateSubscriptions;
    out[`${kind}: bytes received to recover (kB)`] = net.wsBytesIn / 1024;
    did("recoveries");
  }
  return out;
}

async function soakScenario(page: Page, seeded: Seed, scratch: Seeded, ms: number): Promise<Flat> {
  const out: Flat = {};
  const sample = async () => {
    await page.send("HeapProfiler.collectGarbage").catch(() => undefined);
    const heap = (await page.send("Runtime.getHeapUsage")) as { usedSize: number };
    const dom = (await page.send("Memory.getDOMCounters")) as { nodes: number; jsEventListeners: number };
    return { heapMB: heap.usedSize / 1048576, nodes: dom.nodes, listeners: dom.jsEventListeners };
  };
  await loadBot(page, scratch.slug, { composer: `!!${COMPOSER}` }, { quietMs: 1000 });
  const samples = [await sample()];
  const started = Date.now();
  let nextSample = started + 60_000;
  for (let round = 0; Date.now() - started < ms; round += 1) {
    await openChat(page, seeded.bots.long, 200);
    await wheel(page, 600);
    await openChat(page, seeded.bots.mid, 200);
    await openChat(page, scratch, 200);
    await streamOnce(page, "soak", scratch);
    did("soak rounds");
    if (Date.now() >= nextSample) {
      samples.push(await sample());
      nextSample += 60_000;
    }
  }
  await openChat(page, scratch, 500);
  samples.push(await sample());
  out["soak: heap at the start (MB)"] = samples[0]!.heapMB;
  out["soak: heap at the end (MB)"] = samples.at(-1)!.heapMB;
  out["soak: heap peak (MB)"] = Math.max(...samples.map((entry) => entry.heapMB));
  out["soak: DOM nodes at the start (count)"] = samples[0]!.nodes;
  out["soak: DOM nodes at the end (count)"] = samples.at(-1)!.nodes;
  out["soak: event listeners at the end (count)"] = samples.at(-1)!.listeners;
  out["soak: minutes of use (min)"] = (Date.now() - started) / 60_000;
  return out;
}

// ---- the Tasks page with many rows ---------------------------------------------------------------

const tasksSeedFile = path.join(state, "perf-tasks-seed.json");
const TASK_BOTS = 10;
type TasksSeed = { readonly version: 2; readonly environmentId: string; readonly bots: Array<{ readonly slug: string; readonly projectId: string; readonly threadId: string }>; readonly done: Array<string>; readonly waiting: Array<string> };
const APPROVE = "/approve run";

/** Waits until a seeded chat's turn is over: answered, or waiting for an Allow. */
async function settled(threadId: string, waits: boolean) {
  const deadline = Date.now() + 120_000;
  for (;;) {
    // A refused read (the server just restarted, or no longer takes the token) is read again until the deadline.
    let refused: unknown = null;
    const chat = await withT3((client) => client.threadChat(threadId)).catch((error: unknown) => ((refused = error), null));
    if (chat === null) {
      if (Date.now() > deadline) throw new Error(`seeded Tasks chat ${threadId} could not be read: ${String((refused as Error | null)?.message ?? refused)}`);
      // A token the server no longer takes (401) is asked for again.
      cachedToken = null;
      await sleep(500);
      continue;
    }
    // A run that is only queued has not happened: its chat is not done today.
    if (waits ? chat.pending.approvals.length > 0 : chat.runs.at(-1)?.status === "completed" && !chat.activity.working) return;
    if (Date.now() > deadline) throw new Error(`seeded Tasks chat ${threadId} never ${waits ? "asked" : "finished"}`);
    await sleep(100);
  }
}

/** The private server again, with no Bot session left running (each answered chat keeps one, a process each). */
async function restartServer(probeThreadId: string) {
  openbots("stop");
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--no-web");
  cachedToken = null;
  // Until it answers a read of a chat it has.
  for (let tries = 0; ; tries += 1) {
    const ok = await withT3((client) => client.threadChat(probeThreadId)).then(() => true, () => false);
    if (ok) return;
    if (tries >= 120) throw new Error("the private server did not answer after a restart");
    await sleep(500);
  }
}

/**
 * Grows the tasks seed to `rows` chats (it never shrinks): a tenth wait on you (a command to allow),
 * the rest were answered today. The server is restarted every 200 answered chats, so their idle
 * sessions do not pile up. A restart drops what waits (the request dies with its session), so each
 * waiting chat is asked again here, after the last restart.
 */
async function seedTasks(control: ReturnType<typeof makeControlClient>, environmentId: string, rows: number): Promise<TasksSeed> {
  let saved: TasksSeed | null = fs.existsSync(tasksSeedFile) ? (JSON.parse(fs.readFileSync(tasksSeedFile, "utf8")) as TasksSeed) : null;
  if (saved !== null && (saved.environmentId !== environmentId || saved.version !== 2)) throw new Error(`${tasksSeedFile} is another server's or an older seed's: give the tasks scenario a fresh --state`);
  const save = (seed: TasksSeed) => fs.writeFileSync(tasksSeedFile, `${JSON.stringify(seed, null, 2)}\n`, { mode: 0o600 });
  if (saved === null) {
    const listing = await control.listBots();
    if (!listing.ok) throw new Error(`private control API: ${listing.error}`);
    const bots: TasksSeed["bots"] = [];
    for (let index = 0; index < TASK_BOTS; index += 1) {
      const slug = `perf-task-${String(index + 1).padStart(2, "0")}`;
      bots.push({ slug, ...(await makeBot(control, listing.value.root, environmentId, slug, `Tasks ${String(index + 1).padStart(2, "0")}`, index)) });
    }
    saved = { version: 2, environmentId, bots, done: [], waiting: [] };
    save(saved);
  }
  const seed = saved;
  const waitingTarget = Math.round(rows / 10);
  const doneTarget = rows - waitingTarget;
  const started = Date.now();
  const launch = async (index: number, waits: boolean) => {
    const bot = seed.bots[index % seed.bots.length]!;
    const threadId = String(
      await withT3((client) => client.launchThread({ projectId: bot.projectId, title: `Task ${index + 1}`, model: FAKE, runtimeMode: waits ? "approval-required" : "full-access", text: waits ? APPROVE : `Hello ${index + 1}` } as never)),
    );
    await settled(threadId, waits);
    return threadId;
  };
  if (seed.done.length < doneTarget) say(`seeding the Tasks page: ${seed.done.length} → ${doneTarget} answered chats`);
  let sinceRestart = 0;
  // A few at a time, saved after each batch, so a stopped run resumes where it was.
  while (seed.done.length < doneTarget) {
    const from = seed.done.length + seed.waiting.length;
    const batch = Array.from({ length: Math.min(4, doneTarget - seed.done.length) }, (_, offset) => from + offset);
    seed.done.push(...(await Promise.all(batch.map((index) => launch(index, false)))));
    save(seed);
    sinceRestart += batch.length;
    if (sinceRestart >= 200) {
      await restartServer(seed.bots[0]!.threadId);
      sinceRestart = 0;
      say(`  ${seed.done.length}/${doneTarget} answered chats`);
    }
  }
  if (sinceRestart > 0) await restartServer(seed.bots[0]!.threadId);
  while (seed.waiting.length < waitingTarget) {
    seed.waiting.push(await launch(seed.done.length + seed.waiting.length, true));
    save(seed);
  }
  // Each waiting chat asks again where its request did not survive a restart.
  let asked = 0;
  for (const threadId of seed.waiting) {
    const chat = await withT3((client) => client.threadChat(threadId));
    if (chat.pending.approvals.length > 0) continue;
    await withT3((client) => client.send(threadId, APPROVE));
    await settled(threadId, true);
    asked += 1;
  }
  say(`the Tasks page: ${seed.done.length} answered and ${seed.waiting.length} waiting (${asked} asked again) in ${Math.round((Date.now() - started) / 1000)} s`);
  return seed;
}

/** `--cpu-profile`: one measured pass's V8 CPU profile, as `<label>-<what>-<n>.cpuprofile`. */
function writeProfile(profile: unknown, what: string) {
  const dir = path.resolve(values["cpu-profile"]!);
  fs.mkdirSync(dir, { recursive: true });
  const base = `${currentLabel}-${what.replace(/[^a-z0-9]+/gi, "-")}`;
  let n = 1;
  while (fs.existsSync(path.join(dir, `${base}-${n}.cpuprofile`))) n += 1;
  fs.writeFileSync(path.join(dir, `${base}-${n}.cpuprofile`), JSON.stringify(profile));
}
const TASK_ROWS = `document.querySelectorAll('[data-testid=tasks-list] [data-testid=task-row]').length`;
/** Opens Tasks from a Bot's chat with the sidebar's row and measures it, then End and the wheel over the list. */
async function tasksScenario(page: Page, seeded: TasksSeed): Promise<Flat> {
  const out: Flat = {};
  const rows = seeded.done.length + seeded.waiting.length;
  const waiting = seeded.waiting.length;
  const name = `tasks ${rows} rows`;
  const home = seeded.bots[0]!;
  await loadBot(page, home.slug, { roster: ROSTER_SHOWN, tasksRow: `!!document.querySelector('[data-testid=tasks-nav]')` });
  const net = new Net(page);
  const before = (await page.send("Performance.getMetrics")) as { metrics: Array<{ name: string; value: number }> };
  // Shown: its rows, and the whole count the page, the sidebar's row and the badge share.
  const shown = `(() => { const count = document.querySelector('[data-testid=tasks-waiting-count]'); return !!count && count.textContent === ${JSON.stringify(String(waiting))} && ${TASK_ROWS} > 0; })()`;
  const opened = await (await arm(page, { shown }, 1000, `document.querySelector('[data-testid=tasks-nav]').click()`))();
  const after = (await page.send("Performance.getMetrics")) as { metrics: Array<{ name: string; value: number }> };
  const traffic = net.stop();
  const metric = (list: typeof before, key: string) => (list.metrics.find((entry) => entry.name === key)?.value ?? 0) * 1000;
  out[`${name}: open, rows shown (ms)`] = opened.marks.shown ?? Number.NaN;
  out[`${name}: open, longest main-thread task (ms)`] = opened.longestTask;
  out[`${name}: open, long tasks (count)`] = opened.longTasks;
  out[`${name}: open, long task time (ms)`] = opened.longTaskMs;
  out[`${name}: open, main-thread busy (ms)`] = metric(after, "TaskDuration") - metric(before, "TaskDuration");
  out[`${name}: open, chat subscriptions sent (count)`] = traffic.subscriptions;
  out[`${name}: rows in the DOM (count)`] = Number(await page.evaluate(TASK_ROWS));
  // What the page lists (a build before the window drew every row it listed).
  out[`${name}: rows listed (count)`] = Number(await page.evaluate(`document.querySelector('[data-testid=tasks-list]')?.dataset.rows ?? ${TASK_ROWS}`));
  out[`${name}: DOM nodes after a GC (count)`] = (await afterGc(page)).nodes;
  // End: the last row has the focus (the keys reach every row, drawn or not).
  const lastKey = `[...document.querySelectorAll('[data-testid=tasks-done] [data-testid=task-row]')].at(-1)?.dataset.taskKey`;
  await page.evaluate(`document.querySelector('[data-testid=tasks-list] [data-testid=task-row]').focus(), 0`);
  const ended = await (await arm(page, { focused: `document.activeElement?.dataset?.testid === 'task-row' && document.activeElement.dataset.taskKey === ${lastKey} && document.activeElement.closest('[data-testid=tasks-done]') !== null && document.activeElement.getBoundingClientRect().bottom <= innerHeight` }, 300, `document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }))`))();
  out[`${name}: End, last row focused (ms)`] = ended.marks.focused ?? Number.NaN;
  out[`${name}: End, longest main-thread task (ms)`] = ended.longestTask;
  // The wheel over the list for 2 s, up from the end.
  const at = JSON.parse(await page.evaluate(`(() => { const r = document.querySelector('[data-testid=tasks-page]').getBoundingClientRect(); return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2]); })()`)) as [number, number];
  const profiling = values["cpu-profile"] !== undefined;
  const tracing = values.trace !== undefined ? await startTrace(page) : null;
  if (profiling) {
    await page.send("Profiler.enable");
    await page.send("Profiler.setSamplingInterval", { interval: 200 });
    await page.send("Profiler.start");
  }
  const scrolled = await frames(page, async () => {
    for (let index = 0; index < 62; index += 1) {
      await page.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: at[0], y: at[1], deltaX: 0, deltaY: -240 });
      await sleep(16);
    }
  });
  if (profiling) writeProfile(((await page.send("Profiler.stop")) as { profile: unknown }).profile, `${name} wheel`);
  if (tracing !== null) writeTrace(await tracing(), `${name} wheel`);
  out[`${name}: wheel, frame p95 (ms)`] = scrolled.p95;
  out[`${name}: wheel, React commits (count)`] = scrolled.commits;
  out[`${name}: wheel, longest main-thread task (ms)`] = scrolled.longestTask;
  out[`${name}: wheel, rows in the DOM after (count)`] = Number(await page.evaluate(TASK_ROWS));
  // At rest a second later: the faces of the rows in view, and how many of them are alive (an
  // animation drawn in the avatar's stage, not its still drawing). A build that holds faces still
  // while the list moves must have them all alive again here.
  await sleep(1000);
  // In view: the face itself inside the page's scroller (a row clipped under its top edge shows no face).
  const faces = JSON.parse(await page.evaluate(`(() => { const view = document.querySelector('[data-testid=tasks-page]').getBoundingClientRect(); const rows = [...document.querySelectorAll('[data-testid=tasks-list] [data-testid=task-row]')].filter((row) => { const face = row.querySelector('[data-avatar-shape]'); const r = (face ?? row).getBoundingClientRect(); return r.bottom > view.top && r.top < view.bottom; }); return JSON.stringify({ shown: rows.length, alive: rows.filter((row) => row.querySelector('[data-avatar-stage] svg') !== null).length, still: rows.filter((row) => row.querySelector('[data-avatar-stage] svg') === null).map((row) => { const r = row.querySelector('[data-avatar-shape]').getBoundingClientRect(); return [Math.round(r.top - view.top), Math.round(r.bottom - view.top)]; }) }); })()`)) as { shown: number; alive: number; still: Array<[number, number]> };
  if (faces.still.length > 0) say(`  ${name}: still faces in view at rest (top, bottom in the page): ${JSON.stringify(faces.still)}`);
  out[`${name}: at rest after the wheel, rows in view (count)`] = faces.shown;
  out[`${name}: at rest after the wheel, faces alive in view (count)`] = faces.alive;
  did(`tasks scenario at ${rows} rows`);
  return out;
}

// ---- run ---------------------------------------------------------------------------------------

const loadNow = () => os.loadavg().map(round);
const loadStart = loadNow();
say(`load average at the start: ${loadStart.join(" / ")} (${os.cpus().length} cores)`);
const only = new Set(values.only!.split(","));
const tasksOnly = only.has("tasks");
if (tasksOnly && only.size > 1) throw new Error("--only tasks runs alone, on a state dir of its own (its Bots change every other scenario's numbers)");
const tasksRows = tasksOnly ? values["tasks-rows"]!.split(",").map(Number) : [];
if (tasksRows.some((rows) => !Number.isInteger(rows) || rows < 1) || tasksRows.some((rows, index) => index > 0 && rows <= tasksRows[index - 1]!)) throw new Error("--tasks-rows: counts that grow, like 20,517,2000 (the seed only grows)");
const runs = Number(values.runs);
const needsStack = [...only].some((name) => name !== "bundle");
type Collected = Map<string, Array<number>>;
const results = new Map<string, { errors: number; work: Record<string, number>; profiles: Map<string, Collected>; runLoads: Array<RunLoad> }>(variants.map((variant) => [variant.label, { errors: 0, work: {}, profiles: new Map(), runLoads: [] }]));
let exitCode = 0;
if (needsStack) {
  const control = () => makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(state, "control", "token"), "utf8").trim() });
  let scratch: Seeded | null = null;
  const servers: Array<{ close: () => void }> = [];
  try {
    // The server restart ends the server, so it must be this run's: a stack an earlier run kept goes first.
    if (only.has("ws")) openbots("stop");
    // The launcher runs the server and its control API; each build under test is served here, by
    // the launcher's own static handler, on its own port (a build's origin keeps its own pairing).
    openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--no-web");
    const t3Version = /server (\S+) at/.exec(openbots("status"))?.[1];
    for (const variant of variants) {
      servers.push(await startStaticServer({ root: variant.root, host: "127.0.0.1", port: variant.port, config: { defaultServerUrl: t3Url, ...(t3Version ? { t3Version } : {}), allowAnyBotProvider: true, controlUrl: `http://127.0.0.1:${values["control-port"]}` } }));
    }
    await withT3Script({ ...t3(), token: (JSON.parse(openbots("token", "--json", "--scope", "providers:manage", "--scope", "orchestration:operate", "--scope", "orchestration:read")) as { token: string }).token }, (client) =>
      client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
    );
    const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
    // The tasks scenario runs alone, on its own Bots (seeded per count in the run loop below).
    const seeded = tasksOnly ? ({ version: SEED_VERSION, environmentId, bots: {}, fillers: 0 } as unknown as Seed) : await seed(control(), environmentId);
    if (!tasksOnly && Number(values.chats) > 0) await seedChats(control(), seeded, Number(values.chats));
    // An earlier run's streamed replies moved a chat's last message: find the marker it ends with now.
    for (const bot of Object.values(seeded.bots)) {
      const last = (await withT3((client) => client.thread(bot.threadId))).messages.at(-1);
      const found = last?.role === "assistant" ? /(last-[a-z]+-[a-z0-9]+|stream-[a-z0-9]+-end|tail-[a-z0-9]+)/.exec(last.text)?.[1] : undefined;
      if (found !== undefined) bot.marker = found;
      else {
        bot.marker = `tail-${Date.now().toString(36)}`;
        await turn(bot.threadId, scriptMessage(`Back to it. ${bot.marker}`, 0), bot.marker);
      }
    }
    if (!tasksOnly) saveSeed(seeded);
    // A chat of this run's own for the streamed replies in a short chat and the reconnects.
    const listing = await control().listBots();
    if (!listing.ok) throw new Error(`private control API: ${listing.error}`);
    // A run that was killed left its scratch Bot behind.
    for (const entry of listing.value.bots) {
      if (entry.botId.startsWith("perf-run-")) await removeBot(control(), entry.botId, (entry.state as { projectId?: string } | null)?.projectId ?? "");
    }
    if (!tasksOnly) {
      const slug = `perf-run-${Date.now().toString(36)}`;
      const made = await makeBot(control(), listing.value.root, environmentId, slug, "Perf run", 3);
      const marker = `last-run-${Date.now().toString(36)}`;
      for (let index = 0; index < 3; index += 1) await turn(made.threadId, scriptMessage(replyText(index, index === 2 ? marker : `m${index}`), 0), index === 2 ? marker : `m${index}`);
      scratch = { slug, ...made, marker, turns: 3 };
    }

    for (const name of values.profiles!.split(",")) {
      const profile = PROFILES[name];
      if (!profile) throw new Error(`--profiles: one of ${Object.keys(PROFILES).join(", ")}`);
      // One Chrome per build, paired once; between its turns a build's page rests on about:blank.
      const browsers: Array<{ variant: (typeof variants)[number]; chrome: Awaited<ReturnType<typeof launchChrome>>; page: Page; collected: Collected }> = [];
      try {
        for (const variant of variants) {
          const chrome = await launchChrome({ timeoutMs: 200_000 });
          const collected: Collected = new Map();
          results.get(variant.label)!.profiles.set(name, collected);
          const page: Page = await chrome.newPage({ width: 1440, height: 900 });
          browsers.push({ variant, chrome, page, collected });
          await page.send("Performance.enable");
          await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `(${pageProbe.toString()})()` });
          if (variant.css !== null) await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `document.addEventListener("DOMContentLoaded", () => { const style = document.createElement("style"); style.textContent = ${JSON.stringify(variant.css)}; document.head.append(style); });` });
          const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", String(variant.port)))?.[0];
          if (!link) throw new Error("no pairing link");
          await page.goto(link);
          await page.waitFor("[data-testid=app-shell]", { timeout: 60_000 });
          await sleep(1500);
          await page.goto("about:blank");
          if (profile.throttle > 1) await page.send("Emulation.setCPUThrottlingRate", { rate: profile.throttle });
        }
        // The tasks scenario: each count seeded once, then measured over every run and build.
        for (const tier of tasksOnly ? tasksRows : [null]) {
          const tasksSeed = tier === null ? null : await seedTasks(control(), environmentId, tier);
          for (let run = 0; run < runs; run += 1) {
            for (const { variant, page, collected } of browsers) {
              const startLoad = loadNow();
              say(`${name} · ${variant.label}: run ${run + 1}/${runs} (load average ${startLoad.join(" / ")})`);
              web = variant.web;
              currentLabel = variant.label;
              const result = results.get(variant.label)!;
              const errorsBefore = errors;
              work = result.work;
              const add = (flat: Flat) => {
                for (const [key, value] of Object.entries(flat)) {
                  if (Number.isNaN(value)) fail(`${name} · ${variant.label}: no value for "${key}"`);
                  else collected.set(key, [...(collected.get(key) ?? []), value]);
                }
              };
              if (only.has("load")) add(await loadScenario(page, seeded));
              if (only.has("open")) add(await openScenario(page, seeded));
              if (only.has("scroll")) add(await scrollScenario(page, seeded));
              if (only.has("stream")) add(await streamScenario(page, seeded, scratch!, run === 0));
              if (only.has("ws")) {
                // While the server is down the page logs its refused requests: expected, not an error.
                const logged = page.consoleErrors.length;
                add(await wsScenario(page, scratch!));
                page.consoleErrors.length = logged;
              }
              if (only.has("soak") && name === "fast" && run === 0) add(await soakScenario(page, seeded, scratch!, Number(values["soak-ms"])));
              if (tasksSeed !== null) add(await tasksScenario(page, tasksSeed));
              errors += await page.evaluate("window.__perf ? window.__perf.errors : 0").catch(() => 0);
              await page.goto("about:blank");
              result.errors += errors - errorsBefore;
              const endLoad = loadNow();
              result.runLoads.push({ profile: name, run: run + 1, start: startLoad, end: endLoad });
              say(`${name} · ${variant.label}: run ${run + 1}/${runs} done (load average ${endLoad.join(" / ")})`);
            }
          }
        }
        for (const { variant, page } of browsers) {
          results.get(variant.label)!.errors += page.consoleErrors.length;
          errors += page.consoleErrors.length;
          for (const text of page.consoleErrors.slice(0, 5)) say(`page error (${variant.label}): ${text}`);
        }
      } finally {
        for (const { chrome } of browsers) await chrome.close();
      }
    }
  } catch (error) {
    exitCode = 1;
    fail(String((error as Error)?.stack ?? error));
  } finally {
    if (scratch !== null) await removeBot(control(), scratch.slug, scratch.projectId).catch(() => undefined);
    for (const server of servers) server.close();
    if (!values["keep-running"]) {
      try {
        openbots("stop");
      } catch {
        // already stopped
      }
    }
  }
}

let commit = "unknown";
try {
  commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();
} catch {
  // not a git checkout
}
fs.mkdirSync(path.resolve(values.out!), { recursive: true });
const loadEnd = loadNow();
say(`load average at the end: ${loadEnd.join(" / ")}`);
const reports: Array<Report> = [];
for (const variant of variants) {
  const bundle = bundleReport(variant.root);
  const result = results.get(variant.label)!;
  const metrics: Record<string, Record<string, Stat>> = {};
  for (const [profile, collected] of result.profiles) {
    metrics[profile] = Object.fromEntries(
      [...collected].map(([key, list]) => {
        const sorted = [...list].sort((a, b) => a - b);
        return [key, { median: sorted[Math.floor(sorted.length / 2)]!, min: sorted[0]!, max: sorted.at(-1)!, n: sorted.length }];
      }),
    );
  }
  const report: Report = { label: variant.label, commit, when: new Date().toISOString(), host: { cores: os.cpus().length, load: loadEnd, loadStart, loadEnd }, runLoads: result.runLoads, runs, errors: result.errors, work: result.work, bundle, metrics };
  reports.push(report);
  const file = path.join(path.resolve(values.out!), `${variant.label}.json`);
  fs.writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
  say(`\n== ${variant.label} (${variant.root}) ==`);
  say(`initial JS: ${bundle.initialJs.files} files, ${kb(bundle.initialJs.raw)} raw, ${kb(bundle.initialJs.gzip)} gzip; CSS: ${kb(bundle.initialCss.raw)} raw, ${kb(bundle.initialCss.gzip)} gzip; ${bundle.allJsFiles} JS files in all`);
  for (const chunk of bundle.largest) say(`  ${chunk.file}: ${chunk.holds.join(", ")}`);
  for (const [profile, table] of Object.entries(metrics)) {
    say(`${profile} (${PROFILES[profile]!.throttle}x CPU), median of ${runs} (range)`);
    for (const [name, stat] of Object.entries(table)) say(`  ${name}: ${round(stat.median)} (${round(stat.min)}–${round(stat.max)})${stat.n === runs ? "" : ` n=${stat.n}`}`);
  }
  say(`errors: ${result.errors}; work done: ${JSON.stringify(result.work)}`);
  say(`report: ${file}`);
}
if (reports.length === 2) {
  say("");
  compare(reports[0]!, reports[1]!);
}
say(`\ntotal errors: ${errors}`);
process.exit(errors > 0 || exitCode !== 0 ? 1 : 0);

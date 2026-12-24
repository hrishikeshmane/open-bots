#!/usr/bin/env node
// The windowed chat feed (features/chat/feedWindow.ts, useFeedWindow.ts) keeps every scroll
// behaviour a person relies on, in a long chat, on the PRODUCTION build served by a PRIVATE stack
// (its own state dir and ports, the fake agent) in headless Chrome over the DevTools protocol.
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/feed-window-e2e.ts [--t3-port 5577 --control-port 5578 --web-port 5579]
//     [--state DIR] [--turns 300] [--fresh] [--out DIR] [--only open,paging,window,widths,memory,stream,phone,reduced,room,reopen] (and held, by name only)
//
// A --state dir keeps the seeded Bot (one chat of --turns turns, about 2 minutes to seed, once), so a
// re-run with the same --state starts at once; without one the run seeds a scratch state and removes it. Checks, each a pass/fail line:
//   open     a load of the chat (cold, then a reload from the cache): sampled every frame from the
//            first frame with rows for a second, the last message is in view in every one (never the
//            top first); the last row is the chat's latest; wrappers unique, placeholders empty.
//   paging   older pages land at the top with no jump, by mouse wheel, touch, PageUp, Home and a
//            scrollbar drag (scrollTop in steps). The page's socket messages are held while the
//            input runs (so a page lands only once the input has stopped), the first fully visible
//            row is noted, the messages are let through, and that row is followed every frame until
//            the page has landed: it must stay at its viewport top within 2 px. Home on a focused
//            message reaches the first loaded message.
//   window   with every page loaded: rows = the server's messages (drawn, or held by a spacer: its
//            data-row-keys), mounted rows bounded, far rows drawn as empty spacers (row elements
//            bounded); a scroll up from the bottom to the top, 0.75 and 0.33 of a screen a step:
//            the first message in view, followed in every painted frame, moves by exactly the
//            scroll (no jump over 1 px), spacers turning into rows above the fold on the way; steps of
//            0.3 to 2 screens through the middle, down and up: the row first in view moved by exactly
//            the step 2 frames later (2 px), and the new first row holds still; a fast flick (big
//            wheel deltas): some row with content is in the view in every frame.
//   memory   five round trips top to bottom and back, by real wheel input a screen a notch, after GC:
//            the DOM nodes besides the rows' own stay as they were (after the first trip and trip after
//            trip), only rows near the view are filled and none grew, and the JS heap is flat (10 %).
//   held     only when --only names it, never in the suite: the same trips by a loop of this script's own
//            that writes scrollTop every frame, in a browser of its own, while garbage is collected.
//            Chrome's main thread ends up waiting for its own compositor for good (docs/dev/qa.md "A page
//            that waits for Chrome"): FAIL is that fault still there.
//            Never a gate: at a pixel ratio of 2 the loop froze 6 pages of 6, real input 0 of 246 runs.
// A page that does not answer is asked why (whyNoAnswer): its main thread asleep (waiting for the
// browser itself), busy (and where), its frames stopped, or a loop still going with frames coming; a
// wait for a frame that never comes ends by itself.
//   stream   a long reply streamed at the bottom: its bottom in view every frame and the bottom gap
//            steady frame to frame (the designed glide taken out); a wheel up mid-stream stops the
//            follow at once and shows "Jump to latest"; a new reply then says "New messages"; the
//            pill lands at the bottom.
//   phone    390x844 with touch: open at the bottom; the keyboard (the viewport 844 -> 500 -> 844)
//            keeps the last message in view and the composer on it; a pull down loads a page, no jump.
//   reduced  open and stream again under prefers-reduced-motion: reduce.
//   widths   with every page loaded, in the middle of the chat: Settings' three chat widths (the
//            root's data-chat-width, as Settings › General sets it: narrow, wide, medium) each keep
//            the first row in view where it was (2 px) once the rows refill; then steps of up to a
//            screen through rows measured at the old width move it by exactly the step, and every
//            two filled rows in view sit their margin apart (no gap, no overlap). A shot of each
//            width goes to --out.
//   room     a group chat of about 800 lines (two of these Bots; its log written once into the
//            private state): opens at the newest line with mounted rows bounded; window steps through
//            the middle hold the first row in view; a Reply's quote jumps to a far line, which fills,
//            sits in view and rings; a selection over four lines survives scrolling; ↑ moves the
//            focus line by line past emptied rows; a message sent at the bottom stays at the bottom
//            with the working row and the reply in view.
//   reopen   a reply taller than the view that ends in a code block comes while you are away: the
//            first open (from the sidebar, the app already live) has the "New" line and "Jump to
//            latest" offers the rest; that open marks the chat read on the server; a reload right
//            after (this browser's cache still holds the shell from before, as it is written at most
//            every 10 s) opens at the end in every frame of its first 2 s with no "New" line and no
//            "Jump to latest", the code block last.
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient, type RoomLine } from "../../packages/bot-kit/src/control/index.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { CHUNK_ROWS, HEAD_ROWS, SLACK_SCREENS, TAIL_ROWS } from "../../apps/bot-web/src/features/chat/feedWindow.ts";
import { startAndEnd } from "../lib/startAndEnd.mjs";
import { launchChrome } from "./cdp.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5579" },
    "t3-port": { type: "string", default: "5577" },
    "control-port": { type: "string", default: "5578" },
    state: { type: "string" },
    turns: { type: "string", default: "300" },
    fresh: { type: "boolean", default: false },
    out: { type: "string", default: path.join(os.tmpdir(), "feed-window-e2e") },
    only: { type: "string", default: "open,paging,window,widths,memory,stream,phone,reduced,room,reopen" },
  },
});
const ports = { web: values["web-port"]!, t3: values["t3-port"]!, control: values["control-port"]! };
for (const port of Object.values(ports)) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
const state = values.state ? path.resolve(values.state) : fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "feed-window-e2e-state-")));
if (/[\\/]\.t3([\\/]|$)/.test(state)) throw new Error("never under ~/.t3");
fs.mkdirSync(state, { recursive: true, mode: 0o700 });
const out = path.resolve(values.out!);
fs.mkdirSync(out, { recursive: true });
const only = new Set(values.only!.split(","));
const TURNS = Number(values.turns);

const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: state, OPEN_BOTS_SERVER_PORT: ports.t3, OPEN_BOTS_CONTROL_PORT: ports.control, OPEN_BOTS_WEB_PORT: ports.web };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const r1 = (value: number | null | undefined) => (value === null || value === undefined ? value : Math.round(value * 10) / 10);
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};
const FAKE = { instanceId: "fake", model: "default" };
const SLUG = "feed-window";
const SEED_VERSION = 1;
const t3Url = `http://127.0.0.1:${ports.t3}`;
const web = `http://127.0.0.1:${ports.web}`;

let cachedToken: { readonly token: string; readonly at: number } | null = null;
const t3 = () => {
  if (cachedToken === null || Date.now() - cachedToken.at > 10 * 60_000) cachedToken = { token: (JSON.parse(openbots("token", "--json")) as { token: string }).token, at: Date.now() };
  return { url: t3Url, token: cachedToken.token };
};
const scriptMessage = (text: string, chunkMs: number) => `/script ${JSON.stringify({ chunkMs, steps: [{ say: text }] })}`;
/** A reply as a Bot writes one (scripts/qa/perf.ts): mostly a few sentences, now and then a list or a code block. */
function replyText(index: number, marker: string): string {
  const lines = [`Note ${index + 1}: the brief is updated and the two open items are tracked. ${marker}`];
  if (index % 3 === 1) lines.push("", "I checked the calendar and the inbox first, then compared this week's numbers with last week's; nothing needs you today.");
  if (index % 7 === 2) lines.push("", "- **Mon** planning moved to Thursday", "- **Tue** vendor call, notes attached", "- **Wed** the draft goes out for review", "- **Fri** retro, 30 minutes");
  if (index % 10 === 4) lines.push("", "```ts", `export function step${index}(rows: ReadonlyArray<string>): number {`, "  let total = 0;", "  for (const row of rows) {", "    if (row.trim().length === 0) continue;", "    total += row.length;", "  }", "  return total;", "}", "```");
  return lines.join("\n");
}
/** A reply that streams for a while and grows taller than the view: `blocks` paragraphs, lists and code. */
function longText(marker: string, blocks: number): string {
  const parts: Array<string> = ["## Weekly brief", ""];
  for (let block = 0; block < blocks; block += 1) {
    parts.push(`Step ${block + 1}: the part of the plan that touches the feed, the composer and the roster, with enough words to wrap twice on a phone and once on a wide screen.`, "");
    if (block % 3 === 0) parts.push("- the first thing that changed", "- the second, which depends on it", "- what is left for tomorrow", "");
    if (block % 4 === 1) parts.push("```ts", `export function part${block}(rows: ReadonlyArray<string>): number {`, "  return rows.filter((row) => row.trim().length > 0).length;", "}", "```", "");
  }
  parts.push(`That is everything for this week. ${marker}`);
  return parts.join("\n");
}
const MARKER = /fw-[a-z0-9]+/g;
const newMarker = (kind: string) => `fw-${kind}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** One turn through the script client: send, then wait until the run is done with `marker` in the reply. */
async function turn(threadId: string, text: string, marker: string, timeoutMs = 90_000) {
  await withT3Script(t3(), (client) => client.send(threadId, text));
  const started = Date.now();
  for (;;) {
    const view = await withT3Script(t3(), (client) => client.thread(threadId));
    if (!view.running && view.messages.at(-1)?.role === "assistant" && view.messages.at(-1)!.text.includes(marker)) return;
    if (Date.now() - started > timeoutMs) throw new Error(`a turn did not finish in ${timeoutMs} ms (run ${view.runStatus})`);
    await sleep(40);
  }
}

async function makeBot(control: ReturnType<typeof makeControlClient>, root: string, environmentId: string, slug: string, name: string) {
  const workspaceRoot = path.join(root, slug);
  const folder = await control.createBotFolder(slug);
  if (!folder.ok) throw new Error(`${slug}: ${folder.error}`);
  const spec = { specVersion: 1, id: slug, version: "1.0.0", name, description: "QA: the windowed feed.", avatar: { shape: "squircle", color: "#3b82c4" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa feed window" } };
  const botJson = `${JSON.stringify(spec, null, 2)}\n`;
  const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: name }));
  await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
  const threadId = String(await withT3Script(t3(), (client) => client.launchThread({ projectId, title: name, model: FAKE, runtimeMode: "approval-required" })));
  await withT3Script(t3(), (client) => client.pinThread(threadId));
  await withT3Script(t3(), (client) => client.setAutoSettle(threadId, false));
  const botState = { ...(botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
  const saved = await control.putBotState(slug, botState as never, { create: true });
  if (!saved.ok) throw new Error(`BotState ${slug}: ${saved.error}`);
  return { projectId, threadId };
}

type Seed = { readonly version: number; readonly environmentId: string; readonly slug: string; readonly threadId: string; readonly projectId: string; readonly turns: number };
const seedFile = path.join(state, "feed-window-seed.json");
async function seed(control: ReturnType<typeof makeControlClient>, environmentId: string): Promise<Seed> {
  if (!values.fresh && fs.existsSync(seedFile)) {
    const saved = JSON.parse(fs.readFileSync(seedFile, "utf8")) as Seed;
    if (saved.version === SEED_VERSION && saved.environmentId === environmentId && saved.turns === TURNS) return saved;
  }
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);
  if (listing.value.bots.some((bot: { readonly botId: string }) => bot.botId === SLUG)) throw new Error(`${SLUG} exists in ${state} without a matching seed file: use another --state or remove that dir`);
  const started = Date.now();
  say(`seeding ${TURNS} turns (once per state dir)`);
  const { projectId, threadId } = await makeBot(control, listing.value.root, environmentId, SLUG, "Feed Window");
  for (let index = 0; index < TURNS; index += 1) {
    const mark = `fw-s${index}`;
    await turn(threadId, scriptMessage(replyText(index, mark), 0), mark);
    if (index > 0 && index % 50 === 0) say(`  ${index}/${TURNS} turns`);
  }
  const result: Seed = { version: SEED_VERSION, environmentId, slug: SLUG, threadId, projectId, turns: TURNS };
  fs.writeFileSync(seedFile, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
  fs.writeFileSync(countFile, `${JSON.stringify({ messages: TURNS * 2 })}\n`);
  say(`seeded in ${Math.round((Date.now() - started) / 1000)} s`);
  return result;
}

/** How many user and assistant messages the chat holds: counted as this script adds them (T3's own read is a window of the latest). */
const countFile = path.join(state, "feed-window-count.json");
const ledger = {
  get: () => (fs.existsSync(countFile) ? (JSON.parse(fs.readFileSync(countFile, "utf8")) as { messages: number }).messages : TURNS * 2),
  add: (count: number) => fs.writeFileSync(countFile, `${JSON.stringify({ messages: ledger.get() + count })}\n`),
};
/** The chat's latest reply's marker and how many user and assistant messages the server holds. */
async function serverView(threadId: string) {
  const view = await withT3Script(t3(), (client) => client.thread(threadId));
  const messages = view.messages.filter((message: { readonly role: string }) => message.role === "user" || message.role === "assistant");
  const last = [...view.messages].reverse().find((message: { readonly role: string }) => message.role === "assistant");
  return { messages: ledger.get(), window: messages.length, marker: last ? ([...last.text.matchAll(MARKER)].at(-1)?.[0] ?? null) : null };
}

// ---- the page's probe: installed on every document before the app runs ------------------------
// window.__fw: the feed, its visible part (above the floating composer), its rows, the first fully
// visible row, a settle, a hold on the server socket's incoming messages, and frame samplers.
// window.__fwOpen: every frame from the navigation on, once the feed has rows, for 2 s.
const PROBE = String.raw`(() => {
  const gate = { on: false, queue: [], seen: 0 };
  const Real = window.WebSocket;
  window.WebSocket = new Proxy(Real, {
    construct(Target, args) {
      const socket = Reflect.construct(Target, args);
      const add = socket.addEventListener.bind(socket);
      const remove = socket.removeEventListener.bind(socket);
      const wrapped = new Map();
      const through = (run) => { gate.seen += 1; if (gate.on || gate.queue.length > 0) gate.queue.push(run); else run(); };
      socket.addEventListener = (type, listener, options) => {
        if (type !== "message" || !listener) return add(type, listener, options);
        let inner = wrapped.get(listener);
        if (!inner) { inner = (event) => through(() => (typeof listener === "function" ? listener.call(socket, event) : listener.handleEvent(event))); wrapped.set(listener, inner); }
        return add(type, inner, options);
      };
      socket.removeEventListener = (type, listener, options) => remove(type, (type === "message" && wrapped.get(listener)) || listener, options);
      let handler = null, inner = null;
      Object.defineProperty(socket, "onmessage", { configurable: true, get: () => handler, set: (fn) => {
        if (inner) remove("message", inner);
        handler = fn;
        inner = typeof fn === "function" ? (event) => through(() => fn.call(socket, event)) : null;
        if (inner) add("message", inner);
      } });
      return socket;
    },
  });
  // Older history pages come over HTTP (T3's thread history route): held the same way.
  const realFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input && input.url ? input.url : String(input);
    const response = realFetch(input, init);
    if (!/\/history(\?|$)/.test(url)) return response;
    return response.then((value) => (gate.on || gate.queue.length > 0 ? new Promise((resolve) => { gate.seen += 1; gate.queue.push(() => resolve(value)); }) : value));
  };
  const fw = (window.__fw = {});
  fw.gate = {
    hold() { gate.on = true; return 0; },
    release() { gate.on = false; const n = gate.queue.length; while (gate.queue.length > 0) gate.queue.shift()(); return n; },
    held: () => gate.queue.length,
    seen: () => gate.seen,
  };
  fw.feed = () => document.querySelector('[data-testid="main-pane"] [data-testid="chat-feed"]') || document.querySelector('[data-testid="chat-feed"]') || document.querySelector('[data-testid="room-feed"]');
  // Every wait for a frame, told apart from outside (whyNoAnswer): how many came, and the step a loop is at.
  fw.pulse = { frames: 0, at: performance.now(), note: "" };
  /** The next frame. None for 10 s while the main thread is free: it says so and ends, instead of waiting on. */
  fw.frame = () => new Promise((resolve, reject) => {
    let timer = 0, asked = 0;
    const wait = () => {
      asked = performance.now();
      timer = setTimeout(() => {
        // Late by a second: the main thread was held, so the frame had no chance either. Give it one.
        if (performance.now() - asked > 11000) return wait();
        reject(new Error("no frame for 10 s: frames stopped (the main thread is free, the page " + document.visibilityState + ")"));
      }, 10000);
    };
    wait();
    requestAnimationFrame(() => { clearTimeout(timer); fw.pulse.frames += 1; fw.pulse.at = performance.now(); resolve(fw.pulse.at); });
  });
  /** The feed's visible part: under a phone's floating header, above the floating composer (its padding). */
  fw.view = (feed) => {
    const box = feed.getBoundingClientRect();
    const style = getComputedStyle(feed);
    const top = box.top + (innerWidth < 768 ? parseFloat(style.paddingTop) || 0 : 0);
    return { top, bottom: box.bottom - (parseFloat(style.paddingBottom) || 0) };
  };
  fw.rows = (feed) => feed.querySelectorAll("[data-row-key]");
  /** The first row (index) whose box reaches below y (rows grow down with their index). */
  fw.firstBelow = (rows, y) => {
    let low = 0, high = rows.length - 1, found = rows.length;
    while (low <= high) { const mid = (low + high) >> 1; if (rows[mid].getBoundingClientRect().bottom > y) { found = mid; high = mid - 1; } else low = mid + 1; }
    return found;
  };
  /** The first fully visible row and its top in the view (px); else the first row the view meets. */
  fw.anchor = () => {
    const feed = fw.feed();
    const view = fw.view(feed);
    const rows = fw.rows(feed);
    // A message row first (a date caption moves to the new first message when a page lands above it).
    let first = null, full = null;
    for (let index = fw.firstBelow(rows, view.top); index < rows.length; index += 1) {
      const box = rows[index].getBoundingClientRect();
      if (box.top >= view.bottom) break;
      const entry = { key: rows[index].dataset.rowKey, index, top: box.top - view.top, height: box.height, placeholder: rows[index].hasAttribute("data-row-empty") };
      if (box.height > 0 && box.top >= view.top - 0.5 && box.bottom <= view.bottom + 0.5) {
        if (rows[index].dataset.row === "user" || rows[index].dataset.row === "assistant") return entry;
        if (full === null) full = entry;
      }
      if (first === null) first = { ...entry, partial: true };
    }
    return full || first;
  };
  fw.row = (key) => fw.feed().querySelector('[data-row-key="' + CSS.escape(key) + '"]');
  fw.topOf = (key) => { const row = fw.row(key); return row ? row.getBoundingClientRect().top - fw.view(fw.feed()).top : null; };
  /** The keys of the rows a box drawn as one spacer holds (no element each: useFeedWindow SPACER_ATTR). */
  fw.spacerKeys = (feed) => [...feed.querySelectorAll("[data-feed-spacer]")].flatMap((spacer) => (spacer.dataset.rowKeys || "").split(" ").filter(Boolean));
  fw.stats = () => {
    const feed = fw.feed();
    const all = [...fw.rows(feed)];
    const placeholders = all.filter((row) => row.hasAttribute("data-row-empty"));
    const held = fw.spacerKeys(feed);
    const spacers = [...feed.querySelectorAll("[data-feed-spacer]")];
    return {
      // Every loaded row: an element, or a row a spacer holds.
      wrappers: all.length + held.length,
      elements: all.length,
      spacers: spacers.length,
      spacersWithChildren: spacers.filter((spacer) => spacer.childElementCount > 0).length,
      unique: new Set([...all.map((row) => row.dataset.rowKey), ...held]).size,
      mounted: all.length - placeholders.length,
      placeholders: placeholders.length,
      placeholdersWithChildren: placeholders.filter((row) => row.childElementCount > 0).length,
      placeholdersFlat: placeholders.filter((row) => row.offsetHeight <= 0).length,
      messages: feed.querySelectorAll('[data-row-key][data-row="user"], [data-row-key][data-row="assistant"]').length + held.filter((key) => /^(user|assistant):/.test(key)).length,
      busy: feed.getAttribute("aria-busy") === "true",
      more: feed.getAttribute("aria-busy") === "true" || [...feed.querySelectorAll("button")].some((button) => /earlier/i.test(button.textContent)),
      st: feed.scrollTop, sh: feed.scrollHeight, ch: feed.clientHeight, gap: feed.scrollHeight - feed.scrollTop - feed.clientHeight,
    };
  };
  /** Until scrollTop, the row count and aria-busy hold for frames frames (or maxMs). */
  fw.settle = async (maxMs = 2000, frames = 4) => {
    const feed = fw.feed();
    const t0 = performance.now();
    let last = null, same = 0;
    while (performance.now() - t0 < maxMs) {
      await fw.frame();
      const now = feed.scrollTop + ":" + fw.rows(feed).length + ":" + feed.getAttribute("aria-busy");
      if (now === last) { same += 1; if (same >= frames) break; } else { same = 0; last = now; }
    }
    return fw.stats();
  };
  /** Lets the held messages through and follows anchor every frame (and at the commit) until the page has landed. */
  fw.watchLanding = async (anchor, maxMs = 10000) => {
    const feed = fw.feed();
    const rows0 = fw.rows(feed).length;
    const t0 = performance.now();
    const tops = [];
    let landedAt = null, atCommit = null;
    // What each DOM change did, for a failure's detail: rows, the anchor's top, scrollTop, scrollHeight.
    const trace = [];
    const note = (what) => { if (trace.length < 60) trace.push([what, Math.round(performance.now() - t0), fw.rows(feed).length, Math.round((fw.topOf(anchor.key) ?? NaN) - anchor.top), Math.round(feed.scrollTop), Math.round(feed.scrollHeight)]); };
    feed.addEventListener("scroll", () => note("scroll"));
    const observer = new MutationObserver(() => { note("dom"); if (atCommit === null && fw.rows(feed).length > rows0) atCommit = fw.topOf(anchor.key); });
    observer.observe(feed, { childList: true, subtree: true });
    // The rows in view before the page lands, with their tops: after it, how far each moved.
    const viewRows = () => { const view = fw.view(feed); return [...fw.rows(feed)].filter((row) => { const box = row.getBoundingClientRect(); return box.bottom > view.top && box.top < view.bottom; }).slice(0, 8).map((row) => [row.dataset.rowKey.slice(0, 18), row.dataset.row, row.hasAttribute("data-row-empty") ? "e" : "f", Math.round(row.getBoundingClientRect().top - view.top), Math.round(row.getBoundingClientRect().height)]); };
    const inViewBefore = viewRows();
    // Every write to the feed's scrollTop while it lands, with the value written and where the anchor was then.
    const own = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop");
    Object.defineProperty(feed, "scrollTop", { configurable: true, get: () => own.get.call(feed), set: (value) => { note("set:" + Math.round(value) + ":" + (new Error().stack || "").split("\n").slice(2, 4).map((line) => line.trim().slice(0, 60)).join("|")); own.set.call(feed, value); note("after-set"); } });
    const ownScrollTo = feed.scrollTo;
    feed.scrollTo = (...args) => { note("scrollTo"); ownScrollTo.apply(feed, args); note("after-scrollTo"); };
    const released = fw.gate.release();
    while (performance.now() - t0 < maxMs) {
      await fw.frame();
      const count = fw.rows(feed).length;
      const top = fw.topOf(anchor.key);
      tops.push(top);
      if (landedAt === null && count > rows0) landedAt = tops.length - 1;
      if (landedAt !== null && feed.getAttribute("aria-busy") !== "true" && tops.length - landedAt > 20) break;
    }
    observer.disconnect();
    delete feed.scrollTop;
    delete feed.scrollTo;
    fw.lastTrace = { trace, inViewBefore, inViewAfter: viewRows(), firstRows: [...fw.rows(feed)].slice(0, 4).map((row) => [row.dataset.rowKey.slice(0, 18), row.dataset.row]), heldRowsAfter: inViewBefore.map(([key]) => { const row = [...fw.rows(feed)].find((candidate) => candidate.dataset.rowKey.startsWith(key)); return row ? Math.round(row.getBoundingClientRect().top - fw.view(feed).top) : null; }) };
    const devs = tops.filter((top) => top !== null).map((top) => Math.abs(top - anchor.top));
    const worst = devs.length ? devs.indexOf(Math.max(...devs)) : -1;
    return { released, rows0, rows1: fw.rows(feed).length, landed: landedAt !== null, landedMs: landedAt === null ? null : Math.round(performance.now() - t0), atCommit: atCommit === null ? null : atCommit - anchor.top, maxDev: devs.length ? Math.max(...devs) : null, worstFrame: worst, endDev: devs.length ? devs[devs.length - 1] : null, frames: tops.length, lost: tops.some((top) => top === null), lostFrames: tops.filter((top) => top === null).length, lostAtEnd: tops.length > 0 && tops[tops.length - 1] === null, keysNow: fw.row(anchor.key) ? null : [...fw.rows(feed)].map((row) => row.dataset.rowKey).filter((key) => key.includes(anchor.key.split(":").slice(1).join(":").slice(0, 12))) };
  };
  /** In-page window steps: each step of s screens (direction 1 down, -1 up), the first row in view checked 2 frames later. */
  /**
   * From the bottom of the loaded chat to its top, screens of a screen per step: before each step
   * the first fully visible message (its top in the view), the scroll set at once, then that row's
   * top in every painted frame of the next three (fw.everyFrame). A jump is the row moving by other
   * than the scroll: a spacer turning into rows above the fold, a row's height changing, a hold.
   */
  fw.scrollUp = async (screens) => {
    const feed = fw.feed();
    feed.scrollTop = feed.scrollHeight;
    await fw.settle(2000, 5);
    let worst = 0, at = null, steps = 0, frames = 0, missing = 0, over1 = 0, expanded = 0;
    const spacersAt = () => feed.querySelectorAll("[data-feed-spacer]").length;
    let spacersBefore = spacersAt();
    for (let guard = 0; guard < 8000 && feed.scrollTop > 0; guard += 1) {
      await fw.frame();
      const before = fw.anchor();
      if (before === null) { missing += 1; feed.scrollTop -= 200; continue; }
      const from = feed.scrollTop;
      feed.scrollTop = Math.max(0, from - Math.round(screens * feed.clientHeight));
      const applied = feed.scrollTop - from;
      const want = before.top - applied;
      const seen = [];
      await new Promise((resolve) => {
        const stop = fw.everyFrame(() => {
          seen.push(fw.topOf(before.key));
          if (seen.length >= 3) { stop(); resolve(0); }
        });
      });
      steps += 1;
      for (const top of seen) {
        frames += 1;
        if (top === null) { missing += 1; continue; }
        const off = Math.abs(top - want);
        if (off > 1) over1 += 1;
        if (off > worst) { worst = off; at = { key: before.key.slice(0, 24), step: steps, scrollTop: Math.round(from), applied, want: Math.round(want * 10) / 10, top: Math.round(top * 10) / 10 }; }
      }
      const spacersNow = spacersAt();
      if (spacersNow < spacersBefore) expanded += spacersBefore - spacersNow;
      spacersBefore = spacersNow;
    }
    return { steps, frames, missing, over1, worst: Math.round(worst * 100) / 100, at, spacersTurnedIntoRows: expanded, reachedTop: feed.scrollTop === 0 };
  };
  fw.steps = async (list, direction) => {
    const feed = fw.feed();
    const result = [];
    for (const screens of list) {
      const before = fw.anchor();
      const step = Math.round(screens * feed.clientHeight) * direction;
      const from = feed.scrollTop;
      feed.scrollTop = from + step;
      const applied = feed.scrollTop - from;
      await fw.frame();
      await fw.frame();
      const top = fw.topOf(before.key);
      const moved = before.top - top;
      const next = fw.anchor();
      const later = [];
      for (let index = 0; index < 4; index += 1) { await fw.frame(); later.push(fw.topOf(next.key)); }
      result.push({ screens, step, applied, moved: Math.round(moved * 10) / 10, err: Math.round(Math.abs(moved - applied) * 10) / 10, drift: Math.round(Math.max(...later.map((value) => Math.abs(value - next.top))) * 10) / 10, mounted: fw.stats().mounted });
      await fw.settle(1000, 3);
    }
    return result;
  };
  /**
   * fn once a frame, after layout and after the page's own ResizeObservers (made before this one),
   * just before paint: what the frame shows (a rAF callback runs before the feed's observer has
   * followed a reply that grew). A 1 px dot whose width changes every animation frame drives it.
   */
  fw.everyFrame = (fn) => {
    const dot = document.createElement("div");
    dot.style.cssText = "position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none";
    document.body.append(dot);
    let on = true, width = 1;
    const observer = new ResizeObserver(() => { if (on) fn(); });
    observer.observe(dot);
    const tick = () => { if (!on) return; width = width === 1 ? 2 : 1; dot.style.width = width + "px"; requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    return () => { on = false; observer.disconnect(); dot.remove(); };
  };
  /** Every frame: how much of the view rows with content cover, and frames with none. */
  fw.coverStart = () => {
    const feed = fw.feed();
    const sample = (fw._cover = { on: true, frames: 0, blank: 0, streak: 0, longestBlank: 0, minContent: 1, maxPlaceholder: 0, worst: null });
    const tick = () => {
      if (!sample.on) return;
      sample.frames += 1;
      const view = fw.view(feed);
      const rows = fw.rows(feed);
      let content = 0, empty = 0;
      for (let index = fw.firstBelow(rows, view.top); index < rows.length; index += 1) {
        const box = rows[index].getBoundingClientRect();
        if (box.top >= view.bottom) break;
        const seen = Math.min(box.bottom, view.bottom) - Math.max(box.top, view.top);
        if (seen <= 0) continue;
        if (rows[index].hasAttribute("data-row-empty")) empty += seen; else content += seen;
      }
      const height = view.bottom - view.top;
      if (content <= 0) { sample.blank += 1; sample.streak += 1; sample.longestBlank = Math.max(sample.longestBlank, sample.streak); sample.worst = { st: Math.round(feed.scrollTop), empty: Math.round((empty / height) * 100) / 100 }; } else sample.streak = 0;
      sample.minContent = Math.min(sample.minContent, content / height);
      sample.maxPlaceholder = Math.max(sample.maxPlaceholder, empty / height);

    };
    sample.stop = fw.everyFrame(() => sample.on && tick());
    return 0;
  };
  fw.coverStop = () => { fw._cover.on = false; fw._cover.stop(); delete fw._cover.stop; return fw._cover; };
  /** Every frame of a stream: the newest reply, the last row, the glide (the content root's transform), the pill, a watched row. */
  fw.streamStart = (knownReplies) => {
    const feed = fw.feed();
    const root = feed.firstElementChild;
    const sample = (fw._stream = { on: true, frames: [], watch: null, t0: performance.now() });
    const tick = () => {
      if (!sample.on) return;
      const view = fw.view(feed);
      const rows = fw.rows(feed);
      const last = rows[rows.length - 1];
      const replies = feed.querySelectorAll('[data-row-key][data-row="assistant"]');
      const reply = replies.length > knownReplies ? replies[replies.length - 1] : null;
      const transform = getComputedStyle(root).transform;
      const glide = transform && transform !== "none" ? new DOMMatrixReadOnly(transform).m42 : 0;
      const replyBox = reply ? reply.getBoundingClientRect() : null;
      const pill = document.querySelector("[data-testid=jump-to-latest]");
      sample.frames.push({
        t: Math.round(performance.now() - sample.t0), st: feed.scrollTop, sh: feed.scrollHeight, ch: feed.clientHeight,
        lastKey: last ? last.dataset.rowKey : null, gap: last ? view.bottom - last.getBoundingClientRect().bottom : null, glide,
        replyKey: reply ? reply.dataset.rowKey : null, replyTop: replyBox ? replyBox.top - view.top : null, replyBottom: replyBox ? replyBox.bottom - view.top : null, viewH: view.bottom - view.top,
        pill: pill ? pill.textContent.trim() : null, watch: sample.watch ? fw.topOf(sample.watch) : null,
      });

    };
    sample.stop = fw.everyFrame(() => sample.on && tick());
    return 0;
  };
  fw.streamMark = (name) => { const anchor = fw.anchor(); fw._stream.watch = anchor ? anchor.key : null; fw._stream[name] = Math.round(performance.now() - fw._stream.t0); return anchor; };
  fw.streamStop = () => { fw._stream.on = false; fw._stream.stop(); delete fw._stream.stop; return fw._stream; };

  const open = (window.__fwOpen = { frames: [], firstRowsAt: null, done: false });
  const t0 = performance.now();
  const tick = () => {
    const now = performance.now();
    const feed = document.body ? fw.feed() : null;
    if (feed) {
      const rows = fw.rows(feed);
      if (rows.length > 0) {
        const view = fw.view(feed);
        const box = rows[rows.length - 1].getBoundingClientRect();
        if (open.firstRowsAt === null) open.firstRowsAt = now;
        open.frames.push({ t: Math.round(now), st: feed.scrollTop, sh: feed.scrollHeight, ch: feed.clientHeight, rows: rows.length, lastKey: rows[rows.length - 1].dataset.rowKey, lastTop: Math.round(box.top - view.top), lastBottom: Math.round(box.bottom - view.top), viewH: Math.round(view.bottom - view.top), atTop: feed.scrollTop <= 1 && feed.scrollHeight > feed.clientHeight + 50, line: !!feed.querySelector('[data-row-key="unread"]'), pill: !!document.querySelector("[data-testid=jump-to-latest]") });
      }
    }
    if ((open.firstRowsAt === null && now - t0 < 20000) || (open.firstRowsAt !== null && now - open.firstRowsAt < 2000)) requestAnimationFrame(tick);
    else open.done = true;
  };
  requestAnimationFrame(tick);
})()`;

type Page = Awaited<ReturnType<Awaited<ReturnType<typeof launchChrome>>["newPage"]>>;
/** Replaces the composer's text (a paste: one input event). */
async function typeMessage(page: Page, text: string) {
  await page.evaluate(`(() => { const el = ${COMPOSER}; el.focus(); el.select(); return 0; })()`);
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
  await page.send("Input.insertText", { text });
}
type Stats = { wrappers: number; elements: number; spacers: number; spacersWithChildren: number; unique: number; mounted: number; placeholders: number; placeholdersWithChildren: number; placeholdersFlat: number; messages: number; busy: boolean; more: boolean; st: number; sh: number; ch: number; gap: number };
type Anchor = { key: string; index: number; top: number; height: number; placeholder: boolean; partial?: boolean } | null;
const ev = <T = any>(page: Page, expression: string): Promise<T> =>
  (page.evaluate(expression) as Promise<T>).catch(async (error: Error) => {
    throw /no answer within/.test(error.message) ? new Error(`${error.message}: ${await whyNoAnswer(page)}`) : error;
  });
/** The browser each page is in (newPage), for what only the browser can say. */
const browserOf = new WeakMap<Page, Awaited<ReturnType<typeof launchChrome>>>();
/**
 * Why a page did not answer: its main thread asleep or busy (then what runs there), frames that
 * stopped, or a loop still going with its frames coming. They look the same from here without asking.
 */
async function whyNoAnswer(page: Page): Promise<string> {
  const within = <T>(what: Promise<T>, ms: number) => Promise.race([what, sleep(ms).then(() => null)]).catch(() => null);
  const read = `(async () => { const from = { ...__fw.pulse }; await new Promise((resolve) => setTimeout(resolve, 1000)); let drawn = false; requestAnimationFrame(() => { drawn = true; }); await new Promise((resolve) => setTimeout(resolve, 2000)); return { drawn, frames: __fw.pulse.frames - from.frames, note: from.note, state: document.visibilityState }; })()`;
  const free = (await within(page.evaluate(read), 10_000)) as { drawn: boolean; frames: number; note: string; state: string } | null;
  if (free !== null) return free.drawn ? `the main thread is free and frames come (${free.frames} of the loop's in 3 s): the loop goes on${free.note ? `, ${free.note}` : ""}` : `the main thread is free but no frame comes in 2 s: frames stopped (the page is ${free.state})`;
  // Asleep or busy: a page waiting for the browser's own compositor uses no CPU at all.
  const chrome = browserOf.get(page);
  const cpu = async () => {
    const info = chrome === undefined ? null : ((await within(chrome.send("SystemInfo.getProcessInfo"), 5_000)) as { processInfo?: Array<{ type: string; cpuTime: number }> } | null);
    return info?.processInfo?.filter((entry) => entry.type === "renderer").reduce((sum, entry) => sum + entry.cpuTime, 0) ?? null;
  };
  const before = await cpu();
  await sleep(2_000);
  const after = await cpu();
  // Two seconds of one busy thread are about 2 s of CPU; the compositor's own beat is a few hundredths.
  if (before !== null && after !== null && after - before < 0.5) return `the main thread is asleep (${Math.round((after - before) * 1000)} ms of CPU in 2 s in every page of this browser): it waits for the browser itself, not for a script, style, layout or paint`;
  // Busy: V8 stops at the next statement and says where it is.
  const where = new Promise<string>((resolve) => {
    page.on((message: { method?: string; params?: { callFrames?: Array<{ functionName: string; url: string; location: { lineNumber: number } }> } }) => {
      if (message.method === "Debugger.paused") resolve((message.params?.callFrames ?? []).slice(0, 12).map((frame) => `${frame.functionName || "(anonymous)"} ${frame.url.split("/").at(-1)}:${frame.location.lineNumber + 1}`).join(" < "));
    });
  });
  await within(page.send("Debugger.pause"), 2_000);
  const stack = await within(where, 10_000);
  await within(page.send("Debugger.resume"), 2_000);
  return `the main thread is busy: ${stack ?? "not in a script (style, layout or paint)"}`;
}
const stats = (page: Page) => ev<Stats>(page, "__fw.stats()");
const COMPOSER = `(document.querySelector('[data-testid="main-pane"] [data-testid="composer-input"]') || document.querySelector('[data-testid="composer-input"]'))`;

const CODES: Record<string, [string, number, string | undefined]> = { Enter: ["Enter", 13, "\r"], Backspace: ["Backspace", 8, undefined], PageUp: ["PageUp", 33, undefined], Home: ["Home", 36, undefined], End: ["End", 35, undefined] };
async function press(page: Page, key: string) {
  const [code, vk, text] = CODES[key] ?? [`Key${key.toUpperCase()}`, key.toUpperCase().charCodeAt(0), key];
  await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  if (text !== undefined) await page.send("Input.dispatchKeyEvent", { type: "char", key, code, text, unmodifiedText: text, windowsVirtualKeyCode: vk });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
}
async function sendMessage(page: Page, text: string) {
  await ev(page, `(() => { const el = ${COMPOSER}; el.focus(); el.select?.(); return 0; })()`);
  await press(page, "Backspace");
  await page.send("Input.insertText", { text });
  await sleep(100);
  await press(page, "Enter");
}
const feedCenter = async (page: Page) => ev<[number, number]>(page, `(() => { const box = __fw.feed().getBoundingClientRect(); return [box.x + box.width / 2, box.y + box.height / 2]; })()`);
async function wheel(page: Page, deltaY: number) {
  const [x, y] = await feedCenter(page);
  await page.send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY });
}

/** A finger drag on the feed (CDP touch events, as a phone sends them): down by dy px (positive pulls toward older rows), then a stop and a lift (no fling). */
async function touchDrag(page: Page, dy: number, steps = 12) {
  const [x, y0] = await feedCenter(page);
  const y = y0 - dy / 2;
  await page.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  for (let index = 1; index <= steps; index += 1) {
    await page.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y + (dy * index) / steps }] });
    await sleep(16);
  }
  await sleep(120);
  await page.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

let pairUrl: string | null = null;
async function newChrome() {
  return launchChrome({ timeoutMs: 60_000 });
}
/** A paired page with the probe, at a size, with or without reduced motion. */
async function newPage(chrome: Awaited<ReturnType<typeof launchChrome>>, options: { width: number; height: number; reduced?: boolean }): Promise<Page> {
  const page: Page = await chrome.newPage({ width: options.width, height: options.height });
  browserOf.set(page, chrome);
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: PROBE });
  // On before a page can hang (it can't be turned on after): whyNoAnswer pauses it.
  await page.send("Debugger.enable");
  if (options.reduced) await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }] });
  pairUrl = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", ports.web))?.[0] ?? null;
  if (!pairUrl) throw new Error("no pairing link");
  await page.goto(pairUrl);
  await page.waitFor("[data-testid=app-shell], [data-testid=composer-input]", { timeout: 30_000 }).catch(() => undefined);
  await sleep(1500);
  return page;
}
/** Navigates to the chat (a full load); waits for the open sampler to finish. `reload`: a reload instead. */
async function loadChat(page: Page, reload = false) {
  if (reload) {
    await page.send("Page.reload", {});
    await sleep(300);
  } else await page.goto(`${web}/bots/${SLUG}`);
  // A busy host's first read of bot.json can fail before the connection is up (qa-fresh L-01).
  for (let tries = 0; tries < 20; tries += 1) {
    if (await ev(page, `!!${COMPOSER} && !!__fw.feed()`).catch(() => false)) break;
    if (tries > 5) await ev(page, `window.dispatchEvent(new Event("focus")), 0`).catch(() => 0);
    await sleep(500);
  }
  await page.waitFor(() => (window as any).__fwOpen?.done === true, { timeout: 40_000 });
  return ev<{ frames: Array<{ t: number; st: number; sh: number; ch: number; rows: number; lastKey: string; lastTop: number; lastBottom: number; viewH: number; atTop: boolean; line: boolean; pill: boolean }>; firstRowsAt: number | null }>(page, "__fwOpen");
}

/**
 * Waits until the server has the chat read up to its newest message, as a person who has looked at
 * it leaves it. The seeded turns all came after T3's first read mark, so until a page marks the chat
 * read it opens at its "New" line (designed). A new browser's first page (the pairing link, then the
 * home page, which shows this pinned chat) marks it in a task after it loads: a fixed sleep raced
 * that on a busy machine, and the first load then opened at the line.
 */
async function readOnServer(threadId: string, label: string) {
  const started = Date.now();
  let seen: { mark: string | null; newest: string | null } = { mark: null, newest: null };
  for (;;) {
    // The projection's times are date objects; their JSON is the ISO string.
    const projection = JSON.parse(JSON.stringify(await withT3Script(t3(), (client) => client.projection(threadId)))) as { thread?: { lastVisitedAt?: string | null }; messages?: ReadonlyArray<{ createdAt?: string }> };
    seen = { mark: projection.thread?.lastVisitedAt ?? null, newest: (projection.messages ?? []).map((message) => message.createdAt ?? "").sort().at(-1) ?? null };
    if ((seen.mark !== null && seen.newest !== null && Date.parse(seen.mark) >= Date.parse(seen.newest)) || Date.now() - started > 30_000) break;
    await sleep(250);
  }
  check(`${label}: the chat is read on the server before it opens`, seen.mark !== null && seen.newest !== null && Date.parse(seen.mark) >= Date.parse(seen.newest), { ...seen, waitedMs: Date.now() - started });
}

/** Check 1: the chat lands at its last message at once and stays there; the window's DOM is sound. */
async function openChecks(page: Page, label: string, marker: string | null, reload = false) {
  const open = await loadChat(page, reload);
  const first = open.firstRowsAt ?? 0;
  const second = open.frames.filter((frame) => frame.t <= first + 1000);
  // A frame shows the last message when the last row's bottom is inside the view (2 px).
  const bad = second.filter((frame) => frame.atTop || frame.lastBottom > frame.viewH + 2 || frame.lastBottom <= 0);
  check(`${label}: at the last message in every frame of the first second (no flash at the top)`, second.length > 0 && bad.length === 0, {
    frames: second.length,
    framesOff: bad.length,
    firstOff: bad[0] ?? null,
    firstFrame: second[0] ? { rows: second[0].rows, st: second[0].st, sh: second[0].sh, lastBottom: second[0].lastBottom, viewH: second[0].viewH } : null,
  });
  await sleep(1200);
  const now = await stats(page);
  const lastReply = await ev<string>(page, `(() => { const rows = __fw.feed().querySelectorAll('[data-row-key][data-row="assistant"]'); return rows.length ? rows[rows.length - 1].textContent : ""; })()`);
  check(`${label}: the last row is the chat's latest reply and sits at the bottom`, marker !== null && lastReply.includes(marker) && now.gap <= 2, { marker, gap: r1(now.gap) });
  check(`${label}: one wrapper per row, mounted rows bounded, placeholders empty with a height`, now.unique === now.wrappers && now.placeholdersWithChildren === 0 && now.placeholdersFlat === 0 && now.mounted <= 80, {
    wrappers: now.wrappers,
    unique: now.unique,
    mounted: now.mounted,
    placeholders: now.placeholders,
  });
  return now;
}

/** Check 2, one input: drives `act` with the socket held until a page is asked for, notes the anchor, lets it land. */
async function pageIn(page: Page, label: string, act: () => Promise<void>, maxSteps = 60) {
  const before = await stats(page);
  if (!before.more) {
    check(`${label}: an older page lands with no jump`, false, { error: "no older page left to load", wrappers: before.wrappers });
    return;
  }
  // Where the view was when the page was asked for (aria-busy turned on): the feed keeps the reader's place from there.
  await ev(page, `(() => { const feed = __fw.feed(); __fw.askedAt = null; const observer = new MutationObserver(() => { if (__fw.askedAt === null && feed.getAttribute("aria-busy") === "true") { __fw.askedAt = feed.scrollTop; observer.disconnect(); } }); observer.observe(feed, { attributes: true, attributeFilter: ["aria-busy"] }); return 0; })()`);
  await ev(page, "__fw.gate.hold()");
  let steps = 0;
  let asked = false;
  let now = before;
  try {
    for (; steps < maxSteps; steps += 1) {
      await act();
      now = await ev<Stats>(page, "__fw.settle(2000, 5)");
      if (now.busy || now.wrappers > before.wrappers) {
        asked = true;
        break;
      }
    }
  } catch (error) {
    await ev(page, "__fw.gate.release()");
    throw error;
  }
  const early = now.wrappers > before.wrappers;
  const anchor = await ev<Anchor>(page, "__fw.anchor()");
  if (!asked || anchor === null) {
    await ev(page, "__fw.gate.release()");
    check(`${label}: an older page lands with no jump`, false, { error: asked ? "no row in view" : `no page asked for after ${steps} steps`, st: now.st });
    return;
  }
  const landing = await ev<{ released: number; rows0: number; rows1: number; landed: boolean; landedMs: number | null; atCommit: number | null; maxDev: number | null; endDev: number | null; frames: number; lost: boolean; lostFrames: number; lostAtEnd: boolean; keysNow: Array<string> | null }>(page, `__fw.watchLanding(${JSON.stringify(anchor)})`);
  const ok = !early && landing.landed && landing.rows1 > landing.rows0 && !landing.lost && (landing.maxDev ?? 99) <= 2 && Math.abs(landing.atCommit ?? 0) <= 2;
  check(`${label}: an older page lands with no jump`, ok, {
    steps: steps + 1,
    heldMessages: landing.released,
    rows: `${before.wrappers} -> ${landing.rows1}`,
    anchor: { key: anchor.key.slice(0, 24), top: r1(anchor.top), partial: anchor.partial ?? false },
    scrollTopWhenAsked: r1(await ev<number | null>(page, "__fw.askedAt")),
    scrollTopWhenLanded: r1(now.st),
    atCommit: r1(landing.atCommit),
    maxMove: r1(landing.maxDev),
    endMove: r1(landing.endDev),
    ...(landing.lost ? { lostFrames: landing.lostFrames, lostAtEnd: landing.lostAtEnd, sameIdNow: landing.keysNow } : {}),
    ...(early ? { error: "the page landed while the input ran (the hold missed it)" } : {}),
    ...(ok ? {} : { trace: await ev(page, "__fw.lastTrace") }),
  });
  await ev(page, "__fw.settle(1500, 5)");
}

/** Check 4: a long reply streamed at the bottom; then a wheel up mid-stream, the pill, a new reply, the pill's way down. */
async function streamChecks(page: Page, label: string, seeded: Seed) {
  // At the bottom first.
  await ev(page, `(async () => { const feed = __fw.feed(); for (let i = 0; i < 6; i += 1) { feed.scrollTop = feed.scrollHeight; await __fw.frame(); } return 0; })()`);
  await ev(page, "__fw.settle(2000, 5)");
  const replyCount = async () => ev<number>(page, `__fw.feed().querySelectorAll('[data-row-key][data-row="assistant"]').length`);
  const doneWith = (marker: string) => `(() => { const feed = __fw.feed(); const rows = feed.querySelectorAll('[data-row-key][data-row="assistant"]'); const last = rows[rows.length - 1]; return !!last && last.textContent.includes(${JSON.stringify(marker)}) && !feed.querySelector('[data-row-key="pending"]'); })()`;
  type Frame = { t: number; st: number; sh: number; ch: number; lastKey: string | null; gap: number | null; glide: number; replyKey: string | null; replyTop: number | null; replyBottom: number | null; viewH: number; pill: string | null; watch: number | null };

  // A: at the bottom the whole way.
  const markerA = newMarker("a");
  await ev(page, `__fw.streamStart(${await replyCount()})`);
  await sendMessage(page, scriptMessage(longText(markerA, 9), 60));
  ledger.add(2);
  await page.waitFor(new Function(`return ${doneWith(markerA)}`) as () => boolean, { timeout: 120_000 });
  await sleep(1500);
  const a = await ev<{ frames: Array<Frame> }>(page, "__fw.streamStop()");
  const slug = label.replace(/[^a-z0-9]+/gi, "-").toLowerCase();
  fs.writeFileSync(path.join(out, `${slug}-a.json`), JSON.stringify(a.frames));
  const firstReply = a.frames.findIndex((frame) => frame.replyKey !== null);
  if (firstReply > 0) a.frames = a.frames.slice(firstReply);
  const withReply = a.frames.filter((frame) => frame.replyBottom !== null);
  const off = withReply.filter((frame) => frame.replyBottom! <= 0 || frame.replyBottom! > frame.viewH + 2 + Math.max(0, frame.glide));
  check(`${label}: a long reply streaming at the bottom keeps its bottom in view every frame`, withReply.length > 30 && off.length === 0, {
    frames: withReply.length,
    framesOff: off.length,
    firstOff: off[0] ? { t: off[0].t, replyBottom: r1(off[0].replyBottom), viewH: r1(off[0].viewH), glide: r1(off[0].glide) } : null,
    replyHeight: r1(Math.max(...withReply.map((frame) => frame.replyBottom! - frame.replyTop!))),
    maxGlide: r1(Math.max(0, ...a.frames.map((frame) => Math.abs(frame.glide)))),
  });
  // Frame to frame, the last row's bottom gap: as drawn (a row held against the glide) or with the glide taken out.
  let worstGap = 0;
  let worstAt: unknown = null;
  let movesOver = 0;
  for (let index = 1; index < a.frames.length; index += 1) {
    const [previous, frame] = [a.frames[index - 1]!, a.frames[index]!];
    if (previous.lastKey !== frame.lastKey || previous.gap === null || frame.gap === null) continue;
    const drawn = Math.abs(frame.gap - previous.gap);
    const placed = Math.abs(frame.gap + frame.glide - (previous.gap + previous.glide));
    const move = Math.min(drawn, placed);
    if (move > 2) movesOver += 1;
    if (move > worstGap) {
      worstGap = move;
      worstAt = { t: frame.t, frame: index, gap: `${r1(previous.gap)} -> ${r1(frame.gap)}`, glide: `${r1(previous.glide)} -> ${r1(frame.glide)}`, sh: `${previous.sh} -> ${frame.sh}`, st: `${r1(previous.st)} -> ${r1(frame.st)}`, row: frame.lastKey?.slice(0, 20) };
    }
  }
  const gaps = a.frames.filter((frame) => frame.gap !== null).map((frame) => frame.gap! + frame.glide);
  check(`${label}: the bottom gap holds within 2 px frame to frame while it grows (the glide aside)`, worstGap <= 2, { frames: a.frames.length, framesMovedOver2px: movesOver, worstMove: r1(worstGap), at: worstAt, gapRange: [r1(Math.min(...gaps)), r1(Math.max(...gaps))] });

  // B: a wheel up a little mid-stream.
  const markerB = newMarker("b");
  await ev(page, `__fw.streamStart(${await replyCount()})`);
  await sendMessage(page, scriptMessage(longText(markerB, 5), 60));
  ledger.add(2);
  await page.waitFor(() => (window as any).__fw._stream.frames.some((frame: { replyKey: string | null; replyTop: number | null; replyBottom: number | null }) => frame.replyKey !== null && (frame.replyBottom ?? 0) - (frame.replyTop ?? 0) > 120), { timeout: 60_000 });
  await sleep(1200);
  const watched = await ev<Anchor>(page, `__fw.streamMark("wheelAt")`);
  await wheel(page, -240);
  await page.waitFor(new Function(`return ${doneWith(markerB)}`) as () => boolean, { timeout: 120_000 });
  await sleep(800);
  const b = await ev<{ frames: Array<Frame>; wheelAt: number }>(page, "__fw.streamStop()");
  fs.writeFileSync(path.join(out, `${slug}-b.json`), JSON.stringify(b));
  const after = b.frames.filter((frame) => frame.t >= b.wheelAt);
  let pulled = 0;
  for (let index = 1; index < after.length; index += 1) {
    const [previous, frame] = [after[index - 1]!, after[index]!];
    if (previous.watch !== null && frame.watch !== null) pulled = Math.max(pulled, previous.watch - frame.watch);
  }
  const rested = after.filter((frame) => frame.t >= b.wheelAt + 500 && frame.watch !== null);
  const restDrift = rested.length ? Math.max(...rested.map((frame) => Math.abs(frame.watch! - rested[0]!.watch!))) : null;
  const stUp = rested.length ? Math.max(...rested.map((frame) => frame.st - rested[0]!.st)) : null;
  const grew = after.length ? after.at(-1)!.sh - after[0]!.sh : 0;
  check(`${label}: a wheel up mid-stream stops the follow at once (the view never pulled back down)`, watched !== null && grew > 50 && pulled <= 2 && (restDrift ?? 99) <= 2, {
    contentGrewAfterWheel: grew,
    worstPullBack: r1(pulled),
    driftAfter500ms: r1(restDrift),
    scrollTopRiseAfter500ms: r1(stUp),
    framesAfterWheel: after.length,
  });
  const pillAt = after.find((frame) => frame.pill !== null);
  check(`${label}: the pill shows "Jump to latest" once scrolled up`, pillAt !== undefined && /Jump to latest/.test(pillAt.pill!) && pillAt.t - b.wheelAt <= 1000, { afterMs: pillAt ? pillAt.t - b.wheelAt : null, text: pillAt?.pill ?? null });

  // C: a new reply while scrolled up (from another client: not this page's send).
  const markerC = newMarker("c");
  const anchorC = await ev<Anchor>(page, "__fw.anchor()");
  await turn(seeded.threadId, scriptMessage(`A new reply while you read further up. ${markerC}`, 0), markerC);
  ledger.add(2);
  await page.waitFor(new Function(`return ${doneWith(markerC)}`) as () => boolean, { timeout: 30_000 });
  await sleep(800);
  const pill = await ev<string | null>(page, `(() => { const pill = document.querySelector("[data-testid=jump-to-latest]"); return pill ? pill.textContent.trim() : null; })()`);
  const movedC = anchorC === null ? null : await ev<number | null>(page, `__fw.topOf(${JSON.stringify(anchorC.key)})`);
  check(`${label}: a new reply while scrolled up says "New messages" and leaves the view where it was`, pill !== null && /New messages/.test(pill) && movedC !== null && Math.abs(movedC - anchorC!.top) <= 2, { pill, viewMoved: movedC === null ? null : r1(movedC - anchorC!.top) });
  const box = await ev<[number, number] | null>(page, `(() => { const pill = document.querySelector("[data-testid=jump-to-latest]"); if (!pill) return null; const b = pill.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; })()`);
  if (box !== null) {
    for (const type of ["mousePressed", "mouseReleased"] as const) await page.send("Input.dispatchMouseEvent", { type, x: box[0], y: box[1], button: "left", clickCount: 1 });
  }
  await sleep(1500);
  const landed = await stats(page);
  const lastIn = await ev<{ inView: boolean; text: boolean }>(page, `(() => { const feed = __fw.feed(); const view = __fw.view(feed); const rows = feed.querySelectorAll('[data-row-key][data-row="assistant"]'); const last = rows[rows.length - 1]; const b = last.getBoundingClientRect(); return { inView: b.bottom <= view.bottom + 2 && b.bottom > view.top, text: last.textContent.includes(${JSON.stringify(markerC)}) }; })()`);
  const pillGone = await ev<boolean>(page, `!document.querySelector("[data-testid=jump-to-latest]")`);
  check(`${label}: the pill lands at the bottom, the new reply in view`, box !== null && landed.gap <= 2 && lastIn.inView && lastIn.text && pillGone, { gap: r1(landed.gap), ...lastIn, pillGone });
}

// ---- a group chat ----------------------------------------------------------------------------------

const ROOM = "feed-window-room";
const PEER = "feed-window-peer";
const ROOM_PAIRS = 400;
/** The far reply a line near the bottom quotes (its Reply), and that quote's own line. */
const QUOTED = ROOM_PAIRS - 150;
/** The room host reads a log's newest 500 lines for a page. */
const ROOM_READ = 500;
const quotedText = (index: number) => `Note ${index + 1}: the brief is updated and the two open items are tracked. rr-${index}`;
type RoomSeed = { readonly version: number; readonly slug: string; readonly lines: number; readonly quotedId: string; readonly quotingId: string };
const roomSeedFile = path.join(state, "feed-window-room.json");
/** A ULID-shaped room message id that sorts after `base` by `n`. */
const roomId = (stamp: number, n: number) => {
  const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  let time = "";
  let ms = stamp;
  for (let index = 0; index < 10; index += 1) {
    time = CROCKFORD[ms % 32] + time;
    ms = Math.floor(ms / 32);
  }
  return `rm_${time}${n.toString(32).toUpperCase().replace(/[ILOU]/g, "0").padStart(16, "0")}`;
};
/**
 * The group chat, made once: the two Bots' room, one real exchange (the room host writes the
 * owner's line and the lead's reply), then ROOM_PAIRS owner lines and replies written into its log
 * before them, as the host writes lines, with one owner line near the end quoting a far reply.
 */
async function seedRoom(control: ReturnType<typeof makeControlClient>, environmentId: string): Promise<RoomSeed> {
  if (fs.existsSync(roomSeedFile)) {
    const saved = JSON.parse(fs.readFileSync(roomSeedFile, "utf8")) as RoomSeed;
    if (saved.version === 2) return saved;
    await control.rooms.remove(saved.slug);
  }
  say(`seeding the group chat (${ROOM_PAIRS * 2} lines)`);
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);
  if (!listing.value.bots.some((bot: { readonly botId: string }) => bot.botId === PEER)) await makeBot(control, listing.value.root, environmentId, PEER, "Feed Peer");
  // A room's seats copy each Bot's AGENTS.md and SOUL.md.
  for (const slug of [SLUG, PEER]) {
    const workspaceRoot = path.join(listing.value.root, slug);
    await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "AGENTS.md", `# ${slug}\n\nQA: the windowed group chat.\n`));
    await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "SOUL.md", "Be brief.\n"));
  }
  await control.ensureBotsProvider();
  const made = await control.rooms.create({ name: "Feed Window Room", purpose: "QA: the windowed group chat.", bots: [SLUG, PEER], lead: SLUG, budget: 5_000_000 });
  if (!made.ok) throw new Error(`room: ${made.error}`);
  const slug = made.value.slug;
  const first = await control.rooms.post(slug, { id: roomId(Date.now(), 1), text: "Hello, both of you." });
  if (!first.ok) throw new Error(`room post: ${first.error}`);
  let real: ReadonlyArray<RoomLine> = [];
  for (let tries = 0; tries < 150 && !real.some((line) => line.kind === "reply"); tries += 1) {
    await sleep(400);
    const read = await control.rooms.log(slug);
    if (read.ok) real = read.value;
  }
  if (!real.some((line) => line.kind === "reply")) throw new Error("the room's lead never replied");
  const dir = path.join(state, "control", "rooms", slug, "log");
  const files = fs.readdirSync(dir).filter((name) => name.endsWith(".jsonl")).sort();
  const file = path.join(dir, files.at(-1)!);
  const existing = fs.readFileSync(file, "utf8").split("\n").filter((text) => text.trim() !== "");
  const parsed = existing.map((text) => JSON.parse(text) as Record<string, any>);
  const owner = parsed.find((line) => line.author?.kind === "owner");
  const reply = parsed.find((line) => line.author?.kind === "bot");
  if (!owner || !reply) throw new Error("no owner line and reply to copy");
  const day = file.slice(-16, -6);
  const start = Date.parse(`${day}T00:00:00.000Z`);
  const lines: Array<Record<string, unknown>> = [];
  let quotedId = "";
  let quotingId = "";
  for (let index = 0; index < ROOM_PAIRS; index += 1) {
    const at = (n: number) => new Date(start + (index * 2 + n) * 1000).toISOString();
    const ownerId = roomId(start + index * 2000, index * 2 + 1);
    const replyId = roomId(start + index * 2000 + 1000, index * 2 + 2);
    const quoting = index === ROOM_PAIRS - 6;
    const ownerText = quoting ? `> ${quotedText(QUOTED)}\n\nAbout that one: still open?` : `Question ${index + 1}: where are we on the plan? rq-${index}`;
    if (quoting) quotingId = ownerId;
    if (index === QUOTED) quotedId = replyId;
    const author = index % 2 === 0 ? reply.author : { ...reply.author, slug: PEER };
    const text = replyText(index, `rr-${index}`).replace(/^Note \d+: .*$/m, quotedText(index));
    lines.push({ ...owner, id: ownerId, createdAt: at(0), text: ownerText, mentions: [], causation: { ...owner.causation, rootId: ownerId } });
    lines.push({ ...reply, id: replyId, createdAt: at(1), author, text, mentions: [], causation: { ...reply.causation, rootId: ownerId, ...(reply.causation?.parentId ? { parentId: ownerId } : {}) } });
  }
  fs.writeFileSync(file, `${[...lines.map((line) => JSON.stringify(line)), ...existing].join("\n")}\n`, { mode: 0o600 });
  const result: RoomSeed = { version: 2, slug, lines: lines.length + existing.length, quotedId, quotingId };
  fs.writeFileSync(roomSeedFile, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
  return result;
}

// ---- the run -----------------------------------------------------------------------------------

let exitCode = 0;
const chromes: Array<{ close: () => void }> = [];
/** Round trips of the `held` phase: 47 of 48 pages that froze did so within 20. */
const HELD_TRIPS = 24;
/** The `memory` phase: DOM nodes besides the rows that may differ between two ends of a trip (React holds the last ones it took out: 2 seen). */
const NODES_PLAY = 6;
const exceptions: Array<string> = [];
const watchErrors = (page: Page, label: string) =>
  page.on((message: { method?: string; params?: any }) => {
    if (message.method === "Runtime.exceptionThrown") exceptions.push(`${label}: ${startAndEnd(String(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text))}`);
  });
async function phase(name: string, run: () => Promise<void>) {
  if (!only.has(name)) return;
  say(`-- ${name}`);
  try {
    await run();
  } catch (error) {
    check(`${name}: ran to the end`, false, { error: error instanceof Error ? error.message.slice(0, 400) : String(error) });
  }
}

try {
  say(`load average ${os.loadavg().map((value) => r1(value)).join(" / ")} (${os.cpus().length} cores); state ${state}`);
  openbots("start", "--port", ports.t3, "--control-port", ports.control, "--web-port", ports.web);
  const control = makeControlClient({ url: `http://127.0.0.1:${ports.control}`, token: fs.readFileSync(path.join(state, "control", "token"), "utf8").trim() });
  await withT3Script({ url: t3Url, token: (JSON.parse(openbots("token", "--json", "--scope", "providers:manage", "--scope", "orchestration:operate", "--scope", "orchestration:read")) as { token: string }).token }, (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const seeded = await seed(control, environmentId);
  let server = await serverView(seeded.threadId);
  if (server.marker === null) {
    const marker = newMarker("t");
    await turn(seeded.threadId, scriptMessage(`Back to it. ${marker}`, 0), marker);
    ledger.add(2);
    server = await serverView(seeded.threadId);
  }
  say(`chat /bots/${SLUG}: ${server.messages} messages on the server, latest ${server.marker}`);

  const desktopChrome = await newChrome();
  chromes.push(desktopChrome);
  const desk = await newPage(desktopChrome, { width: 1440, height: 900 });
  watchErrors(desk, "1440");

  await phase("open", async () => {
    await readOnServer(seeded.threadId, "open setup");
    await openChecks(desk, "open (first load)", server.marker);
    await openChecks(desk, "open (reload, from the cache)", server.marker, true);
  });

  await phase("paging", async () => {
    if (!only.has("open")) await loadChat(desk);
    await sleep(1000);
    await pageIn(desk, "paging by mouse wheel", () => wheel(desk, -400));
    await desk.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await pageIn(desk, "paging by touch", () => touchDrag(desk, 400));
    await desk.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    await pageIn(desk, "paging by PageUp on the focused feed", async () => {
      await ev(desk, "__fw.feed().focus({ preventScroll: true }), 0");
      await press(desk, "PageUp");
    });
    await pageIn(desk, "paging by Home on the focused feed", async () => {
      await ev(desk, "__fw.feed().focus({ preventScroll: true }), 0");
      await press(desk, "Home");
    });
    await pageIn(desk, "paging by a scrollbar drag to the very top (scrollTop 0)", () => ev(desk, `(async () => { const feed = __fw.feed(); for (let i = 0; i < 6; i += 1) { feed.scrollTop = Math.max(0, feed.scrollTop - 400); await __fw.frame(); } return 0; })()`));
    await pageIn(desk, "paging by a scrollbar drag", () => ev(desk, `(async () => { const feed = __fw.feed(); for (let i = 0; i < 6; i += 1) { feed.scrollTop = Math.max(0, feed.scrollTop - 90); await __fw.frame(); } return 0; })()`));
    // Home on a focused message: the first message loaded (messageRoving), wherever the window is.
    await ev(desk, `(async () => { const feed = __fw.feed(); feed.scrollTop = feed.scrollTop + feed.clientHeight * 2; await __fw.settle(1500, 4); return 0; })()`);
    const firstBefore = await ev<string | null>(desk, `(() => { const row = __fw.feed().querySelector('[data-row-key][data-row="user"], [data-row-key][data-row="assistant"]'); return row ? row.dataset.rowKey : null; })()`);
    const focused = await ev<string | null>(desk, `(() => { const a = __fw.anchor(); const row = a && __fw.row(a.key); const target = row && row.querySelector("[data-message-row]"); if (!target) return null; target.focus(); return a.key; })()`);
    await sleep(300);
    const focusedInfo = await ev<{ index: number; key: string | null; rovingIndexes: Array<number> }>(desk, `(() => { const feed = __fw.feed(); const messages = [...feed.querySelectorAll("[data-row-key]")].filter((row) => row.dataset.row === "user" || row.dataset.row === "assistant"); const row = document.activeElement && document.activeElement.closest("[data-row-key]"); return { key: row ? row.dataset.rowKey : null, index: row ? messages.indexOf(row) : -1, rovingIndexes: [...feed.querySelectorAll("[data-message-row]")].map((el) => messages.indexOf(el.closest("[data-row-key]"))) }; })()`);
    await ev(desk, "__fw.gate.hold()");
    await press(desk, "Home");
    await sleep(400);
    const heldInfo = await ev<{ key: string | null; index: number; st: number; tag: string }>(desk, `(() => { const feed = __fw.feed(); const messages = [...feed.querySelectorAll("[data-row-key]")].filter((row) => row.dataset.row === "user" || row.dataset.row === "assistant"); const row = document.activeElement && document.activeElement.closest("[data-row-key]"); return { key: row ? row.dataset.rowKey : null, index: row ? messages.indexOf(row) : -1, st: Math.round(feed.scrollTop), tag: document.activeElement ? document.activeElement.tagName + (document.activeElement.hasAttribute("data-message-row") ? "[data-message-row]" : "") : "" }; })()`);
    const heldActive = heldInfo.key;
    await ev(desk, "__fw.gate.release()");
    await ev(desk, "__fw.settle(2000, 5)");
    const home = await ev<{ active: string | null; first: string | null; firstIndex: number; activeIndex: number; firstMounted: string | null }>(desk, `(() => {
      const feed = __fw.feed();
      const all = [...feed.querySelectorAll("[data-row-key]")];
      const messages = all.filter((row) => row.dataset.row === "user" || row.dataset.row === "assistant");
      const active = document.activeElement && document.activeElement.closest("[data-row-key]");
      const firstMounted = messages.find((row) => row.querySelector("[data-message-row]"));
      const firstRoving = feed.querySelector("[data-message-row]");
      const roving = firstRoving ? firstRoving.closest("[data-row-key]") : null;
      return { firstRovingIndex: roving ? messages.indexOf(roving) : -1, firstRovingKind: roving ? roving.dataset.row : null, filledAtTop: all.slice(0, 6).map((row) => (row.hasAttribute("data-row-empty") ? "empty:" : "filled:") + row.dataset.row), rovingRows: feed.querySelectorAll("[data-message-row]").length, active: active ? active.dataset.rowKey : null, first: messages[0] ? messages[0].dataset.rowKey : null, firstIndex: 0, activeIndex: active ? messages.indexOf(active) : -1, firstMounted: firstMounted ? firstMounted.dataset.rowKey : null };
    })()`);
    check("Home on a focused message moves to the first loaded message", focused !== null && heldActive !== null && heldActive === firstBefore, { firstMessage: firstBefore?.slice(0, 24) ?? null, focusAfterHome: heldActive?.slice(0, 24) ?? null, focusAfterHomeIndex: heldInfo.index, focusAfterHomeScrollTop: heldInfo.st, focusAfterHomeOn: heldInfo.tag, focusedFrom: focused?.slice(0, 24) ?? null, focusedFromIndex: focusedInfo.index, rovingIndexesBeforeHome: focusedInfo.rovingIndexes.join(","), landedOnMessageIndex: home.activeIndex, firstIsMounted: home.first === home.firstMounted, firstRovingIndex: (home as any).firstRovingIndex, firstRovingKind: (home as any).firstRovingKind, filledAtTop: (home as any).filledAtTop, rovingRows: (home as any).rovingRows });
    await ev(desk, `document.activeElement && document.activeElement.blur(), 0`);
  });

  /** Every page in: hold the view at the top until no older page is left. */
  const pageAllIn = () =>
    ev<{ ms: number; rows: number; stuck: boolean }>(desk, `(async () => {
      const feed = __fw.feed();
      const t0 = performance.now();
      let rows = -1, changedAt = t0;
      for (;;) {
        feed.scrollTop = 0;
        const count = feed.querySelectorAll("[data-row-key]").length;
        if (count !== rows) { rows = count; changedAt = performance.now(); }
        const more = feed.getAttribute("aria-busy") === "true" || [...feed.querySelectorAll("button")].some((button) => /earlier/i.test(button.textContent));
        if ((!more && performance.now() - changedAt > 700) || performance.now() - changedAt > 15000 || performance.now() - t0 > 240000) break;
        await __fw.frame();
      }
      return { ms: Math.round(changedAt - t0), rows, stuck: performance.now() - changedAt > 15000 };
    })()`);

  let fullyLoaded: Stats | null = null;
  await phase("window", async () => {
    if (!only.has("open") && !only.has("paging")) await loadChat(desk);
    const paged = await pageAllIn();
    await sleep(800);
    fullyLoaded = await stats(desk);
    const onServer = (await serverView(seeded.threadId)).messages;
    check("every page in: one wrapper per server message, placeholders empty", !paged.stuck && fullyLoaded.messages === onServer && fullyLoaded.unique === fullyLoaded.wrappers && fullyLoaded.placeholdersWithChildren === 0 && fullyLoaded.placeholdersFlat === 0, {
      pagedMs: paged.ms,
      wrappers: fullyLoaded.wrappers,
      messageRows: fullyLoaded.messages,
      serverMessages: onServer,
      stuck: paged.stuck,
    });
    check("every page in: mounted rows bounded", fullyLoaded.mounted <= 80 && fullyLoaded.mounted < fullyLoaded.wrappers / 4, { mounted: fullyLoaded.mounted, wrappers: fullyLoaded.wrappers, scrollHeight: fullyLoaded.sh });
    // Far rows are boxes of 64 drawn as one spacer each: a few hundred row elements for 2,000 rows, never one each.
    check("every page in: far rows drawn as spacers (row elements bounded, spacers empty)", fullyLoaded.spacers > 0 && fullyLoaded.spacersWithChildren === 0 && fullyLoaded.elements <= 400 && fullyLoaded.elements < fullyLoaded.wrappers / 4, { elements: fullyLoaded.elements, rows: fullyLoaded.wrappers, spacers: fullyLoaded.spacers });
    // Up through every loaded message from the bottom: the first row in view moves by exactly the scroll in every frame (no jump over 1 px), spacers turning into rows above the fold included.
    for (const screens of [0.75, 0.33]) {
      // Longer than one call may take: run in the page, read back when done.
      await ev(desk, `(__fw.up = null, __fw.scrollUp(${screens}).then((result) => (__fw.up = result), (error) => (__fw.up = { error: String(error) })), 0)`);
      let up: { steps: number; frames: number; missing: number; over1: number; worst: number; spacersTurnedIntoRows: number; reachedTop: boolean } | null = null;
      for (const started = Date.now(); up === null && Date.now() - started < 600_000; ) {
        await sleep(2000);
        up = await ev(desk, "__fw.up");
      }
      if (up === null) {
        check(`a scroll up through every loaded message, ${screens} of a screen a step: ran to the top`, false, { error: "still scrolling after 10 minutes" });
        continue;
      }
      check(`a scroll up through every loaded message, ${screens} of a screen a step: the first row in view moves by exactly the scroll in every frame (no jump over 1 px)`, up.reachedTop && up.steps > 50 && up.missing === 0 && up.over1 === 0 && up.spacersTurnedIntoRows > 0, up);
    }
    // Steps through the middle, down then up.
    await ev(desk, `(async () => { const feed = __fw.feed(); feed.scrollTop = Math.round((feed.scrollHeight - feed.clientHeight) * 0.3); await __fw.settle(2000, 5); return 0; })()`);
    const list = [0.3, 0.5, 0.8, 1, 1.3, 1.7, 2, 0.4, 1.1, 0.6, 1.5, 0.3, 2, 0.9];
    for (const [name, direction] of [["down", 1], ["up", -1]] as const) {
      const steps = await ev<Array<{ screens: number; step: number; applied: number; moved: number; err: number; drift: number; mounted: number }>>(desk, `__fw.steps(${JSON.stringify(list)}, ${direction})`);
      const worst = steps.reduce((most, step) => (step.err > most.err ? step : most), steps[0]!);
      const drift = Math.max(...steps.map((step) => step.drift));
      check(`window moves, steps of 0.3 to 2 screens ${name}: the first row in view moved by exactly the step (2 px)`, steps.every((step) => step.err <= 2), { steps: steps.length, worst, clamped: steps.filter((step) => step.applied !== step.step).length });
      check(`window moves, ${name}: the new first row holds still in the 4 frames after each step`, drift <= 2, { worstDrift: drift, mountedMax: Math.max(...steps.map((step) => step.mounted)) });
    }
    // A fast flick: big wheel deltas, every frame watched for a view with no content.
    for (const [name, delta] of [["down", 2400], ["up", -2400]] as const) {
      await ev(desk, "__fw.coverStart()");
      for (let index = 0; index < 12; index += 1) {
        await wheel(desk, delta);
        await sleep(16);
      }
      await sleep(600);
      const cover = await ev<{ frames: number; blank: number; longestBlank: number; minContent: number; maxPlaceholder: number; worst: unknown }>(desk, "__fw.coverStop()");
      check(`a fast flick ${name}: some row with content in the view in every frame`, cover.frames > 10 && cover.blank === 0, { frames: cover.frames, blankFrames: cover.blank, longestBlankRun: cover.longestBlank, leastContent: `${Math.round(cover.minContent * 100)}%`, mostPlaceholder: `${Math.round(cover.maxPlaceholder * 100)}%`, worst: cover.worst });
      await ev(desk, "__fw.settle(2000, 5)");
    }
  });

  await phase("widths", async () => {
    if (fullyLoaded === null) throw new Error("run with the window phase: the widths are checked in the fully loaded chat");
    await ev(desk, `(async () => { const feed = __fw.feed(); feed.scrollTop = Math.round((feed.scrollHeight - feed.clientHeight) * 0.45); await __fw.settle(2000, 5); return 0; })()`);
    /** Every two filled rows in view: the next one's top is the last one's bottom plus its own top margin (1 px). */
    const flow = `(() => {
      const feed = __fw.feed();
      const view = __fw.view(feed);
      const rows = [...__fw.rows(feed)];
      let worst = 0, pairs = 0, at = null;
      for (let index = 1; index < rows.length; index += 1) {
        const a = rows[index - 1], b = rows[index];
        if (a.hasAttribute("data-row-empty") || b.hasAttribute("data-row-empty")) continue;
        const ab = a.getBoundingClientRect(), bb = b.getBoundingClientRect();
        if (bb.bottom < view.top || ab.top > view.bottom) continue;
        const off = Math.abs(bb.top - ab.bottom - (parseFloat(getComputedStyle(b).marginTop) || 0) - (parseFloat(getComputedStyle(a).marginBottom) || 0));
        pairs += 1;
        if (off > worst) { worst = off; at = b.dataset.rowKey; }
      }
      return { pairs, worst, at, width: Math.round(feed.firstElementChild.getBoundingClientRect().width) };
    })()`;
    for (const width of ["narrow", "wide", "medium"]) {
      const before = await ev<{ key: string; top: number } | null>(desk, "__fw.anchor()");
      await ev(desk, `(() => { if (${JSON.stringify(width)} === "medium") delete document.documentElement.dataset.chatWidth; else document.documentElement.dataset.chatWidth = ${JSON.stringify(width)}; return 0; })()`);
      await ev(desk, "__fw.settle(2500, 8)");
      const top = before === null ? null : await ev<number | null>(desk, `__fw.topOf(${JSON.stringify(before.key)})`);
      const laid = await ev<{ pairs: number; worst: number; at: string | null; width: number }>(desk, flow);
      await desk.screenshot(path.join(out, `width-${width}.png`));
      check(`chat width ${width}: the first row in view stays where it was (2 px), rows in view sit their margin apart`, before !== null && top !== null && Math.abs(top - before.top) <= 2 && laid.pairs > 0 && laid.worst <= 1, { anchor: before?.key.slice(0, 24) ?? null, moved: top === null || before === null ? null : r1(top - before.top), contentWidth: laid.width, pairs: laid.pairs, worstGap: r1(laid.worst), at: laid.at?.slice(0, 24) ?? null });
      const list = [0.5, 1, 0.8, 1, 0.3, 1, 0.7, 1];
      for (const [name, direction] of [["up", -1], ["down", 1]] as const) {
        const steps = await ev<Array<{ screens: number; err: number; drift: number }>>(desk, `__fw.steps(${JSON.stringify(list)}, ${direction})`);
        const after = await ev<{ pairs: number; worst: number; at: string | null }>(desk, flow);
        const worst = steps.reduce((most, step) => (step.err > most.err ? step : most), steps[0]!);
        check(`chat width ${width}, steps ${name} through rows measured at the old width: each moves the first row by exactly the step, no gap or overlap`, steps.every((step) => step.err <= 2 && step.drift <= 2) && after.worst <= 1, { worst, worstGap: r1(after.worst), at: after.at?.slice(0, 24) ?? null });
      }
    }
  });

  await phase("memory", async () => {
    // Alone, too, it starts with every page in: a page that lands during a trip is not the trip's.
    if (fullyLoaded === null) {
      await loadChat(desk);
      await pageAllIn();
      await sleep(800);
    }
    /** The feed as a reader sees it, and how many frames were drawn since the last ask. */
    type Seen = { at: number; sh: number; ch: number; frames: number; mounted: number };
    const seen = () => ev<Seen>(desk, `(() => { const feed = __fw.feed(); const drawn = window.__drawn ??= (() => { const count = { n: 0 }; const go = () => { count.n += 1; requestAnimationFrame(go); }; requestAnimationFrame(go); return count; })(); return { at: feed.scrollTop, sh: feed.scrollHeight, ch: feed.clientHeight, frames: drawn.n, mounted: __fw.stats().mounted }; })()`);
    const [x, y] = await feedCenter(desk);
    /** To one end by the wheel, a screen a notch, each notch once the last one was taken; nothing here writes scrollTop. */
    const toEnd = async (down: boolean) => {
      let now = await seen();
      let still = 0;
      let top = now.mounted;
      const from = now.frames;
      for (const started = Date.now(); Date.now() - started < 60_000; ) {
        if (down ? now.sh - now.at - now.ch <= 1 : now.at <= 0) still += 1;
        else still = 0;
        if (still >= 3) return { reached: true, frames: now.frames - from, mountedMax: top };
        await desk.send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY: down ? now.ch : -now.ch });
        now = await seen();
        top = Math.max(top, now.mounted);
      }
      return { reached: false, frames: now.frames - from, mountedMax: top };
    };
    await toEnd(false);
    await ev(desk, "__fw.settle(2000, 5)");
    const gc = async () => {
      await desk.send("HeapProfiler.collectGarbage");
      const dom = (await desk.send("Memory.getDOMCounters")) as { nodes: number };
      const heap = (await desk.send("Runtime.getHeapUsage")) as { usedSize: number };
      const drawn = await ev<{ rows: Record<string, number>; far: number; empty: number; boxes: number }>(desk, `(() => {
        const size = (node) => { let total = 1; for (const child of node.childNodes) total += size(child); return total; };
        const feed = __fw.feed();
        const view = __fw.view(feed);
        const reach = (${SLACK_SCREENS} + 0.5) * feed.clientHeight;
        const all = [...__fw.rows(feed)];
        const filled = all.filter((row) => !row.hasAttribute("data-row-empty"));
        const ends = new Set([...all.slice(0, ${HEAD_ROWS}), ...all.slice(-${TAIL_ROWS})]);
        const far = filled.filter((row) => { const box = row.getBoundingClientRect(); return !ends.has(row) && (box.top > view.bottom + reach || box.bottom < view.top - reach); });
        return {
          rows: Object.fromEntries(filled.map((row) => [row.dataset.rowKey, size(row)])),
          far: far.length,
          empty: all.length - filled.length,
          boxes: feed.querySelectorAll("[data-feed-chunk], [data-feed-spacer]").length,
        };
      })()`);
      const filledNodes = Object.values(drawn.rows).reduce((total, nodes) => total + nodes, 0);
      return { nodes: dom.nodes, rest: dom.nodes - filledNodes - drawn.empty - drawn.boxes, ...drawn, heapMB: r1(heap.usedSize / 1048576)! };
    };
    const samples = [await gc()];
    let mountedMax = 0;
    for (let trip = 0; trip < 5; trip += 1) {
      for (const down of [true, false]) {
        const way = await toEnd(down);
        if (!way.reached || way.frames < 20) check(`round trip ${trip + 1} by the wheel reached the ${down ? "end" : "top"} over many frames`, false, way);
        mountedMax = Math.max(mountedMax, way.mountedMax);
      }
      samples.push(await gc());
    }
    const [start, end] = [samples[0]!, samples.at(-1)!];
    const filled = samples.map((sample) => Object.keys(sample.rows).length);
    const rest = samples.map((sample) => sample.rest);
    say(`memory after GC, start and after each round trip: ${samples.map((sample, index) => `${sample.nodes} nodes (${filled[index]} filled rows, ${sample.empty} empty, ${sample.rest} besides the rows) / ${sample.heapMB} MB`).join(", ")}`);
    // The page's nodes are its rows' and all the rest. How many rows are filled where a trip ends is
    // not fixed: the window stops anywhere from 1.5 (OVERSCAN_SCREENS) to 3 screens (SLACK_SCREENS)
    // past the view, and one row is 6 to 142 nodes, so the first trip can end some 90 nodes above the
    // start, and each later trip where the first did. That is the window at work. So the rows are
    // held to where they may be filled and to their own size, and everything else to staying as it was.
    const detail = { nodes: samples.map((sample) => sample.nodes), besidesRows: rest, filledRows: filled, mountedMax };
    check(`five round trips: the first leaves no DOM nodes behind (besides the rows, at most ${NODES_PLAY} more than at the start)`, rest[1]! - rest[0]! <= NODES_PLAY, detail);
    check(`five round trips: no more DOM nodes trip after trip (besides the rows, at most ${NODES_PLAY} from the first to any later one)`, Math.max(...rest.slice(2)) - rest[1]! <= NODES_PLAY, detail);
    const grown = samples.slice(1).flatMap((sample) => Object.entries(sample.rows).filter(([key, nodes]) => start.rows[key] !== undefined && nodes > start.rows[key]!).map(([key]) => key));
    check("five round trips: after each, only rows near the view are filled (and the chat's first and last few), no row holds more than it did, and empty rows stay in their boxes", samples.every((sample, index) => sample.far === 0 && filled[index]! <= 80 && sample.empty + sample.boxes <= start.empty + start.boxes + CHUNK_ROWS) && grown.length === 0, {
      far: samples.map((sample) => sample.far),
      filledRows: filled,
      emptyRows: samples.map((sample) => sample.empty),
      boxes: samples.map((sample) => sample.boxes),
      grown: grown.slice(0, 5),
    });
    check("five round trips: JS heap flat (end within 10% of start)", end.heapMB <= start.heapMB * 1.1, { startMB: start.heapMB, endMB: end.heapMB, maxMB: Math.max(...samples.map((sample) => sample.heapMB)) });
  });

  await phase("stream", async () => {
    if (!only.has("open") && !only.has("paging") && !only.has("window")) await loadChat(desk);
    await streamChecks(desk, `stream (${fullyLoaded ? `${(fullyLoaded as Stats).wrappers} rows loaded` : "first window"})`, seeded);
  });
  await desk.close();
  desktopChrome.close();

  await phase("held", async () => {
    // Its own browser: a page that stops answering takes nothing else with it. Not in the default list.
    const chrome = await newChrome();
    chromes.push(chrome);
    const page = await newPage(chrome, { width: 1440, height: 900 });
    watchErrors(page, "held");
    await loadChat(page);
    const rows = await ev<number>(page, `(async () => { const feed = __fw.feed(); const from = performance.now(); while (__fw.stats().more && performance.now() - from < 120000) { feed.scrollTop = 0; await __fw.frame(); } return __fw.stats().wrappers; })()`);
    await ev(page, `(() => {
      const feed = __fw.feed();
      const trip = (window.__held = { done: 0, frames: 0, at: 0 });
      let down = true, still = 0;
      const go = () => {
        trip.frames += 1;
        trip.at = Math.round(feed.scrollTop);
        still = (down ? feed.scrollHeight - feed.scrollTop - feed.clientHeight <= 1 : feed.scrollTop <= 0) ? still + 1 : 0;
        if (still >= 3) { still = 0; if (!down) trip.done += 1; down = !down; if (trip.done >= ${HELD_TRIPS}) return; }
        feed.scrollTop += down ? feed.clientHeight : -feed.clientHeight;
        requestAnimationFrame(go);
      };
      requestAnimationFrame(go);
      return 0;
    })()`);
    type Trip = { done: number; frames: number; at: number };
    let trip: Trip = { done: 0, frames: 0, at: 0 };
    let why: string | null = null;
    let still = 0;
    // Every step has its own end: a page that stops is told by the ask that gets no answer in 10 s, or by 10 s with no new frame.
    while (trip.done < HELD_TRIPS && why === null) {
      await Promise.race([page.send("HeapProfiler.collectGarbage"), sleep(10_000)]).catch(() => undefined);
      await sleep(250);
      const seen = (await Promise.race([page.evaluate("window.__held"), sleep(10_000).then(() => null)]).catch(() => null)) as Trip | null;
      if (seen === null) why = await whyNoAnswer(page);
      else {
        still = seen.frames === trip.frames ? still + 1 : 0;
        trip = seen;
        if (still >= 40) why = await whyNoAnswer(page);
      }
    }
    check(`${HELD_TRIPS} round trips, a screen a frame, while garbage is collected: the page answers all the way`, why === null && rows > 500, { rows, trips: trip.done, frames: trip.frames, ...(why === null ? {} : { stoppedAt: trip.at, why }) });
    chrome.close();
  });

  await phase("phone", async () => {
    const chrome = await newChrome();
    chromes.push(chrome);
    const phone = await newPage(chrome, { width: 390, height: 844 });
    watchErrors(phone, "390");
    await openChecks(phone, "phone open", (await serverView(seeded.threadId)).marker);
    // The keyboard: the viewport shrinks to 500 (as Android's resizes-content and the visual viewport do) and back.
    const place = `(() => { const feed = __fw.feed(); const view = __fw.view(feed); const rows = feed.querySelectorAll("[data-row-key]"); const last = rows[rows.length - 1].getBoundingClientRect(); const field = ${COMPOSER}.getBoundingClientRect(); return { lastBottom: Math.round(last.bottom), lastTop: Math.round(last.top), viewTop: Math.round(view.top), viewBottom: Math.round(view.bottom), composerTop: Math.round(field.top), composerBottom: Math.round(field.bottom), innerHeight, gap: Math.round(feed.scrollHeight - feed.scrollTop - feed.clientHeight) }; })()`;
    type Place = { lastBottom: number; lastTop: number; viewTop: number; viewBottom: number; composerTop: number; composerBottom: number; innerHeight: number; gap: number };
    await ev(phone, `${COMPOSER}.focus(), 0`);
    await sleep(400);
    const rest = await ev<Place>(phone, place);
    for (const height of [500, 844]) {
      await ev(phone, "__fw.coverStart()");
      await phone.send("Emulation.setDeviceMetricsOverride", { width: 390, height, deviceScaleFactor: 3, mobile: true });
      await sleep(900);
      await ev(phone, "__fw.coverStop()");
      const at = await ev<Place>(phone, place);
      const lastInView = at.lastBottom <= at.viewBottom + 2 && at.lastBottom > at.viewTop;
      const composerPlaced = at.composerBottom <= at.innerHeight && at.composerTop >= 0 && Math.abs(at.innerHeight - at.composerBottom - (rest.innerHeight - rest.composerBottom)) <= 4;
      check(`phone keyboard ${height === 500 ? "open (844 -> 500)" : "closed (500 -> 844)"}: the last message in view, the composer on the keyboard`, lastInView && composerPlaced, { ...at, composerFromBottomAtRest: rest.innerHeight - rest.composerBottom });
    }
    await ev(phone, `document.activeElement && document.activeElement.blur(), 0`);
    await sleep(500);
    await pageIn(phone, "phone pull down to load older (touch)", () => touchDrag(phone, 350));
    await phone.close();
    chrome.close();
  });

  await phase("reduced", async () => {
    const chrome = await newChrome();
    chromes.push(chrome);
    const page = await newPage(chrome, { width: 1440, height: 900, reduced: true });
    watchErrors(page, "1440 reduced");
    await openChecks(page, "reduced motion: open", (await serverView(seeded.threadId)).marker);
    await streamChecks(page, "reduced motion: stream", seeded);
    await page.close();
    chrome.close();
  });

  await phase("room", async () => {
    const room = await seedRoom(control, environmentId);
    // The fake agent reports no usage, so a room pauses after its replies ("couldn't read what it used"): going on is Resume.
    const view = await control.rooms.get(room.slug);
    if (view.ok && view.value.state === "paused") await control.rooms.resume(room.slug);
    const chrome = await newChrome();
    chromes.push(chrome);
    const page = await newPage(chrome, { width: 1440, height: 900 });
    watchErrors(page, "1440 room");
    await page.goto(`${web}/rooms/${room.slug}`);
    await page.waitFor("[data-testid=room-feed] [data-row-key]", { timeout: 30_000 });
    await ev(page, "__fw.settle(3000, 8)");
    const open = await ev<Stats & { lastKey: string | null; lastFilled: boolean }>(page, `(() => { const s = __fw.stats(); const rows = __fw.rows(__fw.feed()); const last = rows[rows.length - 1]; return { ...s, lastKey: last ? last.dataset.rowKey : null, lastFilled: !!last && !last.hasAttribute("data-row-empty") }; })()`);
    check("room open: at the newest line, mounted rows bounded, one wrapper per line", open.gap <= 2 && open.lastFilled && open.wrappers >= Math.min(ROOM_PAIRS * 2, ROOM_READ) - 10 && open.unique === open.wrappers && open.mounted <= 80 && open.placeholdersWithChildren === 0, { wrappers: open.wrappers, unique: open.unique, mounted: open.mounted, gap: r1(open.gap), lastFilled: open.lastFilled });
    // Window steps through the middle, up then down: the first line in view moves by exactly a step of
    // up to a screen (it stays in view; a longer step passes lines no one measured yet: these 500
    // lines came in one read, more than the window measures at once) and the new first line holds.
    await ev(page, `(async () => { const feed = __fw.feed(); feed.scrollTop = Math.round((feed.scrollHeight - feed.clientHeight) * 0.5); await __fw.settle(2000, 5); return 0; })()`);
    const list = [0.3, 0.8, 1, 1.5, 2, 0.5, 1.2, 0.4];
    for (const [name, direction] of [["up", -1], ["down", 1]] as const) {
      const steps = await ev<Array<{ screens: number; step: number; applied: number; err: number; drift: number; mounted: number }>>(page, `__fw.steps(${JSON.stringify(list)}, ${direction})`);
      const worst = steps.reduce((most, step) => (step.err > most.err ? step : most), steps[0]!);
      const drift = Math.max(...steps.map((step) => step.drift));
      const near = steps.filter((step) => step.screens <= 1);
      const worstNear = near.reduce((most, step) => (step.err > most.err ? step : most), near[0]!);
      check(`room window steps ${name}: the first line in view moved by exactly a step of up to a screen, and every new first line held (2 px)`, near.every((step) => step.err <= 2) && drift <= 2, { worstNear, worstAny: worst, worstDrift: drift, mountedMax: Math.max(...steps.map((step) => step.mounted)) });
    }
    // A selection over four lines in the middle survives scrolling a screen away and back.
    const selected = await ev<{ ok: boolean; text: string; from: string; to: string } | null>(page, `(() => {
      const feed = __fw.feed();
      const rows = [...__fw.rows(feed)].filter((row) => !row.hasAttribute("data-row-empty") && row.querySelector("[data-line]"));
      const view = __fw.view(feed);
      // Lines on screen, whole or in part: a group chat's lines are tall, and at some scroll
      // positions fewer than five fit whole (finalC, finalD: "four lines selected" found none).
      const inView = rows.filter((row) => { const box = row.getBoundingClientRect(); return box.bottom > view.top && box.top < view.bottom; });
      if (inView.length < 4) return null;
      const a = inView[0].querySelector("[data-line]"), b = inView[3].querySelector("[data-line]");
      const range = document.createRange();
      range.setStart(a, 0);
      range.setEnd(b, b.childNodes.length);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      return { ok: true, text: selection.toString(), from: inView[0].dataset.rowKey, to: inView[3].dataset.rowKey };
    })()`);
    if (selected === null) check("room selection: four lines selected", false);
    else {
      await ev(page, `(async () => { const feed = __fw.feed(); for (let i = 0; i < 12; i += 1) { feed.scrollTop -= Math.round(feed.clientHeight / 4); await __fw.frame(); await __fw.frame(); } for (let i = 0; i < 12; i += 1) { feed.scrollTop += Math.round(feed.clientHeight / 4); await __fw.frame(); await __fw.frame(); } await __fw.settle(1500, 5); return 0; })()`);
      const after = await ev<{ text: string; collapsed: boolean; filled: boolean }>(page, `(() => { const selection = getSelection(); const from = __fw.row(${JSON.stringify(selected.from)}), to = __fw.row(${JSON.stringify(selected.to)}); return { text: selection.toString(), collapsed: selection.isCollapsed, filled: !!from && !!to && !from.hasAttribute("data-row-empty") && !to.hasAttribute("data-row-empty") }; })()`);
      check("room selection over four lines survives scrolling away and back", !after.collapsed && after.filled && after.text === selected.text && selected.text.length > 40, { length: selected.text.length, lengthAfter: after.text.length, collapsed: after.collapsed, endsFilled: after.filled });
      await ev(page, "getSelection().removeAllRanges(), 0");
    }
    // ↑ through the lines: the focus moves one message at a time past lines that were emptied.
    const roving = await ev<{ moved: number; distinct: number; onRow: boolean; start: string | null }>(page, `(async () => {
      const feed = __fw.feed();
      const messages = () => [...feed.querySelectorAll("[data-message-row]")];
      const view = __fw.view(feed);
      const start = messages().find((row) => { const box = row.getBoundingClientRect(); return box.top >= view.top && box.bottom <= view.bottom; });
      if (!start) return { moved: 0, distinct: 0, onRow: false, start: null };
      const startKey = start.closest("[data-row-key]").dataset.rowKey;
      start.focus();
      const keys = [];
      for (let i = 0; i < 30; i += 1) {
        document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }));
        await __fw.frame();
        await __fw.frame();
        const row = document.activeElement && document.activeElement.closest("[data-row-key]");
        keys.push(row ? row.dataset.rowKey : null);
      }
      return { moved: keys.length, distinct: new Set(keys.filter(Boolean)).size, onRow: keys.every(Boolean), start: startKey };
    })()`);
    check("room ↑ x30 from a line in view: thirty different lines, the focus always on a line", roving.onRow && roving.distinct === 30, roving);
    await ev(page, "document.activeElement && document.activeElement.blur(), 0");
    // A Reply's quote near the bottom jumps to the far line it quotes: it fills, sits in view and rings.
    await ev(page, `(async () => { const feed = __fw.feed(); for (let i = 0; i < 8; i += 1) { feed.scrollTop = feed.scrollHeight; await __fw.frame(); } await __fw.settle(2000, 5); return 0; })()`);
    await ev(page, `(async () => { const row = __fw.row(${JSON.stringify(room.quotingId)}); if (row) row.scrollIntoView({ block: "center" }); await __fw.settle(1500, 5); return 0; })()`);
    const jump = await ev<{ clicked: boolean; filled: boolean; inView: boolean; rang: boolean; ms: number }>(page, `(async () => {
      const quoting = __fw.row(${JSON.stringify(room.quotingId)});
      const button = quoting && quoting.querySelector("[data-testid=bubble-quote] button, button[data-testid=bubble-quote], [data-testid=bubble-quote]");
      if (!button) return { clicked: false, filled: false, inView: false, rang: false, ms: 0 };
      const t0 = performance.now();
      let rang = false;
      const observer = new MutationObserver(() => { const row = __fw.row(${JSON.stringify(room.quotedId)}); if (row && row.querySelector("[data-attention]")) rang = true; });
      observer.observe(__fw.feed(), { attributes: true, subtree: true, attributeFilter: ["data-attention"] });
      button.click();
      let filled = false, inView = false;
      while (performance.now() - t0 < 3000) {
        await __fw.frame();
        const row = __fw.row(${JSON.stringify(room.quotedId)});
        const view = __fw.view(__fw.feed());
        const box = row ? row.getBoundingClientRect() : null;
        filled = !!row && !row.hasAttribute("data-row-empty");
        inView = !!box && box.top >= view.top - 1 && box.bottom <= view.bottom + 1;
        if (filled && inView && rang) break;
      }
      observer.disconnect();
      return { clicked: true, filled, inView, rang, ms: Math.round(performance.now() - t0) };
    })()`);
    check("room quote jump: the far line it quotes fills, sits in view and rings", jump.clicked && jump.filled && jump.inView && jump.rang, jump);
    // Sent at the bottom: the line, the working row and the reply each in view at the bottom.
    await ev(page, `(async () => { const feed = __fw.feed(); for (let i = 0; i < 8; i += 1) { feed.scrollTop = feed.scrollHeight; await __fw.frame(); } await __fw.settle(2000, 5); return 0; })()`);
    // The newest line before the send (rows far up are empty, so no count of replies would do).
    const lastBefore = await ev<string | null>(page, `(() => { const rows = __fw.rows(__fw.feed()); return rows.length ? rows[rows.length - 1].dataset.rowKey : null; })()`);
    const marker = newMarker("room");
    await ev(page, `(async () => {
      window.__room = { frames: 0, off: 0, pendingSeen: false, pendingOff: 0, worst: 0 };
      const feed = __fw.feed();
      const t0 = performance.now();
      (async () => {
        while (performance.now() - t0 < 30000 && !window.__room.done) {
          await __fw.frame();
          const gap = feed.scrollHeight - feed.scrollTop - feed.clientHeight;
          window.__room.frames += 1;
          if (gap > 2) { window.__room.off += 1; window.__room.worst = Math.max(window.__room.worst, gap); }
          const pending = feed.querySelector("[data-testid=room-pending]");
          if (pending) { window.__room.pendingSeen = true; const box = pending.getBoundingClientRect(); const view = __fw.view(feed); if (box.bottom > view.bottom + 2 || box.top < view.top) window.__room.pendingOff += 1; }
        }
      })();
      return 0;
    })()`);
    await typeMessage(page, `Last one for today. ${marker}`);
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    let landed = false;
    for (let tries = 0; tries < 75 && !landed; tries += 1) {
      await sleep(400);
      landed = await ev<boolean>(page, `(() => { const feed = __fw.feed(); const rows = __fw.rows(feed); const last = rows[rows.length - 1]; return !!last && last.dataset.rowKey !== ${JSON.stringify(lastBefore)} && !!last.querySelector("[data-testid=room-reply]") && !feed.querySelector("[data-testid=room-pending]"); })()`);
    }
    await sleep(800);
    const follow = await ev<{ frames: number; off: number; worst: number; pendingSeen: boolean; pendingOff: number; gap: number; lastIsReply: boolean }>(page, `(() => { window.__room.done = true; const feed = __fw.feed(); const rows = __fw.rows(feed); const last = rows[rows.length - 1]; return { ...window.__room, gap: feed.scrollHeight - feed.scrollTop - feed.clientHeight, lastIsReply: !!last && !!last.querySelector("[data-testid=room-reply]") }; })()`);
    check("room send at the bottom: the reply lands and the view stays at the bottom in every frame, the working row in view", landed && follow.off === 0 && follow.pendingOff === 0 && follow.gap <= 2 && follow.lastIsReply, { ...follow, landed, worst: r1(follow.worst), gap: r1(follow.gap) });
    const end = await ev<Stats>(page, "__fw.stats()");
    check("room: mounted rows still bounded", end.mounted <= 80, { mounted: end.mounted, wrappers: end.wrappers });
    await page.close();
    chrome.close();
  });

  await phase("reopen", async () => {
    const visitMark = async () => JSON.stringify(((await withT3Script(t3(), (client) => client.projection(seeded.threadId))) as { thread?: { lastVisitedAt?: unknown } }).thread?.lastVisitedAt ?? null);
    const marker = newMarker("r");
    const code = ["```ts", "const budget = 20_000;", "const quotes = { lisbon: 18_400, porto: 15_200 };", "const fits = Object.entries(quotes).filter(([, price]) => price <= budget);", "```"].join("\n");
    const chrome = await newChrome();
    chromes.push(chrome);
    const page = await newPage(chrome, { width: 1440, height: 900 });
    watchErrors(page, "1440 reopen");
    // Away (on a computer the home page shows this chat, and would read the reply as it came).
    await page.goto("about:blank");
    const before = await visitMark();
    await turn(seeded.threadId, scriptMessage(`${longText(marker, 10)}\n\nThe check I ran:\n\n${code}`, 0), marker);
    ledger.add(2);
    // Back on another page of the app, then into the chat from the sidebar (no reload): the shell is
    // live and in this browser's cache before this open marks the chat read, and the cache's next
    // write is up to 10 s away, so a reload right after the open paints a mark from before it.
    await page.goto(`${web}/bots/hidden`);
    await page.waitFor(`[data-testid=roster-row][data-slug="${SLUG}"] a`, { timeout: 30_000 });
    await sleep(2000);
    await ev(page, `(document.querySelector('[data-testid=roster-row][data-slug="${SLUG}"] a').click(), 0)`);
    await page.waitFor(() => (window as any).__fwOpen?.done === true, { timeout: 40_000 });
    // The reply is new and taller than the view, so the open is at the line (designed).
    await sleep(800);
    type Seen = { line: boolean; pill: boolean; gap: number; code: boolean; marker: boolean };
    const seen = `(() => { const feed = __fw.feed(); const rows = feed.querySelectorAll('[data-row-key][data-row="assistant"]'); const last = rows[rows.length - 1]; return { line: !!feed.querySelector('[data-row-key="unread"]'), pill: !!document.querySelector("[data-testid=jump-to-latest]"), gap: Math.round(feed.scrollHeight - feed.scrollTop - feed.clientHeight), code: !!last && !!last.querySelector("pre"), marker: !!last && last.textContent.includes(${JSON.stringify(marker)}) }; })()`;
    const first = await ev<Seen>(page, seen);
    check("reopen setup: the first open has the New line over the new reply and Jump to latest offers the rest", first.line && first.pill && first.gap > 2 && first.code && first.marker, first);
    let after = before;
    for (let tries = 0; tries < 40 && after === before; tries += 1) {
      await sleep(250);
      after = await visitMark();
    }
    check("reopen setup: that open marked the chat read on the server", after !== before, { before, after });
    // At once, while this browser's cache may still hold the shell from before that mark.
    const again = await loadChat(page, true);
    const start = again.firstRowsAt ?? 0;
    const frames = again.frames.filter((frame) => frame.t <= start + 2000);
    const off = frames.filter((frame) => frame.line || frame.pill || frame.lastBottom > frame.viewH + 2);
    await sleep(600);
    const settled = await ev<Seen>(page, seen);
    check("reopen (reload) of a chat you read, its last rows a code block: at the end, no New line, no Jump to latest, from the first paint", frames.length > 0 && off.length === 0 && !settled.line && !settled.pill && settled.gap <= 2 && settled.code && settled.marker, {
      frames: frames.length,
      framesOff: off.length,
      firstOff: off[0] ?? null,
      settled,
    });
    await page.close();
    chrome.close();
  });

  check("no exceptions on the pages", exceptions.length === 0, exceptions.length ? exceptions.slice(0, 5) : undefined);
} catch (error) {
  exitCode = 1;
  say(`FAIL ${error instanceof Error ? error.stack : String(error)}`);
} finally {
  for (const chrome of chromes) {
    try {
      chrome.close();
    } catch {
      // closed
    }
  }
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  if (!values.state) removeState(state);
}
const failed = checks.filter((entry) => !entry.ok).length;
say(JSON.stringify({ checks: checks.length, failed }));
process.exit(failed > 0 || exitCode !== 0 ? 1 : 0);

#!/usr/bin/env node
// The cold-start cache (docs/dev/t3-adapter.md "The orchestration cache"), end to end on a PRIVATE
// throwaway stack (this checkout's launcher, a scratch state dir, its own ports) with the fake agent,
// in one headless Chrome profile (scripts/qa/cdp.mjs) against the built bot-web.
//
// While the launcher and its server are stopped, this script serves the page on the launcher's own
// web port (apps/bot-web/dist, and the launcher's last /openbots.json), so the origin, its storage
// and its pairing stay the same and a reload still loads.
//
//   1. Two Bots: "keeper" with three echo turns, "gate" with an open `/approve` card.
//   2. Warm visit: open both chats live; the IndexedDB cache fills.
//   3. Reload numbers with the server up (median of --runs): navigation to the roster row and to the
//      last message, with the cache and with the database deleted first.
//   4. Stop the stack; reload each chat: the roster rows (by name, from the kept Bot directory) and
//      keeper's last message paint from the cache, /bots/keeper too; gate's chat shows NO approval
//      card and no Allow/Deny to tap. Once more with the cache answering late: both still paint.
//   5. Start the stack, send keeper a turn while the page is still cut off from the server, then let
//      it reconnect: the first subscribe frames carry a non-zero cursor, the new turn appears, no row
//      is doubled, and gate's card is back (live).
//   6. A second browser signs every other browser out: the first says so at once and deletes its
//      chats, shell, server config, Bot directory and Bot names; reloaded with the computer up, and
//      again with it stopped, it shows the signed-out screen and no chat text or Bot name.
//      In between, a third browser is signed out the same way while the server's list of who is
//      signed in is held back from the page that presses: the words are said only once they are true.
//   7. The second browser, still signed in, with the computer stopped: a copy confirmed a minute
//      ago paints; the same copy last confirmed 8 days ago is deleted on load and shows nothing.
//   8. The computer back: it keeps again; Disconnect this browser leaves the cache database empty
//      and no Bot directory.
//
//   node scripts/qa/cold-cache-e2e.ts [--t3-port 4921 --control-port 4922 --web-port 4925] [--runs 5] [--out DIR] [--keep]
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { launchChrome } from "./cdp.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "4925" },
    "t3-port": { type: "string", default: "4921" },
    "control-port": { type: "string", default: "4922" },
    runs: { type: "string", default: "5" },
    out: { type: "string", default: path.join(os.tmpdir(), "cold-cache-e2e") },
    keep: { type: "boolean", default: false },
  },
});
const RESERVED = ["3773", "3774", "4773", "4779", "5174"];
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (RESERVED.includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared dev stack's)`);
}
const dist = path.join(repo, "apps/bot-web/dist");
if (!fs.existsSync(path.join(dist, "index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const DB = "openbots:orchestration-cache";
const TURNS = ["kiwi one", "mango two", "papaya three"];
const MISSED = "quince while away";
const APPROVE = "/approve delete the old drafts";
const runs = Math.max(1, Number(values.runs));

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "cold-cache-e2e-state-"));
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]! };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const startStack = () => openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
const say = (text: string) => process.stdout.write(`${text}\n`);
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};
const observed: Record<string, unknown> = {};
const observe = (name: string, value: unknown) => {
  observed[name] = value;
  say(`obs  ${name}: ${JSON.stringify(value)}`);
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const FAKE = { instanceId: "fake", model: "default" };
const out = path.resolve(values.out!);
fs.mkdirSync(out, { recursive: true });
const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
const web = `http://127.0.0.1:${values["web-port"]}`;

// ---- the page's origin while the launcher is stopped: bot-web's dist, and the launcher's last /openbots.json ----
let runtimeJson = "{}";
const types: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json", ".woff2": "font/woff2" };
const server = http.createServer((request, response) => {
  const url = new URL(request.url ?? "/", web);
  if (url.pathname === "/openbots.json") {
    response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    return response.end(runtimeJson);
  }
  const file = path.join(dist, path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, ""));
  const target = file.startsWith(dist) && fs.existsSync(file) && fs.statSync(file).isFile() ? file : path.join(dist, "index.html");
  response.writeHead(200, { "content-type": types[path.extname(target)] ?? "application/octet-stream", "cache-control": "no-store" });
  fs.createReadStream(target).pipe(response);
});

/** Polls the page from its first script for the roster row and a text in the chat feed (ms since navigation). */
const probeJs = (text: string) => `(() => {
  const probe = (window.__probe = { roster: null, last: null });
  const tick = () => {
    if (probe.roster === null && document.querySelector('[data-testid=roster-row]')) probe.roster = performance.now();
    if (probe.last === null && [...document.querySelectorAll('[data-testid=chat-feed]')].some((n) => n.textContent.includes(${JSON.stringify(text)}))) probe.last = performance.now();
    if (probe.roster === null || probe.last === null) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})()`;
/** What the cache database holds now: the kind of every entry, and the meta count. Never creates it. */
const DB_JS = `(async () => {
  if (!(await indexedDB.databases()).some((d) => d.name === ${JSON.stringify(DB)})) return { exists: false, kinds: [], meta: 0 };
  return await new Promise((resolve) => {
    const r = indexedDB.open(${JSON.stringify(DB)});
    r.onerror = () => resolve({ error: String(r.error) });
    r.onsuccess = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('payload')) { db.close(); return resolve({ exists: true, kinds: [], meta: 0, stores: [...db.objectStoreNames] }); }
      const tx = db.transaction(['payload', 'meta'], 'readonly');
      const keys = tx.objectStore('payload').getAllKeys();
      const meta = tx.objectStore('meta').count();
      tx.oncomplete = () => { db.close(); resolve({ exists: true, kinds: keys.result.map((k) => JSON.parse(k)[1]), meta: meta.result }); };
    };
  });
})()`;
const DELETE_DB_JS = `new Promise((resolve) => { const r = indexedDB.deleteDatabase(${JSON.stringify(DB)}); r.onsuccess = () => resolve('deleted'); r.onerror = () => resolve(String(r.error)); r.onblocked = () => resolve('blocked'); })`;
const feedText = `[...document.querySelectorAll('[data-testid=chat-feed]')].map((n) => n.textContent).join(' ')`;
const USERS_JS = `[...document.querySelectorAll('[data-testid=user-message]')].map((n) => n.textContent.trim())`;
/** Anything a person could tap to answer a card: the card itself, or a button labelled Allow/Deny/Approve. */
const ANSWERABLE_JS = `(() => {
  const cards = document.querySelectorAll('[data-testid=approval-card], [data-testid=decision-dock] button').length;
  const buttons = [...document.querySelectorAll('button')].filter((b) => /^(allow|deny|approve|decline)\\b/i.test(b.textContent.trim()) && !b.disabled && b.getClientRects().length > 0).map((b) => b.textContent.trim());
  return { cards, buttons };
})()`;
/**
 * Run before a page's own scripts: every answer to the server's `subscribeAuthAccess` (who is signed
 * in) waits `ms` before the page gets it, as on a slow connection. `window.__accessHeld`: how many
 * were asked for, and how many answers were let through.
 */
const LIST_HELD_MS = 6_000;
const holdAccessListJs = (ms: number) => `(() => {
  const held = (window.__accessHeld = { asked: 0, released: 0 });
  const Native = window.WebSocket;
  window.WebSocket = class extends Native {
    #ids = new Set();
    #wrapped = new Map();
    send(data) {
      try {
        for (const frame of [JSON.parse(data)].flat()) if (frame?.tag === "subscribeAuthAccess") { this.#ids.add(String(frame.id)); held.asked += 1; }
      } catch {}
      return super.send(data);
    }
    addEventListener(type, listener, options) {
      if (type !== "message") return super.addEventListener(type, listener, options);
      const wrapped = (event) => {
        let late = false;
        try { late = [JSON.parse(event.data)].flat().some((frame) => this.#ids.has(String(frame?.requestId))); } catch {}
        if (!late) return listener.call(this, event);
        setTimeout(() => { held.released += 1; listener.call(this, event); }, ${ms});
      };
      this.#wrapped.set(listener, wrapped);
      return super.addEventListener(type, wrapped, options);
    }
    removeEventListener(type, listener, options) {
      return super.removeEventListener(type, this.#wrapped.get(listener) ?? listener, options);
    }
    set onmessage(listener) { if (listener) this.addEventListener("message", listener); }
  };
})()`;
/** Run before a page's own scripts: every open of the cache database answers `ms` late, as from a busy disk. */
const SLOW_DISK_MS = 1_500;
const slowDiskJs = (ms: number) => `(() => {
  const open = IDBFactory.prototype.open;
  IDBFactory.prototype.open = function (...args) {
    const request = open.apply(this, args);
    let handler = null;
    Object.defineProperty(request, "onsuccess", { get: () => handler, set: (next) => { handler = next; } });
    request.addEventListener("success", (event) => setTimeout(() => handler?.call(request, event), ${ms}));
    return request;
  };
})()`;
const pressJs = (selector: string) =>
  `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; const o = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', isPrimary: true }; for (const [C, t] of [[PointerEvent, 'pointerdown'], [MouseEvent, 'mousedown'], [PointerEvent, 'pointerup'], [MouseEvent, 'mouseup'], [MouseEvent, 'click']]) el.dispatchEvent(new C(t, o)); return true; })()`;

const median = (list: ReadonlyArray<number>) => {
  const sorted = list.toSorted((a, b) => a - b);
  return sorted.length === 0 ? null : sorted[Math.floor((sorted.length - 1) / 2)]!;
};
const spread = (list: ReadonlyArray<number | null>) => {
  const values = list.filter((value): value is number => typeof value === "number");
  return { runs: list.length, seen: values.length, median: median(values), min: values.length ? Math.min(...values) : null, max: values.length ? Math.max(...values) : null, all: values.map((v) => Math.round(v)) };
};

type Chrome = { newPage: (options: Record<string, unknown>) => Promise<Page>; close: () => void };
type Page = {
  send: (method: string, params?: Record<string, unknown>) => Promise<unknown>;
  on: (fn: (message: { method: string; params: Record<string, any> }) => void) => () => void;
  consoleErrors: Array<string>;
  evaluate: (expression: string) => Promise<any>;
  waitFor: (selectorOrFn: string | (() => unknown), options?: { timeout?: number }) => Promise<boolean>;
  goto: (url: string) => Promise<unknown>;
  screenshot: (file: string) => Promise<string>;
  openRequests: () => Array<string>;
};

/** Polls `expression` in the page until it is truthy (true) or `ms` pass (false). */
const until = async (page: Page, expression: string, ms: number) => {
  for (const started = Date.now(); Date.now() - started < ms; await sleep(100)) {
    if (await page.evaluate(expression).catch(() => false)) return true;
  }
  return false;
};

let exitCode = 0;
let chrome: Chrome | null = null;
let otherChrome: Chrome | null = null;
let lostChrome: Chrome | null = null;
let current: Page | null = null;
const failures: Array<string> = [];
const frames: Array<{ readonly at: number; readonly phase: string; readonly payload: string }> = [];
const requests: Array<string> = [];
try {
  startStack();
  let cached: { readonly token: string; readonly at: number } | null = null;
  const t3 = (...scopes: Array<string>) => {
    if (scopes.length > 0) return { url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token };
    if (cached === null || Date.now() - cached.at > 10 * 60_000) cached = { token: (JSON.parse(openbots("token", "--json")) as { token: string }).token, at: Date.now() };
    return { url: t3Url, token: cached.token };
  };
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);

  /** A Bot as bots.ts makes one: folder, project, bot.json, a pinned home chat, BotState. */
  const makeBot = async (slug: string, name: string) => {
    const workspaceRoot = path.join(listing.value.root, slug);
    await control.createBotFolder(slug);
    const spec = { specVersion: 1, id: slug, version: "1.0.0", name, description: "QA: the cold-start cache.", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa cold cache" } };
    const botJson = `${JSON.stringify(spec, null, 2)}\n`;
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: name }));
    await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
    const homeId = String(await withT3Script(t3(), (client) => client.launchThread({ projectId, title: name, model: FAKE, runtimeMode: "approval-required" })));
    await withT3Script(t3(), (client) => client.pinThread(homeId));
    await withT3Script(t3(), (client) => client.setAutoSettle(homeId, false));
    const state = { ...(botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: homeId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
    const saved = await control.putBotState(slug, state as never, { create: true });
    if (!saved.ok) throw new Error(`BotState ${slug}: ${saved.error}`);
    return homeId;
  };
  const turn = async (threadId: string, text: string) => {
    await withT3Script(t3(), (client) => client.send(threadId, text));
    const started = Date.now();
    for (;;) {
      const view = await withT3Script(t3(), (client) => client.thread(threadId));
      if (!view.running && view.messages.at(-1)?.role === "assistant" && view.messages.at(-1)!.text.includes(text)) return view;
      if (Date.now() - started > 60_000) throw new Error(`"${text}" not done after 60 s`);
      await sleep(300);
    }
  };

  const keeperId = await makeBot("keeper", "Keeper");
  for (const text of TURNS) await turn(keeperId, text);
  const gateId = await makeBot("gate", "Gate");
  await withT3Script(t3(), (client) => client.send(gateId, APPROVE));
  for (const started = Date.now(); ; await sleep(300)) {
    const view = await withT3Script(t3(), (client) => client.thread(gateId));
    if (view.requests.some((request) => request.status === "pending")) break;
    if (Date.now() - started > 60_000) throw new Error("gate's card never opened");
  }
  const lastReply = TURNS.at(-1)!;
  // Each chat by its thread route: the page needs nothing but the shell and the thread to show it.
  const keeperPath = `/threads/${encodeURIComponent(environmentId)}/${encodeURIComponent(keeperId)}`;
  const gatePath = `/threads/${encodeURIComponent(environmentId)}/${encodeURIComponent(gateId)}`;

  chrome = (await launchChrome()) as Chrome;
  const page = await chrome.newPage({ width: 1440, height: 900 });
  current = page;
  const shellLoads: Array<{ readonly phase: string; readonly url: string }> = [];
  failures.length = 0;
  let phase = "pair";
  page.on((message) => {
    if (message.method === "Network.webSocketFrameSent") frames.push({ at: Date.now(), phase, payload: String(message.params.response?.payloadData ?? "") });
    if (message.method === "Network.webSocketFrameReceived" && /"Failure"|Error"/.test(String(message.params.response?.payloadData ?? ""))) failures.push(String(message.params.response.payloadData).slice(0, 600));
    if (message.method === "Network.requestWillBeSent" && /\/api\/orchestration\/shell/.test(String(message.params.request?.url))) shellLoads.push({ phase, url: String(message.params.request.url) });
    if (message.method === "Network.responseReceived" && !String(message.params.response?.url).startsWith(web)) requests.push(`${phase} ${message.params.response.status} ${String(message.params.response.url).slice(0, 140)}`);
    if (message.method === "Network.loadingFailed") requests.push(`${phase} FAILED ${message.params.errorText} ${message.params.blockedReason ?? ""} ${message.params.corsErrorStatus ? JSON.stringify(message.params.corsErrorStatus) : ""}`);
  });
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  await page.goto(link);
  await page.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
  await sleep(1_500);

  // ---- 2. warm visit ----
  phase = "warm";
  await page.goto(`${web}${gatePath}`);
  await page.waitFor("[data-testid=approval-card]", { timeout: 30_000 });
  check("warm: gate's approval card is there while live (the later check means something)", (await page.evaluate(ANSWERABLE_JS)).cards > 0);
  await page.goto(`${web}${keeperPath}`);
  await until(page, `${feedText}.includes(${JSON.stringify(lastReply)})`, 30_000);
  let db: { kinds: Array<string>; meta: number } = { kinds: [], meta: 0 };
  for (const started = Date.now(); Date.now() - started < 20_000; await sleep(500)) {
    db = await page.evaluate(DB_JS);
    if (db.kinds.includes("shell") && db.kinds.filter((kind) => kind === "thread").length >= 2 && db.kinds.includes("server-config")) break;
  }
  observe("warm: cache entries by kind", db.kinds.toSorted());
  check("warm: the cache holds the shell, the server config and both chats", db.kinds.includes("shell") && db.kinds.includes("server-config") && db.kinds.filter((kind) => kind === "thread").length >= 2, db);

  // ---- 3. reload numbers, server up ----
  const measure = async (withCache: boolean) => {
    const results: Array<{ roster: number | null; last: number | null }> = [];
    for (let index = 0; index < runs; index += 1) {
      if (!withCache) await page.evaluate(DELETE_DB_JS);
      const { identifier } = (await page.send("Page.addScriptToEvaluateOnNewDocument", { source: probeJs(lastReply) })) as { identifier: string };
      await page.goto(`${web}${keeperPath}`);
      await until(page, "window.__probe?.last != null", 30_000);
      await sleep(300);
      results.push(await page.evaluate("window.__probe"));
      await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
      // Let the cache settle before the next cached run (the first save waits 500 ms).
      await sleep(withCache ? 600 : 1_500);
    }
    return { roster: spread(results.map((r) => r.roster)), last: spread(results.map((r) => r.last)) };
  };
  phase = "measure";
  const cold = await measure(false);
  // The last no-cache run refilled the cache; wait for its saves.
  await sleep(2_000);
  const warm = await measure(true);
  observe("reload, server up, NO cache: ms to roster row", cold.roster);
  observe("reload, server up, NO cache: ms to last message", cold.last);
  observe("reload, server up, WITH cache: ms to roster row", warm.roster);
  observe("reload, server up, WITH cache: ms to last message", warm.last);

  // ---- 4. the stack stopped: paint from the cache ----
  for (const started = Date.now(); Date.now() - started < 15_000; await sleep(500)) {
    db = await page.evaluate(DB_JS);
    if (db.kinds.includes("shell") && db.kinds.filter((kind) => kind === "thread").length >= 2) break;
  }
  runtimeJson = await (await fetch(`${web}/openbots.json`)).text();
  openbots("stop");
  await new Promise<void>((resolve) => server.listen(Number(values["web-port"]), "127.0.0.1", resolve));
  await sleep(500);
  phase = "down";
  await page.goto(`${web}${keeperPath}`);
  const keeperPainted = await until(page, `${feedText}.includes(${JSON.stringify(lastReply)})`, 15_000);
  const rosterPainted = await page.waitFor("[data-testid=roster-row]", { timeout: 5_000 }).catch(() => false);
  await page.screenshot(path.join(out, "down-keeper.png"));
  check("server down: keeper's last message paints from the cache", keeperPainted === true, await page.evaluate(feedText).catch(() => null));
  // The Bot directory keeps its last listing and each bot.json (lib/bots/directorySnapshot.ts):
  // with the computer down the sidebar still shows both Bots, by name.
  const rosterNames = String(await page.evaluate(`[...document.querySelectorAll('[data-testid=roster-row]')].map((row) => row.textContent).join(' | ')`).catch(() => ""));
  check("server down: the roster rows paint from the kept directory, by name", rosterPainted === true && rosterNames.includes("Keeper") && rosterNames.includes("Gate"), rosterNames);
  // The Bot's own page too (it resolves through the directory), never "There's no Bot called".
  await page.goto(`${web}/bots/keeper`);
  const botPagePainted = await until(page, `${feedText}.includes(${JSON.stringify(lastReply)})`, 15_000);
  const saysMissing = await page.evaluate(`/There's no Bot called/.test(document.body.textContent)`);
  await page.screenshot(path.join(out, "down-keeper-bot-page.png"));
  check("server down: /bots/keeper shows its chat from the cache, never \"There's no Bot called\"", botPagePainted === true && saysMissing === false);
  await page.goto(`${web}${gatePath}`);
  const gatePainted = await until(page, `${feedText}.includes(${JSON.stringify(APPROVE)})`, 15_000);
  await sleep(2_000);
  const answerable = await page.evaluate(ANSWERABLE_JS);
  await page.screenshot(path.join(out, "down-gate.png"));
  check("server down: gate's chat paints from the cache", gatePainted === true);
  check("server down: gate shows no approval card and no Allow/Deny to tap", answerable.cards === 0 && answerable.buttons.length === 0, answerable);
  // A disk slower than the 0.5 s a read gets while the server can answer: here nobody else will, so it is waited for.
  const slowDisk = (await page.send("Page.addScriptToEvaluateOnNewDocument", { source: slowDiskJs(SLOW_DISK_MS) })) as { identifier: string };
  await page.goto(`${web}${gatePath}`);
  const slowGate = await until(page, `${feedText}.includes(${JSON.stringify(APPROVE)}) && document.querySelector('[data-testid=roster-row]') !== null`, 15_000);
  await page.screenshot(path.join(out, "down-slow-disk.png"));
  check(`server down, the cache ${SLOW_DISK_MS} ms late: the chat and the roster still paint from it`, slowGate === true, String(await page.evaluate("document.querySelector('[data-testid=main-pane]')?.innerText").catch(() => "")).slice(0, 200));
  await page.send("Page.removeScriptToEvaluateOnNewDocument", slowDisk);

  // ---- 5. back: resume from the cursor, reconcile ----
  await page.goto(`${web}${keeperPath}`);
  await until(page, `${feedText}.includes(${JSON.stringify(lastReply)})`, 15_000);
  await page.send("Network.setBlockedURLs", { urls: [`*:${values["t3-port"]}/*`, `ws://127.0.0.1:${values["t3-port"]}/*`] });
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  startStack();
  cached = null;
  await turn(keeperId, MISSED);
  phase = "back";
  const resumedAt = Date.now();
  await page.send("Network.setBlockedURLs", { urls: [] });
  await page.evaluate("document.dispatchEvent(new Event('visibilitychange')), window.dispatchEvent(new Event('online')), 'ok'");
  const missedShown = await until(page, `${feedText}.includes(${JSON.stringify(MISSED)})`, 45_000);
  await sleep(1_500);
  const users: Array<string> = await page.evaluate(USERS_JS);
  check("back: the turn sent while the page was away appears", missedShown === true, users);
  const counts = Object.fromEntries([...TURNS, MISSED].map((text) => [text, users.filter((user) => user.includes(text)).length]));
  check("back: no user row is doubled", Object.values(counts).every((count) => count === 1), counts);
  const subscribes = frames
    .filter((frame) => frame.phase === "back")
    .flatMap((frame) => {
      try {
        const message = JSON.parse(frame.payload) as { tag?: string; payload?: { afterSequence?: number; threadId?: string } };
        return message.tag === "orchestration.subscribeShell" || message.tag === "orchestration.subscribeThread" ? [{ tag: message.tag, afterSequence: message.payload?.afterSequence ?? null, ms: frame.at - resumedAt }] : [];
      } catch {
        return [];
      }
    });
  observe("back: shell/thread subscribes after the reload", subscribes);
  observe("back: HTTP shell loads after the reload", shellLoads.filter((load) => load.phase === "back").map((load) => load.url.replace(/^https?:\/\/[^/]+/, "")));
  const firstShell = subscribes.find((entry) => entry.tag === "orchestration.subscribeShell");
  const firstThread = subscribes.find((entry) => entry.tag === "orchestration.subscribeThread");
  check("back: the first shell subscribe carries a non-zero cursor", (firstShell?.afterSequence ?? 0) > 0, firstShell);
  check("back: the first thread subscribe carries a non-zero cursor", (firstThread?.afterSequence ?? 0) > 0, firstThread);
  await page.goto(`${web}${gatePath}`);
  const cardBack = await page.waitFor("[data-testid=approval-card]", { timeout: 30_000 }).catch(() => false);
  check("back: gate's card is answerable again once the server confirms it", cardBack === true);

  // ---- 6. signed out from another browser: everything kept goes, and nothing shows after ----
  const KEPT_JS = `JSON.stringify(Object.keys(localStorage).filter((key) => key.startsWith("openbots:bot-directory:") || key === "openbots:roster-names" || key === "openbots:roster-looks"))`;
  const SIGNED_OUT_JS = `!!document.querySelector('[data-testid=signed-out] [data-testid=connection-notice][data-state=unauthorized], [data-testid=connection-notice][data-state=unauthorized]')`;
  /** Any of a chat's words or a Bot's name anywhere in the page (behind an overlay too). */
  const LEAKS_JS = `(() => { const text = document.body.innerText; return ${JSON.stringify([...TURNS, MISSED, APPROVE])}.filter((words) => text.includes(words)).concat(/\\b(Keeper|Gate)\\b/.test(text) ? ["a Bot's name"] : []); })()`;
  const emptied = async (target: Page) => {
    for (const started = Date.now(); Date.now() - started < 10_000; await sleep(300)) {
      db = await target.evaluate(DB_JS);
      if (db.kinds.length === 0 && db.meta === 0) break;
    }
    return db.kinds.length === 0 && db.meta === 0;
  };
  phase = "signout";
  // A second browser (its own profile) pairs, opens both chats so it keeps them too, and signs every other browser out.
  otherChrome = (await launchChrome()) as Chrome;
  const other = await otherChrome.newPage({ width: 1440, height: 900 });
  const otherLink = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!otherLink) throw new Error("no pairing link for the second browser");
  await other.goto(otherLink);
  await other.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
  await other.goto(`${web}${gatePath}`);
  await until(other, `${feedText}.includes(${JSON.stringify(APPROVE)})`, 30_000);
  await other.goto(`${web}${keeperPath}`);
  await until(other, `${feedText}.includes(${JSON.stringify(MISSED)})`, 30_000);
  await page.goto(`${web}${keeperPath}`);
  await until(page, `${feedText}.includes(${JSON.stringify(MISSED)})`, 30_000);
  db = await page.evaluate(DB_JS);
  check("before the sign-out: the first browser keeps its chats and its Bot directory", db.kinds.filter((kind: string) => kind === "thread").length >= 2 && (JSON.parse(await page.evaluate(KEPT_JS)) as Array<string>).length >= 1, db);
  await other.goto(`${web}/settings#devices`);
  await other.waitFor("[data-testid=devices-sign-out-others]", { timeout: 30_000 });
  // The browsers the Devices page listed when the button was pressed (it signs out those).
  const listed = await other.evaluate(`[...document.querySelectorAll('[data-testid=device-row]')].map((row) => (row.hasAttribute('data-current') ? 'this: ' : '') + (row.textContent ?? '').replace(/\\s+/g, ' ').trim().slice(0, 60))`).catch(() => null);
  await other.evaluate(pressJs("[data-testid=devices-sign-out-others]"));
  await other.waitFor("[data-testid=devices-sign-out-others-confirm]", { timeout: 10_000 });
  await other.evaluate(pressJs("[data-testid=devices-sign-out-others-confirm]"));
  const saidSignedOut = await until(page, SIGNED_OUT_JS, 20_000);
  // The second browser's own state just after it signed the others out (what it keeps, whether it was signed out too).
  const otherAfterSignOut = { db: await other.evaluate(DB_JS).catch(() => null), signedOut: await other.evaluate(SIGNED_OUT_JS).catch(() => null), kept: await other.evaluate(KEPT_JS).catch(() => null) };
  await page.screenshot(path.join(out, "signed-out-live.png"));
  // What this page showed instead, and its connections then (a WebSocket the server never closed, a request waiting).
  const rowsNow = () => other.evaluate(`[...document.querySelectorAll('[data-testid=device-row]')].map((row) => (row.hasAttribute('data-current') ? 'this: ' : '') + (row.textContent ?? '').replace(/\\s+/g, ' ').trim().slice(0, 60))`).catch(() => null);
  const notSaid = saidSignedOut === true ? null : { listed, listedAfter: await rowsNow(), said: await other.evaluate(`document.querySelector('[data-testid=devices-message]')?.textContent ?? null`).catch(() => null), notice: await page.evaluate(`(() => { const node = document.querySelector('[data-testid=connection-notice]'); return node ? { state: node.getAttribute('data-state'), text: node.textContent?.slice(0, 120) } : null; })()`).catch(() => null), open: page.openRequests() };
  check("signed out from another browser: this one says so, with no reload", saidSignedOut === true, notSaid ?? undefined);
  check("signed out: the cache database is empty (every chat, the shell, the server config)", await emptied(page), db);
  await sleep(2_500);
  const keptAfterSignOut = JSON.parse(await page.evaluate(KEPT_JS)) as Array<string>;
  check("signed out: no Bot directory and no Bot names are kept", keptAfterSignOut.length === 0, keptAfterSignOut);
  // A reload while the computer still answers: the server refuses the session on the first try.
  await page.goto(`${web}${keeperPath}`);
  const refusedOnBoot = await until(page, SIGNED_OUT_JS, 20_000);
  await sleep(1_500);
  let leaks: Array<string> = await page.evaluate(LEAKS_JS);
  check("signed out, reloaded with the computer up: the signed-out screen, no chat text, no Bot names", refusedOnBoot === true && leaks.length === 0, leaks);
  check("…and still nothing kept", (await emptied(page)) && (JSON.parse(await page.evaluate(KEPT_JS)) as Array<string>).length === 0, db);

  // The same press while the server's list of who is signed in has not come yet: the Devices page
  // draws its rows from the launcher's list alone, so the lost browser's row carries no server session.
  phase = "signout-late-list";
  lostChrome = (await launchChrome()) as Chrome;
  const lost = await lostChrome.newPage({ width: 1440, height: 900 });
  const lostLink = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!lostLink) throw new Error("no pairing link for the lost browser");
  await lost.goto(lostLink);
  await lost.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
  await lost.goto(`${web}${keeperPath}`);
  await until(lost, `${feedText}.includes(${JSON.stringify(MISSED)})`, 30_000);
  const held = (await other.send("Page.addScriptToEvaluateOnNewDocument", { source: holdAccessListJs(LIST_HELD_MS) })) as { identifier: string };
  // Through another page: a goto that changes only the hash loads no new document to hold.
  await other.goto(`${web}/`);
  await other.goto(`${web}/settings#devices`);
  await other.waitFor("[data-testid=devices-sign-out-others]", { timeout: 30_000 });
  // Asked for, and not here yet: the button can be on the page before the page has a connection to ask on.
  await until(other, "window.__accessHeld?.asked > 0", 15_000);
  await other.evaluate(pressJs("[data-testid=devices-sign-out-others]"));
  await other.waitFor("[data-testid=devices-sign-out-others-confirm]", { timeout: 10_000 });
  const heldAtPress = (await other.evaluate(`window.__accessHeld ?? null`)) as { asked: number; released: number } | null;
  await other.evaluate(pressJs("[data-testid=devices-sign-out-others-confirm]"));
  check("a late list: the server's list had not come when Sign out others was pressed (the case this forces)", heldAtPress !== null && heldAtPress.asked >= 1 && heldAtPress.released === 0, heldAtPress);
  const SAID_JS = `document.querySelector('[data-testid=devices-message]')?.textContent ?? null`;
  await until(other, `${SAID_JS} !== null`, 40_000);
  const saidLate = (await other.evaluate(SAID_JS)) as string | null;
  const lostSignedOut = await until(lost, SIGNED_OUT_JS, 5_000);
  check("a late list: the lost browser is signed out when the words say so", lostSignedOut === true && saidLate === "Every other device is signed out.", { said: saidLate, lostSignedOut, held: await other.evaluate(`window.__accessHeld ?? null`) });
  check("a late list: the lost browser keeps nothing", await emptied(lost), db);
  await other.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: held.identifier });
  lostChrome.close();
  await other.goto(`${web}${keeperPath}`);
  await until(other, `${feedText}.includes(${JSON.stringify(MISSED)})`, 30_000);

  // The computer stops: the signed-out browser shows nothing of what it had.
  runtimeJson = await (await fetch(`${web}/openbots.json`)).text();
  openbots("stop");
  await new Promise<void>((resolve) => server.listen(Number(values["web-port"]), "127.0.0.1", resolve));
  await sleep(500);
  phase = "signout-down";
  await page.goto(`${web}${keeperPath}`);
  const signedOutDown = await until(page, SIGNED_OUT_JS, 15_000);
  await sleep(2_000);
  leaks = await page.evaluate(LEAKS_JS);
  await page.screenshot(path.join(out, "signed-out-computer-stopped.png"));
  check("signed out, reloaded with the computer stopped: the signed-out screen, no chat text, no Bot names", signedOutDown === true && leaks.length === 0, leaks);
  await page.goto(`${web}/`);
  await sleep(2_500);
  leaks = await page.evaluate(LEAKS_JS);
  check("…and the same on Home", (await page.evaluate(SIGNED_OUT_JS)) === true && leaks.length === 0, leaks);

  // ---- 7. a copy this browser could not confirm for more than a week is dropped on load ----
  // The second browser is still signed in and keeps both chats. With the computer stopped it
  // cannot know whether it was signed out, so what it keeps has an age limit.
  phase = "aged";
  await other.goto(`${web}${keeperPath}`);
  const freshPaints = await until(other, `${feedText}.includes(${JSON.stringify(MISSED)})`, 15_000);
  const otherNow = freshPaints === true ? null : { otherAfterSignOut, db: await other.evaluate(DB_JS).catch(() => null), signedOut: await other.evaluate(SIGNED_OUT_JS).catch(() => null), path: await other.evaluate("location.pathname").catch(() => null), notice: await other.evaluate(`document.querySelector('[data-testid=connection-notice]')?.getAttribute('data-state') ?? null`).catch(() => null) };
  check("computer stopped, confirmed a minute ago: the second browser still shows its last chat", freshPaints === true, otherNow ?? undefined);
  const aged = await other.evaluate(`(() => { const key = "openbots:kept:v1"; const all = JSON.parse(localStorage.getItem(key) ?? "{}"); for (const id of Object.keys(all)) all[id] = { confirmedAt: Date.now() - 8 * 24 * 60 * 60 * 1000 }; localStorage.setItem(key, JSON.stringify(all)); return Object.keys(all).length; })()`);
  await other.goto(`${web}${keeperPath}`);
  await sleep(4_000);
  leaks = await other.evaluate(LEAKS_JS);
  await other.screenshot(path.join(out, "aged-computer-stopped.png"));
  check("computer stopped, last confirmed 8 days ago: no chat text and no Bot names on load", aged >= 1 && leaks.length === 0, { aged, leaks });
  check("…and that copy is deleted, not just hidden", (await emptied(other)) && (JSON.parse(await other.evaluate(KEPT_JS)) as Array<string>).length === 0, db);
  check("…and it says the computer is out of reach, not that it was signed out", (await other.evaluate(SIGNED_OUT_JS)) === false);

  // ---- 8. the computer is back: the second browser keeps again; Disconnect this browser deletes it ----
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  startStack();
  cached = null;
  phase = "forget";
  await other.goto(`${web}${keeperPath}`);
  const backAgain = await until(other, `${feedText}.includes(${JSON.stringify(MISSED)})`, 45_000);
  for (const started = Date.now(); Date.now() - started < 15_000; await sleep(500)) {
    db = await other.evaluate(DB_JS);
    if (db.kinds.includes("shell") && db.kinds.includes("thread")) break;
  }
  check("computer back: the second browser shows the chat and keeps it again", backAgain === true && db.kinds.includes("shell") && db.kinds.includes("thread"), db);
  await other.evaluate(pressJs("[data-testid=account-button]"));
  await other.waitFor("[data-testid=account-forget]", { timeout: 10_000 });
  await other.evaluate(pressJs("[data-testid=account-forget]"));
  await other.waitFor("[data-testid=forget-confirm]", { timeout: 10_000 });
  await other.evaluate(pressJs("[data-testid=forget-confirm]"));
  check("disconnect: the cache database is empty", await emptied(other), db);
  const keptDirectories = JSON.parse(await other.evaluate(`JSON.stringify(Object.keys(localStorage).filter((key) => key.startsWith("openbots:bot-directory:") || key === "openbots:kept:v1"))`)) as Array<string>;
  check("disconnect: no Bot directory and no record of the server is kept", keptDirectories.length === 0, keptDirectories);
  // While the server starts it answers 503 with no CORS header for about half a second, which
  // Chrome reports as a CORS error on the environment probe: expected after "computer back", and
  // a real CORS break would fail the checks above (the chat would never come back).
  const starting = /\/\.well-known\/t3\/environment' from origin .* blocked by CORS policy/;
  const pageErrors = page.consoleErrors.filter((text) => !/ERR_BLOCKED_BY_CLIENT|ERR_CONNECTION_REFUSED|Failed to load resource|WebSocket/i.test(text) && !starting.test(text));
  check("no page errors", pageErrors.length === 0, pageErrors.slice(0, 8));
  fs.writeFileSync(path.join(out, "observed.json"), JSON.stringify(observed, null, 2));
  say(`screenshots and observed.json in ${out}`);
} catch (error) {
  exitCode = 1;
  check("the run", false, String((error as Error)?.stack ?? error));
  if (current !== null) {
    await current.screenshot(path.join(out, "failure.png")).catch(() => undefined);
    say(`page at the failure: ${String(await current.evaluate("location.pathname + ' | ' + document.body.innerText.slice(0, 1500)").catch(() => "unreadable"))}`);
    say(`openbots.json served: ${runtimeJson}`);
    say(`console: ${JSON.stringify(current.consoleErrors.slice(0, 10))}`);
    say(`failed frames: ${JSON.stringify(failures.slice(-4))}`);
    say(`requests: ${JSON.stringify(requests.slice(-30))}`);
    say(`sent files frames: ${JSON.stringify(frames.filter((f) => /files|readFile|filesystem/.test(f.payload)).slice(0, 4).map((f) => f.payload.slice(0, 300)))}`);
  }
} finally {
  chrome?.close();
  otherChrome?.close();
  lostChrome?.close();
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  if (server.listening) {
    server.closeAllConnections();
    server.close();
  }
  if (!values.keep) removeState(scratch);
  else say(`kept the scratch state in ${scratch}`);
}
const failed = checks.filter((entry) => !entry.ok).length;
say(JSON.stringify({ checks: checks.length, failed }));
process.exit(failed > 0 || exitCode !== 0 ? 1 : 0);

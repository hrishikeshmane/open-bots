#!/usr/bin/env node
// The browser's cache of the app's state (t3-adapter cacheDatabase.ts) after a page left while it
// was still opening the cache, end to end on a PRIVATE throwaway server (this checkout's launcher, a
// scratch state dir, its own ports) in Chrome against the web app the launcher serves from this
// checkout's build (`node scripts/ws.mjs build @open-bots/bot-web` first).
//
// A page kept in the back/forward cache while its first open of the cache database is still
// upgrading it (a new browser profile, or a new layout) holds that upgrade for as long as it stays
// there: Chrome does not evict it, and every later open of the database, in any page, waits behind
// it, so each page asked the server only once its read of the cache gave up. Each run starts a new
// Chrome profile, opens the pairing link and leaves the first page (a real navigation) while its
// cache upgrade is under way, then opens two more pages; every open of the cache is timed from an
// init script.
//   - B-00 the first page was kept in the back/forward cache inside its upgrade, every run;
//   - B-01 each later page's open answers within 1 s;
//   - B-03 the page kept in the back/forward cache is shown again (Back) with its cache readable;
//   - B-04 the same when the first page left before the browser had even begun its open (it waited
//     behind another tab's upgrade, which then gave up): nothing in the page can abort that one.
// The first page's upgrade is held open for --hold-ms (a slow disk: its own reads, each asked when
// the one before answered), so the page leaves inside it every run; --hold-ms 0 leaves it to chance
// (B-00 then only asks that the page was kept).
// It needs a Chrome that keeps pages in the back/forward cache, a full Chrome (the headless shell
// never does): $OPEN_BOTS_CHROME, else the newest of Playwright's full Chromium builds that starts
// here, else an installed Google Chrome or Chromium. With none, the run exits 2 (skip).
//
//   node scripts/qa/cache-bfcache-e2e.ts [--web-port 5673 --t3-port 5671 --control-port 5672] [--runs 6] [--hold-ms 2000] [--out DIR] [--keep]
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { launchChrome } from "./cdp.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5673" },
    "t3-port": { type: "string", default: "5671" },
    "control-port": { type: "string", default: "5672" },
    runs: { type: "string", default: "6" },
    "hold-ms": { type: "string", default: "2000" },
    out: { type: "string", default: path.join(os.tmpdir(), "cache-bfcache-shots") },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

/** A full Chrome that starts on this host (the back/forward cache needs one), or null. */
function fullChrome(): string | null {
  const roots = [process.env.PLAYWRIGHT_BROWSERS_PATH, path.join(os.homedir(), ".cache", "ms-playwright"), path.join(os.homedir(), "Library", "Caches", "ms-playwright")].filter((root): root is string => typeof root === "string" && root !== "" && root !== "0" && fs.existsSync(root));
  const builds = roots.flatMap((root) =>
    fs
      .readdirSync(root)
      .filter((dir) => /^chromium-\d+$/.test(dir))
      .sort((a, b) => Number(b.slice(9)) - Number(a.slice(9)))
      .flatMap((dir) => [path.join(root, dir, "chrome-linux64", "chrome"), path.join(root, dir, "chrome-linux", "chrome"), path.join(root, dir, "chrome-mac-arm64", "Chromium.app", "Contents", "MacOS", "Chromium"), path.join(root, dir, "chrome-mac", "Chromium.app", "Contents", "MacOS", "Chromium")]),
  );
  const installed = ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"];
  for (const candidate of [process.env.OPEN_BOTS_CHROME, ...builds, ...installed]) {
    if (!candidate || !fs.existsSync(candidate)) continue;
    try {
      execFileSync(candidate, ["--version"], { stdio: "ignore", timeout: 15_000 });
      return candidate;
    } catch {
      // does not start here (a library this host lacks)
    }
  }
  return null;
}
const chromePath = fullChrome();
if (chromePath === null) {
  process.stdout.write("SKIP no full Chrome starts here (the headless shell keeps no page in the back/forward cache): set OPEN_BOTS_CHROME\n");
  process.exit(2);
}
process.env.OPEN_BOTS_CHROME = chromePath;

const runs = Math.max(1, Number(values.runs));
const holdMs = Math.max(0, Number(values["hold-ms"]));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "cache-bfcache-e2e-state-"));
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]! };
const ports = ["--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!];
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const ANSWER_MS = 1_000;

// Every open of the cache database and every page's lifecycle, in this tab's sessionStorage (it
// outlives a navigation and the back/forward cache), each with the page's own number.
const TRACE = `(() => {
  const KEY = "__cacheTrace";
  const read = () => { try { return JSON.parse(sessionStorage.getItem(KEY) || "[]"); } catch { return []; } };
  const page = (Number(sessionStorage.getItem(KEY + ":pages") || "0") + 1);
  try { sessionStorage.setItem(KEY + ":pages", String(page)); } catch {}
  const note = (event, extra) => { try { const trace = read(); trace.push({ page, path: location.pathname, event, at: Date.now(), ...extra }); sessionStorage.setItem(KEY, JSON.stringify(trace)); } catch {} };
  window.__cacheNote = note;
  note("load");
  addEventListener("pagehide", (event) => note("pagehide", { persisted: event.persisted }));
  addEventListener("pageshow", (event) => { if (event.persisted) note("pageshow", { persisted: true }); });
  document.addEventListener("freeze", () => note("freeze"));
  document.addEventListener("resume", () => note("resume"));
  const open = IDBFactory.prototype.open;
  let next = 0;
  IDBFactory.prototype.open = function (name, version) {
    const request = open.call(this, name, version);
    if (name !== "openbots:orchestration-cache") return request;
    const id = page + "." + ++next;
    note("open", { id });
    for (const kind of ["upgradeneeded", "success", "error", "blocked"]) request.addEventListener(kind, () => note("open-" + kind, { id }));
    return request;
  };
})()`;

// The first page's upgrade, held: after the app's own upgrade handler, a read of its meta store is
// asked each time the one before answers, until --hold-ms is up (the transaction stays open the
// while, as on a slow disk), then the upgrade ends as it would.
const HOLD = (ms: number) => `(() => {
  if (Number(sessionStorage.getItem("__cacheTrace:pages") || "0") > 1 || ${ms} === 0) return;
  const open = IDBFactory.prototype.open;
  IDBFactory.prototype.open = function (name, version) {
    const request = open.call(this, name, version);
    if (name !== "openbots:orchestration-cache") return request;
    let handler = null;
    Object.defineProperty(request, "onupgradeneeded", { configurable: true, get: () => handler, set: (fn) => { handler = fn; } });
    request.addEventListener("upgradeneeded", (event) => {
      handler?.call(request, event);
      window.__upgrading = true;
      const until = Date.now() + ${ms};
      const store = request.transaction.objectStore("meta");
      const again = () => { if (Date.now() < until) store.get("hold").onsuccess = again; };
      again();
    });
    return request;
  };
})()`;

type Entry = { readonly page: number; readonly path: string; readonly event: string; readonly at: number; readonly id?: string; readonly persisted?: boolean };

/** Each cache open of the trace: asked when, answered how (success, error, blocked) after how long, or never. */
function opens(trace: ReadonlyArray<Entry>) {
  return trace
    .filter((entry) => entry.event === "open")
    .map((asked) => {
      const answer = trace.find((entry) => entry.id === asked.id && /^open-(success|error|blocked)$/.test(entry.event));
      return { id: asked.id!, page: asked.page, path: asked.path, answer: answer?.event.slice(5) ?? null, ms: answer ? answer.at - asked.at : null, upgraded: trace.some((entry) => entry.id === asked.id && entry.event === "open-upgradeneeded") };
    });
}

let exitCode = 0;
try {
  openbots("start", ...ports);
  // A pairing link works once: each new browser profile gets its own.
  const pairLink = () => {
    const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
    if (!link) throw new Error("no pairing link");
    return link;
  };
  const web = `http://127.0.0.1:${values["web-port"]}`;
  const out = path.resolve(values.out!);
  fs.mkdirSync(out, { recursive: true });

  // B-01: a real navigation from the first page (kept in the back/forward cache) to two more.
  const later: Array<{ run: number; path: string; answer: string | null; ms: number | null }> = [];
  let kept = 0;
  let firstUpgradeLeft = 0;
  let shownAgain: { ok: boolean; detail: unknown } | null = null;
  for (let run = 1; run <= runs; run += 1) {
    const chrome = await launchChrome();
    try {
      const page = await chrome.newPage();
      await page.send("Page.addScriptToEvaluateOnNewDocument", { source: TRACE });
      await page.send("Page.addScriptToEvaluateOnNewDocument", { source: HOLD(holdMs) });
      await page.goto(pairLink());
      await page.waitFor("[data-testid=app-shell]");
      if (holdMs > 0) await page.waitFor(() => (window as unknown as { __upgrading?: boolean }).__upgrading === true);
      // Leave at once, as a person who follows the link and goes straight to Settings would.
      await page.evaluate(`location.assign(${JSON.stringify(`${web}/settings`)}), 'noop'`).catch(() => "noop");
      await page.waitFor(() => location.pathname === "/settings" && document.readyState === "complete");
      await page.waitFor("[data-testid=app-shell]");
      await sleep(2_000);
      await page.evaluate(`location.assign(${JSON.stringify(`${web}/`)}), 'noop'`).catch(() => "noop");
      await page.waitFor(() => location.pathname === "/" && document.readyState === "complete");
      await page.waitFor("[data-testid=app-shell]");
      await sleep(2_000);
      const trace = JSON.parse((await page.evaluate("sessionStorage.getItem('__cacheTrace') || '[]'")) as string) as Array<Entry>;
      const hidden = trace.filter((entry) => entry.event === "pagehide");
      if (hidden.some((entry) => entry.persisted === true)) kept += 1;
      const all = opens(trace);
      const first = all.find((open) => open.page === 1);
      if (first?.upgraded && trace.some((entry) => entry.page === 1 && entry.event === "pagehide" && entry.persisted === true && entry.at < (trace.find((answer) => answer.id === first.id && answer.event === "open-success")?.at ?? Infinity))) firstUpgradeLeft += 1;
      for (const open of all.filter((entry) => entry.page > 1)) later.push({ run, path: open.path, answer: open.answer, ms: open.ms });
      say(`B-01 run ${run}: ${JSON.stringify({ kept: hidden.map((entry) => entry.persisted), opens: all.map((open) => `${open.page}${open.path} ${open.upgraded ? "upgrade " : ""}${open.answer ?? "NO ANSWER"}${open.ms === null ? "" : ` ${open.ms} ms`}`) })}`);
      // B-03, once: Back to the page kept in the back/forward cache, whose cache must work again.
      if (shownAgain === null && hidden.some((entry) => entry.persisted === true)) {
        await page.send("Page.navigateToHistoryEntry", { entryId: ((await page.send("Page.getNavigationHistory")) as { currentIndex: number; entries: Array<{ id: number }> }).entries.at(-2)!.id });
        await page.waitFor(() => location.pathname === "/settings");
        await sleep(1_500);
        const after = JSON.parse((await page.evaluate("sessionStorage.getItem('__cacheTrace') || '[]'")) as string) as Array<Entry>;
        const restored = after.slice(trace.length);
        const read = (await page.evaluate(
          `new Promise((resolve) => { const request = indexedDB.open("openbots:orchestration-cache"); request.onsuccess = () => { const db = request.result; try { const tx = db.transaction(["payload", "meta"], "readonly"); const keys = tx.objectStore("payload").getAllKeys(); tx.oncomplete = () => { db.close(); resolve({ ok: true, keys: keys.result.length }); }; tx.onabort = () => resolve({ ok: false, error: String(tx.error) }); } catch (error) { resolve({ ok: false, error: String(error) }); } }; request.onerror = () => resolve({ ok: false, error: String(request.error) }); setTimeout(() => resolve({ ok: false, error: "no answer in 3 s" }), 3000); })`,
        )) as { ok: boolean; keys?: number; error?: string };
        const restoredOpens = opens(after).filter((open) => restored.some((entry) => entry.id === open.id));
        shownAgain = { ok: restored.some((entry) => entry.event === "pageshow" && entry.persisted === true) && read.ok && (read.keys ?? 0) > 0 && restoredOpens.every((open) => open.answer === "success" && (open.ms ?? Infinity) <= ANSWER_MS), detail: { restored: restored.map((entry) => entry.event), read, restoredOpens } };
        await page.screenshot(path.join(out, "01-settings-shown-again-1440-light.png"));
      }
    } finally {
      await chrome.close();
    }
  }
  // B-04: the first page leaves before the browser even began its open (queued behind another tab's
  // upgrade, which then gives up), so it is kept frozen with the open outstanding and no upgrade to
  // abort; the browser then begins that page's upgrade and waits for the frozen page.
  const queued: Array<{ run: number; first: string; answer: string | null; ms: number | null }> = [];
  for (let run = 1; run <= runs; run += 1) {
    const chrome = await launchChrome();
    try {
      // The other tab: a page of the same origin that is not the app (no open of its own).
      const other = await chrome.newPage();
      await other.goto(`${web}/openbots-build.json`);
      await other.evaluate(
        `new Promise((resolve) => { const request = indexedDB.open("openbots:orchestration-cache", 1); request.onupgradeneeded = () => { const store = request.result.createObjectStore("hold"); const tx = request.transaction; window.__abortHold = () => { window.__held = false; tx.abort(); }; window.__held = true; const again = () => { if (window.__held) store.get("k").onsuccess = again; }; again(); resolve("noop"); }; request.onerror = () => undefined; })`,
      );
      const page = await chrome.newPage();
      await page.send("Page.addScriptToEvaluateOnNewDocument", { source: TRACE });
      await page.goto(pairLink());
      await page.waitFor("[data-testid=app-shell]");
      await page.waitFor(() => JSON.parse(sessionStorage.getItem("__cacheTrace") || "[]").some((entry: { event: string }) => entry.event === "open"));
      await page.evaluate(`location.assign(${JSON.stringify(`${web}/settings`)}), 'noop'`).catch(() => "noop");
      await page.waitFor(() => location.pathname === "/settings");
      // The other tab gives up its upgrade: the browser begins the first page's, which is frozen.
      await other.evaluate("window.__abortHold(), 'noop'");
      await page.waitFor("[data-testid=app-shell]");
      await sleep(2_500);
      const trace = JSON.parse((await page.evaluate("sessionStorage.getItem('__cacheTrace') || '[]'")) as string) as Array<Entry>;
      const all = opens(trace);
      const first = all.find((open) => open.page === 1);
      const second = all.find((open) => open.page === 2);
      const kept = trace.some((entry) => entry.page === 1 && entry.event === "pagehide" && entry.persisted === true);
      queued.push({ run, first: first === undefined ? "none" : `${kept ? "" : "not kept, "}${first.upgraded ? "upgrade " : ""}${first.answer ?? "outstanding"}`, answer: second?.answer ?? null, ms: second?.ms ?? null });
      say(`B-04 run ${run}: ${JSON.stringify(queued.at(-1))}`);
    } finally {
      await chrome.close();
    }
  }
  const queuedSlow = queued.filter((open) => open.answer !== "success" || (open.ms ?? Infinity) > ANSWER_MS);
  check("B-04 the first page was kept in the back/forward cache with its open outstanding and its upgrade not begun (the case this checks)", queued.every((open) => open.first === "outstanding"), queued);
  check(`B-04 …and the next page's open answers within ${ANSWER_MS / 1000} s`, queuedSlow.length === 0, queuedSlow.slice(0, 6));
  const slow = later.filter((open) => open.answer !== "success" || (open.ms ?? Infinity) > ANSWER_MS);
  const times = later.map((open) => open.ms ?? Infinity).sort((a, b) => a - b);
  say(`B-01 timing: ${JSON.stringify({ runs, kept, firstUpgradeLeft, opens: later.length, slow: slow.length, p50: times[Math.floor(times.length / 2)] ?? null, max: times.at(-1) ?? null })}`);
  check("B-00 the first page was kept in the back/forward cache while its cache upgrade was under way (the case this checks)", kept === runs && (holdMs === 0 || firstUpgradeLeft === runs), { runs, kept, firstUpgradeLeft });
  check(`B-01 after the first page was kept in the back/forward cache while opening the cache, every later page's open answers within ${ANSWER_MS / 1000} s`, later.length > 0 && slow.length === 0, slow.slice(0, 6));
  check("B-03 the page kept in the back/forward cache comes back (Back) with its cache readable and its opens answered", shownAgain?.ok === true, shownAgain?.detail);
} catch (error) {
  exitCode = 1;
  check("the run", false, String((error as Error)?.stack ?? error));
} finally {
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  if (!values.keep) removeState(scratch);
}
const failed = checks.filter((entry) => !entry.ok).length;
say(JSON.stringify({ checks: checks.length, failed }));
process.exit(failed > 0 || exitCode !== 0 ? 1 : 0);

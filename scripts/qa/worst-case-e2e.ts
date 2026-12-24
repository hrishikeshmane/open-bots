#!/usr/bin/env node
// Worst-case data on every bot-web surface (break-ui), screenshotted and measured, so a fix can be
// checked against the same data again. Two parts:
//
//   dev   `/dev/worst-case` (bot-web dev builds) under every dataset (Demo, Worst case, Empty, One,
//         Huge) at 1920/1440/1100/390 px, dark, 200 % zoom, prefers-contrast: more and classic
//         (Windows-style) scrollbars: one PNG per surface and an audit per page (horizontal
//         scroll, text escaping its surface, text cut with no ellipsis, truncation with no way to
//         read it, RTL text laid out left to right) plus how long each dataset takes to render.
//         Then once at 1440 and 390 with the setup row over the roster, as while Bots can't run: the
//         run fails (exit 1) when the row doesn't show or the page is then wider than its window.
//   real  the running app with two throwaway Bots: `breakui-<60-char name>` (its chat gets every
//         worst-case message through the fake agent's echo, its out/ 1,000 files) and `breakui-j`
//         (renamed through "J", emoji, Arabic and CJK names in its bot.json): sidebar, header pill,
//         chat, palette, Files and Settings at the same widths.
//
// The Bots are listed in --manifest (reused by the next run); --cleanup deletes them at the end.
// Each browser revokes its own pairing session when it closes (`openbots sessions --revoke`).
//
//   node scripts/qa/worst-case-e2e.ts --web-port 5271 --out DIR [--port P --control-port C] [--only dev,setup-row,real]
//     [--envs 1440-light,390-light] [--manifest FILE] [--cleanup]
//     (--only none --cleanup --manifest FILE: delete the Bots only)
//   DIR/report.json   per page: the audit and timings; DIR/<part>-<env>-<dataset>-<surface>.png
//
// What it needs, checked before anything else (it exits 2 and says what to run when one is missing):
//   - this checkout's dev stack, already up, for the state dir in $OPEN_BOTS_DEV_DIR (the dev root when
//     unset) on --port and --control-port ($OPEN_BOTS_SERVER_PORT and $OPEN_BOTS_CONTROL_PORT, else
//     4773 and 4779, the ports `npm run dev` uses):
//       OPEN_BOTS_SERVER_PORT=P OPEN_BOTS_CONTROL_PORT=C npm run openbots -- start
//     (stop it after with `npm run openbots -- stop`). It needs no Bot of its own: the two it makes
//     are its only ones.
//   - a bot-web DEV server on --web-port (`/dev/worst-case` exists only in dev builds) whose
//     /openbots.json names that stack's server, or `pair` refuses the link (NOT_THIS_INSTALL). With
//     --web-port free it starts one itself (log in DIR/vite-dev.log) and stops it at the end; that is
//     `OPEN_BOTS_WEB_PORT=W OPEN_BOTS_DEFAULT_SERVER_URL=http://127.0.0.1:P OPEN_BOTS_VITE_WATCH=0
//     npm run dev:web`. Give it a port the stack does not serve its own web app on.
import "../lib/privateHome.mjs";

import { execFileSync, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { BOT_COLORS, botStateJson, draftFromTemplate, newBotState, planNewBot } from "../../packages/bot-kit/src/bots/index.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { launchChrome } from "./cdp.mjs";
import { devRoot } from "../lib/ownHome.mjs";
import { signalGroup } from "../lib/ownProcesses.mjs";

// The stack that is already up: the dev root's, unless one is named.
process.env.OPEN_BOTS_DEV_DIR ||= devRoot();

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const openbots = path.join(repo, "apps/openbots/bin/openbots.mjs");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string" },
    out: { type: "string" },
    only: { type: "string", default: "dev,setup-row,real" },
    envs: { type: "string" },
    manifest: { type: "string" },
    cleanup: { type: "boolean", default: false },
    port: { type: "string", default: process.env.OPEN_BOTS_SERVER_PORT ?? "4773" },
    "control-port": { type: "string", default: process.env.OPEN_BOTS_CONTROL_PORT ?? "4779" },
  },
});
if (!values["web-port"] || !values.out) throw new Error("--web-port and --out are required");
for (const port of [values["web-port"], values.port, values["control-port"]]) {
  if (["3773", "3774"].includes(port!)) throw new Error("ports 3773/3774 belong to the user's live T3");
}
const web = `http://127.0.0.1:${values["web-port"]}`;
const out = path.resolve(values.out);
fs.mkdirSync(out, { recursive: true });
const parts = new Set(values.only!.split(","));
const stateRoot = path.resolve(process.env.OPEN_BOTS_DEV_DIR ?? devRoot());
if (/[\\/]\.t3([\\/]|$)/.test(stateRoot)) throw new Error("never under ~/.t3");

// ---- what it needs, before anything else -------------------------------------------------------

const serverUrl = `http://127.0.0.1:${values.port}`;
/** Says what is missing and what to run, and exits 2 (e2e-all's "something this needs is missing"). */
function missing(text: string): never {
  process.stderr.write(`worst-case-e2e: ${text}\n`);
  process.exit(2);
}
const getJson = (url: string) => fetch(url, { signal: AbortSignal.timeout(5_000) }).then((response) => (response.ok ? (response.json() as Promise<Record<string, unknown>>) : null), () => null);
const descriptor = await getJson(`${serverUrl}/.well-known/t3/environment`);
const startStack = `OPEN_BOTS_SERVER_PORT=${values.port} OPEN_BOTS_CONTROL_PORT=${values["control-port"]} npm run openbots -- start`;
if (typeof descriptor?.environmentId !== "string") missing(`no OpenBots server answers on ${serverUrl}. Start this checkout's dev stack first (state ${stateRoot}): ${startStack}`);
if (!fs.existsSync(path.join(stateRoot, "control", "token"))) missing(`${stateRoot} has no launcher token: is the stack on ${serverUrl} this state dir's? Set OPEN_BOTS_DEV_DIR to its state dir, or start it: ${startStack}`);

/** The dev Vite this run started, stopped (by its own process group) when the run ends. */
let vite: ReturnType<typeof spawn> | null = null;
const stopVite = () => {
  if (vite === null) return;
  signalGroup(vite);
  vite = null;
};
const serveDev = `OPEN_BOTS_WEB_PORT=${values["web-port"]} OPEN_BOTS_DEFAULT_SERVER_URL=${serverUrl} OPEN_BOTS_VITE_WATCH=0 npm run dev:web`;
if (parts.has("dev") || parts.has("setup-row") || parts.has("real")) {
  let identity = await getJson(`${web}/openbots.json`);
  const held = identity !== null || (await fetch(web, { signal: AbortSignal.timeout(5_000) }).then(() => true, () => false));
  if (!held) {
    const log = fs.openSync(path.join(out, "vite-dev.log"), "w");
    // No file watcher: it serves the sources once, and a host short of inotify instances would fail it.
    vite = spawn(process.execPath, [path.join(repo, "scripts/ws.mjs"), "dev", "@open-bots/bot-web", "--", "--bypass-lock"], {
      cwd: repo,
      env: { ...process.env, OPEN_BOTS_WEB_PORT: values["web-port"], OPEN_BOTS_DEFAULT_SERVER_URL: serverUrl, OPEN_BOTS_VITE_WATCH: "0" },
      detached: true,
      stdio: ["ignore", log, log],
    });
    process.on("exit", stopVite);
    // An interrupted run stops it too: a signal ends Node without its exit hooks.
    for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]] as const) process.once(signal, () => process.exit(code));
    for (const started = Date.now(); identity === null; await new Promise((resolve) => setTimeout(resolve, 500))) {
      if (Date.now() - started > 180_000) {
        stopVite();
        missing(`the dev server it started on ${web} did not answer in 3 minutes (${path.join(out, "vite-dev.log")})`);
      }
      identity = await getJson(`${web}/openbots.json`);
    }
    process.stdout.write(`[setup] started a bot-web dev server on ${web} for ${serverUrl}\n`);
  }
  if (identity?.defaultServerUrl !== serverUrl) {
    missing(`the web app on ${web} names ${typeof identity?.defaultServerUrl === "string" ? identity.defaultServerUrl : "no server"}, not ${serverUrl}, so \`pair\` would refuse its link (NOT_THIS_INSTALL). Stop it and leave port ${values["web-port"]} free (this script then starts the right one), or start it as: ${serveDev}`);
  }
  // `vp preview` (the production build) answers with its build's service worker setting; `/dev/worst-case` is dev only.
  if ((parts.has("dev") || parts.has("setup-row")) && "serviceWorker" in identity) missing(`the web app on ${web} is a production build (\`preview\`), which has no /dev/worst-case. Leave port ${values["web-port"]} free, or start a dev server: ${serveDev}`);
}

interface Env {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly phone?: boolean;
  readonly dark?: boolean;
  /** Device pixels per CSS pixel: 2 on a 720px viewport is a 1440px window at 200 % zoom. */
  readonly scale?: number;
  readonly contrast?: boolean;
  /** Classic scrollbars that take layout room (Windows, Linux), not macOS's overlay ones. */
  readonly scrollbars?: boolean;
}
const ENVS: ReadonlyArray<Env> = [
  { id: "1440-light", width: 1440, height: 900 },
  { id: "1440-dark", width: 1440, height: 900, dark: true },
  { id: "1920-light", width: 1920, height: 1080 },
  { id: "1100-light", width: 1100, height: 800 },
  { id: "zoom200-light", width: 720, height: 450, scale: 2 },
  { id: "contrast-light", width: 1440, height: 900, contrast: true },
  { id: "contrast-dark", width: 1440, height: 900, contrast: true, dark: true },
  { id: "scrollbars-light", width: 1440, height: 900, scrollbars: true },
  { id: "390-light", width: 390, height: 844, phone: true },
  { id: "390-dark", width: 390, height: 844, phone: true, dark: true },
];
const envs = values.envs ? ENVS.filter((env) => values.envs!.split(",").includes(env.id)) : ENVS;
const MODES = ["demo", "worst", "empty", "one", "huge"] as const;
/** Every dataset at these; the rest see the worst case only. */
const ALL_MODES_AT = new Set(["1440-light", "390-light"]);

const report: { pages: Array<Record<string, unknown>>; bots: unknown; sessions: Array<string> } = { pages: [], bots: null, sessions: [] };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// ---- the page-side audit ---------------------------------------------------------------------

/** Runs in the page: what broke, measured, inside `root` (each `[data-surface]` or the whole app). */
const AUDIT = String.raw`(() => {
  const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
  const STRONG = /[A-Za-z\u00C0-\u024F\u0370-\u04FF\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF\u3040-\u30FF\u4E00-\u9FFF]/;
  const describe = (el) => {
    const testid = el.closest("[data-testid]")?.getAttribute("data-testid") ?? "";
    const text = (el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
    return testid + " <" + el.tagName.toLowerCase() + "> " + JSON.stringify(text);
  };
  const ownText = (el) => [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim() !== "");
  const clips = (el) => { const s = getComputedStyle(el); return s.overflowX !== "visible" || s.contain.includes("paint"); };
  const scroller = document.querySelector("[data-testid=worst-case]") ?? document.scrollingElement;
  const result = {
    viewport: innerWidth,
    pageOverflowX: Math.max(document.scrollingElement.scrollWidth, scroller.scrollWidth) - document.documentElement.clientWidth,
    escapes: [], textEscapes: [], cutNoEllipsis: [], truncatedNoTitle: 0, truncatedSamples: [], rtlAsLtr: [], scrollbarLane: 0,
  };
  const probe = document.createElement("div");
  probe.style.cssText = "position:absolute;top:-999px;width:100px;height:100px;overflow:scroll;scrollbar-width:thin";
  document.body.append(probe);
  result.scrollbarLane = probe.offsetWidth - probe.clientWidth;
  probe.remove();
  const surfaces = [...document.querySelectorAll("[data-surface]")];
  const roots = surfaces.length > 0 ? surfaces : [document.body];
  for (const root of roots) {
    const box = root === document.body ? { left: 0, right: document.documentElement.clientWidth } : root.getBoundingClientRect();
    for (const el of root.querySelectorAll("*")) {
      const r = el.getBoundingClientRect();
      // Nothing drawn, or screen-reader-only text (sr-only is a 1px clipped box).
      if (r.width <= 2 || r.height <= 2) continue;
      if (r.right > box.right + 1 || r.left < box.left - 1) {
        let clipped = false;
        for (let up = el.parentElement; up && up !== root; up = up.parentElement) if (clips(up)) { const u = up.getBoundingClientRect(); if (u.right <= box.right + 1 && u.left >= box.left - 1) { clipped = true; break; } }
        const fixed = getComputedStyle(el).position === "fixed";
        if (!clipped && !fixed && result.escapes.length < 25 && ownText(el)) result.escapes.push(describe(el) + " " + Math.round(r.left) + ".." + Math.round(r.right) + " in " + Math.round(box.left) + ".." + Math.round(box.right));
      }
      if (!ownText(el)) continue;
      const s = getComputedStyle(el);
      const over = el.scrollWidth > el.clientWidth + 1;
      // Text wider than its own box, drawn outside it (an unbreakable URL in a block with no overflow-wrap).
      if (over && s.overflowX === "visible" && s.display !== "inline" && result.textEscapes.length < 25) {
        let scrolled = false;
        for (let up = el.parentElement; up && up !== root; up = up.parentElement) if (getComputedStyle(up).overflowX !== "visible") { scrolled = true; break; }
        if (!scrolled) result.textEscapes.push(describe(el) + " " + el.scrollWidth + ">" + el.clientWidth);
      }
      if (over && s.overflowX !== "visible" && s.textOverflow !== "ellipsis" && s.whiteSpace === "nowrap" && result.cutNoEllipsis.length < 25) result.cutNoEllipsis.push(describe(el));
      if (over && s.textOverflow === "ellipsis") {
        // A tooltip, not an aria-label: a mouse user has to be able to read the rest.
        const named = el.closest("[title]");
        if (!named) { result.truncatedNoTitle += 1; if (result.truncatedSamples.length < 12) result.truncatedSamples.push(describe(el)); }
      }
      const first = (el.textContent ?? "").match(STRONG)?.[0];
      if (first && RTL.test(first) && el.matches(":dir(ltr)") && result.rtlAsLtr.length < 25) result.rtlAsLtr.push(describe(el));
    }
  }
  return result;
})()`;

// ---- the browser -----------------------------------------------------------------------------

function pairLink(): string {
  const origins = (() => {
    try {
      return (JSON.parse(fs.readFileSync(path.join(stateRoot, "control", "origins.json"), "utf8")).origins ?? []) as ReadonlyArray<string>;
    } catch {
      return [];
    }
  })();
  const flags = origins.includes(web) ? ["--no-origins"] : [];
  const output = execFileSync(process.execPath, [openbots, "--dev", "pair", "--web-port", values["web-port"]!, "--json", ...flags], { encoding: "utf8" });
  return (JSON.parse(output.trim().split("\n").at(-1)!) as { link: string }).link;
}

async function browser(phone: boolean, scrollbars: boolean) {
  const chrome = await launchChrome({ args: phone ? [] : ["--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4"], timeoutMs: 30_000, hideScrollbars: !scrollbars });
  const page = await chrome.newPage({ width: phone ? 390 : 1440, height: phone ? 844 : 900, mobile: phone });
  await page.goto(pairLink());
  await page.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
  await page.goto(`${web}/dev/worst-case`);
  await page.waitFor("[data-testid=worst-session]", { timeout: 30_000 }).catch(() => undefined);
  const session = await page.evaluate(`document.querySelector("[data-testid=worst-session]")?.dataset.sessionId ?? null`);
  if (session) report.sessions.push(session);
  return { chrome, page, session: session as string | null };
}

async function useEnv(page: any, env: Env) {
  await page.send("Emulation.setDeviceMetricsOverride", { width: env.width, height: env.height, deviceScaleFactor: env.scale ?? (env.phone ? 3 : 1), mobile: env.phone === true });
  await page.send("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-color-scheme", value: env.dark ? "dark" : "light" },
      { name: "prefers-contrast", value: env.contrast ? "more" : "no-preference" },
    ],
  });
}

/** A PNG of `selector`'s box as it is on screen now (the part inside the viewport). */
async function shoot(page: any, selector: string, file: string, scrollIntoView = true) {
  const rect = await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; ${scrollIntoView ? 'el.scrollIntoView({ block: "start" });' : ""} const r = el.getBoundingClientRect(); return { x: Math.max(0, r.left), y: Math.max(0, r.top), width: Math.min(r.width, innerWidth - Math.max(0, r.left)), height: Math.min(r.height, innerHeight - Math.max(0, r.top)) }; })()`);
  if (!rect || rect.width < 2 || rect.height < 2) return null;
  await sleep(120);
  const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { ...rect, scale: 1 } });
  fs.writeFileSync(path.join(out, file), Buffer.from(data, "base64"));
  return file;
}

async function settle(page: any) {
  await page.evaluate("new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 250))))");
}

// ---- part 1: the dev page --------------------------------------------------------------------

const SURFACES = ["sidebar", "header", "chat", "dock", "settings", "files"] as const;
/** Rows of the worst-case chat worth a picture each, by what they contain. */
const CHAT_SPOTS: ReadonlyArray<readonly [string, string]> = [
  ["year", "Last one of the year"],
  ["rtl", "مرحبًا"],
  ["url", "docs.example.com/workspaces"],
  ["wall", "So the vendor called back"],
  ["code", '"row_000"'],
  ["attachments", "Here are the receipts"],
];

async function devPart(page: any, env: Env) {
  await useEnv(page, env);
  for (const mode of ALL_MODES_AT.has(env.id) ? MODES : (["worst"] as const)) {
    const started = Date.now();
    await page.goto(`${web}/dev/worst-case?data=${mode}`);
    await page.waitFor("[data-testid=worst-case]", { timeout: 30_000 });
    await settle(page);
    // The dataset swap alone, timed in the page: React's render and the layout it causes.
    const swap = await page.evaluate(`new Promise((resolve) => {
      const long = []; const observer = new PerformanceObserver((list) => list.getEntries().forEach((entry) => long.push(Math.round(entry.duration))));
      observer.observe({ type: "longtask", buffered: false });
      const other = document.querySelector('[data-testid=worst-switch] [data-mode="${mode === "demo" ? "worst" : "demo"}"]');
      const back = document.querySelector('[data-testid=worst-switch] [data-mode="${mode}"]');
      other.click();
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const t0 = performance.now();
        back.click();
        requestAnimationFrame(() => requestAnimationFrame(() => { const ms = Math.round(performance.now() - t0); setTimeout(() => { observer.disconnect(); resolve({ ms, longTasks: long }); }, 300); }));
      }));
    })`);
    const audit = await page.evaluate(AUDIT);
    const shots: Array<string | null> = [];
    const prefix = `dev-${env.id}-${mode}`;
    for (const surface of SURFACES) shots.push(await shoot(page, `[data-surface=${surface}]`, `${prefix}-${surface}.png`));
    if (mode === "worst") {
      // The dock's other cards ("Also waiting … · Show"), each named by what it is: the 25-question form, an edit that waits for a command, one that didn't go through.
      const seen = new Set<string>();
      for (let step = 0; step < 8; step += 1) {
        const shown = await page.evaluate(`(() => { const show = document.querySelector("[data-surface=dock] [data-testid=dock-also-waiting-show]"); show?.click(); return !!show; })()`);
        if (!shown) break;
        await sleep(600);
        const card = (await page.evaluate(`(() => { const dock = document.querySelector("[data-surface=dock]"); const held = dock.querySelector("[data-testid=held-edit]"); return held ? "edit-" + held.getAttribute("data-held") : dock.querySelector("[data-decision=accept]") ? "command" : "question"; })()`)) as string;
        if (seen.has(card)) break;
        seen.add(card);
        if (card === "command") continue;
        shots.push(await shoot(page, "[data-surface=dock]", `${prefix}-dock-${card}.png`));
        report.pages.push({ part: "dev", env: env.id, mode, surface: `dock-${card}`, audit: await page.evaluate(AUDIT) });
      }
      for (const [spot, text] of CHAT_SPOTS) {
        const found = await page.evaluate(`(() => { const surface = document.querySelector("[data-surface=chat]"); const walker = document.createTreeWalker(surface, NodeFilter.SHOW_TEXT); for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.textContent.includes(${JSON.stringify(text)})) { node.parentElement.scrollIntoView({ block: "start" }); return true; } return false; })()`);
        if (found) shots.push(await shoot(page, "[data-surface=chat]", `${prefix}-chat-${spot}.png`, false));
      }
      await page.evaluate(`document.querySelector("[data-testid=worst-open-palette]").click()`);
      await sleep(400);
      // The empty palette lists only the first few Bots; a query lists every match.
      await page.send("Input.insertText", { text: "worst" });
      await sleep(500);
      shots.push(await shoot(page, "[data-slot=command-dialog-popup], [role=dialog]", `${prefix}-palette.png`, false));
      report.pages.push({ part: "dev", env: env.id, mode, surface: "palette", audit: await page.evaluate(AUDIT.replace('document.querySelectorAll("[data-surface]")', 'document.querySelectorAll("[role=dialog]")')) });
      await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    }
    report.pages.push({ part: "dev", env: env.id, mode, loadMs: Date.now() - started, swap, audit, shots: shots.filter(Boolean) });
    process.stdout.write(`[dev] ${env.id} ${mode}: swap ${(swap as { ms: number }).ms} ms, escapes ${audit.escapes.length}, text-escapes ${audit.textEscapes.length}, cut ${audit.cutNoEllipsis.length}, rtl-as-ltr ${audit.rtlAsLtr.length}, overflowX ${audit.pageOverflowX}\n`);
  }
}

/** The dev page wide and narrow with the setup row ("Finish setting up · Next: …") over the roster, as while Bots can't run. */
const SETUP_ROW_AT = new Set(["1440-light", "390-light"]);

/**
 * The same page while the launcher says the sandbox is missing: its answer is changed on the way to
 * the page (nothing in the stack is). The one part that fails the run: the row must show, and the
 * page must be no wider than its window.
 */
async function setupRowPart(page: any, env: Env) {
  await useEnv(page, env);
  let changed = 0;
  let refused: string | null = null;
  let over = false;
  const settleRequest = async (params: { requestId: string; request: { method: string; url: string }; responseStatusCode?: number; responseHeaders?: Array<{ name: string; value: string }> }) => {
    const { requestId } = params;
    try {
      if (over || params.request.method !== "GET" || params.responseStatusCode !== 200) return await page.send("Fetch.continueRequest", { requestId });
      const headers = (params.responseHeaders ?? []).filter(({ name }) => !/^(?:content-length|content-encoding|etag)$/i.test(name));
      // The launcher's stream carries the same answer and never ends, so it can't be changed here. As
      // from a launcher that has none (404), the app then reads each answer with its own GET.
      if (new URL(params.request.url).pathname === "/v1/stream") return await page.send("Fetch.fulfillRequest", { requestId, responseCode: 404, responseHeaders: headers, body: "" });
      const { body, base64Encoded } = await page.send("Fetch.getResponseBody", { requestId });
      const info = JSON.parse(Buffer.from(body, base64Encoded ? "base64" : "utf8").toString("utf8"));
      const altered = { ...info, sandbox: { ...info.sandbox, available: false, required: true, missing: ["bwrap (not found)", "socat (not found)"], fix: null } };
      await page.send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: headers, body: Buffer.from(JSON.stringify(altered)).toString("base64") });
      changed += 1;
    } catch (error) {
      // The page may have gone away with its request; kept for a run that changed none.
      refused = (error as Error).message;
    }
  };
  page.on((message: { method?: string; params?: any }) => {
    if (message.method === "Fetch.requestPaused" && message.params) void settleRequest(message.params);
  });
  await page.send("Fetch.enable", { patterns: ["*/v1/bots-provider*", "*/v1/stream*"].map((urlPattern) => ({ urlPattern, requestStage: "Response" })) });
  try {
    await page.goto(`${web}/dev/worst-case?data=worst`);
    const shown = await page.waitFor("[data-surface=sidebar] [data-testid=roster-readiness]", { timeout: 30_000 }).then(() => true, () => false);
    await settle(page);
    const audit = await page.evaluate(AUDIT);
    const row = await page.evaluate(`document.querySelector("[data-surface=sidebar] [data-testid=roster-readiness]")?.textContent ?? null`);
    const shot = await shoot(page, "[data-surface=sidebar]", `dev-${env.id}-setup-row-sidebar.png`);
    const ok = shown && changed > 0 && audit.pageOverflowX <= 0;
    if (!ok) process.exitCode = 1;
    report.pages.push({ part: "dev", env: env.id, mode: "worst", surface: "setup-row", ok, row, shown, changed, refused, audit, shots: [shot] });
    process.stdout.write(`${ok ? "PASS" : "FAIL"}  [dev] ${env.id}: with the setup row shown (${JSON.stringify(row)}) the page is no wider than its window (${audit.pageOverflowX} px over ${audit.viewport}; row in view ${shown}; answers changed ${changed}${refused === null ? "" : `, last refusal: ${refused}`})\n`);
  } finally {
    over = true;
    await page.send("Fetch.disable");
  }
}

// ---- part 2: the real app with two throwaway Bots --------------------------------------------

interface Manifest {
  readonly bots: ReadonlyArray<{ readonly slug: string; readonly projectId: string; readonly threadId: string; readonly workspaceRoot: string }>;
}
const t3Options = () => ({ url: `http://127.0.0.1:${values.port}`, token: (JSON.parse(execFileSync(process.execPath, [openbots, "--dev", "token", "--json"], { encoding: "utf8" })) as { token: string }).token });
const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(stateRoot, "control", "token"), "utf8").trim() });

/** 60 characters, no spaces, `breakui-` first so it is plainly a test Bot. */
const LONG_BOT = "breakui-QuarterlyInvestorRelationsBoardPrepAndFollowUpsAgent";
const B_NAMES: ReadonlyArray<readonly [string, string]> = [["one-letter", "J"], ["emoji", "🧾💸📈"], ["arabic", "مساعد الضرائب العائلية"], ["cjk", "王秀英的日程助理"]];
const SENTENCE = "So the vendor called back and said the renewal price only holds if we sign before the end of the quarter, which means legal has to finish the redlines by Thursday.";
const WALL = Array.from({ length: 70 }, () => SENTENCE).join(" ").split(" ").slice(0, 2_000).join(" ");
const LONG_URL = (() => {
  const base = "https://docs.example.com/workspaces/northwind-industries-holdings/projects/q3-launch/board-deck/revisions/9f8e7d6c-5b4a-4c3d-8e2f-1a0b9c8d7e6f?tab=comments&filter=unresolved&assignee=bartholomew.fitzgerald%40northwind-industries-holdings.example.com&sort=newest&utm_source=";
  return base + "x".repeat(300 - base.length);
})();
const CODE = ["```json", "{", ...Array.from({ length: 160 }, (_, index) => `  "row_${String(index).padStart(3, "0")}": { "account": "northwind-industries-holdings", "amount": ${(index * 137.25).toFixed(2)}, "currency": "EUR" },`), `  "note": "${"Reconciled against the bank feed; the difference is the FX revaluation. ".repeat(6).trim()}"`, "}", "```"].join("\n");
const MESSAGES = ["مرحبًا! هل يمكنك مراجعة العقد (v3) قبل اجتماع Legal غدًا؟", "请把下周三的会议改到下午三点，并通知所有参会者。会议室要能容纳十二个人。", "🎉🎉🎉", LONG_URL, WALL, CODE];

async function seed(): Promise<Manifest> {
  if (values.manifest && fs.existsSync(values.manifest)) return JSON.parse(fs.readFileSync(values.manifest, "utf8")) as Manifest;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`control API: ${listing.error}`);
  // The server's own id: a fresh stack has no Bot whose state could name it.
  const environmentId = descriptor!.environmentId as string;
  const options = t3Options();
  const model = { instanceId: "fake", model: "default" };
  const taken = new Set(listing.value.taken);
  const bots: Array<Manifest["bots"][number]> = [];
  try {
    for (const [index, name] of [LONG_BOT, "breakui-j"].entries()) {
      const draft = { ...draftFromTemplate(undefined, { model, avatar: { shape: index === 0 ? "drop" : "triangle", color: BOT_COLORS[index + 2]!.hex } }), name, section: "", pinned: false };
      const plan = planNewBot({ draft, context: { root: listing.value.root, taken, now: new Date().toISOString(), createdWith: "open-bots qa worst-case" } });
      if (!plan.slug.startsWith("breakui-")) throw new Error(`unexpected slug ${plan.slug}`);
      taken.add(plan.slug);
      const folder = await control.createBotFolder(plan.slug);
      if (!folder.ok) throw new Error(`${plan.slug}: ${folder.error}`);
      const projectId = await withT3Script(options, (t3) => t3.ensureProject({ workspaceRoot: plan.workspaceRoot, title: name }));
      for (const [file, contents] of Object.entries(plan.files)) await withT3Script(options, (t3) => t3.writeFile(plan.workspaceRoot, file, contents));
      const threadId = await withT3Script(options, (t3) => t3.launchThread({ projectId, title: name, model, runtimeMode: "approval-required" }));
      await withT3Script(options, (t3) => t3.pinThread(threadId));
      const state = newBotState({ plan, environmentId, projectId, homeThreadId: threadId, routineTasks: {}, now: new Date().toISOString() });
      const stored = await control.putBotState(plan.slug, botStateJson(state), { create: true });
      if (!stored.ok) throw new Error(`${plan.slug} state: ${stored.error}`);
      bots.push({ slug: plan.slug, projectId, threadId, workspaceRoot: plan.workspaceRoot });
    }
  } finally {
    if (values.manifest) fs.writeFileSync(values.manifest, `${JSON.stringify({ bots }, null, 2)}\n`, { mode: 0o600 });
  }
  const [long] = bots;
  // Every worst-case message through the fake agent, which echoes each one back.
  for (const text of MESSAGES) await withT3Script(options, (t3) => t3.send(long!.threadId, text, { mode: "queue" }));
  // 1,000 files in its out/ (the Files page lists them unpaginated), names from realistic exports.
  fs.mkdirSync(path.join(long!.workspaceRoot, "out", "reports"), { recursive: true });
  for (let index = 0; index < 1_000; index += 1) fs.writeFileSync(path.join(long!.workspaceRoot, "out", index % 3 === 0 ? "reports" : "", `export-${String(index).padStart(4, "0")}-intercompany-loan-reconciliation.csv`), "account,amount\nnorthwind,1284\n");
  fs.writeFileSync(path.join(long!.workspaceRoot, "out", "Q3 Board Deck — FINAL (revised) v12 [approved by legal].md"), "# Q3\n");
  return { bots };
}

function rename(bot: Manifest["bots"][number], name: string) {
  const file = path.join(bot.workspaceRoot, "bot.json");
  const spec = JSON.parse(fs.readFileSync(file, "utf8")) as { name: string };
  spec.name = name;
  fs.writeFileSync(file, `${JSON.stringify(spec, null, 2)}\n`);
}

async function realPart(page: any, env: Env, manifest: Manifest) {
  await useEnv(page, env);
  const [long, short] = manifest.bots;
  const prefix = `real-${env.id}`;
  const record = async (surface: string, extra: Record<string, unknown> = {}) => {
    const file = `${prefix}-${surface}.png`;
    await page.screenshot(path.join(out, file));
    report.pages.push({ part: "real", env: env.id, surface, audit: await page.evaluate(AUDIT), shot: file, ...extra });
  };
  await page.goto(`${web}/bots/${long!.slug}`);
  await page.waitFor("[data-chat-ready]", { timeout: 30_000 }).catch(() => undefined);
  await settle(page);
  await record("chat-bottom");
  for (const [spot, text] of [["rtl", "مرحبًا"], ["url", "docs.example.com/workspaces"], ["wall", "So the vendor called back"], ["code", '"row_000"']] as const) {
    const found = await page.evaluate(`(() => { const walker = document.createTreeWalker(document.querySelector("[data-testid=chat-view]") ?? document.body, NodeFilter.SHOW_TEXT); for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.textContent.includes(${JSON.stringify(text)})) { node.parentElement.scrollIntoView({ block: "start" }); return true; } return false; })()`);
    if (found) {
      await settle(page);
      await record(`chat-${spot}`);
    }
  }
  if (!env.phone) {
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "k", code: "KeyK", modifiers: 4, windowsVirtualKeyCode: 75 });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "k", code: "KeyK", modifiers: 4, windowsVirtualKeyCode: 75 });
    await sleep(600);
    await record("palette");
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  }
  const filesAt = Date.now();
  await page.goto(`${web}/bots/${long!.slug}/files`);
  // The launcher lists 500 ("500+ files"); the page shows them all at once.
  await page.waitFor(() => (globalThis as any).document.querySelectorAll("[data-testid=file-row]").length >= 500, { timeout: 30_000 }).catch(() => undefined);
  const rows = await page.evaluate(`document.querySelectorAll("[data-testid=file-row]").length`);
  await settle(page);
  await record("files", { rows, readyMs: Date.now() - filesAt });
  await page.goto(`${web}/settings?row=devices#computer`);
  await sleep(1_500);
  await record("settings-computer");
  for (const [label, name] of B_NAMES) {
    rename(short!, name);
    await page.goto(`${web}/bots/${short!.slug}`);
    await page.waitFor("[data-chat-ready]", { timeout: 30_000 }).catch(() => undefined);
    await sleep(1_200);
    await record(`name-${label}`);
  }
  rename(short!, "breakui-j");
  process.stdout.write(`[real] ${env.id}: ${rows} file rows\n`);
}

async function cleanup(manifest: Manifest) {
  const options = t3Options();
  for (const bot of manifest.bots) {
    if (!bot.slug.startsWith("breakui-")) continue;
    await withT3Script(options, (t3) => t3.deleteProject(bot.projectId)).catch(() => undefined);
    await control.removeBotFolder(bot.slug);
    await control.removeBotState(bot.slug);
    await control.removeConnectors(bot.slug);
  }
  if (values.manifest) fs.rmSync(values.manifest, { force: true });
  process.stdout.write(`[cleanup] deleted ${manifest.bots.map((bot) => bot.slug).join(", ")}\n`);
}

// ---- run -------------------------------------------------------------------------------------

// `--only none --cleanup`: just delete the Bots a previous run listed in --manifest.
const listed = values.manifest && fs.existsSync(values.manifest) ? (JSON.parse(fs.readFileSync(values.manifest, "utf8")) as Manifest) : null;
const manifest = parts.has("real") ? await seed() : listed;
report.bots = manifest?.bots.map((bot) => bot.slug) ?? null;
try {
  // One browser per kind: a mouse, a mouse with classic scrollbars (a launch flag), a phone.
  for (const [phone, scrollbars] of [[false, false], [false, true], [true, false]] as const) {
    if (!parts.has("dev") && !parts.has("setup-row") && !parts.has("real")) break;
    const group = envs.filter((env) => (env.phone === true) === phone && (env.scrollbars === true) === scrollbars);
    if (group.length === 0) continue;
    const { chrome, page, session } = await browser(phone, scrollbars);
    try {
      for (const env of group) {
        if (parts.has("dev")) await devPart(page, env);
        if (parts.has("setup-row") && SETUP_ROW_AT.has(env.id)) await setupRowPart(page, env);
        if (manifest && parts.has("real")) await realPart(page, env, manifest);
      }
    } finally {
      await chrome.close();
      if (session) execFileSync(process.execPath, [openbots, "--dev", "sessions", "--revoke", session], { stdio: "ignore" });
    }
  }
} finally {
  stopVite();
  if (manifest && values.cleanup) await cleanup(manifest);
  fs.writeFileSync(path.join(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`report: ${path.join(out, "report.json")}\n`);
}

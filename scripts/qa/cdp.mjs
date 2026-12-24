// A small DevTools-protocol driver for QA scripts that need more than browser.mjs's steps:
// several pages, raw CDP calls (network emulation, service workers, push delivery, permissions)
// and orchestration from the script itself. Same rules as browser.mjs: a local Chrome/Chromium
// (Playwright's in ~/.cache/ms-playwright, or $OPEN_BOTS_CHROME), a fresh throwaway profile every
// launch, no session bus (dbus-reaper.mjs), and the whole process group stopped on close.
//
//   const chrome = await launchChrome({ args: ["--host-resolver-rules=…"] });
//   const page = await chrome.newPage({ width: 390, height: 844 });
//   await page.goto("http://127.0.0.1:5231/");
//   await page.waitFor("[data-testid=app-shell]");
//   const value = await page.evaluate("document.title");
//   await page.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
//   await page.screenshot("/tmp/x.png");
//   const worker = await chrome.attach(targetId);   // e.g. a service worker from Target.getTargets
//   await chrome.close();
import { execFileSync, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { QUIET_CHROME_ARGS, removeChromeProfile, seedQuietProfile } from "./chromeProfile.mjs";
import { chromeEnv, reapLaunchDaemons } from "./dbus-reaper.mjs";
import { findChrome } from "./findChrome.mjs";
import { startAndEnd } from "../lib/startAndEnd.mjs";
import { ownFolder, reapOwnProcesses, signalGroup, treeOf } from "../lib/ownProcesses.mjs";

export { findChrome };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The sockets as the kernel has them, for a wait that times out: each browser connection to this
 * machine by state and port (six to one port is Chrome's cap), and any listener with connections
 * waiting to be accepted (a server that stopped accepting).
 */
export function socketCensus() {
  try {
    const out = execFileSync("ss", ["-tanpH"], { encoding: "utf8", timeout: 3_000, stdio: ["ignore", "pipe", "ignore"] });
    const counts = new Map();
    for (const line of out.split("\n")) {
      const [state, recvQ, , local, peer] = line.trim().split(/\s+/);
      if (peer === undefined) continue;
      const owner = /users:\(\("([^"]+)"/.exec(line)?.[1] ?? "?";
      const key = state === "LISTEN" ? (Number(recvQ) > 0 ? `${owner} listening on ${local}, ${recvQ} not accepted` : null) : /^127\.0\.0\.1:/.test(peer) && /chrom/i.test(owner) ? `${owner} ${state} to ${peer}` : null;
      if (key !== null) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts.size === 0 ? ["none"] : [...counts].map(([key, count]) => `${key} x${count}`);
  } catch (error) {
    return [`ss: ${error.message}`];
  }
}

/**
 * `hideScrollbars: false`: classic scrollbars that take layout room (15px, 11px thin), as on Windows and Linux.
 *
 * @param {{ args?: ReadonlyArray<string>, headless?: boolean, timeoutMs?: number, hideScrollbars?: boolean }} [options]
 */
export async function launchChrome({ args = [], headless = true, timeoutMs = 20_000, hideScrollbars = true } = {}) {
  const profile = ownFolder(path.join(os.tmpdir(), "open-bots-qa-cdp-"));
  seedQuietProfile(profile);
  const chrome = spawn(
    findChrome(),
    [
      ...(headless ? ["--headless"] : []),
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-gpu",
      // The test browser's own calls home: none (chromeProfile.mjs), so what a run sees is the page's.
      ...QUIET_CHROME_ARGS,
      // No window of this run is put in the background for being covered by another (Playwright's defaults too).
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "--disable-background-timer-throttling",
      ...(hideScrollbars ? ["--hide-scrollbars"] : []),
      "--password-store=basic",
      ...args,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"], env: chromeEnv(profile), detached: true },
  );
  let closed = false;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    try {
      socket?.close();
    } catch {}
    // Chrome gone already (a crash): what it left is found by its profile folder.
    if (!signalGroup(chrome, "SIGKILL")) reapOwnProcesses(profile, { signal: "SIGKILL" });
    reapLaunchDaemons(profile);
    removeChromeProfile(profile);
  };
  process.on("exit", cleanup);

  const devtoolsUrl = await new Promise((resolve, reject) => {
    // As browser.mjs: a cold runner's Chrome can take longer than 15 s to print its address.
    const startMs = Number(process.env.OPEN_BOTS_QA_CHROME_START_MS) || 60_000;
    const timer = setTimeout(() => reject(new Error(`Chrome did not start within ${Math.round(startMs / 1000)} s`)), startMs);
    let buffer = "";
    chrome.stderr.on("data", (chunk) => {
      buffer += chunk;
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(buffer);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    chrome.on("exit", () => reject(new Error(`Chrome exited early: ${buffer.slice(-500)}`)));
  });
  const socket = new WebSocket(devtoolsUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let nextId = 0;
  const pending = new Map();
  const listeners = new Set();
  // Every page's requests still open (a stream, or one that never answers), for a wait that times
  // out: Chrome holds six connections to one host and port across all its pages, and a page whose
  // fetch waits behind the others draws nothing.
  const inflight = new Map();
  let pageCount = 0;
  const openRequests = () => {
    const now = Date.now();
    return [...inflight.values()].map((entry) => `page ${entry.page} ${entry.type} ${entry.url} ${Math.round((now - entry.at) / 1000)}s`);
  };
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data));
    if (message.id !== undefined && pending.has(message.id)) {
      const { resolve, reject, method } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(`${method}: ${message.error.message}`));
      else resolve(message.result);
      return;
    }
    for (const listener of [...listeners]) listener(message);
  });
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, { resolve, reject, method });
      socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          reject(new Error(`${method}: no answer within ${timeoutMs} ms`));
        }
      }, timeoutMs).unref();
    });

  async function newPage({ width = 1440, height = 900, mobile = width < 768, dark = false, url = "about:blank", tab = false } = {}) {
    // Each page in its own window: in a full Chrome (a CI runner's) a second tab of one window is a
    // background tab, hidden (document.hidden) with its timers throttled, so a page waiting on its
    // own poll or a setTimeout never moves on; the headless shell has no tabs and hid that.
    // `tab: true`: a real tab of the last window, so the one before it is hidden (a full Chrome only), and
    // without the emulated focus below, which would call every page visible.
    const { targetId } = await send("Target.createTarget", { url: "about:blank", newWindow: !tab });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const pageSend = (method, params) => send(method, params, sessionId);
    const pageNumber = ++pageCount;
    const events = [];
    const consoleErrors = [];
    const on = (fn) => {
      const listener = (message) => {
        if (message.sessionId === sessionId) fn(message);
      };
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    on((message) => {
      if (message.method === "Network.requestWillBeSent") {
        const { requestId, request, type, loaderId } = message.params;
        // The origin and path only: a query or a fragment can carry a token.
        if (/^https?:/.test(request.url)) inflight.set(`${sessionId} ${requestId}`, { page: pageNumber, type: type ?? "Other", url: `${request.method} ${request.url.split(/[?#]/)[0]}`, at: Date.now(), loader: loaderId ?? "" });
      } else if (message.method === "Network.webSocketCreated") {
        inflight.set(`${sessionId} ${message.params.requestId}`, { page: pageNumber, type: "WebSocket", url: `WS ${String(message.params.url).split(/[?#]/)[0]}`, at: Date.now(), loader: "" });
      } else if (message.method === "Page.frameNavigated" && message.params.frame?.parentId === undefined) {
        // A new document in the page: Chrome reports no end for what the old one left open (its
        // streams, a request cut off), so those leave the list rather than read as still waiting.
        for (const [key, entry] of inflight) if (key.startsWith(`${sessionId} `) && entry.loader !== message.params.frame.loaderId) inflight.delete(key);
      } else if (message.method === "Network.webSocketClosed") {
        inflight.delete(`${sessionId} ${message.params.requestId}`);
      } else if (message.method === "Network.loadingFinished" || message.method === "Network.loadingFailed") {
        inflight.delete(`${sessionId} ${message.params.requestId}`);
      }
      events.push(message);
      if (events.length > 2000) events.shift();
      if (message.method === "Runtime.exceptionThrown") consoleErrors.push(message.params.exceptionDetails.exception?.description === undefined ? "exception" : startAndEnd(message.params.exceptionDetails.exception.description));
      if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") consoleErrors.push(startAndEnd(message.params.args.map((arg) => arg.value ?? arg.description ?? "").join(" ")));
      // What the browser itself reports, not the page's console: every security entry
      // (a CSP refusal: "Loading the script … violates the following Content Security Policy
      // directive"), and other errors but the network's (a failed request is its script's business).
      const entry = message.method === "Log.entryAdded" ? message.params.entry : null;
      if (entry !== null && (entry.source === "security" || (entry.level === "error" && entry.source !== "network"))) {
        consoleErrors.push(`[${entry.source}] ${startAndEnd(String(entry.text ?? ""))}${entry.url ? ` (${entry.url.split(/[?#]/)[0].slice(0, 120)})` : ""}`);
      }
    });
    await pageSend("Page.enable");
    // See browser.mjs: a window focus event every 2.5 s, only when asked for.
    if (process.env.OPEN_BOTS_QA_FOCUS_PULSE === "1") await pageSend("Page.addScriptToEvaluateOnNewDocument", { source: `setInterval(() => window.dispatchEvent(new Event("focus")), 2500);` });
    await pageSend("Runtime.enable");
    await pageSend("Log.enable");
    await pageSend("Network.enable");
    await pageSend("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: mobile ? 3 : 1, mobile });
    // …and each acts as the focused one (one window has the focus at a time): focus, a typed key and
    // :focus-visible behave as in the window a person is using.
    if (!tab) await pageSend("Emulation.setFocusEmulationEnabled", { enabled: true });
    if (mobile) await pageSend("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await pageSend("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: dark ? "dark" : "light" }] });

    async function evaluate(expression, { awaitPromise = true } = {}) {
      const result = await pageSend("Runtime.evaluate", { expression, awaitPromise, returnByValue: true });
      if (result.exceptionDetails) throw new Error(`evaluate failed: ${result.exceptionDetails.exception?.description ?? result.exceptionDetails.text}`);
      return result.result.value;
    }
    async function waitFor(selectorOrFn, { timeout = timeoutMs } = {}) {
      const deadline = Date.now() + timeout;
      const expression = typeof selectorOrFn === "function" ? `(${selectorOrFn.toString()})()` : `!!document.querySelector(${JSON.stringify(selectorOrFn)})`;
      let lastError = null;
      while (Date.now() < deadline) {
        try {
          if (await evaluate(expression)) return true;
        } catch (error) {
          lastError = error;
        }
        await sleep(150);
      }
      const open = openRequests();
      throw new Error(`timed out waiting for ${typeof selectorOrFn === "function" ? "a condition" : selectorOrFn}${lastError ? ` (${lastError.message})` : ""}; this is page ${pageNumber}, requests open: ${open.length === 0 ? "none" : open.join("; ")}; sockets: ${socketCensus().join("; ")}`);
    }
    async function goto(target, { wait = true } = {}) {
      const loaded = new Promise((resolve) => {
        const off = on((message) => {
          if (message.method === "Page.loadEventFired") {
            off();
            resolve();
          }
        });
        setTimeout(resolve, timeoutMs).unref();
      });
      const result = await pageSend("Page.navigate", { url: target });
      // A same-document navigation (only the #hash differs) fires no load event, and CDP says so by
      // leaving out loaderId: waiting would sit out the whole timeout.
      if (wait && result?.loaderId !== undefined) await loaded;
      return result;
    }
    async function click(selector) {
      const ok = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.scrollIntoView({ block: "center" }); el.click(); return true; })()`);
      if (!ok) throw new Error(`no element ${selector}`);
    }
    async function screenshot(file, { fullPage = false } = {}) {
      const { data } = await pageSend("Page.captureScreenshot", { format: "png", captureBeyondViewport: fullPage });
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, Buffer.from(data, "base64"));
      return file;
    }
    /**
     * Every request the browser refused for CORS, from the events kept: its method and address (no
     * query), when it was asked, Chrome's own reason, and the answer Chrome read, its preflight's when
     * that is what was refused: the status and the header names, or none. The console's line has only
     * the reason; this tells the launcher's refusal from another program's answer and a cut one.
     */
    const corsRefusals = () => {
      const asked = new Map();
      const preflightOf = new Map();
      const answers = new Map();
      const refused = [];
      for (const { method, params } of events) {
        if (method === "Network.requestWillBeSent") {
          asked.set(params.requestId, `${params.request.method} ${params.request.url.split(/[?#]/)[0]} at ${new Date(params.wallTime * 1000).toISOString()}`);
          if (params.initiator?.type === "preflight" && params.initiator.requestId) preflightOf.set(params.initiator.requestId, params.requestId);
        } else if (method === "Network.responseReceivedExtraInfo") answers.set(params.requestId, `${params.statusCode} (${Object.keys(params.headers).map((name) => name.toLowerCase()).join(", ") || "no headers"})`);
        else if (method === "Network.loadingFailed" && params.corsErrorStatus) refused.push(params);
      }
      const read = (id) => (id === undefined ? "none" : (answers.get(id) ?? "none"));
      return refused.map(({ requestId, corsErrorStatus }) => `${asked.get(requestId) ?? "?"}: ${corsErrorStatus.corsError}; answer read: ${read(requestId)}, preflight's: ${read(preflightOf.get(requestId))}`);
    };
    return { targetId, sessionId, corsRefusals, send: pageSend, on, events, consoleErrors, evaluate, waitFor, goto, click, screenshot, openRequests, close: () => send("Target.closeTarget", { targetId }).catch(() => {}) };
  }

  /**
   * Attaches to another target (a service worker: `Target.getTargets` lists it as type
   * "service_worker"): `{ send, evaluate }` in its own context.
   */
  async function attach(targetId) {
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const targetSend = (method, params) => send(method, params, sessionId);
    await targetSend("Runtime.enable").catch(() => undefined);
    await targetSend("Runtime.runIfWaitingForDebugger").catch(() => undefined);
    async function evaluate(expression, { awaitPromise = true } = {}) {
      const result = await targetSend("Runtime.evaluate", { expression, awaitPromise, returnByValue: true });
      if (result.exceptionDetails) throw new Error(`evaluate failed: ${result.exceptionDetails.exception?.description ?? result.exceptionDetails.text}`);
      return result.result.value;
    }
    return { sessionId, send: targetSend, evaluate };
  }

  return { send, newPage, attach, onEvent: (fn) => (listeners.add(fn), () => listeners.delete(fn)), close: cleanup, profile, processes: () => treeOf(chrome) };
}

#!/usr/bin/env node
// Headless browser checks without any npm dependency: drives a local
// Chrome/Chromium (Playwright's chrome-headless-shell in ~/.cache/ms-playwright or, on macOS,
// ~/Library/Caches/ms-playwright; or $OPEN_BOTS_CHROME) over the DevTools protocol with Node's built-in WebSocket.
// For agents that cannot use T3's preview tools. A fresh, throwaway profile is
// used every run, so it never touches anyone's browser profile.
//
//   node scripts/qa/browser.mjs --url http://127.0.0.1:5174/ \
//     [--width 1440 --height 900] [--dark] [--wait-for "[data-testid=home]"] \
//     [--eval "document.title"] [--screenshot /tmp/home.png] [--steps steps.json]
//
// --steps runs a JSON array of actions in order ("goto" waits for the page's load event, up to
// --timeout; a goto that changes only the #hash fires none and returns once it is made):
//   {"goto": url} | {"waitFor": selector} | {"click": selector} | {"type": [selector, text]}
//   {"press": key} | {"eval": expression} | {"screenshot": path} | {"sleep": ms}
//   ("press" takes "modifiers": ["Alt", "Control", "Meta", "Shift", "Mod"]; Mod is ⌘ on macOS and
//   Ctrl elsewhere, as headless Chrome reports the host's platform. A one-character key also sends
//   its US-layout physical `code`, as a keyboard does: "?" is Shift+Slash, "3" Digit3)
//   {"viewport": [width, height]} | {"dark": true|false} (prefers-color-scheme, for theme "system")
//   {"timezone": "America/Los_Angeles"} (the page's time zone, e.g. a server clock that differs; then reload)
//   {"wsStats": "reset" | "read"} (WebSocket bytes/frames received and T3 subscribeThread
//   requests opened, interrupted and open now; "read" adds them to the report's evals)
//   Motion and performance (docs/design/motion):
//   {"reducedMotion": true|false} (prefers-reduced-motion; also --reduced-motion)
//   --fine-pointer: report a mouse ((hover: hover) and (pointer: fine)); headless Chrome otherwise
//   reports none, so hover-gated styles and motion never apply
//   {"cpuThrottle": 4} (Emulation.setCPUThrottlingRate; 1 is off)
//   {"network": {"latencyMs": 400}} | {"network": {"offline": true}} | {"network": "off"} (a slow or
//   dropped network from here on, WebSockets included; "downKbps"/"upKbps" cap the speed)
//   {"playbackRate": 0.1} (every CSS transition, animation and Element.animate() at that speed)
//   {"hover": selector} (the mouse moves to its centre; with --fine-pointer, hover styles apply)
//   {"drag": selector, "by": [dx, dy], "steps": 20, "stepMs": 8} (a real mouse drag from its centre)
//   {"dblclick": selector} (a real mouse double-click at its centre)
//   {"mouseClick": selector} (a real mouse click at its centre, scrolled into view first: a person's
//   click, with the user activation that a popup or a new tab needs; {"click"} is el.click(), which has none)
//   {"closeOpenedTabs": true} (closes every tab but this one, e.g. one a click opened, and brings this
//   one to the front: in a full Chrome a tab behind another is hidden and can't be screenshot)
//   {"touch": true|false} (touch emulation) | {"tap": selector} (a touch tap at its centre; the
//   finger stays down 60 ms, or "holdMs": 700 for a long press) | {"pen": selector} (a stylus press
//   there, pointerType "pen", with the same "holdMs")
//   {"trace": "start"} or {"trace": {"start": [categories]}} | {"trace": {"stop": "/tmp/t.json"}}
//   (a DevTools trace, written there; "stop" adds {trace, events, longTasksMs} to the evals:
//   main-thread tasks over 50 ms; add "disabled-by-default-v8.cpu_profiler" for JS samples)
//   {"initScript": source} (runs before any page script on every later navigation, e.g. a React
//   DevTools hook that records commits: install it, then goto)
// --record-requests adds every URL the page asked for (Network.requestWillBeSent and every
// WebSocket opened, once each) as `requests`, and the failed ones with their URL as `failedRequestUrls`
// (server-offline-e2e checks each host is this machine's).
// Prints a JSON report (eval results, console errors, failed requests).
//
// Chrome runs without a session bus (DBUS_SESSION_BUS_ADDRESS=disabled:, --password-store=basic):
// otherwise libdbus may launch a dbus-daemon that outlives the browser and holds an inotify
// instance. On exit, any dbus-daemon this launch still left behind is stopped (dbus-reaper.mjs).
// `node scripts/qa/browser-dbus-check.mjs` checks both.
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parseArgs } from "node:util";

import { QUIET_CHROME_ARGS, removeChromeProfile, seedQuietProfile } from "./chromeProfile.mjs";
import { chromeEnv, reapLaunchDaemons } from "./dbus-reaper.mjs";
import { findChrome } from "./findChrome.mjs";
import { startAndEnd } from "../lib/startAndEnd.mjs";
import { ownFolder, reapOwnProcesses, signalGroup } from "../lib/ownProcesses.mjs";

// OPEN_BOTS_QA_FOCUS_PULSE=1 sends every page a window `focus` event every 2.5 s, as a person
// switching back to the tab does. Headless Chrome never fires one, and bot-web re-reads what a
// load failed to read only on focus: with it, a run can tell that defect from its own checks.
// Off by default, so the defect still shows.
const FOCUS_PULSE = `setInterval(() => window.dispatchEvent(new Event("focus")), 2500);`;

const { values } = parseArgs({
  options: {
    url: { type: "string" },
    width: { type: "string", default: "1440" },
    height: { type: "string", default: "900" },
    dark: { type: "boolean", default: false },
    "reduced-motion": { type: "boolean", default: false },
    "fine-pointer": { type: "boolean", default: false },
    "wait-for": { type: "string" },
    eval: { type: "string", multiple: true },
    screenshot: { type: "string" },
    steps: { type: "string" },
    "record-requests": { type: "boolean", default: false },
    timeout: { type: "string", default: "20000" },
  },
});

/** In server-offline-e2e's user namespace: its flag, root, and a uid map that isn't the host's identity map. */
function insideQaUserNamespace() {
  if (process.env.OPEN_BOTS_QA_USERNS !== "1" || process.getuid?.() !== 0) return false;
  try {
    const map = fs.readFileSync("/proc/self/uid_map", "utf8").trim().split(/\s+/);
    return !(map[0] === "0" && map[1] === "0" && map[2] === "4294967295");
  } catch {
    return false;
  }
}

const timeoutMs = Number(values.timeout);
const callLimitMs = Math.max(timeoutMs * 4, 120_000);
const profile = ownFolder(path.join(os.tmpdir(), "open-bots-qa-"));
seedQuietProfile(profile);
const chrome = spawn(
  findChrome(),
  [
    "--headless",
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
    "--hide-scrollbars",
    ...(values["fine-pointer"] ? ["--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4"] : []),
    // No keyring (Secret Service over the session bus) for cookie encryption.
    "--password-store=basic",
    // Root in server-offline-e2e's own user namespace (`unshare -Urnm`, which says so in
    // OPEN_BOTS_QA_USERNS=1): Chrome refuses its sandbox there; the namespace is the boundary, and
    // the page is this machine's own. Never for plain root.
    ...(insideQaUserNamespace() ? ["--no-sandbox"] : []),
    "about:blank",
  ],
  // Its own process group, so cleanup can stop every Chrome process at once.
  { stdio: ["ignore", "ignore", "pipe"], env: chromeEnv(profile), detached: true },
);

const report = { console: [], pageErrors: [], failedRequests: [], evals: [], screenshots: [], ...(values["record-requests"] ? { requests: [], failedRequestUrls: [] } : {}) };
const requestUrls = new Map();
const recordRequest = (url) => {
  if (report.requests && typeof url === "string" && !report.requests.includes(url)) report.requests.push(url);
};
let socket;
let nextId = 0;
const pending = new Map();
const waiters = [];

let cleanedUp = false;
/** Once, on every way out (an early failure, a signal, the normal end): Chrome, its profile, any leaked bus. */
function cleanup() {
  if (cleanedUp) return;
  cleanedUp = true;
  try {
    socket?.close();
  } catch {}
  // The whole group: helper processes left running would keep writing into the profile.
  // Chrome gone already (a crash): what it left is found by its profile folder.
  if (!signalGroup(chrome, "SIGKILL")) reapOwnProcesses(profile, { signal: "SIGKILL" });
  reapLaunchDaemons(profile);
  // What cannot be removed is said on stderr by name (stdout is the report).
  removeChromeProfile(profile);
}
process.on("exit", cleanup);
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => process.exit(128 + os.constants.signals[signal]));

// How long Chrome gets to print its DevTools address. A loaded machine (a CI runner starting two
// lanes at once) has taken longer than 15 s; the run then died before it wrote a report.
const startMs = Number(process.env.OPEN_BOTS_QA_CHROME_START_MS) || 60_000;
let devtoolsUrl;
try {
  devtoolsUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Chrome did not start within ${startMs} ms`)), startMs);
    let buffer = "";
    chrome.stderr.on("data", (chunk) => {
      buffer += chunk;
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(buffer);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    chrome.on("error", (error) => {
      clearTimeout(timer);
      reject(new Error(`Chrome could not be started: ${error.message}`));
    });
    chrome.on("exit", () => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited early: ${buffer.slice(-500)}`));
    });
  });
} catch (error) {
  // A report, like every other way out: the caller reads stdout as one, and showed an empty
  // "unreadable browser report" when this was an uncaught error instead.
  cleanup();
  report.error = error.message;
  await new Promise((done) => process.stdout.write(`${JSON.stringify(report, null, 2)}\n`, done));
  process.exit(1);
}

socket = new WebSocket(devtoolsUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener("open", resolve, { once: true });
  socket.addEventListener("error", reject, { once: true });
});
socket.addEventListener("message", (event) => {
  const message = JSON.parse(String(event.data));
  if (message.id !== undefined && pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(message.error.message));
    else resolve(message.result);
    return;
  }
  if (message.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(message.params.type)) {
    report.console.push(startAndEnd(`${message.params.type}: ${message.params.args.map((arg) => arg.value ?? arg.description ?? "").join(" ")}`));
  }
  if (message.method === "Runtime.exceptionThrown") {
    report.pageErrors.push(message.params.exceptionDetails.exception?.description === undefined ? "exception" : startAndEnd(message.params.exceptionDetails.exception.description));
  }
  if (message.method === "Network.requestWillBeSent") {
    requestUrls.set(message.params.requestId, message.params.request.url);
    recordRequest(message.params.request.url);
  }
  if (message.method === "Network.webSocketCreated") recordRequest(message.params.url);
  if (message.method === "Network.loadingFailed" && !message.params.canceled) {
    report.failedRequests.push(message.params.errorText);
    report.failedRequestUrls?.push({ url: requestUrls.get(message.params.requestId) ?? null, error: message.params.errorText });
  }
  if (message.method === "Network.webSocketFrameReceived") {
    ws.framesReceived += 1;
    ws.bytesReceived += message.params.response.payloadData.length;
  }
  if (message.method === "Network.webSocketFrameSent") countSentFrame(message.params.response.payloadData);
  if (message.method === "Tracing.dataCollected") trace.events.push(...message.params.value);
  for (const waiter of [...waiters]) waiter(message);
});

// {"trace": …}: events collected from the browser session until Tracing.end completes.
const trace = { events: [] };
const TRACE_CATEGORIES = ["devtools.timeline", "disabled-by-default-devtools.timeline", "disabled-by-default-devtools.timeline.frame", "blink.animations", "toplevel"];

// WebSocket accounting for {"wsStats": "reset" | "read"} (T3 speaks JSON Effect RPC): bytes and
// frames received, and orchestration.subscribeThread requests opened and interrupted.
const ws = { framesReceived: 0, bytesReceived: 0, subscribeThreadOpened: 0, subscribeThreadClosed: 0, open: new Map() };
function countSentFrame(payload) {
  let messages;
  try {
    const parsed = JSON.parse(payload);
    messages = Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return;
  }
  for (const rpc of messages) {
    if (rpc?._tag === "Request" && rpc.tag === "orchestration.subscribeThread") {
      ws.open.set(String(rpc.id), rpc.payload?.threadId ?? null);
      ws.subscribeThreadOpened += 1;
    } else if (rpc?._tag === "Interrupt" && ws.open.delete(String(rpc.requestId))) {
      ws.subscribeThreadClosed += 1;
    }
  }
}

function send(method, params = {}, sessionId) {
  const id = ++nextId;
  socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  // A call the browser never answers fails with its name, after the longest any step may wait
  // (a run that hangs silently until its script's limit says nothing about where).
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    setTimeout(() => {
      if (!pending.has(id)) return;
      pending.delete(id);
      reject(new Error(`${method}: no answer from the browser within ${Math.round(callLimitMs / 1000)} s`));
    }, callLimitMs).unref();
  });
}

const { targetId } = await send("Target.createTarget", { url: "about:blank" });
const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
const page = (method, params) => send(method, params, sessionId);
await page("Page.enable");
if (process.env.OPEN_BOTS_QA_FOCUS_PULSE === "1") await page("Page.addScriptToEvaluateOnNewDocument", { source: FOCUS_PULSE });
await page("Runtime.enable");
await page("Network.enable");
await page("Emulation.setDeviceMetricsOverride", {
  width: Number(values.width),
  height: Number(values.height),
  deviceScaleFactor: 1,
  mobile: Number(values.width) < 768,
});
const media = { dark: values.dark, reduced: values["reduced-motion"] };
const applyMedia = () =>
  page("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-color-scheme", value: media.dark ? "dark" : "light" },
      { name: "prefers-reduced-motion", value: media.reduced ? "reduce" : "no-preference" },
    ],
  });
await applyMedia();
let touchOn = false;
let animationDomain = false;

async function evaluate(expression) {
  const result = await page("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? "evaluation failed");
  return result.result.value;
}

async function waitFor(selector) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await evaluate(`!!document.querySelector(${JSON.stringify(selector)})`)) return;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`timed out waiting for ${selector}`);
}

async function goto(url) {
  let waiter;
  const loaded = new Promise((resolve) => {
    waiter = (message) => {
      if (message.method === "Page.loadEventFired" && message.sessionId === sessionId) {
        waiters.splice(waiters.indexOf(waiter), 1);
        resolve();
      }
    };
    waiters.push(waiter);
  });
  const { loaderId } = await page("Page.navigate", { url });
  // No loaderId: a same-document navigation (only the #hash changed). It is done when navigate
  // answers and fires no load event: waiting for one cost the whole --timeout on every such step.
  if (loaderId === undefined) {
    waiters.splice(waiters.indexOf(waiter), 1);
    return;
  }
  await Promise.race([loaded, new Promise((resolve) => setTimeout(resolve, timeoutMs))]);
}

async function screenshot(file) {
  const { data } = await page("Page.captureScreenshot", { format: "png" });
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  fs.writeFileSync(file, Buffer.from(data, "base64"));
  report.screenshots.push(path.resolve(file));
}

const PUNCTUATION_CODES = { "`": "Backquote", "~": "Backquote", "-": "Minus", _: "Minus", "=": "Equal", "+": "Equal", "[": "BracketLeft", "{": "BracketLeft", "]": "BracketRight", "}": "BracketRight", "\\": "Backslash", "|": "Backslash", ";": "Semicolon", ":": "Semicolon", "'": "Quote", '"': "Quote", ",": "Comma", "<": "Comma", ".": "Period", ">": "Period", "/": "Slash", "?": "Slash", " ": "Space" };
const SHIFTED_DIGITS = ")!@#$%^&*(";
const SHIFTED_KEYS = `${SHIFTED_DIGITS}~_+{}|:"<>?`;

function physicalCode(key) {
  if (key.length !== 1) return null;
  if (/^[a-z]$/i.test(key)) return `Key${key.toUpperCase()}`;
  if (/^[0-9]$/.test(key)) return `Digit${key}`;
  if (SHIFTED_DIGITS.includes(key)) return `Digit${SHIFTED_DIGITS.indexOf(key)}`;
  return PUNCTUATION_CODES[key] ?? null;
}

async function step(action) {
  if (action.goto) await goto(action.goto);
  else if (action.waitFor) await waitFor(action.waitFor);
  else if (action.click) {
    await waitFor(action.click);
    await evaluate(`document.querySelector(${JSON.stringify(action.click)}).click()`);
  } else if (action.type) {
    const [selector, text] = action.type;
    await waitFor(selector);
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
    await page("Input.insertText", { text });
  } else if (action.press) {
    // A shifted US-layout character ("?", "!", "{") is typed with Shift held, as a keyboard does: a
    // shortcut that checks `shiftKey` (the shortcuts sheet's "?") never fired without it.
    const shifted = action.press.length === 1 && SHIFTED_KEYS.includes(action.press) ? 8 : 0;
    const modifiers = (action.modifiers ?? []).reduce((bits, name) => bits | ({ Alt: 1, Control: 2, Meta: 4, Shift: 8, Mod: process.platform === "darwin" ? 4 : 2 }[name] ?? 0), shifted);
    const code = physicalCode(action.press);
    for (const type of ["keyDown", "keyUp"]) {
      await page("Input.dispatchKeyEvent", { type, key: action.press, ...(code ? { code } : {}), modifiers, ...(action.press.length === 1 ? { text: type === "keyDown" ? action.press : undefined } : {}) });
    }
  } else if (action.eval) {
    // An eval that navigates (`location.assign(…), 'noop'`): when the new page commits before Chrome
    // answers, Chrome says "Inspected target navigated or closed" (2 of 12 runs on a runner). The
    // navigation is what was asked; it reads as "noop", so a json step lost this way is missing, not wrong.
    report.evals.push(await evaluate(action.eval).catch((error) => {
      if (/Inspected target navigated or closed/.test(String(error?.message ?? error))) return "noop";
      throw error;
    }));
  }
  else if (action.screenshot) await screenshot(action.screenshot);
  else if (action.sleep) await new Promise((resolve) => setTimeout(resolve, action.sleep));
  else if (action.viewport) {
    const [width, height] = action.viewport;
    await page("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 768 });
  } else if (action.timezone) {
    await page("Emulation.setTimezoneOverride", { timezoneId: action.timezone });
  } else if (action.dark !== undefined) {
    media.dark = action.dark;
    await applyMedia();
  } else if (action.reducedMotion !== undefined) {
    media.reduced = action.reducedMotion;
    await applyMedia();
  } else if (action.cpuThrottle !== undefined) {
    await page("Emulation.setCPUThrottlingRate", { rate: Number(action.cpuThrottle) });
  } else if (action.network !== undefined) {
    // A slow or dropped network for everything after it: {"network": {"latencyMs": 400}},
    // {"network": {"offline": true}}, {"network": "off"} back to normal. WebSockets included, so
    // a page that reads over one before it is up shows what a slow link shows.
    const slow = action.network === "off" ? {} : action.network;
    await page("Network.emulateNetworkConditions", { offline: slow.offline === true, latency: Number(slow.latencyMs ?? 0), downloadThroughput: Number(slow.downKbps ?? 0) > 0 ? (Number(slow.downKbps) * 1024) / 8 : -1, uploadThroughput: Number(slow.upKbps ?? 0) > 0 ? (Number(slow.upKbps) * 1024) / 8 : -1 });
  } else if (action.initScript !== undefined) {
    await page("Page.addScriptToEvaluateOnNewDocument", { source: String(action.initScript) });
  } else if (action.playbackRate !== undefined) {
    if (!animationDomain) await page("Animation.enable");
    animationDomain = true;
    await page("Animation.setPlaybackRate", { playbackRate: Number(action.playbackRate) });
  } else if (action.touch !== undefined) {
    touchOn = action.touch;
    await page("Emulation.setTouchEmulationEnabled", { enabled: touchOn, maxTouchPoints: touchOn ? 5 : 1 });
  } else if (action.tap) {
    await waitFor(action.tap);
    if (!touchOn) await step({ touch: true });
    const { x, y } = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(action.tap)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await page("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }] });
    await new Promise((resolve) => setTimeout(resolve, action.holdMs ?? 60));
    await page("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } else if (action.hover) {
    await waitFor(action.hover);
    const { x, y } = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(action.hover)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await page("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  } else if (action.drag) {
    // A mouse drag from the element's centre by [dx, dy], in `steps` moves `stepMs` apart (a hand
    // drag at display rate: 8 ms ≈ 120 Hz); real input, so pointer capture works.
    await waitFor(action.drag);
    const { x, y } = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(action.drag)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    const [dx, dy] = action.by ?? [0, 0];
    const steps = action.steps ?? 20;
    await page("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await page("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
    for (let index = 1; index <= steps; index += 1) {
      await page("Input.dispatchMouseEvent", { type: "mouseMoved", x: x + (dx * index) / steps, y: y + (dy * index) / steps, button: "left", buttons: 1 });
      await new Promise((resolve) => setTimeout(resolve, action.stepMs ?? 8));
    }
    await page("Input.dispatchMouseEvent", { type: "mouseReleased", x: x + dx, y: y + dy, button: "left", buttons: 0, clickCount: 1 });
  } else if (action.closeOpenedTabs) {
    const { targetInfos } = await send("Target.getTargets");
    for (const target of targetInfos) if (target.type === "page" && target.targetId !== targetId) await send("Target.closeTarget", { targetId: target.targetId }).catch(() => undefined);
    await page("Page.bringToFront");
  } else if (action.mouseClick) {
    await waitFor(action.mouseClick);
    const { x, y } = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(action.mouseClick)}); el.scrollIntoView({ block: "center" }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await page("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await page("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
    await page("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
  } else if (action.dblclick) {
    await waitFor(action.dblclick);
    const { x, y } = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(action.dblclick)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await page("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    for (const clickCount of [1, 2]) {
      await page("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount });
      await page("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount });
    }
  } else if (action.pen) {
    // A stylus press at the centre (pointer events with pointerType "pen"), held 60 ms or `holdMs`.
    await waitFor(action.pen);
    const { x, y } = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(action.pen)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await page("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, pointerType: "pen" });
    await page("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1, pointerType: "pen", force: 0.5 });
    await new Promise((resolve) => setTimeout(resolve, action.holdMs ?? 60));
    await page("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1, pointerType: "pen" });
  } else if (action.trace === "start" || action.trace?.start) {
    trace.events = [];
    const categories = Array.isArray(action.trace?.start) ? action.trace.start : TRACE_CATEGORIES;
    await send("Tracing.start", { traceConfig: { includedCategories: categories, recordMode: "recordContinuously" }, transferMode: "ReportEvents" });
  } else if (action.trace?.stop) {
    const complete = new Promise((resolve) => {
      const waiter = (message) => {
        if (message.method !== "Tracing.tracingComplete") return;
        waiters.splice(waiters.indexOf(waiter), 1);
        resolve();
      };
      waiters.push(waiter);
    });
    await send("Tracing.end");
    await Promise.race([complete, new Promise((resolve) => setTimeout(resolve, timeoutMs))]);
    const file = path.resolve(action.trace.stop);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ traceEvents: trace.events }));
    const threads = new Map(trace.events.filter((e) => e.ph === "M" && e.name === "thread_name").map((e) => [`${e.pid}:${e.tid}`, e.args?.name]));
    const longTasksMs = trace.events
      .filter((e) => e.name === "RunTask" && e.ph === "X" && e.dur > 50_000 && threads.get(`${e.pid}:${e.tid}`) === "CrRendererMain")
      .map((e) => Math.round(e.dur / 1000));
    report.evals.push(JSON.stringify({ trace: file, events: trace.events.length, longTasksMs }));
  } else if (action.wsStats === "reset") {
    Object.assign(ws, { framesReceived: 0, bytesReceived: 0, subscribeThreadOpened: 0, subscribeThreadClosed: 0 });
  } else if (action.wsStats === "read") {
    const { open, ...counts } = ws;
    report.evals.push(JSON.stringify({ wsStats: { ...counts, subscribeThreadOpenNow: open.size } }));
  }
}

let exitCode = 0;
try {
  if (values.url) await goto(values.url);
  if (values["wait-for"]) await waitFor(values["wait-for"]);
  for (const expression of values.eval ?? []) report.evals.push(await evaluate(expression));
  if (values.steps) for (const action of JSON.parse(fs.readFileSync(values.steps, "utf8"))) await step(action);
  if (values.screenshot) await screenshot(values.screenshot);
} catch (error) {
  report.error = error.message;
  exitCode = 1;
} finally {
  cleanup();
}
// Exit only once the report is written: into a pipe, a large report (long Tab walks, many evals)
// was cut at the pipe's buffer when the process exited right after the write.
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`, () => process.exit(exitCode));

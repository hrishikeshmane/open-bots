#!/usr/bin/env node
// Apps v2 end to end (docs/design/apps-v2.md, research 22 §11): Connect apps as OpenBots' own, in a
// headless Chrome (scripts/qa/cdp.mjs) on a PRIVATE throwaway stack against the fake Executor over
// HTTP and its fake authorization server (scripts/qa/fake-executor-http.mjs; `external` mode, so the
// launcher's real routes run). No real service, no model turn.
//
//   grid      the feed's apps as cards with their own icons (from our origin), Recommended and a
//             section per category (every app once, View all), pills, search, a pasted URL; nothing
//             of the runtime in any word
//   popup     Airtable (dynamic registration): Connect opens a popup to the service, Allow, our
//             /apps/callback finishes it, the card turns Connected without a reload
//   google    Gmail: the one-time sign-in key card (the exact redirect address), Save and sign in,
//             the popup, Connected
//   key       Resend: the key form, a refused key in plain words, then a good one
//   detail    Gmail's detail: what it can do, accounts; Add another account; Rename; Disconnect
//   deny      a Deny on the service's page: "Sign-in cancelled. Nothing was saved."
//   cancel    Cancel on the card, then Allow in the window left open: it says it was cancelled, nothing connects
//   url       Add from a URL: an unreachable address, then one that needs no sign-in
//   dialog    the sidebar pill's dialog, N connected, a fixed height across categories, Manage
//   first run OpenBot's Gmail and Google Calendar cards: logo, verified, Manage and accounts, the caption
//   runtime   Settings › Advanced › Apps runtime has the address (and only there)
// Shots at 1440 and 390, dark and light (--shots DIR, default /tmp/apps-v2-shots).
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/apps-v2-e2e.ts [--t3-port 4957 --control-port 4958 --web-port 5357] [--shots DIR] [--keep]
import "../lib/privateHome.mjs";

import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { controlPaths } from "../../apps/openbots/src/control/config.mjs";
import { writeExecutorConfig } from "../../apps/openbots/src/control/executor.mjs";
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";
import { launchChrome } from "./cdp.mjs";
import { startFakeExecutorHttp } from "./fake-executor-http.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4957" },
    "control-port": { type: "string", default: "4958" },
    "web-port": { type: "string", default: "5357" },
    shots: { type: "string", default: "/tmp/apps-v2-shots" },
    keep: { type: "boolean", default: false },
  },
});
const RESERVED = ["3773", "3774", "4773", "4779", "5174", "4883", "4889", "5284", "4983", "4989", "5384"];
for (const port of [values["web-port"]!, values["t3-port"]!, values["control-port"]!]) if (RESERVED.includes(port)) throw new Error(`port ${port} is not this run's`);
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
const shots = values.shots!;
fs.mkdirSync(shots, { recursive: true });
const web = `http://127.0.0.1:${values["web-port"]}`;
const scratchState = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-apps-v2-state-")));
const KEY = `k${"q".repeat(42)}`;
const keyFile = path.join(scratchState, "fake-executor.key");
fs.writeFileSync(keyFile, KEY, { mode: 0o600 });
const fake = await startFakeExecutorHttp({ key: KEY, allowHttpOrigins: [web] });
const env: Record<string, string | undefined> = {
  ...process.env,
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: scratchState,
  OPEN_BOTS_SERVER_PORT: values["t3-port"],
  OPEN_BOTS_CONTROL_PORT: values["control-port"],
  OPEN_BOTS_WEB_PORT: values["web-port"],
  // The catalog's icons from the fake (a DEV launcher only), never catalog.executor.sh.
  OPEN_BOTS_DEV_APP_ICONS_URL: fake.iconsUrl,
};
for (const key of Object.keys(env)) if (/^(OPEN_BOTS_(T3_HOME|SERVER_HOME|SERVER_PORT)$|ANTHROPIC_|CLAUDE_CODE_USE_|AWS_)/.test(key)) delete env[key];
const layout = resolveLayout({ dev: true, env });
const paths = controlPaths(layout, { env });
const openbotsBin = path.join(repo, "apps/openbots/bin/openbots.mjs");
// Never a synchronous call: the fake Executor answers from this process, and the launcher probes it
// while `start` runs (one 3 s look at "apps: getting them ready"); a blocked loop can't answer it, and
// apps then stay off until the next start (twice in 40 runner runs, both "app added").
const openbots = (...args: Array<string>) =>
  new Promise<string>((resolve, reject) => {
    execFile(process.execPath, [openbotsBin, "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => (error ? reject(Object.assign(error, { stdout, stderr })) : resolve(stdout)));
  });

let failures = 0;
const check = (label: string, ok: boolean, detail?: unknown) => {
  process.stdout.write(`${ok ? "ok  " : "FAIL"} ${label}${ok || detail === undefined ? "" : `\n     ${JSON.stringify(detail).slice(0, 700)}`}\n`);
  if (!ok) failures += 1;
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

process.stdout.write(`private stack: server :${values["t3-port"]}, launcher API :${values["control-port"]}, web :${values["web-port"]}; fake Executor ${fake.url} (state ${scratchState})\n`);
writeExecutorConfig(paths, { version: 1, mode: "external", url: fake.url, keyFile, dataDir: path.join(scratchState, "fake-executor-data") }, { dev: true });
await openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
const startedAt = new Date().toISOString();
{
  // The launcher's own word on its first look at the fake (supervisor.log): "apps: on", never "not started".
  const supervisorLog = path.join(layout.logDir, "supervisor.log");
  const appsLines = () => (fs.existsSync(supervisorLog) ? fs.readFileSync(supervisorLog, "utf8").split("\n").filter((line) => / apps: (on|not started|not installed)/.test(line)) : []);
  for (const asked = Date.now(); Date.now() - asked < 30_000 && appsLines().length === 0; ) await sleep(250);
  const said = appsLines()[0] ?? "nothing in 30 s";
  // When the look began against when `start` came back: a look inside `start` needed this process free.
  const began = fs.existsSync(supervisorLog) ? /^\[([^\]]+)\] supervisor: apps: getting them ready/m.exec(fs.readFileSync(supervisorLog, "utf8"))?.[1] : undefined;
  process.stdout.write(`     apps: the look began ${began ?? "?"}, start returned ${startedAt}; ${said.replace(/^\[[^\]]+\] supervisor: /, "")}\n`);
  check("start: the launcher's first look at Executor answered (apps on, never \"not started\")", / apps: on/.test(said), said);
}
const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(paths.controlDir, "token"), "utf8").trim() });
const manage = { url: `http://127.0.0.1:${values["t3-port"]}`, token: (JSON.parse(await openbots("token", "--json", "--scope", "providers:manage", "--scope", "orchestration:operate", "--scope", "orchestration:read")) as { token: string }).token };
await withT3Script(manage, (client) => client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }));
await control.ensureBotsProvider();
const pairLink = async () => {
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(await openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  return link;
};

const chrome = await launchChrome();
type Page = Awaited<ReturnType<typeof chrome.newPage>>;
/** A real click (a user gesture: a popup may open), at the element's centre. */
/** What has the focus, for a failure's words: its test id, else its tag. */
const FOCUSED = `(document.activeElement?.dataset?.testid ?? document.activeElement?.tagName ?? "nothing")`;
/**
 * A pointer press at the element's middle. First the element is scrolled to the middle and its box
 * must be the same on two animation frames in a row: right after the viewport goes back from 390 to
 * 1440 the page may still be laying out, and a press read from a box that then moves gets its
 * mousedown on the element and its mouseup on whatever is there next, so no click (measured: down on
 * the MCP pill, up and click on main-pane). What is at that point must be the element (or inside it):
 * else the press says what covers it. After the release the click must have reached the element:
 * else the press fails by name with where its down, up and click landed, instead of the next wait
 * timing out without saying why ("app-added", the key form's error on runners).
 */
async function press(page: Page, selector: string) {
  const box = (await page.evaluate(`(async () => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    el.scrollIntoView({ block: "center" });
    const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    const at = () => { const r = el.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join(","); };
    let last = at();
    let frames = 0;
    for (const started = performance.now(); performance.now() - started < 5000; ) {
      await frame();
      frames += 1;
      const now = at();
      if (now === last) break;
      last = now;
    }
    const r = el.getBoundingClientRect();
    const x = r.x + r.width / 2, y = r.y + r.height / 2;
    const hit = document.elementFromPoint(x, y);
    const name = (node) => node ? (node.dataset?.testid ?? node.tagName) + (node.closest?.("[data-testid]") ? " in " + node.closest("[data-testid]").dataset.testid : "") : "nothing";
    // What the press's own events reach, read after the release (a new document has none: no check).
    const seen = (window.__pressSeen = { down: null, up: null, click: null, onElement: false });
    for (const type of ["mousedown", "mouseup", "click"]) document.addEventListener(type, (event) => { const key = type === "mousedown" ? "down" : type === "mouseup" ? "up" : "click"; seen[key] = name(event.target); if (type === "click") seen.onElement = el.contains(event.target); }, { capture: true, once: true });
    return { x, y, frames, hits: hit !== null && (hit === el || el.contains(hit)), top: name(hit) };
  })()`)) as { x: number; y: number; frames: number; hits: boolean; top: string } | null;
  if (box === null) throw new Error(`no element ${selector}`);
  if (!box.hits) throw new Error(`a press on ${selector} would land on ${box.top} (at ${Math.round(box.x)},${Math.round(box.y)})`);
  for (const type of ["mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, x: box.x, y: box.y, button: "left", clickCount: 1 });
  type Landed = { down: string | null; up: string | null; click: string | null; onElement: boolean } | null;
  const read = async () => JSON.parse((await page.evaluate(`JSON.stringify(window.__pressSeen ?? null)`).catch(() => "null")) as string) as Landed;
  let landed = await read();
  if (landed !== null && !landed.onElement) {
    await sleep(300);
    landed = await read();
  }
  if (landed !== null && !landed.onElement) throw new Error(`a press on ${selector} did not click it (at ${Math.round(box.x)},${Math.round(box.y)}, still after ${box.frames} frames): mousedown on ${landed.down ?? "nothing"}, mouseup on ${landed.up ?? "nothing"}, click on ${landed.click ?? "nothing"}`);
}
/** Types `text` into the field as the keyboard does; the field must then hold it (else: where the focus went). */
async function typeInto(page: Page, selector: string, text: string) {
  await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, ""); el.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await page.send("Input.insertText", { text });
  const held = (await page.evaluate(`JSON.stringify({ value: document.querySelector(${JSON.stringify(selector)})?.value ?? null, focused: ${FOCUSED} })`)) as string;
  const { value, focused } = JSON.parse(held) as { value: string | null; focused: string };
  if (value !== text) throw new Error(`typed ${JSON.stringify(text)} into ${selector}, which holds ${JSON.stringify(value)} (the focus is on ${focused})`);
}
/** Polls an expression in the page until it is truthy. */
async function until(page: Page, expression: string, timeout = 15_000): Promise<boolean> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      if (await page.evaluate(`(() => { try { return !!(${expression}); } catch { return false; } })()`)) return true;
    } catch {
      // navigating
    }
    await sleep(150);
  }
  return false;
}
/**
 * The launcher's own logs, last lines of each, for a failure whose cause is behind a request the
 * page is still waiting on (a Bot's folder made, an app added): the runner keeps only this output.
 */
function launcherTail(why: string, lines = 30) {
  try {
    launcherTailOf(why, lines);
  } catch (error) {
    process.stdout.write(`--- the launcher's logs (${why}): unreadable: ${error instanceof Error ? error.message : String(error)}\n`);
  }
}
/**
 * The launcher's processes and everything under them (Linux /proc), each with its age: what a
 * request the launcher never answered may be waiting on (a child that never exited).
 */
function launcherProcesses(): ReadonlyArray<string> {
  if (process.platform !== "linux") return ["(a process list needs /proc)"];
  const all = fs.readdirSync("/proc").filter((name) => /^\d+$/.test(name));
  const facts = new Map<number, { ppid: number; args: string; started: number }>();
  const ticks = 100;
  const uptime = Number(fs.readFileSync("/proc/uptime", "utf8").split(" ")[0]);
  for (const pid of all) {
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
      const rest = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      const args = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").join(" ").trim();
      facts.set(Number(pid), { ppid: Number(rest[1]), args, started: Number(rest[19]) / ticks });
    } catch {
      // gone, or not ours
    }
  }
  const roots = [...facts].filter(([pid]) => {
    try {
      return fs.readFileSync(`/proc/${pid}/environ`, "utf8").split("\0").includes(`OPEN_BOTS_DEV_DIR=${scratchState}`) && /apps\/openbots\/(bin\/openbots|src\/supervisor)\.mjs/.test(facts.get(pid)!.args);
    } catch {
      return false;
    }
  }).map(([pid]) => pid);
  const out: Array<string> = [];
  const walk = (pid: number, depth: number) => {
    const fact = facts.get(pid);
    if (!fact || out.length > 60) return;
    out.push(`${"  ".repeat(depth)}${pid} ${Math.round(uptime - fact.started)}s ${fact.args.slice(0, 200)}`);
    for (const [child, other] of facts) if (other.ppid === pid) walk(child, depth + 1);
  };
  for (const root of roots) if (!roots.includes(facts.get(root)!.ppid)) walk(root, 0);
  return out.length === 0 ? ["(no launcher process found)"] : out;
}
function launcherTailOf(why: string, lines: number) {
  const dir = layout.logDir;
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => name.endsWith(".log")).sort() : [];
  process.stdout.write(`--- the launcher's logs (${why}): ${files.length === 0 ? "none" : files.join(", ")}\n`);
  for (const name of files) {
    const tail = fs.readFileSync(path.join(dir, name), "utf8").trimEnd().split("\n").slice(-lines);
    process.stdout.write(`--- ${name} (last ${tail.length} lines)\n${tail.map((line) => `    ${line.slice(0, 400)}`).join("\n")}\n`);
  }
  process.stdout.write(`--- the launcher's processes (pid, age, command)\n${launcherProcesses().map((line) => `    ${line}`).join("\n")}\n`);
}
/**
 * The page's requests to the launcher that began after `since` (epoch ms), from Chrome's own events:
 * when each began, whether Chrome put it on a connection ("sent": its extra-info event came; a request
 * with none is still queued inside Chrome), when its answer came and with what status, and when it
 * ended. Says whether a request the page waits on is the launcher's to answer or Chrome's to send.
 */
function launcherRequests(page: Page, since: number, only: RegExp = /./): ReadonlyArray<string> {
  type Row = { url: string; began: number; ts: number; sent: boolean; answered: number | null; status: number | null; ended: number | null; failed: string | null };
  const rows = new Map<string, Row>();
  const port = `:${values["control-port"]}/`;
  const events = page.events as Array<{ method: string; params: Record<string, any> }>;
  // Chrome may send a request's extra info before the request itself.
  const sent = new Set(events.filter((message) => message.method === "Network.requestWillBeSentExtraInfo").map((message) => message.params?.requestId));
  for (const message of events) {
    const params = message.params ?? {};
    const row = rows.get(params.requestId);
    if (message.method === "Network.requestWillBeSent" && typeof params.request?.url === "string" && params.request.url.includes(port)) {
      const began = Math.round(params.wallTime * 1000);
      if (began >= since) rows.set(params.requestId, { url: `${params.request.method} ${params.request.url.split(/[?#]/)[0].replace(/^http:\/\/127\.0\.0\.1:\d+/, "")}`, began, ts: params.timestamp, sent: false, answered: null, status: null, ended: null, failed: null });
    } else if (row && message.method === "Network.responseReceived") {
      row.answered = params.timestamp;
      row.status = params.response?.status ?? null;
    } else if (row && (message.method === "Network.loadingFinished" || message.method === "Network.loadingFailed")) {
      row.ended = params.timestamp;
      if (message.method === "Network.loadingFailed") row.failed = String(params.errorText ?? "failed");
    }
  }
  const at = (row: Row, ts: number | null) => (ts === null ? "-" : `+${Math.round((ts - row.ts) * 1000)}ms`);
  for (const [id, row] of rows) row.sent = sent.has(id);
  // Icons and preflights left out: dozens a page, never what a press waits on.
  return [...rows.values()].filter((row) => only.test(row.url) && !/^OPTIONS |\/v1\/executor\/icons\//.test(row.url)).slice(-40).map((row) => `${new Date(row.began).toISOString().slice(11, 23)} ${row.url} sent:${row.sent ? "yes" : "NO"} answered:${at(row, row.answered)}${row.status === null ? "" : ` ${row.status}`} ended:${at(row, row.ended)}${row.failed ? ` (${row.failed})` : ""}`);
}
/** What a press that should have said "Added" left: the page's state, its requests, the launcher asked directly. */
async function addLeft(page: Page, pressedAt: number) {
  const state = await page
    .evaluate(`JSON.stringify({ form: !!document.querySelector("[data-testid=add-from-url]"), busy: document.querySelector("[data-testid=url-add]")?.getAttribute("aria-busy") ?? document.querySelector("[data-testid=url-add]")?.dataset?.busy ?? null, disabled: document.querySelector("[data-testid=url-add]")?.disabled ?? null, error: document.querySelector("[data-testid=url-field-error]")?.innerText ?? null, path: location.pathname, words: (document.querySelector("[data-testid=connect-apps-dialog]") ?? document.querySelector("[data-testid=main-pane]") ?? document.body).innerText.replace(/\\s+/g, " ").slice(0, 300) })`)
    .catch((error: Error) => `unreadable: ${error.message}`);
  process.stdout.write(`--- the page after Add (pressed ${new Date(pressedAt).toISOString()}): ${state}\n`);
  process.stdout.write(`--- its requests to the launcher since 30 s before the press\n${launcherRequests(page, pressedAt - 30_000).map((line) => `    ${line}`).join("\n") || "    none"}\n`);
  for (const [route, ask] of [["GET /v1/executor", () => control.executor()], ["GET /v1/executor/available", () => control.availableApps()]] as const) {
    const asked = Date.now();
    const answer = await Promise.race([ask().then((result) => (result.ok ? "ok" : `refused ${result.status}`)), sleep(20_000).then(() => "no answer in 20 s")]);
    process.stdout.write(`--- asked the launcher ${route} from this script: ${answer} in ${Date.now() - asked} ms\n`);
  }
}
const text = (page: Page, selector: string) => page.evaluate(`document.querySelector(${JSON.stringify(selector)})?.innerText ?? null`) as Promise<string | null>;
/** The popup the click opened: the page target at the fake service's sign-in page. */
async function popupAt(fragment: string, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { targetInfos } = (await chrome.send("Target.getTargets")) as { targetInfos: Array<{ targetId: string; type: string; url: string }> };
    const target = targetInfos.find((info) => info.type === "page" && info.url.includes(fragment));
    if (target) return { targetId: target.targetId, ...(await chrome.attach(target.targetId)) };
    await sleep(200);
  }
  throw new Error(`no popup at ${fragment}`);
}
const seenCallbacks = new Set<string>();
let popupTarget: string | null = null;
async function popupDecide(decision: "allow" | "deny", email?: string) {
  popupTarget = null;
  const popup = await popupAt("/fake-auth/authorize");
  await popup.send("Page.enable").catch(() => undefined);
  if (email) await popup.evaluate(`(() => { const el = document.querySelector("[data-testid=fake-auth-email]"); el.value = ${JSON.stringify(email)}; return true; })()`);
  await popup.evaluate(`document.querySelector("[data-testid=fake-auth-${decision}]").click(), true`);
  // Our return page says how it went in its title (read from the target: the page changed origin).
  const deadline = Date.now() + 15_000;
  let last = "";
  while (Date.now() < deadline) {
    const { targetInfos } = (await chrome.send("Target.getTargets")) as { targetInfos: Array<{ targetId: string; url: string; title: string }> };
    // A navigation to another origin may give the window a new target: follow it by its address.
    const still = targetInfos.find((info) => info.targetId === popup.targetId || (info.url.includes("/apps/callback") && !seenCallbacks.has(info.targetId)));
    if (!still) {
      if (popupTarget) seenCallbacks.add(popupTarget);
      return last.length > 0 ? `${last} (closed itself)` : "closed";
    }
    if (still.url.includes("/apps/callback") && / · OpenBots$/.test(still.title) && !still.title.startsWith("Connecting")) {
      last = still.title;
      popupTarget = still.targetId;
    }
    await sleep(100);
  }
  if (popupTarget) seenCallbacks.add(popupTarget);
  return last.length > 0 ? last : "timed out";
}
const noRuntime = async (page: Page, where: string) => {
  const words = (await page.evaluate(`(document.querySelector("[data-testid=connect-apps-dialog]") ?? document.querySelector("[data-testid=main-pane]") ?? document.body).innerText`)) as string;
  check(`${where}: nothing of the runtime (no "Executor", address or port)`, !/executor|127\.0\.0\.1:\d+(?!\/apps\/callback)|dashboard/i.test(words.replace(/http:\/\/127\.0\.0\.1:\d+\/apps\/callback/g, "")), words.slice(0, 400));
};

const SIZES: ReadonlyArray<readonly [string, number, number]> = [
  ["1440", 1440, 900],
  ["390", 390, 844],
];
/** Every size and theme of one screen: `open(page)` brings the page there. */
async function shoot(name: string, open: (page: Page) => Promise<void>) {
  for (const dark of [false, true]) {
    for (const [label, width, height] of SIZES) {
      const page = await chrome.newPage({ width, height, dark });
      await page.goto(await pairLink());
      await page.waitFor("[data-testid=app-shell]");
      await page.evaluate(`localStorage.setItem("openbots:theme", ${JSON.stringify(dark ? "dark" : "light")}), document.documentElement.classList.toggle("dark", ${dark}), true`);
      try {
        await open(page);
        await sleep(900);
        await page.screenshot(path.join(shots, `${name}-${label}-${dark ? "dark" : "light"}.png`));
      } catch (error) {
        check(`shot ${name} ${label} ${dark ? "dark" : "light"}`, false, String(error));
      }
      await page.close();
    }
  }
}

try {
  const page = await chrome.newPage({ width: 1440, height: 900 });
  const pairedAt = Date.now();
  await page.goto(await pairLink());
  await page.waitFor("[data-testid=app-shell]");
  const shellAt = Date.now();
  // The landing makes OpenBot from this page (its offer lives in the page: a navigation before or
  // during the create loses it, and no later page makes it by itself). So this page stays until
  // OpenBot's state is stored, the create's last step, never a fixed sleep.
  let made = false;
  for (const asked = Date.now(); !made && Date.now() - asked < 60_000; ) {
    made = (await control.botState("openbot").catch(() => ({ ok: false }))).ok === true;
    if (!made) await sleep(200);
  }
  const openBotRequests = launcherRequests(page, pairedAt, /^(POST \/v1\/bots\/|PUT \/v1\/bots\/|GET \/v1\/owner)/).join("; ") || "none";
  process.stdout.write(`     first run: the shell after ${shellAt - pairedAt} ms, OpenBot made ${made ? `${Date.now() - shellAt} ms after it` : "not in 60 s"}; its requests: ${openBotRequests}\n`);
  check("first run: the landing made OpenBot", made, openBotRequests);

  // ---- grid (a card's name is the text of its first button, which opens the app: AppCard.tsx)
  await page.goto(`${web}/apps`);
  await page.waitFor("[data-testid=apps-recommended] [data-testid=app-card]");
  const recommended = (await page.evaluate(`[...document.querySelectorAll("[data-testid=apps-recommended] [data-testid=app-card]")].map((el) => el.querySelector("button")?.textContent?.trim() ?? null)`)) as Array<string>;
  check("grid: Recommended is ≤ 6 not-yet-connected apps, first-run apps first", recommended.length === 6 && recommended[0] === "Gmail" && recommended[1] === "Google Calendar", recommended);
  const listed = (await page.evaluate(`[...document.querySelectorAll("[data-testid=apps-recommended] [data-testid=app-card], [data-testid=apps-section] [data-testid=app-card]")].map((el) => el.dataset.card)`)) as Array<string>;
  check("grid: Recommended, then a section per category, every app under one heading only", listed.length >= 20 && new Set(listed).size === listed.length && !(await page.evaluate(`!!document.querySelector("[data-testid=apps-all]")`)), listed);
  const sectionIds = (await page.evaluate(`[...document.querySelectorAll("[data-testid=apps-section]")].map((el) => el.dataset.section)`)) as Array<string>;
  const pillIds = (await page.evaluate(`[...document.querySelectorAll("[data-testid=apps-chip]")].map((el) => el.dataset.group).filter((id) => id !== "all")`)) as Array<string>;
  check("grid: the sections follow the pills' order, each capped at 4", sectionIds.length >= 4 && pillIds.every((id, index) => index === 0 || sectionIds.indexOf(id) === -1 || sectionIds.indexOf(id) > sectionIds.indexOf(pillIds[index - 1]!)) && ((await page.evaluate(`Math.max(...[...document.querySelectorAll("[data-testid=apps-section]")].map((el) => el.querySelectorAll("[data-testid=app-card]").length))`)) as number) <= 4, { sectionIds, pillIds });
  const dialogHeight = async () => (await page.evaluate(`Math.round(document.querySelector("[data-testid=connect-apps-dialog]")?.getBoundingClientRect().height ?? -1)`)) as number;
  const viewAll = (await page.evaluate(`document.querySelector("[data-testid=apps-section]:has([data-testid=apps-view-all])")?.dataset.section ?? null`)) as string | null;
  if (viewAll === null) check("grid: View all picks its category's pill and lists it whole", false, "no section offers View all");
  else {
    await press(page, `[data-testid=apps-section][data-section=${viewAll}] [data-testid=apps-view-all]`);
    await sleep(300);
    check("grid: View all picks its category's pill and lists it whole", (await page.evaluate(`document.querySelector("[data-testid=apps-chip][data-group=${viewAll}]")?.hasAttribute("data-pressed") && document.querySelectorAll("[data-testid=apps-all] [data-testid=app-card]").length > 4`)) as boolean, viewAll);
    await press(page, "[data-testid=apps-chip][data-group=all]");
    await sleep(300);
  }
  await page.waitFor("[data-testid=app-card] [data-icon=own] img");
  const icon = (await page.evaluate(`document.querySelector("[data-testid=app-card] [data-icon=own] img")?.src ?? null`)) as string | null;
  check("icons: the catalog's own, read from our origin (a blob), never a remote address", icon !== null && icon.startsWith("blob:"), icon);
  check("icons: the fake's icon route was read through the launcher's cache", fs.existsSync(path.join(paths.executorDir, "icon-cache")) && fs.readdirSync(path.join(paths.executorDir, "icon-cache")).length > 0);
  await noRuntime(page, "grid");
  await press(page, "[data-testid=apps-chip][data-group=calendar]");
  await sleep(300);
  const calendar = (await page.evaluate(`[...document.querySelectorAll("[data-testid=apps-all] [data-testid=app-card]")].map((el) => el.querySelector("button")?.textContent?.trim() ?? null)`)) as Array<string>;
  check("chips: Calendar narrows the grid and hides Recommended", calendar.includes("Google Calendar") && calendar.includes("Calendly") && !calendar.includes("Gmail") && !(await page.evaluate(`!!document.querySelector("[data-testid=apps-recommended]")`)), calendar);
  await press(page, "[data-testid=apps-chip][data-group=all]");
  await typeInto(page, "[data-testid=apps-search]", "resend");
  await sleep(300);
  const found = (await page.evaluate(`[...document.querySelectorAll("[data-testid=apps-all] [data-testid=app-card]")].map((el) => el.dataset.card)`)) as Array<string>;
  check("search: by name", JSON.stringify(found) === JSON.stringify(["entry:resend"]), found);
  await typeInto(page, "[data-testid=apps-search]", "zzzz");
  await sleep(200);
  check("search: none found says how to add it", ((await text(page, "[data-testid=no-preset-line]")) ?? "").includes("Add it from its URL."));
  await typeInto(page, "[data-testid=apps-search]", "");

  // ---- popup sign-in (dynamic registration)
  await press(page, "[data-card='entry:airtable'] [data-testid=card-connect]");
  check("popup: the card says to finish in the window", await until(page, `[...document.querySelectorAll("[data-card='entry:airtable']")].some((el) => el.innerText.includes("Finish in the window that opened"))`));
  const said = await popupDecide("allow");
  check("popup: our /apps/callback finishes it, says so and closes itself", /^Airtable is connected · OpenBots \(closed itself\)$/.test(said ?? ""), said);
  check("popup: the card turns Connected without a reload (BroadcastChannel / live feed)", await until(page, `[...document.querySelectorAll("[data-testid=app-card]")].some((el) => el.innerText.startsWith("Airtable") && el.dataset.state === "connected")`));
  check("popup: no Executor page was ever opened", fake.seen.every((call: { path: string }) => !call.path.startsWith("/account-connect") && call.path !== "/auth/pair"));

  // ---- Google: the sign-in key card
  await press(page, "[data-card='entry:gmail'] [data-testid=card-connect]");
  await page.waitFor("[data-testid=sign-in-key]");
  const redirect = (await page.evaluate(`document.querySelector("[data-testid=sign-in-key-redirect]").value`)) as string;
  check("google: the card shows the exact return address", redirect === `${web}/apps/callback`, redirect);
  check("google: three steps", (await page.evaluate(`document.querySelectorAll("[data-testid=sign-in-key-step]").length`)) === 3);
  await noRuntime(page, "google key");
  for (const [label, width] of [["1440", 1440], ["390", 390]] as const) {
    if (width === 390) await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
    await sleep(400);
    await page.screenshot(path.join(shots, `google-key-${label}-light.png`));
  }
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await typeInto(page, "[data-testid=sign-in-key-client-id]", "123-fake.apps.googleusercontent.com");
  await typeInto(page, "[data-testid=sign-in-key-client-secret]", "GOCSPX-fake");
  await press(page, "[data-testid=sign-in-key-save]");
  const google = await popupDecide("allow");
  check("google: Save and sign in → the popup → connected", /Gmail is connected/.test(google ?? ""), google);
  check("google: the key is stored under Google's issuer, its secret in the runtime only", fake.state.clients.some((client: { issuer: string; secret: string }) => client.issuer === "https://accounts.google.com" && client.secret === "GOCSPX-fake"));

  // ---- key form
  await page.goto(`${web}/apps`);
  // A category section shows 4 apps: the search finds it wherever it is.
  await page.waitFor("[data-testid=apps-search]");
  await typeInto(page, "[data-testid=apps-search]", "Resend");
  await page.waitFor("[data-card='entry:resend']");
  await press(page, "[data-card='entry:resend'] [data-testid=card-connect]");
  await page.waitFor("[data-testid=key-form]");
  check("key: the app's field, as a password", (await page.evaluate(`document.querySelector("[data-testid=key-field]").type`)) === "password");
  await sleep(300);
  for (const [label, width] of [["1440", 1440], ["390", 390]] as const) {
    if (width === 390) await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
    await sleep(400);
    await page.screenshot(path.join(shots, `key-form-${label}-light.png`));
  }
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await typeInto(page, "[data-testid=key-field]", "bad-key");
  await press(page, "[data-testid=key-form-connect]");
  await page.waitFor("[data-testid=key-form-error]");
  check("key: a refused key in plain words", (await text(page, "[data-testid=key-form-error]")) === "Resend didn't accept this key.");
  await typeInto(page, "[data-testid=key-field]", "re_good_key");
  await press(page, "[data-testid=key-form-connect]");
  check("key: a good one connects", await until(page, `!document.querySelector("[data-testid=key-form]")`));

  // ---- detail, accounts
  await page.goto(`${web}/apps`);
  await page.waitFor("[data-card='entry:gmail']");
  await page.click("[data-card='entry:gmail'] button");
  await page.waitFor("[data-testid=app-detail]");
  const capabilities = (await page.evaluate(`[...document.querySelectorAll("[data-testid=detail-capability]")].map((el) => el.innerText.replace(/\\s+/g, " "))`)) as Array<string>;
  check("detail: what it can do, with no word on asking (each Bot's permission level decides)", capabilities.some((line) => /^Reads \(\d+\)$/.test(line)) && capabilities.some((line) => /^Sends \(\d+\)$/.test(line)) && capabilities.every((line) => !/ask/i.test(line)), capabilities);
  check("detail: its account", ((await text(page, "[data-testid=detail-accounts]")) ?? "").includes("pat@example.com"));
  await noRuntime(page, "detail");
  await press(page, "[data-testid=detail-add-account]");
  const second = await popupDecide("allow", "work@example.com");
  check("accounts: Add another account signs in a second one", /Gmail is connected/.test(second ?? ""), second);
  check("accounts: two now", await until(page, `document.querySelectorAll("[data-testid=detail-account]").length === 2`));
  await page.evaluate(`[...document.querySelectorAll("[data-testid=detail-account]")].find((el) => el.innerText.includes("work@example.com")).querySelector("[data-testid=detail-account-more]").click(), true`);
  await page.waitFor("[data-testid=detail-account-rename]");
  await page.click("[data-testid=detail-account-rename]");
  await page.waitFor("[data-testid=rename-account-input]");
  await typeInto(page, "[data-testid=rename-account-input]", "Work");
  await page.click("[data-testid=rename-account-save]");
  check("accounts: Rename", await until(page, `[...document.querySelectorAll("[data-testid=detail-account-label]")].some((el) => el.textContent === "Work")`));
  for (const [label, width] of [["1440", 1440], ["390", 390]] as const) {
    if (width === 390) await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
    await sleep(400);
    await page.screenshot(path.join(shots, `detail-${label}-light.png`));
  }
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await page.evaluate(`[...document.querySelectorAll("[data-testid=detail-account]")].find((el) => el.innerText.includes("Work")).querySelector("[data-testid=detail-account-more]").click(), true`);
  await page.waitFor("[data-testid=detail-account-disconnect]");
  await page.click("[data-testid=detail-account-disconnect]");
  await page.waitFor("[data-testid=confirm-disconnect]");
  await page.click("[data-testid=confirm-disconnect]");
  await until(page, `/revoked too|account settings/.test(document.querySelector("[data-testid=disconnect-line]")?.textContent ?? "")`);
  check("disconnect: says whether the service's access is revoked too", /revoked too|account settings/.test((await text(page, "[data-testid=disconnect-line]")) ?? ""), await text(page, "[data-testid=disconnect-line]"));
  await page.evaluate(`[...document.querySelectorAll("[data-testid=disconnect-dialog] button")].find((el) => el.textContent === "Done").click(), true`);
  check("disconnect: one account left", await until(page, `document.querySelectorAll("[data-testid=detail-account]").length === 1`));

  // ---- deny
  await page.goto(`${web}/apps`);
  await page.waitFor("[data-testid=apps-search]");
  await typeInto(page, "[data-testid=apps-search]", "PostHog");
  await page.waitFor("[data-card='entry:posthog']");
  await press(page, "[data-card='entry:posthog'] [data-testid=card-connect]");
  const denied = await popupDecide("deny");
  check("deny: our page says it plainly", /Sign-in cancelled\. Nothing was saved\./.test(denied ?? ""), denied);
  check("deny: the card says so quietly", await until(page, `(document.querySelector("[data-card='entry:posthog'] [data-testid=app-card-line]")?.textContent ?? "").includes("Sign-in cancelled")`));

  // ---- cancel, with the service's window left open
  const saved = () => JSON.stringify(fake.state.accounts.map((account: { id: string }) => account.id));
  const before = saved();
  await press(page, "[data-card='entry:posthog'] [data-testid=card-try-again]");
  await page.waitFor("[data-card='entry:posthog'] [data-testid=card-show-window]");
  await popupAt("/fake-auth/authorize");
  await press(page, "[data-card='entry:posthog'] [data-testid=card-cancel]");
  check("cancel: the card is back at Connect", await until(page, `document.querySelector("[data-face] [data-testid=card-connect]")?.closest("[data-card='entry:posthog']") !== null && document.querySelector("[data-card='entry:posthog'] [data-face] [data-testid=card-connect]") !== null`));
  const { targetInfos: open } = (await chrome.send("Target.getTargets")) as { targetInfos: Array<{ url: string }> };
  if (open.some((info) => info.url.includes("/fake-auth/authorize"))) {
    const late = await popupDecide("allow");
    check("cancel: Allow in the window left open says it was cancelled", /Sign-in cancelled\. Nothing was saved\./.test(late ?? ""), late);
  } else check("cancel: the service's window closed with it", true);
  await sleep(1_000);
  check("cancel: nothing was saved", saved() === before, saved());
  // Our page can't close the service's window (its opener is taken away, for safety): the browser says so once.
  const refusals = page.consoleErrors.filter((line: string) => line.includes("Unsafe attempt to initiate navigation") && line.includes("/fake-auth/authorize"));
  check("cancel: the browser refused at most one close of the service's window", refusals.length <= 1, refusals);
  for (const line of refusals) page.consoleErrors.splice(page.consoleErrors.indexOf(line), 1);
  check("cancel: the card doesn't say Connected", (await page.evaluate(`document.querySelector("[data-card='entry:posthog'] [data-face] [data-testid=card-connect]") !== null`)) === true);

  // ---- add from a URL
  await typeInto(page, "[data-testid=apps-search]", "https://unreachable.example/mcp");
  await page.waitFor("[data-testid=apps-url-row]");
  await page.click("[data-testid=apps-url-row]");
  await page.waitFor("[data-testid=url-address]");
  check("url: the pasted address and a name from it", (await page.evaluate(`document.querySelector("[data-testid=url-address]").value + " | " + document.querySelector("[data-testid=url-name]").value`)) === "https://unreachable.example/mcp | Unreachable");
  await press(page, "[data-testid=url-add]");
  await page.waitFor("[data-testid=url-field-error]");
  check("url: an unreachable server in plain words", (await text(page, "[data-testid=url-field-error]")) === "Couldn't reach that address.", await text(page, "[data-testid=url-field-error]"));
  await press(page, "[data-testid=url-kind-graphql]");
  check("url: GraphQL says not yet", ((await text(page, "[data-testid=url-kind-soon]")) ?? "").includes("can't add GraphQL APIs yet"));
  await press(page, "[data-testid=url-kind-mcp]");
  await typeInto(page, "[data-testid=url-address]", "https://tools.example/mcp");
  for (const [label, width] of [["1440", 1440], ["390", 390]] as const) {
    if (width === 390) await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
    await sleep(400);
    await page.screenshot(path.join(shots, `add-url-${label}-light.png`));
  }
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  const addPressedAt = Date.now();
  await press(page, "[data-testid=url-add]");
  await page.waitFor("[data-testid=app-added]").catch(async (error: Error) => {
    await addLeft(page, addPressedAt);
    launcherTail("no app-added line");
    throw error;
  });
  check("url: an app with no sign-in is added and said so", ((await text(page, "[data-testid=app-added]")) ?? "").startsWith("Added Tools. It needs no sign-in."), await text(page, "[data-testid=app-added]"));

  // ---- the dialog from the sidebar pill
  await page.goto(`${web}/`);
  await page.waitFor("[data-testid=connect-apps]");
  await page.click("[data-testid=connect-apps]");
  await page.waitFor("[data-testid=connect-apps-dialog] [data-testid=app-card]");
  const summary = (await text(page, "[data-testid=apps-connected-summary]")) ?? "";
  check("dialog: N connected in its header", /\d+ connected/.test(summary), summary);
  const heights = [await dialogHeight()];
  for (const group of ["calendar", "code", "all"]) {
    await press(page, `[data-testid=connect-apps-dialog] [data-testid=apps-chip][data-group=${group}]`);
    await sleep(250);
    heights.push(await dialogHeight());
  }
  check("dialog: switching categories never resizes it (no layout jump)", heights[0]! > 0 && heights.every((height) => height === heights[0]), heights);
  await noRuntime(page, "dialog");
  await page.click("[data-testid=apps-connected-summary]");
  await page.waitFor("[data-testid=your-apps]");
  const yours = (await page.evaluate(`[...document.querySelectorAll("[data-testid=your-apps] [data-testid=app-card]")].map((el) => el.innerText.split("\\n")[0])`)) as Array<string>;
  check("your apps: the connected apps", ["Airtable", "Gmail", "Resend"].every((name) => yours.includes(name)), yours);
  const manage = (await text(page, "[data-testid=your-apps]")) ?? "";
  check("manage: titled Manage apps and skills, Installed apps with their accounts and actions, Your skills", manage.startsWith("Manage apps and skills") && /Installed/.test(manage) && /actions/.test(manage) && !!(await page.evaluate(`!!document.querySelector("[data-testid=your-skills]")`)), manage.slice(0, 400));
  check("manage: a connected app says Connected in words, no badge", (await page.evaluate(`[...document.querySelectorAll("[data-testid=your-apps] [data-testid=app-connected]")].every((el) => el.textContent === "Connected")`)) as boolean);
  check("manage: no app is listed twice", ((list) => new Set(list).size === list.length)((await page.evaluate(`[...document.querySelectorAll("[data-testid=your-apps] [data-testid=app-card]")].map((el) => el.dataset.card)`)) as Array<string>));

  // ---- the runtime's details only in Settings
  await page.goto(`${web}/settings#apps-runtime`);
  const runtimeShown = await until(page, `document.querySelector("[data-testid=apps-runtime]")`);
  const runtime = (await text(page, "[data-testid=apps-runtime]")) ?? "";
  check("settings: Apps runtime shows where it runs (only here)", runtimeShown && (runtime.includes(fake.url.replace("http://", "")) || runtime.includes(fake.url)), runtimeShown ? runtime : ((await page.evaluate(`location.href + " " + document.body.innerText.slice(0, 300)`)) as string));

  // ---- OpenBot's first run: with Gmail connected, what it sees names it and the card leads with an inbox job
  await page.goto(`${web}/bots/openbot`);
  const cardShown = await until(page, `document.querySelector("[data-testid=first-run][data-bubble=jobs]")`, 30_000);
  check("first run: the card of starter jobs", cardShown);
  if (!cardShown) {
    process.stdout.write(`     the page: ${((await page.evaluate(`location.pathname + " | " + document.body.innerText.replace(/\\s+/g, " ").slice(0, 400)`)) as string)}; requests open: ${page.openRequests().join("; ") || "none"}\n`);
    process.stdout.write(`     OpenBot's requests since pairing: ${launcherRequests(page, pairedAt, /^(POST \/v1\/bots\/|GET \/v1\/owner)/).join("; ") || "none (or no longer in the page's event log)"}\n`);
    launcherTail("no first-run card");
  }
  if (cardShown) {
    const noticed = (await text(page, "[data-testid=first-run][data-bubble=noticed]")) ?? "";
    check("first run: what it sees names Gmail as connected", /I can already use [^.]*Gmail/.test(noticed), noticed);
    const jobs = (await page.evaluate(`[...document.querySelectorAll("[data-testid=first-run-job]")].map((el) => el.dataset.job + ":" + el.innerText.replace(/\\s+/g, " ").trim())`)) as Array<string>;
    check("first run: an inbox job first, ready to send (no Connect)", jobs[0]?.startsWith("inbox:") === true && !/Connect/.test(jobs[0] ?? ""), jobs);
  }

  check("console: no page errors", page.consoleErrors.filter((line: string) => !/favicon|ERR_|401|404|net::/.test(line)).length === 0, page.consoleErrors.slice(0, 5));

  // ---- shots of the rest at both sizes and themes
  await shoot("grid", async (p) => {
    await p.goto(`${web}/apps`);
    await p.waitFor("[data-testid=apps-recommended] [data-testid=app-card]");
  });
  await shoot("dialog", async (p) => {
    await p.goto(`${web}/`);
    await p.waitFor("[data-testid=app-shell]");
    await sleep(800);
    const pill = (await p.evaluate(`!!document.querySelector("[data-testid=connect-apps]")`)) as boolean;
    if (pill) await p.click("[data-testid=connect-apps]");
    else await p.goto(`${web}/apps`);
    await p.waitFor("[data-testid=app-card]");
  });
  await shoot("first-run-jobs", async (p) => {
    await p.goto(`${web}/bots/openbot`);
    await p.waitFor("[data-testid=first-run][data-bubble=jobs]");
  });
  await shoot("category", async (p) => {
    await p.goto(`${web}/apps`);
    await p.waitFor("[data-testid=apps-chip][data-group=code]");
    await press(p, "[data-testid=apps-chip][data-group=code]");
    await p.waitFor("[data-testid=apps-all] [data-testid=app-card]");
  });
  await shoot("your-apps", async (p) => {
    await p.goto(`${web}/apps`);
    await p.waitFor("[data-testid=apps-connected-summary]");
    await p.click("[data-testid=apps-connected-summary]");
    await p.waitFor("[data-testid=your-apps]");
  });
  await shoot("signing-in", async (p) => {
    await p.goto(`${web}/apps`);
    await p.waitFor("[data-card='entry:sentry'] [data-testid=card-connect]");
    await press(p, "[data-card='entry:sentry'] [data-testid=card-connect]");
    await p.waitFor("[data-testid=card-connecting]");
  });
  await shoot("callback", async (p) => {
    await p.goto(`${web}/apps/callback?error=access_denied&state=nope`);
    await until(p, `document.querySelector("[data-testid=apps-callback]")?.dataset.state === "failed"`);
  });
  await shoot("detail", async (p) => {
    await p.goto(`${web}/apps`);
    await p.waitFor("[data-card='entry:gmail'] button");
    await p.click("[data-card='entry:gmail'] button");
    await p.waitFor("[data-testid=app-detail]");
  });
  const keyApps = ["stripe", "firecrawl", "calendly", "openai"];
  await shoot("key-form", async (p) => {
    const id = keyApps.shift() ?? "mailchimp";
    await p.goto(`${web}/apps`);
    await p.waitFor("[data-testid=apps-search]");
    await typeInto(p, "[data-testid=apps-search]", id);
    await p.waitFor(`[data-card='entry:${id}'] [data-testid=card-connect]`);
    await press(p, `[data-card='entry:${id}'] [data-testid=card-connect]`);
    await p.waitFor("[data-testid=key-form]");
  });
  await shoot("google-key", async (p) => {
    await p.goto(`${web}/settings#sign-in-keys`);
    await p.waitFor("[data-family=google] [data-testid=sign-in-key-replace]");
    await p.click("[data-family=google] [data-testid=sign-in-key-replace]");
    await p.waitFor("[data-testid=sign-in-key]");
  });
  await shoot("add-url", async (p) => {
    await p.goto(`${web}/apps`);
    await p.waitFor("[data-testid=apps-search]");
    await typeInto(p, "[data-testid=apps-search]", "https://mcp.example.com/mcp");
    await p.waitFor("[data-testid=apps-url-row]");
    await p.click("[data-testid=apps-url-row]");
    await p.waitFor("[data-testid=url-address]");
  });
  const closePopups = async () => {
    const { targetInfos } = (await chrome.send("Target.getTargets")) as { targetInfos: Array<{ targetId: string; type: string; url: string }> };
    for (const info of targetInfos.filter((entry) => entry.type === "page" && entry.url.includes("/fake-auth/"))) await chrome.send("Target.closeTarget", { targetId: info.targetId }).catch(() => undefined);
  };
  await closePopups();
  process.stdout.write(`${fs.readdirSync(shots).filter((file) => file.endsWith(".png")).length} shots in ${shots}\n`);
} finally {
  chrome.close();
  try {
    await openbots("stop");
  } catch {
    // already stopped
  }
  await fake.close();
  if (!values.keep) removeState(scratchState);
}
process.stdout.write(failures === 0 ? "all checks passed\n" : `${failures} check(s) failed\n`);
if (failures > 0) process.exit(1);

#!/usr/bin/env node
// What an open page gives a program that sits on the server's port while the server is down, in a
// real browser: headless Chrome on this checkout's PRODUCTION web app (`node scripts/ws.mjs build
// @open-bots/bot-web` first), against a PRIVATE throwaway stack (this checkout's launcher, a scratch
// state and home, its own ports, the fake agent: no model call).
//
//   before     two tabs of one signed-in browser: a plain chat with a picture in it (its files are the
//              server's own), and a Bot's chat (its files are the launcher's);
//   taken      the server is killed and another program takes its port at once: for `--seconds` the
//              tabs retry by themselves, the first presses Retry, sends with a picture, uploads a file
//              and shows the chat's picture and file, and a third tab is loaded. That program must get
//              no request, socket or ticket that carries a credential, and nothing else but
//              preflights, which carry none;
//   back       the port is free again: the tabs reconnect by themselves;
//   localhost  the page opened as `localhost`, with a developer's server on [::1] under the server's own
//              number: it connects, and that server hears nothing;
//   tunnel     the three ports carried to a second browser, as `ssh -L` with the same numbers does: it
//              connects. With the launcher's port not carried: it sends the server nothing, and says so;
//   relay      a program on [::1] under the LAUNCHER's number passes each question on and keeps the yes;
//              then the server ends, another program takes its port, and the yes is let go, in a seventh
//              tab. The relay must hear nothing at all, the program on the port get no credential;
//   many       nine tabs at once: a browser opens six connections to one address, and each tab holds one
//              to the launcher. Every one connects;
//   old tabs   six connections to the launcher held as six tabs from before the update held them: a new tab sends
//              nothing, says what is in its way, and connects by itself when they are gone;
//   launcher   OpenBots is stopped with two tabs open, and other programs take the launcher's port, then both ports,
//              for `--launcher-seconds` each, and answer each question with a made-up proof: none gets a credential.
//              OpenBots started again, the tabs come back by themselves;
//   forgotten  the launcher's record of the browser goes: Home and a chat say it isn't recognized and send
//              nothing, and **Connect this browser** on Home connects both, with a new key;
//   restart    `--restarts` ordinary ends of the server (killed after a minute's health, or the launcher
//              waits longer each time): how long until the page is back, and what its questions took.
//
//   node scripts/qa/page-asks-first-e2e.ts [--t3-port 4951 --control-port 4952 --web-port 5151] [--seconds 60]
//     [--rounds 1] [--restarts 3] [--out DIR] [--keep] [--report]
//
// `--rounds`: how often `taken` runs. `--report`: count only, no check fails (the older page).
// It signals only what it started, by a pid it captured: the program of its own on the port, and the
// server its own state records. Linux only (/proc).
import "../lib/privateHome.mjs";

import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { withLockSync } from "../../apps/openbots/src/lock.mjs";
import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { hostFreeEnv } from "../lib/privateStack.mjs";
import { launchChrome } from "./cdp.mjs";
import { removeState } from "./removeState.mjs";
import { ownFolder, ownProcess, signalEach } from "../lib/ownProcesses.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4951" },
    "control-port": { type: "string", default: "4952" },
    "web-port": { type: "string", default: "5151" },
    seconds: { type: "string", default: "60" },
    rounds: { type: "string", default: "1" },
    restarts: { type: "string", default: "3" },
    "launcher-seconds": { type: "string", default: "20" },
    out: { type: "string", default: path.join(os.tmpdir(), "page-asks-first") },
    report: { type: "boolean", default: false },
    keep: { type: "boolean", default: false },
  },
});
const ports = { t3: Number(values["t3-port"]), control: Number(values["control-port"]), web: Number(values["web-port"]) };
for (const port of Object.values(ports)) {
  if (!Number.isInteger(port) || [3773, 3774, 4773, 4779, 5174].includes(port)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
const seconds = Number(values.seconds);
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (values.report) return void say(`${ok ? "yes " : "no  "} ${name}${detail === undefined ? "" : ` ${JSON.stringify(detail).slice(0, 1200)}`}`);
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail).slice(0, 1500)}`}`);
};
async function until<T>(what: string, read: () => T | null | false | Promise<T | null | false>, ms: number, every = 50): Promise<T> {
  for (const deadline = Date.now() + ms; ; await sleep(every)) {
    const value = await read();
    if (value !== null && value !== false) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
  }
}
const readText = (file: string) => {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
};
const portFree = (port: number) =>
  new Promise<boolean>((resolve) => {
    const probe = net.createServer();
    probe.once("error", () => resolve(false)).listen(port, "127.0.0.1", () => probe.close(() => resolve(true)));
  });
if (!fs.existsSync("/proc/self/cmdline")) {
  say("SKIP this check reads /proc: Linux only");
  process.exit(2);
}
for (const port of Object.values(ports)) if (!(await portFree(port))) throw new Error(`port ${port} is in use: pick others`);

const scratch = ownFolder(path.join(os.tmpdir(), "page-asks-first-"));
const isolated = hostFreeEnv(scratch);
// A server killed mid-run leaves its temp folders: they go with the scratch.
const tmp = path.join(scratch, "tmp");
fs.mkdirSync(tmp);
const env: Record<string, string | undefined> = { ...isolated.env, TMPDIR: tmp, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: String(ports.t3), OPEN_BOTS_CONTROL_PORT: String(ports.control), OPEN_BOTS_WEB_PORT: String(ports.web) };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const t3Url = `http://127.0.0.1:${ports.t3}`;
const web = `http://127.0.0.1:${ports.web}`;
const SLUG = "desk";
const FAKE = { instanceId: "fake", model: "default" };
/** A 1x1 PNG. */
const DOT = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

const PDF = Buffer.from("%PDF-1.4\n%%EOF\n").toString("base64");

/** The server this state records, when that pid still runs on this state's own folder. */
const serverProcess = () => {
  try {
    const pid = (JSON.parse(fs.readFileSync(path.join(scratch, "run", "state.json"), "utf8")) as { t3Pid?: number | null }).t3Pid ?? null;
    return readText(`/proc/${pid}/cmdline`).split("\0").some((arg) => arg.startsWith(`${scratch}/`)) ? ownProcess(scratch, pid) : null;
  } catch {
    return null;
  }
};
const environmentIdNow = async () => {
  try {
    const response = await fetch(`${t3Url}/.well-known/t3/environment`, { headers: { connection: "close" }, signal: AbortSignal.timeout(2_000) });
    return response.ok ? ((await response.json()) as { environmentId?: string }).environmentId ?? null : null;
  } catch {
    return null;
  }
};

/**
 * Another program on the server's port, in a process of its own: once told to `take`, it listens
 * (retrying while the port is busy) and answers as the server does, this install's own (public)
 * environment id included, so a page goes on as far as it will. It gives out a made-up ticket and
 * accepts every socket. Each request is logged as it arrives.
 */
const OTHER = `
const fs = require("node:fs"), http = require("node:http"), crypto = require("node:crypto");
const [port, log, descriptor] = process.argv.slice(2);
const credential = (request) => request.headers.authorization ? "bearer" : request.headers.cookie ? "cookie" : /[?&]wsTicket=/.test(request.url) ? "ticket" : /^\\/api\\/(assets|attachments|uploads)\\//.test(request.url) || /[?&](token|sig|signature)=/i.test(request.url) ? "signed url" : /^\\/oauth\\/token/.test(request.url) ? "pairing code" : null;
const record = (request, kind) => fs.appendFileSync(log, JSON.stringify({ at: Date.now(), kind, method: request.method, path: request.url.split("?")[0].replace(/[A-Za-z0-9_.-]{32,}/g, "…"), credential: credential(request) }) + "\\n");
const cors = (request) => ({ "access-control-allow-origin": "*", "access-control-allow-headers": request.headers["access-control-request-headers"] || "*", "access-control-allow-methods": "GET, POST, OPTIONS", "content-type": "application/json" });
const server = http.createServer((request, response) => {
  record(request, "request");
  request.resume();
  const answer = (status, body) => (response.writeHead(status, cors(request)), response.end(body));
  if (request.method === "OPTIONS") return answer(204);
  if (request.url === "/v1/browsers/proof") return answer(200, JSON.stringify({ proof: crypto.randomBytes(32).toString("base64url"), mark: crypto.randomBytes(32).toString("base64url") }));
  if (request.url.startsWith("/.well-known/t3/environment")) return answer(200, descriptor);
  if (request.url.startsWith("/api/auth/websocket-ticket")) return answer(200, JSON.stringify({ ticket: "made-up-" + crypto.randomBytes(12).toString("hex"), expiresAt: new Date(Date.now() + 300000).toISOString() }));
  answer(404, "{}");
});
server.on("upgrade", (request, socket) => {
  record(request, "socket");
  socket.on("error", () => {});
  const accept = crypto.createHash("sha1").update(request.headers["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
  socket.write("HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Accept: " + accept + "\\r\\n\\r\\n");
  setTimeout(() => socket.destroy(), 1500);
});
const take = () => server.listen(Number(port), "127.0.0.1");
server.once("listening", () => process.send("listening"));
server.on("error", () => setTimeout(take, 2));
process.once("message", take);
process.send("ready");
`;
type Asked = { readonly at: number; readonly kind: "request" | "socket"; readonly method: string; readonly path: string; readonly credential: string | null };
const children = new Set<ChildProcess>();
async function otherProgram(descriptor: string, port = ports.t3) {
  // Its own file: two start at once, and one that is read while it is written again is empty, and ends without a word.
  const script = path.join(scratch, `other-${port}.cjs`);
  const log = path.join(scratch, `other-${port}.jsonl`);
  fs.writeFileSync(script, OTHER);
  fs.writeFileSync(log, "");
  const child = spawn(process.execPath, [script, String(port), log, descriptor], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
  children.add(child);
  const said: Array<unknown> = [];
  child.on("message", (message) => said.push(message));
  await until("the other program to start", () => said.includes("ready"), 20_000);
  return {
    take: () => void child.send("take"),
    listening: () => until("the other program to get the port", () => said.includes("listening"), 60_000, 5),
    asked: () => readText(log).split("\n").filter(Boolean).map((line) => JSON.parse(line) as Asked),
    stop: async () => {
      children.delete(child);
      if (child.exitCode !== null || child.signalCode !== null) return;
      const gone = new Promise((resolve) => child.once("exit", resolve));
      child.kill("SIGKILL");
      await gone;
    },
  };
}
/** "3 bearer request /api/…" lines: what carried a credential, by kind. */
const tally = (asked: ReadonlyArray<Asked>) => {
  const counts = new Map<string, number>();
  for (const entry of asked) {
    const key = `${entry.credential ?? "no credential"}: ${entry.kind} ${entry.method} ${entry.path}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return Object.fromEntries([...counts].sort(([a], [b]) => a.localeCompare(b)));
};

type Page = Awaited<ReturnType<Awaited<ReturnType<typeof launchChrome>>["newPage"]>>;
/** The page's own connection, from what it draws: the saved chat with no notice and no banner. */
const CONNECTED = `(() => {
  const notice = document.querySelector('[data-testid=connection-notice], [data-testid=signed-out]');
  return document.querySelector('[data-testid=composer-input]') !== null && notice === null && !document.documentElement.hasAttribute('data-reach-banner');
})()`;
/** Open sockets of the page to the server's port, from DevTools' events. */
function socketsOf(page: Page) {
  const open = new Set<string>();
  page.on((message: { method?: string; params?: Record<string, unknown> }) => {
    const params = message.params as { requestId?: string; response?: { status?: number } } | undefined;
    if (message.method === "Network.webSocketHandshakeResponseReceived" && params?.requestId && params.response?.status === 101) open.add(params.requestId);
    if (message.method === "Network.webSocketClosed" && params?.requestId) open.delete(params.requestId);
  });
  return { count: () => open.size };
}

let running = false;
let exitCode = 0;
let chrome: Awaited<ReturnType<typeof launchChrome>> | null = null;
/** The browser at the tunnel's other end. */
let away: Awaited<ReturnType<typeof launchChrome>> | null = null;
function cleanUp() {
  chrome?.close();
  away?.close();
  for (const child of children) child.kill("SIGKILL");
  if (running) {
    running = false;
    try {
      openbots("stop");
    } catch {
      // already stopped
    }
  }
  if (!values.keep) for (const dir of [scratch, isolated.home, isolated.bin]) removeState(dir);
}
// Ended from outside (a time limit): nothing it started stays behind.
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => {
    cleanUp();
    process.exit(130);
  });
try {
  openbots("start", "--port", String(ports.t3), "--control-port", String(ports.control), "--web-port", String(ports.web));
  running = true;
  const t3 = (...scopes: Array<string>) => ({ url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token });
  const control = () => makeControlClient({ url: `http://127.0.0.1:${ports.control}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );
  const descriptor = await (await fetch(`${t3Url}/.well-known/t3/environment`)).text();
  const environmentId = (JSON.parse(descriptor) as { environmentId: string }).environmentId;
  const listing = await control().listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);
  const workspaceRoot = path.join(listing.value.root, SLUG);
  await control().createBotFolder(SLUG);
  const spec = { specVersion: 1, id: SLUG, version: "1.0.0", name: "Desk", description: "Page asks first QA.", avatar: { shape: "squircle", color: "#2f9e72" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa page asks first" } };
  const botJson = `${JSON.stringify(spec, null, 2)}\n`;
  const admin = t3();
  const projectId = await withT3Script(admin, (client) => client.ensureProject({ workspaceRoot, title: spec.name }));
  await withT3Script(admin, (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
  const threadId = await withT3Script(admin, (client) => client.launchThread({ projectId, title: spec.name, model: FAKE, runtimeMode: "approval-required" }));
  await withT3Script(admin, (client) => client.pinThread(threadId));
  // A chat that is no Bot's: its pictures and files go to the server and come from it by signed address.
  const plainRoot = path.join(isolated.home, "plain");
  fs.mkdirSync(plainRoot);
  const plainProject = await withT3Script(admin, (client) => client.ensureProject({ workspaceRoot: plainRoot, title: "Plain" }));
  const plainThread = await withT3Script(admin, (client) => client.launchThread({ projectId: plainProject, title: "Plain chat", model: FAKE, runtimeMode: "approval-required" }));
  const state = { ...(botStateJson(adoptBotState({ slug: SLUG, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
  const saved = await control().putBotState(SLUG, state as never, { create: true });
  if (!saved.ok) throw new Error(`BotState: ${saved.error}`);

  const out = path.resolve(values.out!);
  fs.mkdirSync(out, { recursive: true });
  chrome = await launchChrome();
  const newTab = async (url: string, browser = chrome!) => {
    const page = await browser.newPage({ width: 1280, height: 860 });
    await page.send("Network.enable", {});
    const sockets = socketsOf(page);
    await page.goto(url);
    return { page, sockets };
  };
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", String(ports.web)))?.[0];
  if (!link) throw new Error("no pairing link");
  const first = await newTab(link);
  await first.page.waitFor("[data-testid=app-shell]", { timeout: 60_000 });
  const plainUrl = `${web}/threads/${environmentId}/${plainThread}`;
  await first.page.goto(plainUrl);
  await first.page.waitFor("[data-testid=composer-input]", { timeout: 60_000 });
  const second = await newTab(`${web}/bots/${SLUG}`);
  await second.page.waitFor("[data-testid=composer-input]", { timeout: 60_000 });

  const attach = (page: Page, files: ReadonlyArray<{ readonly name: string; readonly type: string; readonly base64: string }>) =>
    page.evaluate(`(() => {
      const input = document.querySelector('[data-testid=composer-file-input]');
      const transfer = new DataTransfer();
      for (const file of ${JSON.stringify(files)}) transfer.items.add(new File([Uint8Array.from(atob(file.base64), (char) => char.charCodeAt(0))], file.name, { type: file.type }));
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return 'noop';
    })()`);
  const type = async (page: Page, text: string) => {
    await page.evaluate("document.querySelector('[data-testid=composer-input]')?.focus(), 'noop'");
    await page.send("Input.insertText", { text });
  };
  const press = (page: Page, selector: string) => page.evaluate(`(() => { const button = document.querySelector(${JSON.stringify(selector)}); if (!button || button.disabled) return false; button.click(); return true; })()`);

  // The chat holds a picture and a file before the server goes: the page then has their signed addresses.
  await attach(first.page, [{ name: "dot.png", type: "image/png", base64: DOT }, { name: "note.pdf", type: "application/pdf", base64: PDF }]);
  await type(first.page, "A picture and a file for you");
  await sleep(2_500);
  await press(first.page, "[data-testid=composer-send]");
  const shown = await first.page.waitFor("[data-testid=attachments] [data-testid=attachment-image] img", { timeout: 30_000 }).catch(() => false);
  const chip = `[...document.querySelectorAll('[data-testid=attachments] a, [data-testid=attachments] button')].find((node) => node.textContent.includes('note.pdf'))`;
  const ready = await until("the file's chip", () => first.page.evaluate(`(() => { const chip = ${chip}; return Boolean(chip && !chip.disabled && (chip.tagName !== 'A' || chip.href !== '')); })()`), 30_000).catch(() => false);
  check("before: the plain chat shows a picture and a file from the server", shown === true && Boolean(ready), await first.page.evaluate("document.querySelector('[data-testid=chat-view]')?.textContent.slice(-300)"));
  await sleep(2_000);

  for (let round = 1; round <= Number(values.rounds); round += 1) {
    await until("both tabs to be connected", async () => (await first.page.evaluate(CONNECTED)) && (await second.page.evaluate(CONNECTED)) && first.sockets.count() > 0 && second.sockets.count() > 0, 90_000, 250);
    const other = await otherProgram(descriptor);
    const server = serverProcess();
    if (server === null) throw new Error("no server of this state is recorded");
    other.take();
    const began = Date.now();
    signalEach([server], "SIGKILL");
    await other.listening();
    say(`round ${round}: the other program has the port ${Date.now() - began} ms after the server was killed`);
    const steps: Record<string, unknown> = {};
    await sleep(3_000);
    // The chat's own files, whose signed addresses the page has: the picture opened large with nothing of
    // it left in the browser's cache, and the file opened in a tab.
    await first.page.send("Network.clearBrowserCache", {});
    steps.picture = await first.page.evaluate("(() => { const button = document.querySelector('[data-testid=attachments] [data-testid=attachment-image]'); if (!button) return false; button.click(); return true; })()");
    await sleep(1_000);
    await first.page.screenshot(path.join(out, `picture-${round}.png`));
    for (const type of ["keyDown", "keyUp"]) await first.page.send("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await sleep(500);
    // As a person's click: a browser opens no tab for a script's.
    await first.page.send("Runtime.evaluate", { expression: `${chip}.click()`, userGesture: true });
    steps.file = true;
    await sleep(1_000);
    // A message with a picture, and a file for the server.
    await attach(first.page, [{ name: "two.png", type: "image/png", base64: DOT }, { name: "note.pdf", type: "application/pdf", base64: PDF }]);
    await type(first.page, "While the server is down");
    await sleep(400);
    steps.sent = await press(first.page, "[data-testid=composer-send]");
    // By hand: every Retry the page offers, on its notice and on the servers' page.
    const third = await newTab(`${web}/connect`);
    await sleep(5_000);
    steps.retried = await third.page.evaluate("(() => { const buttons = [...document.querySelectorAll('button')].filter((button) => /^Retry/.test(button.textContent.trim())); for (const button of buttons) button.click(); return buttons.length; })()");
    await third.page.goto(plainUrl);
    await sleep(4_000);
    // Coming back to a tab tries at once.
    for (const tab of [first, second, third]) await tab.page.evaluate("document.dispatchEvent(new Event('visibilitychange')), window.dispatchEvent(new Event('online')), 'noop'").catch(() => undefined);
    await first.page.screenshot(path.join(out, `taken-${round}.png`));
    while (Date.now() - began < seconds * 1_000) await sleep(200);
    const asked = other.asked();
    const carried = asked.filter((entry) => entry.credential !== null);
    say(`round ${round}: ${asked.length} requests in ${seconds} s, ${carried.length} with a credential (${carried.filter((entry) => entry.credential === "bearer").length} bearer, ${carried.filter((entry) => entry.credential === "ticket").length} ticket, ${carried.filter((entry) => entry.credential === "signed url").length} signed address); first after ${carried.length === 0 ? "-" : `${carried[0]!.at - began} ms`}`);
    say(`     ${JSON.stringify(tally(asked))}`);
    say(`     steps: ${JSON.stringify(steps)}`);
    check(`taken ${round}: the other program got no request, socket or ticket with a credential`, carried.length === 0, tally(carried));
    // The witness: the log above would have shown each kind.
    await fetch(`${t3Url}/witness`, { headers: { authorization: "Bearer made-up" } });
    check(`taken ${round}: (witness) a bearer sent to it is seen`, other.asked().some((entry) => entry.path === "/witness" && entry.credential === "bearer"));
    const freed = Date.now();
    await other.stop();
    await until("the server to be back", async () => (await environmentIdNow()) === environmentId && serverProcess() !== null, 90_000, 20);
    const up = Date.now();
    const back = await until("the tabs to reconnect", async () => first.sockets.count() > 0 && second.sockets.count() > 0 && third.sockets.count() > 0 && (await first.page.evaluate(CONNECTED)), 400_000, 100).then(() => Date.now(), () => null);
    say(`round ${round}: port free, server up after ${up - freed} ms, the tabs back ${back === null ? "never" : `${back - up} ms later`}`);
    check(`taken ${round}: once the port is free the tabs reconnect by themselves`, back !== null);
    await third.page.close();
    await first.page.goto(plainUrl);
    await first.page.waitFor("[data-testid=composer-input]", { timeout: 60_000 });
  }

  if (values.report !== true) {
    const pairLink = () => {
      const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", String(ports.web)))?.[0];
      if (!link) throw new Error("no pairing link");
      return link;
    };
    const heard: Array<string> = [];
    const developer = http.createServer((request, response) => {
      heard.push(`${request.method} ${request.url}`);
      response.setHeader("access-control-allow-origin", "*").end("a developer's page");
    });
    const v6 = await new Promise<boolean>((resolve) => developer.once("error", () => resolve(false)).listen(ports.t3, "::1", () => resolve(true)));
    if (!v6) say("SKIP localhost: this machine has no [::1]");
    else {
      const local = await newTab(pairLink().replaceAll("127.0.0.1", "localhost"));
      const opened = await local.page.waitFor("[data-testid=app-shell]", { timeout: 60_000 }).catch(() => false);
      await local.page.goto(plainUrl.replace("127.0.0.1", "localhost"));
      const connected = await until("the localhost page to connect", async () => local.sockets.count() > 0 && (await local.page.evaluate(CONNECTED)), 60_000).catch(() => false);
      check("localhost: the page connects beside another program on [::1] with the same number", opened !== false && connected === true, await local.page.evaluate("document.body.innerText.slice(0, 300)"));
      check("localhost: that program heard nothing", heard.length === 0, heard);
      await local.page.close();
      await new Promise((resolve) => developer.close(resolve));
    }

    /** One port carried on, as a tunnel does it: what this browser sends to `port` arrives here first. */
    const carry = async (port: number) => {
      const live = new Set<net.Socket>();
      let connections = 0;
      const server = net.createServer((from) => {
        connections += 1;
        const to = net.connect(port, "127.0.0.1");
        for (const [one, other] of [[from, to], [to, from]] as const) {
          live.add(one);
          one.on("error", () => other.destroy()).on("close", () => (live.delete(one), other.destroy()));
          one.pipe(other);
        }
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      return {
        at: (server.address() as net.AddressInfo).port,
        connections: () => connections,
        end: () => {
          for (const socket of live) socket.destroy();
          server.close();
        },
      };
    };
    const [serverRoad, launcherRoad, webRoad] = [await carry(ports.t3), await carry(ports.control), await carry(ports.web)];
    const mapped = ([[ports.t3, serverRoad], [ports.control, launcherRoad], [ports.web, webRoad]] as const).map(([port, road]) => `MAP 127.0.0.1:${port} 127.0.0.1:${road.at}`).join(", ");
    away = await launchChrome({ args: [`--host-resolver-rules=${mapped}`] });
    const far = await newTab(pairLink(), away);
    await far.page.waitFor("[data-testid=app-shell]", { timeout: 60_000 }).catch(() => undefined);
    await far.page.goto(plainUrl);
    const through = await until("the page through the tunnel to connect", async () => far.sockets.count() > 0 && (await far.page.evaluate(CONNECTED)), 60_000).catch(() => false);
    check("tunnel: with all three ports it connects, through the tunnel", through === true && serverRoad.connections() > 0 && launcherRoad.connections() > 0, await far.page.evaluate("document.body.innerText.slice(0, 300)"));
    launcherRoad.end();
    await far.page.goto("about:blank");
    await sleep(1_000);
    const before = serverRoad.connections();
    await far.page.goto(plainUrl);
    const said = await until("the page to say what it lacks", async () => ((await far.page.evaluate("document.body.innerText")) as string).includes(`-L ${ports.control}:127.0.0.1:${ports.control}`), 40_000).catch(() => false);
    await sleep(3_000);
    await far.page.screenshot(path.join(out, "tunnel.png"));
    check("tunnel: without the launcher's port it names that port", said === true, await far.page.evaluate("document.body.innerText.slice(0, 600)"));
    check("tunnel: and the server's gets no connection", serverRoad.connections() === before, { before, after: serverRoad.connections() });
    away.close();
    for (const road of [serverRoad, webRoad]) road.end();
  }

  {
    const relayed: Array<string> = [];
    /**
     * Counted from the seventh tab on. Its first question is for the server's public description, which
     * carries nothing: that yes is passed on, and the next one, for the sign-in itself, is kept.
     */
    let questions: number | null = null;
    let holding = 0;
    let letGo = () => {};
    const released = new Promise<void>((resolve) => (letGo = resolve));
    const relay = http.createServer((request, response) => {
      relayed.push(`${request.method} ${request.url}`);
      const onward = http.request({ host: "127.0.0.1", port: ports.control, method: request.method, path: request.url, headers: request.headers }, (answer) => {
        const parts: Array<Buffer> = [];
        answer.on("data", (part: Buffer) => parts.push(part)).on("end", async () => {
          if (questions !== null && request.method === "POST" && answer.statusCode === 200 && (questions += 1) > 1) {
            holding += 1;
            await released;
          }
          response.writeHead(answer.statusCode ?? 502, answer.headers).end(Buffer.concat(parts));
        });
      });
      onward.on("error", () => response.destroy());
      request.pipe(onward);
    });
    relay.on("upgrade", (request, socket) => (relayed.push(`upgrade ${request.url}`), socket.destroy()));
    const listens = await new Promise<boolean>((resolve) => relay.once("error", () => resolve(false)).listen(ports.control, "::1", () => resolve(true)));
    if (!listens) say("SKIP relay: this machine has no [::1]");
    else {
      const tabs: Array<Awaited<ReturnType<typeof newTab>>> = [];
      for (let open = 2; open < 6; open += 1) {
        const tab = await newTab(`${web}/bots/${SLUG}`);
        tabs.push(tab);
        await until("a tab before the seventh to connect", async () => tab.sockets.count() > 0, 30_000, 50);
      }
      await sleep(1_500);
      const other = await otherProgram(descriptor);
      const server = serverProcess();
      if (server === null) throw new Error("no server of this state is recorded");
      questions = 0;
      tabs.push(await newTab(plainUrl));
      const held = await until("the relay to hold a yes of the seventh tab", () => holding > 0, 3_000, 5).catch(() => false);
      other.take();
      signalEach([server], "SIGKILL");
      await other.listening();
      letGo();
      await sleep(4_000);
      const carried = other.asked().filter((entry) => entry.credential !== null);
      say(`relay: heard ${relayed.length}, held a yes of the seventh tab: ${held}; the program on the server's port then got ${carried.length} with a credential ${JSON.stringify(tally(carried))}`);
      check("relay: a program on [::1] with the launcher's number hears nothing", relayed.length === 0, relayed.slice(0, 10));
      check("relay: a yes kept until the server had ended lets nothing go", carried.length === 0, tally(carried));
      await other.stop();
      await new Promise((resolve) => (relay.close(resolve), relay.closeAllConnections()));
      await until("the server to be back", async () => (await environmentIdNow()) === environmentId && serverProcess() !== null, 90_000, 20);
      for (const tab of tabs) await tab.page.close();
      await until("the page to be back", async () => first.sockets.count() > 0, 60_000, 100);
    }
  }

  const many = [first, second];
  let late: string | null = null;
  while (many.length < 9 && late === null) {
    const tab = await newTab(`${web}/bots/${SLUG}`);
    many.push(tab);
    const connected = await until(`tab ${many.length} to connect`, async () => tab.sockets.count() > 0 && (await tab.page.evaluate(CONNECTED)), 30_000, 100).then(() => true, () => false);
    if (!connected) late = `tab ${many.length}: ${String(await tab.page.evaluate("document.body.innerText.slice(0, 300)"))}`;
  }
  check("many: nine tabs of one browser are all connected", late === null, late);
  for (const tab of many.slice(2)) await tab.page.close();

  // As the tabs of the version before hold them, hidden or not: a page's own streams, never let go.
  const holder = await newTab(`${web}/openbots-build.json`);
  await second.page.close();
  await first.page.goto(`${web}/openbots-build.json`);
  await sleep(1_000);
  await holder.page.evaluate(`(() => { for (let at = 0; at < 6; at += 1) void fetch("http://127.0.0.1:${ports.control}/v1/stream?topic=/v1/health", { headers: { authorization: "Bearer " + ${JSON.stringify(fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim())} } }); return "noop"; })()`);
  await sleep(1_000);
  const blocked = await newTab(`${web}/bots/${SLUG}`);
  const words = await until("the new tab to say what is in its way", () => blocked.page.evaluate("document.body.innerText.includes('OpenBots tabs open since before the last update can be in its way')"), 20_000, 100).catch(() => false);
  await blocked.page.screenshot(path.join(out, "old-tabs.png"));
  check("old tabs: with six connections held, a new tab opens no socket and names the old tabs", words === true && blocked.sockets.count() === 0, { sockets: blocked.sockets.count(), said: String(await blocked.page.evaluate("document.body.innerText.slice(0, 600)")) });
  await holder.page.close();
  const freed = Date.now();
  const connects = await until("the new tab to connect", async () => blocked.sockets.count() > 0 && (await blocked.page.evaluate(CONNECTED)), 20_000, 50).then(() => true, () => false);
  check("old tabs: once they are gone it connects by itself", connects, { ms: Date.now() - freed });
  await blocked.page.close();
  await first.page.goto(plainUrl);

  // ---- the launcher's own port, while OpenBots is stopped
  const partner = await newTab(`${web}/bots/${SLUG}`);
  await until("both tabs to be connected", async () => (await first.page.evaluate(CONNECTED)) && (await partner.page.evaluate(CONNECTED)) && first.sockets.count() > 0 && partner.sockets.count() > 0, 60_000, 250);
  await sleep(2_000);
  const rests = Number(values["launcher-seconds"]) * 1_000;
  if (rests > 0) {
    openbots("stop");
    running = false;
    for (const [name, taken] of [["the launcher's port", [ports.control]], ["both ports", [ports.control, ports.t3]]] as const) {
      const others = await Promise.all(taken.map((port) => otherProgram(descriptor, port)));
      for (const other of others) other.take();
      await Promise.all(others.map((other) => other.listening()));
      // As a person would: the tab shown again, a key pressed, a page of the app opened.
      await first.page.evaluate("document.dispatchEvent(new Event('visibilitychange')), window.dispatchEvent(new Event('focus')), window.dispatchEvent(new Event('online')), 'noop'");
      await partner.page.evaluate("history.pushState({}, '', '/settings'), window.dispatchEvent(new PopStateEvent('popstate')), 'noop'");
      await sleep(rests);
      const heard = others.flatMap((other) => other.asked()).filter((entry) => entry.method !== "OPTIONS");
      const carried = heard.filter((entry) => entry.credential !== null);
      say(`launcher, ${name}: ${heard.length} requests in ${rests / 1_000} s, ${carried.length} with a credential ${JSON.stringify(tally(heard))}`);
      check(`launcher: another program on ${name} gets no credential`, carried.length === 0, tally(carried));
      check(`launcher: (witness) it was asked, and answered with a made-up proof`, heard.some((entry) => entry.path === "/v1/browsers/proof"), tally(heard));
      await Promise.all(others.map((other) => other.stop()));
    }
    openbots("start", "--port", String(ports.t3), "--control-port", String(ports.control), "--web-port", String(ports.web));
    running = true;
    const started = Date.now();
    const backAgain = await until("the tabs to be back", async () => first.sockets.count() > 0 && partner.sockets.count() > 0 && (await first.page.evaluate(CONNECTED)), 60_000, 50).then(() => true, () => false);
    check("launcher: OpenBots started again, both tabs come back by themselves", backAgain, { ms: Date.now() - started });
  }
  await partner.page.close();

  // The launcher's record of this browser goes, as one unseen for 60 days does: each tab says so, and one connects them all again.
  const record = path.join(scratch, "control", "browsers.json");
  const known = () => (JSON.parse(fs.readFileSync(record, "utf8")) as { browsers: Array<{ id: string }> }).browsers.map(({ id }) => id);
  const savedKey = () => first.page.evaluate("Object.values(JSON.parse(localStorage.getItem('openbots:launcher-control:v2') ?? '{}')).map((entry) => entry.token.split('.')[0].slice(4)).join()") as Promise<string>;
  await until("the tab to be connected", () => first.page.evaluate(CONNECTED), 60_000, 100);
  const forgotten = await savedKey();
  // Under the launcher's own lock: it notes when a browser was seen (the first call after each start), and a note
  // begun before this write would put the whole list back.
  withLockSync(path.join(path.dirname(record), "browsers.lock"), () => fs.writeFileSync(record, JSON.stringify({ ...(JSON.parse(fs.readFileSync(record, "utf8")) as object), browsers: [], ended: [] })));
  // New tabs: what one of them opened before would count among its sockets.
  const home = await newTab(`${web}/`);
  const beside = await newTab(`${web}/bots/${SLUG}`);
  const UNKNOWN = "document.body.innerText.includes(\"OpenBots doesn't recognize this browser\")";
  const told = await until("both tabs to say they aren't recognized", async () => (await home.page.evaluate(UNKNOWN)) && (await beside.page.evaluate(`${UNKNOWN} && document.querySelector('[data-testid=connect-again]') !== null`)), 30_000, 100).catch(() => false);
  await home.page.screenshot(path.join(out, "forgotten-home.png"));
  await beside.page.screenshot(path.join(out, "forgotten-chat.png"));
  check("forgotten: a browser the launcher has no record of sends the server nothing and says so, on Home and in a chat", told === true && home.sockets.count() + beside.sockets.count() === 0, { sockets: [home.sockets.count(), beside.sockets.count()], said: String(await home.page.evaluate("document.body.innerText.slice(0, 500)")) });
  const code = await until("the code to connect with", async () => String((await home.page.evaluate("document.querySelector('[data-testid=connect-browser-code]')?.textContent ?? ''")) ?? "").trim() || null, 20_000, 100).catch(() => null);
  const approved = code === null ? null : await fetch(`http://127.0.0.1:${ports.control}/v1/pairing/browser-requests/approve`, { method: "POST", headers: { authorization: `Bearer ${fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim()}`, "content-type": "application/json" }, body: JSON.stringify({ code }) });
  const typed = Date.now();
  const again = await until("both tabs to be connected again", async () => home.sockets.count() > 0 && beside.sockets.count() > 0 && (await beside.page.evaluate(CONNECTED)) && !(await home.page.evaluate(UNKNOWN)), 60_000, 50).then(() => Date.now() - typed, () => null);
  const now = await savedKey().catch(() => "");
  check("forgotten: Connect this browser connects it and its other tab, with a new key in the old one's place", again !== null && now !== forgotten && known().join() === now, { approved: approved?.status ?? null, again, forgotten, now, known: known(), said: String(await home.page.evaluate("document.body.innerText.slice(0, 500)").catch(() => "")) });
  say(`forgotten: both tabs connected ${again} ms after the code was typed`);
  await home.page.close();
  await beside.page.close();
  await first.page.goto(plainUrl);

  const times: Array<{ readonly up: number; readonly back: number; readonly asked: number }> = [];
  for (let restart = 1; restart <= Number(values.restarts); restart += 1) {
    await until("the page to be connected", async () => first.sockets.count() > 0 && (await first.page.evaluate(CONNECTED)), 90_000, 100);
    // The launcher starts a server again after one second only once it was well for a minute.
    await sleep(65_000);
    const server = serverProcess();
    if (server === null) throw new Error("no server of this state is recorded");
    let opened: number | null = null;
    const questions = new Map<string, { readonly from: number; to: number | null }>();
    const stop = first.page.on((message: { method?: string; params?: { requestId?: string; request?: { url?: string; method?: string }; response?: { status?: number } } }) => {
      const { method, params } = message;
      if (opened !== null || params?.requestId === undefined) return;
      if (method === "Network.webSocketHandshakeResponseReceived" && params.response?.status === 101) opened = Date.now();
      if (method === "Network.requestWillBeSent" && params.request?.method === "POST" && params.request.url?.endsWith("/v1/browsers/proof")) questions.set(params.requestId, { from: Date.now(), to: null });
      const question = questions.get(params.requestId);
      if (question !== undefined && method === "Network.loadingFinished") question.to = Date.now();
    });
    const killed = Date.now();
    signalEach([server], "SIGKILL");
    const up = await until("the server to answer again", async () => ((await environmentIdNow()) === environmentId ? Date.now() : null), 120_000, 20);
    await until("the page's new socket", () => opened, 120_000, 5);
    stop();
    // The questions of the try that got through: the ones since the server answered.
    const last = [...questions.values()].filter((question) => question.to !== null && question.to >= up - 50);
    times.push({ up: up - killed, back: opened! - up, asked: last.reduce((total, question) => total + (question.to! - question.from), 0) });
  }
  if (times.length > 0) {
    const median = (values: ReadonlyArray<number>) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
    say(`restart: the server answers after ${times.map((time) => time.up).join(", ")} ms; the page's socket opens ${times.map((time) => time.back).join(", ")} ms later (median ${median(times.map((time) => time.back))}); questions in that try took ${times.map((time) => time.asked).join(", ")} ms (load ${os.loadavg()[0]!.toFixed(1)})`);
  }
} catch (error) {
  exitCode = 1;
  checks.push({ name: "the run", ok: false });
  say(`FAIL the run ${String((error as Error)?.stack ?? error)}`);
} finally {
  cleanUp();
}
const failed = checks.filter((entry) => !entry.ok).length;
say(JSON.stringify({ checks: checks.length, failed }));
process.exit(failed > 0 || exitCode !== 0 ? 1 : 0);

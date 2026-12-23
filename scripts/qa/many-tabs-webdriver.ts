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
//   restart    `--restarts` ordinary ends of the server (killed after a minute's health, or the launcher
//              waits longer each time): how long until the page is back, and what its questions took.
//
//   node scripts/qa/page-asks-first-e2e.ts [--t3-port 4951 --control-port 4952 --web-port 5151] [--seconds 60]
//     [--rounds 1] [--restarts 3] [--out DIR] [--keep] [--report]
//
// `--rounds`: how often `taken` runs. `--report`: count only, no check fails (the older page).
// It signals only what it started, by a pid it captured: the program of its own on the port, and the
// server its own state records. Linux only (/proc).
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { hostFreeEnv } from "../lib/privateStack.mjs";
import { launchChrome } from "./cdp.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4951" },
    "control-port": { type: "string", default: "4952" },
    "web-port": { type: "string", default: "5151" },
    seconds: { type: "string", default: "60" },
    rounds: { type: "string", default: "1" },
    restarts: { type: "string", default: "3" },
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
for (const port of Object.values(ports)) if (!(await portFree(port))) throw new Error(`port ${port} is in use: pick others`);

const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "page-asks-first-")));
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
const serverPid = (): number | null => {
  try {
    const pid = (JSON.parse(fs.readFileSync(path.join(scratch, "run", "state.json"), "utf8")) as { t3Pid?: number | null }).t3Pid ?? null;
    return pid !== null && readText(`/proc/${pid}/cmdline`).split("\0").some((arg) => arg.startsWith(`${scratch}/`)) ? pid : null;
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
async function otherProgram(descriptor: string) {
  const script = path.join(scratch, "other.cjs");
  const log = path.join(scratch, "other.jsonl");
  fs.writeFileSync(script, OTHER);
  fs.writeFileSync(log, "");
  const child = spawn(process.execPath, [script, String(ports.t3), log, descriptor], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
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

  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", String(ports.web)))?.[0];
  if (!link) throw new Error("no pairing link");
  // ---- WebDriver, plain: safaridriver or geckodriver, with real tabs.
  const safari = process.env.MEASURE_BROWSER === "safari";
  const driver = spawn(safari ? "/usr/bin/safaridriver" : (process.env.GECKODRIVER ?? "geckodriver"), ["--port", "4455"].slice(0, 2).map((arg) => (safari && arg === "--port" ? "-p" : arg)), { stdio: "ignore", env: process.env });
  children.add(driver);
  const call = async (method: string, at: string, body?: unknown): Promise<any> => {
    const response = await fetch(`http://127.0.0.1:4455${at}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }), signal: AbortSignal.timeout(60_000) });
    const value = ((await response.json()) as { value: any }).value;
    if (!response.ok) throw new Error(`${method} ${at.replace(/[0-9a-fA-F-]{20,}/g, "…")}: ${value?.error} ${String(value?.message).slice(0, 200)}`);
    return value;
  };
  await until("the driver", () => fetch("http://127.0.0.1:4455/status").then((r) => r.ok, () => false), 20_000, 200);
  const made = await call("POST", "/session", { capabilities: { alwaysMatch: safari ? { browserName: "safari" } : { browserName: "firefox", "moz:firefoxOptions": { args: ["-headless"], ...(process.env.FIREFOX_BIN ? { binary: process.env.FIREFOX_BIN } : {}) } } } });
  const at = `/session/${made.sessionId}`;
  say(`${made.capabilities.browserName} ${made.capabilities.browserVersion} on ${made.capabilities.platformName}`);
  await call("POST", `${at}/timeouts`, { script: 30_000, pageLoad: 60_000 });
  const run = (script: string) => call("POST", `${at}/execute/sync`, { script: `return (${script});`, args: [] });
  const wait = (script: string) => call("POST", `${at}/execute/async`, { script: `const done = arguments[arguments.length - 1]; (async () => ${script})().then(done, (e) => done(String(e)));`, args: [] });
  const goto = (url: string) => call("POST", `${at}/url`, { url });
  const front = (handle: string) => call("POST", `${at}/window`, { handle });
  const open = async () => {
    const { handle } = await call("POST", `${at}/window/new`, { type: "tab" });
    await front(handle);
    return handle as string;
  };
  await goto(link);
  await until("the app", async () => run("document.querySelector('[data-testid=app-shell]') !== null").catch(() => false), 60_000, 200);
  await sleep(2_000);
  const VISIBLE = (n: number) => `(() => { const note = () => localStorage.setItem("seen:${n}", document.visibilityState); note(); document.addEventListener("visibilitychange", note); return 1; })()`;
  let said = 0;
  /** A message sent by the server's own API: shown in the tab in front after how long. */
  const live = async () => {
    const text = `Are you live ${(said += 1)}x`;
    const from = Date.now();
    await withT3Script(admin, (client) => client.send(threadId, text));
    return until("the message", async () => run(`document.querySelector('[data-testid=chat-feed]')?.textContent.includes(${JSON.stringify(text)}) === true`), 12_000, 50).then(() => Date.now() - from, () => null);
  };
  /** A call to the launcher from this tab: answered after how long (its refusal is an answer). */
  const launcher = () => wait(`{ const from = performance.now(); return fetch("http://127.0.0.1:${ports.control}/v1/health?" + from, { signal: AbortSignal.timeout(8000) }).then((r) => r.status + " after " + Math.round(performance.now() - from) + " ms", (e) => e.name + " after " + Math.round(performance.now() - from) + " ms"); }`);
  const LINE = "document.querySelector('[data-testid=live-updates-notice]')?.dataset.trouble ?? null";
  const LOCKS = "navigator.locks ? (await navigator.locks.query()).held.filter((l) => l.name.startsWith('openbots:launcher-place') && !l.name.endsWith('turn')).length : 'no Web Locks'";
  const handles: Array<string> = [];
  for (let n = 1; n <= 9; n += 1) {
    handles.push(n === 1 ? await call("GET", `${at}/window`) : await open());
    const from = Date.now();
    await goto(`${web}/bots/${SLUG}`);
    await run(VISIBLE(n));
    const drawn = await until("the page", async () => run(CONNECTED), 25_000, 50).then(() => Date.now() - from, () => null);
    const shown = await live();
    say(`tab ${n}: drawn ${drawn === null ? "NEVER in 25 s" : `after ${drawn} ms`}; a message ${shown === null ? "NEVER in 12 s" : `after ${shown} ms`}; the launcher ${await launcher()}; places taken ${await wait(`{ return ${LOCKS}; }`)}; says ${await run(LINE)}`);
  }
  await sleep(6_000);
  say(`which are seen: ${await run("[1,2,3,4,5,6,7,8,9].map((n) => localStorage.getItem('seen:' + n)).join(', ')")}`);
  for (const n of [1, 5, 9]) {
    await front(handles[n - 1]!);
    const from = Date.now();
    const caught = await until("it to catch up", async () => run("document.visibilityState === 'visible' && !document.documentElement.dataset.catchingUp"), 10_000, 5).then(() => Date.now() - from, () => null);
    say(`back in tab ${n}: ${await run("document.visibilityState")}, caught up after ${caught} ms; a message after ${await live()} ms; the launcher ${await launcher()}`);
  }
  await goto(`${web}/settings#computer`);
  await sleep(6_000);
  say(`Settings in tab 9: ${JSON.stringify(String(await run("(document.querySelector('[role=dialog]') ?? document.body).innerText")).replace(/\s+/g, " ").slice(0, 300))}`);
  // Nine windows, so all may be in view: how many hold a place, what the others say.
  const wins: Array<string> = [];
  for (let n = 0; n < 6; n += 1) {
    const { handle } = await call("POST", `${at}/window/new`, { type: "window" });
    await front(handle);
    await call("POST", `${at}/window/rect`, { x: 40 * n, y: 30 * n, width: 700, height: 500 }).catch(() => undefined);
    wins.push(handle);
    await goto(`${web}/bots/${SLUG}`);
    await until("the window", async () => run(CONNECTED), 25_000, 50).catch(() => null);
  }
  await sleep(5_000);
  const each: Array<unknown> = [];
  for (const handle of wins) {
    await front(handle);
    each.push([await run("document.visibilityState"), await run(LINE), await live()]);
  }
  say(`six more windows [seen, says, a message after ms]: ${JSON.stringify(each)}; places taken ${await wait(`{ return ${LOCKS}; }`)}`);
  await call("DELETE", at).catch(() => undefined);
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

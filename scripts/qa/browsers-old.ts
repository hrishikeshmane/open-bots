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
if (!fs.existsSync("/proc/self/cmdline")) {
  say("SKIP this check reads /proc: Linux only");
  process.exit(2);
}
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

  const out = path.resolve(values.out!);
  fs.mkdirSync(out, { recursive: true });
  const { createRequire } = await import("node:module");
  const playwright = createRequire(path.join(repo, "vendor/t3code/node_modules/.pnpm/node_modules/playwright-core/package.json"))("playwright-core");
  const name = process.env.MEASURE_BROWSER ?? "chromium";
  const browser = await playwright[name].launch(name === "chromium" && process.env.OPEN_BOTS_CHROME ? { executablePath: process.env.OPEN_BOTS_CHROME } : {});
  say(`${name} ${browser.version()}`);
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await context.addInitScript(`(() => {
    const n = window.__n = { opened: [], proofSockets: [], proofPosts: 0, launcher: [], streams: [] };
    const Real = window.WebSocket;
    window.WebSocket = class extends Real { constructor(...a) { super(...a); const from = performance.now(); const proof = String(a[0]).includes("/v1/browsers/proof"); let got = false;
      if (proof) { this.addEventListener("message", () => (got = true)); this.addEventListener("close", () => n.proofSockets.push([Math.round(performance.now() - from), got])); }
      else { this.addEventListener("open", () => n.opened.push(Date.now())); this.addEventListener("close", () => n.opened.push(-Date.now())); } } };
    const real = window.fetch; window.fetch = function (input) { if (String(input?.url ?? input).endsWith("/v1/browsers/proof")) n.proofPosts += 1;
      const url = new URL(String(input?.url ?? input), location.href); const answer = real.apply(this, arguments);
      if (url.port === "${ports.control}" && !url.pathname.endsWith("/proof")) { const one = { path: url.pathname, from: performance.now(), ms: null, status: null }; n.launcher.push(one); answer.then((r) => { one.ms = Math.round(performance.now() - one.from); one.status = r.status; }, (e) => { one.ms = Math.round(performance.now() - one.from); one.status = e.name; }); }
      if (url.pathname !== "/v1/stream") return answer;
      const stream = { first: 0 }; n.streams.push(stream);
      return answer.then((r) => { if (!r.body) return r; const [mine, theirs] = r.body.tee(); const reader = mine.getReader(); reader.read().then(() => { stream.first = performance.now(); }).catch(() => {}); reader.closed.catch(() => {}); const pump = () => reader.read().then((x) => { if (!x.done) pump(); }).catch(() => {}); setTimeout(pump, 0); return new Response(theirs, { status: r.status, headers: r.headers }); }); };
  })()`);
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", String(ports.web)))?.[0];
  if (!link) throw new Error("no pairing link");
  const tabs: Array<any> = [];
  const isOpen = (tab: any) => tab.evaluate("(() => { const all = window.__n.opened; return all.length > 0 && all[all.length - 1] > 0; })()").catch(() => false);
  const pairing = await context.newPage();
  await pairing.goto(link);
  await pairing.waitForSelector("[data-testid=app-shell]", { timeout: 60_000 });
  await sleep(2_000);
  await pairing.close();
  /** What this tab's calls to the launcher came to, its stream apart. */
  const LAUNCHER = `(() => { const all = window.__n.launcher; const sum = (list) => ({ asked: list.length, answered: list.filter((c) => typeof c.status === "number").length, waiting: list.filter((c) => c.status === null).length, slowest: Math.max(0, ...list.filter((c) => typeof c.status === "number").map((c) => c.ms)) }); return { stream: sum(all.filter((c) => c.path === "/v1/stream")), calls: sum(all.filter((c) => c.path !== "/v1/stream")) }; })()`;
  for (let n = 1; n <= 9; n += 1) {
    const tab = await context.newPage();
    const from = Date.now();
    await tab.goto(`${web}/bots/${SLUG}`);
    tabs.push(tab);
    const server = await until("the server", async () => isOpen(tab), 30_000, 50).then(() => Date.now() - from, () => null);
    await sleep(Math.max(0, 8_000 - (Date.now() - from)));
    const letGo = "window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })), 1";
    const proofs = await tab.evaluate("window.__n.proofPosts + ' by HTTP, ' + window.__n.proofSockets.length + ' by WebSocket'");
    say(`questions ${proofs}`);
    if (process.env.MEASURE_FREE === "1") await tab.evaluate(letGo);
    say(`tab ${n}: server ${server === null ? "NOT connected in 30 s" : `after ${server} ms`}; launcher ${JSON.stringify(await tab.evaluate(LAUNCHER))}`);
  }
  // A page that lives on the launcher alone, in tabs 1 and 9.
  for (const n of [1, 9]) {
    const tab = tabs[n - 1];
    if (process.env.MEASURE_FREE === "1") {
      // Shown again: from that moment to the stream's first message, five times.
      const times: Array<number> = [];
      for (let again = 0; again < 5; again += 1) {
        times.push((await tab.evaluate(`new Promise((ok) => { const from = performance.now(); const had = window.__n.streams.length; window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); const look = setInterval(() => { const one = window.__n.streams[had]; if (one?.first) { clearInterval(look); ok(Math.round(one.first - from)); } }, 1); setTimeout(() => ok(-1), 9000); })`)) as number);
        await sleep(400);
        await tab.evaluate("window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })), 1");
        await sleep(600);
      }
      say(`shown again, tab ${n}: caught up after ${times.join(", ")} ms`);
    }
    await tab.goto(`${web}/settings#computer`);
    await sleep(12_000);
    say(`settings in tab ${n}: ${JSON.stringify(await tab.evaluate(LAUNCHER))} ${JSON.stringify(String(await tab.evaluate("(document.querySelector('[role=dialog]') ?? document.body).innerText")).replace(/\s+/g, " ").slice(0, 260))}`);
  }
  await browser.close();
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

#!/usr/bin/env node
// Throwaway, never merged: how late a message is in a page, and where the time goes. The page keeps its
// own times (PROBE); this script and the page read the same computer's clock.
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
import { openLink } from "../../packages/t3-adapter/src/lateLink.ts";
import { hostFreeEnv } from "../lib/privateStack.mjs";
import { launchChrome } from "./cdp.mjs";
// @ts-ignore: plain JS
import { startCpuCount } from "../measure/who-uses-cpu.mjs";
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

/**
 * In the page, before the app: when each message reached its socket, was in the document, and was
 * drawn (the frame after), by the page's own clock (the computer's, as this script's). It only
 * listens: no timer and no frame of its own unless `beat` is on.
 */
const PROBE = `(() => {
  const TOKEN = /late-[a-z]+-[0-9]+z/g;
  const late = (window.__late = { sockets: [], got: {}, drawn: {}, frame: {}, seen: {}, gaps: [], loaded: Date.now() });
  const put = (kind, key) => { if (late[kind][key] === undefined) late[kind][key] = Date.now(); };
  const find = (text) => {
    const keys = [];
    for (const token of new Set(text.match(TOKEN) ?? [])) {
      keys.push(token);
      if (new RegExp("You said[^]{0,6}Are you there " + token).test(text)) keys.push("reply " + token);
    }
    return keys;
  };
  const Real = window.WebSocket;
  window.WebSocket = class extends Real {
    constructor(...given) {
      super(...given);
      const one = { made: Date.now(), open: null, first: null, closed: null };
      late.sockets.push(one);
      super.addEventListener("open", () => (one.open = Date.now()));
      super.addEventListener("close", () => (one.closed = Date.now()));
      super.addEventListener("message", (event) => {
        one.first ??= Date.now();
        const text = typeof event.data === "string" ? event.data : event.data instanceof ArrayBuffer ? new TextDecoder().decode(event.data) : "";
        for (const key of find(text)) {
          put("got", key);
          late.seen[key] ??= document.visibilityState + (document.hasFocus() ? " focus" : "");
        }
      });
    }
  };
  new MutationObserver(() => {
    const feed = document.querySelector("[data-testid=chat-feed]");
    if (feed === null) return;
    for (const key of find(feed.textContent)) {
      if (late.drawn[key] !== undefined) continue;
      put("drawn", key);
      requestAnimationFrame(() => put("frame", key));
    }
  }).observe(document, { subtree: true, childList: true, characterData: true });
  late.beat = () => {
    let timer = performance.now(), frame = performance.now();
    setInterval(() => { const now = performance.now(); if (now - timer > 400) late.gaps.push(["timer", Date.now(), Math.round(now - timer)]); timer = now; }, 100);
    const tick = () => { const now = performance.now(); if (now - frame > 400) late.gaps.push(["frame", Date.now(), Math.round(now - frame)]); frame = now; requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  };
})();`;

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
let cpuBy: { report: (name: string, say: (text: string) => void) => void; end: () => void } | null = null;
try {
  const dist = path.join(repo, "apps/bot-web/dist");
  fs.writeFileSync(path.join(dist, "late-probe.js"), PROBE);
  const html = fs.readFileSync(path.join(dist, "index.html"), "utf8");
  if (!html.includes("late-probe.js")) fs.writeFileSync(path.join(dist, "index.html"), html.replace("<head>", '<head><script src="/late-probe.js"></script>'));
  if (process.env.MEASURE_WHAT === "looks") {
    const supervisor = path.join(repo, "apps/openbots/src/supervisor.mjs");
    const source = fs.readFileSync(supervisor, "utf8");
    const pids = () => ({ launcher: Number(readText(path.join(scratch, "run", "supervisor.pid")).trim() || -1), server: Number((/"t3Pid":\s*(\d+)/.exec(readText(path.join(scratch, "run", "state.json"))) ?? [])[1] ?? -1) });
    cpuBy = startCpuCount(pids);
    await sleep(Number(process.env.MEASURE_PART_S ?? 60) * 500);
    cpuBy.report("before OpenBots is started", say);
    if (!source.includes("count-looks")) fs.writeFileSync(supervisor, `import "../../../scripts/measure/count-looks.mjs";\n${source}`);
  }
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

  const kind = process.env.MEASURE_BROWSER ?? "chrome";
  type Handle = string;
  /** What this script needs of a browser: WebDriver on the runners; DevTools' Chrome, to try the script itself. */
  let browser: { run: (script: string) => Promise<any>; goto: (url: string) => Promise<unknown>; open: (type: "tab" | "window") => Promise<Handle>; front: (handle: Handle) => Promise<unknown>; first: Handle; type: (text: string) => Promise<unknown>; end: () => Promise<unknown> };
  if (kind === "chrome") {
    chrome = await launchChrome();
    const pages = new Map<string, Page>();
    let now = "1";
    pages.set("1", await chrome.newPage({ width: 1280, height: 860 }));
    browser = {
      first: "1",
      run: (script) => pages.get(now)!.evaluate(script) as Promise<any>,
      goto: (url) => pages.get(now)!.goto(url),
      open: async () => (pages.set((now = String(pages.size + 1)), await chrome!.newPage({ width: 1280, height: 860 })), now),
      front: async (handle) => void (now = handle),
      type: async (text) => {
        const page = pages.get(now)!;
        await page.evaluate("document.querySelector('[data-testid=composer-input]').focus(), 1");
        await page.send("Input.insertText", { text });
        await sleep(100);
        for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, ...(type === "keyDown" ? { text: "\r" } : {}) });
      },
      end: async () => undefined,
    };
  } else {
    const safari = kind === "safari";
    const driver = spawn(safari ? "/usr/bin/safaridriver" : (process.env.GECKODRIVER ?? "geckodriver"), [safari ? "-p" : "--port", "4455"], { stdio: "ignore", env: process.env });
    children.add(driver);
    const call = async (method: string, at: string, body?: unknown): Promise<any> => {
      const response = await fetch(`http://127.0.0.1:4455${at}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }), signal: AbortSignal.timeout(90_000) });
      const value = ((await response.json()) as { value: any }).value;
      if (!response.ok) throw new Error(`${method} ${at.replace(/[0-9a-fA-F-]{20,}/g, "…")}: ${value?.error} ${String(value?.message).slice(0, 200)}`);
      return value;
    };
    await until("the driver", () => fetch("http://127.0.0.1:4455/status").then((r) => r.ok, () => false), 20_000, 200);
    const made = await call("POST", "/session", { capabilities: { alwaysMatch: safari ? { browserName: "safari" } : { browserName: "firefox", "moz:firefoxOptions": { args: ["-headless"] } } } });
    const at = `/session/${made.sessionId}`;
    say(`${made.capabilities.browserName} ${made.capabilities.browserVersion} on ${made.capabilities.platformName}`);
    browser = {
      first: await call("GET", `${at}/window`),
      run: (script) => call("POST", `${at}/execute/sync`, { script: `return (${script});`, args: [] }),
      goto: (url) => call("POST", `${at}/url`, { url }),
      open: async (type) => {
        const { handle } = await call("POST", `${at}/window/new`, { type });
        await call("POST", `${at}/window`, { handle });
        return handle;
      },
      front: (handle) => call("POST", `${at}/window`, { handle }),
      type: async (text) => {
        const element = Object.values(await call("POST", `${at}/element`, { using: "css selector", value: "[data-testid=composer-input]" }))[0];
        await call("POST", `${at}/element/${element}/value`, { text });
        await call("POST", `${at}/element/${element}/value`, { text: "\uE007" });
      },
      end: () => call("DELETE", at).catch(() => undefined),
    };
  }
  const { run, goto, open, front } = browser;
  const bot = `${web}/bots/${SLUG}`;
  const connected = () => until("the page", () => run(CONNECTED), 30_000, 50);
  const link2 = await openLink(admin, threadId);
  type Times = Readonly<Record<"got" | "drawn" | "frame", Record<string, number>>> & { readonly seen: Record<string, string>; readonly sockets: ReadonlyArray<Record<string, number | null>>; readonly gaps: ReadonlyArray<unknown>; readonly loaded: number };
  const read = async () => JSON.parse(await run("JSON.stringify(window.__late)")) as Times;
  let count = 0;
  const token = (phase: string) => `late-${phase}-${(count += 1)}z`;
  const after = (from: number, at: number | null | undefined) => (at === undefined || at === null ? "never" : at - from);
  const middle = (all: ReadonlyArray<number | string>) => [...all].sort((a, b) => (typeof a === "number" ? a : 1e9) - (typeof b === "number" ? b : 1e9));
  /** One line a message: ms from the send to: the server's answer, another client had it, this page's socket had it, in the document, the frame after. */
  const report = (name: string, sent: ReadonlyArray<{ readonly key: string; readonly at: number; readonly told?: number }>, times: Times, before = "") => {
    say(`${name}  [send -> server answered | another client | page's socket | in the page | next frame]`);
    for (const { key, at, told } of sent) say(`   ${key}: ${told === undefined ? "-" : told - at} | ${after(at, link2.seen(before + key))} | ${after(at, times.got[before + key])} | ${after(at, times.drawn[before + key])} | ${after(at, times.frame[before + key])}  ${times.seen[before + key] ?? ""}`);
    const lag = sent.map(({ key }) => (times.got[before + key] === undefined || link2.seen(before + key) === null ? "never" : times.got[before + key]! - link2.seen(before + key)!));
    const paint = sent.map(({ key }) => (times.frame[before + key] === undefined || times.got[before + key] === undefined ? "never" : times.frame[before + key]! - times.got[before + key]!));
    say(`   page's socket behind the other client: ${middle(lag).join(" ")}; drawn after its socket had it: ${middle(paint).join(" ")}`);
  };
  const send = async (key: string) => {
    const at = Date.now();
    await link2.send(`Are you there ${key}`);
    return { key, at, told: Date.now() };
  };
  const messages = async (phase: string, n: number, between = 4_000) => {
    const sent = [];
    for (let i = 0; i < n; i += 1) {
      sent.push(await send(token(phase)));
      await sleep(between);
    }
    return sent;
  };
  const N = Number(process.env.MEASURE_N ?? 10);

  const bot0 = `${web}/bots/${SLUG}`;
  await goto(link);
  await until("the app", () => run("document.querySelector('[data-testid=app-shell]') !== null").catch(() => false), 60_000, 200);
  await sleep(2_000);
  if (kind === "safari") execFileSync("open", ["-a", "Safari"]);
  if (process.env.MEASURE_WHAT === "looks") {
    const part = Number(process.env.MEASURE_PART_S ?? 60) * 1_000;
    type Seen = { readonly at: number; readonly ms: number; readonly kind: string; readonly what: string };
    const log = () => readText(path.join(tmp, "looks.jsonl")).split("\n").filter(Boolean).map((line) => JSON.parse(line) as Seen);
    const pid = Number(readText(path.join(scratch, "run", "supervisor.pid")).trim());
    const cpu = () => {
      if (process.platform !== "darwin") return readText(`/proc/${pid}/stat`).split(") ")[1]!.split(" ").slice(11, 13).reduce((sum, ticks) => sum + Number(ticks) / 100, 0);
      return execFileSync("ps", ["-o", "time=", "-p", String(pid)], { encoding: "utf8" }).trim().split(":").reduce((sum, one) => sum * 60 + Number(one), 0);
    };
    const during = async (name: string) => {
      const from = Date.now();
      const spent = cpu();
      await sleep(part);
      const seen = log().filter((entry) => entry.at >= from && entry.at < from + part && entry.kind !== "started");
      const groups = new Map<string, Array<number>>();
      for (const { kind: of, what, ms } of seen) groups.set(`${of}: ${what}`, [...(groups.get(`${of}: ${what}`) ?? []), ms]);
      say(`${name}, ${part / 1_000} s: launcher's CPU ${(cpu() - spent).toFixed(2)} s; ${seen.filter(({ kind: of }) => of.startsWith("child")).length} children`);
      cpuBy!.report(name, say);
      for (const [what, ms] of [...groups].sort()) say(`   ${ms.length} x ${what} (median ${[...ms].sort((a, b) => a - b)[Math.floor(ms.length / 2)]} ms, most ${Math.max(...ms)})`);
    };
    cpuBy!.report("OpenBots started, a Bot made, the browser opened and paired", say);
    await goto("about:blank");
    await sleep(3_000);
    await during("no page open");
    await goto(bot0);
    await during("the first minute after a page opens");
    await during("a quiet minute after that, the page in front");
    const link3 = await openLink(admin, threadId);
    const talk = async (name: string, windows: ReadonlyArray<Handle>) => {
      const until2 = Date.now() + part;
      const answered: Array<number> = [];
      for (let n = 0; Date.now() < until2; n += 1) {
        if (windows.length > 0) await browser.front(windows[n % windows.length]!);
        const from = Date.now();
        await link3.send(`Are you there late-talk-${n}z`);
        answered.push(Date.now() - from);
        await sleep(2_000);
      }
      say(`${name}: ${answered.length} messages, the server answered after ${answered.join(" ")} ms`);
      cpuBy!.report(name, say);
    };
    await talk("messages every two seconds, one tab", []);
    const wins: Array<Handle> = [];
    for (let n = 0; n < 6; n += 1) {
      wins.push(await browser.open("window"));
      await browser.goto(bot0);
    }
    cpuBy!.report("six windows opened", say);
    await talk("messages every two seconds, six windows", wins);
    cpuBy!.end();
    await browser.end();
    throw new Error("done");
  }
  await goto(bot);
  await connected();
  say(`one window, one tab: ${await run("document.visibilityState + ', focus ' + document.hasFocus()")}`);
  await sleep(3_000);
  /** The script before: a new session for each message, counted in the time, and the page asked every 50 ms. */
  const both = async (name: string, n: number) => {
    for (let i = 0; i < n; i += 1) {
      const line: Array<string> = [];
      for (const way of ["new session", "kept session"]) {
        const key = token(way === "new session" ? "old" : "kept");
        const from = Date.now();
        let opened = from;
        if (way === "new session") await withT3Script(admin, (client) => ((opened = Date.now()), client.send(threadId, `Are you there ${key}`)));
        else await link2.send(`Are you there ${key}`);
        const told = Date.now();
        const said = await until("the message", () => run(`document.querySelector('[data-testid=chat-feed]')?.textContent.includes(${JSON.stringify(key)}) === true`), 20_000, 50).then(() => Date.now() - from, () => "never");
        await sleep(300);
        const times = await read();
        line.push(`${way}: opened ${opened - from}, answered ${told - from}, another client ${after(from, link2.seen(key))}, socket ${after(from, times.got[key])}, frame ${after(from, times.frame[key])}, driver ${said}`);
        await sleep(700);
      }
      say(`${name} ${i + 1}: ${line.join(" || ")}`);
    }
  };
  /** What the server did in that time, by its own trace. */
  const traces = (dir: string): Array<string> => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? traces(path.join(dir, entry.name)) : entry.name.startsWith("server.trace.ndjson") ? [path.join(dir, entry.name)] : []));
  const firsts = [];
  for (let i = 0; i < 4; i += 1) {
    firsts.push(await send(token("first")));
    await sleep(3_000);
  }
  report("the first messages after the start", firsts, await read());
  const from = firsts[0]!.at;
  const took = firsts[0]!.told - from;
  const spans: Array<readonly [number, number, string]> = [];
  for (const file of traces(scratch)) for (const line of readText(file).split("\n")) {
    try {
      const span = JSON.parse(line) as { startTimeUnixNano?: string; durationMs?: number; name?: string };
      const at = Number(span.startTimeUnixNano) / 1e6 - from;
      if (span.durationMs !== undefined && at <= took && at + span.durationMs >= 0 && span.durationMs > Math.max(15, took / 15)) spans.push([Math.round(at), Math.round(span.durationMs), String(span.name)]);
    } catch {}
  }
  for (const [at, ms, name] of spans.sort((x, y) => x[0] - y[0] || y[1] - x[1]).slice(0, 70)) say(`   span ${at} +${ms} ${name}`);
  await both("one tab", 5);
  const wins: Array<Handle> = [];
  for (let n = 0; n < 6; n += 1) {
    wins.push(await open("window"));
    await goto(bot);
    await connected().catch(() => undefined);
  }
  await sleep(3_000);
  for (const [n, handle] of wins.entries()) {
    await front(handle);
    await both(`window ${n + 1} of 6`, 1);
  }
  await browser.end();
} catch (error) {
  if ((error as Error)?.message === "done") cleanUp(), process.exit(0);
  exitCode = 1;
  checks.push({ name: "the run", ok: false });
  say(`FAIL the run ${String((error as Error)?.stack ?? error)}`);
} finally {
  cleanUp();
}
const failed = checks.filter((entry) => !entry.ok).length;
say(JSON.stringify({ checks: checks.length, failed }));
process.exit(failed > 0 || exitCode !== 0 ? 1 : 0);

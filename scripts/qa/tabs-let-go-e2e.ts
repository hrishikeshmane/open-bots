#!/usr/bin/env node
// Many OpenBots tabs in one browser: which of them holds a connection to the launcher open (bot-web
// connection/launcherPlaces.ts), in a full Chrome with REAL tabs (each hides the one before it), on this checkout's
// PRODUCTION web app (`node scripts/ws.mjs build @open-bots/bot-web` first) and a PRIVATE throwaway stack (its own
// state, home and ports, the fake agent: no model call).
//
//   tabs      nine tabs of one window: only the one in view holds a stream, Settings answers in it, and going
//             quickly from tab to tab opens and closes none;
//   shown     a handoff's card in a hidden tab, answered elsewhere: when the tab is shown again no frame draws its
//             buttons. While the launcher's answer is held back it stays, and no key, click or tap on it sends
//             anything. One that was in view is in every frame. One that still waits has them back in a moment:
//             there, in view, on top, drawn in the tab's own picture, and a real click on Send goes through. What
//             the page says of the card's opacity is not asked: after a switch of tabs Chrome can say 0 for a card
//             that is drawn and works;
//   discarded a tab the browser throws out to save memory gives its place up;
//   windows   nine windows, all in view: four hold a stream, the others work and say why in one line, and one gets
//             a place as soon as another is closed, crashes, is hidden or is put away for Back;
//   cost      (`--cost SECONDS`) what nine tabs ask of the launcher in that time.
//
//   node scripts/qa/tabs-let-go-e2e.ts [--t3-port 4961 --control-port 4962 --web-port 5361] [--cost 0] [--only-cost] [--break HOW] [--out DIR] [--keep]
//
// It needs a full Chrome (fullChrome.mjs); with none it exits 2 (skip).
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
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
import { fullChrome } from "./fullChrome.mjs";
import { removeState } from "./removeState.mjs";
import { signalEach } from "../lib/ownProcesses.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4961" },
    "control-port": { type: "string", default: "4962" },
    "web-port": { type: "string", default: "5361" },
    cost: { type: "string", default: "0" },
    "only-cost": { type: "boolean", default: false },
    out: { type: "string", default: path.join(os.tmpdir(), "tabs-let-go") },
    keep: { type: "boolean", default: false },
    /** How often the card that was in view is hidden and shown again. */
    seen: { type: "string", default: "2" },
    /** Breaks something, to see its check fail: the card shown again (missing, covered, outside, dead, undrawn or late), one that blinks when its tab comes back (blank), one a pointer reaches too early (reachable), a hidden tab that keeps its stream (keeps), or another window's process ended (other). */
    break: { type: "string", default: "" },
  },
});
const ports = { t3: Number(values["t3-port"]), control: Number(values["control-port"]), web: Number(values["web-port"]) };
for (const port of Object.values(ports)) {
  if (!Number.isInteger(port) || [3773, 3774, 4773, 4779, 5174].includes(port)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
const chromePath = fullChrome();
if (chromePath === null) {
  process.stdout.write("SKIP no full Chrome starts here (the headless shell has no tabs: every page is visible): set OPEN_BOTS_CHROME\n");
  process.exit(2);
}
process.env.OPEN_BOTS_CHROME = chromePath;

const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${detail === undefined ? "" : ` ${JSON.stringify(detail).slice(0, 1500)}`}`);
};
/** Whether it came true within `ms`, and after how long. */
async function within(ms: number, read: () => boolean | Promise<boolean>): Promise<{ readonly ok: boolean; readonly ms: number }> {
  const from = Date.now();
  for (;;) {
    if (await read()) return { ok: true, ms: Date.now() - from };
    if (Date.now() - from > ms) return { ok: false, ms: Date.now() - from };
    await sleep(25);
  }
}

const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "tabs-let-go-")));
const isolated = hostFreeEnv(scratch);
const tmp = path.join(scratch, "tmp");
fs.mkdirSync(tmp);
const env: Record<string, string | undefined> = { ...isolated.env, TMPDIR: tmp, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: String(ports.t3), OPEN_BOTS_CONTROL_PORT: String(ports.control), OPEN_BOTS_WEB_PORT: String(ports.web) };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const web = `http://127.0.0.1:${ports.web}`;
const t3Url = `http://127.0.0.1:${ports.t3}`;
const FAKE = { instanceId: "fake", model: "default" };
const CHIEF = "chief";
const INBOX = "inbox";

type Chrome = Awaited<ReturnType<typeof launchChrome>>;
type Page = Awaited<ReturnType<Chrome["newPage"]>>;
interface Tab {
  readonly page: Page;
  /** Streams this page has open to the launcher now, and how many it ever asked for. */
  readonly open: () => number;
  readonly asked: () => number;
  /** What each of its streams was asked for. */
  readonly topics: ReadonlyArray<ReadonlyArray<string>>;
  /** Requests to the launcher, by method and path. */
  readonly calls: Array<{ readonly at: number; readonly what: string }>;
}
let running = false;
let chrome: Chrome | null = null;
function cleanUp() {
  chrome?.close();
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

async function newTab(url: string, tab: boolean): Promise<Tab> {
  const page = await chrome!.newPage({ width: 1280, height: 860, tab });
  // Each stream with the document that opened it: one of a document the tab has left is no longer the tab's, whatever
  // order Chrome tells of the leaving and of the stream in.
  const open = new Map<string, string>();
  let document = "";
  const calls: Array<{ at: number; what: string }> = [];
  const topics: Array<ReadonlyArray<string>> = [];
  let asked = 0;
  page.on((message: { method?: string; params?: Record<string, unknown> }) => {
    const params = message.params as { requestId?: string; loaderId?: string; request?: { url: string; method: string }; frame?: { parentId?: string; loaderId: string } } | undefined;
    if (message.method === "Network.requestWillBeSent" && params?.request?.url.startsWith(`http://127.0.0.1:${ports.control}/`)) {
      const at = new URL(params.request.url).pathname;
      calls.push({ at: Date.now(), what: `${params.request.method} ${at}` });
      if (at === "/v1/stream") topics.push(new URL(params.request.url).searchParams.getAll("topic").sort());
      if (at === "/v1/stream") {
        asked += 1;
        open.set(params.requestId!, params.loaderId ?? "");
      }
    }
    if (message.method === "Network.loadingFinished" || message.method === "Network.loadingFailed") open.delete(params!.requestId!);
    if (message.method === "Page.frameNavigated" && params?.frame !== undefined && params.frame.parentId === undefined) document = params.frame.loaderId;
  });
  await page.goto(url);
  return { page, open: () => [...open.values()].filter((by) => by === document).length, asked: () => asked, calls, topics };
}
const front = (tab: Tab) => chrome!.send("Target.activateTarget", { targetId: tab.page.targetId });
const visibility = (tab: Tab) => tab.page.evaluate("document.visibilityState") as Promise<string>;
const trouble = (tab: Tab) => tab.page.evaluate("document.querySelector('[data-testid=live-updates-notice]')?.dataset.trouble ?? null") as Promise<string | null>;
const holding = (tabs: ReadonlyArray<Tab>) => tabs.filter((tab) => tab.open() > 0).length;
/** The process that draws a tab, as Chrome's own trace names it. Which one was busy just now doesn't say: on a loaded machine they all are. */
async function processOf(tab: Tab): Promise<number> {
  let pid: number | undefined;
  let complete = false;
  const stop = tab.page.on((message: { method?: string; params?: { value?: Array<{ name: string; args?: { data?: { frames?: Array<{ frame: string; processId?: number }> } } }> } }) => {
    if (message.method === "Tracing.tracingComplete") complete = true;
    if (message.method !== "Tracing.dataCollected") return;
    for (const event of message.params?.value ?? []) if (event.name === "TracingStartedInBrowser") pid = event.args?.data?.frames?.find((frame) => frame.frame === tab.page.targetId)?.processId ?? pid;
  });
  await tab.page.send("Tracing.start", { traceConfig: { includedCategories: ["disabled-by-default-devtools.timeline"], excludedCategories: ["*"] }, transferMode: "ReportEvents" });
  await tab.page.send("Tracing.end", {});
  await within(10_000, () => complete);
  stop();
  if (pid === undefined) throw new Error("Chrome's trace doesn't name the window's process");
  // Only ever a window's process of the browser this run started.
  const renderers = ((await chrome!.send("SystemInfo.getProcessInfo")) as { processInfo: Array<{ type: string; id: number }> }).processInfo.filter((process) => process.type === "renderer");
  if (!renderers.some((process) => process.id === pid)) throw new Error("not this browser's window process");
  return pid;
}
/** The places the launcher's own spelling has, as the browser's locks say. */
const places = (tab: Tab) => tab.page.evaluate("navigator.locks.query().then((all) => all.held.filter((lock) => /^openbots:launcher-place:\\d+:\\d$/.test(lock.name)).length)") as Promise<number>;

interface Spot {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** The button's own colour. */
  readonly fill: string;
}
const addStyle = (tab: Tab, css: string) => tab.page.evaluate(`document.head.appendChild(Object.assign(document.createElement("style"), { textContent: ${JSON.stringify(css)} })), "noop"`);

/** Whether a frame of a tab's picture has the button at its spot: its colour at both ends of it, and not just beside it. Read in another tab. */
const isDrawn = (reader: Tab, frame: { readonly data: string; readonly width: number }, spot: Spot) =>
  reader.page.evaluate(`(async () => {
    const spot = ${JSON.stringify(spot)};
    const picture = await createImageBitmap(new Blob([Uint8Array.from(atob(${JSON.stringify(frame.data)}), (char) => char.charCodeAt(0))], { type: "image/png" }));
    const pen = new OffscreenCanvas(picture.width, picture.height).getContext("2d", { willReadFrequently: true });
    pen.fillStyle = spot.fill;
    pen.fillRect(0, 0, 1, 1);
    const fill = pen.getImageData(0, 0, 1, 1).data;
    pen.drawImage(picture, 0, 0);
    const scale = picture.width / ${frame.width};
    const has = (x) => { const at = pen.getImageData(Math.round(x * scale), Math.round((spot.y + spot.height / 2) * scale), 1, 1).data; return at[3] === 255 && [0, 1, 2].every((part) => Math.abs(at[part] - fill[part]) < 24); };
    return has(spot.x + 7) && has(spot.x + spot.width - 7) && !has(spot.x - 4);
  })()`) as Promise<boolean>;

/** \`--break\`: what stops a person from answering the card shown again, put on the page while it is hidden. */
const CARD_BREAKS: ReadonlySet<string> = new Set(["missing", "covered", "outside", "dead", "undrawn", "late"]);
const stage = (how: string) => {
  const css: Record<string, string> = {
    missing: "[data-testid=handoff-card] [data-action=send] { display: none !important; }",
    covered: "body::after { content: ''; position: fixed; inset: 0; z-index: 99999; }",
    outside: "[data-testid=decision-dock] { transform: translateY(200vh); }",
    undrawn: "[data-testid=decision-dock] { opacity: 0 !important; }",
    late: "[data-testid=decision-dock] { opacity: 0 !important; }",
  };
  const style = `const style = document.head.appendChild(Object.assign(document.createElement("style"), { textContent: ${JSON.stringify(css[how] ?? "")} }));`;
  if (how === "dead") return "addEventListener('click', (event) => event.stopImmediatePropagation(), true), 'noop'";
  if (css[how] === undefined) throw new Error(`--break ${how}: missing, covered, outside, dead, undrawn or late`);
  return `(() => { ${style} ${how === "late" ? "document.addEventListener('visibilitychange', () => setTimeout(() => style.remove(), 1500));" : ""} return "noop"; })()`;
};

let exitCode = 0;
try {
  openbots("start", "--port", String(ports.t3), "--control-port", String(ports.control), "--web-port", String(ports.web));
  running = true;
  const t3 = (...scopes: Array<string>) => ({ url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token });
  const control = makeControlClient({ url: `http://127.0.0.1:${ports.control}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);
  const admin = t3();
  const homes: Record<string, Awaited<ReturnType<typeof launchHome>>> = {};
  async function launchHome(slug: string, name: string) {
    const workspaceRoot = path.join((listing as { value: { root: string } }).value.root, slug);
    await control.createBotFolder(slug);
    const spec = { specVersion: 1, id: slug, version: "1.0.0", name, description: "Tabs let go QA.", avatar: { shape: "squircle", color: "#2f9e72" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa tabs let go" } };
    const botJson = `${JSON.stringify(spec, null, 2)}\n`;
    const projectId = await withT3Script(admin, (client) => client.ensureProject({ workspaceRoot, title: name }));
    await withT3Script(admin, (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
    const threadId = await withT3Script(admin, (client) => client.launchThread({ projectId, title: name, model: FAKE, runtimeMode: "approval-required" }));
    await withT3Script(admin, (client) => client.pinThread(threadId));
    const state = { ...(botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
    const saved = await control.putBotState(slug, state as never, { create: true });
    if (!saved.ok) throw new Error(`BotState ${slug}: ${saved.error}`);
    return threadId;
  }
  homes[CHIEF] = await launchHome(CHIEF, "Chief of Staff");
  homes[INBOX] = await launchHome(INBOX, "Inbox Triage");
  await control.ensureBotsProvider();
  const worker = await within(30_000, () => fs.existsSync(path.join(scratch, "control", "handoffs", "settings.json")));
  if (!worker.ok) throw new Error("the handoff worker didn't start");
  /** Chief asks for a handoff; the id of the record that then waits. */
  const askHandoff = async (): Promise<string> => {
    await withT3Script(admin, (client) => client.send(homes[CHIEF]!, `/script handoff ${INBOX}`));
    let id: string | null = null;
    await within(60_000, async () => {
      const list = await control.handoffs.list(CHIEF);
      id = (list.ok ? list.value.records : []).find((record) => record.state === "awaiting-owner")?.id ?? null;
      return id !== null;
    });
    if (id === null) throw new Error("no handoff waits");
    return id;
  };

  const out = path.resolve(values.out!);
  fs.mkdirSync(out, { recursive: true });
  chrome = await launchChrome();
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", String(ports.web)))?.[0];
  if (!link) throw new Error("no pairing link");
  const chief = `${web}/bots/${CHIEF}`;
  const tabs: Array<Tab> = [await newTab(link, true)];
  await tabs[0]!.page.waitFor("[data-testid=app-shell]", { timeout: 60_000 });
  await tabs[0]!.page.goto(chief);
  const ready = "document.querySelector('[data-testid=composer-input]') !== null";
  for (let at = 1; at < 9; at += 1) {
    tabs.push(await newTab(chief, true));
    const came = await within(30_000, async () => (await tabs[at]!.page.evaluate(ready)) === true);
    if (!came.ok) check(`tabs: tab ${at + 1} opens`, false, came);
  }
  const last = tabs.at(-1)!;

  if (values["only-cost"] !== true) {
    // ---- tabs
    const states = await Promise.all(tabs.map(visibility));
    check("tabs: nine real tabs, the last in view and the others hidden (what this checks)", states.filter((state) => state === "visible").length === 1 && states.at(-1) === "visible", states);
    // As a tab that Chrome still calls visible: it never lets go.
    if (values.break === "keeps") await tabs[0]!.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await sleep(6_000);
    // The browser's own locks beside the count: more than one place is a hidden tab that kept its; one place and two streams is a stream without a place.
    const taken = await places(last);
    check("tabs: only the one in view holds a stream", holding(tabs) === 1 && last.open() === 1 && taken === 1, { open: tabs.map((tab) => tab.open()), places: taken });
    if (values.break === "keeps") await tabs[0]!.page.send("Emulation.setFocusEmulationEnabled", { enabled: false });
    check("tabs: it says nothing of it", (await trouble(last)) === null);
    const from = last.calls.length;
    await last.page.goto(`${web}/settings`);
    const settings = await within(15_000, async () => (await last.page.evaluate("fetch('about:blank').catch(() => 0), document.querySelector('[data-testid=app-shell]') !== null && !document.querySelector('[data-testid=settings-loading]')")) === true);
    await sleep(2_500);
    const waiting = last.page.openRequests().filter((line: string) => line.startsWith("page 9 ") && line.includes(`:${ports.control}/`) && !line.includes("/v1/stream"));
    check("tabs: Settings in the ninth tab has every answer of the launcher", settings.ok && waiting.length === 0, { asked: last.calls.length - from, waiting });
    await last.page.goto(chief);
    await last.page.waitFor("[data-testid=composer-input]");
    await within(5_000, () => last.open() === 1);

    // From tab to tab, each seen for half a second: the ones visited keep what they opened, and nothing is opened twice.
    const [a, b] = [tabs[0]!, tabs[1]!];
    for (const tab of [a, b]) {
      await front(tab);
      await within(5_000, () => tab.open() === 1);
    }
    // A page still loading adds what it watches, and asks again for that: count once both have been still for 2 s.
    for (let still = 0, count = -1; still < 20; await sleep(100)) {
      still = a.asked() + b.asked() === count ? still + 1 : 0;
      count = a.asked() + b.asked();
    }
    await front(a);
    await sleep(400);
    const before = [a.asked(), b.asked()];
    for (let round = 0; round < 6; round += 1) {
      await front(a);
      await sleep(400);
      await front(b);
      await sleep(400);
    }
    check("tabs: six times back and forth between two tabs opens and closes nothing", a.asked() === before[0] && b.asked() === before[1] && a.open() === 1 && b.open() === 1, { before, after: [a.asked(), b.asked()], open: [a.open(), b.open()], places: await places(b), ...(a.asked() + b.asked() > before[0]! + before[1]! ? { last: [a, b].map((tab) => tab.topics.slice(-2)) } : {}) });
    // Back in a tab hidden for longer: live again how soon.
    const back: Array<number> = [];
    for (let round = 0; round < 3; round += 1) {
      await front(b);
      await sleep(5_600);
      const had = a.asked();
      await front(a);
      const live = await within(3_000, async () => a.asked() > had && (await a.page.evaluate("document.documentElement.dataset.catchingUp ?? null")) === null);
      back.push(live.ok ? live.ms : Infinity);
    }
    check("tabs: a tab shown again after longer has caught up within half a second", back.every((ms) => ms <= 500), { ms: back });

    // ---- shown
    const card = "[...document.querySelectorAll('[data-testid=handoff-card] [data-action=send]')]";
    // The page fits the window: only what is in the window is in the tab's picture.
    await a.page.send("Emulation.setDeviceMetricsOverride", { width: 760, height: 430, deviceScaleFactor: 1, mobile: false });
    /**
     * A handoff in view, answered in another place while its tab was hidden; the tab is shown again and the launcher's
     * answer is held back. The card is still there, and nothing done to it is sent: Enter and Space on its Send, which
     * has the focus, a click and a tap. Then the answer comes, and the card goes.
     */
    const presses = async (tab: Tab, away: Tab) => {
      const id = await askHandoff();
      await within(30_000, async () => (await tab.page.evaluate(`${card}.length`)) === 1);
      await sleep(2_000);
      const at = (await tab.page.evaluate(`(() => {
        const button = ${card}[0];
        button.focus();
        window.__presses = [];
        for (const type of ["keydown", "pointerdown", "click"]) addEventListener(type, (event) => window.__presses.push({ what: event.type === "keydown" ? event.key : event.pointerType === "" ? "key click" : event.type + " " + event.pointerType, now: document.documentElement.dataset.catchingUp === "now", onSend: event.target.closest?.("[data-action=send]") != null, onCard: event.target.closest?.("[data-testid=handoff-card]") != null }), true);
        const box = button.getBoundingClientRect();
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      })()`)) as { readonly x: number; readonly y: number };
      if (values.break === "reachable") await addStyle(tab, ":root[data-catching-up=now] [data-launcher-fed] { pointer-events: auto !important; }");
      await front(away);
      await sleep(6_000);
      const answered = await control.handoffs.decline(id);
      if (!answered.ok) throw new Error(`decline: ${answered.error}`);
      const held: Array<string> = [];
      const stop = tab.page.on((message: { method?: string; params?: { requestId: string } }) => void (message.method === "Fetch.requestPaused" && held.push(message.params!.requestId)));
      await tab.page.send("Fetch.enable", { patterns: [{ urlPattern: `http://127.0.0.1:${ports.control}/v1/stream*`, requestStage: "Request" }] });
      const from = tab.calls.length;
      await front(tab);
      await within(2_000, async () => (await visibility(tab)) === "visible");
      // All at once: after a second the card has no buttons, and a press proves nothing.
      const key = (type: string, name: string, code: string, text: string) => tab.page.send("Input.dispatchKeyEvent", { type, key: name, code, windowsVirtualKeyCode: text.charCodeAt(0), ...(type === "keyDown" ? { text } : {}) });
      const mouse = (type: string) => tab.page.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: "left", clickCount: 1 });
      await Promise.all([
        key("keyDown", "Enter", "Enter", "\r"),
        key("keyUp", "Enter", "Enter", "\r"),
        key("keyDown", " ", "Space", " "),
        key("keyUp", " ", "Space", " "),
        tab.page.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] }),
        tab.page.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }),
        mouse("mousePressed"),
        mouse("mouseReleased"),
      ]);
      const there = (await tab.page.evaluate(`${card}.length === 1 && document.documentElement.dataset.catchingUp === "now"`)) as boolean;
      await sleep(300);
      const made = (await tab.page.evaluate("window.__presses")) as Array<{ readonly what: string; readonly now: boolean; readonly onSend: boolean; readonly onCard: boolean }>;
      const sent = () => tab.calls.slice(from).filter((call) => /^(POST|PUT|DELETE) \/v1\/handoffs/.test(call.what)).map((call) => call.what);
      const keys = made.filter((press) => ["Enter", " ", "key click"].includes(press.what));
      const pointers = made.filter((press) => press.what.startsWith("pointerdown") || (press.what.startsWith("click") && press.what !== "key click"));
      check("shown: answered elsewhere, it stays until the launcher has said so (what this checks: its answer is held back)", held.length > 0 && there, { held: held.length, there });
      check("shown: Enter and Space on its Send meanwhile reach the button and send nothing", ["Enter", " "].every((name) => keys.some((press) => press.what === name)) && keys.filter((press) => press.what === "key click").length === 2 && keys.every((press) => press.now && press.onSend) && sent().length === 0, { keys, sent: sent() });
      check("shown: a click and a tap on it meanwhile don't reach it, and send nothing", ["mouse", "touch"].every((kind) => pointers.some((press) => press.what === `pointerdown ${kind}`)) && pointers.every((press) => press.now && !press.onCard) && sent().length === 0, { pointers, sent: sent() });
      stop();
      const more = tab.page.on((message: { method?: string; params?: { requestId: string } }) => void (message.method === "Fetch.requestPaused" && tab.page.send("Fetch.continueRequest", { requestId: message.params!.requestId }).catch(() => undefined)));
      for (const requestId of held) await tab.page.send("Fetch.continueRequest", { requestId }).catch(() => undefined);
      const gone = await within(3_000, async () => (await tab.page.evaluate(`${card}.length`)) === 0);
      more();
      await tab.page.send("Fetch.disable", {});
      check("shown: with the launcher's answer it goes, and nothing was sent", gone.ok && sent().length === 0, { ms: gone.ms, sent: sent() });
    };
    // Each frame drawn since the tab was shown: is there a Send button in view, with nothing over it.
    const WATCH = `(() => {
      window.__frames = [];
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState !== "visible") return;
        const from = performance.now();
        window.__shownAt = Date.now();
        const frame = () => {
          const offered = ${card}.some((button) => { const box = button.getBoundingClientRect(); return box.width > 0 && button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)); });
          window.__frames.push({ ms: Math.round(performance.now() - from), offered });
          if (performance.now() - from < 2500) requestAnimationFrame(frame);
        };
        frame();
      });
      return "noop";
    })()`;
    type Film = ReadonlyArray<{ readonly at: number; readonly width: number; readonly data: string }>;
    /** The first tab comes in front: its picture as the browser composes it, frame by frame. */
    const filmed = async (): Promise<Film> => {
      const film: Array<{ readonly at: number; readonly width: number; readonly data: string }> = [];
      const stop = a.page.on((message: { method?: string; params?: { data: string; sessionId: number; metadata: { timestamp: number; deviceWidth: number } } }) => {
        if (message.method !== "Page.screencastFrame") return;
        const { data, sessionId, metadata } = message.params!;
        film.push({ at: metadata.timestamp * 1_000, width: metadata.deviceWidth, data });
        void a.page.send("Page.screencastFrameAck", { sessionId }).catch(() => undefined);
      });
      await a.page.send("Page.startScreencast", { format: "png" });
      await front(a);
      await sleep(2_800);
      await a.page.send("Page.stopScreencast", {});
      stop();
      return film;
    };
    const spotOf = async () => (await a.page.evaluate(`(() => { const button = ${card}[0]; if (!button) return null; const box = button.getBoundingClientRect(); return { x: box.x, y: box.y, width: box.width, height: box.height, fill: getComputedStyle(button).backgroundColor }; })()`)) as Spot | null;
    /** Its frames since the tab was shown, and whether each has the button. */
    const readFilm = async (film: Film, spot: Spot | null) => {
      const shownAt = (await a.page.evaluate("window.__shownAt")) as number;
      const after = film.filter((frame) => frame.at >= shownAt);
      return { after, shownAt, drawn: spot === null ? [] : await Promise.all(after.map((frame) => isDrawn(b, frame, spot))) };
    };
    const elsewhere = await askHandoff();
    await front(a);
    const came = await within(30_000, async () => (await a.page.evaluate(`${card}.length`)) === 1);
    check("shown: the chat offers to send the handoff", came.ok);
    await a.page.evaluate(WATCH);
    await front(b);
    await sleep(6_000);
    const declined = await control.handoffs.decline(elsewhere);
    if (!declined.ok) throw new Error(`decline: ${declined.error}`);
    await sleep(300);
    await front(a);
    await sleep(2_800);
    const old = (await a.page.evaluate("window.__frames")) as Array<{ ms: number; offered: boolean }>;
    check("shown: answered elsewhere while the tab was hidden, no frame offers it again", old.length > 5 && old.every((frame) => !frame.offered), { frames: old.length, offered: old.filter((frame) => frame.offered).length });
    await presses(a, b);
    const waits = await askHandoff();
    await within(30_000, async () => (await a.page.evaluate(`${card}.length`)) === 1);
    await front(b);
    await sleep(6_000);
    await a.page.evaluate("window.__frames = [], 'noop'");
    if (CARD_BREAKS.has(values.break!)) await a.page.evaluate(stage(values.break));
    const film = await filmed();
    const still = (await a.page.evaluate("window.__frames")) as Array<{ ms: number; offered: boolean }>;
    const since = still.find((frame) => frame.offered)?.ms ?? null;
    const spot = await spotOf();
    const { after, drawn, shownAt } = await readFilm(film, spot);
    const first = drawn.indexOf(true);
    const picture = { frames: after.length, drawnAfter: first === -1 ? null : Math.round(after[first]!.at - shownAt), atTheEnd: drawn.at(-1) ?? false };
    if (after.length > 0) fs.writeFileSync(path.join(out, "shown-again.png"), Buffer.from(after.at(-1)!.data, "base64"));
    check("shown: one that still waits is offered again within half a second, and stays", since !== null && since <= 500 && still.filter((frame) => frame.ms > since).every((frame) => frame.offered), { ms: since });
    check("shown: it is drawn, in the tab's own picture, within half a second, and stays", picture.drawnAfter !== null && picture.drawnAfter <= 500 && drawn.slice(first).every(Boolean), picture);
    // One the person had in view: it must not leave the picture for a single frame when they come back. What the
    // browser shows first is the tab's old picture, with the card in it.
    if (!CARD_BREAKS.has(values.break!)) {
      if (values.break === "blank") await addStyle(a, ":root[data-catching-up=now] [data-launcher-fed] { opacity: 0 !important; transition: none !important; }");
      const seen: Array<string> = [];
      for (let round = 0; round < Number(values.seen); round += 1) {
        await front(b);
        await sleep(6_000);
        const { after: frames, drawn: has, shownAt: from } = await readFilm(await filmed(), spot);
        seen.push(frames.map((frame, at) => `${Math.round(frame.at - from)}${has[at] ? "" : " BLANK"}`).join(", "));
      }
      check("shown: one that was in view before is in every frame of the tab's picture", spot !== null && seen.length > 0 && seen.every((frames) => frames !== "" && !frames.includes("BLANK")), { rounds: seen.length, blank: seen.filter((frames) => frames.includes("BLANK")).length, framesMs: seen });
    }
    if (spot !== null) {
      const at = { x: spot.x + spot.width / 2, y: spot.y + spot.height / 2, button: "left", clickCount: 1 };
      for (const type of ["mousePressed", "mouseReleased"]) await a.page.send("Input.dispatchMouseEvent", { type, ...at });
    }
    let answer = "";
    const sent = await within(5_000, async () => {
      const list = await control.handoffs.list(CHIEF);
      answer = (list.ok ? list.value.records : []).find((record) => record.id === waits)?.state ?? "gone";
      return answer !== "awaiting-owner";
    });
    check("shown: a click on it sends the handoff", sent.ok, { state: answer, ms: sent.ms });
    await a.page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });

    // ---- discarded: as Chrome does by itself when memory is short, from its own page for it, in the moment a tab that
    // was just hidden still has its place (a hidden tab holds none for longer).
    const internal = await chrome.newPage({ tab: true });
    await internal.goto("chrome://chrome-urls/");
    const press = (find: string) => within(10_000, async () => (await internal.evaluate(`(() => { const all = []; const walk = (root) => { for (const node of root.querySelectorAll("*")) { all.push(node); if (node.shadowRoot) walk(node.shadowRoot); } }; walk(document); const found = (${find})(all); found?.click(); return found !== undefined; })()`)) === true);
    await press(`(all) => all.find((node) => /BUTTON/.test(node.tagName) && /enable/i.test(node.textContent))`);
    await sleep(300);
    await internal.goto("chrome://discards/");
    await front(a);
    const holds = await within(3_000, async () => (await places(b)) === 1 && a.open() === 1);
    // The name Chrome's page lists it by. It stays: the app writes its count there, and the handoff just sent is answered about now.
    await a.page.evaluate("document.title = 'discard me', Object.defineProperty(document, 'title', { set: () => undefined, configurable: true }), 'noop'");
    await sleep(1_500);
    await chrome.send("Target.activateTarget", { targetId: internal.targetId });
    const hiddenAt = Date.now();
    // Chrome never discards a tab DevTools watches.
    await chrome.send("Target.detachFromTarget", { sessionId: a.page.sessionId });
    const heldStill = (await places(b)) === 1;
    const pressed = await press(`(all) => all.filter((node) => node.tagName === "TR" && node.textContent.includes("discard me")).flatMap((row) => [...row.querySelectorAll("*")]).find((node) => /urgent discard/i.test(node.textContent) && node.children.length === 0)`);
    const freed = await within(4_000, async () => (await places(b)) === 0);
    check("discarded: a tab with a place gives it up, sooner than one that is only hidden", holds.ok && heldStill && pressed.ok && freed.ok && Date.now() - hiddenAt < 4_500, { ms: Date.now() - hiddenAt, holds: holds.ok, heldStill, pressed: pressed.ok });
    await internal.close();

    // ---- windows
    // By what is open now, not by the ids they had: a discarded tab has a new one, and comes back in view when the others go.
    const pages = async () => ((await chrome!.send("Target.getTargets")) as { targetInfos: Array<{ targetId: string; type: string; url: string }> }).targetInfos.filter((target) => target.type === "page" && target.url.startsWith(web));
    const missed = (await pages()).filter((page) => !tabs.some((tab) => tab.page.targetId === page.targetId)).length;
    say(`closing the tabs, ${missed} with another id than it had`);
    const gone = await within(10_000, async () => {
      const open = await pages();
      for (const page of open) await chrome!.send("Target.closeTarget", { targetId: page.targetId }).catch(() => undefined);
      return open.length === 0;
    });
    if (!gone.ok) throw new Error("the first tabs don't close");
    const windows: Array<Tab> = [];
    for (let at = 0; at < 9; at += 1) {
      windows.push(await newTab(chief, false));
      const came = await within(30_000, async () => (await windows[at]!.page.evaluate(ready)) === true);
      if (!came.ok) check(`windows: window ${at + 1} opens`, false, came);
    }
    await sleep(4_500);
    const inView = await Promise.all(windows.map(visibility));
    check("windows: nine windows, all in view", inView.every((state) => state === "visible"), inView);
    const said = await Promise.all(windows.map(trouble));
    check("windows: four hold a stream, the other five say why", holding(windows) === 4 && said.filter((line) => line === "tabs").length === 5 && windows.every((tab, at) => (tab.open() > 0) === (said[at] === null)), { open: windows.map((tab) => tab.open()), said, places: await places(windows[0]!) });
    const without = () => windows.filter((tab) => tab.open() === 0);
    await without()[0]!.page.screenshot(path.join(out, "too-many.png"));
    // The chat is live in a window with no place: a message sent elsewhere shows at once.
    const quiet = without()[0]!;
    await withT3Script(admin, (client) => client.send(homes[CHIEF]!, "Are you there in every window?"));
    const chat = await within(10_000, async () => (await quiet.page.evaluate("document.querySelector('[data-testid=chat-feed]')?.textContent.includes('Are you there in every window?') ?? false")) === true);
    check("windows: the chat of one without a place is live all the same", chat.ok, { ms: chat.ms });

    /** One of those holding a stream goes `how`: another has its place how soon, and loses its line. */
    const goes = async (how: string, away: (tab: Tab) => Promise<unknown>, ms: number) => {
      const holder = windows.find((tab) => tab.open() > 0)!;
      const waits = without().filter((tab) => tab !== holder);
      windows.splice(windows.indexOf(holder), 1);
      let next: Tab | undefined;
      const watched = within(ms, () => (next = waits.find((tab) => tab.open() > 0)) !== undefined);
      await away(holder);
      const got = await watched;
      const quietNow = next === undefined ? { ok: false } : await within(1_000, async () => (await trouble(next!)) === null);
      check(`windows: one ${how}, another has its place`, got.ok && quietNow.ok, { ms: got.ms });
      return holder;
    };
    await goes("closed", (tab) => tab.page.close(), 2_000);
    // Its process ended, as a crash or a full memory ends it. Not DevTools' Page.crash: in Chrome 159 on a runner that
    // process was still ending after 40 s, and a process that hasn't ended keeps its place and its connection.
    const holder = windows.find((tab) => tab.open() > 0)!;
    const pid = await processOf(values.break === "other" ? windows.at(-1)! : holder);
    const crashed = new Set<Tab>();
    for (const tab of windows) tab.page.on((message: { method?: string }) => void (message.method === "Inspector.targetCrashed" && crashed.add(tab)));
    await Promise.all(windows.map((tab) => tab.page.send("Inspector.enable", {})));
    await goes("crashed", async (tab) => {
      if (tab !== holder) throw new Error("another window holds the first stream now");
      if (signalEach(chrome!.processes().filter((seen) => seen.pid === pid), "SIGKILL").length === 0) throw new Error("the window's process is not under this run's browser");
    }, 2_000);
    // Chrome's own word for it: this window's process, and no other's.
    const word = await within(2_000, async () => crashed.size > 0);
    check("windows: the one that crashed is the one that held the stream", word.ok && crashed.size === 1 && crashed.has(holder), { crashed: crashed.size, holder: crashed.has(holder) });
    await holder.page.close();
    await goes("hidden by another tab", async (tab) => {
      await tab.page.send("Emulation.setFocusEmulationEnabled", { enabled: false });
      // A link that opens a new tab, as a person's click does: it comes in front, in the same window.
      await tab.page.send("Runtime.evaluate", { expression: "window.open('about:blank'), 'noop'", userGesture: true });
      if (!(await within(2_000, async () => (await visibility(tab)) === "hidden")).ok) throw new Error("the tab isn't hidden");
    }, 3_000);
    const kept = await goes("put away for Back", async (tab) => {
      await tab.page.evaluate("addEventListener('pageshow', (event) => { window.__back = event.persisted; }), 'noop'");
      await tab.page.goto(`${web}/openbots-build.json`);
    }, 2_000);
    const history = (await kept.page.send("Page.getNavigationHistory", {})) as { entries: Array<{ id: number }> };
    await kept.page.send("Page.navigateToHistoryEntry", { entryId: history.entries.at(-2)!.id }).catch(() => undefined);
    const again = await within(10_000, async () => (await kept.page.evaluate("window.__back === true").catch(() => false)) === true);
    check("windows: that page comes back from the browser's own copy (what this checks)", again.ok);
    const places4 = await places(kept);
    check("windows: never more than four places taken", places4 === 4, places4);
  }

  // ---- cost
  const cost = Number(values.cost);
  if (cost > 0) {
    // The launcher's own CPU time, where /proc says it (its pid from its state), in ms.
    const launcher = (JSON.parse(fs.readFileSync(path.join(scratch, "run", "state.json"), "utf8")) as { supervisorPid?: number });
    const pid = launcher.supervisorPid ?? null;
    const cpu = () => {
      try {
        const [user, system] = fs.readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1]!.split(" ").slice(11, 13).map(Number);
        return (user! + system!) * 10;
      } catch {
        return null;
      }
    };
    await sleep(65_000);
    const from = Date.now();
    const spent = cpu();
    await sleep(cost * 1_000);
    const after = cpu();
    const all = tabs.flatMap((tab) => tab.calls.filter((call) => call.at >= from && !call.what.startsWith("OPTIONS")));
    const kinds = new Map<string, number>();
    for (const call of all) kinds.set(call.what, (kinds.get(call.what) ?? 0) + 1);
    say(`cost: ${JSON.stringify({ tabs: tabs.length, seconds: cost, launcherCpuMsAMinute: spent === null || after === null ? null : Math.round(((after - spent) * 60) / cost), aMinute: Math.round((all.length * 600) / cost) / 10, open: tabs.map((tab) => tab.open()), kinds: Object.fromEntries([...kinds].sort((x, y) => y[1] - x[1])) })}`);
  }
} catch (error) {
  exitCode = 1;
  check("the run", false, String((error as Error)?.stack ?? error));
} finally {
  cleanUp();
}
const failed = checks.filter((entry) => !entry.ok).length;
say(JSON.stringify({ checks: checks.length, failed }));
process.exit(failed > 0 || exitCode !== 0 ? 1 : 0);

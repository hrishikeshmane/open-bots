#!/usr/bin/env node
// The frame cost of the app's most used animations, measured and filmed on a PRIVATE stack with the
// fake agent, in headless Chrome against the built bot-web:
//
//   sidebar   desktop: ⌘B (Ctrl+B off a Mac) folds the sidebar to the rail and opens it again (the
//             app's only sidebar toggle; the columns change with no motion). Phone: the roster is
//             the home screen, so a tap on a Bot's row pushes its chat and Back returns home.
//   dialog    Settings, the dialog a person opens most: the account menu (a popover on desktop, a
//             bottom sheet on a phone), then Settings (a modal on desktop, its own screen on a phone),
//             closed with Escape (desktop) or Back (phone).
//   card      an approval card rising into the chat's decision dock (the fake agent's `/approve`).
//   composer  five lines typed with Shift+Enter (the field grows), then Enter (it shrinks after send).
//   tasks     an approval answered with Allow once on the Tasks page: its row fades, and its space
//             closes once the pointer leaves the list (a phone has no resting pointer: it closes at once).
//   copy      a reply's code block copied with its Copy button: the icon turns to the check (a click
//             or tap; the page is given clipboard access and focus so the copy really happens).
//
// Each case is one scenario at one shape (1440 = 1440x900 mouse, 390 = 390x844 touch at DPR 3), one
// CPU throttle (Emulation.setCPUThrottlingRate, applied only while the animation runs) and, with
// --reduced-motion, once more at the first throttle with prefers-reduced-motion: reduce. A case runs
// twice: a measured pass under a DevTools trace (no screencast, which costs frames itself), then a
// filmed pass (Page.startScreencast, every frame the compositor sends, as PNG). Per case it reports,
// for the window from the action to the animation settled, what scripts/lib/motionTrace.mjs counts:
//   ticks       animation frames the page ran (requestAnimationFrame callbacks)
//   frames      frames the compositor presented (PipelineReporter, state PRESENTED_*)
//   dropped     frames the compositor dropped that affect smoothness (PipelineReporter, STATE_DROPPED)
//   late        animation-frame intervals on the page's clock over 25 ms: a missed 16.7 ms refresh
//   longest     the longest animation-frame interval, ms
//   long        main-thread tasks over 50 ms (trace RunTask); task ms the longest main-thread task
// into DIR/<scenario>-<shape>-<throttle>x[-reduced]/ (frames.json and NNNN.png), DIR/summary.json
// and a table. Exit 1 when a case could not be driven; the table says which step and why.
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/motion-trace.ts [--t3-port 5091 --control-port 5092 --web-port 5093] [--out DIR]
//     [--only sidebar,dialog,card,composer,tasks,copy] [--shapes 1440,390] [--throttle 1,4] [--reduced-motion]
//     [--film-slow N] [--state-root DIR] [--keep]
//   --existing: use the stack this shell's env names (OPEN_BOTS_DEV_DIR and its ports, started with
//     `npm run openbots -- start`) instead of a scratch one.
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
// @ts-expect-error plain JS helper
import { launchChrome } from "./cdp.mjs";
// @ts-ignore: plain JS helper
import { analyzeTrace as analyzeMotionTrace, LATE_MS, LONG_TASK_MS, MARK_END, MARK_START } from "../lib/motionTrace.mjs";
// @ts-ignore: plain JS helper
import { serverPortFromEnv } from "../lib/serverPort.mjs";
import { removeState } from "./removeState.mjs";

const USAGE = `node scripts/qa/motion-trace.ts [--out DIR] [--only sidebar,dialog,card,composer,tasks,copy] [--shapes 1440,390]
  [--throttle 1,4] [--reduced-motion] [--film-slow N] [--t3-port N --control-port N --web-port N] [--state-root DIR] [--keep] [--existing]
Measures and films the app's most used animations (see the head of this file). Build bot-web first.`;
const SCENARIOS = ["sidebar", "dialog", "card", "composer", "tasks", "copy"] as const;
type Scenario = (typeof SCENARIOS)[number];
const SHAPES: Record<string, { readonly width: number; readonly height: number; readonly mobile: boolean }> = {
  "1440": { width: 1440, height: 900, mobile: false },
  "390": { width: 390, height: 844, mobile: true },
};

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const say = (text: string) => process.stdout.write(`${text}\n`);
let values: Record<string, string | boolean | undefined>;
try {
  values = parseArgs({
    options: {
      "web-port": { type: "string", default: "5093" },
      "t3-port": { type: "string", default: "5091" },
      "control-port": { type: "string", default: "5092" },
      out: { type: "string", default: path.join(os.tmpdir(), "motion-trace") },
      only: { type: "string", default: SCENARIOS.join(",") },
      shapes: { type: "string", default: "1440,390" },
      throttle: { type: "string", default: "1,4" },
      "reduced-motion": { type: "boolean", default: false },
      "film-slow": { type: "string", default: "1" },
      "state-root": { type: "string", default: os.tmpdir() },
      keep: { type: "boolean", default: false },
      existing: { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  }).values;
} catch (error) {
  say(`${error instanceof Error ? error.message : String(error)}\n${USAGE}`);
  process.exit(2);
}
if (values.help) {
  say(USAGE);
  process.exit(0);
}
/** The filmed pass plays CSS and WAAPI animations this many times slower (Animation.setPlaybackRate): a screencast sends a frame only when the last one is acknowledged, so a 120 ms swap shows in one or two frames at full speed. The measured pass always runs at full speed. */
const filmSlow = Number(values["film-slow"]);
const only = String(values.only).split(",").map((name) => name.trim()).filter(Boolean) as Array<Scenario>;
const shapes = String(values.shapes).split(",").map((name) => name.trim()).filter(Boolean);
const throttles = String(values.throttle).split(",").map(Number);
const problems = [
  ...(Number.isFinite(filmSlow) && filmSlow >= 1 && filmSlow <= 50 ? [] : [`--film-slow: "${values["film-slow"]}" is not a number from 1 to 50`]),
  ...only.filter((name) => !SCENARIOS.includes(name)).map((name) => `--only: no scenario "${name}" (${SCENARIOS.join(", ")})`),
  ...shapes.filter((name) => !(name in SHAPES)).map((name) => `--shapes: no shape "${name}" (${Object.keys(SHAPES).join(", ")})`),
  ...throttles.filter((rate) => !Number.isFinite(rate) || rate < 1).map((rate) => `--throttle: ${rate} is not a rate of 1 or more`),
];
const ports = values.existing
  ? { web: process.env.OPEN_BOTS_WEB_PORT ?? "", t3: serverPortFromEnv(process.env, ""), control: process.env.OPEN_BOTS_CONTROL_PORT ?? "" }
  : { web: String(values["web-port"]), t3: String(values["t3-port"]), control: String(values["control-port"]) };
for (const port of Object.values(ports)) {
  if (!port || ["3773", "3774", "4773", "4779", "5174"].includes(port)) problems.push(`port "${port}" is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (values.existing && !process.env.OPEN_BOTS_DEV_DIR) problems.push("--existing: OPEN_BOTS_DEV_DIR names no stack in this shell");
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) problems.push("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
if (problems.length > 0) {
  say(`${problems.join("\n")}\n${USAGE}`);
  process.exit(2);
}

const state = values.existing ? path.resolve(process.env.OPEN_BOTS_DEV_DIR ?? "") : fs.mkdtempSync(path.join(path.resolve(String(values["state-root"])), "motion-"));
// The scratch server's name is "openbots-demo" (it reads `hostnamectl --pretty`), so no frame shows
// this computer's host name; the dialog case checks that (an --existing stack shows its own name).
const bin = path.join(state, "bin");
if (!values.existing) {
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, "hostnamectl"), "#!/bin/sh\necho openbots-demo\n", { mode: 0o755 });
}
const hostWords = [os.hostname(), os.hostname().split(".")[0]!, os.userInfo().username].filter((word) => word.length >= 3);
const env = { ...process.env, ...(values.existing ? {} : { PATH: `${bin}${path.delimiter}${process.env.PATH ?? ""}` }), OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: state, OPEN_BOTS_SERVER_PORT: ports.t3, OPEN_BOTS_CONTROL_PORT: ports.control, OPEN_BOTS_WEB_PORT: ports.web };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const FAKE = { instanceId: "fake", model: "default" };
const SLUG = "motion-check";
const out = path.resolve(String(values.out));
const t3Url = `http://127.0.0.1:${ports.t3}`;
const web = `http://127.0.0.1:${ports.web}`;
// The account menu's button: the sidebar's face on desktop, the home bar's on a phone (it opens the account sheet).
const ACCOUNT = `[data-testid=account-button], [data-testid=home-bar] button[aria-label="Account"]`;
const MOD = process.platform === "darwin" ? 4 : 2;

/** A step that failed, said as the step and its reason: what the table prints for a case. */
class StepError extends Error {}
async function step<T>(name: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof StepError) throw error;
    const reason = error instanceof Error ? error.message : String(error);
    throw new StepError(`${name}: ${reason.split("\n")[0]!.slice(0, 300)}`);
  }
}

// ---- the trace --------------------------------------------------------------------------------

type TraceEvent = { readonly name: string; readonly ph: string; readonly pid: number; readonly tid: number; readonly ts: number; readonly dur?: number; readonly args?: Record<string, any> };
type Measure = { readonly windowMs: number; readonly ticks: number; readonly frames: number; readonly dropped: number; readonly late: number; readonly longestFrameMs: number; readonly longTasks: number; readonly longestTaskMs: number };
const analyzeTrace = analyzeMotionTrace as (events: ReadonlyArray<TraceEvent>, gaps: ReadonlyArray<number>) => Measure | string;
const CATEGORIES = ["devtools.timeline", "disabled-by-default-devtools.timeline", "disabled-by-default-devtools.timeline.frame", "toplevel", "cc", "benchmark"];

/** Frame intervals on the page's own clock between start and stop (left on window.__motion). */
const RAF_START = `(() => { const m = (window.__motion = { gaps: [], last: null, on: true }); const tick = (now) => { if (!m.on) return; if (m.last !== null) m.gaps.push(now - m.last); m.last = now; requestAnimationFrame(tick); }; requestAnimationFrame(tick); console.timeStamp(${JSON.stringify(MARK_START)}); return "noop"; })()`;
const RAF_STOP = `(() => { console.timeStamp(${JSON.stringify(MARK_END)}); const m = window.__motion; if (!m) return "[]"; m.on = false; return JSON.stringify(m.gaps); })()`;

// ---- the run ----------------------------------------------------------------------------------

type Row = { readonly case: string; readonly scenario: Scenario; readonly shape: string; readonly throttle: number; readonly reduced: boolean; readonly measure?: Measure; readonly film?: number; readonly loadavg: number; readonly failed?: string; readonly note?: string };
const rows: Array<Row> = [];
let exitCode = 0;
let chrome: { newPage: (options: object) => Promise<any>; send: (method: string, params?: object) => Promise<any>; onEvent: (fn: (message: any) => void) => () => void; close: () => void } | null = null;

try {
  if (!values.existing) await step("start the scratch stack", async () => openbots("start", "--port", ports.t3, "--control-port", ports.control, "--web-port", ports.web));
  const t3 = (...scopes: Array<string>) => ({ url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token });
  const homeThreadId = await step("make the Bot", async () => {
    const control = makeControlClient({ url: `http://127.0.0.1:${ports.control}`, token: fs.readFileSync(path.join(state, "control", "token"), "utf8").trim() });
    await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) =>
      client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
    );
    const known = path.join(state, "motion-trace-bot.json");
    const listing = await control.listBots();
    if (!listing.ok) throw new Error(`private control API: ${listing.error}`);
    if (listing.value.bots.some((bot: { readonly botId: string }) => bot.botId === SLUG)) {
      if (!fs.existsSync(known)) throw new Error(`a Bot "${SLUG}" exists that this script did not make (no ${known}): use another stack`);
      return (JSON.parse(fs.readFileSync(known, "utf8")) as { homeThreadId: string }).homeThreadId;
    }
    const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
    await control.createBotFolder(SLUG);
    // The real path: T3 keeps a project's root resolved, and a symlinked $HOME would not match it.
    const workspaceRoot = fs.realpathSync(path.join(listing.value.root, SLUG));
    const spec = { specVersion: 1, id: SLUG, version: "1.0.0", name: "Motion Check", description: "Holds still while it is measured.", avatar: { shape: "squircle", color: "#4b7be5" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa motion trace" } };
    const botJson = `${JSON.stringify(spec, null, 2)}\n`;
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: spec.name }));
    await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
    // approval-required: in other modes T3 answers permission requests itself and no card shows.
    const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: spec.name, model: FAKE, runtimeMode: "approval-required" }));
    await withT3Script(t3(), (client) => client.pinThread(threadId));
    const botState = { ...(botStateJson(adoptBotState({ slug: SLUG, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
    const saved = await control.putBotState(SLUG, botState as never, { create: true });
    if (!saved.ok) throw new Error(`BotState: ${saved.error}`);
    fs.writeFileSync(known, JSON.stringify({ homeThreadId: threadId }));
    return threadId;
  });
  const sendToBot = (text: string) => withT3Script(t3("orchestration:operate", "orchestration:read"), (client) => client.send(homeThreadId, text));
  const respond = (requestId: string, decision: "accept" | "decline") => withT3Script(t3("orchestration:operate", "orchestration:read"), (client) => client.respond(homeThreadId, requestId, decision));
  const botUrl = `${web}/bots/${SLUG}`;

  chrome = await step("start Chrome", () => launchChrome());
  const traceEvents: Array<TraceEvent> = [];
  chrome!.onEvent((message) => {
    if (message.method === "Tracing.dataCollected") traceEvents.push(...message.params.value);
  });
  const traceStart = async () => {
    traceEvents.length = 0;
    await chrome!.send("Tracing.start", { traceConfig: { includedCategories: CATEGORIES, recordMode: "recordContinuously" }, transferMode: "ReportEvents" });
  };
  const traceStop = async (): Promise<Array<TraceEvent>> => {
    const complete = new Promise<void>((resolve) => {
      const off = chrome!.onEvent((message) => {
        if (message.method === "Tracing.tracingComplete") {
          off();
          resolve();
        }
      });
    });
    await chrome!.send("Tracing.end");
    await complete;
    return [...traceEvents];
  };

  type Page = Awaited<ReturnType<NonNullable<typeof chrome>["newPage"]>>;
  const pairLink = () => {
    const found = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", ports.web))?.[0];
    if (!found) throw new Error("`openbots pair` printed no pairing link");
    return found;
  };

  for (const shapeName of shapes) {
    const shape = SHAPES[shapeName]!;
    const combos = [...throttles.map((throttle) => ({ throttle, reduced: false })), ...(values["reduced-motion"] ? [{ throttle: throttles[0]!, reduced: true }] : [])];
    for (const combo of combos) {
      let page: Page | null = null;
      try {
        page = await step("open the page", async () => {
          const opened = await chrome!.newPage({ width: shape.width, height: shape.height, mobile: shape.mobile });
          await opened.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: combo.reduced ? "reduce" : "no-preference" }] });
          await opened.goto(pairLink());
          await opened.waitFor("[data-testid=app-shell], [data-testid=composer-input], [data-testid=roster-row]", { timeout: 45_000 }).catch(() => undefined);
          await sleep(1500);
          return opened;
        });
      } catch (error) {
        for (const scenario of only) rows.push({ case: caseName(scenario, shapeName, combo.throttle, combo.reduced), scenario, shape: shapeName, throttle: combo.throttle, reduced: combo.reduced, loadavg: os.loadavg()[0]!, failed: (error as Error).message });
        continue;
      }
      const p: Page = page!;
      const center = async (selector: string) => {
        const at = (await p.evaluate(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((node) => node.checkVisibility()); if (!el) return null; el.scrollIntoView({ block: "nearest" }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`)) as { x: number; y: number } | null;
        if (at === null) throw new Error(`nothing visible matches ${selector}`);
        return at;
      };
      /** A press as a person makes it: a tap on the phone shape, a mouse click on desktop. */
      const press = async (selector: string) => {
        const at = await center(selector);
        if (shape.mobile) {
          await p.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: at.x, y: at.y, id: 1, radiusX: 4, radiusY: 4, force: 1 }] });
          await p.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
          return;
        }
        await p.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y, button: "none", buttons: 0 });
        await p.send("Input.dispatchMouseEvent", { type: "mousePressed", x: at.x, y: at.y, button: "left", buttons: 1, clickCount: 1 });
        await p.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: at.x, y: at.y, button: "left", buttons: 0, clickCount: 1 });
      };
      const key = async (name: string, modifiers = 0) => {
        const codes: Record<string, [string, number, string | undefined]> = { Enter: ["Enter", 13, "\r"], Escape: ["Escape", 27, undefined], b: ["KeyB", 66, "b"] };
        const [code, vk, text] = codes[name]!;
        await p.send("Input.dispatchKeyEvent", { type: modifiers ? "rawKeyDown" : "keyDown", key: name, code, windowsVirtualKeyCode: vk, modifiers, ...(modifiers || text === undefined ? {} : { text }) });
        await p.send("Input.dispatchKeyEvent", { type: "keyUp", key: name, code, windowsVirtualKeyCode: vk, modifiers });
      };
      const until = (what: string, expression: string, timeout = 30_000) => step(`wait for ${what}`, () => p.waitFor(new Function(`return (${expression});`) as () => boolean, { timeout }));
      const goto = async (url: string, ready: string) => {
        await p.goto(url);
        // A busy host's first read of bot.json can fail before the server connection is up; a focus retries it.
        for (let tries = 0; tries < 20; tries += 1) {
          if (await p.evaluate(`!!document.querySelector(${JSON.stringify(ready)})`)) break;
          await p.evaluate(`window.dispatchEvent(new Event("focus")), "noop"`);
          await sleep(1000);
        }
        await p.waitFor(ready, { timeout: 30_000 });
        await sleep(1200);
      };
      const pendingCard = `document.querySelector("[data-testid=decision-dock] [data-testid=approval-card]")`;
      const clearCards = async () => {
        for (let tries = 0; tries < 10; tries += 1) {
          const ids = (await p.evaluate(`JSON.stringify([...document.querySelectorAll("[data-testid=approval-card][data-request-id]")].map((card) => card.dataset.requestId))`)) as string;
          const list = JSON.parse(ids) as Array<string>;
          if (list.length === 0) return;
          for (const id of new Set(list)) await respond(id, "decline").catch(() => undefined);
          await sleep(1500);
        }
      };

      /** Each scenario: `ready` puts the page where the animation starts (outside the window), `act` is the window. */
      const SCRIPTS: Record<Scenario, { readonly ready: () => Promise<void>; readonly act: () => Promise<void>; readonly after?: () => Promise<void>; readonly settleMs: number }> = {
        sidebar: shape.mobile
          ? {
              ready: async () => {
                if (!(await p.evaluate(`location.pathname === "/" && !!document.querySelector("[data-testid=roster-row]")`))) await step("open the home screen", () => goto(`${web}/`, "[data-testid=roster-row]"));
              },
              act: async () => {
                await step("tap the Bot's row on the home screen", () => press(`a[href="/bots/${SLUG}"]`));
                await until("the chat", `location.pathname === "/bots/${SLUG}" && !!document.querySelector("[data-testid=composer-input]")?.checkVisibility()`);
                await sleep(700);
                await step("go back home", async () => {
                  const back = await p.evaluate(`!![...document.querySelectorAll('[data-testid=main-pane] a[href="/"], [data-testid=main-pane] button[aria-label="Back"]')].find((el) => el.checkVisibility())`);
                  if (back) await press(`[data-testid=main-pane] a[href="/"], [data-testid=main-pane] button[aria-label="Back"]`);
                  else await p.evaluate(`history.back(), "noop"`);
                });
                await until("the home screen", `location.pathname === "/" && !![...document.querySelectorAll("[data-testid=roster-row]")].find((row) => row.checkVisibility())`);
              },
              settleMs: 700,
            }
          : {
              ready: async () => {
                if (!(await p.evaluate(`location.pathname === "/bots/${SLUG}" && !!document.querySelector("[data-testid=composer-input]")`))) await step("open the chat", () => goto(botUrl, "[data-testid=composer-input]"));
                await until("the open sidebar", `document.querySelector("[data-testid=sidebar]")?.dataset.form === "open"`);
                await p.evaluate(`document.activeElement?.blur?.(), "noop"`);
              },
              act: async () => {
                await key("b", MOD);
                await until("the rail", `document.querySelector("[data-testid=sidebar]")?.dataset.form === "rail"`, 15_000);
                await sleep(700);
                await key("b", MOD);
                await until("the open sidebar again", `document.querySelector("[data-testid=sidebar]")?.dataset.form === "open"`, 15_000);
              },
              settleMs: 700,
            },
        dialog: {
          ready: async () => {
            if (shape.mobile) {
              if (!(await p.evaluate(`location.pathname === "/" && !!document.querySelector(${JSON.stringify(ACCOUNT)})`))) await step("open the home screen", () => goto(`${web}/`, ACCOUNT));
            } else if (!(await p.evaluate(`location.pathname === "/bots/${SLUG}" && !!document.querySelector("[data-testid=composer-input]")`))) await step("open the chat", () => goto(botUrl, "[data-testid=composer-input]"));
          },
          act: async () => {
            const from = (await p.evaluate("location.pathname")) as string;
            await step("open the account menu", () => press(ACCOUNT));
            await until("the account menu", `!![...document.querySelectorAll("[data-testid=account-settings]")].find((el) => el.checkVisibility())`);
            await sleep(350);
            await step("choose Settings", () => press("[data-testid=account-settings]"));
            await until("Settings", `location.pathname.startsWith("/settings")`);
            await sleep(900);
            const text = (await p.evaluate("document.body.innerText")) as string;
            const shown = hostWords.find((word) => text.includes(word));
            if (shown !== undefined) throw new StepError("read Settings: it shows this computer's host name, so its frames are not kept (run without --existing: the scratch stack has a stand-in name)");
            await step("close Settings", async () => {
              if (!shape.mobile) return key("Escape");
              const back = `[aria-label="Back"], [data-testid=settings-back]`;
              if (await p.evaluate(`!![...document.querySelectorAll(${JSON.stringify(back)})].find((el) => el.checkVisibility())`)) return press(back);
              await p.evaluate(`history.back(), "noop"`);
            });
            await until("Settings closed", `location.pathname === ${JSON.stringify(from)}`);
          },
          settleMs: 600,
        },
        card: {
          ready: async () => {
            if (!(await p.evaluate(`location.pathname === "/bots/${SLUG}" && !!document.querySelector("[data-testid=composer-input]")`))) await step("open the chat", () => goto(botUrl, "[data-testid=composer-input]"));
            await step("answer earlier cards", clearCards);
            await until("no card waiting", `!${pendingCard}`, 30_000);
            await sleep(800);
          },
          act: async () => {
            await step("ask the fake agent for an approval", () => sendToBot("/approve publish the notes"));
            await until("the approval card", `!!${pendingCard}?.checkVisibility()`, 45_000);
          },
          after: () => step("answer the card", clearCards),
          settleMs: 900,
        },
        composer: {
          ready: async () => {
            if (!(await p.evaluate(`location.pathname === "/bots/${SLUG}" && !!document.querySelector("[data-testid=composer-input]")`))) await step("open the chat", () => goto(botUrl, "[data-testid=composer-input]"));
            await step("answer earlier cards", clearCards);
            await p.evaluate(`(() => { const el = document.querySelector("[data-testid=composer-input]"); el.focus(); return "noop"; })()`);
            await until("an idle chat", `!document.querySelector('[data-row-key="pending"]')`, 45_000);
          },
          act: async () => {
            const lines = ["Three things for the morning:", "the agenda for the review,", "the venue's hold until Friday,", "and the October receipts.", "Thanks!"];
            for (const [index, line] of lines.entries()) {
              for (const word of line.split(/(?<= )/)) {
                await p.send("Input.insertText", { text: word });
                await sleep(60);
              }
              if (index < lines.length - 1) {
                await p.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, modifiers: 8, text: "\r" });
                await p.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, modifiers: 8 });
                await sleep(120);
              }
            }
            const lineCount = (await p.evaluate(`document.querySelector("[data-testid=composer-input]").value.split("\\n").length`)) as number;
            if (lineCount !== lines.length) throw new StepError(`type five lines: the field has ${lineCount} lines (Shift+Enter did not add a line)`);
            await sleep(300);
            await key("Enter");
            await until("the field empty after send", `document.querySelector("[data-testid=composer-input]").value === ""`, 15_000);
          },
          after: () => until("the reply", `!document.querySelector('[data-row-key="pending"]')`, 60_000).then(() => undefined),
          settleMs: 700,
        },
        tasks: {
          ready: async () => {
            if (!(await p.evaluate(`location.pathname === "/tasks"`))) await step("open the Tasks page", () => goto(`${web}/tasks`, "[data-testid=tasks-page]"));
            // A short command: the Tasks page answers it in place (bot-kit tasks `allowInPlaceLines`).
            await step("ask the fake agent for an approval", () => sendToBot(`/script ${JSON.stringify({ steps: [{ run: "npm test", ask: true, onAccept: [{ say: "Tests passed." }] }] })}`));
            await until("a waiting row with Allow once", `[...document.querySelectorAll("[data-testid=task-row][data-kind=approval]")].some((row) => !row.closest("[data-leaving]") && row.querySelector("[data-testid=task-allow]")?.checkVisibility())`, 45_000);
            await sleep(900);
          },
          act: async () => {
            await step("press Allow once on the row", () => press(`[data-testid=task-row][data-kind=approval] [data-testid=task-allow]`));
            await until("the row answered", `![...document.querySelectorAll("[data-testid=task-row][data-kind=approval]")].some((row) => !row.closest("[data-leaving]"))`, 30_000);
            // Under a resting pointer the row only fades and keeps its space (TasksPage `useLeaving`); the
            // pointer moving off the list closes it, as a person's does.
            await sleep(400);
            if (!shape.mobile) await p.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 4, y: shape.height - 4, button: "none", buttons: 0 });
            await until("the row's space closed", `!document.querySelector("[data-testid=tasks-page] [data-leaving]")`, 15_000);
          },
          settleMs: 600,
        },
        copy: {
          ready: async () => {
            if (!(await p.evaluate(`location.pathname === "/bots/${SLUG}" && !!document.querySelector("[data-testid=composer-input]")`))) await step("open the chat", () => goto(botUrl, "[data-testid=composer-input]"));
            await step("answer earlier cards", clearCards);
            // A copy needs the clipboard and a focused page (headless Chrome grants neither by itself).
            await step("give the page the clipboard", async () => {
              await chrome!.send("Browser.grantPermissions", { origin: web, permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"] });
              await p.send("Emulation.setFocusEmulationEnabled", { enabled: true });
            });
            if (!(await p.evaluate(`!!document.querySelector("[data-testid=code-block]")`))) {
              await step("ask the fake agent for a reply with code", () => sendToBot(`/script ${JSON.stringify({ steps: [{ say: "Run this:\n\n```sh\nnpm run build\n```" }] })}`));
              await until("a code block", `!!document.querySelector("[data-testid=code-block]")?.checkVisibility() && !document.querySelector('[data-row-key="pending"]')`, 45_000);
            }
            // The check goes back to Copy after a moment: wait for it, and take the pointer off the button.
            await until("the Copy button at rest", `!![...document.querySelectorAll('[data-testid=code-block] button[aria-label="Copy code"]')].find((el) => el.checkVisibility())`, 15_000);
            if (!shape.mobile) await p.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 4, y: 4, button: "none", buttons: 0 });
            await sleep(600);
          },
          act: async () => {
            await step("press Copy on the code block", () => press('[data-testid=code-block] button[aria-label="Copy code"]'));
            await until("the check", `!![...document.querySelectorAll('[data-testid=code-block] button[aria-label="Copied"]')].find((el) => el.checkVisibility())`, 10_000);
          },
          settleMs: 500,
        },
      };

      for (const scenario of only) {
        const name = caseName(scenario, shapeName, combo.throttle, combo.reduced);
        const dir = path.join(out, name);
        fs.rmSync(dir, { recursive: true, force: true });
        fs.mkdirSync(dir, { recursive: true });
        const loadavg = Math.round(os.loadavg()[0]! * 10) / 10;
        const run = SCRIPTS[scenario];
        try {
          // The measured pass: trace on, no screencast.
          await run.ready();
          await traceStart();
          if (combo.throttle > 1) await p.send("Emulation.setCPUThrottlingRate", { rate: combo.throttle });
          await p.evaluate(RAF_START);
          try {
            await run.act();
            await sleep(run.settleMs);
          } finally {
            const gapsText = (await p.evaluate(RAF_STOP).catch(() => "[]")) as string;
            await p.send("Emulation.setCPUThrottlingRate", { rate: 1 }).catch(() => undefined);
            const events = await traceStop();
            (p as { gaps?: Array<number> }).gaps = JSON.parse(gapsText);
            (p as { events?: Array<TraceEvent> }).events = events;
          }
          const measure = analyzeTrace((p as { events: Array<TraceEvent> }).events, (p as { gaps: Array<number> }).gaps);
          if (typeof measure === "string") throw new StepError(`read the trace: ${measure}`);
          await run.after?.();
          // The filmed pass: the same animation, every frame the compositor sends.
          await run.ready();
          const film: Array<{ file: string; ms: number; at: number }> = [];
          const off = p.on((event: { method?: string; params?: { data: string; sessionId: number; metadata: { timestamp: number } } }) => {
            if (event.method !== "Page.screencastFrame" || !event.params) return;
            const file = `${String(film.length).padStart(4, "0")}.png`;
            fs.writeFileSync(path.join(dir, file), Buffer.from(event.params.data, "base64"));
            film.push({ file, at: event.params.metadata.timestamp * 1000, ms: 0 });
            void p.send("Page.screencastFrameAck", { sessionId: event.params.sessionId }).catch(() => undefined);
          });
          await p.send("Page.startScreencast", { format: "png", everyNthFrame: 1 });
          if (filmSlow > 1) {
            await p.send("Animation.enable");
            await p.send("Animation.setPlaybackRate", { playbackRate: 1 / filmSlow });
          }
          await sleep(200);
          if (combo.throttle > 1) await p.send("Emulation.setCPUThrottlingRate", { rate: combo.throttle });
          try {
            await run.act();
            await sleep(run.settleMs * filmSlow);
          } finally {
            await p.send("Emulation.setCPUThrottlingRate", { rate: 1 }).catch(() => undefined);
            if (filmSlow > 1) await p.send("Animation.setPlaybackRate", { playbackRate: 1 }).catch(() => undefined);
            await p.send("Page.stopScreencast").catch(() => undefined);
            off();
          }
          await run.after?.();
          const first = film[0]?.at ?? 0;
          const frames = film.map((frame) => ({ file: frame.file, ms: Math.round(frame.at - first) }));
          fs.writeFileSync(path.join(dir, "frames.json"), JSON.stringify({ case: name, scenario, shape: shapeName, throttle: combo.throttle, reducedMotion: combo.reduced, loadavg, measure, gaps: (p as { gaps: Array<number> }).gaps.map((gap) => Math.round(gap * 10) / 10), film: frames }, null, 2));
          rows.push({ case: name, scenario, shape: shapeName, throttle: combo.throttle, reduced: combo.reduced, measure, film: frames.length, loadavg });
          say(`${name}: ${measure.frames} frames, ${measure.dropped} dropped, ${measure.late} late, longest ${measure.longestFrameMs} ms, ${measure.longTasks} long tasks; ${frames.length} PNGs (load ${loadavg})`);
        } catch (error) {
          const reason = error instanceof StepError ? error.message : `unexpected: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
          rows.push({ case: name, scenario, shape: shapeName, throttle: combo.throttle, reduced: combo.reduced, loadavg, failed: reason });
          say(`${name}: COULD NOT DRIVE: ${reason}`);
          if (/host name/.test(reason)) fs.rmSync(dir, { recursive: true, force: true });
          else await p.screenshot(path.join(dir, "failed.png")).catch(() => undefined);
          await p.send("Emulation.setCPUThrottlingRate", { rate: 1 }).catch(() => undefined);
          await p.send("Page.stopScreencast").catch(() => undefined);
        }
      }
      await p.close();
    }
  }
} catch (error) {
  exitCode = 1;
  say(`COULD NOT RUN: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
} finally {
  chrome?.close();
  if (!values.existing) {
    try {
      openbots("stop");
    } catch {
      // already stopped
    }
    if (!values.keep) removeState(state);
  }
}

function caseName(scenario: string, shape: string, throttle: number, reduced: boolean): string {
  return `${scenario}-${shape}-${throttle}x${reduced ? "-reduced" : ""}`;
}

fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(
  path.join(out, "summary.json"),
  JSON.stringify({ counted: { ticks: "requestAnimationFrame callbacks", frames: "PipelineReporter presented", dropped: "PipelineReporter STATE_DROPPED affecting smoothness", late: `animation-frame intervals over ${LATE_MS} ms`, longTasks: `main-thread RunTask over ${LONG_TASK_MS} ms` }, rows }, null, 2),
);
const pad = (text: string | number, width: number) => String(text).padEnd(width);
say(`\n${pad("case", 30)}${pad("ticks", 7)}${pad("frames", 8)}${pad("dropped", 9)}${pad("late", 6)}${pad("longest", 9)}${pad("long", 6)}${pad("task ms", 9)}${pad("PNGs", 6)}load`);
for (const row of rows) {
  if (row.failed) say(`${pad(row.case, 30)}COULD NOT DRIVE: ${row.failed} (load ${row.loadavg})`);
  else say(`${pad(row.case, 30)}${pad(row.measure!.ticks, 7)}${pad(row.measure!.frames, 8)}${pad(row.measure!.dropped, 9)}${pad(row.measure!.late, 6)}${pad(row.measure!.longestFrameMs, 9)}${pad(row.measure!.longTasks, 6)}${pad(row.measure!.longestTaskMs, 9)}${pad(row.film ?? 0, 6)}${row.loadavg}`);
}
say(`summary: ${path.join(out, "summary.json")}`);
const failed = rows.filter((row) => row.failed).length;
process.exit(failed > 0 || exitCode !== 0 ? 1 : 0);

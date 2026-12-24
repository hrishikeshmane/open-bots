#!/usr/bin/env node
// Research 29's small work packages against the PRODUCTION build, on a PRIVATE throwaway stack
// (this checkout's launcher, a scratch state dir, its own ports; never 3773/3774 or the shared
// 4773/4779/5174) with the fake agent (no model call), in headless Chrome over CDP (cdp.mjs):
//
//   phone-return (WP3, T3 #21763): Return makes a new line while the on-screen keyboard is up.
//     Emulating a viewport can't open a keyboard (Emulation.setDeviceMetricsOverride shrinks
//     innerHeight with the viewport, which the detector reads as closed), so an init script installs
//     a fake before the bundle loads: `navigator.virtualKeyboard` (Chromium's API, its
//     `geometrychange`) or a fake `window.visualViewport` that shrinks 344px at the same width
//     (the iOS path). At 390 (both fakes) and 820 (the tablet box): Return adds a line and sends
//     nothing; the send arrow sends both lines and folds the keyboard (focus leaves the field);
//     while the Bot works a steer keeps it up; with no keyboard Return sends (390 and 1440).
//
//   markdown (WP5): the fake agent's `markdown-wide` reply at 390 and 1440. The wide table fits the
//     lane (nothing scrolls sideways; T3 #26449): at 390 its bubble takes the column (H5), while the
//     `markdown` reply before it (a table that fits, a code block) keeps its bubble; the Arabic
//     paragraph that opens with an English term reads right to left, inline code is isolated left to
//     right (#22777); a real double-click selects the whole inline code pill (#26639); the quote
//     keeps the text colour (#24036); an Arabic draft in the composer and an Arabic bubble read right
//     to left.
//   agent-messages (WP12): a handoff envelope delivered from another Bot's chat (senderThreadId, no
//     ledger record) while the Bot works: the queue line says "Another agent · <its words>", never
//     the raw `<handoff-…>` tags, and has no "Send now"; once it runs, its bubble folds to one line
//     ("Another agent sent a message") and a tap opens its words with the tags stripped: no
//     `<handoff-` text visible before or after, dark and light; its quote (1440, the toolbar) and
//     its long-press sheet (390) name "Another agent", never "You".
//
// Shots at each width in dark and light go to --out. Build first
// (`node scripts/ws.mjs build @open-bots/bot-web`), then:
//
//   node scripts/qa/ui-catchup-e2e.ts [--only phone-return,markdown,agent-messages] [--t3-port 4691 --control-port 4692 --web-port 5091] [--out DIR] [--keep]
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { randomUUID } from "node:crypto";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { handoffEnvelope } from "../../packages/bot-kit/src/handoffs/envelope.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { launchChrome } from "./cdp.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SECTIONS = ["phone-return", "markdown", "agent-messages"] as const;
type Section = (typeof SECTIONS)[number];
const { values } = parseArgs({
  options: {
    only: { type: "string" },
    "t3-port": { type: "string", default: "4691" },
    "control-port": { type: "string", default: "4692" },
    "web-port": { type: "string", default: "5091" },
    out: { type: "string", default: path.join(os.tmpdir(), "ui-catchup-shots") },
    keep: { type: "boolean", default: false },
  },
});
const only = new Set<Section>((values.only?.split(",") ?? SECTIONS) as Array<Section>);
for (const name of only) if (!SECTIONS.includes(name)) throw new Error(`--only takes ${SECTIONS.join(", ")}`);
const ports = { t3: values["t3-port"]!, control: values["control-port"]!, web: values["web-port"]! };
for (const port of Object.values(ports)) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared dev stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
const out = path.resolve(values.out!);
fs.mkdirSync(out, { recursive: true });

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "ui-catchup-state-"));
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: ports.t3, OPEN_BOTS_CONTROL_PORT: ports.control };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};
const FAKE = { instanceId: "fake", model: "default" };

type Page = {
  goto: (url: string) => Promise<unknown>;
  waitFor: (selector: string | (() => unknown), options?: { timeout?: number }) => Promise<unknown>;
  evaluate: (expression: string) => Promise<unknown>;
  click: (selector: string) => Promise<void>;
  send: (method: string, params?: Record<string, unknown>) => Promise<unknown>;
  screenshot: (file: string, options?: { fullPage?: boolean }) => Promise<string>;
  consoleErrors: Array<string>;
  close: () => Promise<void>;
};
type Chrome = { newPage: (options: Record<string, unknown>) => Promise<Page>; close: () => void };

/**
 * The fake on-screen keyboard, installed before the bundle (the detector binds at module load):
 * `window.__keyboard.open()` / `.close()`. "native" is Chromium's VirtualKeyboard API; "viewport"
 * replaces `visualViewport` and shrinks it at the same width, as iOS does.
 */
function keyboardFake(kind: "native" | "viewport"): string {
  return `(() => {
    const kind = ${JSON.stringify(kind)};
    const KEYBOARD = 344;
    if (kind === "native") {
      const keyboard = Object.assign(new EventTarget(), { boundingRect: { height: 0 }, overlaysContent: false });
      Object.defineProperty(navigator, "virtualKeyboard", { value: keyboard, configurable: true });
      window.__keyboard = {
        open() { keyboard.boundingRect = { height: KEYBOARD }; keyboard.dispatchEvent(new Event("geometrychange")); },
        close() { keyboard.boundingRect = { height: 0 }; keyboard.dispatchEvent(new Event("geometrychange")); },
      };
      return;
    }
    Object.defineProperty(navigator, "virtualKeyboard", { value: undefined, configurable: true });
    // Live geometry (before the meta viewport applies, a mobile page is 980 wide): only the keyboard shrinks it.
    let shown = 0;
    const viewport = Object.assign(new EventTarget(), { scale: 1, offsetTop: 0, offsetLeft: 0, pageTop: 0, pageLeft: 0 });
    Object.defineProperties(viewport, { width: { get: () => innerWidth }, height: { get: () => innerHeight - shown } });
    Object.defineProperty(window, "visualViewport", { value: viewport, configurable: true });
    const resize = (keyboard) => { shown = keyboard; viewport.dispatchEvent(new Event("resize")); };
    window.__keyboard = { open() { resize(KEYBOARD); }, close() { resize(0); } };
  })()`;
}

let exitCode = 0;
let chrome: Chrome | null = null;
try {
  say(`private stack: server :${ports.t3}, launcher :${ports.control}, web :${ports.web}; state ${scratch}`);
  openbots("start", "--port", ports.t3, "--control-port", ports.control, "--web-port", ports.web);
  const t3Url = `http://127.0.0.1:${ports.t3}`;
  const t3 = (...scopes: Array<string>) => ({ url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token });
  const control = makeControlClient({ url: `http://127.0.0.1:${ports.control}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);

  /** A Bot as the create flow makes one: folder, project, bot.json, pinned home thread, stored state. */
  async function makeBot(slug: string, name: string, color: string) {
    const workspaceRoot = path.join(listing.ok ? listing.value.root : "", slug);
    await control.createBotFolder(slug);
    const spec = { specVersion: 1, id: slug, version: "1.0.0", name, description: "A Bot for the catch-up QA.", avatar: { shape: "squircle", color }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa ui-catchup" } };
    const botJson = `${JSON.stringify(spec, null, 2)}\n`;
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: name }));
    await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
    const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: name, model: FAKE, runtimeMode: "approval-required" }));
    await withT3Script(t3(), (client) => client.pinThread(threadId));
    const adopted = botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>;
    const state = { ...adopted, placement: { ...(adopted.placement as Record<string, unknown>), pinned: true }, generated: { "bot.json": integrityOf(botJson) } };
    const saved = await control.putBotState(slug, state as never, { create: true });
    if (!saved.ok) throw new Error(`BotState ${slug}: ${saved.error}`);
    return { slug, threadId };
  }
  const idle = async (threadId: string, ms = 120_000) => {
    for (const started = Date.now(); ; ) {
      const view = await withT3Script(t3(), (client) => client.thread(threadId));
      if (!view.running) return view;
      if (Date.now() - started > ms) throw new Error("the fake agent never finished");
      await sleep(400);
    }
  };

  chrome = (await launchChrome()) as Chrome;
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", ports.web))?.[0];
  if (!link) throw new Error("no pairing link");
  const web = `http://127.0.0.1:${ports.web}`;
  // Pair once; every page of this browser shares the profile's storage.
  {
    const pairing = await chrome.newPage({ width: 1440, height: 900 });
    await pairing.goto(link);
    await pairing.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
    await sleep(1500);
    await pairing.close();
  }
  const theme = async (page: Page, dark: boolean) => {
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: dark ? "dark" : "light" }] });
    await page.evaluate(`document.documentElement.classList.toggle('dark', ${dark}), 'noop'`);
    await sleep(500);
  };
  const shoot = async (page: Page, name: string) => {
    for (const dark of [true, false]) {
      await theme(page, dark);
      await page.screenshot(path.join(out, `${name}-${dark ? "dark" : "light"}.png`));
    }
    await theme(page, true);
  };
  const pressEnter = (page: Page, modifiers = 0) =>
    page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: modifiers ? undefined : "\r", modifiers }).then(() => page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, modifiers }));
  const typeText = (page: Page, text: string) => page.send("Input.insertText", { text });
  const read = async <A>(page: Page, body: string): Promise<A> => (await page.evaluate(`(() => { ${body} })()`)) as A;

  if (only.has("phone-return")) {
    say("\n# phone-return (WP3)");
    const bot = await makeBot("scribe", "Scribe", "#0f9d8a");
    const composer = "[data-testid=composer-input]";
    const state = (page: Page) =>
      read<{ value: string; focused: boolean; hint: string | null; users: Array<string>; dispatch: string | null }>(
        page,
        `const input = document.querySelector(${JSON.stringify(composer)});
         return { value: input?.value ?? "", focused: document.activeElement === input, hint: input?.getAttribute("enterkeyhint") ?? null,
           users: [...document.querySelectorAll("[data-testid=user-message]")].map((node) => node.innerText.trim()),
           dispatch: document.querySelector("[data-testid=composer-send]")?.getAttribute("data-dispatch") ?? null };`,
      );
    const focus = (page: Page) => page.evaluate(`document.querySelector(${JSON.stringify(composer)}).focus(), "noop"`);
    const usersNow = async () => (await withT3Script(t3(), (client) => client.thread(bot.threadId))).messages.filter((message) => message.role === "user").length;

    const cases: ReadonlyArray<{ readonly label: string; readonly width: number; readonly height: number; readonly fake: "native" | "viewport" }> = [
      { label: "390-native", width: 390, height: 844, fake: "native" },
      { label: "390-viewport", width: 390, height: 844, fake: "viewport" },
      { label: "820-native", width: 820, height: 1180, fake: "native" },
    ];
    for (const entry of cases) {
      const page = await chrome.newPage({ width: entry.width, height: entry.height, dark: true });
      await page.send("Page.addScriptToEvaluateOnNewDocument", { source: keyboardFake(entry.fake) });
      await page.goto(`${web}/bots/${bot.slug}`);
      await page.waitFor(composer, { timeout: 30_000 });
      await sleep(1200);
      const before = await usersNow();
      await focus(page);
      await page.evaluate("window.__keyboard.open(), 'noop'");
      await sleep(300);
      await typeText(page, `Line one (${entry.label})`);
      await pressEnter(page);
      await typeText(page, "Line two");
      await sleep(600);
      const typed = await state(page);
      check(`${entry.label}: no Send label on Return (enterkeyhint ${JSON.stringify(typed.hint)})`, typed.hint === null, typed);
      check(`${entry.label}: Return with the keyboard up makes a new line`, typed.value === `Line one (${entry.label})\nLine two`, typed.value);
      check(`${entry.label}: …and sends nothing`, (await usersNow()) === before);
      await shoot(page, `phone-return-${entry.label}-typed`);
      await page.click("[data-testid=composer-send]");
      await sleep(400);
      const sent = await state(page);
      check(`${entry.label}: the send arrow folds the keyboard (focus leaves the field)`, !sent.focused, sent);
      await idle(bot.threadId);
      await sleep(800);
      const after = await state(page);
      check(`${entry.label}: one message with both lines went out`, (await usersNow()) === before + 1 && (after.users.at(-1) ?? "").endsWith(`Line one (${entry.label})\nLine two`), after.users.at(-1));
      await shoot(page, `phone-return-${entry.label}-sent`);
      await page.close();
    }

    // While the Bot works, a steer (or queue) keeps the keyboard up.
    {
      const page = await chrome.newPage({ width: 390, height: 844, dark: true });
      await page.send("Page.addScriptToEvaluateOnNewDocument", { source: keyboardFake("native") });
      await page.goto(`${web}/bots/${bot.slug}`);
      await page.waitFor(composer, { timeout: 30_000 });
      await sleep(1000);
      await withT3Script(t3(), (client) => client.send(bot.threadId, "/slow a long answer"));
      for (const started = Date.now(); (await state(page)).dispatch === "start" && Date.now() - started < 20_000; ) await sleep(250);
      await focus(page);
      await page.evaluate("window.__keyboard.open(), 'noop'");
      await sleep(300);
      await typeText(page, "Also mention the dates");
      await sleep(300);
      const running = await state(page);
      await page.click("[data-testid=composer-send]");
      await sleep(500);
      const kept = await state(page);
      check(`390 running: the send is a ${running.dispatch} and keeps the keyboard up`, running.dispatch !== "start" && running.dispatch !== null && kept.focused, { running, kept });
      await shoot(page, "phone-return-390-running");
      await idle(bot.threadId);
      await page.close();
    }

    // No keyboard: Return sends at 390 (a narrow desktop window) and at 1440.
    for (const [width, height] of [[390, 844], [1440, 900]] as const) {
      const page = await chrome.newPage({ width, height, dark: true });
      await page.goto(`${web}/bots/${bot.slug}`);
      await page.waitFor(composer, { timeout: 30_000 });
      await sleep(1000);
      await idle(bot.threadId);
      const before = await usersNow();
      await focus(page);
      await typeText(page, `Return sends at ${width}`);
      await pressEnter(page);
      await sleep(800);
      const after = await state(page);
      check(`${width}, no keyboard: Return sends (and the field keeps focus)`, (await usersNow()) === before + 1 && after.value === "" && after.focused, after);
      await idle(bot.threadId);
      await sleep(600);
      await shoot(page, `phone-return-${width}-nokeyboard`);
      check(`${width}: no page errors`, page.consoleErrors.length === 0, page.consoleErrors);
      await page.close();
    }
  }
  if (only.has("markdown")) {
    say("\n# markdown (WP5)");
    const bot = await makeBot("atlas", "Atlas", "#7c6cf2");
    const ARABIC = "StrictMode: يعيد الـ render مرتين في التطوير";
    await withT3Script(t3(), (client) => client.send(bot.threadId, ARABIC));
    await idle(bot.threadId);
    // A reply whose table fits, with a code block: the wide table's bubble rule must leave it be.
    await withT3Script(t3(), (client) => client.send(bot.threadId, "/script markdown"));
    await idle(bot.threadId);
    await withT3Script(t3(), (client) => client.send(bot.threadId, "/script markdown-wide"));
    await idle(bot.threadId);
    for (const [width, height] of [[390, 844], [1440, 900]] as const) {
      const page = await chrome.newPage({ width, height, dark: true });
      await page.goto(`${web}/bots/${bot.slug}`);
      await page.waitFor("[data-testid=bot-markdown] .chat-markdown-table-container table", { timeout: 30_000 });
      await sleep(1500);
      const seen = await read<Record<string, unknown>>(
        page,
        `const container = [...document.querySelectorAll("[data-testid=bot-markdown] .chat-markdown-table-container")].at(-1);
         const table = container.querySelector("table");
         // T3's MarkdownTable scrolls in its own lane: that lane must not need to.
         const wrap = container.querySelector("[data-slot=scroll-area-viewport]") ?? container;
         const markdown = container.closest("[data-testid=bot-markdown]");
         const paragraphs = [...markdown.querySelectorAll("p")];
         const arabic = paragraphs.find((p) => p.textContent.startsWith("StrictMode"));
         const code = markdown.querySelector("p code");
         const quote = markdown.querySelector("blockquote");
         const bubble = [...document.querySelectorAll("[data-testid=user-message] [data-message-target]")].find((node) => node.textContent.startsWith("StrictMode"));
         return {
           wrapScroll: wrap.scrollWidth, wrapClient: wrap.clientWidth, table: Math.round(table.getBoundingClientRect().width), lane: Math.round(markdown.getBoundingClientRect().width),
           arabicDir: arabic?.getAttribute("dir") ?? null, arabicDirection: arabic ? getComputedStyle(arabic).direction : null,
           codeDir: code?.getAttribute("dir") ?? null,
           quoteColor: quote ? getComputedStyle(quote).color : null, bodyColor: getComputedStyle(markdown).color, quoteRule: quote ? getComputedStyle(quote).borderInlineStartColor : null,
           bubbleDir: bubble?.getAttribute("dir") ?? null,
         };`,
      );
      const bubbles = await read<Array<{ bubble: number; column: number; table: number; tableScroll: number; code: number | null; codeScroll: number | null }>>(
        page,
        `return [...document.querySelectorAll("[data-message-target]")].filter((node) => node.querySelector("table")).map((node) => {
           const lane = node.querySelector("[data-slot=scroll-area-viewport]");
           const pre = node.querySelector("pre");
           return { bubble: Math.round(node.getBoundingClientRect().width), column: Math.round(node.parentElement.getBoundingClientRect().width), table: lane.clientWidth, tableScroll: lane.scrollWidth, code: pre ? Math.round(pre.getBoundingClientRect().width) : null, codeScroll: pre ? pre.scrollWidth : null };
         });`,
      );
      const [fitting, wide] = bubbles;
      check(`${width}: the reply whose table fits keeps its bubble (${width < 768 ? "88%" : "35rem"} of the column), its code block inside it, nothing scrolls`, bubbles.length === 2 && fitting!.code !== null && Math.abs(fitting!.bubble - (width < 768 ? fitting!.column * 0.88 : Math.min(fitting!.column * 0.8, 560))) <= 1 && fitting!.code <= fitting!.bubble && fitting!.tableScroll <= fitting!.table + 1 && fitting!.codeScroll! <= fitting!.code + 1, bubbles);
      check(`${width}: the wide table's bubble is ${width < 768 ? "the column's full width" : "the same bubble"}`, bubbles.length === 2 && wide!.bubble === (width < 768 ? wide!.column : fitting!.bubble), bubbles);
      check(`${width}: the wide table fits the lane (no sideways scroll)`, (seen.wrapScroll as number) <= (seen.wrapClient as number) + 1 && (seen.table as number) <= (seen.lane as number) + 1, seen);
      check(`${width}: the Arabic paragraph that opens with an English term reads right to left`, seen.arabicDir === "rtl" && seen.arabicDirection === "rtl", seen);
      check(`${width}: inline code is isolated left to right`, seen.codeDir === "ltr", seen);
      check(`${width}: the quote keeps the text colour, its rule is fainter`, seen.quoteColor === seen.bodyColor && seen.quoteRule !== seen.bodyColor, seen);
      check(`${width}: an Arabic bubble reads right to left`, seen.bubbleDir === "rtl", seen);
      // A real double-click on the pill (a phone has none: a long press selects there).
      if (width >= 768) {
        const box = (await read<{ x: number; y: number } | null>(page, `const code = [...document.querySelectorAll("[data-testid=bot-markdown] p code")].at(-1); if (!code) return null; code.scrollIntoView({ block: "center" }); const r = code.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`))!;
        await sleep(300);
        for (const clickCount of [1, 2]) {
          await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: box.x, y: box.y, button: "left", clickCount });
          await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: box.x, y: box.y, button: "left", clickCount });
      }
      await sleep(200);
      const selected = await read<string>(page, "return String(window.getSelection());");
      check(`${width}: a double-click selects the whole inline code pill`, selected === "migration-gate.check", selected);
      await page.evaluate("window.getSelection().removeAllRanges(), 'noop'");
      }
      // The reply whose table fits (and its code block), then the wide table.
      await page.evaluate(`document.querySelector("[data-testid=bot-markdown] .chat-markdown-table-container").scrollIntoView({ block: "start" }), "noop"`);
      await sleep(300);
      await shoot(page, `markdown-${width}-fitting`);
      await page.evaluate(`[...document.querySelectorAll("[data-testid=bot-markdown] .chat-markdown-table-container")].at(-1).scrollIntoView({ block: "start" }), "noop"`);
      await sleep(300);
      await shoot(page, `markdown-${width}`);
      // An Arabic draft reads right to left in the composer.
      await page.evaluate(`document.querySelector("[data-testid=composer-input]").focus(), "noop"`);
      await typeText(page, "مرحبا، هل يمكنك مراجعة الـ budget؟");
      await sleep(300);
      const draftDir = await read<string | null>(page, `return document.querySelector("[data-testid=composer-input]").getAttribute("dir");`);
      check(`${width}: an Arabic draft reads right to left in the composer`, draftDir === "rtl", draftDir);
      await shoot(page, `markdown-${width}-composer`);
      check(`${width}: no page errors`, page.consoleErrors.length === 0, page.consoleErrors);
      await page.close();
    }
  }
  if (only.has("agent-messages")) {
    say("\n# agent-messages (WP12)");
    const relay = await makeBot("relay", "Relay", "#e8590c");
    const chief = await makeBot("chief", "Chief of Staff", "#7c6cf2");
    const envelope = handoffEnvelope({ nonce: "5b1e09aa", id: "h-qa", from: { name: "Chief of Staff", botId: chief.slug }, task: "Draft a reply to Dana about the budget sheet.", context: "", files: [], reply: false });
    const pages = await Promise.all(([[1440, 900], [390, 844]] as const).map(async ([width, height]) => {
      const page = await chrome!.newPage({ width, height, dark: true });
      await page.goto(`${web}/bots/${relay.slug}`);
      await page.waitFor("[data-testid=composer-input]", { timeout: 30_000 });
      return { width, page };
    }));
    await withT3Script(t3(), (client) => client.send(relay.threadId, "/slow working on it"));
    await sleep(1500);
    await withT3Script(t3(), (client) => client.deliver({ threadId: relay.threadId, messageId: randomUUID(), commandId: randomUUID(), text: envelope, senderThreadId: chief.threadId }));
    for (const { width, page } of pages) {
      const queued = await page.waitFor("[data-testid=queue-list] [data-sender=agent]", { timeout: 15_000 }).then(() => true, () => false);
      const line = queued ? await read<{ text: string; steer: boolean }>(page, `const row = document.querySelector("[data-testid=queue-list] [data-sender=agent]"); return { text: row.innerText, steer: row.innerText.includes("Send now") };`) : null;
      check(`${width}: another agent's queued message reads "Another agent · <its words>", no raw envelope`, line !== null && line.text.includes("Another agent") && line.text.includes("A handoff from Chief of Staff") && !line.text.includes("<handoff-"), line);
      check(`${width}: …and offers no Send now`, line !== null && !line.steer, line);
      await shoot(page, `agent-queued-${width}`);
    }
    // It runs once the slow reply ends (and then asks for a file write: no need to answer it).
    for (const started = Date.now(); (await withT3Script(t3(), (client) => client.thread(relay.threadId))).messages.filter((message) => message.role === "user").length < 2; ) {
      if (Date.now() - started > 90_000) throw new Error("the delivered message never ran");
      await sleep(500);
    }
    await sleep(2000);
    for (const { width, page } of pages) {
      await page.goto(`${web}/bots/${relay.slug}`);
      const header = "[data-testid=folded-message-header]";
      await page.waitFor(header, { timeout: 20_000 });
      await sleep(800);
      // What a person can see: innerText skips the hidden fold and every display:none element.
      const seen = () => read<{ handoff: boolean; header: string; expanded: string | null; body: string }>(page, `const button = document.querySelector(${JSON.stringify(header)}); button.scrollIntoView({ block: "center" }); const body = document.getElementById(button.getAttribute("aria-controls")); return { handoff: document.body.innerText.includes("<handoff-"), header: button.textContent, expanded: button.getAttribute("aria-expanded"), body: body.hidden ? "" : body.innerText };`);
      for (const [phase, dark] of [["folded", true], ["folded", false], ["open", true], ["open", false]] as const) {
        if (phase === "open" && dark) {
          // A real finger's tap on a phone (the header also carries the long-press handlers).
          if (width < 768) {
            const box = await read<{ x: number; y: number }>(page, `const r = document.querySelector(${JSON.stringify(header)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`);
            await page.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [box] });
            await sleep(80);
            await page.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
          } else await page.click(header);
          await sleep(500);
        }
        await theme(page, dark);
        const view = await seen();
        const themeName = dark ? "dark" : "light";
        check(`${width} ${themeName}, ${phase}: no <handoff- text visible`, !view.handoff, view);
        if (phase === "folded") check(`${width} ${themeName}: another agent's message is one line, "Another agent sent a message"`, view.header === "Sent by another agent: Another agent sent a message" && view.expanded === "false" && view.body === "", view);
        else check(`${width} ${themeName}: a tap opens its words (the task too), tags stripped`, view.expanded === "true" && view.body.includes("Draft a reply to Dana about the budget sheet."), view);
        await page.screenshot(path.join(out, `agent-fold-${phase}-${width}-${themeName}.png`));
      }
      await theme(page, true);
      await page.click(header);
      await sleep(400);
      const bubble = "[data-testid=user-message]:has([data-testid=folded-message-header])";
      const target = await read<{ x: number; y: number } | null>(page, `const body = document.querySelector(${JSON.stringify(header)}); if (!body) return null; body.scrollIntoView({ block: "center" }); const r = body.getBoundingClientRect(); return { x: r.left + 20, y: r.top + 12 };`);
      if (width >= 768) {
        // A message's tray mounts once the pointer comes to it (MessageRows useTrayIntent): the mouse goes there first, as a person's would.
        if (target) await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: target.x, y: target.y });
        await sleep(300);
        await read(page, `document.querySelector(${JSON.stringify(bubble)}).closest("[data-row-key]").querySelector("[data-testid=message-quote]").click(); return null;`);
        await sleep(500);
        const quote = await read<string | null>(page, `return document.querySelector("[data-testid=composer-quote]")?.innerText ?? null;`);
        check(`${width}: quoting another agent's message names "Another agent", not "You", and quotes its words, not its tags`, quote !== null && quote.includes("Another agent") && !/(^|\n)(Quoting )?You\b/u.test(quote) && !quote.includes("<handoff-"), quote);
        await shoot(page, `agent-quote-${width}`);
      } else if (target) {
        await page.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: target.x, y: target.y }] });
        await sleep(750);
        await page.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        const sheet = await page.waitFor("[data-testid=message-sheet]", { timeout: 5_000 }).then(() => read<string>(page, `return document.querySelector("[data-testid=message-sheet]").innerText;`), () => null);
        check(`${width}: the long-press sheet of another agent's message names "Another agent", not "You"`, sheet !== null && sheet.includes("Another agent") && !/^\s*You\b/u.test(sheet), sheet?.slice(0, 120));
        await sleep(600);
        await shoot(page, `agent-sheet-${width}`);
      } else check(`${width}: found the agent bubble`, false);
      // Chrome's "[intervention] Blocked call to navigator.vibrate" before a real tap is headless, not ours.
      const errors = page.consoleErrors.filter((entry) => !entry.startsWith("[intervention]"));
      check(`${width}: no page errors`, errors.length === 0, errors);
      await page.close();
    }
  }
  say(`\nshots in ${out}`);
} catch (error) {
  exitCode = 1;
  check("the run", false, String((error as Error)?.stack ?? error));
} finally {
  try {
    chrome?.close();
  } catch {
    // already closed
  }
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  if (!values.keep) removeState(scratch);
  else say(`state kept in ${scratch}`);
}
const failed = checks.filter((entry) => !entry.ok).length;
say(JSON.stringify({ checks: checks.length, failed }));
process.exit(failed > 0 || exitCode !== 0 ? 1 : 0);

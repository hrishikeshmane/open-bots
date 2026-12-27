#!/usr/bin/env node
// Settings as a large modal over the open chat (research 29 WP6, T3 #24847), on the BUILT web app
// (`node scripts/ws.mjs build @open-bots/bot-web` first) and a PRIVATE throwaway stack with the fake
// agent: this checkout's launcher, a scratch state dir, its own ports (never 3773/3774 or the
// shared 4773/4779/5174). One Bot (Inbox Triage) with a few replies. At 1440 and 390:
//   - ⌘, (Ctrl+, off macOS) over the chat: the modal, the frame behind it inert, the chat's DOM node
//     the same one (no remount), its draft kept; Esc, the X, the backdrop (desktop) and Back each
//     land on the same chat, the same node, the draft and the scroll; closing adds no history entry
//   - Esc order: an open Select (General › Default model) closes first, the modal stays
//   - the nav in the modal's left column (desktop) or chips (phone), never a "Back"; the phone's
//     close is 44px; nothing wider than 390
//   - a cold /settings#<anchor> deep link opens its section and closes Home (a phone's roster; on a computer, the Bot)
//   - every section and anchor (#channels, #providers, #codex, #devices, …) opens its section
//   - a Bot's settings are its panel's Advanced tab beside the chat (no modal): every old
//     "{Name} settings" page loads there from its row, unsaved Profile edits ask first, Esc closes
//     to the same chat, and a cold /bots/$slug/edit?section=rules lands on Permissions in the panel
//   - keyboard shortcuts show at 1440 and not at 390 (the theme's, the Keyboard row)
//   - guest sharing turned on in the server's settings (no Claude Bots here): the launcher turns it
//     back off; Diagnostics and Safety say so with the time, and where you land (the Bot's chat, a
//     phone's home) only once it came back 3 times in an hour
// Shots in DIR, dark and light: the modal over the chat, sections, the phone's chips.
//
//   node scripts/qa/settings-modal-e2e.ts --out DIR [--t3-port 4645 --control-port 4646 --web-port 5045] [--keep]
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { botStateJson, draftFromTemplate, newBotState, planNewBot } from "../../packages/bot-kit/src/bots/plan.ts";
import { findTemplate } from "../../packages/bot-kit/src/bots/templates.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { searchSettings, SETTINGS_ROWS, settingsTarget } from "../../apps/bot-web/src/features/settings/sections.ts";
import { launchChrome, socketCensus } from "./cdp.mjs";
import { pastMidnight } from "./midnight.mjs";
import { removeState } from "./removeState.mjs";
import { devRoot } from "../lib/ownHome.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    out: { type: "string" },
    "t3-port": { type: "string", default: "4645" },
    "control-port": { type: "string", default: "4646" },
    "web-port": { type: "string", default: "5045" },
    keep: { type: "boolean", default: false },
  },
});
if (!values.out) throw new Error("--out <dir> is required");
const ports = { t3: values["t3-port"]!, control: values["control-port"]!, web: values["web-port"]! };
for (const port of Object.values(ports)) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
const out = path.resolve(values.out);
fs.mkdirSync(out, { recursive: true });

const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const FAKE = { instanceId: "fake", model: "default" };

const results: Array<{ readonly name: string; readonly ok: boolean; readonly detail?: unknown }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  results.push({ name, ok, detail });
  say(`${ok ? "PASS" : "FAIL"} ${name}${ok || detail === undefined ? "" : `: ${JSON.stringify(detail).slice(0, 600)}`}`);
};

// ---- scratch state, env (as calm-shots.ts) ------------------------------------------------------
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "settings-modal-state-")));
fs.chmodSync(scratch, 0o700);
const state = path.join(scratch, "dev");
fs.mkdirSync(state, { mode: 0o700 });
const bin = path.join(scratch, "bin");
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, "hostnamectl"), "#!/bin/sh\necho my-laptop\n", { mode: 0o755 });
const devTools = path.join(devRoot(), "tools");
if (fs.existsSync(path.join(devTools, "sandbox-tools.json"))) fs.cpSync(devTools, path.join(state, "tools"), { recursive: true });
const env: Record<string, string | undefined> = { ...process.env };
for (const key of Object.keys(env)) if (/^(OPEN_BOTS_|ANTHROPIC_|CLAUDE_CODE_USE_|AWS_)|^(CLAUDE_CONFIG_DIR|CODEX_HOME)$/.test(key) && key !== "OPEN_BOTS_CACHE_DIR") delete env[key];
Object.assign(env, {
  PATH: `${bin}:${process.env.PATH ?? "/usr/bin:/bin"}`,
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: state,
  OPEN_BOTS_SERVER_PORT: ports.t3,
  OPEN_BOTS_CONTROL_PORT: ports.control,
  OPEN_BOTS_WEB_PORT: ports.web,
});
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const t3Url = `http://127.0.0.1:${ports.t3}`;
const web = `http://127.0.0.1:${ports.web}`;
let cached: { readonly token: string; readonly at: number } | null = null;
const t3 = () => {
  if (cached === null || Date.now() - cached.at > 10 * 60_000) {
    const scopes = ["orchestration:read", "orchestration:operate", "providers:manage", "filesystem:read", "filesystem:write"];
    cached = { token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token, at: Date.now() };
  }
  return { url: t3Url, token: cached.token };
};
const until = async <A>(label: string, read: () => Promise<A>, ok: (value: A) => boolean, ms = 60_000): Promise<A> => {
  const deadline = Date.now() + ms;
  let last: A | undefined;
  while (Date.now() < deadline) {
    try {
      last = await read();
      if (ok(last)) return last;
    } catch {
      // not yet
    }
    await sleep(400);
  }
  throw new Error(`timed out: ${label} (${JSON.stringify(last)?.slice(0, 300)})`);
};

type Page = {
  goto: (url: string) => Promise<unknown>;
  waitFor: (selector: string | (() => unknown), options?: { timeout?: number }) => Promise<unknown>;
  evaluate: (expression: string) => Promise<unknown>;
  click: (selector: string) => Promise<void>;
  send: (method: string, params?: Record<string, unknown>) => Promise<unknown>;
  screenshot: (file: string) => Promise<string>;
  consoleErrors: Array<string>;
  openRequests: () => Array<string>;
  close: () => Promise<void>;
};

const SLUG = "inbox-triage";
type Chrome = { newPage: (options: Record<string, unknown>) => Promise<Page>; close: () => void };
let chrome = null as Chrome | null;

let up = false;
let exitCode = 0;
try {
  say(`private stack: server :${ports.t3}, launcher :${ports.control}, web :${ports.web}; state ${state}`);
  openbots("start", "--port", ports.t3, "--control-port", ports.control, "--web-port", ports.web);
  up = true;
  const control = makeControlClient({ url: `http://127.0.0.1:${ports.control}`, token: fs.readFileSync(path.join(state, "control", "token"), "utf8").trim() });
  await withT3Script(t3(), (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts"), "--resume"] }),
  );
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);

  // ---- one Bot with a few replies (enough to scroll at 390) -------------------------------------
  const template = findTemplate(SLUG);
  if (!template) throw new Error(`no template ${SLUG}`);
  const now = new Date().toISOString();
  const plan = planNewBot({ draft: draftFromTemplate(template, { model: FAKE, avatar: template.avatar }), template, context: { root: listing.value.root, taken: [], now, createdWith: "OpenBots@qa-settings-modal", driver: "acpRegistry" } });
  const folder = await control.createBotFolder(plan.slug);
  if (!folder.ok) throw new Error(`folder: ${folder.error}`);
  const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot: plan.workspaceRoot, title: plan.spec.name }));
  for (const [file, contents] of Object.entries(plan.files)) await withT3Script(t3(), (client) => client.writeFile(plan.workspaceRoot, file, contents));
  const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: plan.spec.name, model: FAKE, runtimeMode: "approval-required" }));
  const saved = await control.putBotState(plan.slug, botStateJson(newBotState({ plan, environmentId, projectId, homeThreadId: threadId, routineTasks: {}, now, intro: false })), { create: true });
  if (!saved.ok) throw new Error(`BotState: ${saved.error}`);
  const idle = () => until("idle", () => withT3Script(t3(), (client) => client.thread(threadId)), (view) => !view.running, 60_000);
  for (const text of ["Anything urgent in my inbox this morning?", "/script markdown", "Sort the newsletters into Later and keep receipts by month.", "/script markdown"]) {
    await idle();
    await withT3Script(t3(), (client) => client.send(threadId, text));
    await sleep(500);
  }
  await idle();
  say("seeded: Inbox Triage with a few replies");

  // ---- the browser ------------------------------------------------------------------------------
  chrome = (await launchChrome()) as Chrome;
  const desk = await chrome!.newPage({ width: 1440, height: 900, dark: true });
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", ports.web))?.[0];
  if (!link) throw new Error("no pairing link");
  await desk.goto(link);
  await desk.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
  await sleep(2500);
  const phone = await chrome!.newPage({ width: 390, height: 844, dark: true });

  const theme = async (page: Page, dark: boolean) => {
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: dark ? "dark" : "light" }] });
    await page.evaluate(`document.documentElement.classList.toggle('dark', ${dark}), 'noop'`);
    await sleep(500);
  };
  const shots = async (page: Page, name: string) => {
    for (const dark of [true, false]) {
      await theme(page, dark);
      await page.screenshot(path.join(out, `${name}-${dark ? "dark" : "light"}.png`));
    }
    await theme(page, true);
  };
  // CDP modifiers: Ctrl 2, Meta 4; `mod` is ⌘ where headless Chrome reports macOS (this host's platform).
  const MOD = process.platform === "darwin" ? 4 : 2;
  const key = async (page: Page, key: string, code: string, options: { mod?: boolean; keyCode?: number } = {}) => {
    const modifiers = options.mod ? MOD : 0;
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key, code, modifiers, windowsVirtualKeyCode: options.keyCode ?? 0 });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, modifiers, windowsVirtualKeyCode: options.keyCode ?? 0 });
    await sleep(450);
  };
  const escape = (page: Page) => key(page, "Escape", "Escape", { keyCode: 27 });
  const openSettings = (page: Page) => key(page, ",", "Comma", { mod: true, keyCode: 188 });
  const tapAt = async (page: Page, x: number, y: number) => {
    for (const type of ["mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
    await sleep(450);
  };
  /** The chat's state: is our marked composer the same node, its draft, the feed's scroll, the modal. */
  const chatState = (page: Page) =>
    page.evaluate(`(() => {
      const input = document.querySelector("[data-testid=composer-input]");
      const marked = window.__wp6Composer ?? null;
      const scroller = window.__wp6Scroller ?? null;
      const modal = document.querySelector("[data-app-modal]");
      return {
        path: location.pathname,
        hash: location.hash,
        historyLength: history.length,
        modal: !!modal,
        section: document.querySelector("[data-testid=settings]")?.getAttribute("data-section") ?? null,
        sameNode: marked !== null && marked === input && marked.isConnected,
        draft: input ? (input.value ?? input.textContent ?? "") : null,
        scrollTop: scroller ? Math.round(scroller.scrollTop) : null,
        inert: document.querySelector("[data-testid=app-shell]")?.hasAttribute("inert") ?? null,
      };
    })()`) as Promise<{ path: string; hash: string; historyLength: number; modal: boolean; section: string | null; sameNode: boolean; draft: string | null; scrollTop: number | null; inert: boolean | null }>;
  const markChat = async (page: Page, draft: string) => {
    await page.waitFor("[data-testid=composer-input]:not(:disabled)", { timeout: 30_000 });
    await sleep(1500);
    await page.evaluate(`(() => {
      const input = document.querySelector("[data-testid=composer-input]");
      window.__wp6Composer = input;
      input.focus();
      // The feed's scroller: the nearest scrolling ancestor of the last message.
      let node = document.querySelector("[data-testid=main-pane] [data-find-text]") ?? input;
      while (node && !(node.scrollHeight > node.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(node).overflowY))) node = node.parentElement;
      window.__wp6Scroller = node ?? null;
      if (node) node.scrollTop = Math.max(0, node.scrollTop - 120);
      return true;
    })()`);
    await page.send("Input.insertText", { text: draft });
    await sleep(400);
  };

  for (const [page, width] of [[desk, 1440], [phone, 390]] as const) {
    const draft = `Half a thought at ${width}`;
    await page.goto(`${web}/bots/${SLUG}`);
    await markChat(page, draft);
    const before = await chatState(page);
    check(`${width}: the chat is open with a draft`, before.path === `/bots/${SLUG}` && before.draft === draft && !before.modal, before);

    // ⌘, opens it over the chat.
    await openSettings(page);
    await page.waitFor("[data-app-modal]", { timeout: 10_000 }).catch(() => undefined);
    await sleep(500);
    const open = await chatState(page);
    check(`${width}: ⌘, opens Settings as a modal over the chat; the chat behind is inert and the same node`, open.modal && open.path === "/settings" && open.inert === true && open.sameNode && open.draft === before.draft && (before.draft ?? "").includes(draft), open);
    const layout = (await page.evaluate(`(() => {
      const modal = document.querySelector("[data-app-modal]");
      const box = modal?.getBoundingClientRect();
      const close = modal?.querySelector("[data-testid=app-modal-close]")?.getBoundingClientRect();
      const vis = (el) => !!el && el.checkVisibility() && el.getBoundingClientRect().height > 1;
      return {
        modal: box ? { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width), h: Math.round(box.height) } : null,
        close: close ? { w: Math.round(close.width), h: Math.round(close.height) } : null,
        nav: vis(modal?.querySelector("[data-testid=settings-nav]")),
        chips: vis(modal?.querySelector("[data-testid=settings-chips]")),
        back: [...(modal?.querySelectorAll("a, button") ?? [])].some((el) => /^\\s*back\\s*$/i.test(el.textContent ?? "") || el.getAttribute("aria-label") === "Back"),
        wide: document.documentElement.scrollWidth > innerWidth + 1 || (modal ? modal.scrollWidth > modal.clientWidth + 1 : false),
        backdrop: (() => { const el = document.querySelector("[data-slot=dialog-backdrop]"); if (!el) return null; const style = getComputedStyle(el); return { background: style.backgroundColor, blur: style.backdropFilter }; })(),
        roster: vis(document.querySelector("[data-testid=sidebar] [data-testid=roster]")),
        heading: modal?.querySelector("[data-slot=page-header] h1")?.textContent?.trim() ?? null,
      };
    })()`)) as { modal: { x: number; y: number; w: number; h: number } | null; close: { w: number; h: number } | null; nav: boolean; chips: boolean; back: boolean; wide: boolean; backdrop: unknown; roster: boolean; heading: string | null };
    if (width === 1440) {
      check("1440: a centred card (inset from the edges) with the nav in its left column, the roster still behind it", layout.modal !== null && layout.modal.x >= 24 && layout.modal.y >= 24 && layout.nav && !layout.chips && layout.roster, layout);
    } else {
      check("390: full screen, the sections as chips, a 44px close", layout.modal !== null && layout.modal.x === 0 && layout.modal.w === 390 && layout.chips && !layout.nav && (layout.close?.w ?? 0) >= 44 && (layout.close?.h ?? 0) >= 44, layout);
      check("390: nothing wider than the phone", !layout.wide, layout);
      // Review r1 nit: the header said the current chip's name twice over.
      check("390: the phone header says Settings, the chips say the section", layout.heading === "Settings", layout);
    }
    check(`${width}: no Back in Settings`, !layout.back, layout);
    await shots(page, `modal-over-chat-${width}`);

    // ⌘K then Esc at once (review r1's race): Esc closes the palette only, Settings stays.
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "k", code: "KeyK", modifiers: MOD, windowsVirtualKeyCode: 75 });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "k", code: "KeyK", modifiers: MOD, windowsVirtualKeyCode: 75 });
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await sleep(900);
    const race = (await page.evaluate(`({ palette: !!document.querySelector("[data-testid=command-palette]"), modal: !!document.querySelector("[data-app-modal]"), path: location.pathname })`)) as { palette: boolean; modal: boolean; path: string };
    check(`${width}: ⌘K then Esc at once closes only the palette; Settings stays open`, !race.palette && race.modal && race.path === "/settings", race);

    // Esc order: an open Select closes first.
    await page.evaluate(`document.querySelector("[data-testid=default-model]")?.click(), 'noop'`);
    await sleep(600);
    const selectOpen = (await page.evaluate(`document.querySelector("[data-testid=default-model]")?.getAttribute("aria-expanded") ?? null`)) as string | null;
    await escape(page);
    const afterSelectEsc = await chatState(page);
    const selectClosed = (await page.evaluate(`document.querySelector("[data-testid=default-model]")?.getAttribute("aria-expanded") ?? null`)) as string | null;
    check(`${width}: Esc in the open Default model select closes the select, not Settings`, selectOpen === "true" && selectClosed === "false" && afterSelectEsc.modal, { selectOpen, selectClosed, modal: afterSelectEsc.modal });

    // A section change replaces the entry; then Esc lands on the same chat.
    await page.click(`[data-app-modal] [data-testid=settings-nav-item][data-section=permissions]`);
    await sleep(700);
    const safety = await chatState(page);
    check(`${width}: a section link opens it in place (no new history entry)`, safety.section === "permissions" && safety.historyLength === open.historyLength, safety);
    await escape(page);
    await sleep(400);
    const closed = await chatState(page);
    check(`${width}: Esc lands on the same chat: the same node, the draft, the scroll, no extra history`, closed.path === `/bots/${SLUG}` && !closed.modal && closed.inert === false && closed.sameNode && closed.draft === before.draft && closed.scrollTop === before.scrollTop && closed.historyLength === open.historyLength, { before, closed });

    // The X.
    await openSettings(page);
    await page.waitFor("[data-app-modal]", { timeout: 10_000 }).catch(() => undefined);
    await sleep(400);
    await page.click("[data-app-modal] [data-testid=app-modal-close]");
    await sleep(700);
    const byX = await chatState(page);
    check(`${width}: the X lands on the same chat`, byX.path === `/bots/${SLUG}` && !byX.modal && byX.sameNode && byX.draft === draft, byX);

    // Back (the browser's, Android's back, the iOS swipe).
    await openSettings(page);
    await page.waitFor("[data-app-modal]", { timeout: 10_000 }).catch(() => undefined);
    await sleep(400);
    await page.evaluate("history.back(), 'noop'");
    await sleep(900);
    const byBack = await chatState(page);
    check(`${width}: Back lands on the same chat`, byBack.path === `/bots/${SLUG}` && !byBack.modal && byBack.sameNode && byBack.draft === draft, byBack);

    if (width === 1440) {
      // A press on the backdrop (outside the card).
      await openSettings(page);
      await page.waitFor("[data-app-modal]", { timeout: 10_000 }).catch(() => undefined);
      await sleep(400);
      await tapAt(page, 10, 450);
      await sleep(400);
      const byBackdrop = await chatState(page);
      check("1440: a press on the backdrop lands on the same chat", byBackdrop.path === `/bots/${SLUG}` && !byBackdrop.modal && byBackdrop.sameNode, byBackdrop);
    }

    // A cold deep link: its section, and Close goes Home.
    await page.goto(`${web}/settings#channels`);
    await page.waitFor("[data-testid=settings]", { timeout: 30_000 });
    await sleep(1200);
    const cold = await chatState(page);
    check(`${width}: a cold /settings#channels opens Channels in the modal`, cold.modal && cold.section === "channels", cold);
    await shots(page, `cold-channels-${width}`);
    await escape(page);
    await sleep(500);
    const coldClosed = await chatState(page);
    // Home: a phone's is the roster; a computer's has no picker page and opens the Bot (home/landing.ts).
    const home = width < 768 ? "/" : `/bots/${SLUG}`;
    check(`${width}: closing a cold deep link lands Home (${home})`, coldClosed.path === home && !coldClosed.modal, coldClosed);

    // Every section and the anchors inside them.
    const ANCHORS = ["general", "notifications", "voice", "usage", "permissions", "channels", "computer", "updates", "advanced", "providers", "phone", "safety", "about", "codex", "claude", "devices", "this-device", "handoffs", "diagnostics", "sandbox", "apps", "push-ntfy", "slack", "accent", "quiet-hours", "sidebar-order", "dictation-key"];
    const landed: Record<string, string | null> = {};
    for (const anchor of ANCHORS) {
      await page.goto(`${web}/settings#${anchor}`);
      await page.waitFor("[data-testid=settings]", { timeout: 30_000 }).catch(() => undefined);
      await sleep(500);
      landed[anchor] = (await chatState(page)).section;
      if (["general", "notifications", "voice", "usage", "permissions", "channels", "computer", "advanced", "updates"].includes(anchor)) await shots(page, `section-${anchor}-${width}`);
    }
    check(`${width}: every /settings#<section or anchor> deep link opens its section`, ANCHORS.every((anchor) => landed[anchor] === settingsTarget(anchor).section), landed);
    if (width === 390) {
      await page.goto(`${web}/settings#about`);
      await page.waitFor("[data-testid=settings-chips]", { timeout: 30_000 }).catch(() => undefined);
      await sleep(800);
      const chip = (await page.evaluate(`(() => { const nav = document.querySelector("[data-testid=settings-chips]"); const chip = nav?.querySelector("[data-current]"); if (!nav || !chip) return null; const a = nav.getBoundingClientRect(); const b = chip.getBoundingClientRect(); return { inView: b.left >= a.left - 1 && b.right <= a.right + 1, h: Math.round(b.height) }; })()`)) as { inView: boolean; h: number } | null;
      check("390: the current chip (Updates) scrolled into view, 44px tall", chip?.inView === true && chip.h >= 44, chip);
      await shots(page, `chips-about-390`);
    }
    check(`${width}: no page errors`, page.consoleErrors.filter((line) => !/favicon|ERR_CONNECTION_REFUSED|net::/.test(line)).length === 0, page.consoleErrors.slice(0, 8));
  }

  // ---- the Bot's settings: its panel's Advanced tab, beside its chat (shell design §4) -----------
  // "{Name} settings" (a route modal) is gone: every page it had is a row of the Bot panel that opens
  // its editor one level deeper, a sub-page inside the panel. Each page's own root, its row and tab.
  const BOT_PAGES: Record<string, { readonly tab: "details" | "advanced"; readonly row: string | null; readonly root: string }> = {
    // Profile is a part of the edit form (its Save under the fields).
    profile: { tab: "advanced", row: "[data-testid=advanced-profile]", root: "[data-testid=bot-name]" },
    permissions: { tab: "advanced", row: "[data-testid=advanced-permissions]", root: "[data-testid=permissions-levels]" },
    apps: { tab: "details", row: "[data-testid=works-with-apps]", root: "[data-testid^=apps-details]" },
    computer: { tab: "advanced", row: "[data-testid=advanced-computer]", root: "[data-testid=bot-settings-computer]" },
    // Routines are no sub-page: the Details tab's own group.
    routines: { tab: "details", row: null, root: "[data-testid=details-routines]" },
    helpers: { tab: "advanced", row: "[data-testid=advanced-helpers]", root: "[data-testid=ability-helpers]" },
    pages: { tab: "advanced", row: "[data-testid=advanced-pages]", root: "[data-testid=ability-pages]" },
    skills: { tab: "advanced", row: "[data-testid=advanced-skills]", root: "[data-testid=ability-skills]" },
    notifications: { tab: "advanced", row: "[data-testid=advanced-notifications]", root: "[data-testid=bot-settings-usage]" },
  };
  // Bots have a computer only where the launcher runs one (503 otherwise): no Computer row then (v0.7 §0).
  let computerStatus = await control.computer.status(SLUG);
  for (let tries = 0; tries < 3 && !computerStatus.ok && computerStatus.status === 0; tries += 1) computerStatus = await control.computer.status(SLUG);
  const computerHere = computerStatus.ok;
  const pages = Object.fromEntries(Object.entries(BOT_PAGES).filter(([id]) => computerHere || id !== "computer"));
  const ADVANCED_ROWS = ["profile", "instructions", "memory", "skills", "helpers", "pages", "permissions", "rules", "folder", ...(computerHere ? ["computer"] : []), "notifications", "voice", "sidebar"];
  const botState = async (page: Page) => {
    const chat = await chatState(page);
    const extra = (await page.evaluate(`(() => {
      const vis = (el) => !!el && el.checkVisibility() && el.getBoundingClientRect().height > 1;
      const panel = document.querySelector("[data-testid=bot-panel]");
      const sub = document.querySelector("[data-testid=bot-panel-subpage]");
      const pages = ${JSON.stringify(Object.fromEntries(Object.entries(BOT_PAGES).map(([id, entry]) => [id, entry.root])))};
      const back = document.querySelector("[data-testid=panel-back]")?.getBoundingClientRect();
      const done = [...document.querySelectorAll("[data-testid=sheet-done], [data-testid=details-close]")].find((el) => el.checkVisibility())?.getBoundingClientRect();
      return {
        panel: vis(panel),
        tab: [...document.querySelectorAll("[data-testid=bot-panel-pane]")].find((el) => !el.hidden)?.getAttribute("data-tab") ?? null,
        page: sub?.getAttribute("data-page") ?? null,
        title: document.querySelector("[data-testid=panel-page-title]")?.textContent?.trim() ?? null,
        loaded: Object.fromEntries(Object.entries(pages).map(([id, selector]) => [id, vis((sub ?? panel)?.querySelector(selector))])),
        tabs: [...document.querySelectorAll("[data-testid=bot-panel-tabs] [data-testid^=bot-panel-tab-]:not([data-testid=bot-panel-tab-indicator])")].map((el) => el.getAttribute("data-testid").replace("bot-panel-tab-", "")),
        rows: [...document.querySelectorAll("[data-testid=bot-panel-pane][data-tab=advanced] [data-page]")].map((el) => el.getAttribute("data-page")),
        back: back ? { w: Math.round(back.width), h: Math.round(back.height) } : null,
        close: done ? { w: Math.round(done.width), h: Math.round(done.height) } : null,
        wide: document.documentElement.scrollWidth > innerWidth + 1 || (panel ? [...panel.querySelectorAll("*")].some((el) => el.checkVisibility() && el.getBoundingClientRect().right > innerWidth + 1) : false),
        search: location.search,
      };
    })()`)) as { panel: boolean; tab: string | null; page: string | null; title: string | null; loaded: Record<string, boolean>; tabs: Array<string>; rows: Array<string | null>; back: { w: number; h: number } | null; close: { w: number; h: number } | null; wide: boolean; search: string };
    return { ...chat, ...extra };
  };
  const visibleSel = (page: Page, selector: string) => page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); return !!el && el.checkVisibility() && el.getBoundingClientRect().height > 0; })()`) as Promise<boolean>;
  /** Opens the Bot panel (the chat header's pill), on the tab asked. */
  const openPanel = async (page: Page) => {
    const before = (await page.evaluate("history.length")) as number;
    if (!(await visibleSel(page, "[data-testid=bot-panel]"))) {
      await page.click("[data-testid=chat-pill-toggle]");
      await page.waitFor("[data-testid=bot-panel-name]", { timeout: 15_000 }).catch(() => undefined);
      await sleep(900);
    }
    return before;
  };
  const pickTab = async (page: Page, id: string) => {
    await page.click(`[data-testid=bot-panel-tab-${id}]`);
    await until(`tab ${id}`, async () => (await botState(page)).tab, (value) => value === id, 5_000).catch(() => undefined);
    await sleep(350);
  };
  const backOut = async (page: Page) => {
    await page.click("[data-testid=panel-back]");
    await until("back", async () => (await botState(page)).page, (value) => value === null, 5_000).catch(() => undefined);
    await sleep(300);
  };
  /** Esc with the focus in the panel (the frame closes it; on a sub-page, the panel pops the page). */
  const escapeInPanel = async (page: Page) => {
    await page.evaluate(`(() => { const sub = document.querySelector("[data-testid=bot-panel-subpage]"); const el = sub ?? document.querySelector("[data-testid=bot-panel-tabs] [data-pressed]") ?? document.querySelector("[data-testid=bot-panel-tab-advanced]"); el?.focus(); return !!el; })()`);
    await escape(page);
  };

  for (const [page, width] of [[desk, 1440], [phone, 390]] as const) {
    const draft = `Bot settings draft at ${width}`;
    await page.goto(`${web}/bots/${SLUG}`);
    await markChat(page, draft);
    const before = await botState(page);
    const historyBefore = await openPanel(page);
    await pickTab(page, "advanced");
    const open = await botState(page);
    check(
      `${width}: the header's pill opens the Bot panel with its settings (the Advanced tab) over the chat; no modal, the chat the same node, the draft kept`,
      open.panel && !open.modal && open.tab === "advanced" && open.path === `/bots/${SLUG}` && open.sameNode && open.draft === before.draft && (before.draft ?? "").includes(draft),
      open,
    );
    check(`${width}: opening the panel and its tabs adds no history entry`, open.historyLength === historyBefore, { historyBefore, open: open.historyLength });
    check(
      `${width}: three tabs; Advanced lists every setting, Profile first${computerHere ? "" : " (no Computer row: no computer here)"}`,
      open.tabs.join(",") === "details,computer,advanced" && open.rows.join(",") === ADVANCED_ROWS.join(","),
      { tabs: open.tabs, rows: open.rows, expected: ADVANCED_ROWS },
    );
    if (width === 390) {
      check("390: the panel is the phone's sheet with a 44px Done, nothing wider than the phone", (open.close?.h ?? 0) >= 44 && !open.wide, open);
    } else {
      check("1440: nothing in the panel is wider than the window", !open.wide, open);
    }
    await shots(page, `bot-settings-over-chat-${width}`);

    // Every page "{Name} settings" had: its own page in the panel, in place (no route, no history entry).
    const visited: Record<string, unknown> = {};
    for (const [id, entry] of Object.entries(pages)) {
      await pickTab(page, entry.tab);
      if (entry.row !== null) {
        await page.click(entry.row);
        await page.waitFor(`[data-testid=bot-panel-subpage] ${entry.root}`, { timeout: 10_000 }).catch(() => undefined);
      } else {
        await page.waitFor(`[data-testid=bot-panel-pane][data-tab=${entry.tab}] ${entry.root}`, { timeout: 10_000 }).catch(() => undefined);
      }
      await sleep(400);
      const at = await botState(page);
      visited[id] = { page: at.page, title: at.title, loaded: at.loaded[id], path: at.path, search: at.search, history: at.historyLength, sameNode: at.sameNode };
      if (width === 1440 && ["permissions", "computer", "routines"].includes(id)) await shots(page, `bot-settings-${id}-${width}`);
      if (entry.row !== null) await backOut(page);
    }
    check(
      `${width}: each of the old Bot settings pages loads in the panel from its row, in place (no new history entry, the chat the same node)`,
      Object.entries(visited).every(([id, v]) => {
        const at = v as { page: string | null; title: string | null; loaded: boolean; path: string; search: string; history: number; sameNode: boolean };
        const subPage = BOT_PAGES[id]!.row !== null;
        return (subPage ? at.page === id && !!at.title : at.page === null) && at.loaded && at.path === `/bots/${SLUG}` && at.search === "" && at.history === open.historyLength && at.sameNode;
      }),
      visited,
    );

    // Unsaved Profile edits are never dropped silently: Back, another tab or Esc ask first (round 2).
    if (width === 1440) {
      const nameValue = () => page.evaluate(`document.querySelector("[data-testid=bot-name]")?.value ?? null`) as Promise<string | null>;
      const dialogShown = () => page.evaluate(`!!document.querySelector("[data-testid=discard-dialog]")`) as Promise<boolean>;
      await pickTab(page, "advanced");
      await page.click("[data-testid=advanced-profile]");
      await page.waitFor("[data-testid=bot-panel-subpage][data-page=profile] [data-testid=bot-name]", { timeout: 15_000 }).catch(() => undefined);
      await sleep(600);
      const original = await nameValue();
      await page.evaluate(`(() => { const el = document.querySelector("[data-testid=bot-name]"); el?.focus(); el?.setSelectionRange?.(el.value.length, el.value.length); })()`);
      await page.send("Input.insertText", { text: " (draft)" });
      await sleep(300);
      await page.click("[data-testid=panel-back]");
      await sleep(700);
      const askedOnPage = { dialog: await dialogShown(), page: (await botState(page)).page };
      await shots(page, "bot-settings-discard-1440");
      await page.click("[data-testid=discard-keep]");
      await sleep(600);
      const kept = { dialog: await dialogShown(), page: (await botState(page)).page, name: await nameValue() };
      check("1440: with unsaved Profile edits Back asks Discard changes?; Keep editing stays with the edit", askedOnPage.dialog && askedOnPage.page === "profile" && !kept.dialog && kept.page === "profile" && kept.name === `${original} (draft)`, { askedOnPage, kept, original });
      await escapeInPanel(page);
      await sleep(700);
      const afterEsc = await botState(page);
      const askedOnEsc = { dialog: await dialogShown(), page: afterEsc.page, panel: afterEsc.panel, name: await nameValue(), focus: await page.evaluate(`document.activeElement?.getAttribute("data-testid") ?? document.activeElement?.tagName ?? null`) };
      if (askedOnEsc.dialog) await page.click("[data-testid=discard-confirm]");
      await sleep(900);
      const discarded = await botState(page);
      check("1440: Esc asks too, and Discard steps back to the Advanced tab with nothing saved", askedOnEsc.dialog && askedOnEsc.page === "profile" && discarded.panel && discarded.page === null && discarded.tab === "advanced" && discarded.path === `/bots/${SLUG}`, { askedOnEsc, discarded: { path: discarded.path, page: discarded.page, tab: discarded.tab } });
      await openPanel(page);
      await pickTab(page, "advanced");
      await page.click("[data-testid=advanced-profile]");
      await page.waitFor("[data-testid=bot-name]", { timeout: 15_000 }).catch(() => undefined);
      await sleep(600);
      check("1440: the discarded edit isn't there when Profile opens again", (await nameValue()) === original, { name: await nameValue(), original });
      await backOut(page);
      // Whatever an earlier step left unsaved: let it go, so the checks below start clean.
      if (await dialogShown()) {
        await page.click("[data-testid=discard-confirm]");
        await sleep(600);
      }
    }

    await escapeInPanel(page);
    await sleep(700);
    const closed = await botState(page);
    check(
      `${width}: Esc closes the panel back to the same chat: the same node, the draft, the scroll, no extra history`,
      closed.path === `/bots/${SLUG}` && !closed.panel && !closed.modal && closed.inert === false && closed.sameNode && closed.draft === before.draft && closed.scrollTop === before.scrollTop && closed.historyLength === open.historyLength,
      { before, closed },
    );

    // A cold old link: its page in the panel, over the Bot's chat.
    await page.goto(`${web}/bots/${SLUG}/edit?section=rules`);
    await page.waitFor("[data-testid=bot-panel-subpage][data-page=permissions] [data-testid=permissions-levels]", { timeout: 30_000 }).catch(() => undefined);
    await sleep(1200);
    const cold = await botState(page);
    check(`${width}: a cold /bots/${SLUG}/edit?section=rules opens Permissions in the panel, over the Bot's chat`, cold.panel && !cold.modal && cold.path === `/bots/${SLUG}` && cold.page === "permissions" && cold.title === "Permissions" && cold.loaded.permissions === true, cold);
    // The "Asks first" safety box (and its divider check) is gone: Permissions is the three levels as radio rows.
    const radios = (await page.evaluate(`[...document.querySelectorAll("[data-testid=permissions-levels] [role=radio]")].map((el) => el.getAttribute("aria-checked"))`)) as Array<string | null>;
    check(`${width}: Permissions shows the three levels as radio rows, one checked`, radios.length === 3 && radios.filter((value) => value === "true").length === 1, radios);
    if (width === 390) check("390: the cold link's sub-page has a 44px Back, nothing wider than the phone", (cold.back?.w ?? 0) >= 44 && (cold.back?.h ?? 0) >= 44 && !cold.wide, cold);
    await shots(page, `bot-settings-cold-rules-${width}`);
    await escapeInPanel(page);
    await sleep(700);
    const coldClosed = await botState(page);
    check(`${width}: Esc on the cold link's page steps back to the Advanced tab, on the Bot's chat`, coldClosed.path === `/bots/${SLUG}` && !coldClosed.modal && coldClosed.panel && coldClosed.page === null && coldClosed.tab === "advanced", coldClosed);
    if (width === 1440) await withT3Script(t3(), (client) => client.writeFile(plan.workspaceRoot, "out/newsletter-rules.md", "# Newsletter rules\n\nLater: newsletters. Receipts: by month.\n"));
    check(`${width}: no page errors (Bot settings)`, page.consoleErrors.filter((line) => !/favicon|ERR_CONNECTION_REFUSED|net::/.test(line)).length === 0, page.consoleErrors.slice(0, 8));
  }

  // ---- keyboard shortcuts only where there is a keyboard (QA alpha.12 design note) ---------------
  const keyHints = async (page: Page) => {
    await page.goto(`${web}/settings#appearance`);
    await page.waitFor("[data-testid=settings]", { timeout: 30_000 }).catch(() => undefined);
    await sleep(800);
    const general = (await page.evaluate(`document.querySelector("[data-testid=settings]")?.innerText ?? ""`)) as string;
    await page.goto(`${web}/settings#about`);
    await page.waitFor("[data-testid=settings]", { timeout: 30_000 }).catch(() => undefined);
    await sleep(800);
    const keyboard = (await page.evaluate(`(() => { const el = document.querySelector("[data-testid=settings-keyboard]"); return !!el && el.checkVisibility() && el.getBoundingClientRect().height > 1; })()`)) as boolean;
    return { shortcut: /Ctrl\+Shift\+L|⌘⇧L/.test(general), keyboard };
  };
  const deskKeys = await keyHints(desk);
  check("1440: Settings shows the theme's shortcut and the Keyboard row", deskKeys.shortcut && deskKeys.keyboard, deskKeys);
  const phoneKeys = await keyHints(phone);
  check("390: Settings shows no keyboard shortcut and no Keyboard row", !phoneKeys.shortcut && !phoneKeys.keyboard, phoneKeys);

  // ---- shell-s5: every row reachable, the search, Escape's order, the nav's mark ------------------
  {
    const page = desk;
    // Every live row in sections.ts: its link opens its page and the row is on it.
    // Rows this stack can't draw, each covered where it can: a channel's folds exist once it is
    // connected (channels-e2e.ts), and `launcher` is the stand-in while the computer's controls are missing.
    const ELSEWHERE = new Set(["slack-messages", "slack-pairing", "telegram-messages", "telegram-pairing", "launcher"]);
    const missing: Array<string> = [];
    // What the first missing row's page showed, and the requests still open then.
    let firstMissing: { row: string; loaded: boolean; shown: unknown; open: Array<string>; sockets: Array<string> } | null = null;
    // A section's rows that say it is still waiting for the launcher (PushSettings, ProactiveSettings).
    const LOADING_ROWS = "[data-testid=settings] [data-testid=push-loading], [data-testid=settings] [data-testid=brief-loading]";
    for (const entry of SETTINGS_ROWS) {
      if (ELSEWHERE.has(entry.id)) continue;
      await page.goto(`${web}/settings?row=${entry.id}#${entry.section}`);
      await page.waitFor("[data-testid=settings]", { timeout: 30_000 }).catch(() => undefined);
      // Some rows are drawn only once the launcher answered (Notifications' Quiet hours group, its
      // brief and check-ins, waits for the push settings and the brief's): the page's own loading
      // rows go first, waited for by name, so a slow answer is told apart from a missing row.
      const loaded = await until(
        `${entry.section} answered`,
        () => page.evaluate(`document.querySelector(${JSON.stringify(LOADING_ROWS)}) === null`) as Promise<boolean>,
        (value) => value === true,
        30_000,
      ).catch(() => false);
      const found = await until(
        `row ${entry.id}`,
        () => page.evaluate(`document.querySelector("[data-testid=settings][data-section=${entry.section}]") !== null && document.getElementById(${JSON.stringify(entry.id)}) !== null`) as Promise<boolean>,
        (value) => value === true,
        6_000,
      ).catch(() => false);
      if (!found) missing.push(`${entry.section}#${entry.id}`);
      if (!found && firstMissing === null) {
        const shown = await page.evaluate(`(() => { const el = document.querySelector("[data-testid=settings]"); return { section: el?.getAttribute("data-section") ?? null, text: (el?.innerText ?? "").slice(0, 300) }; })()`).catch(() => null);
        firstMissing = { row: `${entry.section}#${entry.id}`, loaded, shown, open: page.openRequests(), sockets: socketCensus() };
      }
      // Limits with no plan windows here (the fake provider): the link lands on the Usage card, which says why.
      if (entry.id === "plan-limits") await shots(page, "plan-limits-1440");
    }
    check(`1440: every row in sections.ts is on its page (${SETTINGS_ROWS.length - ELSEWHERE.size} rows; ${ELSEWHERE.size} covered elsewhere)`, missing.length === 0, { missing, firstMissing });

    // The search: each titled row by its title, Return opens it; Escape clears, then closes.
    await page.goto(`${web}/bots/${SLUG}`);
    await page.waitFor("[data-testid=composer-input]", { timeout: 30_000 });
    await sleep(800);
    await openSettings(page);
    await page.waitFor("[data-testid=settings-search]", { timeout: 10_000 });
    const notFound: Array<string> = [];
    for (const entry of SETTINGS_ROWS) {
      if (entry.title === undefined) continue;
      await page.evaluate(`(() => { const input = document.querySelector("[data-testid=settings-search]"); input.focus(); input.select(); return true; })()`);
      await page.send("Input.insertText", { text: entry.title });
      await sleep(120);
      const ids = (await page.evaluate(`[...document.querySelectorAll("[data-testid=settings-search-result]")].map((el) => el.getAttribute("data-result"))`)) as Array<string>;
      if (!ids.includes(entry.id)) notFound.push(entry.title);
      await page.evaluate(`(() => { const input = document.querySelector("[data-testid=settings-search]"); input.select(); return true; })()`);
      await key(page, "Backspace", "Backspace", { keyCode: 8 });
    }
    check("1440: Settings' search finds every titled row by its title", notFound.length === 0, notFound);
    const query = "quiet";
    await page.evaluate(`document.querySelector("[data-testid=settings-search]").focus()`);
    await page.send("Input.insertText", { text: query });
    await sleep(300);
    await shots(page, "search-1440");
    const firstId = searchSettings(query)[0]?.id ?? null;
    await key(page, "Enter", "Enter", { keyCode: 13 });
    await sleep(900);
    const opened = (await page.evaluate(`({ section: document.querySelector("[data-testid=settings]")?.getAttribute("data-section"), focused: document.activeElement?.id ?? null, query: document.querySelector("[data-testid=settings-search]")?.value ?? null })`)) as { section: string; focused: string | null; query: string | null };
    check("1440: Return on a result opens its page and brings its row into focus; the field clears", opened.section === "notifications" && opened.focused === firstId && opened.query === "", { opened, firstId });
    await page.evaluate(`document.querySelector("[data-testid=settings-search]").focus()`);
    await page.send("Input.insertText", { text: "lunch menu" });
    await sleep(300);
    const none = (await page.evaluate(`document.querySelector("[data-testid=settings-search-empty]")?.textContent ?? null`)) as string | null;
    check("1440: a search with no match says so in one line", none === "No settings found", none);
    await shots(page, "nosearch-1440");
    await escape(page);
    const afterFirst = (await page.evaluate(`({ modal: !!document.querySelector("[data-app-modal]"), query: document.querySelector("[data-testid=settings-search]")?.value ?? null })`)) as { modal: boolean; query: string | null };
    await escape(page);
    await sleep(400);
    const afterSecond = (await chatState(page)).modal;
    check("1440: Escape clears the search first, then closes Settings", afterFirst.modal && afterFirst.query === "" && !afterSecond, { afterFirst, afterSecond });

    // The nav's mark on Notifications follows this browser's permission, live.
    await page.goto(`${web}/settings#general`);
    await page.waitFor("[data-testid=settings-nav]", { timeout: 30_000 });
    await sleep(800);
    const mark = () => page.evaluate(`document.querySelector("[data-testid=settings-nav-item][data-section=notifications] [data-testid=settings-nav-status]")?.textContent ?? null`) as Promise<string | null>;
    const before = await mark();
    await shots(page, "denied-1440");
    const browser = chrome as unknown as { send: (method: string, params?: Record<string, unknown>) => Promise<unknown> };
    await browser.send("Browser.grantPermissions", { origin: web, permissions: ["notifications"] }).catch((error: unknown) => say(`grantPermissions: ${String(error)}`));
    await sleep(1200);
    const afterGrant = await mark();
    // A --dev stack serves no service worker, so this browser can't get pushes at all and earns no
    // mark (the device row says why); the rule itself is pushAttention.test.ts.
    const noWorker = before === null && (await page.evaluate(`!navigator.serviceWorker?.controller`)) === true;
    if (noWorker) say("SKIP 1440: the Notifications mark (no service worker on this stack; no mark, as it should be)");
    else check("1440: the Notifications mark shows while this browser isn't allowed, and goes once it is (no reload)", (before === "Not allowed here" || before === "Blocked here") && afterGrant === null, { before, afterGrant });
    await browser.send("Browser.resetPermissions", {}).catch(() => undefined);

    // The account menu: you first, then Pair a phone opens its dialog here.
    await page.goto(`${web}/bots/${SLUG}`);
    await page.waitFor("[data-testid=account-button]", { timeout: 30_000 });
    await sleep(800);
    await page.click("[data-testid=account-button]");
    await page.waitFor("[data-testid=account-popover]", { timeout: 10_000 });
    await sleep(400);
    await shots(page, "account-1440");
    const head = (await page.evaluate(`[...document.querySelectorAll("[data-testid=account-popover] p[title]")].slice(0, 2).map((el) => el.textContent)`)) as Array<string> | null;
    check("1440: the account menu's head is you, then OpenBots on the computer", head !== null && /^OpenBots on /.test(head[1] ?? ""), head);
    await page.click("[data-testid=account-pair-phone]");
    const dialog = await page.waitFor("[data-testid=pair-phone-dialog]", { timeout: 10_000 }).then(() => true).catch(() => false);
    await sleep(600);
    await shots(page, "pair-phone-1440");
    check("1440: Pair a phone opens its dialog over the chat, not Settings", dialog && (await chatState(page)).path === `/bots/${SLUG}`, dialog);
    await escape(page);
  }

  // ---- the server's links (QA alpha.12 P2): an error for every install, here one with no Claude Bots --
  const settingsFile = path.join(state, "t3home", "userdata", "settings.json");
  const pinnedLog = path.join(state, "control", "pinned-off.json");
  const server = () => JSON.parse(fs.readFileSync(settingsFile, "utf8")) as Record<string, unknown>;
  // Turned back off and read as "today at 9:17 PM" in one day.
  await pastMidnight(3 * 60_000);
  // As T3's own settings page would: guest sharing on.
  fs.writeFileSync(settingsFile, `${JSON.stringify({ ...server(), guestSharingEnabled: true }, null, 2)}\n`);
  const flippedAt = Date.now();
  // Off is the server's default: its own rewrite of the file leaves the key out.
  await until("the launcher turns guest sharing back off", async () => fs.existsSync(pinnedLog) && server().guestSharingEnabled !== true, (ok) => ok, 90_000);
  say(`guest sharing turned back off after ${Math.round((Date.now() - flippedAt) / 1000)} s`);
  const textOf = (selector: string) => desk.evaluate(`document.querySelector(${JSON.stringify(selector)})?.innerText ?? null`) as Promise<string | null>;
  await desk.goto(`${web}/settings#diagnostics`);
  // The launcher records when it turned it back off a moment after the flip: wait for that line, not only the row.
  const row = await until("Diagnostics shows the server-links error", () => textOf("[data-testid=check-server-links][data-status=error]"), (text) => text !== null && /turned it off again/.test(text), 30_000).catch(() => textOf("[data-testid=check-server-links][data-status=error]"));
  check("Diagnostics: an error row says it in one line, with when it was turned back off", row !== null && /Someone outside could watch your chats: OpenBots turned it off again today at \d/.test(row), row);
  await shots(desk, "server-links-diagnostics-1440");
  await desk.goto(`${web}/settings#permissions`);
  const safetyRow = await until("Permissions says so", () => textOf("[data-testid=safety-warning][data-check=server-links]"), (text) => text !== null, 30_000).catch(() => null);
  check("Permissions: the same line, linking to Diagnostics", safetyRow !== null && /Someone outside could watch your chats/.test(safetyRow), safetyRow);
  await shots(desk, "server-links-safety-1440");
  // Where a person with a Bot lands: "/" opens the Bot's chat (a phone: its home, the roster).
  const landing = async () => {
    await desk.goto(`${web}/`);
    await desk.waitFor("[data-testid=composer-input]", { timeout: 30_000 }).catch(() => undefined);
    return (await desk.evaluate("location.pathname")) as string;
  };
  const landed = await landing();
  await sleep(2500);
  const once = await textOf("[data-testid=server-links-notice]");
  check("Where you land (the Bot's chat): nothing for one turn-off", landed === `/bots/${SLUG}` && once === null, { landed, once });
  // Twice more within the hour (the log as the supervisor writes it): it keeps coming back.
  const log = JSON.parse(fs.readFileSync(pinnedLog, "utf8")) as { turnedOff: Array<{ at: string; keys: Array<string> }> };
  const recent = (minutes: number) => ({ at: new Date(Date.now() - minutes * 60_000).toISOString(), keys: ["guestSharingEnabled"] });
  fs.writeFileSync(pinnedLog, `${JSON.stringify({ turnedOff: [recent(20), recent(10), ...log.turnedOff] }, null, 2)}\n`, { mode: 0o600 });
  const keeps = "Guest sharing keeps turning back on: OpenBots turned it off 3 times in the last hour.";
  const landedAgain = await landing();
  const notice = await until("the chat says it keeps coming back", () => textOf("[data-testid=server-links-notice]"), (text) => text !== null, 30_000).catch(() => null);
  check("Where you land (the Bot's chat): a notice once it came back 3 times in an hour", landedAgain === `/bots/${SLUG}` && notice === keeps, { landed: landedAgain, notice });
  await shots(desk, "server-links-home-1440");
  await desk.click("[data-testid=server-links-notice]").catch(() => undefined);
  const opened = await until("the notice opens Diagnostics", () => desk.evaluate(`document.querySelector("[data-testid=settings]")?.getAttribute("data-section") ?? null`) as Promise<string | null>, (section) => section === "advanced", 10_000).catch(() => null);
  check("the notice opens Settings › Diagnostics", opened === "advanced" && (await desk.evaluate(`document.getElementById("diagnostics") !== null`)) === true, opened);
  await phone.goto(`${web}/`);
  const phoneNotice = await until("the phone home says it too", () => phone.evaluate(`document.querySelector("[data-testid=roster] [data-testid=server-links-notice]")?.innerText ?? null`) as Promise<string | null>, (text) => text !== null, 30_000).catch(() => null);
  check("390: the phone home (its roster) says it too", phoneNotice === keeps, phoneNotice);
  await shots(phone, "server-links-home-390");
} catch (error) {
  exitCode = 1;
  say(`run failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
} finally {
  try {
    chrome?.close();
  } catch {
    // already closed
  }
  if (up) {
    try {
      openbots("stop");
    } catch (error) {
      say(`stop: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (values.keep) say(`state kept in ${scratch}`);
  else {
    try {
      execFileSync("chmod", ["-R", "u+w", scratch]);
    } catch {
      // nothing to fix
    }
    removeState(scratch);
  }
}
const failed = results.filter((result) => !result.ok);
fs.writeFileSync(path.join(out, "results.json"), `${JSON.stringify(results, null, 2)}\n`);
say(`\n${results.length - failed.length}/${results.length} checks passed${failed.length ? `; failed: ${failed.map((result) => result.name).join(" | ")}` : ""}`);
process.exit(exitCode || (failed.length > 0 ? 1 : 0));

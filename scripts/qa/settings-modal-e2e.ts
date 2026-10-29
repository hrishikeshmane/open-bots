#!/usr/bin/env node
// Settings as a large modal over the open chat (research 29 WP6, T3 #24847), on the BUILT web app
// (`node scripts/ws.mjs build @open-bots/bot-web` first) and a PRIVATE throwaway stack with the fake
// agent: this checkout's launcher, a scratch state dir, its own ports (never 3773/3774 or the
// shared 4773/4779/5174). One Bot (Inbox Triage) with a few replies. At 1440 and 390:
//   - ⌘, (Ctrl+, here) over the chat: the modal, the frame behind it inert, the chat's DOM node
//     the same one (no remount), its draft kept; Esc, the X, the backdrop (desktop) and Back each
//     land on the same chat, the same node, the draft and the scroll; closing adds no history entry
//   - Esc order: an open Select (General › Default model) closes first, the modal stays
//   - the nav in the modal's left column (desktop) or chips (phone), never a "Back"; the phone's
//     close is 44px; nothing wider than 390
//   - a cold /settings#<anchor> deep link opens its section and closes to /
//   - every section and anchor (#channels, #providers, #codex, #devices, …) opens its section
// Shots in DIR, dark and light: the modal over the chat, sections, the phone's chips.
//
//   node scripts/qa/settings-modal-e2e.ts --out DIR [--t3-port 4645 --control-port 4646 --web-port 5045] [--keep]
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
import { settingsSectionOf } from "../../apps/bot-web/src/features/settings/sections.ts";
// @ts-ignore: plain JS helpers
import { launchChrome } from "./cdp.mjs";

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
const devTools = path.join(os.homedir(), "opne-bots-dev", "tools");
if (fs.existsSync(path.join(devTools, "sandbox-tools.json"))) fs.cpSync(devTools, path.join(state, "tools"), { recursive: true });
const env: Record<string, string | undefined> = { ...process.env };
for (const key of Object.keys(env)) if (/^(OPEN_BOTS_|ANTHROPIC_|CLAUDE_CODE_USE_|AWS_)|^(CLAUDE_CONFIG_DIR|CODEX_HOME)$/.test(key)) delete env[key];
Object.assign(env, {
  PATH: `${bin}:${process.env.PATH ?? "/usr/bin:/bin"}`,
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: state,
  OPEN_BOTS_T3_PORT: ports.t3,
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
  close: () => Promise<void>;
};

const SLUG = "inbox-triage";
let chrome: { newPage: (options: Record<string, unknown>) => Promise<Page>; close: () => void } | null = null;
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
  chrome = (await launchChrome()) as typeof chrome;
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
  const key = async (page: Page, key: string, code: string, options: { ctrl?: boolean; keyCode?: number } = {}) => {
    const modifiers = options.ctrl ? 2 : 0;
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key, code, modifiers, windowsVirtualKeyCode: options.keyCode ?? 0 });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, modifiers, windowsVirtualKeyCode: options.keyCode ?? 0 });
    await sleep(450);
  };
  const escape = (page: Page) => key(page, "Escape", "Escape", { keyCode: 27 });
  const openSettings = (page: Page) => key(page, ",", "Comma", { ctrl: true, keyCode: 188 });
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
    await page.waitFor("[data-testid=composer-input]", { timeout: 30_000 });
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
    check(`${width}: ⌘, opens Settings as a modal over the chat; the chat behind is inert and the same node`, open.modal && open.path === "/settings" && open.inert === true && open.sameNode && open.draft === draft, open);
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
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "k", code: "KeyK", modifiers: 2, windowsVirtualKeyCode: 75 });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "k", code: "KeyK", modifiers: 2, windowsVirtualKeyCode: 75 });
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
    await page.click(`[data-app-modal] [data-testid=settings-nav-item][data-section=safety]`);
    await sleep(700);
    const safety = await chatState(page);
    check(`${width}: a section link opens it in place (no new history entry)`, safety.section === "safety" && safety.historyLength === open.historyLength, safety);
    await escape(page);
    await sleep(400);
    const closed = await chatState(page);
    check(`${width}: Esc lands on the same chat: the same node, the draft, the scroll, no extra history`, closed.path === `/bots/${SLUG}` && !closed.modal && closed.inert === false && closed.sameNode && closed.draft === draft && closed.scrollTop === before.scrollTop && closed.historyLength === open.historyLength, { before, closed });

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
    check(`${width}: closing a cold deep link lands on /`, coldClosed.path === "/" && !coldClosed.modal, coldClosed);

    // Every section and the anchors inside them.
    const ANCHORS = ["general", "providers", "notifications", "channels", "phone", "safety", "advanced", "about", "codex", "claude", "devices", "this-device", "handoffs", "diagnostics", "sandbox", "apps", "push-ntfy", "slack"];
    const landed: Record<string, string | null> = {};
    for (const anchor of ANCHORS) {
      await page.goto(`${web}/settings#${anchor}`);
      await page.waitFor("[data-testid=settings]", { timeout: 30_000 }).catch(() => undefined);
      await sleep(500);
      landed[anchor] = (await chatState(page)).section;
      if (["general", "providers", "advanced", "about"].includes(anchor)) await shots(page, `section-${anchor}-${width}`);
    }
    check(`${width}: every /settings#<section or anchor> deep link opens its section`, ANCHORS.every((anchor) => landed[anchor] === settingsSectionOf(anchor)), landed);
    if (width === 390) {
      await page.goto(`${web}/settings#about`);
      await page.waitFor("[data-testid=settings-chips]", { timeout: 30_000 }).catch(() => undefined);
      await sleep(800);
      const chip = (await page.evaluate(`(() => { const nav = document.querySelector("[data-testid=settings-chips]"); const chip = nav?.querySelector("[data-current]"); if (!nav || !chip) return null; const a = nav.getBoundingClientRect(); const b = chip.getBoundingClientRect(); return { inView: b.left >= a.left - 1 && b.right <= a.right + 1, h: Math.round(b.height) }; })()`)) as { inView: boolean; h: number } | null;
      check("390: the current chip (About) scrolled into view, 44px tall", chip?.inView === true && chip.h >= 44, chip);
      await shots(page, `chips-about-390`);
    }
    check(`${width}: no page errors`, page.consoleErrors.filter((line) => !/favicon|ERR_CONNECTION_REFUSED|net::/.test(line)).length === 0, page.consoleErrors.slice(0, 8));
  }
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
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}
const failed = results.filter((result) => !result.ok);
fs.writeFileSync(path.join(out, "results.json"), `${JSON.stringify(results, null, 2)}\n`);
say(`\n${results.length - failed.length}/${results.length} checks passed${failed.length ? `; failed: ${failed.map((result) => result.name).join(" | ")}` : ""}`);
process.exit(exitCode || (failed.length > 0 ? 1 : 0));

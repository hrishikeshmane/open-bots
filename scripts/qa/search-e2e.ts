#!/usr/bin/env node
// Search (roadmap item 5) and the absence of in-browser notifications (research 18 bug 1), end to end on a PRIVATE
// throwaway server (this checkout's launcher, a scratch state dir, its own ports; the shared :4773
// is never touched) with the fake agent (echo replies, no model call), in headless Chrome against
// the web app the launcher serves from this checkout's build (`node scripts/ws.mjs build
// @open-bots/bot-web` first) on --web-port:
//   - ⌘K finds a message across Bots (two Bots match, each with its name, snippet and time); a
//     quoted query lists messages only; opening the result loads the chat back to that message
//     (it is older than the chat's live window) and marks it;
//   - (WP11, T3 #24343) a result opens its chat on THAT message by its id, even where the snippet
//     alone can't find it (the word is a link's text); the highlighted row stays put while message
//     results arrive, "Searching messages…" sits in the footer, and a query with no word of 3+
//     letters searches no messages;
//   - ⌘F in a chat finds within the loaded messages, pages back for older ones, counts newest first;
//   - the phone home has a search field that opens /bots/search, whose results open the chat;
//   - Settings has no "In this browser" switches, the page never creates a Notification
//     (the browser's stubbed to record any), and the per-Bot switch (Bot settings ›
//     Notifications) is OFF with no switch while push can't reach this browser, says why with Set up
//     to Settings › Notifications, and following it changes nothing (the launcher's mutedBots stays as it was).
// Screenshots at 1440x900 and 390x844, dark and light.
//
//   node scripts/qa/search-e2e.ts --web-port 5197 [--t3-port 4821 --control-port 4822] --out /tmp/search-shots
import "../lib/privateHome.mjs";

import { execFileSync, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5197" },
    "t3-port": { type: "string", default: "4821" },
    "control-port": { type: "string", default: "4822" },
    out: { type: "string", default: path.join(os.tmpdir(), "search-shots") },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "search-e2e-state-"));
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]! };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const FAKE = { instanceId: "fake", model: "default" };
const WORD = "zephyr";
/** Only in a link's text: T3's snippet reads "quasar plan", the message's Markdown "[quasar plan](…)". */
const LINKED = "quasar";

let exitCode = 0;
try {
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
  const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
  // The launcher's cached script session (15 min), read again every 10 (scoped ones are fresh each time).
  let cached: { readonly token: string; readonly at: number } | null = null;
  const t3 = (...scopes: Array<string>) => {
    if (scopes.length > 0) return { url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token };
    if (cached === null || Date.now() - cached.at > 10 * 60_000) cached = { token: (JSON.parse(openbots("token", "--json")) as { token: string }).token, at: Date.now() };
    return { url: t3Url, token: cached.token };
  };
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);

  async function makeBot(slug: string, name: string, color: string, description: string) {
    const workspaceRoot = path.join(listing.ok ? listing.value.root : "", slug);
    await control.createBotFolder(slug);
    const spec = { specVersion: 1, id: slug, version: "1.0.0", name, description, avatar: { shape: "squircle", color }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa search" } };
    const botJson = `${JSON.stringify(spec, null, 2)}\n`;
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: name }));
    await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
    const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: name, model: FAKE, runtimeMode: "approval-required" }));
    await withT3Script(t3(), (client) => client.pinThread(threadId));
    const state = { ...(botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
    const saved = await control.putBotState(slug, state as never, { create: true });
    if (!saved.ok) throw new Error(`BotState ${slug}: ${saved.error}`);
    return { slug, name, threadId };
  }
  /**
   * Waits until the thread is idle after `text` (its newest user message). The view is T3's live
   * window (the last 10 user turns), so a count of messages stops at 10: match the text instead.
   */
  async function idle(threadId: string, text: string) {
    const started = Date.now();
    for (;;) {
      const view = await withT3Script(t3(), (client) => client.thread(threadId));
      const last = view.messages.findLast((message) => message.role === "user")?.text ?? null;
      if (!view.running && last === text) return view;
      if (Date.now() - started > 240_000) throw new Error(`thread ${threadId} not idle after 4 min (newest user message ${JSON.stringify(last)}, waiting for ${JSON.stringify(text)})`);
      await sleep(400);
    }
  }

  const chief = await makeBot("chief", "Chief of Staff", "#7c6cf2", "Keeps the week in order.");
  const inbox = await makeBot("inbox", "Inbox Triage", "#0f9d8a", "Sorts mail so you don't have to.");
  check("two Bots made on the private server", true);

  // Chief: the word once, early, then 40 turns: T3's live window holds the last 10 user turns and
  // each older page 20, so reaching it takes two older pages. One turn at a time (each echo is quick).
  let sent = 0;
  const send = async (threadId: string, texts: ReadonlyArray<string>) => {
    for (const text of texts) {
      await withT3Script(t3(), (client) => client.send(threadId, text));
      sent += 1;
      await idle(threadId, text);
    }
  };
  await send(chief.threadId, [`Remember the ${WORD} budget review on Friday at 10.`]);
  await send(chief.threadId, Array.from({ length: 30 }, (_, index) => `Note ${index + 1}: keep this in the history.`));
  await send(chief.threadId, Array.from({ length: 10 }, (_, index) => `Later note ${index + 1}: still nothing to find here.`));
  const windowed = await withT3Script(t3(), (client) => client.liveWindow(chief.threadId));
  check(`chief's first message is older than the live window (${sent} turns, ${windowed.runs} runs in the window)`, windowed.hasMoreHistory, windowed);
  await send(inbox.threadId, [`Please file the ${WORD} invoice from Acme under Q3.`]);
  await send(inbox.threadId, [`See the [${LINKED} plan](https://example.com/plan) before Monday.`, "Remind Chief of Staff about the offsite."]);

  const out = path.resolve(values.out!);
  fs.mkdirSync(out, { recursive: true });
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  const web = `http://127.0.0.1:${values["web-port"]}`;

  // Page helpers (evaluated in the page).
  const json = (label: string, body: string) => ({ eval: `JSON.stringify({ label: ${JSON.stringify(label)}, value: (() => { ${body} })() })` });
  const palette = { eval: "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', metaKey: /mac/i.test(navigator.platform), ctrlKey: !/mac/i.test(navigator.platform), bubbles: true })), 'noop'" };
  const findKey = { eval: "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', code: 'KeyF', metaKey: /mac/i.test(navigator.platform), ctrlKey: !/mac/i.test(navigator.platform), bubbles: true })), 'noop'" };
  const clearPalette = { eval: "(() => { const input = document.querySelector('[data-testid=command-palette] input'); if (input) { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(input, ''); input.dispatchEvent(new Event('input', { bubbles: true })); } return 'noop'; })()" };
  const waitText = (selector: string, text: string, ms = 15_000) => ({
    eval: `new Promise((resolve) => { const started = Date.now(); const tick = () => { const node = document.querySelector(${JSON.stringify(selector)}); if (node && node.textContent.includes(${JSON.stringify(text)})) resolve('noop'); else if (Date.now() - started > ${ms}) resolve('noop'); else setTimeout(tick, 150); }; tick(); })`,
  });
  const paletteState = (label: string) =>
    json(
      label,
      `const popup = document.querySelector('[data-testid=command-palette]');
       const groups = [...(popup?.querySelectorAll('[data-slot=command-group]') ?? [])].map((group) => ({
         label: group.querySelector('[data-slot=command-group-label]')?.textContent ?? '',
         items: [...group.querySelectorAll('[data-slot=command-item]')].map((item) => item.textContent),
       }));
       return { groups, empty: popup?.querySelector('[data-testid=palette-empty]')?.textContent ?? null, status: popup?.querySelector('[data-testid=palette-status]')?.textContent ?? null, marks: [...(popup?.querySelectorAll('mark') ?? [])].map((mark) => mark.textContent) };`,
    );
  // The highlighted row and the footer's line, right after typing (before the debounce and the answer) and later.
  const highlight = (label: string) =>
    json(
      label,
      `const popup = document.querySelector('[data-testid=command-palette]');
       const items = [...(popup?.querySelectorAll('[data-slot=command-item]') ?? [])];
       const on = items.find((item) => item.hasAttribute('data-highlighted'));
       return { text: on?.textContent ?? null, index: on ? items.indexOf(on) : -1, groups: [...(popup?.querySelectorAll('[data-slot=command-group-label]') ?? [])].map((node) => node.textContent), footer: popup?.querySelector('[data-slot=command-footer] [data-testid=palette-status]')?.textContent ?? null };`,
    );
  const clickItem = (text: string) => ({
    eval: `(() => { const item = [...document.querySelectorAll('[data-testid=command-palette] [data-slot=command-item]')].find((node) => node.textContent.includes(${JSON.stringify(text)})); item?.click(); return 'noop'; })()`,
  });
  const findState = (label: string) =>
    json(
      label,
      `const feed = document.querySelector('[data-testid=chat-feed]');
       const active = globalThis.CSS?.highlights?.get('chat-find-active');
       const range = active ? [...active][0] : null;
       const box = feed?.getBoundingClientRect();
       const rect = range?.getBoundingClientRect();
       return {
         open: !!document.querySelector('[data-testid=chat-find]'),
         value: document.querySelector('[data-testid=chat-find-input]')?.value ?? null,
         count: document.querySelector('[data-testid=chat-find-count]')?.textContent ?? null,
         all: globalThis.CSS?.highlights?.get('chat-find')?.size ?? null,
         activeText: range ? range.toString() : null,
         activeRow: range ? range.startContainer.parentElement?.closest('[data-row-key]')?.textContent?.slice(0, 120) ?? null : null,
         inView: !!(rect && box && rect.top >= box.top && rect.bottom <= box.bottom),
         path: location.pathname,
       };`,
    );
  const dark = (on: boolean) => [{ dark: on }, { eval: `document.documentElement.classList.toggle('dark', ${on}), 'noop'` }];
  const shots = (name: string, more: ReadonlyArray<Record<string, unknown>> = []) => [
    ...dark(true),
    { sleep: 500 },
    ...more,
    { screenshot: path.join(out, `${name}-dark.png`) },
    ...dark(false),
    { sleep: 400 },
    { screenshot: path.join(out, `${name}-light.png`) },
  ];


  // Any Notification the page made would be recorded here (it must make none: docs/hld/phone-loop.md §5.5).
  const notificationStub = `
    (() => {
      const notes = [];
      window.__notes = notes;
      class RecordingNotification {
        static permission = 'granted';
        static requestPermission() { return Promise.resolve('granted'); }
        constructor(title, options = {}) { notes.push({ title, body: options.body ?? null }); }
        close() {}
      }
      Object.defineProperty(window, 'Notification', { configurable: true, writable: true, value: RecordingNotification });
    })();`;
  const notes = (label: string) => json(label, "return window.__notes ?? [];");

  // Bot settings' Notifications row as the page shows it: its state, the switch's checked and
  // disabled state (Base UI's Switch: aria-checked, aria-disabled / data-disabled / a disabled
  // button), its line, the Settings link, and whether it is visible (not inside a closed fold).
  const pushRow = "const read = () => { const row = document.querySelector('[data-testid=details-notifications]'); const sw = row?.querySelector('[data-testid=details-notifications-switch]'); const link = row?.querySelector('[data-testid=details-notifications-settings]'); const box = row?.getBoundingClientRect(); return { text: row?.textContent ?? null, on: row?.getAttribute('data-push') ?? null, setup: row?.getAttribute('data-push-setup') ?? null, checked: sw?.getAttribute('aria-checked') ?? null, disabled: !!sw && (sw.getAttribute('aria-disabled') === 'true' || sw.hasAttribute('data-disabled') || sw.disabled === true), link: link?.getAttribute('href') ?? null, linkText: link?.textContent ?? null, visible: !!row && row.checkVisibility() && !!box && box.width > 0 && box.top >= 0 && box.bottom <= innerHeight }; };";
  const steps: Array<Record<string, unknown>> = [
    { initScript: notificationStub },
    { goto: link },
    { waitFor: "[data-testid=app-shell]" },
    { sleep: 1_500 },
    // An older version's switches, turned on: nothing may come of them now.
    { eval: "(() => { const key = 'openbots.prefs.v1'; const prefs = JSON.parse(localStorage.getItem(key) ?? '{\"version\":1}'); prefs.notifications = { enabled: true, needsYou: true, runFinished: true, sound: false }; localStorage.setItem(key, JSON.stringify(prefs)); return 'noop'; })()" },

    // ⌘K: messages across Bots.
    { viewport: [1440, 900] },
    { goto: `${web}/` },
    { waitFor: "[data-testid=app-shell]" },
    { sleep: 1_500 },
    palette,
    { waitFor: "[data-testid=command-palette] input" },
    { type: ["[data-testid=command-palette] input", WORD] },
    waitText("[data-testid=command-palette]", "Inbox Triage"),
    { sleep: 600 },
    paletteState("palette"),
    ...shots("01-palette-1440"),
    clearPalette,
    { type: ["[data-testid=command-palette] input", `"${WORD}"`] },
    waitText("[data-testid=command-palette]", "Inbox Triage"),
    { sleep: 600 },
    paletteState("palette-quoted"),
    clearPalette,
    { type: ["[data-testid=command-palette] input", "settings"] },
    { sleep: 900 },
    paletteState("palette-settings"),
    clearPalette,
    { type: ["[data-testid=command-palette] input", WORD] },
    waitText("[data-testid=command-palette]", "Chief of Staff"),
    { sleep: 500 },
    clickItem("Chief of Staff"),
    { waitFor: "[data-testid=chat-find]" },
    waitText("[data-testid=chat-find-count]", "of"),
    { sleep: 1_200 },
    findState("result-opened"),
    ...shots("02-chat-find-1440"),

    // WP11: the highlight holds while messages arrive; the footer says Searching…; 2 letters search nothing.
    { goto: `${web}/` },
    { waitFor: "[data-testid=app-shell]" },
    { sleep: 1_200 },
    palette,
    { waitFor: "[data-testid=command-palette] input" },
    { type: ["[data-testid=command-palette] input", "chief"] },
    { eval: "document.querySelector('[data-testid=command-palette] input').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', code: 'ArrowDown', bubbles: true })), 'noop'" },
    highlight("highlight-early"),
    waitText("[data-testid=command-palette]", "Messages"),
    { sleep: 900 },
    highlight("highlight-late"),
    ...shots("10-palette-messages-below-1440"),
    clearPalette,
    { type: ["[data-testid=command-palette] input", '"ze'] },
    { sleep: 900 },
    paletteState("palette-two-letters"),
    // A result whose word is only a link's text: opened by its message id.
    clearPalette,
    { type: ["[data-testid=command-palette] input", LINKED] },
    waitText("[data-testid=command-palette]", "Inbox Triage"),
    { sleep: 500 },
    paletteState("palette-linked"),
    clickItem("Inbox Triage"),
    { waitFor: "[data-testid=chat-find]" },
    waitText("[data-testid=chat-find-count]", "of"),
    { sleep: 1_200 },
    findState("linked-opened"),
    ...shots("11-chat-find-by-id-1440"),

    // ⌘F: newest first, older pages, close.
    { goto: `${web}/bots/chief` },
    { waitFor: "[data-testid=composer-input]" },
    { sleep: 1_500 },
    findKey,
    { waitFor: "[data-testid=chat-find-input]" },
    { type: ["[data-testid=chat-find-input]", "note 1"] },
    waitText("[data-testid=chat-find-count]", "of"),
    { sleep: 900 },
    findState("find-note"),
    { click: "[data-testid=chat-find-older]" },
    { sleep: 500 },
    findState("find-note-older"),
    { click: "[data-testid=chat-find-newer]" },
    { sleep: 400 },
    findState("find-note-newer"),
    { eval: "(() => { const input = document.querySelector('[data-testid=chat-find-input]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(input, ''); input.dispatchEvent(new Event('input', { bubbles: true })); return 'noop'; })()" },
    { type: ["[data-testid=chat-find-input]", "Friday at 10"] },
    waitText("[data-testid=chat-find-count]", "of", 30_000),
    { sleep: 1_200 },
    findState("find-paged"),
    { press: "Escape" },
    { sleep: 400 },
    findState("find-closed"),

    // The phone: the home's search field, the search page, a result.
    { viewport: [390, 844] },
    { goto: `${web}/` },
    { waitFor: "[data-testid=phone-search-entry]" },
    { sleep: 1_200 },
    ...shots("03-phone-home-390"),
    { click: "[data-testid=phone-search-entry]" },
    { waitFor: "[data-testid=search-page-input]" },
    { type: ["[data-testid=search-page-input]", WORD] },
    waitText("[data-testid=search-page-messages]", "Inbox Triage"),
    { sleep: 600 },
    json("search-page", "return { path: location.pathname + location.search, results: [...document.querySelectorAll('[data-testid=search-result]')].map((node) => node.textContent) };"),
    ...shots("04-search-page-390"),
    { eval: "(() => { [...document.querySelectorAll('[data-testid=search-result]')].find((node) => node.textContent.includes('Inbox Triage'))?.click(); return 'noop'; })()" },
    { waitFor: "[data-testid=chat-find]" },
    waitText("[data-testid=chat-find-count]", "of"),
    { sleep: 1_000 },
    findState("phone-result-opened"),
    ...shots("05-chat-find-390"),
    { viewport: [1440, 900] },
    // A refining keystroke on the page "See all results" opens: the rows stay, "Searching messages…" beside the heading.
    { goto: `${web}/bots/search?q=${WORD.slice(0, -1)}` },
    { waitFor: "[data-testid=search-result]" },
    waitText("[data-testid=search-page-messages]", "Inbox Triage"),
    { sleep: 600 },
    { eval: `(() => { const input = document.querySelector('[data-testid=search-page-input]'); input.focus(); input.setSelectionRange(input.value.length, input.value.length); return 'noop'; })()` },
    { type: ["[data-testid=search-page-input]", WORD.slice(-1)] },
    json("page-refining", "return { value: document.querySelector('[data-testid=search-page-input]')?.value ?? null, rows: document.querySelectorAll('[data-testid=search-result]').length, searching: !!document.querySelector('[data-testid=search-page-searching]') };"),
    waitText("[data-testid=search-page-messages]", "Inbox Triage"),
    { sleep: 900 },
    json("page-refined", "return { rows: document.querySelectorAll('[data-testid=search-result]').length, searching: !!document.querySelector('[data-testid=search-page-searching]') };"),
    ...shots("06-search-page-1440"),
    { viewport: [390, 844] },
    { goto: `${web}/` },
    { waitFor: "[data-testid=app-shell]" },
    { sleep: 900 },
    palette,
    { waitFor: "[data-testid=command-palette] input" },
    { type: ["[data-testid=command-palette] input", WORD] },
    waitText("[data-testid=command-palette]", "Inbox Triage"),
    { sleep: 600 },
    ...shots("07-palette-390"),
    { press: "Escape" },

    // Settings: push only (no "In this browser"); Bot settings' per-Bot switch.
    { viewport: [1440, 900] },
    { goto: `${web}/settings#notifications` },
    { waitFor: "[data-testid=settings]" },
    { eval: "document.getElementById('push')?.scrollIntoView({ block: 'start' }), 'noop'" },
    { sleep: 700 },
    json("settings", "return { browserSection: !!document.getElementById('browser-notifications'), switches: [...document.querySelectorAll('[data-testid^=notifications-]')].map((node) => node.getAttribute('data-testid')), text: document.getElementById('settings-root')?.innerText ?? document.body.innerText };"),
    ...shots("08-settings-notifications-1440", [{ eval: "document.getElementById('push')?.scrollIntoView({ block: 'start' }), 'noop'" }]),
    // The per-Bot Notifications row is the Bot panel's Advanced › Notifications sub-page (the old `section=usage` link opens it).
    { goto: `${web}/bots/chief/edit?section=usage` },
    // Read once push's state is in (not "loading"). Where this browser can't get pushes (this stack
    // serves no service worker) the row has no switch: it says why, with Set up to the Settings row that can.
    { waitFor: "[data-testid=bot-panel-subpage][data-page=notifications] [data-testid=details-notifications]:not([data-push-setup=loading])" },
    { sleep: 900 },
    { eval: "document.querySelector('[data-testid=details-notifications]')?.scrollIntoView({ block: 'center' }), 'noop'" },
    { sleep: 400 },
    json("details-before", `${pushRow} return read();`),
    { click: "[data-testid=details-notifications-settings]" },
    { sleep: 1_500 },
    json("details-after", "return { path: location.pathname, hash: location.hash, search: location.search, settings: !!document.querySelector('[data-testid=settings]') };"),
    { viewport: [390, 844] },
    { goto: `${web}/settings#notifications` },
    { waitFor: "[data-testid=settings]" },
    { eval: "document.getElementById('push')?.scrollIntoView({ block: 'start' }), 'noop'" },
    { sleep: 700 },
    ...shots("09-settings-notifications-390", [{ eval: "document.getElementById('push')?.scrollIntoView({ block: 'start' }), 'noop'" }]),
    // A reply while the tab is hidden (the server side sends one): still no Notification.
    { eval: "Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }), document.dispatchEvent(new Event('visibilitychange')), 'noop'" },
    { sleep: 12_000 },
    notes("notes"),
  ];
  // The stored mute state before the browser touches anything: following Set up must leave it as is.
  const startNotifications = await control.notifications();
  const mutedAtStart: ReadonlyArray<string> | null = startNotifications.ok ? [...startNotifications.value.config.mutedBots] : null;
  const stepsFile = path.join(scratch, "steps.json");
  fs.writeFileSync(stepsFile, JSON.stringify(steps), { mode: 0o600 });

  const browserRun = new Promise<string>((resolve) => {
    const child = spawn(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--steps", stepsFile, "--timeout", "60000"], { stdio: ["ignore", "pipe", "inherit"] });
    let text = "";
    child.stdout.on("data", (chunk) => (text += chunk));
    child.on("close", () => resolve(text));
  });
  // Once the last Settings shot is written the tab hides: a reply and a needs-you arrive then.
  const serverSide = (async () => {
    const marker = path.join(out, "09-settings-notifications-390-light.png");
    const started = Date.now();
    while (!fs.existsSync(marker) && Date.now() - started < 10 * 60_000) await sleep(500);
    await sleep(1_000);
    await send(inbox.threadId, ["Anything new in the inbox?"]);
    await withT3Script(t3(), (client) => client.send(chief.threadId, "/approve send the recap"));
  })();
  const [stdout] = await Promise.all([browserRun, serverSide]);
  let report: { readonly evals?: ReadonlyArray<string>; readonly error?: string; readonly pageErrors?: ReadonlyArray<string> } = {};
  try {
    report = JSON.parse(stdout);
  } catch {
    report = { error: `unreadable browser report: ${stdout.slice(0, 400)}` };
  }
  check("the browser run finished", !report.error, report.error);
  check("no page errors", (report.pageErrors ?? []).length === 0, report.pageErrors);
  const seen = new Map((report.evals ?? []).filter((value) => value !== "noop").map((value) => {
    const parsed = JSON.parse(value) as { label: string; value: unknown };
    return [parsed.label, parsed.value] as const;
  }));
  fs.writeFileSync(path.join(out, "seen.json"), JSON.stringify(Object.fromEntries(seen), null, 2));
  type Palette = { groups: Array<{ label: string; items: Array<string> }>; empty: string | null; status: string | null; marks: Array<string> };
  type Find = { open: boolean; value: string | null; count: string | null; all: number | null; activeText: string | null; activeRow: string | null; inView: boolean; path: string };
  const messages = (state: Palette | undefined) => state?.groups.find((group) => group.label === "Messages")?.items ?? [];
  const pal = seen.get("palette") as Palette | undefined;
  check("⌘K lists a Messages group with both Bots", messages(pal).some((item) => item.includes("Chief of Staff")) && messages(pal).some((item) => item.includes("Inbox Triage")), pal);
  check("…each with its snippet (the query marked) and time", messages(pal).every((item) => item.toLowerCase().includes(WORD)) && (pal?.marks ?? []).every((mark) => mark.toLowerCase() === WORD) && (pal?.marks.length ?? 0) >= 2, pal);
  check("…after the Bots and commands it also matches", (pal?.groups.at(-1)?.label ?? "") === "Messages", pal?.groups.map((group) => group.label));
  const quoted = seen.get("palette-quoted") as Palette | undefined;
  check('a quoted query lists messages only', (quoted?.groups.length ?? 0) === 1 && quoted?.groups[0]?.label === "Messages", quoted?.groups.map((group) => group.label));
  const settingsQuery = seen.get("palette-settings") as Palette | undefined;
  check("an ordinary query still finds commands", (settingsQuery?.groups.length ?? 0) > 0 && !settingsQuery?.groups.some((group) => group.label === "Messages"), settingsQuery?.groups.map((group) => group.label));
  const opened = seen.get("result-opened") as Find | undefined;
  check("opening chief's result opens its chat with find on the query", opened?.path === "/bots/chief" && opened.open && opened.value === WORD, opened);
  check("…loaded back to the old message, which is marked and in view", (opened?.activeText ?? "").toLowerCase() === WORD && (opened?.activeRow ?? "").includes("budget review") && opened?.inView === true, opened);
  type Highlight = { text: string | null; index: number; groups: Array<string>; footer: string | null };
  const early = seen.get("highlight-early") as Highlight | undefined;
  const late = seen.get("highlight-late") as Highlight | undefined;
  check("WP11: ↓ highlights a row before the message results arrive", (early?.text ?? null) !== null && early!.index >= 0 && !early!.groups.includes("Messages"), early);
  check("…and it is still the highlighted row once they are in, below every other group", late?.text === early?.text && late?.index === early?.index && late?.groups.at(-1) === "Messages", { early, late });
  check("…while they load, \"Searching messages…\" is in the footer (the list keeps its height)", early?.footer === "Searching messages…", early);
  const twoLetters = seen.get("palette-two-letters") as Palette | undefined;
  check("a quoted query with no word of 3+ letters searches no messages and says so", (twoLetters?.groups.length ?? -1) === 0 && /3 or more letters/.test(twoLetters?.empty ?? ""), twoLetters);
  const linkedPalette = seen.get("palette-linked") as Palette | undefined;
  check("a word only in a link's text is found (T3 reads the link as its text)", messages(linkedPalette).some((item) => item.includes("Inbox Triage") && item.toLowerCase().includes(`${LINKED} plan`)), linkedPalette);
  const linked = seen.get("linked-opened") as Find | undefined;
  check("…and opening it lands on that message by its id, marked and in view (the snippet alone can't find it)", linked?.path === "/bots/inbox" && (linked.activeText ?? "").toLowerCase() === LINKED && (linked.activeRow ?? "").includes(`${LINKED} plan`) && linked.inView === true && !/further back|isn't in this chat/.test(linked.count ?? ""), linked);
  const note = seen.get("find-note") as Find | undefined;
  check("⌘F opens the find bar and counts the newest match first", note?.open === true && /^1 of \d+/.test(note.count ?? "") && (note?.all ?? 0) > 0, note);
  const older = seen.get("find-note-older") as Find | undefined;
  check("…↑ goes to an older match", /^2 of \d+/.test(older?.count ?? "") && older?.inView === true, older);
  const newer = seen.get("find-note-newer") as Find | undefined;
  check("…↓ back to the newer one", /^1 of \d+/.test(newer?.count ?? ""), newer);
  const paged = seen.get("find-paged") as Find | undefined;
  check("…a phrase only in older history is found by paging back", /^1 of [12]$/.test(paged?.count ?? "") && (paged?.activeRow ?? "").includes("budget review") && paged?.inView === true, paged);
  const closed = seen.get("find-closed") as Find | undefined;
  check("…Esc closes it and clears the marks", closed?.open === false && (closed?.all ?? 0) === 0 && closed?.activeText === null, closed);
  const page = seen.get("search-page") as { path: string; results: Array<string> } | undefined;
  check("the phone home's search field opens /bots/search, which lists both Bots' messages", (page?.path ?? "").startsWith("/bots/search") && page!.results.length >= 2, page);
  const refining = seen.get("page-refining") as { value: string | null; rows: number; searching: boolean } | undefined;
  const refined = seen.get("page-refined") as { rows: number; searching: boolean } | undefined;
  check("the search page keeps its result rows through a refining keystroke, saying Searching messages… beside the heading", refining?.value === WORD && (refining?.rows ?? 0) >= 2 && refining?.searching === true, refining);
  check("…and lists the refined query's results once they are in", (refined?.rows ?? 0) >= 2 && refined?.searching === false, refined);
  const phone = seen.get("phone-result-opened") as Find | undefined;
  check("…and a result opens that Bot's chat on the message", phone?.path === "/bots/inbox" && (phone.activeText ?? "").toLowerCase() === WORD && phone.inView === true, phone);
  const settingsSeen = seen.get("settings") as { browserSection: boolean; switches: Array<string>; text: string } | undefined;
  check("Settings has no In this browser switches any more", settingsSeen?.browserSection === false && settingsSeen.switches.length === 0 && !/In this browser/.test(settingsSeen.text), settingsSeen && { ...settingsSeen, text: undefined });
  type PushRow = { text: string | null; on: string | null; setup: string | null; checked: string | null; disabled: boolean; link: string | null; linkText: string | null; visible: boolean };
  const before = seen.get("details-before") as PushRow | undefined;
  const after = seen.get("details-after") as PushRow | undefined;
  const stored = await control.notifications();
  check("push isn't set up on this private stack (no ntfy topic, no Web Push device)", stored.ok && stored.value.configured !== true && (stored.value.webPush?.subscriptions.length ?? 0) === 0, stored.ok ? { configured: stored.value.configured, devices: stored.value.webPush?.subscriptions.length } : stored.error);
  check("Bot settings › Notifications and usage shows the Notifications row in view", before?.visible === true, before);
  // Since 6a24ae52 the row offers no switch it can't honour: it says why this browser can't get pushes
  // (DevicePush BOT_PUSH_SET_UP) and Set up opens the Settings › Notifications row that can.
  check("…while push isn't set up it is OFF with no switch to flip", before?.on === "off" && before.setup === "none" && before.checked === null && before.disabled === false, before);
  check("…its line says why, and Set up links to Settings › Notifications", /can't get pushes|need a secure address|blocks notifications|Home Screen|pushes only through ntfy/.test(before?.text ?? "") && before?.linkText === "Set up" && /^\/settings(\?row=[\w-]+)?#notifications$/.test(before?.link ?? ""), before);
  check("…and never claims a push it can't send (no \"Pushes to\", no \"Muted\")", !/Pushes to|Muted for this Bot/.test(before?.text ?? ""), before);
  const landed = seen.get("details-after") as { path: string; hash: string; search: string; settings: boolean } | undefined;
  check("Set up opens Settings › Notifications (where push is set up)", landed?.path === "/settings" && landed.hash === "#notifications" && landed.settings === true, landed);
  check("…nor in the launcher: the stored mute state is unchanged (mutedBots before the browser run vs after)", mutedAtStart !== null && stored.ok && JSON.stringify([...stored.value.config.mutedBots].sort()) === JSON.stringify([...mutedAtStart].sort()), { mutedAtStart, mutedBots: stored.ok ? stored.value.config.mutedBots : stored.error });
  const made = (seen.get("notes") as Array<unknown> | undefined) ?? null;
  check("the page made no Notification, with old switches on and a reply and a request while hidden", Array.isArray(made) && made.length === 0, made);
  say(`screenshots in ${out}`);
} catch (error) {
  exitCode = 1;
  check("the run", false, String((error as Error)?.stack ?? error));
} finally {
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  if (!values.keep) removeState(scratch);
}
const failed = checks.filter((entry) => !entry.ok).length;
say(JSON.stringify({ checks: checks.length, failed }));
process.exit(failed > 0 || exitCode !== 0 ? 1 : 0);

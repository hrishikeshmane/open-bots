#!/usr/bin/env node
// Chat polish (research 18 item 10), end to end on a PRIVATE throwaway server (this checkout's
// launcher, a scratch state dir, its own ports; the shared :4773 is never touched) with the fake
// agent (no model call), in headless Chrome against the web app the launcher serves from this
// checkout's build (`node scripts/ws.mjs build @open-bots/bot-web` first) on --web-port.
//   - a long older reply folds with Show more, the newest stays open, ⌘F opens a folded one;
//   - each message's tray (Grok's): React (kept in this browser, after a reload too), Reply and "⋯",
//     whose menu has its time, Copy, Copy link, and on your messages Send again and Edit (your last only);
//   - a quote-reply: the quote waits above the composer, goes to the model as Markdown quote lines,
//     shows as a card in the bubble, and the card jumps to the quoted reply and rings it;
//   - your bubbles are T3's neutral gray by default (calm-ui §1.4); Settings › Appearance › Colored
//     bubbles on gives them the Bot's color;
//   - Send again: a double click sends once; while the Bot works it queues (never steers); Edit never
//     writes over what you're typing;
//   - on a phone a long press opens the sheet (time, reactions at 44 px and more, quote, copy what it
//     reads, copy link, select text);
//   - Copy link on a reply: the link, opened in a fresh page, opens the chat at the reply, rung and
//     marked `data-linked`, and the `#message=` hash is gone; a link to a message that isn't there
//     says so quietly;
//   - a send that fails shows Retry and Delete; Delete takes it out of the chat.
//   - the composer's own lines (typing four) keep the newest row above it while you are at the
//     bottom, and move nothing while you have scrolled up.
// Screenshots at 1440x900 (dark and light) and 390x844 (dark); `--shots DIR` also writes the wave
// shots of a linked message (1440 and 390, dark and light) and of a failed send (1440 dark).
//
//   node scripts/qa/chat-polish-e2e.ts --web-port 5301 [--t3-port 4901 --control-port 4902] --out /tmp/chat-polish-shots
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
import { stripBudgetLine } from "../../packages/bot-kit/src/limits/budgetLine.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5301" },
    "t3-port": { type: "string", default: "4901" },
    "control-port": { type: "string", default: "4902" },
    out: { type: "string", default: path.join(os.tmpdir(), "chat-polish-shots") },
    keep: { type: "boolean", default: false },
    shots: { type: "string" },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "chat-polish-e2e-state-"));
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
const BOT_COLOR = "#e5534b";

let exitCode = 0;
try {
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
  const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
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

  const slug = "chief";
  const workspaceRoot = path.join(listing.value.root, slug);
  await control.createBotFolder(slug);
  const spec = { specVersion: 1, id: slug, version: "1.0.0", name: "Chief of Staff", description: "Keeps the week in order.", avatar: { shape: "squircle", color: BOT_COLOR }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa chat polish" } };
  const botJson = `${JSON.stringify(spec, null, 2)}\n`;
  const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: spec.name }));
  await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
  const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: spec.name, model: FAKE, runtimeMode: "approval-required" }));
  await withT3Script(t3(), (client) => client.pinThread(threadId));
  const state = { ...(botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
  const saved = await control.putBotState(slug, state as never, { create: true });
  if (!saved.ok) throw new Error(`BotState: ${saved.error}`);

  const userTexts = async () => (await withT3Script(t3(), (client) => client.thread(threadId))).messages.filter((message) => message.role === "user").map((message) => stripBudgetLine(message.text)); // the budget line a Bot's chat appends is checked in routine-calendar-e2e
  async function idle(match: (text: string) => boolean, label: string) {
    const started = Date.now();
    for (;;) {
      const view = await withT3Script(t3(), (client) => client.thread(threadId));
      const last = view.messages.findLast((message) => message.role === "user")?.text ?? null;
      if (!view.running && last !== null && match(last)) return last;
      if (Date.now() - started > 120_000) throw new Error(`not idle after 2 min waiting for ${label} (newest user message ${JSON.stringify(last)})`);
      await sleep(400);
    }
  }
  for (const text of ["/script long-reply", "/script markdown"]) {
    await withT3Script(t3(), (client) => client.send(threadId, text));
    await idle((last) => last === text, text);
  }

  const out = path.resolve(values.out!);
  fs.mkdirSync(out, { recursive: true });
  const pairLink = () => {
    const found = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
    if (!found) throw new Error("no pairing link");
    return found;
  };
  const web = `http://127.0.0.1:${values["web-port"]}`;
  const json = (label: string, body: string) => ({ eval: `Promise.resolve((async () => { ${body} })()).then((value) => JSON.stringify({ label: ${JSON.stringify(label)}, value }))` });
  const waitFor = (expression: string, ms = 20_000) => ({
    eval: `new Promise((resolve) => { const started = Date.now(); const tick = () => { if (${expression}) resolve('noop'); else if (Date.now() - started > ${ms}) resolve('noop'); else setTimeout(tick, 150); }; tick(); })`,
  });
  const theme = (dark: boolean) => [{ dark }, { eval: `document.documentElement.classList.toggle('dark', ${dark}), 'noop'` }];
  const rowOf = (kind: string, n: string) => `[...document.querySelectorAll('[data-row-key^="${kind}:"]')].at(${n})`;
  // A message's tray mounts once the pointer comes to it (MessageRows useTrayIntent): arm it as a hover would.
  const arm = (row: string, inner = "[data-testid=message-toolbar]") => `const row = (${row}); row?.querySelector('[data-message-target]')?.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })); for (let i = 0; i < 40 && !row?.querySelector(${JSON.stringify(inner)}); i += 1) await new Promise((resolve) => setTimeout(resolve, 50));`;
  const clickIn = (row: string, inner: string) => ({ eval: `(async () => { ${arm(row, inner)} row?.querySelector(${JSON.stringify(inner)})?.click(); return 'noop'; })()` });
  // Shows a row's toolbar as a hover would (focus inside it: group-focus-within), for the screenshot.
  const longPress = (row: string) => ({
    eval: `(() => { const target = (${row})?.querySelector('[data-message-target]'); const box = target.getBoundingClientRect(); const init = { bubbles: true, pointerType: 'touch', isPrimary: true, button: 0, clientX: box.left + 20, clientY: box.top + 10 }; target.dispatchEvent(new PointerEvent('pointerdown', init)); return new Promise((resolve) => setTimeout(() => { target.dispatchEvent(new PointerEvent('pointerup', init)); target.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: init.clientX, clientY: init.clientY })); resolve('noop'); }, 700)); })()`,
  });
  const showToolbar = (row: string) => ({ eval: `(async () => { ${arm(row)} row?.querySelector('[data-testid=message-react]')?.focus({ preventScroll: true }); return 'noop'; })()` });
  // The tray's "⋯" opens its menu (a portal); an item in it is picked as a click would.
  const openMenu = (row: string) => `(async () => { ${arm(row, "[data-testid=message-more]")} row?.querySelector('[data-testid=message-more]')?.click(); for (let i = 0; i < 40 && !document.querySelector('[data-testid=message-menu][data-open]'); i += 1) await new Promise((resolve) => setTimeout(resolve, 50)); return document.querySelector('[data-testid=message-menu][data-open]'); })()`;
  const pickInMenu = (row: string, item: string, times = 1) => ({ eval: `(async () => { const menu = await ${openMenu(row)}; const pick = menu?.querySelector(${JSON.stringify(item)}); for (let i = 0; i < ${times}; i += 1) pick?.click(); await new Promise((resolve) => setTimeout(resolve, 250)); return 'noop'; })()` });
  // A send of FAIL_TEXT fails as a dropped connection would: the request never leaves, and the page
  // gets the failure T3's client would report (a Die exit for that request).
  const FAIL_TEXT = "Send the offsite plan to Ana";
  const recorder = `
    window.__copied = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => { window.__copied.push(text); } } });
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) {
      if (typeof data === 'string' && data.includes(${JSON.stringify(FAIL_TEXT)})) {
        try {
          const messages = [].concat(JSON.parse(data));
          const request = messages.find((message) => message && message._tag === 'Request');
          if (request) {
            window.__failedSends = (window.__failedSends ?? 0) + 1;
            setTimeout(() => this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ _tag: 'Exit', requestId: request.id, exit: { _tag: 'Failure', cause: [{ _tag: 'Die', defect: 'Not sent: the connection dropped' }] } }) })), 50);
            return;
          }
        } catch {}
      }
      return send.call(this, data);
    };`;
  const shots = values.shots ? path.resolve(values.shots) : null;
  if (shots) fs.mkdirSync(shots, { recursive: true });
  const shot = (name: string) => (shots ? [{ screenshot: path.join(shots, name) }] : []);
  // Opens the link Copy link copied (kept in localStorage across the load) in a fresh page: from
  // another page, so it is a full load and not a hash change.
  const openCopiedLink = (dark: boolean) => [
    { dark },
    { goto: `${web}/settings` },
    waitFor("document.querySelector('[data-testid=accent-select]')"),
    { eval: "location.assign(localStorage.getItem('e2e-message-link')), 'noop'" },
    waitFor("document.querySelector('[data-linked]')", 15_000),
    // The row is marked the moment it renders; while the chat settles (rows above it measuring, the
    // feed keeping to the bottom) the app puts it back in view in its first second (lib/cards.ts
    // scrollToLinkedMessage, at 300 and 900 ms). Waited for by name, up to 2 s: a link the app
    // missed never comes into view, and the read below says so.
    waitFor(`(() => { const r = document.querySelector('[data-linked]'); const f = document.querySelector('[data-testid=chat-feed]'); if (!r || !f) return false; const b = r.getBoundingClientRect(); const v = f.getBoundingClientRect(); return b.top < v.bottom && b.bottom > v.top; })()`, 2_000),
    ...theme(dark),
    { sleep: 250 },
  ];
  // Sets the composer's field as typing does (the native setter, an input event), lets the layout
  // settle, and says where the view is and where the newest row ends against the composer's top.
  const growBy = (text: string) => `
    const feed = document.querySelector('[data-testid=chat-feed]');
    const field = document.querySelector('[data-testid=composer-input]');
    const composer = document.querySelector('[data-testid=composer]');
    if (!feed || !field || !composer) return null;
    const before = { top: Math.round(feed.scrollTop), max: Math.round(feed.scrollHeight - feed.clientHeight) };
    field.focus({ preventScroll: true });
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, ${JSON.stringify(text)});
    field.dispatchEvent(new Event('input', { bubbles: true }));
    for (let i = 0; i < 3; i += 1) await new Promise((resolve) => requestAnimationFrame(resolve));
    await new Promise((resolve) => setTimeout(resolve, 400));
    const last = [...feed.querySelectorAll('[data-row-key]:not([data-row-empty])')].at(-1)?.getBoundingClientRect();
    return { before, after: { top: Math.round(feed.scrollTop), max: Math.round(feed.scrollHeight - feed.clientHeight) }, lastBottom: last ? Math.round(last.bottom) : null, composerTop: Math.round(composer.getBoundingClientRect().top) };
  `;
  const bubbleColor = json("bubble-color", "const bubble = [...document.querySelectorAll('[data-testid=user-message] [data-message-target]')].at(-1); return bubble ? getComputedStyle(bubble).backgroundColor : null;");

  const steps: Array<Record<string, unknown>> = [
    { initScript: recorder },
    { goto: pairLink() },
    { waitFor: "[data-testid=app-shell]" },
    { sleep: 1_000 },
    { viewport: [1440, 900] },
    { goto: `${web}/bots/${slug}` },
    waitFor("document.querySelectorAll('[data-testid=assistant-message]').length >= 2"),
    ...theme(true),
    { sleep: 1_200 },
    json("fold", `const replies = [...document.querySelectorAll('[data-testid=assistant-message]')]; return replies.map((reply) => ({ folded: !!reply.querySelector('[data-folded]'), more: reply.querySelector('[data-testid=assistant-message-more]')?.textContent ?? null, height: reply.getBoundingClientRect().height }));`),
    { eval: `${rowOf("assistant", "0")}?.scrollIntoView({ block: 'center' }), 'noop'` },
    { sleep: 400 },
    { screenshot: path.join(out, "01-folded-reply-1440-dark.png") },
    // ⌘F (from the composer) for a word only near the folded reply's end opens it.
    { eval: "document.querySelector('[data-testid=composer-input]')?.focus({ preventScroll: true }), 'noop'" },
    { eval: "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', code: 'KeyF', metaKey: /mac/i.test(navigator.platform), ctrlKey: !/mac/i.test(navigator.platform), bubbles: true })), 'noop'" },
    { waitFor: "[data-testid=chat-find-input]" },
    { type: ["[data-testid=chat-find-input]", "Appendix lists"] },
    { sleep: 900 },
    json("find-opened", `return !${rowOf("assistant", "0")}?.querySelector('[data-folded]');`),
    { press: "Escape" },
    { sleep: 300 },
    json("find-closed-focus", "return document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName ?? null;"),
    // The newest reply: its toolbar, a reaction, a quote.
    { eval: `${rowOf("assistant", "-1")}?.scrollIntoView({ block: 'center' }), 'noop'` },
    showToolbar(rowOf("assistant", "-1")),
    { sleep: 300 },
    json("toolbar", `const bar = ${rowOf("assistant", "-1")}?.querySelector('[data-testid=message-toolbar]'); return bar ? { visible: getComputedStyle(bar).opacity, time: bar.querySelector('[data-testid=message-time]')?.textContent ?? null, labels: [...bar.querySelectorAll('button')].map((button) => button.getAttribute('aria-label')) } : null;`),
    { screenshot: path.join(out, "02-toolbar-1440-dark.png") },
    { eval: `(async () => { const menu = await ${openMenu(rowOf("assistant", "-1"))}; return JSON.stringify({ label: "toolbar-menu", value: menu ? { time: menu.querySelector('[data-testid=message-time]')?.textContent ?? null, items: [...menu.querySelectorAll('[role=menuitem]')].map((item) => item.textContent.trim()) } : null }); })()` },
    { screenshot: path.join(out, "02-toolbar-menu-1440-dark.png") },
    { press: "Escape" },
    { sleep: 300 },
    clickIn(rowOf("assistant", "-1"), "[data-testid=message-react]"),
    { sleep: 200 },
    { screenshot: path.join(out, "03-react-picker-1440-dark.png") },
    { eval: `(() => { [...(${rowOf("assistant", "-1")}?.querySelectorAll('[data-testid=reaction-pick]') ?? [])].find((button) => button.textContent === '🎉')?.click(); return 'noop'; })()` },
    waitFor(`${rowOf("assistant", "-1")}?.querySelector('[data-testid=reaction-pill]')`),
    { sleep: 500 },
    pickInMenu(rowOf("assistant", "-1"), "[data-testid=message-copy]"),
    { sleep: 300 },
    json("copied", "return window.__copied;"),
    clickIn(rowOf("assistant", "-1"), "[data-testid=message-quote]"),
    waitFor("document.querySelector('[data-testid=composer-quote]')"),
    json("composer-quote", "return document.querySelector('[data-testid=composer-quote]')?.textContent ?? null;"),
    { type: ["[data-testid=composer-input]", "Book Lisbon then."] },
    { sleep: 300 },
    { screenshot: path.join(out, "04-quote-in-composer-1440-dark.png") },
    { click: "[data-testid=composer-send]" },
    waitFor("[...document.querySelectorAll('[data-testid=user-message] [data-testid=bubble-quote]')].length >= 1", 20_000),
    waitFor("document.querySelectorAll('[data-testid=assistant-message]').length >= 3", 30_000),
    { sleep: 1_000 },
    json("after-quote", "return { composerQuote: !!document.querySelector('[data-testid=composer-quote]'), bubbleQuote: document.querySelector('[data-testid=user-message] [data-testid=bubble-quote]')?.textContent ?? null };"),
    bubbleColor,
    { eval: `${rowOf("user", "-1")}?.scrollIntoView({ block: 'center' }), 'noop'` },
    { sleep: 400 },
    { screenshot: path.join(out, "05-quote-in-bubble-1440-dark.png") },
    // The quote card jumps to the quoted reply and rings it.
    { eval: "(() => { [...document.querySelectorAll('[data-testid=bubble-quote]')].at(-1)?.click(); return 'noop'; })()" },
    waitFor("document.querySelector('[data-attention]')", 4_000),
    json("jumped", `return { ring: document.querySelector('[data-attention]')?.closest('[data-row-key]')?.getAttribute('data-row-key') ?? null, quotedKey: ${rowOf("assistant", "1")}?.getAttribute('data-row-key') ?? null };`),
    { sleep: 600 },
    { screenshot: path.join(out, "06-quote-jump-1440-dark.png") },
    // Send again (a double click sends it once), then again while the Bot works (it queues), then Edit.
    pickInMenu(rowOf("user", "-1"), "[data-testid=message-send-again]", 2),
    waitFor("document.querySelectorAll('[data-testid=assistant-message]').length >= 4", 30_000),
    { sleep: 1_000 },
    { type: ["[data-testid=composer-input]", "/slow keep working"] },
    { click: "[data-testid=composer-send]" },
    waitFor("document.querySelector('[data-testid=composer-stop]')", 15_000),
    { sleep: 800 },
    pickInMenu(rowOf("user", "-2"), "[data-testid=message-send-again]"),
    waitFor("document.body.innerText.includes('Queued for after this reply')", 5_000),
    json("queued", "return { toast: document.body.innerText.includes('Queued for after this reply'), running: !!document.querySelector('[data-testid=composer-stop]') };"),
    waitFor("!document.querySelector('[data-testid=composer-stop]') && document.querySelectorAll('[data-testid=assistant-message]').length >= 6", 60_000),
    { sleep: 1_200 },
    // Edit never writes over what you're typing.
    { type: ["[data-testid=composer-input]", "a draft in progress"] },
    pickInMenu(rowOf("user", "-1"), "[data-testid=message-edit]"),
    { sleep: 400 },
    json("edit-guard", "return { field: document.querySelector('[data-testid=composer-input]')?.value ?? null, toast: document.body.innerText.includes(\"Send or clear what you're writing first\") };"),
    { eval: "(() => { const field = document.querySelector('[data-testid=composer-input]'); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(field, ''); field.dispatchEvent(new Event('input', { bubbles: true })); return 'noop'; })()" },
    { sleep: 300 },
    {
      eval: `(async () => { const has = []; for (const each of document.querySelectorAll('[data-row-key^="user:"]')) { const menu = await ${openMenu("each")}; has.push(!!menu?.querySelector('[data-testid=message-edit]')); menu?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); for (let i = 0; i < 40 && document.querySelector('[data-testid=message-menu]'); i += 1) await new Promise((resolve) => setTimeout(resolve, 50)); } return JSON.stringify({ label: "edit-buttons", value: has }); })()`,
    },
    pickInMenu(rowOf("user", "-1"), "[data-testid=message-edit]"),
    { sleep: 400 },
    json("edit", "return { field: document.querySelector('[data-testid=composer-input]')?.value ?? null, quote: document.querySelector('[data-testid=composer-quote]')?.textContent ?? null };"),
    { eval: "(() => { document.querySelector('[data-testid=composer-quote-remove]')?.click(); const field = document.querySelector('[data-testid=composer-input]'); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(field, ''); field.dispatchEvent(new Event('input', { bubbles: true })); return 'noop'; })()" },
    // A reload: the reaction is still there (this browser keeps it).
    { goto: `${web}/bots/${slug}` },
    waitFor("document.querySelectorAll('[data-testid=assistant-message]').length >= 4"),
    ...theme(true),
    { sleep: 800 },
    json("reaction-after-reload", "return [...document.querySelectorAll('[data-testid=reaction-pill]')].map((pill) => pill.textContent);"),
    // The composer's own lines: at the newest row, four typed lines keep the newest row
    // above the composer; scrolled up, typing moves nothing.
    { eval: "(() => { const feed = document.querySelector('[data-testid=chat-feed]'); feed.scrollTop = feed.scrollHeight; return 'noop'; })()" },
    { sleep: 800 },
    json("grow-at-bottom", growBy("one\ntwo\nthree\nfour")),
    json("grow-cleared", growBy("")),
    { eval: "(() => { const feed = document.querySelector('[data-testid=chat-feed]'); feed.scrollTop = feed.scrollHeight - feed.clientHeight - 300; return 'noop'; })()" },
    { sleep: 800 },
    json("grow-scrolled-up", growBy("one\ntwo\nthree\nfour")),
    json("grow-cleared-up", growBy("")),
    { eval: "(() => { const feed = document.querySelector('[data-testid=chat-feed]'); feed.scrollTop = feed.scrollHeight; return 'noop'; })()" },
    { sleep: 400 },
    // Copy link on a reply (the older, folded one: the link has to scroll there).
    { eval: `${rowOf("assistant", "0")}?.scrollIntoView({ block: 'center' }), 'noop'` },
    showToolbar(rowOf("assistant", "0")),
    pickInMenu(rowOf("assistant", "0"), "[data-testid=message-copy-link]"),
    { sleep: 300 },
    json("copy-link", `const link = window.__copied.at(-1) ?? null; if (link) localStorage.setItem('e2e-message-link', link); return { link, id: ${rowOf("assistant", "0")}?.getAttribute('data-message-id') ?? null, toast: document.body.innerText.includes('Link copied') };`),
    ...openCopiedLink(true),
    // From the read above on, where the linked reply sits every 50 ms for 2.5 s (the chat settling,
    // the feed's window measuring rows): H10 saw it marked but out of view once in six runs.
    json("linked", `window.__linkSamples = []; const startedAt = performance.now(); const sampler = setInterval(() => { const r = document.querySelector('[data-linked]'); const f = document.querySelector('[data-testid=chat-feed]'); if (!r || !f) return void window.__linkSamples.push([Math.round(performance.now() - startedAt), 0, null]); const b = r.getBoundingClientRect(); const v = f.getBoundingClientRect(); window.__linkSamples.push([Math.round(performance.now() - startedAt), b.top < v.bottom && b.bottom > v.top ? 1 : 0, Math.round(f.scrollTop)]); if (performance.now() - startedAt > 2500) clearInterval(sampler); }, 50); const row = document.querySelector('[data-linked]'); const feed = document.querySelector('[data-testid=chat-feed]'); const box = row?.getBoundingClientRect(); const view = feed?.getBoundingClientRect(); return { id: row?.getAttribute('data-message-id') ?? null, first: ${rowOf("assistant", "0")}?.getAttribute('data-message-id') ?? null, ring: !!row?.querySelector('[data-attention]'), inView: !!box && !!view && box.top < view.bottom && box.bottom > view.top, hash: location.hash, path: location.pathname };`),
    { sleep: 2_700 },
    json("linked-stays", "return window.__linkSamples ?? [];"),
    ...shot("d-message-link-1440-dark.png"),
    { sleep: 1_200 },
    json("linked-later", `const row = document.querySelector('[data-linked]'); const feed = document.querySelector('[data-testid=chat-feed]'); const box = row?.getBoundingClientRect(); const view = feed?.getBoundingClientRect(); return { inView: !!box && !!view && box.top >= view.top && box.top < view.bottom - 48, hash: location.hash };`),
    ...(shots ? [...openCopiedLink(false), ...shot("d-message-link-1440-light.png")] : []),
    // A link to a message that isn't in this chat (opened in place: a hash change).
    { goto: `${web}/bots/${slug}#message=not-a-message` },
    waitFor("document.querySelector('[data-testid=message-link-missing]')", 10_000),
    json("link-missing", "return { text: document.querySelector('[data-testid=message-link-missing]')?.textContent ?? null, hash: location.hash };"),
    { goto: `${web}/bots/${slug}` },
    waitFor("document.querySelectorAll('[data-testid=assistant-message]').length >= 4"),
    // Light theme.
    ...theme(false),
    { sleep: 400 },
    { eval: `${rowOf("user", "-2")}?.scrollIntoView({ block: 'center' }), 'noop'` },
    showToolbar(rowOf("user", "-2")),
    { sleep: 300 },
    { screenshot: path.join(out, "07-chat-1440-light.png") },
    // Your messages: Gray (Settings › Appearance; Bot color is Grok's default).
    { goto: `${web}/settings` },
    waitFor("document.querySelector('[data-testid=accent-select]')"),
    ...theme(false),
    { eval: "document.getElementById('appearance')?.scrollIntoView({ block: 'start' }), 'noop'" },
    { sleep: 400 },
    { screenshot: path.join(out, "08-settings-appearance-1440-light.png") },
    // "Your messages": a segmented Bot color | Gray (Settings as one dialog, shell-s5), stored as accent "neutral".
    { click: "[data-testid=accent-select] [data-value=neutral]" },
    { sleep: 300 },
    json("pref", "return JSON.parse(localStorage.getItem('openbots.prefs.v1') ?? '{}').accent ?? null;"),
    { goto: `${web}/bots/${slug}` },
    waitFor("document.querySelectorAll('[data-testid=assistant-message]').length >= 4"),
    ...theme(false),
    { sleep: 800 },
    { ...bubbleColor, eval: bubbleColor.eval.replace('"bubble-color"', '"bubble-neutral"') },
    { eval: `${rowOf("user", "-1")}?.scrollIntoView({ block: 'center' }), 'noop'` },
    { sleep: 300 },
    { screenshot: path.join(out, "09-neutral-accent-1440-light.png") },
    // The phone: a long press opens the sheet.
    { viewport: [390, 844] },
    ...theme(true),
    { goto: `${web}/bots/${slug}` },
    waitFor("document.querySelectorAll('[data-testid=assistant-message]').length >= 4"),
    ...theme(true),
    { sleep: 1_000 },
    json("phone-toolbar", "return document.querySelectorAll('[data-testid=message-toolbar]').length;"),
    { eval: `${rowOf("assistant", "-1")}?.scrollIntoView({ block: 'center' }), 'noop'` },
    { sleep: 300 },
    longPress(rowOf("assistant", "-1")),
    waitFor("document.querySelector('[data-testid=message-sheet]')", 4_000),
    { sleep: 600 },
    json("sheet", "const sheet = document.querySelector('[data-testid=message-sheet]'); return sheet ? { time: sheet.querySelector('[data-testid=message-sheet-time]')?.textContent ?? null, picks: [...sheet.querySelectorAll('[data-testid=reaction-pick]')].map((button) => Math.round(button.getBoundingClientRect().height)), rows: [...sheet.querySelectorAll('button[data-testid^=sheet-message]')].map((row) => [row.textContent, Math.round(row.getBoundingClientRect().height)]), text: sheet.innerText } : null;"),
    { screenshot: path.join(out, "10-phone-sheet-390-dark.png") },
    { click: "[data-testid=sheet-message-quote]" },
    waitFor("document.querySelector('[data-testid=composer-quote]')"),
    { sleep: 600 },
    json("phone-quote", "const remove = document.querySelector('[data-testid=composer-quote-remove]'); return { quote: !!document.querySelector('[data-testid=composer-quote]'), removeHeight: remove ? Math.round(remove.getBoundingClientRect().height) : null };"),
    { screenshot: path.join(out, "11-phone-quote-390-dark.png") },
    // The sheet's Copy copies what the reply reads (no Markdown marks); Select text lifts the press.
    { sleep: 900 },
    longPress(rowOf("assistant", "-1")),
    waitFor("document.querySelector('[data-testid=sheet-message-copy]')", 4_000),
    { sleep: 500 },
    { click: "[data-testid=sheet-message-copy]" },
    { sleep: 900 },
    longPress(rowOf("assistant", "-1")),
    waitFor("document.querySelector('[data-testid=sheet-message-select]')", 4_000),
    { sleep: 500 },
    { click: "[data-testid=sheet-message-select]" },
    { sleep: 900 },
    json("phone-copy-select", `return { copied: window.__copied.at(-1) ?? null, held: !!${rowOf("assistant", "-1")}?.querySelector('[data-hold]'), otherHeld: !!${rowOf("assistant", "-2")}?.querySelector('[data-hold]'), selected: String(window.getSelection() ?? '').length };`),
    { screenshot: path.join(out, "12-phone-select-text-390-dark.png") },
    // The phone opens a message link the same way.
    ...openCopiedLink(true),
    ...shot("d-message-link-390-dark.png"),
    { sleep: 1_000 },
    json("phone-linked", "const row = document.querySelector('[data-linked]'); const view = document.querySelector('[data-testid=chat-feed]')?.getBoundingClientRect(); const box = row?.getBoundingClientRect(); return { id: row?.getAttribute('data-message-id') ?? null, hash: location.hash, topInView: !!box && !!view && box.top >= view.top && box.top < view.bottom - 48 };"),
    ...(shots ? [...openCopiedLink(false), ...shot("d-message-link-390-light.png")] : []),
    // A send that fails: Retry and Delete; Delete takes it out of the chat.
    { viewport: [1440, 900] },
    { dark: true },
    { goto: `${web}/bots/${slug}` },
    waitFor("document.querySelectorAll('[data-testid=assistant-message]').length >= 4"),
    ...theme(true),
    { sleep: 600 },
    // Your bubbles in the Bot's color again (the default), and an empty composer (a draft was kept).
    { eval: "(() => { const prefs = JSON.parse(localStorage.getItem('openbots.prefs.v1') ?? '{}'); localStorage.setItem('openbots.prefs.v1', JSON.stringify({ ...prefs, accent: 'bot' })); return 'noop'; })()" },
    { goto: `${web}/bots/${slug}` },
    waitFor("document.querySelectorAll('[data-testid=assistant-message]').length >= 4"),
    ...theme(true),
    { sleep: 600 },
    { eval: "(() => { const field = document.querySelector('[data-testid=composer-input]'); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(field, ''); field.dispatchEvent(new Event('input', { bubbles: true })); return 'noop'; })()" },
    { sleep: 200 },
    { type: ["[data-testid=composer-input]", FAIL_TEXT] },
    { click: "[data-testid=composer-send]" },
    waitFor("document.querySelector('[data-testid=user-message-delete]')", 15_000),
    { sleep: 400 },
    json("failed-send", "const bubble = document.querySelector('[data-testid=user-message][data-local=failed]'); return { sends: window.__failedSends ?? 0, text: bubble?.innerText ?? null, retry: bubble?.querySelector('[data-testid=user-message-retry]')?.textContent ?? null, remove: bubble?.querySelector('[data-testid=user-message-delete]')?.textContent ?? null };"),
    ...shot("d-failed-send-1440-dark.png"),
    { click: "[data-testid=user-message-delete]" },
    { sleep: 600 },
    json("deleted", `return { failed: document.querySelectorAll('[data-testid=user-message][data-local=failed]').length, left: [...document.querySelectorAll('[data-testid=user-message]')].some((bubble) => bubble.innerText.includes(${JSON.stringify(FAIL_TEXT)})) };`),
  ];
  const stepsFile = path.join(scratch, "steps.json");
  fs.writeFileSync(stepsFile, JSON.stringify(steps), { mode: 0o600 });
  const stdout = await new Promise<string>((resolve) => {
    const child = spawn(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--steps", stepsFile, "--timeout", "60000"], { stdio: ["ignore", "pipe", "inherit"] });
    let text = "";
    child.stdout.on("data", (chunk) => (text += chunk));
    child.on("close", () => resolve(text));
  });
  let report: { readonly evals?: ReadonlyArray<string>; readonly error?: string; readonly pageErrors?: ReadonlyArray<string> } = {};
  try {
    report = JSON.parse(stdout);
  } catch {
    report = { error: `unreadable browser report: ${stdout.slice(0, 400)}` };
  }
  check("the browser run finished", !report.error, report.error);
  check("no page errors", (report.pageErrors ?? []).length === 0, report.pageErrors);
  const seen = new Map(
    (report.evals ?? [])
      .filter((value) => value !== "noop")
      .map((value) => {
        const parsed = JSON.parse(value) as { label: string; value: unknown };
        return [parsed.label, parsed.value] as const;
      }),
  );
  fs.writeFileSync(path.join(out, "seen.json"), JSON.stringify(Object.fromEntries(seen), null, 2));

  const fold = (seen.get("fold") as Array<{ folded: boolean; more: string | null; height: number }> | undefined) ?? [];
  check("a long older reply folds with Show more; the newest stays open", fold.length >= 2 && fold[0]!.folded && fold[0]!.more === "Show more" && !fold.at(-1)!.folded && fold.at(-1)!.more === null, fold);
  check("find opens a folded reply to a match inside it", seen.get("find-opened") === true, seen.get("find-opened"));
  check("Esc on the find bar puts focus back where it was (the composer)", seen.get("find-closed-focus") === "composer-input", seen.get("find-closed-focus"));
  const toolbar = seen.get("toolbar") as { visible: string; time: string | null; labels: Array<string> } | null | undefined;
  check("a reply's tray is React, Reply and More actions (Grok's), no time on it", toolbar?.visible === "1" && toolbar.time === null && JSON.stringify(toolbar.labels) === JSON.stringify(["React", "Reply", "More actions"]), toolbar);
  const trayMenu = seen.get("toolbar-menu") as { time: string | null; items: Array<string> } | null | undefined;
  check("More actions on a reply: its time, then Copy and Copy link (and Read aloud where the browser speaks)", /\d{1,2}:\d{2}/u.test(trayMenu?.time ?? "") && JSON.stringify((trayMenu?.items ?? []).filter((label) => label !== "Read aloud")) === JSON.stringify(["Copy", "Copy link"]), trayMenu);
  const copied = (seen.get("copied") as Array<string> | undefined) ?? [];
  check("Copy copies the reply's text", copied.length === 1 && copied[0]!.startsWith("## Offsite options"), copied.map((text) => text.slice(0, 40)));
  check("Quote puts the reply above the composer", String(seen.get("composer-quote") ?? "").startsWith("Quoting Chief of StaffOffsite options I compared"), seen.get("composer-quote"));
  const texts = await userTexts();
  const quoted = texts.find((text) => text.endsWith("Book Lisbon then.")) ?? "";
  check("the model gets the quote (the reply as it reads, no Markdown marks) as quote lines above your text", /^> Offsite options I compared three venues.+…\n\nBook Lisbon then\.$/su.test(quoted), quoted.slice(0, 200));
  const after = seen.get("after-quote") as { composerQuote: boolean; bubbleQuote: string | null } | undefined;
  check("once sent, the quote leaves the composer and shows as a card in your bubble", after?.composerQuote === false && (after.bubbleQuote ?? "").startsWith("Offsite options I compared"), after);
  const jumped = seen.get("jumped") as { ring: string | null; quotedKey: string | null } | undefined;
  check("the quote card jumps to the quoted reply and rings it", jumped !== undefined && jumped.ring !== null && jumped.ring === jumped.quotedKey, jumped);
  check("Send again sends the message again: once for a double click, and once more queued while the Bot worked", texts.filter((text) => text === quoted).length === 3, texts.map((text) => text.slice(0, 30)));
  const queued = seen.get("queued") as { toast: boolean; running: boolean } | undefined;
  check("while the Bot works, Send again says it's queued for after the reply", queued?.toast === true && queued.running === true, queued);
  const slowAt = texts.indexOf("/slow keep working");
  check("…and it waits its turn (after the reply it would have steered into)", slowAt !== -1 && texts.at(-1) === quoted && texts.lastIndexOf(quoted) > slowAt, texts.map((text) => text.slice(0, 30)));
  const guard = seen.get("edit-guard") as { field: string | null; toast: boolean } | undefined;
  check("Edit never writes over what you're typing (it says so)", guard?.field === "a draft in progress" && guard.toast === true, guard);
  const editButtons = (seen.get("edit-buttons") as Array<boolean> | undefined) ?? [];
  check("Edit is on your last message only", editButtons.length >= 3 && editButtons.at(-1) === true && editButtons.slice(0, -1).every((has) => !has), editButtons);
  const edit = seen.get("edit") as { field: string | null; quote: string | null } | undefined;
  check("Edit puts your text in the field and the quote back above it", edit?.field === "Book Lisbon then." && (edit.quote ?? "").startsWith("QuotingOffsite options"), edit);
  type Grow = { before: { top: number; max: number }; after: { top: number; max: number }; lastBottom: number | null; composerTop: number } | null | undefined;
  const grown = seen.get("grow-at-bottom") as Grow;
  check("typing four lines at the newest row keeps it in view: the view follows the composer and the newest row ends above it", grown != null && grown.after.max - grown.before.max >= 40 && Math.abs(grown.after.top - grown.after.max) <= 2 && grown.lastBottom !== null && grown.lastBottom <= grown.composerTop + 1, grown);
  const cleared = seen.get("grow-cleared") as Grow;
  check("…and clearing them leaves it at the newest row", cleared != null && cleared.after.max < cleared.before.max && Math.abs(cleared.after.top - cleared.after.max) <= 2, cleared);
  const up = seen.get("grow-scrolled-up") as Grow;
  check("scrolled up, typing four lines moves nothing", up != null && up.after.max - up.before.max >= 40 && Math.abs(up.after.top - up.before.top) <= 1, up);
  check("a reaction stays in this browser after a reload", JSON.stringify(seen.get("reaction-after-reload")) === JSON.stringify(["🎉"]), seen.get("reaction-after-reload"));
  // rgb(…) or color(srgb r g b) (what a color-mix computes to), as 0–255.
  const rgb = (value: unknown) => {
    const text = String(value);
    const srgb = /color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)/u.exec(text);
    if (srgb) return srgb.slice(1).map((part) => Math.round(Number(part) * 255));
    // color(xyz-d65 x y z), what Chrome computes some color-mix() to: to linear sRGB, then gamma-encoded.
    const xyz = /color\(xyz(?:-d65)? ([\d.-]+) ([\d.-]+) ([\d.-]+)/u.exec(text);
    if (xyz) {
      const [x, y, z] = xyz.slice(1).map(Number) as [number, number, number];
      const linear = [3.2404542 * x - 1.5371385 * y - 0.4985314 * z, -0.969266 * x + 1.8760108 * y + 0.041556 * z, 0.0556434 * x - 0.2040259 * y + 1.0572252 * z];
      return linear.map((c) => Math.round(Math.min(1, Math.max(0, c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)) * 255));
    }
    return (/rgba?\((\d+), (\d+), (\d+)/u.exec(text) ?? []).slice(1).map(Number);
  };
  const [r = 0, g = 0, b = 0] = rgb(seen.get("bubble-color"));
  check("by default your bubble takes the Bot's color (Accent: Bot color; a red Bot: a red tint)", r > g + 8 && r > b + 8, seen.get("bubble-color"));
  check("Settings › Appearance › Your messages: Gray is saved as accent neutral", seen.get("pref") === "neutral", seen.get("pref"));
  const neutral = rgb(seen.get("bubble-neutral"));
  check("…and with it your bubble is the neutral gray", neutral.length === 3 && Math.max(...neutral) - Math.min(...neutral) <= 3, seen.get("bubble-neutral"));
  check("a phone shows no hover toolbar", seen.get("phone-toolbar") === 0, seen.get("phone-toolbar"));
  const sheet = seen.get("sheet") as { time: string | null; picks: Array<number>; rows: Array<[string, number]>; text: string } | null | undefined;
  check("a long press opens the sheet with the time, six reactions, Reply, Copy, Copy link and Select text", sheet !== null && sheet !== undefined && /\d{1,2}:\d{2}/u.test(sheet.time ?? "") && sheet.picks.length === 6 && JSON.stringify(sheet.rows.map((row) => row[0]).filter((label) => label !== "Read aloud")) === JSON.stringify(["Reply", "Copy", "Copy link", "Select text"]), sheet);
  check("phone tap targets are at least 44 px", sheet !== null && sheet !== undefined && sheet.picks.every((height) => height >= 44) && sheet.rows.every((row) => row[1] >= 44) && Number((seen.get("phone-quote") as { removeHeight: number } | undefined)?.removeHeight) >= 44, { sheet: sheet?.picks, rows: sheet?.rows, quote: seen.get("phone-quote") });
  check("the sheet's Quote puts the reply above the composer", (seen.get("phone-quote") as { quote: boolean } | undefined)?.quote === true, seen.get("phone-quote"));
  check("nothing in the sheet says T3", !/\bT3\b/u.test(sheet?.text ?? ""), sheet?.text);
  const copySelect = seen.get("phone-copy-select") as { copied: string | null; held: boolean; otherHeld: boolean; selected: number } | undefined;
  check("the sheet's Copy copies what the reply reads, not its Markdown", (copySelect?.copied ?? "").startsWith("Fake agent here") && !(copySelect?.copied ?? "").includes("**"), copySelect?.copied?.slice(0, 60));
  check("Select text lifts the press on that message only and selects its text", copySelect?.held === false && copySelect.otherHeld === true && copySelect.selected > 0, copySelect);
  const copyLink = seen.get("copy-link") as { link: string | null; id: string | null; toast: boolean } | undefined;
  check("Copy link copies this app's address of the reply, with a quiet toast", copyLink?.link === `${web}/bots/${slug}#message=${encodeURIComponent(copyLink?.id ?? "")}` && (copyLink?.id ?? "") !== "" && copyLink.toast === true, copyLink);
  const linked = seen.get("linked") as { id: string | null; first: string | null; ring: boolean; inView: boolean; hash: string; path: string } | undefined;
  const stays = (seen.get("linked-stays") as Array<[number, number, number | null]> | undefined) ?? [];
  check("…and it stays in view while the chat settles (2.5 s)", stays.length >= 20 && stays.every(([, inView]) => inView === 1), { samples: stays.length, out: stays.filter(([, inView]) => inView !== 1).slice(0, 8) });
  check("the link opens the chat at that reply, rung and marked data-linked", linked !== undefined && linked.id === copyLink?.id && linked.first === copyLink?.id && linked.ring === true && linked.inView === true && linked.path === `/bots/${slug}`, linked);
  const later = seen.get("linked-later") as { inView: boolean; hash: string } | undefined;
  check("…the #message= hash is gone (a reload doesn't jump again), and the reply (its top) stays in view", linked?.hash === "" && later?.hash === "" && later.inView === true, { linked: linked?.hash, later });
  const missing = seen.get("link-missing") as { text: string | null; hash: string } | undefined;
  check("a link to a message that isn't in the chat says so quietly (and drops the hash)", missing?.text === "That message isn't in this chat any more." && missing.hash === "", missing);
  const phoneLinked = seen.get("phone-linked") as { id: string | null; hash: string; topInView: boolean } | undefined;
  check("a phone opens the link at the reply too (a tall one from its top), and it stays there", phoneLinked?.id === copyLink?.id && phoneLinked?.hash === "" && phoneLinked.topInView === true, phoneLinked);
  const failedSend = seen.get("failed-send") as { sends: number; text: string | null; retry: string | null; remove: string | null } | undefined;
  check("a send that fails shows Retry and Delete", failedSend?.sends === 1 && failedSend.retry === "Retry" && failedSend.remove === "Delete" && (failedSend.text ?? "").includes(FAIL_TEXT), failedSend);
  const deleted = seen.get("deleted") as { failed: number; left: boolean } | undefined;
  check("Delete takes the failed message out of the chat", deleted?.failed === 0 && deleted.left === false, deleted);
  check("the failed message never reached the chat's history", !(await userTexts()).includes(FAIL_TEXT), (await userTexts()).slice(-3));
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

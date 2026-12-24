#!/usr/bin/env node
// Side chats (docs/hld/side-chats.md), end to end on a PRIVATE throwaway server (this checkout's
// launcher, a scratch state dir, its own ports; the shared :4773 is never touched) with the fake
// agent (no model call), in headless Chrome against the web app the launcher serves from this
// checkout's build (`node scripts/ws.mjs build @open-bots/bot-web` first) on --web-port.
//   - a routine that runs in a fresh chat each time: Run now makes a new chat of the Bot (its
//     folder, its model), the home chat shows a chip for it that opens it, the routine dialog has
//     the option on, and a push about it opens that chat (an allowed push path);
//   - the chat header (shell design §3): the home chat's pill opens the panel, whose Details ›
//     Chats lists the chats (two or more); a side chat's title opens the chats menu: Home chat first,
//     then the side chats newest first (never a routine's runs), New chat (starts one) and All
//     chats… (the panel's Details › Chats sub-page);
//   - "+" in the panel's Chats starts a side chat (recorded in BotState before it exists), Rename
//     names it, Archive puts it under Archived (its chat says so and takes no message), Unarchive
//     brings it back; the side chat's breadcrumb leads back to the home chat; presence names the chat;
//   - a new chat takes its title from its first message, typed in the composer (a short summary
//     of its first line on a word boundary, no model call), and keeps it through later messages; a
//     chat the owner renamed keeps the owner's name (before its first message and after);
//   - Delete (asked first) deletes it in the server, its log outside the folder, and its id in
//     BotState; the home chat can't be archived or deleted;
//   - two more runs: Chats shows the routine as one row ("3 runs · last …") that unfolds its runs,
//     (tapping it unfolds the runs, named by when they ran, with how they ended), and the home chat
//     one chip ("ran 3 times, each in its own chat · Open latest");
//   - phones: the panel's Chats in its sheet (no title menu on a phone any more), the phone header
//     (chat-phone-header); on touch a long press on a chat's row opens its ⋯ menu (the shared hold)
//     and opens no chat.
// Screenshots at 1440x900 and 390x844, dark (the titled chat and the long press in light too).
//
//   node scripts/qa/side-chats-e2e.ts --web-port 5196 [--t3-port 4835 --control-port 4836] --out /tmp/side-chats-shots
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
import { chatPathSegment } from "../../packages/bot-kit/src/bots/chats.ts";
import { composeWebPush, isPushPath } from "../../packages/bot-kit/src/notify/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { pastMidnight } from "./midnight.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5196" },
    "t3-port": { type: "string", default: "4835" },
    "control-port": { type: "string", default: "4836" },
    out: { type: "string", default: path.join(os.tmpdir(), "side-chats-shots") },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "side-chats-e2e-state-"));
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
const out = path.resolve(values.out!);
fs.mkdirSync(out, { recursive: true });

type Step = Record<string, unknown>;
/** Base UI's menus open on pointer events, not a bare click(). */
const press = (target: string): Step => ({
  eval: `(() => { const el = ${target}; if (!el) return 'noop'; const o = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', isPrimary: true }; for (const [C, t] of [[PointerEvent, 'pointerdown'], [MouseEvent, 'mousedown'], [PointerEvent, 'pointerup'], [MouseEvent, 'mouseup'], [MouseEvent, 'click']]) el.dispatchEvent(new C(t, o)); return 'noop'; })()`,
});
const until = (expression: string, ms = 20_000): Step => ({
  eval: `new Promise((resolve) => { const t0 = Date.now(); const tick = () => { if (${expression} || Date.now() - t0 > ${ms}) resolve('noop'); else setTimeout(tick, 200); }; tick(); })`,
});
const json = (label: string, body: string): Step => ({ eval: `JSON.stringify({ label: ${JSON.stringify(label)}, value: (() => { ${body} })() })` });
const rowOf = (title: string) => `[...document.querySelectorAll('[data-testid=chat-row]')].find((row) => row.querySelector('[data-testid=chat-open]')?.textContent.includes(${JSON.stringify(title)}))`;
const dark = [{ dark: true }, { eval: "document.documentElement.classList.toggle('dark', true), 'noop'" }];
const light = [{ dark: false }, { eval: "document.documentElement.classList.toggle('dark', false), 'noop'" }];
/** Types a message into the chat's composer and sends it (Enter), as the owner does. */
const compose = (text: string): Array<Step> => [{ waitFor: "[data-testid=composer-input]" }, { type: ["[data-testid=composer-input]", text] }, { press: "Enter" }];
const sentMessage = (text: string) => `[...document.querySelectorAll('[data-testid=user-message]')].some((node) => node.textContent.includes(${JSON.stringify(text)}))`;
/**
 * The phone chat header (chat-phone-header): Back, then the Bot's pill, which holds the name whole and
 * a side chat's title on its own line, and is the panel's toggle (shell-s2: a phone header has no
 * separate details-toggle; the pill opens the panel's sheet), inside the screen.
 */
const headerJson = (label: string): Step =>
  json(
    label,
    `const header = document.querySelector('[data-testid=chat-phone-header]'); const name = header?.querySelector('[data-testid=chat-header-name]'); const title = header?.querySelector('[data-testid=side-chat-title]'); const back = header?.querySelector('[data-testid=chat-back]'); const toggle = header?.querySelector('[data-testid=chat-pill-toggle]'); const box = (node) => node ? node.getBoundingClientRect() : null;
     const parts = [back, toggle];
     return { name: name?.textContent ?? null, nameWhole: name ? name.scrollWidth <= name.clientWidth + 1 : null, title: title?.textContent ?? null, titleShown: title?.hasAttribute('data-shown') ?? false, titleBelow: name && title && title.hasAttribute('data-shown') ? box(title).top >= box(name).bottom - 1 : null, back: Boolean(back) && box(back).width >= 44, toggle: Boolean(toggle) && box(toggle).width >= 44 && box(toggle).height >= 44 && toggle.getAttribute('aria-pressed') === 'false', label: toggle?.getAttribute('aria-label') ?? null, shield: Boolean(document.querySelector('[data-testid=chat-access]')), pill: Boolean(document.querySelector('[data-testid=bot-pill], [data-testid=chat-pill]')), inside: header ? parts.every((node) => node && box(node).left >= 0 && box(node).right <= window.innerWidth) : null };`,
  );
/** The desktop home chat's header (chat-header): the Bot's face and name in a pill that opens its panel, Share at the end. */
const desktopHeader = (label: string): Step =>
  json(
    label,
    `const header = document.querySelector('[data-testid=chat-header]'); const title = header?.querySelector('[data-testid=chat-title]'); return { header: Boolean(header), name: header?.querySelector('[data-testid=chat-header-name]')?.textContent ?? null, label: title?.getAttribute('aria-label') ?? null, nameInTitle: Boolean(title?.querySelector('[data-testid=chat-header-name]')), toggle: header?.querySelector('[aria-label="Toggle details"]')?.getAttribute('data-testid') ?? null, pressed: header?.querySelector('[data-testid=chat-pill-toggle]')?.getAttribute('aria-pressed') ?? null, pillLabel: header?.querySelector('[data-testid=chat-pill-toggle]')?.getAttribute('aria-label') ?? null, nameInPill: Boolean(header?.querySelector('[data-testid=chat-pill-toggle] [data-testid=chat-header-name]')), share: Boolean(header?.querySelector('[data-testid=chat-share]')), pill: Boolean(document.querySelector('[data-testid=bot-pill], [data-testid=chat-pill]')), shield: Boolean(header?.querySelector('[data-testid=chat-access]')), panel: Boolean(document.querySelector('[data-testid=details-pane]')) };`,
  );
/** The title menu as listed (desktop Menu or the phone's Drawer: the same test ids). */
const titleMenu = (label: string): Step =>
  json(
    label,
    "const menu = document.querySelector('[data-testid=title-menu]'); return menu ? { rows: [...menu.querySelectorAll('[data-testid=title-menu-chat]')].map((row) => ({ thread: row.getAttribute('data-thread'), home: row.hasAttribute('data-home'), current: row.hasAttribute('data-current'), text: row.textContent.trim() })), handoffs: Boolean(menu.querySelector('[data-testid=title-menu-handoffs]')), newChat: Boolean(menu.querySelector('[data-testid=title-menu-new]')), all: Boolean(menu.querySelector('[data-testid=title-menu-all]')) } : null;",
  );
/** The Chats list: the Bot panel's Details › Chats sub-page (the desktop pane or the phone's sheet), where All chats… opens it. */
const LIBRARY_CHATS = "[data-testid=details-pane] [data-testid=bot-panel-subpage][data-page=chats] [data-testid=details-chats]";
/** The panel's Details tab, shown. */
const ROUTINES_PAGE = "[data-testid=details-pane] [data-testid=bot-panel-subpage][data-page=routines]";
const DETAILS_TAB = "[data-testid=bot-panel-pane][data-tab=details]:not([hidden])";
/** A side chat's title menu (its breadcrumb); its All chats… opens the panel's Chats. */
const openTitleMenu: Array<Step> = [press("document.querySelector('[data-testid=chat-header] [data-testid=chat-title]')"), { waitFor: "[data-testid=title-menu] [data-testid=title-menu-all]" }, { sleep: 400 }];
/**
 * The home chat's chats: the panel's Details › Chats row (shown with two or more chats), which the
 * header's pill opens. The ⌄ chats menu by the Bot's name in the panel is gone (shell design §4).
 */
const openHomeChats: Array<Step> = [
  { eval: "[...document.querySelectorAll('[data-testid=chat-pill-toggle][aria-pressed=false]')].find((el) => el.checkVisibility())?.click(), 'noop'" },
  { waitFor: "[data-testid=details-pane] [data-testid=library-chats]" },
  { sleep: 500 },
  press("document.querySelector('[data-testid=details-pane] [data-testid=library-chats]')"),
  { waitFor: LIBRARY_CHATS },
  { sleep: 700 },
];
const openAllChats: Array<Step> = [...openTitleMenu, press("document.querySelector('[data-testid=title-menu-all]')"), { waitFor: LIBRARY_CHATS }, { sleep: 700 }];
/** Closes the Bot panel the Chats list is in (its close; there is no Bot settings modal any more). */
const closeModal: Array<Step> = [{ eval: "[...document.querySelectorAll('[data-testid=details-close], [data-testid=sheet-done]')].find((el) => el.checkVisibility())?.click(), 'noop'" }, until("!document.querySelector('[data-testid=bot-panel]')", 5_000), { sleep: 500 }];
// A new side chat's first message, and the title it takes from it (bot-kit chatTitleFromMessage).
const FIRST_MESSAGE = "can you plan a long weekend in Lisbon for the team offsite in November?";
const TITLED = "can you plan a long weekend in Lisbon…";
const chatsState = (label: string): Step => json(
  label,
  `return [...document.querySelectorAll('[data-testid=chat-row]')].map((row) => ({ thread: row.getAttribute('data-thread'), home: row.hasAttribute('data-home'), archived: row.hasAttribute('data-archived'), text: row.querySelector('[data-testid=chat-open]')?.textContent ?? null, menu: Boolean(row.querySelector('[data-testid=chat-menu]')), current: Boolean(row.querySelector('[aria-current=page]')) }));`,
);
// Every presence report this page sends, for the check that a side chat names itself.
const recordPresence: Step = {
  initScript: `(() => { const real = window.fetch; window.__presence = []; window.fetch = function (input, init) { try { if (String(input).endsWith('/v1/presence') && init && init.body) window.__presence.push(JSON.parse(init.body)); } catch {} return real.apply(this, arguments); }; })()`,
};

async function browse(name: string, steps: ReadonlyArray<Step>): Promise<Map<string, unknown>> {
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  const file = path.join(scratch, `steps-${name}.json`);
  fs.writeFileSync(file, JSON.stringify([recordPresence, { goto: link }, { waitFor: "[data-testid=app-shell]" }, { sleep: 1_500 }, ...steps]), { mode: 0o600 });
  const stdout = await new Promise<string>((resolve) => {
    const child = spawn(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--steps", file, "--timeout", "60000"], { stdio: ["ignore", "pipe", "inherit"] });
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
  check(`browser session ${name} finished`, !report.error, report.error);
  check(`browser session ${name}: no page errors`, (report.pageErrors ?? []).length === 0, report.pageErrors);
  const seen = new Map(
    (report.evals ?? [])
      .filter((value) => value !== "noop")
      .flatMap((value) => {
        try {
          const parsed = JSON.parse(value) as { label: string; value: unknown };
          return [[parsed.label, parsed.value] as const];
        } catch {
          return [];
        }
      }),
  );
  fs.writeFileSync(path.join(out, `seen-${name}.json`), JSON.stringify(Object.fromEntries(seen), null, 2));
  return seen;
}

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

  // The Bot: folder, project, pinned home chat on the fake agent, stored state.
  const slug = "chief";
  const workspaceRoot = path.join(listing.value.root, slug);
  await control.createBotFolder(slug);
  const spec = { specVersion: 1, id: slug, version: "1.0.0", name: "Chief of Staff", description: "Keeps the week in order.", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa side chats" } };
  const botJson = `${JSON.stringify(spec, null, 2)}\n`;
  const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: spec.name }));
  await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
  const homeId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: spec.name, model: FAKE, runtimeMode: "approval-required" }));
  await withT3Script(t3(), (client) => client.pinThread(homeId));
  const state = { ...(botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: homeId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
  const saved = await control.putBotState(slug, state as never, { create: true });
  if (!saved.ok) throw new Error(`BotState: ${saved.error}`);

  const idle = async (threadId: string, text: string) => {
    const started = Date.now();
    for (;;) {
      const view = await withT3Script(t3(), (client) => client.thread(threadId));
      const last = view.messages.findLast((message) => message.role === "user")?.text ?? null;
      if (!view.running && last === text && view.messages.some((message) => message.role === "assistant")) return view;
      if (Date.now() - started > 120_000) throw new Error(`${threadId} not idle after 2 min (newest user message ${JSON.stringify(last)})`);
      await sleep(400);
    }
  };
  await withT3Script(t3(), (client) => client.send(homeId, "Good morning"));
  await idle(homeId, "Good morning");

  // A routine that runs in a fresh chat each time (as the routine dialog saves it: no thread), run now.
  // Its runs are read as "Today 9:17 PM" at the end: this first one and that read in one day.
  await pastMidnight(6 * 60_000);
  const routine = await withT3Script(t3(), (client) => client.upsertScheduledTask({ title: "Morning brief", prompt: "Brief me on today.", enabled: false, schedule: { type: "daily", timeOfDay: "07:30" }, projectId: projectId as never, threadId: null, model: FAKE }));
  check("a fresh-chat routine is a task without a thread", routine.threadId === null, routine);
  await withT3Script(t3(), (client) => client.runScheduledTaskNow(routine.id));
  let runId: string | null = null;
  for (const started = Date.now(); Date.now() - started < 60_000 && runId === null; await sleep(500)) {
    const threads = await withT3Script(t3(), (client) => client.listThreads);
    runId = threads.find((thread) => thread.projectId === projectId && thread.id !== homeId && thread.title === "Morning brief")?.id ?? null;
  }
  if (runId === null) throw new Error("the routine's run made no chat");
  await idle(runId, "Brief me on today.");
  type Projected = { thread?: { projectId?: string; title?: string; archivedAt?: string | null; pinnedAt?: string | null; runtimeMode?: string; modelSelection?: { instanceId?: string } } };
  const projected = async (threadId: string) => ((await withT3Script(t3("orchestration:read", "orchestration:operate"), (client) => client.threadProjectionJson(threadId))) as Projected).thread;
  const homeMode = (await projected(homeId))?.runtimeMode;
  const runThread = await projected(runId);
  check("Run now made a new chat of the Bot, on its model, Supervised like the home chat", runThread?.projectId === projectId && runThread.modelSelection?.instanceId === "fake" && typeof homeMode === "string" && runThread.runtimeMode === homeMode, { runThread, homeMode });
  const home = await withT3Script(t3(), (client) => client.thread(homeId));
  check("…and its prompt never reached the home chat", !home.messages.some((message) => message.text === "Brief me on today."));

  const web = `http://127.0.0.1:${values["web-port"]}`;
  // 1. Desktop: the chip, the header and its title menu, a new side chat, rename, archive, unarchive.
  // The chat list is the Bot panel's Details › Chats (also a side chat's title menu's "All chats…");
  // the menu itself is the quick way to switch chats and start one.
  const first = await browse("desktop", [
    { viewport: [1440, 900] },
    { goto: `${web}/bots/${slug}` },
    { waitFor: "[data-testid=chat-link]" },
    { waitFor: "[data-testid=chat-header] [data-testid=chat-pill-toggle]" },
    ...dark,
    { sleep: 1_000 },
    json("chip", "const chip = document.querySelector('[data-testid=chat-link]'); return { text: chip?.textContent ?? null, href: chip?.getAttribute('href') ?? null, status: chip?.getAttribute('data-status') ?? null };"),
    json("created-chips", "return [...document.querySelectorAll('[data-testid=event-chip][data-icon=routine-created]')].map((chip) => chip.textContent ?? '');"),
    desktopHeader("header-desktop"),
    // The home chat's chats: its panel's Details › Chats (the run's chat makes two). The ⌄ chats
    // menu by the name is gone; the side chat's title menu is checked below.
    ...openHomeChats,
    { sleep: 100 },
    json("all-chats", `return { path: location.pathname, library: Boolean(document.querySelector('${LIBRARY_CHATS}')), modal: Boolean(document.querySelector('[data-app-modal]')), behind: Boolean(document.querySelector('[data-testid=chat-link]')) };`),
    chatsState("chats"),
    json("home-menu", "return Boolean(document.querySelector('[data-testid=chat-row][data-home] [data-testid=chat-menu]'));"),
    { screenshot: path.join(out, "01-home-chip-and-chats-1440-dark.png") },
    // The header's pill closes the panel and opens it again (pressed while open), then closes it.
    { click: "[data-testid=chat-pill-toggle]" },
    until("!document.querySelector('[data-testid=details-pane]')", 5_000),
    { click: "[data-testid=chat-pill-toggle]" },
    { waitFor: "[data-testid=details-pane]" },
    { sleep: 500 },
    json("toggle-open", "return { pane: Boolean(document.querySelector('[data-testid=details-pane]')), pressed: document.querySelector('[data-testid=chat-pill-toggle]')?.getAttribute('aria-pressed') ?? null };"),
    { click: "[data-testid=chat-pill-toggle]" },
    until("!document.querySelector('[data-testid=details-pane]')", 5_000),
    { sleep: 400 },
    press("document.querySelector('[data-testid=chat-link]')"),
    until("location.pathname.includes('/chats/')"),
    { waitFor: "[data-testid=side-chat-title]" },
    { sleep: 800 },
    json("run-chat", "return { path: location.pathname, title: document.querySelector('[data-testid=side-chat-title]')?.textContent ?? null, home: document.querySelector('[data-testid=side-chat-home]')?.getAttribute('href') ?? null, inTitle: Boolean(document.querySelector('[data-testid=chat-header] [data-testid=chat-title] [data-testid=side-chat-title]')) };"),
    { sleep: 1_500 },
    json("presence-run", "return (window.__presence ?? []).at(-1)?.view ?? null;"),
    { screenshot: path.join(out, "02-routine-run-chat-1440-dark.png") },
    // A new side chat from the panel's Chats: a "New chat…" row at once, then the chat.
    ...openAllChats,
    { eval: "(() => { window.__pending = false; new MutationObserver(() => { if (document.querySelector('[data-testid=chat-pending]')) window.__pending = true; }).observe(document.body, { childList: true, subtree: true }); return 'noop'; })()" },
    press("document.querySelector('[data-testid=chat-new]')"),
    until("location.pathname.includes('/chats/') && /^Chat(?:, .+)?$/.test(document.querySelector('[data-testid=side-chat-title]')?.textContent ?? '') && !document.querySelector('[data-app-modal]')"),
    { sleep: 800 },
    json("new-chat-focus", "return document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName ?? null;"),
    json("new-chat", "return { path: location.pathname, title: document.querySelector('[data-testid=side-chat-title]')?.textContent ?? null, empty: Boolean(document.querySelector('[data-testid=chat-empty]')), hint: document.querySelector('[data-testid=side-chat-hint]')?.textContent ?? null, pending: window.__pending === true, modal: Boolean(document.querySelector('[data-app-modal]')) };"),
    { screenshot: path.join(out, "03-new-chat-1440-dark.png") },
    // The panel's Chats marks the chat on screen; rename it there.
    ...openAllChats,
    json("new-chat-current", "const open = document.querySelector('[data-testid=details-chats] [aria-current=page]'); const tint = open?.parentElement ? getComputedStyle(open.parentElement).backgroundColor : null; return open ? { className: open.parentElement?.className ?? null, tint, thread: open.closest('[data-testid=chat-row]')?.getAttribute('data-thread') ?? null, rows: document.querySelectorAll('[data-testid=details-chats] [aria-current=page]').length } : null;"),
    // The new chat has no name of its own yet ("Chat, 2:44 AM"): its row is the one marked current.
    press("[...document.querySelectorAll('[data-testid=details-chats] [data-testid=chat-row]')].find((row) => row.querySelector('[aria-current=page]'))?.querySelector('[data-testid=chat-menu]')"),
    { waitFor: "[data-testid=chat-rename]" },
    press("document.querySelector('[data-testid=chat-rename]')"),
    { waitFor: "[data-testid=chat-rename-input]" },
    {
      eval: "(() => { const input = document.querySelector('[data-testid=chat-rename-input]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Trip planning'); input.dispatchEvent(new Event('input', { bubbles: true })); return 'noop'; })()",
    },
    { click: "[data-testid=chat-rename-save]" },
    until("document.querySelector('[data-testid=side-chat-title]')?.textContent === 'Trip planning'"),
    { sleep: 600 },
    chatsState("chats-renamed"),
    { screenshot: path.join(out, "04-renamed-1440-dark.png") },
    // Archive: the chat behind says so and takes no message; it moves under Archived.
    press(`${rowOf("Trip planning")}?.querySelector('[data-testid=chat-menu]')`),
    { waitFor: "[data-testid=chat-archive]" },
    press("document.querySelector('[data-testid=chat-archive]')"),
    { waitFor: "[data-testid=side-chat-archived]" },
    { sleep: 800 },
    json("archived", "return { banner: document.querySelector('[data-testid=side-chat-archived]')?.textContent ?? null, toggle: document.querySelector('[data-testid=chats-archived-toggle]')?.textContent ?? null, open: document.querySelector('[data-testid=chats-archived-toggle]')?.getAttribute('aria-expanded') ?? null, composer: document.querySelector('[data-testid=chat-view] textarea')?.disabled ?? null, placeholder: document.querySelector('[data-testid=chat-view] textarea')?.getAttribute('placeholder') ?? null, prompt: document.body.innerText.includes('Ask for anything'), toast: document.body.innerText.includes('Trip planning is archived.'), undo: [...document.querySelectorAll('button')].some((button) => button.textContent.trim() === 'Undo') };"),
    chatsState("chats-archived"),
    { screenshot: path.join(out, "05-archived-1440-dark.png") },
    ...closeModal,
    { sleep: 400 },
    { screenshot: path.join(out, "05b-archived-chat-1440-dark.png") },
    press("document.querySelector('[data-testid=side-chat-archived] button')"),
    until("!document.querySelector('[data-testid=side-chat-archived]')"),
    { sleep: 800 },
    json("unarchived", "return { banner: Boolean(document.querySelector('[data-testid=side-chat-archived]')), composer: document.querySelector('[data-testid=chat-view] textarea')?.disabled ?? null, path: location.pathname };"),
    // Its first message goes through the composer: a chat the owner named keeps its name.
    ...compose("Plan a weekend in Lisbon"),
    until(sentMessage("Plan a weekend in Lisbon")),
    { sleep: 2500 },
    json("named-first", "return document.querySelector('[data-testid=side-chat-title]')?.textContent ?? null;"),
    // The title menu lists the Home chat first, then this side chat (current); its New chat starts one.
    ...openTitleMenu,
    titleMenu("menu-side"),
    { screenshot: path.join(out, "03b-title-menu-side-chat-1440-dark.png") },
    json("menu-side-path", "return location.pathname;"),
    { eval: "window.__sidePath = location.pathname, 'noop'" },
    press("document.querySelector('[data-testid=title-menu-new]')"),
    until("location.pathname.includes('/chats/') && location.pathname !== window.__sidePath && /^Chat(?:, .+)?$/.test(document.querySelector('[data-testid=side-chat-title]')?.textContent ?? '')"),
    { sleep: 800 },
    json("menu-new", "return { path: location.pathname, title: document.querySelector('[data-testid=side-chat-title]')?.textContent ?? null, empty: Boolean(document.querySelector('[data-testid=chat-empty]')), menu: Boolean(document.querySelector('[data-testid=title-menu]')), focus: document.activeElement?.getAttribute('data-testid') ?? null };"),
    // A new chat takes its title from its first message: a short summary of its first line, no model call.
    ...compose(FIRST_MESSAGE),
    until(`document.querySelector('[data-testid=side-chat-title]')?.textContent === ${JSON.stringify(TITLED)}`),
    { sleep: 800 },
    json("titled-title", "return { path: location.pathname, title: document.querySelector('[data-testid=side-chat-title]')?.textContent ?? null };"),
    { screenshot: path.join(out, "11-titled-from-first-message-1440-dark.png") },
    ...light,
    { sleep: 400 },
    { screenshot: path.join(out, "11-titled-from-first-message-1440-light.png") },
    ...dark,
    ...openAllChats,
    json("titled", `return { row: Boolean(${rowOf(TITLED)}), current: Boolean(${rowOf(TITLED)}?.querySelector('[aria-current=page]')) };`),
    ...closeModal,
    // A second message changes nothing.
    ...compose("And book the hotel near Chiado"),
    until(sentMessage("And book the hotel near Chiado")),
    { sleep: 2500 },
    json("titled-again", "return document.querySelector('[data-testid=side-chat-title]')?.textContent ?? null;"),
    // The owner renames it (the panel's Chats): their name stays.
    ...openAllChats,
    press(`${rowOf(TITLED)}?.querySelector('[data-testid=chat-menu]')`),
    { waitFor: "[data-testid=chat-rename]" },
    press("document.querySelector('[data-testid=chat-rename]')"),
    { waitFor: "[data-testid=chat-rename-input]" },
    {
      eval: "(() => { const input = document.querySelector('[data-testid=chat-rename-input]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Lisbon offsite'); input.dispatchEvent(new Event('input', { bubbles: true })); return 'noop'; })()",
    },
    { click: "[data-testid=chat-rename-save]" },
    until("document.querySelector('[data-testid=side-chat-title]')?.textContent === 'Lisbon offsite'"),
    ...closeModal,
    ...compose("One more thing: dinner on Friday"),
    until(sentMessage("One more thing: dinner on Friday")),
    { sleep: 2500 },
    json("renamed-kept", "return document.querySelector('[data-testid=side-chat-title]')?.textContent ?? null;"),
    json("titled-path", "return location.pathname;"),
    // The title menu now: Home chat, then the side chats newest first; the chat on screen marked.
    ...openTitleMenu,
    titleMenu("menu-final"),
    { screenshot: path.join(out, "11b-title-menu-two-side-chats-1440-dark.png") },
    { press: "Escape" },
    until("!document.querySelector('[data-testid=title-menu]')", 5_000),
    { sleep: 400 },
    // Back to the home chat from the header's breadcrumb.
    { click: "[data-testid=side-chat-home]" },
    until(`location.pathname === '/bots/${slug}'`),
    { sleep: 600 },
    json("back-home", "return location.pathname;"),
  ]);
  const chip = first.get("chip") as { text: string | null; href: string | null; status: string | null } | undefined;
  check("the home chat shows a chip for the routine's run, that opens its chat", chip?.text?.includes("Morning brief ran in its own chat") === true && chip.href === `/bots/${slug}/chats/${chatPathSegment(runId)}` && chip.status === "done", chip);
  const created = (first.get("created-chips") as Array<string> | undefined) ?? [];
  check("…and the fresh-chat routine's \"Created routine\" chip (QA pass 2, shot 59)", created.some((text) => text.includes("Created routine") && text.includes("Morning brief")), created);
  type DesktopHeader = { header: boolean; name: string | null; label: string | null; nameInTitle: boolean; toggle: string | null; pressed: string | null; pillLabel: string | null; nameInPill: boolean; share: boolean; pill: boolean; shield: boolean; panel: boolean };
  const header = first.get("header-desktop") as DesktopHeader | undefined;
  check(
    "the desktop home chat's header: the Bot's face and name in a pill that opens its panel (\"Chief of Staff: show panel\", not pressed), the panel's round toggle at the end; no Share (the panel's, shell design §3), no title menu trigger or shield (the chats menu is the panel's)",
    header?.header === true && header.name === "Chief of Staff" && header.nameInPill && header.pillLabel === "Chief of Staff: show panel" && header.pressed === "false" && !header.share && header.label === null && !header.nameInTitle && header.toggle === "details-toggle" && !header.pill && !header.shield && !header.panel,
    header,
  );
  type MenuRow = { thread: string | null; home: boolean; current: boolean; text: string };
  type TitleMenu = { rows: Array<MenuRow>; handoffs: boolean; newChat: boolean; all: boolean } | null;
  // Dropped: "the panel's ⌄ by the name opens the chats menu" (the ⌄ is gone with the panel's
  // redesign; the side chat's title menu below still lists Home chat first and never a routine's runs).
  const allChats = first.get("all-chats") as { path: string; library: boolean; modal: boolean; behind: boolean } | undefined;
  check("the panel's Details › Chats opens the chats list beside the chat (no modal, the address stays the chat's)", allChats?.path === `/bots/${slug}` && allChats.library && !allChats.modal && allChats.behind, allChats);
  const toggleOpen = first.get("toggle-open") as { pane: boolean; pressed: string | null } | undefined;
  check("the header's pill opens the panel (pressed while open)", toggleOpen?.pane === true && toggleOpen.pressed === "true", toggleOpen);
  const chats0 = (first.get("chats") as Array<{ thread: string; home: boolean; text: string; menu: boolean }> | undefined) ?? [];
  check("Chats lists the Home chat first and the routine's run, marked so; the home chat has no menu", chats0[0]?.home === true && chats0[0].text.startsWith("Home chat") && chats0[0].menu === false && chats0.some((chat) => chat.thread === runId && chat.text.includes("Routine run")) && first.get("home-menu") === false, chats0);
  const runChat = first.get("run-chat") as { path: string; title: string; home: string; inTitle: boolean } | undefined;
  check("the run's chat opens at /bots/<slug>/chats/<thread>, named after the routine (the title menu's trigger), with a way home (Bot › chat)", runChat?.path === `/bots/${slug}/chats/${chatPathSegment(runId)}` && runChat.title === "Morning brief" && runChat.home === `/bots/${slug}` && runChat.inTitle, runChat);
  check("…and its address says no thread (a clean id, QA pass 2 B8)", typeof runChat?.path === "string" && !/thread/i.test(runChat.path), runChat?.path);
  check("presence names the side chat it shows", JSON.stringify(first.get("presence-run")) === JSON.stringify({ kind: "bot", slug, threadId: runId }), first.get("presence-run"));
  const newChat = first.get("new-chat") as { path: string; title: string; empty: boolean; hint: string | null; pending: boolean; modal: boolean } | undefined;
  const sideId = newChat?.path.split("/").at(-1) ?? "";
  // Until its first message names it, a new chat shows as "Chat, <time>", never "New chat" over the
  // New chat action (bot-kit chats.ts chatName, FLOW-WALK-2 N8).
  check("+ in the panel's Chats shows a New chat… row at once, then starts a side chat shown as \"Chat, <time>\" and opens it (no modal over it)", newChat !== undefined && /^Chat(?:, .+)?$/.test(newChat.title) && newChat.empty === true && newChat.pending === true && newChat.modal === false && sideId.length > 8, newChat);
  check("…ready to type in: its composer has focus (QA pass 2, shot 52)", first.get("new-chat-focus") === "composer-input", first.get("new-chat-focus"));
  check("a new side chat says it is separate, with the same instructions, memory, apps and rules", newChat?.hint === "A separate chat. Same instructions, memory, apps and rules; it doesn't see the home chat.", newChat?.hint);
  const current = first.get("new-chat-current") as { className: string | null; tint: string | null; thread: string | null; rows: number } | null | undefined;
  // Its Chats sub-page marks the open chat as Settings' lists do ("bg-row-active", shell-s3's sub-pages):
  // one row, the chat on screen, with a tint a person sees.
  const tinted = (color: string | null | undefined) => typeof color === "string" && color !== "transparent" && !/rgba\([^)]*,\s*0\)$/.test(color);
  check("the panel's Chats marks the chat on screen, and only it, with a visible tint", current?.rows === 1 && current.thread !== null && chatPathSegment(current.thread) === sideId && tinted(current.tint), current);
  const archived = first.get("archived") as { banner: string | null; toggle: string | null; open: string | null; composer: boolean | null; placeholder: string | null; prompt: boolean; toast: boolean; undo: boolean } | undefined;
  check("an archived chat says so, takes no message (\"Archived\"), has no prompt, and sits under Archived, opened", archived?.banner?.includes("This chat is archived") === true && archived.composer === true && archived.placeholder === "Archived" && archived.prompt === false && archived.toggle?.includes("Archived (1)") === true && archived.open === "true", archived);
  check("Archive says so in a toast with Undo", archived?.toast === true && archived.undo === true, archived);
  const unarchived = first.get("unarchived") as { banner: boolean; composer: boolean | null } | undefined;
  check("Unarchive brings it back and it takes messages again", unarchived?.banner === false && unarchived.composer === false, unarchived);
  check("the header leads back to the home chat", first.get("back-home") === `/bots/${slug}`, first.get("back-home"));
  check("a chat the owner named keeps its name when its first message goes", first.get("named-first") === "Trip planning", first.get("named-first"));
  const menuSide = first.get("menu-side") as TitleMenu | undefined;
  check(
    "in a side chat the title menu lists the Home chat first, then the side chat (marked current)",
    menuSide?.rows[0]?.home === true && menuSide.rows[0].thread === homeId && !menuSide.rows[0].current && menuSide.rows.some((row) => row.thread === sideId && row.current && row.text.startsWith("Trip planning")),
    menuSide,
  );
  const menuNew = first.get("menu-new") as { path: string; title: string | null; empty: boolean; menu: boolean; focus: string | null } | undefined;
  const titledFromMenu = menuNew?.path.split("/").at(-1) ?? "";
  check(
    "the title menu's New chat starts a new side chat and opens it, empty and ready to type in",
    menuNew !== undefined && /^Chat(?:, .+)?$/.test(menuNew.title ?? "") && menuNew.empty && !menuNew.menu && menuNew.path !== first.get("menu-side-path") && titledFromMenu.length > 8 && titledFromMenu !== sideId && menuNew.focus === "composer-input",
    menuNew,
  );
  const titledTitle = first.get("titled-title") as { path: string; title: string | null } | undefined;
  const titled = first.get("titled") as { row: boolean; current: boolean } | undefined;
  check(
    `a new chat takes its title from its first message (its first line, cut on a word, no model call): "${TITLED}" in the header and the panel's Chats`,
    titledTitle?.title === TITLED && titledTitle.path === menuNew?.path && titled?.row === true && titled.current,
    { titledTitle, titled },
  );
  check("…and a second message changes nothing", first.get("titled-again") === TITLED, first.get("titled-again"));
  check("the owner can still rename it, and later messages keep that name", first.get("renamed-kept") === "Lisbon offsite", first.get("renamed-kept"));
  const titledId = String(first.get("titled-path") ?? "").split("/").at(-1) ?? "";
  const menuFinal = first.get("menu-final") as TitleMenu | undefined;
  check(
    "the title menu lists Home chat, then the side chats newest first (Lisbon offsite, Trip planning), the one on screen current; no routine runs",
    JSON.stringify(menuFinal?.rows.map((row) => row.thread)) === JSON.stringify([homeId, titledId, sideId]) && menuFinal?.rows[1]?.current === true && menuFinal.rows[1].text.startsWith("Lisbon offsite"),
    menuFinal,
  );
  const titledThread = await projected(titledId);
  check("the server holds the owner's name for it", titledThread?.title === "Lisbon offsite" && titledThread.projectId === projectId, titledThread);
  // The server and the launcher's records.
  const stored = await control.botState(slug);
  const storedIds = stored.ok ? ((stored.value as { chatThreadIds?: ReadonlyArray<string> }).chatThreadIds ?? []) : [];
  check("BotState records the side chats (never the routine's run)", storedIds.length === 2 && storedIds.includes(sideId) && storedIds.includes(titledId), storedIds);
  const sideThread = await projected(sideId);
  check(
    "the side chat is a thread of the Bot's project, renamed, unarchived, unpinned, Supervised, on the Bot's model",
    sideThread?.projectId === projectId && sideThread.title === "Trip planning" && sideThread.archivedAt == null && sideThread.pinnedAt == null && sideThread.runtimeMode === homeMode && sideThread.modelSelection?.instanceId === "fake",
    sideThread,
  );
  await withT3Script(t3(), (client) => client.send(sideId, "Plan a weekend in Lisbon"));
  await idle(sideId, "Plan a weekend in Lisbon");
  const logs = path.join(scratch, "t3", "userdata", "logs", "provider");
  const sideLog = path.join(logs, `events.${sideId}.log`);
  const homeLog = path.join(logs, `events.${homeId}.log`);
  const hadLog = fs.existsSync(sideLog);
  const hadHomeLog = fs.existsSync(homeLog);
  say(`(the side chat's provider log ${hadLog ? "exists" : "isn't written by this server"}: ${sideLog})`);
  const push = composeWebPush([{ slug, name: spec.name, chat: runId, event: { kind: "run-done", key: `run:${runId}`, threadId: runId, runId: "r1", at: Date.now() }, routine: { title: "Morning brief" } }], { privacy: "summary", badge: 0, at: new Date().toISOString() });
  check("a push about the routine's run opens its chat (an allowed push path)", push.path === `/bots/${slug}/chats/${chatPathSegment(runId)}` && isPushPath(push.path), push.path);

  // Two more runs of the routine, back to back.
  const runIds = [runId];
  for (let more = 0; more < 2; more += 1) {
    await withT3Script(t3(), (client) => client.runScheduledTaskNow(routine.id));
    let next: string | null = null;
    for (const started = Date.now(); Date.now() - started < 60_000 && next === null; await sleep(500)) {
      const threads = await withT3Script(t3(), (client) => client.listThreads);
      next = threads.find((thread) => thread.projectId === projectId && thread.title === "Morning brief" && !runIds.includes(thread.id))?.id ?? null;
    }
    if (next === null) throw new Error("the routine's run made no chat");
    await idle(next, "Brief me on today.");
    runIds.push(next);
  }
  const latestRun = runIds.at(-1)!;

  // 2. Desktop again: the grouped runs (the panel's Chats, opened cold by the
  // /bots/<slug>/edit?section=chats deep link: beside the home chat), the routine dialog (Bot settings › Routines), a deep link, and Delete.
  const second = await browse("delete", [
    { viewport: [1440, 900] },
    { goto: `${web}/bots/${slug}/edit?section=chats` },
    { waitFor: "[data-testid=chat-link][data-count='3']" },
    { waitFor: `${LIBRARY_CHATS} [data-testid=chat-group-row]` },
    ...dark,
    { sleep: 800 },
    json("chips", "return [...document.querySelectorAll('[data-testid=chat-link]')].map((chip) => ({ text: chip.textContent, count: chip.getAttribute('data-count'), href: chip.getAttribute('href') }));"),
    json("group", "const group = document.querySelector('[data-testid=chat-group]'); return { runs: group?.getAttribute('data-runs') ?? null, text: group?.querySelector('[data-testid=chat-group-row] [data-testid=chat-open]')?.textContent ?? null, order: [...document.querySelectorAll('[data-testid=details-chats] [role=list] > [data-testid]')].map((node) => node.getAttribute('data-testid')) };"),
    press("document.querySelector('[data-testid=chat-group-row] [data-testid=chat-open]')"),
    { sleep: 600 },
    json("unfolded", "return document.querySelectorAll('[data-testid=chat-group] [role=list] [data-testid=chat-row]').length;"),
    json("runs", `return { path: location.pathname, library: Boolean(document.querySelector('${LIBRARY_CHATS}')), expanded: document.querySelector('[data-testid=chat-group-row] [data-testid=chat-open]')?.getAttribute('aria-expanded') ?? null, rows: [...document.querySelectorAll('[data-testid=chat-group] [role=list] [data-testid=chat-row] [data-testid=chat-open]')].map((row) => row.textContent) };`),
    { screenshot: path.join(out, "06-grouped-runs-and-merged-chip-1440-dark.png") },
    { goto: `${web}${push.path}` },
    { waitFor: "[data-testid=side-chat-title]" },
    ...dark,
    { sleep: 800 },
    json("deep-link", "return document.querySelector('[data-testid=side-chat-title]')?.textContent ?? null;"),
    // The old Routines link opens the panel's Details tab, where the routines are.
    { goto: `${web}/bots/${slug}/edit?section=routines` },
    { waitFor: `${ROUTINES_PAGE} [data-testid=routine-row]` },
    ...dark,
    { sleep: 600 },
    json("routine-row", `return document.querySelector('${ROUTINES_PAGE} [data-testid=routine-row]')?.textContent ?? null;`),
    press(`document.querySelector('${ROUTINES_PAGE} [data-testid=routine-row]')`),
    { waitFor: "[data-testid=routine-fresh-chat]" },
    { sleep: 600 },
    json("fresh-toggle", "const toggle = document.querySelector('[data-testid=routine-fresh-chat]'); return toggle?.getAttribute('aria-checked') ?? toggle?.getAttribute('data-checked') ?? null;"),
    { screenshot: path.join(out, "06b-routine-fresh-chat-1440-dark.png") },
    { press: "Escape" },
    until("!document.querySelector('[data-testid=routine-fresh-chat]')", 5_000),
    { sleep: 600 },
    json("dialog-esc", "return { tab: [...document.querySelectorAll('[data-testid=bot-panel-pane]')].find((el) => !el.hidden)?.getAttribute('data-tab') ?? null, page: document.querySelector('[data-testid=bot-panel-subpage]')?.getAttribute('data-page') ?? null, path: location.pathname };"),
    // Back to Chats: the panel's Details › Chats.
    { goto: `${web}/bots/${slug}/edit?section=chats` },
    { waitFor: LIBRARY_CHATS },
    { sleep: 600 },
    press(`${rowOf("Trip planning")}?.querySelector('[data-testid=chat-menu]')`),
    { waitFor: "[data-testid=chat-delete]" },
    press("document.querySelector('[data-testid=chat-delete]')"),
    { waitFor: "[data-testid=chat-delete-confirm]" },
    { sleep: 500 },
    json("delete-copy", "return document.querySelector('[data-testid=chat-delete-copy]')?.textContent ?? null;"),
    { screenshot: path.join(out, "07-delete-confirm-1440-dark.png") },
    { click: "[data-testid=chat-delete-confirm]" },
    until(`!${rowOf("Trip planning")}`),
    { sleep: 800 },
    chatsState("chats"),
    json("note", "return document.querySelector('[data-testid=chats-note]')?.textContent ?? null;"),
    { goto: `${web}/bots/${slug}/chats/${sideId}` },
    { waitFor: "[data-testid=chat-missing]" },
    json("deleted-page", "return document.querySelector('[data-testid=chat-missing]')?.textContent ?? null;"),
    // The home chat's own id under /chats/ is the home chat.
    { goto: `${web}/bots/${slug}/chats/${homeId}` },
    until(`location.pathname === '/bots/${slug}'`),
    json("home-under-chats", "return location.pathname;"),
  ]);
  const chips = (second.get("chips") as Array<{ text: string; count: string; href: string }> | undefined) ?? [];
  check("back-to-back runs are one chip in the home chat that opens the latest", chips.length === 1 && chips[0]!.text.includes("Morning brief ran 3 times, each in its own chat") && chips[0]!.text.includes("Open latest") && chips[0]!.href === `/bots/${slug}/chats/${chatPathSegment(latestRun)}`, chips);
  const group = second.get("group") as { runs: string | null; text: string | null; order: Array<string> } | undefined;
  check("Chats shows the routine once (3 runs · last …), below the owner's own chats, and unfolds its runs", group?.runs === "3" && group.text?.includes("Morning brief") === true && group.text.includes("3 runs · last") && second.get("unfolded") === 3 && group.order.indexOf("chat-group") > group.order.lastIndexOf("chat-row"), { group, unfolded: second.get("unfolded") });
  check("the push path opens the routine's chat", second.get("deep-link") === "Morning brief", second.get("deep-link"));
  check("the delete asks plainly", second.get("delete-copy") === "The chat and its messages are deleted for good. What Chief of Staff saved to memory or files stays. Archive keeps it out of the way instead.", second.get("delete-copy"));
  const runs = second.get("runs") as { path: string; library: boolean; expanded: string | null; rows: Array<string> } | undefined;
  check(
    "tapping the routine's row unfolds its runs (it opens none: the Chats list stays open on the home chat), each named by when it ran, with how it ended",
    runs?.path === `/bots/${slug}` && runs.library && runs.expanded === "true" && runs.rows.length === 3 && runs.rows.every((text) => /^Today \d{1,2}:\d{2}(:\d{2})?\s?[AP]M( · \d+(st|nd|rd|th) run)?(Done|Failed|Running)$/.test(text.trim())),
    runs,
  );
  // Run now three times in a row: the runs share a minute, so their times show seconds (or which run they were).
  const headings = (runs?.rows ?? []).map((text) => text.trim().replace(/(Done|Failed|Running)$/, ""));
  const sameMinute = (text: string) => text.replace(/(\d{1,2}:\d{2}):\d{2}/, "$1").replace(/ · \d+(st|nd|rd|th) run$/, "");
  check(
    "runs in the same minute read apart in the unfolded row (seconds, or which run, only then)",
    new Set(headings).size === headings.length && headings.every((text) => /:\d{2}:\d{2}/.test(text) === headings.some((other) => other !== text && sameMinute(other) === sameMinute(text))),
    headings,
  );
  check("the routine's row (the panel's Details › Routines) says it runs in its own chat", String(second.get("routine-row") ?? "").includes("· own chat"), second.get("routine-row"));
  check("the routine dialog shows Run in a fresh chat each time, on", ["true", ""].includes(String(second.get("fresh-toggle"))), second.get("fresh-toggle"));
  const dialogEsc = second.get("dialog-esc") as { tab: string | null; page: string | null; path: string } | undefined;
  // The old link opens Details › Routines, a sub-page (shell-s3): one Esc closes only the dialog, so the panel stays there.
  check("Esc closes the routine dialog first; the panel stays open on Details › Routines", dialogEsc?.tab === "details" && dialogEsc.page === "routines" && dialogEsc.path === `/bots/${slug}`, dialogEsc);
  const chats1 = (second.get("chats") as Array<{ thread: string }> | undefined) ?? [];
  check("Delete (asked first) takes the chat off the list, and nothing stayed", !chats1.some((chat) => chat.thread === sideId) && second.get("note") === null, { chats1, note: second.get("note") });
  check("a deleted chat's address says it isn't one of the Bot's", String(second.get("deleted-page") ?? "").includes("isn't one of Chief of Staff's"), second.get("deleted-page"));
  check("the home chat's id under /chats/ opens the home chat", second.get("home-under-chats") === `/bots/${slug}`, second.get("home-under-chats"));
  const threadsAfter = await withT3Script(t3(), (client) => client.listThreads);
  check("the server deleted the side chat (the home chat and the routine's run stay)", !threadsAfter.some((thread) => thread.id === sideId) && threadsAfter.some((thread) => thread.id === homeId) && threadsAfter.some((thread) => thread.id === runId));
  const storedAfter = await control.botState(slug);
  check("its id left BotState (the other side chat's stays)", storedAfter.ok && ((storedAfter.value as { chatThreadIds?: ReadonlyArray<string> }).chatThreadIds ?? []).join() === titledId, storedAfter.ok ? storedAfter.value : storedAfter);
  if (hadLog) check("its log outside the Bot folder is gone; the home chat's stays", !fs.existsSync(sideLog) && fs.existsSync(homeLog) === hadHomeLog, { sideLog: fs.existsSync(sideLog), homeLog: fs.existsSync(homeLog), hadHomeLog });
  const captured = await control.captureBotChats(slug);
  check("before a Bot's delete the launcher lists every chat of its project (home, the routine's runs, the other side chat)", captured.ok && captured.value.threads === 2 + runIds.length, captured);
  const homeDelete = await control.deleteBotChat(slug, homeId);
  check("the launcher refuses to delete the home chat", !homeDelete.ok && homeDelete.status === 409, homeDelete);

  // 3. Phone: the panel's Chats (in its sheet), a side chat's header. A phone has no title menu any
  // more (it was the panel's ⌄ by the name): the pill opens the sheet, Details › Chats the list.
  const phoneAllChats: Array<Step> = openHomeChats;
  const phone = await browse("phone", [
    { viewport: [390, 844] },
    { goto: `${web}/bots/${slug}` },
    { waitFor: "[data-testid=chat-link]" },
    { waitFor: "[data-testid=chat-phone-header] [data-testid=chat-pill-toggle]" },
    ...dark,
    { sleep: 800 },
    { screenshot: path.join(out, "08-home-chip-390-dark.png") },
    ...phoneAllChats,
    json("phone-settings", `return { library: Boolean(document.querySelector('[data-testid=details-drawer] ${LIBRARY_CHATS}')), modal: Boolean(document.querySelector('[data-app-modal]')), menu: Boolean(document.querySelector('[data-testid=title-menu]')) };`),
    chatsState("chats"),
    { screenshot: path.join(out, "09-chats-settings-390-dark.png") },
    press("document.querySelector('[data-testid=chat-group-row] [data-testid=chat-open]')"),
    { sleep: 600 },
    { eval: "document.querySelector('[data-testid=chat-group]')?.scrollIntoView({ block: 'center' }), 'noop'" },
    { sleep: 400 },
    { screenshot: path.join(out, "09b-chats-settings-runs-unfolded-390-dark.png") },
    press("document.querySelector('[data-testid=chat-group] [role=list] [data-testid=chat-row] [data-testid=chat-open]')"),
    until("location.pathname.includes('/chats/')"),
    { waitFor: "[data-testid=side-chat-title]" },
    { sleep: 900 },
    json("phone-side", "return { title: document.querySelector('[data-testid=side-chat-title]')?.textContent ?? null, back: document.querySelector('[data-testid=chat-back]')?.getAttribute('href') ?? null, modal: Boolean(document.querySelector('[data-app-modal]')), sheet: Boolean(document.querySelector('[data-testid=details-drawer]')) };"),
    { screenshot: path.join(out, "10-side-chat-390-dark.png") },
    // QA v0.2: the phone header cut names ("Research An…"). The Bot's name first, the chat's title under it.
    { goto: `${web}/bots/${slug}/chats/${titledId}` },
    { waitFor: "[data-testid=side-chat-title]" },
    ...dark,
    { sleep: 900 },
    headerJson("header-side"),
    { screenshot: path.join(out, "13-side-chat-header-390-dark.png") },
    ...light,
    { sleep: 400 },
    { screenshot: path.join(out, "13-side-chat-header-390-light.png") },
    ...dark,
    { goto: `${web}/bots/${slug}` },
    { waitFor: "[data-testid=chat-phone-header] [data-testid=chat-pill-toggle]" },
    ...dark,
    { sleep: 900 },
    headerJson("header-home"),
    { screenshot: path.join(out, "14-home-chat-header-390-dark.png") },
    ...light,
    { sleep: 400 },
    { screenshot: path.join(out, "14-home-chat-header-390-light.png") },
    ...dark,
    // On touch, a long press on a chat's row (the panel's Chats) opens its menu (the ⋯ button's), and opens no chat.
    ...phoneAllChats,
    { eval: `document.querySelector('[data-testid=chat-row][data-thread="${titledId}"]')?.scrollIntoView({ block: 'center' }), 'noop'` },
    { sleep: 400 },
    json("before-hold", "return location.pathname;"),
    { tap: `[data-testid=chat-row][data-thread="${titledId}"] [data-testid=chat-open]`, holdMs: 750 },
    { sleep: 600 },
    json(
      "long-press",
      `return { rename: Boolean(document.querySelector('[data-testid=chat-rename]')), archive: Boolean(document.querySelector('[data-testid=chat-archive]')), delete: Boolean(document.querySelector('[data-testid=chat-delete]')), path: location.pathname, library: Boolean(document.querySelector('${LIBRARY_CHATS}')), open: document.querySelector('[data-testid=chat-row][data-thread="${titledId}"] [data-testid=chat-menu]')?.hasAttribute('data-popup-open') ?? false };`,
    ),
    { screenshot: path.join(out, "12-chat-row-long-press-390-dark.png") },
    ...light,
    { sleep: 400 },
    { screenshot: path.join(out, "12-chat-row-long-press-390-light.png") },
    // A pen holds like a finger (the mouse keeps its click).
    { touch: false },
    { goto: `${web}/bots/${slug}/edit?section=chats` },
    { waitFor: `[data-testid=chat-row][data-thread="${titledId}"]` },
    ...dark,
    { sleep: 900 },
    { eval: `document.querySelector('[data-testid=chat-row][data-thread="${titledId}"]')?.scrollIntoView({ block: 'center' }), 'noop'` },
    { sleep: 400 },
    { pen: `[data-testid=chat-row][data-thread="${titledId}"] [data-testid=chat-open]`, holdMs: 750 },
    { sleep: 600 },
    json("pen-hold", `return { rename: Boolean(document.querySelector('[data-testid=chat-rename]')), delete: Boolean(document.querySelector('[data-testid=chat-delete]')), path: location.pathname, library: Boolean(document.querySelector('${LIBRARY_CHATS}')) };`),
    { screenshot: path.join(out, "12b-chat-row-pen-hold-390-dark.png") },
  ]);
  // Dropped: "on a phone the name opens the title menu as a bottom sheet" (a phone's title menu was
  // the panel's ⌄ by the name, gone with the panel's redesign).
  const phoneSettings = phone.get("phone-settings") as { library: boolean; modal: boolean; menu: boolean } | undefined;
  check("on a phone the pill opens the panel's sheet, whose Details › Chats lists the chats (no modal, no menu)", phoneSettings?.library === true && !phoneSettings.modal && !phoneSettings.menu, phoneSettings);
  const phoneSide = phone.get("phone-side") as { title: string | null; back: string | null; modal: boolean; sheet: boolean } | undefined;
  check("on a phone, a chat opened from the panel's Chats closes the sheet; its header names the chat and goes back to the home chat", phoneSide?.title === "Morning brief" && phoneSide.back === `/bots/${slug}` && phoneSide.modal === false && phoneSide.sheet === false, phoneSide);
  type Header = { name: string | null; nameWhole: boolean | null; title: string | null; titleShown: boolean; titleBelow: boolean | null; back: boolean; toggle: boolean; label: string | null; shield: boolean; pill: boolean; inside: boolean | null };
  const headerSide = phone.get("header-side") as Header | undefined;
  check(
    "at 390 a side chat's header (chat-phone-header) shows the back button and the Bot's pill: its name whole, the chat's title on the line under it, a 44px toggle of the panel, inside the screen",
    headerSide?.name === "Chief of Staff" && headerSide.nameWhole === true && headerSide.title === "Lisbon offsite" && headerSide.titleShown && headerSide.titleBelow === true && headerSide.back && headerSide.toggle && headerSide.label === "Chief of Staff, Lisbon offsite: show panel" && headerSide.inside === true,
    headerSide,
  );
  const headerHome = phone.get("header-home") as Header | undefined;
  check(
    "…and the home chat's, the back button and the pill with the name whole, toggling the panel; no shield or old pill",
    headerHome?.name === "Chief of Staff" && headerHome.nameWhole === true && headerHome.back && headerHome.toggle && headerHome.label === "Chief of Staff: show panel" && !headerHome.shield && !headerHome.pill && headerHome.inside === true,
    headerHome,
  );
  const held = phone.get("long-press") as { rename: boolean; archive: boolean; delete: boolean; path: string; library: boolean; open: boolean } | undefined;
  check(
    "on touch, a long press on a chat's row opens its ⋯ menu (Rename, Archive, Delete), and the lift opens no chat",
    held !== undefined && held.rename && held.archive && held.delete && held.open && held.library && held.path === phone.get("before-hold"),
    { held, before: phone.get("before-hold") },
  );
  const penHold = phone.get("pen-hold") as { rename: boolean; delete: boolean; path: string; library: boolean } | undefined;
  check("…and a pen's long press opens the same menu, and no chat", penHold !== undefined && penHold.rename && penHold.delete && penHold.library && penHold.path === `/bots/${slug}`, penHold);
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

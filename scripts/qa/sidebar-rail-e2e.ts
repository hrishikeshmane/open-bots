#!/usr/bin/env node
// The Grok-simple sidebar and rail (shell design §1, §2, §4, §8; G1) on the built app, a PRIVATE
// throwaway stack (this checkout's launcher, a scratch state dir, its own ports; the shared :4773
// is never touched) and the fake provider, in headless Chrome with a mouse (--fine-pointer), dark
// and light, at 1440, 1100, 1099, 1024, 900 and 390:
//
//   1440  the sidebar is open: no brand row, a round Search button and "+" (New Bot), Search opening
//         the field in place; / opens the pinned Bot (no Home picker); rows show their
//         time; hovering one shows Pin and More where the time was and nothing moves; the filter:
//         Bots, Messages, See all results, ↑/↓ (aria-activedescendant), ↵ opens, Esc clears, a
//         second Esc folds it back to Search, no match says so, See all → /bots/search?q=; the owner
//         row (your avatar named from Settings › General › Your name, saved host-wide; with no app
//         connected, Grok's Connect apps pill) opens Connect apps in one tap, the account menu's
//         order (Usage, Hidden Bots, mobile, Support with the version, Settings, Disconnect);
//         ⌘B → the rail → open; a Bot's panel open (the header's pill) keeps the sidebar open and
//         narrows the chat by the column's width; the column's Close closes it.
//   (layout.ts's width table: open wherever there's room, from 716px, and from 1034px while the
//   panel's column is open; the rail where the column leaves it none)
//   1100  open, the panel open too
//   1099  open, the panel open too (it fits beside the column)
//   1024  open at rest; the panel's inline column makes it the rail (64px): a tree with roving
//         focus, named squares and tooltips, the hidden header inert; ⌘B opens it there
//   980   the panel an inline column, the rail beside it. 979: a sheet, the sidebar open. 767: the phone
//   900   open; the panel a sheet
//   390   no rail: the home's one top row (avatar | Search | "+"), rows with their time
//
// Shots `<surface>-<width>-<theme>.png` in --out. No model call. Build first
// (`node scripts/ws.mjs build @open-bots/bot-web`), then:
//
//   node scripts/qa/sidebar-rail-e2e.ts [--web-port 5131 --t3-port 4731 --control-port 4732] [--out DIR] [--keep]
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
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5131" },
    "t3-port": { type: "string", default: "4731" },
    "control-port": { type: "string", default: "4732" },
    out: { type: "string", default: path.join(os.tmpdir(), "sidebar-rail-shots") },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared dev stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "sidebar-rail-state-"));
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]! };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};
const FAKE = { instanceId: "fake", model: "default" };
const WORD = "zephyrine";
const OWNER = "Ada Lovelace";

/** A labelled eval: its result comes back as `{ label, ...value }`. */
const probe = (label: string, body: string) => ({ eval: `JSON.stringify({ label: ${JSON.stringify(label)}, ...(() => { ${body} })() })` });
const press = (key: string, modifiers: Array<string> = []) => ({ press: key, modifiers });
const mod = ["Mod"];

let exitCode = 0;
try {
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
  const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
  const t3 = (...scopes: Array<string>) => ({ url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token });
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);

  /** A Bot as the create flow makes one: folder, project, bot.json, pinned home chat, stored state. */
  async function makeBot(slug: string, name: string, color: string, placement: { pinned?: boolean; hidden?: boolean } = {}) {
    const workspaceRoot = path.join(listing.ok ? listing.value.root : "", slug);
    await control.createBotFolder(slug);
    const spec = { specVersion: 1, id: slug, version: "1.0.0", name, description: `${name}, for the sidebar's QA.`, avatar: { shape: "squircle", color }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa sidebar-rail" } };
    const botJson = `${JSON.stringify(spec, null, 2)}\n`;
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: name }));
    await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
    const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: name, model: FAKE, runtimeMode: "approval-required" }));
    await withT3Script(t3(), (client) => client.pinThread(threadId));
    const adopted = botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>;
    const state = { ...adopted, placement: { ...(adopted.placement as Record<string, unknown>), pinned: placement.pinned ?? false, hidden: placement.hidden ?? false }, generated: { "bot.json": integrityOf(botJson) } };
    const saved = await control.putBotState(slug, state as never, { create: true });
    if (!saved.ok) throw new Error(`BotState ${slug}: ${saved.error}`);
    return { workspaceRoot, threadId };
  }
  const scout = await makeBot("scout", "Scout", "#0f9d8a", { pinned: true });
  const chief = await makeBot("chief", "Chief of Staff", "#7c6cf2");
  await makeBot("inbox", "Inbox Triage", "#e8673c");
  await makeBot("research", "Research Analyst", "#2a7de1");
  await makeBot("archive", "Old Archive", "#888888", { hidden: true });
  const reply = async (threadId: string, text: string) => {
    await withT3Script(t3(), (client) => client.send(threadId, `/script ${JSON.stringify({ steps: [{ say: text }] })}`));
    for (const started = Date.now(); ; ) {
      const view = await withT3Script(t3(), (client) => client.thread(threadId));
      if (!view.running && view.messages.some((message) => message.role === "assistant" && message.text.includes(text.slice(0, 20)))) break;
      if (Date.now() - started > 120_000) throw new Error("the fake agent's reply never finished");
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  };
  await reply(scout.threadId, `The ${WORD} report is ready: three vendors, one pick.`);
  await reply(chief.threadId, "Your week: two reviews and the offsite.");

  const out = path.resolve(values.out!);
  fs.mkdirSync(out, { recursive: true });
  const web = `http://127.0.0.1:${values["web-port"]}`;
  const sidebarWidth = `Math.round(document.querySelector("[data-testid=app-shell] > aside").getBoundingClientRect().width)`;
  const form = `document.querySelector("[data-testid=sidebar]")?.dataset.form ?? null`;
    // The home chat's pill toggles the panel; side chats and phones keep the toggle at the header's end.
  const panelToggle = "[data-testid=chat-pill-toggle], [data-testid=details-toggle]";
  const shellState = (label: string) =>
    probe(label, `return { form: ${form}, width: ${sidebarWidth}, main: Math.round(document.querySelector("[data-testid=main-pane]")?.getBoundingClientRect().width ?? 0), column: Math.round(document.querySelector("aside[aria-label='Bot panel']")?.getBoundingClientRect().width ?? 0), details: !!document.querySelector("aside[aria-label='Bot panel']"), pressed: document.querySelector("${panelToggle}")?.getAttribute("aria-pressed") ?? null, close: !!document.querySelector("aside[aria-label='Bot panel'] [data-testid=details-close]"), sheet: !!document.querySelector("[data-testid=details-drawer]"), path: location.pathname, transition: getComputedStyle(document.querySelector("[data-testid=app-shell]")).transitionDuration, asideTransition: getComputedStyle(document.querySelector("[data-testid=app-shell] > aside")).transitionDuration };`);
  const openPanel = [{ eval: `(() => { document.querySelector("${panelToggle}")?.click(); return "noop"; })()` }, { sleep: 900 }];
  const closePanel = [{ eval: `(() => { (document.querySelector("[data-testid=details-close]") ?? document.querySelector("${panelToggle}"))?.click(); return "noop"; })()` }, { sleep: 700 }];
  const openField = { eval: `(() => { document.querySelector("[data-testid=sidebar-search-open]")?.click(); return "noop"; })()` };
  const resetPanel = { eval: "(() => { localStorage.removeItem('openbots:details-open'); localStorage.removeItem('openbots:sidebar-open'); return 'noop'; })()" };

  for (const theme of ["dark", "light"] as const) {
    const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
    if (!link) throw new Error("no pairing link");
    const shot = (name: string) => ({ screenshot: path.join(out, `${name}-${theme}.png`) });
    const field = "[data-testid=sidebar-search] input[type=search]";
    const steps: Array<Record<string, unknown>> = [
      { dark: theme === "dark" },
      { viewport: [1440, 900] },
      { goto: link },
      { waitFor: "[data-testid=app-shell]" },
      { eval: `(() => { document.documentElement.classList.toggle('dark', ${theme === "dark"}); localStorage.setItem('openbots:theme', '${theme}'); return 'noop'; })()` },
      resetPanel,
      { goto: `${web}/` },
      { waitFor: "[data-testid=roster-row][data-slug=chief] [data-testid=roster-status-line]" },
      { sleep: 1500 },
      // ---- 1440: the header, rows, hover ------------------------------------------------------
      probe(
        "1440:header",
        `const input = document.querySelector(${JSON.stringify(field)});
         const plus = document.querySelector("[data-testid=sidebar-search] [data-testid=toolbar-new-bot]");
         const open = document.querySelector("[data-testid=sidebar-search] [data-testid=sidebar-search-open]");
         return { form: ${form}, brandRow: !!document.querySelector("[data-testid=brand-row]"), searchButton: !!document.querySelector('[aria-label="Search and commands"]'),
           input: !!input, open: open && { label: open.getAttribute("aria-label"), tag: open.tagName, size: Math.round(open.getBoundingClientRect().width) },
           plus: plus && { label: plus.getAttribute("aria-label"), tag: plus.tagName },
           times: document.querySelectorAll("[data-testid=sidebar] [data-testid=roster-row] [data-testid=roster-time]").length,
           unread: document.querySelectorAll("[data-testid=sidebar] [data-testid=roster-row] a[data-unread]").length,
           timesOnRead: document.querySelectorAll("[data-testid=sidebar] [data-testid=roster-row] a:not([data-unread]) [data-testid=roster-time]").length,
           computer: document.querySelector("[data-testid=sidebar-search] [data-testid=sidebar-computer]")?.getAttribute("aria-label") ?? null,
           titles: [...document.querySelectorAll("[data-testid=sidebar] [data-testid=roster-row] > a")].map((el) => el.getAttribute("title")),
           rows: [...document.querySelectorAll("[data-testid=roster-row]")].map((el) => el.dataset.slug),
           cut: [...document.querySelectorAll("[data-testid=roster-row] [data-testid=roster-name]")].filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => [el.textContent, el.scrollWidth, el.clientWidth, Math.round(el.parentElement.getBoundingClientRect().width)].join(" ")),
           path: location.pathname, home: !!document.querySelector("[data-testid=home]") };`,
      ),
      shot("home-1440"),
      probe("1440:rest", `const row = document.querySelector("[data-testid=roster-row][data-slug=chief]"); const rect = (el) => { const r = el.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join(","); }; window.__rest = { name: rect(row.querySelector("[data-testid=roster-name]")), line: rect(row.querySelector("[data-testid=roster-status-line]")), row: rect(row) }; return { pinShown: row.querySelector("[data-testid=row-pin]").getBoundingClientRect().width > 0 };`),
      { hover: "[data-testid=roster-row][data-slug=chief] [data-testid=roster-status-line]" },
      { sleep: 250 },
      probe(
        "1440:hover",
        `const row = document.querySelector("[data-testid=roster-row][data-slug=chief]"); const rect = (el) => { const r = el.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join(","); };
         const name = row.querySelector("[data-testid=roster-name]").getBoundingClientRect(); const pin = row.querySelector("[data-testid=row-pin]").getBoundingClientRect(); const more = row.querySelector("[data-testid=row-more]").getBoundingClientRect(); const box = row.getBoundingClientRect();
         return { pinShown: pin.width > 0, onNameLine: Math.abs((pin.y + pin.height / 2) - (name.y + name.height / 2)) <= 4 && Math.abs((more.y + more.height / 2) - (name.y + name.height / 2)) <= 4, atEnd: Math.round(box.right - more.right), pinBeforeMore: pin.right <= more.left + 1,
           moved: JSON.stringify({ name: rect(row.querySelector("[data-testid=roster-name]")), line: rect(row.querySelector("[data-testid=roster-status-line]")), row: rect(row) }) !== JSON.stringify(window.__rest) };`,
      ),
      shot("row-hover-1440"),
      { hover: "[data-testid=main-pane]" },
      // ---- the filter ----------------------------------------------------------------------------
      { click: "[data-testid=sidebar-search-open]" },
      { waitFor: field },
      probe("1440:field", `const input = document.querySelector(${JSON.stringify(field)}); return { role: input.getAttribute("role"), aria: input.getAttribute("aria-label"), placeholder: input.placeholder, focused: document.activeElement === input, open: !!document.querySelector("[data-testid=sidebar-search-open]") };`),
      { type: [field, "Sco"] },
      { waitFor: "[data-testid=sidebar-search-bot]" },
      { sleep: 300 },
      probe(
        "1440:filter-bots",
        `const input = document.querySelector(${JSON.stringify(field)}); return { roster: !!document.querySelector("[data-testid=roster]"), options: [...document.querySelectorAll("#sidebar-search-results [role=option]")].map((el) => el.dataset.testid + ":" + (el.dataset.slug ?? "")), groups: [...document.querySelectorAll("#sidebar-search-results [role=group]")].map((el) => el.querySelector("[role=presentation]")?.textContent), expanded: input.getAttribute("aria-expanded"), controls: input.getAttribute("aria-controls"), active: input.getAttribute("aria-activedescendant") };`,
      ),
      press("ArrowDown"),
      { sleep: 150 },
      probe("1440:arrow", `const input = document.querySelector(${JSON.stringify(field)}); const id = input.getAttribute("aria-activedescendant"); return { active: id, selected: document.getElementById(id)?.getAttribute("aria-selected"), kind: document.getElementById(id)?.dataset.testid };`),
      press("ArrowUp"),
      press("Enter"),
      { sleep: 900 },
      probe("1440:enter", `return { path: location.pathname, value: document.querySelector(${JSON.stringify(field)})?.value ?? "", roster: !!document.querySelector("[data-testid=roster]") };`),
      openField,
      { type: [field, WORD] },
      { waitFor: "[data-testid=sidebar-search-message]" },
      { sleep: 1200 },
      probe("1440:messages-1", `window.__hits = [...document.querySelectorAll("#sidebar-search-results [role=option]")].map((el) => el.id + "|" + el.textContent); return { hits: window.__hits.length, groups: [...document.querySelectorAll("#sidebar-search-results [role=group]")].map((el) => el.querySelector("[role=presentation]")?.textContent), seeAll: !!document.querySelector("[data-testid=sidebar-search-see-all]"), searching: document.querySelector("[data-testid=sidebar-search-status]")?.textContent ?? null };`),
      shot("search-1440"),
      { sleep: 1500 },
      probe("1440:messages-2", `const now = [...document.querySelectorAll("#sidebar-search-results [role=option]")].map((el) => el.id + "|" + el.textContent); return { stable: now.slice(0, window.__hits.length - 1).every((entry, index) => entry === window.__hits[index]) };`),
      { click: "[data-testid=sidebar-search-see-all]" },
      { sleep: 900 },
      probe("1440:see-all", `return { path: location.pathname, q: new URLSearchParams(location.search).get("q") };`),
      { goto: `${web}/` },
      { waitFor: "[data-testid=sidebar-search-open]" },
      { sleep: 800 },
      openField,
      { type: [field, "qqzzqqx"] },
      { sleep: 1800 },
      probe("1440:none", `return { none: document.querySelector("[data-testid=sidebar-search-none]")?.textContent ?? null };`),
      press("Escape"),
      { sleep: 150 },
      probe("1440:esc-1", `const input = document.querySelector(${JSON.stringify(field)}); return { value: input.value, focused: document.activeElement === input, roster: !!document.querySelector("[data-testid=roster]") };`),
      press("Escape"),
      { sleep: 150 },
      probe("1440:esc-2", `return { focused: document.activeElement === document.querySelector(${JSON.stringify(field)}), field: !!document.querySelector(${JSON.stringify(field)}), on: document.activeElement?.dataset?.testid ?? null };`),
      // ---- the owner row, the plug, the menu -----------------------------------------------------
      { goto: `${web}/settings#your-name` },
      { waitFor: "[data-testid=owner-name]:not([disabled])" },
      { eval: `(() => { const input = document.querySelector("[data-testid=owner-name]"); input.focus(); input.select(); document.execCommand("delete"); return "noop"; })()` },
      { type: ["[data-testid=owner-name]", OWNER] },
      press("Enter"),
      { sleep: 1200 },
      shot("settings-your-name-1440"),
      press("Escape"),
      { goto: `${web}/` },
      { waitFor: "[data-testid=account-row][data-state=connect-apps]" },
      { sleep: 1200 },
      probe(
        "1440:owner",
        `const plug = document.querySelector("[data-testid=sidebar] [data-testid=connect-apps]"); const button = document.querySelector("[data-testid=account-button]"); return { aria: button?.getAttribute("aria-label"), name: document.querySelector("[data-testid=account-row-name]")?.textContent ?? null, initials: button?.textContent?.slice(0, 2), plug: plug && { label: plug.getAttribute("aria-label"), tag: plug.tagName, text: plug.textContent.trim(), icons: plug.querySelectorAll("[data-testid=connect-apps-icons] > *").length }, attention: !!document.querySelector("[data-testid=apps-attention]"), hiddenFooter: !!document.querySelector("[data-testid=sidebar] > div [data-testid=hidden-bots-footer]") };`,
      ),
      { click: "[data-testid=sidebar] [data-testid=connect-apps]" },
      { waitFor: "[data-testid=connect-apps-dialog]" },
      { sleep: 700 },
      probe("1440:plug", `return { dialog: !!document.querySelector("[data-testid=connect-apps-dialog]"), path: location.pathname };`),
      shot("connect-apps-1440"),
      press("Escape"),
      { sleep: 600 },
      { click: "[data-testid=account-button]" },
      { waitFor: "[data-testid=account-popover] [data-testid=account-settings]" },
      { sleep: 500 },
      probe(
        "1440:menu",
        `const pop = document.querySelector("[data-testid=account-popover]"); const ids = [...pop.querySelectorAll("[data-testid]")].map((el) => el.dataset.testid).filter((id) => id.startsWith("account-") || id === "hidden-bots-footer" || id === "appearance-control");
         return { order: ids, version: pop.querySelector("[data-testid=account-version]")?.textContent ?? null, hidden: pop.querySelector("[data-testid=hidden-bots-count]")?.textContent ?? null, settings: pop.querySelector("[data-testid=account-settings]")?.textContent, forget: pop.querySelector("[data-testid=account-forget]")?.textContent };`,
      ),
      shot("account-menu-1440"),
      { click: "[data-testid=account-popover] [data-testid=account-support]" },
      { waitFor: "[data-testid=account-version]" },
      { sleep: 400 },
      probe("1440:support", `const about = document.querySelector("[data-testid=account-version]"); return { about: about?.textContent, keys: [...(about?.closest("[role=menu]")?.querySelectorAll("[role=menuitem]") ?? [])].map((el) => el.textContent) };`),
      shot("account-support-1440"),
      press("Escape"),
      press("Escape"),
      { sleep: 400 },
      // ---- ⌘B and the panel at 1440 --------------------------------------------------------------
      { eval: "(() => { document.querySelector('[data-testid=main-pane]')?.focus?.(); document.activeElement?.blur?.(); return 'noop'; })()" },
      press("b", mod),
      { sleep: 400 },
      shellState("1440:cmd-b"),
      shot("rail-1440"),
      press("b", mod),
      { sleep: 400 },
      shellState("1440:cmd-b-back"),
      { goto: `${web}/bots/scout` },
      { waitFor: "[data-testid=composer-input]" },
      { sleep: 1000 },
      shellState("1440:chat"),
      ...openPanel,
      shellState("1440:panel"),
      shot("bot-panel-1440"),
      ...closePanel,
      shellState("1440:panel-closed"),
      // ---- 1100 and 1099: the sidebar's room -------------------------------------------------
      ...[1100, 1099].flatMap((width) => [
        { viewport: [width, 900] },
        { goto: `${web}/` },
        { waitFor: "[data-testid=roster-row], [data-testid=rail-row]" },
        { sleep: 900 },
        shellState(`${width}:home`),
        shot(`home-${width}`),
        { goto: `${web}/bots/scout` },
        { waitFor: "[data-testid=composer-input]" },
        { sleep: 800 },
        ...openPanel,
        shellState(`${width}:panel`),
        shot(`bot-panel-${width}`),
        ...closePanel,
      ]),
      // ---- 1024: open at rest; the panel's column leaves room for the rail only ----------------
      { viewport: [1024, 800] },
      { goto: `${web}/bots/chief` },
      { waitFor: "[data-testid=composer-input]" },
      { sleep: 1000 },
      shellState("1024:chat"),
      ...openPanel,
      { waitFor: "[data-testid=rail-row]" },
      shellState("1024:panel"),
      probe(
        "1024:rail",
        `const tree = document.querySelector("[data-testid=rail]"); const rows = [...tree.querySelectorAll("[data-sidebar-row]")];
         return { role: tree.getAttribute("role"), treeLabel: tree.getAttribute("aria-label"), rows: rows.map((el) => el.dataset.sidebarRow), labels: rows.map((el) => el.getAttribute("aria-label")), roles: [...new Set(rows.map((el) => el.getAttribute("role")))], tabStops: rows.filter((el) => el.tabIndex === 0).length,
           current: rows.find((el) => el.getAttribute("aria-current") === "page")?.dataset.sidebarRow ?? null, inert: !!document.querySelector("[data-testid=sidebar-search]")?.closest("[inert]"), plus: !!document.querySelector("[data-testid=rail-new-bot]"), account: !!document.querySelector("[data-testid=sidebar] [data-testid=account-button]"), names: !!document.querySelector("[data-testid=sidebar] [data-testid=roster-name]") };`,
      ),
      shot("chat-1024"),
      { eval: `(() => { document.querySelector("[data-testid=rail] [data-sidebar-row]").focus(); return "noop"; })()` },
      press("ArrowDown"),
      { sleep: 200 },
      probe("1024:roving", `const rows = [...document.querySelectorAll("[data-testid=rail] [data-sidebar-row]")]; return { focused: document.activeElement?.dataset.sidebarRow ?? null, second: rows[1]?.dataset.sidebarRow ?? null, tabStops: rows.filter((el) => el.tabIndex === 0).map((el) => el.dataset.sidebarRow) };`),
      { hover: "[data-testid=rail] [data-sidebar-row='bot:chief']" },
      { sleep: 700 },
      probe("1024:tooltip", `return { tooltip: [...document.querySelectorAll("[data-slot=tooltip-popup], [role=tooltip]")].map((el) => el.textContent).join(" | ") };`),
      shot("rail-tooltip-1024"),
      shot("bot-panel-1024"),
      { eval: "(() => { document.activeElement?.blur?.(); return 'noop'; })()" },
      press("b", mod),
      { sleep: 400 },
      shellState("1024:cmd-b"),
      press("b", mod),
      { sleep: 300 },
      ...closePanel,
      shellState("1024:panel-closed"),
      // ---- the edges: 980 (inline column), 979 (sheet), 767 (phone) ---------------------------
      { viewport: [980, 800] },
      { goto: `${web}/bots/chief` },
      { waitFor: "[data-testid=composer-input]" },
      { sleep: 900 },
      ...openPanel,
      shellState("980:panel"),
      ...closePanel,
      { viewport: [979, 800] },
      { goto: `${web}/bots/chief` },
      { waitFor: "[data-testid=composer-input]" },
      { sleep: 900 },
      ...openPanel,
      shellState("979:panel"),
      press("Escape"),
      { sleep: 500 },
      { viewport: [767, 844] },
      { goto: `${web}/` },
      { waitFor: "[data-testid=home-bar]" },
      { sleep: 700 },
      shellState("767:home"),
            // ---- 900 ----------------------------------------------------------------------------------
      { viewport: [900, 800] },
      { goto: `${web}/bots/chief` },
      { waitFor: "[data-testid=composer-input]" },
      { sleep: 900 },
      shellState("900:chat"),
      shot("chat-900"),
      ...openPanel,
      shellState("900:panel"),
      shot("bot-panel-900"),
      press("Escape"),
      { sleep: 500 },
      // ---- 390 ----------------------------------------------------------------------------------
      { viewport: [390, 844] },
      { goto: `${web}/` },
      { waitFor: "[data-testid=home-bar]" },
      { waitFor: "[data-testid=roster-row]" },
      { sleep: 1200 },
      probe(
        "390:home",
        `const bar = document.querySelector("[data-testid=home-bar]"); const kids = [...bar.querySelectorAll("[data-testid=account-sheet-button], [data-testid=phone-search-entry], [data-testid=toolbar-new-bot]")].map((el) => ({ id: el.dataset.testid, x: Math.round(el.getBoundingClientRect().x), h: Math.round(el.getBoundingClientRect().height) }));
         return { form: ${form}, rail: !!document.querySelector("[data-testid=rail]"), bar: kids, times: [...document.querySelectorAll("[data-testid=roster-row] [data-testid=roster-time]")].map((el) => el.textContent), searchRows: document.querySelectorAll("[data-testid=phone-search-entry]").length };`,
      ),
      shot("home-390"),
      { click: "[data-testid=phone-search-entry]" },
      { sleep: 900 },
      probe("390:search", `return { path: location.pathname };`),
      { goto: `${web}/` },
      { waitFor: "[data-testid=account-sheet-button]" },
      { sleep: 600 },
      { click: "[data-testid=account-sheet-button]" },
      { waitFor: "[data-testid=account-sheet] [data-testid=account-version]" },
      { sleep: 700 },
      probe("390:sheet", `const sheet = document.querySelector("[data-testid=account-sheet]"); return { name: sheet.querySelector("[data-testid=account-name]")?.textContent, hidden: !!sheet.querySelector("[data-testid=hidden-bots-footer]"), rows: [...sheet.querySelectorAll("[data-testid=account-sheet-rows] [data-testid]")].map((el) => el.dataset.testid).filter((id) => id.startsWith("account-") || id === "hidden-bots-footer"), version: sheet.querySelector("[data-testid=account-version]")?.textContent ?? null };`),
      shot("account-sheet-390"),
    ];
    const stepsFile = path.join(scratch, `steps-${theme}.json`);
    fs.writeFileSync(stepsFile, JSON.stringify(steps), { mode: 0o600 });
    let report: { readonly evals?: ReadonlyArray<unknown>; readonly error?: string; readonly pageErrors?: ReadonlyArray<string> } = {};
    try {
      report = JSON.parse(execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--fine-pointer", "--steps", stepsFile, "--timeout", "45000"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }));
    } catch (error) {
      report = JSON.parse((error as { stdout?: string }).stdout ?? "{}");
    }
    check(`${theme}: the browser run finished`, !report.error, report.error);
    check(`${theme}: no page errors`, (report.pageErrors ?? []).length === 0, report.pageErrors);
    const seen = new Map((report.evals ?? []).filter((value): value is string => typeof value === "string" && value.startsWith("{")).map((value) => JSON.parse(value) as { label: string } & Record<string, any>).map((entry) => [entry.label, entry]));
    fs.writeFileSync(path.join(out, `seen-${theme}.json`), JSON.stringify(Object.fromEntries(seen), null, 2));
    const get = (label: string): Record<string, any> => seen.get(label) ?? {};
    const t = (name: string, ok: boolean, label: string) => check(`${theme} ${name}`, ok, get(label));

    const header = get("1440:header");
    t("1440: the sidebar is open, with no brand row and no palette button", header.form === "open" && header.brandRow === false && header.searchButton === false, "1440:header");
    t("1440: at rest Search is a 36px round button, no field", header.input === false && header.open?.label === "Search Bots and messages" && header.open?.tag === "BUTTON" && header.open?.size === 36, "1440:header");
    t('1440: "+" right of Search is New Bot', header.plus?.label === "New Bot", "1440:header");
    const opened = get("1440:field");
    t('1440: Search opens the field in place, the caret in it: a combobox "Search Bots and messages", placeholder "Search"', opened.role === "combobox" && opened.aria === "Search Bots and messages" && opened.placeholder === "Search" && opened.focused === true && opened.open === false, "1440:field");
    t("1440: three round controls: This computer, then Search, then New Bot (shell design §2)", typeof header.computer === "string" && header.computer.startsWith("Computers: "), "1440:header");
    t("1440: a read row shows no time (the face, the name, one line), an unread one at its name's end; each row's tooltip has it", header.timesOnRead === 0 && header.times === header.unread && Array.isArray(header.titles) && header.titles.length >= 3 && header.titles.every((text: string) => /\d{1,2}:\d{2}|Yesterday|[A-Z][a-z]{2} \d/.test(text ?? "")), "1440:header");
    t('1440: names like "Research Analyst" show whole', Array.isArray(header.cut) && header.cut.length === 0, "1440:header");
    t("1440: the pinned Bot leads, the hidden one is out", header.rows?.[0] === "scout" && !header.rows?.includes("archive"), "1440:header");
    t("1440: Home has no picker page: / opens a Bot's chat", /^\/bots\/(scout|chief|inbox|research)$/.test(header.path ?? "") && header.home === false, "1440:header");
    const hover = get("1440:hover");
    t("1440: hover shows Pin then More at the name line's end, at once, and nothing moves", get("1440:rest").pinShown === false && hover.pinShown === true && hover.onNameLine === true && hover.pinBeforeMore === true && hover.atEnd >= 0 && hover.atEnd <= 12 && hover.moved === false, "1440:hover");
    const bots = get("1440:filter-bots");
    t("1440: typing filters in place: the roster gives way to Bots then See all results", bots.roster === false && bots.options?.[0] === "sidebar-search-bot:scout" && bots.options?.at(-1) === "sidebar-search-see-all:" && bots.groups?.[0] === "Bots", "1440:filter-bots");
    t("1440: the field controls the listbox, its first option active", bots.expanded === "true" && bots.controls === "sidebar-search-results" && bots.active === "sidebar-search-results-0", "1440:filter-bots");
    t("1440: ↓ moves the highlight (aria-activedescendant)", get("1440:arrow").active === "sidebar-search-results-1" && get("1440:arrow").selected === "true", "1440:arrow");
    t("1440: ↵ opens the highlighted Bot and clears the field", get("1440:enter").path === "/bots/scout" && get("1440:enter").value === "" && get("1440:enter").roster === true, "1440:enter");
    const hits = get("1440:messages-1");
    t("1440: a message hit lists under Messages, then See all results", hits.groups?.includes("Messages") && hits.seeAll === true, "1440:messages-1");
    t("1440: rows on screen don't move as the search settles", get("1440:messages-2").stable === true, "1440:messages-2");
    t("1440: See all results opens /bots/search?q=", get("1440:see-all").path === "/bots/search" && get("1440:see-all").q === WORD, "1440:see-all");
    t('1440: no match says "No Bots or messages match …"', get("1440:none").none === "No Bots or messages match “qqzzqqx”.", "1440:none");
    t("1440: Esc clears the query and keeps the field; a second Esc folds it back to Search, focus on it", get("1440:esc-1").value === "" && get("1440:esc-1").focused === true && get("1440:esc-1").roster === true && get("1440:esc-2").focused === false && get("1440:esc-2").field === false && get("1440:esc-2").on === "sidebar-search-open", "1440:esc-2");
    const owner = get("1440:owner");
    t(`1440: the owner row is your avatar (AL) named "Account: ${OWNER}"`, owner.aria === `Account: ${OWNER}` && owner.initials === "AL", "1440:owner");
    t('1440: with no app connected the plug is Grok\'s "Connect apps" pill with three app icons, no name beside it, no attention line', owner.plug?.tag === "BUTTON" && owner.plug?.text === "Connect apps" && owner.plug?.icons === 3 && owner.name === null && owner.attention === false, "1440:owner");
    t("1440: Hidden Bots is not a footer row any more", owner.hiddenFooter === false, "1440:owner");
    t("1440: the plug opens Connect apps in one tap (the dialog over the chat, not /apps)", get("1440:plug").dialog === true && /^\/bots\/[a-z]+$/.test(get("1440:plug").path ?? ""), "1440:plug");
    const menu = get("1440:menu");
    t("1440: the account menu's order: Usage, Hidden Bots, mobile, Support, Settings, Disconnect", JSON.stringify((menu.order ?? []).filter((id: string) => id !== "account-readiness")) === JSON.stringify(["account-usage", "hidden-bots-footer", "account-pair-phone", "account-support", "account-settings", "account-forget"]), "1440:menu");
    t('1440: the menu counts 1 hidden Bot, Settings shows ⌘, and the last row is "Disconnect this browser"; no version at its top level', menu.hidden === "1" && /⌘,|Ctrl\+,|Ctrl,/.test(menu.settings ?? "") && menu.forget === "Disconnect this browser" && menu.version === null, "1440:menu");
    const support = get("1440:support");
    t('1440: Support holds Keyboard shortcuts and "About OpenBots <version>"', /^About OpenBots\d+\.\d+\.\d+\S*$/.test(support.about ?? "") && (support.keys ?? []).some((text: string) => text.startsWith("Keyboard shortcuts")), "1440:support");
    t("1440: ⌘B makes the rail (64px), ⌘B again opens it (292px)", get("1440:cmd-b").form === "rail" && get("1440:cmd-b").width === 64 && get("1440:cmd-b-back").form === "open" && get("1440:cmd-b-back").width === 292, "1440:cmd-b");
    t("1440: the panel open keeps the sidebar open beside its column", get("1440:chat").form === "open" && get("1440:panel").form === "open" && get("1440:panel").width === get("1440:chat").width && get("1440:panel").details === true && get("1440:panel-closed").form === "open", "1440:panel");
    t("1440: the open panel narrows the chat by the column's width", get("1440:panel").column > 0 && Math.abs(get("1440:chat").main - get("1440:panel").main - get("1440:panel").column) <= 2 && get("1440:panel-closed").main === get("1440:chat").main, "1440:panel");
    t("1440: the header's pill is pressed while the column is open; the column's Close closes it", get("1440:panel").pressed === "true" && get("1440:panel").close === true && get("1440:panel-closed").details === false && get("1440:panel-closed").pressed === "false", "1440:panel");
    t("1440: no motion on the width (no transition on the frame or the sidebar)", /^0s(, 0s)*$/.test(get("1440:panel").transition ?? "") && /^0s(, 0s)*$/.test(get("1440:panel").asideTransition ?? ""), "1440:panel");
    t("1100: open at rest, still open while the panel is open", get("1100:home").form === "open" && get("1100:panel").form === "open" && get("1100:panel").details === true, "1100:panel");
    t("1099: open at rest and while the panel is open (it fits beside the column from 1034px)", get("1099:home").form === "open" && get("1099:panel").form === "open" && get("1099:panel").details === true, "1099:panel");
    t("1024: open at rest; the panel's inline column makes it the rail (64px), and closing the panel opens it again", get("1024:chat").form === "open" && get("1024:panel").form === "rail" && get("1024:panel").width === 64 && get("1024:panel").details === true && get("1024:panel").sheet === false && get("1024:panel-closed").form === "open" && get("1024:panel-closed").details === false, "1024:panel");
    const rail = get("1024:rail");
    t("1024: the rail is one tree named Bots of treeitems, pins first, one Tab stop", rail.role === "tree" && rail.treeLabel === "Bots" && JSON.stringify(rail.roles) === '["treeitem"]' && rail.rows?.[0] === "bot:scout" && rail.tabStops === 1, "1024:rail");
    t('1024: each square is named ("Chief of Staff"…), the open one current', rail.labels?.includes("Chief of Staff") && rail.current === "bot:chief", "1024:rail");
    t('1024: the header is inert, no names show; "+" and your avatar at the bottom', rail.inert === true && rail.names === false && rail.plus === true && rail.account === true, "1024:rail");
    t("1024: ↓ moves focus to the next square (roving focus)", get("1024:roving").focused === get("1024:roving").second && get("1024:roving").tabStops?.length === 1, "1024:roving");
    t("1024: a square's tooltip says its name and status line", String(get("1024:tooltip").tooltip ?? "").includes("Chief of Staff") && String(get("1024:tooltip").tooltip ?? "").includes("Your week"), "1024:tooltip");
    t("1024: ⌘B opens the sidebar beside the panel here too", get("1024:cmd-b").form === "open" && get("1024:cmd-b").details === true, "1024:cmd-b");
    t("980: the rail, and the panel an inline column (T3's breakpoint)", get("980:panel").form === "rail" && get("980:panel").details === true && get("980:panel").sheet === false, "980:panel");
    t("979: the panel a sheet, the sidebar open (no column takes its room)", get("979:panel").form === "open" && get("979:panel").sheet === true && get("979:panel").details === false, "979:panel");
    t("767: the phone's home, no rail", get("767:home").form === "home", "767:home");
    t("900: the sidebar open; the panel is a sheet", get("900:chat").form === "open" && get("900:panel").form === "open" && get("900:panel").sheet === true && get("900:panel").details === false, "900:panel");
    const phone = get("390:home");
    const bar = (phone.bar ?? []) as Array<{ id: string; x: number; h: number }>;
    t("390: no rail; the home's one top row is your avatar | Search | +", phone.form === "home" && phone.rail === false && bar.map((entry) => entry.id).join(",") === "account-sheet-button,phone-search-entry,toolbar-new-bot" && bar.every((entry) => entry.h >= 44) && phone.searchRows === 1, "390:home");
    t("390: phone rows show their time", Array.isArray(phone.times) && phone.times.length >= 3 && phone.times.every((text: string) => text !== ""), "390:home");
    t("390: Search opens /bots/search", get("390:search").path === "/bots/search", "390:search");
    t("390: the account sheet names you and has the menu's rows, the version among them (Connect apps is the composer's on a phone)", get("390:sheet").name === OWNER && get("390:sheet").hidden === true && JSON.stringify((get("390:sheet").rows ?? []).filter((id: string) => id !== "account-readiness")) === JSON.stringify(["account-usage", "hidden-bots-footer", "account-pair-phone", "account-version", "account-settings", "account-forget"]) && /^About OpenBots\d/.test(get("390:sheet").version ?? ""), "390:sheet");
  }
  // Host-wide: the launcher holds the name (the phone reads the same).
  // Twice at most: a pooled socket the launcher closed while the browser ran fails the first try.
  const readOwner = () =>
    fetch(`http://127.0.0.1:${values["control-port"]}/v1/owner`, { headers: { authorization: `Bearer ${fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim()}`, connection: "close" } })
      .then(async (response) => ({ status: response.status, body: (await response.json()) as { name?: string | null; error?: string } }))
      .catch((error: unknown) => ({ status: 0, body: { error: String((error as Error)?.cause ?? error) } as { name?: string | null; error?: string } }));
  let ownerRead = await readOwner();
  if (ownerRead.status === 0) ownerRead = await readOwner();
  check(`the launcher keeps the name for every device ("${OWNER}")`, ownerRead.body.name === OWNER, ownerRead);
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

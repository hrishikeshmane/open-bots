#!/usr/bin/env node
// The Grok-simple sidebar and rail (shell design §1, §2, §4, §8; G1) on the built app, a PRIVATE
// throwaway stack (this checkout's launcher, a scratch state dir, its own ports; the shared :4773
// is never touched) and the fake provider, in headless Chrome with a mouse (--fine-pointer), dark
// and light, at 1440, 1180, 1024, 900 and 390:
//
//   1440  the sidebar is open: no brand row, the Search field and "+" (New Bot); rows show their
//         time; hovering one shows Pin and More where the time was and nothing moves; the filter:
//         Bots, Messages, See all results, ↑/↓ (aria-activedescendant), ↵ opens, Esc clears, a
//         second Esc leaves the field, no match says so, See all → /bots/search?q=; the owner
//         row (your name from Settings › General › Your name, saved host-wide), the plug opens
//         Connect apps in one tap, the account menu's order and version line, Hidden Bots in it;
//         ⌘B → the rail → open; a Bot's panel open (the header's toggle) → the rail beside it,
//         the column's Close closes it.
//   1180  open; the rail while the panel is open
//   1024  the rail (64px); the panel an inline column; the rail is a tree with roving focus,
//         named squares and tooltips, the hidden header inert; ⌘B opens it here
//   980   the rail; the panel an inline column. 979: a sheet. 767: the phone
//   900   the rail; the panel a sheet
//   390   no rail: the home's one top row (avatar | Search | "+"), rows with their time
//
// Shots `<surface>-<width>-<theme>.png` in --out. No model call. Build first
// (`node scripts/ws.mjs build @open-bots/bot-web`), then:
//
//   node scripts/qa/sidebar-rail-e2e.ts [--web-port 5131 --t3-port 4731 --control-port 4732] [--out DIR] [--keep]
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
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_T3_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]! };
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
const mod = ["Control"];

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
  const shellState = (label: string) =>
    probe(label, `return { form: ${form}, width: ${sidebarWidth}, details: !!document.querySelector("aside[aria-label=Details]"), pressed: document.querySelector("[data-testid=details-toggle]")?.getAttribute("aria-pressed") ?? null, close: !!document.querySelector("aside[aria-label=Details] [data-testid=details-close]"), sheet: !!document.querySelector("[data-testid=details-drawer]"), path: location.pathname, transition: getComputedStyle(document.querySelector("[data-testid=app-shell]")).transitionDuration, asideTransition: getComputedStyle(document.querySelector("[data-testid=app-shell] > aside")).transitionDuration };`);
  // The chat header's toggle opens the panel (shell design §3); the column's header holds Close.
  const openPanel = [{ eval: `(() => { document.querySelector('[data-testid=details-toggle]')?.click(); return "noop"; })()` }, { sleep: 900 }];
  const closePanel = [{ eval: `(() => { (document.querySelector("[data-testid=details-close]") ?? document.querySelector('[data-testid=details-toggle]'))?.click(); return "noop"; })()` }, { sleep: 700 }];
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
         return { form: ${form}, brandRow: !!document.querySelector("[data-testid=brand-row]"), searchButton: !!document.querySelector('[aria-label="Search and commands"]'),
           input: input && { role: input.getAttribute("role"), label: input.getAttribute("aria-label"), placeholder: input.placeholder },
           plus: plus && { label: plus.getAttribute("aria-label"), tag: plus.tagName },
           times: [...document.querySelectorAll("[data-testid=roster-row] [data-testid=roster-time]")].map((el) => el.textContent),
           rows: [...document.querySelectorAll("[data-testid=roster-row]")].map((el) => el.dataset.slug),
           cut: [...document.querySelectorAll("[data-testid=roster-row] [data-testid=roster-name]")].filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => [el.textContent, el.scrollWidth, el.clientWidth, Math.round(el.parentElement.getBoundingClientRect().width), Math.round(el.parentElement.querySelector("time").getBoundingClientRect().width)].join(" ")),
           brandHome: !!document.querySelector("[data-testid=home-brand]") };`,
      ),
      shot("home-1440"),
      probe("1440:rest", `const row = document.querySelector("[data-testid=roster-row][data-slug=chief]"); const rect = (el) => { const r = el.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join(","); }; window.__rest = { name: rect(row.querySelector("[data-testid=roster-name]")), line: rect(row.querySelector("[data-testid=roster-status-line]")), row: rect(row) }; return { pinShown: row.querySelector("[data-testid=row-pin]").getBoundingClientRect().width > 0 };`),
      { hover: "[data-testid=roster-row][data-slug=chief] [data-testid=roster-status-line]" },
      { sleep: 250 },
      probe(
        "1440:hover",
        `const row = document.querySelector("[data-testid=roster-row][data-slug=chief]"); const rect = (el) => { const r = el.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join(","); };
         const time = row.querySelector("[data-testid=roster-time]"); const pin = row.querySelector("[data-testid=row-pin]").getBoundingClientRect(); const t = time.getBoundingClientRect();
         return { pinShown: pin.width > 0, timeHidden: getComputedStyle(time).visibility === "hidden", overTime: Math.abs((pin.y + pin.height / 2) - (t.y + t.height / 2)) <= 4 && Math.abs(row.querySelector("[data-testid=row-more]").getBoundingClientRect().right - t.right) <= 4,
           moved: JSON.stringify({ name: rect(row.querySelector("[data-testid=roster-name]")), line: rect(row.querySelector("[data-testid=roster-status-line]")), row: rect(row) }) !== JSON.stringify(window.__rest) };`,
      ),
      shot("row-hover-1440"),
      { hover: "[data-testid=main-pane]" },
      // ---- the filter ----------------------------------------------------------------------------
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
      probe("1440:enter", `return { path: location.pathname, value: document.querySelector(${JSON.stringify(field)}).value, roster: !!document.querySelector("[data-testid=roster]") };`),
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
      { waitFor: field },
      { sleep: 800 },
      { type: [field, "qqzzqqx"] },
      { sleep: 1800 },
      probe("1440:none", `return { none: document.querySelector("[data-testid=sidebar-search-none]")?.textContent ?? null };`),
      press("Escape"),
      { sleep: 150 },
      probe("1440:esc-1", `const input = document.querySelector(${JSON.stringify(field)}); return { value: input.value, focused: document.activeElement === input, roster: !!document.querySelector("[data-testid=roster]") };`),
      press("Escape"),
      { sleep: 150 },
      probe("1440:esc-2", `return { focused: document.activeElement === document.querySelector(${JSON.stringify(field)}) };`),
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
      { waitFor: "[data-testid=account-row-name]" },
      { sleep: 1200 },
      probe(
        "1440:owner",
        `const plug = document.querySelector("[data-testid=sidebar] [data-testid=connect-apps]"); return { name: document.querySelector("[data-testid=account-row-name]")?.textContent, initials: document.querySelector("[data-testid=account-button]")?.textContent?.slice(0, 2), plug: plug && { label: plug.getAttribute("aria-label"), tag: plug.tagName, text: plug.textContent.trim() }, attention: !!document.querySelector("[data-testid=apps-attention]"), hiddenFooter: !!document.querySelector("[data-testid=sidebar] > div [data-testid=hidden-bots-footer]") };`,
      ),
      { click: "[data-testid=sidebar] [data-testid=connect-apps]" },
      { waitFor: "[data-testid=connect-apps-dialog]" },
      { sleep: 700 },
      probe("1440:plug", `return { dialog: !!document.querySelector("[data-testid=connect-apps-dialog]"), path: location.pathname };`),
      shot("connect-apps-1440"),
      press("Escape"),
      { sleep: 600 },
      { click: "[data-testid=account-button]" },
      { waitFor: "[data-testid=account-popover] [data-testid=account-version]" },
      { sleep: 500 },
      probe(
        "1440:menu",
        `const pop = document.querySelector("[data-testid=account-popover]"); const ids = [...pop.querySelectorAll("[data-testid]")].map((el) => el.dataset.testid).filter((id) => ["account-name", "account-host", "account-connect-apps", "account-providers", "hidden-bots-footer", "appearance-control", "account-readiness", "account-settings", "account-version"].includes(id));
         return { order: ids, name: pop.querySelector("[data-testid=account-name]")?.textContent, host: pop.querySelector("[data-testid=account-host]")?.textContent, version: pop.querySelector("[data-testid=account-version]")?.textContent, hidden: pop.querySelector("[data-testid=hidden-bots-count]")?.textContent ?? null, settings: pop.querySelector("[data-testid=account-settings]")?.textContent };`,
      ),
      shot("account-menu-1440"),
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
      ...openPanel,
      shellState("1440:panel"),
      shot("bot-panel-1440"),
      ...closePanel,
      shellState("1440:panel-closed"),
      // ---- 1180 -------------------------------------------------------------------------------
      { viewport: [1180, 900] },
      { goto: `${web}/` },
      { waitFor: "[data-testid=roster-row]" },
      { sleep: 900 },
      shellState("1180:home"),
      shot("home-1180"),
      { goto: `${web}/bots/scout` },
      { waitFor: "[data-testid=composer-input]" },
      { sleep: 800 },
      ...openPanel,
      shellState("1180:panel"),
      shot("bot-panel-1180"),
      ...closePanel,
      // ---- 1024: the rail ---------------------------------------------------------------------
      { viewport: [1024, 800] },
      { goto: `${web}/bots/chief` },
      { waitFor: "[data-testid=rail-row]" },
      { sleep: 1000 },
      shellState("1024:chat"),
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
      ...openPanel,
      shellState("1024:panel"),
      shot("bot-panel-1024"),
      ...closePanel,
      { eval: "(() => { document.activeElement?.blur?.(); return 'noop'; })()" },
      press("b", mod),
      { sleep: 400 },
      shellState("1024:cmd-b"),
      press("b", mod),
      { sleep: 300 },
      // ---- the edges: 980 (inline column), 979 (sheet), 767 (phone) ---------------------------
      { viewport: [980, 800] },
      { goto: `${web}/bots/chief` },
      { waitFor: "[data-testid=rail-row]" },
      { sleep: 900 },
      ...openPanel,
      shellState("980:panel"),
      ...closePanel,
      { viewport: [979, 800] },
      { goto: `${web}/bots/chief` },
      { waitFor: "[data-testid=rail-row]" },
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
      { waitFor: "[data-testid=rail-row]" },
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
      probe("390:sheet", `const sheet = document.querySelector("[data-testid=account-sheet]"); return { name: sheet.querySelector("[data-testid=account-name]")?.textContent, hidden: !!sheet.querySelector("[data-testid=hidden-bots-footer]"), connect: !!sheet.querySelector("[data-testid=account-connect-apps]") };`),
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
    t("1440: the sidebar is open, with no brand row and no round search button", header.form === "open" && header.brandRow === false && header.searchButton === false, "1440:header");
    t('1440: the Search field is a combobox "Search Bots and messages", placeholder "Search"', header.input?.role === "combobox" && header.input?.label === "Search Bots and messages" && header.input?.placeholder === "Search", "1440:header");
    t('1440: "+" right of the field is New Bot', header.plus?.label === "New Bot", "1440:header");
    t("1440: every row shows its time", Array.isArray(header.times) && header.times.length >= 3 && header.times.every((text: string) => /\d|Yesterday|[A-Z][a-z]{2}/.test(text)), "1440:header");
    t('1440: names like "Research Analyst" show whole beside their time', Array.isArray(header.cut) && header.cut.length === 0, "1440:header");
    t("1440: the pinned Bot leads, the hidden one is out", header.rows?.[0] === "scout" && !header.rows?.includes("archive"), "1440:header");
    t("1440: the empty Home carries the brand mark", header.brandHome === true, "1440:header");
    const hover = get("1440:hover");
    t("1440: hover shows Pin and More where the time was, at once, and nothing moves", get("1440:rest").pinShown === false && hover.pinShown === true && hover.timeHidden === true && hover.overTime === true && hover.moved === false, "1440:hover");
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
    t("1440: Esc clears the query and keeps the field; a second Esc leaves it", get("1440:esc-1").value === "" && get("1440:esc-1").focused === true && get("1440:esc-1").roster === true && get("1440:esc-2").focused === false, "1440:esc-1");
    const owner = get("1440:owner");
    t(`1440: the owner row shows your name ("${OWNER}", AL)`, owner.name === OWNER && owner.initials === "AL", "1440:owner");
    t('1440: the plug is a "Connect apps" icon button, no pill, no attention line with nothing wrong', owner.plug?.label === "Connect apps" && owner.plug?.tag === "BUTTON" && owner.plug?.text === "" && owner.attention === false, "1440:owner");
    t("1440: Hidden Bots is not a footer row any more", owner.hiddenFooter === false, "1440:owner");
    t("1440: the plug opens Connect apps in one tap (the dialog, not /apps)", get("1440:plug").dialog === true && get("1440:plug").path === "/", "1440:plug");
    const menu = get("1440:menu");
    t("1440: the account menu's order: you, Connect apps, Providers, Hidden Bots, Appearance, Settings, the version", JSON.stringify((menu.order ?? []).filter((id: string) => id !== "account-readiness")) === JSON.stringify(["account-name", "account-host", "account-connect-apps", "account-providers", "hidden-bots-footer", "appearance-control", "account-settings", "account-version"]), "1440:menu");
    t('1440: the menu names you, then "{computer} · connected", and ends "OpenBots <version>"', menu.name === OWNER && / · connected$/.test(menu.host ?? "") && /^OpenBots \S+$/.test(menu.version ?? "") && menu.hidden === "1" && /⌘,|Ctrl\+,|Ctrl,/.test(menu.settings ?? ""), "1440:menu");
    t("1440: ⌘B makes the rail (64px), ⌘B again opens it (264px)", get("1440:cmd-b").form === "rail" && get("1440:cmd-b").width === 64 && get("1440:cmd-b-back").form === "open" && get("1440:cmd-b-back").width === 264, "1440:cmd-b");
    t("1440: the panel open makes the sidebar the rail beside its column", get("1440:panel").form === "rail" && get("1440:panel").details === true && get("1440:panel-closed").form === "open", "1440:panel");
    t("1440: the header's toggle is pressed while the column is open; the column's Close closes it", get("1440:panel").pressed === "true" && get("1440:panel").close === true && get("1440:panel-closed").details === false && get("1440:panel-closed").pressed === "false", "1440:panel");
    t("1440: no motion on the width (no transition on the frame or the sidebar)", /^0s(, 0s)*$/.test(get("1440:panel").transition ?? "") && /^0s(, 0s)*$/.test(get("1440:panel").asideTransition ?? ""), "1440:panel");
    t("1180: open at rest, the rail while the panel is open", get("1180:home").form === "open" && get("1180:panel").form === "rail" && get("1180:panel").details === true, "1180:panel");
    t("1024: the rail by default; the panel is an inline column", get("1024:chat").form === "rail" && get("1024:chat").width === 64 && get("1024:panel").details === true && get("1024:panel").sheet === false, "1024:panel");
    const rail = get("1024:rail");
    t("1024: the rail is one tree named Roster of treeitems, pins first, one Tab stop", rail.role === "tree" && rail.treeLabel === "Roster" && JSON.stringify(rail.roles) === '["treeitem"]' && rail.rows?.[0] === "bot:scout" && rail.tabStops === 1, "1024:rail");
    t('1024: each square is named ("Chief of Staff"…), the open one current', rail.labels?.includes("Chief of Staff") && rail.current === "bot:chief", "1024:rail");
    t('1024: the header is inert, no names show; "+" and your avatar at the bottom', rail.inert === true && rail.names === false && rail.plus === true && rail.account === true, "1024:rail");
    t("1024: ↓ moves focus to the next square (roving focus)", get("1024:roving").focused === get("1024:roving").second && get("1024:roving").tabStops?.length === 1, "1024:roving");
    t("1024: a square's tooltip says its name and status line", String(get("1024:tooltip").tooltip ?? "").includes("Chief of Staff") && String(get("1024:tooltip").tooltip ?? "").includes("Your week"), "1024:tooltip");
    t("1024: ⌘B opens the sidebar here too", get("1024:cmd-b").form === "open", "1024:cmd-b");
    t("980: the rail, and the panel an inline column (T3's breakpoint)", get("980:panel").form === "rail" && get("980:panel").details === true && get("980:panel").sheet === false, "980:panel");
    t("979: the rail, and the panel a sheet", get("979:panel").form === "rail" && get("979:panel").sheet === true && get("979:panel").details === false, "979:panel");
    t("767: the phone's home, no rail", get("767:home").form === "home", "767:home");
    t("900: the rail; the panel is a sheet", get("900:chat").form === "rail" && get("900:panel").sheet === true && get("900:panel").details === false, "900:panel");
    const phone = get("390:home");
    const bar = (phone.bar ?? []) as Array<{ id: string; x: number; h: number }>;
    t("390: no rail; the home's one top row is your avatar | Search | +", phone.form === "home" && phone.rail === false && bar.map((entry) => entry.id).join(",") === "account-sheet-button,phone-search-entry,toolbar-new-bot" && bar.every((entry) => entry.h >= 44) && phone.searchRows === 1, "390:home");
    t("390: phone rows show their time", Array.isArray(phone.times) && phone.times.length >= 3 && phone.times.every((text: string) => text !== ""), "390:home");
    t("390: Search opens /bots/search", get("390:search").path === "/bots/search", "390:search");
    t("390: the account sheet has Connect apps, Hidden Bots and your name", get("390:sheet").name === OWNER && get("390:sheet").hidden === true && get("390:sheet").connect === true, "390:sheet");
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
  if (!values.keep) fs.rmSync(scratch, { recursive: true, force: true });
}
const failed = checks.filter((entry) => !entry.ok).length;
say(JSON.stringify({ checks: checks.length, failed }));
process.exit(failed > 0 || exitCode !== 0 ? 1 : 0);

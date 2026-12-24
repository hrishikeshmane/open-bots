#!/usr/bin/env node
// "Quiet at rest" (docs/design/simplify-v04.md changes 1–4, docs/build/v04-plan.md M1) end to
// end on a PRIVATE throwaway server (this checkout's launcher, a scratch state dir, its own ports; the
// shared :4773/:4779/:5174 and the user's 3773/3774 are never touched) with the fake agent (no model
// call), in headless Chrome against the web app the launcher serves from this checkout's PRODUCTION
// build (`node scripts/ws.mjs build @open-bots/bot-web` first) on --web-port.
//
// Three Bots: Chief of Staff hands a task to Inbox Triage (a handoff card), Research Scout waits on
// an approval, Inbox Triage has replied. It checks:
//   1. the Bot panel is closed by default and exists only on Bot routes (New Bot and Settings have
//      neither the column nor its toggle; on a computer Home opens a Bot); the home chat header's pill
//      (Grok's: the face and name) and ⌘\ open it, its Close closes it, a stored "open" survives a
//      reload; on a tablet it is T3's right sheet, on a phone the bottom sheet (the phone's pill); the
//      chats menu (its chats, New chat, All chats…) is a side chat's title; the panel is the Bot's
//      face and name over three tabs (Details, Computer, Advanced), its settings the Advanced tab's
//      rows, each opening its editor in the panel (shell design §4);
//   2. nothing unbuilt is on screen: no Computer link, no placeholder (nothing says "coming soon"), no "Idle", no approval-mode menu in a
//      Bot's composer, no server card, no "N projects", no server version in the account panel, no
//      theme in the footer or the account menu (once, Settings › General's select), readiness at most once;
//      the panel's Computer page where the launcher runs a Bot's computer (it says Off by default), else none;
//   3. the Bot's permission level in words in every Bot chat's panel (Advanced › Permissions, "Asks for
//      important things"; home chats, a side chat; 1440 and 390), its saved rules counted in Advanced ›
//      Saved rules and listed under Permissions (no shield in the header);
//   4. the roster's state is the face's badge (calm-ui §1.1), said in words by the row's line and
//      accessible name: no status word, time, tag or dot at rest; section headings only once sections
//      exist; the footer is your avatar and the Connect apps pill; Hidden Bots only when it has
//      something; on a computer Home opens a Bot (no picker); the phone home has no second search;
// and the binding safety invariants (simplify §6, plan §5), each an explicit check:
//   S1 a pending decision stays visible until it's answered (card, roster word, header word, title);
//   S2 Deny is never hidden in "⋯" (approval Deny, handoff Don't send: visible buttons);
//   S3 Always-allow names its exact scope ("Always allow Chief of Staff → Inbox Triage"), in "⋯"
//      (simplify-v04 change 5; scripts/qa/dock-e2e.ts checks the dock itself);
//   S4 what a Bot may do without asking is in every Bot chat's panel (its level) and its Advanced tab (Permissions in words, Saved rules counted);
//   S5 a red sandbox never hides only in Advanced (Home's banner names it, outside Settings);
//   S6 rule-driven actions and provenance never fold ("Sent by your rule", the peer label).
//   10. a long routine's cost line fits a phone: in the panel's Routines and the week
//      calendar at 390 the cost reads inside its row (cut with a tooltip if it must; the Bot sheet's
//      Routines row shows the when and says the cost in its tooltip), the page
//      never scrolls sideways. It runs last, so the counts and checks above see no routine.
// Element counts (each visible control once, plus text, icons and dots outside controls; message text
// excluded) for Home, chats and the phone, at 1440 and 390. Shots at 1440 and 390, dark and light.
//
//   node scripts/qa/quiet-e2e.ts [--web-port 5331 --t3-port 4931 --control-port 4932] --out /tmp/v04-m1-shots [--before]
//
// --before: only the shots and counts of the resting screens, into <out>/before and
// <out>/counts-before.json (run it on the build before the change); without it, the shots go to
// <out>/after, the checks run, and the counts are compared with counts-before.json when it exists.
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { chatPathSegment } from "../../packages/bot-kit/src/bots/chats.ts";
import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import type { HandoffRecord } from "../../packages/bot-kit/src/handoffs/record.ts";
import { costLine } from "../../packages/bot-kit/src/limits/index.ts";
import { serverScheduleFor } from "../../packages/bot-kit/src/routines/clock.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5331" },
    "t3-port": { type: "string", default: "4931" },
    "control-port": { type: "string", default: "4932" },
    out: { type: "string", default: path.join(os.tmpdir(), "v04-m1-shots") },
    before: { type: "boolean", default: false },
    // On the build before M5 part B: only Get ready, Settings and New Bot, counted, into <out>/counts-m5b-before.json.
    "m5b-before": { type: "boolean", default: false },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const BEFORE = values.before === true;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "quiet-e2e-state-"));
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
const CHIEF = "chief";
const INBOX = "inbox";
const SCOUT = "scout";
const out = path.resolve(values.out!);
const shotsDir = path.join(out, BEFORE ? "before" : "after");
fs.mkdirSync(shotsDir, { recursive: true });

// ---- page functions (plain JS: serialized with toString and run in the page) ------------------

/**
 * The screen's elements, counted as simplify-v04 §0 counts them by hand: every visible control once
 * (what is inside it is not counted again), and outside controls every visible text, icon and dot.
 * Message text (bubbles, replies, peer text) is content, not chrome. Only what is in the viewport.
 */
function countAtoms(rootSelector: string | null, full: boolean) {
  const root = (rootSelector ? document.querySelector(rootSelector) : null) ?? document.querySelector("[data-testid=app-shell]") ?? document.body;
  const CONTROL = "a[href],button,input,textarea,select,summary,[role=button],[role=switch],[role=checkbox],[role=tab],[role=menuitem],[role=radio]";
  const shown = (element: Element) => {
    if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const box = element.getBoundingClientRect();
    if (box.width <= 1 || box.height <= 1) return false;
    return full || (box.bottom > 0 && box.right > 0 && box.top < innerHeight && box.left < innerWidth);
  };
  const ownText = (element: Element) => [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent?.trim() !== "");
  const items: Array<{ kind: string; text: string }> = [];
  const walk = (element: Element, inControl: boolean) => {
    if (element.matches("[data-find-text], [data-testid=peer-text], [data-testid=handoff-task]")) return;
    if (getComputedStyle(element).display === "none") return;
    // Screen-reader-only text (live regions, labels) is never on screen: §0 counts what you see.
    if (element.classList.contains("sr-only")) return;
    const control = element.matches(CONTROL) && shown(element);
    if (control) items.push({ kind: "control", text: (element.getAttribute("aria-label") || element.textContent || element.getAttribute("placeholder") || "").replace(/\s+/g, " ").trim().slice(0, 48) });
    else if (!inControl) {
      if (element.namespaceURI === "http://www.w3.org/2000/svg") {
        if (element.tagName.toLowerCase() === "svg" && shown(element)) items.push({ kind: "icon", text: /lucide-([a-z0-9-]+)/.exec(element.getAttribute("class") ?? "")?.[1] ?? "svg" });
        return;
      }
      if (ownText(element)) {
        const range = document.createRange();
        range.selectNodeContents(element);
        const box = range.getBoundingClientRect();
        if (element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && box.width > 1 && box.height > 1 && (full || (box.top < innerHeight && box.bottom > 0))) items.push({ kind: "text", text: element.textContent.replace(/\s+/g, " ").trim().slice(0, 48) });
      } else if (element.children.length === 0 && shown(element)) {
        const box = element.getBoundingClientRect();
        const background = getComputedStyle(element).backgroundColor;
        if (box.width <= 16 && box.height <= 16 && background !== "rgba(0, 0, 0, 0)" && background !== "transparent") items.push({ kind: "dot", text: element.getAttribute("data-status-dot") ?? element.getAttribute("data-badge") ?? "" });
      }
    }
    for (const child of element.children) walk(child, inControl || control);
  };
  walk(root, false);
  return { total: items.length, items };
}

/**
 * Settings (simplify-v04 change 9): the rows a section shows before a fold (each visible row of a
 * card group, and each closed fold as one), the nav, and where the theme and readiness appear.
 */
function settingsState() {
  const vis = (element: Element | null | undefined): element is Element => !!element && element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && element.getBoundingClientRect().height > 1;
  const page = document.querySelector("[data-testid=settings]");
  // T3's SettingsSection: its rows are the group, the section's last child (calm-ui: Settings on T3's layout).
  const groups = [...(page?.querySelectorAll("[data-settings-section] > :last-child") ?? [])].filter(vis);
  // A list of signed-in devices is one row however many browsers this run paired (each browser run pairs one).
  const groupRows = groups.reduce((sum, group) => {
    const rows = [...group.children].filter(vis);
    const devices = rows.filter((row) => row.matches("[data-testid=device-row]") || row.querySelector(":scope > [data-testid=device-row]") !== null).length;
    return sum + rows.length - Math.max(0, devices - 1);
  }, 0);
  // A fold is its section (rows.tsx, bot-ui FoldedSettingsSection); its summary line inside carries
  // `fold-<id>-summary` (4960bff5) and is no second fold.
  const folds = [...(page?.querySelectorAll("section[data-testid^=fold-]") ?? [])].filter(vis);
  return {
    section: page?.getAttribute("data-section") ?? null,
    rows: groupRows + folds.length,
    groupRows,
    folds: folds.map((fold) => fold.getAttribute("data-testid")),
    nav: [...document.querySelectorAll("[data-testid=settings-nav-item]")].filter(vis).map((item) => item.getAttribute("data-section")),
    // Settings is a modal over the app (research 29 WP6): its nav is the modal's left column, the
    // roster stays where it was behind it, and there is no Back.
    modalNav: vis(document.querySelector("[data-app-modal] [data-testid=settings-nav]")),
    modal: vis(document.querySelector("[data-app-modal]")),
    back: [...(document.querySelector("[data-app-modal]")?.querySelectorAll("a, button") ?? [])].some((element) => /^\s*back\s*$/i.test(element.textContent ?? "") || element.getAttribute("aria-label") === "Back"),
    roster: vis(document.querySelector("[data-testid=sidebar] [data-testid=roster]")),
    theme: [...(page?.querySelectorAll("[data-testid=theme-select]") ?? [])].length,
    readiness: [...(page?.querySelectorAll("[data-testid=fold-diagnostics], [data-testid=settings-readiness], [data-testid=readiness]") ?? [])].length,
    shortcuts: !!page?.querySelector("[data-testid=shortcut-list], #shortcuts"),
    // Voice once its list settled: the tiles, or the line that says this browser has none.
    voice: page?.querySelector("[data-testid=voice-tiles]") ? "tiles" : page?.querySelector("[data-testid=voice-none]") ? "none" : null,
    runtimeRow: !!page?.querySelector("[data-testid=runtime-mode-locked]"),
    safetyLine: vis(document.querySelector("[data-testid=permissions-default-row]")) ? document.querySelector("[data-testid=permissions-default-row]")!.textContent.trim() : null,
    safetyWarning: vis(document.querySelector("[data-testid=safety-warning]")) ? { check: document.querySelector("[data-testid=safety-warning]")!.getAttribute("data-check"), text: document.querySelector("[data-testid=safety-warning]")!.textContent.trim() } : null,
  };
}

/** The setup wizard (simplify-v04 change 7): which step, what it shows, and nothing to re-check. */
function wizardState() {
  const vis = (element: Element | null | undefined): element is Element => !!element && element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && element.getBoundingClientRect().height > 1;
  const wizard = document.querySelector("[data-testid=setup-wizard]");
  return {
    path: location.pathname,
    shown: vis(wizard),
    step: wizard?.getAttribute("data-step") ?? null,
    steps: [...(wizard?.querySelectorAll("[aria-label='Setup progress'] li") ?? [])].map((li) => li.textContent.trim()),
    rows: [...(wizard?.querySelectorAll("[data-testid^=wizard-check-]") ?? [])].map((row) => ({ id: row.getAttribute("data-testid")!.slice(13), status: row.getAttribute("data-status"), text: row.textContent.replace(/\s+/g, " ").trim().slice(0, 140) })),
    passed: wizard?.querySelector("[data-testid=wizard-passed]")?.textContent.trim() ?? null,
    recheck: [...(wizard?.querySelectorAll("button") ?? [])].some((button) => /re-check/i.test(button.textContent)),
    skip: vis(wizard?.querySelector("[data-testid=wizard-skip]")),
    fits: wizard ? wizard.getBoundingClientRect().bottom <= innerHeight + 1 && wizard.getBoundingClientRect().top >= -1 : null,
    // Setup is one calm screen (install-ux, SetupScreen.tsx): the one thing that blocks, its words and its command.
    fix: wizard?.querySelector("[data-testid=setup-fix]") ? { check: wizard.querySelector("[data-testid=setup-fix]")!.getAttribute("data-check"), title: wizard.querySelector("#setup-fix-title")?.textContent.trim() ?? null, command: !!wizard.querySelector("[data-testid=setup-fix] code, [data-testid=setup-fix] pre, [data-testid=setup-fix] [data-testid=command-line]") || /tools install/.test(wizard.querySelector("[data-testid=setup-fix]")!.textContent) } : null,
    allChecks: vis(wizard?.querySelector("[data-testid=wizard-all-checks]")),
  };
}

/** What the checks read on any screen. */
function pageState() {
  const q = (selector: string) => document.querySelector<HTMLElement>(selector);
  const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
  const vis = (element: Element | null | undefined): element is Element => !!element && element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && element.getBoundingClientRect().width > 1 && element.getBoundingClientRect().height > 1;
  const inView = (element: Element | null) => {
    if (!vis(element)) return false;
    const box = element.getBoundingClientRect();
    return box.top >= 0 && box.bottom <= innerHeight + 1 && box.left >= 0 && box.right <= innerWidth + 1;
  };
  const text = (element: HTMLElement | null) => (element?.innerText ?? element?.textContent ?? "").replace(/\s+/g, " ").trim();
  const inMenu = (element: Element) => !!element.closest("[role=menu], [data-slot=menu-popup], [role=listbox]");
  const main = q("[data-testid=main-pane]");
  const button = (selector: string) => all(selector).map((element) => ({ text: text(element), visible: vis(element), inView: inView(element), inMenu: inMenu(element), disabled: (element as HTMLButtonElement).disabled === true }));
  return {
    path: location.pathname,
    title: document.title,
    pane: vis(q("[data-testid=details-pane]")),
    drawer: vis(q("[data-testid=details-drawer]")),
    // The panel's toggles (shell-s2): a desktop home chat's pill and the circle at the header's end; a
    // phone's pill alone. None inside the panel itself.
    toggles: all('[aria-label="Toggle details"], [data-testid=chat-pill-toggle]').filter(vis).map((element) => element.getAttribute("aria-pressed")),
    paneToggles: all('[data-testid=details-pane] [aria-label="Toggle details"], [data-testid=details-pane] [data-testid=chat-pill-toggle], [data-testid=details-drawer] [aria-label="Toggle details"]').filter(vis).length,
    // The header (G2): the Bot's name is the title menu's button; no pill, no shield in a Bot's header.
    header: {
      name: text(q("[data-testid=chat-header-name]")) || null,
      titleLabel: q("[data-testid=chat-title]")?.getAttribute("aria-label") ?? null,
      titleInView: inView(q("[data-testid=chat-title]")),
      // A phone's header: the Bot's pill beside Back (it opens the Bot sheet).
      phonePillInView: inView(q("[data-testid=chat-phone-header] [data-testid=chat-pill-toggle]")),
      // A desktop home chat (shell design §3, Grok): the face and name in a pill that opens the panel, Share at the end.
      pillLabel: q("[data-testid=chat-header] [data-testid=chat-pill-toggle]")?.getAttribute("aria-label") ?? null,
      share: vis(q("[data-testid=chat-header] [data-testid=chat-share]")),
      pill: !!q("[data-testid=chat-pill], [data-testid=bot-pill]"),
      access: all("[data-testid=chat-header] [data-testid=chat-access], [data-testid=chat-phone-header] [data-testid=chat-access]").filter(vis).length,
      sideHome: vis(q("[data-testid=side-chat-home]")) ? text(q("[data-testid=side-chat-home]")) : null,
      sideTitle: text(q("[data-testid=side-chat-title]")) || null,
      back: vis(q("[data-testid=chat-back]")),
    },
    // The title menu (desktop Menu or the phone's Drawer list), while open.
    titleMenu: vis(q("[data-testid=title-menu]"))
      ? {
          chats: all("[data-testid=title-menu] [data-testid=title-menu-chat]").map((row) => ({ home: row.hasAttribute("data-home"), current: row.hasAttribute("data-current"), text: text(row) })),
          newChat: vis(q("[data-testid=title-menu-new]")),
          allChats: vis(q("[data-testid=title-menu-all]")),
          // Dogfood day one: the Bot's Memory, Files and Computer, one tap from the chat.
          places: ["memory", "files", "computer"].filter((id) => vis(q(`[data-testid=title-menu] [data-testid=title-menu-${id}]`))),
        }
      : null,
    // The panel (shell design §5): which of its sections show, and its header (the gear, Close; on a phone the name and Done).
    panelSections: (() => {
      const pane = q("[data-testid=details-pane]");
      if (!pane) return null;
      const ids = ["bot-panel-hero", "bot-panel-tabs", "details-needs-you", "details-suggested", "details-screen", "screen-frame", "computer-tab-view", "details-routines", "routines-empty", "details-recent", "details-voice", "permissions-row", "details-works-with", "works-with-model", "works-with-apps", "details-library", "library-files", "advanced-permissions", "advanced-rules", "advanced-memory", "advanced-profile", "details-permissions", "details-safety", "details-more", "details-identity", "details-chats", "details-computer", "details-usage", "details-notifications", "details-memory", "details-rules", "details-what", "details-asks-first", "details-apps", "details-files"];
      return ids.filter((id) => !!pane.querySelector(`[data-testid=${id}]`));
    })(),
    // The panel's screen (shell design §5 row 3): its state and caption while the launcher has a computer.
    screen: q("[data-testid=details-pane] [data-testid=computer-tab-view]") ? { state: q("[data-testid=details-pane] [data-testid=computer-tab-view]")!.getAttribute("data-state"), text: text(q("[data-testid=details-pane] [data-testid=computer-tab-view]")) } : null,
    // The panel's look (review G2): one left edge (the screen's frame, the routine rows' clocks, the
    // foot's shield), its Routines heading a quiet label with "+" on its line, the focus ring of
    // whatever in the panel has the focus (the settings row it once focused is gone).
    panelLook: (() => {
      const pane = q("[data-testid=details-pane]");
      if (!pane || !vis(pane)) return null;
      const left = (element: Element | null) => (element ? Math.round(element.getBoundingClientRect().left) : null);
      // The open tab's groups (Grok's agent panel): a quiet label over one card each.
      const groups = [...pane.querySelectorAll("[data-testid=bot-panel-pane]:not([hidden]) section[aria-label]")].filter(vis);
      const labels = groups.map((group) => group.querySelector(":scope > div h3")).filter((element) => vis(element));
      const cards = groups.map((group) => group.querySelector(":scope > div:last-child")).filter((element) => vis(element));
      const gear = document.activeElement && pane.contains(document.activeElement) ? document.activeElement : null;
      return {
        edges: { labels: labels.map(left), cards: cards.map(left) },
        headingSize: labels.length ? Math.max(...labels.map((label) => Number.parseFloat(getComputedStyle(label).fontSize))) : null,
        headingWeight: labels.length ? Math.max(...labels.map((label) => Number(getComputedStyle(label).fontWeight))) : null,
        gearFocused: gear ? document.activeElement === gear : null,
        gearRing: gear ? getComputedStyle(gear).boxShadow : null,
      };
    })(),
    panelHeader: {
      // The way to its settings: the Advanced tab (no "{Name} settings" row any more).
      gear: all("[data-testid=bot-panel-tab-advanced]").filter(vis).map((element) => ({ label: (element.textContent ?? "").trim(), href: element.getAttribute("href") })),
      close: vis(q("[data-testid=details-close]")),
      done: vis(q("[data-testid=details-drawer] [data-testid=sheet-done]")) || vis(q("[data-testid=sheet-done]")),
      sheetName: vis(q("[data-testid=details-drawer]")) ? q("[data-testid=details-drawer]")!.innerText.split("\n")[0]!.trim() : null,
    },
    // The Bot's settings: its panel's Advanced tab, or one of its sub-pages open (shell design §4;
    // "{Name} settings", a route modal, is gone). A row's value is its end text.
    botSettings: vis(q("[data-testid=bot-panel-pane][data-tab=advanced]:not([hidden])")) || vis(q("[data-testid=bot-panel-subpage]"))
      ? {
          page: q("[data-testid=bot-panel-subpage]")?.getAttribute("data-page") ?? null,
          tab: all("[data-testid=bot-panel-pane]").find((element) => !element.hidden)?.getAttribute("data-tab") ?? null,
          title: text(q("[data-testid=panel-page-title]")) || null,
          search: location.search,
          rows: all("[data-testid=bot-panel-pane][data-tab=advanced] [data-page]").map((row) => row.getAttribute("data-page")),
          back: vis(q("[data-testid=panel-back]")),
          inModal: !!q("[data-app-modal]"),
          editForm: !!q("[data-testid=bot-panel-subpage] [data-testid=edit-bot-form]"),
          level: q("[data-testid=bot-panel-subpage] [data-testid=permissions-levels] [role=radio][aria-checked=true]")?.getAttribute("data-testid") ?? null,
          levelsInView: inView(q("[data-testid=bot-panel-subpage] [data-testid=permissions-levels]")),
          rules: !!q("[data-testid=bot-panel-subpage] [data-testid=details-rules]"),
          ruleRows: all("[data-testid=bot-panel-subpage] [data-testid=details-rules] [data-testid=rule-row]").filter(vis).length,
          values: Object.fromEntries(["permissions", "rules"].map((id) => [id, (q(`[data-testid=advanced-${id}] > span:last-child`)?.textContent ?? "").replace(/\s+/g, " ").trim() || null])),
        }
      : null,
    serverDetails: !!q("[data-testid=server-details]"),
    homeCounts: !!q("[data-testid=home-counts]"),
    homePlan: vis(q("[data-testid=home-plan]")),
    kbdHint: /for commands/.test(text(main)),
    projectsText: /\d+ projects ·/.test(document.body.innerText),
    homeEmpty: vis(q("[data-testid=home-empty]")) ? text(q("[data-testid=home-empty]")) : null,
    readiness: all("[data-testid=home-readiness], [data-testid=roster-readiness]").filter(vis).map(text),
    themeToggle: all("[data-testid=theme-toggle]").filter(vis).length,
    appearance: all("[data-testid=appearance-control], [data-testid=theme-select]").filter(vis).length,
    accountReadiness: vis(q("[data-testid=account-readiness]")),
    accountHost: vis(q("[data-testid=account-sheet-rows], [data-testid=account-popover]")) ? text(q("[data-testid=account-sheet-rows], [data-testid=account-popover]")) : null,
    accountPlanCard: !!q("[data-testid=account-sheet-rows] [data-testid=plan-card]"),
    accountProviders: vis(q("[data-testid=account-usage]")) ? text(q("[data-testid=account-usage]")) : null,
    footer: all("[data-testid=sidebar] > div:last-child > *").filter(vis).map((element) => element.getAttribute("data-testid")),
    accountRow: vis(q("[data-testid=account-row]")),
    accountRowText: text(q("[data-testid=account-row]")),
    healthDot: vis(q("[data-testid=account-row] [data-testid=health-dot] > *")),
    settingsGear: vis(q("[data-testid=account-settings-gear]")),
    hiddenFooter: vis(q("[data-testid=hidden-bots-footer]")),
    connectApps: vis(q("[data-testid=sidebar] [data-testid=connect-apps]")),
    headings: all("[data-testid=roster] h2").filter(vis).map(text),
    dots: all("[data-status-dot]").filter(vis).map((element) => element.getAttribute("data-status-dot")),
    rows: Object.fromEntries(
      all("[data-testid=roster-row]")
        .filter(vis)
        .map((row) => [
          row.getAttribute("data-slug") ?? "",
          {
            status: row.getAttribute("data-status"),
            word: text(row.querySelector("[data-testid=roster-status-word]")) || null,
            line: text(row.querySelector("[data-testid=roster-status-line]")),
            // The face's badge (calm-ui §1.1), and the row's accessible name, which says the state in words.
            badge: row.querySelector("[data-badge]")?.getAttribute("data-badge") ?? null,
            label: row.querySelector("a")?.getAttribute("aria-label") ?? row.getAttribute("aria-label"),
            // No word, tag or state dot on a row at rest (shell design §1, Grok's rows); unread is Grok's end dot.
            extras: row.querySelectorAll("[data-testid=roster-status-word], [data-testid=roster-label], [data-status-dot]:not([data-status-dot=unread])").length,
          },
        ]),
    ),
    phoneSearchIcon: vis(q('[data-testid=home-bar] [aria-label="Search and commands"]')),
    phoneSearchEntry: vis(q("[data-testid=phone-search-entry]")),
    // What the Bot may do without asking: its permission level, in words, the Bot panel's Advanced ›
    // Permissions row's value (v07: Grok-style levels; the Details tab's Permissions row is gone).
    safety: all("[data-testid=advanced-permissions]").filter(vis).map((element) => ({ text: text(element.querySelector(":scope > span:last-child")), inView: inView(element), title: element.getAttribute("title"), inPane: !!element.closest("[data-testid=details-pane]") })),
    // The phone header: the Bot's pill (the title menu's button) must sit in the solid part, above the 18px fade.
    phoneHeader: (() => {
      const header = q("[data-testid=chat-phone-header]");
      // The pill (the panel's toggle, shell-s2: a phone header is Back and the pill, no title menu).
      const row = q("[data-testid=chat-phone-header] [data-testid=chat-pill-toggle]");
      if (!header || !row) return null;
      return { solidBottom: header.getBoundingClientRect().bottom - 18, rowBottom: row.getBoundingClientRect().bottom, background: getComputedStyle(header).backgroundImage };
    })(),
    // A desktop roster row: the word on the name's line, the status line below it.
    rowLines: Object.fromEntries(
      all("[data-testid=roster-row]")
        .filter(vis)
        .map((row) => {
          const word = row.querySelector("[data-testid=roster-status-word]");
          const name = row.querySelector("[dir=auto]");
          const line = row.querySelector("[data-testid=roster-status-line]");
          const box = (element: Element) => element.getBoundingClientRect();
          return [row.getAttribute("data-slug") ?? "", { wordOnNameLine: word && name ? Math.abs(box(word).top + box(word).height / 2 - (box(name).top + box(name).height / 2)) < 4 : null, wordAboveLine: word && line ? box(word).bottom <= box(line).top + 1 : null }];
        }),
    ),
    focused: document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.getAttribute("data-section") ?? null,
    focusedPressed: document.activeElement?.getAttribute("aria-pressed") ?? null,
    doneHeight: q("[data-testid=details-drawer]") ? Math.round(q("[data-testid=sheet-done]")?.getBoundingClientRect().height ?? 0) : null,
    // The header face's badge (calm-ui §1.3): its word is its name; none at rest.
    chatStatus: all("[data-testid=chat-status][data-tone]").filter(vis).map(text),
    idleWord: /\bIdle\b/.test(text(main)),
    computerLinks: all('a[href*="/computer"]').filter(vis).length,
    // The launcher's Computer (docs/hld/computer-use.md), in the panel's Computer page: its text, or null.
    computerRow: (() => {
      const row = q("[data-testid=bot-settings-computer]");
      return row ? text(row) : null;
    })(),
    // A placeholder for something unbuilt, in words or in a label (the composer's mic once said "Voice coming soon").
    soon: all("[aria-label], [title]").filter((element) => vis(element) && /coming soon/i.test(`${element.getAttribute("aria-label") ?? ""} ${element.getAttribute("title") ?? ""}`)).length + (/coming soon/i.test(text(main)) ? 1 : 0),
    modeChip: vis(q("[data-testid=mode-chip]")),
    modelChip: vis(q("[data-testid=model-chip]")),
    approval: all("[data-testid=approval-card]").map((card) => ({
      visible: vis(card),
      inView: inView(card),
      deny: button.call(null, `[data-request-id="${card.getAttribute("data-request-id")}"] [data-decision=decline]`),
      allow: button.call(null, `[data-request-id="${card.getAttribute("data-request-id")}"] [data-decision=accept]`),
      always: all(`[data-request-id="${card.getAttribute("data-request-id")}"] [data-testid=approval-always-allow]`).map((element) => ({ text: text(element), title: element.getAttribute("title") })),
      menus: card.querySelectorAll("[aria-haspopup=menu]").length,
    })),
    handoff: all("[data-testid=handoff-card]").map((card) => ({
      state: card.getAttribute("data-state"),
      visible: vis(card),
      title: text(card.querySelector("[data-testid=handoff-title]")),
      note: text(card.querySelector("[data-testid=handoff-note]")) || null,
      actions: [...card.querySelectorAll<HTMLElement>("[data-testid^=handoff-][data-action]")].map((element) => ({ action: element.getAttribute("data-action"), text: text(element), visible: vis(element), inMenu: inMenu(element) })),
      menus: card.querySelectorAll("[aria-haspopup=menu]").length,
    })),
    notes: all("[data-testid=handoff-note]").map((element) => {
      element.scrollIntoView({ block: "center" });
      return { text: text(element), visible: vis(element), folded: !!element.closest("[hidden], [aria-hidden=true], details:not([open]), [data-state=closed], [data-folded]") };
    }),
    peers: all("[data-testid=peer-message]").map((element) => {
      element.scrollIntoView({ block: "center" });
      const label = element.querySelector<HTMLElement>("[data-testid=peer-label]");
      return { role: element.getAttribute("data-role"), label: text(label), labelVisible: vis(label), consent: text(element.querySelector("[data-testid=peer-consent]")) || null, folded: !!element.closest("[hidden], [aria-hidden=true], details:not([open]), [data-state=closed], [data-folded]") };
    }),
  };
}

// ---- the run --------------------------------------------------------------------------------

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

  const homes: Record<string, string> = {};
  const projects: Record<string, string> = {};
  for (const [slug, name, color, description] of [
    [CHIEF, "Chief of Staff", "#7c6cf2", "Keeps the week in order."],
    [INBOX, "Inbox Triage", "#0f9d8a", "Sorts mail so you don't have to."],
    [SCOUT, "Research Scout", "#e8590c", "Finds what you need to know."],
  ] as const) {
    const workspaceRoot = path.join(listing.value.root, slug);
    await control.createBotFolder(slug);
    const spec = { specVersion: 1, id: slug, version: "1.0.0", name, description, avatar: { shape: "squircle", color }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa quiet" } };
    const botJson = `${JSON.stringify(spec, null, 2)}\n`;
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: name }));
    await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
    const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: name, model: FAKE, runtimeMode: "approval-required" }));
    await withT3Script(t3(), (client) => client.pinThread(threadId));
    const state = { ...(botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
    const saved = await control.putBotState(slug, state as never, { create: true });
    if (!saved.ok) throw new Error(`BotState ${slug}: ${saved.error}`);
    homes[slug] = threadId;
    projects[slug] = projectId;
  }
  await control.ensureBotsProvider();
  const handoffSettings = path.join(scratch, "control", "handoffs", "settings.json");
  for (let tries = 0; tries < 60 && !fs.existsSync(handoffSettings); tries += 1) await sleep(500);
  check("three Bots on the private server, and its handoff worker runs", fs.existsSync(handoffSettings));

  const idle = async (slug: string, ms = 60_000) => {
    const deadline = Date.now() + ms;
    for (;;) {
      const view = await withT3Script(t3(), (client) => client.thread(homes[slug]!));
      if (!view.running) return view;
      if (Date.now() > deadline) throw new Error(`${slug} not idle after ${ms} ms`);
      await sleep(300);
    }
  };
  const ownerSend = async (slug: string, text: string) => {
    await idle(slug);
    await withT3Script(t3(), (client) => client.send(homes[slug]!, text));
    await sleep(400);
    await idle(slug);
  };
  const records = async (slug: string): Promise<ReadonlyArray<HandoffRecord>> => {
    const list = await control.handoffs.list(slug);
    return list.ok ? list.value.records : [];
  };
  const waitRecord = async (slug: string, find: (record: HandoffRecord) => boolean, ms = 60_000) => {
    const deadline = Date.now() + ms;
    for (;;) {
      const found = (await records(slug)).find(find);
      if (found) return found;
      if (Date.now() > deadline) return null;
      await sleep(400);
    }
  };
  /**
   * A Bot's chats: its home chat, and the chats deliveries went into (newest last), from every Bot's
   * ledger. A delivered handoff (and an answer sent back) runs in a new chat of its own,
   * "Handoff from <Bot>", never the home chat (as handoffs-e2e.ts finds them).
   */
  const chatsOf = async (slug: string) => {
    const all = [...(await records(CHIEF)), ...(await records(INBOX)), ...(await records(SCOUT))];
    const made = all.flatMap((record) => [record.target.botId === slug ? record.delivery?.threadId : undefined, record.source.botId === slug ? record.answer?.delivery?.threadId : undefined]).filter((id): id is string => typeof id === "string");
    return [homes[slug]!, ...new Set(made)];
  };
  /** A Bot's open card, in any of its chats (newest first), with the chat it is in. */
  const pendingCard = async (slug: string, ms = 30_000) => {
    const deadline = Date.now() + ms;
    for (;;) {
      for (const threadId of (await chatsOf(slug)).reverse()) {
        const chat = await withT3Script(t3(), (client) => client.threadChat(threadId));
        const card = chat.pending.approvals.find((approval) => approval.live);
        if (card) return { ...card, threadId };
      }
      if (Date.now() > deadline) return null;
      await sleep(300);
    }
  };
  /** One of a Bot's side chats (a handoff's own chat), by its URL. */
  const chatUrl = (slug: string, threadId: string) => `${web}/bots/${slug}/chats/${chatPathSegment(threadId)}`;

  await ownerSend(INBOX, "Sorted 14 newsletters into Later.");
  await ownerSend(CHIEF, "/script handoff inbox");
  const r1 = await waitRecord(CHIEF, (record) => record.source.botId === CHIEF && record.state === "awaiting-owner");
  check("Chief's handoff to Inbox Triage waits for the owner", r1 !== null, r1);
  await withT3Script(t3(), (client) => client.send(homes[SCOUT]!, "/approve publish the notes"));
  const scoutCard = await pendingCard(SCOUT);
  check("Research Scout waits on an approval", scoutCard !== null);
  const provider = await control.botsProvider();
  const sandboxRed = provider.ok ? provider.value.sandbox.available !== true : null;
  say(`sandbox here: ${sandboxRed === null ? "unknown" : sandboxRed ? "red (not available)" : "green"}`);

  const web = `http://127.0.0.1:${values["web-port"]}`;
  type Step = Record<string, unknown>;
  type Report = { readonly evals?: ReadonlyArray<unknown>; readonly error?: string; readonly pageErrors?: ReadonlyArray<string> };
  const json = (label: string, body: string): Step => ({ eval: `JSON.stringify({ label: ${JSON.stringify(label)}, value: (() => { ${body} })() })` });
  const state = (label: string) => json(label, `return (${pageState.toString()})();`);
  const count = (label: string) => json(label, `return (${countAtoms.toString()})();`);
  const waitUntil = (expression: string, ms = 20_000): Step => ({
    eval: `new Promise((resolve) => { const started = Date.now(); const tick = () => { let ok = false; try { ok = Boolean(${expression}); } catch {} if (ok || Date.now() - started > ${ms}) resolve('noop'); else setTimeout(tick, 200); }; tick(); })`,
  });
  const key = (code: string, keyName: string): Step => ({ eval: `window.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(keyName)}, code: ${JSON.stringify(code)}, metaKey: /mac/i.test(navigator.platform), ctrlKey: !/mac/i.test(navigator.platform), bubbles: true })), 'noop'` });
  const dark: ReadonlyArray<Step> = [{ dark: true }, { eval: "document.documentElement.classList.toggle('dark', true), 'noop'" }];
  const light: ReadonlyArray<Step> = [{ dark: false }, { eval: "document.documentElement.classList.toggle('dark', false), 'noop'" }];
  const shots = (name: string): ReadonlyArray<Step> => [...dark, { sleep: 450 }, { screenshot: path.join(shotsDir, `${name}-dark.png`) }, ...light, { sleep: 450 }, { screenshot: path.join(shotsDir, `${name}-light.png`) }, ...dark];
  const rowsReady = `document.querySelectorAll('[data-testid=roster-row]').length >= 3 && [...document.querySelectorAll('[data-testid=roster-status-line]')].every((line) => line.textContent.trim() !== '') && [...document.querySelectorAll('[data-testid=roster-row]')].some((row) => row.getAttribute('data-status') === 'needs-you')`;
  const settle = (selector: string, ms = 1_500): ReadonlyArray<Step> => [{ waitFor: selector }, ...dark, { sleep: ms }];
  const screen = (label: string, url: string, selector: string, extra: ReadonlyArray<Step> = []): ReadonlyArray<Step> => [{ goto: url }, ...settle(selector), ...extra, count(`count:${label}`), state(label), ...shots(label)];
  // The panel's Advanced tab, where its Permissions row names the level (the panel opens on Details).
  const toAdvanced = (scope: string): ReadonlyArray<Step> => [{ waitFor: `${scope} [data-testid=bot-panel-tab-advanced]` }, { click: `${scope} [data-testid=bot-panel-tab-advanced]` }, { waitFor: `${scope} [data-testid=advanced-permissions]` }];
  // The panel opened from the header's pill and read (its Advanced › Permissions row names the level),
  // then closed again, so the next resting screen opens with it closed. A phone's is the bottom sheet.
  const panelPeek = (label: string, phone: boolean): ReadonlyArray<Step> =>
    phone
      ? [{ click: "[data-testid=chat-phone-header] [data-testid=chat-pill-toggle]" }, ...toAdvanced("[data-testid=details-drawer]"), { sleep: 900 }, state(label), { click: "[data-testid=details-drawer] [data-testid=sheet-done]" }, { sleep: 700 }]
      : [{ click: "[data-testid=chat-pill-toggle]" }, ...toAdvanced("[data-testid=details-pane]"), { sleep: 700 }, state(label), { click: "[data-testid=chat-pill-toggle]" }, { sleep: 600 }];

  const browse = (label: string, steps: ReadonlyArray<Step>): Map<string, unknown> => {
    const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
    if (!link) throw new Error("no pairing link");
    const file = path.join(scratch, `steps-${label}.json`);
    fs.writeFileSync(file, JSON.stringify([{ goto: link }, { waitFor: "[data-testid=app-shell]" }, { sleep: 1500 }, { viewport: [1440, 900] }, ...steps]), { mode: 0o600 });
    let report: Report;
    try {
      report = JSON.parse(execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--steps", file, "--timeout", "60000", "--fine-pointer"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })) as Report;
    } catch (error) {
      const stdout = (error as { stdout?: string }).stdout;
      report = stdout ? (JSON.parse(stdout) as Report) : { error: String(error) };
    }
    check(`${label}: the browser run finished with no page errors`, !report.error && (report.pageErrors ?? []).length === 0, report.error ?? report.pageErrors);
    const seen = new Map<string, unknown>();
    for (const value of report.evals ?? []) {
      if (typeof value !== "string" || !value.startsWith('{"label"')) continue;
      const parsed = JSON.parse(value) as { label: string; value: unknown };
      seen.set(parsed.label, parsed.value);
    }
    fs.writeFileSync(path.join(shotsDir, `seen-${label}.json`), JSON.stringify(Object.fromEntries(seen), null, 2));
    return seen;
  };

  if (values["m5b-before"]) {
    const countAll = (label: string, root: string) => json(label, `return (${countAtoms.toString()})(${JSON.stringify(root)}, true);`);
    const old = browse("m5b-before", [
      { goto: `${web}/welcome` },
      { waitFor: "[data-testid=readiness]" },
      ...dark,
      { sleep: 2_500 },
      countAll("count:setup-1440", "[data-testid=main-pane]"),
      ...shots("m5b-before-get-ready-1440"),
      { goto: `${web}/settings` },
      { waitFor: "[data-testid=settings]" },
      { sleep: 2_000 },
      countAll("count:settings-all-1440", "[data-testid=main-pane]"),
      json("settings-sections", "return document.querySelectorAll('[data-testid=settings] nav a').length;"),
      { goto: `${web}/bots/new` },
      { waitFor: "[data-testid=template-gallery]" },
      { sleep: 1_200 },
      countAll("count:new-bot-1440", "[data-testid=main-pane]"),
      { goto: `${web}/bots/new/inbox-triage` },
      { waitFor: "[data-testid=new-bot-form]" },
      { sleep: 1_200 },
      countAll("count:customize-1440", "[data-testid=main-pane]"),
    ]);
    const counts = Object.fromEntries([...old.entries()].filter(([label]) => label.startsWith("count:")).map(([label, value]) => [label.slice(6), value]));
    fs.writeFileSync(path.join(out, "counts-m5b-before.json"), JSON.stringify({ ...counts, settingsSections: old.get("settings-sections") ?? null }, null, 2));
    for (const [label, value] of Object.entries(counts)) say(`count ${label}: ${(value as { total: number }).total}`);
    throw Object.assign(new Error("before"), { before: true });
  }

  // ---- the resting screens: shots and counts (before and after) --------------------------------
  const rest = browse("rest", [
    { goto: `${web}/` },
    { waitFor: "[data-testid=roster-row]" },
    waitUntil(rowsReady, 30_000),
    ...dark,
    { sleep: 1_500 },
    count("count:home-1440"),
    state("home-1440"),
    ...shots("01-home-1440"),
    ...screen("chat-idle-1440", `${web}/bots/${INBOX}`, "[data-testid=composer-input]"),
    ...panelPeek("chat-idle-1440:panel", false),
    ...screen("chat-approval-1440", `${web}/bots/${SCOUT}`, "[data-testid=approval-card]"),
    ...panelPeek("chat-approval-1440:panel", false),
    ...screen("chat-handoff-1440", `${web}/bots/${CHIEF}`, "[data-testid=handoff-card]"),
    // The Bot panel, every element down its whole scroll (simplify §0 counted ~19; its hero over three
    // tabs, Details shown), then its Advanced tab (the level), then closed again.
    { click: "[data-testid=chat-pill-toggle]" },
    { waitFor: "[data-testid=details-pane] [data-testid=bot-panel-tabs]" },
    { sleep: 1_200 },
    json("count:panel-full-1440", `return (${countAtoms.toString()})("[data-testid=details-pane]", true);`),
    ...shots("08b-panel-full-1440"),
    ...toAdvanced("[data-testid=details-pane]"),
    { sleep: 500 },
    state("chat-handoff-1440:panel"),
    { click: "[data-testid=chat-pill-toggle]" },
    { sleep: 600 },
    { viewport: [390, 844] },
    { goto: `${web}/` },
    { waitFor: "[data-testid=roster-row]" },
    waitUntil(rowsReady, 30_000),
    ...dark,
    { sleep: 1_200 },
    count("count:home-390"),
    state("home-390"),
    ...shots("05-home-390"),
    ...screen("chat-approval-390", `${web}/bots/${SCOUT}`, "[data-testid=approval-card]"),
    ...panelPeek("chat-approval-390:panel", true),
    ...screen("chat-idle-390", `${web}/bots/${INBOX}`, "[data-testid=composer-input]"),
    ...panelPeek("chat-idle-390:panel", true),
    ...screen("chat-handoff-390", `${web}/bots/${CHIEF}`, "[data-testid=handoff-card]"),
    ...panelPeek("chat-handoff-390:panel", true),
  ]);
  type Count = { readonly total: number; readonly items: ReadonlyArray<{ kind: string; text: string }> };
  const counts = Object.fromEntries([...rest.entries()].filter(([label]) => label.startsWith("count:")).map(([label, value]) => [label.slice(6), value as Count]));
  fs.writeFileSync(path.join(out, BEFORE ? "counts-before.json" : "counts-after.json"), JSON.stringify(counts, null, 2));
  for (const [label, value] of Object.entries(counts)) say(`count ${label}: ${value.total}`);
  if (BEFORE) {
    say(`before: shots in ${shotsDir}, counts in ${path.join(out, "counts-before.json")}`);
    throw Object.assign(new Error("before"), { before: true });
  }

  // ---- 1-4 at rest, from the resting run ------------------------------------------------------
  type State = ReturnType<typeof pageState>;
  const at = (label: string) => (rest.get(label) ?? null) as State | null;
  const home = at("home-1440");
  check("1: Home on a computer opens a Bot's chat (no Home page), its panel closed, the pill and the header's circle unpressed", home !== null && home.path.startsWith("/bots/") && !home.pane && JSON.stringify(home.toggles) === '["false","false"]', home && { path: home.path, pane: home.pane, toggles: home.toggles });
  check("2: Home shows no server card, no project/chat counts, no plan line and no ⌘K hint", home !== null && !home.serverDetails && !home.homeCounts && !home.projectsText && !home.homePlan && !home.kbdHint, home && { server: home.serverDetails, counts: home.homeCounts, plan: home.homePlan, kbd: home.kbdHint });
  check("4: Home opens a Bot when there are Bots: no picker and no empty state", home !== null && home.homeEmpty === null, home?.homeEmpty);
  check("2: the theme button is gone from the footer", home?.themeToggle === 0, home?.themeToggle);
  check("4: the footer is your avatar and name and the Connect apps plug (shell design §2: Settings is the avatar's menu; Hidden Bots has nothing to show)", home !== null && home.accountRow && home.connectApps && !home.settingsGear && !home.hiddenFooter, home && { footer: home.footer, gear: home.settingsGear, hidden: home.hiddenFooter, apps: home.connectApps });
  check("4: the account row is one line while all is well (no 'No plan meter', no green dot)", home !== null && !/No plan meter/.test(home.accountRowText) && !home.healthDot, home && { text: home.accountRowText, dot: home.healthDot });
  check("4: no section heading until you make sections", home?.headings.length === 0, home?.headings);
  check("4: no colour dot in the roster but unread", (home?.dots ?? ["?"]).every((dot) => dot === "unread"), home?.dots);
  // calm-ui §1.1: the state is the face's badge, named in words by the line and the row's accessible name (never colour alone).
  const badged = (value: State | null, slug: string, words: RegExp) => value?.rows[slug]?.badge === "needs-you" && words.test(value.rows[slug]?.label ?? "") && (value.rows[slug]?.line ?? "") !== "";
  check("4/S1: needs-you is the face's badge, said in words by the row's name and line: Research Scout (approval), Chief of Staff (handoff); Inbox Triage none", badged(home, SCOUT, /needs you/i) && badged(home, CHIEF, /needs you/i) && /handoff/i.test(home!.rows[CHIEF]!.line) && home!.rows[INBOX]?.badge === null, home?.rows);
  check("4: a row at rest shows no status word, tag or dot, only its time (calm-ui §1.1, shell design §1)", Object.values(home?.rows ?? { none: { extras: 1 } }).every((row) => row.extras === 0), home?.rows);
  const idleChat = at("chat-idle-1440");
  check("1: a Bot's chat opens with the Bot panel closed, the header's pill and circle (unpressed) open it", idleChat !== null && !idleChat.pane && JSON.stringify(idleChat.toggles) === '["false","false"]', idleChat && { pane: idleChat.pane, toggles: idleChat.toggles });
  // G2 (shell design §3): the header is the Bot's face and name (the title menu's button) and the toggle; no pill, no shield.
  // Shell design §3 (Grok): a home chat's header is the Bot's face and name in a pill that opens its panel, and the panel's round toggle; Share is the panel's; no shield.
  const headerOk = (value: State | null, name: string) => value !== null && !value.header.pill && value.header.access === 0 && value.header.name === name && value.header.pillLabel === `${name}: show panel` && !value.header.share && value.header.titleLabel === null;
  check("3: the header is the Bot's face and name in a pill that opens its panel ('Inbox Triage: show panel'), no Share (the panel's); no shield", headerOk(idleChat, "Inbox Triage"), idleChat?.header);
  // shell design §5: the safety line is the panel's foot, in words while the Bot simply asks first too;
  // its tooltip and accessible name say what it means (the words count rules once one acts: S3/S4 below).
  // v07 (permissions-v07.md): the panel's Advanced › Permissions row says the Bot's level in words. (Its
  // old hover title and data-level went with the Details tab's Permissions row; what asks is the
  // Permissions page's radio rows, checked in bot-panel-e2e.)
  const footSafety = (value: State | null) => value?.safety.length === 1 && value.safety[0]!.inPane && value.safety[0]!.text === "Asks for important things";
  check("3/S4: Inbox Triage's panel says its permission level in words ('Asks for important things', Advanced › Permissions)", footSafety(at("chat-idle-1440:panel")), at("chat-idle-1440:panel")?.safety);
  check("2: at rest no status word, no 'Idle', no Computer link", idleChat !== null && idleChat.chatStatus.length === 0 && !idleChat.idleWord && idleChat.computerLinks === 0, idleChat && { status: idleChat.chatStatus, idle: idleChat.idleWord, computer: idleChat.computerLinks });
  check("2: nothing says 'coming soon'; the composer has no approval-mode menu and no model chip (a Bot's model is its own: calm-ui §1.6)", idleChat !== null && idleChat.soon === 0 && !idleChat.modeChip && !idleChat.modelChip, idleChat && { soon: idleChat.soon, mode: idleChat.modeChip, model: idleChat.modelChip });
  const approval = at("chat-approval-1440");
  check("S1: the pending approval shows in view, with the header face's 'Needs you' badge and the roster's", approval?.approval.length === 1 && approval.approval[0]!.inView && JSON.stringify(approval.chatStatus) === '["Needs you"]' && badged(approval, SCOUT, /needs you/i), approval && { cards: approval.approval, status: approval.chatStatus, row: approval.rows[SCOUT] });
  check("S1: …and the tab title counts it", /^\(\d+\) /.test(approval?.title ?? ""), approval?.title);
  const denyOf = (value: State | null) => value?.approval[0]?.deny[0];
  check("S2: Deny is a visible button on the card, never in a menu (1440)", denyOf(approval)?.visible === true && denyOf(approval)?.inMenu === false && !denyOf(approval)?.disabled && approval!.approval[0]!.allow[0]?.visible === true, approval?.approval[0]);
  check("S3: no Always allow here without its exact scope", (approval?.approval[0]?.always ?? []).every((entry) => /^Saves a rule for exactly: ./.test(entry.title ?? "")), approval?.approval[0]?.always);
  check("3/S4: …its panel says 'Asks for important things' too", footSafety(at("chat-approval-1440:panel")) && headerOk(approval, "Research Scout"), { safety: at("chat-approval-1440:panel")?.safety, header: approval?.header });
  const handoff = at("chat-handoff-1440");
  const card = handoff?.handoff.find((entry) => entry.state !== "done") ?? null;
  const action = (name: string) => card?.actions.find((entry) => entry.action === name) ?? null;
  check("S3: Always allow is no button beside Send once: it waits in \"⋯\" (its scoped label is checked below)", action("always") === null && card?.menus === 1, card && { actions: card.actions, menus: card.menus });
  check("S2: Don't send is a visible button beside Send once, never in a menu", action("decline")?.visible === true && action("decline")?.inMenu === false && action("send")?.visible === true, card?.actions);
  check("3/S4: Chief's panel says 'Asks for important things'", footSafety(at("chat-handoff-1440:panel")) && headerOk(handoff, "Chief of Staff"), { safety: at("chat-handoff-1440:panel")?.safety, header: handoff?.header });
  check("S1: a handoff waiting on you badges Chief's header face 'Needs you'", JSON.stringify(handoff?.chatStatus) === '["Needs you"]', handoff?.chatStatus);
  // shell design §4: the panel is the face and name over Details (Waiting for you only when something
  // does, Routines, Works with, Library), Computer and Advanced (the settings). Suggested, the Voice
  // row, the Details tab's Permissions row and its Recent receipts are gone (no replacement for
  // Suggested); the lists (Memory, Files, Chats) and the editors are sub-pages, not mounted at rest.
  const MOVED = ["details-more", "details-identity", "details-computer", "details-usage", "details-notifications", "details-rules", "details-what", "details-asks-first", "details-apps", "details-safety", "details-suggested", "details-voice", "permissions-row", "details-recent", "details-memory", "details-files", "details-chats"];
  const chiefPanel = at("chat-handoff-1440:panel");
  check(
    "1: the panel is the Bot's face and name over its tabs: Details (Routines, even before a routine; Works with: Model and Apps; Library: Files) and Advanced (Profile, Memory, Permissions, Saved rules…); no Suggested, Voice, Permissions row, Recent, More, or the lists themselves (they are sub-pages)",
    chiefPanel !== null && chiefPanel.panelSections !== null && ["bot-panel-hero", "bot-panel-tabs", "details-routines", "details-works-with", "works-with-model", "works-with-apps", "details-library", "library-files", "advanced-profile", "advanced-memory", "advanced-permissions", "advanced-rules"].every((id) => chiefPanel.panelSections!.includes(id)) && !chiefPanel.panelSections.some((id) => MOVED.includes(id)) && (chiefPanel.screen === null || (chiefPanel.screen.state === "off" && /Computer is off/.test(chiefPanel.screen.text))),
    { sections: chiefPanel?.panelSections, screen: chiefPanel?.screen },
  );
  check("1: …nothing needs you in Inbox Triage's panel, so no Needs you row", at("chat-idle-1440:panel")?.panelSections?.includes("details-needs-you") === false, at("chat-idle-1440:panel")?.panelSections);
  const phoneHome = at("home-390");
  check("4: the phone home has one search (the field), not an icon too", phoneHome !== null && !phoneHome.phoneSearchIcon && phoneHome.phoneSearchEntry, phoneHome && { icon: phoneHome.phoneSearchIcon, field: phoneHome.phoneSearchEntry });
  check("4/S1: the phone home badges the Bots that need you, said in words by the row's name and line", Object.entries(phoneHome?.rows ?? {}).some(([slug]) => badged(phoneHome, slug, /needs you/i)) && Object.values(phoneHome?.rows ?? { none: { extras: 1 } }).every((row) => row.extras === 0), phoneHome?.rows);
  for (const label of ["chat-idle-390", "chat-approval-390", "chat-handoff-390"]) {
    const value = at(label);
    check(`3/S4: ${label}: the phone's Bot sheet says 'Asks for important things'; the header is Back and the Bot's pill (the panel's toggle)`, footSafety(at(`${label}:panel`)) && value !== null && value.header.back && value.header.phonePillInView && !value.header.pill && value.header.access === 0 && JSON.stringify(value.toggles) === '["false"]', { safety: at(`${label}:panel`)?.safety, header: value?.header, toggles: value?.toggles });
    check(`2: ${label}: nothing says 'coming soon', no Computer button`, value !== null && value.soon === 0 && value.computerLinks === 0, value && { soon: value.soon, computer: value.computerLinks });
  }
  const phoneApproval = at("chat-approval-390");
  check("S2: Deny is a visible button on the phone too", denyOf(phoneApproval)?.visible === true && denyOf(phoneApproval)?.inMenu === false, phoneApproval?.approval[0]);

  // ---- the panel: closed by default, Bot routes only, the toggle and ⌘\ ----------------------
  const backslash = key("Backslash", "\\");
  // Bots have a computer only where the launcher runs one (503 "computer_off" otherwise). Right after a
  // browser run a pooled socket can be dead once (status 0): ask again.
  let computerStatus = await control.computer.status(INBOX);
  for (let tries = 0; tries < 3 && !computerStatus.ok && computerStatus.status === 0; tries += 1) computerStatus = await control.computer.status(INBOX);
  const computerHere = computerStatus.ok;
  const panel = browse("panel", [
    { goto: `${web}/bots/${INBOX}` },
    ...settle("[data-testid=composer-input]"),
    state("panel-closed"),
    // From the keyboard: Enter on the focused toggle opens it, and the focus moves to the panel's toggle; again closes it.
    // A keyboard activation is a click with detail 0 on the focused button, which element.click()
    // makes (browser.mjs's press sends Enter without a key code, so it activates nothing).
    { eval: "document.querySelector('[data-testid=chat-pill-toggle]')?.focus(), 'noop'" },
    { eval: "document.activeElement?.click(), 'noop'" },
    { waitFor: "[data-testid=details-pane]" },
    { sleep: 500 },
    state("panel-enter-open"),
    { eval: "document.activeElement?.click(), 'noop'" },
    { sleep: 600 },
    state("panel-enter-closed"),
    // (The ⌄ chats menu by the Bot's name in its panel is gone: the chats menu is a side chat's title, below.)
    { eval: "(() => { if (!document.querySelector('[data-testid=details-pane]')) document.querySelector('[data-testid=chat-pill-toggle]')?.click(); return 'noop'; })()" },
    { waitFor: "[data-testid=details-pane]" },
    { sleep: 900 },
    state("panel-open"),
    count("count:panel-open-1440"),
    ...shots("08-panel-open-1440"),
    // Its settings are the Advanced tab (no "{Name} settings" modal): Profile opens the edit form in the
    // panel, its Back comes back to the tab, the chat beside it all along.
    { click: "[data-testid=details-pane] [data-testid=bot-panel-tab-advanced]" },
    { waitFor: "[data-testid=details-pane] [data-testid=advanced-profile]" },
    { sleep: 1_000 },
    state("bot-settings-1440"),
    ...shots("08c-bot-settings-1440"),
    { click: "[data-testid=advanced-profile]" },
    { waitFor: "[data-testid=bot-panel-subpage][data-page=profile] [data-testid=edit-bot-form]" },
    { sleep: 800 },
    state("bot-settings-profile-1440"),
    { click: "[data-testid=panel-back]" },
    waitUntil("!document.querySelector('[data-testid=bot-panel-subpage]') && document.querySelector('[data-testid=composer-input]')", 10_000),
    { sleep: 700 },
    state("bot-settings-closed"),
    // The panel's Computer page (the old Bot settings › Computer link).
    ...(computerHere ? [{ goto: `${web}/bots/${INBOX}/edit?section=computer` }, { waitFor: "[data-testid=bot-panel-subpage][data-page=computer] [data-testid=bot-settings-computer]" }, { sleep: 1_000 }, state("bot-settings-computer-1440")] : []),
    { goto: `${web}/bots/${INBOX}` },
    ...settle("[data-testid=details-pane]", 1_000),
    // Its Close, then ⌘\ opens and closes it.
    { click: "[data-testid=details-close]" },
    { sleep: 600 },
    state("panel-x-closed"),
    backslash,
    { waitFor: "[data-testid=details-pane]" },
    { sleep: 400 },
    backslash,
    { sleep: 600 },
    state("panel-key-closed"),
    backslash,
    { waitFor: "[data-testid=details-pane]" },
    { sleep: 400 },
    { goto: `${web}/bots/${INBOX}` },
    ...settle("[data-testid=composer-input]", 1_200),
    state("panel-reloaded"),
    { goto: `${web}/` },
    ...settle("[data-testid=roster-row]", 1_000),
    state("panel-home"),
    { goto: `${web}/bots/new` },
    ...settle("[data-testid=main-pane]", 1_000),
    state("panel-new-bot"),
    backslash,
    { sleep: 500 },
    state("panel-new-bot-key"),
    { goto: `${web}/settings` },
    ...settle("[data-testid=settings]", 1_000),
    state("panel-settings"),
    // A side chat: "+" in the panel's Chats (the old Chats link opens it; its row shows from two chats),
    // then its header, its panel's level, and its title's chats menu.
    { goto: `${web}/bots/${INBOX}/edit?section=chats` },
    ...settle("[data-testid=bot-panel-subpage][data-page=chats] [data-testid=chat-new]", 1_200),
    { click: "[data-testid=bot-panel-subpage][data-page=chats] [data-testid=chat-new]" },
    waitUntil("location.pathname.includes('/chats/')", 20_000),
    ...settle("[data-testid=composer-input]", 1_500),
    { eval: "sessionStorage.setItem('e2e:side', location.pathname), 'noop'" },
    { eval: "(() => { if (!document.querySelector('[data-testid=details-pane]')) document.querySelector('[data-testid=chat-pill-toggle], [data-testid=details-toggle]')?.click(); return 'noop'; })()" },
    ...toAdvanced("[data-testid=details-pane]"),
    { sleep: 600 },
    state("side-chat-1440"),
    ...shots("09-side-chat-1440"),
    { click: "[data-testid=chat-header] [data-testid=chat-title]" },
    { waitFor: "[data-testid=title-menu]" },
    { sleep: 500 },
    state("title-menu-1440"),
    ...shots("08a-title-menu-1440"),
    { press: "Escape" },
    { sleep: 500 },
    state("title-menu-closed"),
    backslash,
    { sleep: 600 },
    state("panel-closed-again"),
    // A tablet (768-979, shell design §4; from 980 the panel is a column): T3's right sheet, opened by ⌘\, closed by Done.
    { viewport: [900, 768] },
    // A touch tablet: Done is a 44px target under a finger.
    { touch: true },
    { goto: `${web}/bots/${INBOX}` },
    ...settle("[data-testid=composer-input]", 1_200),
    state("tablet-closed"),
    backslash,
    { waitFor: "[data-testid=details-drawer]" },
    { sleep: 700 },
    state("tablet-open"),
    ...shots("10-panel-tablet-900"),
    { click: "[data-testid=sheet-done]" },
    { sleep: 900 },
    state("tablet-done"),
    { touch: false },
    // Opened by a pointer: the sheet focuses the gear, with no ring until a key is pressed (review G2).
    { click: "[data-testid=chat-pill-toggle]" },
    { waitFor: "[data-testid=details-drawer]" },
    { sleep: 900 },
    state("tablet-pointer"),
    ...shots("10b-panel-tablet-pointer-900"),
    { click: "[data-testid=sheet-done]" },
    { sleep: 900 },
    // A phone: the pill opens the Bot sheet (a phone has no title menu any more: it was the panel's ⌄
    // by the name); the side chat's header.
    { viewport: [390, 844] },
    { goto: `${web}/bots/${INBOX}` },
    ...settle("[data-testid=composer-input]", 1_200),
    { click: "[data-testid=chat-phone-header] [data-testid=chat-pill-toggle]" },
    { waitFor: "[data-testid=details-drawer]" },
    ...toAdvanced("[data-testid=details-drawer]"),
    { sleep: 900 },
    state("phone-sheet"),
    ...shots("11-bot-sheet-390"),
    { click: "[data-testid=details-drawer] [data-testid=sheet-done]" },
    { sleep: 700 },
    { eval: "location.assign(sessionStorage.getItem('e2e:side') ?? '/'), 'noop'" },
    ...settle("[data-testid=composer-input]", 1_500),
    state("side-chat-390"),
    ...shots("12-side-chat-390"),
    { click: "[data-testid=chat-phone-header] [data-testid=chat-pill-toggle]" },
    ...toAdvanced("[data-testid=details-drawer]"),
    { sleep: 900 },
    state("side-chat-390:panel"),
    { click: "[data-testid=details-drawer] [data-testid=sheet-done]" },
    { sleep: 700 },
    // The account sheet: the theme once; readiness only while something needs you.
    { goto: `${web}/` },
    ...settle("[data-testid=account-sheet-button]", 1_000),
    { click: "[data-testid=account-sheet-button]" },
    { waitFor: "[data-testid=account-sheet-rows]" },
    { sleep: 800 },
    state("account-sheet-390"),
    ...shots("13-account-sheet-390"),
    { viewport: [1440, 900] },
    { goto: `${web}/` },
    ...settle("[data-testid=account-button]", 1_000),
    { click: "[data-testid=account-button]" },
    { waitFor: "[data-testid=account-popover]" },
    { sleep: 700 },
    state("account-popover-1440"),
    ...shots("14-account-popover-1440"),
  ]);
  const p = (label: string) => (panel.get(label) ?? null) as State | null;
  check("1: the header's toggle opens the Bot panel (the pill and the circle pressed); the panel has Close and its settings tab (Advanced), no toggle of its own", p("panel-closed")?.pane === false && JSON.stringify(p("panel-closed")?.toggles) === '["false","false"]' && p("panel-open")?.pane === true && JSON.stringify(p("panel-open")?.toggles) === '["true","true"]' && p("panel-open")?.paneToggles === 0 && p("panel-open")?.panelHeader.close === true && p("panel-open")?.panelHeader.gear.length === 1 && p("panel-open")?.panelHeader.gear[0]?.label === "Advanced", { closed: p("panel-closed")?.toggles, open: p("panel-open")?.toggles, inPanel: p("panel-open")?.paneToggles, header: p("panel-open")?.panelHeader });
  check(
    "1: from the keyboard, Enter on the pill opens the panel (the focus stays on it, pressed, 'Inbox Triage: hide panel'); Enter again closes it",
    p("panel-enter-open")?.pane === true && p("panel-enter-open")?.focused === "Inbox Triage: hide panel" && p("panel-enter-open")?.focusedPressed === "true" && p("panel-enter-closed")?.pane === false && p("panel-enter-closed")?.focused === "Inbox Triage: show panel" && p("panel-enter-closed")?.focusedPressed === "false",
    { open: p("panel-enter-open") && { pane: p("panel-enter-open")!.pane, focused: p("panel-enter-open")!.focused, pressed: p("panel-enter-open")!.focusedPressed }, closed: p("panel-enter-closed") && { pane: p("panel-enter-closed")!.pane, focused: p("panel-enter-closed")!.focused, pressed: p("panel-enter-closed")!.focusedPressed } },
  );
  // The chats menu is a side chat's title now (the ⌄ by the Bot's name in its panel is gone).
  const menu = p("title-menu-1440")?.titleMenu ?? null;
  check(
    "1/3: a side chat's title opens the chats menu: Home chat first, the side chat (current), New chat, All chats…; Esc closes the menu, not the panel",
    p("title-menu-1440")?.pane === true && menu !== null && menu.chats[0]?.home === true && menu.chats[0]?.current === false && menu.chats.some((chat) => chat.current) && menu.newChat && menu.allChats && p("title-menu-closed")?.pane === true && p("title-menu-closed")?.titleMenu === null,
    { pane: p("title-menu-1440")?.pane, menu, after: p("title-menu-closed")?.pane },
  );
  const settingsOpen = p("bot-settings-1440")?.botSettings ?? null;
  const profileOpen = p("bot-settings-profile-1440")?.botSettings ?? null;
  // Bots have a computer only where the launcher has one (v0.7 §0: nothing unbuilt on offer); not on every host.
  say(`a Bot's computer on this host: ${computerHere ? "yes" : "no (no Computer row, title-menu place or screen)"}`);
  const ADVANCED_ROWS = ["profile", "instructions", "memory", "skills", "helpers", "pages", "permissions", "rules", "folder", ...(computerHere ? ["computer"] : []), "notifications", "voice", "sidebar"];
  check(
    "1: the panel's Advanced tab is its settings, beside the chat (no modal): Profile, Instructions, Memory, Skills, Helpers, Pages, Permissions, Saved rules, Its folder, (Computer,) Notifications, Read replies aloud, In the sidebar; Profile opens the edit form in the panel, titled, with Back",
    settingsOpen !== null && !settingsOpen.inModal && settingsOpen.tab === "advanced" && settingsOpen.page === null && JSON.stringify(settingsOpen.rows) === JSON.stringify(ADVANCED_ROWS) && p("bot-settings-1440")?.path === `/bots/${INBOX}` && profileOpen !== null && profileOpen.page === "profile" && profileOpen.title === "Profile" && profileOpen.back && profileOpen.editForm && !profileOpen.inModal && p("bot-settings-profile-1440")?.path === `/bots/${INBOX}`,
    { path: p("bot-settings-1440")?.path, settings: settingsOpen, profile: profileOpen },
  );
  check("1: …its Back comes back to the Advanced tab, on the chat", p("bot-settings-closed")?.path === `/bots/${INBOX}` && p("bot-settings-closed")?.botSettings?.page === null && p("bot-settings-closed")?.botSettings?.tab === "advanced", { path: p("bot-settings-closed")?.path, settings: p("bot-settings-closed")?.botSettings });
  check("1: the panel's Close closes it; ⌘\\ closes it too, and a stored 'open' survives a reload", p("panel-x-closed")?.pane === false && p("panel-key-closed")?.pane === false && p("panel-reloaded")?.pane === true, { x: p("panel-x-closed")?.pane, key: p("panel-key-closed")?.pane, reloaded: p("panel-reloaded")?.pane });
  check("1: / opens a Bot's chat with the panel as stored (open); New Bot and Settings have no panel and no toggle, even with it stored open (and ⌘\\ does nothing there)", p("panel-home")?.path.startsWith("/bots/") === true && p("panel-home")?.pane === true && ["panel-new-bot", "panel-new-bot-key", "panel-settings"].every((label) => p(label)?.pane === false && p(label)?.toggles.length === 0), ["panel-home", "panel-new-bot", "panel-new-bot-key", "panel-settings"].map((label) => [label, p(label)?.path, p(label)?.pane, p(label)?.toggles]));
  // The row opens the Bot's own Computer page, off by default.
  if (computerHere) check("2: the panel's Computer page is its own page, and says Off (a Bot's computer is off by default)", p("bot-settings-computer-1440")?.botSettings?.page === "computer" && typeof p("bot-settings-computer-1440")?.computerRow === "string" && /^Computer\s*Computer\s*Off/.test(p("bot-settings-computer-1440")!.computerRow!), p("bot-settings-computer-1440")?.computerRow);
  else check("2: no computer here, so no Computer row is on offer in Advanced", settingsOpen !== null && !settingsOpen.rows.includes("computer"), settingsOpen?.rows);
  const side = p("side-chat-1440");
  check("3: a side chat's header is a breadcrumb: the Bot's name (back to its home chat) › the chat's title (the title menu)", side?.path.includes("/chats/") === true && side.header.sideHome === "Inbox Triage" && side.header.sideTitle !== null && !side.header.pill && side.header.access === 0, { path: side?.path, header: side?.header });
  check("3/S4: a side chat's panel says 'Asks for important things' (1440)", side?.path.includes("/chats/") === true && footSafety(side), { path: side?.path, safety: side?.safety });
  check("3/S4: …and on a phone (its Bot sheet)", p("side-chat-390")?.path.includes("/chats/") === true && p("side-chat-390")!.header.back && footSafety(p("side-chat-390:panel")), { path: p("side-chat-390")?.path, header: p("side-chat-390")?.header, safety: p("side-chat-390:panel")?.safety });
  const places = JSON.stringify(computerHere ? ["memory", "files", "computer"] : ["memory", "files"]);
  // (A phone has no title menu any more: only the desktop's is checked.)
  check(`1: the chats menu opens ${computerHere ? "Memory, Files and Computer" : "Memory and Files (no computer here)"}`, JSON.stringify(menu?.places) === places, { desktop: menu?.places });
  check("1: a tablet opens the panel as T3's right sheet with ⌘\\, Done closes it; closed by default", p("tablet-closed")?.drawer === false && p("tablet-open")?.drawer === true && p("tablet-done")?.drawer === false && p("tablet-open")?.panelHeader.gear.length === 1, { closed: p("tablet-closed")?.drawer, open: p("tablet-open")?.drawer, done: p("tablet-done")?.drawer, gear: p("tablet-open")?.panelHeader.gear });
  {
    // A ring is a solid 0 0 0 Npx shadow (Tailwind's ring); the button's soft drop shadow isn't one.
    const ringless = (look: State["panelLook"] | undefined) => {
      if (look === null || look === undefined) return false;
      if (!look.gearRing || look.gearRing === "none") return true;
      const shadows = look.gearRing.split(/,(?![^(]*\))/).map((part) => part.trim());
      return !shadows.some((shadow) => {
        // The colour as Chrome computes it: rgb(…), or color(srgb r g b / a) for the theme's color-mix() ring.
        const color = /[a-z]+\(([^)]*)\)/.exec(shadow)?.[1] ?? "";
        const transparent = /(?:\/|^[^,]*,[^,]*,[^,]*,)\s*0(?:\.0*)?%?\s*$/.test(color);
        const lengths = shadow.replace(/[a-z]+\([^)]*\)/, "").trim().split(/\s+/).map((value) => Number.parseFloat(value));
        return !transparent && lengths[0] === 0 && lengths[1] === 0 && lengths[2] === 0 && (lengths[3] ?? 0) > 0;
      });
    };
    check("look: a tablet sheet a pointer opened shows no focus ring (on whatever in it has the focus)", ringless(p("tablet-pointer")?.panelLook), p("tablet-pointer")?.panelLook);
    for (const [label, name] of [["1440", "panel-open"], ["390", "phone-sheet"]] as const) {
      const look = p(name)?.panelLook;
      const spread = (values: ReadonlyArray<number | null>) => (values.length === 0 || !values.every((value) => value !== null) ? 99 : Math.max(...values) - Math.min(...values));
      check(`look ${label}: the panel's groups share one left edge (their labels, and their cards)`, (look?.edges.labels.length ?? 0) >= 2 && spread(look!.edges.labels) <= 1 && spread(look!.edges.cards) <= 1, look?.edges);
      check(`look ${label}: the panel's group labels are quiet (≤13.5px, not bold)`, (look?.headingSize ?? 99) <= 13.5 && (look?.headingWeight ?? 999) < 600, look && { size: look.headingSize, weight: look.headingWeight });
    }
  }
  check("1: a touch tablet's Done is a 44px target", (p("tablet-open")?.doneHeight ?? 0) >= 44, p("tablet-open")?.doneHeight);
  // Dropped: "a phone's name opens its chats as a bottom sheet" (a phone's chats menu was the panel's ⌄ by the name, gone).
  check("1: a phone opens the Bot sheet from the pill: the name, its settings tab (Advanced) and Done, the level in words", p("phone-sheet")?.drawer === true && p("phone-sheet")?.panelHeader.sheetName === "Inbox Triage" && p("phone-sheet")?.panelHeader.gear.length === 1 && p("phone-sheet")?.panelHeader.done === true && footSafety(p("phone-sheet")), { drawer: p("phone-sheet")?.drawer, header: p("phone-sheet")?.panelHeader, safety: p("phone-sheet")?.safety });
  const sheet = p("account-sheet-390");
  const popover = p("account-popover-1440");
  check("2: the account menu shows no server version (no plumbing)", popover?.accountHost !== null && popover?.accountHost !== undefined && !/server \d|nightly/.test(popover.accountHost), popover?.accountHost);
  check("2: the account menu has no plan card; one Usage row opens the usage figure", popover?.accountPlanCard === false && sheet?.accountPlanCard === false && /^Usage/.test(popover?.accountProviders ?? ""), { popover: popover?.accountProviders, sheet: sheet?.accountProviders });
  check("2: no theme control in the account menu or sheet, nor at rest (it is Settings › General's, check 9)", popover?.appearance === 0 && popover.themeToggle === 0 && sheet?.appearance === 0 && sheet.themeToggle === 0 && home?.appearance === 0, { popover: popover?.appearance, sheet: sheet?.appearance, home: home?.appearance, toggle: popover?.themeToggle });
  // S5 (v07): a computer's Home is a Bot's chat (no Home page, so no Home banner, shell-s1): a red
  // sandbox is the account menu's "Finish setting up" row (to setup's screen, which names it: check 7)
  // and the phone home's row, outside Settings.
  const phoneHomeReady = at("home-390")?.readiness ?? [];
  check(
    `S5: the sandbox is ${sandboxRed ? "red, and the account menu and the phone home say to finish setting up, outside Settings" : "green here; nothing says to finish setting up"}`,
    sandboxRed === null ? false : sandboxRed ? popover?.accountReadiness === true && phoneHomeReady.length === 1 && /Finish setting up/.test(phoneHomeReady[0] ?? "") : popover?.accountReadiness === false && phoneHomeReady.length === 0,
    { popover: popover?.accountReadiness, phoneHome: phoneHomeReady, desktopHome: home?.readiness },
  );
  check(
    "2/S5: readiness: the account menu lists it only while something needs you",
    sandboxRed === null ? false : popover?.accountReadiness === sandboxRed && sheet?.accountReadiness === sandboxRed,
    { popover: popover?.accountReadiness, sheet: sheet?.accountReadiness, red: sandboxRed },
  );

  // ---- S1/S2 across navigation, then the answers; S3 by tapping Always allow --------------------
  const decide = browse("decide", [
    { goto: `${web}/bots/${SCOUT}` },
    ...settle("[data-testid=approval-card]"),
    { goto: `${web}/bots/${INBOX}` },
    ...settle("[data-testid=composer-input]", 800),
    state("away"),
    { goto: `${web}/bots/${SCOUT}` },
    ...settle("[data-testid=approval-card]"),
    // Scrolled to the top, the card is out of view: what still says it waits.
    { eval: "document.querySelector('[data-testid=chat-feed]')?.scrollTo({ top: 0 }), 'noop'" },
    { sleep: 600 },
    state("scrolled"),
    { eval: "document.querySelector('[data-testid=chat-feed]')?.scrollTo({ top: 1e9 }), 'noop'" },
    { sleep: 600 },
    { click: "[data-testid=approval-card] [data-decision=decline]" },
    waitUntil("![...document.querySelectorAll('[data-testid=approval-card] [data-decision=decline]')].some((button) => !button.disabled)", 20_000),
    { sleep: 1_500 },
    state("denied"),
    { goto: `${web}/bots/${CHIEF}` },
    ...settle("[data-testid=handoff-card]"),
    { click: "[data-testid=handoff-card] [data-testid=handoff-more]" },
    { waitFor: "[data-testid=handoff-always]" },
    json("always-item", "const item = document.querySelector('[data-testid=handoff-always]'); return item ? { text: (item.innerText ?? '').replace(/\\s+/g, ' ').trim(), inMenu: !!item.closest('[role=menu]') } : null;"),
    { click: "[data-testid=handoff-always]" },
    waitUntil("document.querySelector('[data-testid=handoff-card]')?.getAttribute('data-state') !== 'waiting'", 20_000),
    { sleep: 1_200 },
    state("always-tapped"),
  ]);
  const d = (label: string) => (decide.get(label) ?? null) as State | null;
  check("S1: away and back, Research Scout's row still badges it and says so in words", badged(d("away"), SCOUT, /needs you/i), d("away")?.rows[SCOUT]);
  check("S1: scrolled away from the card, the pill still badges 'Needs you' and the roster too; the card is still there", JSON.stringify(d("scrolled")?.chatStatus) === '["Needs you"]' && badged(d("scrolled"), SCOUT, /needs you/i) && (d("scrolled")?.approval.length ?? 0) === 1, d("scrolled") && { status: d("scrolled")!.chatStatus, row: d("scrolled")!.rows[SCOUT], cards: d("scrolled")!.approval.length });
  // The tab's count is every Bot's: Chief's handoff still waits, so it goes from 2 to 1.
  const waitingCount = (value: State | null) => Number(/^\((\d+)\) /.exec(value?.title ?? "")?.[1] ?? 0);
  check(
    "S1: once answered (Deny), the header's word and the roster's go, and the tab counts one fewer",
    d("denied") !== null && d("denied")!.chatStatus.length === 0 && d("denied")!.rows[SCOUT]?.status !== "needs-you" && waitingCount(d("denied")) === waitingCount(d("scrolled")) - 1,
    d("denied") && { status: d("denied")!.chatStatus, row: d("denied")!.rows[SCOUT], before: d("scrolled")?.title, after: d("denied")!.title },
  );
  const alwaysItem = (decide.get("always-item") ?? null) as { text: string; inMenu: boolean } | null;
  check("S3: Always allow names its exact scope: 'Always allow Chief of Staff → Inbox Triage' (in \"⋯\")", alwaysItem !== null && alwaysItem.inMenu && alwaysItem.text.startsWith("Always allow Chief of Staff → Inbox Triage"), alwaysItem);
  const tapped = d("always-tapped")?.handoff[0] ?? null;
  check("S3: Always allow sent the handoff (the card moved on)", tapped !== null && tapped.state !== "waiting", tapped);

  // ---- S6: the pair's rule sends the next one; rule-driven and provenance lines never fold -----
  // Inbox Triage's handoff run asks first; a run nobody attended offers Allow once and Deny only.
  const delivered = r1 === null ? null : await waitRecord(CHIEF, (record) => record.id === r1.id && ["working", "answer-awaiting-owner"].includes(record.state), 60_000);
  // It runs in a new chat of Inbox Triage's own ("Handoff from Chief of Staff"), not its home chat.
  const handoffChat = delivered?.delivery?.threadId ?? null;
  check("the handoff was delivered into Inbox Triage's chat (its own new chat)", delivered !== null && handoffChat !== null && handoffChat !== homes[INBOX], { states: (await records(CHIEF)).map((record) => record.state), chat: handoffChat });
  const receiverCard = await pendingCard(INBOX, 60_000);
  const receiver = browse("receiver", [
    { goto: handoffChat === null ? `${web}/bots/${INBOX}` : chatUrl(INBOX, handoffChat) },
    ...settle("[data-testid=approval-card]"),
    state("receiver-card"),
    { click: "[data-testid=approval-card] [data-decision=accept]" },
    waitUntil("![...document.querySelectorAll('[data-testid=approval-card] [data-decision=accept]')].some((button) => !button.disabled)", 20_000),
    { sleep: 800 },
  ]);
  const handoffCard = ((receiver.get("receiver-card") ?? null) as State | null)?.approval[0] ?? null;
  check(
    "S2/S3: the handoff run's card offers Allow once and Deny, both visible, and no Always allow",
    receiverCard !== null && handoffCard !== null && handoffCard.deny[0]?.visible === true && handoffCard.deny[0]?.inMenu === false && handoffCard.allow[0]?.visible === true && handoffCard.always.length === 0,
    handoffCard,
  );
  const answered = r1 === null ? null : await waitRecord(CHIEF, (record) => record.id === r1.id && record.state === "answer-awaiting-owner", 90_000);
  check("Inbox Triage answered; the answer waits for the owner", answered !== null, (await records(CHIEF)).map((record) => record.state));
  if (answered !== null) await control.handoffs.sendAnswer(answered.id);
  const backHome = answered === null ? null : await waitRecord(CHIEF, (record) => record.id === answered.id && ["answer-delivered", "done", "kept"].includes(record.state), 90_000);
  check("…and once sent back it closes", backHome !== null, (await records(CHIEF)).map((record) => record.state));
  await sleep(1_500);
  await ownerSend(CHIEF, "/script handoff inbox");
  const r2 = await waitRecord(CHIEF, (record) => record.id !== r1?.id && record.consent?.by === "rule" && record.state !== "awaiting-owner", 60_000);
  check("the second handoff went by the pair's rule, nobody tapping", r2 !== null, (await records(CHIEF)).map((record) => [record.state, record.consent?.by]));
  const r2Sent = r2 === null ? null : await waitRecord(CHIEF, (record) => record.id === r2.id && ["working", "answer-awaiting-owner", "done"].includes(record.state), 60_000);
  // Each delivery has its own chat: the handed-over messages are one in each.
  const peerChats = [delivered?.delivery?.threadId, r2Sent?.delivery?.threadId].filter((id): id is string => typeof id === "string");
  const rules = browse("rules", [
    { goto: `${web}/bots/${CHIEF}` },
    ...settle("[data-testid=handoff-card]"),
    waitUntil("[...document.querySelectorAll('[data-testid=handoff-note]')].some((note) => note.textContent.startsWith('Sent by your rule'))", 20_000),
    state("rule-chief"),
    ...shots("15-rule-handoff-1440"),
    // The panel names Chief's level (v07) and counts the pair's rule (Advanced › Permissions, Saved
    // rules); the old Rules link opens Permissions in the panel: the level, then the saved rule.
    { eval: "(() => { if (!document.querySelector('[data-testid=details-pane]')) document.querySelector('[data-testid=chat-pill-toggle]')?.click(); return 'noop'; })()" },
    ...toAdvanced("[data-testid=details-pane]"),
    waitUntil("(document.querySelector('[data-testid=advanced-rules] > span:last-child')?.textContent ?? '').trim() === '1'", 15_000),
    { sleep: 600 },
    state("rule-chief-line"),
    { goto: `${web}/bots/${CHIEF}/edit?section=rules` },
    { waitFor: "[data-testid=bot-panel-subpage][data-page=permissions] [data-testid=permissions-levels]" },
    waitUntil("document.querySelector('[data-testid=bot-panel-subpage] [data-testid=details-rules] [data-testid=rule-row]')", 15_000),
    { sleep: 1_500 },
    state("rule-chief-opened"),
    ...shots("16-rules-from-line-1440"),
    { eval: "localStorage.setItem('openbots:details-open', 'false'), 'noop'" },
    ...peerChats.flatMap((threadId, index) => [{ goto: chatUrl(INBOX, threadId) }, ...settle("[data-testid=peer-message]"), state(`rule-inbox-${index}`), ...shots(`17-peer-${index + 1}-1440`)]),
    // A phone, scrolled: the feed runs under the header, "Asks first" stays on solid ground.
    { viewport: [390, 844] },
    { goto: `${web}/bots/${CHIEF}` },
    ...settle("[data-testid=handoff-card]"),
    { eval: "(() => { const feed = document.querySelector('[data-testid=chat-feed]'); feed.scrollTo({ top: Math.max(0, feed.scrollHeight - feed.clientHeight - 260) }); return 'noop'; })()" },
    { sleep: 700 },
    json("scrolled-390-feed", "const feed = document.querySelector('[data-testid=chat-feed]'); return { scrollTop: feed?.scrollTop ?? 0, scrollable: feed ? feed.scrollHeight > feed.clientHeight : false };"),
    state("scrolled-390"),
    ...shots("18-chat-scrolled-390"),
  ]);
  const ruleChief = (rules.get("rule-chief") ?? null) as State | null;
  const ruleNote = ruleChief?.notes.find((note) => note.text.startsWith("Sent by your rule")) ?? null;
  check("S6: 'Sent by your rule (Chief of Staff → Inbox Triage)' shows on the card, never folded", ruleNote !== null && ruleNote.text.startsWith("Sent by your rule (Chief of Staff → Inbox Triage)") && ruleNote.visible && !ruleNote.folded, ruleChief?.notes);
  // Inbox Triage's handoff chats, together: every handed-over message, in whichever chat it landed.
  const inboxPeers = peerChats.flatMap((_, index) => ((rules.get(`rule-inbox-${index}`) ?? null) as State | null)?.peers ?? []);
  check("S6: provenance: Inbox Triage's chats label each handed-over message, visible, never folded", peerChats.length === 2 && inboxPeers.length >= 2 && inboxPeers.every((peer) => peer.labelVisible && peer.label !== "" && !peer.folded), { chats: peerChats.length, peers: inboxPeers });
  const chiefLine = (rules.get("rule-chief-line") ?? null) as State | null;
  check("S3/S4: Chief's panel names its level in words ('Asks for important things'), never more than it allows", footSafety(chiefLine), chiefLine?.safety);
  const opened = (rules.get("rule-chief-opened") ?? null) as State | null;
  // The one "Asks first" line ("Asks for important things · 1 rule · No apps") is gone: the level and
  // the rule count are Advanced's rows, the rule itself listed under Permissions. ("No apps" is the
  // Details tab's Works with › Apps now; not checked here.)
  check("S3/S4: never overclaims: Chief's Advanced › Saved rules counts its saved rule in visible words ('1')", chiefLine?.botSettings?.values.rules === "1" && chiefLine.botSettings.values.permissions === "Asks for important things", chiefLine?.botSettings?.values);
  check(
    "…the old Rules link opens Permissions in the panel over Chief's chat: its level ('Asks for important things') checked, in view, then the saved rule",
    opened?.path === `/bots/${CHIEF}` && opened.botSettings?.page === "permissions" && opened.botSettings.level === "permissions-level-important" && opened.botSettings.levelsInView && opened.botSettings.rules && opened.botSettings.ruleRows === 1,
    opened && { path: opened.path, settings: opened.botSettings },
  );
  const scrolledFeed = rules.get("scrolled-390-feed") as { scrollTop: number; scrollable: boolean } | undefined;
  const scrolled = (rules.get("scrolled-390") ?? null) as State | null;
  check(
    "MUST 1: on a phone, scrolled, the Bot's pill sits in the header's solid part (an 18px fade below it, whatever the inset)",
    scrolled?.phoneHeader !== null && scrolled?.phoneHeader !== undefined && scrolled.phoneHeader.rowBottom <= scrolled.phoneHeader.solidBottom + 0.5 && /calc\(100% - 18px\)/.test(scrolled.phoneHeader.background) && scrolled.header.phonePillInView && (scrolledFeed?.scrollable !== true || (scrolledFeed.scrollTop ?? 0) > 0),
    { header: scrolled?.phoneHeader, feed: scrolledFeed, title: scrolled?.header },
  );
  check("S6: …the one the rule sent says so: 'Allowed by your rule (Chief of Staff → Inbox Triage)'", inboxPeers.some((peer) => (peer.consent ?? "").startsWith("Allowed by your rule (Chief of Staff → Inbox Triage)")), inboxPeers.map((peer) => peer.consent));

  // ---- the setup wizard, New Bot in one tap, Settings in eight sections ----------------------------
  const sstate = (label: string) => json(label, `return (${settingsState.toString()})();`);
  const wstate = (label: string) => json(label, `return (${wizardState.toString()})();`);
  const countIn = (label: string, root: string | null, full = false) => json(label, `return (${countAtoms.toString()})(${JSON.stringify(root)}, ${full});`);
  // Settings' nine pages in its nav's order (shell-s5 §7: You, Your Bots, This app).
  const SECTION_IDS = ["general", "notifications", "voice", "usage", "permissions", "channels", "computer", "updates", "advanced"];
  // What a section shows once it has settled, where that takes longer than the pause below: Voice
  // holds its tiles' place until the browser's voice list has had its chance to load (1.5 s on Linux
  // Chrome, readAloud.ts useDeviceVoices), then shows the tiles or says it has none.
  const SECTION_READY: Readonly<Record<string, string>> = { voice: "[data-testid=voice-none], [data-testid=voice-tiles]" };
  const sectionSteps = (width: number) =>
    SECTION_IDS.flatMap((id) => [{ goto: `${web}/settings#${id}` }, { waitFor: "[data-testid=settings]" }, ...Object.entries(SECTION_READY).filter(([section]) => section === id).map(([, ready]) => ({ waitFor: ready })), ...dark, { sleep: 1_200 }, sstate(`settings-${id}-${width}`), countIn(`count:settings-${id}-${width}`, "[data-app-modal]", true), ...shots(`m5b-settings-${id}-${width}`)]);
  const m5b = browse("m5b", [
    // 7. Setup: the wizard (here the sandbox is red, so it shows), or straight to a Bot when nothing blocks.
    { goto: `${web}/welcome` },
    waitUntil("document.querySelector('[data-testid=setup-wizard]') || location.pathname.startsWith('/bots/')", 30_000),
    ...dark,
    { sleep: 1_500 },
    wstate("wizard-1440"),
    countIn("count:setup-1440", "[data-testid=setup-wizard]"),
    ...shots("m5b-setup-1440"),
    // Only a red sandbox shows the wizard (a green one goes straight to a Bot, checked below).
    { eval: "document.querySelector('[data-testid=wizard-passed]')?.click(), 'noop'" },
    { sleep: 500 },
    ...shots("m5b-setup-passed-1440"),
    { viewport: [390, 844] },
    { goto: `${web}/welcome` },
    waitUntil("document.querySelector('[data-testid=setup-wizard]') || location.pathname.startsWith('/bots/')", 30_000),
    ...dark,
    { sleep: 1_500 },
    wstate("wizard-390"),
    countIn("count:setup-390", "[data-testid=setup-wizard]"),
    ...shots("m5b-setup-390"),
    { viewport: [1440, 900] },
    // 8. New Bot: rows, each opening its preview (Create and Customize); Customize opens the short form.
    { goto: `${web}/bots/new` },
    { waitFor: "[data-testid=template-tiles]" },
    ...dark,
    { sleep: 1_200 },
    json("new-bot", "return { tiles: document.querySelectorAll('[data-testid^=template-create-]').length, more: document.querySelectorAll('[data-testid^=template-more-]').length, form: !!document.querySelector('[data-testid=new-bot-form]'), kbd: document.querySelectorAll('[data-testid=template-gallery] kbd').length, search: !!document.querySelector('[data-testid=template-search]'), chips: document.querySelectorAll('[data-testid^=template-category-]').length, describe: !!document.querySelector('[data-testid=template-describe]') };"),
    countIn("count:new-bot-1440", "[data-testid=main-pane]", true),
    ...shots("m5b-new-bot-1440"),
    // The catalog's search and chips filter the rows (bot-kit catalog.ts).
    { type: ["[data-testid=template-search]", "meeting"] },
    { sleep: 500 },
    json("new-bot-search", "return [...document.querySelectorAll('[data-testid^=template-create-]')].map((b) => b.getAttribute('data-testid'));"),
    { goto: `${web}/bots/new` },
    { waitFor: "[data-testid=template-category-Learning]" },
    { click: "[data-testid=template-category-Learning]" },
    { sleep: 500 },
    json("new-bot-chip", "return [...document.querySelectorAll('[data-testid^=template-create-]')].map((b) => b.getAttribute('data-testid'));"),
    { click: "[data-testid=template-create-research-analyst]" },
    { waitFor: "[data-testid=template-preview-customize]" },
    { sleep: 400 },
    json("new-bot-preview", "return { customize: !!document.querySelector('[data-testid=template-preview] [data-testid=template-preview-customize]'), create: !!document.querySelector('[data-testid=template-preview] [data-testid=template-preview-create]'), path: location.pathname };"),
    { goto: `${web}/bots/new/inbox-triage` },
    { waitFor: "[data-testid=new-bot-form]" },
    ...dark,
    { sleep: 1_200 },
    json("form", "return { fields: ['bot-name', 'bot-description', 'avatar-button', 'bot-model'].filter((id) => !!document.querySelector(`[data-testid=${id}]`)), hidden: ['bot-rules', 'bot-soul', 'bot-role', 'bot-section', 'skip-intro', 'avatar-picker'].filter((id) => { const el = document.querySelector(`[data-testid=${id}]`); return el && el.checkVisibility(); }), more: !!document.querySelector('[data-testid=more-options-toggle]'), asks: document.querySelector('[data-testid=bot-runtime-mode]')?.textContent ?? null };"),
    countIn("count:customize-1440", "[data-testid=main-pane]", true),
    ...shots("m5b-customize-1440"),
    { viewport: [390, 844] },
    { goto: `${web}/bots/new` },
    { waitFor: "[data-testid=template-tiles]" },
    ...dark,
    { sleep: 1_000 },
    ...shots("m5b-new-bot-390"),
    { viewport: [1440, 900] },
    // …one tap: the Bot is made and its chat opens (no Apps detour).
    { goto: `${web}/bots/new` },
    { waitFor: "[data-testid=template-create-research-analyst]" },
    { sleep: 1_200 },
    { click: "[data-testid=template-create-research-analyst]" },
    { click: "[data-testid=template-preview] [data-testid=template-preview-create]" },
    waitUntil("/^\\/bots\\/research-analyst/.test(location.pathname) && document.querySelector('[data-testid=composer-input]')", 40_000),
    { sleep: 800 },
    json("one-tap-toast", "return [...document.querySelectorAll('[data-slot=toast-viewport] > [data-position]')].map((n) => n.textContent.replace(/\\s+/g, ' ').trim());"),
    // The Bot's permission level is its panel's Advanced › Permissions row (v07): open the panel to read it.
    { eval: "(() => { if (!document.querySelector('[data-testid=details-pane]')) document.querySelector('[data-testid=chat-pill-toggle]')?.click(); return 'noop'; })()" },
    waitUntil("document.querySelector('[data-testid=details-pane] [data-testid=bot-panel-tab-advanced]')", 10_000),
    { click: "[data-testid=details-pane] [data-testid=bot-panel-tab-advanced]" },
    waitUntil("(document.querySelector('[data-testid=details-pane] [data-testid=advanced-permissions] > span:last-child')?.textContent ?? '').trim() !== ''", 10_000),
    { sleep: 500 },
    json("one-tap", "return { path: location.pathname, composer: !!document.querySelector('[data-testid=composer-input]'), asks: document.querySelector('[data-testid=details-pane] [data-testid=advanced-permissions] > span:last-child')?.textContent?.trim() ?? null };"),
    { eval: "document.querySelector('[data-testid=details-close]')?.click(), 'noop'" },
    { sleep: 500 },
    // Dogfood day one: the template's paused starter routine is offered in its chat (OpenBots' row, no
    // model turn); Not now goes in its offer ledger, so a reload doesn't bring it back.
    waitUntil("document.querySelector('[data-testid=starter-offer][data-routine=morning-news][data-state=offered]')", 30_000),
    { sleep: 600 },
    json("starter-offered", "const row = document.querySelector('[data-testid=starter-offer]'); return { text: row?.textContent?.replace(/\\s+/g, ' ').trim() ?? null, on: !!row?.querySelector('[data-testid=starter-offer-on]'), notNow: !!row?.querySelector('[data-testid=starter-offer-not-now]') };"),
    ...shots("starter-offer-1440"),
    { click: "[data-testid=starter-offer-not-now]" },
    waitUntil("!document.querySelector('[data-testid=starter-offer]')", 10_000),
    { sleep: 1_500 },
    { goto: `${web}/bots/research-analyst` },
    waitUntil("document.querySelector('[data-testid=composer-input]')", 30_000),
    { sleep: 3_000 },
    json("starter-not-now", "return { row: !!document.querySelector('[data-testid=starter-offer]') };"),
    // New Bot opens in its search (PR #120: type to filter at once); ↓ moves into the rows, and there a
    // digit only moves to a tile. A second tap on a taken name makes "Research Analyst 2", and its Undo removes it.
    { goto: `${web}/bots/new` },
    { waitFor: "[data-testid=template-create-research-analyst]" },
    { sleep: 1_200 },
    json("digit-opened", "return { focused: document.activeElement?.getAttribute('data-testid') ?? null };"),
    { press: "ArrowDown" },
    { sleep: 400 },
    json("digit-down", "return { focused: document.activeElement?.getAttribute('data-testid') ?? null };"),
    { press: "4" },
    { sleep: 800 },
    json("digit", "return { path: location.pathname, focused: document.activeElement?.getAttribute('data-testid') ?? null, search: document.querySelector('[data-testid=template-search]')?.value ?? null, rows: document.querySelectorAll('[data-testid^=template-create-]').length };"),
    { click: "[data-testid=template-create-research-analyst]" },
    { click: "[data-testid=template-preview] [data-testid=template-preview-create]" },
    waitUntil("/^\\/bots\\/research-analyst-2/.test(location.pathname) && document.querySelector('[data-slot=toast-action]')", 40_000),
    { sleep: 600 },
    json("second-tap", "return { path: location.pathname, toast: [...document.querySelectorAll('[data-slot=toast-viewport] > [data-position]')].map((n) => n.textContent.replace(/\\s+/g, ' ').trim()) };"),
    { click: "[data-slot=toast-action]" },
    waitUntil("!/research-analyst-2/.test(location.pathname) && !document.querySelector('[data-testid=roster-row][data-slug=research-analyst-2]') && !!document.querySelector('[data-testid=roster-row][data-slug=research-analyst]')", 40_000),
    { sleep: 800 },
    json("undone", "return { path: location.pathname, rows: [...document.querySelectorAll('[data-testid=roster-row]')].map((r) => r.getAttribute('data-slug')) };"),
    // …and Turn on saves it through the routine dialog's path: the row says it is on, with Open.
    { goto: `${web}/bots/new` },
    { waitFor: "[data-testid=template-create-deal-watcher]" },
    { sleep: 1_200 },
    { click: "[data-testid=template-create-deal-watcher]" },
    { click: "[data-testid=template-preview] [data-testid=template-preview-create]" },
    waitUntil("/^\\/bots\\/deal-watcher/.test(location.pathname) && document.querySelector('[data-testid=starter-offer][data-state=offered] [data-testid=starter-offer-on]:not([disabled],[aria-disabled=true])')", 40_000),
    { sleep: 600 },
    { viewport: [390, 844] },
    { sleep: 800 },
    ...shots("starter-offer-390"),
    { viewport: [1440, 900] },
    { sleep: 800 },
    { click: "[data-testid=starter-offer-on]" },
    waitUntil("document.querySelector('[data-testid=starter-offer][data-state=on]')", 20_000),
    { sleep: 600 },
    json("starter-on", "const row = document.querySelector('[data-testid=starter-offer]'); return { text: row?.textContent?.replace(/\\s+/g, ' ').trim() ?? null, open: !!row?.querySelector('[data-testid=starter-offer-open]') };"),
    ...shots("starter-on-1440"),
    // 9. Settings: eight sections at 1440 and 390.
    ...sectionSteps(1440),
    { viewport: [390, 844] },
    ...sectionSteps(390),
    { viewport: [1440, 900] },
  ]);
  type WizardState = ReturnType<typeof wizardState>;
  type SettingsState = ReturnType<typeof settingsState>;
  const m5bCounts = Object.fromEntries([...m5b.entries()].filter(([label]) => label.startsWith("count:")).map(([label, value]) => [label.slice(6), value as Count]));
  fs.writeFileSync(path.join(out, "counts-m5b.json"), JSON.stringify(m5bCounts, null, 2));
  for (const [label, value] of Object.entries(m5bCounts)) say(`count ${label}: ${value.total}`);
  const m5bBeforeFile = path.join(out, "counts-m5b-before.json");
  if (fs.existsSync(m5bBeforeFile)) {
    const old = JSON.parse(fs.readFileSync(m5bBeforeFile, "utf8")) as Record<string, { total: number } | number | null>;
    const total = (value: unknown) => (typeof value === "object" && value !== null ? (value as { total: number }).total : "?");
    const table = ["| Screen | Before | After |", "| --- | ---: | ---: |", `| Get ready → setup wizard, 1440 | ${total(old["setup-1440"])} | ${m5bCounts["setup-1440"]?.total ?? "?"} |`, `| New Bot, 1440 | ${total(old["new-bot-1440"])} | ${m5bCounts["new-bot-1440"]?.total ?? "?"} |`, `| Customize (the form), whole page, 1440 | ${total(old["customize-1440"])} | ${m5bCounts["customize-1440"]?.total ?? "?"} |`, `| Settings, whole page (before: one page, ${old.settingsSections ?? "?"} sections) | ${total(old["settings-all-1440"])} | ${SECTION_IDS.map((id) => m5bCounts[`settings-${id}-1440`]?.total ?? "?").join(" / ")} |`].join("\n");
    fs.writeFileSync(path.join(out, "counts-m5b.md"), `${table}\n`);
    say(table);
  }
  const wizard = (m5b.get("wizard-1440") ?? null) as WizardState | null;
  if (sandboxRed) {
    // Setup is one calm screen now (install-ux 200fe4c9): only what blocks, one thing at a time.
    check("7: with a red sandbox, /welcome is setup's one screen on that one thing", wizard?.shown === true && wizard.step === "fix" && wizard.fix?.check === "sandbox", wizard);
    check("7/S5: the red sandbox is named there, outside Advanced, with the command that fixes it", wizard?.fix?.title === "Your Bots' commands can't run safely yet" && wizard.fix.command === true, wizard?.fix);
  } else check("7: nothing blocks, so /welcome went straight to a Bot's chat", wizard?.path.startsWith("/bots/") === true && wizard.shown === false, wizard);
  if (wizard?.shown) {
    // Passed checks are no longer listed at all (one thing at a time): Details opens every check in Settings.
    check("7: no Re-check (it polls); Not now is there; every other check is one tap away (Details)", !wizard.recheck && wizard.skip && wizard.allChecks, wizard);
    // simplify §0 hand-counts the old page at ~55 and the wizard at ~8; this counter takes each step's number and name apart (6 of them).
    check(`7: setup at 1440 has ${m5bCounts["setup-1440"]?.total} elements (Get ready ~55 by hand; the wizard ≤18 here with the red sandbox's command to copy, one thing at a time)`, (m5bCounts["setup-1440"]?.total ?? 99) <= 18, m5bCounts["setup-1440"]?.items);
    const phoneWizard = (m5b.get("wizard-390") ?? null) as WizardState | null;
    check("7: at 390 the wizard fits the screen", phoneWizard?.shown === true && phoneWizard.fits === true, phoneWizard);
  }
  // Re-baselined for calm-ui §1.8: each template is a row whose name and lines sit outside its
  // buttons (the counter took a 7-line card as one control), plus two section titles and the one
  // promise. The owner asked for the "when · apps" line back (one per row); the counter takes it and
  // its two parts as three.
  // Re-baselined for the catalog (feat/bot-catalog; fourteen since parity-check): the rows, the search and the chips, and the Describe row.
  check(`8: New Bot at 1440 has ${m5bCounts["new-bot-1440"]?.total} elements (fourteen template rows: face, name, two lines, one button that opens its preview; the search and seven chips; Start blank, New room, Describe; the promise once)`, (m5bCounts["new-bot-1440"]?.total ?? 999) <= 50, m5bCounts["new-bot-1440"]?.items);
  check(`8: the short form has ${m5bCounts["customize-1440"]?.total} elements (the full form was ~60 by hand)`, (m5bCounts["customize-1440"]?.total ?? 99) <= 24, m5bCounts["customize-1440"]?.items);
  const gallery = m5b.get("new-bot") as { tiles: number; more: number; form: boolean; kbd: number; search: boolean; chips: number; describe: boolean } | undefined;
  const preview = m5b.get("new-bot-preview") as { customize: boolean; create: boolean; path: string } | undefined;
  check("8: New Bot shows fourteen rows and no ⋯ on any: a row opens its preview, where Customize and Create are (nothing made yet); no form, no key hints", gallery?.tiles === 14 && gallery.more === 0 && preview?.customize === true && preview.create === true && preview.path.startsWith("/bots/new") && !gallery.form && gallery.kbd === 0, { gallery, preview });
  check("8: …under a search and category chips (All and six), with Describe the Bot you want at the end", gallery?.search === true && gallery.chips === 7 && gallery.describe === true, gallery);
  const searched = m5b.get("new-bot-search") as Array<string> | undefined;
  check("8: searching 'meeting' leaves Meeting Prep", searched?.includes("template-create-meeting-prep") === true && searched.length < 12, searched);
  const chipped = m5b.get("new-bot-chip") as Array<string> | undefined;
  check("8: the Learning chip leaves Research Analyst and Study Buddy", JSON.stringify(chipped) === JSON.stringify(["template-create-research-analyst", "template-create-study-buddy"]), chipped);
  const form = m5b.get("form") as { fields: Array<string>; hidden: Array<string>; more: boolean; asks: string | null } | undefined;
  check("8: Customize: name, what it does, one avatar button and the model; the rest under More options", form?.fields.length === 4 && form.hidden.length === 0 && form.more, form);
  check("8/S4: the form keeps its one line saying what asks first (the default level's: sending, deleting, paying, commands outside its folder)", /Asks before sending, deleting, paying, and commands outside its folder\./.test(form?.asks ?? ""), form?.asks);
  const oneTap = m5b.get("one-tap") as { path: string; composer: boolean; asks: string | null } | undefined;
  check("8: one tap on a tile made the Bot and opened its chat, not the Apps page", oneTap?.path === "/bots/research-analyst" && oneTap.composer, oneTap);
  check("8/S4: …and its panel names its level, 'Asks for important things'", oneTap?.asks === "Asks for important things", oneTap?.asks);
  const oneTapToast = m5b.get("one-tap-toast") as Array<string> | undefined;
  check("8: the tap says 'Created Research Analyst' with Undo", oneTapToast?.some((text) => text.includes("Created Research Analyst") && text.includes("Undo")) === true, oneTapToast);
  const digitOpened = m5b.get("digit-opened") as { focused: string | null } | undefined;
  const digitDown = m5b.get("digit-down") as { focused: string | null } | undefined;
  const digit = m5b.get("digit") as { path: string; focused: string | null; search: string | null; rows: number } | undefined;
  check("8: New Bot opens in its search (PR #120)", digitOpened?.focused === "template-search", digitOpened);
  check("8: ↓ from the search reaches the first row", digitDown?.focused === "template-create-chief-of-staff", digitDown);
  check("8: in the rows a digit only focuses its tile (no Bot made, nothing typed in the search)", digit?.path === "/bots/new" && digit.focused === "template-create-research-analyst" && digit.search === "" && digit.rows === 14, digit);
  const second = m5b.get("second-tap") as { path: string; toast: Array<string> } | undefined;
  check("8: a second tap on a taken name makes 'Research Analyst 2'", second?.path === "/bots/research-analyst-2" && second.toast.some((text) => text.includes("Created Research Analyst 2")), second);
  const undone = m5b.get("undone") as { path: string; rows: Array<string> } | undefined;
  check("8: Undo removes it from the roster and leaves its chat for Home, which opens a Bot (no picker); the first one stays", undone !== undefined && /^\/bots\/[a-z0-9-]+$/.test(undone.path) && undone.path !== "/bots/research-analyst-2" && !undone.rows.includes("research-analyst-2") && undone.rows.includes("research-analyst"), undone);
  const leftFolder = fs.existsSync(path.join(listing.ok ? listing.value.root : path.join(scratch, "projects"), "research-analyst-2"));
  const leftState = fs.existsSync(path.join(scratch, "bots-state", "research-analyst-2"));
  check("8: …and cleanly: no folder and no BotState left", !leftFolder && !leftState, { leftFolder, leftState });
  const starterOffered = m5b.get("starter-offered") as { text: string | null; on: boolean; notNow: boolean } | undefined;
  check("8: the template Bot's chat offers its paused starter routine: 'Morning news is ready', Turn on and Not now", starterOffered?.text?.startsWith("Morning news is ready") === true && starterOffered.on && starterOffered.notNow, starterOffered);
  const starterNotNow = m5b.get("starter-not-now") as { row: boolean } | undefined;
  check("8: Not now: after a reload the offer doesn't come back", starterNotNow?.row === false, starterNotNow);
  const stateFile = (slug: string) => {
    const file = path.join(scratch, "bots-state", slug, "state.json");
    return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as { offers?: Array<{ offer: string; outcome: string }>; routines: Record<string, { scheduledTaskId: string }> }) : null;
  };
  const analystState = stateFile("research-analyst");
  check("8: …it is in the Bot's offer ledger for good", analystState?.offers?.some((mark) => mark.offer === "starter-morning-news" && mark.outcome === "dismissed") === true, analystState?.offers);
  const starterOn = m5b.get("starter-on") as { text: string | null; open: boolean } | undefined;
  check("8: Turn on: the row says 'Price check is on', with Open", starterOn?.text?.startsWith("Price check is on") === true && starterOn.open, starterOn);
  const starterTasks = await withT3Script(t3(), (client) => client.listScheduledTasks);
  const dealTask = starterTasks.find((task) => task.id === stateFile("deal-watcher")?.routines["price-check"]?.scheduledTaskId);
  const analystTask = starterTasks.find((task) => task.id === analystState?.routines["morning-news"]?.scheduledTaskId);
  check("8: …T3 runs Price check now, and Not now left Morning news paused", dealTask?.enabled === true && analystTask?.enabled === false, { deal: dealTask?.enabled, analyst: analystTask?.enabled });
  const starterClock = await control.routineClock();
  const dealEntry = starterClock.ok && dealTask ? starterClock.value.routines[dealTask.id] : undefined;
  check("8: …saved like the dialog: the launcher keeps it on the owner's clock at the template's 9:00", dealEntry?.botId === "deal-watcher" && dealEntry.when.kind === "daily" && dealEntry.when.time === "09:00", dealEntry);
  const sections1440 = SECTION_IDS.map((id) => (m5b.get(`settings-${id}-1440`) ?? null) as SettingsState | null);
  const sections390 = SECTION_IDS.map((id) => (m5b.get(`settings-${id}-390`) ?? null) as SettingsState | null);
  const rowsTable = SECTION_IDS.map((id, index) => `${id} ${sections1440[index]?.rows ?? "?"}/${sections390[index]?.rows ?? "?"}`).join(" · ");
  say(`settings rows per section (1440/390): ${rowsTable}`);
  fs.writeFileSync(path.join(out, "settings-rows.json"), JSON.stringify(Object.fromEntries(SECTION_IDS.map((id, index) => [id, { 1440: sections1440[index], 390: sections390[index] }])), null, 2));
  check("9: each section opens by its #hash", sections1440.every((entry, index) => entry?.section === SECTION_IDS[index]), sections1440.map((entry) => entry?.section));
  check("9: at 1440 Settings is a modal whose left column lists the sections, over the roster, with no Back", sections1440.every((entry) => entry?.modal === true && entry.modalNav === true && entry.back === false && entry.nav.length === SECTION_IDS.length), sections1440.map((entry) => entry && { modal: entry.modal, nav: entry.nav, back: entry.back }));
  check("9: at 390 Settings is full screen with the sections as chips, no Back", sections390.every((entry) => entry?.modal === true && entry.modalNav === false && entry.back === false && entry.nav.length === SECTION_IDS.length), sections390.map((entry) => entry && { nav: entry.nav, back: entry.back }));
  check("9: at most 10 rows per section before a fold (1440 and 390)", [...sections1440, ...sections390].every((entry) => entry !== null && entry.rows <= 10), rowsTable);
  check("9: the theme appears once in Settings (General), readiness once (Advanced › Diagnostics)", sections1440.reduce((sum, entry) => sum + (entry?.theme ?? 0), 0) === 1 && sections1440[0]?.theme === 1 && sections1440.reduce((sum, entry) => sum + (entry?.readiness ?? 0), 0) === 1 && (sections1440[SECTION_IDS.indexOf("advanced")]?.readiness ?? 0) === 1, sections1440.map((entry) => entry && { theme: entry.theme, readiness: entry.readiness }));
  check("9: no shortcut list and no locked runtime row", sections1440.every((entry) => entry !== null && !entry.shortcuts && !entry.runtimeRow));
  const voiceSections = [sections1440[SECTION_IDS.indexOf("voice")], sections390[SECTION_IDS.indexOf("voice")]];
  check("9: Voice is read once its list settled (its tiles, or the line that says this browser has none), at 1440 and 390", voiceSections.every((entry) => entry?.voice === "tiles" || entry?.voice === "none"), voiceSections.map((entry) => entry?.voice ?? null));
  const safetySection = sections1440[SECTION_IDS.indexOf("permissions")];
  // It says what holds when rules exist too (QA v0.4 B13: "always" sat above a rule that sends without asking).
  check("9/S4: Permissions leads with the default level for your Bots", /Default for your Bots/.test(safetySection?.safetyLine ?? ""), safetySection?.safetyLine);
  check(
    `9/S5: ${sandboxRed ? "the red sandbox shows in Safety, not only in Advanced" : "a green sandbox adds no warning to Safety"}`,
    sandboxRed ? safetySection?.safetyWarning?.check === "sandbox" : safetySection?.safetyWarning === null,
    safetySection?.safetyWarning,
  );

  // ---- 10. a long routine's cost line on a phone ----------------------------------------------------
  // Last, so nothing above sees the routine. Inbox Triage gets a daily routine with a long name, six
  // hours out (it never runs here); its earlier runs go into the launcher's ledger with big token
  // counts, as a real Claude Bot's would be kept (the fake agent reports none).
  const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  // The browser runs above block this process for minutes (execFileSync), so the launcher may have
  // closed the pooled connection meanwhile: a call that found no one answering is tried again.
  const again = async <T extends { readonly ok: boolean; readonly code?: string }>(call: () => Promise<T>): Promise<T> => {
    for (let tries = 0; ; tries += 1) {
      const result = await call();
      if (result.ok || result.code !== "unreachable" || tries >= 3) return result;
      await sleep(1_000);
    }
  };
  const zoneSet = await again(() => control.setRoutineZone(ZONE));
  if (!zoneSet.ok) throw new Error(`routine clock: ${zoneSet.error}`);
  const inboxProject = projects[INBOX]!;
  const sixHours = new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(Date.now() + 6 * 3_600_000);
  const when = { kind: "daily" as const, time: sixHours, weekdays: null };
  const schedule = serverScheduleFor(when, ZONE, zoneSet.value.serverTimeZone, Date.now())!;
  const longTitle = "Weekly investor update digest for the leadership team";
  const routine = await withT3Script(t3(), (client) => client.upsertRoutine({ title: longTitle, prompt: "/script {\"steps\":[{\"say\":\"NO_REPLY\"}]}", enabled: false, schedule, projectId: inboxProject as never, threadId: homes[INBOX] as never, model: FAKE }));
  const clockRecord = await again(() => control.putRoutineClock(routine.id, { botId: INBOX, timeZone: ZONE, when, source: null, baseRunCount: 0, wrote: schedule.type === "daily" ? { timeOfDay: schedule.timeOfDay, weekdays: schedule.weekdays ?? null } : { everyMs: 0 }, catchUp: false }));
  if (!clockRecord.ok) throw new Error(`routine clock: ${clockRecord.error}`);
  await withT3Script(t3(), (client) => client.setScheduledTaskEnabled(routine.id, true));
  const ledgerFile = path.join(scratch, "control", "limits", "ledger.json");
  const seededAt = Math.floor(Date.now() / 1000) * 1000;
  const seeds = [3, 2, 1].map((back) => {
    const at = new Date(seededAt - back * 86_400_000).toISOString();
    return { key: `${routine.id}:${Date.parse(at)}`, routineId: routine.id, runId: `seed-${back}`, at, trigger: "scheduled", weighted: 1_234_567 + back * 111_111, settled: true };
  });
  type Ledger = { bots: Record<string, { runs: Array<{ routineId: string; runId: string | null }> }> };
  const readLedger = (): Ledger | null => (fs.existsSync(ledgerFile) ? (JSON.parse(fs.readFileSync(ledgerFile, "utf8")) as Ledger) : null);
  for (let tries = 0; tries < 40 && readLedger()?.bots[INBOX] === undefined; tries += 1) await sleep(3_000);
  let costRead = await again(() => control.botLimits(INBOX));
  // The worker writes the ledger every look: seed again if a look in flight wrote over it, until one kept it.
  for (let round = 0; round < 4; round += 1) {
    const ledger = readLedger();
    if (ledger?.bots[INBOX] === undefined) break;
    ledger.bots[INBOX]!.runs = [...ledger.bots[INBOX]!.runs.filter((run) => run.routineId !== routine.id), ...seeds];
    fs.writeFileSync(`${ledgerFile}.seed`, `${JSON.stringify(ledger)}\n`, { mode: 0o600 });
    fs.renameSync(`${ledgerFile}.seed`, ledgerFile);
    const until = Date.now() + 75_000;
    while (Date.now() < until) {
      await sleep(5_000);
      costRead = await again(() => control.botLimits(INBOX));
      if (!(readLedger()?.bots[INBOX]?.runs ?? []).some((run) => run.runId === "seed-1")) break;
      if (costRead.ok && costRead.value.routineCosts?.[routine.id]?.last === 1_345_678) break;
    }
    if (costRead.ok && costRead.value.routineCosts?.[routine.id]?.last === 1_345_678) break;
  }
  const longCost = costLine(costRead.ok ? costRead.value.routineCosts?.[routine.id] : undefined);
  check("10: the long routine has a cost line to show (its seeded runs in the ledger)", longCost !== null && longCost !== "Tokens not reported", longCost);
  const fitRead = (label: string, selector: string, rowSelector: string) =>
    json(
      label,
      `const spans = [...document.querySelectorAll(${JSON.stringify(selector)})].filter((span) => span.offsetParent !== null);
       return {
         count: spans.length,
         text: spans.map((span) => span.textContent),
         // Inside its row and the screen, never past them; cut only with a tooltip.
         inside: spans.every((span) => { const box = span.getBoundingClientRect(); const row = span.closest(${JSON.stringify(rowSelector)}).getBoundingClientRect(); return box.right <= row.right + 1 && box.left >= row.left - 1 && box.right <= innerWidth + 1; }),
         cutWithoutTooltip: spans.filter((span) => span.scrollWidth > span.clientWidth + 1 && !(span.title || span.closest('[title]')?.getAttribute('title'))).length,
         tooltips: spans.map((span) => span.title),
         scrollX: document.documentElement.scrollWidth > innerWidth + 1,
       };`,
    );
  const phoneCost = browse("phone-cost", [
    { viewport: [390, 844] },
    // The Bot sheet's Routines row (G2: the name, the when on the right; the cost in its tooltip).
    { goto: `${web}/bots/${INBOX}` },
    ...settle("[data-testid=composer-input]", 1_200),
    { click: "[data-testid=chat-phone-header] [data-testid=chat-pill-toggle]" },
    { waitFor: "[data-testid=details-drawer] [data-testid=routine-row]" },
    { sleep: 900 },
    json(
      "panel-routine-390",
      `const row = document.querySelector('[data-testid=details-drawer] [data-testid=routine-row]'); const box = row.getBoundingClientRect(); const end = row.querySelector('[data-testid=routine-when], [data-testid=routine-marker]'); const endBox = end?.getBoundingClientRect();
       return { title: row.title, when: end?.textContent ?? null, inside: box.left >= -1 && box.right <= innerWidth + 1 && (!endBox || (endBox.right <= box.right + 1 && endBox.left >= box.left - 1)), scrollX: document.documentElement.scrollWidth > innerWidth + 1 };`,
    ),
    ...shots("19a-routine-panel-390"),
    { click: "[data-testid=details-drawer] [data-testid=sheet-done]" },
    { sleep: 700 },
    // The old Routines link: the panel's Details tab (its sheet here), the full rows, with the cost line.
    { goto: `${web}/bots/${INBOX}/edit?section=routines` },
    { waitFor: "[data-testid=details-pane] [data-testid=bot-panel-subpage][data-page=routines] [data-testid=details-routines]" },
    { sleep: 900 },
    { eval: "document.querySelector('[data-testid=details-pane] [data-testid=bot-panel-subpage][data-page=routines] [data-testid=routine-row]')?.scrollIntoView({ block: 'center' }), 'noop'" },
    waitUntil("document.querySelector('[data-testid=routine-row] [data-testid=routine-cost]')", 30_000),
    { sleep: 600 },
    fitRead("routine-cost-390", "[data-testid=routine-cost]", "[data-testid=routine-row]"),
    ...shots("19-routine-cost-390"),
    { eval: "document.querySelector('[data-testid=routines-week-open]')?.click(), 'noop'" },
    waitUntil("document.querySelector('[data-testid=routine-week] [data-testid=week-run-cost]')", 20_000),
    { sleep: 800 },
    fitRead("week-run-cost-390", "[data-testid=week-run-cost]", "[data-testid=week-run]"),
    ...shots("20-routine-week-cost-390"),
  ]);
  type Fit = { count: number; text: Array<string>; inside: boolean; cutWithoutTooltip: number; tooltips: Array<string>; scrollX: boolean };
  const panelRow = phoneCost.get("panel-routine-390") as { title: string; when: string | null; inside: boolean; scrollX: boolean } | undefined;
  check("10: at 390 the Bot sheet's Routines row fits (its when inside the row), its tooltip says the cost in words, no sideways scroll", panelRow !== undefined && panelRow.inside && !panelRow.scrollX && panelRow.when !== null && /Last run:/.test(panelRow.title), panelRow);
  const rowFit = phoneCost.get("routine-cost-390") as Fit | undefined;
  check("10: at 390 the panel's Routines cost line sits inside its row, a tooltip says it in words, no sideways scroll", (rowFit?.count ?? 0) >= 1 && rowFit!.inside && rowFit!.cutWithoutTooltip === 0 && rowFit!.tooltips.every((tip) => tip.startsWith("Last run:")) && !rowFit!.scrollX, rowFit);
  const weekFit = phoneCost.get("week-run-cost-390") as Fit | undefined;
  check("10: at 390 the calendar's cost line sits inside its block, a tooltip says it in words, no sideways scroll", (weekFit?.count ?? 0) >= 1 && weekFit!.inside && weekFit!.cutWithoutTooltip === 0 && weekFit!.tooltips.every((tip) => tip.startsWith("Last run:")) && !weekFit!.scrollX, weekFit);

  // ---- counts, before and after -----------------------------------------------------------------
  const beforeFile = path.join(out, "counts-before.json");
  if (fs.existsSync(beforeFile)) {
    const before = JSON.parse(fs.readFileSync(beforeFile, "utf8")) as Record<string, Count>;
    const table = ["| Screen | Before | After |", "| --- | ---: | ---: |", ...Object.keys(counts).map((label) => `| ${label} | ${before[label]?.total ?? "?"} | ${counts[label]!.total} |`)].join("\n");
    fs.writeFileSync(path.join(out, "counts.md"), `${table}\n`);
    say(table);
  }
  // v07: a computer's Home is the landing Bot's chat, not a page of its own, so simplify §0's Home target
  // (about 12) has no screen left to hold it to; the count above is that chat's, the sidebar included.
  check(`the desktop Home at rest is a Bot's chat (${counts["home-1440"]?.total} elements, sidebar included), no Home page to count`, (rest.get("home-1440") as State | null)?.path.startsWith("/bots/") === true, counts["home-1440"]);
  say(`screenshots in ${shotsDir}`);
} catch (error) {
  if ((error as { before?: boolean }).before !== true) {
    exitCode = 1;
    check("the run", false, String((error as Error)?.stack ?? error));
  }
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
process.exit(BEFORE || values["m5b-before"] ? 0 : failed > 0 || exitCode !== 0 ? 1 : 0);

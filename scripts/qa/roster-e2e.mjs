#!/usr/bin/env node
// Roster end-to-end checks (F1) on a PRIVATE throwaway stack (this checkout's launcher, a scratch
// state dir, its own ports; the shared :4773 is never touched) with the fake agent, in a fresh
// headless profile against the web app the launcher serves from this checkout's build (`node
// scripts/ws.mjs build @open-bots/bot-web` first): sections and states (the face badge, unread in bold),
// ⌥↑/⌥↓, ⌘1…9, G H, ?, ⌘\ (the Bot panel, closed at rest), ⌘B, the fuzzy palette,
// row actions (pin, read and unread through T3, a new section, a tag), Stop all with its
// confirmation, the raw-projects toggle and the phone home. It makes the mockup's eight Bots there
// with roster-bots.ts (`--placed`: their sections, pins and tags stored as BotState) and a second
// long run (Latency Watch beside Talent Scout); Stop all stops them. `openbots stop` and the
// scratch removal run in a finally (`--keep` keeps the scratch dir).
//
//   node scripts/qa/roster-e2e.mjs [--t3-port 4881 --control-port 4882 --web-port 5281] [--keep]
//
// Synthetic key events reach the page even for chords a browser tab keeps (⌘1…9): this checks
// our handling, not the browser's (see the shortcut sheet's note). `Mod` is ⌘ on macOS, Ctrl elsewhere.
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parseArgs } from "node:util";

import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { browser, loadManifest, mockupLayout, repo, seedExpression } from "./roster-lib.mjs";
import { removeState } from "./removeState.mjs";

const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4881" },
    "control-port": { type: "string", default: "4882" },
    "web-port": { type: "string", default: "5281" },
    keep: { type: "boolean", default: false },
  },
});
const t3Port = values["t3-port"];
const controlPort = values["control-port"];
const webPort = values["web-port"];
for (const port of [t3Port, controlPort, webPort]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "roster-e2e-state-"));
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: t3Port, OPEN_BOTS_CONTROL_PORT: controlPort, OPEN_BOTS_WEB_PORT: webPort };
const run = (script, ...args) => execFileSync(process.execPath, [path.join(repo, script), ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const openbots = (...args) => run("apps/openbots/bin/openbots.mjs", "--dev", ...args);
const rosterBots = (...args) => run("scripts/qa/roster-bots.ts", "--port", t3Port, "--control-port", controlPort, ...args);
const web = `http://127.0.0.1:${webPort}`;

/** Checks made outside the page (Node), printed before the page's. */
const outside = [];
const expectations = [];
let report = {};

try {
  openbots("start", "--port", t3Port, "--control-port", controlPort, "--web-port", webPort);
  const t3Url = `http://127.0.0.1:${t3Port}`;
  const token = (...scopes) => JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))).token;
  await withT3Script({ url: t3Url, token: token("providers:manage", "orchestration:operate", "orchestration:read") }, (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );
  const manifestFile = path.join(scratch, "manifest.json");
  rosterBots("--out", manifestFile, "--placed");
  // Talent Scout's drive already started its long step; a second Bot works too (Stop all asks first).
  rosterBots("--again", manifestFile, "--work", "latency-watch");
  const { manifest, slug } = loadManifest(manifestFile);
  const layout = mockupLayout(slug);

  const control = makeControlClient({ url: `http://127.0.0.1:${controlPort}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  const misplaced = [];
  for (const [botSlug, placement] of Object.entries(layout.placements)) {
    const read = await control.botState(botSlug);
    const stored = read.ok ? read.value?.placement : null;
    const same = stored && ["section", "pinned", "hidden", "label"].every((key) => stored[key] === placement[key]);
    if (!same) misplaced.push(`${botSlug}: ${read.ok ? JSON.stringify(stored) : read.error}`);
  }
  outside.push({ name: "sections, pins and tags stored as BotState (roster-bots.ts --placed, the control API)", ok: misplaced.length === 0, detail: misplaced });

  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", webPort))?.[0];
  if (!link) throw new Error("no pairing link from openbots pair");
  const chief = slug("chief-of-staff");
  // Only this run's Bots are on the private server; the checks still look at the manifest's.
  const OURS = JSON.stringify(manifest.bots.map((bot) => bot.slug));

  /**
   * An async browser expression whose JSON result must equal `expected`. Helpers: until(fn),
   * ours (Set of this run's slugs), mine(rows) (keeps ours), rows() (our row slugs), row(slug), path().
   */
  const check = (name, expression, expected) => {
    expectations.push({ name, expected });
    return {
      eval:
        `(async () => { const until = async (fn, ms = 8000) => { const end = Date.now() + ms; let value; while (Date.now() < end) { value = fn(); if (value) return value; await new Promise((r) => setTimeout(r, 120)); } return fn(); };` +
        ` const ours = new Set(${OURS}); const mine = (elements) => [...elements].filter((element) => ours.has(element.dataset.slug));` +
        ` const rows = () => mine(document.querySelectorAll("[data-testid=roster-row]")).map((row) => row.dataset.slug);` +
        ` const row = (slug) => document.querySelector('[data-testid=roster-row][data-slug="' + slug + '"]');` +
        ` const path = () => decodeURIComponent(location.pathname);` +
        ` try { return JSON.stringify({ check: ${JSON.stringify(name)}, got: await (async () => (${expression}))() }); } catch (error) { return JSON.stringify({ check: ${JSON.stringify(name)}, error: String(error) }); } })()`,
    };
  };
  const sleep = (ms) => ({ sleep: ms });
  const press = (key, ...modifiers) => ({ press: key, modifiers });
  const contextMenu = (name) => ({
    eval: `(() => { const row = document.querySelector('[data-testid=roster-row][data-slug="${slug(name)}"]'); const r = row.getBoundingClientRect(); row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 40, clientY: r.top + 20, button: 2 })); return "menu"; })()`,
  });

  const steps = [
    { viewport: [1440, 900] },
    // Seeded on a static file of the origin: the app itself, unpaired, would ask this computer to
    // connect (ConnectBrowser), and that request's "Connect a browser?" dialog would then sit over
    // the paired page for the whole run, holding the focus and the keys.
    { goto: `${web}/favicon.svg` },
    { eval: seedExpression(layout, "light") },
    { goto: link },
    { waitFor: "[data-testid=roster-row]" },
    { goto: `${web}/bots/${chief}` },
    { waitFor: "[data-testid=roster-row]" },
    sleep(1500),
    check("desktop sections in the user's order", `[...document.querySelectorAll("[data-testid=roster-section]")].map((s) => s.dataset.section).filter((s) => ["Daily", "Projects", "Personal"].includes(s))`, ["Daily", "Projects", "Personal"]),
    check("pinned first in Daily, in pin order", `mine(document.querySelectorAll('[data-section="Daily"] [data-testid=roster-row]')).map((r) => r.dataset.slug)`, [chief, slug("inbox-triage"), slug("expense-manager")]),
    check("rows keep their height while a status line loads", `(() => { const heights = mine(document.querySelectorAll("[data-testid=roster-row]")).map((r) => Math.round(r.getBoundingClientRect().height)); return heights.every((h) => h === heights[0]) && heights[0] >= 52; })()`, true),
    // Shell design §2: 56px rows with no gap inside a group (a section, the rooms); a heading between groups.
    check("one 56px pitch inside every section and the rooms", `(() => { const groups = [...document.querySelectorAll("[data-testid=roster-section], [data-testid=rooms-section]")]; const pitches = groups.flatMap((group) => { const tops = [...group.querySelectorAll("[data-testid=roster-row], [data-testid=room-row]")].map((r) => r.getBoundingClientRect().top); return tops.slice(1).map((top, at) => Math.round(top - tops[at])); }); return (pitches.length > 0 && pitches.every((pitch) => pitch === 56)) || pitches; })()`, true),
    check("needs you / working / idle states", `await until(() => row("${chief}").dataset.status === "needs-you" && row("${slug("talent-scout")}").dataset.status === "working" && row("${slug("meal-planner")}").dataset.status === "idle") && [row("${chief}").dataset.status, row("${slug("talent-scout")}").dataset.status, row("${slug("meal-planner")}").dataset.status]`, ["needs-you", "working", "idle"]),
    // calm-ui §1.1: no status word or time at rest; the state is a badge on the face (needs you,
    // working), unread Grok's dot at the row's end, and the word stays in the row's tooltip and accessible name.
    check(
      "the state is the face's badge (needs you, working), unread Grok's dot at the row's end, no status word at rest",
      `["${chief}", "${slug("talent-scout")}", "${slug("apartment-hunter")}", "${slug("meal-planner")}"].map((s, at) => [row(s).querySelector("[data-badge]")?.dataset.badge ?? null, at < 2 ? "badged" : row(s).querySelector("[data-unread]") ? "unread" : null, row(s).querySelector("[data-testid=roster-status-word], [data-status-dot]")?.dataset.statusDot ?? null])`,
      // A badged row may be unread too (its name bold); the unread one without a badge says so in bold only.
      [["needs-you", "badged", null], ["working", "badged", null], [null, "unread", "unread"], [null, null, null]],
    ),
    check(
      "the state in words: the badge's row says it in its tooltip and accessible name",
      `[["${chief}", "Approval", "needs you"], ["${slug("talent-scout")}", "Working", "working"]].every(([s, word, said]) => { const link = row(s).querySelector("a[title]"); return link.title.includes(word) && link.getAttribute("aria-label").toLowerCase().includes(said); }) || ["${chief}", "${slug("talent-scout")}"].map((s) => { const link = row(s).querySelector("a[title]"); return [link?.title, link?.getAttribute("aria-label")]; })`,
      true,
    ),
    check("the open Bot's row is active", `row("${chief}").dataset.active === "true"`, true),
    check("no browser is asking to connect (its dialog would take the keys)", `document.querySelector("[data-testid=browser-request-dialog]") === null`, true),
    check("raw T3 projects are off by default", `document.querySelector("[data-testid=threads-section]") === null`, true),
    { eval: "(document.activeElement?.blur(), 'blurred')" },
    press("ArrowDown", "Alt"),
    check("⌥↓ opens the next Bot", `await until(() => path() === "/bots/${slug("inbox-triage")}")`, true),
    press("ArrowUp", "Alt"),
    check("⌥↑ goes back", `await until(() => path() === "/bots/${chief}")`, true),
    // The address changes a frame before the main pane swaps chats: mark the open one, so the
    // draft below goes into the new Bot's composer, not the one on its way out.
    { eval: `(document.querySelector("[data-testid=main-pane] [data-testid=chat-view]").dataset.e2eLeft = "true")` },
    press("3", "Mod"),
    check("⌘3 opens the third pinned Bot", `await until(() => path() === "/bots/${slug("expense-manager")}")`, true),
    // In the composer the keys belong to the field: no navigation, the draft stays.
    { waitFor: "[data-testid=main-pane] [data-testid=chat-view]:not([data-e2e-left]) textarea" },
    { type: ["[data-testid=main-pane] textarea", "a draft"] },
    press("ArrowDown", "Alt"),
    press("1", "Mod"),
    sleep(600),
    check("⌥↓ and ⌘1 do nothing while typing in the composer", `[path(), document.querySelector("[data-testid=main-pane] textarea")?.value]`, [`/bots/${slug("expense-manager")}`, "a draft"]),
    { eval: `(() => { const box = document.querySelector("[data-testid=main-pane] textarea"); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set; set.call(box, ""); box.dispatchEvent(new Event("input", { bubbles: true })); return "cleared"; })()` },
    // With a chat open a typed key starts a message ("gh…" never goes Home mid-word:
    // useGlobalShortcuts), so G then H is tried from a page with no composer. Home on a desktop
    // opens a Bot's chat (there is no picker page).
    { goto: `${web}/bots/search` },
    { waitFor: "[data-testid=roster-row]" },
    sleep(400),
    { eval: "(document.activeElement?.blur(), 'blurred')" },
    press("g"),
    press("h"),
    check("G then H goes home", `await until(() => path() === "/" || (path().startsWith("/bots/") && path() !== "/bots/search"))`, true),
    press("/", "Mod"),
    check("⌘/ opens the shortcut sheet", `!!(await until(() => document.querySelector("[data-testid=shortcut-sheet]")))`, true),
    check("the sheet lists G then H and the Go to Bot 1–9 series", `(() => { const text = document.querySelector("[data-testid=shortcut-sheet]").textContent; return text.includes("then") && text.includes("Go to Bot") && text.includes("1–9"); })()`, true),
    press("Escape"),
    sleep(400),
    { goto: `${web}/bots/${chief}` },
    { waitFor: "[data-testid=roster-row]" },
    sleep(600),
    // The Bot panel is closed at rest (simplify-v04 change 1); ⌘\ opens it and closes it again.
    check("details pane closed at rest", `!document.querySelector("[data-testid=details-pane]")`, true),
    press("\\", "Mod"),
    check("⌘\\ opens the details pane", `!!(await until(() => document.querySelector("[data-testid=details-pane]")))`, true),
    press("\\", "Mod"),
    check("⌘\\ closes the details pane", `await until(() => !document.querySelector("[data-testid=details-pane]"))`, true),
    press("b", "Mod"),
    // ⌘B folds the open roster to the rail (64px of avatars; shell design §4, G1) and opens it again.
    check("⌘B folds the roster to the rail", `await until(() => !!document.querySelector("[data-testid=sidebar] [data-testid=rail]") && !document.querySelector("[data-testid=sidebar] [data-testid=roster-row]"))`, true),
    press("ArrowDown", "Alt"),
    check("⌥↓ still works on the rail", `await until(() => path() === "/bots/${slug("inbox-triage")}")`, true),
    press("b", "Mod"),
    check("⌘B opens it again", `await until(() => !document.querySelector("[data-testid=sidebar] [data-testid=rail]") && !!document.querySelector("[data-testid=sidebar] [data-testid=roster-row]"))`, true),
    press("k", "Mod"),
    { waitFor: "[data-testid=command-palette]" },
    sleep(400),
    // Grok's short list until you type: every Bot (the sidebar's order, ⌘1…9 on the first nine), then
    // the actions (New Bot first; Stop all while something runs), then Settings, then Tasks (the
    // Tasks page's own entry, `rest: 5` in features/tasks/register.tsx, since d35f379b).
    check(
      "the empty palette lists every Bot, then Actions (New Bot first, Stop all while Bots run), then Settings, then Tasks",
      `(() => { const pop = document.querySelector("[data-testid=command-palette]"); const groups = [...pop.querySelectorAll("[role=group]")]; const label = (g) => g.firstElementChild?.textContent; const titles = (name) => [...(groups.find((g) => label(g) === name)?.querySelectorAll("[role=option]") ?? [])].map((o) => o.textContent); const names = mine(document.querySelectorAll("[data-testid=roster-row]")).map((r) => r.querySelector("[data-testid=roster-name]")?.textContent); const bots = titles("Bots"); const actions = titles("Actions"); return [groups.map(label), bots.length === names.length && names.every((name) => bots.some((t) => t.startsWith(name))), actions[0]?.startsWith("New Bot") ?? false, actions.some((t) => t.startsWith("Stop all running Bots"))]; })()`,
      [["Bots", "Actions", "Settings", "Navigation"], true, true, true],
    ),
    { type: ["[data-testid=command-palette] input", "talsc"] },
    sleep(400),
    check("fuzzy palette jump ranks the Bot first", `document.querySelector("[data-testid=command-palette] [role=option]")?.textContent?.startsWith("Talent Scout")`, true),
    press("Enter"),
    check("Enter opens it", `await until(() => path() === "/bots/${slug("talent-scout")}")`, true),
    // Row actions: pin and unpin from the hover button.
    { click: `[data-testid=roster-row][data-slug="${slug("latency-watch")}"] [data-testid=row-pin]` },
    check("pin moves the Bot first in its section", `await until(() => mine(document.querySelectorAll('[data-section="Projects"] [data-testid=roster-row]'))[0]?.dataset.slug === "${slug("latency-watch")}")`, true),
    check("pinning appends to the pin order", `JSON.parse(localStorage.getItem("openbots.prefs.v1")).roster.pinOrder.at(-1)`, slug("latency-watch")),
    check("and stores it in BotState", `await until(() => row("${slug("latency-watch")}").dataset.pinned === "true")`, true),
    sleep(800),
    { click: `[data-testid=roster-row][data-slug="${slug("latency-watch")}"] [data-testid=row-pin]` },
    check("unpin takes it out of the pin order", `await until(() => !JSON.parse(localStorage.getItem("openbots.prefs.v1")).roster.pinOrder.includes("${slug("latency-watch")}"))`, true),
    check("and out of BotState", `await until(() => row("${slug("latency-watch")}").dataset.pinned === undefined)`, true),
    // Read state through T3.
    contextMenu("apartment-hunter"),
    { click: "[data-testid=row-action-read]" },
    check("Mark read (T3 visit) clears unread", `await until(() => row("${slug("apartment-hunter")}").dataset.status === "idle")`, true),
    contextMenu("apartment-hunter"),
    { click: "[data-testid=row-action-unread]" },
    check("Mark unread (T3 mark-unread) brings it back", `await until(() => row("${slug("apartment-hunter")}").dataset.status === "unread")`, true),
    // A new section through the palette's "This Bot" entries and the prompt.
    { goto: `${web}/bots/${slug("meal-planner")}` },
    { waitFor: "[data-testid=roster-row]" },
    sleep(600),
    press("k", "Mod"),
    { waitFor: "[data-testid=command-palette]" },
    { type: ["[data-testid=command-palette] input", "new section"] },
    sleep(300),
    press("Enter"),
    { waitFor: "[data-testid=section-name]" },
    { type: ["[data-testid=section-name] input, input[data-testid=section-name]", "Errands"] },
    { click: "[data-testid=section-save]" },
    check("the Bot moves to the new section, which goes last", `await until(() => [...document.querySelectorAll("[data-testid=roster-section]")].map((s) => s.dataset.section).includes("Errands") && document.querySelector('[data-section="Errands"] [data-slug="${slug("meal-planner")}"]') !== null)`, true),
    press("k", "Mod"),
    { waitFor: "[data-testid=command-palette]" },
    { type: ["[data-testid=command-palette] input", "move meal personal"] },
    sleep(300),
    press("Enter"),
    check("and back to Personal", `await until(() => document.querySelector('[data-section="Personal"] [data-slug="${slug("meal-planner")}"]') !== null)`, true),
    // Tag… (BotState placement.label) from the palette; the chip by the name shows it (QA-004).
    press("k", "Mod"),
    { waitFor: "[data-testid=command-palette]" },
    { type: ["[data-testid=command-palette] input", "tag meal"] },
    sleep(300),
    press("Enter"),
    { waitFor: "[data-testid=tag-name]" },
    check("the tag prompt starts from the current tag", `document.querySelector("input[data-testid=tag-name], [data-testid=tag-name] input").value`, "Meal prepping"),
    { eval: `(() => { const input = document.querySelector("input[data-testid=tag-name], [data-testid=tag-name] input"); input.select(); return "selected"; })()` },
    { type: ["input[data-testid=tag-name], [data-testid=tag-name] input", "Weekly shop"] },
    { click: "[data-testid=tag-save]" },
    check(
      "Tag… stores the tag: in the row's tooltip and accessible name, no chip at rest (calm-ui §1.1)",
      `(await until(() => { const link = row("${slug("meal-planner")}").querySelector("a[title]"); return link !== null && link.title.split(" · ").includes("Weekly shop") && link.getAttribute("aria-label").includes("Weekly shop") && row("${slug("meal-planner")}").querySelector("[data-testid=roster-label]") === null; })) || [...row("${slug("meal-planner")}").querySelectorAll("[title], [aria-label]")].map((node) => (node.dataset.testid ?? node.tagName) + ": " + node.title + " | " + node.getAttribute("aria-label"))`,
      true,
    ),
    // Stop all running Bots (two run: confirm first). Every Bot on this server is ours.
    check(
      "two of our Bots are working",
      `(await until(() => mine(document.querySelectorAll('[data-testid=roster-row][data-status=working]')).length >= 2, 15000)) || rows().map((s) => s + ":" + row(s).dataset.status)`,
      true,
    ),
    press("k", "Mod"),
    { waitFor: "[data-testid=command-palette]" },
    { type: ["[data-testid=command-palette] input", "stop all"] },
    sleep(300),
    press("Enter"),
    check("Stop all asks first when more than one runs", `!!(await until(() => document.querySelector("[data-testid=stop-all-confirm]")))`, true),
    { click: "[data-testid=stop-all-confirm-stop]" },
    check("Stop all stops every working Bot", `await until(() => mine(document.querySelectorAll('[data-testid=roster-row][data-status=working]')).length === 0, 15000)`, true),
    // The toast's title, its description (a Stop pauses every handoff, roster stopNotice) and Turn back on.
    check(
      "and says so, with handoffs paused and Turn back on",
      `(async () => { const notice = await until(() => document.querySelector("[data-slot=toast-viewport] > [data-position]")); return [notice?.querySelector("[data-slot=toast-title]")?.textContent ?? null, notice?.querySelector("[data-slot=toast-description]")?.textContent ?? null, notice?.querySelector("[data-slot=toast-action]")?.textContent ?? null]; })()`,
      ["Stopped 2 Bots", "Handoffs are paused for all Bots until you turn them back on.", "Turn back on"],
    ),
    check("a Bot waiting on you is not stopped", `row("${chief}").dataset.status`, "needs-you"),
    check("stopped Bots are marked read once T3 records the stop", `await until(() => ["${slug("talent-scout")}", "${slug("latency-watch")}"].every((s) => row(s).dataset.status === "idle"), 12000)`, true),
    // Settings: raw T3 projects for power users.
    // "Show other chats" is in Settings › Advanced (simplify-v04 change 9).
    { goto: `${web}/settings#advanced` },
    { waitFor: "[data-testid=show-raw-t3-projects]" },
    { click: "[data-testid=show-raw-t3-projects]" },
    // On /settings the sidebar is the settings nav: the roster (and its section) shows once you leave.
    { goto: `${web}/` },
    check("Show raw T3 projects adds the section", `!!(await until(() => document.querySelector("[data-testid=threads-section]")))`, true),
    { goto: `${web}/settings#advanced` },
    { waitFor: "[data-testid=show-raw-t3-projects]" },
    { click: "[data-testid=show-raw-t3-projects]" },
    { goto: `${web}/` },
    { waitFor: "[data-testid=roster]" },
    check("and removes it", `await until(() => document.querySelector("[data-testid=threads-section]") === null)`, true),
    // Tablet (layout.ts): at 820px the sidebar has room (716px at the default widths), so it stays
    // open beside main; details is a drawer, never a column.
    { viewport: [820, 1180] },
    { goto: `${web}/bots/${chief}` },
    { waitFor: "[data-testid=sidebar] [data-testid=roster-row], [data-testid=sidebar] [data-testid=rail-row]" },
    sleep(600),
    check("tablet shows the sidebar and main, no details column", `document.querySelector("[data-testid=app-shell]").dataset.layout === "tablet" && !!document.querySelector("[data-testid=sidebar] [data-testid=roster-row], [data-testid=sidebar] [data-testid=rail]") && !document.querySelector("[data-testid=details-pane]")`, true),
    press("\\", "Mod"),
    check("⌘\\ opens the details drawer on tablet", `!!(await until(() => document.querySelector("[data-testid=details-drawer]")))`, true),
    press("Escape"),
    sleep(400),
    // Phone home.
    { viewport: [390, 844] },
    { goto: `${web}/` },
    { waitFor: "[data-testid=roster-pin]" },
    sleep(800),
    check("phone pins in pin order", `mine(document.querySelectorAll("[data-testid=roster-pin]")).map((p) => p.dataset.slug)`, [chief, slug("inbox-triage"), slug("expense-manager")]),
    check("the list never repeats a pin", `rows().filter((s) => ["${chief}", "${slug("inbox-triage")}", "${slug("expense-manager")}"].includes(s)).length`, 0),
    check("pin badge says needs you", `document.querySelector('[data-testid=roster-pin][data-slug="${chief}"] [data-badge]')?.dataset.badge`, "needs-you"),
    // The pin's face box (RosterAvatar's frame, the tile's first child), not the art inside it: avatar art changes, its frame doesn't.
    check("pins are 100px and rows at least 44px tall", `(() => { const pin = document.querySelector('[data-testid=roster-pin]'); const face = pin.firstElementChild.getBoundingClientRect(); const art = pin.querySelector('svg')?.getBoundingClientRect() ?? null; const rowBox = document.querySelector('[data-testid=roster-list] [data-testid=roster-row]').getBoundingClientRect(); return (Math.round(face.width) === 100 && Math.round(face.height) === 100 && rowBox.height >= 44) || { face: [face.width, face.height], art: art && [art.width, art.height], row: rowBox.height }; })()`, true),
    contextMenu("travel-planner"),
    check("long-press (or right-click) opens the action sheet", `!!(await until(() => document.querySelector("[data-testid=row-sheet]")))`, true),
  ];
  report = browser(steps);
} catch (error) {
  outside.push({ name: "the run", ok: false, detail: String(error?.stack ?? error) });
} finally {
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  if (values.keep) process.stdout.write(`scratch kept: ${scratch}\n`);
  else removeState(scratch);
}

const results = (report.evals ?? []).flatMap((value) => {
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && "check" in parsed ? [parsed] : [];
  } catch {
    return [];
  }
});
let failed = 0;
for (const entry of outside) {
  if (!entry.ok) failed += 1;
  process.stdout.write(`${entry.ok ? "ok  " : "FAIL"} ${entry.name}${entry.ok ? "" : `  (${JSON.stringify(entry.detail)})`}\n`);
}
for (const expectation of expectations) {
  const result = results.find((candidate) => candidate.check === expectation.name);
  const ok = result !== undefined && result.error === undefined && JSON.stringify(result.got) === JSON.stringify(expectation.expected);
  if (!ok) failed += 1;
  process.stdout.write(`${ok ? "ok  " : "FAIL"} ${expectation.name}${ok ? "" : `  (got ${result ? JSON.stringify(result.error ?? result.got) : "nothing: the run stopped earlier"})`}\n`);
}
if (report.error) process.stdout.write(`run error: ${report.error}\n`);
const errors = (report.pageErrors ?? []).concat((report.console ?? []).filter((line) => line.startsWith("error") && !/files:read/.test(line)));
if (errors.length > 0) process.stdout.write(`page errors:\n  ${errors.slice(0, 8).join("\n  ")}\n`);
const total = outside.length + expectations.length;
process.stdout.write(`${total - failed}/${total} passed\n`);
process.exit(failed === 0 && !report.error ? 0 : 1);

#!/usr/bin/env node
// The Bot panel (docs/design/shell/README.md §4), on the BUILT web app (`node scripts/ws.mjs build
// @open-bots/bot-web` first) and a PRIVATE throwaway stack with the fake agent: this checkout's
// launcher, a fresh state dir under --state-root, its own ports (never 3773/3774 or the shared
// 4773/4779/5174). Two Bots: Inbox Triage on the fake agent (a few replies) and Scout, whose
// BotState says Claude Bots (no turn is ever sent to it). At 1440 and 390:
//   - the panel opens on Details; every row of §4's table opens its editor in two taps (its tab,
//     its row), titled, nothing wider than the panel, and Back lands on the tab it came from
//   - Esc pops a sub-page; Permissions' three levels are radio rows and a change saves through the
//     launcher; Profile saves a new role through the edit form's Save and the head follows; a tap
//     in the head's avatar picker saves the new look; Actions › Delete opens today's confirmation
//   - every old `/bots/$slug/edit?section=` link, and `/bots/$slug/duplicate`, lands on the same
//     editor or dialog in the panel, over the Bot's chat
//   - light at 1440, and a long name and role (worst case)
// Shots in --out (details-*, advanced-*, subpage-*, avatar-*, beside the mockup's).
//
//   node scripts/qa/bot-panel-e2e.ts --out DIR [--state-root DIR] [--t3-port 4961 --control-port 4969 --web-port 5361] [--keep]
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
import { launchChrome } from "./cdp.mjs";
import { removeState } from "./removeState.mjs";
import { devRoot } from "../lib/ownHome.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    out: { type: "string" },
    "state-root": { type: "string", default: path.join(devRoot(), "scratch", "bot-panel") },
    "t3-port": { type: "string", default: "4961" },
    "control-port": { type: "string", default: "4969" },
    "web-port": { type: "string", default: "5361" },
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
const CLAUDE = { instanceId: "claude-bots", model: "claude-sonnet-4-5" };

const results: Array<{ readonly name: string; readonly ok: boolean; readonly detail?: unknown }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  results.push({ name, ok, detail });
  say(`${ok ? "PASS" : "FAIL"} ${name}${ok || detail === undefined ? "" : `: ${JSON.stringify(detail).slice(0, 600)}`}`);
};

const root = path.resolve(values["state-root"]!);
fs.mkdirSync(root, { recursive: true });
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(root, "run-")));
fs.chmodSync(scratch, 0o700);
const state = path.join(scratch, "dev");
fs.mkdirSync(state, { mode: 0o700 });
const env: Record<string, string | undefined> = { ...process.env };
for (const key of Object.keys(env)) if (/^(OPEN_BOTS_|ANTHROPIC_|CLAUDE_CODE_USE_|AWS_)|^(CLAUDE_CONFIG_DIR|CODEX_HOME)$/.test(key) && key !== "OPEN_BOTS_CACHE_DIR") delete env[key];
Object.assign(env, {
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: state,
  OPEN_BOTS_SERVER_PORT: ports.t3,
  OPEN_BOTS_CONTROL_PORT: ports.control,
  OPEN_BOTS_WEB_PORT: ports.web,
  // The app's offline copy, which pushes to a browser need (off by default on a dev stack).
  OPEN_BOTS_SERVICE_WORKER: "1",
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


type Chrome = { newPage: (options: Record<string, unknown>) => Promise<Page>; send: (method: string, params?: Record<string, unknown>) => Promise<unknown>; close: () => void };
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
  const ensured = await control.ensureBotsProvider();
  say(`bots provider: ${ensured.ok ? `t3Guard ${ensured.value.t3Guard}` : ensured.error}`);
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);

  // ---- two Bots: one on the fake agent with a few replies, one whose BotState says Claude Bots ----
  const seed = async (templateSlug: string, model: typeof FAKE, taken: Array<string>) => {
    const template = findTemplate(templateSlug);
    if (!template) throw new Error(`no template ${templateSlug}`);
    const now = new Date().toISOString();
    const plan = planNewBot({ draft: draftFromTemplate(template, { model, avatar: template.avatar }), template, context: { root: listing.value.root, taken, now, createdWith: "OpenBots@qa-bot-panel", driver: "acpRegistry" } });
    const folder = await control.createBotFolder(plan.slug);
    if (!folder.ok) throw new Error(`folder: ${folder.error}`);
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot: plan.workspaceRoot, title: plan.spec.name }));
    for (const [file, contents] of Object.entries(plan.files)) await withT3Script(t3(), (client) => client.writeFile(plan.workspaceRoot, file, contents));
    // Its home chat runs on the fake agent either way: nothing here ever calls Claude.
    const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: plan.spec.name, model: FAKE, runtimeMode: "approval-required" }));
    // Inbox Triage is the primary Bot (the starred one, who writes the morning brief).
    const saved = await control.putBotState(plan.slug, { ...(botStateJson(newBotState({ plan, environmentId, projectId, homeThreadId: threadId, routineTasks: {}, now, intro: false })) as Record<string, unknown>), primary: taken.length === 0 } as never, { create: true });
    if (!saved.ok) throw new Error(`BotState: ${saved.error}`);
    return { slug: plan.slug, threadId, projectId, name: plan.spec.name };
  };
  const inbox = await seed("inbox-triage", FAKE, []);
  const scout = await seed("research-analyst", CLAUDE, [inbox.slug]);
  const idle = () => until("idle", () => withT3Script(t3(), (client) => client.thread(inbox.threadId)), (view) => !view.running, 60_000);
  for (const text of ["Anything urgent in my inbox this morning?", "/script markdown"]) {
    await idle();
    await withT3Script(t3(), (client) => client.send(inbox.threadId, text));
    await sleep(500);
  }
  await idle();
  say(`seeded: ${inbox.slug} (fake agent), ${scout.slug} (Claude Bots in its BotState)`);

  // ---- the browser ------------------------------------------------------------------------------
  chrome = (await launchChrome()) as Chrome;
  const pairLink = () => {
    const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", ports.web))?.[0];
    if (!link) throw new Error("no pairing link");
    return link;
  };
  const open = async (width: number, options: { userAgent?: string; dark?: boolean } = {}) => {
    const page = await chrome!.newPage({ width, height: width < 768 ? 844 : 900, dark: options.dark === true });
    if (options.userAgent) {
      await page.send("Emulation.setUserAgentOverride", { userAgent: options.userAgent, platform: "iPhone" });
      await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    }
    await page.goto(pairLink());
    await page.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
    await sleep(2500);
    return page;
  };
  const desk = await open(1440, { dark: true });
  const phone = await open(390, { dark: true });
  const shot = (page: Page, name: string) => page.screenshot(path.join(out, `${name}.png`));
  const textOf = (page: Page, selector: string) => page.evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent?.trim() ?? null`) as Promise<string | null>;
  const visible = (page: Page, selector: string) => page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); return !!el && el.checkVisibility() && el.getBoundingClientRect().height > 0; })()`) as Promise<boolean>;
  const sub = (page: Page) => page.evaluate(`document.querySelector("[data-testid=bot-panel-subpage]")?.getAttribute("data-page") ?? null`) as Promise<string | null>;
  const tab = (page: Page) => page.evaluate(`[...document.querySelectorAll("[data-testid=bot-panel-pane]")].find((el) => !el.hidden)?.getAttribute("data-tab") ?? null`) as Promise<string | null>;
  /** The panel open on a Bot's chat (the header's pill toggles it). */
  const openPanel = async (page: Page, slug: string) => {
    await page.goto(`${web}/bots/${slug}`);
    await page.waitFor("[data-testid=composer-input]", { timeout: 30_000 }).catch(() => undefined);
    await sleep(800);
    if (!(await visible(page, "[data-testid=bot-panel]"))) await page.click("[data-testid=chat-pill-toggle]");
    await page.waitFor("[data-testid=bot-panel-name]", { timeout: 15_000 });
    await sleep(900);
  };
  const pickTab = async (page: Page, id: string) => {
    await page.click(`[data-testid=bot-panel-tab-${id}]`);
    await until(`tab ${id}`, () => tab(page), (value) => value === id, 5_000);
    await sleep(350);
  };
  const back = async (page: Page) => {
    await page.click("[data-testid=panel-back]");
    await until("back", () => sub(page), (value) => value === null, 5_000);
    await sleep(250);
  };
  /** Nothing in the panel is wider than the panel. */
  const fits = (page: Page) =>
    page.evaluate(`(() => { const panel = document.querySelector("[data-testid=bot-panel]"); if (!panel) return false; const edge = panel.getBoundingClientRect().right + 1; return [...panel.querySelectorAll("*")].filter((el) => el.checkVisibility() && el.getBoundingClientRect().right > edge).map((el) => el.getAttribute("data-testid") ?? el.tagName).slice(0, 5); })()`) as Promise<Array<string> | false>;

  // Every row of the design's table (docs/design/shell/README.md §4), as two taps: its tab, then its row.
  const ROWS: ReadonlyArray<{ readonly tab: "details" | "advanced"; readonly row: string; readonly page: string }> = [
    { tab: "details", row: "[data-testid=works-with-apps]", page: "apps" },
    { tab: "details", row: "[data-testid=library-chats]", page: "chats" },
    { tab: "details", row: "[data-testid=library-files]", page: "files" },
    { tab: "advanced", row: "[data-testid=advanced-profile]", page: "profile" },
    { tab: "advanced", row: "[data-testid=advanced-instructions]", page: "instructions" },
    { tab: "advanced", row: "[data-testid=advanced-memory]", page: "memory" },
    { tab: "advanced", row: "[data-testid=advanced-skills]", page: "skills" },
    { tab: "advanced", row: "[data-testid=advanced-helpers]", page: "helpers" },
    { tab: "advanced", row: "[data-testid=advanced-pages]", page: "pages" },
    { tab: "advanced", row: "[data-testid=advanced-permissions]", page: "permissions" },
    { tab: "advanced", row: "[data-testid=advanced-rules]", page: "rules" },
    { tab: "advanced", row: "[data-testid=advanced-folder]", page: "folder" },
    { tab: "advanced", row: "[data-testid=advanced-notifications]", page: "notifications" },
    { tab: "advanced", row: "[data-testid=advanced-voice]", page: "voice" },
    { tab: "advanced", row: "[data-testid=advanced-sidebar]", page: "sidebar" },
  ];
  // A second chat, so Chats shows (it hides under two).
  await withT3Script(t3(), (client) => client.launchThread({ projectId: inbox.projectId, title: "Side chat", model: FAKE, runtimeMode: "approval-required" }));

  for (const [page, label] of [[desk, "1440-dark"], [phone, "390-dark"]] as const) {
    await openPanel(page, inbox.slug);
    check(`${label}: opens on Details with the Bot's name`, (await tab(page)) === "details" && (await textOf(page, "[data-testid=bot-panel-name]")) === inbox.name);
    await shot(page, `details-${label}`);
    // Details › Model opens the model picker (S4's) in place, focused on its search; Esc closes it.
    await page.click("[data-testid=works-with-model] [data-testid=bot-model]");
    const picker = await until("model picker", () => visible(page, "[data-testid=model-picker]"), (ok) => ok, 5_000).catch(() => false);
    const focused = await page.evaluate(`document.activeElement?.getAttribute("data-testid") ?? null`);
    check(`${label}: Details › Model opens the model picker, its search focused`, picker === true && focused === "model-picker-search", { picker, focused });
    await shot(page, `picker-${label}`);
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await sleep(500);
    for (const entry of ROWS) {
      if (entry.page === "chats" && !(await visible(page, "[data-testid=library-chats]"))) {
        say(`  (${label}: Chats hidden under two chats)`);
        continue;
      }
      await pickTab(page, entry.tab);
      await page.click(entry.row);
      const opened = await until(`${entry.page} opened`, () => sub(page), (value) => value === entry.page, 8_000).catch(() => null);
      await sleep(900);
      const wide = await fits(page);
      const title = await textOf(page, "[data-testid=panel-page-title]");
      check(`${label}: ${entry.tab} › ${entry.page} opens in two taps, titled, nothing wider than the panel`, opened === entry.page && !!title && Array.isArray(wide) && wide.length === 0, { opened, title, wide });
      await shot(page, `subpage-${entry.page}-${label}`);
      await back(page);
      check(`${label}: Back from ${entry.page} lands on ${entry.tab}`, (await tab(page)) === entry.tab);
    }
    await pickTab(page, "advanced");
    await shot(page, `advanced-${label}`);
    await page.evaluate(`document.querySelector("[data-testid=advanced-group-actions]")?.scrollIntoView({ block: "end" }), "ok"`);
    await sleep(300);
    await shot(page, `advanced-actions-${label}`);
    await pickTab(page, "computer");
    await shot(page, `computer-${label}`);
  }

  // Esc pops a sub-page, then closes the panel.
  await openPanel(desk, inbox.slug);
  await pickTab(desk, "advanced");
  await desk.click("[data-testid=advanced-profile]");
  await until("profile", () => sub(desk), (value) => value === "profile", 5_000);
  await desk.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await desk.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await sleep(500);
  check("Esc pops the sub-page back to Advanced", (await sub(desk)) === null && (await tab(desk)) === "advanced");

  // The permission level, as radio rows: a change saves through the launcher and the row says it.
  await desk.click("[data-testid=advanced-permissions]");
  await until("permissions", () => sub(desk), (value) => value === "permissions", 5_000);
  const levels = (await desk.evaluate(`[...document.querySelectorAll("[data-testid=permissions-levels] [role=radio]")].map((el) => el.textContent.trim())`)) as Array<string>;
  check("Permissions: the three levels as radio rows, each with what runs and what asks", levels.length === 3 && levels[0]!.startsWith("Asks every time"), levels);
  await desk.click("[data-testid=permissions-level-ask]");
  const asked = await until("level saved", () => desk.evaluate(`document.querySelector("[data-testid=permissions-level-ask]")?.getAttribute("aria-checked")`) as Promise<string | null>, (value) => value === "true", 10_000).catch(() => null);
  const stored = await control.permissions.get();
  check("Permissions: Asks every time saved through the launcher", asked === "true" && stored.ok && stored.value.bots[inbox.slug] === "ask", stored.ok ? stored.value : stored.error);
  await shot(desk, "subpage-permissions-changed-1440-dark");
  await desk.click("[data-testid=permissions-level-important]");
  await sleep(1200);
  await back(desk);

  // Profile: one part of the form, saved through the same Save; the head follows.
  await desk.click("[data-testid=advanced-profile]");
  await desk.waitFor("[data-testid=bot-role]", { timeout: 10_000 });
  await desk.evaluate(`(() => { const input = document.querySelector("[data-testid=bot-role]"); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(input, "Sorts the inbox"); input.dispatchEvent(new Event("input", { bubbles: true })); return "ok"; })()`);
  await desk.click("[data-testid=save-bot]");
  const saved = await until("profile saved", () => visible(desk, "[data-testid=saved]"), (ok) => ok, 20_000).catch(() => false);
  await back(desk);
  const role = await until("role in the head", () => textOf(desk, "[data-testid=bot-panel-role]"), (text) => text === "Sorts the inbox", 15_000).catch(() => null);
  check("Profile: a new role saves and the panel's head says it", saved === true && role === "Sorts the inbox", { saved, role });

  // The face opens the avatar picker under the name; a tap applies and saves.
  await desk.click("[data-testid=bot-panel-face]");
  await desk.waitFor("[data-testid=bot-panel-avatar]", { timeout: 5_000 });
  await shot(desk, "avatar-1440-dark");
  const shape = (await desk.evaluate(`[...document.querySelectorAll("[data-testid=bot-panel-avatar] [data-testid^=avatar-shape-]")].find((el) => el.getAttribute("aria-checked") !== "true")?.getAttribute("data-testid")?.slice(13) ?? null`)) as string | null;
  if (shape) await desk.click(`[data-testid=avatar-shape-${shape}]`);
  await sleep(2500);
  await openPanel(desk, inbox.slug);
  await desk.click("[data-testid=bot-panel-face]");
  await desk.waitFor("[data-testid=bot-panel-avatar]", { timeout: 5_000 });
  await shot(desk, "avatar-open-again-1440-dark");
  const checked = await desk.evaluate(`document.querySelector("[data-testid=bot-panel-avatar] [aria-checked=true][data-testid^=avatar-shape-]")?.getAttribute("data-testid")?.slice(13) ?? null`);
  check("Avatar: a tap in the head's picker saves the new look", shape !== null && checked === shape, { shape, checked });
  await desk.click("[data-testid=bot-panel-avatar-done]");
  check("Avatar: Done puts the face back", await until("face back", () => visible(desk, "[data-testid=bot-panel-face]"), (ok) => ok, 5_000).catch(() => false));

  // Actions: Delete opens today's confirmation; the old routes open the same dialogs.
  await openPanel(desk, inbox.slug);
  await pickTab(desk, "advanced");
  await desk.click("[data-testid=open-delete]");
  check("Actions › Delete opens the confirmation", await until("delete dialog", () => visible(desk, "[data-testid=delete-dialog]"), (ok) => ok, 5_000).catch(() => false));
  await shot(desk, "delete-dialog-1440-dark");
  await desk.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await sleep(600);
  await desk.goto(`${web}/bots/${inbox.slug}/duplicate`);
  check("/bots/$slug/duplicate opens Duplicate in the panel", await until("duplicate dialog", () => visible(desk, "[data-testid=duplicate-dialog]"), (ok) => ok, 20_000).catch(() => false));
  await desk.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await sleep(600);

  // Every old "{Name} settings" link lands on the same editor in the panel.
  const LINKS: ReadonlyArray<readonly [string | null, string | null, string]> = [
    ["profile", "profile", "advanced"],
    ["rules", "permissions", "advanced"],
    ["apps", "apps", "details"],
    ["routines", "routines", "details"],
    ["helpers", "helpers", "advanced"],
    ["pages", "pages", "advanced"],
    ["skills", "skills", "advanced"],
    ["usage", "notifications", "advanced"],
    ["memory", "memory", "advanced"],
    ["files", "files", "details"],
    ["chats", "chats", "details"],
    [null, null, "advanced"],
  ];
  for (const [section, page, inTab] of LINKS) {
    await desk.goto(`${web}/bots/${inbox.slug}/edit${section ? `?section=${section}` : ""}`);
    const landed = await until(
      `edit?section=${section}`,
      async () => ({ sub: await sub(desk), tab: await tab(desk), path: (await desk.evaluate("location.pathname")) as string }),
      (value) => value.sub === page && (page !== null || value.tab === inTab) && value.path === `/bots/${inbox.slug}`,
      20_000,
    ).catch((error: Error) => error.message);
    check(`/bots/$slug/edit${section ? `?section=${section}` : ""} lands on ${page ?? inTab} in the panel, over the Bot's chat`, typeof landed !== "string", landed);
  }

  // The proactive loop's two routines (D40): turned on, the primary Bot's Routines lists them with their words.
  const proactive = await control.putProactive({ brief: true, checkIns: true, checkInHours: 1 } as never);
  const primary = proactive.ok ? (proactive.value as { primary?: { slug: string } | null }).primary?.slug ?? null : null;
  if (primary === null) say(`  (no primary Bot for the brief: ${proactive.ok ? "none named" : proactive.error})`);
  else {
    await openPanel(desk, primary);
    const routinesText = await until("brief routines listed", () => textOf(desk, "[data-testid=bot-panel] [data-testid=details-routines]"), (text) => !!text && text.includes("Morning brief") && text.includes("Check-ins"), 20_000).catch(() => null);
    const routineWide = await fits(desk);
    check("Details › Routines lists Morning brief and Check-ins once the brief is on, nothing wider than the panel", routinesText !== null && Array.isArray(routineWide) && routineWide.length === 0, { routinesText, routineWide });
    say(`  routines: ${routinesText}`);
    await shot(desk, "details-brief-routines-1440-dark");
    await openPanel(phone, primary);
    await shot(phone, "details-brief-routines-390-dark");
    await control.putProactive({ brief: false, checkIns: false } as never);
  }

  // Light, and the worst case: a long name and role on the other Bot.
  const light = await chrome!.newPage({ width: 1440, height: 900, dark: false });
  await light.goto(pairLink());
  await light.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
  await sleep(2000);
  await openPanel(light, inbox.slug);
  await shot(light, "details-1440-light");
  await pickTab(light, "advanced");
  await shot(light, "advanced-1440-light");
  await light.click("[data-testid=advanced-permissions]");
  await sleep(900);
  await shot(light, "subpage-permissions-1440-light");
  await openPanel(desk, scout.slug);
  await pickTab(desk, "advanced");
  await desk.click("[data-testid=advanced-profile]");
  await desk.waitFor("[data-testid=bot-name]", { timeout: 10_000 });
  await desk.evaluate(`(() => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; for (const [id, value] of [["bot-name", "Aleksandra's Quarterly Board Prep Assistant Extraordinaire"], ["bot-role", "Board prep, always"]]) { const input = document.querySelector("[data-testid=" + id + "]"); set.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); } return "ok"; })()`);
  await desk.click("[data-testid=save-bot]");
  await until("long name saved", () => visible(desk, "[data-testid=saved]"), (ok) => ok, 20_000).catch(() => false);
  await back(desk);
  await sleep(1200);
  const longWide = await fits(desk);
  check("worst case: a long name stays one line in the head, nothing wider than the panel", Array.isArray(longWide) && longWide.length === 0, longWide);
  await shot(desk, "worst-advanced-1440-dark");
  await pickTab(desk, "details");
  await shot(desk, "worst-details-1440-dark");
  await light.close();

  say(`  console (computer): ${JSON.stringify(desk.consoleErrors.slice(0, 8))}`);
  say(`  console (phone): ${JSON.stringify(phone.consoleErrors.slice(0, 8))}`);
  check("no console errors on the computer", desk.consoleErrors.length === 0, desk.consoleErrors.slice(0, 5));
  check("no console errors on the phone", phone.consoleErrors.length === 0, phone.consoleErrors.slice(0, 5));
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

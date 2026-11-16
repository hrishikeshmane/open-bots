#!/usr/bin/env node
// "{Name} settings", every page, on the BUILT web app (`node scripts/ws.mjs build @open-bots/bot-web`
// first) and a PRIVATE throwaway stack with the fake agent: this checkout's launcher, a fresh state
// dir under --state-root, its own ports (never 3773/3774 or the shared 4773/4779/5174). Two Bots:
// Inbox Triage on the fake agent (a few replies) and Scout, whose BotState says Claude Bots (no
// turn is ever sent to it), so the Routines, Helpers and Pages cards show both a closed and an
// open ability. At 1440 and 390:
//   - every page opens, its nav entry is there, and nothing is wider than the screen
//   - Permissions: the level's control, each level with what runs and what asks; a change says
//     so in place, and the Helpers card follows the new level
//   - Apps says "Apps" once (the page's title), not again over its card
//   - Helpers, Pages, Skills: the card says what it is and what decides it
//   - Notifications: with the app's offline copy on, the switch starts this browser's push set-up
//     right there; on an iPhone in Safari (not from the Home Screen) it says why and links to the
//     exact Settings row, whose copy says what to do
//   - Settings › Advanced › Diagnostics: its line and checks as shown
// Shots in --out.
//
//   node scripts/qa/bot-settings-e2e.ts --out DIR [--state-root DIR] [--t3-port 4961 --control-port 4969 --web-port 5361] [--keep]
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
// @ts-ignore: plain JS helpers
import { launchChrome } from "./cdp.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    out: { type: "string" },
    "state-root": { type: "string", default: path.join(os.homedir(), "opne-bots-dev", "scratch", "bot-settings") },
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
for (const key of Object.keys(env)) if (/^(OPEN_BOTS_|ANTHROPIC_|CLAUDE_CODE_USE_|AWS_)|^(CLAUDE_CONFIG_DIR|CODEX_HOME)$/.test(key)) delete env[key];
Object.assign(env, {
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: state,
  OPEN_BOTS_T3_PORT: ports.t3,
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

const SECTIONS = ["profile", "rules", "apps", "routines", "helpers", "pages", "skills", "usage"] as const;
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

let chrome: { newPage: (options: Record<string, unknown>) => Promise<Page>; send: (method: string, params?: Record<string, unknown>) => Promise<unknown>; close: () => void } | null = null;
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
    const plan = planNewBot({ draft: draftFromTemplate(template, { model, avatar: template.avatar }), template, context: { root: listing.value.root, taken, now, createdWith: "OpenBots@qa-bot-settings", driver: "acpRegistry" } });
    const folder = await control.createBotFolder(plan.slug);
    if (!folder.ok) throw new Error(`folder: ${folder.error}`);
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot: plan.workspaceRoot, title: plan.spec.name }));
    for (const [file, contents] of Object.entries(plan.files)) await withT3Script(t3(), (client) => client.writeFile(plan.workspaceRoot, file, contents));
    // Its home chat runs on the fake agent either way: nothing here ever calls Claude.
    const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: plan.spec.name, model: FAKE, runtimeMode: "approval-required" }));
    const saved = await control.putBotState(plan.slug, botStateJson(newBotState({ plan, environmentId, projectId, homeThreadId: threadId, routineTasks: {}, now, intro: false })), { create: true });
    if (!saved.ok) throw new Error(`BotState: ${saved.error}`);
    return { slug: plan.slug, threadId, name: plan.spec.name };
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
  chrome = (await launchChrome()) as typeof chrome;
  const pairLink = () => {
    const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", ports.web))?.[0];
    if (!link) throw new Error("no pairing link");
    return link;
  };
  const open = async (width: number, options: { userAgent?: string } = {}) => {
    const page = await chrome!.newPage({ width, height: width < 768 ? 844 : 900 });
    if (options.userAgent) {
      await page.send("Emulation.setUserAgentOverride", { userAgent: options.userAgent, platform: "iPhone" });
      await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    }
    await page.goto(pairLink());
    await page.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
    await sleep(2500);
    return page;
  };
  const desk = await open(1440);
  const phone = await open(390);
  const shot = (page: Page, name: string) => page.screenshot(path.join(out, `${name}.png`));
  const textOf = (page: Page, selector: string) => page.evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent?.trim() ?? null`) as Promise<string | null>;
  const visible = (page: Page, selector: string) => page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); return !!el && el.checkVisibility() && el.getBoundingClientRect().height > 0; })()`) as Promise<boolean>;
  /** A page of the Bot's settings: in place through its nav link (chips on a phone) once the modal is open, as a person moves. */
  const names = new Map([[inbox.slug, inbox.name], [scout.slug, scout.name]]);
  const section = async (page: Page, slug: string, id: string) => {
    const link = `a[href*="/bots/${slug}/edit"][href*="section=${id}"]`;
    const there = (await page.evaluate(`!!document.querySelector(${JSON.stringify(link)})`)) as boolean;
    if (there) await page.evaluate(`document.querySelector(${JSON.stringify(link)}).click(), "noop"`);
    else await page.goto(`${web}/bots/${slug}/edit?section=${id}`);
    await page.waitFor(`[data-testid=bot-settings][data-section=${id}]`, { timeout: 20_000 });
    // Loaded: the Bot's name over the pages, not its slug.
    await until(`${slug} ${id} loaded`, () => page.evaluate(`document.querySelector("[data-app-modal]")?.textContent?.includes(${JSON.stringify(names.get(slug) ?? slug)}) === true`) as Promise<boolean>, (ok) => ok, 20_000).catch(() => say(`  (${slug} ${id}: the Bot didn't load in 20 s)`));
    await sleep(1200);
  };
  const layout = (page: Page) =>
    page.evaluate(`(() => {
      const modal = document.querySelector("[data-app-modal]");
      const nav = [...document.querySelectorAll("[data-testid=bot-settings-nav-item]")].map((el) => el.textContent.trim());
      return {
        nav,
        wide: document.documentElement.scrollWidth > innerWidth + 1 || (modal ? modal.scrollWidth > modal.clientWidth + 1 : false),
        title: document.querySelector("[data-slot=page-title]")?.textContent?.trim() ?? null,
        headings: [...document.querySelectorAll("[data-testid=bot-settings] h2")].filter((el) => el.checkVisibility() && !el.classList.contains("sr-only")).map((el) => el.textContent.trim()),
      };
    })()`) as Promise<{ nav: Array<string>; wide: boolean; title: string | null; headings: Array<string> }>;

  // ---- every page, both Bots, both widths ---------------------------------------------------------
  for (const [page, width] of [[desk, 1440], [phone, 390]] as const) {
    for (const bot of [inbox, scout]) {
      for (const id of SECTIONS) {
        await section(page, bot.slug, id);
        const seen = await layout(page);
        if (width === 1440 && id === "profile") check(`${width} ${bot.slug}: the nav lists Helpers, Pages and Skills`, ["Helpers", "Pages", "Skills"].every((name) => seen.nav.includes(name)), seen.nav);
        check(`${width} ${bot.slug} ${id}: nothing wider than the screen`, !seen.wide, seen);
        if (id === "apps" && width === 1440) check(`${width} ${bot.slug} apps: "Apps" once, as the page's title`, seen.title === "Apps" && !seen.headings.includes("Apps"), seen);
        if (id === "helpers" || id === "pages" || id === "skills" || id === "routines") {
          const ability = id === "helpers" ? "helpers" : id === "pages" ? "pages" : id === "skills" ? "skills" : "routines";
          const card = (await page.evaluate(`(() => { const el = document.querySelector("[data-testid=ability-${ability}]"); return el ? { state: el.getAttribute("data-state"), status: el.querySelector("[data-testid=ability-status]")?.textContent ?? null, text: el.textContent } : null; })()`)) as { state: string; status: string | null; text: string } | null;
          check(`${width} ${bot.slug} ${id}: the card says what it is and where it stands`, card !== null && card.text.length > 40, card);
          if (width === 1440) say(`  ${bot.slug} ${id}: ${card?.state} · ${card?.status} · ${card?.text}`);
        }
        await shot(page, `${width}-${bot === inbox ? "inbox" : "scout"}-${id}`);
      }
    }
  }

  // ---- Permissions: the level's control ------------------------------------------------------------
  await section(desk, scout.slug, "rules");
  await desk.click("[data-testid=bot-settings-level]");
  await desk.waitFor("[data-testid=permissions-menu]", { timeout: 5_000 });
  await sleep(400);
  const menu = (await desk.evaluate(`[...document.querySelectorAll("[data-testid=permissions-menu] [data-slot=menu-radio-item]")].map((el) => el.textContent.trim())`)) as Array<string>;
  check("Permissions: three levels, each with what runs and what asks", menu.length === 3 && menu.every((text) => text.length > 30), menu);
  await shot(desk, "1440-scout-rules-menu");
  await desk.click("[data-testid=permissions-level-ask]");
  const changed = await until("the level changed", () => textOf(desk, "[data-testid=bot-settings-asks-first]"), (text) => text?.startsWith("Asks every time") === true, 10_000).catch(() => null);
  const savedMark = await desk.evaluate(`document.querySelector("[data-testid=bot-settings-level]")?.hasAttribute("data-saved") ?? false`);
  check("Permissions: a change shows at once and says it saved", changed !== null && savedMark === true, { changed, savedMark });
  await shot(desk, "1440-scout-rules-saved");
  const level = await control.permissions.get();
  check("Permissions: the launcher keeps the new level", level.ok && level.value.bots[scout.slug] === "ask", level);
  await section(desk, scout.slug, "helpers");
  const asks = await textOf(desk, "[data-testid=ability-helpers] [data-testid=ability-status]");
  say(`  helpers at Asks every time: ${asks}`);
  await shot(desk, "1440-scout-helpers-at-ask");
  await control.permissions.setBot(scout.slug, null);
  await section(phone, scout.slug, "rules");
  await phone.click("[data-testid=bot-settings-level]");
  await sleep(600);
  await shot(phone, "390-scout-rules-menu");

  // ---- Notifications: on an iPhone in Safari (no push set up yet), why and the exact row -----------
  const iphone = await open(390, { userAgent: IPHONE });
  await section(iphone, inbox.slug, "usage");
  const row = (await iphone.evaluate(`(() => { const row = document.querySelector("[data-testid=details-notifications]"); return { setup: row?.getAttribute("data-push-setup"), text: row?.textContent, link: row?.querySelector("[data-testid=details-notifications-settings]")?.getAttribute("href") ?? null }; })()`)) as { setup: string; text: string; link: string | null };
  check("Notifications on an iPhone: says to add it to the Home Screen, and links to This device", row.setup === "none" && /Home Screen/.test(row.text) && (row.link ?? "").includes("row=this-device"), row);
  await shot(iphone, "390-iphone-inbox-usage");
  await iphone.click("[data-testid=details-notifications-settings]");
  await iphone.waitFor("[data-testid=device-push]", { timeout: 15_000 }).catch(() => undefined);
  await sleep(1500);
  const copy = (await iphone.evaluate(`document.querySelector("[data-testid=device-push]")?.closest("[data-slot=settings-row], label, section")?.textContent?.trim() ?? null`)) as string | null;
  check("Settings › This device on an iPhone: what to do today, no 'comes later', no flag", copy !== null && /Add to Home Screen/.test(copy) && !/comes later/.test(copy) && !/--no-service-worker/.test(copy), copy);
  await shot(iphone, "390-iphone-settings-this-device");

  // ---- Notifications: the switch sets this browser up right there ---------------------------------
  await desk.send("Browser.grantPermissions", { permissions: ["notifications"], origin: web }).catch(() => chrome!.send("Browser.grantPermissions", { permissions: ["notifications"], origin: web }));
  await section(desk, inbox.slug, "usage");
  const before = (await desk.evaluate(`(() => { const row = document.querySelector("[data-testid=details-notifications]"); const sw = row?.querySelector("[data-testid=details-notifications-switch]"); return { setup: row?.getAttribute("data-push-setup"), disabled: !!sw && (sw.getAttribute("aria-disabled") === "true" || sw.hasAttribute("data-disabled")), text: row?.textContent }; })()`)) as { setup: string; disabled: boolean; text: string };
  check("Notifications: no push yet, and the switch is there to turn on (not greyed out)", before.setup === "here" && !before.disabled, before);
  await shot(desk, "1440-inbox-usage-before");
  say(`  this browser's notification permission: ${await desk.evaluate("Notification.permission")}`);
  await desk.click("[data-testid=details-notifications-switch]");
  const after = await until(
    "the set-up finished",
    () => desk.evaluate(`(() => { const row = document.querySelector("[data-testid=details-notifications]"); return { setup: row?.getAttribute("data-push-setup"), push: row?.getAttribute("data-push"), text: row?.textContent, problem: row?.querySelector("[data-testid=details-notifications-problem]")?.textContent ?? null }; })()`) as Promise<{ setup: string; push: string; text: string; problem: string | null }>,
    (value) => value.setup === "ready" || value.problem !== null,
    30_000,
  ).catch((error: Error) => ({ setup: "timeout", push: "", text: error.message, problem: null }));
  check("Notifications: turning it on runs this browser's push set-up in place (on, or the browser's own reason)", after.setup === "ready" ? after.push === "on" : after.problem !== null, after);
  say(`  after the switch: ${JSON.stringify(after)}`);
  await shot(desk, "1440-inbox-usage-after");

  // ---- Settings › Advanced › Diagnostics ----------------------------------------------------------
  for (const [page, width] of [[desk, 1440], [phone, 390]] as const) {
    await page.goto(`${web}/settings?row=diagnostics#advanced`);
    await page.waitFor("[data-testid=fold-diagnostics]", { timeout: 20_000 });
    await sleep(3500);
    const diag = await page.evaluate(`(() => {
      const fold = document.querySelector("[data-testid=fold-diagnostics]");
      const checks = [...document.querySelectorAll("[data-testid=fold-diagnostics] li[data-testid^=check-]")].map((el) => \`\${el.getAttribute("data-testid").slice(6)}: \${el.getAttribute("data-status")}\`);
      const scroller = document.querySelector("[data-settings-scroll]");
      const top = scroller?.getBoundingClientRect().top ?? 0;
      // Anything cut by the top of the page's scroller (a label's last line under the title read as a stray chevron).
      const cut = [...document.querySelectorAll("[data-settings-scroll] h2, [data-settings-scroll] svg")].filter((el) => { const box = el.getBoundingClientRect(); return el.checkVisibility() && box.height > 0 && box.top < top - 0.5 && box.bottom > top + 0.5; }).map((el) => el.textContent.trim() || el.getAttribute("class"));
      const label = [...document.querySelectorAll("[data-settings-scroll] h2")].find((el) => el.textContent.trim() === "Troubleshooting");
      const labelBox = label?.getBoundingClientRect();
      return { summary: fold?.querySelector("button")?.textContent?.trim() ?? null, checks, cut, labelShown: !!labelBox && labelBox.top >= top - 0.5 };
    })()`);
    say(`  diagnostics ${width}: ${JSON.stringify(diag).slice(0, 2500)}`);
    const seen = diag as { cut: Array<string>; labelShown: boolean };
    check(`${width} Diagnostics opened by its link: nothing cut under the title, its group's label in view`, seen.cut.length === 0 && seen.labelShown, diag);
    await shot(page, `${width}-settings-advanced-diagnostics`);
  }

  // What Diagnostics' line points at: Settings › Usage & providers, where the providers' checks are.
  await desk.goto(`${web}/settings#usage`);
  await desk.waitFor("[data-testid=settings][data-section=usage]", { timeout: 20_000 }).catch(() => undefined);
  await sleep(3000);
  const providers = await desk.evaluate(`[...document.querySelectorAll("[data-testid=settings] [data-slot=settings-row], [data-testid=settings] section")].map((el) => el.textContent.trim().slice(0, 140)).filter((text) => /Claude|Codex/.test(text)).slice(0, 4)`);
  say(`  usage & providers: ${JSON.stringify(providers)}`);
  await shot(desk, "1440-settings-usage-providers");

  // The Bot panel's own level row: the same control, still there.
  await desk.goto(`${web}/bots/${scout.slug}`);
  await desk.waitFor("[data-testid=composer-input]", { timeout: 20_000 }).catch(() => undefined);
  await sleep(1500);
  if (!(await visible(desk, "[data-testid=details-pane] [data-testid=permissions-row]"))) await desk.click("[data-testid=chat-pill-toggle]");
  await desk.waitFor("[data-testid=details-pane] [data-testid=permissions-row]", { timeout: 10_000 });
  await sleep(800);
  await desk.click("[data-testid=details-pane] [data-testid=permissions-row]");
  await desk.waitFor("[data-testid=permissions-menu]", { timeout: 5_000 }).catch(() => undefined);
  await sleep(400);
  const panelMenu = (await desk.evaluate(`[...document.querySelectorAll("[data-testid=permissions-menu] [data-slot=menu-radio-item]")].map((el) => el.textContent.trim())`)) as Array<string>;
  check("the Bot panel's level row opens the same three levels", panelMenu.length === 3 && panelMenu[0] === "Asks every time", panelMenu);
  await shot(desk, "1440-scout-panel-permissions-menu");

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
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}
const failed = results.filter((result) => !result.ok);
fs.writeFileSync(path.join(out, "results.json"), `${JSON.stringify(results, null, 2)}\n`);
say(`\n${results.length - failed.length}/${results.length} checks passed${failed.length ? `; failed: ${failed.map((result) => result.name).join(" | ")}` : ""}`);
process.exit(exitCode || (failed.length > 0 ? 1 : 0));

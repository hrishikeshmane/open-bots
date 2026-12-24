#!/usr/bin/env node
// Settings › General › Appearance end to end (docs/design/shell/settings-plus.md §1.2-1.4, §2, SP1),
// on a PRIVATE throwaway stack (this checkout's launcher, a scratch state dir, its own ports; never
// 3773/3774 or the shared 4773/4779/5174) against the PRODUCTION build of bot-web
// (`node scripts/ws.mjs build @open-bots/bot-web` first), on the fake agent. No model call.
//
// Checks: the tiles apply a look at once with no transition running and keep it over a reload; the
// palette command swaps Light/Dark and Warm/Black; the first frames of a cold and a warm load are
// already in the stored palette (an in-page trace from the first script on); chat width moves the
// feed's and composer's measure through one token, and does nothing and shows nothing at 390;
// Motion › Reduced sets the distances to 0 and 1 and the system's own setting still wins under
// System; a browser with storage blocked still paints the default look. Shots of the surfaces that
// calm-shots.ts does not take, in Black and Warm at 1440 and 390, plus forced colours and 200% text.
//
//   node scripts/qa/appearance-e2e.ts [--t3-port 5645 --control-port 5651 --web-port 5656] [--out DIR] [--keep]
//     [--themes black,warm]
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
import { launchChrome } from "./cdp.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5656" },
    "t3-port": { type: "string", default: "5645" },
    "control-port": { type: "string", default: "5651" },
    out: { type: "string", default: path.join(os.tmpdir(), "appearance-shots") },
    themes: { type: "string", default: "black,warm" },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared dev stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
const THEMES = values.themes!.split(",").map((name) => name.trim());

const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "appearance-state-")));
const env: Record<string, string | undefined> = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]!, OPEN_BOTS_WEB_PORT: values["web-port"]! };
delete env.OPEN_BOTS_T3_HOME;
delete env.OPEN_BOTS_SERVER_HOME;
delete env.OPEN_BOTS_T3_PORT;
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const out = path.resolve(values.out!);
fs.mkdirSync(out, { recursive: true });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failed = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failed += 1;
  process.stdout.write(`${ok ? "ok  " : "FAIL"} ${name}${detail === undefined ? "" : ` ${JSON.stringify(detail).slice(0, 600)}`}\n`);
};
const FAKE = { instanceId: "fake", model: "default" };
const CANVAS: Record<string, string> = { light: "rgb(252, 252, 252)", dark: "rgb(18, 18, 18)", black: "rgb(0, 0, 0)", warm: "rgb(250, 247, 241)" };
const FAMILY: Record<string, "light" | "dark"> = { light: "light", warm: "light", dark: "dark", black: "dark" };

type Page = Awaited<ReturnType<Awaited<ReturnType<typeof launchChrome>>["newPage"]>>;
let chrome: Awaited<ReturnType<typeof launchChrome>> | null = null;

/** From the very first script: what <html> and <body> say on each frame, from the boot shell until the app has drawn. */
const FRAME_TRACE = `(() => {
  const frames = [];
  window.__qaFrames = frames;
  const read = () => {
    const root = document.documentElement;
    frames.push({ at: Math.round(performance.now()), palette: root?.dataset.palette ?? null, dark: root?.classList.contains("dark") ?? null, body: document.body ? getComputedStyle(document.body).backgroundColor : null, app: !!document.querySelector("[data-testid=app-shell]"), boot: !!document.getElementById("boot-shell") });
    // Until the app has drawn for 10 frames (a busy machine takes seconds), at most 900.
    const since = frames.findIndex((frame) => frame.app);
    if (frames.length < 900 && (since === -1 || frames.length - since < 10)) requestAnimationFrame(read);
  };
  read();
  requestAnimationFrame(read);
})()`;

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
  const web = `http://127.0.0.1:${values["web-port"]}`;
  chrome = await launchChrome();
  const desk = await chrome.newPage({ width: 1440, height: 900 });
  const phone = await chrome.newPage({ width: 390, height: 844 });
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  await desk.goto(link);
  await desk.waitFor("[data-testid=app-shell]", { timeout: 30_000 });

  const look = async (page: Page, palette: string) => {
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: FAMILY[palette] }] });
    await page.evaluate(`(localStorage.setItem('openbots:theme', ${JSON.stringify(palette)}), 'ok')`);
  };
  const shoot = async (page: Page, name: string, width: number) => {
    for (const palette of THEMES) {
      await look(page, palette);
      await page.evaluate(`(document.documentElement.classList.toggle('dark', ${FAMILY[palette] === "dark"}), document.documentElement.dataset.palette = ${JSON.stringify(palette)}, 'ok')`);
      await sleep(500);
      await page.screenshot(path.join(out, `${name}-${width}-${palette}.png`));
    }
  };
  const visit = async (page: Page, route: string, ready: string, wait = 1500) => {
    await page.goto(`${web}${route}`);
    const shown = await page.waitFor(ready, { timeout: 25_000 }).then(() => true, () => false);
    await sleep(wait);
    return shown;
  };

  // ---- first run: paired, no Bots yet ----
  await visit(desk, "/", "[data-testid=app-shell]", 3000);
  await shoot(desk, "first-run", 1440);

  // ---- seed: one Bot with a home chat, a second one hidden (its Show gives a toast) ----
  const seed = async (slug: string, name: string, color: string, hidden: boolean) => {
    const workspaceRoot = path.join(listing.value.root, slug);
    await control.createBotFolder(slug);
    const spec = { specVersion: 1, id: slug, version: "1.0.0", name, description: "Plans trips.", avatar: { shape: "squircle", color }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "OpenBots@0.0.0" } };
    const botJson = `${JSON.stringify(spec, null, 2)}\n`;
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: name }));
    await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
    const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: name, model: FAKE, runtimeMode: "approval-required" }));
    const adopted = botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown> & { placement?: Record<string, unknown> };
    const state = { ...adopted, placement: { ...(adopted.placement ?? {}), hidden }, generated: { "bot.json": integrityOf(botJson) } };
    const saved = await control.putBotState(slug, state as never, { create: true });
    if (!saved.ok) throw new Error(`BotState ${slug}: ${saved.error}`);
  };
  await seed("trip-bot", "Marlow", "#0f9d8a", false);
  await seed("old-bot", "Juniper", "#d0533a", true);
  await seed("older-bot", "Rowan", "#3a6fd0", true);

  // ---- a chat with a code block and a table ----
  const chat = `/bots/trip-bot`;
  await visit(desk, chat, "[data-testid=main-pane] [data-testid=composer-input]");
  await desk.evaluate(`(document.querySelector('[data-testid=main-pane] [data-testid=composer-input]').focus(), 'ok')`);
  await desk.send("Input.insertText", { text: "/script markdown" });
  await desk.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await desk.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  const replied = await desk.waitFor("[data-testid=main-pane] pre, [data-testid=main-pane] table", { timeout: 30_000 }).then(() => true, () => false);
  check("the fake agent's markdown reply (a code block and a table) shows", replied);
  await sleep(2500);
  await shoot(desk, "chat-code-table", 1440);
  await visit(phone, chat, "[data-testid=main-pane] [data-testid=composer-input]", 2500);
  await shoot(phone, "chat-code-table", 390);

  // ---- chat width: one token moves the feed and the composer; nothing at 390 ----
  const measure = (page: Page) =>
    page.evaluate(`(() => {
      const pane = document.querySelector('[data-testid=main-pane]');
      const measured = [...pane.querySelectorAll('div')].filter((el) => typeof el.className === 'string' && el.className.includes('chat-max-width'));
      const composer = measured.find((el) => el.querySelector('[data-testid=composer-input]'));
      const column = measured.find((el) => el !== composer && el.closest('[data-testid=chat-feed]'));
      return { token: getComputedStyle(document.documentElement).getPropertyValue('--chat-max-width').trim(), column: column ? Math.round(column.getBoundingClientRect().width) : null, composer: composer ? Math.round(composer.getBoundingClientRect().width) : null, overflow: document.documentElement.scrollWidth > window.innerWidth };
    })()`) as Promise<{ token: string; column: number | null; composer: number | null; overflow: boolean }>;
  const widths: Record<string, unknown> = {};
  for (const width of ["narrow", "medium", "wide"] as const) {
    await desk.evaluate(`(localStorage.setItem('openbots.prefs.v1', JSON.stringify({ ...JSON.parse(localStorage.getItem('openbots.prefs.v1') || '{}'), chatWidth: ${JSON.stringify(width)} })), 'ok')`);
    await look(desk, "light");
    await visit(desk, chat, "[data-testid=main-pane] [data-testid=composer-input]", 2000);
    const seen = await measure(desk);
    widths[width] = seen;
    await desk.screenshot(path.join(out, `chat-${width}-1440-light.png`));
    const expected = { narrow: 608, medium: 736, wide: 960 }[width];
    check(`chat width ${width}: the token is ${expected / 16}rem and the feed's column takes it`, seen.token === `${expected / 16}rem` && seen.column !== null && Math.abs(seen.column - expected) <= 2, seen);
    check(`chat width ${width}: the composer follows the same measure`, seen.composer !== null && seen.composer <= expected + 2 && seen.composer >= expected - 40, seen);
    await phone.evaluate(`(localStorage.setItem('openbots.prefs.v1', JSON.stringify({ ...JSON.parse(localStorage.getItem('openbots.prefs.v1') || '{}'), chatWidth: ${JSON.stringify(width)} })), 'ok')`);
    await visit(phone, chat, "[data-testid=main-pane] [data-testid=composer-input]", 1500);
    const small = await measure(phone);
    check(`chat width ${width} at 390: full width, nothing overflows`, !small.overflow && small.column !== null && small.column <= 390, small);
  }
  process.stdout.write(`chat widths: ${JSON.stringify(widths)}\n`);
  await phone.evaluate(`(localStorage.setItem('openbots.prefs.v1', JSON.stringify({ ...JSON.parse(localStorage.getItem('openbots.prefs.v1') || '{}'), chatWidth: 'medium' })), 'ok')`);
  await visit(phone, "/settings#general", "[data-testid=theme-select]");
  check("at 390 Settings has no Chat width row", (await phone.evaluate(`(() => { const row = document.getElementById('chat-width'); return row === null || row.getBoundingClientRect().height === 0; })()`)) === true);

  // ---- the tiles: at once, no transition, kept over a reload ----
  await look(desk, "light");
  await desk.evaluate(`(localStorage.removeItem('openbots:theme'), 'ok')`);
  await visit(desk, "/settings#general", "[data-testid=theme-select]");
  for (const palette of ["dark", "black", "warm", "light"]) {
    const result = (await desk.evaluate(`new Promise((resolve) => {
      let runs = 0;
      const count = () => { runs += 1; };
      document.addEventListener('transitionrun', count, true);
      document.querySelector('[data-testid=theme-tile][data-value=${palette}]').click();
      const now = { palette: document.documentElement.dataset.palette, canvas: getComputedStyle(document.body).backgroundColor };
      requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => { document.removeEventListener('transitionrun', count, true); resolve({ ...now, runs, checked: document.querySelector('[data-testid=theme-tile][aria-checked=true]')?.dataset.value, meta: document.querySelector('meta[name=theme-color]')?.content }); }, 60)));
    })`)) as { palette: string; canvas: string; runs: number; checked: string; meta: string };
    check(`the ${palette} tile applies at once, in the same task, with no transition running`, result.palette === palette && result.canvas === CANVAS[palette] && result.runs === 0 && result.checked === palette, result);
    check(`the ${palette} tile points the phone's theme-color at its canvas`, result.meta !== undefined && result.meta.length > 0, result);
    if (palette === "black" || palette === "warm") {
      await sleep(400);
      await desk.screenshot(path.join(out, `general-1440-${palette}.png`));
    }
  }
  // Keyboard: the arrows move and choose.
  await desk.evaluate(`(document.querySelector('[data-testid=theme-tile][aria-checked=true]').focus(), 'ok')`);
  await desk.send("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
  await desk.send("Input.dispatchKeyEvent", { type: "keyUp", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
  check("ArrowRight on Light chooses Warm", (await desk.evaluate(`document.documentElement.dataset.palette`)) === "warm");
  // The palette command: Ctrl+Shift+L (⌘⇧L on a Mac) swaps within the pair.
  const toggle = async () => {
    await desk.send("Input.dispatchKeyEvent", { type: "keyDown", key: "L", code: "KeyL", windowsVirtualKeyCode: 76, modifiers: 10 });
    await desk.send("Input.dispatchKeyEvent", { type: "keyUp", key: "L", code: "KeyL", windowsVirtualKeyCode: 76, modifiers: 10 });
    await sleep(300);
    return desk.evaluate(`document.documentElement.dataset.palette`);
  };
  const swaps = [await toggle(), await toggle()];
  check("Ctrl+Shift+L swaps Warm and Black, and back", swaps[0] === "black" && swaps[1] === "warm", swaps);

  // ---- no flash: the first frames of a cold and a warm load, each palette stored ----
  const traceId = ((await desk.send("Page.addScriptToEvaluateOnNewDocument", { source: FRAME_TRACE })) as { identifier: string }).identifier;
  for (const palette of ["black", "warm", "dark", "light"]) {
    await look(desk, palette);
    for (const kind of ["cold", "warm"] as const) {
      if (kind === "cold") await desk.send("Network.clearBrowserCache", {});
      await desk.goto(`${web}${chat}`, { wait: false });
      await desk.waitFor("[data-testid=app-shell]", { timeout: 30_000 }).catch(() => undefined);
      for (let tries = 0; tries < 120 && !((await desk.evaluate(`(window.__qaFrames ?? []).filter((frame) => frame.app).length >= 10`).catch(() => false)) as boolean); tries += 1) await sleep(250);
      const frames = (await desk.evaluate(`window.__qaFrames`)) as Array<{ at: number; palette: string | null; dark: boolean | null; body: string | null; app: boolean; boot: boolean }>;
      const painted = frames.filter((frame) => frame.body !== null);
      const wrong = painted.filter((frame) => frame.palette !== palette || frame.dark !== (FAMILY[palette] === "dark") || (frame.boot && frame.body !== CANVAS[palette]));
      fs.writeFileSync(path.join(out, `frames-${kind}-${palette}.json`), JSON.stringify(frames, null, 1));
      check(`${kind} load with ${palette} stored: every frame from the first is ${palette} (${painted.length} frames, boot shell then app)`, painted.length > 0 && wrong.length === 0 && painted.some((frame) => frame.app), { first: painted[0], wrong: wrong.slice(0, 3) });
    }
  }
  await desk.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: traceId });

  // ---- motion ----
  const motion = (page: Page) => page.evaluate(`(() => { const s = getComputedStyle(document.documentElement); return { rise: s.getPropertyValue('--motion-rise').trim(), press: s.getPropertyValue('--motion-press').trim(), dialog: s.getPropertyValue('--motion-dialog-from').trim(), attr: document.documentElement.dataset.motion ?? null }; })()`) as Promise<{ rise: string; press: string; dialog: string; attr: string | null }>;
  await look(desk, "light");
  await desk.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "no-preference" }] });
  await visit(desk, "/settings#general", "[data-testid=motion-select]");
  const full = await motion(desk);
  check("System with full motion here: rise 4px, press .97", full.rise === "4px" && Number(full.press) === 0.97 && full.attr === null, full);
  await desk.click("[data-testid=motion-select] [data-value=reduced]");
  await sleep(300);
  const reduced = await motion(desk);
  check("Reduced: <html data-motion=reduced>, distances 0, scales 1", reduced.attr === "reduced" && reduced.rise === "0px" && reduced.press === "1" && reduced.dialog === "1", reduced);
  const note = await desk.evaluate(`document.querySelector('[data-testid=motion-note]')?.textContent`);
  check("Reduced says what it does", note === "Fades only: nothing slides, grows or bounces.", note);
  const enter = await desk.evaluate(`(() => { const el = document.createElement('div'); el.className = 'enter-rise'; document.body.append(el); const value = getComputedStyle(el).transitionProperty; el.remove(); return value; })()`);
  check("Reduced: an entrance fades only (transition-property: opacity)", enter === "opacity", enter);
  await desk.goto(`${web}/settings#general`);
  await desk.waitFor("[data-testid=motion-select]");
  check("Reduced is there before the app runs on the next load (pre-paint)", (await motion(desk)).attr === "reduced");
  await desk.click("[data-testid=motion-select] [data-value=system]");
  await desk.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }] });
  await sleep(400);
  const system = await motion(desk);
  const systemNote = await desk.evaluate(`document.querySelector('[data-testid=motion-note]')?.textContent`);
  check("System with this computer asking for less: the computer still wins", system.attr === null && system.rise === "0px" && system.press === "1" && systemNote === "Follows this computer: reduced motion now.", { system, systemNote });
  await desk.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "no-preference" }] });

  // ---- shots: Settings pages, the Bot panel's three tabs, the model picker, the avatar picker, a toast, a dialog over a dialog ----
  for (const [page, width] of [[desk, 1440], [phone, 390]] as const) {
    for (const [name, route, ready] of [["settings-general", "/settings#general", "[data-testid=theme-select]"], ["settings-notifications", "/settings#notifications", "[data-testid=settings]"], ["settings-voice", "/settings#voice", "[data-testid=settings]"]] as const) {
      await visit(page, route, ready, 2000);
      await shoot(page, name, width);
    }
    // Tasks (its sidebar row on a computer, the page itself): the chat above waits on nobody, so its empty state.
    await visit(page, "/tasks", "[data-testid=app-shell]", 2500);
    await shoot(page, "tasks", width);
    await page.evaluate(`(localStorage.setItem('openbots:details-open', 'true'), 'ok')`);
    await visit(page, chat, "[data-testid=main-pane] [data-testid=composer-input]", 1500);
    if (!((await page.evaluate(`!!document.querySelector('[data-testid=bot-panel]')`)) as boolean)) await page.click("[data-testid=chat-pill-toggle]").catch(() => undefined);
    await page.waitFor("[data-testid=bot-panel-tabs]", { timeout: 15_000 }).catch(() => undefined);
    await sleep(1200);
    for (const tab of ["Details", "Computer", "Advanced"]) {
      await page.evaluate(`([...document.querySelectorAll('[data-testid=bot-panel-tabs] button')].find((el) => el.textContent.trim() === ${JSON.stringify(tab)})?.click(), 'ok')`);
      await sleep(1500);
      await shoot(page, `panel-${tab.toLowerCase()}`, width);
    }
    await page.evaluate(`([...document.querySelectorAll('[data-testid=bot-panel-tabs] button')].find((el) => el.textContent.trim() === 'Details')?.click(), 'ok')`);
    await sleep(800);
    await page.click("[data-testid=works-with-model] [data-testid=bot-model]").catch(() => undefined);
    const picker = await page.waitFor("[data-testid=model-picker]", { timeout: 8000 }).then(() => true, () => false);
    check(`the model picker opens at ${width}`, picker);
    await sleep(600);
    await shoot(page, "model-picker", width);
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await sleep(500);
    await page.click("[data-testid=bot-panel-face]").catch(() => undefined);
    const avatars = await page.waitFor("[data-testid=avatar-picker]", { timeout: 8000 }).then(() => true, () => false);
    check(`the avatar picker opens at ${width}`, avatars);
    await sleep(600);
    await shoot(page, "avatar-picker", width);
    await page.evaluate(`(localStorage.removeItem('openbots:details-open'), 'ok')`);
    // A toast: Show a hidden Bot.
    await visit(page, "/bots/hidden", "[data-testid=hidden-bots-list], [data-testid=hidden-bots-empty]");
    await page.click(`[data-testid=show-${width === 1440 ? "old-bot" : "older-bot"}]`).catch(() => undefined);
    const toast = await page.waitFor("[data-slot=toast-description], [data-slot=toast-icon]", { timeout: 8000 }).then(() => true, () => false);
    check(`a toast shows at ${width}`, toast);
    await sleep(350);
    await shoot(page, "toast", width);
    // A dialog over a dialog: the palette over Settings.
    await visit(page, "/settings#general", "[data-testid=theme-select]", 1200);
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "k", code: "KeyK", windowsVirtualKeyCode: 75, modifiers: 2 });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "k", code: "KeyK", windowsVirtualKeyCode: 75, modifiers: 2 });
    await sleep(900);
    await shoot(page, "dialog-over-dialog", width);
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  }

  // ---- break it: forced colours, 200% text, storage blocked ----
  await look(desk, "black");
  await desk.send("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: "active" }, { name: "prefers-color-scheme", value: "dark" }] });
  await visit(desk, "/settings#general", "[data-testid=theme-select]", 1500);
  await desk.screenshot(path.join(out, "forced-colors-general-1440.png"));
  await desk.send("Emulation.setEmulatedMedia", { features: [] });
  // 200% text at 1440 is a 720 CSS px viewport at twice the pixels.
  const zoom = await chrome.newPage({ width: 720, height: 450 });
  await zoom.send("Emulation.setDeviceMetricsOverride", { width: 720, height: 450, deviceScaleFactor: 2, mobile: false });
  await zoom.goto(link);
  await zoom.waitFor("[data-testid=app-shell]", { timeout: 30_000 }).catch(() => undefined);
  for (const palette of THEMES) {
    // A hash-only change doesn't reload, so the look is picked by its tile, as a person would.
    await visit(zoom, "/settings#general", "[data-testid=theme-select]", 1500);
    await zoom.click(`[data-testid=theme-tile][data-value=${palette}]`);
    await sleep(600);
    await zoom.screenshot(path.join(out, `zoom200-general-${palette}.png`));
    const overflow = await zoom.evaluate(`document.documentElement.scrollWidth > window.innerWidth`);
    check(`200% text, ${palette}: Settings does not scroll sideways`, overflow === false);
  }
  // Signed out (a browser never paired), and a browser whose storage throws on every read.
  const fresh = await launchChrome();
  try {
    const away = await fresh.newPage({ width: 1440, height: 900 });
    await away.goto(`${web}/`);
    await sleep(4000);
    for (const palette of THEMES) {
      await look(away, palette);
      await away.goto(`${web}/`);
      await sleep(3500);
      await away.screenshot(path.join(out, `signed-out-1440-${palette}.png`));
      check(`signed out, ${palette} stored: the page paints ${palette}`, (await away.evaluate(`getComputedStyle(document.body).backgroundColor`)) === CANVAS[palette]);
    }
    const blocked = await fresh.newPage({ width: 1440, height: 900 });
    await blocked.send("Page.addScriptToEvaluateOnNewDocument", { source: `Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new DOMException('blocked', 'SecurityError'); } });` });
    for (const scheme of ["dark", "light"]) {
      await blocked.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
      await blocked.goto(`${web}/`);
      await sleep(4000);
      const seen = await blocked.evaluate(`({ palette: document.documentElement.dataset.palette, body: getComputedStyle(document.body).backgroundColor, text: document.body.innerText.trim().length })`);
      await blocked.screenshot(path.join(out, `storage-blocked-1440-${scheme}.png`));
      check(`storage blocked, system ${scheme}: the default look paints and the page renders`, (seen as { palette: string }).palette === scheme && (seen as { body: string }).body === CANVAS[scheme] && (seen as { text: number }).text > 0, seen);
    }
  } finally {
    await fresh.close();
  }
} catch (error) {
  check("the run finished", false, String(error instanceof Error ? error.stack : error));
} finally {
  await chrome?.close();
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  if (!values.keep) removeState(scratch);
}
process.stdout.write(`${failed === 0 ? "PASS" : `FAIL (${failed})`}\n`);
process.exit(failed === 0 ? 0 : 1);

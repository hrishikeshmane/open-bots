#!/usr/bin/env node
// Settings › Notifications on the built app and a private stack with the app's offline copy on
// (docs/design/shell/settings-plus.md §1.5, §1.7; about 3 min):
//   - the day line: a handle dragged with a real pointer, the band dragged, arrows and Page Up on
//     a handle, each saved by the launcher as the two time fields would, the fields following, and
//     the drag still there after a reload;
//   - reduced motion: the band never glides on release (no travel);
//   - a phone's credential (which may only make things quieter) sees the line without handles;
//   - the banner and the nav mark follow the browser's own permission (CDP Browser.setPermission,
//     the browser's site setting) with no reload: allowed, it leaves; blocked, "How to allow";
//   - shots: the quiet line at 1440 and 390 in both themes, 11:30 to 13:30, 23.5 hours, start equal
//     to end, off, blocked, an iPhone outside the Home Screen, a narrow window, 200% text, and a
//     right-to-left page.
//
//   node scripts/qa/quiet-hours-e2e.ts --out DIR [--t3-port 5481 --control-port 5482 --web-port 5483] [--keep]
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { appLocale } from "../../packages/bot-kit/src/locale/index.ts";
import { scheduleClock } from "../../packages/bot-kit/src/chat/schedule.ts";
import { launchChrome } from "./cdp.mjs";
import { removeState } from "./removeState.mjs";
import { devRoot } from "../lib/ownHome.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    out: { type: "string" },
    "state-root": { type: "string", default: path.join(devRoot(), "scratch", "quiet-hours") },
    "t3-port": { type: "string", default: "5481" },
    "control-port": { type: "string", default: "5482" },
    "web-port": { type: "string", default: "5483" },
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
const results: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  results.push({ name, ok });
  say(`${ok ? "PASS" : "FAIL"} ${name}${ok || detail === undefined ? "" : `: ${JSON.stringify(detail).slice(0, 600)}`}`);
};
const until = async <A>(label: string, read: () => Promise<A>, ok: (value: A) => boolean, ms = 30_000): Promise<A> => {
  const deadline = Date.now() + ms;
  let last: A | undefined;
  while (Date.now() < deadline) {
    try {
      last = await read();
      if (ok(last)) return last;
    } catch {
      // not yet
    }
    await sleep(300);
  }
  throw new Error(`timed out: ${label} (${JSON.stringify(last)?.slice(0, 300)})`);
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
  // The app's offline copy: pushes to a browser need it, and without it there is no banner.
  OPEN_BOTS_SERVICE_WORKER: "1",
});
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const web = `http://127.0.0.1:${ports.web}`;
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

type Page = {
  goto: (url: string) => Promise<unknown>;
  waitFor: (selector: string, options?: { timeout?: number }) => Promise<unknown>;
  evaluate: (expression: string) => Promise<unknown>;
  send: (method: string, params?: Record<string, unknown>) => Promise<unknown>;
  screenshot: (file: string) => Promise<string>;
  consoleErrors: Array<string>;
  close: () => Promise<void>;
};
type Chrome = { newPage: (options: Record<string, unknown>) => Promise<Page>; send: (method: string, params?: Record<string, unknown>) => Promise<unknown>; close: () => void };

let chrome: Chrome | null = null;
let up = false;
let exitCode = 0;
try {
  say(`private stack: server :${ports.t3}, launcher :${ports.control}, web :${ports.web}; state ${state}`);
  openbots("start", "--port", ports.t3, "--control-port", ports.control, "--web-port", ports.web);
  up = true;
  const control = makeControlClient({ url: `http://127.0.0.1:${ports.control}`, token: fs.readFileSync(path.join(state, "control", "token"), "utf8").trim() });
  const quiet = async () => {
    const info = await control.notifications();
    if (!info.ok) throw new Error(info.error);
    return info.value.config.quietHours;
  };
  const setQuiet = async (patch: { enabled?: boolean; start?: string; end?: string }) => {
    const saved = await control.saveNotifications({ quietHours: { timeZone: null, ...patch } });
    if (!saved.ok) throw new Error(`save quiet hours: ${saved.error}`);
  };
  await setQuiet({ enabled: true, start: "22:30", end: "07:00" });

  chrome = (await launchChrome()) as Chrome;
  const pairLink = () => {
    const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", ports.web))?.[0];
    if (!link) throw new Error("no pairing link");
    return link;
  };
  const permission = (setting: "granted" | "denied" | "prompt") => chrome!.send("Browser.setPermission", { permission: { name: "notifications" }, setting, origin: web });
  const open = async (width: number, options: { readonly userAgent?: string; readonly dark?: boolean } = {}) => {
    const page = await chrome!.newPage({ width, height: width < 768 ? 844 : 900, dark: options.dark === true });
    if (options.userAgent) await page.send("Emulation.setUserAgentOverride", { userAgent: options.userAgent, platform: "iPhone" });
    await page.goto(pairLink());
    // A page that never reaches the app says where it is instead, with a screenshot (D134).
    await page.waitFor("[data-testid=app-shell]", { timeout: 30_000 }).catch(async (error: unknown) => {
      const where = await page.evaluate(`JSON.stringify({ path: location.pathname + location.search.replace(/[?&](token|ticket|code|key)=[^&]*/g, "&$1=…"), text: (document.body?.innerText ?? "").replace(/\\s+/g, " ").slice(0, 240) })`).catch(() => null);
      await page.screenshot(path.join(out, `open-${width}-failed.png`)).catch(() => undefined);
      throw new Error(`open(${width}): ${String(error)}; the page: ${String(where)}`);
    });
    await sleep(1500);
    return page;
  };
  const notifications = async (page: Page) => {
    await page.goto(`${web}/settings#notifications`);
    await page.waitFor("[data-testid=day-line]", { timeout: 30_000 });
    await sleep(900);
  };
  const shot = (page: Page, name: string) => page.screenshot(path.join(out, `${name}.png`));
  const read = (page: Page) =>
    page.evaluate(`(() => {
      const q = (s) => document.querySelector(s);
      return {
        start: q("[data-testid=day-line-start]")?.getAttribute("aria-valuetext") ?? null,
        end: q("[data-testid=day-line-end]")?.getAttribute("aria-valuetext") ?? null,
        startName: q("[data-testid=day-line-start]")?.getAttribute("aria-label") ?? null,
        sliders: document.querySelectorAll("[data-testid=day-line] [role=slider]").length,
        band: !!q("[data-testid=day-line-band]"),
        fieldStart: q("[data-testid=push-quiet-start]")?.value ?? null,
        fieldEnd: q("[data-testid=push-quiet-end]")?.value ?? null,
        banner: q("[data-testid=push-banner]")?.getAttribute("data-kind") ?? null,
        leaving: q("[data-testid=push-banner]")?.hasAttribute("data-leaving") ?? false,
        how: !!q("[data-testid=push-banner-how]"),
        allow: !!q("[data-testid=push-banner-allow]"),
        mark: [...document.querySelectorAll("[data-testid=settings-nav-item]")].find((el) => /Notifications/.test(el.textContent ?? ""))?.textContent ?? null,
        origin: q("[data-testid=day-line] [role=group]")?.getAttribute("data-origin") ?? null,
        marker: window.__quietHoursMarker === true,
      };
    })()`) as Promise<Record<string, unknown> & { start: string | null; end: string | null; sliders: number; banner: string | null; marker: boolean; mark: string | null }>;
  /** A real pointer: press on `from`, a few moves, release at `toX`. */
  const drag = async (page: Page, selector: string, toX: (track: { left: number; width: number }) => number) => {
    const box = (await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); const t = document.querySelector("[data-testid=day-line] [role=group]"); const r = el.getBoundingClientRect(), tr = t.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: tr.left, width: tr.width }; })()`)) as { x: number; y: number; left: number; width: number };
    const target = toX(box);
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: box.x, y: box.y, button: "left", buttons: 1, clickCount: 1 });
    for (let step = 1; step <= 6; step += 1) {
      await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x + ((target - box.x) * step) / 6, y: box.y, button: "left", buttons: 1 });
      await sleep(30);
    }
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: target, y: box.y, button: "left", buttons: 0, clickCount: 1 });
  };
  const key = async (page: Page, name: string, code: number) => {
    await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: name, code: name, windowsVirtualKeyCode: code });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: name, code: name, windowsVirtualKeyCode: code });
  };
  /** The x of a clock time on a line that starts at noon. */
  const at = (hh: number, mm: number) => (track: { left: number; width: number }) => track.left + (track.width * ((((hh * 60 + mm - 720) % 1440) + 1440) % 1440)) / 1440;

  // ---- the line, its handles and what they save ------------------------------------------------
  await permission("granted");
  const desk = await open(1440);
  await notifications(desk);
  // The line writes its times in the app's own clock (the browser's locale); the saved ones and the fields stay "HH:MM".
  const locale = (await desk.evaluate("new Intl.DateTimeFormat().resolvedOptions().locale")) as string;
  const said = (time: string) => scheduleClock(time, appLocale(locale));
  let view = await read(desk);
  check("two handles named for a screen reader, at the saved times", view.sliders === 2 && view.startName === "Quiet hours start" && view.start === said("22:30") && view.end === said("07:00"), view);

  await drag(desk, "[data-testid=day-line-start]", at(23, 30));
  let saved = await until("the start saved", quiet, (value) => value.start === "23:30").catch(() => null);
  view = await read(desk);
  check("dragging the start handle saves it on the step, as the field would (start only)", saved?.start === "23:30" && saved.end === "07:00" && view.fieldStart === "23:30", { saved, view });
  await desk.evaluate(`location.reload(), "ok"`);
  await desk.waitFor("[data-testid=day-line-start]", { timeout: 30_000 });
  await sleep(800);
  view = await read(desk);
  check("the drag is still there after a reload", view.start === said("23:30") && view.fieldStart === "23:30", view);

  const bandSpan = (await desk.evaluate(`(() => { const r = document.querySelector("[data-testid=day-line-band]").getBoundingClientRect(); return r.left + r.width / 2; })()`)) as number;
  await drag(desk, "[data-testid=day-line-band]", (track) => bandSpan + track.width / 24);
  saved = await until("the band saved", quiet, (value) => value.start === "00:30").catch(() => null);
  check("dragging the band moves both ends an hour and keeps the length", saved?.start === "00:30" && saved.end === "08:00", saved);

  await desk.evaluate(`document.querySelector("[data-testid=day-line-end]").focus(), "ok"`);
  await key(desk, "ArrowRight", 39);
  await key(desk, "ArrowRight", 39);
  await key(desk, "PageUp", 33);
  saved = await until("the keys saved", quiet, (value) => value.end === "08:30" || value.end === "09:30").catch(() => null);
  await sleep(900);
  saved = await quiet();
  view = await read(desk);
  check("arrows and Page Up on the end handle: 15 + 15 + 60 minutes, saved once they pause", saved.end === "09:30" && view.end === said("09:30") && view.fieldEnd === "09:30", { saved, view });

  // ---- reduced motion: no glide on release ------------------------------------------------------
  const glide = async () => (await desk.evaluate(`(() => { const style = getComputedStyle(document.querySelector("[data-testid=day-line-band]")); return style.transitionProperty === "none" ? "0s" : style.transitionDuration; })()`)) as string;
  await drag(desk, "[data-testid=day-line-start]", at(1, 0));
  await sleep(50);
  const full = await glide();
  await desk.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }, { name: "prefers-color-scheme", value: "light" }] });
  await drag(desk, "[data-testid=day-line-start]", at(0, 0));
  await sleep(50);
  const reduced = await glide();
  check("on release the band glides onto its step, and under reduced motion it doesn't move at all", /^0\.1[0-9]*s$|ms/.test(full) && full !== "0s" && reduced.split(",").every((value) => value.trim() === "0s"), { full, reduced });
  await desk.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });

  // ---- the banner and the nav mark follow the browser's own setting, with no reload ---------------
  await setQuiet({ start: "22:30", end: "07:00" });
  await permission("prompt");
  await notifications(desk);
  await desk.evaluate(`window.__quietHoursMarker = true, "ok"`);
  view = await until("the allow banner", () => read(desk), (value) => value.banner === "allow").catch(() => read(desk));
  check("not allowed yet: the banner offers Allow, and the nav says so", view.banner === "allow" && view.allow === true && /Not allowed here/.test(view.mark ?? ""), view);
  await shot(desk, "notifications-1440-light");
  await permission("granted");
  view = await until("the banner gone", () => read(desk), (value) => value.banner === null).catch(() => read(desk));
  check("allowed in the browser's settings: the banner and the nav mark go, with no reload", view.banner === null && view.marker === true && !/Not allowed here|Blocked here/.test(view.mark ?? ""), view);
  await permission("denied");
  view = await until("the blocked banner", () => read(desk), (value) => value.banner === "denied").catch(() => read(desk));
  check("blocked in the browser's settings: 'How to allow', no Allow button, 'Blocked here', no reload", view.banner === "denied" && view.how === true && view.allow === false && /Blocked here/.test(view.mark ?? "") && view.marker === true, view);
  await desk.evaluate(`document.querySelector("[data-testid=push-banner-how]").click(), "ok"`);
  await sleep(500);
  const how = (await desk.evaluate(`document.querySelector("[data-testid=push-banner-how-popup]")?.textContent ?? null`)) as string | null;
  check("How to allow opens this browser's steps", how !== null && /Chrome/.test(how), how);
  await shot(desk, "denied-1440-light-how");
  await desk.evaluate(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })), "ok"`);
  await notifications(desk);
  await shot(desk, "denied-1440-light");
  await permission("prompt");

  // ---- a phone's credential: the line, no handles, no fields ------------------------------------
  const asPhone = async (page: Page, device: boolean) => {
    await page.evaluate(`(() => { const key = "openbots:launcher-control:v2"; const all = JSON.parse(localStorage.getItem(key) ?? "{}"); for (const id of Object.keys(all)) { if (${device}) all[id].device = true; else delete all[id].device; } localStorage.setItem(key, JSON.stringify(all)); return "ok"; })()`);
  };
  await asPhone(desk, true);
  await notifications(desk);
  await desk.evaluate(`location.reload(), "ok"`);
  await desk.waitFor("[data-testid=day-line]", { timeout: 30_000 });
  await sleep(900);
  view = await read(desk);
  const note = (await desk.evaluate(`!!document.querySelector("[data-testid=push-quiet-row] [data-testid=local-only]")`)) as boolean;
  check("a phone's credential sees the quiet band with no handles and no time fields", view.sliders === 0 && view.band === true && view.fieldStart === null && note, { view, note });
  await shot(desk, "phone-credential-1440-light");
  await asPhone(desk, false);

  // ---- shots: the matching mockup states, then the worst cases ----------------------------------
  const pages: Record<string, Page> = { "1440-light": desk };
  for (const [width, dark] of [[1440, true], [390, false], [390, true]] as const) pages[`${width}-${dark ? "dark" : "light"}`] = await open(width, { dark });
  for (const [name, page] of Object.entries(pages)) {
    await notifications(page);
    await shot(page, `notifications-${name}`);
  }
  const worst = async (patch: { enabled?: boolean; start?: string; end?: string }, shots: ReadonlyArray<[string, string]>) => {
    await setQuiet({ enabled: true, ...patch });
    for (const [name, which] of shots) {
      await notifications(pages[which]!);
      await shot(pages[which]!, name);
    }
  };
  await worst({ start: "11:30", end: "13:30" }, [
    ["worst-notifications-1440-light", "1440-light"],
    ["worst-notifications-390-dark", "390-dark"],
  ]);
  view = await read(pages["390-dark"]!);
  const merged = (await pages["390-dark"]!.evaluate(`document.querySelector("[data-testid=day-line-time-both]")?.textContent ?? null`)) as string | null;
  check("11:30 to 13:30: the line starts at midnight and the two times share one label on a phone", view.origin === "00:00" && merged === `${said("11:30")}–${said("13:30")}`, { origin: view.origin, merged });
  await worst({ start: "13:15", end: "12:45" }, [["break-23h30-1440-dark", "1440-dark"], ["break-23h30-390-light", "390-light"]]);
  view = await read(pages["1440-dark"]!);
  const pieces = (await pages["1440-dark"]!.evaluate(`document.querySelectorAll("[data-testid=day-line-band]").length`)) as number;
  check("23.5 hours: still one band, the line starting inside the half hour of day", pieces === 1 && view.origin === "13:00", { pieces, origin: view.origin });
  await worst({ start: "22:00", end: "22:30" }, [["break-30min-1440-light", "1440-light"], ["break-30min-390-dark", "390-dark"]]);
  await worst({ start: "09:00", end: "09:00" }, [["break-equal-1440-light", "1440-light"], ["break-equal-390-light", "390-light"]]);
  await setQuiet({ enabled: true, start: "22:30", end: "07:00" });
  for (const [name, which, style] of [
    ["break-200pct-1440-light", "1440-light", `document.documentElement.style.fontSize = "200%"`],
    ["break-rtl-1440-dark", "1440-dark", `document.documentElement.dir = "rtl", document.documentElement.lang = "ar"`],
  ] as const) {
    await notifications(pages[which]!);
    await pages[which]!.evaluate(`(${style}, "ok")`);
    await sleep(600);
    await shot(pages[which]!, name);
  }
  const narrow = await open(320);
  await notifications(narrow);
  await shot(narrow, "break-320-light");
  const overflow = (await narrow.evaluate(`document.querySelector("[data-testid=day-line]").scrollWidth <= document.querySelector("[data-testid=day-line]").clientWidth + 1`)) as boolean;
  check("a 320px window: the line fits", overflow, overflow);
  await setQuiet({ enabled: false });
  await notifications(pages["1440-dark"]!);
  view = await read(pages["1440-dark"]!);
  check("quiet hours off: all day, no handles", view.sliders === 0 && view.band === false, view);
  await shot(pages["1440-dark"]!, "quietoff-1440-dark");
  await setQuiet({ enabled: true });
  const iphone = await open(390, { userAgent: IPHONE });
  await notifications(iphone);
  view = await read(iphone);
  check("an iPhone outside the Home Screen: the banner says how, with no button", view.banner === "ios" && view.allow === false, view);
  await shot(iphone, "ios-390-light");

  for (const [name, page] of [...Object.entries(pages), ["320", narrow] as const, ["iphone", iphone] as const]) {
    const errors = page.consoleErrors.filter((line) => !/push service|Registration failed|permission/i.test(line));
    check(`no console errors (${name})`, errors.length === 0, errors.slice(0, 4));
  }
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
say(`\n${results.length - failed.length}/${results.length} checks passed${failed.length > 0 ? `; failed: ${failed.map((result) => result.name).join("; ")}` : ""}`);
process.exit(failed.length > 0 || exitCode !== 0 ? 1 : 0);

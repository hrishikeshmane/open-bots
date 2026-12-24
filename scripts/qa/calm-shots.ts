#!/usr/bin/env node
// Before/after screenshots of every bot-web surface for a UI redesign ("calm" pass), on a PRIVATE
// throwaway stack with the fake agent (no model call, no credentials): this checkout's launcher, a
// scratch state dir, its own ports (never 3773/3774 or the shared 4773/4779/5174), and the
// PRODUCTION build of bot-web this checkout has (`node scripts/ws.mjs build @open-bots/bot-web`
// first), served by the launcher on --web-port. Run it once on the old build and once on the new
// one: the file names line up (`<surface>-<width>-<theme>.png`).
//
// Seeding (each step logs and carries on when it fails; manifest.json says what was skipped):
//   six Bots from the templates (Chief of Staff, Inbox Triage, Research Analyst, Expense Manager,
//   Travel Planner, Project Tracker),
//   planned like New Bot plans them (persona files, paused starter routines), on the fake agent in
//   approval-required mode; Chief of Staff in a section of the owner's ("Work") with a tag
//   ("Priority"); Inbox Triage has replies (one markdown); Research Analyst waits on an approval
//   (`/approve …`); Expense Manager asks a question (`/script question-other`); Chief of Staff's handoff to Inbox Triage waits for the owner; Expense Manager
//   ran a routine by hand; a little memory; a room of three with a few messages; Connect apps on the
//   fake Executor (Gmail and Calendar signed in, Slack not).
// Shots, each at 1440x900 and 390x844, dark and light (and search): home, chat, chat-approval, chat-question, chat-question-up, handoff, handoff-under-line,
// composer-focus, connect-apps, bot-panel, bot-edit, bot-settings, settings, channels, room, new-bot, the rest of the app,
// and four states set up per shot: answered-elsewhere, upload-retry, then once nothing waits,
// tasks-offline and new-room-full. A shot whose marker
// never shows is still taken once the app shell is up ("degraded" in the manifest); one that
// can't be taken is "failed". Nothing aborts the run.
//   DIR/manifest.json  every shot (status, what it waited for, errors) and the seeding steps
//   DIR/counts.json    per shot, the visible elements counted as quiet-e2e.ts counts them
//
//   node scripts/qa/calm-shots.ts --out DIR [--t3-port 4615 --control-port 4616 --web-port 5015] [--keep]
//     [--widths 1440,1180,900,390] [--surfaces home,chat,bot-panel]   (default: 1440 and 390, every surface;
//                 a phone on its side is WIDTHxHEIGHT, e.g. 844x390: touch and the phone's insets at that size;
//                 a touch tablet is WIDTHxHEIGHT-touch, e.g. 1024x768-touch: touch, a tablet's insets, the
//                 layout its width gets. With --strict and no --widths: 1440, 390, 844x390 and 1024x768-touch)
//     [--text-size 20]  the browser's default text size in px (16 by default), as a person sets it in the
//                 browser's settings; the file names stay the same, so a run at 20 compares with one at 16
//     [--themes dark,light,black,warm]   (default: dark,light; Black and Warm are Settings' other two looks)
//     [--strict]  exit 1 when a shot breaks a taste rule (DIR/rules.json, always written): more than one
//                 primary button in view, a filled button that is not a pill, a phone target a finger
//                 hits in under 44 px (PHONE_TARGET_EXCEPTIONS names the few on purpose), a settings group
//                 whose rows disagree about the icon tile, a line of words between a card's stacked
//                 buttons, a short button label on two lines, text under WCAG AA contrast (4.5:1, or 3:1
//                 for large text; CONTRAST_EXCEPTIONS is empty), a docked card over the chat header's
//                 controls, or a page that scrolls sideways; with
//                 --baseline, also words cut off by a box (clipped) or a label cut short (an ellipsis,
//                 a clamp) that the baseline's same shot did not have
//     [--baseline DIR]  an earlier run's DIR (counts.json): its clipped and cut words are the ones allowed
//     [--dialogs] also shoot three dialogs over a screen (a routine's, removing an app, unsaved changes); every shot's
//                 open dialog keeps its buttons that act reachable
//                 ("dialog actions": on screen and tappable, or in a scroller inside the dialog)
//     [--audit]   phone widths get an iPhone's safe-area insets (scripts/qa/phoneAudit.mjs), and each
//                 shot's page is checked against the phone's rules: DIR/audit.json, one line per finding
//     [--self-check]  only the phone-target probe's check on a planted page (no stack, no build, no --out);
//                 every run with a touch size runs it first and stops if the probe names the wrong controls
// Its parts: calm-shots-seed.ts (the seeded stack), calm-shots-surfaces.ts (every shot and how its screen is set
// up) and calm-shots-audit.ts (what each page is measured for, the probe's self-check, the taste rules).
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { devRoot } from "../lib/ownHome.mjs";
import { CALM_SHOTS_OPTIONS, calmShotsEnv } from "../lib/calmShots.mjs";
import { launchChrome } from "./cdp.mjs";
import { IPHONE_INSETS, phoneAudit } from "./phoneAudit.mjs";
import { auditPage, countAtoms, probeSelfCheck, tasteRules } from "./calm-shots-audit.ts";
import type { Page } from "./calm-shots-audit.ts";
import { seedStack } from "./calm-shots-seed.ts";
import { calmSurfaces } from "./calm-shots-surfaces.ts";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const USAGE = [
  "Usage: node scripts/qa/calm-shots.ts --out DIR [options]",
  "  Shots of every surface on a private stack with the fake agent, and the taste rules (the header of this file says more).",
  "  --out DIR            where the shots, manifest.json, counts.json and rules.json go (required)",
  "  --t3-port N          the private server's port (4615)",
  "  --control-port N     its control API's port (4616)",
  "  --web-port N         the web app's port (5015)",
  "  --keep               keep the scratch state and say where",
  "  --widths LIST        comma-separated: 1440 (a width), 844x390 (a phone on its side), 1024x768-touch (a touch tablet);",
  "                       1440,390 by default, 1440,390,844x390,1024x768-touch with --strict",
  "  --surfaces LIST      only these shots, by name (home,chat,bot-panel,…)",
  "  --themes LIST        dark, light, black, warm (dark,light)",
  "  --text-size PX       the browser's default text size, 9 to 72 (16)",
  "  --baseline DIR       an earlier run's DIR: only clipped or cut words it did not have break the rules",
  "  --strict             exit 1 when a shot breaks a taste rule",
  "  --audit              phone insets on phone widths, and each shot checked against the phone's rules (audit.json)",
  "  --dialogs            also shoot the dialogs over a screen",
  "  --self-check         only the phone-target probe's check on a planted page (no stack, no --out)",
  "  -h, --help           this, exit 0",
  "  Exit 0 done (with --strict, every rule kept); 1 a rule broken under --strict, a value it can't use or a failed run; 2 a flag it doesn't take, or no --out.",
].join("\n");
let parsed;
try {
  parsed = parseArgs({ options: CALM_SHOTS_OPTIONS });
} catch (error) {
  process.stdout.write(`calm-shots: ${(error as Error).message}\n${USAGE}\n`);
  process.exit(2);
}
const { values } = parsed;
if (values.help) {
  process.stdout.write(`${USAGE}\n`);
  process.exit(0);
}
// --self-check: only the phone-target probe's own check on a planted page (no stack, no build), as
// every run with a touch size does first. Exit 1 when the probe names the wrong controls.
if (values["self-check"]) {
  const problems = await probeSelfCheck();
  process.stdout.write(problems.length === 0 ? "phone-target probe: self-check ok\n" : `phone-target probe: self-check FAILED\n${problems.map((line) => `  ${line}\n`).join("")}`);
  process.exit(problems.length === 0 ? 0 : 1);
}
const THEMES = values.themes!.split(",").map((name) => name.trim());
if (THEMES.some((name) => !["dark", "light", "black", "warm"].includes(name))) throw new Error(`--themes: dark, light, black or warm (got ${values.themes})`);
// A plain width, WIDTHxHEIGHT for a phone on its side, or WIDTHxHEIGHT-touch for a touch tablet (its
// label, e.g. "844x390", names the shots). --strict holds a finger's sizes too: both touch shapes.
const widthList = values.widths ?? (values.strict ? "1440,390,844x390,1024x768-touch" : "1440,390");
const sizes = widthList.split(",").map((entry) => {
  const match = /^(\d+)(?:x(\d+))?(-touch)?$/.exec(entry.trim());
  return { width: Number(match?.[1] ?? Number.NaN), height: match?.[2] ? Number(match[2]) : null, tablet: match?.[3] !== undefined && match[2] !== undefined, label: entry.trim() };
});
if (sizes.some((size) => !Number.isInteger(size.width) || size.width < 320 || (size.height !== null && !Number.isInteger(size.height)))) throw new Error(`--widths: whole pixel widths (or WIDTHxHEIGHT, WIDTHxHEIGHT-touch), comma-separated (got ${widthList})`);
const textSize = values["text-size"] === undefined ? null : Number(values["text-size"]);
if (textSize !== null && !(Number.isInteger(textSize) && textSize >= 9 && textSize <= 72)) throw new Error(`--text-size: a whole px size from 9 to 72 (got ${values["text-size"]})`);
/** An earlier run's clipped and cut words per shot (--baseline): only new ones break the rules. */
const baseline = values.baseline ? (JSON.parse(fs.readFileSync(path.join(path.resolve(values.baseline), "counts.json"), "utf8")) as Record<string, { audit?: { clipped?: Array<string>; cut?: Array<string> } }>) : null;
const widths = sizes.map((size) => size.width);
const only = values.surfaces ? new Set(values.surfaces.split(",").map((name) => name.trim())) : null;
if (!values.out) {
  process.stdout.write(`calm-shots: --out DIR is required\n${USAGE}\n`);
  process.exit(2);
}
const ports = { t3: values["t3-port"]!, control: values["control-port"]!, web: values["web-port"]! };
for (const port of Object.values(ports)) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
const out = path.resolve(values.out);
fs.mkdirSync(out, { recursive: true });

const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 400);

/** A touch tablet's safe-area insets, held in landscape as a home screen app (status bar, home indicator). */
const TABLET_INSETS = { top: 24, bottom: 20, left: 0, right: 0 };


// ---- scratch state, env ------------------------------------------------------------------------
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "calm-shots-state-")));
fs.chmodSync(scratch, 0o700);
const state = path.join(scratch, "dev");
fs.mkdirSync(state, { mode: 0o700 });
// The server's name is "openbots-demo": it reads `hostnamectl --pretty`, so no host name shows.
const bin = path.join(scratch, "bin");
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, "hostnamectl"), "#!/bin/sh\necho openbots-demo\n", { mode: 0o755 });
// The dev stack's recorded sandbox tools (read only), so the sandbox is green as on a set-up machine.
const devTools = path.join(devRoot(), "tools");
if (fs.existsSync(path.join(devTools, "sandbox-tools.json"))) fs.cpSync(devTools, path.join(state, "tools"), { recursive: true });
// Never another install's state or port, and no model routing: Bots run on the fake agent only. The
// caller's download cache is kept, and so are this host's protections (secret dirs, live installs,
// denied MCP servers), from the shell or the caller's host.env (scripts/lib/calmShots.mjs).
const env: Record<string, string | undefined> = calmShotsEnv(process.env, { bin, state, ports });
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

// ---- the manifest ------------------------------------------------------------------------------
type Seed = { readonly step: string; readonly ok: boolean; readonly detail?: string };
type Shot = { readonly surface: string; readonly width: number; readonly theme: string; readonly file: string; readonly status: "ok" | "degraded" | "failed"; readonly url?: string; readonly waitedFor?: string; readonly notes: ReadonlyArray<string> };
const seeding: Array<Seed> = [];
const shots: Array<Shot> = [];
const counts: Record<string, unknown> = {};
const audit: Record<string, ReadonlyArray<{ rule: string; what: string }>> = {};
const writeManifest = () => {
  const summary = { ok: shots.filter((shot) => shot.status === "ok").length, degraded: shots.filter((shot) => shot.status === "degraded").length, failed: shots.filter((shot) => shot.status === "failed").length };
  fs.writeFileSync(path.join(out, "manifest.json"), `${JSON.stringify({ build: readBuild(), ports, summary, seeding, shots }, null, 2)}\n`);
  fs.writeFileSync(path.join(out, "counts.json"), `${JSON.stringify(counts, null, 2)}\n`);
  if (values.audit) fs.writeFileSync(path.join(out, "audit.json"), `${JSON.stringify(audit, null, 2)}\n`);
};
const readBuild = () => {
  try {
    return { checkout: repo, commit: execFileSync("git", ["-C", repo, "rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim(), dirty: execFileSync("git", ["-C", repo, "status", "--porcelain", "--", "apps", "packages"], { encoding: "utf8" }).trim() !== "" };
  } catch {
    return { checkout: repo };
  }
};
/** One seeding step: logged, recorded, and never fatal. */
const seed = async <A>(step: string, run: () => Promise<A>): Promise<A | null> => {
  try {
    const value = await run();
    seeding.push({ step, ok: true });
    say(`seed ok   ${step}`);
    return value;
  } catch (error) {
    seeding.push({ step, ok: false, detail: errorText(error) });
    say(`seed SKIP ${step}: ${errorText(error)}`);
    return null;
  }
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

// ---- the run -----------------------------------------------------------------------------------

type Chrome = { newPage: (options: Record<string, unknown>) => Promise<Page>; close: () => void };
let chrome = null as Chrome | null;
let up = false;
let exitCode = 0;
try {
  // A touch size measures what a finger hits: the probe checks itself first (seconds, before the stack).
  if (sizes.some((size) => size.width < 768 || size.height !== null)) {
    const problems = await probeSelfCheck();
    if (problems.length > 0) throw new Error(`the phone-target probe's self-check failed: ${problems.join("; ")}`);
    say("phone-target probe: self-check ok");
  }
  say(`private stack: server :${ports.t3}, launcher :${ports.control}, web :${ports.web}; state ${state}; build ${JSON.stringify(readBuild())}`);
  openbots("start", "--port", ports.t3, "--control-port", ports.control, "--web-port", ports.web);
  up = true;
  const control = makeControlClient({ url: `http://127.0.0.1:${ports.control}`, token: fs.readFileSync(path.join(state, "control", "token"), "utf8").trim() });
  await withT3Script(t3(), (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts"), "--resume"] }),
  );
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);

  const { homes, idle, sideChat, roomSlug, clearWaiting } = await seedStack({ control, listing, environmentId, t3, seed, until, sleep, state, scratch, openbots, repo });
  await sleep(1500);

  // ---- shots ---------------------------------------------------------------------------------
  chrome = (await launchChrome()) as Chrome;
  const desk = await chrome!.newPage({ width: 1440, height: 900, dark: true });
  /** The browser's default text size (--text-size), as its settings set it: what rem and the body follow. */
  const textSized = async (page: Page) => {
    if (textSize !== null) await page.send("Page.setFontSizes", { fontSizes: { standard: textSize } });
  };
  await textSized(desk);
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", ports.web))?.[0];
  if (!link) throw new Error("no pairing link");
  await desk.goto(link);
  await desk.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
  await sleep(3000);
  // One page per width (under 768 a phone: an iPhone's height for its width); the first is the paired desktop page.
  const PHONE_HEIGHT: Record<number, number> = { 320: 568, 375: 667, 390: 844, 393: 852, 402: 874, 430: 932, 440: 956 };
  type Phone = { readonly insets: { top: number; bottom: number; left: number; right: number } } | null;
  const pages: Array<readonly [Page, number, string, Phone]> = [];
  for (const { width, height, label, tablet } of sizes) {
    const sideways = height !== null;
    const phone: Phone = tablet ? { insets: TABLET_INSETS } : width < 768 ? { insets: IPHONE_INSETS.portrait } : sideways ? { insets: IPHONE_INSETS.landscape } : null;
    const page = width === 1440 && !sideways ? desk : await chrome!.newPage({ width, height: height ?? (width < 768 ? (PHONE_HEIGHT[width] ?? 844) : 900), dark: true, mobile: phone !== null });
    if (page !== desk) await textSized(page);
    if (values.audit && phone !== null) await page.send("Emulation.setSafeAreaInsetsOverride", { insets: phone.insets });
    pages.push([page, width, label, phone] as const);
  }

  // Paths and ports as a default install shows them, so a before and an after run read the same.
  const swaps: ReadonlyArray<readonly [string, string]> = [
    [state, "~/.openbots"],
    [`127.0.0.1:${ports.t3}`, "127.0.0.1:4773"],
    [`127.0.0.1:${ports.control}`, "127.0.0.1:4779"],
    [`127.0.0.1:${ports.web}`, "127.0.0.1:4773"],
  ];
  const asDefaultInstall = (page: Page) =>
    page.evaluate(`(() => {
      const swaps = ${JSON.stringify(swaps)};
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) for (const [from, to] of swaps) if (node.nodeValue.includes(from)) node.nodeValue = node.nodeValue.split(from).join(to);
    })()`);
  /** A look: its family as the system's colour scheme and `.dark`, and its palette (bot-ui useTheme) on <html>. */
  const theme = async (page: Page, name: boolean | string) => {
    const palette = typeof name === "string" ? name : name ? "dark" : "light";
    const dark = palette === "dark" || palette === "black";
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: dark ? "dark" : "light" }] });
    // Stored too: the app follows a system change for "system", which would put back Light or Dark.
    const stored = typeof name === "string" && name !== "dark" && name !== "light" ? `(() => { try { localStorage.setItem('openbots:theme', ${JSON.stringify(palette)}); } catch {} })(), ` : "";
    await page.evaluate(`(${stored}document.documentElement.classList.toggle('dark', ${dark}), document.documentElement.dataset.palette = ${JSON.stringify(palette)}, 'noop')`);
    await sleep(600);
  };
  /** Waits for any of these selectors to show; returns the one that did, or null. */
  const anyOf = async (page: Page, selectors: ReadonlyArray<string>, ms: number): Promise<string | null> => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      const found = (await page.evaluate(`(${JSON.stringify(selectors)}).find((selector) => [...document.querySelectorAll(selector)].some((el) => el.getBoundingClientRect().height > 0)) ?? null`).catch(() => null)) as string | null;
      if (found) return found;
      await sleep(250);
    }
    return null;
  };
  /** The most specific marker, waited for in full; then the fallbacks, briefly. */
  const firstOf = async (page: Page, selectors: ReadonlyArray<string>, ms: number): Promise<string | null> =>
    (await anyOf(page, selectors.slice(0, 1), ms)) ?? (selectors.length > 1 ? await anyOf(page, selectors.slice(1), 5_000) : null);
  /** Clicks the first of these selectors that exists and is visible; returns it, or null. */
  const clickFirst = async (page: Page, selectors: ReadonlyArray<string>): Promise<string | null> =>
    (await page.evaluate(`(() => { for (const selector of ${JSON.stringify(selectors)}) { const el = [...document.querySelectorAll(selector)].find((node) => node.getBoundingClientRect().height > 0); if (el) { el.scrollIntoView({ block: "center" }); el.click(); return selector; } } return null; })()`)) as string | null;

  /** One key press as a person makes it (`modifiers`: 2 Ctrl, 4 Meta, 8 Shift). */
  const press = async (page: Page, key: string, code: string, modifiers = 0, keyCode = 0) => {
    for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key, code, modifiers, windowsVirtualKeyCode: keyCode, ...(type === "keyDown" && modifiers === 0 && key.length === 1 ? { text: key } : {}) });
    await sleep(700);
  };
  const SURFACES = calmSurfaces({ homes, sideChat, roomSlug, idle, web, t3, control, chrome, scratch, firstOf, clickFirst, press, until, sleep, errorText });

  // The finale's state (nothing waiting) would change every other shot, so it comes last.
  for (const finale of [false, true]) {
  const these = SURFACES.filter((entry) => (only === null ? entry.dialog !== true || values.dialogs : only.has(entry.name)) && (entry.finale === true) === finale);
  if (finale && these.length > 0) await seed("nothing waits on the owner (the finale's shots)", clearWaiting);
  for (const [page, width, size, phone] of pages) {
    for (const surface of these) {
      const notes: Array<string> = [];
      const record = (theme: string, status: Shot["status"], extra: Partial<Shot> = {}) =>
        shots.push({ surface: surface.name, width, theme, file: `${surface.name}-${size}-${theme}.png`, status, notes: [...notes], ...extra });
      if (surface.path === null) {
        notes.push("not seeded (see seeding)");
        for (const name of THEMES) record(name, "failed");
        say(`shot FAIL ${surface.name}-${size}: not seeded`);
        writeManifest();
        continue;
      }
      try {
        // The Bot panel is closed at rest; a stored "open" from an earlier shot would leak into this one.
        await page.evaluate("(() => { try { localStorage.removeItem('openbots:details-open'); localStorage.removeItem('openbots:theme'); } catch {} return 'noop'; })()").catch(() => undefined);
        await theme(page, THEMES[0]!);
        await page.goto(`${web}${surface.path}`);
        const shell = await firstOf(page, ["[data-testid=app-shell]"], 30_000);
        if (!shell) throw new Error("the app shell never showed");
        const want = surface.ready(width);
        const found = await firstOf(page, want, 25_000);
        let status: Shot["status"] = found === want[0] ? "ok" : "degraded";
        if (found !== want[0]) notes.push(found === null ? `none of ${want.join(", ")} showed` : `${want[0]} never showed (found ${found})`);
        await sleep(2200);
        if (surface.prepare && !(await surface.prepare(page, width, notes))) status = "degraded";
        await asDefaultInstall(page);
        if (values.audit && phone !== null) {
          try {
            audit[`${surface.name}-${size}`] = (await page.evaluate(`(${phoneAudit.toString()})(${JSON.stringify(phone.insets)})`)) as ReadonlyArray<{ rule: string; what: string }>;
          } catch (error) {
            notes.push(`audit failed: ${errorText(error)}`);
          }
        }
        for (const name of THEMES) {
          await theme(page, name);
          await asDefaultInstall(page);
          const file = path.join(out, `${surface.name}-${size}-${name}.png`);
          await page.screenshot(file);
          try {
            const counted = (await page.evaluate(`(${countAtoms.toString()})()`)) as { total: number; items: Array<{ kind: string; text: string }> };
            const byKind: Record<string, number> = {};
            for (const item of counted.items) byKind[item.kind] = (byKind[item.kind] ?? 0) + 1;
            // The design audit (targets and contrast), for every size; a sideways phone is still a touch screen.
            const audit = await page.evaluate(`(${auditPage.toString()})(${phone !== null ? 44 : 24})`);
            counts[`${surface.name}-${size}-${name}`] = { total: counted.total, byKind, audit, items: counted.items };
          } catch (error) {
            notes.push(`count failed: ${errorText(error)}`);
          }
          record(name, status, { url: surface.path, ...(found === null ? {} : { waitedFor: found }) });
          say(`shot ${status === "ok" ? "ok  " : "WARN"} ${surface.name}-${size}-${name}${notes.length ? ` (${notes.join("; ")})` : ""}`);
        }
        await surface.after?.();
        // Close whatever the shot opened (a menu, the palette, the rail) before the next one.
        await press(page, "Escape", "Escape", 0, 27);
        if (surface.name === "sidebar-rail" && width >= 768) await press(page, "b", "KeyB", 2, 66);
      } catch (error) {
        notes.push(errorText(error));
        await surface.after?.().catch(() => undefined);
        for (const name of THEMES) {
          const file = `${surface.name}-${size}-${name}.png`;
          if (!shots.some((shot) => shot.file === file)) record(name, "failed", { url: surface.path });
        }
        say(`shot FAIL ${surface.name}-${size}: ${errorText(error)}`);
      }
      writeManifest();
    }
  }
  }
  writeManifest();
  const failed = shots.filter((shot) => shot.status !== "ok");
  const broken = tasteRules(counts, baseline);
  fs.writeFileSync(path.join(out, "rules.json"), `${JSON.stringify(broken, null, 2)}\n`);
  say(`taste rules: ${broken.length === 0 ? "all kept" : `${broken.length} broken (rules.json)`}`);
  for (const entry of broken) say(`  ${entry.rule}: ${entry.shot}: ${entry.what}`);
  if (values.strict && broken.length > 0) exitCode = 1;
  say(`\n${shots.length - failed.length}/${shots.length} shots ok${failed.length ? `; not ok: ${failed.map((shot) => `${shot.file} (${shot.status})`).join(", ")}` : ""}`);
  say(`seeding skipped: ${seeding.filter((step) => !step.ok).map((step) => step.step).join(", ") || "nothing"}`);
  say(`shots, manifest.json and counts.json in ${out}`);
} catch (error) {
  exitCode = 1;
  say(`run failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  writeManifest();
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
      say(`stop: ${errorText(error)}`);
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
process.exit(exitCode);

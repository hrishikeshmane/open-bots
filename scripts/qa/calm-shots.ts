#!/usr/bin/env node
// Before/after screenshots of every bot-web surface for a UI redesign ("calm" pass), on a PRIVATE
// throwaway stack with the fake agent (no model call, no credentials): this checkout's launcher, a
// scratch state dir, its own ports (never 3773/3774 or the shared 4773/4779/5174), and the
// PRODUCTION build of bot-web this checkout has (`node scripts/ws.mjs build @open-bots/bot-web`
// first), served by the launcher on --web-port. Run it once on the old build and once on the new
// one: the file names line up (`<surface>-<width>-<theme>.png`).
//
// Seeding (each step logs and carries on when it fails; manifest.json says what was skipped):
//   four Bots from the templates (Chief of Staff, Inbox Triage, Research Analyst, Expense Manager),
//   planned like New Bot plans them (persona files, paused starter routines), on the fake agent in
//   approval-required mode; Chief of Staff in a section of the owner's ("Work") with a tag
//   ("Priority"); Inbox Triage has replies (one markdown); Research Analyst waits on an approval
//   (`/approve …`); Expense Manager asks a question (`/script question-other`); Chief of Staff's handoff to Inbox Triage waits for the owner; Expense Manager
//   ran a routine by hand; a little memory; a room of three with a few messages; Connect apps on the
//   fake Executor (Gmail and Calendar signed in, Slack not).
// Shots, each at 1440x900 and 390x844, dark and light (and search, taste-3): home, chat, chat-approval, chat-question, handoff,
// composer-focus, connect-apps, bot-panel, bot-edit, bot-settings, settings, channels, room, new-bot. A shot whose marker
// never shows is still taken once the app shell is up ("degraded" in the manifest); one that
// can't be taken is "failed". Nothing aborts the run.
//   DIR/manifest.json  every shot (status, what it waited for, errors) and the seeding steps
//   DIR/counts.json    per shot, the visible elements counted as quiet-e2e.ts counts them
//
//   node scripts/qa/calm-shots.ts --out DIR [--t3-port 4615 --control-port 4616 --web-port 5015] [--keep]
//     [--widths 1440,1180,900,390] [--surfaces home,chat,bot-panel]   (default: 1440 and 390, every surface;
//                 a phone on its side is WIDTHxHEIGHT, e.g. 844x390: touch and the phone's insets at that size)
//     [--themes dark,light,black,warm]   (default: dark,light; Black and Warm are Settings' other two looks)
//     [--strict]  exit 1 when a shot breaks a taste rule (DIR/rules.json, always written): more than one
//                 primary button in view, a settings group whose rows disagree about the icon tile, a
//                 line of words between a card's stacked buttons, a short button label on two lines,
//                 or a page that scrolls sideways
//     [--audit]   phone widths get an iPhone's safe-area insets (scripts/qa/phoneAudit.mjs), and each
//                 shot's page is checked against the phone's rules: DIR/audit.json, one line per finding
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { botStateJson, draftFromTemplate, newBotState, planNewBot } from "../../packages/bot-kit/src/bots/plan.ts";
import { findTemplate } from "../../packages/bot-kit/src/bots/templates.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { newRoomMessageId } from "../../packages/bot-kit/src/control/rooms.ts";
import type { HandoffRecord } from "../../packages/bot-kit/src/handoffs/record.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
// @ts-ignore: plain JS helpers
import { launchChrome } from "./cdp.mjs";
// @ts-ignore: plain JS helpers
import { IPHONE_INSETS, phoneAudit } from "./phoneAudit.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    out: { type: "string" },
    "t3-port": { type: "string", default: "4615" },
    "control-port": { type: "string", default: "4616" },
    "web-port": { type: "string", default: "5015" },
    keep: { type: "boolean", default: false },
    widths: { type: "string", default: "1440,390" },
    surfaces: { type: "string" },
    themes: { type: "string", default: "dark,light" },
    audit: { type: "boolean", default: false },
    strict: { type: "boolean", default: false },
  },
});
const THEMES = values.themes!.split(",").map((name) => name.trim());
if (THEMES.some((name) => !["dark", "light", "black", "warm"].includes(name))) throw new Error(`--themes: dark, light, black or warm (got ${values.themes})`);
// A plain width, or WIDTHxHEIGHT for a phone on its side (its label, e.g. "844x390", names the shots).
const sizes = values.widths!.split(",").map((entry) => {
  const [width, height] = entry.trim().split("x").map(Number);
  return { width: width!, height: height ?? null, label: entry.trim() };
});
if (sizes.some((size) => !Number.isInteger(size.width) || size.width < 320 || (size.height !== null && !Number.isInteger(size.height)))) throw new Error(`--widths: whole pixel widths (or WIDTHxHEIGHT), comma-separated (got ${values.widths})`);
const widths = sizes.map((size) => size.width);
const only = values.surfaces ? new Set(values.surfaces.split(",").map((name) => name.trim())) : null;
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
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 400);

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
const devTools = path.join(os.homedir(), "opne-bots-dev", "tools");
if (fs.existsSync(path.join(devTools, "sandbox-tools.json"))) fs.cpSync(devTools, path.join(state, "tools"), { recursive: true });
const env: Record<string, string | undefined> = { ...process.env };
// Never another install's state or port, and no model routing: Bots run on the fake agent only.
for (const key of Object.keys(env)) if (/^(OPEN_BOTS_|ANTHROPIC_|CLAUDE_CODE_USE_|AWS_)|^(CLAUDE_CONFIG_DIR|CODEX_HOME)$/.test(key)) delete env[key];
Object.assign(env, {
  PATH: `${bin}:${process.env.PATH ?? "/usr/bin:/bin"}`,
  OPEN_BOTS_DEV: "1",
  // The room host reads no fake seat turn's tokens, so without it a room pauses after two turns.
  OPEN_BOTS_DEV_ROOM_ESTIMATED_IN_ROW: "1000",
  OPEN_BOTS_DEV_DIR: state,
  OPEN_BOTS_SERVER_PORT: ports.t3,
  OPEN_BOTS_CONTROL_PORT: ports.control,
  OPEN_BOTS_WEB_PORT: ports.web,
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

// ---- page functions (plain JS: serialized with toString and run in the page) --------------------

/**
 * quiet-e2e.ts's counter, unchanged: every visible control once (what is inside it is not counted
 * again), and outside controls every visible text, icon and dot. Message text is content, not
 * chrome. Only what is in the viewport.
 */
function countAtoms(rootSelector, full) {
  const root = (rootSelector ? document.querySelector(rootSelector) : null) ?? document.querySelector("[data-testid=app-shell]") ?? document.body;
  const CONTROL = "a[href],button,input,textarea,select,summary,[role=button],[role=switch],[role=checkbox],[role=tab],[role=menuitem],[role=radio]";
  const shown = (element) => {
    if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const box = element.getBoundingClientRect();
    if (box.width <= 1 || box.height <= 1) return false;
    return full || (box.bottom > 0 && box.right > 0 && box.top < innerHeight && box.left < innerWidth);
  };
  const ownText = (element) => [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim() !== "");
  const items = [];
  const walk = (element, inControl) => {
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
 * What a person feels and a screenshot hides (design-2): controls smaller than a finger on a phone
 * (44 px, Apple's minimum; 24 px, WCAG 2.2 AA, on a desktop), and text under WCAG AA contrast against
 * the first opaque background behind it (4.5:1, or 3:1 for 24 px / 18.66 px bold text). Only what is in
 * the viewport; a control inside a sentence (a link in a paragraph) is exempt, as WCAG exempts it.
 */
function auditPage(minTarget) {
  const parse = (color) => {
    const match = /rgba?\(([^)]+)\)/.exec(color);
    if (!match) return null;
    const parts = match[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
  };
  const lum = ({ r, g, b }) => {
    const f = (v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const over = (top, bottom) => ({ r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a), a: 1 });
  const background = (element) => {
    const layers = [];
    for (let node = element; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.backgroundImage !== "none") return null;
      const color = parse(style.backgroundColor);
      if (color && color.a > 0) {
        layers.push(color);
        if (color.a >= 1) break;
      }
    }
    let result = { r: 255, g: 255, b: 255, a: 1 };
    if (layers.length && layers[layers.length - 1].a >= 1) result = layers.pop();
    for (let index = layers.length - 1; index >= 0; index -= 1) result = over(layers[index], result);
    return result;
  };
  const inView = (box) => box.width > 1 && box.height > 1 && box.bottom > 0 && box.right > 0 && box.top < innerHeight && box.left < innerWidth;
  const label = (element) => (element.getAttribute("aria-label") || element.textContent || element.getAttribute("data-testid") || element.tagName).replace(/\s+/g, " ").trim().slice(0, 40);
  const small = [];
  const CONTROL = "a[href],button,input:not([type=hidden]),textarea,select,summary,[role=button],[role=switch],[role=checkbox],[role=tab],[role=menuitem],[role=radio],[role=option]";
  for (const element of document.querySelectorAll(CONTROL)) {
    if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const box = element.getBoundingClientRect();
    if (!inView(box)) continue;
    if (element.matches("a") && element.closest("p,li,td")) continue;
    if (element.closest("[data-sonner-toaster]")) continue;
    if (box.width < minTarget - 0.5 || box.height < minTarget - 0.5) small.push({ control: label(element), w: Math.round(box.width), h: Math.round(box.height) });
  }
  const low = [];
  const seen = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue.trim();
    if (!text) continue;
    const element = node.parentElement;
    if (!element || seen.has(element)) continue;
    seen.add(element);
    if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    if (element.closest("[aria-hidden=true],.sr-only,[disabled],[aria-disabled=true],[data-disabled]")) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    if (!inView(range.getBoundingClientRect())) continue;
    const style = getComputedStyle(element);
    let opacity = 1;
    for (let up = element; up; up = up.parentElement) opacity *= Number(getComputedStyle(up).opacity);
    const fg = parse(style.color);
    const bg = background(element);
    if (!fg || !bg) continue;
    const ink = over({ ...fg, a: fg.a * opacity }, bg);
    const [hi, lo] = [lum(ink), lum(bg)].sort((a, b) => b - a);
    const ratio = (hi + 0.05) / (lo + 0.05);
    const size = parseFloat(style.fontSize);
    const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
    if (ratio < (large ? 3 : 4.5)) low.push({ text: text.slice(0, 40), ratio: Math.round(ratio * 100) / 100, size });
  }
  // One primary action per screen (taste-3): visible, enabled buttons filled with the primary token.
  const probe = document.createElement("span");
  probe.style.background = "var(--primary)";
  document.body.append(probe);
  const primaryFill = getComputedStyle(probe).backgroundColor;
  probe.remove();
  const primaries = [];
  for (const element of document.querySelectorAll("button,a[href],[role=button]")) {
    if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || element.matches(":disabled,[aria-disabled=true]")) continue;
    if (!inView(element.getBoundingClientRect())) continue;
    if (element.closest("[inert]")) continue;
    // A chosen tab or chip is a state, not an action; the composer's Send is every chat's own and
    // shows filled only while there is text to send.
    if (element.matches("[aria-current]:not([aria-current=false]),[aria-pressed=true],[aria-selected=true],[data-pressed],[data-testid=composer-send]")) continue;
    if (getComputedStyle(element).backgroundColor === primaryFill) primaries.push(label(element));
  }
  // A settings group whose rows disagree about the icon tile: their titles start at two places.
  const mixedIcons = [];
  for (const group of document.querySelectorAll("[data-slot=settings-group]")) {
    if (!inView(group.getBoundingClientRect())) continue;
    // Its own rows (a SwitchRow wraps its row in a label), never a row nested in another row or another group.
    const rows = [...group.querySelectorAll("[data-slot=settings-row]")].filter((row) => row.closest("[data-slot=settings-group]") === group && !row.parentElement?.closest("[data-slot=settings-row]"));
    const withIcon = rows.filter((row) => row.querySelector("[data-slot=settings-row-icon]"));
    if (withIcon.length > 0 && withIcon.length < rows.length) mixedIcons.push(rows.filter((row) => !withIcon.includes(row)).map((row) => (row.querySelector("h3")?.textContent ?? "?").trim().slice(0, 40)).join(", "));
  }
  // A card's stacked actions keep together: no line of words sits between two of its buttons.
  const splitActions = [];
  for (const footer of document.querySelectorAll("[data-stack]")) {
    if (!inView(footer.getBoundingClientRect())) continue;
    const parts = [...footer.children].filter((child) => child.checkVisibility()).map((child) => ({ button: child.matches("button,[role=button]") || child.querySelector(":scope > button") !== null, top: child.getBoundingClientRect().top, text: (child.textContent ?? "").trim().slice(0, 40) })).sort((a, b) => a.top - b.top);
    for (let index = 1; index < parts.length - 1; index += 1) {
      if (!parts[index].button && parts.slice(0, index).some((part) => part.button) && parts.slice(index + 1).some((part) => part.button)) splitActions.push(parts[index].text);
    }
  }
  // A short button label never breaks over two lines ("Not / now" in a squeezed row).
  const wrapped = [];
  for (const element of document.querySelectorAll("button,[role=button]")) {
    if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || !inView(element.getBoundingClientRect())) continue;
    // A pick tile (a face over its name, aria-pressed) wraps its name under the face by design.
    if (element.matches("[aria-pressed]")) continue;
    const text = (element.textContent ?? "").replace(/\s+/g, " ").trim();
    if (text === "" || text.split(" ").length > 3) continue;
    // Its text's own line boxes (not an icon's or a face's), one line apart or more: a line break.
    const rects = [];
    const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = texts.nextNode(); node; node = texts.nextNode()) {
      if (!node.nodeValue.trim() || node.parentElement?.closest(".sr-only,[aria-hidden=true]") || !node.parentElement?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) if (rect.width > 1) rects.push(rect);
    }
    const tops = rects.map((rect) => rect.top).sort((a, b) => a - b);
    const line = Math.min(...rects.map((rect) => rect.height));
    if (tops.length > 1 && tops[tops.length - 1] - tops[0] >= line * 0.9) wrapped.push(text);
  }
  // Nothing scrolls sideways (a phone at 390 above all).
  const sideways = document.documentElement.scrollWidth > innerWidth + 1 ? document.documentElement.scrollWidth - innerWidth : 0;
  return { smallTargets: small, lowContrast: low, primaries, mixedIcons, splitActions, wrapped, sideways };
}

// ---- the run -----------------------------------------------------------------------------------

type Page = {
  goto: (url: string) => Promise<unknown>;
  waitFor: (selector: string, options?: { timeout?: number }) => Promise<unknown>;
  evaluate: (expression: string) => Promise<unknown>;
  click: (selector: string) => Promise<void>;
  send: (method: string, params?: Record<string, unknown>) => Promise<unknown>;
  screenshot: (file: string) => Promise<string>;
  close: () => Promise<void>;
};
let chrome: { newPage: (options: Record<string, unknown>) => Promise<Page>; close: () => void } | null = null;
let up = false;
let exitCode = 0;
try {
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

  // ---- seeding: four Bots from the templates ---------------------------------------------------
  const CHIEF = "chief-of-staff";
  const INBOX = "inbox-triage";
  const RESEARCH = "research-analyst";
  const EXPENSE = "expense-manager";
  // Two more: an empty chat (Travel Planner) and one that works while it is shot (Project Tracker).
  const TRAVEL = "travel-planner";
  const TRACKER = "project-tracker";
  const PLACEMENT: Record<string, { section: string; tag: string; pinned: boolean }> = {
    [CHIEF]: { section: "Work", tag: "Priority", pinned: true },
    [INBOX]: { section: "", tag: "", pinned: false },
    [RESEARCH]: { section: "", tag: "", pinned: false },
    [EXPENSE]: { section: "", tag: "", pinned: false },
    [TRAVEL]: { section: "", tag: "", pinned: false },
    [TRACKER]: { section: "", tag: "", pinned: false },
  };
  await seed("the owner's name (Alex)", async () => {
    const named = await control.owner.set("Alex");
    if (!named.ok) throw new Error(named.error);
  });
  const homes: Record<string, string> = {};
  const routineIds: Record<string, Array<string>> = {};
  for (const id of [CHIEF, INBOX, RESEARCH, EXPENSE, TRAVEL, TRACKER]) {
    await seed(`Bot ${id} from its template`, async () => {
      const template = findTemplate(id);
      if (!template) throw new Error(`no template ${id}`);
      const draft = { ...draftFromTemplate(template, { model: FAKE, avatar: template.avatar }), ...PLACEMENT[id]! };
      const now = new Date().toISOString();
      const plan = planNewBot({ draft, template, context: { root: listing.value.root, taken: Object.keys(homes), now, createdWith: "OpenBots@qa-calm-shots", driver: "acpRegistry" } });
      const folder = await control.createBotFolder(plan.slug);
      if (!folder.ok) throw new Error(`folder: ${folder.error}`);
      const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot: plan.workspaceRoot, title: plan.spec.name }));
      for (const [file, contents] of Object.entries(plan.files)) await withT3Script(t3(), (client) => client.writeFile(plan.workspaceRoot, file, contents));
      const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: plan.spec.name, model: FAKE, runtimeMode: "approval-required" }));
      await withT3Script(t3(), (client) => client.pinThread(threadId));
      const routineTasks: Record<string, string> = {};
      for (const routine of plan.routines) {
        const made = await withT3Script(t3(), (client) => client.upsertRoutine({ title: routine.title, prompt: routine.prompt, schedule: routine.schedule, enabled: false, projectId: projectId as never, threadId: threadId as never, model: FAKE }));
        routineTasks[routine.key] = made.id;
      }
      routineIds[plan.slug] = Object.values(routineTasks);
      const botState = newBotState({ plan, environmentId, projectId, homeThreadId: threadId, routineTasks, now, intro: false });
      const saved = await control.putBotState(plan.slug, botStateJson(botState), { create: true });
      if (!saved.ok) throw new Error(`BotState: ${saved.error}`);
      homes[plan.slug] = threadId;
    });
  }
  await seed("the bots provider and the handoff worker", async () => {
    await control.ensureBotsProvider();
    const handoffSettings = path.join(state, "control", "handoffs", "settings.json");
    await until("the handoff worker", async () => fs.existsSync(handoffSettings), (ok) => ok, 30_000);
  });

  const idle = async (slug: string, ms = 60_000) => until(`${slug} idle`, () => withT3Script(t3(), (client) => client.thread(homes[slug]!)), (view) => !view.running, ms);
  const ownerSend = async (slug: string, text: string) => {
    if (!homes[slug]) throw new Error(`no Bot ${slug}`);
    await idle(slug);
    await withT3Script(t3(), (client) => client.send(homes[slug]!, text));
    await sleep(500);
    await idle(slug);
  };
  const records = async (slug: string): Promise<ReadonlyArray<HandoffRecord>> => {
    const list = await control.handoffs.list(slug);
    return list.ok ? list.value.records : [];
  };

  await seed("Inbox Triage: a few messages, one markdown reply", async () => {
    await ownerSend(INBOX, "Anything urgent in my inbox this morning?");
    await ownerSend(INBOX, "Sort the newsletters into Later and keep receipts by month.");
    await ownerSend(INBOX, "/script markdown");
  });
  await seed("Project Tracker: a long reply, then a failed one", async () => {
    await ownerSend(TRACKER, "Give me the weekly brief.");
    await ownerSend(TRACKER, "/script long-reply");
    await ownerSend(TRACKER, "What changed since Monday?");
    await ownerSend(TRACKER, "/script fail");
  });
  await seed("memory for Chief of Staff and Inbox Triage", async () => {
    const memory: Record<string, Record<string, string>> = {
      [CHIEF]: {
        "MEMORY.md": "# Memory\n\n## Open loops\n\n- 2026-10-16: Send Sam the offsite dates by Friday.\n- 2026-10-15: Dana wants the Q4 budget sheet before planning.\n\n## Preferences\n\n- 2026-10-14: Morning brief under 15 lines, decisions first.\n",
        "USER.md": "- Name: Alex\n- Role and team: Head of Operations\n- Time zone and working hours: Europe/Lisbon, 9:00-18:00\n",
      },
      [INBOX]: { "MEMORY.md": "# Memory\n\n- 2026-10-15: Newsletters go to the digest, never the inbox.\n- 2026-10-14: Receipts are kept by month.\n" },
    };
    for (const [slug, files] of Object.entries(memory)) {
      for (const [file, contents] of Object.entries(files)) {
        const current = await control.memoryFile(slug, file);
        const saved = await control.putMemoryFile(slug, file, contents, { ifMatch: current.ok ? (current.etag ?? null) : null });
        if (!saved.ok) throw new Error(`${slug}/${file}: ${saved.error}`);
      }
    }
  });
  await seed("Expense Manager: a routine run by hand", async () => {
    const id = routineIds[EXPENSE]?.[0];
    if (!id) throw new Error("no starter routine");
    await withT3Script(t3(), (client) => client.runRoutineNow(id));
    await sleep(2000);
    await idle(EXPENSE, 60_000);
  });
  await seed("Chief of Staff: a handoff to Inbox Triage waiting for the owner", async () => {
    await ownerSend(CHIEF, "Can you ask Inbox Triage to draft a reply to Dana about the budget sheet?");
    await ownerSend(CHIEF, `/script handoff ${INBOX}`);
    await until("the handoff waits", () => records(CHIEF), (list) => list.some((record) => record.source.botId === CHIEF && record.state === "awaiting-owner"), 60_000);
  });
  await seed("Research Analyst: an approval pending", async () => {
    await ownerSend(RESEARCH, "Find three venues for the November offsite in Lisbon.");
    await idle(RESEARCH);
    await withT3Script(t3(), (client) => client.send(homes[RESEARCH]!, "/approve publish the venue notes to notes/offsite.md"));
    await until("the approval card", () => withT3Script(t3(), (client) => client.threadChat(homes[RESEARCH]!)), (chat) => chat.pending.approvals.some((approval) => approval.live), 60_000);
  });
  await seed("Expense Manager: a question waiting (one choice that takes your own words: Something else)", async () => {
    await ownerSend(EXPENSE, "Can you hold a venue for the offsite?");
    await withT3Script(t3(), (client) => client.send(homes[EXPENSE]!, "/script question-other"));
    await until("the question", () => withT3Script(t3(), (client) => client.threadChat(homes[EXPENSE]!)), (chat) => chat.pending.questions.length > 0, 60_000);
  });
  let roomSlug: string | null = null;
  await seed("a room of three with a few messages", async () => {
    const made = await control.rooms.create({ name: "Offsite", purpose: "Plan the November offsite", bots: [CHIEF, INBOX, EXPENSE], lead: CHIEF });
    if (!made.ok) throw new Error(`room: ${made.error}`);
    roomSlug = made.value.slug;
    const room = made.value;
    const mention = (slug: string) => `@${room.members.find((member) => member.slug === slug)?.mentionName ?? slug}`;
    const replies = async () => {
      const log = await control.rooms.log(room.slug);
      return log.ok ? log.value.filter((line) => line.kind === "reply").length : 0;
    };
    const roomSay = async (text: string, after: number) => {
      const posted = await control.rooms.post(room.slug, { id: newRoomMessageId(Date.now(), (count) => crypto.getRandomValues(new Uint8Array(count))), text });
      if (!posted.ok) throw new Error(`room post: ${posted.error}`);
      await until(`${after} room replies`, replies, (count) => count >= after, 120_000);
    };
    await roomSay("Where should we hold the offsite? 8 people, mid November.", 1);
    await roomSay(`${mention(INBOX)} ${mention(EXPENSE)} can we keep it under 10k?`, 3);
  });
  await seed("Connect apps on the fake Executor", async () => {
    const fixture = JSON.parse(fs.readFileSync(path.join(repo, "packages/connectors-mcp/integration/fake-executor.json"), "utf8")) as { apps: Array<Record<string, unknown>>; accountInfo: Record<string, Record<string, unknown>> };
    fixture.apps = fixture.apps.filter((app) => ["gmail", "google-calendar", "slack"].includes(String(app.slug)));
    if (fixture.accountInfo.acc_fake_work_mail) fixture.accountInfo.acc_fake_work_mail = { ...fixture.accountInfo.acc_fake_work_mail, label: "alex@example.com" };
    const fixtureFile = path.join(scratch, "executor-fixture.json");
    fs.writeFileSync(fixtureFile, JSON.stringify(fixture));
    openbots("executor", "setup", "--fake", "--fixture", fixtureFile);
    await until("the fake Executor answers", () => control.executor(), (read) => read.ok && read.value.configured && read.value.reachable, 60_000);
  });
  await sleep(1500);

  // ---- shots ---------------------------------------------------------------------------------
  chrome = (await launchChrome()) as typeof chrome;
  const desk = await chrome!.newPage({ width: 1440, height: 900, dark: true });
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", ports.web))?.[0];
  if (!link) throw new Error("no pairing link");
  await desk.goto(link);
  await desk.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
  await sleep(3000);
  // One page per width (under 768 a phone: an iPhone's height for its width); the first is the paired desktop page.
  const PHONE_HEIGHT: Record<number, number> = { 320: 568, 375: 667, 390: 844, 393: 852, 402: 874, 430: 932, 440: 956 };
  type Phone = { readonly insets: { top: number; bottom: number; left: number; right: number } } | null;
  const pages: Array<readonly [Page, number, string, Phone]> = [];
  for (const { width, height, label } of sizes) {
    const sideways = height !== null;
    const phone: Phone = width < 768 ? { insets: IPHONE_INSETS.portrait } : sideways ? { insets: IPHONE_INSETS.landscape } : null;
    const page = width === 1440 && !sideways ? desk : await chrome!.newPage({ width, height: height ?? (width < 768 ? (PHONE_HEIGHT[width] ?? 844) : 900), dark: true, mobile: phone !== null });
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

  type Surface = {
    readonly name: string;
    readonly path: string | null;
    /** What shows when the surface is ready, most specific first. */
    readonly ready: (width: number) => ReadonlyArray<string>;
    /** Puts the screen in its state after it loaded (open a panel, type); notes what it couldn't do. */
    readonly prepare?: (page: Page, width: number, notes: Array<string>) => Promise<boolean>;
    /** Puts things back after the shots (stop a reply it started). */
    readonly after?: () => Promise<void>;
  };
  /** One key press as a person makes it (`modifiers`: 2 Ctrl, 4 Meta, 8 Shift). */
  const press = async (page: Page, key: string, code: string, modifiers = 0, keyCode = 0) => {
    for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key, code, modifiers, windowsVirtualKeyCode: keyCode, ...(type === "keyDown" && modifiers === 0 && key.length === 1 ? { text: key } : {}) });
    await sleep(700);
  };
  const opened = async (page: Page, notes: Array<string>, selectors: ReadonlyArray<string>, what: string) => {
    const found = await firstOf(page, selectors, 8_000);
    if (!found) notes.push(`${what} never showed`);
    await sleep(500);
    return found !== null;
  };
  const SETTINGS_PAGES = ["general", "notifications", "voice", "usage", "permissions", "channels", "computer", "updates", "advanced"];
  const CHAT_READY = ["[data-testid=composer-input]", "[data-testid=composer]", "[data-testid=main-pane]"];
  const SURFACES: ReadonlyArray<Surface> = [
    { name: "home", path: "/", ready: (width) => (width < 768 ? ["[data-testid=roster-row]", "[data-testid=roster]", "[data-testid=home]"] : ["[data-testid=composer-input]", "[data-testid=home-empty]", "[data-testid=main-pane]"]) },
    { name: "chat", path: homes[INBOX] ? `/bots/${INBOX}` : null, ready: () => CHAT_READY },
    { name: "chat-approval", path: homes[RESEARCH] ? `/bots/${RESEARCH}` : null, ready: () => ["[data-testid=approval-card]", "[data-testid=decision-dock]", ...CHAT_READY] },
    { name: "chat-question", path: homes[EXPENSE] ? `/bots/${EXPENSE}` : null, ready: () => ["[data-testid=question-card]", "[data-testid=decision-dock]", ...CHAT_READY] },
    { name: "handoff", path: homes[CHIEF] ? `/bots/${CHIEF}` : null, ready: () => ["[data-testid=handoff-card]", "[data-testid=decision-dock]", ...CHAT_READY] },
    {
      name: "composer-focus",
      path: homes[INBOX] ? `/bots/${INBOX}` : null,
      ready: () => CHAT_READY,
      prepare: async (page, _width, notes) => {
        const focused = await page.evaluate(`(() => { const el = document.querySelector('[data-testid=composer-input]') ?? document.querySelector('[data-testid=composer] textarea, [data-testid=composer] [contenteditable=true], main textarea'); if (!el) return false; el.focus(); return document.activeElement === el; })()`);
        if (!focused) {
          notes.push("no composer input to focus");
          return false;
        }
        await page.send("Input.insertText", { text: "Draft a short reply to Dana: the budget sheet is coming before 11." });
        await sleep(400);
        return true;
      },
    },
    { name: "connect-apps", path: "/apps", ready: () => ["[data-testid=app-card]", "[data-testid=main-pane]"] },
    {
      name: "bot-panel",
      path: homes[CHIEF] ? `/bots/${CHIEF}` : null,
      ready: () => CHAT_READY,
      prepare: async (page, width, notes) => {
        const target = width < 768 ? ["[data-testid=details-drawer]", "[data-testid=details-pane]"] : ["[data-testid=details-pane]"];
        // The desktop header's toggle, else the phone's and tablet's header pill (ChatHeader `chat-pill-toggle`),
        // else the pill's own button, link or name.
        const clicked = await clickFirst(page, ['[aria-label="Toggle details"]', "[data-testid=chat-pill-toggle]", "[data-testid=chat-header-pill] button", "[data-testid=chat-header-pill] a", "[data-testid=chat-header-name]"]);
        if (!clicked) {
          notes.push("no Bot panel toggle (Toggle details, the header pill)");
          return false;
        }
        const open = await firstOf(page, target, 15_000);
        if (!open) notes.push(`clicked ${clicked}, but ${target.join(", ")} never showed`);
        await sleep(1200);
        return open !== null;
      },
    },
    // The edit form's Profile part: a sub-page of the Bot panel over the chat (shell design §4).
    { name: "bot-edit", path: homes[INBOX] ? `/bots/${INBOX}/edit?section=profile` : null, ready: () => ["[data-testid=bot-panel-subpage][data-page=profile] [data-testid=save-bot]", "[data-testid=bot-panel-subpage]", "[data-testid=main-pane]"] },
    // The old "{Name} settings" › Rules link: the panel's Permissions page (the levels, then the saved rules).
    { name: "bot-settings", path: homes[CHIEF] ? `/bots/${CHIEF}/edit?section=rules` : null, ready: () => ["[data-testid=bot-panel-subpage][data-page=permissions] [data-testid=permissions-levels]", "[data-testid=bot-panel-subpage]", "[data-testid=main-pane]"] },
    { name: "settings", path: "/settings#general", ready: () => ["[data-testid=settings]", "[data-testid=main-pane]"] },
    { name: "channels", path: "/settings#channels", ready: () => ["[data-section=channels]", "[data-testid=settings]", "[data-testid=main-pane]"] },
    { name: "room", path: roomSlug ? `/rooms/${roomSlug}` : null, ready: () => ["[data-testid=room-feed]", "[data-testid=room-view]", "[data-testid=main-pane]"] },
    { name: "new-bot", path: "/bots/new", ready: () => ["[data-testid=template-tiles]", "[data-testid=main-pane]"] },
    // ---- the rest of the app (design-2's sweep) ----
    {
      name: "sidebar-rail",
      path: homes[INBOX] ? `/bots/${INBOX}` : null,
      ready: () => CHAT_READY,
      prepare: async (page, width, notes) => {
        if (width < 768) {
          notes.push("no rail on a phone");
          return true;
        }
        await press(page, "b", "KeyB", 2, 66);
        await sleep(600);
        return true;
      },
      after: async () => undefined,
    },
    { name: "chat-empty", path: homes[TRAVEL] ? `/bots/${TRAVEL}` : null, ready: () => CHAT_READY },
    { name: "chat-long-failed", path: homes[TRACKER] ? `/bots/${TRACKER}` : null, ready: () => ["[data-testid=error-card]", ...CHAT_READY] },
    {
      name: "chat-mid-reply",
      path: homes[TRAVEL] ? `/bots/${TRAVEL}` : null,
      ready: () => CHAT_READY,
      prepare: async (_page, _width, notes) => {
        try {
          await idle(TRAVEL, 40_000);
          await withT3Script(t3(), (client) => client.send(homes[TRAVEL]!, "/script slow"));
          await sleep(3500);
          return true;
        } catch (error) {
          notes.push(`send: ${errorText(error)}`);
          return false;
        }
      },
      after: async () => {
        await withT3Script(t3(), (client) => client.interrupt(homes[TRAVEL]!)).catch(() => undefined);
        await idle(TRAVEL, 40_000).catch(() => undefined);
      },
    },
    { name: "tasks", path: "/tasks", ready: () => ["[data-testid=tasks-page]", "[data-testid=main-pane]"] },
    { name: "memory", path: homes[CHIEF] ? `/bots/${CHIEF}/memory` : null, ready: () => ["[data-testid=memory-page]", "[data-testid=main-pane]"] },
    { name: "files", path: homes[CHIEF] ? `/bots/${CHIEF}/files` : null, ready: () => ["[data-testid=files-page]", "[data-testid=main-pane]"] },
    { name: "hidden-bots", path: "/bots/hidden", ready: () => ["[data-testid=main-pane]"] },
    { name: "new-room", path: "/rooms/new", ready: () => ["[data-testid=main-pane]"] },
    { name: "bring-in", path: "/bring-in", ready: () => ["[data-testid=main-pane]"] },
    // Search with a word the seeded chats and the group chat both hold (taste-3).
    { name: "search", path: "/bots/search?q=offsite", ready: () => ["[data-testid=search-page-messages] [data-testid=search-result]", "[data-testid=search-page-input]", "[data-testid=main-pane]"] },
    ...SETTINGS_PAGES.map((id): Surface => ({ name: `settings-${id}`, path: `/settings#${id}`, ready: () => [`[data-testid=settings][data-section=${id}]`, "[data-testid=settings]", "[data-testid=main-pane]"] })),
    {
      name: "palette",
      path: homes[INBOX] ? `/bots/${INBOX}` : null,
      ready: () => CHAT_READY,
      prepare: async (page, _width, notes) => {
        await page.evaluate("(document.activeElement instanceof HTMLElement && document.activeElement.blur(), 'noop')");
        await press(page, "k", "KeyK", 2, 75);
        return opened(page, notes, ["[data-testid=command-palette]", "[data-testid=palette]"], "the palette");
      },
    },
    {
      name: "palette-typed",
      path: homes[INBOX] ? `/bots/${INBOX}` : null,
      ready: () => CHAT_READY,
      prepare: async (page, _width, notes) => {
        await page.evaluate("(document.activeElement instanceof HTMLElement && document.activeElement.blur(), 'noop')");
        // Open (a ⌘K that finds it open already would close it).
        if (!(await page.evaluate("!!document.querySelector('[data-testid=command-palette] input')"))) await press(page, "k", "KeyK", 2, 75);
        if (!(await opened(page, notes, ["[data-testid=command-palette] input"], "the palette"))) return false;
        await page.evaluate("(document.querySelector('[data-testid=command-palette] input')?.focus(), 'noop')");
        await page.send("Input.insertText", { text: "zzqx" });
        await sleep(600);
        return true;
      },
    },
    {
      name: "shortcut-sheet",
      path: homes[INBOX] ? `/bots/${INBOX}` : null,
      ready: () => CHAT_READY,
      prepare: async (page, width, notes) => {
        if (width < 768) {
          notes.push("no keyboard sheet on a phone");
          return true;
        }
        await page.evaluate("(document.activeElement instanceof HTMLElement && document.activeElement.blur(), 'noop')");
        await press(page, "?", "Slash", 8, 191);
        return opened(page, notes, ["[role=dialog]"], "the shortcut sheet");
      },
    },
    {
      name: "account-menu",
      path: homes[INBOX] ? `/bots/${INBOX}` : "/",
      ready: () => ["[data-testid=account-button]", "[data-testid=account-sheet-button]", ...CHAT_READY],
      prepare: async (page, _width, notes) => {
        const clicked = await clickFirst(page, ["[data-testid=account-button]", "[data-testid=account-sheet-button]"]);
        if (!clicked) {
          notes.push("no account button");
          return false;
        }
        return opened(page, notes, ["[data-testid=account-popover]", "[data-testid=account-sheet]"], "the account menu");
      },
    },
    {
      name: "bot-more-menu",
      path: homes[CHIEF] ? `/bots/${CHIEF}` : null,
      ready: () => CHAT_READY,
      prepare: async (page, _width, notes) => {
        const clicked = await clickFirst(page, ['[aria-label="More for the home chat"]', '[aria-label="More actions"]', '[aria-label="More"]']);
        if (!clicked) {
          notes.push("no More button");
          return false;
        }
        return opened(page, notes, ["[role=menu]"], "the menu");
      },
    },
  ];

  for (const [page, width, size, phone] of pages) {
    for (const surface of SURFACES.filter((entry) => only === null || only.has(entry.name))) {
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
          record(name, status, { url: surface.path, waitedFor: found ?? undefined });
          say(`shot ${status === "ok" ? "ok  " : "WARN"} ${surface.name}-${size}-${name}${notes.length ? ` (${notes.join("; ")})` : ""}`);
        }
        await surface.after?.();
        // Close whatever the shot opened (a menu, the palette, the rail) before the next one.
        await press(page, "Escape", "Escape", 0, 27);
        if (surface.name === "sidebar-rail" && width >= 768) await press(page, "b", "KeyB", 2, 66);
      } catch (error) {
        notes.push(errorText(error));
        for (const name of THEMES) {
          const file = `${surface.name}-${size}-${name}.png`;
          if (!shots.some((shot) => shot.file === file)) record(name, "failed", { url: surface.path });
        }
        say(`shot FAIL ${surface.name}-${size}: ${errorText(error)}`);
      }
      writeManifest();
    }
  }
  writeManifest();
  const failed = shots.filter((shot) => shot.status !== "ok");
  // The taste rules (taste-3), from each shot's audit: one primary in view, one title edge per settings group, no sideways scroll.
  const broken: Array<{ shot: string; rule: string; what: string }> = [];
  for (const [shot, entry] of Object.entries(counts)) {
    const found = (entry as { audit?: { primaries?: Array<string>; mixedIcons?: Array<string>; splitActions?: Array<string>; wrapped?: Array<string>; sideways?: number } }).audit;
    if (!found) continue;
    if ((found.primaries?.length ?? 0) > 1) broken.push({ shot, rule: "one primary", what: found.primaries!.join(" | ") });
    for (const rows of found.mixedIcons ?? []) broken.push({ shot, rule: "settings icons", what: `no icon tile: ${rows}` });
    for (const text of found.splitActions ?? []) broken.push({ shot, rule: "actions together", what: `words between a card's buttons: ${text}` });
    for (const text of found.wrapped ?? []) broken.push({ shot, rule: "labels on one line", what: `a short button label wraps: ${text}` });
    if ((found.sideways ?? 0) > 0) broken.push({ shot, rule: "no sideways scroll", what: `${found.sideways} px wider than the window` });
  }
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
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}
process.exit(exitCode);

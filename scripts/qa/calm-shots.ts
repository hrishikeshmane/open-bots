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
// Shots, each at 1440x900 and 390x844, dark and light (and search): home, chat, chat-approval, chat-question, handoff,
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
//                 buttons, a short button label on two lines, or a page that scrolls sideways; with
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
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { botStateJson, draftFromTemplate, newBotState, planNewBot } from "../../packages/bot-kit/src/bots/plan.ts";
import { findTemplate } from "../../packages/bot-kit/src/bots/templates.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { ANSWERED_ELSEWHERE } from "../../packages/bot-kit/src/chat/questions.ts";
import { newRoomMessageId } from "../../packages/bot-kit/src/control/rooms.ts";
import type { HandoffRecord } from "../../packages/bot-kit/src/handoffs/record.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
// @ts-ignore: plain JS helpers
import { CALM_SHOTS_OPTIONS, calmShotsEnv } from "../lib/calmShots.mjs";
// @ts-ignore: plain JS helpers
import { launchChrome } from "./cdp.mjs";
// @ts-ignore: plain JS helpers
import { IPHONE_INSETS, phoneAudit } from "./phoneAudit.mjs";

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
const FAKE = { instanceId: "fake", model: "default" };
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 400);

/**
 * Phone targets a finger hits in less than 44 px that are so on purpose, each with its reason. Kept
 * short: a new entry needs the reason a smaller target is right there, not that it is hard to fix.
 */
/** A touch tablet's safe-area insets, held in landscape as a home screen app (status bar, home indicator). */
const TABLET_INSETS = { top: 24, bottom: 20, left: 0, right: 0 };

const PHONE_TARGET_EXCEPTIONS: ReadonlyArray<{ readonly shot: RegExp; readonly testid: RegExp; readonly reason: string }> = [
  // The composer's field is one 28 px line that grows as it wraps; a tap anywhere on the composer's
  // ≥50 px surface around it focuses it (bot-web Composer.tsx `focusField`), which no probe can see.
  { shot: /./, testid: /^composer-input$/, reason: "the composer's surface around its field focuses the field" },
];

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

// ---- page functions (plain JS: serialized with toString and run in the page) --------------------

/**
 * Installed before a page loads (Page.addScriptToEvaluateOnNewDocument): its WebSockets can hold what
 * the server sends, as a slow connection would, until released, then hand it on in order.
 * `window.__calmShotsHeld.hold()` / `.release()`. Nothing is held until asked.
 */
function holdIncoming() {
  const Native = window.WebSocket;
  let holding = false;
  const held = [];
  class HeldWebSocket extends Native {
    constructor(...args) {
      super(...args);
      // The first listener, so it runs before the app's own (and its onmessage).
      super.addEventListener("message", (event) => {
        if (!holding || event.calmShotsReleased) return;
        event.stopImmediatePropagation();
        held.push(() => {
          const again = new MessageEvent("message", { data: event.data, origin: event.origin, lastEventId: event.lastEventId });
          again.calmShotsReleased = true;
          this.dispatchEvent(again);
        });
      });
    }
  }
  window.WebSocket = HeldWebSocket;
  window.__calmShotsHeld = {
    hold: () => {
      holding = true;
    },
    release: () => {
      holding = false;
      const count = held.length;
      for (const deliver of held.splice(0)) deliver();
      return count;
    },
  };
}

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
  // On a phone, what a finger hits, not the box: from the control's centre, how far
  // elementFromPoint still lands on it each way, 1 px at a time. A grown ::after (PHONE_HIT, ui/button's
  // pointer-coarse hit area) counts, since a hit on a pseudo-element is its element's; a neighbour on
  // top does not. A label or a clickable row around it (Connect apps' cards) forwards the tap, and the
  // screen's edge counts as a hit (a finger there still lands on it). A control whose centre is covered
  // is not tappable here at all and is left out.
  //
  // Not a target at this moment, so not measured, and listed in `notTargets` with why:
  // only a control a finger cannot reach right now, for one of two reasons, never by its name.
  //  - "scrolled out": its own box is not wholly inside the visible box of an ancestor that a person
  //    scrolls (overflow auto or scroll, with something to scroll); a scroll brings it out, whole.
  //    A clip by a box that does not scroll (overflow hidden) is the app's, so it is still measured.
  //  - "covered": what its centre hits belongs to another layer that does not hold it (an open
  //    sheet, a dialog, a menu, a popover, or a fixed or sticky bar over it); a finger there taps that.
  const hitTargets = [];
  const notTargets = [];
  const scrolledOut = (element, box) => {
    for (let node = element.parentElement; node && node !== document.body && node !== document.documentElement; node = node.parentElement) {
      const style = getComputedStyle(node);
      const scrollsX = ["auto", "scroll"].includes(style.overflowX) && node.scrollWidth > node.clientWidth + 1;
      const scrollsY = ["auto", "scroll"].includes(style.overflowY) && node.scrollHeight > node.clientHeight + 1;
      if (!scrollsX && !scrollsY) continue;
      const outer = node.getBoundingClientRect();
      const left = outer.left + node.clientLeft;
      const top = outer.top + node.clientTop;
      if (scrollsX && (box.left < left - 0.5 || box.right > left + node.clientWidth + 0.5)) return true;
      if (scrollsY && (box.top < top - 0.5 || box.bottom > top + node.clientHeight + 0.5)) return true;
    }
    return false;
  };
  const LAYER = "dialog,[popover],[role=dialog],[role=alertdialog],[role=menu],[role=listbox],[data-slot$=-popup]";
  const layerOf = (node) => {
    for (let up = node; up && up !== document.body && up !== document.documentElement; up = up.parentElement) {
      const { position } = getComputedStyle(up);
      if (position === "fixed" || position === "sticky" || up.matches(LAYER)) return up;
    }
    return null;
  };
  const coveredAtCentre = (element, host, x, y) => {
    const at = document.elementFromPoint(x, y);
    if (at === null || element.contains(at) || at.contains(element) || at.closest(CONTROL) === element) return false;
    if (host !== null && host.contains(at)) return false;
    const layer = layerOf(at);
    return layer !== null && !layer.contains(element);
  };
  // One control: measured, left out, or (scrolled out of its scroller, or under a bar) kept for the pass below.
  const later = [];
  const describe = (at) => (at ? `${at.tagName.toLowerCase()}${at.getAttribute("data-testid") ? `[${at.getAttribute("data-testid")}]` : ""}${at.getAttribute("data-slot") ? `[${at.getAttribute("data-slot")}]` : ""} "${label(at).slice(0, 24)}"` : "nothing");
  const measure = (element, scrolled) => {
    if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || element.matches(":disabled,[aria-disabled=true]")) return;
    if (element.closest("[inert],[aria-hidden=true],[data-sonner-toaster]")) return;
    const box = element.getBoundingClientRect();
    if (!inView(box)) return;
    if (element.matches("a") && element.closest("p,li,td,blockquote,[data-find-text],.prose,[data-markdown]")) return;
    let host = null;
    for (let node = element.parentElement; node && node !== document.body; node = node.parentElement) {
      if (node.matches(CONTROL)) break;
      if (node.matches("label") || (getComputedStyle(node).cursor === "pointer" && getComputedStyle(node.parentElement ?? document.body).cursor !== "pointer")) {
        host = node;
        break;
      }
    }
    const hits = (x, y) => {
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return true;
      const at = document.elementFromPoint(x, y);
      // No element there: past the viewport's edge (as above).
      if (at === null) return true;
      if (element.contains(at) || at.closest(CONTROL) === element) return true;
      // Inside its own box under something that takes no tap (a sticky composer, a scroller's clip):
      // where it sits after a scroll, not its size. Under another control it is a miss.
      if (x >= box.left && x < box.right && y >= box.top && y < box.bottom && at.closest(CONTROL) === null) return true;
      // Under an open menu or popover above it (it isn't tappable there until that closes).
      if (at.closest("[role=menu],[data-slot$=-popup]:not([data-slot=dialog-popup]):not([data-slot=alert-dialog-popup])") && !element.closest("[role=menu],[data-slot$=-popup]")) return true;
      // Under a bar that floats over the scroller (the chat's header pill: its layer takes no tap,
      // only its pill does): where a scroll left it, as above. A scroll brings it out.
      for (let up = at; up && up !== document.body; up = up.parentElement) {
        if (up.contains(element)) break;
        if (getComputedStyle(up).pointerEvents === "none") return true;
      }
      return host !== null && host.contains(at) && (at.closest(CONTROL) === null || !host.contains(at.closest(CONTROL)));
    };
    const cx = box.left + box.width / 2;
    const cy = box.top + box.height / 2;
    if (scrolledOut(element, box)) {
      // Measured where a scroll brings it (below), never left out for being off its scroller.
      if (scrolled) notTargets.push({ control: label(element), testid: element.getAttribute("data-testid") ?? "", why: "scrolled out" });
      else later.push(element);
      return;
    }
    if (coveredAtCentre(element, host, cx, cy)) {
      // A bar it scrolled under (a sticky composer) lets go of it after a scroll; an open sheet does not.
      if (scrolled) notTargets.push({ control: label(element), testid: element.getAttribute("data-testid") ?? "", why: "covered", by: describe(document.elementFromPoint(cx, cy)) });
      else later.push(element);
      return;
    }
    if (!hits(cx, cy)) return;
    // Where a reach stops short, what the finger lands on instead (for reading the rule's findings).
    const stops = [];
    const reach = (dx, dy) => {
      let steps = 0;
      // Up to the whole target size each way: a large control with a small one near its centre (a voice
      // tile's play button) is measured across, not cut at a fixed 30 px a side.
      while (steps < minTarget && hits(cx + dx * (steps + 1), cy + dy * (steps + 1))) steps += 1;
      if (steps < minTarget / 2 - 1) {
        const at = document.elementFromPoint(cx + dx * (steps + 1), cy + dy * (steps + 1));
        stops.push(`${dx < 0 ? "left" : dx > 0 ? "right" : dy < 0 ? "up" : "down"}: ${at ? `${at.tagName.toLowerCase()}${at.getAttribute("data-testid") ? `[${at.getAttribute("data-testid")}]` : ""}${at.getAttribute("data-slot") ? `[${at.getAttribute("data-slot")}]` : ""} "${label(at).slice(0, 24)}"` : "nothing"}`);
      }
      return steps;
    };
    const hitW = reach(-1, 0) + reach(1, 0) + 1;
    const hitH = reach(0, -1) + reach(0, 1) + 1;
    // 1 px of slack: the probe steps whole pixels from a centre that can sit on a half pixel.
    if (hitW < minTarget - 1 || hitH < minTarget - 1) hitTargets.push({ control: label(element), testid: element.getAttribute("data-testid") ?? "", w: Math.round(box.width), h: Math.round(box.height), hitW, hitH, stops, ...(scrolled ? { scrolledIntoView: true } : {}) });
  };
  if (minTarget >= 44) {
    for (const element of document.querySelectorAll(CONTROL)) measure(element, false);
    // A control scrolled out of its scroller, or scrolled under a bar, is not a target there, but it is
    // one a scroll away: each is scrolled into the middle of its scrollers, measured there
    // (`scrolledIntoView` on a finding), and every scroll position is put back at once, so the page
    // reads as it was shot. Only one that still cannot come out whole (its scroller is smaller than
    // it) is listed as "scrolled out", and one still covered (an open sheet) as "covered".
    for (const element of later) {
      const saved = [];
      for (let node = element.parentElement; node; node = node.parentElement) if (node.scrollTop !== 0 || node.scrollLeft !== 0 || node.scrollHeight > node.clientHeight || node.scrollWidth > node.clientWidth) saved.push([node, node.scrollTop, node.scrollLeft]);
      try {
        element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        measure(element, true);
      } finally {
        for (const [node, top, left] of saved) {
          node.scrollTop = top;
          node.scrollLeft = left;
        }
      }
    }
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
  // One primary action per screen: visible, enabled buttons filled with the primary token.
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
  // Filled buttons are pills (D142.3): a visible button filled with the primary or the destructive token
  // (bot-ui Button's default and destructive variants, or anything drawn like them) whose smallest
  // corner radius is under half its height. Disabled ones count (a disabled Save is still drawn); a
  // chosen chip is a state, as for one primary.
  probe.style.background = "var(--destructive)";
  document.body.append(probe);
  const destructiveFill = getComputedStyle(probe).backgroundColor;
  probe.remove();
  const squareFilled = [];
  for (const element of document.querySelectorAll("button,a[href],[role=button]")) {
    if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const box = element.getBoundingClientRect();
    if (!inView(box) || element.closest("[inert]")) continue;
    if (element.matches("[aria-current]:not([aria-current=false]),[aria-pressed=true],[aria-selected=true],[data-pressed]")) continue;
    const style = getComputedStyle(element);
    const fill = style.backgroundColor === primaryFill ? "" : style.backgroundColor === destructiveFill ? " (destructive)" : null;
    if (fill === null) continue;
    const corner = (value, side) => (value.endsWith("%") ? (parseFloat(value) / 100) * side : parseFloat(value));
    const radius = Math.min(...[style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomLeftRadius, style.borderBottomRightRadius].map((value) => corner(value.split(" ")[0], box.height)));
    if (radius < box.height / 2 - 0.5) squareFilled.push(`${label(element)}${fill} ${Math.round(box.height)}px tall, radius ${Math.round(radius)}px`);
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
  // Words a box cuts off (type-scale): a text whose line boxes reach past an ancestor that hides its
  // overflow (hidden or clip, not a scroller, which can be scrolled to), and labels cut short on
  // purpose (an ellipsis, a line clamp). At a larger text size neither may appear where the same shot
  // at the default had none (--baseline): boxes grow, words are never capped.
  // A label is a name, a title or a control's words. A secondary line (in the muted or faint ink:
  // a chat's last message, a group's members, a row's detail) is one line by design (calm-ui §0.2),
  // and so is a text inside [data-one-line] (a page's title in a one-line header): those may cut
  // sooner at a larger text size, since the whole text is a tap away.
  const clipped = [];
  const cut = [];
  const words = (element) => (element.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 48);
  const ink = (token) => {
    const probe = document.createElement("span");
    probe.style.color = `var(${token})`;
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  };
  const secondary = new Set([ink("--muted-foreground"), ink("--faint")]);
  for (const element of document.body.querySelectorAll("*")) {
    if (!inView(element.getBoundingClientRect()) || !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const style = getComputedStyle(element);
    const clamped = style.webkitLineClamp !== "none" && style.webkitLineClamp !== "" && element.scrollHeight > element.clientHeight + 1;
    const ellipsis = style.textOverflow === "ellipsis" && element.scrollWidth > element.clientWidth + 1;
    if (!(clamped || ellipsis) || words(element) === "") continue;
    // The box that cuts can be the line's wrapper: one holding a [data-one-line] line is that line.
    if (secondary.has(style.color) || element.closest("[data-one-line]") || element.querySelector("[data-one-line]")) continue;
    cut.push(words(element));
  }
  const seenClip = new Set();
  const textWalker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = textWalker.nextNode(); node; node = textWalker.nextNode()) {
    const owner = node.parentElement;
    if (!node.nodeValue.trim() || !owner || seenClip.has(owner)) continue;
    if (owner.closest(".sr-only,[aria-hidden=true],svg,[data-sonner-toaster]") || !owner.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const rect = range.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1 || !inView(rect)) continue;
    for (let up = owner; up && up !== document.body; up = up.parentElement) {
      const style = getComputedStyle(up);
      const x = style.overflowX;
      const y = style.overflowY;
      if (x === "visible" && y === "visible") continue;
      // A scroller shows the rest on a scroll; past it nothing clips this text that a person can't reach.
      if (["auto", "scroll"].includes(x) || ["auto", "scroll"].includes(y)) break;
      // Cut short on purpose (counted above), a fold that fades its end out ("Show more"), or a 1px
      // visually-hidden box.
      if (style.textOverflow === "ellipsis" || (style.webkitLineClamp !== "none" && style.webkitLineClamp !== "")) break;
      if ((style.maskImage && style.maskImage !== "none") || (style.webkitMaskImage && style.webkitMaskImage !== "none")) break;
      const box = up.getBoundingClientRect();
      if (box.width <= 1 || box.height <= 1) break;
      const left = box.left + up.clientLeft;
      const top = box.top + up.clientTop;
      const outX = x !== "visible" && (rect.left < left - 1 || rect.right > left + up.clientWidth + 1);
      const outY = y !== "visible" && (rect.top < top - 1 || rect.bottom > top + up.clientHeight + 1);
      if (outX || outY) {
        seenClip.add(owner);
        clipped.push(words(owner));
        break;
      }
    }
  }
  // An open dialog's buttons that act (its footer's, else its filled ones) are on screen and take a
  // tap where they are, or sit in a scroller inside the dialog that brings them into view.
  const unreachable = [];
  // The topmost open dialog only (the last one shown): one under it is covered by design.
  const open = [...document.querySelectorAll("[role=dialog],[role=alertdialog]")].filter((popup) => popup.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && inView(popup.getBoundingClientRect()));
  for (const popup of open.slice(-1)) {
    const footer = [...popup.querySelectorAll("[data-slot=dialog-footer] button,[data-slot=alert-dialog-footer] button,[data-slot=sheet-footer] button")];
    const acts = footer.length > 0 ? footer : [...popup.querySelectorAll("button")].filter((button) => /(?:^|\s)bg-(?:primary|destructive)(?:\s|$)/.test(button.className));
    for (const button of acts) {
      if (!button.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || button.matches(":disabled")) continue;
      const box = button.getBoundingClientRect();
      const whole = box.top >= -0.5 && box.left >= -0.5 && box.bottom <= innerHeight + 0.5 && box.right <= innerWidth + 0.5;
      const at = whole ? document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2) : null;
      if (whole && at !== null && (button.contains(at) || at.closest("button") === button)) continue;
      let scroller = false;
      for (let up = button.parentElement; up && up !== popup.parentElement; up = up.parentElement) {
        const { overflowX, overflowY } = getComputedStyle(up);
        if ((["auto", "scroll"].includes(overflowY) && up.scrollHeight > up.clientHeight + 1) || (["auto", "scroll"].includes(overflowX) && up.scrollWidth > up.clientWidth + 1)) scroller = true;
      }
      if (scroller) continue;
      unreachable.push(`${(button.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 32) || button.getAttribute("aria-label") || "a button"}${whole ? " (covered)" : ` (off screen: ${Math.round(box.top)}..${Math.round(box.bottom)} of ${innerHeight})`}`);
    }
  }
  // Nothing scrolls sideways (a phone at 390 above all).
  const sideways = document.documentElement.scrollWidth > innerWidth + 1 ? document.documentElement.scrollWidth - innerWidth : 0;
  return { smallTargets: small, hitTargets, notTargets, lowContrast: low, primaries, squareFilled, mixedIcons, splitActions, wrapped, sideways, clipped: [...new Set(clipped)], cut: [...new Set(cut)], unreachable };
}

/**
 * The phone-target probe's own check, on a planted page a phone's size, so a change to
 * the probe can neither hide a real small target nor bring back a control a finger cannot reach yet.
 * Named: a 24 px button in view, one in view inside a scroller, one scrolled away inside it and one
 * scrolled under its scroller's sticky bar (each measured where a scroll brings it), one whose grown
 * hit area a fixed bar cuts at its edge. Not named: 44 px
 * buttons (one of them half scrolled out of its scroller, above another button: whole once scrolled),
 * a 24 px button whose ::after makes 44 px, a 160 px tile with a play button 12 px right of its centre
 * (as a voice tile has). Not a target now: a 24 px button with a 44 px ::after
 * under an open fixed sheet. Returns what came out wrong (empty: ok).
 */
async function probeSelfCheck(): Promise<Array<string>> {
  const html = `<style>
    body { margin: 0; font: 16px sans-serif; }
    button { all: unset; box-sizing: border-box; position: absolute; display: block; background: #ccc; }
    .grown::after { content: ""; position: absolute; inset: -10px; }
  </style>
  <button data-testid="small" style="left: 20px; top: 20px; width: 24px; height: 24px">a</button>
  <button data-testid="big" style="left: 100px; top: 20px; width: 44px; height: 44px">b</button>
  <button class="grown" data-testid="grown" style="left: 200px; top: 30px; width: 24px; height: 24px">c</button>
  <div data-testid="scroller" style="position: absolute; left: 20px; top: 100px; width: 200px; height: 120px; overflow-y: auto">
    <div style="position: relative; height: 400px">
      <button data-testid="small-in-scroller" style="left: 10px; top: 10px; width: 24px; height: 24px">d</button>
      <button data-testid="scrolled-out" style="left: 10px; top: 90px; width: 44px; height: 44px">e</button>
      <button data-testid="small-scrolled-away" style="left: 60px; top: 300px; width: 24px; height: 24px">i</button>
    </div>
  </div>
  <button data-testid="tile" style="left: 120px; top: 380px; width: 160px; height: 120px">k</button>
  <button class="grown" data-testid="tile-play" style="left: 212px; top: 425px; width: 30px; height: 30px">l</button>
  <button data-testid="below" style="left: 0; top: 220px; width: 300px; height: 44px">f</button>
  <div data-scrolled="140" style="position: absolute; left: 240px; top: 100px; width: 140px; height: 120px; overflow-y: auto">
    <div style="position: sticky; z-index: 1; top: 0; height: 40px; margin-bottom: -40px; background: #eee"></div>
    <div style="position: relative; height: 400px">
      <button data-testid="small-under-sticky" style="left: 10px; top: 150px; width: 24px; height: 24px">j</button>
    </div>
  </div>
  <button class="grown" data-testid="edge-under-bar" style="left: 20px; top: 330px; width: 24px; height: 24px">g</button>
  <div style="position: fixed; left: 0; right: 0; top: 300px; height: 26px; background: #eee"></div>
  <button class="grown" data-testid="under-sheet" style="left: 20px; top: 560px; width: 24px; height: 24px">h</button>
  <div role="dialog" style="position: fixed; left: 0; right: 0; bottom: 0; height: 300px; background: #fff"></div>`;
  const browser = (await launchChrome()) as { newPage: (options: Record<string, unknown>) => Promise<Page>; close: () => void };
  try {
    const page = await browser.newPage({ width: 390, height: 844, mobile: true });
    // A phone's layout viewport (390 px wide), as the app's own meta tag gives it.
    await page.evaluate(`(document.head.innerHTML = '<meta name="viewport" content="width=device-width, initial-scale=1">', document.body.innerHTML = ${JSON.stringify(html)}, document.querySelectorAll("[data-scrolled]").forEach((node) => (node.scrollTop = Number(node.dataset.scrolled))), "noop")`);
    const found = (await page.evaluate(`(${auditPage.toString()})(44)`)) as { hitTargets: Array<{ testid: string }>; notTargets: Array<{ testid: string; why: string }> };
    const named = found.hitTargets.map((target) => target.testid).toSorted();
    const skipped = found.notTargets.map((target) => `${target.testid} (${target.why})`).toSorted();
    const problems: Array<string> = [];
    const wantNamed = ["edge-under-bar", "small", "small-in-scroller", "small-scrolled-away", "small-under-sticky"];
    const wantSkipped = ["under-sheet (covered)"];
    if (named.join() !== wantNamed.join()) problems.push(`named ${JSON.stringify(named)}, want ${JSON.stringify(wantNamed)}`);
    if (skipped.join() !== wantSkipped.join()) problems.push(`not targets ${JSON.stringify(skipped)}, want ${JSON.stringify(wantSkipped)}`);
    return problems;
  } catch (error) {
    return [`the check could not run: ${error instanceof Error ? error.message : String(error)}`];
  } finally {
    browser.close();
  }
}

// ---- the run -----------------------------------------------------------------------------------

type Page = {
  goto: (url: string) => Promise<unknown>;
  waitFor: (selector: string, options?: { timeout?: number }) => Promise<unknown>;
  evaluate: (expression: string) => Promise<unknown>;
  click: (selector: string) => Promise<void>;
  send: (method: string, params?: Record<string, unknown>) => Promise<unknown>;
  on: (listener: (message: { readonly method?: string; readonly params?: Record<string, unknown> }) => void) => () => void;
  screenshot: (file: string) => Promise<string>;
  close: () => Promise<void>;
};
let chrome: { newPage: (options: Record<string, unknown>) => Promise<Page>; close: () => void } | null = null;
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
  const projects: Record<string, string> = {};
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
      projects[plan.slug] = projectId;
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
  // A side chat of Expense Manager's for the shots that leave a mark in a chat (a raced answer, a
  // failed upload's words): its home chat's shots stay as they were.
  let sideChat: string | null = null;
  await seed("Expense Manager: a side chat (Venues)", async () => {
    if (!projects[EXPENSE]) throw new Error("no Bot expense-manager");
    sideChat = await withT3Script(t3(), (client) => client.launchThread({ projectId: projects[EXPENSE]! as never, title: "Venues", model: FAKE, runtimeMode: "approval-required" }));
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

  type Surface = {
    readonly name: string;
    readonly path: string | null;
    /** What shows when the surface is ready, most specific first. */
    readonly ready: (width: number) => ReadonlyArray<string>;
    /** Puts the screen in its state after it loaded (open a panel, type); notes what it couldn't do. */
    readonly prepare?: (page: Page, width: number, notes: Array<string>) => Promise<boolean>;
    /** Puts things back after the shots (stop a reply it started). */
    readonly after?: () => Promise<void>;
    /** Shot after every other shot at every size, once nothing waits on the owner (clearWaiting). */
    readonly finale?: boolean;
    /** A dialog over a screen (type-scale): shot when --dialogs is given or --surfaces names it. */
    readonly dialog?: boolean;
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
  /**
   * Answers what waits on the owner (the approval, both questions, the handoff, the failed reply), so
   * Tasks has nothing waiting: its offline line shows only then (TasksPage `tasks-nothing-waits`).
   */
  const clearWaiting = async () => {
    for (const slug of [RESEARCH, EXPENSE]) {
      const chat = await withT3Script(t3(), (client) => client.threadChat(homes[slug]!));
      for (const approval of chat.pending.approvals) await withT3Script(t3(), (client) => client.respond(homes[slug]!, approval.requestId, "decline"));
      for (const asked of chat.pending.questions) {
        const answers = Object.fromEntries(asked.questions.map((question) => [question.id, question.options[0]?.value ?? "Later"]));
        await withT3Script(t3(), (client) => client.answer(homes[slug]!, asked.requestId, answers));
      }
    }
    for (const record of await records(CHIEF)) if (record.state === "awaiting-owner") await control.handoffs.decline(record.id);
    // A reply that went well after the failed one: the chat no longer ends in a failure.
    await ownerSend(TRACKER, "Thanks, that's all for now.");
    for (const slug of [RESEARCH, EXPENSE, CHIEF]) await idle(slug, 60_000);
  };
  const SETTINGS_PAGES = ["general", "notifications", "voice", "usage", "permissions", "channels", "computer", "updates", "advanced"];
  const CHAT_READY = ["[data-testid=composer-input]", "[data-testid=composer]", "[data-testid=main-pane]"];
  // New group chat is a dialog over the page (its own marker; on a phone the page behind it is home).
  const NEW_ROOM_READY = ["[data-testid=new-room]", "[data-testid=main-pane]"];
  // One question with two picks, for the raced answer (card-race.ts's).
  // Tasks' line while the computer is out of reach (TasksPage TASKS_OFFLINE).
  const TASKS_OFFLINE = "Offline · showing what was saved";
  const RACE = { steps: [{ question: "One thing first.", fields: [{ id: "venue", title: "Venue", options: ["Lisbon", "Porto"] }] }, { say: "Holding it." }] };
  // What a shot changed that its `after` puts back: the cut uploads, an offline page, the extra group chats.
  let uncut: (() => Promise<void>) | null = null;
  let offline: Page | null = null;
  const extraRooms: Array<string> = [];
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
    { name: "new-room", path: "/rooms/new", ready: () => NEW_ROOM_READY },
    { name: "bring-in", path: "/bring-in", ready: () => ["[data-testid=main-pane]"] },
    // Search with a word the seeded chats and the group chat both hold.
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
      ready: (width) => (width < 768 ? CHAT_READY : ["[data-testid=account-button]", ...CHAT_READY]),
      // On a phone the account sheet's button is on home, not in a chat (the shot looked for it
      // on Inbox Triage's chat at 390 and never found it).
      prepare: async (page, width, notes) => {
        if (width < 768) {
          await page.goto(`${web}/`);
          if (!(await firstOf(page, ["[data-testid=account-sheet-button]"], 20_000))) {
            notes.push("no account button on the phone's home");
            return false;
          }
          await sleep(800);
        }
        const clicked = await clickFirst(page, width < 768 ? ["[data-testid=account-sheet-button]"] : ["[data-testid=account-button]"]);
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
      // A Bot's menu as a person opens it (the old selectors named the home chat's ⋯ in the
      // closed Bot panel and a message's hover toolbar, so it never opened): the sidebar row's ⋯ on a
      // desktop; on a phone, home and a long-press on the row (its contextmenu), the row's sheet.
      prepare: async (page, width, notes) => {
        if (width < 768) {
          await page.goto(`${web}/`);
          const row = `[data-testid=roster-row][data-slug=${CHIEF}]`;
          if (!(await firstOf(page, [row], 20_000))) {
            notes.push("no Chief of Staff row on the phone's home");
            return false;
          }
          await sleep(800);
          await page.evaluate(`(document.querySelector(${JSON.stringify(row)})?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })), 'noop')`);
          return opened(page, notes, ["[data-testid=row-sheet]"], "the row's sheet");
        }
        // Its ⋯ shows only while the row is hovered or holds focus (display none at rest): focus its link,
        // as a keyboard does (a pointer move there did not show it in a headless run).
        await page.evaluate(`(document.querySelector('[data-testid=roster-row][data-slug=${CHIEF}] a')?.focus(), 'noop')`);
        await sleep(400);
        const clicked = await clickFirst(page, ['[aria-label="More for Chief of Staff"]']);
        if (!clicked) {
          notes.push("no More for Chief of Staff in the sidebar");
          return false;
        }
        return opened(page, notes, ["[role=menu]"], "the menu");
      },
    },
    // ---- states calm-shots never reached before; last, so what they leave behind (a side
    // chat's answered card, extra group chats while one is shot) never reaches another shot ----
    {
      // A question this tab answered when another tab's answer was taken first: the line says
      // "Answered elsewhere first" with the answer used. As on a slow connection: this tab's page
      // hears nothing from the server for a moment (holdIncoming), a second tab of this browser
      // (signed in already) picks Lisbon, and once the server has taken it this tab picks Porto on
      // the card it still shows. The server refuses Porto; then the page hears it all, in order.
      name: "answered-elsewhere",
      path: sideChat ? `/bots/${EXPENSE}/chats/${sideChat}` : null,
      ready: () => CHAT_READY,
      prepare: async (page, _width, notes) => {
        const thread = sideChat!;
        const url = `${web}/bots/${EXPENSE}/chats/${thread}`;
        const OPTION = "[data-testid=decision-dock] [data-testid=question-option]";
        const pick = (choice: string) => `(() => { const node = [...document.querySelectorAll(${JSON.stringify(OPTION)})].find((each) => each.textContent.includes(${JSON.stringify(choice)})); node?.click(); return node !== undefined; })()`;
        const elsewhere = () => page.evaluate(`[...document.querySelectorAll('[data-testid=outcome-line]')].some((node) => node.checkVisibility() && node.textContent.includes(${JSON.stringify(ANSWERED_ELSEWHERE)}))`);
        const release = () => page.evaluate("(window.__calmShotsHeld?.release() ?? 0)").catch(() => undefined);
        const { identifier } = (await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `(${holdIncoming.toString()})()` })) as { identifier: string };
        let other: Page | null = null;
        let offSent: (() => void) | null = null;
        try {
          await page.goto(url);
          if (!(await firstOf(page, CHAT_READY, 25_000))) throw new Error("the side chat never showed again");
          other = await chrome!.newPage({ width: 1440, height: 900, dark: true });
          await other.goto(url);
          await until("the side chat idle", () => withT3Script(t3(), (client) => client.thread(thread)), (view) => !view.running, 40_000);
          await withT3Script(t3(), (client) => client.send(thread, `/script ${JSON.stringify(RACE)}`));
          if (!(await firstOf(page, [OPTION], 30_000)) || !(await firstOf(other, [OPTION], 30_000))) throw new Error("the question card never showed in both tabs");
          await page.evaluate("(window.__calmShotsHeld.hold(), 'noop')");
          if (!(await other.evaluate(pick("Lisbon")))) throw new Error("no Lisbon in the other tab");
          await until("the other tab's answer taken", () => withT3Script(t3(), (client) => client.threadChat(thread)), (chat) => chat.pending.questions.length === 0, 30_000);
          // This tab's answer leaves before the page hears that the question is closed.
          let sentAnswer: () => void = () => undefined;
          const sent = new Promise<void>((resolve) => (sentAnswer = resolve));
          offSent = page.on((message) => {
            const payload = (message.params as { response?: { payloadData?: string } } | undefined)?.response?.payloadData ?? "";
            if (message.method === "Network.webSocketFrameSent" && payload.includes("Porto")) sentAnswer();
          });
          if (!(await page.evaluate(pick("Porto")))) throw new Error("this tab's card closed before it answered");
          if (!(await Promise.race([sent.then(() => true), sleep(10_000).then(() => false)]))) throw new Error("this tab's answer never left");
          await release();
          if ((await until("the answered line", elsewhere, (seen) => seen === true, 10_000).catch(() => false)) !== true) notes.push("this tab was told its answer was taken");
        } catch (error) {
          notes.push(`the race: ${errorText(error)}`);
        } finally {
          offSent?.();
          await release();
          await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier }).catch(() => undefined);
          await other?.close().catch(() => undefined);
        }
        const shown = (await elsewhere().catch(() => false)) === true;
        if (!shown) notes.push(`"${ANSWERED_ELSEWHERE}" never showed`);
        else notes.splice(0);
        await sleep(800);
        return shown;
      },
    },
    {
      // A file whose upload got no answer (PR #180): the browser's PUT into the inbox is cut as a
      // dropped connection would cut it, so the line offers Retry with the words and the file kept.
      name: "upload-retry",
      path: sideChat ? `/bots/${EXPENSE}/chats/${sideChat}` : null,
      ready: () => CHAT_READY,
      prepare: async (page, _width, notes) => {
        const cut = page.on((message) => {
          if (message.method !== "Fetch.requestPaused") return;
          const { requestId, request } = message.params as { requestId: string; request: { method: string } };
          void page.send(request.method === "PUT" ? "Fetch.failRequest" : "Fetch.continueRequest", request.method === "PUT" ? { requestId, errorReason: "ConnectionReset" } : { requestId }).catch(() => undefined);
        });
        uncut = async () => {
          cut();
          await page.send("Fetch.disable").catch(() => undefined);
        };
        await page.send("Fetch.enable", { patterns: [{ urlPattern: "*/files/inbox/*", requestStage: "Request" }] });
        const file = path.join(scratch, "venues.csv");
        fs.writeFileSync(file, "venue,city,seats\nCasa do Rio,Lisbon,40\nPalacio,Porto,60\n");
        const input = (await page.send("Runtime.evaluate", { expression: "document.querySelector('[data-testid=main-pane] [data-testid=composer-file-input]')" })) as { result?: { objectId?: string } };
        if (!input.result?.objectId) {
          notes.push("no file input in the composer");
          return false;
        }
        await page.send("DOM.setFileInputFiles", { files: [file], objectId: input.result.objectId });
        if (!(await opened(page, notes, ["[data-testid=main-pane] [data-testid=composer-file]"], "the attached file"))) return false;
        await page.evaluate("(document.querySelector('[data-testid=main-pane] [data-testid=composer-input]')?.focus(), 'noop')");
        await page.send("Input.insertText", { text: "Here are the venues we talked about." });
        await sleep(300);
        if (!(await clickFirst(page, ["[data-testid=main-pane] [data-testid=composer-send]"]))) {
          notes.push("no Send");
          return false;
        }
        return opened(page, notes, ["[data-testid=composer-attach-retry]"], "Retry");
      },
      after: async () => {
        await uncut?.();
        uncut = null;
      },
    },
    {
      // Tasks with the computer out of reach: this browser goes offline once the page has its lists.
      name: "tasks-offline",
      path: "/tasks",
      finale: true,
      ready: () => ["[data-testid=tasks-nothing-waits]", "[data-testid=tasks-list]", "[data-testid=tasks-page]"],
      prepare: async (page, _width, notes) => {
        await page.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
        offline = page;
        const said = await until("the offline line", () => page.evaluate(`[...document.querySelectorAll('[data-testid=tasks-nothing-waits], [data-testid=tasks-empty-offline]')].some((node) => node.textContent.includes(${JSON.stringify(TASKS_OFFLINE)}))`), (seen) => seen === true, 30_000).catch(() => false);
        if (said !== true) notes.push(`"${TASKS_OFFLINE}" never showed`);
        await sleep(600);
        return said === true;
      },
      after: async () => {
        await offline?.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
        offline = null;
      },
    },
    {
      // New group chat at the cap: group chats up to it for this shot, and gone again after.
      name: "new-room-full",
      path: roomSlug ? "/rooms/new" : null,
      finale: true,
      ready: () => NEW_ROOM_READY,
      prepare: async (page, _width, notes) => {
        const list = await control.rooms.list();
        if (!list.ok) {
          notes.push(`rooms: ${list.error}`);
          return false;
        }
        for (let index = list.value.rooms.length; index < list.value.max; index += 1) {
          const made = await control.rooms.create({ name: `Team ${index + 1}`, bots: [TRAVEL, TRACKER], lead: TRAVEL });
          if (!made.ok) {
            notes.push(`room ${index + 1}: ${made.error}`);
            return false;
          }
          extraRooms.push(made.value.slug);
        }
        await page.goto(`${web}/rooms/new`);
        return opened(page, notes, ["[data-testid=new-room-full-close]"], "the at-the-cap dialog");
      },
      after: async () => {
        for (const slug of extraRooms.splice(0)) await control.rooms.remove(slug).catch(() => undefined);
      },
    },
    // Dialogs (--dialogs): on a phone held sideways (390px of height) the button that acts must
    // stay reachable and clear of the notch ("dialog actions"). Two earlier probes are left out:
    // chat-delete found no chat menu, and the Telegram sheet's /settings#channels never answered at
    // 844x390, which stalled every later shot.
    {
      name: "routine-dialog",
      dialog: true,
      // Last: an edit left unsaved under a dialog holds every later navigation.
      finale: true,
      path: homes[CHIEF] ? `/bots/${CHIEF}` : null,
      ready: () => CHAT_READY,
      prepare: async (page, _width, notes) => {
        if (!(await clickFirst(page, ['[aria-label="Toggle details"]', "[data-testid=chat-pill-toggle]", "[data-testid=chat-header-pill] button"]))) {
          notes.push("no Bot panel toggle");
          return false;
        }
        await sleep(1500);
        if (!(await clickFirst(page, ["[data-testid=routine-row]"]))) {
          await page.evaluate(`(() => { const b = [...document.querySelectorAll("button")].find((x) => /^More/.test((x.textContent ?? "").trim()) && x.getBoundingClientRect().height > 0 && x.closest("[data-testid=details-pane],[data-testid=details-drawer]")); b?.click(); return Boolean(b); })()`);
          await sleep(900);
          if (!(await clickFirst(page, ["[data-testid=routine-row]"]))) {
            notes.push("no routine row");
            return false;
          }
        }
        return opened(page, notes, ["[data-testid=routine-dialog]"], "the routine dialog");
      },
    },
    {
      // A dialog whose words are not in a scrolling DialogPanel: its footer is what a short screen hides.
      name: "remove-app-dialog",
      dialog: true,
      // Last: an edit left unsaved under a dialog holds every later navigation.
      finale: true,
      path: "/apps",
      ready: () => ["[data-testid=app-card]", "[data-testid=main-pane]"],
      prepare: async (page, _width, notes) => {
        // Gmail's card opens its page by its name (AppCard's first button).
        const named = await page.evaluate(`(() => { const card = [...document.querySelectorAll("[data-testid=app-card]")].find((el) => /Gmail/.test(el.textContent ?? "")); const button = card?.querySelector("button"); button?.click(); return Boolean(button); })()`);
        if (!named || !(await firstOf(page, ["[data-testid=detail-remove]"], 15_000)) || !(await clickFirst(page, ["[data-testid=detail-remove]"]))) {
          notes.push("no Remove");
          return false;
        }
        return opened(page, notes, ["[data-testid=confirm-remove-app]"], "the remove dialog");
      },
    },
    {
      name: "discard-dialog",
      dialog: true,
      // Last: an edit left unsaved under a dialog holds every later navigation.
      finale: true,
      path: homes[INBOX] ? `/bots/${INBOX}/edit?section=profile` : null,
      ready: () => ["[data-testid=bot-panel-subpage][data-page=profile] [data-testid=save-bot]", "[data-testid=main-pane]"],
      prepare: async (page, _width, notes) => {
        const typed = await page.evaluate(`(() => { const el = document.querySelector("[data-testid=bot-panel-subpage] input"); if (!el) return false; el.focus(); el.select(); return true; })()`);
        if (!typed) {
          notes.push("no name field");
          return false;
        }
        await page.send("Input.insertText", { text: "Inbox Helper" });
        await sleep(500);
        if (!(await clickFirst(page, ['[data-testid=bot-panel-subpage] [aria-label="Back"]', '[aria-label="Back"]']))) {
          notes.push("no Back");
          return false;
        }
        return opened(page, notes, ["[data-testid=discard-dialog]"], "the discard dialog");
      },
    },
  ];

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
          record(name, status, { url: surface.path, waitedFor: found ?? undefined });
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
  // The taste rules, from each shot's audit: one primary in view, one title edge per settings group, no sideways scroll.
  const broken: Array<{ shot: string; rule: string; what: string }> = [];
  for (const [shot, entry] of Object.entries(counts)) {
    const found = (entry as { audit?: { primaries?: Array<string>; squareFilled?: Array<string>; hitTargets?: Array<{ control: string; testid: string; w: number; h: number; hitW: number; hitH: number }>; mixedIcons?: Array<string>; splitActions?: Array<string>; wrapped?: Array<string>; sideways?: number; clipped?: Array<string>; cut?: Array<string>; unreachable?: Array<string> } }).audit;
    if (!found) continue;
    if ((found.primaries?.length ?? 0) > 1) broken.push({ shot, rule: "one primary", what: found.primaries!.join(" | ") });
    for (const text of found.squareFilled ?? []) broken.push({ shot, rule: "filled buttons are pills", what: text });
    for (const target of found.hitTargets ?? []) {
      const excused = PHONE_TARGET_EXCEPTIONS.find((exception) => exception.shot.test(shot) && exception.testid.test(target.testid));
      if (!excused) broken.push({ shot, rule: "phone targets", what: `${target.control}: hits ${target.hitW}x${target.hitH} (box ${target.w}x${target.h})` });
    }
    for (const rows of found.mixedIcons ?? []) broken.push({ shot, rule: "settings icons", what: `no icon tile: ${rows}` });
    for (const text of found.splitActions ?? []) broken.push({ shot, rule: "actions together", what: `words between a card's buttons: ${text}` });
    for (const text of found.wrapped ?? []) broken.push({ shot, rule: "labels on one line", what: `a short button label wraps: ${text}` });
    if ((found.sideways ?? 0) > 0) broken.push({ shot, rule: "no sideways scroll", what: `${found.sideways} px wider than the window` });
    for (const text of found.unreachable ?? []) broken.push({ shot, rule: "dialog actions", what: `a dialog's button out of reach: ${text}` });
    if (baseline !== null) {
      const before = baseline[shot]?.audit;
      if (before === undefined) broken.push({ shot, rule: "no clipped words", what: "the baseline has no such shot" });
      else {
        for (const text of found.clipped ?? []) if (!(before.clipped ?? []).includes(text)) broken.push({ shot, rule: "no clipped words", what: `a box cuts off "${text}"` });
        for (const text of found.cut ?? []) if (!(before.cut ?? []).includes(text)) broken.push({ shot, rule: "labels cut", what: `cut short where the baseline was whole: "${text}"` });
      }
    }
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

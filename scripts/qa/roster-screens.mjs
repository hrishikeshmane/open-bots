#!/usr/bin/env node
// Roster QA screenshots (F1): bot-web at desktop 1440×900, tablet 820×1180 and phone 390×844,
// light and dark, each next to the mockup's render of the same screen (docs/hld/mockup.html),
// plus the interaction states (palette, shortcut sheet, row menu, phone action sheet).
//
//   node scripts/qa/roster-bots.ts --root <scratch>/bots --out <scratch>/manifest.json   (first)
//   node scripts/qa/roster-screens.mjs --manifest <scratch>/manifest.json --out <dir> [--web-port 5175] [--only desktop-light,interactions]
//
// Each run pairs a fresh headless profile (scripts/qa/browser.mjs) with a one-time link from
// `openbots --dev pair`; the link lives only in a 0600 temp file that is deleted afterwards.
// The pairing leaves one bot-web session on the isolated server (revoke it when done).
import * as fs from "node:fs";
import * as path from "node:path";
import { parseArgs } from "node:util";

import { assertPort, browser, loadManifest, mockupLayout, pairingLink, placementExpression, repo, seedExpression, themeExpression } from "./roster-lib.mjs";

const { values } = parseArgs({
  options: {
    manifest: { type: "string" },
    out: { type: "string" },
    "web-port": { type: "string", default: process.env.OPEN_BOTS_WEB_PORT ?? "5175" },
    only: { type: "string" },
  },
});
if (!values.manifest || !values.out) throw new Error("--manifest and --out are required");
const webPort = values["web-port"];
assertPort(webPort);
const out = path.resolve(values.out);
fs.mkdirSync(out, { recursive: true });
const { slug } = loadManifest(values.manifest);
const layout = mockupLayout(slug);
const web = `http://127.0.0.1:${webPort}`;

const LAYOUTS = [
  { name: "desktop", size: [1440, 900], route: `/bots/${slug("chief-of-staff")}`, mockup: "chat" },
  { name: "tablet", size: [820, 1180], route: `/bots/${slug("chief-of-staff")}`, mockup: "chat" },
  { name: "phone", size: [390, 844], route: "/", mockup: "phone-home" },
];
const only = values.only ? new Set(values.only.split(",")) : null;
const wanted = (name) => only === null || only.has(name);
const shot = (name) => path.join(out, `${name}.png`);

// 1. bot-web: one browser, one pairing, every layout and theme, then the interaction states.
const steps = [
  { goto: `${web}/` },
  { eval: seedExpression(layout, "light") },
  { goto: pairingLink(webPort) },
  { waitFor: "[data-testid=roster-row]" },
  { eval: seedExpression(layout, "light") },
  { eval: placementExpression(layout) },
  { sleep: 1000 },
];
for (const { name, size, route } of LAYOUTS) {
  for (const mode of ["light", "dark"]) {
    if (!wanted(`${name}-${mode}`)) continue;
    steps.push({ viewport: size }, { eval: themeExpression(mode) }, { goto: `${web}${route}` }, { waitFor: "[data-testid=roster-row]" }, { sleep: 1500 }, { screenshot: shot(`${name}-${mode}`) });
  }
}
const contextMenuOn = (name) =>
  `(() => { const row = document.querySelector('[data-testid=roster-row][data-slug="${slug(name)}"]'); const r = row.getBoundingClientRect(); ` +
  `row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 60, clientY: r.top + 20, button: 2 })); return "menu"; })()`;
if (wanted("interactions")) {
  steps.push(
    { viewport: [1440, 900] },
    { eval: themeExpression("light") },
    { goto: `${web}/bots/${slug("chief-of-staff")}` },
    { waitFor: "[data-testid=roster-row]" },
    { sleep: 800 },
    { press: "k", modifiers: ["Control"] },
    { waitFor: "[data-testid=command-palette]" },
    { sleep: 500 },
    { screenshot: shot("palette-desktop-light") },
    { type: ["[data-testid=command-palette] input", "tal"] },
    { sleep: 400 },
    { screenshot: shot("palette-fuzzy-desktop-light") },
    { press: "Escape" },
    { sleep: 300 },
    { eval: "(document.activeElement?.blur(), 'blurred')" },
    { press: "?", modifiers: ["Shift"] },
    { waitFor: "[data-testid=shortcut-sheet]" },
    { sleep: 500 },
    { screenshot: shot("shortcuts-desktop-light") },
    { press: "Escape" },
    { sleep: 300 },
    { eval: contextMenuOn("talent-scout") },
    { waitFor: "[data-testid=row-menu]" },
    { sleep: 400 },
    { screenshot: shot("row-menu-desktop-light") },
    { press: "Escape" },
    { goto: `${web}/settings` },
    { waitFor: "[data-testid=settings-shortcuts]" },
    { eval: `(document.getElementById("shortcuts").scrollIntoView({ block: "start" }), "scrolled")` },
    { sleep: 500 },
    { screenshot: shot("settings-shortcuts-desktop-light") },
    { eval: `(document.getElementById("t3").scrollIntoView({ block: "start" }), "scrolled")` },
    { sleep: 400 },
    { screenshot: shot("settings-raw-projects-desktop-light") },
    { eval: themeExpression("dark") },
    { goto: `${web}/bots/${slug("chief-of-staff")}` },
    { waitFor: "[data-testid=roster-row]" },
    { sleep: 800 },
    { press: "k", modifiers: ["Control"] },
    { waitFor: "[data-testid=command-palette]" },
    { sleep: 500 },
    { screenshot: shot("palette-desktop-dark") },
    { press: "Escape" },
    { viewport: [390, 844] },
    { goto: `${web}/` },
    { waitFor: "[data-testid=roster-pin]" },
    { sleep: 800 },
    { eval: contextMenuOn("travel-planner") },
    { waitFor: "[data-testid=row-sheet]" },
    { sleep: 600 },
    { screenshot: shot("row-sheet-phone-dark") },
  );
}
const report = browser(steps);
fs.writeFileSync(path.join(out, "report.json"), `${JSON.stringify({ ...report, screenshots: report.screenshots?.map((file) => path.basename(file)) }, null, 2)}\n`);
if (report.error) process.stderr.write(`bot-web run failed: ${report.error}\n`);

// 2. The mockup at the same sizes (its hash presets pick theme and screen).
const mockup = `file://${path.join(repo, "docs/hld/mockup.html")}`;
const mockupSteps = [];
for (const { name, size, mockup: screen } of LAYOUTS) {
  for (const mode of ["light", "dark"]) {
    if (!wanted(`${name}-${mode}`)) continue;
    const hash = screen === "phone-home" ? `#${mode}&view=home` : `#${mode}`;
    // A query per shot: a hash-only change does not reload the page (its presets run on load).
    mockupSteps.push({ viewport: size }, { goto: `${mockup}?${name}-${mode}${hash}` }, { sleep: 600 }, { screenshot: path.join(out, `mockup-${name}-${mode}.png`) });
  }
}
if (mockupSteps.length > 0) browser(mockupSteps);

// 3. Side by side: ours (left) and the mockup (right), one image per layout and theme.
const pairs = [];
for (const { name: layoutName, size } of LAYOUTS) {
  for (const mode of ["light", "dark"]) {
    const name = `${layoutName}-${mode}`;
    if (!wanted(name) || !fs.existsSync(shot(name))) continue;
    const [width, height] = size;
    const page = path.join(out, `compare-${name}.html`);
    fs.writeFileSync(
      page,
      `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#888;display:flex;gap:16px;padding:16px;font:600 14px system-ui;color:#fff}figure{margin:0}figcaption{padding:0 0 8px}img{display:block;width:${width}px;height:${height}px}</style>` +
        `<figure><figcaption>bot-web · ${name}</figcaption><img src="${name}.png"></figure><figure><figcaption>mockup · ${name}</figcaption><img src="mockup-${name}.png"></figure>`,
    );
    pairs.push({ viewport: [width * 2 + 48, height + 56] }, { goto: `file://${page}` }, { sleep: 300 }, { screenshot: path.join(out, `compare-${name}.png`) });
  }
}
if (pairs.length > 0) browser(pairs);
const noise = (line) => /files:read failed/.test(line);
process.stdout.write(`${JSON.stringify({ out, error: report.error ?? null, console: (report.console ?? []).filter((line) => !noise(line)).slice(0, 10), pageErrors: report.pageErrors ?? [] }, null, 2)}\n`);

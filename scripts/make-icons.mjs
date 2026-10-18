#!/usr/bin/env node
// Renders the installable app's icons (apps/bot-web/public/icons/, apple-touch-icon.png) from the
// favicon's Bot face, in headless Chrome (scripts/qa/cdp.mjs; no image dependency). Run it after
// changing the face and commit the PNGs:
//
//   node scripts/make-icons.mjs
//
//   icon-192.png, icon-512.png   "any": the rounded square, transparent corners (install dialogs)
//   maskable-512.png             full bleed; the face sits well inside the 80% safe zone
//   apple-touch-icon.png         180×180, opaque (iOS paints transparency black, and rounds it)
//   badge-96.png                 the face alone in white on transparent (Android's status bar)
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { launchChrome } from "./qa/cdp.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = path.join(repo, "apps", "bot-web", "public");
const BOT = "#7c6cf2";
const face = (fill) => `<circle cx="24" cy="30" r="5" fill="${fill}"/><circle cx="40" cy="30" r="5" fill="${fill}"/><path d="M22 42c6 5 14 5 20 0" stroke="${fill}" stroke-width="4" fill="none" stroke-linecap="round"/>`;
const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${body}</svg>`;

const ICONS = [
  { file: "icons/icon-192.png", size: 192, svg: svg(`<rect width="64" height="64" rx="18" fill="${BOT}"/>${face("#fff")}`) },
  { file: "icons/icon-512.png", size: 512, svg: svg(`<rect width="64" height="64" rx="18" fill="${BOT}"/>${face("#fff")}`) },
  { file: "icons/maskable-512.png", size: 512, svg: svg(`<rect width="64" height="64" fill="${BOT}"/><g transform="translate(32 33) scale(0.82) translate(-32 -33)">${face("#fff")}</g>`) },
  { file: "apple-touch-icon.png", size: 180, svg: svg(`<rect width="64" height="64" fill="${BOT}"/>${face("#fff")}`) },
  { file: "icons/badge-96.png", size: 96, svg: svg(`<g transform="translate(32 34) scale(1.75) translate(-32 -35)">${face("#fff")}</g>`) },
];

const chrome = await launchChrome();
try {
  for (const icon of ICONS) {
    const page = await chrome.newPage({ width: icon.size, height: icon.size, mobile: false });
    await page.send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
    const html = `<!doctype html><html><body style="margin:0;background:transparent"><img id="i" width="${icon.size}" height="${icon.size}" style="display:block" src="data:image/svg+xml;base64,${Buffer.from(icon.svg).toString("base64")}"></body></html>`;
    await page.goto(`data:text/html;base64,${Buffer.from(html).toString("base64")}`);
    await page.waitFor(() => document.getElementById("i")?.complete === true);
    const out = path.join(publicDir, icon.file);
    await page.screenshot(out);
    process.stdout.write(`${path.relative(repo, out)} ${icon.size}x${icon.size}\n`);
    await page.close();
  }
} finally {
  chrome.close();
}

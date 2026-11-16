#!/usr/bin/env node
// Renders the mobile app's icon and launch-screen images (apps/bot-mobile/assets/) from the Bot
// face bot-web's icons use (scripts/make-icons.mjs: same geometry, same #7c6cf2), in headless Chrome
// (scripts/qa/cdp.mjs; no image dependency). Run it after changing the face and commit the PNGs:
//
//   node apps/bot-mobile/scripts/make-icons.mjs          # macOS: OPEN_BOTS_CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
//
//   icon-ios-1024.png              1024×1024, opaque, square corners (iOS rounds it; iOS icons must have no alpha)
//   splash-icon.png                512×512, the white face alone on transparent (the dark launch screen)
//   splash-icon-light.png          512×512, the face alone in #7c6cf2 on transparent (the light launch screen)
//   android-icon-foreground.png    1024×1024 transparent, the white face inside Android's 66% safe zone
//   android-icon-background.png    1024×1024 solid #7c6cf2 (the adaptive icon's back layer)
//   android-icon-monochrome.png    1024×1024, the white face on transparent (themed icons; same safe zone)
//
// Chrome writes a screenshot with no transparent pixel as an RGB PNG, so the opaque files come out
// without an alpha channel on their own.
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { launchChrome } from "../../../scripts/qa/cdp.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const assetsDir = path.join(repo, "apps", "bot-mobile", "assets");
const BOT = "#7c6cf2";
const face = (fill) => `<circle cx="24" cy="30" r="5" fill="${fill}"/><circle cx="40" cy="30" r="5" fill="${fill}"/><path d="M22 42c6 5 14 5 20 0" stroke="${fill}" stroke-width="4" fill="none" stroke-linecap="round"/>`;
const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${body}</svg>`;
// The face alone, enlarged to fill the canvas (bot-web's badge-96 transform).
const faceAlone = (fill) => `<g transform="translate(32 34) scale(1.75) translate(-32 -35)">${face(fill)}</g>`;
// Android shows the central 66% of an adaptive icon layer: scaled so the face takes the same share
// of the visible icon as it does on iOS, as bot-web's maskable-512 does for the 80% safe zone.
const androidFace = (fill) => `<g transform="translate(32 33) scale(0.68) translate(-32 -33)">${face(fill)}</g>`;

const ICONS = [
  { file: "icon-ios-1024.png", size: 1024, svg: svg(`<rect width="64" height="64" fill="${BOT}"/>${face("#fff")}`) },
  { file: "splash-icon.png", size: 512, svg: svg(faceAlone("#fff")) },
  { file: "splash-icon-light.png", size: 512, svg: svg(faceAlone(BOT)) },
  { file: "android-icon-foreground.png", size: 1024, svg: svg(androidFace("#fff")) },
  { file: "android-icon-background.png", size: 1024, svg: svg(`<rect width="64" height="64" fill="${BOT}"/>`) },
  { file: "android-icon-monochrome.png", size: 1024, svg: svg(androidFace("#fff")) },
];

const chrome = await launchChrome();
try {
  for (const icon of ICONS) {
    const page = await chrome.newPage({ width: icon.size, height: icon.size, mobile: false });
    await page.send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
    const html = `<!doctype html><html><body style="margin:0;background:transparent"><img id="i" width="${icon.size}" height="${icon.size}" style="display:block" src="data:image/svg+xml;base64,${Buffer.from(icon.svg).toString("base64")}"></body></html>`;
    await page.goto(`data:text/html;base64,${Buffer.from(html).toString("base64")}`);
    await page.waitFor(() => document.getElementById("i")?.complete === true);
    const out = path.join(assetsDir, icon.file);
    await page.screenshot(out);
    process.stdout.write(`${path.relative(repo, out)} ${icon.size}x${icon.size}\n`);
    await page.close();
  }
} finally {
  chrome.close();
}

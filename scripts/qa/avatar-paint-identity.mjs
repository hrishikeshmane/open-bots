#!/usr/bin/env node
// Proves that an avatar drawn by the painter (packages/bot-ui/src/avatar/painter.ts: a canvas a
// worker fills from sheets) is the same picture, pixel for pixel, as the svg Lottie draws. For every
// pixel character, at each size and screen density, in light and dark, every distinct drawing of
// its animation (all states, beats and reactions) is laid out twice: once as the player's svg, once
// through the painter. One screenshot per case; every pixel of each pair is compared.
//
//   node scripts/qa/avatar-paint-identity.mjs [--sizes 20,28,36,44,52,72,96] [--dprs 1,2]
//     [--shapes kit,bubble] [--themes light,dark] [--out DIR] [--port 6616] [--gpu] [--baseline]
//
// --gpu rasterises on the GPU path (SwiftShader here) and prints which raster path Chrome says is
// on. There every drawing differs (measured 2026-12-14), which is why painter.ts paints only where
// the raster is software. --baseline draws both sides with the svg: the harness's own noise (0).
//
// The modules run as they are in the app (served with their types stripped); only the bot-kit
// import the avatar files take values from is stood in for. It needs Chrome (scripts/qa/findChrome.mjs).
// Exit 1 when any pixel differs, with the worst pair's image in --out.
import * as fs from "node:fs";
import * as http from "node:http";
import { stripTypeScriptTypes } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import * as zlib from "node:zlib";

import { launchChrome } from "./cdp.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ui = path.join(repo, "packages/bot-ui/src");
const { values } = parseArgs({
  options: {
    sizes: { type: "string", default: "20,28,36,44,52,72,96" },
    dprs: { type: "string", default: "1,2" },
    shapes: { type: "string" },
    themes: { type: "string", default: "light,dark" },
    out: { type: "string", default: path.join(os.tmpdir(), "openbots-avatar-identity") },
    port: { type: "string", default: "6616" },
    // Rasterise on the GPU path (SwiftShader where there is no GPU), as most people's browsers do.
    gpu: { type: "boolean", default: false },
    // Both sides drawn by the svg: what the harness itself differs by (0 on every path measured).
    baseline: { type: "boolean", default: false },
  },
});
if (["3773", "3774"].includes(values.port)) throw new Error("ports 3773 and 3774 are not this script's");

const { CHARACTER } = await import(path.join(ui, "avatar/characters.ts"));
const families = { pixel: [], flat: [] };
for (const [id, character] of Object.entries(CHARACTER)) families[character.family].push(id);
const shapes = values.shapes ? values.shapes.split(",") : families.pixel;

// ---- a server for the avatar modules, as the browser can load them -----------------------------
const SHIM = `export const AVATAR_FAMILIES = ${JSON.stringify(families)};`;
const server = http.createServer((request, response) => {
  const url = new URL(request.url, "http://x");
  if (url.pathname === "/") return void response.writeHead(200, { "content-type": "text/html" }).end(PAGE);
  if (url.pathname === "/shim/domain.js") return void response.writeHead(200, { "content-type": "text/javascript" }).end(SHIM);
  const file = path.join(ui, path.normalize(url.pathname.replace(/^\/ui\//, "")));
  if (!url.pathname.startsWith("/ui/") || !file.startsWith(ui) || !fs.existsSync(file)) return void response.writeHead(404).end();
  let body = fs.readFileSync(file, "utf8");
  if (file.endsWith(".ts")) body = stripTypeScriptTypes(body);
  response.writeHead(200, { "content-type": file.endsWith(".json") ? "application/json" : "text/javascript" }).end(body);
});
await new Promise((resolve) => server.listen(Number(values.port), "127.0.0.1", resolve));

const PAGE = `<!doctype html><html><head><meta charset="utf-8">
<script type="importmap">{ "imports": { "@open-bots/bot-kit/domain": "/shim/domain.js" } }</script>
<style>
  html, body { margin: 0 } body { background: var(--page) }
  .root { position: absolute; display: block; aspect-ratio: 1 }
  .inner { position: absolute; inset: 0; display: block }
  .stage { position: absolute; display: block; will-change: transform }
  .block.size-full { display: block; width: 100%; height: 100%; overflow: visible; color: currentColor }
</style></head><body><div id="grid"></div>
<script type="module">
  import lottie from "/ui/vendor/lottie-light.js";
  import { dressAnimation } from "/ui/avatar/lottie.ts";
  import { Painter, paintHost } from "/ui/avatar/painter.ts";
  import { withoutGlints } from "/ui/avatar/lottie.ts";
  import { CHARACTER } from "/ui/avatar/characters.ts";
  import { MOTION } from "/ui/avatar/motion.ts";
  import { artFit, detailOf, paintLayers } from "/ui/avatar/still.ts";
  const grid = document.getElementById("grid");
  const baseline = new URLSearchParams(location.search).has("baseline");
  const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
  // BotAvatar's live markup (LiveAvatar), with its classes written out.
  function avatar(x, y, shape, size, color) {
    const fit = artFit("pixel", size, devicePixelRatio);
    const reach = ((1 - (fit.scale * (24 + 2 * MOTION.pixel.margin)) / 24) / 2) * 100;
    const root = document.createElement("span");
    root.className = "root";
    root.style.cssText = "left:" + x + "px;top:" + y + "px;width:" + size + "px;color:" + color + ";shape-rendering:crispEdges";
    const inner = document.createElement("span");
    inner.className = "inner";
    const stage = document.createElement("span");
    stage.className = "stage";
    stage.style.inset = reach + "%";
    inner.append(stage);
    root.append(inner);
    grid.append(root);
    return stage;
  }
  async function animate(stage, shape, size) {
    const detail = detailOf(size, devicePixelRatio);
    const data = await (await fetch("/ui/avatar/generated/" + shape + ".json")).json();
    const animation = lottie.loadAnimation({ container: stage, renderer: "svg", loop: false, autoplay: false, animationData: detail.glint ? data : withoutGlints(data), rendererSettings: { viewBoxOnly: true, className: "block size-full overflow-visible text-current" } });
    dressAnimation(stage, paintLayers(CHARACTER[shape].paint).filter((layer) => detail.grain || !layer.grain));
    return { animation, svg: stage.querySelector("svg"), changes: data.changes };
  }
  window.layOut = async (shape, size, color) => {
    grid.replaceChildren();
    const probe = await animate(avatar(-1000, 0, shape, size, color), shape, size);
    // One frame per distinct drawing: a held frame is the drawing it holds, by construction.
    const drawings = new Map();
    for (const at of probe.changes) {
      probe.animation.goToAndStop(at, true);
      const key = probe.svg.innerHTML;
      if (!drawings.has(key)) drawings.set(key, at);
    }
    grid.replaceChildren();
    const pitch = Math.ceil(size * 1.6) + 16;
    const across = Math.max(1, Math.floor(2200 / (2 * pitch)));
    const host = paintHost(devicePixelRatio);
    if (host === null) throw new Error("this browser cannot paint off the main thread here (paintHost: not Chromium, not 1x or 2x, or no OffscreenCanvas)");
    const pairs = [];
    let index = 0;
    for (const at of drawings.values()) {
      const x = (index % across) * 2 * pitch + Math.floor(pitch / 2), y = Math.floor(index / across) * pitch + Math.floor(pitch / 2);
      index += 1;
      const before = await animate(avatar(x, y, shape, size, color), shape, size);
      before.animation.goToAndStop(at, true);
      const stage = avatar(x + pitch, y, shape, size, color);
      const after = await animate(stage, shape, size);
      // --baseline: both sides are the svg (what two inline drawings of one frame differ by on their own).
      if (baseline) {
        after.animation.goToAndStop(at, true);
        pairs.push({ at, x, y, pitch, painter: { show() {} }, svg: { style: { display: "none" } } });
        continue;
      }
      const painter = new Painter(stage, after.svg, after.animation, host, devicePixelRatio, 1);
      await frame();
      painter.prepare([at]);
      pairs.push({ at, x, y, pitch, painter, svg: after.svg });
    }
    // Each shows its frame through its sheet: the first show hands over to the canvas once the worker drew it.
    const deadline = performance.now() + 20000;
    for (;;) {
      for (const pair of pairs) if (pair.svg.style.display !== "none") pair.painter.show(pair.at);
      await new Promise((resolve) => setTimeout(resolve, 100));
      if (pairs.every((pair) => pair.svg.style.display === "none") || performance.now() > deadline) break;
    }
    await frame();
    await frame();
    const stuck = pairs.filter((pair) => pair.svg.style.display !== "none").map((pair) => pair.at);
    return { pairs: pairs.map(({ at, x, y, pitch }) => ({ at, x, y, pitch })), stuck, height: Math.ceil(index / across) * pitch + pitch };
  };
  window.ready = true;
</script></body></html>`;

// ---- PNG in and out (the screenshot, the worst pair) ---------------------------------------------
function readPng(buffer) {
  let at = 8;
  const chunks = [];
  let [width, height, channels] = [0, 0, 4];
  while (at < buffer.length) {
    const length = buffer.readUInt32BE(at);
    const type = buffer.toString("latin1", at + 4, at + 8);
    const data = buffer.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") [width, height, channels] = [data.readUInt32BE(0), data.readUInt32BE(4), data[9] === 6 ? 4 : 3];
    if (type === "IDAT") chunks.push(data);
    at += 12 + length;
  }
  const raw = zlib.inflateSync(Buffer.concat(chunks));
  const stride = width * channels;
  const rows = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x += 1) {
      const value = raw[y * (stride + 1) + 1 + x];
      const left = x >= channels ? rows[y * stride + x - channels] : 0;
      const up = y > 0 ? rows[(y - 1) * stride + x] : 0;
      const corner = x >= channels && y > 0 ? rows[(y - 1) * stride + x - channels] : 0;
      const paeth = () => {
        const p = left + up - corner;
        const [a, b, c] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - corner)];
        return a <= b && a <= c ? left : b <= c ? up : corner;
      };
      rows[y * stride + x] = (value + [0, left, up, (left + up) >> 1, paeth()][filter]) & 255;
    }
  }
  const pixels = Buffer.alloc(width * height * 4, 255);
  for (let index = 0; index < width * height; index += 1) rows.copy(pixels, index * 4, index * channels, index * channels + 3);
  return { width, height, pixels };
}
function writePng(file, width, height, pixels) {
  const crc = (data) => {
    let c = ~0;
    for (const byte of data) {
      c ^= byte;
      for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "latin1");
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc(Buffer.concat([Buffer.from(type, "latin1"), data])), 0);
    return Buffer.concat([head, data, tail]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) pixels.copy(rows, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", zlib.deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]));
}

// ---- the cases -----------------------------------------------------------------------------------
const COLORS = ["#e5484d", "#3e63dd", "#30a46c", "#f5d90a", "#8e4ec6", "#12a594"];
const THEMES = { light: "#ffffff", dark: "#0e0e0e" };
export const GPU_FLAGS = ["--use-angle=swiftshader", "--enable-gpu-rasterization", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader"];
const chrome = await launchChrome({ timeoutMs: 120_000, ...(values.gpu ? { gpu: true, args: GPU_FLAGS } : {}) });
{
  // Which raster path is on, as the browser itself says (chrome://gpu's feature status).
  const { gpu } = await chrome.send("SystemInfo.getInfo");
  const status = gpu.featureStatus ?? {};
  console.log(`raster: gpu_compositing=${status.gpu_compositing} rasterization=${status.rasterization} canvas_2d=${status["2d_canvas"]} device=${gpu.devices?.[0]?.deviceString ?? "?"} driver=${gpu.devices?.[0]?.driverVendor ?? ""} ${gpu.devices?.[0]?.driverVersion ?? ""}`);
}
const page = await chrome.newPage({ width: 2200, height: 1200 });
let compared = 0;
let failures = 0;
let worst = { pixels: 0 };
let maxDelta = 0;
/** Pixels off by more than a rounding step (2 of 255 in any channel): a shape, not a blend. */
let beyondRounding = 0;
fs.mkdirSync(values.out, { recursive: true });
try {
  for (const dpr of values.dprs.split(",").map(Number)) {
    for (const theme of values.themes.split(",")) {
      for (const size of values.sizes.split(",").map(Number)) {
        for (const [index, shape] of shapes.entries()) {
          await page.send("Emulation.setDeviceMetricsOverride", { width: 2200, height: 1200, deviceScaleFactor: dpr, mobile: false });
          await page.goto(`http://127.0.0.1:${values.port}/${values.baseline ? "?baseline" : ""}`);
          await page.waitFor(() => window.ready === true, { timeout: 30_000 });
          await page.evaluate(`document.documentElement.style.setProperty("--page", ${JSON.stringify(THEMES[theme])})`);
          const color = COLORS[index % COLORS.length];
          const laid = await page.evaluate(`layOut(${JSON.stringify(shape)}, ${size}, ${JSON.stringify(color)})`);
          await page.send("Emulation.setDeviceMetricsOverride", { width: 2200, height: Math.max(1200, laid.height), deviceScaleFactor: dpr, mobile: false });
          await new Promise((resolve) => setTimeout(resolve, 300));
          const { data } = await page.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
          const shot = readPng(Buffer.from(data, "base64"));
          if (process.env.AVATAR_IDENTITY_SHOT) fs.writeFileSync(process.env.AVATAR_IDENTITY_SHOT, Buffer.from(data, "base64"));
          let caseBad = 0;
          const [deltaBefore, beyondBefore] = [maxDelta, beyondRounding];
          maxDelta = 0;
          for (const pair of laid.pairs) {
            // The stage and a little more: it reaches past the box (a sixth of it each side) for motion.
            const reach = Math.ceil(size / 6) + 3;
            const [x0, y0, side] = [Math.round((pair.x - reach) * dpr), Math.round((pair.y - reach) * dpr), Math.round((size + 2 * reach) * dpr)];
            const shift = Math.round(pair.pitch * dpr);
            let differ = 0;
            let delta = 0;
            for (let y = y0; y < y0 + side; y += 1) {
              for (let x = x0; x < x0 + side; x += 1) {
                const a = (y * shot.width + x) * 4, b = (y * shot.width + x + shift) * 4;
                if (shot.pixels[a] !== shot.pixels[b] || shot.pixels[a + 1] !== shot.pixels[b + 1] || shot.pixels[a + 2] !== shot.pixels[b + 2]) {
                  differ += 1;
                  let most = 0;
                  for (let k = 0; k < 3; k += 1) most = Math.max(most, Math.abs(shot.pixels[a + k] - shot.pixels[b + k]));
                  delta = Math.max(delta, most);
                  if (most > 2) beyondRounding += 1;
                }
              }
            }
            compared += 1;
            maxDelta = Math.max(maxDelta, delta);
            if (differ > 0) {
              caseBad += 1;
              if (differ > worst.pixels) worst = { pixels: differ, shape, size, dpr, theme, at: pair.at, shot, x0, y0, side, shift };
            }
          }
          failures += caseBad + laid.stuck.length;
          const caseDelta = maxDelta;
          const caseBeyond = beyondRounding - beyondBefore;
          maxDelta = Math.max(deltaBefore, caseDelta);
          console.log(`${shape} ${size}px @${dpr}x ${theme}: ${laid.pairs.length} drawings, ${caseBad} differ${caseBad ? ` (largest channel difference ${caseDelta}, ${caseBeyond} pixels off by more than 2)` : ""}${laid.stuck.length ? `, ${laid.stuck.length} never reached the canvas (${laid.stuck.join(" ")})` : ""}`);
        }
      }
    }
  }
} finally {
  await chrome.close();
  server.close();
}
if (worst.pixels > 0) {
  const { shot, x0, y0, side, shift } = worst;
  const out = Buffer.alloc(side * 3 * side * 4);
  for (let y = 0; y < side; y += 1) {
    for (let x = 0; x < side; x += 1) {
      const a = ((y0 + y) * shot.width + x0 + x) * 4, b = a + shift * 4;
      const same = [0, 1, 2].every((k) => shot.pixels[a + k] === shot.pixels[b + k]);
      for (const [column, source] of [[0, a], [1, b]]) shot.pixels.copy(out, (y * side * 3 + column * side + x) * 4, source, source + 4);
      out.set(same ? [255, 255, 255, 255] : [255, 0, 0, 255], (y * side * 3 + 2 * side + x) * 4);
    }
  }
  const file = path.join(values.out, `worst-${worst.shape}-${worst.size}-${worst.dpr}x-${worst.theme}-f${worst.at}.png`);
  writePng(file, side * 3, side, out);
  console.log(`worst: ${worst.pixels} pixels (${worst.shape} ${worst.size}px @${worst.dpr}x ${worst.theme}, frame ${worst.at}): ${file}`);
}
console.log(`${compared} drawings compared, ${failures} differ or never reached the canvas; largest channel difference ${maxDelta}, ${beyondRounding} pixels off by more than 2`);
process.exit(failures > 0 ? 1 : 0);

#!/usr/bin/env node
// The painter's pixels where people see them: the running app (a production build of bot-web made
// with OPEN_BOTS_AVATAR_PROBE=1, which adds a probe the shipped build does not have), on a
// private stack with the fake agent. For each scene every avatar the canvas draws is screenshot,
// then the same frame is put back on its svg and screenshot again; the two must be the same pixels.
//
//   OPEN_BOTS_AVATAR_PROBE=1 node scripts/ws.mjs build @open-bots/bot-web && cp -r apps/bot-web/dist /tmp/probe-dist
//   node scripts/qa/avatar-paint-real.mjs --web /tmp/probe-dist [--slug BOT] [--dprs 1,2] [--gpu] [--out DIR]
//
// Needs a running private stack with Bots (OPEN_BOTS_DEV_DIR, OPEN_BOTS_SERVER_PORT and
// OPEN_BOTS_CONTROL_PORT set, as env.sh does; perf.ts --bots 30 seeds one). Scenes: the sidebar,
// the sidebar scrolled to a fractional offset, the Bot panel's face, its avatar picker while it
// opens (animations held mid-way), the command palette while it scales in, and zooms of 110% and
// 125% (which must never paint). Exit 1 on any differing pixel.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import * as zlib from "node:zlib";

// @ts-ignore: plain JS launcher module
import { startStaticServer } from "../../apps/openbots/src/static.mjs";
import { launchChrome } from "./cdp.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    web: { type: "string" },
    slug: { type: "string" },
    dprs: { type: "string", default: "1,2" },
    port: { type: "string", default: String(Number(process.env.OPEN_BOTS_WEB_PORT ?? 6614) + 1) },
    gpu: { type: "boolean", default: false },
    out: { type: "string", default: "/tmp/openbots-avatar-real" },
  },
});
if (!values.web) throw new Error("--web DIR: a bot-web build made with OPEN_BOTS_AVATAR_PROBE=1");
for (const port of [values.port, process.env.OPEN_BOTS_SERVER_PORT, process.env.OPEN_BOTS_CONTROL_PORT]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(String(port))) throw new Error(`port ${port} is not this script's`);
}
const state = process.env.OPEN_BOTS_DEV_DIR;
if (!state || state === path.join(process.env.HOME ?? "", "opne-bots-dev")) throw new Error("set OPEN_BOTS_DEV_DIR to a private stack's state dir");
const openbots = (...args) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env: { ...process.env, OPEN_BOTS_DEV: "1" } });
const seedFile = path.join(state, "perf-seed.json");
const slug = values.slug ?? (fs.existsSync(seedFile) ? JSON.parse(fs.readFileSync(seedFile, "utf8")).bots.mid.slug : null);
if (!slug) throw new Error("--slug BOT: a Bot to open");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
fs.mkdirSync(values.out, { recursive: true });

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
      const p = left + up - corner;
      const paeth = Math.abs(p - left) <= Math.abs(p - up) && Math.abs(p - left) <= Math.abs(p - corner) ? left : Math.abs(p - up) <= Math.abs(p - corner) ? up : corner;
      rows[y * stride + x] = (value + [0, left, up, (left + up) >> 1, paeth][filter]) & 255;
    }
  }
  return { width, height, channels, rows };
}

const t3 = `http://127.0.0.1:${process.env.OPEN_BOTS_SERVER_PORT}`;
const t3Version = /server (\S+) at/.exec(openbots("status"))?.[1];
const server = await startStaticServer({ root: path.resolve(values.web), host: "127.0.0.1", port: Number(values.port), config: { defaultServerUrl: t3, ...(t3Version ? { t3Version } : {}), allowAnyBotProvider: true, controlUrl: `http://127.0.0.1:${process.env.OPEN_BOTS_CONTROL_PORT}` } });
const origin = `http://127.0.0.1:${values.port}`;
const GPU_FLAGS = ["--use-angle=swiftshader", "--enable-gpu-rasterization", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader"];
const chrome = await launchChrome({ timeoutMs: 120_000, ...(values.gpu ? { gpu: true, args: GPU_FLAGS } : {}) });
const { gpu } = await chrome.send("SystemInfo.getInfo");
console.log(`raster: ${gpu.featureStatus?.rasterization} compositing: ${gpu.featureStatus?.gpu_compositing}`);
const page = await chrome.newPage({ width: 1440, height: 900 });
let failures = 0;
const results = [];

const probe = (call) => page.evaluate(`window.__openbotsAvatarProbe.${call}`);
async function shot() {
  const { data } = await page.send("Page.captureScreenshot", { format: "png" });
  return readPng(Buffer.from(data, "base64"));
}
/** The players the canvas draws, each with where it sits (its nearest test id) and whether an ancestor is transformed now. */
const everyone = async () =>
  JSON.parse(
    await page.evaluate(`JSON.stringify(window.__openbotsAvatarProbe.list().map((player) => {
      const [x, y, w, h] = player.box;
      const hit = document.elementsFromPoint(x + w / 2, y + h / 2).find((element) => element.closest("[data-avatar-stage]"));
      let where = null, transform = null;
      for (let element = hit ?? null; element; element = element.parentElement) {
        where ??= element.dataset?.testid ?? null;
        const style = getComputedStyle(element);
        const value = [style.transform, style.scale, style.translate, style.opacity === "1" ? "none" : "opacity " + style.opacity].filter((part) => part !== "none").join(" ");
        if (transform === null && value !== "" && !element.matches("[data-avatar-stage]")) transform = value;
      }
      return { ...player, where, transform };
    }))`),
  );
const painted = async () => (await everyone()).filter((player) => player.painted);
async function until(what, test, ms = 30_000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await test()) return true;
    await sleep(250);
  }
  console.log(`  (gave up waiting for ${what})`);
  return false;
}

/** Every avatar on the canvas, screenshot; then its frame on its svg, screenshot; the boxes compared. */
async function compare(scene, dpr, filter = () => true) {
  await probe("freeze(true)");
  await sleep(400);
  const all = (await everyone()).filter(filter);
  const players = all.filter((player) => player.painted);
  const before = await shot();
  for (const player of players) await probe(`svg(${player.index})`);
  await sleep(400);
  const after = await shot();
  let differing = 0;
  let worst = null;
  for (const player of players) {
    const [x, y, w, h] = player.box;
    const [x0, y0, x1, y1] = [Math.floor((x - 2) * dpr), Math.floor((y - 2) * dpr), Math.ceil((x + w + 2) * dpr), Math.ceil((y + h + 2) * dpr)];
    let pixels = 0;
    for (let row = Math.max(0, y0); row < Math.min(before.height, y1); row += 1) {
      for (let column = Math.max(0, x0); column < Math.min(before.width, x1); column += 1) {
        const at = (row * before.width + column) * before.channels;
        if (before.rows[at] !== after.rows[at] || before.rows[at + 1] !== after.rows[at + 1] || before.rows[at + 2] !== after.rows[at + 2]) pixels += 1;
      }
    }
    if (pixels > 0) {
      differing += 1;
      const crop = (image) => {
        const width = x1 - x0, height = y1 - y0;
        const out = Buffer.alloc(width * height * 4, 255);
        for (let row = 0; row < height; row += 1) for (let column = 0; column < width; column += 1) {
          const at = ((y0 + row) * image.width + x0 + column) * image.channels;
          image.rows.copy(out, (row * width + column) * 4, at, at + 3);
        }
        return { width, height, out };
      };
      const [a, b] = [crop(before), crop(after)];
      fs.writeFileSync(path.join(values.out, `differ-${scene.replace(/[^a-z0-9]+/gi, "-")}-${dpr}x-${player.index}.json`), JSON.stringify({ width: a.width, height: a.height, canvas: a.out.toString("base64"), svg: b.out.toString("base64"), player }));
      if (worst === null || pixels > worst.pixels) worst = { pixels, player };
    }
  }
  for (const player of players) await probe(`canvas(${player.index})`);
  await probe("freeze(false)");
  const sizes = [...new Set(players.map((player) => Math.round(player.box[2])))].join(", ");
  const transforms = [...new Set(players.map((player) => player.transform).filter(Boolean))];
  const line = `${scene} @${dpr}x: ${all.length} playing here, ${all.length - players.length} drawn by the svg, ${players.length} on the canvas (stage widths ${sizes || "-"} css px${transforms.length ? `; under ${transforms.join(", ")}` : ""}), ${differing} differ${worst ? ` (worst ${worst.pixels} px, ${worst.player.shape} frame ${worst.player.frame})` : ""}`;
  console.log(line);
  results.push({ scene, dpr, playing: all.length, painted: players.length, differing, worst: worst?.pixels ?? 0 });
  // A scene with nothing playing proves nothing: that is a failure of the script, not a pass.
  if (all.length === 0) failures += 1;
  failures += differing;
}

try {
  for (const dpr of values.dprs.split(",").map(Number)) {
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: dpr, mobile: false });
    const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values.port))[0];
    await page.goto(link.replace(/^http:\/\/127\.0\.0\.1:\d+/, origin));
    await page.waitFor('[data-testid="app-shell"]', { timeout: 60_000 });
    await page.goto(`${origin}/bots/${slug}`);
    await page.waitFor(() => !!window.__openbotsAvatarProbe, { timeout: 30_000 });
    await until("rows on the canvas", async () => (await painted()).length >= 8);
    await compare("sidebar rows", dpr);

    // The roster's scroller (the first ancestor of a row that scrolls), at a fractional offset.
    const SCROLLER = `(() => { for (let element = document.querySelector('[data-testid="roster-row"]'); element; element = element.parentElement) if (element.scrollHeight > element.clientHeight + 1 && getComputedStyle(element).overflowY !== "visible") return element; return null; })()`;
    await page.evaluate(`${SCROLLER}.scrollTop = 37.5`);
    await sleep(2500);
    const top = await page.evaluate(`${SCROLLER}.scrollTop`);
    await until("rows on the canvas after the scroll", async () => (await painted()).length >= 8);
    await compare(`sidebar scrolled to ${top} px`, dpr);

    if (!(await page.evaluate(`!!document.querySelector('[data-testid="bot-panel"]')`))) await page.click('[data-testid="chat-pill-toggle"]');
    await page.waitFor('[data-testid="bot-panel-name"]', { timeout: 15_000 });
    await until("the panel's face on the canvas", async () => (await painted()).some((player) => player.where === "bot-panel-face"), 12_000);
    await compare("Bot panel face (80 px)", dpr, (player) => player.where === "bot-panel-face");

    // The picker opens with a transition: slowed, then held mid-way while both are screenshot.
    await page.send("Animation.enable");
    await page.send("Animation.setPlaybackRate", { playbackRate: 0.02 });
    await page.click('[data-testid="bot-panel-face"]');
    await page.waitFor('[data-testid="bot-panel-avatar"]', { timeout: 5_000 });
    await until("the picker's face on the canvas", async () => (await painted()).some((player) => player.where === "bot-panel-avatar" || player.where === "avatar-picker"), 12_000);
    await page.send("Animation.setPlaybackRate", { playbackRate: 0 });
    await compare("avatar picker (72 px) while it opens", dpr, (player) => player.where === "bot-panel-avatar" || player.where === "avatar-picker");
    await page.send("Animation.setPlaybackRate", { playbackRate: 1 });
    await page.evaluate(`document.querySelector('[data-testid="bot-panel-avatar-done"]')?.click(), 0`);
    await sleep(800);

    // The command palette scales in; its rows play at 28 px.
    await page.send("Animation.setPlaybackRate", { playbackRate: 0.02 });
    for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: "k", code: "KeyK", windowsVirtualKeyCode: 75, modifiers: 2 });
    const opened = await until("the palette", () => page.evaluate(`!!document.querySelector('[data-testid="command-palette"]')`), 5_000);
    if (opened) {
      const inPalette = (player) => player.box[2] < 40 && player.transform !== null;
      await until("palette rows on the canvas", async () => (await painted()).some(inPalette), 8_000);
      await page.send("Animation.setPlaybackRate", { playbackRate: 0 });
      await compare("command palette rows (28 px) while it scales in", dpr, inPalette);
      await page.send("Animation.setPlaybackRate", { playbackRate: 1 });
      const open = (player) => player.box[2] < 40 && player.where !== "roster-row" && player.where !== "chat-pill-toggle";
      await until("palette rows on the canvas, open", async () => (await painted()).some(open), 12_000);
      await compare("command palette rows (28 px), open", dpr, open);
    } else {
      console.log("  the palette did not open (ctrl+k): not compared");
      failures += 1;
    }
    await page.send("Animation.setPlaybackRate", { playbackRate: 1 });
  }

  // A zoom changes the density: 110% and 125% must never paint, and a change mid-session must stop it.
  for (const zoom of [1.1, 1.25]) {
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: zoom, mobile: false });
    await page.goto(`${origin}/bots/${slug}`);
    await page.waitFor(() => !!window.__openbotsAvatarProbe, { timeout: 30_000 });
    await sleep(8000);
    const list = await probe("list()");
    const count = list.filter((player) => player.painted).length;
    console.log(`zoom ${zoom * 100}%: ${list.length} avatars playing, ${count} on the canvas (must be 0)`);
    results.push({ scene: `zoom ${zoom}`, playing: list.length, painted: count });
    if (count > 0) failures += 1;
  }
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await page.goto(`${origin}/bots/${slug}`);
  await page.waitFor(() => !!window.__openbotsAvatarProbe, { timeout: 30_000 });
  await until("rows on the canvas", async () => (await painted()).length >= 8);
  const was = (await painted()).length;
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1.25, mobile: false });
  // An emulated density change fires no media query or resize: each avatar goes back at its next frame.
  await sleep(8000);
  const now = (await painted()).length;
  console.log(`zoomed to 125% mid-session: ${was} on the canvas before, ${now} after (must be 0)`);
  results.push({ scene: "zoom mid-session", before: was, after: now });
  if (now > 0) failures += 1;
  for (const text of page.consoleErrors.slice(0, 5)) console.log(`page error: ${text}`);
  failures += page.consoleErrors.length;
} finally {
  await chrome.close();
  server.close();
}
fs.writeFileSync(path.join(values.out, "avatar-paint-real.json"), `${JSON.stringify({ raster: gpu.featureStatus?.rasterization, results }, null, 2)}\n`);
console.log(failures === 0 ? "every avatar on the canvas matched its svg" : `${failures} failures`);
process.exit(failures > 0 ? 1 : 0);

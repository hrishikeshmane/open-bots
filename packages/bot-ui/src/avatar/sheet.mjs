#!/usr/bin/env node
// The character sheet: draws shapes.ts and face.ts (the same data BotAvatar renders) as still SVGs
// on one HTML page, with no app and no browser needed to produce it. A design pass reruns it and
// screenshots the page (scripts/qa/browser.mjs --url file://...) to judge the family at 20, 36,
// 96 and 192 px on dark and light, every expression on every character, and the palette's contrast.
//
//   node packages/bot-ui/src/avatar/sheet.mjs --out /tmp/sheet.html
//
// Needs Node 23+ (it strips the types of the .ts modules it imports).
import * as fs from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { BOT_COLORS } from "../../../bot-kit/src/bots/avatarColors.ts";

const { values } = parseArgs({
  options: {
    out: { type: "string", default: "/tmp/avatar-sheet.html" },
    // A candidate module in place of the real one, for a design comparison.
    face: { type: "string", default: new URL("./face.ts", import.meta.url).href },
    shapes: { type: "string", default: new URL("./shapes.ts", import.meta.url).href },
    only: { type: "string" },
  },
});
const asUrl = (value) => (value.startsWith("file:") ? value : pathToFileURL(value).href);
const { EXPRESSIONS, FACE } = await import(asUrl(values.face));
const { FRAME_BOX, SHAPES } = await import(asUrl(values.shapes));

const TONES = {
  body: "currentColor",
  shade: "color-mix(in oklab, currentColor 72%, #000)",
  tint: "color-mix(in oklab, currentColor 62%, #fff)",
};
const VISOR = "color-mix(in oklab, currentColor 22%, #0b0c12)";
const LIT = "color-mix(in oklab, currentColor 16%, #fff)";
const INK = FACE.ink ?? VISOR;
const PAPER = FACE.paper ?? LIT;
const PLATE = FACE.visorTone ? TONES[FACE.visorTone] : VISOR;

const DARKS = ["#0e0e0e", "#121212", "#1f1f1f"];
const LIGHTS = ["#ffffff", "#f5f5f7", "#ebebee"];

const part = (p) => {
  const fill = TONES[p.tone ?? "body"];
  const round = p.round ? ` stroke="${fill}" stroke-width="${p.round}" stroke-linejoin="round"` : "";
  return `<path d="${p.d}" fill="${fill}"${round}/>`;
};

const glyph = (g, x, y, mirror = false) => {
  const transform = `translate(${x} ${y})${mirror ? " scale(-1 1)" : ""}`;
  const color = g.paper ? PAPER : INK;
  if (g.stroke) return `<path d="${g.d}" fill="none" stroke="${color}" stroke-width="${g.stroke}" stroke-linecap="round" stroke-linejoin="round" transform="${transform}"/>`;
  return `<path d="${g.d}" fill="${color}" transform="${transform}"/>`;
};

/** One eye: its glyph, then its catchlight, which never mirrors (the light stays top-left). */
const eye = (g, x, y, mirror) => glyph(g, x, y, mirror) + (g.spark ? glyph({ d: g.spark, paper: true }, x, y) : "");

/** A still avatar, as StillAvatar draws it; `mouth` adds the mouth the full tier shows. */
export function still({ shape, expression = "neutral", color, size, mouth = size >= 48 }) {
  const def = SHAPES[shape];
  const face = EXPRESSIONS[expression];
  const { x, y, s } = def.face;
  const parts = [...(def.limb?.parts ?? []), ...def.parts].map(part).join("");
  const right = face.right ?? face.left;
  const mirror = face.right === undefined;
  const features = [
    FACE.visor ? `<path d="${FACE.visor}" fill="${PLATE}"/>` : "",
    FACE.cheeks && face.cheeks !== false ? `<path d="${FACE.cheeks}" fill="${TONES.tint}" opacity="0.9"/>` : "",
    eye(face.left, -FACE.eyeX, FACE.eyeY, false),
    eye(right, FACE.eyeX, FACE.eyeY, mirror),
    mouth && face.mouth ? glyph(face.mouth, 0, 0) : "",
  ].join("");
  return `<svg viewBox="${FRAME_BOX}" width="${size}" height="${size}" style="color:${color};display:block;overflow:visible"><g>${parts}</g><g transform="translate(${x} ${y}) scale(${s})">${features}</g></svg>`;
}

const shapes = Object.keys(SHAPES);
const expressions = Object.keys(EXPRESSIONS);
const hex = (index) => BOT_COLORS[index % BOT_COLORS.length].hex;

const panel = (bg, fg, body) => `<section style="background:${bg};color:${fg};padding:20px 24px;display:grid;gap:14px">${body}</section>`;
const row = (title, cells, gap = 14) => `<div><h3 style="margin:0 0 8px;font:500 11px/1 system-ui;opacity:.55">${title}</h3><div style="display:flex;flex-wrap:wrap;align-items:flex-end;gap:${gap}px">${cells}</div></div>`;
const labelled = (svg, label) => `<div style="display:grid;justify-items:center;gap:6px"><div>${svg}</div><span style="font:10px/1 system-ui;opacity:.55">${label}</span></div>`;

function lineup(size, mouth) {
  return shapes.map((shape, index) => labelled(still({ shape, color: hex(index), size, mouth }), shape)).join("");
}

function sidebar(bg, fg, hover) {
  const rows = shapes
    .map(
      (shape, index) =>
        `<div style="display:flex;align-items:center;gap:10px;padding:5px 8px;border-radius:8px;background:${index === 3 ? hover : "transparent"}">${still({ shape, color: hex(index + 5), size: 36 })}<div style="font:13px/1.25 system-ui"><div style="font-weight:500">${shape[0].toUpperCase() + shape.slice(1)} Bot</div><div style="opacity:.6;font-size:12px">Has a question</div></div></div>`,
    )
    .join("");
  return `<div style="width:260px;background:${bg};color:${fg};padding:8px;border-radius:12px;display:grid;gap:1px">${rows}</div>`;
}

function heroes(shape, index) {
  const faces = expressions.map((expression) => labelled(still({ shape, expression, color: hex(index), size: 96 }), expression)).join("");
  return `<div style="display:flex;align-items:flex-start;gap:18px">${labelled(still({ shape, color: hex(index), size: 192 }), shape + " 192")}<div style="display:flex;flex-wrap:wrap;gap:14px;max-width:900px">${faces}</div></div>`;
}

const luminance = (color) => {
  const channel = (v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const n = Number.parseInt(color.slice(1), 16);
  return 0.2126 * channel(n >> 16) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
};
export const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
};

function paletteTable() {
  const head = `<tr><th style="text-align:left">accent</th>${[...DARKS, ...LIGHTS].map((bg) => `<th>${bg}</th>`).join("")}</tr>`;
  const rows = BOT_COLORS.map((color) => {
    const cells = [...DARKS, ...LIGHTS]
      .map((bg) => {
        const ratio = contrast(color.hex, bg);
        return `<td style="text-align:center;color:${ratio >= 3 ? "inherit" : "#e5484d"}">${ratio.toFixed(2)}</td>`;
      })
      .join("");
    return `<tr><td><span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${color.hex};vertical-align:-1px;margin-right:6px"></span>${color.name} ${color.hex}</td>${cells}</tr>`;
  }).join("");
  return `<table style="font:11px/1.6 ui-monospace,monospace;border-spacing:12px 0">${head}${rows}</table>`;
}

const swatches = (bg, fg) =>
  panel(bg, fg, row(`palette on ${bg}`, BOT_COLORS.map((color, index) => labelled(still({ shape: shapes[index % shapes.length], color: color.hex, size: 48 }), color.name)).join("")));

const top = (bg, fg) => panel(bg, fg, row(`lineup 96, ${bg}`, lineup(96, true), 18) + row("lineup 48", lineup(48, true), 14) + row("lineup 36", lineup(36, false), 12) + row("lineup 24", lineup(24, false), 10) + row("lineup 20", lineup(20, false), 8));
if (values.only === "top") {
  fs.writeFileSync(values.out, `<!doctype html><html><body style="margin:0;background:#666;display:grid;gap:4px">${top("#0e0e0e", "#ececef")}${top("#ffffff", "#1d1d20")}</body></html>`);
  console.log(values.out);
  process.exit(0);
}

const html = `<!doctype html><html><head><meta charset="utf-8"><title>OpenBots characters</title></head>
<body style="margin:0;background:#666;font-family:system-ui;display:grid;gap:4px">
${top("#0e0e0e", "#ececef")}
${top("#ffffff", "#1d1d20")}
<section style="display:flex;gap:4px;background:#666"><div style="background:#0e0e0e;padding:16px">${sidebar("#121212", "#ececef", "#1f1f1f")}</div><div style="background:#f5f5f7;padding:16px">${sidebar("#ffffff", "#1d1d20", "#ebebee")}</div>${panel("#1f1f1f", "#ececef", `<h3 style="margin:0;font:500 11px/1 system-ui;opacity:.55">contrast (WCAG), red under 3:1</h3>${paletteTable()}`)}</section>
${swatches("#0e0e0e", "#ececef")}
${swatches("#ffffff", "#1d1d20")}
${panel("#121212", "#ececef", shapes.map((shape, index) => heroes(shape, index)).join(""))}
${panel("#ffffff", "#1d1d20", shapes.map((shape, index) => heroes(shape, index + 6)).join(""))}
</body></html>`;

fs.writeFileSync(values.out, html);
console.log(values.out);

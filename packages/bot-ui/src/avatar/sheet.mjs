#!/usr/bin/env node
// The character sheet: one HTML page drawn from the same data BotAvatar draws (./characters.ts,
// ./motion.ts, through ./still.ts), with no app and no browser needed to produce it. A design pass
// reruns it and screenshots the page (scripts/qa/browser.mjs --url file://...).
//
//   node packages/bot-ui/src/avatar/sheet.mjs --out /tmp/sheet.html                 every character and state, light and dark
//   node packages/bot-ui/src/avatar/sheet.mjs --view families --out /tmp/fam.html   the two families side by side
//   node packages/bot-ui/src/avatar/sheet.mjs --view live --out /tmp/live.html      the generated Lottie files, playing
//   node packages/bot-ui/src/avatar/sheet.mjs --view strips --out /tmp/strips.html  every clip frame by frame (--shapes kit,squircle; --states idle,done)
//
// Needs Node 23+ (it strips the types of the .ts modules it imports).
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { AVATAR_FAMILIES, AVATAR_FAMILY } from "../../../bot-kit/src/domain/primitives.ts";
import { BOT_COLORS } from "../../../bot-kit/src/bots/avatarColors.ts";
import { CHARACTER } from "./characters.ts";
import { canvasOf, dressAnimation } from "./lottie.ts";
import { AVATAR_STATES, MOTION } from "./motion.ts";
import { segmentsOf } from "./segments.ts";
import { artFit, atDetail, detailOf, paintLayers, stillFor, stillMarkup, viewBoxAt } from "./still.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const { values } = parseArgs({
  options: {
    out: { type: "string", default: "/tmp/avatar-sheet.html" },
    view: { type: "string", default: "sheet" },
    // Which half of the page to draw: both, or one theme (a screenshot per theme).
    theme: { type: "string", default: "both" },
    // --view live: only these characters (comma-separated).
    shapes: { type: "string" },
    // --view strips: only these states' clips (comma-separated), reactions left out.
    states: { type: "string" },
  },
});

const THEMES = { dark: { canvas: "#0e0e0e", ink: "#e8e8ea" }, light: { canvas: "#ffffff", ink: "#1d1d20" } };
const themes = values.theme === "both" ? ["dark", "light"] : [values.theme];
const hex = (index) => BOT_COLORS[index % BOT_COLORS.length].hex;

/** A still avatar, as BotAvatar draws it on a 1x screen. */
export function still({ shape, state = null, color, size }) {
  const art = atDetail(stillFor(shape, state), detailOf(size));
  const fit = artFit(art.family, size);
  return `<svg width="${size}" height="${size}" viewBox="${viewBoxAt(art.box, fit.scale)}" style="color:${color};overflow:visible"${fit.crisp ? ' shape-rendering="crispEdges"' : ""}>${stillMarkup(art)}</svg>`;
}

const cell = (inner, label) => `<figure>${inner}${label ? `<figcaption>${label}</figcaption>` : ""}</figure>`;
const row = (title, cells) => `<h3>${title}</h3><div class="row">${cells.join("")}</div>`;

function lineup(family, size, offset, state = null, labels = true) {
  return AVATAR_FAMILIES[family].map((shape, index) => cell(still({ shape, state, color: hex(index + offset), size }), labels ? shape : ""));
}

function sheet() {
  const family = (name) =>
    [
      `<h2>${name}${name === AVATAR_FAMILY ? " (shipped)" : ""}</h2>`,
      row("96", lineup(name, 96, 0)),
      row("48", lineup(name, 48, 3)),
      row("36", lineup(name, 36, 5)),
      row("24", lineup(name, 24, 7, null, false)),
      row("16 (still, under 20)", lineup(name, 16, 9, null, false)),
      ...AVATAR_STATES.map((state, index) => row(`${state} · 72`, lineup(name, 72, index * 2, state, false))),
    ].join("");
  return themes.map((theme) => `<section class="${theme}">${family("pixel")}${family("flat")}</section>`).join("");
}

/** Both families at 36, 96 and 192 px: the idle frame and one frame of each state, for the owner's pick. */
function families() {
  const picks = { pixel: ["kit", "wisp", "rocket", "crab"], flat: ["squircle", "circle", "hexagon", "blob"] };
  const block = (name) => {
    const all = row(`every character, idle · 36`, lineup(name, 36, 0, null, false));
    const big = row(
      "idle · 192, 96, 36",
      picks[name].flatMap((shape, index) => [192, 96, 36].map((size) => cell(still({ shape, color: hex(index * 3), size }), size === 192 ? shape : ""))),
    );
    const states = picks[name]
      .slice(0, 2)
      .map((shape, index) => row(`${shape}: one frame of each state · 96, and 36 below`, [...AVATAR_STATES.map((state) => cell(still({ shape, state, color: hex(index * 3), size: 96 }), state)), ...AVATAR_STATES.map((state) => cell(still({ shape, state, color: hex(index * 3), size: 36 }), ""))]))
      .join("");
    return `<div class="family"><h2>${name === "pixel" ? "Pixel family" : "Flat family"}${name === AVATAR_FAMILY ? " (shipped default)" : " (one constant away)"} · ${AVATAR_FAMILIES[name].length} characters</h2>${all}${big}${states}</div>`;
  };
  return themes.map((theme) => `<section class="${theme} split">${block("pixel")}${block("flat")}</section>`).join("");
}

/** A page's stages (`.stage[data-shape]`) drawn from the generated Lottie files by the vendored player: what the app plays. */
function withPlayer(shapes, stages) {
  const player = fs.readFileSync(path.join(here, "../vendor/lottie-light.js"), "utf8").replace(/export \{ lottie as default \};\s*$/, "window.lottie = lottie;");
  const data = Object.fromEntries(shapes.map((shape) => [shape, JSON.parse(fs.readFileSync(path.join(here, "generated", `${shape}.json`), "utf8"))]));
  const meta = Object.fromEntries(
    shapes.map((shape) => {
      const character = CHARACTER[shape];
      return [shape, { box: character.box, canvas: canvasOf(character), margin: MOTION[character.family].margin, family: character.family, paint: paintLayers(character.paint), segments: segmentsOf(MOTION[character.family]) }];
    }),
  );
  return `${stages}<script>${player}</script><script>
const DATA = ${JSON.stringify(data)};
const META = ${JSON.stringify(meta)};
const dressAnimation = ${dressAnimation.toString()};
const params = new URLSearchParams(location.search);
const size = Number(params.get("size") ?? 96);
// ?segment=done/cheer plays that one segment in a loop; ?frame=12 holds one frame of it.
const wanted = params.get("segment");
const held = params.get("frame");
window.avatars = [];
for (const stage of document.querySelectorAll(".stage")) {
  const shape = stage.dataset.shape, meta = META[shape];
  stage.style.width = stage.style.height = size + "px";
  const inner = document.createElement("div");
  const reach = (-meta.margin / meta.box) * 100 + "%";
  Object.assign(inner.style, { position: "absolute", inset: reach });
  stage.append(inner);
  const animation = lottie.loadAnimation({ container: inner, renderer: "svg", loop: false, autoplay: false, animationData: structuredClone(DATA[shape]), rendererSettings: { viewBoxOnly: true } });
  const art = inner.querySelector("svg");
  Object.assign(art.style, { display: "block", width: "100%", height: "100%", overflow: "visible" });
  if (meta.family === "pixel") art.setAttribute("shape-rendering", "crispEdges");
  dressAnimation(inner, meta.paint, true);
  // A stage with a frame of its own holds it (the film strips); the others play.
  if (stage.dataset.frame !== undefined) { animation.goToAndStop(Number(stage.dataset.frame), true); continue; }
  const segments = wanted ? meta.segments.filter((segment) => segment.name === wanted) : meta.segments.filter((segment) => !segment.name.includes("/!"));
  window.avatars.push({ shape, animation, meta, segments });
}
const fpsOf = (avatar) => DATA[avatar.shape].fr;
function frameAt(avatar, ms) {
  // Every segment in turn, each followed by a short rest on its last frame.
  let t = ms;
  for (;;) {
    for (const segment of avatar.segments) {
      const length = (segment.frames / fpsOf(avatar)) * 1000 + 500;
      if (t < length) {
        const at = Math.min(segment.frames, (t / 1000) * fpsOf(avatar));
        return segment.from + (avatar.meta.family === "pixel" ? Math.floor(at + 1e-6) : at);
      }
      t -= length;
    }
  }
}
window.showAt = (ms) => { for (const avatar of window.avatars) avatar.animation.goToAndStop(frameAt(avatar, ms), true); };
if (held !== null) { for (const avatar of window.avatars) avatar.animation.goToAndStop((avatar.segments[0]?.from ?? 0) + Number(held), true); }
else { const start = performance.now(); const loop = () => { window.showAt(performance.now() - start); requestAnimationFrame(loop); }; loop(); }
</script>`;
}


/** The generated Lottie files, playing: every clip of every state in turn. */
function live() {
  const shapes = values.shapes ? values.shapes.split(",") : [...AVATAR_FAMILIES.pixel, ...AVATAR_FAMILIES.flat];
  const stages = themes
    .map(
      (theme) =>
        `<section class="${theme}">${["pixel", "flat"]
          .map((family) => `<h2>${family}: the Lottie files, playing</h2><div class="row">${AVATAR_FAMILIES[family].filter((shape) => shapes.includes(shape)).map((shape, index) => cell(`<div class="stage" data-shape="${shape}" style="color:${hex(index)}"></div>`, shape)).join("")}</div>`)
          .join("")}</section>`,
    )
    .join("");
  return withPlayer(shapes, stages);
}

/** Every clip of a character as a film strip: one Lottie frame per cell (a long clip shows every nth). */
function strips() {
  const shapes = values.shapes ? values.shapes.split(",") : ["kit", "squircle"];
  const block = (shape, index) => {
    const character = CHARACTER[shape];
    const motion = MOTION[character.family];
    const rows = segmentsOf(motion)
      .filter((segment) => (values.states ? values.states.split(",").includes(segment.name.split("/")[0]) && !segment.name.includes("/!") : !segment.name.includes("/!") || segment.name.startsWith("idle/!")))
      .map((segment) => {
        const step = Math.max(1, Math.ceil(segment.frames / 14));
        const frames = [];
        for (let frame = 0; frame < segment.frames; frame += step) frames.push(frame);
        frames.push(segment.frames);
        const title = `${segment.name} · ${Math.round((segment.frames / motion.fps) * 1000)} ms${step > 1 ? ` · every ${step}th frame` : ""}`;
        return row(title, frames.map((frame) => cell(`<div class="stage" data-shape="${shape}" data-frame="${segment.from + frame}" style="color:${hex(index * 3)}"></div>`, String(frame))));
      });
    return `<h2>${shape} (${character.family}): every clip, frame by frame (reactions shown over idle)</h2>${rows.join("")}`;
  };
  return withPlayer(shapes, themes.map((theme) => `<section class="${theme}">${shapes.map(block).join("")}</section>`).join(""));
}

const body = values.view === "families" ? families() : values.view === "live" ? live() : values.view === "strips" ? strips() : sheet();
const html = `<!doctype html><meta charset="utf-8"><title>OpenBots characters</title><style>
*{box-sizing:border-box}body{margin:0;font:12px/1.4 ui-sans-serif,system-ui,sans-serif}
section{padding:20px 24px 28px}section.dark{background:${THEMES.dark.canvas};color:${THEMES.dark.ink}}section.light{background:${THEMES.light.canvas};color:${THEMES.light.ink}}
section.split{display:grid;grid-template-columns:1fr 1fr;gap:32px}
h2{font-size:15px;margin:10px 0 2px}h3{font-size:11px;font-weight:400;opacity:.55;margin:14px 0 8px}
.row{display:flex;flex-wrap:wrap;gap:14px;align-items:flex-end}figure{margin:0;display:grid;justify-items:center;gap:6px}figcaption{font-size:10px;opacity:.6}
svg{display:block}.stage{position:relative}
</style>${body}`;
fs.writeFileSync(values.out, html);
console.log(`${values.out} (${(html.length / 1024).toFixed(0)} kB)`);

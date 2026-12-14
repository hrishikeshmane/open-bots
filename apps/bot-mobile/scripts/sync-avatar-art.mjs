#!/usr/bin/env node
// Writes the phone's copy of OpenBots' avatars from packages/bot-ui/src/avatar, so the phone draws
// and plays exactly what bot-web does. Nobody edits what it writes:
//
// - src/avatar/tracks.ts: every character's Lottie animation (bot-ui's generated/<id>.json, the
//   files the web plays), compiled to the few properties they animate, as compact tracks, plus the
//   segment table (the files' markers), the frames where anything changes, and each character's
//   still drawing (its body, its form, its eyes). src/avatar/evaluate.ts turns them into a frame.
// - src/avatar/{motion,segments,performer,machine}.ts: bot-ui's sequencer, copied as they are.
// - src/components/avatarArt.ts: every character in every state's pose, as bot-ui's still.ts lays
//   it out. The tests hold the animation to it; the app does not load it.
//
// Run it after changing the characters, their motion or the generator:
//
//   node apps/bot-mobile/scripts/sync-avatar-art.mjs            write the files
//   node apps/bot-mobile/scripts/sync-avatar-art.mjs --check    exit 1 if a file is stale
//
// Needs Node 23+ (it strips the types of the .ts modules it imports).
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { CHARACTER } from "../../../packages/bot-ui/src/avatar/characters.ts";
import { AVATAR_STATES } from "../../../packages/bot-ui/src/avatar/motion.ts";
import { happyEyes, stillFor } from "../../../packages/bot-ui/src/avatar/still.ts";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const ui = path.join(repo, "packages/bot-ui/src/avatar");
const mobile = path.join(repo, "apps/bot-mobile/src");

// ---- avatarArt.ts: the stills, the tests' reference ------------------------------------------

// A pose without its form: the form is the same in every pose, so it is written once per character.
const pose = (shape, state) => {
  const { paint: _paint, ...rest } = stillFor(shape, state);
  return rest;
};
const stills = Object.fromEntries(Object.keys(CHARACTER).map((shape) => [shape, Object.fromEntries([["rest", pose(shape, null)], ...AVATAR_STATES.map((state) => [state, pose(shape, state)])])]));
const paint = Object.fromEntries(Object.keys(CHARACTER).filter((shape) => CHARACTER[shape].paint).map((shape) => [shape, stillFor(shape, null).paint]));

const artFile = `/**
 * OpenBots' characters, copied from packages/bot-ui/src/avatar (SYNC.md: copy; regenerate with
 * \`node apps/bot-mobile/scripts/sync-avatar-art.mjs\` after a change there). Every character of
 * both families at rest and in each state's pose: a body path in the Bot's colour and two eyes
 * (white, or ink with white glints), and each pixel character's form, drawn over the body.
 * The app draws from ../avatar/tracks.ts; this file is what the tests hold that drawing to.
 */
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly r: number;
}

export interface Still {
  /** The side of the square grid the art is drawn on: the viewBox. */
  readonly box: number;
  readonly family: "pixel" | "flat";
  readonly body: { readonly d: string; readonly round: number | null; readonly transform: string | null };
  readonly eyes: { readonly transform: string | null; readonly color: string; readonly rects: ReadonlyArray<Rect>; readonly glints: ReadonlyArray<Rect>; readonly happy: { readonly d: string; readonly stroke: number | null } | null };
}

/** One layer of a body's form, drawn over the body in its transform: black or white at an alpha. */
export interface PaintLayer {
  readonly d: string;
  readonly fill: "#000" | "#fff";
  readonly opacity: number;
  /** The grain's flecks (bot-web leaves them out below 1.5 device pixels a cell; a phone's cells are bigger). */
  readonly grain: boolean;
}

export type Pose = "rest" | ${AVATAR_STATES.map((state) => JSON.stringify(state)).join(" | ")};

export const STILLS: Readonly<Record<string, Readonly<Record<Pose, Still>>>> = ${JSON.stringify(stills, null, 2)};

/** Each pixel character's form; a flat character has none. */
export const PAINT: Readonly<Record<string, ReadonlyArray<PaintLayer>>> = ${JSON.stringify(paint, null, 2)};
`;

// ---- tracks.ts: the Lottie files, compiled ----------------------------------------------------

/**
 * The properties a character's animation moves, by the path the generator gives them
 * (lottie.ts `layerShapes`: spin > rig > [eyes > [glint, open, happy], body]). Everything else in
 * the file is static drawing, which the phone takes from still.ts as avatarArt always has.
 */
const PROPS = {
  "spin.a": (tree) => tree.spin.tr.a,
  "spin.p": (tree) => tree.spin.tr.p,
  "spin.r": (tree) => tree.spin.tr.r,
  "rig.a": (tree) => tree.rig.tr.a,
  "rig.px": (tree) => tree.rig.tr.p.x,
  "rig.py": (tree) => tree.rig.tr.p.y,
  "rig.s": (tree) => tree.rig.tr.s,
  "rig.r": (tree) => tree.rig.tr.r,
  "eyes.a": (tree) => tree.eyes.tr.a,
  "eyes.px": (tree) => tree.eyes.tr.p.x,
  "eyes.py": (tree) => tree.eyes.tr.p.y,
  "eyes.r": (tree) => tree.eyes.tr.r,
  "left.p": (tree) => tree.left.p,
  "left.s": (tree) => tree.left.s,
  "left.r": (tree) => tree.left.r,
  "right.p": (tree) => tree.right.p,
  "right.s": (tree) => tree.right.s,
  "right.r": (tree) => tree.right.r,
  "open.o": (tree) => tree.open.tr.o,
  "happy.o": (tree) => tree.happy.tr.o,
  "glint.o": (tree) => tree.glint?.tr.o,
};

function treeOf(lottie) {
  const named = (group, nm) => {
    const found = group?.it.find((item) => item.nm === nm);
    return found === undefined ? undefined : { ...found, tr: found.it?.find((item) => item.ty === "tr") };
  };
  const spin = named({ it: lottie.layers[0].shapes }, "spin");
  const rig = named(spin, "rig");
  const eyes = named(rig, "eyes");
  const open = named(eyes, "open");
  if (spin === undefined || rig === undefined || eyes === undefined || open === undefined) throw new Error(`${lottie.nm}: not the shape the generator writes`);
  return { spin, rig, eyes, open, happy: named(eyes, "happy"), glint: named(eyes, "glint"), left: named(open, "left"), right: named(open, "right") };
}

const vector = (value) => (typeof value === "number" ? [value] : [...value]);

/** A property as keys: [frame, value, ease] with ease -1 for a hold (and the last key), else [ox, oy, ix, iy]. */
function keysOf(property, id, name) {
  if (property === undefined) return null;
  if (property.a === 0) return [[0, vector(property.k), null]];
  return property.k.map((key, index) => {
    if (key.e !== undefined || key.ti !== undefined || key.to !== undefined) throw new Error(`${id} ${name}: a key the phone cannot play (end value or spatial handles)`);
    const last = index === property.k.length - 1;
    const ease = last || key.h === 1 ? null : [key.o.x, key.o.y, key.i.x, key.i.y];
    if (ease !== null && ease.some((part) => typeof part !== "number")) throw new Error(`${id} ${name}: a per-dimension ease`);
    return [key.t, vector(key.s), ease];
  });
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function compileTracks() {
  const ids = Object.keys(CHARACTER);
  const files = new Map(ids.map((id) => [id, JSON.parse(fs.readFileSync(path.join(ui, "generated", `${id}.json`), "utf8"))]));
  const families = {};
  const characters = {};
  for (const family of ["pixel", "flat"]) {
    const members = ids.filter((id) => CHARACTER[id].family === family);
    const first = files.get(members[0]);
    for (const id of members) {
      const file = files.get(id);
      for (const field of ["fr", "op", "w", "h"]) if (file[field] !== first[field]) throw new Error(`${id}: its ${field} differs from ${members[0]}'s`);
      if (!same(file.markers, first.markers) || !same(file.changes ?? null, first.changes ?? null)) throw new Error(`${id}: its segments or changes differ from ${members[0]}'s`);
    }
    // Every member's keys of every property; a family shares the times and eases of each (one
    // timeline per family, lottie.ts `timelineOf`), and often the values too.
    const times = [];
    const eases = [];
    const timeIndex = (list) => {
      const at = times.findIndex((known) => same(known, list));
      if (at !== -1) return at;
      times.push(list);
      return times.length - 1;
    };
    const easeIndex = (ease) => {
      if (ease === null) return -1;
      const at = eases.findIndex((known) => same(known, ease));
      if (at !== -1) return at;
      eases.push(ease);
      return eases.length - 1;
    };
    const tracks = {};
    for (const id of members) characters[id] = { tracks: {} };
    for (const [name, pick] of Object.entries(PROPS)) {
      const keys = new Map(members.map((id) => [id, keysOf(pick(treeOf(files.get(id))), id, name)]));
      const present = members.filter((id) => keys.get(id) !== null);
      if (present.length === 0) continue;
      if (present.length !== members.length && name !== "glint.o") throw new Error(`${name}: only some ${family} characters have it`);
      // The timing: a member that animates it decides; one that holds it still holds that one value at every key.
      const moving = present.find((id) => keys.get(id).length > 1) ?? present[0];
      const timing = keys.get(moving).map(([t, , ease]) => [t, ease]);
      for (const id of present) {
        const own = keys.get(id);
        if (own.length === 1) keys.set(id, timing.map(([t, ease]) => [t, own[0][1], ease]));
        else if (!same(own.map(([t, , ease]) => [t, ease]), timing)) throw new Error(`${id} ${name}: its keys are timed unlike ${moving}'s`);
      }
      // The values as a palette (each distinct value once, in order of first use) and an index per key.
      const coded = new Map(
        present.map((id) => {
          const palette = [];
          const index = keys.get(id).map(([, value]) => {
            let at = palette.findIndex((known) => same(known, value));
            if (at === -1) at = palette.push(value) - 1;
            return at;
          });
          return [id, { palette, index }];
        }),
      );
      const firstCode = coded.get(present[0]);
      const sharedIndex = present.every((id) => same(coded.get(id).index, firstCode.index));
      const sharedPalette = sharedIndex && present.every((id) => same(coded.get(id).palette, firstCode.palette));
      tracks[name] = {
        t: timeIndex(timing.map(([t]) => t)),
        e: timing.map(([, ease]) => easeIndex(ease)),
        ...(sharedIndex ? { i: firstCode.index } : {}),
        ...(sharedPalette && present.length === members.length ? { v: firstCode.palette } : {}),
      };
      for (const id of present) {
        const own = {};
        if (!sharedIndex) own.i = coded.get(id).index;
        if (!(sharedPalette && present.length === members.length)) own.v = coded.get(id).palette;
        if (Object.keys(own).length > 0) characters[id].tracks[name] = own;
      }
    }
    for (const track of Object.values(tracks)) if (track.e.every((ease) => ease === -1)) delete track.e;
    families[family] = {
      fps: first.fr,
      frames: first.op,
      canvas: first.w,
      segments: first.markers.map((marker) => [marker.cm, marker.tm, marker.dr]),
      changes: first.changes ?? null,
      times,
      eases,
      tracks,
    };
  }
  for (const id of ids) {
    const still = stillFor(id, null);
    characters[id] = {
      family: CHARACTER[id].family,
      box: still.box,
      body: { d: still.body.d, round: still.body.round },
      paint: still.paint,
      ink: still.eyes.color,
      glints: still.eyes.glints,
      happy: happyEyes(CHARACTER[id]),
      ...(Object.keys(characters[id].tracks).length > 0 ? { tracks: characters[id].tracks } : {}),
    };
  }
  return { families, characters };
}

const { families, characters } = compileTracks();
const line = (value) => JSON.stringify(value);
const tracksFile = `/**
 * Every character's animation, compiled from the Lottie files bot-web plays
 * (packages/bot-ui/src/avatar/generated/<id>.json) by \`node apps/bot-mobile/scripts/sync-avatar-art.mjs\`.
 * Do not edit. ./evaluate.ts reads it.
 *
 * A family shares one timeline, so it holds each animated property's key times (\`t\`, an index
 * into \`times\`) and eases (\`e\`: -1 a hold, else an index into \`eases\`, cubic-bezier [ox, oy, ix, iy];
 * absent, every key holds). Each key's value is \`v[i[key]]\`: the palette \`v\` and the index list
 * \`i\` are the family's where every character has the same, else the character's own. A property
 * that never moves has one key. \`segments\` are the files' markers [name, from, frames]; \`changes\`
 * the frames where anything changes (a snapped family's frames hold).
 */
export interface FamilyTrack {
  readonly t: number;
  readonly e?: ReadonlyArray<number>;
  readonly i?: ReadonlyArray<number>;
  readonly v?: ReadonlyArray<ReadonlyArray<number>>;
}

export interface FamilyTracks {
  readonly fps: number;
  readonly frames: number;
  /** The side of the animation's square canvas: the character's grid plus room for motion. */
  readonly canvas: number;
  readonly segments: ReadonlyArray<readonly [string, number, number]>;
  readonly changes: ReadonlyArray<number> | null;
  readonly times: ReadonlyArray<ReadonlyArray<number>>;
  readonly eases: ReadonlyArray<readonly [number, number, number, number]>;
  readonly tracks: Readonly<Record<string, FamilyTrack>>;
}

export interface ArtRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly r: number;
}

export interface CharacterArt {
  readonly family: "pixel" | "flat";
  /** The side of the character's grid. */
  readonly box: number;
  readonly body: { readonly d: string; readonly round: number | null };
  /** The body's form over its colour (shadow, light, grain), in the body's transform. */
  readonly paint: ReadonlyArray<{ readonly d: string; readonly fill: "#000" | "#fff"; readonly opacity: number; readonly grain: boolean }>;
  /** The eyes' colour: ink (pixel) or white (flat). Glints are white. */
  readonly ink: string;
  readonly glints: ReadonlyArray<ArtRect>;
  readonly happy: { readonly d: string; readonly stroke: number | null };
  readonly tracks?: Readonly<Record<string, { readonly i?: ReadonlyArray<number>; readonly v?: ReadonlyArray<ReadonlyArray<number>> }>>;
}

export const FAMILY_TRACKS: Readonly<Record<"pixel" | "flat", FamilyTracks>> = {
${Object.entries(families)
  .map(
    ([family, data]) => `  ${family}: {
    fps: ${data.fps},
    frames: ${data.frames},
    canvas: ${data.canvas},
    segments: ${line(data.segments)},
    changes: ${line(data.changes)},
    times: [
${data.times.map((list) => `      ${line(list)},`).join("\n")}
    ],
    eases: ${line(data.eases)},
    tracks: {
${Object.entries(data.tracks)
  .map(([name, track]) => `      ${line(name)}: ${line(track)},`)
  .join("\n")}
    },
  },`,
  )
  .join("\n")}
};

export const CHARACTER_ART: Readonly<Record<string, CharacterArt>> = {
${Object.entries(characters)
  .map(([id, art]) => `  ${line(id)}: ${line(art)},`)
  .join("\n")}
};
`;

// ---- the sequencer, copied ------------------------------------------------------------------

const COPIED = ["motion.ts", "segments.ts", "performer.ts", "machine.ts"];
const copyOf = (name) => `// Copied from packages/bot-ui/src/avatar/${name} by apps/bot-mobile/scripts/sync-avatar-art.mjs. Do not edit.\n${fs.readFileSync(path.join(ui, name), "utf8")}`;

const outputs = new Map([
  [path.join(mobile, "components/avatarArt.ts"), artFile],
  [path.join(mobile, "avatar/tracks.ts"), tracksFile],
  ...COPIED.map((name) => [path.join(mobile, "avatar", name), copyOf(name)]),
]);

if (process.argv.includes("--check")) {
  const stale = [...outputs].filter(([file, text]) => !fs.existsSync(file) || fs.readFileSync(file, "utf8") !== text).map(([file]) => path.relative(repo, file));
  if (stale.length > 0) {
    console.error(`the phone's avatar files are stale: ${stale.join(", ")}\nrun: node apps/bot-mobile/scripts/sync-avatar-art.mjs`);
    process.exit(1);
  }
  console.log("the phone's avatar art and animations are current");
} else {
  fs.mkdirSync(path.join(mobile, "avatar"), { recursive: true });
  for (const [file, text] of outputs) fs.writeFileSync(file, text);
  console.log(`wrote ${[...outputs.keys()].map((file) => path.relative(repo, file)).join(", ")} (tracks ${(tracksFile.length / 1024).toFixed(0)} kB)`);
}

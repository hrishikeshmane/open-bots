#!/usr/bin/env node
// Copies OpenBots' avatar art into apps/bot-mobile/src/components/avatarArt.ts as plain data: every
// character of both families in the rest pose and in each state's pose, as packages/bot-ui's
// still.ts lays them out (from characters.ts and motion.ts), and each pixel character's form
// (shadow, light, grain) once, so the phone draws exactly what bot-web draws when it is still.
// Run it after changing the characters or a state's pose:
//
//   node apps/bot-mobile/scripts/sync-avatar-art.mjs            write the file
//   node apps/bot-mobile/scripts/sync-avatar-art.mjs --check    exit 1 if the file is stale
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { CHARACTER } from "../../../packages/bot-ui/src/avatar/characters.ts";
import { AVATAR_STATES } from "../../../packages/bot-ui/src/avatar/motion.ts";
import { stillFor } from "../../../packages/bot-ui/src/avatar/still.ts";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const target = path.join(repo, "apps/bot-mobile/src/components/avatarArt.ts");

// A pose without its form: the form is the same in every pose, so it is written once per character.
const pose = (shape, state) => {
  const { paint: _paint, ...rest } = stillFor(shape, state);
  return rest;
};
const stills = Object.fromEntries(Object.keys(CHARACTER).map((shape) => [shape, Object.fromEntries([["rest", pose(shape, null)], ...AVATAR_STATES.map((state) => [state, pose(shape, state)])])]));
const paint = Object.fromEntries(Object.keys(CHARACTER).filter((shape) => CHARACTER[shape].paint).map((shape) => [shape, stillFor(shape, null).paint]));

const out = `/**
 * OpenBots' characters, copied from packages/bot-ui/src/avatar (SYNC.md: copy; regenerate with
 * \`node apps/bot-mobile/scripts/sync-avatar-art.mjs\` after a change there). Every character of
 * both families at rest and in each state's pose: a body path in the Bot's colour and two eyes
 * (white, or ink with white glints), and each pixel character's form, drawn over the body.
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

if (process.argv.includes("--check")) {
  if (!fs.existsSync(target) || fs.readFileSync(target, "utf8") !== out) {
    console.error("apps/bot-mobile/src/components/avatarArt.ts is stale\nrun: node apps/bot-mobile/scripts/sync-avatar-art.mjs");
    process.exit(1);
  }
  console.log("the phone's avatar art is current");
} else {
  fs.writeFileSync(target, out);
  console.log(`wrote ${path.relative(repo, target)}`);
}

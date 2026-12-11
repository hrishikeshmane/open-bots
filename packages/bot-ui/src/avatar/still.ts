/**
 * A character at rest in a pose, as plain geometry: what the still avatar draws (under 20px, with
 * reduced motion, and until the player has loaded), what the character sheet draws, and what the
 * Lottie generator animates. One place decides where an eye is, so the three always agree.
 */
import type { AvatarFamily, AvatarShapeId } from "@open-bots/bot-kit/domain";

import { CHARACTER, PIXEL_BOX, type Character } from "./characters.ts";
import { MOTION, poseOf, type AvatarState, type EyeBox, type EyeName, type Pose } from "./motion.ts";

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly r: number;
}

const round = (value: number) => +value.toFixed(3);

/** One eye (0 left, 1 right) resized by `box`, in grid units. */
export function eyeRect(character: Character, index: 0 | 1, box: EyeBox): Rect {
  const { at, w, h, r } = character.eyes;
  const side = index === 0 ? -1 : 1;
  const width = w * box.w;
  const height = h * box.h;
  return { x: round(at[index][0] + side * box.out - width / 2), y: round(at[index][1] + box.dy - height / 2), w: round(width), h: round(height), r: round(Math.min(r, width / 2, height / 2)) };
}

/** The joyful eyes: a pixel character's are two carets of three cells, a flat one's two arcs. */
export function happyEyes(character: Character): { readonly d: string; readonly stroke: number | null } {
  const { at, w } = character.eyes;
  if (character.family === "pixel") {
    const cell = (x: number, y: number) => `M${x} ${y}h1v1h-1z`;
    const caret = ([cx, cy]: readonly [number, number], side: -1 | 1) => {
      const column = cx - 0.5 + (side < 0 ? -2 : 0);
      return cell(column, cy) + cell(column + 1, cy - 1) + cell(column + 2, cy);
    };
    return { d: caret(at[0], -1) + caret(at[1], 1), stroke: null };
  }
  const half = round(Math.max(2.6, w * 0.7));
  const arc = ([cx, cy]: readonly [number, number]) => `M${round(cx - half)} ${round(cy + 1.6)}Q${cx} ${round(cy - 3.8)} ${round(cx + half)} ${round(cy + 1.6)}`;
  return { d: arc(at[0]) + arc(at[1]), stroke: 2.2 };
}

/** Where a body scales and leans from: the middle of its base. */
export const baseOf = (character: Character): readonly [number, number] => [character.box / 2, character.box];

export interface Still {
  readonly box: number;
  readonly family: AvatarFamily;
  readonly body: { readonly d: string; readonly round: number | null; readonly transform: string | null };
  /** The eyes sit inside the body's transform; this is theirs on top of it. */
  readonly eyes: { readonly transform: string | null; readonly rects: ReadonlyArray<Rect>; readonly happy: { readonly d: string; readonly stroke: number | null } | null };
}

export function stillOf(shape: AvatarShapeId, pose: Pose): Still {
  const character = CHARACTER[shape];
  const [bx, by] = baseOf(character);
  const moves = [
    pose.spin === 0 ? "" : `rotate(${pose.spin} ${character.box / 2} ${character.box / 2})`,
    pose.x === 0 && pose.y === 0 && pose.rot === 0 && pose.sx === 1 && pose.sy === 1 ? "" : `translate(${round(bx + pose.x)} ${round(by + pose.y)}) rotate(${pose.rot}) scale(${pose.sx} ${pose.sy}) translate(${-bx} ${-by})`,
  ].filter(Boolean);
  const tilt = character.eyes.tilt;
  const looks = [pose.lookX === 0 && pose.lookY === 0 ? "" : `translate(${pose.lookX} ${pose.lookY})`, tilt ? `rotate(${tilt[0]} ${tilt[1]} ${tilt[2]})` : ""].filter(Boolean);
  const eye: EyeName = pose.eye;
  return {
    box: character.box,
    family: character.family,
    body: { d: character.d, round: character.round ?? null, transform: moves.length > 0 ? moves.join(" ") : null },
    eyes: {
      transform: looks.length > 0 ? looks.join(" ") : null,
      rects: eye === "happy" ? [] : [eyeRect(character, 0, MOTION[character.family].eyes[eye]), eyeRect(character, 1, MOTION[character.family].eyes[eye])],
      happy: eye === "happy" ? happyEyes(character) : null,
    },
  };
}

/** The still frame of a state: the pose it holds. */
export const stillFor = (shape: AvatarShapeId, state: AvatarState | null): Still => stillOf(shape, poseOf(CHARACTER[shape].family, state));

/** The eyes' colour: white in both themes. */
export const EYE_COLOR = "#fff";

/** A still as the inside of an `<svg viewBox="0 0 box box">`, in `currentColor` (the sheet and tests; BotAvatar draws the same with JSX). */
export function stillMarkup(still: Still): string {
  const { body, eyes } = still;
  const stroke = body.round === null ? "" : ` stroke="currentColor" stroke-width="${body.round}" stroke-linejoin="round"`;
  const rects = eyes.rects.map((rect) => `<rect x="${rect.x}" y="${rect.y}" width="${rect.w}" height="${rect.h}"${rect.r > 0 ? ` rx="${rect.r}"` : ""} fill="${EYE_COLOR}"/>`).join("");
  const happy = eyes.happy === null ? "" : eyes.happy.stroke === null ? `<path d="${eyes.happy.d}" fill="${EYE_COLOR}"/>` : `<path d="${eyes.happy.d}" fill="none" stroke="${EYE_COLOR}" stroke-width="${eyes.happy.stroke}" stroke-linecap="round"/>`;
  return `<g${body.transform ? ` transform="${body.transform}"` : ""}><path d="${body.d}" fill="currentColor"${stroke}/><g${eyes.transform ? ` transform="${eyes.transform}"` : ""}>${rects}${happy}</g></g>`;
}

export interface ArtFit {
  /** How much of its box the character fills. */
  readonly scale: number;
  /** Edges snapped to the screen's pixels (`crispEdges`), so pixel art is never blurred; a flat shape is smoothed. */
  readonly crisp: boolean;
}

/**
 * How a character sits in a box of `size` CSS pixels on a screen of `dpr` device pixels each.
 * A flat shape fills the box. Pixel art is drawn at a whole number of device pixels per cell when
 * that costs it no more than 15% of the box (28 px draws at 24, 40 at 36), so every cell is the
 * same size; else it fills the box and the browser snaps each cell's edges, where cells differ by
 * at most a pixel (measured at 14 to 46 px: both eyes stay, nothing blurs).
 */
export function artFit(family: AvatarFamily, size: number, dpr = 1): ArtFit {
  if (family !== "pixel") return { scale: 1, crisp: false };
  const device = size * dpr;
  const snapped = (Math.floor(device / PIXEL_BOX) * PIXEL_BOX) / device;
  return { scale: snapped >= 0.85 ? snapped : 1, crisp: true };
}

/** The viewBox that draws a `box`-unit grid at `scale` of its svg, centred. */
export function viewBoxAt(box: number, scale: number): string {
  // Rounded: a float error here (1.9999999999999996 for 2) puts every edge a hair off a pixel, and snapping then lands a pixel off.
  const pad = +((box * (1 / scale - 1)) / 2).toFixed(4);
  return pad === 0 ? `0 0 ${box} ${box}` : `${-pad} ${-pad} ${+(box + 2 * pad).toFixed(4)} ${+(box + 2 * pad).toFixed(4)}`;
}

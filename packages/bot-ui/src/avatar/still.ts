/**
 * A character at rest in a pose, as plain geometry: what the still avatar draws (under 20px, with
 * reduced motion, and until the player has loaded), what the character sheet draws, and what the
 * Lottie generator animates. One place decides where an eye is, so the three always agree.
 */
import type { AvatarFamily, AvatarShapeId } from "@open-bots/bot-kit/domain";

import { CHARACTER, PIXEL_BOX, type Character, type Paint } from "./characters.ts";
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

/** The eye shapes an ink eye shows its glint in. */
export const GLINT_FOR: ReadonlySet<EyeName> = new Set(["open", "wide"]);

/**
 * An ink eye's glint: one cell in the open eye's top corner, on the side the light comes from. It
 * stays there whatever the eye does (a wide eye grows around it) and only shows or hides, so a
 * blink moves nothing but the lids.
 */
export function glintRect(character: Character, index: 0 | 1): Rect {
  const eye = eyeRect(character, index, MOTION[character.family].eyes.open);
  return { x: eye.x, y: eye.y, w: 1, h: 1, r: 0 };
}

/** The joyful eyes: a pixel character's are two carets four cells wide, a flat one's two arcs. */
export function happyEyes(character: Character): { readonly d: string; readonly stroke: number | null } {
  const { at, w } = character.eyes;
  if (character.family === "pixel") {
    const cell = (x: number, y: number) => `M${x} ${y}h1v1h-1z`;
    // ▄▀▀▄ over the eye's top two rows.
    const caret = ([cx, cy]: readonly [number, number]) => {
      const [left, top] = [cx - 2, Math.round(cy - character.eyes.h / 2)];
      return cell(left, top + 1) + cell(left + 1, top) + cell(left + 2, top) + cell(left + 3, top + 1);
    };
    return { d: caret(at[0]) + caret(at[1]), stroke: null };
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
  /** The body's form over its colour, in the body's transform (pixel family). */
  readonly paint: ReadonlyArray<PaintLayer>;
  /** The eyes sit inside the body's transform; this is theirs on top of it. `color` is ink or white; glints are white. */
  readonly eyes: { readonly transform: string | null; readonly color: string; readonly rects: ReadonlyArray<Rect>; readonly glints: ReadonlyArray<Rect>; readonly happy: { readonly d: string; readonly stroke: number | null } | null };
}

/** How strong the body's form is: black and white over the Bot's colour, so it suits every colour. */
export const PAINT = { shade: 0.18, light: 0.2, grain: 0.07 } as const;

/** One layer of a body's form: a path in black or white at an alpha. */
export interface PaintLayer {
  readonly d: string;
  readonly fill: "#000" | "#fff";
  readonly opacity: number;
  /** Half-cell flecks: drawn only where a cell is big enough to hold them (detailOf). */
  readonly grain: boolean;
}

/** A body's form as layers, bottom first: shadow, light, then the grain. */
export function paintLayers(paint: Paint | undefined): ReadonlyArray<PaintLayer> {
  if (paint === undefined) return [];
  return [
    { d: paint.shade, fill: "#000", opacity: PAINT.shade, grain: false },
    { d: paint.light, fill: "#fff", opacity: PAINT.light, grain: false },
    { d: paint.grain.light, fill: "#fff", opacity: PAINT.grain, grain: true },
    { d: paint.grain.dark, fill: "#000", opacity: PAINT.grain, grain: true },
  ];
}

/** Which fine details a pixel character keeps at a size: each needs room on the screen to read. */
export interface Detail {
  /** The grain's half-cell flecks: from a cell of 2 device pixels, so a fleck covers a whole one; smaller, it is dirt, not texture. */
  readonly grain: boolean;
  /** The eyes' one-cell glints: from GLINT_FROM, and never below a cell of one device pixel, where one of the two can vanish. */
  readonly glint: boolean;
}

/** Glints from this size up: below it (a sidebar row) a glint would show and hide with every blink, which doubles what a roster of avatars repaints (measured), for one or two pixels. */
export const GLINT_FROM = 48;

export function detailOf(size: number, dpr = 1): Detail {
  const cell = (size * dpr) / PIXEL_BOX;
  return { grain: cell >= 2, glint: size >= GLINT_FROM && cell >= 1 };
}

/** A still with only the details its size keeps. */
export const atDetail = (still: Still, detail: Detail): Still =>
  detail.grain && detail.glint ? still : { ...still, paint: detail.grain ? still.paint : still.paint.filter((layer) => !layer.grain), eyes: detail.glint ? still.eyes : { ...still.eyes, glints: [] } };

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
  const box = eye === "happy" ? null : MOTION[character.family].eyes[eye];
  return {
    box: character.box,
    family: character.family,
    body: { d: character.d, round: character.round ?? null, transform: moves.length > 0 ? moves.join(" ") : null },
    paint: paintLayers(character.paint),
    eyes: {
      transform: looks.length > 0 ? looks.join(" ") : null,
      color: character.eyes.ink ? EYE_INK : EYE_COLOR,
      rects: box === null ? [] : [eyeRect(character, 0, box), eyeRect(character, 1, box)],
      glints: box === null || !character.eyes.ink || !GLINT_FOR.has(eye) ? [] : [glintRect(character, 0), glintRect(character, 1)],
      happy: eye === "happy" ? happyEyes(character) : null,
    },
  };
}

/** The still frame of a state: the pose it holds. */
export const stillFor = (shape: AvatarShapeId, state: AvatarState | null): Still => stillOf(shape, poseOf(CHARACTER[shape].family, state));

/** A flat character's eyes and every glint: white in both themes. */
export const EYE_COLOR = "#fff";
/** A pixel character's eyes: a warm near-black, the same in both themes (it sits on the body, never on the page). */
export const EYE_INK = "#1c1622";

/** A still as the inside of an `<svg viewBox="0 0 box box">`, in `currentColor` (the sheet and tests; BotAvatar draws the same with JSX). */
export function stillMarkup(still: Still): string {
  const { body, eyes } = still;
  const stroke = body.round === null ? "" : ` stroke="currentColor" stroke-width="${body.round}" stroke-linejoin="round"`;
  const paint = still.paint.map((layer) => `<path d="${layer.d}" fill="${layer.fill}" fill-opacity="${layer.opacity}"/>`).join("");
  const rect = (r: Rect, color: string) => `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}"${r.r > 0 ? ` rx="${r.r}"` : ""} fill="${color}"/>`;
  const rects = eyes.rects.map((r) => rect(r, eyes.color)).join("") + eyes.glints.map((r) => rect(r, EYE_COLOR)).join("");
  const happy = eyes.happy === null ? "" : eyes.happy.stroke === null ? `<path d="${eyes.happy.d}" fill="${eyes.color}"/>` : `<path d="${eyes.happy.d}" fill="none" stroke="${eyes.color}" stroke-width="${eyes.happy.stroke}" stroke-linecap="round"/>`;
  return `<g${body.transform ? ` transform="${body.transform}"` : ""}><path d="${body.d}" fill="currentColor"${stroke}/>${paint}<g${eyes.transform ? ` transform="${eyes.transform}"` : ""}>${rects}${happy}</g></g>`;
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

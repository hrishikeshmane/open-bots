/**
 * OpenBots' twelve characters as data, on a 48×48 grid. Every character wears the same face: a
 * small dark screen (the visor) with two lit eyes, placed by `face` (its centre and scale). A
 * character is one body color in three tones: `body`, a darker `shade` and a lighter `tint`.
 * `limb` is the one part that moves on its own (an antenna, a sprout, ears), pivoting at `pivot`.
 */
import type { AvatarShapeId } from "@open-bots/bot-kit/domain";

export type Tone = "body" | "shade" | "tint";

export interface ShapePart {
  readonly d: string;
  readonly tone?: Tone;
  /** A same-tone stroke that rounds the part's corners. */
  readonly round?: number;
}

export interface ShapeDef {
  readonly parts: ReadonlyArray<ShapePart>;
  readonly limb?: { readonly parts: ReadonlyArray<ShapePart>; readonly pivot: readonly [number, number] };
  readonly face: { readonly x: number; readonly y: number; readonly s: number };
}

export const VIEW = 48;

export const SHAPES = {
  bubble: {
    parts: [{ d: "M17 6h14a12 12 0 0 1 12 12v6a12 12 0 0 1-12 12H21l-8.6 6.4c-.9.7-2.1-.1-1.8-1.2L12.4 35A12 12 0 0 1 5 24v-6A12 12 0 0 1 17 6z" }],
    face: { x: 24, y: 21, s: 1.1 },
  },
  antenna: {
    parts: [
      { d: "M17 14h14a10 10 0 0 1 10 10v9a10 10 0 0 1-10 10H17A10 10 0 0 1 7 33v-9a10 10 0 0 1 10-10z" },
      { d: "M3.5 24.5A1.5 1.5 0 0 1 5 23h3v10H5a1.5 1.5 0 0 1-1.5-1.5zM40 23h3a1.5 1.5 0 0 1 1.5 1.5v7A1.5 1.5 0 0 1 43 33h-3z", tone: "shade" },
    ],
    limb: {
      parts: [{ d: "M22.8 7h2.4v8h-2.4z", tone: "shade" }, { d: "M24 2.4a3.6 3.6 0 1 1 0 7.2a3.6 3.6 0 1 1 0-7.2z" }],
      pivot: [24, 14.5],
    },
    face: { x: 24, y: 28.5, s: 1.05 },
  },
  kit: {
    parts: [
      { d: "M9 21L10.6 7.2Q11 4.6 13.1 6.1L22 13zM39 21L37.4 7.2Q37 4.6 34.9 6.1L26 13z" },
      { d: "M19 12h10a11 11 0 0 1 11 11v8a11 11 0 0 1-11 11H19A11 11 0 0 1 8 31v-8a11 11 0 0 1 11-11z" },
    ],
    face: { x: 24, y: 27.5, s: 1 },
  },
  cub: {
    parts: [
      { d: "M11.5 6a6 6 0 1 1 0 12a6 6 0 1 1 0-12zM36.5 6a6 6 0 1 1 0 12a6 6 0 1 1 0-12z" },
      { d: "M11.5 9.2a2.8 2.8 0 1 1 0 5.6a2.8 2.8 0 1 1 0-5.6zM36.5 9.2a2.8 2.8 0 1 1 0 5.6a2.8 2.8 0 1 1 0-5.6z", tone: "shade" },
      { d: "M24 10a17 17 0 1 1 0 34a17 17 0 1 1 0-34z" },
    ],
    face: { x: 24, y: 28.5, s: 1.05 },
  },
  sprout: {
    parts: [{ d: "M24 15c11 0 18 7.5 18 16.5S35.5 44 24 44 6 40.5 6 31.5 13 15 24 15z" }],
    limb: {
      parts: [
        { d: "M23 16.5c-.3-3.4.2-6.4 1.6-9l1.8.9c-1.2 2.3-1.6 5-1.4 8.1z", tone: "shade" },
        { d: "M25.4 9.2C26.6 4.8 31 2.2 37.4 3.2 36.4 9.4 31.8 11.8 25.4 9.2z", tone: "shade" },
        { d: "M24.2 10.4C22.6 6.8 18.8 5.4 13.6 6.6c1.4 4.8 5.2 6.4 10.6 3.8z", tone: "shade" },
      ],
      pivot: [24, 16],
    },
    face: { x: 24, y: 30.5, s: 1.05 },
  },
  onigiri: {
    parts: [{ d: "M24 5c3 0 4.6 2 6.2 4.8l11.6 21c3.4 6.2.6 11.6-6.4 11.6H12.6c-7 0-9.8-5.4-6.4-11.6l11.6-21C19.4 7 21 5 24 5z" }],
    face: { x: 24, y: 30.5, s: 0.95 },
  },
  wisp: {
    parts: [{ d: "M8 20C8 11 14.6 4 24 4s16 7 16 16v18a5.333 5.333 0 0 1-10.667 0a5.333 5.333 0 0 1-10.666 0A5.333 5.333 0 0 1 8 38z" }],
    face: { x: 24, y: 21, s: 1 },
  },
  saucer: {
    parts: [
      { d: "M11 30c0-9.4 5.8-16 13-16s13 6.6 13 16z", tone: "tint" },
      { d: "M4 31a20 7.5 0 1 0 40 0a20 7.5 0 1 0-40 0z" },
      { d: "M9.9 32.4a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0-3.2 0zM22.4 34.4a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0-3.2 0zM34.9 32.4a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0-3.2 0z", tone: "shade" },
    ],
    face: { x: 24, y: 24, s: 0.78 },
  },
  acorn: {
    parts: [
      { d: "M10.5 20h27v4c0 10.5-6 19.5-13.5 19.5S10.5 34.5 10.5 24z" },
      { d: "M22.6 4.6a1.4 1.4 0 0 1 2.8 0v5h-2.8z", tone: "shade" },
      { d: "M7 18.6C7 11.6 14.6 8 24 8s17 3.6 17 10.6c0 1.7-1.3 3-3 3H10c-1.7 0-3-1.3-3-3z", tone: "shade" },
    ],
    face: { x: 24, y: 31, s: 0.95 },
  },
  mushroom: {
    parts: [
      { d: "M15 25h18v10c0 5-4 8.5-9 8.5S15 40 15 35z", tone: "tint" },
      { d: "M4 23C4 12.5 13 5 24 5s20 7.5 20 18c0 2.2-1.8 4-4 4H8c-2.2 0-4-1.8-4-4z" },
      { d: "M9.6 15.8a1.9 1.9 0 1 1 0 3.8a1.9 1.9 0 1 1 0-3.8zM38.4 15.8a1.9 1.9 0 1 1 0 3.8a1.9 1.9 0 1 1 0-3.8zM24 6.9a1.6 1.6 0 1 1 0 3.2a1.6 1.6 0 1 1 0-3.2z", tone: "tint" },
    ],
    face: { x: 24, y: 17.5, s: 1.02 },
  },
  tofu: {
    parts: [
      { d: "M8 17h22v24H8z", round: 4 },
      { d: "M8 17l9-9h22l-9 9z", tone: "tint", round: 4 },
      { d: "M30 17l9-9v24l-9 9z", tone: "shade", round: 4 },
    ],
    face: { x: 19, y: 29.5, s: 0.95 },
  },
  bunny: {
    parts: [{ d: "M24 16c9.4 0 16 6.6 16 14.5S33.4 44 24 44 8 38.4 8 30.5 14.6 16 24 16z" }],
    limb: {
      parts: [
        { d: "M16 19c-2.6-4.6-3.4-10.6-1.7-14.2 1.3-2.8 4.3-2.6 5.5.2 1.7 3.6 1.9 9.4.6 14z" },
        { d: "M32 19c2.6-4.6 3.4-10.6 1.7-14.2-1.3-2.8-4.3-2.6-5.5.2-1.7 3.6-1.9 9.4-.6 14z" },
        { d: "M16.9 15.6c-1.3-3-1.6-6.6-.7-8.8.5-1.1 1.6-1.1 2.1.1.9 2.2 1 5.6.4 8.7z", tone: "tint" },
        { d: "M31.1 15.6c1.3-3 1.6-6.6.7-8.8-.5-1.1-1.6-1.1-2.1.1-.9 2.2-1 5.6-.4 8.7z", tone: "tint" },
      ],
      pivot: [24, 19],
    },
    face: { x: 24, y: 30.5, s: 1 },
  },
} as const satisfies Readonly<Record<AvatarShapeId, ShapeDef>>;

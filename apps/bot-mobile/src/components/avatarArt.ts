/**
 * OpenBots' characters and their face, copied from packages/bot-ui/src/avatar/shapes.ts and face.ts
 * (SYNC.md: copy; regenerate with `node apps/bot-mobile/scripts/sync-avatar-art.mjs` after a change
 * there). Twelve bodies on a 48×48 grid in three tones, two ink eyes with a catchlight, a blush, and
 * an expression per state. The CSS `color-mix` tones become computed colors in lib/color.ts.
 */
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

export interface Glyph {
  readonly d: string;
  readonly stroke?: number;
  /** The catchlight, drawn in paper over the eye; none on a shut eye. */
  readonly spark?: string;
}

export interface Expression {
  readonly left: Glyph;
  /** Defaults to the left eye, mirrored. */
  readonly right?: Glyph;
  /** Centred under the eyes. */
  readonly mouth?: Glyph;
}

export const VIEW = 48;
/** The part of the grid an avatar's box shows: 3 units of margin cut on each side. */
export const FRAME = { at: 3, size: VIEW - 6 } as const;
export const FRAME_BOX = `${FRAME.at} ${FRAME.at} ${FRAME.size} ${FRAME.size}`;

export const SHAPES = {
  /** A chat bubble that stands on its tail. */
  bubble: {
    parts: [{ d: "M19 5h10a14 14 0 0 1 14 14v4a14 14 0 0 1-14 14H22l-8.4 6.2c-.9.7-2.1-.1-1.8-1.2l1.6-5.6A14 14 0 0 1 5 23v-4A14 14 0 0 1 19 5z" }],
    face: { x: 24, y: 22, s: 1 },
  },
  /** A squat robot head; the antenna bobs. */
  antenna: {
    parts: [
      { d: "M20 15h8a13 13 0 0 1 13 13v4a13 13 0 0 1-13 13h-8A13 13 0 0 1 7 32v-4a13 13 0 0 1 13-13z" },
      { d: "M4 27a2 2 0 0 1 2-2h1v10H6a2 2 0 0 1-2-2zM41 25h1a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-1z", tone: "shade" },
    ],
    limb: {
      parts: [{ d: "M22.8 8h2.4v8h-2.4z", tone: "shade" }, { d: "M24 3.6a3.8 3.8 0 1 1 0 7.6a3.8 3.8 0 1 1 0-7.6z" }],
      pivot: [24, 15.5],
    },
    face: { x: 24, y: 31, s: 1 },
  },
  /** A kitten; the ears flick. */
  kit: {
    parts: [{ d: "M18 12h12a11 11 0 0 1 11 11v10a11 11 0 0 1-11 11H18A11 11 0 0 1 7 33V23a11 11 0 0 1 11-11z" }],
    limb: {
      parts: [
        { d: "M9 22L10.4 7.6Q10.8 5 12.9 6.6L22 13.5zM39 22L37.6 7.6Q37.2 5 35.1 6.6L26 13.5z" },
        { d: "M11.6 18.6l1-8.2q.2-1.3 1.3-.5l5.6 4.4zM36.4 18.6l-1-8.2q-.2-1.3-1.3-.5l-5.6 4.4z", tone: "tint" },
      ],
      pivot: [24, 14],
    },
    face: { x: 24, y: 29, s: 1 },
  },
  /** A bear cub; round ears. */
  cub: {
    parts: [{ d: "M24 10a17 17 0 1 1 0 34a17 17 0 1 1 0-34z" }],
    limb: {
      parts: [
        { d: "M11 6.8a6.2 6.2 0 1 1 0 12.4a6.2 6.2 0 1 1 0-12.4zM37 6.8a6.2 6.2 0 1 1 0 12.4a6.2 6.2 0 1 1 0-12.4z" },
        { d: "M11 10a3 3 0 1 1 0 6a3 3 0 1 1 0-6zM37 10a3 3 0 1 1 0 6a3 3 0 1 1 0-6z", tone: "shade" },
      ],
      pivot: [24, 14],
    },
    face: { x: 24, y: 29, s: 1 },
  },
  /** A seed with a sprout that sways. */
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
    face: { x: 24, y: 31, s: 1 },
  },
  /** A rice ball with its nori strip. */
  onigiri: {
    parts: [
      { d: "M24 5c3 0 4.6 2 6.2 4.8l11.6 21c3.4 6.2.6 11.6-6.4 11.6H12.6c-7 0-9.8-5.4-6.4-11.6l11.6-21C19.4 7 21 5 24 5z" },
      { d: "M16 36.5h16a1 1 0 0 1 1 1v4.9H15v-4.9a1 1 0 0 1 1-1z", tone: "shade" },
    ],
    face: { x: 24, y: 25, s: 1 },
  },
  /** A little ghost with a wavy hem. */
  wisp: {
    parts: [{ d: "M8 20C8 11 14.6 4 24 4s16 7 16 16v18a5.333 5.333 0 0 1-10.667 0a5.333 5.333 0 0 1-10.666 0A5.333 5.333 0 0 1 8 38z" }],
    face: { x: 24, y: 22, s: 1 },
  },
  /** A dome that peeks over the rim of its saucer. */
  saucer: {
    parts: [
      { d: "M7 36c0-13.5 7.6-24 17-24s17 10.5 17 24z" },
      { d: "M3 36a21 4.5 0 1 0 42 0a21 4.5 0 1 0-42 0z", tone: "tint" },
      { d: "M9.5 37.6a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0zM22.5 39a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0zM35.5 37.6a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0z", tone: "shade" },
    ],
    face: { x: 24, y: 24, s: 0.95 },
  },
  /** An acorn; the cap wobbles. */
  acorn: {
    parts: [{ d: "M10.5 23c0-5 6-8.5 13.5-8.5S37.5 18 37.5 23v1c0 10.5-6 19.5-13.5 19.5S10.5 34.5 10.5 24z" }],
    limb: {
      parts: [
        { d: "M22.6 4.6a1.4 1.4 0 0 1 2.8 0v5h-2.8z", tone: "shade" },
        { d: "M7 18.6C7 11.6 14.6 8 24 8s17 3.6 17 10.6c0 1.7-1.3 3-3 3H10c-1.7 0-3-1.3-3-3z", tone: "shade" },
      ],
      pivot: [24, 20],
    },
    face: { x: 24, y: 31, s: 1 },
  },
  /** A spotted cap on a small stem; the face is on the cap. */
  mushroom: {
    parts: [
      { d: "M15 25h18v10c0 5-4 8.5-9 8.5S15 40 15 35z", tone: "tint" },
      { d: "M4 23C4 12.5 13 5 24 5s20 7.5 20 18c0 2.2-1.8 4-4 4H8c-2.2 0-4-1.8-4-4z" },
      { d: "M10.5 12.1a1.9 1.9 0 1 1 0 3.8a1.9 1.9 0 1 1 0-3.8zM37.5 12.1a1.9 1.9 0 1 1 0 3.8a1.9 1.9 0 1 1 0-3.8zM30 7.6a1.6 1.6 0 1 1 0 3.2a1.6 1.6 0 1 1 0-3.2z", tone: "tint" },
    ],
    face: { x: 24, y: 18, s: 1 },
  },
  /** A soft block with a lighter top. */
  tofu: {
    parts: [
      { d: "M16 9h16a9 9 0 0 1 9 9v16a9 9 0 0 1-9 9H16a9 9 0 0 1-9-9V18a9 9 0 0 1 9-9z" },
      { d: "M16 9h16a9 9 0 0 1 9 9v2H7v-2a9 9 0 0 1 9-9z", tone: "tint" },
    ],
    face: { x: 24, y: 30, s: 1 },
  },
  /** A bunny; the long ears follow a lean. */
  bunny: {
    parts: [{ d: "M24 16c10 0 18 6.6 18 14.5S34 44 24 44 6 38.4 6 30.5 14 16 24 16z" }],
    limb: {
      parts: [
        { d: "M16 19c-2.6-4.6-3.4-10.6-1.7-14.2 1.3-2.8 4.3-2.6 5.5.2 1.7 3.6 1.9 9.4.6 14z" },
        { d: "M32 19c2.6-4.6 3.4-10.6 1.7-14.2-1.3-2.8-4.3-2.6-5.5.2-1.7 3.6-1.9 9.4-.6 14z" },
        { d: "M16.9 15.6c-1.3-3-1.6-6.6-.7-8.8.5-1.1 1.6-1.1 2.1.1.9 2.2 1 5.6.4 8.7z", tone: "tint" },
        { d: "M31.1 15.6c1.3-3 1.6-6.6.7-8.8-.5-1.1-1.6-1.1-2.1.1-.9 2.2-1 5.6-.4 8.7z", tone: "tint" },
      ],
      pivot: [24, 19],
    },
    face: { x: 24, y: 31, s: 1 },
  },
} as const;

export type ShapeName = keyof typeof SHAPES;

const SPARK = "M-2.3-1.6a1.1 1.1 0 1 1 2.2 0a1.1 1.1 0 1 1-2.2 0z";
const LOW_SPARK = "M-2.3.2a1 1 0 1 1 2 0a1 1 0 1 1-2 0z";

const GLYPHS = {
  /** Open, a touch taller than wide. */
  dot: { d: "M0-4a3.5 4 0 1 1 0 8a3.5 4 0 1 1 0-8z", spark: SPARK },
  /** Open wider: something needs you. */
  wide: { d: "M0-4.6a3.8 4.4 0 1 1 0 8.8a3.8 4.4 0 1 1 0-8.8z", spark: "M-2.6-2a1.3 1.3 0 1 1 2.6 0a1.3 1.3 0 1 1-2.6 0z" },
  /** Shut with joy: an arch. */
  arc: { d: "M-3.4 1.4Q0-3.4 3.4 1.4", stroke: 2 },
  /** Half shut from the top: at work. */
  lidded: { d: "M-3.5-1.6h7v1.8a3.5 3.6 0 0 1-7 0z", spark: LOW_SPARK },
  /** Shut and resting: a soft dip. */
  shut: { d: "M-3.4-.6Q0 2.6 3.4-.6", stroke: 1.8 },
  /** Round and big. */
  ring: { d: "M0-4.4a4.2 4.4 0 1 1 0 8.8a4.2 4.4 0 1 1 0-8.8z", spark: "M-2.8-2a1.5 1.5 0 1 1 3 0a1.5 1.5 0 1 1-3 0z" },
  /** The outer corner drops. */
  droop: { d: "M-3.5-.4L3.5-2.6V.6a3.5 3.4 0 0 1-7 0z", spark: LOW_SPARK },
  smile: { d: "M-2.2 5.2q2.2 2 4.4 0", stroke: 1.4 },
  oh: { d: "M-1.2 5.8a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0-2.4 0z" },
} as const;

export const EXPRESSIONS = {
  neutral: { left: GLYPHS.dot },
  happy: { left: GLYPHS.arc, mouth: GLYPHS.smile },
  focused: { left: GLYPHS.lidded },
  attentive: { left: GLYPHS.wide },
  sleepy: { left: GLYPHS.shut },
  surprised: { left: GLYPHS.ring, mouth: GLYPHS.oh },
  wink: { left: GLYPHS.dot, right: GLYPHS.arc, mouth: GLYPHS.smile },
  sad: { left: GLYPHS.droop },
} as const;

export type ExpressionName = keyof typeof EXPRESSIONS;

/** Eye centres and the blush, in face units. */
export const FACE = { eyeX: 6.5, eyeY: 0, cheeks: "M-13 3.6a2.4 1.5 0 1 1 4.8 0a2.4 1.5 0 1 1-4.8 0zM8.2 3.6a2.4 1.5 0 1 1 4.8 0a2.4 1.5 0 1 1-4.8 0z" } as const;

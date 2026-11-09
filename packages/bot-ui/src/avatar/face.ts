/**
 * The face every character wears: two big ink eyes set low and wide, each with a catchlight at
 * its top left (the light never moves, so the right eye's catchlight is not mirrored), a soft
 * blush under them, and for some expressions a tiny mouth. Glyphs are drawn around their own
 * centre in face units; `ShapeDef.face` places the face on the body. A glyph with `stroke` is a
 * line of that width, else a filled shape. The right eye mirrors the left unless the expression
 * says so. An eye is 7 units wide, which is 4px at 24px and 6px at 36px (the row sizes), so the
 * eyes land on whole pixels where they are seen most.
 */
export interface Glyph {
  readonly d: string;
  readonly stroke?: number;
  /** The catchlight, drawn in `FACE.paper` over the eye; none on a shut eye. */
  readonly spark?: string;
}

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
} as const satisfies Readonly<Record<string, Glyph>>;

export interface Expression {
  readonly left: Glyph;
  /** Defaults to the left eye, mirrored. */
  readonly right?: Glyph;
  /** Centred under the eyes. */
  readonly mouth?: Glyph;
}

export const EXPRESSIONS = {
  neutral: { left: GLYPHS.dot },
  happy: { left: GLYPHS.arc, mouth: GLYPHS.smile },
  focused: { left: GLYPHS.lidded },
  attentive: { left: GLYPHS.wide },
  sleepy: { left: GLYPHS.shut },
  surprised: { left: GLYPHS.ring, mouth: GLYPHS.oh },
  wink: { left: GLYPHS.dot, right: GLYPHS.arc, mouth: GLYPHS.smile },
  sad: { left: GLYPHS.droop },
} as const satisfies Readonly<Record<string, Expression>>;

export type ExpressionName = keyof typeof EXPRESSIONS;

/** Eye centres, the blush, and the two face colours (mixed from the body's), in face units. */
export const FACE = {
  eyeX: 6.5,
  eyeY: 0,
  cheeks: "M-13 3.6a2.4 1.5 0 1 1 4.8 0a2.4 1.5 0 1 1-4.8 0zM8.2 3.6a2.4 1.5 0 1 1 4.8 0a2.4 1.5 0 1 1-4.8 0z",
  ink: "color-mix(in oklab, currentColor 20%, #14151b)",
  paper: "color-mix(in oklab, currentColor 8%, #fff)",
} as const;

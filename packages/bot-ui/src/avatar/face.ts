/**
 * The face every character wears: a dark visor (a little screen) with two lit eyes and, for some
 * expressions, a mouth. Glyphs are drawn around their own centre in face units; a face is 23 units
 * wide at scale 1 and `ShapeDef.face` places it on the body. A glyph with `stroke` is a line of
 * that width, else a filled shape. The right eye mirrors the left unless the expression says so.
 */
export interface Glyph {
  readonly d: string;
  readonly stroke?: number;
}

const GLYPHS = {
  dot: { d: "M-.3-2.5h.6A1.7 1.7 0 0 1 2-.8v1.6A1.7 1.7 0 0 1 .3 2.5h-.6A1.7 1.7 0 0 1-2 .8v-1.6A1.7 1.7 0 0 1-.3-2.5z" },
  wide: { d: "M-.3-3.2h.6a2 2 0 0 1 2 2v2.4a2 2 0 0 1-2 2h-.6a2 2 0 0 1-2-2v-2.4a2 2 0 0 1 2-2z" },
  arc: { d: "M-2.3 1.2L0-1.2l2.3 2.4", stroke: 1.8 },
  lidded: { d: "M-2-.5h4v1.3A1.7 1.7 0 0 1 .3 2.5h-.6A1.7 1.7 0 0 1-2 .8z" },
  shut: { d: "M-2.3-.2q2.3 2.2 4.6 0", stroke: 1.6 },
  ring: { d: "M-2.1 0a2.1 2.1 0 1 0 4.2 0a2.1 2.1 0 1 0-4.2 0z", stroke: 1.4 },
  droop: { d: "M-2-.2L2-1.8v2.6A1.7 1.7 0 0 1 .3 2.5h-.6A1.7 1.7 0 0 1-2 .8z" },
  smile: { d: "M-2.1 3.5q2.1 1.9 4.2 0", stroke: 1.3 },
  oh: { d: "M-1 4.2a1 1 0 1 0 2 0a1 1 0 1 0-2 0z" },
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

/** Eye centres and the visor, in face units. */
export const FACE = {
  eyeX: 5,
  eyeY: -0.6,
  visor: "M-5-6.5h10a6.5 6.5 0 0 1 0 13h-10a6.5 6.5 0 0 1 0-13z",
} as const;

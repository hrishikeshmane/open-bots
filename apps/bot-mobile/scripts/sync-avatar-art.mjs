#!/usr/bin/env node
// Copies OpenBots' avatar art (packages/bot-ui/src/avatar/shapes.ts and face.ts: the twelve bodies,
// the eye glyphs, the expressions, the face metrics) into apps/bot-mobile/src/components/avatarArt.ts
// as plain data, so the phone draws exactly what bot-web draws. Run it after changing either file:
//
//   node apps/bot-mobile/scripts/sync-avatar-art.mjs
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const art = path.join(repo, "packages/bot-ui/src/avatar");
const shapes = fs.readFileSync(path.join(art, "shapes.ts"), "utf8");
const face = fs.readFileSync(path.join(art, "face.ts"), "utf8");

/** The object literal starting at `start`, up to and including its `as const`, with any `satisfies` dropped. */
function block(source, start) {
  const from = source.indexOf(start);
  if (from < 0) throw new Error(`${start} not found`);
  const to = source.indexOf("} as const", from);
  return `${source.slice(from, to)}} as const;\n`;
}
const match = (pattern) => {
  const found = face.match(pattern);
  if (found === null) throw new Error(`${pattern} not found in face.ts`);
  return found;
};

const out = `/**
 * OpenBots' characters and their face, copied from packages/bot-ui/src/avatar/shapes.ts and face.ts
 * (SYNC.md: copy; regenerate with \`node apps/bot-mobile/scripts/sync-avatar-art.mjs\` after a change
 * there). Twelve bodies on a 48×48 grid in three tones, two ink eyes with a catchlight, a blush, and
 * an expression per state. The CSS \`color-mix\` tones become computed colors in lib/color.ts.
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
export const FRAME_BOX = \`\${FRAME.at} \${FRAME.at} \${FRAME.size} \${FRAME.size}\`;

${block(shapes, "export const SHAPES = {")}
export type ShapeName = keyof typeof SHAPES;

${match(/const SPARK = "[^"]+";/)[0]}
${match(/const LOW_SPARK = "[^"]+";/)[0]}

${block(face, "const GLYPHS = {")}
${block(face, "export const EXPRESSIONS = {")}
export type ExpressionName = keyof typeof EXPRESSIONS;

/** Eye centres and the blush, in face units. */
export const FACE = { eyeX: ${match(/eyeX: ([\d.]+)/)[1]}, eyeY: ${match(/eyeY: ([\d.]+)/)[1]}, cheeks: "${match(/cheeks: "([^"]+)"/)[1]}" } as const;
`;
const target = path.join(repo, "apps/bot-mobile/src/components/avatarArt.ts");
fs.writeFileSync(target, out);
process.stdout.write(`${path.relative(repo, target)}: ${out.split("\n").length} lines\n`);

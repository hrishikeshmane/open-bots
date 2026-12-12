/**
 * The files ./generate.mjs writes into ./generated, by name, as the text that belongs on disk: the
 * pixel characters' cells and form (from ./art.ts), one Lottie animation per character and the
 * index that loads them on first use.
 */
import { pixelFile } from "./art.ts";
import { CHARACTER } from "./characters.ts";
import { buildLottie } from "./lottie.ts";

export function generatedFiles(): ReadonlyMap<string, string> {
  const ids = Object.keys(CHARACTER) as ReadonlyArray<keyof typeof CHARACTER>;
  const index = `// Written by ../generate.mjs: every character's animation, loaded on first use. Do not edit.
import type { AvatarShapeId } from "@open-bots/bot-kit/domain";

export const ANIMATIONS: Readonly<Record<AvatarShapeId, () => Promise<{ readonly default: unknown }>>> = {
${ids.map((id) => `  ${id}: () => import("./${id}.json"),`).join("\n")}
};
`;
  return new Map<string, string>([["pixel.ts", pixelFile()], ...ids.map((id): [string, string] => [`${id}.json`, `${JSON.stringify(buildLottie(id))}\n`]), ["index.ts", index]]);
}

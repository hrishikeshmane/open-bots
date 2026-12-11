#!/usr/bin/env node
// Copies OpenBots' avatar art into apps/bot-mobile/src/components/avatarArt.ts as plain data: every
// character of both families in the rest pose and in each state's pose, as packages/bot-ui's
// still.ts lays them out (from characters.ts and motion.ts), so the phone draws exactly what
// bot-web draws when it is still. Run it after changing the characters or a state's pose:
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

const stills = Object.fromEntries(Object.keys(CHARACTER).map((shape) => [shape, Object.fromEntries([["rest", stillFor(shape, null)], ...AVATAR_STATES.map((state) => [state, stillFor(shape, state)])])]));

const out = `/**
 * OpenBots' characters, copied from packages/bot-ui/src/avatar (SYNC.md: copy; regenerate with
 * \`node apps/bot-mobile/scripts/sync-avatar-art.mjs\` after a change there). Every character of
 * both families at rest and in each state's pose: a body path in the Bot's colour and two white eyes.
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
  /** Pixel art: drawn without smoothing. */
  readonly crisp: boolean;
  readonly body: { readonly d: string; readonly round: number | null; readonly transform: string | null };
  readonly eyes: { readonly transform: string | null; readonly rects: ReadonlyArray<Rect>; readonly happy: { readonly d: string; readonly stroke: number | null } | null };
}

export type Pose = "rest" | ${AVATAR_STATES.map((state) => JSON.stringify(state)).join(" | ")};

export const STILLS: Readonly<Record<string, Readonly<Record<Pose, Still>>>> = ${JSON.stringify(stills, null, 2)};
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

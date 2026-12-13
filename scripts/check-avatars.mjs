#!/usr/bin/env node
// The avatar's generated files are current: the Lottie animations in packages/bot-ui/src/avatar/generated
// (written by generate.mjs from characters.ts and motion.ts) and the phone's copy, compiled from them
// (apps/bot-mobile/src/avatar/tracks.ts, the copied sequencer beside it and components/avatarArt.ts,
// written by its sync-avatar-art.mjs). Nobody edits either by hand; after changing a character or a
// pose, rerun the two scripts this names.
import { spawnSync } from "node:child_process";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let failed = false;
for (const script of ["packages/bot-ui/src/avatar/generate.mjs", "apps/bot-mobile/scripts/sync-avatar-art.mjs"]) {
  const result = spawnSync(process.execPath, [path.join(repo, script), "--check"], { stdio: "inherit" });
  if (result.status !== 0) failed = true;
}
process.exit(failed ? 1 : 0);

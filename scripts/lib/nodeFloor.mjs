// The Node floor of a checkout's own scripts, checked before anything else of theirs loads: imported
// FIRST by scripts/setup.mjs, so an older Node says what to install instead of crashing with a stack
// in a module it can't run (Node 18 failed inside overlay.mjs). Kept to syntax and APIs an old Node
// has. The floor is the launcher's (apps/openbots/src/setup.mjs MIN_NODE); the words name the
// version `.nvmrc` pins.
import * as fs from "node:fs";

export const FLOOR = "24.13.1";

const parts = (version) => String(version).replace(/^v/, "").split(".").map((part) => Number.parseInt(part, 10) || 0);

/** True when `version` (like "18.20.2") is older than `floor`. */
export function olderThan(version, floor = FLOOR) {
  const a = parts(version);
  const b = parts(floor);
  for (let i = 0; i < 3; i += 1) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) < (b[i] || 0);
  return false;
}

/** The sentence for a Node below the floor, or null. `pinned`: the version `.nvmrc` names. */
export function nodeFloorProblem(version, pinned) {
  if (!olderThan(version, FLOOR)) return null;
  const want = pinned ? `Node ${pinned} (the version in .nvmrc)` : `Node ${FLOOR} or newer`;
  return `This checkout needs ${want}, and this is Node ${String(version).replace(/^v/, "")}. Install it (nvm, fnm or mise read .nvmrc), then run the same command again.`;
}

function pinnedVersion() {
  try {
    return fs.readFileSync(new URL("../../.nvmrc", import.meta.url), "utf8").trim().replace(/^v/, "") || null;
  } catch {
    return null;
  }
}

const problem = nodeFloorProblem(process.versions.node, pinnedVersion());
if (problem !== null) {
  process.stderr.write(`[openbots] error: ${problem}\n`);
  process.exit(1);
}

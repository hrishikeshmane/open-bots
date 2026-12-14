// Where the launcher makes temp files for writes into Bot folders (a leaf: bots.mjs and
// roomSeats.mjs both need it, and roomSeats is reached from bots.mjs).
import * as path from "node:path";

/** The fallback temp dir under the projects dir (a dot name: never a Bot folder); null without one. */
export const projectsTempDir = (paths) => (typeof paths.projectsDir === "string" ? path.join(path.resolve(paths.projectsDir), ".openbots-tmp") : null);

/**
 * Where the launcher makes the temp file of a write into a Bot folder (fsguard writeManaged
 * `tempDirs`), never the folder itself: the Bot's agent works there and could change or hold
 * open a temp file before the rename. `<control>/tmp` (read- and write-denied to every Bot as
 * part of the control dir), or, when the projects dir is on another filesystem (a rename can't
 * cross one), `<projects>/.openbots-tmp` (outside every Bot's folder, and denied to Bots by name
 * in the bots settings and codex-bots' config).
 */
export function botFolderTempDirs(paths) {
  return [path.join(paths.controlDir, "tmp"), projectsTempDir(paths)].filter((dir) => dir !== null);
}

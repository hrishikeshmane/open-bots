// Scratch dirs for a test file, removed when its process exits (node --test runs each file in a
// process of its own), so a run leaves no /tmp/openbots-* behind (QA v0.6). A test that removes
// its own dir earlier is fine: the removal is forced.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const made = new Set();

/** chmod 0700 on `dir` and everything under it, by lstat: a symlink is skipped, never followed. */
export function openUp(dir) {
  const stat = fs.lstatSync(dir);
  if (stat.isSymbolicLink()) return;
  fs.chmodSync(dir, 0o700);
  if (!stat.isDirectory()) return;
  for (const name of fs.readdirSync(dir)) {
    try {
      openUp(path.join(dir, name));
    } catch {
      // gone, or not ours to open
    }
  }
}

function remove(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // A test left something read-only: open up its own dirs and files (never through a link: a
    // test's link may point anywhere, `/` included) and try once more.
    try {
      openUp(dir);
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // left for the system's temp cleaner
    }
  }
}

process.on("exit", () => {
  for (const dir of made) remove(dir);
});

/** fs.mkdtempSync under the system temp dir (or at an absolute prefix), removed at exit. */
export function scratchDir(prefix) {
  const dir = fs.mkdtempSync(path.isAbsolute(prefix) ? prefix : path.join(os.tmpdir(), prefix));
  made.add(dir);
  return dir;
}

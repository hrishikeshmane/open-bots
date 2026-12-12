/** Scratch folders for the tests, each removed when the test file's process exits (none left in the temp folder). */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const made: string[] = [];
let hooked = false;

/** A new empty folder `<tmpdir>/<prefix>XXXXXX`, removed (with all in it) at exit. */
export function scratchDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  made.push(dir);
  if (!hooked) {
    hooked = true;
    process.once("exit", () => {
      for (const each of made) rmSync(each, { recursive: true, force: true });
    });
  }
  return dir;
}

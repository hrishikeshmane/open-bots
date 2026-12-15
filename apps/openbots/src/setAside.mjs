/**
 * The cut files a start set aside (pidFile.mjs `setAsideCut`: `<file>.cut-<time>` beside it) that
 * are still there. A set-aside notice on a start's stderr reaches only the log under the always-on
 * service, so `openbots status` and Settings › Diagnostics list these until the person deletes
 * them: the file itself is the record, nothing else is kept.
 */
import * as fs from "node:fs";
import * as path from "node:path";

const STAMP = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z(?:-\d+)?$/;

/** `[{ file, of, at }]` for each `<of>.cut-<time>` beside one of `files`, oldest first; `at` is the ISO time it was set aside, or null. */
export function setAsideFiles(files) {
  const found = [];
  for (const of of files) {
    const dir = path.dirname(of);
    const prefix = `${path.basename(of)}.cut-`;
    let names;
    try {
      names = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names) {
      if (!name.startsWith(prefix)) continue;
      const file = path.join(dir, name);
      if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) continue;
      const stamp = STAMP.exec(name.slice(prefix.length));
      found.push({ file, of, at: stamp ? `${stamp[1]}T${stamp[2]}:${stamp[3]}:${stamp[4]}.${stamp[5]}Z` : null });
    }
  }
  return found.sort((a, b) => (a.at ?? "").localeCompare(b.at ?? "") || a.file.localeCompare(b.file));
}

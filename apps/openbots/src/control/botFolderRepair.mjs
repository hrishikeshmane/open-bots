// A Bot folder's settings that can't be used as they are, moved out of the way so the ensure can write
// them again (botFolderSettings.mjs). They alone keep a Bot out of the other Bots' shell homes, temp
// files and chats by name, so a file nobody can read is the same as none. Nothing is lost by it: what
// was there stays beside it as `<name>.<why>`, never over an older one, and never through a link: the
// link itself is moved.
import * as fs from "node:fs";
import * as path from "node:path";

/** The most copies kept beside one file; past it what can't be used is replaced without one. */
export const MAX_ASIDE = 20;
/** How long after it was moved a copy is still said. */
export const ASIDE_SAID_MS = 24 * 60 * 60_000;
/** Each way it can't be used, as the copy's name says it, and in words. */
export const ASIDE_WHY = Object.freeze({
  link: "a link to somewhere else",
  "not-a-file": "not a file",
  "not-a-folder": "not a folder",
  broken: "not valid JSON",
  unreadable: "not readable",
  "too-large": "larger than 2 MiB, which Claude ignores whole",
});

const lstatOrNull = (file) => fs.lstatSync(file, { throwIfNoEntry: false }) ?? null;

/** Whether the two are the same link, or files with the same bytes: a second copy of it would keep nothing new. */
function sameThing(a, b) {
  const [one, two] = [lstatOrNull(a), lstatOrNull(b)];
  if (one === null || two === null) return false;
  if (one.isSymbolicLink() || two.isSymbolicLink()) return one.isSymbolicLink() && two.isSymbolicLink() && fs.readlinkSync(a) === fs.readlinkSync(b);
  if (!one.isFile() || !two.isFile() || one.size !== two.size) return false;
  try {
    return fs.readFileSync(a).equals(fs.readFileSync(b));
  } catch {
    return false; // not readable: kept
  }
}

/**
 * Moves `file` to `<file>.<why>`, or `<file>.<why>-2` and on when that name is taken. One that says the
 * same as an older copy, or comes when MAX_ASIDE are there, is removed instead (a program that breaks the
 * file every minute would fill the folder); never a folder. Returns the copy's path. Throws when it can't.
 */
export function setAside(file, why) {
  for (let n = 1; n <= MAX_ASIDE; n += 1) {
    const aside = n === 1 ? `${file}.${why}` : `${file}.${why}-${n}`;
    if (sameThing(file, aside)) {
      const at = new Date();
      fs.lutimesSync(aside, at, at); // its change time says when this last happened (setAsideIn)
      fs.unlinkSync(file);
      return aside;
    }
    if (lstatOrNull(aside) !== null) continue;
    fs.renameSync(file, aside);
    return aside;
  }
  if (lstatOrNull(file)?.isDirectory()) throw new Error(`${MAX_ASIDE} copies are there already`);
  fs.unlinkSync(file);
  return `${file}.${why}-${MAX_ASIDE}`;
}

const NAMES = [".claude", path.join(".claude", "settings.json")];
/** What was set aside in `folder` in the last day, each `{ file, aside, why }`: the copy itself is the record (its change time is when it was moved). */
export function setAsideIn(folder, { now = Date.now() } = {}) {
  const found = [];
  for (const name of NAMES) {
    const file = path.join(folder, name);
    const prefix = `${path.basename(file)}.`;
    if (lstatOrNull(path.dirname(file))?.isDirectory() !== true) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(path.dirname(file));
    } catch {
      continue;
    }
    for (const entry of entries.sort()) {
      const why = entry.startsWith(prefix) ? /^([a-z-]+?)(?:-\d+)?$/.exec(entry.slice(prefix.length))?.[1] : undefined;
      if (why === undefined || !Object.hasOwn(ASIDE_WHY, why)) continue;
      const aside = path.join(path.dirname(file), entry);
      const stat = lstatOrNull(aside);
      if (stat !== null && now - stat.ctimeMs < ASIDE_SAID_MS) found.push({ file, aside, why });
    }
  }
  return found;
}

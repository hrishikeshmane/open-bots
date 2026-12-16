// Apple's command line tools on a Mac. `/usr/bin/git` and `/usr/bin/python3` there are stand-ins
// that run the real tools from the active developer dir (Xcode's or the command line tools'); with
// neither installed they print a note, offer to install them in a dialog, and fail. A Bot's
// commands that use git or python3 then fail that way, so `openbots status` and `setup` say what
// is missing and how to get it. Nothing here runs git or python3.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { writeWhole } from "./pidFile.mjs";

/** The one command that installs them. */
export const MAC_DEV_TOOLS_INSTALL = "xcode-select --install";

/** What `status` and `setup` say when they are missing. */
export const MAC_DEV_TOOLS_MISSING = `Apple's command line tools aren't installed, so a Bot's git and python3 can't run: run \`${MAC_DEV_TOOLS_INSTALL}\` once (no restart needed)`;

/**
 * `{ state }`: `ok` (the active developer dir has git), `missing` (none, or it lacks git: removed
 * by an update), `unknown` (`xcode-select` couldn't be asked: not a Mac), `n/a` (not a Mac).
 * `run` and `exists` stand in for spawnSync and fs.existsSync in tests.
 */
export function macDeveloperTools({ platform = process.platform, run = spawnSync, exists = fs.existsSync } = {}) {
  if (platform !== "darwin") return { state: "n/a", dir: null };
  const result = run("xcode-select", ["-p"], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "pipe"] });
  if (result.error) return { state: "unknown", dir: null, problem: result.error.message };
  const dir = result.status === 0 && typeof result.stdout === "string" ? result.stdout.trim() : "";
  if (dir === "") return { state: "missing", dir: null };
  return { state: exists(path.join(dir, "usr", "bin", "git")) ? "ok" : "missing", dir };
}

/**
 * Apple's git and python3 stand-ins keep a lookup cache, `xcrun_db`, in the per-user temp dir
 * (`/var/folders/…/T/`, from DARWIN_USER_TEMP_DIR, never $TMPDIR). A Bot's sandbox can't write
 * there, so every call printed "couldn't create cache file … Operation not permitted" twice before
 * its output (measured on macOS 15). The `xcrun_db` variable (Apple's libxcrun reads it, an absolute path; not in `man xcrun`) names
 * the file instead: the launcher fills one for the Bots, outside anything a Bot may write, so the
 * stand-ins read their answer and write nothing. Never a cache a Bot can write: every Bot's git
 * would run what one of them put there.
 */
export const XCRUN_CACHE_ENV = "xcrun_db";

/** The Bots' cache file, under their temp root (`botTmp`, real path) and beside their own temp dirs. */
export const xcrunCacheFile = (botTmp) => path.join(botTmp, "xcrun", "db");

/**
 * What the launcher looks up for the Bots: the stand-ins a Bot's commands run most (each lookup is a
 * tool of its own, about 2 s the first time on a runner, measured; a hit is a few ms).
 */
const XCRUN_FILL = Object.freeze([
  ["/usr/bin/git", ["--version"]],
  ["/usr/bin/python3", ["-c", ""]],
  ["/usr/bin/make", ["--version"]],
  ["/usr/bin/clang", ["--version"]],
]);
/** Beside the cache: the developer dir and the home it was filled for. */
const XCRUN_FILLED_FOR = "filled-for";

/**
 * The Bots' cache, filled (a Mac with the tools only: without them the stand-ins offer to install
 * them) when it is missing or was filled for another developer dir or home, then made read-only:
 * `{ filled, kept, problem }`. `home` is the `$HOME` a Bot's shell has (the dedicated home, or the
 * person's): the stand-ins key the whole cache on it and look up afresh under any other (measured:
 * its first line names the developer dir and the home; another `$HOME` or an `SDKROOT` misses).
 * A failure leaves no cache, and the stand-ins say what they said before.
 */
export function fillXcrunCache(botTmp, { home, platform = process.platform, run = spawnSync, devTools = macDeveloperTools } = {}) {
  if (platform !== "darwin") return { filled: false, kept: false, problem: null };
  const tools = devTools({ platform });
  if (tools.state !== "ok") return { filled: false, kept: false, problem: "no developer tools" };
  const file = xcrunCacheFile(botTmp);
  const dir = path.dirname(file);
  const record = `${JSON.stringify({ developerDir: tools.dir, home })}\n`;
  try {
    if (fs.existsSync(file) && fs.readFileSync(path.join(dir, XCRUN_FILLED_FOR), "utf8") === record) return { filled: true, kept: true, problem: null };
  } catch {
    // No record of what it was filled for: fill it again.
  }
  try {
    if (fs.existsSync(dir)) fs.chmodSync(dir, 0o700);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { mode: 0o700 });
    // Only what the key reads: the Bot's home, the system PATH, no SDKROOT or DEVELOPER_DIR of the launcher's.
    const env = { HOME: home, PATH: "/usr/bin:/bin:/usr/sbin:/sbin", [XCRUN_CACHE_ENV]: file };
    for (const [command, args] of XCRUN_FILL) {
      const result = run(command, args, { env, cwd: dir, stdio: "ignore", timeout: 30_000 });
      if (result.error || result.status !== 0) throw new Error(`${command} ${args.join(" ")}: ${result.error?.message ?? `exit ${result.status}`}`);
    }
    if (!fs.existsSync(file)) throw new Error("no cache was written");
    writeWhole(path.join(dir, XCRUN_FILLED_FOR), record, { mode: 0o400 });
    fs.chmodSync(file, 0o400);
    fs.chmodSync(dir, 0o500);
    return { filled: true, kept: false, problem: null };
  } catch (error) {
    if (fs.existsSync(dir)) fs.chmodSync(dir, 0o700);
    fs.rmSync(dir, { recursive: true, force: true });
    return { filled: false, kept: false, problem: error.message };
  }
}

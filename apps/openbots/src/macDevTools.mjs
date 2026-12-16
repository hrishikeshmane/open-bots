// Apple's command line tools on a Mac. `/usr/bin/git` and `/usr/bin/python3` there are stand-ins
// that run the real tools from the active developer dir (Xcode's or the command line tools'); with
// neither installed, git prints a note, offers to install them in a dialog, and fails (measured on a
// macOS 15 runner with every developer dir moved away), and python3 runs the next `python3` on PATH
// if there is one (that runner's own /usr/local/bin/python3), else fails the same way. A Bot's
// commands that use git or python3 then fail that way, so `openbots status` and `setup` say what
// is missing and how to get it. Nothing here runs git or python3.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

/** The one command that installs them. */
export const MAC_DEV_TOOLS_INSTALL = "xcode-select --install";

/** What `status` and `setup` say when they are missing. */
export const MAC_DEV_TOOLS_MISSING = `Apple's command line tools aren't installed, so a Bot's git can't run (nor python3, unless you installed one of your own): run \`${MAC_DEV_TOOLS_INSTALL}\` once (no restart needed)`;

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

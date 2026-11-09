/**
 * Finds step scripts: the bundled `packages/fake-agent/scripts/*.json` plus any
 * directories in `OPEN_BOTS_FAKE_SCRIPT_DIR` (path-delimiter separated; they
 * win over bundled scripts of the same name). Files are read on every prompt,
 * so edits apply to the next message without restarting anything.
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { fileURLToPath } from "node:url";

import { parseScriptText, ScriptError } from "./parse.ts";
import type { Script } from "./types.ts";

/** Real path (the overlay mounts `src` through a symlink inside vendor/). */
export const BUNDLED_SCRIPT_DIR = NodePath.join(
  NodePath.dirname(NodeFS.realpathSync(fileURLToPath(import.meta.url))),
  "..",
  "..",
  "scripts",
);

const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

export function scriptDirs(env: NodeJS.ProcessEnv = process.env): ReadonlyArray<string> {
  const extra = (env.OPEN_BOTS_FAKE_SCRIPT_DIR ?? "")
    .split(NodePath.delimiter)
    .map((dir) => dir.trim())
    .filter((dir) => dir.length > 0);
  return [...extra, BUNDLED_SCRIPT_DIR];
}

function scriptFile(name: string, dirs: ReadonlyArray<string>): string | undefined {
  return dirs.map((dir) => NodePath.join(dir, `${name}.json`)).find((file) => NodeFS.existsSync(file));
}

/** Loads and validates one script; throws `ScriptError` with a readable message. */
export function loadScript(name: string, dirs: ReadonlyArray<string> = scriptDirs()): Script {
  if (!NAME.test(name)) throw new ScriptError({ message: `"${name}" is not a script name` });
  const file = scriptFile(name, dirs);
  if (file === undefined) throw new ScriptError({ message: `no script named "${name}"` });
  return parseScriptText(NodeFS.readFileSync(file, "utf8"), name);
}

export interface ScriptListing {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly error?: string;
}

/** Every script name in the directories, first directory winning, sorted by name. */
export function listScripts(dirs: ReadonlyArray<string> = scriptDirs()): ReadonlyArray<ScriptListing> {
  const names = new Set<string>();
  for (const dir of dirs) {
    let entries: Array<string> = [];
    try {
      entries = NodeFS.readdirSync(dir);
    } catch {
      continue;
    }
    for (const entry of entries) {
      const name = entry.replace(/\.json$/, "");
      if (entry.endsWith(".json") && NAME.test(name)) names.add(name);
    }
  }
  return [...names].sort().map((name) => {
    try {
      const script = loadScript(name, dirs);
      return { name, title: script.title, description: script.description };
    } catch (error) {
      return { name, title: name, description: "", error: error instanceof Error ? error.message : String(error) };
    }
  });
}

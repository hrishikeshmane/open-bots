// The native binaries a host names (`$OPEN_BOTS_CODEX_NATIVE`, `$OPEN_BOTS_CLAUDE_NATIVE`, usually
// in <root>/config/host.env) are hints, never the only truth: a version manager keeps each version
// in a dir of its own and deletes the old one on every update, so a pinned path goes stale. The
// launcher and the offline verify scripts look the binary up again the same way (paths.mjs
// resolveNativeBinary) and say what they found; OpenBots never writes host.env (the owner does).
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { codexNativeNote, codexNativeResolution } from "./control/codexVerify.mjs";
import { findOnPath } from "./control/sandbox.mjs";
import { nativeResolveNote, resolveNativeBinary, wrappedNativeBinary } from "./paths.mjs";

/** Claude's own installer keeps each version as a binary named by it: `<versions>/<version>`. */
export const claudeInstallerDir = (home = os.homedir()) => path.join(home, ".local", "share", "claude", "versions");

/** A file named as Claude's own native binary: `claude`, or the installer's `<version>`. */
export const isClaudeOwnName = (name) => name === "claude" || /^\d+(?:\.\d+)+$/.test(name);

/** The installer's version binaries, newest first (numerically). */
export function claudeInstallerBinaries(home = os.homedir()) {
  const dir = claudeInstallerDir(home);
  try {
    return fs
      .readdirSync(dir)
      .filter((name) => /^\d+(?:\.\d+)+$/.test(name))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      .map((name) => path.join(dir, name));
  } catch {
    return [];
  }
}

/**
 * `$OPEN_BOTS_CLAUDE_NATIVE` resolved, or null while unset: the named binary while it runs, else
 * the newest sibling version, else what a wrapper `claude` on PATH is seen to run, else Claude's
 * installer's newest (resolveNativeBinary: never a script or a file not named as Claude's own).
 */
export function claudeNativeResolution(env = process.env, { home = os.homedir(), pathValue = env.PATH ?? "" } = {}) {
  const hint = typeof env.OPEN_BOTS_CLAUDE_NATIVE === "string" ? env.OPEN_BOTS_CLAUDE_NATIVE.trim() : "";
  if (hint === "") return null;
  const onPath = findOnPath("claude", pathValue);
  return resolveNativeBinary(hint, { ownName: isClaudeOwnName, fallbacks: [() => (onPath === null ? null : wrappedNativeBinary(onPath, "claude", { home })), ...claudeInstallerBinaries(home)] });
}

export const claudeNativeNote = (resolution) => nativeResolveNote("Claude", "OPEN_BOTS_CLAUDE_NATIVE", resolution);

/**
 * What `openbots status` says about the two settings: one `{ setting, text, found }` per stale one
 * ("Codex: using 0.166.0 (the configured 0.165.0 is gone)"; `found` false: nothing usable, and
 * the text names the setting). Empty while both are unset or run.
 */
export function nativeSettingNotes(env = process.env, { home = os.homedir(), serverHome = home, pathValue = env.PATH ?? "" } = {}) {
  const codexFile = findOnPath("codex", pathValue);
  const codex = codexNativeResolution(env, { pathFile: codexFile, home: serverHome });
  const claude = claudeNativeResolution(env, { home, pathValue });
  return [
    ["OPEN_BOTS_CODEX_NATIVE", codex, codexNativeNote(codex)],
    ["OPEN_BOTS_CLAUDE_NATIVE", claude, claudeNativeNote(claude)],
  ]
    .filter(([, , text]) => text !== null)
    .map(([setting, resolution, text]) => ({ setting, text, found: resolution.path !== null }));
}

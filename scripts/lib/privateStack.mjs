// What a private QA stack (scripts/qa/*-real.ts: this checkout's launcher on a scratch state under
// the dev root) takes from this host's dev root: its host.env (the launcher reads only the scratch
// state's own, which has none) and the offline suite's Codex stamp, when it names the Codex this
// host runs. Without the stamp every private stack reads "Codex approvals: Allow once only".
import * as fs from "node:fs";
import * as path from "node:path";

import { cacheDir } from "../../apps/openbots/src/compatFetch.mjs";
import { REPO_ROOT, resolveLayout } from "../../apps/openbots/src/paths.mjs";
import { readHostEnv } from "../../apps/openbots/src/serviceEnv.mjs";
// @ts-ignore: plain JS launcher modules
import { controlPaths } from "../../apps/openbots/src/control/config.mjs";
import { seedCodexVerifyStamp } from "../../apps/openbots/src/control/codexVerify.mjs";
import { recordTools } from "../../apps/openbots/src/toolsCli.mjs";
import { findNativeCodex } from "./codexOffline.mjs";
import { realHome, realPath } from "./ownHome.mjs";

/** The dev root's layout, whatever `$OPEN_BOTS_DEV_DIR` a caller's environment names. */
const devRoot = (env, home) => {
  const own = { ...env };
  delete own.OPEN_BOTS_DEV_DIR;
  return resolveLayout({ dev: true, env: own, home });
};

/** The dev root's host.env (`~/opne-bots-dev/config/host.env`), read only. */
export const devRootHostEnv = (env = process.env, { home = realHome(env) } = {}) => readHostEnv(devRoot(env, home));

/**
 * Copies the dev root's `control/codex-verified.json` into `<scratch>/control` when it names the
 * native Codex `env` finds (as the offline suite does: `$OPEN_BOTS_CODEX_NATIVE`, else what `codex`
 * on PATH runs) by path, inode, size and sha256 (codexVerify.mjs seedCodexVerifyStamp). The private
 * launcher still checks it against the Codex it runs. Returns `{ seeded, reason, binary }`.
 * `find`: the lookup (a test's stand-in; a native Codex can't be faked with a script).
 */
export function seedScratchCodexStamp(scratch, env = process.env, { home = realHome(env), find = findNativeCodex } = {}) {
  const native = find({ env, pathValue: realPath(env) });
  if (native === null) return { seeded: false, reason: "no native Codex found", binary: null };
  const result = seedCodexVerifyStamp(controlPaths(devRoot(env, home)).controlDir, path.join(scratch, "control"), native.bin);
  return { ...result, binary: native.bin };
}

/** The checkout's own pinned build for this computer (`apps/openbots/sandbox-tools/linux-<arch>`), or null (no build for it: Linux arm64). */
export const carriedToolsDir = ({ platform = process.platform, arch = process.arch } = {}) => {
  const dir = path.join(REPO_ROOT, "apps/openbots/sandbox-tools", `${platform}-${arch}`);
  return fs.existsSync(path.join(dir, "bwrap")) ? dir : null;
};

/**
 * Records the checkout's own bwrap and socat in `<scratch>/tools`, as `openbots tools install` does:
 * a stack that runs Codex Bots needs one OpenBots takes, for Codex's bundled one stops them
 * (codexBotsConfig.mjs, "the stop"). False where there is none to record: the computer's own then runs.
 */
export function recordCarriedTools(toolsDir) {
  const from = carriedToolsDir();
  if (from === null || fs.existsSync(path.join(toolsDir, "sandbox-tools.json"))) return false;
  recordTools(toolsDir, { bwrap: path.join(from, "bwrap"), socat: path.join(from, "socat") });
  // The person's to remove again, as a scratch stack must be.
  fs.chmodSync(path.join(toolsDir, "bin"), 0o755);
  return true;
}

/**
 * Where a scratch stack's sandbox tools come from (bwrap, socat and `sandbox-tools.json`, as
 * `openbots tools install` writes them): `$OPEN_BOTS_DEV_DIR/tools` (an e2e-all lane's), else the
 * dev root's. Null when neither has them: a host with a system bwrap needs none.
 */
export function sandboxToolsSource(env = process.env, { home = realHome(env) } = {}) {
  const candidates = [env.OPEN_BOTS_DEV_DIR ? path.join(env.OPEN_BOTS_DEV_DIR, "tools") : null, devRoot(env, home).toolsDir];
  return candidates.find((dir) => dir !== null && fs.existsSync(path.join(dir, "sandbox-tools.json"))) ?? null;
}

/**
 * Copies the sandbox tools into `<scratch>/tools` (writable, as the launcher keeps them), so a
 * scratch stack on a host without a system bwrap still has a sandbox. Returns the source, or null.
 */
export function seedSandboxTools(scratch, env = process.env, options = {}) {
  const source = sandboxToolsSource(env, options);
  if (source === null || path.resolve(source) === path.resolve(scratch, "tools")) return source;
  const target = path.join(scratch, "tools");
  fs.cpSync(source, target, { recursive: true });
  for (const entry of fs.readdirSync(target, { recursive: true })) {
    const file = path.join(target, String(entry));
    fs.chmodSync(file, fs.statSync(file).mode | 0o200);
  }
  return source;
}

/** The stand-in `claude` hostFreeEnv puts on the launcher's PATH: it says a version and runs nothing. */
export const STAND_IN_CLAUDE = '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "2.1.296 (Claude Code)"; exit 0; fi\necho "stand-in claude: no model here" >&2\nexit 1\n';

/** The caller's settings a scratch launcher keeps: each only adds a folder or a server Bots are denied (docs/dev/environment.md). */
export const HOST_DENY_SETTINGS = Object.freeze(["OPEN_BOTS_SECRET_DIRS", "OPEN_BOTS_LIVE_T3_DIRS", "OPEN_BOTS_DENY_MCP"]);

/**
 * The environment for a private launcher that sees none of this host's own CLIs, settings or home,
 * so a run is the same on a developer's computer (Claude Code and Codex installed, signed in) and
 * on a CI runner (neither): a throwaway HOME (`<scratch>-home`), a PATH of node and the system
 * folders, the caller's download cache (the pinned server and glibc), and no Claude Code settings.
 * `claude: true` adds a stand-in `claude` (STAND_IN_CLAUDE, in `<scratch>-bin`) to that PATH: the
 * launcher then finds Claude Code installed, as on a computer that has it, without running it.
 * None of the caller's `OPEN_BOTS_*` settings either (a unit shell's ports, state dir or test switch
 * would change what the launcher does: `OPEN_BOTS_TEST_DEFAULT_PORTS=1` stops every command), bar
 * HOST_DENY_SETTINGS, which only make it refuse more; nor NODE_OPTIONS or NODE_PATH (a preload or
 * another install's modules in every launcher process). The caller sets what its run needs on top.
 * Returns `{ env, home, bin }`; the caller removes `home` and `bin` with its scratch.
 */
export function hostFreeEnv(scratch, base = process.env, { claude = false } = {}) {
  const home = `${scratch}-home`;
  const bin = `${scratch}-bin`;
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  fs.mkdirSync(bin, { recursive: true, mode: 0o700 });
  if (claude) fs.writeFileSync(path.join(bin, "claude"), STAND_IN_CLAUDE, { mode: 0o755 });
  const env = {};
  for (const [name, value] of Object.entries(base)) if ((!/^(CLAUDE|ANTHROPIC|AWS|CODEX|OPEN_BOTS)_/.test(name) || HOST_DENY_SETTINGS.includes(name)) && !["CODEX_HOME", "CLAUDE_CONFIG_DIR", "NODE_OPTIONS", "NODE_PATH"].includes(name)) env[name] = value;
  Object.assign(env, {
    HOME: home,
    PATH: [bin, path.dirname(process.execPath), "/usr/bin", "/bin"].join(path.delimiter),
    OPEN_BOTS_CACHE_DIR: base.OPEN_BOTS_CACHE_DIR ?? cacheDir(base),
    OPEN_BOTS_CLAUDE_SETTINGS: path.join(home, "no-claude-settings.json"),
  });
  return { env, home, bin };
}

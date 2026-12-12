// What a private QA stack (scripts/qa/*-real.ts: this checkout's launcher on a scratch state under
// the dev root) takes from this host's dev root: its host.env (the launcher reads only the scratch
// state's own, which has none) and the offline suite's Codex stamp, when it names the Codex this
// host runs. Without the stamp every private stack reads "Codex approvals: Allow once only".
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { resolveLayout } from "../../apps/openbots/src/paths.mjs";
import { readHostEnv } from "../../apps/openbots/src/serviceEnv.mjs";
// @ts-ignore: plain JS launcher modules
import { controlPaths } from "../../apps/openbots/src/control/config.mjs";
import { seedCodexVerifyStamp } from "../../apps/openbots/src/control/codexVerify.mjs";
import { findNativeCodex } from "./codexOffline.mjs";

/** The dev root's layout, whatever `$OPEN_BOTS_DEV_DIR` a caller's environment names. */
const devRoot = (env, home) => {
  const own = { ...env };
  delete own.OPEN_BOTS_DEV_DIR;
  return resolveLayout({ dev: true, env: own, home });
};

/** The dev root's host.env (`~/opne-bots-dev/config/host.env`), read only. */
export const devRootHostEnv = (env = process.env, { home = os.homedir() } = {}) => readHostEnv(devRoot(env, home));

/**
 * Copies the dev root's `control/codex-verified.json` into `<scratch>/control` when it names the
 * native Codex `env` finds (as the offline suite does: `$OPEN_BOTS_CODEX_NATIVE`, else what `codex`
 * on PATH runs) by path, inode, size and sha256 (codexVerify.mjs seedCodexVerifyStamp). The private
 * launcher still checks it against the Codex it runs. Returns `{ seeded, reason, binary }`.
 * `find`: the lookup (a test's stand-in; a native Codex can't be faked with a script).
 */
export function seedScratchCodexStamp(scratch, env = process.env, { home = os.homedir(), find = findNativeCodex } = {}) {
  const native = find({ env, pathValue: env.PATH ?? "" });
  if (native === null) return { seeded: false, reason: "no native Codex found", binary: null };
  const result = seedCodexVerifyStamp(controlPaths(devRoot(env, home)).controlDir, path.join(scratch, "control"), native.bin);
  return { ...result, binary: native.bin };
}

/**
 * Where a scratch stack's sandbox tools come from (bwrap, socat and `sandbox-tools.json`, as
 * `openbots tools install` writes them): `$OPEN_BOTS_DEV_DIR/tools` (an e2e-all lane's), else the
 * dev root's. Null when neither has them: a host with a system bwrap needs none.
 */
export function sandboxToolsSource(env = process.env, { home = os.homedir() } = {}) {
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

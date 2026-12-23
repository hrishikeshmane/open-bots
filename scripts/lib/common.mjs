// Shared helpers for the open-bots scripts. Plain Node (>=24), no dependencies,
// so every script works before anything is installed.
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { cleanEnv } from "../../apps/openbots/src/env.mjs";
import { compatEnv } from "./compat.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

/** The root of *this* checkout (works in every git worktree: each has its own). */
export const repoRoot = path.resolve(here, "..", "..");
/** The pinned T3 Code submodule. Never edit files tracked here. */
export const t3Root = path.join(repoRoot, "vendor", "t3code");
/** Directories in this repo whose children are mounted into T3's pnpm workspace. */
export const OVERLAY_PARENTS = ["apps", "packages"];
/** The pnpm version T3 pins in its package.json `packageManager`. */
export const PNPM_SPEC = "pnpm@12.26.0";

/** The environment for processes we start; the scrub list lives in apps/openbots/src/env.mjs. */
export function sanitizedEnv(extra = {}) {
  return cleanEnv(extra);
}

export function log(message) {
  process.stdout.write(`[openbots] ${message}\n`);
}

export function fail(message, code = 1) {
  process.stderr.write(`[openbots] error: ${message}\n`);
  process.exit(code);
}

/** Runs a command synchronously and returns trimmed stdout; throws on failure unless `allowFailure`. */
export function capture(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? repoRoot,
    encoding: "utf8",
    env: sanitizedEnv({ ...(options.compat ? compatEnv() : {}), ...options.env }),
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.status !== 0 && !options.allowFailure) {
    throw new Error(
      `${command} ${args.join(" ")} failed (${result.status}): ${result.stderr?.trim() ?? ""}`,
    );
  }
  return (result.stdout ?? "").trim();
}

/**
 * `nice -n 10 ionice -c3` when available. Installs, builds, typechecks and tests
 * run at low CPU and I/O priority so the user's live T3 (which may be running
 * this very agent) stays responsive.
 */
export function gentlePrefix() {
  if (process.env.OPEN_BOTS_GENTLE === "0" || process.platform === "win32") return [];
  const prefix = [];
  if (fs.existsSync("/usr/bin/nice") || fs.existsSync("/bin/nice")) prefix.push("nice", "-n", "10");
  if (fs.existsSync("/usr/bin/ionice")) prefix.push("ionice", "-c3");
  return prefix;
}

/** Runs a command with inherited stdio. Resolves with the exit code. */
export function run(command, args, options = {}) {
  if (options.gentle) {
    const prefix = gentlePrefix();
    if (prefix.length > 0) {
      return run(prefix[0], [...prefix.slice(1), command, ...args], { ...options, gentle: false });
    }
  }
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: options.cwd ?? repoRoot,
      // Every process we start may load T3's native modules; see compat.mjs.
      env: sanitizedEnv({ ...compatEnv(), ...options.env }),
      stdio: "inherit",
    });
    child.on("exit", (code, signal) => resolve(code ?? (signal ? 1 : 0)));
    child.on("error", (error) => {
      process.stderr.write(`[openbots] could not start ${command}: ${error.message}\n`);
      resolve(1);
    });
  });
}

export async function runOrFail(command, args, options = {}) {
  const code = await run(command, args, options);
  if (code !== 0) fail(`${command} ${args.join(" ")} exited with ${code}`, code);
}

/** `corepack pnpm …` inside the T3 workspace, pinned to T3's pnpm version. */
export function pnpmArgs(args) {
  return { command: "corepack", args: ["pnpm", ...args] };
}

export const PNPM_ENV = {
  // Never prompt to download pnpm, never pin a packageManager into a manifest.
  COREPACK_ENABLE_DOWNLOAD_PROMPT: "0",
  COREPACK_ENABLE_AUTO_PIN: "0",
  // Keep pnpm from nagging about updates on every run.
  npm_config_update_notifier: "false",
  // pnpm 11 and 12 default to `verify-deps-before-run=install`: because we restore
  // T3's lockfile after every install (it has no importers for our packages),
  // every `pnpm run` would otherwise start an unfiltered install that pulls
  // Electron and Expo and rewrites the lockfile. `npm run setup` owns installs.
  pnpm_config_verify_deps_before_run: "false",
  // The phone's markdown library downloads parser sources in its install script, checked against no
  // digest: that one script never runs (phoneParsers.mjs fetches the same files, checked).
  pnpm_config_global_pnpmfile: path.join(repoRoot, "scripts", "phone-parsers", "skip-install-script.cjs"),
};

export function runPnpm(args, options = {}) {
  const { command, args: full } = pnpmArgs(args);
  return run(command, full, {
    cwd: t3Root,
    gentle: true,
    ...options,
    env: { ...PNPM_ENV, ...options.env },
  });
}

export function isDirectory(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

export function exists(p) {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

export function readJson(p) {
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

/**
 * Packages of ours that get mounted into T3's workspace, as repo-relative paths
 * (e.g. `apps/bot-web`). A package opts out with `"openBots": { "overlay": false }`
 * (apps/openbots, the launcher, is installed with npm on its own).
 */
export function overlayPackages() {
  const result = [];
  for (const parent of OVERLAY_PARENTS) {
    const dir = path.join(repoRoot, parent);
    if (!isDirectory(dir)) continue;
    for (const name of fs.readdirSync(dir).sort()) {
      const pkgDir = path.join(dir, name);
      const manifest = path.join(pkgDir, "package.json");
      if (!isDirectory(pkgDir) || !exists(manifest)) continue;
      if (readJson(manifest).openBots?.overlay === false) continue;
      result.push(`${parent}/${name}`);
    }
  }
  return result;
}

/**
 * Mounted packages whose install is opt-in (`openBots.overlay: "opt-in"`: apps/bot-mobile, the Expo app,
 * whose React Native toolchain every other worktree can do without): `{ rel, name }`.
 */
export function optInPackages() {
  return overlayPackages()
    .map((rel) => ({ rel, manifest: readJson(path.join(repoRoot, rel, "package.json")) }))
    .filter(({ manifest }) => manifest.openBots?.overlay === "opt-in")
    .map(({ rel, manifest }) => ({ rel, name: manifest.name }));
}

export function submoduleInitialized() {
  return exists(path.join(t3Root, ".git")) && exists(path.join(t3Root, "package.json"));
}

export function requireSubmodule() {
  if (!submoduleInitialized()) {
    fail("vendor/t3code is not checked out. Run `npm run setup` (or `node scripts/setup.mjs`).");
  }
}

/**
 * The commit this checkout's superproject records for the submodule: the index's gitlink (HEAD's,
 * or the one `t3:bump` staged, so a bump passes lockstep before its commit).
 */
export function recordedT3Commit() {
  const line = capture("git", ["ls-files", "--stage", "--", "vendor/t3code"], { allowFailure: true });
  const match = /^160000 ([0-9a-f]{40}) 0\t/.exec(line);
  return match ? match[1] : null;
}

export function checkedOutT3Commit() {
  if (!submoduleInitialized()) return null;
  return capture("git", ["rev-parse", "HEAD"], { cwd: t3Root, allowFailure: true }) || null;
}

export function readPin() {
  const pinPath = path.join(repoRoot, "t3-pin.json");
  return exists(pinPath) ? readJson(pinPath) : null;
}

#!/usr/bin/env node
// Mounts our packages (apps/*, packages/*) into the pinned T3 Code pnpm workspace
// at vendor/t3code without modifying any file T3 tracks.
//
// Design ("shadow directories"):
//   vendor/t3code/apps/bot-web/            real directory, untracked, listed in the
//                                          submodule's .git/info/exclude
//     package.json -> ../../../../apps/bot-web/package.json   (symlink per entry)
//     src          -> ../../../../apps/bot-web/src
//     node_modules/                         real, created by pnpm (gitignored by T3)
//   apps/bot-web/node_modules -> ../../vendor/t3code/apps/bot-web/node_modules
//
// Why not one symlink for the whole package directory? pnpm 11 resolves a
// symlinked workspace project to its real path outside the workspace and skips
// it, and pnpm's relative links inside such a package would resolve against the
// wrong parent. Per-entry symlinks keep node_modules physically inside T3's tree,
// so pnpm's relative links work, and the reverse node_modules link lets editors,
// tsc and Vite resolve imports from the real source paths in this repo.
//
// Usage:
//   node scripts/overlay.mjs link       create/repair the mounts (idempotent)
//   node scripts/overlay.mjs install    link + pnpm install (filtered) + restore T3's lockfile
//   node scripts/overlay.mjs install --opt-in   the same, plus the opt-in packages (npm run setup:mobile)
//   node scripts/overlay.mjs status     show mounts and whether vendor/t3code is clean
//   node scripts/overlay.mjs unlink     remove the mounts (keeps T3's node_modules)
import * as fs from "node:fs";
import * as path from "node:path";

import {
  capture,
  exists,
  fail,
  isDirectory,
  log,
  optInPackages,
  overlayPackages,
  repoRoot,
  requireSubmodule,
  runPnpm,
  t3Root,
} from "./lib/common.mjs";
import { restorePhoneParsers } from "./lib/phoneParsers.mjs";

const MARKER = ".open-bots-overlay";
/** Entries of our packages that are never mounted (build output, caches, the reverse link). */
const SKIP = new Set([
  "node_modules",
  "dist",
  ".vite-plus",
  ".turbo",
  ".tanstack",
  // Expo's generated native projects and cache (apps/bot-mobile): never part of the package.
  "ios",
  "android",
  ".expo",
  MARKER,
]);
const EXCLUDE_BEGIN = "# >>> open-bots overlay (managed by scripts/overlay.mjs; do not edit)";
const EXCLUDE_END = "# <<< open-bots overlay";

function relLink(from, to) {
  return path.relative(path.dirname(from), to);
}

function tracksPath(rel) {
  const out = capture("git", ["ls-files", "--", rel], { cwd: t3Root, allowFailure: true });
  return out.length > 0;
}

function ensureSymlink(linkPath, target) {
  const desired = relLink(linkPath, target);
  try {
    const stat = fs.lstatSync(linkPath);
    if (stat.isSymbolicLink() && fs.readlinkSync(linkPath) === desired) return false;
    if (!stat.isSymbolicLink()) {
      fail(
        `${path.relative(repoRoot, linkPath)} exists and is not a symlink. ` +
          "Move it out of the way (it would shadow our source) and re-run.",
      );
    }
    fs.unlinkSync(linkPath);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  fs.symlinkSync(desired, linkPath);
  return true;
}

function shadowDirFor(rel) {
  return path.join(t3Root, rel);
}

function linkPackage(rel) {
  if (tracksPath(rel)) {
    fail(
      `T3 now tracks ${rel} upstream, which collides with our package. ` +
        "Rename our package directory (and its name) before bumping T3.",
    );
  }
  const source = path.join(repoRoot, rel);
  const shadow = shadowDirFor(rel);
  fs.mkdirSync(shadow, { recursive: true });
  fs.writeFileSync(path.join(shadow, MARKER), `mounted from ${rel}\n`);

  const wanted = new Set();
  let changed = 0;
  for (const entry of fs.readdirSync(source)) {
    if (SKIP.has(entry) || entry.endsWith(".tsbuildinfo")) continue;
    wanted.add(entry);
    if (ensureSymlink(path.join(shadow, entry), path.join(source, entry))) changed += 1;
  }
  // Drop stale mounts (entries removed from our package). Only symlinks are
  // touched; real directories such as node_modules belong to pnpm.
  for (const entry of fs.readdirSync(shadow)) {
    if (entry === MARKER || wanted.has(entry)) continue;
    const p = path.join(shadow, entry);
    if (fs.lstatSync(p).isSymbolicLink()) {
      fs.unlinkSync(p);
      changed += 1;
    }
  }
  // Reverse link so tools that run from the real path find dependencies.
  ensureSymlink(path.join(source, "node_modules"), path.join(shadow, "node_modules"));
  return changed;
}

function removeStaleShadows(current) {
  const removed = [];
  for (const parent of ["apps", "packages"]) {
    const dir = path.join(t3Root, parent);
    if (!isDirectory(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      const rel = `${parent}/${name}`;
      const shadow = path.join(dir, name);
      if (current.includes(rel) || !exists(path.join(shadow, MARKER))) continue;
      fs.rmSync(shadow, { recursive: true, force: true });
      removed.push(rel);
    }
  }
  return removed;
}

function excludeFile() {
  return capture("git", ["rev-parse", "--path-format=absolute", "--git-path", "info/exclude"], {
    cwd: t3Root,
  });
}

function writeExcludes(packages) {
  const file = excludeFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const previous = exists(file) ? fs.readFileSync(file, "utf8") : "";
  const begin = previous.indexOf(EXCLUDE_BEGIN);
  const end = previous.indexOf(EXCLUDE_END);
  const outside =
    begin === -1 || end === -1
      ? previous
      : previous.slice(0, begin) + previous.slice(end + EXCLUDE_END.length);
  const block = [EXCLUDE_BEGIN, ...packages.map((rel) => `/${rel}/`), EXCLUDE_END].join("\n");
  const next = `${outside.trimEnd()}\n\n${block}\n`.replace(/^\n+/, "");
  if (next !== previous) fs.writeFileSync(file, next);
}

export function link({ quiet = false } = {}) {
  requireSubmodule();
  const packages = overlayPackages();
  const removed = removeStaleShadows(packages);
  let changed = 0;
  for (const rel of packages) changed += linkPackage(rel);
  writeExcludes(packages);
  if (!quiet) {
    log(`mounted ${packages.join(", ")} into vendor/t3code (${changed} link(s) updated)`);
    if (removed.length > 0) log(`removed stale mounts: ${removed.join(", ")}`);
  }
  return packages;
}

function unlink() {
  requireSubmodule();
  for (const rel of overlayPackages()) {
    const reverse = path.join(repoRoot, rel, "node_modules");
    if (exists(reverse) && fs.lstatSync(reverse).isSymbolicLink()) fs.unlinkSync(reverse);
  }
  const removed = removeStaleShadows([]);
  writeExcludes([]);
  log(removed.length > 0 ? `unmounted ${removed.join(", ")}` : "nothing was mounted");
}

/** Tracked T3 files that differ from the pinned commit (should always be empty). */
export function vendorDirt() {
  return capture("git", ["status", "--porcelain", "--untracked-files=normal"], { cwd: t3Root })
    .split("\n")
    .filter(Boolean);
}

export function restoreVendorLockfile() {
  const dirty = capture("git", ["status", "--porcelain", "--", "pnpm-lock.yaml"], { cwd: t3Root });
  if (dirty) {
    capture("git", ["checkout", "--", "pnpm-lock.yaml"], { cwd: t3Root });
    return true;
  }
  return false;
}

/**
 * The projects we install: ours with their workspace dependencies
 * (@t3tools/contracts, client-runtime, shared, effect-acp for the fake agent,
 * and what they need), plus the T3 root for its toolchain (vp, and `effect-tsgo`,
 * whose `tsrs` command is every package's typecheck) and its `prepare` hook. The T3 server,
 * web, desktop, mobile and infra are never installed here: the server is the
 * pinned release archive (apps/openbots), and the rest would pull Electron and Expo.
 */
export const INSTALL_FILTERS = ["--filter=@open-bots/*...", "--filter=@t3tools/monorepo"];

/**
 * Opt-in packages (`openBots.overlay: "opt-in"`) are mounted like the rest but installed only by
 * `install --opt-in` (npm run setup:mobile); once installed, every install keeps them current.
 */
export function installFilters({ optIn = false } = {}) {
  const extra = optInPackages().map(({ rel, name }) =>
    optIn || isDirectory(path.join(shadowDirFor(rel), "node_modules")) ? `--filter=${name}...` : `--filter=!${name}`,
  );
  return [...INSTALL_FILTERS, ...extra];
}

/** Opt-in packages that are mounted but not installed: typecheck and test leave them out, out loud. */
export function skippedOptInPackages() {
  return optInPackages().filter(({ rel }) => !isDirectory(path.join(shadowDirFor(rel), "node_modules")));
}

const PIN_STAMP = ".open-bots-t3-commit";
/**
 * `vp test` keeps each package's transformed modules in its `node_modules/.vitest-cache`, with the
 * paths of what they import. After vendor/t3code moves to another commit those still name the old
 * pin's dependencies, and a test run loads two copies of one library (two `effect`s: "Sync adapter
 * can only throw schema errors" in most of bot-web's suites). They are dropped when the commit is
 * not the one the last install recorded (in vendor/t3code/node_modules, which git ignores).
 * Returns the dirs removed.
 */
export function dropStaleTestCaches({ commit = capture("git", ["rev-parse", "HEAD"], { cwd: t3Root }), root = t3Root, shadows = overlayPackages().map(shadowDirFor) } = {}) {
  const stamp = path.join(root, "node_modules", PIN_STAMP);
  let recorded = null;
  try {
    recorded = fs.readFileSync(stamp, "utf8").trim();
  } catch {
    // no install recorded yet: whatever cache is there is of an unknown commit
  }
  if (recorded === commit) return [];
  const removed = [];
  for (const shadow of shadows) {
    const cache = path.join(shadow, "node_modules", ".vitest-cache");
    if (!exists(cache)) continue;
    fs.rmSync(cache, { recursive: true, force: true });
    removed.push(cache);
  }
  if (isDirectory(path.join(root, "node_modules"))) fs.writeFileSync(stamp, `${commit}\n`);
  return removed;
}

/**
 * What `install` hands pnpm. `ignoreScripts` leaves out every package's install script, and with it
 * the phone's code parsers (phoneParsers.mjs), which only a native build needs: CI's phone job
 * installs this way and downloads nothing beside the packages.
 */
export function installArgs({ optIn = false, ignoreScripts = false } = {}) {
  return [
    "install",
    "--no-frozen-lockfile",
    "--prefer-offline",
    "--config.fetch-retries=5",
    ...(ignoreScripts ? ["--ignore-scripts"] : []),
    ...installFilters({ optIn }),
  ];
}

export async function install({ attempts = 3, optIn = false, ignoreScripts = false } = {}) {
  link();
  let code = 1;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    log(`pnpm install (attempt ${attempt}/${attempts}) in vendor/t3code …`);
    code = await runPnpm(installArgs({ optIn, ignoreScripts }));
    if (code === 0) break;
    log("install failed; registry hiccups are common, retrying …");
  }
  // pnpm adds importers for our packages to T3's lockfile. That file is
  // tracked by T3, so put it back. Our dependencies are restricted to versions
  // T3's lockfile and catalog already contain (see AGENTS.md), so the next
  // install resolves them identically.
  if (restoreVendorLockfile()) log("restored vendor/t3code/pnpm-lock.yaml to the pinned version");
  if (code !== 0) fail("pnpm install failed; see the output above", code);
  const dirt = vendorDirt();
  if (dirt.length > 0) {
    fail(`vendor/t3code has local changes after install:\n${dirt.join("\n")}`);
  }
  const stale = dropStaleTestCaches();
  if (stale.length > 0) log(`vendor/t3code moved since the last install: dropped ${stale.length} test cache(s) of the old commit`);
  if (!ignoreScripts) await restorePhoneParsers();
  log("install done; vendor/t3code is clean");
}

/**
 * Our packages that are not mounted and installed yet. `ws.mjs` filters on
 * `@open-bots/*` inside T3's workspace, so such a package would be skipped
 * silently by typecheck and test; `npm run check` refuses instead.
 */
export function unmountedPackages() {
  const skipped = new Set(skippedOptInPackages().map(({ rel }) => rel));
  return overlayPackages().filter((rel) => {
    if (skipped.has(rel)) return !exists(path.join(shadowDirFor(rel), MARKER));
    const shadow = shadowDirFor(rel);
    return !exists(path.join(shadow, MARKER)) || !isDirectory(path.join(shadow, "node_modules"));
  });
}

function status() {
  requireSubmodule();
  const packages = overlayPackages();
  for (const rel of packages) {
    const shadow = shadowDirFor(rel);
    const mounted = exists(path.join(shadow, MARKER));
    const installed = isDirectory(path.join(shadow, "node_modules"));
    log(`${rel}: ${mounted ? "mounted" : "NOT mounted"}, ${installed ? "installed" : "not installed"}`);
  }
  const dirt = vendorDirt();
  log(dirt.length === 0 ? "vendor/t3code: clean" : `vendor/t3code: DIRTY\n${dirt.join("\n")}`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (isMain) {
  const command = process.argv[2] ?? "link";
  switch (command) {
    case "link":
      link();
      break;
    case "unlink":
      unlink();
      break;
    case "install":
      await install({ optIn: process.argv.includes("--opt-in"), ignoreScripts: process.argv.includes("--ignore-scripts") });
      break;
    case "status":
      status();
      break;
    default:
      fail(`unknown command ${command}; expected link | install | status | unlink`);
  }
}

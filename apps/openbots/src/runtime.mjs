// Resolves the T3 Code executable from the npm `t3` package (pinned in
// package.json) and, on hosts whose glibc is too old for it, prepares a
// patched copy that loads a newer glibc.
//
// The npm package `t3` only holds a launcher (bin/t3.js) that runs the
// single-executable app from `@t3code/t3-<os>-<arch>` with spawnSync. We run
// that executable directly so the supervisor can signal it, from a copy under
// <state>/runtime/ (see installRuntime).
//
// Old glibc (Amazon Linux 2 ships 2.26; the SEA needs 2.28): the copy's ELF
// interpreter and RPATH are patched to a Debian bookworm glibc in
// <state>/compat/, fetched by the launcher (compatFetch.mjs, pinned by sha256).
// Nothing in node_modules is modified, and nothing is read from ~/.t3.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { PATCHELF_VERSION } from "./compatFetch.mjs";
import { findPlatformPackage, findServerPackage, setTreeWritable } from "./install.mjs";
import { APP_DIR, ensureServerHome } from "./paths.mjs";

// The server is found only beside this launcher (install.mjs serverSearchDirs), never through
// NODE_PATH or a node_modules further up.
const MISSING = `the chat server package is missing next to ${APP_DIR}. In a checkout run \`npm run setup\`; otherwise reinstall OpenBots`;

function serverDir() {
  const dir = findServerPackage(APP_DIR);
  if (dir === null) throw new Error(MISSING);
  return dir;
}

export function t3Version() {
  return JSON.parse(fs.readFileSync(path.join(serverDir(), "package.json"), "utf8")).version;
}

function platformPackageDir() {
  const dir = findPlatformPackage(APP_DIR, serverDir());
  if (dir === null) {
    throw new Error(
      `the chat server for this platform (${process.platform}-${process.arch}) is missing next to ${APP_DIR}. In a checkout run \`npm run setup\`, ` +
        "otherwise reinstall OpenBots (it is published for darwin-arm64, linux-x64, linux-arm64, win32-x64 and win32-arm64).",
    );
  }
  return dir;
}

function glibcTooOld() {
  if (process.platform !== "linux") return false;
  if (process.env.OPEN_BOTS_GLIBC_COMPAT === "0") return false;
  if (process.env.OPEN_BOTS_GLIBC_COMPAT === "1") return true;
  const version = process.report?.getReport?.().header?.glibcVersionRuntime;
  if (typeof version !== "string") return false;
  const [major, minor] = version.split(".").map(Number);
  return major < 2 || (major === 2 && minor < 28);
}

const COMPAT_FETCH = path.join(APP_DIR, "src", "compatFetch.mjs");
const LOADERS = Object.freeze({ x64: "ld-linux-x86-64.so.2", arm64: "ld-linux-aarch64.so.1" });
const loaderName = () => LOADERS[process.arch] ?? LOADERS.x64;

/** Runs compatFetch.mjs (async downloads) from this synchronous code; its progress goes to stderr. */
function runCompatFetch(what, target) {
  const result = spawnSync(process.execPath, [COMPAT_FETCH, what, target], { stdio: ["ignore", "inherit", "inherit"] });
  return result.status === 0;
}

/**
 * The glibc 2.36 runtime T3 loads on a host with an older glibc: OPEN_BOTS_GLIBC_DIR, else
 * <state>/compat/glibc-bookworm-<arch> (made once by compatFetch.mjs from pinned Debian bookworm
 * packages; fresh-install QA FI-07). Never read from anywhere else, ~/.t3 included.
 */
function ensureGlibc(layout, log) {
  const loader = loaderName();
  const given = process.env.OPEN_BOTS_GLIBC_DIR;
  if (given) {
    if (fs.existsSync(path.join(given, loader))) return path.resolve(given);
    throw new Error(`OPEN_BOTS_GLIBC_DIR=${given} has no ${loader}`);
  }
  const target = path.join(layout.compatDir, `glibc-bookworm-${process.arch}`);
  if (fs.existsSync(path.join(target, loader))) return target;
  log(`this host's glibc is older than 2.28: fetching glibc 2.36 from Debian bookworm into ${target} (one-time, pinned by sha256)`);
  if (runCompatFetch("glibc", target) && fs.existsSync(path.join(target, loader))) return target;
  throw new Error(
    `this host's glibc is older than 2.28 and the Debian bookworm glibc could not be fetched into ${target} (see above). ` +
      `Offline: put a Debian bookworm (glibc 2.36) lib directory with ${loader}, libc.so.6, libm.so.6, libdl.so.2, ` +
      "libpthread.so.0, libstdc++.so.6, libgcc_s.so.1 and libatomic.so.1 somewhere and set OPEN_BOTS_GLIBC_DIR to it.",
  );
}

/** patchelf: OPEN_BOTS_PATCHELF, else <state>/tools/patchelf-<v>/bin/patchelf (the static binary from its pinned PyPI wheel). */
function ensurePatchelf(layout, log) {
  if (process.env.OPEN_BOTS_PATCHELF) return process.env.OPEN_BOTS_PATCHELF;
  const dir = path.join(layout.toolsDir, `patchelf-${PATCHELF_VERSION}`);
  const bin = path.join(dir, "bin", "patchelf");
  if (fs.existsSync(bin)) return bin;
  log(`fetching patchelf ${PATCHELF_VERSION} into ${dir} (one-time, PyPI's wheel, pinned by sha256)`);
  if (runCompatFetch("patchelf", dir) && fs.existsSync(bin)) return bin;
  throw new Error("could not fetch patchelf (see above); install it and set OPEN_BOTS_PATCHELF=/path/to/patchelf");
}

const STAMP_FILE = ".openbots-runtime.json";

function readStamp(dir) {
  try {
    return fs.readFileSync(path.join(dir, STAMP_FILE), "utf8");
  } catch {
    return null;
  }
}

function patchElf(patchelf, glibc, target) {
  // Two separate calls, RPATH (not RUNPATH) first: a single combined call, or
  // RUNPATH, yields a binary that segfaults at startup (patchelf 0.17-0.19).
  for (const args of [
    ["--force-rpath", "--set-rpath", `${glibc}:/lib64:/usr/lib64`, target],
    ["--set-interpreter", path.join(glibc, loaderName()), target],
  ]) {
    const result = spawnSync(patchelf, args, { stdio: "inherit" });
    if (result.status !== 0) throw new Error(`patchelf ${args.join(" ")} failed`);
  }
}

/**
 * Installs the runtime for one T3 version under <state>/runtime/<key>/ and
 * returns that directory. The directory is a self-contained copy of the npm
 * platform package (executable, client/, node_modules/, resource-monitor/),
 * so the shared dev server never depends on any one checkout or worktree.
 *
 * Keyed by version, platform and source size, never by checkout path. A
 * runtime that is already installed is never written to again (a running
 * server may be executing it; overwriting fails with ETXTBSY). New runtimes
 * are built in a temporary sibling directory and renamed into place, which is
 * atomic and safe while another process runs the old one.
 */
export function installRuntime({ layout, pkgDir, version, compat, glibc, patchelf, log = () => {} }) {
  const exe = process.platform === "win32" ? "t3.exe" : "t3";
  const size = fs.statSync(path.join(pkgDir, exe)).size;
  const key = `t3-${version}-${process.platform}-${process.arch}${compat ? "-glibc-compat" : ""}`;
  const dir = path.join(layout.runtimeDir, key);
  const stamp = JSON.stringify({ version, platform: process.platform, arch: process.arch, size, glibc: compat ? glibc : null });
  const binary = compat ? "t3.bin" : exe;
  if (readStamp(dir) === stamp && fs.existsSync(path.join(dir, binary))) return { dir, binary };

  // The copy's own dir is named for the server's package; the message names the runtime dir.
  log(`installing the server runtime ${version} into ${layout.runtimeDir}${compat ? " (a glibc-compatible copy)" : ""}; once per version`);
  fs.mkdirSync(layout.runtimeDir, { recursive: true });
  const tmp = `${dir}.tmp-${process.pid}-${Date.now()}`;
  try {
    fs.cpSync(pkgDir, tmp, { recursive: true, verbatimSymlinks: true });
    // An installed release is read-only (install.mjs), and the copy keeps its modes: the runtime is
    // this install's own, so make it owner-writable (patchelf writes the binary; a stale copy is removed).
    setTreeWritable(tmp, true);
    if (compat) {
      fs.renameSync(path.join(tmp, exe), path.join(tmp, binary));
      patchElf(patchelf(), glibc, path.join(tmp, binary));
    }
    fs.chmodSync(path.join(tmp, binary), 0o755);
    const check = spawnSync(path.join(tmp, binary), ["--version"], {
      encoding: "utf8",
      env: { PATH: process.env.PATH ?? "", HOME: os.homedir(), NODE_PATH: path.join(tmp, "node_modules") },
    });
    if (check.status !== 0) throw new Error(`the server runtime does not start: ${check.stderr || check.status}`);
    fs.writeFileSync(path.join(tmp, STAMP_FILE), stamp);
    try {
      fs.renameSync(tmp, dir);
    } catch (error) {
      if (!["EEXIST", "ENOTEMPTY"].includes(error.code)) throw error;
      if (readStamp(dir) === stamp) {
        fs.rmSync(tmp, { recursive: true, force: true }); // another process won the race
      } else {
        // An old or broken install: move it aside (a server may still run from it).
        fs.renameSync(dir, `${dir}.stale-${Date.now()}`);
        fs.renameSync(tmp, dir);
      }
    }
  } catch (error) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw error;
  }
  return { dir, binary };
}

/** Removes leftover .tmp-* / .stale-* runtimes. Call only while no server runs. */
export function pruneRuntimes(layout) {
  if (!fs.existsSync(layout.runtimeDir)) return [];
  const removed = [];
  for (const name of fs.readdirSync(layout.runtimeDir)) {
    if (!/\.(tmp|stale)-/.test(name)) continue;
    fs.rmSync(path.join(layout.runtimeDir, name), { recursive: true, force: true });
    removed.push(name);
  }
  return removed;
}

/** The command that runs T3 Code here, plus the environment it needs. */
export function resolveT3(layout, log = () => {}) {
  const version = t3Version();
  const pkgDir = platformPackageDir();
  const compat = glibcTooOld();
  const { dir, binary } = installRuntime({
    layout,
    pkgDir,
    version,
    compat,
    glibc: compat ? ensureGlibc(layout, log) : null,
    patchelf: () => ensurePatchelf(layout, log),
    log,
  });
  // T3's own runtime launcher sets NODE_PATH to the bundled node_modules. Every T3 process (the
  // server, its CLI) runs with the dedicated $HOME, so every provider process it starts does too
  // (FOUNDATION.md §11h): their wrappers' state, caches, telemetry and first-run setup land there,
  // and T3's own reads of ~/.claude.json and ~/.codex/auth.json find nothing.
  const home = ensureServerHome(layout);
  return { command: path.join(dir, binary), version, env: { NODE_PATH: path.join(dir, "node_modules"), ...(home === null ? {} : { HOME: home }) } };
}

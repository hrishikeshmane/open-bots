// Resolves the T3 Code executable and, on hosts whose glibc is too old for it, prepares a patched
// copy that loads a newer glibc. The server runs from a copy under <state>/runtime/ (see
// installRuntime), made from T3's own release archive (docs/hld/t3-runtime-fetch.md), pinned by
// sha256 in t3-pin.json and cached by serverFetch.mjs. `openbots setup`, `openbots update` and `npm run setup` download it
// (installServerRuntime); resolveT3 never downloads anything: it installs from the cached archive at
// most, else names the command to run. We run its executable directly so the supervisor can signal it.
//
// Old glibc (Amazon Linux 2 ships 2.26; the SEA needs 2.28): the copy's ELF
// interpreter and RPATH are patched to a Debian bookworm glibc in
// <state>/compat/, fetched by the launcher (compatFetch.mjs, pinned by sha256).
// Nothing is read from ~/.t3.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { childReason } from "./childReason.mjs";
import { cacheDir, glibcInCache, PATCHELF_VERSION, patchelfInCache } from "./compatFetch.mjs";
import { childAnswer } from "./control/childAnswer.mjs";
import { setTreeWritable } from "./install.mjs";
import { pidAlive } from "./lock.mjs";
import { APP_DIR, ensureServerHome } from "./paths.mjs";
import { cachedArchive, ensureServerArchive, privateServerCache, extractArchive, PIN_FILE, platformKey, readPin, serverArchivePin, serverVersion } from "./serverFetch.mjs";

/**
 * What every server process OpenBots starts runs with, on top of its runtime's env: T3's own
 * switches for everything it would send by itself (QA v0.6 P1; docs/guide/safety.md "What leaves
 * your computer"). The inherited T3CODE_* (an OTLP exporter, another PostHog host) never reach it:
 * env.mjs scrubs them, so these are the only ones it sees.
 *
 * - `T3CODE_TELEMETRY_ENABLED=false` (apps/server/src/telemetry/AnalyticsService.ts, default on):
 *   on, it batches usage events to PostHog at ingest.t3.codes (the commands and MCP tools used,
 *   provider and feature dimensions, OS, arch and version, under an id read from ~/.codex/auth.json
 *   or ~/.claude.json, else anonymous).
 * - `T3CODE_RELAY_CLIENT_OTLP_TRACES_URL=off` (cloud/publicConfig.ts `resolveRelayClientTracingConfig`):
 *   the release build carries a default relay trace exporter (Axiom, with a built-in token) that
 *   sends spans of every `/.well-known/t3/environment` read and auth token request, linked to T3
 *   Connect or not, every 5 s while there are any. A blank value falls back to that default; a
 *   value that isn't an https URL ("off") leaves no exporter.
 * - `T3CODE_OTEL_SDK_DISABLED=true` (cli/config.ts): no OTLP traces, metrics or logs, even when the
 *   shell exports the standard `OTEL_EXPORTER_OTLP_*` (those are not scrubbed: a provider CLI's
 *   own telemetry settings may use them).
 *
 * T3's provider update checks (its model manifest from GitHub, the provider CLIs' latest versions
 * from npm) are a setting, not env: t3Settings.mjs writes `enableProviderUpdateChecks: false`.
 */
export const SERVER_ENV = Object.freeze({ T3CODE_TELEMETRY_ENABLED: "false", T3CODE_RELAY_CLIENT_OTLP_TRACES_URL: "off", T3CODE_OTEL_SDK_DISABLED: "true" });

/** The install probe's environment (`t3 --version` on a new runtime copy): every SERVER_ENV switch too (privacy review L2). */
export const probeEnv = (runtimeDir, env = process.env, home = os.homedir()) => ({ PATH: env.PATH ?? "", HOME: home, NODE_PATH: path.join(runtimeDir, "node_modules"), ...SERVER_ENV });

/** The pinned server's version (t3-pin.json's tag without its `v`). */
export function t3Version(pin = readPin()) {
  return serverVersion(pin.tag);
}

/**
 * What to run when this launcher's pinned server isn't installed here: `openbots setup` for an
 * install, from a package or from a clone through its `openbots` shim alike (its state is the
 * install's, so the dev stack's `npm run setup` doesn't fill it); `npm run setup` only for the dev stack.
 */
export const setupHint = (layout, appDir = APP_DIR) =>
  layout?.dev !== true || fs.existsSync(path.join(appDir, PIN_FILE)) ? "run `openbots setup` (it downloads the pinned server once, or takes --server-archive <file>)" : "in a checkout run `npm run setup`";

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
export const loaderName = () => LOADERS[process.arch] ?? LOADERS.x64;

/** Runs compatFetch.mjs (async downloads; `offline`: the cache only) from this synchronous code; its progress goes to stderr. */
/**
 * Runs compatFetch.mjs for `what`. Its own lines (each download's address) go to the terminal, or
 * with `quiet` (setup's calm output) nowhere: then `why()` is its last line, for the error.
 */
function runCompatFetch(what, target, offline, quiet = false) {
  const result = spawnSync(process.execPath, [COMPAT_FETCH, what, target, ...(offline ? ["--offline"] : [])], quiet ? { stdio: ["ignore", "ignore", "pipe"], encoding: "utf8" } : { stdio: ["ignore", "inherit", "inherit"] });
  const said = quiet ? String(result.stderr ?? "").trim().split("\n").at(-1).replace(/^\[openbots\] /, "") : "";
  return { ok: result.status === 0, why: said === "" ? "see above" : said };
}

/** What a one-time compat step says it does: "installing … from the download cache" when nothing is fetched (QA v0.6). */
export function compatStep(what, { cached, offline }) {
  return cached ? `installing ${what} from the download cache (one-time, pinned by sha256)` : `${offline ? "unpacking" : "fetching"} ${what} (one-time, pinned by sha256)`;
}

/**
 * The glibc 2.36 runtime T3 loads on a host with an older glibc: OPEN_BOTS_GLIBC_DIR, else
 * <state>/compat/glibc-bookworm-<arch> (made once by compatFetch.mjs from pinned Debian bookworm
 * packages; fresh-install QA FI-07). Never read from anywhere else, ~/.t3 included.
 */
function ensureGlibc(layout, log, { offline = false, quiet = false } = {}) {
  const loader = loaderName();
  const given = process.env.OPEN_BOTS_GLIBC_DIR;
  if (given) {
    if (fs.existsSync(path.join(given, loader))) return path.resolve(given);
    throw new Error(`OPEN_BOTS_GLIBC_DIR=${given} has no ${loader}`);
  }
  const target = path.join(layout.compatDir, `glibc-bookworm-${process.arch}`);
  if (fs.existsSync(path.join(target, loader))) return target;
  log(`this host's glibc is older than 2.28: ${compatStep(`glibc 2.36 from Debian bookworm into ${target}`, { cached: glibcInCache(), offline })}`);
  const fetched = runCompatFetch("glibc", target, offline, quiet);
  if (fetched.ok && fs.existsSync(path.join(target, loader))) return target;
  if (offline) throw new Error(`this host's glibc is older than 2.28 and the Debian bookworm glibc isn't in ${target} or the download cache: ${setupHint(layout)}`);
  throw new Error(
    `this host's glibc is older than 2.28 and the Debian bookworm glibc could not be fetched into ${target} (${fetched.why}). ` +
      `Offline: put a Debian bookworm (glibc 2.36) lib directory with ${loader}, libc.so.6, libm.so.6, libdl.so.2, ` +
      "libpthread.so.0, libstdc++.so.6, libgcc_s.so.1 and libatomic.so.1 somewhere and set OPEN_BOTS_GLIBC_DIR to it.",
  );
}

/** patchelf: OPEN_BOTS_PATCHELF, else <state>/tools/patchelf-<v>/bin/patchelf (the static binary from its pinned PyPI wheel). */
function ensurePatchelf(layout, log, { offline = false, quiet = false } = {}) {
  if (process.env.OPEN_BOTS_PATCHELF) return process.env.OPEN_BOTS_PATCHELF;
  const dir = path.join(layout.toolsDir, `patchelf-${PATCHELF_VERSION}`);
  const bin = path.join(dir, "bin", "patchelf");
  if (fs.existsSync(bin)) return bin;
  log(compatStep(`patchelf ${PATCHELF_VERSION} (PyPI's wheel) into ${dir}`, { cached: patchelfInCache(), offline }));
  const fetched = runCompatFetch("patchelf", dir, offline, quiet);
  if (fetched.ok && fs.existsSync(bin)) return bin;
  if (offline) throw new Error(`patchelf isn't in ${dir} or the download cache: ${setupHint(layout)}`);
  throw new Error(`could not fetch patchelf (${fetched.why}); install it and set OPEN_BOTS_PATCHELF=/path/to/patchelf`);
}

const STAMP_FILE = ".openbots-runtime.json";

function readStamp(dir) {
  try {
    return fs.readFileSync(path.join(dir, STAMP_FILE), "utf8");
  } catch {
    return null;
  }
}

/**
 * patchelf's calls for `target`, in order. Two separate calls, RPATH (not RUNPATH) first: a single
 * combined call, or RUNPATH, yields a binary that segfaults at startup (patchelf 0.17-0.19).
 */
const patchElfCalls = (glibc, target, { libDirs = ["/lib64", "/usr/lib64"] } = {}) => [
  ["--force-rpath", "--set-rpath", [glibc, ...libDirs].join(":"), target],
  ["--set-interpreter", path.join(glibc, loaderName()), target],
];
const PATCHELF_RUN = Object.freeze({ stdio: ["ignore", "inherit", "pipe"], encoding: "utf8" });
const patchElfDone = (args, result) => {
  if (result.status !== 0) throw new Error(`patchelf ${args.join(" ")} failed: ${childReason("patchelf", result)}`);
};

/** Points `target`'s ELF interpreter and RPATH at `glibc` (then the system's own library dirs, `libDirs`). */
export function patchElf(patchelf, glibc, target, options) {
  for (const args of patchElfCalls(glibc, target, options)) patchElfDone(args, spawnSync(patchelf, args, PATCHELF_RUN));
}

/** patchElf for the launcher's own process: the same calls in the same order, its thread free while each runs. */
export async function patchElfAside(patchelf, glibc, target, options) {
  for (const args of patchElfCalls(glibc, target, options)) patchElfDone(args, await childAnswer(patchelf, args, PATCHELF_RUN));
}

const runtimeKey = (version, compat) => `t3-${version}-${process.platform}-${process.arch}${compat ? "-glibc-compat" : ""}`;
const SERVER_VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)*$/;
/** <state>/runtime/<key>, and only ever a direct child of it (a version can't name a path: security review LOW 1). */
function runtimeDirFor(layout, version, compat) {
  const root = path.resolve(layout.runtimeDir);
  const dir = path.resolve(root, runtimeKey(version, compat));
  if (typeof version !== "string" || !SERVER_VERSION.test(version) || version.includes("..") || path.dirname(dir) !== root) {
    throw new Error(`${JSON.stringify(version)} isn't a server version`);
  }
  return dir;
}
const runtimeStamp = ({ version, compat, glibc, size, sha256 }) =>
  JSON.stringify({ version, platform: process.platform, arch: process.arch, ...(sha256 ? { sha256 } : { size }), glibc: compat ? glibc : null });

/**
 * The runtime installed for this version from the archive with `sha256` (its stamp says so), or
 * null. Reads only: what resolveT3 checks before it unpacks anything.
 */
export function installedRuntime({ layout, version, compat, glibc, sha256 }) {
  const dir = runtimeDirFor(layout, version, compat);
  const binary = compat ? "t3.bin" : process.platform === "win32" ? "t3.exe" : "t3";
  return readStamp(dir) === runtimeStamp({ version, compat, glibc, sha256 }) && fs.existsSync(path.join(dir, binary)) ? { dir, binary } : null;
}

/**
 * Installs the runtime for one T3 version under <state>/runtime/<key>/ and
 * returns that directory. The directory is a self-contained copy of the
 * server's files (executable, client/, node_modules/, resource-monitor/): the
 * unpacked release archive (`sha256` names it in the stamp; `move` renames that
 * disposable staging dir in instead of copying it), so the shared dev server
 * never depends on any one checkout or worktree.
 *
 * Keyed by version and platform, never by checkout path; the stamp adds the
 * archive's sha256 (without one, the executable's size). A runtime that is already
 * installed is never written to again (a running server may be executing it;
 * overwriting fails with ETXTBSY). New runtimes are built in a temporary
 * sibling directory and renamed into place, which is atomic and safe while
 * another process runs the old one.
 */
export function installRuntime({ layout, pkgDir, version, compat, glibc, patchelf, sha256 = null, move = false, log = () => {} }) {
  const exe = process.platform === "win32" ? "t3.exe" : "t3";
  const size = fs.statSync(path.join(pkgDir, exe)).size;
  const dir = runtimeDirFor(layout, version, compat);
  const stamp = runtimeStamp({ version, compat, glibc, size, sha256 });
  const binary = compat ? "t3.bin" : exe;
  if (readStamp(dir) === stamp && fs.existsSync(path.join(dir, binary))) return { dir, binary };

  // The copy's own dir is named for the server's package; the message names the runtime dir.
  log(`installing the server runtime ${version} into ${layout.runtimeDir}${compat ? " (a glibc-compatible copy)" : ""}; once per version`);
  fs.mkdirSync(layout.runtimeDir, { recursive: true });
  const tmp = `${dir}.tmp-${process.pid}-${Date.now()}`;
  try {
    if (move) fs.renameSync(pkgDir, tmp);
    else fs.cpSync(pkgDir, tmp, { recursive: true, verbatimSymlinks: true });
    // An installed release is read-only (install.mjs), and the copy keeps its modes: the runtime is
    // this install's own, so make it owner-writable (patchelf writes the binary; a stale copy is removed).
    setTreeWritable(tmp, true);
    if (compat) {
      fs.renameSync(path.join(tmp, exe), path.join(tmp, binary));
      patchElf(patchelf(), glibc, path.join(tmp, binary));
    }
    fs.chmodSync(path.join(tmp, binary), 0o755);
    const check = spawnSync(path.join(tmp, binary), ["--version"], { encoding: "utf8", env: probeEnv(tmp) });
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

/**
 * Removes leftover .tmp-* / .stale-* runtimes and unpacked archives. Call only while no server runs.
 * A copy or unpack another live OpenBots process is making (its pid in the name: `.tmp-<pid>-…`,
 * `.server-staging-<pid>-…`) is its own and stays: a second `openbots setup` started beside a first
 * one deleted the first's half-made runtime under it, and the first failed.
 */
export function pruneRuntimes(layout) {
  if (!fs.existsSync(layout.runtimeDir)) return [];
  const removed = [];
  for (const name of fs.readdirSync(layout.runtimeDir)) {
    if (!/\.(tmp|stale)-|^\.server-staging-/.test(name)) continue;
    const owner = /(?:\.tmp-|^\.server-staging-)(\d+)-/.exec(name);
    if (owner !== null && Number(owner[1]) !== process.pid && pidAlive(Number(owner[1]))) continue;
    fs.rmSync(path.join(layout.runtimeDir, name), { recursive: true, force: true });
    removed.push(name);
  }
  return removed;
}

/**
 * Removes the installed runtimes of every server version but `keep` (the versions the installed
 * OpenBots versions pin). Only update calls it, after the switch, so no server runs from one.
 */
export function pruneUnpinnedRuntimes(layout, keep) {
  if (!fs.existsSync(layout.runtimeDir)) return [];
  const keys = new Set(keep.flatMap((version) => [runtimeKey(version, false), runtimeKey(version, true)]));
  const removed = [];
  for (const name of fs.readdirSync(layout.runtimeDir)) {
    if (!name.startsWith("t3-") || keys.has(name) || /\.(tmp|stale)-/.test(name)) continue;
    const dir = path.join(layout.runtimeDir, name);
    setTreeWritable(dir, true);
    fs.rmSync(dir, { recursive: true, force: true });
    removed.push(name);
  }
  return removed;
}

/** This platform's pinned archive; a pin without one (T3 up to .3190, the npm package) is no longer installable. */
function requireArchivePin(pin) {
  const want = serverArchivePin(pin, platformKey());
  if (want === null) throw new Error(`t3-pin.json (${pin.tag}) pins no server release archive: this OpenBots needs one (npm run t3:bump writes it)`);
  return want;
}

/**
 * The runtime of the pinned archive `want` from the archive at `file` (already checked by the
 * caller or checked here again by extractArchive): unpacked next to the runtimes, moved into place.
 */
function installFromArchive(layout, file, want, { compat, glibc, patchelf, log }) {
  const staging = extractArchive(file, want, layout.runtimeDir);
  try {
    return installRuntime({ layout, pkgDir: staging, version: serverVersion(want.tag), compat, glibc, patchelf, sha256: want.sha256, move: true, log });
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

/**
 * `openbots setup`, `openbots update` and `npm run setup`: the pinned server's runtime installed
 * under `layout` (downloaded once into the shared cache unless `offline`, a file a person supplied,
 * is given; glibc and patchelf fetched on an old glibc), checked by its `--version` trial.
 * `{ dir, binary, version, installed }`; `installed` false when it was there already.
 */
export async function installServerRuntime(layout, { pin = readPin(), offline = null, cache = cacheDir(), log = () => {}, fetchImpl, onProgress = () => {}, quiet = false } = {}) {
  const want = requireArchivePin(pin);
  const compat = glibcTooOld();
  const glibc = compat ? ensureGlibc(layout, log, { quiet }) : null;
  const version = serverVersion(want.tag);
  const present = installedRuntime({ layout, version, compat, glibc, sha256: want.sha256 });
  if (present !== null && offline === null) return { ...present, version, installed: false };
  const file = await ensureServerArchive(want, { offline, cache, fetchImpl, log, onProgress });
  if (present !== null) return { ...present, version, installed: false };
  return { ...installFromArchive(layout, file, want, { compat, glibc, patchelf: () => ensurePatchelf(layout, log, { quiet }), log }), version, installed: true };
}

/**
 * Whether the pinned server's runtime is installed under `layout`, for `setup --check` (reads only:
 * the glibc copy's expected place, nothing fetched). `{ version, installed, dir }`.
 */
export function serverRuntimeStatus(layout, { pin = readPin() } = {}) {
  const want = requireArchivePin(pin);
  const version = t3Version(pin);
  const compat = glibcTooOld();
  const glibc = compat ? (process.env.OPEN_BOTS_GLIBC_DIR ? path.resolve(process.env.OPEN_BOTS_GLIBC_DIR) : path.join(layout.compatDir, `glibc-bookworm-${process.arch}`)) : null;
  const present = installedRuntime({ layout, version, compat, glibc, sha256: want.sha256 });
  return { version, installed: present !== null, dir: present?.dir ?? null };
}

/**
 * The command that runs T3 Code here, plus the environment it needs. Never downloads: a pinned
 * archive's runtime is installed from the download cache at most (a new state dir, a pruned
 * runtime), and a missing one is an error naming the command that downloads it.
 */
export function resolveT3(layout, log = () => {}, { pin = readPin(), cache = cacheDir() } = {}) {
  const version = t3Version(pin);
  const want = requireArchivePin(pin);
  const compat = glibcTooOld();
  const glibc = compat ? ensureGlibc(layout, log, { offline: true }) : null;
  let runtime = installedRuntime({ layout, version, compat, glibc, sha256: want.sha256 });
  if (runtime === null) {
    privateServerCache(cache, { create: false });
    const file = cachedArchive(want, cache);
    if (!fs.existsSync(file)) throw new Error(`the chat server ${version} isn't installed for this OpenBots yet: ${setupHint(layout)}`);
    try {
      runtime = installFromArchive(layout, file, want, { compat, glibc, patchelf: () => ensurePatchelf(layout, log, { offline: true }), log });
    } catch (error) {
      throw new Error(`${error.message}; ${setupHint(layout)}`);
    }
  }
  // T3's own runtime launcher sets NODE_PATH to the bundled node_modules. Every T3 process (the
  // server, its CLI) runs with the dedicated $HOME, so every provider process it starts does too
  // (FOUNDATION.md §11h): their wrappers' state, caches, telemetry and first-run setup land there,
  // and T3's own reads of ~/.claude.json and ~/.codex/auth.json find nothing.
  const home = ensureServerHome(layout);
  return { command: path.join(runtime.dir, runtime.binary), version, env: { NODE_PATH: path.join(runtime.dir, "node_modules"), ...(home === null ? {} : { HOME: home }), ...SERVER_ENV } };
}

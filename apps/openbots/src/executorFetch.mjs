// The managed Executor from its own GitHub release: the archive executor.sh's install.sh fetches
// (`executor-<version>-<platform>-<arch>.tgz` beside the release's SHA256SUMS), pinned by sha256
// in executor-pin.json the way t3-pin.json pins the chat server (serverFetch.mjs):
//
//   { "version": "2.0.0-beta.87", "sumsSha256": "<sha256 of SHA256SUMS>",
//     "archives": { "linux-x64": { "sha256": "…", "size": 135029601 }, "darwin-arm64": { "sha256": "…" } } }
//
// A launcher's start (apps are on by default), `POST /v1/executor/turn-on` and `openbots executor start` call
// `ensureExecutorRuntime`: an installed runtime that matches the pin is used as it is; otherwise the
// archive comes from the download cache ($OPEN_BOTS_CACHE_DIR/executor/<sha256>.tgz, checked whole),
// else from OPEN_BOTS_EXECUTOR_ARCHIVE (a file, checked against the same pin), else the release:
// its SHA256SUMS first (its own sha256 must be the pin's, and its line for this archive the pinned
// one), then the archive, streamed at most its pinned size and checked (size, then sha256) before
// anything reads it. It is unpacked from the same open fd into a staging dir (no links, no
// owners), its `executor --version` must say the pinned version, and only then is it renamed into
// <state>/executor/runtime/<version>-<platform>/. Any failure removes what it made: a bad checksum
// installs nothing.
//
// One install at a time per state dir (research 32): every ensure holds <state>/executor/run/
// install.lock (lock.mjs) and checks again under it, so a process that waited for another's
// install finds it installed and uses it, relaying that process's download progress meanwhile.
// What a killed install left is swept by the next one under the lock: every staging dir (only a
// holder makes one), and a download temp file in the shared cache whose writer's pid is gone
// (downloadTemp.mjs; a stopped launcher's own exit removes its temp file before that).
import { spawn } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { childReason } from "./childReason.mjs";
import { cacheDir, fetchHttps, openHttps } from "./compatFetch.mjs";
import { childAnswer } from "./control/childAnswer.mjs";
import { rethrowWithProxyNote } from "./downloadFetch.mjs";
import { downloadTemp, dropTemp, sweepDeadTemps } from "./downloadTemp.mjs";
import { compatTrial, patchExecutorTreeAside } from "./executorCompat.mjs";
import { firstLink } from "./install.mjs";
import { withLock } from "./lock.mjs";
import { APP_DIR, REPO_ROOT } from "./paths.mjs";
import { parseSums, platformKey, requirePrivateDir, SERVER_PLATFORM_KEYS } from "./serverFetch.mjs";
import { StatusError } from "./statusWords.mjs";

export const EXECUTOR_RELEASES = "https://github.com/UsefulSoftwareCo/executor/releases/download";
export const EXECUTOR_PIN_FILE = "executor-pin.json";
/** Every pin names these (a release without one fails `executorPinFromSums`); darwin-x64 when listed. */
export const EXECUTOR_PLATFORMS = Object.freeze(["linux-x64", "linux-arm64", "darwin-arm64"]);
export const OPTIONAL_EXECUTOR_PLATFORMS = Object.freeze(["darwin-x64"]);
/** The most an archive whose pin has no size may be (linux-x64 was 186 MB at 2.0.0-beta.18). */
export const MAX_EXECUTOR_ARCHIVE_BYTES = 768 * 1024 * 1024;
/** The most a download may take (openHttps' timeout covers its body too). */
export const DOWNLOAD_TIMEOUT_MS = 30 * 60_000;
/** How long an ensure waits for another process's install: its download, then unpack and trial. */
export const INSTALL_WAIT_MS = DOWNLOAD_TIMEOUT_MS + 5 * 60_000;
const SHA256 = /^[0-9a-f]{64}$/;
const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/;
const STAMP = ".openbots-runtime.json";

export const isExecutorVersion = (version) => typeof version === "string" && version.length <= 64 && VERSION.test(version) && !version.includes("..");
export const executorArchiveName = (version, key) => `executor-${version}-${key}.tgz`;
export const executorReleaseUrl = (version) => `${EXECUTOR_RELEASES}/executor@${version}`;

/** The pin this launcher carries: the package's own executor-pin.json, else the checkout's. */
export function executorPinFile(appDir = APP_DIR, repoRoot = REPO_ROOT) {
  const packaged = path.join(appDir, EXECUTOR_PIN_FILE);
  return fs.existsSync(packaged) ? packaged : path.join(repoRoot, EXECUTOR_PIN_FILE);
}

export function readExecutorPin(file = executorPinFile()) {
  let pin;
  try {
    pin = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`${file} can't be read (${error.code ?? error.message}): this copy of OpenBots is incomplete`);
  }
  if (!isExecutorVersion(pin?.version)) throw new Error(`${file} names no Executor release`);
  if (!SHA256.test(String(pin.sumsSha256 ?? ""))) throw new Error(`${file} has no sumsSha256`);
  return pin;
}

/** executor-pin.json for `version` from its release's SHA256SUMS (the file's own sha256 and each platform's line). */
export function executorPinFromSums(version, text, { pinnedAt = new Date().toISOString().slice(0, 10) } = {}) {
  if (!isExecutorVersion(version)) throw new Error(`${JSON.stringify(version)} isn't an Executor version`);
  const sums = parseExecutorSums(text);
  const missing = EXECUTOR_PLATFORMS.filter((key) => !sums.has(executorArchiveName(version, key)));
  if (missing.length > 0) throw new Error(`Executor ${version}'s SHA256SUMS has no archive for ${missing.join(", ")}`);
  const archives = {};
  for (const key of [...EXECUTOR_PLATFORMS, ...OPTIONAL_EXECUTOR_PLATFORMS]) {
    const sha256 = sums.get(executorArchiveName(version, key));
    if (sha256) archives[key] = { sha256 };
  }
  return { version, pinnedAt, sumsSha256: crypto.createHash("sha256").update(String(text)).digest("hex"), archives };
}

/** SHA256SUMS as executor.sh writes it (`<sha256>  ./<file>`) or plain sha256sum: `Map<name, sha256>`. */
export function parseExecutorSums(text) {
  return parseSums(
    String(text)
      .split("\n")
      .map((line) => line.replace(/^([0-9a-f]{64}) ([ *])\.\//, "$1 $2"))
      .join("\n"),
  );
}

/** This platform's pinned archive `{ version, key, name, url, sumsUrl, sumsSha256, sha256, size }`. */
export function executorArchivePin(pin, key = platformKey()) {
  if (!isExecutorVersion(pin?.version)) throw new Error("executor-pin.json names no Executor release");
  if (!SERVER_PLATFORM_KEYS.includes(key)) throw new Error(`${JSON.stringify(key)} isn't a platform Executor is built for`);
  const archive = pin.archives?.[key];
  if (archive === undefined) throw new Error(`Executor has no build for ${key}`);
  if (!SHA256.test(String(archive?.sha256 ?? ""))) throw new Error(`executor-pin.json's ${key} archive has no sha256`);
  const size = archive.size ?? null;
  if (size !== null && !(Number.isSafeInteger(size) && size > 0)) throw new Error(`executor-pin.json's ${key} archive size isn't a byte count`);
  const name = executorArchiveName(pin.version, key);
  const base = executorReleaseUrl(pin.version);
  return { version: pin.version, key, name, url: `${base}/${name}`, sumsUrl: `${base}/SHA256SUMS`, sumsSha256: pin.sumsSha256, sha256: archive.sha256, size };
}

/**
 * Where a managed Executor runtime is installed under the state root; `compat` (a glibc dir): the
 * copy patched to load OpenBots' own system libraries (executorCompat.mjs), in its own dir.
 */
const executorBase = (paths) => paths.executorDir ?? path.join(paths.root, "executor");
export const executorRuntimeDir = (paths, want, compat = null) => path.join(executorBase(paths), "runtime", `${want.version}-${want.key}${compat ? "-glibc-compat" : ""}`);
const binaryName = (want) => (want.key.startsWith("win32-") ? "executor.exe" : "executor");
const stampOf = (want, compat = null) => JSON.stringify({ version: want.version, key: want.key, sha256: want.sha256, ...(compat ? { glibc: compat } : {}) });

/** The installed runtime `{ dir, binary, version, compat }` when it is the pinned one (patched for `compat`, a glibc dir, when given), else null. */
export function installedExecutorRuntime(paths, want, compat = null) {
  const dir = executorRuntimeDir(paths, want, compat);
  let stamp;
  try {
    stamp = fs.readFileSync(path.join(dir, STAMP), "utf8");
  } catch {
    return null;
  }
  const binary = path.join(dir, binaryName(want));
  return stamp === stampOf(want, compat) && fs.statSync(binary, { throwIfNoEntry: false })?.isFile() ? { dir, binary, version: want.version, compat } : null;
}

/** One read of the open `fd` at `at`, off this thread. */
const readAt = (fd, chunk, at) => new Promise((resolve, reject) => fs.read(fd, chunk, 0, chunk.length, at, (error, read) => (error ? reject(error) : resolve(read))));

/**
 * Throws unless the open `fd` is the pinned archive: its size first (a truncated download), then its
 * sha256. Read a chunk at a time off this thread: the archive is over 100 MB, and the launcher
 * checks it while it serves its API.
 */
async function checkFd(fd, label, want) {
  const size = fs.fstatSync(fd).size;
  if (want.size !== null && size !== want.size) throw new Error(`${label} is ${size} bytes, the pinned ${want.name} is ${want.size}: a truncated download or another file`);
  if (want.size === null && size > MAX_EXECUTOR_ARCHIVE_BYTES) throw new Error(`${label} is ${size} bytes, more than an Executor archive can be`);
  const hash = crypto.createHash("sha256");
  const chunk = Buffer.alloc(1024 * 1024);
  for (let at = 0; ; ) {
    const read = await readAt(fd, chunk, at);
    if (read === 0) break;
    hash.update(chunk.subarray(0, read));
    at += read;
  }
  const got = hash.digest("hex");
  if (got !== want.sha256) throw new StatusError("HASH_MISMATCH", `${label} has sha256 ${got.slice(0, 16)}…, not the pinned ${want.sha256.slice(0, 16)}… of ${want.name}`);
}

/** Throws unless `file` is the pinned archive. */
export async function checkExecutorArchive(file, want) {
  const fd = fs.openSync(file, "r");
  try {
    await checkFd(fd, file, want);
  } finally {
    fs.closeSync(fd);
  }
}

/** The release's SHA256SUMS, checked: its own sha256 is the pin's and it lists this archive with the pinned sha256. */
export async function checkReleaseSums(want, { fetchImpl } = {}) {
  const { status, buffer } = await fetchHttps(want.sumsUrl, { fetchImpl, maxBytes: 64 * 1024 });
  if (buffer === null) throw new Error(`${want.sumsUrl}: HTTP ${status}`);
  const got = crypto.createHash("sha256").update(buffer).digest("hex");
  if (got !== want.sumsSha256) rethrowWithProxyNote(new StatusError("HASH_MISMATCH", `Executor ${want.version}'s SHA256SUMS has sha256 ${got.slice(0, 16)}…, not the pinned ${want.sumsSha256.slice(0, 16)}…`), want.sumsUrl);
  const listed = parseExecutorSums(buffer.toString("utf8")).get(want.name);
  if (listed !== want.sha256) throw new StatusError("HASH_MISMATCH", `Executor ${want.version}'s SHA256SUMS ${listed ? "lists another sha256 for" : "doesn't list"} ${want.name}`);
}

/**
 * Downloads the pinned archive to `dest` (https only, at most its pinned size, through a temp file
 * beside it), checks it whole, then renames it into place. `onBytes(done, total)` as it streams.
 */
export async function downloadExecutorArchive(want, dest, { fetchImpl, onBytes = () => {}, timeoutMs = DOWNLOAD_TIMEOUT_MS } = {}) {
  const max = want.size ?? MAX_EXECUTOR_ARCHIVE_BYTES;
  const tmp = downloadTemp(dest);
  try {
    const { response } = await openHttps(want.url, { fetchImpl, timeoutMs });
    if (!response.ok) throw new Error(`${want.url}: HTTP ${response.status}`);
    const declared = Number(response.headers?.get?.("content-length") ?? NaN);
    if (Number.isFinite(declared) && declared > max) rethrowWithProxyNote(new Error(`${want.url} is ${declared} bytes, more than the pinned ${max}`), want.url);
    const total = want.size ?? (Number.isFinite(declared) ? declared : null);
    const out = fs.openSync(tmp, "w", 0o600);
    let size = 0;
    try {
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > max) {
          await reader.cancel().catch(() => {});
          rethrowWithProxyNote(new Error(`${want.url} is more than the pinned ${max} bytes`), want.url);
        }
        fs.writeSync(out, value);
        onBytes(size, total);
      }
    } finally {
      fs.closeSync(out);
    }
    try {
      await checkExecutorArchive(tmp, want);
    } catch (error) {
      rethrowWithProxyNote(error, want.url);
    }
    fs.renameSync(tmp, dest);
    return dest;
  } finally {
    dropTemp(tmp);
  }
}

/** downloadExecutorArchive's temp name for `<sha256>.tgz` (downloadTemp.mjs); group 1 is the writer's pid. */
const DOWNLOAD_TEMP = /^[0-9a-f]{64}\.tgz\.tmp-(\d+)-\d+$/;

/**
 * Download temp files a killed download left in the shared cache: their writer's pid is gone.
 * Never by age: another state dir's live download (or one paused by a sleeping laptop) stays.
 */
function sweepDownloads(dir) {
  try {
    requirePrivateDir(dir, { create: false });
  } catch {
    return; // ensureArchive says what is wrong with it when it needs the cache
  }
  sweepDeadTemps(dir, DOWNLOAD_TEMP);
}

/** The pinned archive in the private download cache: a cached copy checked, else OPEN_BOTS_EXECUTOR_ARCHIVE, else downloaded (sums first). */
async function ensureArchive(want, { cache, fetchImpl, offline, onBytes, log }) {
  requirePrivateDir(cache, { create: true });
  const dir = path.join(cache, "executor");
  requirePrivateDir(dir, { create: true });
  const cached = path.join(dir, `${want.sha256}.tgz`);
  if (offline) {
    await checkExecutorArchive(offline, want);
    return offline;
  }
  if (fs.existsSync(cached)) {
    try {
      await checkExecutorArchive(cached, want);
      return cached;
    } catch (error) {
      log(`the cached Executor archive is damaged (${error.message}): downloading it again`);
      fs.rmSync(cached, { force: true });
    }
  }
  await checkReleaseSums(want, { fetchImpl });
  log(`downloading Executor ${want.version} for ${want.key}${want.size ? ` (${Math.round(want.size / 1048576)} MB)` : ""}, pinned by sha256`);
  return downloadExecutorArchive(want, cached, { fetchImpl, onBytes });
}

/** `tar` reading the archive from `fd`, without holding this process up: spawnSync's `{ status, signal, stderr, error }`. */
const untarFrom = (fd, staging) =>
  new Promise((resolve) => {
    let stderr = "";
    let child;
    try {
      child = spawn("tar", ["-xzf", "-", "-C", staging, "--strip-components=1", "--no-same-owner"], { stdio: [fd, "ignore", "pipe"] });
    } catch (error) {
      resolve({ status: null, signal: null, stderr: "", error });
      return;
    }
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      if (stderr.length < 4096) stderr += chunk;
    });
    child.on("error", (error) => resolve({ status: null, signal: null, stderr, error }));
    child.on("close", (status, signal) => resolve({ status, signal, stderr }));
  });

/**
 * Unpacks the checked archive (from one open fd, so tar reads the bytes that were checked) into a
 * staging dir under `parent`. The launcher gets apps ready as it starts, in the process that
 * serves its API: the unpack runs beside it, so the API answers meanwhile (a first `openbots
 * setup` waited 11 s on it).
 */
async function unpack(file, want, parent) {
  const fd = fs.openSync(file, "r");
  const staging = fs.mkdtempSync(path.join(parent, ".executor-staging-"));
  try {
    await checkFd(fd, file, want);
    const untar = await untarFrom(fd, staging);
    if (untar.status !== 0) throw new Error(`the Executor archive ${want.name} doesn't unpack: ${childReason("tar", untar)}`);
    const link = firstLink(staging);
    if (link) throw new Error(`the Executor archive holds a symbolic link (${path.relative(staging, link)}); refusing it`);
    if (!fs.statSync(path.join(staging, binaryName(want)), { throwIfNoEntry: false })?.isFile()) throw new Error(`the Executor archive ${want.name} has no executable`);
    return staging;
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw error;
  } finally {
    fs.closeSync(fd);
  }
}

/** `executor --version` must print `executor v<version>` (install.sh's trial): it runs on this computer. Awaited: the launcher's API answers meanwhile. */
async function trialRun(binary, want) {
  const run = await childAnswer(binary, ["--version"], { timeout: 30_000, env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", DO_NOT_TRACK: "1", EXECUTOR_DISABLE_ANALYTICS: "1", EXECUTOR_NO_UPDATE_CHECK: "1" } });
  const said = String(run.stdout ?? "").trim();
  if (said !== `executor v${want.version}`) throw new Error(`Executor ${want.version} didn't start on this computer${run.stderr ? `: ${String(run.stderr).trim().split("\n")[0].slice(0, 200)}` : ""}`);
}

/**
 * The pinned Executor runtime for this state root, installed if it isn't: `{ dir, binary, version, compat, installed }`.
 * `onProgress({ phase: "download" | "unpack" | "check", percent })` (percent of the download, 0-100).
 * `compat` (`{ glibc, patchelf }`, executorCompat.mjs `compatTools`): a system too old for it; the
 * checked release's executables are patched in the staging dir to load that glibc, then tried.
 * Another process installing into this state dir is waited for, up to `waitMs`; meanwhile its
 * download's percent comes through `onProgress` and `log` says whose it is.
 */
export async function ensureExecutorRuntime(
  paths,
  { pin = readExecutorPin(), key = platformKey(), cache = cacheDir(), fetchImpl, offline = process.env.OPEN_BOTS_EXECUTOR_ARCHIVE || null, onProgress = () => {}, log = () => {}, compat = null, patchTree = patchExecutorTreeAside, trial = compat ? compatTrial : trialRun, waitMs = INSTALL_WAIT_MS } = {},
) {
  const want = executorArchivePin(pin, key);
  const runDir = path.join(executorBase(paths), "run");
  fs.mkdirSync(runDir, { recursive: true, mode: 0o700 });
  let relay = null;
  try {
    return await withLock(
      path.join(runDir, "install.lock"),
      () => {
        clearInterval(relay);
        return installUnlocked(paths, want, { cache, fetchImpl, offline, onProgress, log, compat, patchTree, trial });
      },
      {
        timeoutMs: waitMs,
        onWait: (pid) => {
          log(`waiting for another OpenBots process (pid ${pid ?? "?"}) getting Executor ready`);
          relay = setInterval(() => {
            const percent = downloadPercent(cache, want, pid);
            if (percent !== null) onProgress({ phase: "download", percent });
          }, 1000);
        },
      },
    );
  } finally {
    clearInterval(relay);
  }
}

/** How far `pid`'s download of the pinned archive is, from its temp file in the cache (99 at most: it is checked next), or null. */
function downloadPercent(cache, want, pid) {
  if (want.size === null || pid === null) return null;
  const dir = path.join(cache, "executor");
  const prefix = `${want.sha256}.tgz.tmp-${pid}-`;
  let size = null;
  try {
    for (const name of fs.readdirSync(dir)) {
      if (name.startsWith(prefix)) size = Math.max(size ?? 0, fs.statSync(path.join(dir, name), { throwIfNoEntry: false })?.size ?? 0);
    }
  } catch {
    return null;
  }
  return size === null ? null : Math.min(99, Math.floor((size / want.size) * 100));
}

/** The runtime dir the last start ran (<run>/sidecar.json), or null: it may be running, so it stays. */
function lastStartedDir(paths) {
  try {
    const dir = JSON.parse(fs.readFileSync(path.join(executorBase(paths), "run", "sidecar.json"), "utf8")).runtime?.dir;
    return typeof dir === "string" ? path.resolve(dir) : null;
  } catch {
    return null;
  }
}

/** `ensureExecutorRuntime` under install.lock: checked again first, so a waiter takes the install it waited for. */
async function installUnlocked(paths, want, { cache, fetchImpl, offline, onProgress, log, compat, patchTree, trial }) {
  const target = executorRuntimeDir(paths, want, compat?.glibc ?? null);
  const parent = path.dirname(target);
  // Only an install.lock holder makes a staging dir, and this is the holder: each one is a killed install's.
  for (const name of fs.existsSync(parent) ? fs.readdirSync(parent) : []) {
    if (name.startsWith(".executor-staging-")) fs.rmSync(path.join(parent, name), { recursive: true, force: true });
  }
  sweepDownloads(path.join(cache, "executor"));
  const present = installedExecutorRuntime(paths, want, compat?.glibc ?? null);
  if (present) return { ...present, installed: false };
  onProgress({ phase: "download", percent: 0 });
  const archive = await ensureArchive(want, {
    cache,
    fetchImpl,
    offline: offline ? path.resolve(offline) : null,
    log,
    onBytes: (done, total) => {
      if (total) onProgress({ phase: "download", percent: Math.min(100, Math.floor((done / total) * 100)) });
    },
  });
  onProgress({ phase: "unpack", percent: 100 });
  fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
  const staging = await unpack(archive, want, parent);
  try {
    onProgress({ phase: "check", percent: 100 });
    if (compat) {
      const patched = await patchTree(staging, compat);
      log(`pointed ${patched.length} of Executor's programs at OpenBots' own system libraries (${compat.glibc})`);
    }
    await trial(path.join(staging, binaryName(want)), want);
    fs.writeFileSync(path.join(staging, STAMP), stampOf(want, compat?.glibc ?? null), { mode: 0o600 });
    fs.rmSync(target, { recursive: true, force: true });
    fs.renameSync(staging, target);
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw error;
  }
  // Older runtimes go (one version is kept per state root), but not the one the last start ran.
  const running = lastStartedDir(paths);
  for (const name of fs.readdirSync(parent)) {
    const dir = path.join(parent, name);
    if (name !== path.basename(target) && !name.startsWith(".") && dir !== running) fs.rmSync(dir, { recursive: true, force: true });
  }
  log(`installed Executor ${want.version} in ${target}`);
  return { dir: target, binary: path.join(target, binaryName(want)), version: want.version, compat: compat?.glibc ?? null, installed: true };
}

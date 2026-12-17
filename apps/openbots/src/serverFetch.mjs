// The chat server from T3's own GitHub release archive (docs/hld/t3-runtime-fetch.md): the archive
// install.sh fetches (vendor/t3code/scripts/install.sh `stem`, `base_url`), pinned by sha256 in
// t3-pin.json's `server` block, which `npm run t3:bump` writes from the release's SHA256SUMS:
//
//   "server": { "sumsSha256": "<sha256 of SHA256SUMS>",
//               "archives": { "linux-x64": { "sha256": "…", "size": 93670293 }, "darwin-arm64": { "sha256": "…" } } }
//
// A pinned archive is checked whole (size, then sha256) before anything reads it, cached by sha256
// in $OPEN_BOTS_CACHE_DIR (else $XDG_CACHE_HOME/openbots, else ~/.cache/openbots: compatFetch's
// cacheDir) so reinstalls and new worktrees on one machine are offline, and unpacked into a
// staging dir that runtime.mjs installRuntime copies as its `pkgDir`. Downloads happen in
// `openbots setup`, `openbots update`, the checkout's `npm run setup` and the bump only; the
// runtime at start (runtime.mjs resolveT3) never downloads. Offline:
// OPEN_BOTS_SERVER_ARCHIVE=<file> or `openbots setup --server-archive <file>`, checked against the
// same pin (as OPEN_BOTS_GLIBC_DIR stands in for compatFetch's glibc).
import { spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { childReason } from "./childReason.mjs";
import { cacheDir, fetchHttps, openHttps } from "./compatFetch.mjs";
import { rethrowWithProxyNote } from "./downloadFetch.mjs";
import { downloadTemp, dropTemp, sweepDeadTemps } from "./downloadTemp.mjs";
import { firstLink } from "./install.mjs";
import { APP_DIR, REPO_ROOT } from "./paths.mjs";
import { StatusError } from "./statusWords.mjs";

export const SERVER_RELEASES = "https://github.com/pingdotgg/t3code/releases/download";
/** Every bump pins these (a release missing one fails it); darwin-x64 too while upstream builds it. */
export const SERVER_PLATFORMS = Object.freeze(["linux-x64", "linux-arm64", "darwin-arm64"]);
export const OPTIONAL_SERVER_PLATFORMS = Object.freeze(["darwin-x64"]);
export const PIN_FILE = "t3-pin.json";
const MAX_SUMS_BYTES = 64 * 1024;
/** The most an archive whose pin has no size may be (linux-x64 was 94 MB at .3348). */
export const MAX_ARCHIVE_BYTES = 1024 * 1024 * 1024;
const SHA256 = /^[0-9a-f]{64}$/;
const TAG = /^v\d+\.\d+\.\d+(-[0-9A-Za-z.]+)*$/;
/** Every `<os>-<arch>` a pin may name (install.sh's platforms, plus win32): nothing else reaches a URL or a path. */
export const SERVER_PLATFORM_KEYS = Object.freeze(["linux-x64", "linux-arm64", "darwin-arm64", "darwin-x64", "win32-x64", "win32-arm64"]);
/** A release tag: `v<semver>` with dot-separated prerelease parts, nothing that can climb a URL or a path. */
export const isReleaseTag = (tag) => typeof tag === "string" && tag.length <= 80 && TAG.test(tag) && !tag.includes("..");

/** `<platform>-<arch>`, the release's spelling (install.sh: darwin|linux, x64|arm64). */
export const platformKey = ({ platform = process.platform, arch = process.arch } = {}) => `${platform}-${arch}`;
/** The server's version for a tag (`v0.1.1-nightly.…` → `0.1.1-nightly.…`), as runtime keys spell it. */
export const serverVersion = (tag) => String(tag).replace(/^v/, "");
export const archiveName = (tag, key) => `t3-${serverVersion(tag)}-${key}.tar.gz`;
export const archiveUrl = (tag, key) => `${SERVER_RELEASES}/${tag}/${archiveName(tag, key)}`;
export const sumsUrl = (tag) => `${SERVER_RELEASES}/${tag}/SHA256SUMS`;

/** The pin this launcher carries: the package's own t3-pin.json, else the checkout's. */
export function pinFile(appDir = APP_DIR, repoRoot = REPO_ROOT) {
  const packaged = path.join(appDir, PIN_FILE);
  return fs.existsSync(packaged) ? packaged : path.join(repoRoot, PIN_FILE);
}

export function readPin(file = pinFile()) {
  let pin;
  try {
    pin = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`${file} can't be read (${error.code ?? error.message}): this copy of OpenBots is incomplete`);
  }
  if (!isReleaseTag(pin?.tag)) throw new Error(`${file} names no server release`);
  return pin;
}

/** SHA256SUMS as `Map<name, sha256>` (sha256sum's format, text or binary mode). A malformed line or a name twice is refused. */
export function parseSums(text) {
  const sums = new Map();
  for (const [index, line] of String(text).split("\n").entries()) {
    if (line.trim() === "") continue;
    const match = /^([0-9a-f]{64}) [ *]([^\s/\\]+)$/.exec(line.replace(/\r$/, ""));
    if (!match) throw new Error(`SHA256SUMS line ${index + 1} isn't "<sha256>  <file>"`);
    if (sums.has(match[2])) throw new Error(`SHA256SUMS lists ${match[2]} twice`);
    sums.set(match[2], match[1]);
  }
  if (sums.size === 0) throw new Error("SHA256SUMS lists no files");
  return sums;
}

/**
 * t3-pin.json's `server` block for `tag` from its release's SHA256SUMS: the file's own sha256 and
 * each platform's archive line. Every SERVER_PLATFORMS archive must be listed (a bump must not
 * strand a platform silently); OPTIONAL_SERVER_PLATFORMS are pinned when listed.
 */
export function serverBlockFromSums(tag, text) {
  if (!isReleaseTag(tag)) throw new Error(`${JSON.stringify(tag)} isn't a release tag`);
  const sums = parseSums(text);
  const missing = SERVER_PLATFORMS.filter((key) => !sums.has(archiveName(tag, key)));
  if (missing.length > 0) throw new Error(`the ${tag} release's SHA256SUMS has no archive for ${missing.join(", ")}`);
  const archives = {};
  for (const key of [...SERVER_PLATFORMS, ...OPTIONAL_SERVER_PLATFORMS]) {
    const sha256 = sums.get(archiveName(tag, key));
    if (sha256) archives[key] = { sha256 };
  }
  return { sumsSha256: sha256OfBuffer(Buffer.from(String(text))), archives };
}

/**
 * This platform's pinned archive: `{ tag, key, name, url, sha256, size }` (`size` null when the
 * pin has none), or null for a pin without a `server` block (one from before T3 .3203: the npm
 * platform package). A malformed block, or one without this platform, is an error.
 */
export function serverArchivePin(pin, key = platformKey()) {
  if (pin?.server === undefined) return null;
  // Every path, update's release pin included: the tag and key build the URL and the runtime's dir.
  if (!isReleaseTag(pin.tag)) throw new Error(`t3-pin.json's tag ${JSON.stringify(pin.tag)} isn't a release tag`);
  if (!SERVER_PLATFORM_KEYS.includes(key)) throw new Error(`${JSON.stringify(key)} isn't a platform a chat server is built for`);
  const archive = pin.server?.archives?.[key];
  if (archive === undefined) {
    const pinned = Object.keys(pin.server?.archives ?? {});
    throw new Error(`this release of OpenBots has no chat server for ${key} (it pins ${pinned.join(", ") || "none"})`);
  }
  if (!SHA256.test(String(archive?.sha256 ?? ""))) throw new Error(`t3-pin.json's ${key} archive has no sha256`);
  const size = archive.size ?? null;
  if (size !== null && !(Number.isSafeInteger(size) && size > 0)) throw new Error(`t3-pin.json's ${key} archive size ${JSON.stringify(size)} isn't a byte count`);
  return { tag: pin.tag, key, name: archiveName(pin.tag, key), url: archiveUrl(pin.tag, key), sha256: archive.sha256, size };
}

/** Where a pinned archive is kept between installs, worktrees and state dirs: named by its sha256. */
export const cachedArchive = (want, cache = cacheDir()) => path.join(cache, "server", `${want.sha256}.tar.gz`);

/**
 * Throws one plain line unless `dir` is a folder (not a link) this user owns and nobody else can
 * enter (0700): another user who could write the download cache could swap a checked archive
 * (security review LOW 2). `create` makes a missing one 0700; otherwise a missing one is fine.
 */
export function requirePrivateDir(dir, { create }) {
  let stat = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (stat === undefined) {
    if (!create) return;
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.chmodSync(dir, 0o700);
    stat = fs.lstatSync(dir);
  }
  const uid = process.getuid?.();
  const notOwn = !stat.isDirectory() ? "isn't a folder" : uid !== undefined && stat.uid !== uid ? `belongs to another user (uid ${stat.uid})` : null;
  if (notOwn !== null) throw new StatusError("CACHE_NOT_PRIVATE", `the download cache ${dir} ${notOwn}: set OPEN_BOTS_CACHE_DIR to a folder of your own, then run the command again`);
  // Open to others: the one fix is its mode, and `start` and `setup` both say so (never "run setup").
  if ((stat.mode & 0o077) !== 0) throw new StatusError("CACHE_NOT_PRIVATE", `the download cache ${dir} is open to others (mode ${(stat.mode & 0o777).toString(8)}), so a checked download kept there could be swapped: run \`chmod 700 ${dir}\`, then run the command again`);
}

/** The cache and its server/ dir, both checked private (made 0700 when `create` and missing). Returns server/. */
export function privateServerCache(cache = cacheDir(), { create = true } = {}) {
  requirePrivateDir(cache, { create });
  const server = path.join(cache, "server");
  requirePrivateDir(server, { create });
  return server;
}

const sha256OfBuffer = (buffer) => crypto.createHash("sha256").update(buffer).digest("hex");

/** The sha256 of an open file, read in 1 MB chunks at explicit offsets (the fd's own offset stays at 0). */
function sha256OfFd(fd) {
  const hash = crypto.createHash("sha256");
  const chunk = Buffer.alloc(1024 * 1024);
  for (let at = 0; ; ) {
    const read = fs.readSync(fd, chunk, 0, chunk.length, at);
    if (read === 0) break;
    hash.update(chunk.subarray(0, read));
    at += read;
  }
  return hash.digest("hex");
}

/** Throws unless the open file `fd` (named `file` in messages) is the pinned archive `want`. */
function checkArchiveFd(fd, file, want) {
  const size = fs.fstatSync(fd).size;
  if (want.size !== null && want.size !== undefined && size !== want.size) {
    throw new Error(`${file} is ${size} bytes, the pinned ${want.name} is ${want.size}: a truncated download or another file`);
  }
  if (want.size == null && size > MAX_ARCHIVE_BYTES) throw new Error(`${file} is ${size} bytes, more than a server archive can be`);
  const got = sha256OfFd(fd);
  if (got !== want.sha256) throw new StatusError("HASH_MISMATCH", `${file} has sha256 ${got.slice(0, 16)}…, not the pinned ${want.sha256.slice(0, 16)}… of ${want.name}`);
}

/** Throws unless `file` is the pinned archive `want` (`{ name, sha256, size }`): its size first (a truncated download), then its sha256. */
export function checkArchiveFile(file, want) {
  const fd = openArchive(file);
  try {
    checkArchiveFd(fd, file, want);
  } finally {
    fs.closeSync(fd);
  }
}

function openArchive(file) {
  try {
    return fs.openSync(file, "r");
  } catch (error) {
    throw new Error(`${file}: ${error.code === "ENOENT" ? "no such file" : error.message}`);
  }
}

/** The release's SHA256SUMS (small), as text. */
export async function fetchSums(tag, { fetchImpl } = {}) {
  const { status, buffer } = await fetchHttps(sumsUrl(tag), { fetchImpl, maxBytes: MAX_SUMS_BYTES });
  if (buffer === null) throw new Error(`${sumsUrl(tag)}: HTTP ${status}${status === 404 ? " (this release has no archives: T3 before .3203 shipped the server on npm only)" : ""}`); // t3-copy-ok: the bump's message, for a contributor
  return buffer.toString("utf8");
}

/**
 * Downloads the pinned archive `want` to `dest` (https only, redirects included; streamed to a
 * temp file beside it, at most its pinned size), checks it whole, then renames it into place.
 * Nothing is left at `dest` unless it is the pinned file.
 */
export async function downloadArchive(want, dest, { fetchImpl, log = () => {}, onProgress = () => {}, timeoutMs = 30 * 60_000 } = {}) {
  const max = want.size ?? MAX_ARCHIVE_BYTES;
  fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
  const tmp = downloadTemp(dest);
  try {
    const { response } = await openHttps(want.url, { fetchImpl, timeoutMs });
    if (!response.ok) throw new Error(`${want.url}: HTTP ${response.status}`);
    const declared = Number(response.headers?.get?.("content-length") ?? NaN);
    if (Number.isFinite(declared) && declared > max) rethrowWithProxyNote(new Error(`${want.url} is ${declared} bytes, more than the pinned ${max}`), want.url);
    log(`downloading the chat server ${serverVersion(want.tag)} for ${want.key}${want.size ? ` (${Math.round(want.size / 1048576)} MB)` : ""}, pinned by sha256`);
    const out = fs.openSync(tmp, "w", 0o600);
    // What the bar counts to: the pinned size, else what the host says it sends.
    const total = want.size ?? (Number.isFinite(declared) && declared > 0 ? declared : null);
    let size = 0;
    onProgress({ received: 0, total });
    try {
      const reader = response.body.getReader();
      for (;;) {
        // The connection dropped part way (Node's "terminated"): the network's, as a request with no answer is (openHttps).
        const { done, value } = await reader.read().catch((error) => {
          throw Object.assign(new Error(`the download from ${new URL(want.url).host} stopped part way (${error?.cause?.code ?? error?.message ?? error})`), { unreachable: true });
        });
        if (done) break;
        size += value.length;
        if (size > max) {
          await reader.cancel().catch(() => {});
          rethrowWithProxyNote(new Error(`${want.url} is more than the pinned ${max} bytes`), want.url);
        }
        fs.writeSync(out, value);
        onProgress({ received: size, total });
      }
    } finally {
      fs.closeSync(out);
    }
    try {
      checkArchiveFile(tmp, want);
    } catch (error) {
      rethrowWithProxyNote(error, want.url);
    }
    fs.renameSync(tmp, dest);
    return dest;
  } finally {
    dropTemp(tmp);
  }
}

/** The temp name of a download or copy into server/ (`<sha256>.tar.gz.tmp-<pid>-<ms>`, downloadTemp.mjs); group 1 is the writer's pid. */
const ARCHIVE_TEMP = /^[0-9a-f]{64}\.tar\.gz\.tmp-(\d+)-\d+$/;

/** The offline archive a person supplied: `--server-archive`, else OPEN_BOTS_SERVER_ARCHIVE, else null. */
export const offlineArchive = (given, env = process.env) => (given || env.OPEN_BOTS_SERVER_ARCHIVE ? path.resolve(given || env.OPEN_BOTS_SERVER_ARCHIVE) : null);

/**
 * The pinned archive `want` in the cache, checked whole (cachedArchive's path). From `offline` (a
 * file a person supplied: checked, then copied into the cache, never downloaded around), else the
 * cache, else downloaded. A cached file that fails its check is removed and downloaded again.
 * A temp file a killed download or copy left there is removed first, once its writer is gone.
 * Only `openbots setup`, `openbots update`, `npm run setup` and the bump call this.
 */
export async function ensureServerArchive(want, { offline = null, cache = cacheDir(), fetchImpl, log = () => {}, onProgress = () => {} } = {}) {
  sweepDeadTemps(privateServerCache(cache), ARCHIVE_TEMP);
  const cached = cachedArchive(want, cache);
  if (offline !== null) {
    checkArchiveFile(offline, want);
    if (path.resolve(offline) !== cached) {
      fs.mkdirSync(path.dirname(cached), { recursive: true, mode: 0o700 });
      const tmp = `${cached}.tmp-${process.pid}-${Date.now()}`;
      try {
        fs.copyFileSync(offline, tmp);
        checkArchiveFile(tmp, want); // what landed in the cache, not just what was read
        fs.renameSync(tmp, cached);
      } finally {
        fs.rmSync(tmp, { force: true });
      }
    }
    return cached;
  }
  if (fs.existsSync(cached)) {
    try {
      checkArchiveFile(cached, want);
      return cached;
    } catch (error) {
      log(`the cached chat server archive is damaged (${error.message}): downloading it again`);
      fs.rmSync(cached, { force: true });
    }
  }
  return downloadArchive(want, cached, { fetchImpl, log, onProgress });
}

/**
 * The archive at `file`, checked against `want` again, unpacked into a new staging dir under
 * `parent` (install.sh's `tar -xzf … --strip-components=1`; never as root's owners). Hashed and
 * unpacked from one open fd (tar reads it as stdin), so the bytes tar sees are the bytes checked
 * even if the path is swapped meanwhile (security review LOW 2). Holds no link and has the
 * server's executable, or it is removed and this throws. Returns the dir; the caller removes it.
 */
export function extractArchive(file, want, parent) {
  const fd = openArchive(file);
  try {
    checkArchiveFd(fd, file, want);
    return untarFd(fd, want, parent);
  } finally {
    fs.closeSync(fd);
  }
}

function untarFd(fd, want, parent) {
  fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
  // Its pid in the name: another process's prune leaves a live unpack alone (runtime.mjs pruneRuntimes).
  const staging = fs.mkdtempSync(path.join(parent, `.server-staging-${process.pid}-`));
  try {
    const untar = spawnSync("tar", ["-xzf", "-", "-C", staging, "--strip-components=1", "--no-same-owner"], { encoding: "utf8", stdio: [fd, "pipe", "pipe"] });
    if (untar.status !== 0) throw new Error(`the chat server archive ${want.name} doesn't unpack: ${childReason("tar", untar)}`);
    const link = firstLink(staging);
    if (link) throw new Error(`the chat server archive holds a symbolic link (${path.relative(staging, link)}); refusing it`);
    const exe = path.join(staging, want.key.startsWith("win32-") ? "t3.exe" : "t3");
    if (!fs.statSync(exe, { throwIfNoEntry: false })?.isFile()) throw new Error(`the chat server archive ${want.name} has no executable`);
    return staging;
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw error;
  }
}

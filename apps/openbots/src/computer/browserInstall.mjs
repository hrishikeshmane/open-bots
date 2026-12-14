// The browser a Bot's computer runs (box.mjs findHeadlessShell), installed by OpenBots itself on the
// owner's tap (the Computer tab's "Install the browser") or command (`openbots setup`, `openbots
// tools install`). It is T3's own pin, unchanged: Chrome for Testing's headless shell at the version,
// size and sha256 T3's preview browser pins (vendor/t3code apps/server/src/preview/PreviewBrowser.ts,
// which T3 drives with the same playwright-core the box does). It goes where T3 puts it, in this
// install's own T3 home: `<t3Home>/tools/chrome-headless-shell/<platform>/<version>/`, which
// findHeadlessShell looks in first and T3's preview browser finds as installed.
//
// The one request: an https GET of the pinned archive from storage.googleapis.com, only on that
// tap or command; a redirect is followed only to https on that same host, at most MAX_REDIRECTS.
// The archive streams into `<installRoot>/.install-<random>/` (0700, exclusive), hashed as it
// arrives; size and sha256 are checked BEFORE it is unpacked. Unpacking refuses any entry outside
// the archive's one top folder, a `..`, an absolute name, a link or device, an encrypted entry, a
// size or CRC that differs from the archive's directory, an entry whose own header disagrees with
// the directory, entries that overlap, or bytes after the directory's end. It unpacks into the
// same temp folder and is renamed into place only when whole, so a half download is never found as
// an install. A failure removes the temp folder and leaves nothing installed.
import { execFile, spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import * as zlib from "node:zlib";

import { downloadFetch, proxyNote } from "../downloadFetch.mjs";

/** T3's pin (PreviewBrowser.ts VERSION and ARCHIVES); test/computer-browser-install.test.mjs keeps them equal. */
export const BROWSER_PIN = Object.freeze({
  version: "158.0.8127.88",
  archives: Object.freeze({
    linux64: Object.freeze({ bytes: 132_091_593, sha256: "63401333cc587645bfaeea7f0c90958b327d249251e23954a47f30112ca23d5b" }),
    "linux-arm64": Object.freeze({ bytes: 129_942_265, sha256: "9f89b7ef6574e4bbf6ddda9f17f1fab5626e93d6f7d852653232d0d3554df975" }),
    "mac-arm64": Object.freeze({ bytes: 105_060_087, sha256: "69320f6869c4defbbdac8b8fa83aef65dc63975e83bbd06899b75dbea5c464b3" }),
    "mac-x64": Object.freeze({ bytes: 112_314_759, sha256: "dc1ac31965cb2ec7794aed8c66127aceea304ae15353cd56fc4b8bde44091548" }),
  }),
});
/** The playwright-core this pin was checked with (box.mjs PLAYWRIGHT_VERSION; a test fails when that moves alone). */
export const BROWSER_PIN_DRIVER = "1.64.1";

const EXECUTABLE = "chrome-headless-shell";
/** No byte for this long: the download is given up. */
export const STALL_MS = 60_000;
/** A temp folder older than this is a crashed run's (T3 sweeps its `.install-*` after an hour too). */
const STALE_TMP_MS = 60 * 60_000;
/** The most an unpacked browser may take (the pinned ones are under 400 MB). */
const MAX_UNPACKED_BYTES = 2 * 1024 * 1024 * 1024;
/** Redirects followed, each to https on the pinned archive's own host. */
export const MAX_REDIRECTS = 5;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/** https on the pinned archive's host, with no userinfo: the only address a request may go to. */
function allowedUrl(raw, pinned) {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && url.username === "" && url.password === "" && url.host === new URL(pinned).host;
  } catch {
    return false;
  }
}

/** `<root>` made 0700 when missing; refused when it is a link or another user's; no longer writable by others. */
function ownedRoot(root) {
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(root);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new BrowserInstallError("disk", `${root} isn't a folder of OpenBots'`);
  if (typeof process.getuid === "function" && stat.uid !== process.getuid()) throw new BrowserInstallError("disk", `${root} belongs to another user`);
  // Another user who could write here could swap the browser once it is placed: ours, so tightened
  // (T3 makes these folders with the umask's mode, 0775 under a umask of 002).
  if ((stat.mode & 0o022) !== 0) fs.chmodSync(root, stat.mode & 0o755);
  return root;
}

/** Chrome for Testing's name for this computer, or null when it has no headless shell for it. */
export function browserPlatform({ platform = process.platform, arch = process.arch } = {}) {
  if (platform === "linux") return arch === "x64" ? "linux64" : arch === "arm64" ? "linux-arm64" : null;
  if (platform === "darwin") return arch === "arm64" ? "mac-arm64" : arch === "x64" ? "mac-x64" : null;
  return null;
}

/** `{ version, platform, url, bytes, sha256 }` for this computer, or null. */
export function browserRelease(options = {}) {
  const chrome = browserPlatform(options);
  if (chrome === null) return null;
  const { version, archives } = BROWSER_PIN;
  return { version, platform: chrome, url: `https://storage.googleapis.com/chrome-for-testing-public/${version}/${chrome}/chrome-headless-shell-${chrome}.zip`, ...archives[chrome] };
}

/** `<t3Home>/tools/chrome-headless-shell/<platform>`: T3's own install root. */
export const browserInstallRoot = (paths, chrome) => path.join(paths.t3Home, "tools", "chrome-headless-shell", chrome);

/** Each failure: one sentence, and the one next step. */
export const BROWSER_FAILURES = Object.freeze({
  network: { message: "The browser couldn't be downloaded.", next: "Check this computer's internet connection, then try again." },
  checksum: { message: "The download didn't match the browser OpenBots expects, so nothing was installed.", next: "Try again. If it keeps happening, something on your network is changing downloads." },
  archive: { message: "The download had something in it that isn't the browser, so nothing was installed.", next: "Try again. If it keeps happening, something on your network is changing downloads." },
  platform: { message: "There is no browser for Bots for this kind of computer.", next: "Run OpenBots on a Linux computer (x64 or arm64) to give a Bot a browser." },
  disk: { message: "The browser couldn't be saved on this computer.", next: "Free some disk space, then try again." },
});

export class BrowserInstallError extends Error {
  /** `note`: a sentence after the detail (downloadFetch's proxyNote when a proxy carried the bytes). */
  constructor(reason, detail, note = "") {
    super(`${BROWSER_FAILURES[reason].message} (${detail})${note}`);
    this.name = "BrowserInstallError";
    this.reason = reason;
    this.word = "BROWSER_INSTALL_FAILED";
  }
}

const executableAt = (file) => {
  try {
    return fs.statSync(file).isFile() && (fs.accessSync(file, fs.constants.X_OK), true);
  } catch {
    return false;
  }
};

/** The pinned browser's executable when it is installed here, else null. */
export function installedBrowser(paths, release = browserRelease()) {
  if (release === null || !paths?.t3Home) return null;
  const file = path.join(browserInstallRoot(paths, release.platform), release.version, EXECUTABLE);
  return executableAt(file) ? file : null;
}

/** When `entry` or anything directly in it last changed (the archive being written is a file in its folder). */
function lastChange(entry) {
  const stat = fs.lstatSync(entry);
  let newest = stat.mtimeMs;
  if (stat.isDirectory()) for (const name of fs.readdirSync(entry)) newest = Math.max(newest, fs.lstatSync(path.join(entry, name)).mtimeMs);
  return newest;
}

function sweepStale(root, now = Date.now()) {
  for (const name of fs.readdirSync(root)) {
    if (!name.startsWith(".install-")) continue;
    const entry = path.join(root, name);
    try {
      if (now - lastChange(entry) > STALE_TMP_MS) fs.rmSync(entry, { recursive: true, force: true });
    } catch {
      // gone already
    }
  }
}

/** Streams `url` into `file` (created exclusively), checking size and sha256 against the pin. */
async function download(release, file, { fetchImpl, signal, stallMs, onProgress }) {
  if (!allowedUrl(release.url, release.url)) throw new BrowserInstallError("network", "refused a non-https address");
  const stall = new AbortController();
  const onAbort = () => stall.abort(signal.reason);
  signal?.addEventListener("abort", onAbort, { once: true });
  const arm = () => setTimeout(() => stall.abort(new BrowserInstallError("network", "the download stopped")), stallMs);
  let timer = arm();
  const hash = crypto.createHash("sha256");
  let received = 0;
  let handle;
  try {
    let response;
    let at = release.url;
    // Each redirect is checked before it is followed: https, the pinned archive's host, at most MAX_REDIRECTS.
    for (let hops = 0; ; hops += 1) {
      try {
        response = await fetchImpl(at, { redirect: "manual", signal: stall.signal });
      } catch (error) {
        throw stall.signal.aborted ? stall.signal.reason : new BrowserInstallError("network", error?.cause?.code ?? error?.message ?? "no answer");
      }
      if (response.url && !allowedUrl(response.url, release.url)) throw new BrowserInstallError("network", "redirected off https or off its host");
      if (!REDIRECTS.has(response.status)) break;
      await response.body?.cancel().catch(() => {});
      if (hops >= MAX_REDIRECTS) throw new BrowserInstallError("network", "too many redirects");
      let next = null;
      try {
        const location = response.headers.get("location");
        next = location === null ? null : new URL(location, at).href;
      } catch {
        // not an address
      }
      if (next === null || !allowedUrl(next, release.url)) throw new BrowserInstallError("network", "redirected off https or off its host");
      at = next;
    }
    if (!response.ok) throw new BrowserInstallError("network", `HTTP ${response.status} from ${new URL(release.url).host}`);
    const encoding = response.headers.get("content-encoding")?.trim().toLowerCase();
    const declared = response.headers.get("content-length");
    if ((!encoding || encoding === "identity") && declared !== null && Number(declared) !== release.bytes) throw new BrowserInstallError("checksum", `${declared} bytes offered, ${release.bytes} expected`, proxyNote(release.url));
    try {
      handle = await fs.promises.open(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0), 0o600);
    } catch (error) {
      throw new BrowserInstallError("disk", error.code ?? error.message);
    }
    for await (const chunk of response.body) {
      received += chunk.byteLength;
      if (received > release.bytes) throw new BrowserInstallError("checksum", "larger than the pinned archive", proxyNote(release.url));
      hash.update(chunk);
      try {
        await handle.write(chunk);
      } catch (error) {
        throw new BrowserInstallError("disk", error.code ?? error.message);
      }
      clearTimeout(timer);
      timer = arm();
      onProgress({ phase: "downloading", receivedBytes: received, totalBytes: release.bytes });
    }
  } catch (error) {
    if (error instanceof BrowserInstallError) throw error;
    if (stall.signal.aborted) throw stall.signal.reason instanceof BrowserInstallError ? stall.signal.reason : new BrowserInstallError("network", "stopped");
    throw new BrowserInstallError("network", error?.code ?? error?.message ?? "the download broke off");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
    await handle?.close().catch(() => {});
  }
  if (received !== release.bytes) throw new BrowserInstallError("checksum", `${received} of ${release.bytes} bytes`, proxyNote(release.url));
  if (hash.digest("hex") !== release.sha256) throw new BrowserInstallError("checksum", "sha256 differs", proxyNote(release.url));
}

/**
 * The archive's entries from its central directory: `{ name, method, flags, crc, compressedSize,
 * size, unixMode, dataStart }`. A zip64 archive, a split one or a broken directory is refused (the
 * pinned archives are none of those).
 */
export function readZipDirectory(file) {
  const bad = (detail) => new BrowserInstallError("archive", detail);
  const fd = fs.openSync(file, "r");
  try {
    const { size } = fs.fstatSync(fd);
    const tailSize = Math.min(size, 22 + 0xffff);
    const tail = Buffer.alloc(tailSize);
    fs.readSync(fd, tail, 0, tailSize, size - tailSize);
    let eocd = -1;
    for (let at = tailSize - 22; at >= 0; at -= 1) {
      if (tail.readUInt32LE(at) === 0x06054b50) {
        eocd = at;
        break;
      }
    }
    if (eocd < 0) throw bad("no zip directory");
    const disk = tail.readUInt16LE(eocd + 4);
    const count = tail.readUInt16LE(eocd + 10);
    const dirSize = tail.readUInt32LE(eocd + 12);
    const dirOffset = tail.readUInt32LE(eocd + 16);
    const commentLength = tail.readUInt16LE(eocd + 20);
    if (disk !== 0 || tail.readUInt16LE(eocd + 6) !== 0 || tail.readUInt16LE(eocd + 8) !== count || count === 0xffff || dirOffset === 0xffffffff || dirOffset + dirSize > size) throw bad("an unsupported zip directory");
    // Nothing after the directory's end record but its comment.
    if (eocd + 22 + commentLength !== tailSize) throw bad("a zip with something after its directory");
    const dir = Buffer.alloc(dirSize);
    fs.readSync(fd, dir, 0, dirSize, dirOffset);
    const entries = [];
    let at = 0;
    for (let index = 0; index < count; index += 1) {
      if (at + 46 > dirSize || dir.readUInt32LE(at) !== 0x02014b50) throw bad("a broken zip directory");
      const nameLength = dir.readUInt16LE(at + 28);
      const extraLength = dir.readUInt16LE(at + 30);
      const entryCommentLength = dir.readUInt16LE(at + 32);
      if (at + 46 + nameLength + extraLength + entryCommentLength > dirSize) throw bad("a broken zip directory");
      const rawName = dir.subarray(at + 46, at + 46 + nameLength);
      // A name is ASCII, or UTF-8 that says so (flag bit 11) and is valid: never two readings of one name.
      if (rawName.some((byte) => byte >= 0x80) && ((dir.readUInt16LE(at + 8) & 0x800) === 0 || !Buffer.from(rawName.toString("utf8")).equals(rawName))) throw bad("an entry whose name isn't UTF-8");
      const entry = {
        name: rawName.toString("utf8"),
        flags: dir.readUInt16LE(at + 8),
        method: dir.readUInt16LE(at + 10),
        crc: dir.readUInt32LE(at + 16),
        compressedSize: dir.readUInt32LE(at + 20),
        size: dir.readUInt32LE(at + 24),
        unixMode: dir.readUInt32LE(at + 38) >>> 16,
        headerOffset: dir.readUInt32LE(at + 42),
      };
      if (entry.compressedSize === 0xffffffff || entry.size === 0xffffffff || entry.headerOffset === 0xffffffff) throw bad("a zip64 entry");
      if (entry.headerOffset + 30 + nameLength > dirOffset) throw bad("an entry outside the archive");
      const local = Buffer.alloc(30 + nameLength);
      fs.readSync(fd, local, 0, local.length, entry.headerOffset);
      if (local.readUInt32LE(0) !== 0x04034b50) throw bad("a broken entry header");
      // The entry's own header says what the directory says: its name, how it is packed, whether it is encrypted.
      if (local.readUInt16LE(26) !== nameLength || !local.subarray(30).equals(dir.subarray(at + 46, at + 46 + nameLength)) || local.readUInt16LE(8) !== entry.method || (local.readUInt16LE(6) & 1) !== (entry.flags & 1)) throw bad("an entry whose header disagrees with the directory");
      entry.dataStart = entry.headerOffset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
      if (entry.dataStart + entry.compressedSize > dirOffset) throw bad("an entry outside the archive");
      entries.push(entry);
      at += 46 + nameLength + extraLength + entryCommentLength;
    }
    if (at !== dirSize) throw bad("a broken zip directory");
    // No two entries share bytes (an overlapping archive unpacks to far more than its size).
    const spans = entries.map((entry) => [entry.headerOffset, entry.dataStart + entry.compressedSize]).sort((a, b) => a[0] - b[0]);
    for (let index = 1; index < spans.length; index += 1) if (spans[index][0] < spans[index - 1][1]) throw bad("entries that overlap");
    return entries;
  } finally {
    fs.closeSync(fd);
  }
}

/** Counts and CRCs what passes; fails past `limit` bytes. */
function meter(limit) {
  let bytes = 0;
  let crc = 0;
  const stream = new Transform({
    transform(chunk, _encoding, done) {
      bytes += chunk.byteLength;
      if (bytes > limit) return done(new BrowserInstallError("archive", "an entry larger than it says"));
      crc = zlib.crc32(chunk, crc);
      done(null, chunk);
    },
  });
  return { stream, result: () => ({ bytes, crc: crc >>> 0 }) };
}

/**
 * Unpacks `chrome-headless-shell-<platform>/…` from a verified archive into `destination` (made
 * here; it must not exist). Refuses, before writing anything, any entry that is not a plain file
 * or folder under that one top folder; then checks each file's size and CRC as it is written.
 */
export async function unpackBrowser(archive, destination, chrome) {
  const bad = (detail) => new BrowserInstallError("archive", detail);
  const top = `chrome-headless-shell-${chrome}/`;
  const entries = readZipDirectory(archive);
  let total = 0;
  const plan = [];
  const seen = new Set();
  for (const entry of entries) {
    const { name } = entry;
    if (!name.startsWith(top) || name.includes("\\") || name.includes("\0")) throw bad(`an entry outside ${top}: ${JSON.stringify(name.slice(0, 120))}`);
    const relative = name.slice(top.length);
    const isDirectory = name.endsWith("/");
    const parts = relative.split("/").filter((part, index, all) => !(isDirectory && index === all.length - 1 && part === ""));
    if (parts.some((part) => part === ".." || part === "." || part === "") && relative !== "") throw bad(`an entry that leaves the folder: ${JSON.stringify(name.slice(0, 120))}`);
    const target = path.resolve(destination, relative);
    if (relative !== "" && !target.startsWith(`${destination}${path.sep}`)) throw bad(`an entry that leaves the folder: ${JSON.stringify(name.slice(0, 120))}`);
    const type = entry.unixMode & 0o170000;
    if (type !== 0 && type !== (isDirectory ? 0o040000 : 0o100000)) throw bad(`an entry that is a link or device: ${JSON.stringify(name.slice(0, 120))}`);
    if ((entry.flags & 1) !== 0) throw bad("an encrypted entry");
    if (![0, 8].includes(entry.method)) throw bad("an entry packed an unknown way");
    if (isDirectory) {
      if (entry.size !== 0) throw bad("a folder with content");
    } else {
      if (seen.has(target)) throw bad(`a name twice: ${JSON.stringify(name.slice(0, 120))}`);
      seen.add(target);
      total += entry.size;
      if (total > MAX_UNPACKED_BYTES) throw bad("more than a browser's size");
    }
    plan.push({ entry, relative, target, isDirectory });
  }
  if (!plan.some((item) => !item.isDirectory && item.relative === EXECUTABLE)) throw bad(`no ${EXECUTABLE} in it`);
  try {
    fs.mkdirSync(destination, { mode: 0o755 });
  } catch (error) {
    throw new BrowserInstallError("disk", error.code ?? error.message);
  }
  for (const { entry, target, isDirectory } of plan) {
    try {
      if (isDirectory) {
        fs.mkdirSync(target, { recursive: true, mode: 0o755 });
        continue;
      }
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o755 });
      const counted = meter(entry.size);
      const source = entry.compressedSize === 0 ? [] : fs.createReadStream(archive, { start: entry.dataStart, end: entry.dataStart + entry.compressedSize - 1 });
      const stages = entry.method === 8 ? [source, zlib.createInflateRaw(), counted.stream] : [source, counted.stream];
      // The mode the archive gives, without group or other write; "wx" refuses an existing file or link.
      await pipeline(...stages, fs.createWriteStream(target, { flags: "wx", mode: (entry.unixMode & 0o777 || 0o644) & 0o755 }));
      const { bytes, crc } = counted.result();
      if (bytes !== entry.size || crc !== entry.crc) throw bad(`an entry that doesn't match its checksum: ${JSON.stringify(entry.name.slice(0, 120))}`);
    } catch (error) {
      if (error instanceof BrowserInstallError) throw error;
      if (error?.code === "ENOSPC" || error?.code === "EDQUOT") throw new BrowserInstallError("disk", error.code);
      if (error?.code === "EEXIST") throw bad(`a name twice: ${JSON.stringify(entry.name.slice(0, 120))}`);
      if (typeof error?.code === "string" && error.code.startsWith("Z_")) throw bad("an entry that doesn't unpack");
      throw new BrowserInstallError("disk", error?.code ?? error?.message ?? "unpack failed");
    }
  }
}

/**
 * Downloads, verifies, unpacks and places the pinned browser. `onProgress({ phase, receivedBytes,
 * totalBytes })`: `downloading` with bytes, then `unpacking`. Resolves `{ path, version, bytes, ms,
 * already }`; throws a BrowserInstallError (its `reason` a key of BROWSER_FAILURES).
 */
export async function installBrowser({ paths, release = browserRelease(), fetchImpl = downloadFetch, onProgress = () => {}, signal, stallMs = STALL_MS, now = Date.now } = {}) {
  const started = now();
  if (release === null) throw new BrowserInstallError("platform", `${process.platform}-${process.arch}`);
  const done = installedBrowser(paths, release);
  if (done !== null) return { path: done, version: release.version, bytes: 0, ms: 0, already: true };
  const root = browserInstallRoot(paths, release.platform);
  let staging;
  try {
    ownedRoot(root);
    sweepStale(root);
    staging = fs.mkdtempSync(path.join(root, ".install-"));
  } catch (error) {
    if (error instanceof BrowserInstallError) throw error;
    throw new BrowserInstallError("disk", error.code ?? error.message);
  }
  try {
    const archive = path.join(staging, "download.zip");
    onProgress({ phase: "downloading", receivedBytes: 0, totalBytes: release.bytes });
    await download(release, archive, { fetchImpl, signal, stallMs, onProgress });
    // Size and sha256 matched the pin: only now is the archive read.
    onProgress({ phase: "unpacking", receivedBytes: release.bytes, totalBytes: release.bytes });
    const unpacked = path.join(staging, "browser");
    await unpackBrowser(archive, unpacked, release.platform);
    const destination = path.join(root, release.version);
    // Another install (the app's, or a command's) put it in place meanwhile: keep that one, which a browser may be running.
    const placed = installedBrowser(paths, release);
    if (placed !== null) return { path: placed, version: release.version, bytes: release.bytes, ms: now() - started, already: true };
    try {
      fs.rmSync(destination, { recursive: true, force: true });
      fs.renameSync(unpacked, destination);
    } catch (error) {
      throw new BrowserInstallError("disk", error.code ?? error.message);
    }
    return { path: path.join(destination, EXECUTABLE), version: release.version, bytes: release.bytes, ms: now() - started, already: false };
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

/**
 * One install at a time, its state for the app (GET /v1/computer/browser): `{ phase: idle |
 * downloading | unpacking | ready | failed, receivedBytes, totalBytes, failure }`, failure
 * `{ reason, message, next }`. A start while one runs joins it. `onReady(result)` after a success.
 */
export function createBrowserInstaller({ paths, release = browserRelease(), fetchImpl = downloadFetch, onReady = () => {}, log = () => {}, install = installBrowser }) {
  let state = { phase: "idle", receivedBytes: 0, totalBytes: release?.bytes ?? null, failure: null };
  let running = null;
  const set = (next) => {
    state = { ...state, ...next };
  };
  return {
    state: () => state,
    start() {
      if (running !== null) return state;
      set({ phase: "downloading", receivedBytes: 0, failure: null });
      running = install({ paths, release, fetchImpl, onProgress: (progress) => set(progress) })
        .then(
          (result) => {
            set({ phase: "ready", failure: null });
            log(result.already ? "browser: already installed" : `browser: installed ${result.version} (${result.bytes} bytes in ${Math.round(result.ms / 100) / 10} s)`);
            try {
              onReady(result);
            } catch (error) {
              log(`browser: ${error?.message ?? error}`);
            }
          },
          (error) => {
            const reason = error instanceof BrowserInstallError ? error.reason : "disk";
            set({ phase: "failed", failure: { reason, ...BROWSER_FAILURES[reason] } });
            log(`browser: not installed: ${error?.message ?? error}`);
          },
        )
        .finally(() => {
          running = null;
        });
      return state;
    },
    settled: () => running ?? Promise.resolve(),
  };
}

/** `"132 MB"`: the pinned download's size as a person reads it. */
export const browserDownloadSize = (release = browserRelease()) => (release ? `${Math.round(release.bytes / 1_000_000)} MB` : null);

/**
 * The shared libraries `file` needs that this computer lacks (`ldd`'s "not found" lines), by name.
 * A fresh Ubuntu (a WSL one, a server image) has no NSS or ALSA: the headless shell then can't start
 * (seen on the Windows runner inside WSL: libnspr4.so, libnss3.so, libnssutil3.so, libasound.so.2).
 */
export function missingLibraries(file, { run = (command, args) => spawnSync(command, args, { encoding: "utf8", timeout: 10_000 }) } = {}) {
  return notFound(run("ldd", [file]));
}

/**
 * missingLibraries without holding the launcher's thread: what a Bot's browser that failed to
 * start asks (computer/provider.mjs), so the Computer tab says which libraries and how to get them.
 * No `ldd` (macOS) or any failure: none known.
 */
export async function missingLibrariesLater(file, { run = (command, args) => new Promise((resolve) => execFile(command, args, { encoding: "utf8", timeout: 10_000 }, (_error, stdout) => resolve({ stdout }))) } = {}) {
  try {
    return notFound(await run("ldd", [file]));
  } catch {
    return [];
  }
}

function notFound(listed) {
  if (typeof listed?.stdout !== "string") return [];
  return listed.stdout.split("\n").filter((line) => /=>\s*not found/.test(line)).map((line) => line.trim().split(/\s+/)[0]);
}

/** The packages that bring `libraries` on Debian and Ubuntu (libasound2 is libasound2t64 from Ubuntu 24.04 and Debian 13). */
export function librariesSentence(libraries) {
  const packages = new Set();
  for (const name of libraries) {
    if (/^libnspr4\.|^libnss3\.|^libnssutil3\.|^libsmime3\./.test(name)) packages.add("libnss3");
    else if (/^libasound\./.test(name)) packages.add("libasound2t64");
    else if (/^libgbm\./.test(name)) packages.add("libgbm1");
    else if (/^libatk|^libatspi/.test(name)) packages.add("libatk-bridge2.0-0t64");
    else if (/^libxkbcommon\./.test(name)) packages.add("libxkbcommon0");
  }
  const apt = packages.size > 0 ? `: on Debian or Ubuntu, sudo apt install ${[...packages].join(" ")} (libasound2 on older releases)` : ": install them with your system's package manager";
  return `it needs libraries this computer doesn't have (${libraries.join(", ")}), so it can't start yet${apt}`;
}

/**
 * `openbots tools install`'s browser step (Linux, where a Bot's computer runs): one line before the
 * download (what and how big, from where), one after, and one when the browser couldn't start here
 * for want of a library (`libraries`: missingLibraries). Sets the exit code on a failure.
 */
export async function installBrowserForCli(paths, { say, install = installBrowser, release = browserRelease(), libraries = missingLibraries } = {}) {
  if (release === null) return say("browser for Bots: there is none for this kind of computer");
  const lacking = (file) => {
    const missing = file ? libraries(file) : [];
    if (missing.length > 0) say(`browser for Bots: ${librariesSentence(missing)}`);
  };
  const present = installedBrowser(paths, release);
  if (present !== null) {
    say(`browser for Bots: installed already (${release.version})`);
    return lacking(present);
  }
  say(`browser for Bots: downloading ${browserDownloadSize(release)} from ${new URL(release.url).host}…`);
  try {
    const result = await install({ paths, release });
    say(`browser for Bots: installed ${result.version} (checked against its pinned size and sha256)`);
    lacking(result.path ?? installedBrowser(paths, release));
  } catch (error) {
    const reason = error instanceof BrowserInstallError ? error.reason : "disk";
    say(`browser for Bots: ${BROWSER_FAILURES[reason].message} ${BROWSER_FAILURES[reason].next}`);
    process.exitCode = 1;
  }
}

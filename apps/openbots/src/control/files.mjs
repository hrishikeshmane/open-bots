// Files in and out of a Bot folder (docs/hld/files.md):
//
//   PUT    /v1/bots/:botId/files/inbox/:name   raw bytes (application/octet-stream, 25 MB) → the
//                                             FileEntry the server named (`name`, `path`, `size`, `mime`)
//   GET    /v1/bots/:botId/files/inbox|out     { files: FileEntry[], truncated }, newest first (one work
//                                             budget per listing); `?path=out/a.pdf&path=…` looks up those
//                                             files only (a reply's links, at most 50)
//   GET    /v1/bots/:botId/files/inbox|out/*path   the bytes, as an attachment (never rendered)
//   DELETE /v1/bots/:botId/files/inbox/:name   remove an upload
//
// The route writes only `<Bot folder>/inbox/<name>`, which a Bot could write itself: nothing it
// does widens what a Bot can do. The server makes every name (`uploadName`); every folder on the
// way is opened without following links, and on Linux everything inside it goes through that open
// directory (`/proc/self/fd/N/<name>`, like openat), so a Bot that swaps `inbox/` or an `out/`
// folder for a link mid-request can't redirect a write or a read outside its folder. A new file is
// written to an exclusive temp name and hard-linked to its name: `link` fails on anything already
// there (a planted link included), so nothing is ever followed or overwritten. A file is read only
// when it is a regular file with one link (another name could be outside the folder), the inode it
// opened is the one at the path, and it isn't too large. Responses are octet-stream attachments with
// nosniff and a sandbox CSP; the type sniffed from the bytes travels in `X-OpenBots-Mime`.
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { PERSONA_FILES } from "./botsSettings.mjs";
import { GuardError, namedAsTarget, namedByFolders } from "./fsguard.mjs";
import { botRoot } from "./memory.mjs";

export const INBOX = "inbox";
export const OUT = "out";
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
export const MAX_DOWNLOAD_BYTES = 100 * 1024 * 1024;
export const INBOX_QUOTA_BYTES = 200 * 1024 * 1024;
export const INBOX_QUOTA_FILES = 300;
const MAX_NAME_CHARS = 120;
/** out/a/b/c/<file>: at most three folders below out/. */
const MAX_OUT_DEPTH = 4;
const MAX_LISTED = 500;
/**
 * The work one listing (or an upload's quota count) may do, however many entries a Bot made: a
 * folder of 100k empty folders must not hold the launcher's event loop (security review of files).
 * Past it the answer says `truncated` (an upload: inbox full).
 */
export const WALK_ENTRIES = 5000;
export const WALK_DIRS = 500;
/** Files one lookup (`?path=`) names at most. */
export const MAX_LOOKUPS = 50;
const SNIFF_BYTES = 64 * 1024;
const LIST_SNIFF_BYTES = 4 * 1024;

/**
 * The phone's scopes for these routes (phase C, control/scopes.mjs: spread into ROUTE_SCOPES, and
 * `files` and `upload` into ALL_SCOPES; both device-allowed): of a Bot folder a phone reads `out/`
 * and adds to `inbox/` (any Bot's: scopes are per route); reading or removing what's in `inbox/`
 * stays on the computer.
 */
export const FILE_ROUTE_SCOPES = Object.freeze({
  "PUT /v1/bots/:bot/files/inbox/:name": "upload",
  "GET /v1/bots/:bot/files/out": "files",
  "GET /v1/bots/:bot/files/out/*path": "files",
  "GET /v1/bots/:bot/files/inbox": "admin",
  "GET /v1/bots/:bot/files/inbox/*path": "admin",
  "DELETE /v1/bots/:bot/files/inbox/:name": "admin",
});

// Controls, format and bidi characters, zero-width and fillers (U+2800 too), variation selectors,
// tag characters (bot-kit bots/hidden.ts's set): never in a name.
const HIDDEN =
  /[\u0000-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u2028-\u202f\u205f-\u206f\u2800\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufffb\u{1d173}-\u{1d17a}\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}]/gu;

/** Names the CLIs load as instructions or settings, or that are a Bot's persona (any case): never uploaded as. */
const PROTECTED_NAMES = new Set(
  [...PERSONA_FILES, "CLAUDE.md", "CLAUDE.local.md", "AGENTS.md", "AGENTS.override.md", "AGENT.md", "GEMINI.md", "USER.md", "MEMORY.md", "settings.json", "settings.local.json", "config.toml"].map((name) =>
    name.toLowerCase(),
  ),
);

const HIDDEN_ONE = new RegExp(HIDDEN.source, "u");
/** Wide and typographic spaces: a run of them pads a name ("report.pdf<spaces>.exe"). Uploads get NFKC spaces. */
const WIDE_SPACE = /[\u2000-\u200a\u3000]/u;
/** A name's limits: characters shown, and bytes on disk (255 at most; room left for " (99)"). */
const MAX_NAME_BYTES = 200;
const STALE_TEMP_MS = 10 * 60 * 1000;

const isProtected = (name) => PROTECTED_NAMES.has(name.toLowerCase()) || name.toLowerCase().endsWith(".mcp.json");
const fits = (text) => [...text].length <= MAX_NAME_CHARS && Buffer.byteLength(text) <= MAX_NAME_BYTES;

/**
 * The name an upload gets: NFKC, invisible characters out (controls, bidi, zero-width), anything
 * but letters (with at most two marks each), digits, space and `._-()+,` replaced by "-", no `..`,
 * no leading dots, at most 120 characters and 200 bytes with the extension kept, and never a
 * protected name (it becomes "upload-<name>"). "file" when nothing is left.
 */
export function uploadName(raw) {
  let name = String(raw ?? "")
    .normalize("NFKC")
    .replace(HIDDEN, "")
    .replace(/(\p{M}{2})\p{M}+/gu, "$1");
  name = name.replace(/[^\p{L}\p{M}\p{N} ._()+,-]/gu, "-").replace(/^\p{M}+/u, "");
  name = name.replace(/\s+/g, " ").replace(/-{2,}/g, "-").replace(/\.{2,}/g, ".");
  name = name.replace(/^[\s.-]+/, "").replace(/[\s.]+$/, "");
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 && name.length - dot <= 12 ? name.slice(dot) : "";
  let base = [...(ext ? name.slice(0, dot) : name)];
  while (base.length > 0 && !fits(`upload-${base.join("")}${ext}`)) base.pop();
  name = `${base.join("").replace(/[\s.-]+$/, "").trim() || "file"}${ext}`;
  return isProtected(name) ? `upload-${name}` : name;
}

/** "report (2).pdf" for the second "report.pdf". */
function numbered(name, n) {
  if (n === 1) return name;
  const dot = name.lastIndexOf(".");
  return dot > 0 ? `${name.slice(0, dot)} (${n})${name.slice(dot)}` : `${name} (${n})`;
}

/** A name read back from a folder (a Bot may have made it): plain, visible, never hidden or a dot-name. */
export function readableName(segment) {
  return (
    typeof segment === "string" &&
    segment !== "" &&
    !segment.startsWith(".") &&
    !/[/\\]/.test(segment) &&
    Buffer.byteLength(segment) <= 255 &&
    !HIDDEN_ONE.test(segment) &&
    !WIDE_SPACE.test(segment)
  );
}

/** `bytes` without a multi-byte UTF-8 character the cut at the end of a head split (at most 3 bytes). */
function withoutCutCharacter(bytes) {
  for (let back = 1; back <= Math.min(3, bytes.length); back += 1) {
    const byte = bytes[bytes.length - back];
    if ((byte & 0xc0) === 0x80) continue;
    const length = byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : byte >= 0xc0 ? 2 : 1;
    return length > back ? bytes.subarray(0, bytes.length - back) : bytes;
  }
  return bytes;
}

/** ISO media brands of a video a browser plays as video/mp4 (not HEIC/AVIF stills, not M4A audio). */
const MP4_BRANDS = new Set(["isom", "iso2", "iso3", "iso4", "iso5", "iso6", "mp41", "mp42", "avc1", "M4V ", "M4VH", "M4VP", "dash", "mmp4", "MSNV"]);

/** mp4, mov and webm, from the head (ftyp's major brand; EBML's DocType), else null. */
function sniffVideo(head) {
  const ascii = head.subarray(0, 12).toString("latin1");
  if (ascii.slice(4, 8) === "ftyp") {
    const brand = ascii.slice(8, 12);
    if (brand === "qt  ") return "video/quicktime";
    if (MP4_BRANDS.has(brand)) return "video/mp4";
    return null;
  }
  // EBML magic, then DocType (0x42 0x82) "webm" within the header.
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) {
    const header = head.subarray(0, 64).toString("latin1");
    const at = header.indexOf("\x42\x82");
    if (at !== -1 && header.slice(at + 3, at + 3 + 4) === "webm") return "video/webm";
  }
  return null;
}

/**
 * The type the bytes are (never what a name claims): PDF, raster images, mp4/mov/webm video, text
 * by extension, else binary. `complete: false`: `bytes` is a head of the file, which may end inside
 * a character.
 */
export function sniffMime(bytes, name = "", { complete = true } = {}) {
  const head = bytes.subarray(0, 16);
  const starts = (...values) => values.every((value, index) => head[index] === value);
  if (head.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  const ascii = head.toString("latin1");
  if (ascii.startsWith("GIF87a") || ascii.startsWith("GIF89a")) return "image/gif";
  if (ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WEBP") return "image/webp";
  if (starts(0x50, 0x4b, 0x03, 0x04)) return "application/zip";
  const video = sniffVideo(bytes);
  if (video !== null) return video;
  const sample = bytes.subarray(0, SNIFF_BYTES);
  if (sample.includes(0)) return "application/octet-stream";
  try {
    // A head may end inside a character: up to 3 bytes of one are fine.
    new TextDecoder("utf-8", { fatal: true }).decode(complete && bytes.length <= SNIFF_BYTES ? sample : withoutCutCharacter(sample));
  } catch {
    return "application/octet-stream";
  }
  const ext = path.extname(name).toLowerCase();
  if (ext === ".md" || ext === ".markdown") return "text/markdown";
  if (ext === ".csv") return "text/csv";
  if (ext === ".tsv") return "text/tab-separated-values";
  return "text/plain";
}

const lstatOrNull = (p) => {
  try {
    return fs.lstatSync(p);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  }
};

/** Linux reaches what's inside an open folder through `/proc/self/fd/N` (checked once). */
const PROC_FD = process.platform === "linux" && fs.existsSync("/proc/self/fd");

/**
 * A folder opened without following a link, and the base path that reaches what's inside it
 * through the open folder itself (Linux `/proc/self/fd/N`; elsewhere the path, re-checked). `at`:
 * the folder it stands for (`dirPath` may be a `/proc/self/fd` path), which errors name.
 */
function openDir(dirPath, at = dirPath) {
  let fd;
  try {
    fd = fs.openSync(dirPath, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
  } catch (error) {
    if (error.code === "ELOOP" || error.code === "ENOTDIR") throw new GuardError(403, "refusing a link or a non-folder on the way");
    if (error.code === "ENOENT") throw new GuardError(404, "no such file");
    throw error;
  }
  return { fd, base: PROC_FD ? `/proc/self/fd/${fd}` : dirPath, at, viaFd: PROC_FD, close: () => fs.closeSync(fd) };
}

/** An fs error from inside these open folders, naming the folders instead of their fd paths (fsguard namedByFolders). */
const namedFor = (error, ...dirs) => namedByFolders(error, new Map(dirs.filter(Boolean).map((dir) => [dir.fd, dir.at])));

/** Walks `segments` (all folders) from an open folder, each opened without following links. */
function walkDirs(start, segments) {
  let dir = start;
  try {
    for (const segment of segments) {
      if (!readableName(segment)) throw new GuardError(400, "invalid file name");
      const next = openDir(path.join(dir.base, segment), path.join(dir.at, segment));
      if (dir !== start) dir.close();
      dir = next;
    }
    return dir;
  } catch (error) {
    if (dir !== start) dir.close();
    throw error;
  }
}

/** `<Bot folder>/<inbox|out>`, opened through the open Bot folder; null when it doesn't exist yet. */
function areaDir(bot, area, { create = false } = {}) {
  const dirPath = path.join(bot.base, area);
  const stat = lstatOrNull(dirPath);
  if (stat === null) {
    if (!create) return null;
    fs.mkdirSync(dirPath, { mode: 0o700 });
  } else if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new GuardError(403, `${area}/ is not a plain folder; refusing`);
  }
  return openDir(dirPath, path.join(bot.at, area));
}

/**
 * A folder's entries, streamed (`fs.opendirSync`), while the work budget lasts; past it the walk
 * stops and `work.truncated` says so.
 */
function* entriesOf(dir, work) {
  const handle = fs.opendirSync(dir.base, { bufferSize: 64 });
  try {
    for (;;) {
      const dirent = handle.readSync();
      if (dirent === null) return;
      if (work.entries <= 0) {
        work.truncated = true;
        return;
      }
      work.entries -= 1;
      yield dirent;
    }
  } finally {
    handle.closeSync();
  }
}

const newWork = () => ({ entries: WALK_ENTRIES, dirs: WALK_DIRS, truncated: false });

/** Reads one regular, single-link file through an open folder, up to `maxBytes` (or `limit`, a head). */
function readFileIn(dir, name, { maxBytes, limit = null }) {
  if (!readableName(name)) throw new GuardError(400, "invalid file name");
  let fd;
  try {
    fd = fs.openSync(path.join(dir.base, name), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  } catch (error) {
    if (error.code === "ELOOP") throw new GuardError(403, "refusing to follow a link");
    if (error.code === "ENOENT" || error.code === "ENOTDIR") throw new GuardError(404, "no such file");
    throw error;
  }
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) throw new GuardError(403, "not a regular file");
    if (stat.nlink > 1) throw new GuardError(409, "the file has other names (hard links); refusing");
    if (limit === null && stat.size > maxBytes) throw new GuardError(413, `the file is over ${Math.round(maxBytes / 1024 / 1024)} MB`);
    // The inode we opened is the one at the name (without the fd path, a swap is caught here).
    const at = lstatOrNull(path.join(dir.base, name));
    if (at === null || at.ino !== stat.ino || at.dev !== stat.dev) throw new GuardError(409, "the file changed while it was read; refusing");
    const size = limit === null ? stat.size : Math.min(stat.size, limit);
    const bytes = Buffer.alloc(size);
    let read = 0;
    while (read < size) {
      const got = fs.readSync(fd, bytes, read, size - read, read);
      if (got === 0) break;
      read += got;
    }
    return { bytes: bytes.subarray(0, read), stat };
  } finally {
    fs.closeSync(fd);
  }
}

function entryOf(area, rel, stat, head) {
  const name = rel.at(-1);
  return { name, path: [area, ...rel].join("/"), size: stat.size, modifiedAt: stat.mtime.toISOString(), mime: sniffMime(head, name, { complete: head.length >= stat.size }) };
}

/** The entries of files in one folder below `root` (`rel`: its folders), each read through the open folder. */
function sniffIn(root, area, rel, names) {
  const entries = [];
  let dir;
  try {
    dir = walkDirs(root, rel);
  } catch {
    return entries;
  }
  try {
    for (const name of names) {
      try {
        const { bytes, stat } = readFileIn(dir, name, { maxBytes: Number.POSITIVE_INFINITY, limit: LIST_SNIFF_BYTES });
        entries.push(entryOf(area, [...rel, name], stat, bytes));
      } catch {
        // A link with other names, a file that changed: not listed.
      }
    }
  } finally {
    if (dir !== root) dir.close();
  }
  return entries;
}

/** The `?path=` lookups of a listing request (null: list the folder). */
export function lookupsOf(rawUrl, area) {
  const query = String(rawUrl ?? "").split("?")[1];
  if (query === undefined) return null;
  const wanted = new URLSearchParams(query).getAll("path");
  if (wanted.length === 0) return null;
  if (wanted.length > MAX_LOOKUPS) throw new GuardError(400, `at most ${MAX_LOOKUPS} paths a lookup`);
  return wanted.map((value) => {
    const parts = value.split("/");
    if (parts[0] !== area || parts.length < 2 || parts.length > (area === OUT ? MAX_OUT_DEPTH : 1) + 1 || !parts.slice(1).every(readableName)) throw new GuardError(400, "invalid file path");
    return parts.slice(1);
  });
}

/** Runs `fn` with the Bot folder open (no link on the way); what `fn` opens stays open after. */
function withBot(paths, botId, fn) {
  const bot = openDir(botRoot(paths, botId));
  try {
    return fn(bot);
  } catch (error) {
    // `inbox/` made through the open Bot folder: a refusal names the Bot's folder.
    throw namedFor(error, bot);
  } finally {
    bot.close();
  }
}

/**
 * Lists `inbox/` (flat) or `out/` (three folders deep), newest first; links, dotfiles and odd names
 * skipped. One work budget (WALK_ENTRIES entries, WALK_DIRS folders) for the whole walk; the newest
 * MAX_LISTED are kept, then read for their type. `truncated`: there is more than was listed.
 * `only`: these files (segments below the area) and nothing else, without walking the folder.
 */
export function listFiles(paths, botId, area, { only = null } = {}) {
  if (area !== INBOX && area !== OUT) throw new GuardError(404, "not found");
  const root = withBot(paths, botId, (bot) => areaDir(bot, area));
  if (root === null) return { files: [], truncated: false };
  try {
    if (only !== null) {
      const files = only.flatMap((segments) => sniffIn(root, area, segments.slice(0, -1), [segments.at(-1)]));
      return { files, truncated: false };
    }
    const work = newWork();
    const found = [];
    const visit = (dir, rel) => {
      for (const dirent of entriesOf(dir, work)) {
        if (!readableName(dirent.name) || dirent.isSymbolicLink()) continue;
        if (dirent.isDirectory()) {
          if (area !== OUT || rel.length + 1 >= MAX_OUT_DEPTH) continue;
          if (work.dirs <= 0) {
            work.truncated = true;
            continue;
          }
          work.dirs -= 1;
          let child;
          try {
            child = openDir(path.join(dir.base, dirent.name), path.join(dir.at, dirent.name));
          } catch {
            continue;
          }
          try {
            visit(child, [...rel, dirent.name]);
          } finally {
            child.close();
          }
          if (work.entries <= 0) return;
          continue;
        }
        if (!dirent.isFile()) continue;
        const stat = lstatOrNull(path.join(dir.base, dirent.name));
        if (stat === null || !stat.isFile() || stat.nlink > 1) continue;
        found.push({ rel, name: dirent.name, mtimeMs: stat.mtimeMs });
      }
    };
    visit(root, []);
    // Newest first, then capped: the newest really come first.
    found.sort((a, b) => b.mtimeMs - a.mtimeMs || [...a.rel, a.name].join("/").localeCompare([...b.rel, b.name].join("/")));
    const kept = found.slice(0, MAX_LISTED);
    const byFolder = new Map();
    for (const item of kept) {
      const key = item.rel.join("/");
      const group = byFolder.get(key) ?? { rel: item.rel, names: [] };
      group.names.push(item.name);
      byFolder.set(key, group);
    }
    const order = new Map(kept.map((item, index) => [[area, ...item.rel, item.name].join("/"), index]));
    const files = [...byFolder.values()].flatMap((group) => sniffIn(root, area, group.rel, group.names)).sort((a, b) => (order.get(a.path) ?? 0) - (order.get(b.path) ?? 0));
    return { files, truncated: work.truncated || found.length > MAX_LISTED };
  } finally {
    root.close();
  }
}

/** One file's bytes, as an attachment (`Reply`: the server's response wrapper). */
export function readFile(paths, botId, area, segments, Reply) {
  if (area !== INBOX && area !== OUT) throw new GuardError(404, "not found");
  const parts = Array.isArray(segments) ? segments : [];
  if (parts.length === 0 || parts.length > (area === OUT ? MAX_OUT_DEPTH : 1) || !parts.every(readableName)) throw new GuardError(400, "invalid file path");
  const root = withBot(paths, botId, (bot) => areaDir(bot, area));
  if (root === null) throw new GuardError(404, "no such file");
  let dir = root;
  try {
    dir = walkDirs(root, parts.slice(0, -1));
    const { bytes } = readFileIn(dir, parts.at(-1), { maxBytes: MAX_DOWNLOAD_BYTES });
    const name = parts.at(-1);
    return new Reply(bytes, attachmentHeaders(name, sniffMime(bytes, name)));
  } finally {
    if (dir !== root) dir.close();
    root.close();
  }
}

/**
 * One `out/` file's bytes for a handoff's copy (docs/hld/handoffs-rooms.md §2.10): the same guards
 * as a download (regular file, one link, the inode at the path, no link on the way), and at most
 * MAX_UPLOAD_BYTES, since it goes into another Bot's inbox. `{ bytes, name }`; throws GuardError.
 */
export function readOutFile(paths, botId, segments) {
  const parts = Array.isArray(segments) ? segments : [];
  if (parts.length === 0 || parts.length > MAX_OUT_DEPTH || !parts.every(readableName)) throw new GuardError(400, "not a file in out/");
  const root = withBot(paths, botId, (bot) => areaDir(bot, OUT));
  if (root === null) throw new GuardError(404, "no such file");
  let dir = root;
  try {
    dir = walkDirs(root, parts.slice(0, -1));
    const { bytes } = readFileIn(dir, parts.at(-1), { maxBytes: MAX_UPLOAD_BYTES });
    return { bytes, name: parts.at(-1) };
  } finally {
    if (dir !== root) dir.close();
    root.close();
  }
}

/** The response headers of a download: never rendered, never sniffed, never cached. */
export function attachmentHeaders(name, mime) {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\%]/g, "_");
  // RFC 5987 attr-chars: encodeURIComponent leaves ' ( ) * as they are.
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return {
    "content-type": "application/octet-stream",
    "content-disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`,
    "x-content-type-options": "nosniff",
    "content-security-policy": "sandbox; default-src 'none'",
    "x-openbots-mime": mime,
    "access-control-expose-headers": "etag, content-disposition, x-openbots-mime",
  };
}

/** Saves an upload into `inbox/` under the name the server makes; refuses past the quota. */
export function uploadFile(paths, botId, rawName, bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) throw new GuardError(400, "an empty file");
  if (bytes.length > MAX_UPLOAD_BYTES) throw new GuardError(413, `a file is at most ${MAX_UPLOAD_BYTES / 1024 / 1024} MB`);
  const folder = botRoot(paths, botId);
  const name = uploadName(rawName);
  const dir = withBot(paths, botId, (bot) => areaDir(bot, INBOX, { create: true }));
  try {
    // The quota counts the files the Files page shows (regular, not dot-files), under one work
    // budget: it stops once the inbox is full, and a folder too big to count is full too. An old
    // temp file of a crashed upload goes.
    const work = newWork();
    let count = 0;
    let total = 0;
    let full = false;
    for (const dirent of entriesOf(dir, work)) {
      if (!dirent.isFile()) continue;
      if (dirent.name.startsWith(".")) {
        if (!dirent.name.startsWith(".upload-")) continue;
        const stat = lstatOrNull(path.join(dir.base, dirent.name));
        if (stat?.isFile() && Date.now() - stat.mtimeMs > STALE_TEMP_MS) fs.rmSync(path.join(dir.base, dirent.name), { force: true });
        continue;
      }
      const stat = lstatOrNull(path.join(dir.base, dirent.name));
      if (stat === null || !stat.isFile()) continue;
      count += 1;
      total += stat.size;
      if (count >= INBOX_QUOTA_FILES || total + bytes.length > INBOX_QUOTA_BYTES) {
        full = true;
        break;
      }
    }
    if (work.truncated) {
      throw new GuardError(413, `this Bot's inbox/ holds too many entries to check (over ${WALK_ENTRIES.toLocaleString("en-US")}): clear it out`, "inbox_full");
    }
    if (full) {
      throw new GuardError(413, `this Bot's inbox is full (${INBOX_QUOTA_FILES} files or ${INBOX_QUOTA_BYTES / 1024 / 1024} MB): remove some in its Files`, "inbox_full");
    }
    const temp = path.join(dir.base, `.upload-${process.pid}-${crypto.randomBytes(8).toString("hex")}`);
    let fd;
    try {
      fd = fs.openSync(temp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
    } catch (error) {
      // inbox/ refused the upload: the error names the file asked for, not the temp name.
      throw namedAsTarget(error, temp, path.join(dir.base, name));
    }
    let final = null;
    try {
      try {
        fs.writeSync(fd, bytes);
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      for (let n = 1; n <= 99 && final === null; n += 1) {
        const candidate = numbered(name, n);
        const target = path.join(dir.base, candidate);
        try {
          fs.linkSync(temp, target);
          final = candidate;
        } catch (error) {
          if (error.code === "EEXIST") continue;
          if (error.code !== "EPERM" && error.code !== "ENOTSUP" && error.code !== "EOPNOTSUPP") throw error;
          // A filesystem without hard links: an exclusive copy (fails on anything at the name).
          try {
            fs.copyFileSync(temp, target, fs.constants.COPYFILE_EXCL);
            final = candidate;
          } catch (copyError) {
            if (copyError.code !== "EEXIST") throw copyError;
          }
        }
      }
    } finally {
      fs.rmSync(temp, { force: true });
    }
    if (final === null) throw new GuardError(409, "too many files with that name");
    if (!dir.viaFd) {
      // Without the fd path, check the file landed in this Bot's inbox.
      const real = fs.realpathSync(path.join(folder, INBOX, final));
      if (path.dirname(real) !== fs.realpathSync(path.join(folder, INBOX))) {
        fs.rmSync(path.join(dir.base, final), { force: true });
        throw new GuardError(409, "inbox/ changed during the upload; refusing");
      }
    }
    const stat = fs.lstatSync(path.join(dir.base, final));
    return { name: final, path: `${INBOX}/${final}`, size: stat.size, modifiedAt: stat.mtime.toISOString(), mime: sniffMime(bytes, final) };
  } catch (error) {
    // A refusal names inbox/, not its `/proc/self/fd` path.
    throw namedFor(error, dir);
  } finally {
    dir.close();
  }
}

/** Removes one upload from `inbox/` (a regular file; never through a link). */
export function removeUpload(paths, botId, name) {
  if (!readableName(name)) throw new GuardError(400, "invalid file name");
  const dir = withBot(paths, botId, (bot) => areaDir(bot, INBOX));
  if (dir === null) throw new GuardError(404, "no such file");
  try {
    const stat = lstatOrNull(path.join(dir.base, name));
    if (stat === null) throw new GuardError(404, "no such file");
    if (!stat.isFile()) throw new GuardError(403, "not a regular file");
    fs.unlinkSync(path.join(dir.base, name));
    return { removed: `${INBOX}/${name}` };
  } catch (error) {
    throw namedFor(error, dir);
  } finally {
    dir.close();
  }
}

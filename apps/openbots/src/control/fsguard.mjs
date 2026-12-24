// Filesystem access for the control API, confined to launcher-managed roots.
//
// Every path is a managed root plus validated segments (no separators, no
// dot-segments). Symlinks are refused wherever we can see them: each existing
// component is lstat'ed, a file is opened with O_NOFOLLOW, writes go to a temp
// file in the same directory (or, into a Bot folder, in a launcher-owned dir on
// its filesystem: writeManaged `tempDirs`) that is renamed into place (a rename
// replaces a planted symlink itself, never its target), and the result is re-checked
// with realpath after the rename and before a recursive delete. A component
// swapped for a symlink between those steps (a TOCTOU race by someone who can
// already write our managed dirs) is narrowed, not ruled out. Reads are not
// raced: Linux checks the open fd's own path (/proc/self/fd), and macOS opens
// with O_NOFOLLOW_ANY, which refuses a link anywhere on the path in the kernel.
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

export class GuardError extends Error {
  /** `code`: optional machine-readable reason sent with the error (e.g. `sandbox_required`). */
  constructor(status, message, code) {
    super(message);
    this.name = "GuardError";
    this.status = status;
    if (code !== undefined) this.code = code;
  }
}

/** A path segment we accept: a plain name, never `.`/`..`, no separators or NULs. */
export const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
/** Internal fixed dotfile names (never from a request), e.g. `.claude.json`. */
const DOTFILE = /^\.[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export function assertSegment(segment, what = "path segment", { allowDot = false } = {}) {
  const ok = typeof segment === "string" && (SEGMENT.test(segment) || (allowDot && DOTFILE.test(segment))) && !segment.includes("..");
  if (!ok) throw new GuardError(400, `invalid ${what}`);
  return segment;
}

function lstatOrNull(p) {
  try {
    return fs.lstatSync(p);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

/** The root must be a real directory (created 0700 if missing), never a symlink. */
export function ensureRoot(root) {
  const stat = lstatOrNull(root);
  if (stat === null) {
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  } else if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new GuardError(500, `managed root ${root} is not a plain directory; refusing`);
  }
  const again = fs.lstatSync(root);
  if (again.isSymbolicLink() || !again.isDirectory()) throw new GuardError(500, `managed root ${root} changed; refusing`);
  return root;
}

/**
 * Whether the root is there, for a look that must not make it: a provider's config dir says by being
 * there that its Bots are set up, so a report never puts back one the person just deleted. Refuses
 * what ensureRoot refuses.
 */
export function plainRootThere(root) {
  const stat = lstatOrNull(root);
  if (stat !== null && (stat.isSymbolicLink() || !stat.isDirectory())) throw new GuardError(500, `managed root ${root} is not a plain directory; refusing`);
  return stat !== null;
}

/** The path must resolve (realpath) to exactly root + segments, i.e. no symlink anywhere on the way. */
function assertResolvesInside(root, target, segments) {
  const expected = path.join(fs.realpathSync(root), ...segments);
  if (fs.realpathSync(target) !== expected) throw new GuardError(409, "path changed during the operation; refusing");
}

/**
 * Resolves root + segments, refusing symlinks on the way. With `create`,
 * missing directories (all but the last segment) are created 0700. A missing root is made too,
 * except with `makeRoot: false`: then it holds nothing (`exists: false`) and stays missing.
 */
export function resolveManaged(root, segments, { create = false, allowDot = false, makeRoot = true } = {}) {
  if (makeRoot) ensureRoot(root);
  else if (!plainRootThere(root)) return { path: path.join(root, ...segments), exists: false };
  let current = root;
  for (let index = 0; index < segments.length; index += 1) {
    const last = index === segments.length - 1;
    const segment = assertSegment(segments[index], "path segment", { allowDot: allowDot && last });
    current = path.join(current, segment);
    const stat = lstatOrNull(current);
    if (stat?.isSymbolicLink()) throw new GuardError(403, `refusing to follow a symlink at ${segments.slice(0, index + 1).join("/")}`);
    if (last) break;
    if (stat === null) {
      if (!create) return { path: path.join(current, ...segments.slice(index + 1)), exists: false };
      fs.mkdirSync(current, { mode: 0o700 });
      const made = fs.lstatSync(current);
      if (made.isSymbolicLink() || !made.isDirectory()) throw new GuardError(403, "directory changed while creating it");
    } else if (!stat.isDirectory()) {
      throw new GuardError(409, `${segments.slice(0, index + 1).join("/")} is not a directory`);
    }
  }
  const final = segments.length === 0 ? null : lstatOrNull(current);
  return { path: current, exists: final !== null };
}

/** macOS 11+ (sys/fcntl.h): open(2) refuses a symlink anywhere on the path, not only at the name. Node has no constant for it. */
const O_NOFOLLOW_ANY = 0x20000000;
/** Linux: an open fd's path can be read back (/proc/self/fd). */
const procFds = () => process.platform === "linux" && fs.existsSync("/proc/self/fd");
/** macOS: an open of the root's real path plus the segments with O_NOFOLLOW_ANY went through no link. */
const noLinkOpens = () => process.platform === "darwin";
/** Open flags that refuse a link anywhere on a (real, absolute) path on macOS: O_NOFOLLOW_ANY in place of O_NOFOLLOW (both at once is EINVAL). Elsewhere `flags` as given. */
export const noLinkFlags = (flags) => (noLinkOpens() ? (flags & ~fs.constants.O_NOFOLLOW) | O_NOFOLLOW_ANY : flags);

/**
 * Opens root + segments: on macOS the root's real path plus the segments with O_NOFOLLOW_ANY
 * (`proved`: no link anywhere on the way, the kernel checked each component as it went); elsewhere
 * the walked `target`, O_NOFOLLOW at the name only, for assertFdIs to check.
 */
function openInside(rootReal, target, segments, flags) {
  if (noLinkOpens()) return { fd: fs.openSync(path.join(rootReal, ...segments), noLinkFlags(flags)), proved: true };
  return { fd: fs.openSync(target, flags), proved: false };
}

/** Linux: an open fd's path, from /proc (null where there is none). */
function fdPath(fd) {
  try {
    return fs.readlinkSync(`/proc/self/fd/${fd}`);
  } catch {
    return null;
  }
}

/**
 * Whether a read inside a folder holds against a folder swapped mid-read on this host: Linux
 * checks where the open fd is (/proc/self/fd), macOS opens with O_NOFOLLOW_ANY. Elsewhere a read
 * inside a folder can be raced, so requests that must not be (`strictFolders`: a phone's) read
 * only root-level files there. Writes go through open folders on Linux only (writeManaged).
 */
export function fdChecksAvailable() {
  return procFds() || noLinkOpens();
}

/** Whether a write into a folder holds against a folder swapped mid-write: Linux only (writeThroughFds). */
export function fdWritesAvailable() {
  return procFds();
}

/** `/proc/self/fd/<N>` and the names after it, as an fs error spells a path reached through an open folder. */
const PROC_FD_PATH = /\/proc\/self\/fd\/(\d+)((?:\/[^\s'"]*)?)/g;

/**
 * An fs error from inside open folders names what the call was given, `/proc/self/fd/<N>/<name>`,
 * which reads as "7/memory" once the control API keeps a path's last two parts: here each such
 * path names the folder its fd was opened at instead (`folders`: fd → that path), in the error's
 * `path`, `dest` and message. A rename or link refused at its target says so by `path` too (the
 * source is the launcher's own temp file). GuardErrors and anything else pass unchanged.
 */
export function namedByFolders(error, folders) {
  if (error === null || typeof error !== "object" || error instanceof GuardError || folders.size === 0) return error;
  const name = (text) => (typeof text === "string" ? text.replace(PROC_FD_PATH, (whole, fd, rest) => (folders.has(Number(fd)) ? path.join(folders.get(Number(fd)), rest) : whole)) : text);
  try {
    if (typeof error.message === "string") error.message = name(error.message);
    const dest = name(error.dest);
    if (typeof error.dest === "string" && dest !== error.dest) {
      error.dest = dest;
      if (error.syscall === "rename" || error.syscall === "link") error.path = dest;
    }
    if (typeof error.path === "string") error.path = name(error.path);
  } catch {
    // a frozen error: left as it is
  }
  return error;
}

/**
 * A temp file the launcher names, refused when it is made beside the file being written: the
 * error names that file instead (the folder refused it; the temp name means nothing to anyone).
 */
export function namedAsTarget(error, temp, target) {
  if (error === null || typeof error !== "object" || error.path !== temp) return error;
  try {
    error.path = target;
    if (typeof error.message === "string") error.message = error.message.split(temp).join(target);
  } catch {
    // a frozen error: left as it is
  }
  return error;
}

const changedError = () => new GuardError(409, "path changed during the operation; refusing");
/** A phone's request on a host without fd paths, for a file inside a folder (security review, round 3). */
const NO_FD_CHECK = "this computer can't check a file inside a folder safely for a phone (no /proc): open it on the computer";

/**
 * The fd is what the walk named: root + segments, through no link (security review of phase C,
 * rounds 2 and 3). The walk lstat()s each component, but only the last is opened O_NOFOLLOW, so a
 * folder on the way swapped for a symlink between the walk and the open would be followed.
 *   - macOS (`proved`, openInside): O_NOFOLLOW_ANY already refused a link anywhere on the way.
 *   - Linux: the fd's own path (/proc/self/fd) must be exactly the root's real path plus the
 *     segments; a failed readlink fails closed (409), never falls back.
 *   - Elsewhere: a re-walk can itself be raced (a folder swapped back and forth between its
 *     lstat()s), so `strictFolders` (a phone's request) refuses any path with a folder on the way;
 *     root-level files are opened O_NOFOLLOW at the name and need no walk. Without it (the
 *     computer's own requests) the walk is redone and its last component must be the fd's file.
 * `rootReal`: the root's real path, taken before the open (a root swapped meanwhile fails too).
 */
function assertFdIs(fd, root, segments, rootReal, { strictFolders = false, proved = false } = {}) {
  let nowReal;
  try {
    nowReal = fs.realpathSync(root);
  } catch {
    throw changedError();
  }
  if (nowReal !== rootReal) throw changedError();
  if (proved) return;
  const expected = path.join(rootReal, ...segments);
  const opened = fdPath(fd);
  if (opened !== null) {
    // The very file named, with a new one renamed over it since the open (an atomic write of ours in
    // another process): said apart (`replaced`), so a read can take the new one.
    if (opened === `${expected} (deleted)`) throw Object.assign(changedError(), { replaced: true });
    if (opened !== expected) throw changedError();
    return;
  }
  if (process.platform === "linux") throw changedError();
  if (strictFolders && segments.length > 1) throw new GuardError(409, NO_FD_CHECK, "no_fd_check");
  const stat = fs.fstatSync(fd);
  let current = root;
  let last = null;
  for (const segment of segments) {
    current = path.join(current, segment);
    last = lstatOrNull(current);
    if (last === null || last.isSymbolicLink()) throw changedError();
  }
  if (last === null || last.dev !== stat.dev || last.ino !== stat.ino) throw changedError();
}

/**
 * Reads a regular file (never through a symlink, on the way or at the name), up to `maxBytes`.
 * Null when missing. `singleLink`: refuse a file with more than one hard link (409): its other
 * name may be outside the root, so its contents are not the folder's to give out. `head`: read at
 * most this many bytes from the start (a sniff), still refusing a file over `maxBytes`.
 * `makeRoot: false`: null when the root is missing too, which stays missing (resolveManaged).
 *
 * A file another process replaces meanwhile (writeManaged renames over it) is read again, not
 * refused: refused, origins.json read as "no origin allowed" while `openbots pair` rewrote it, and the
 * web app's request was turned away without the CORS header.
 */
export function readManaged(root, segments, options) {
  for (let tries = 1; ; tries += 1) {
    try {
      return readOnce(root, segments, options);
    } catch (error) {
      if (error?.replaced !== true || tries === READ_TRIES) throw error;
    }
  }
}

/** A read whose file was replaced between its open and its check starts over, every check again, this many times at most. */
const READ_TRIES = 5;

function readOnce(root, segments, { maxBytes, head = null, allowDot = false, singleLink = false, strictFolders = false, makeRoot = true }) {
  const target = resolveManaged(root, segments, { allowDot, makeRoot });
  if (!target.exists) return null;
  const rootReal = fs.realpathSync(root);
  let fd;
  let proved;
  try {
    // O_NONBLOCK: a FIFO planted at the name must not hang the (synchronous) control API;
    // it opens at once and is refused below as not a regular file.
    ({ fd, proved } = openInside(rootReal, target.path, segments, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK));
  } catch (error) {
    if (error.code === "ELOOP") throw new GuardError(403, "refusing to read through a symlink");
    if (error.code === "ENOENT") return null;
    throw error;
  }
  try {
    assertFdIs(fd, root, segments, rootReal, { strictFolders, proved });
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) throw new GuardError(409, "not a regular file");
    if (singleLink && stat.nlink > 1) throw new GuardError(409, "the file has other hard links; refusing");
    if (stat.size > maxBytes) throw new GuardError(413, "file too large");
    const size = Number.isInteger(head) && head >= 0 ? Math.min(stat.size, head) : stat.size;
    const buffer = Buffer.alloc(size);
    let offset = 0;
    while (offset < size) {
      const read = fs.readSync(fd, buffer, offset, size - offset, offset);
      if (read === 0) break;
      offset += read;
    }
    return buffer.subarray(0, offset);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Atomically writes a file (mode 0600) inside the root, then re-checks where it landed.
 * Nothing is left behind on failure: the temp file is removed, and a file that landed
 * outside the root (a parent swapped for a symlink mid-write) is unlinked again.
 *
 * `tempDirs`: for a write into a folder someone else can write (a Bot folder, its agent's
 * working dir), the temp file is made in the first of these launcher-owned dirs on the target's
 * filesystem (created 0700; a rename can't cross filesystems, EXDEV), never next to the target:
 * there it could be listed, changed or held open before the rename (security review of the
 * AGENTS.md refresh). None on the target's filesystem: refused (409), nothing written.
 * `verify`: the file is read back after the rename and must hold `data` (409 otherwise, the file
 * left as it is, for the caller to report).
 */
export function writeManaged(root, segments, data, { mode = 0o600, allowDot = false, tempDirs, verify = false, strictFolders = false } = {}) {
  const write = beginWrite(root, segments, data, { mode, allowDot, tempDirs, verify, strictFolders });
  try {
    fs.fsyncSync(write.fd);
  } catch (error) {
    throw write.abort(error);
  }
  return write.commit();
}

/**
 * writeManaged with its fsync awaited off the launcher's thread (libuv's pool), for a pass that
 * writes many files: the same steps in the same order, file by file (the data on disk before the
 * rename that names it, every check before and after the rename), only the wait for the disk is
 * not on the thread. Folders stay open and are checked again after the wait, as after the fsync.
 * Each call is one file; several run at once (`Promise.all`), each renamed when its own data is
 * on disk. Two of one file land in the order they were called (the second starts once the first
 * is done). A file written this way is not also written with writeManaged meanwhile (that one
 * would land first). Resolves to the target's path, as writeManaged returns it.
 */
export function writeManagedAsync(root, segments, data, options = {}) {
  const key = path.resolve(root, ...segments);
  const run = async () => {
    const write = beginWrite(root, segments, data, options);
    try {
      await new Promise((resolve, reject) => fs.fsync(write.fd, (error) => (error ? reject(error) : resolve())));
    } catch (error) {
      throw write.abort(error);
    }
    return write.commit();
  };
  const result = (asyncWrites.get(key) ?? Promise.resolve()).then(run);
  const settled = result.then(
    () => {},
    () => {},
  );
  asyncWrites.set(key, settled);
  void settled.then(() => {
    if (asyncWrites.get(key) === settled) asyncWrites.delete(key);
  });
  return result;
}

/** writeManagedAsync's writes under way, by target: the last one's end, for the next of the same file. */
const asyncWrites = new Map();

/**
 * The steps of a write up to the temp file written and chmod'ed (not yet fsync'ed): `{ fd, commit,
 * abort }`. The caller fsyncs `fd`, then `commit()` (close, the checks, the rename, the checks
 * after, `verify`; returns the target's path) or, on a failed fsync, `throw abort(error)` (our
 * temp file removed, everything closed). Exactly one of the two, once.
 */
function beginWrite(root, segments, data, { mode = 0o600, allowDot = false, tempDirs, verify = false, strictFolders = false } = {}) {
  // Linux: the whole write goes through open folders (security review of phase C, round 4).
  if (fdWritesAvailable()) return beginThroughFds(root, segments, data, { mode, allowDot, tempDirs, verify });
  // Elsewhere a folder on the way could be swapped between the checks below and the rename: a
  // phone's write (strictFolders) may not go into a folder there; the computer's keeps this path.
  if (strictFolders && segments.length > 1) throw new GuardError(409, NO_FD_CHECK, "no_fd_check");
  const target = resolveManaged(root, segments, { create: true, allowDot });
  const dir = path.dirname(target.path);
  const expectedDir = path.join(fs.realpathSync(root), ...segments.slice(0, -1));
  const tempDir = tempDirs === undefined ? dir : tempDirOn(fs.lstatSync(dir).dev, tempDirs);
  const temp = path.join(tempDir, `.tmp-${process.pid}-${crypto.randomBytes(6).toString("hex")}`);
  const fd = fs.openSync(temp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, mode);
  let ours = null;
  const closeFd = () => {
    try {
      fs.closeSync(fd);
    } catch {
      // closed already, or the error that matters is the caller's
    }
  };
  try {
    ours = fs.fstatSync(fd);
    fs.writeFileSync(fd, data);
    fs.fchmodSync(fd, mode);
  } catch (error) {
    closeFd();
    removeIfSameFile(temp, ours);
    throw error;
  }
  const abort = (error) => {
    closeFd();
    removeIfSameFile(temp, ours);
    return error;
  };
  const commit = () => {
    let renamed = false;
    try {
      fs.closeSync(fd);
      // Right before the rename: the directory is still the one we checked, and the final
      // name has not become a directory.
      if (fs.realpathSync(dir) !== expectedDir) throw new GuardError(409, "path changed during the operation; refusing");
      const stat = lstatOrNull(target.path);
      if (stat !== null && stat.isDirectory()) throw new GuardError(409, "target is a directory");
      fs.renameSync(temp, target.path);
      renamed = true;
      assertResolvesInside(root, target.path, segments);
    } catch (error) {
      // Our own file, wherever it is now (the temp name before the rename, the target name
      // after), and only if it still is ours (same inode), so a swapped path never makes us
      // delete someone else's file.
      removeIfSameFile(renamed ? target.path : temp, ours);
      throw error;
    }
    if (verify) verifyWritten(root, segments, data, allowDot);
    return target.path;
  };
  return { fd, commit, abort };
}

/** `verify`: the file read back must hold `data` (larger, hard-linked or swapped for a link: changed too). */
function verifyWritten(root, segments, data, allowDot) {
  const expected = Buffer.isBuffer(data) ? data : Buffer.from(data);
  let back = null;
  try {
    back = readManaged(root, segments, { maxBytes: expected.length, allowDot, singleLink: true });
  } catch (error) {
    if (!(error instanceof GuardError)) throw error;
  }
  if (back === null || !back.equals(expected)) throw new GuardError(409, `${segments.join("/")} changed right after it was written`);
}

/**
 * writeManaged on Linux (security review of phase C, round 4): a path-based write could be raced
 * by a folder swapped back and forth between its checks (a link when the temp file is opened, the
 * real folder at the realpath check, a link at the rename, real again at the check after), so a
 * phone driving its Bot's shell could plant a file anywhere the user can write. Here nothing is
 * resolved by name twice: the root and each folder on the way are opened O_DIRECTORY|O_NOFOLLOW
 * from the folder before (`/proc/self/fd/N/<name>`, like openat; missing ones made 0700 the same
 * way), the parent's fd is checked to be root + segments (assertFdIs), the temp file is made
 * O_CREAT|O_EXCL|O_NOFOLLOW inside it (or in a launcher temp dir on its filesystem, `tempDirs`),
 * written, fsync'ed and renamed to its name inside the same open folder, then the parent's fd is
 * checked again and the name must hold our inode. Our own file is removed again on any failure.
 * An fs error names the folders asked for, not their `/proc/self/fd` paths (namedByFolders).
 */
function beginThroughFds(root, segments, data, options) {
  // fd → the folder it was opened at (root + the segments so far).
  const folders = new Map();
  const named = (error) => namedByFolders(error, folders);
  let write;
  try {
    write = beginThroughOpenFolders(root, segments, data, options, folders);
  } catch (error) {
    throw named(error);
  }
  return {
    fd: write.fd,
    commit: () => {
      try {
        return write.commit();
      } catch (error) {
        throw named(error);
      }
    },
    abort: (error) => named(write.abort(error)),
  };
}

function beginThroughOpenFolders(root, segments, data, { mode, allowDot, tempDirs, verify }, folders) {
  if (segments.length === 0) throw new GuardError(400, "no file name");
  ensureRoot(root);
  const names = segments.map((segment, index) => assertSegment(segment, "path segment", { allowDot: allowDot && index === segments.length - 1 }));
  const rootReal = fs.realpathSync(root);
  const openDirFd = (dirPath, at) => {
    let fd;
    try {
      fd = fs.openSync(dirPath, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
    } catch (error) {
      if (error.code === "ELOOP" || error.code === "ENOTDIR") throw new GuardError(403, "refusing to follow a symlink on the way");
      throw error;
    }
    folders.set(fd, at);
    return fd;
  };
  const opened = [];
  const closeFolders = () => {
    for (const fd of opened.splice(0)) fs.closeSync(fd);
  };
  let dirFd = openDirFd(root, root);
  opened.push(dirFd);
  let fd;
  let ours = null;
  let tempPath;
  let inside;
  let name;
  let parent;
  try {
    assertFdIs(dirFd, root, [], rootReal);
    for (const [depth, segment] of names.slice(0, -1).entries()) {
      const next = `/proc/self/fd/${dirFd}/${segment}`;
      const stat = lstatOrNull(next);
      if (stat === null) fs.mkdirSync(next, { mode: 0o700 });
      else if (stat.isSymbolicLink()) throw new GuardError(403, `refusing to follow a symlink at ${segment}`);
      else if (!stat.isDirectory()) throw new GuardError(409, `${segment} is not a directory`);
      dirFd = openDirFd(next, path.join(root, ...names.slice(0, depth + 1)));
      opened.push(dirFd);
    }
    parent = names.slice(0, -1);
    assertFdIs(dirFd, root, parent, rootReal);
    name = names.at(-1);
    const folderFd = dirFd;
    inside = (entry) => `/proc/self/fd/${folderFd}/${entry}`;
    const tempName = `.tmp-${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
    tempPath = tempDirs === undefined ? inside(tempName) : path.join(tempDirOn(fs.fstatSync(dirFd).dev, tempDirs), tempName);
    try {
      fd = fs.openSync(tempPath, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, mode);
    } catch (error) {
      throw tempDirs === undefined ? namedAsTarget(error, tempPath, inside(name)) : error;
    }
    try {
      ours = fs.fstatSync(fd);
      fs.writeFileSync(fd, data);
      fs.fchmodSync(fd, mode);
    } catch (error) {
      fs.closeSync(fd);
      removeIfSameFile(tempPath, ours);
      throw error;
    }
  } catch (error) {
    closeFolders();
    throw error;
  }
  const folderFd = dirFd;
  let fdOpen = true;
  const closeFd = () => {
    if (!fdOpen) return;
    fdOpen = false;
    fs.closeSync(fd);
  };
  const abort = (error) => {
    try {
      try {
        closeFd();
      } catch {
        // the error that matters is the caller's
      }
      removeIfSameFile(tempPath, ours);
    } finally {
      closeFolders();
    }
    return error;
  };
  const commit = () => {
    try {
      let renamed = false;
      try {
        closeFd();
        // Right before the rename: the open folder is still root + segments, and the name isn't a directory.
        assertFdIs(folderFd, root, parent, rootReal);
        const existing = lstatOrNull(inside(name));
        if (existing !== null && existing.isDirectory()) throw new GuardError(409, "target is a directory");
        // A link at the name is refused, as resolveManaged does (the rename would replace it, never follow it).
        if (existing !== null && existing.isSymbolicLink()) throw new GuardError(403, "refusing to replace a symlink");
        fs.renameSync(tempPath, inside(name));
        renamed = true;
        // After: the folder wasn't moved meanwhile, and the name holds what we wrote.
        assertFdIs(folderFd, root, parent, rootReal);
        const now = lstatOrNull(inside(name));
        if (now === null || now.ino !== ours.ino || now.dev !== ours.dev) throw changedError();
      } catch (error) {
        removeIfSameFile(renamed ? inside(name) : tempPath, ours);
        throw error;
      }
    } finally {
      closeFolders();
    }
    if (verify) verifyWritten(root, segments, data, allowDot);
    return path.join(root, ...segments);
  };
  return { fd, commit, abort };
}

/** The first of `candidates` on filesystem `dev` (made 0700 when missing): where a temp file can be renamed from. */
function tempDirOn(dev, candidates) {
  for (const candidate of candidates) {
    // A missing dir would be made on its nearest existing ancestor's filesystem.
    let probe = null;
    for (let dir = candidate; probe === null; dir = path.dirname(dir)) {
      probe = lstatOrNull(dir);
      if (path.dirname(dir) === dir) break;
    }
    if (probe === null || probe.dev !== dev) continue;
    ensureRoot(candidate);
    if (fs.lstatSync(candidate).dev === dev) return candidate;
  }
  throw new GuardError(409, "no launcher temp dir on the target's filesystem; refusing to make the temp file next to the target");
}

function removeIfSameFile(file, ours) {
  try {
    const now = lstatOrNull(file);
    if (now !== null && ours !== null && now.isFile() && now.ino === ours.ino && now.dev === ours.dev) fs.unlinkSync(file);
  } catch {
    // best effort; the original error is what the caller needs
  }
}

/** Removes a file or (with `recursive`) a directory inside the root; never follows symlinks. */
export function removeManaged(root, segments, { recursive = false, allowDot = false } = {}) {
  if (segments.length === 0) throw new GuardError(400, "refusing to remove a managed root");
  const target = resolveManaged(root, segments, { allowDot });
  if (!target.exists) return false;
  const stat = fs.lstatSync(target.path);
  if (stat.isDirectory()) {
    if (!recursive) throw new GuardError(409, "is a directory");
    assertResolvesInside(root, target.path, segments);
    // fs.rmSync never follows symlinks inside the tree; it unlinks them.
    fs.rmSync(target.path, { recursive: true, force: true });
  } else {
    fs.unlinkSync(target.path);
  }
  return true;
}

/** Plain files directly inside root/segments (no recursion), with sizes. Symlinks are skipped. */
/** A regular file's size and link count, checked like readManaged (no link anywhere), without reading it; null when missing. */
export function statManaged(root, segments, { strictFolders = false } = {}) {
  const target = resolveManaged(root, segments);
  if (!target.exists) return null;
  const rootReal = fs.realpathSync(root);
  let fd;
  let proved;
  try {
    ({ fd, proved } = openInside(rootReal, target.path, segments, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK));
  } catch (error) {
    if (error.code === "ELOOP") throw new GuardError(403, "refusing to read through a symlink");
    if (error.code === "ENOENT") return null;
    throw error;
  }
  try {
    assertFdIs(fd, root, segments, rootReal, { strictFolders, proved });
    const stat = fs.fstatSync(fd);
    return stat.isFile() ? { size: stat.size, nlink: stat.nlink } : null;
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * The entries of a directory root + segments, read through an fd opened O_DIRECTORY|O_NOFOLLOW and
 * checked like readManaged's (assertFdIs). On Linux the listing is read through the fd itself
 * (/proc/self/fd), streamed (opendir) and bounded: at most `maxEntries`, and each entry read takes
 * one from `budget.left` (shared across a walk), so a folder of a million names never holds the
 * launcher. Elsewhere the listing can only be read by path, which a swap can redirect. On macOS
 * the folder was opened through no link (O_NOFOLLOW_ANY), but its names are read by path again:
 * a name is only a candidate until it is opened here (readManaged, statManaged, this), which
 * refuses one that isn't really inside. Other hosts refuse it with `strictFolders` (a phone's
 * request, 409); the computer's own get the path, checked against the fd again afterwards. `[]`
 * when missing.
 */
export function readManagedDir(root, segments, { maxEntries = 500, budget = { left: 5000 }, strictFolders = false } = {}) {
  const target = resolveManaged(root, segments);
  if (!target.exists) return [];
  const rootReal = fs.realpathSync(root);
  let fd;
  let proved;
  try {
    ({ fd, proved } = openInside(rootReal, target.path, segments, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW));
  } catch (error) {
    if (error.code === "ELOOP" || error.code === "ENOTDIR") throw new GuardError(403, "refusing to list through a symlink");
    if (error.code === "ENOENT") return [];
    throw error;
  }
  try {
    assertFdIs(fd, root, segments, rootReal, { strictFolders, proved });
    const viaFd = fdPath(fd) !== null;
    if (!viaFd && !proved && strictFolders) throw new GuardError(409, NO_FD_CHECK, "no_fd_check");
    const entries = [];
    const handle = fs.opendirSync(viaFd ? `/proc/self/fd/${fd}` : proved ? path.join(rootReal, ...segments) : target.path, { bufferSize: 64 });
    try {
      while (entries.length < maxEntries && budget.left > 0) {
        const entry = handle.readSync();
        if (entry === null) break;
        budget.left -= 1;
        entries.push({ name: entry.name, isFile: entry.isFile(), isDirectory: entry.isDirectory() });
      }
    } finally {
      handle.closeSync();
    }
    if (!viaFd) assertFdIs(fd, root, segments, rootReal, { proved });
    return entries.toSorted((a, b) => a.name.localeCompare(b.name));
  } finally {
    fs.closeSync(fd);
  }
}

export function listManaged(root, segments) {
  const target = resolveManaged(root, segments);
  if (!target.exists) return [];
  const stat = fs.lstatSync(target.path);
  if (!stat.isDirectory()) throw new GuardError(409, "not a directory");
  return fs
    .readdirSync(target.path, { withFileTypes: true })
    .filter((entry) => entry.isFile() && SEGMENT.test(entry.name) && !entry.name.startsWith(".tmp-"))
    .map((entry) => ({ name: entry.name, size: fs.lstatSync(path.join(target.path, entry.name)).size }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** chmod a managed file without following a symlink (no-op when missing). */
export function chmodManaged(root, segments, mode, { allowDot = false } = {}) {
  const target = resolveManaged(root, segments, { allowDot });
  if (!target.exists) return false;
  // O_NONBLOCK for the same reason as readManaged; only regular files are chmod'ed.
  const fd = fs.openSync(target.path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    if (!fs.fstatSync(fd).isFile()) throw new GuardError(409, "not a regular file");
    fs.fchmodSync(fd, mode);
  } finally {
    fs.closeSync(fd);
  }
  return true;
}

/**
 * An empty read-only (0444) regular file of ours: what Codex's bwrap leaves on the host as the
 * mount point of a read deny on a missing path. Nobody makes one by hand where a credential dir
 * or a Bot folder belongs.
 */
export function isPlaceholder(file) {
  try {
    const stat = fs.lstatSync(file);
    return stat.isFile() && stat.size === 0 && (stat.mode & 0o777) === 0o444 && stat.uid === process.getuid?.();
  } catch {
    return false;
  }
}

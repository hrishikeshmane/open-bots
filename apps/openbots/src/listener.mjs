// Who listens on a loopback port, from Linux's /proc (security review of fresh-install QA FI-03).
// Before the CLI hands this install's secrets to a port (a pairing link with the pairing code and
// the launcher token, a cached T3 session it checks), it checks that the socket listening there is
// held by this install's own process: the supervisor (the launcher API, the web app) or a process
// in its group (T3). The socket's owner is in /proc/net/tcp{,6}; which process holds it, in
// /proc/<pid>/fd (readable for this user's processes only). Without /proc/net (macOS) `supported`
// is false and callers rely on what proves itself without a secret (the launcher API's challenge)
// or on local checks.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const LISTEN = "0A";
const LITTLE_ENDIAN = os.endianness() === "LE";

/** /proc/net/tcp's address words are 32-bit integers in host byte order. */
function addressBytes(hex) {
  const bytes = Buffer.alloc(hex.length / 2);
  for (let word = 0; word < hex.length / 8; word += 1) {
    const value = Number.parseInt(hex.slice(word * 8, word * 8 + 8), 16);
    if (LITTLE_ENDIAN) bytes.writeUInt32LE(value, word * 4);
    else bytes.writeUInt32BE(value, word * 4);
  }
  return bytes;
}

/**
 * A socket bound here takes connections to 127.0.0.1: 127.0.0.1, 0.0.0.0, ::, ::ffff:127.0.0.1.
 * `v6Loopback`: [::1] too (a browser's `localhost` may try it first).
 */
function takesLoopback(hex, { v6Loopback = false } = {}) {
  const bytes = addressBytes(hex);
  const v4 = (b) => [...b].join(".");
  if (bytes.length === 4) return ["127.0.0.1", "0.0.0.0"].includes(v4(bytes));
  if (bytes.length !== 16) return false;
  if (bytes.every((byte) => byte === 0)) return true;
  if (v6Loopback && bytes.subarray(0, 15).every((byte) => byte === 0) && bytes[15] === 1) return true;
  const mapped = bytes.subarray(0, 10).every((byte) => byte === 0) && bytes[10] === 0xff && bytes[11] === 0xff;
  return mapped && v4(bytes.subarray(12)) === "127.0.0.1";
}

/** LISTEN sockets that take 127.0.0.1:`port` (and [::1] with `v6Loopback`): `[{ uid, inode }]`, or null without /proc/net. */
export function loopbackListeners(port, { procRoot = "/proc", v6Loopback = false } = {}) {
  const tables = [];
  for (const name of ["tcp", "tcp6"]) {
    try {
      tables.push(fs.readFileSync(path.join(procRoot, "net", name), "utf8"));
    } catch {
      // no IPv6, or no /proc/net at all
    }
  }
  if (tables.length === 0) return null;
  const found = [];
  for (const table of tables) {
    for (const line of table.split("\n").slice(1)) {
      // sl local_address rem_address st tx:rx tr:when retrnsmt uid timeout inode …
      const fields = line.trim().split(/\s+/);
      if (fields.length < 10 || fields[3] !== LISTEN) continue;
      const [address, portHex] = fields[1].split(":");
      if (Number.parseInt(portHex, 16) !== port || !takesLoopback(address, { v6Loopback })) continue;
      found.push({ uid: Number(fields[7]), inode: Number(fields[9]) });
    }
  }
  return found;
}

/** The pids among `pids` holding a socket with one of these inodes (only this user's fds are readable). */
export function socketHolders(inodes, pids, { procRoot = "/proc" } = {}) {
  const wanted = new Set(inodes.map((inode) => `socket:[${inode}]`));
  const holders = new Map();
  for (const pid of pids) {
    const fdDir = path.join(procRoot, String(pid), "fd");
    let fds;
    try {
      fds = fs.readdirSync(fdDir);
    } catch {
      continue;
    }
    for (const fd of fds) {
      let link;
      try {
        link = fs.readlinkSync(path.join(fdDir, fd));
      } catch {
        continue;
      }
      if (wanted.has(link)) holders.set(link, pid);
    }
  }
  return holders;
}

/** Every process of this user holding one of these socket inodes (scans /proc/<pid>/fd; others' are unreadable). */
export function processesHolding(inodes, { procRoot = "/proc" } = {}) {
  let entries;
  try {
    entries = fs.readdirSync(procRoot);
  } catch {
    return [];
  }
  const wanted = new Set(inodes.map((inode) => `socket:[${inode}]`));
  const holders = [];
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    const fdDir = path.join(procRoot, entry, "fd");
    let fds;
    try {
      fds = fs.readdirSync(fdDir);
    } catch {
      continue;
    }
    for (const fd of fds) {
      let link;
      try {
        link = fs.readlinkSync(path.join(fdDir, fd));
      } catch {
        continue;
      }
      if (wanted.has(link)) {
        holders.push(Number(entry));
        break;
      }
    }
  }
  return holders.toSorted((a, b) => a - b);
}

/** A process's working directory and argv (this user's processes only), or null. */
export function processInfo(pid, { procRoot = "/proc" } = {}) {
  try {
    return {
      cwd: fs.readlinkSync(path.join(procRoot, String(pid), "cwd")),
      argv: fs.readFileSync(path.join(procRoot, String(pid), "cmdline"), "utf8").split("\0").filter(Boolean),
    };
  } catch {
    return null;
  }
}

/** The pids in process group `pgid` (the supervisor leads its own; T3 is in it), from /proc/<pid>/stat. */
export function processGroup(pgid, { procRoot = "/proc" } = {}) {
  if (!Number.isInteger(pgid) || pgid <= 1) return [];
  let entries;
  try {
    entries = fs.readdirSync(procRoot);
  } catch {
    return [];
  }
  const pids = [];
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const stat = fs.readFileSync(path.join(procRoot, entry, "stat"), "utf8");
      // pid (comm) state ppid pgrp …: comm may hold spaces and parentheses.
      const pgrp = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[2]);
      if (pgrp === pgid) pids.push(Number(entry));
    } catch {
      // gone, or not ours to read
    }
  }
  return pids;
}

const pidList = (pids) => `pid ${pids.slice(0, 3).join(", ")}${pids.length > 3 ? " …" : ""}`;

/**
 * Is the listener on 127.0.0.1:`port` this install's? `pids`: the processes that may hold it, or
 * null for "any process of this user". Answers `{ supported: false }` without /proc/net; else
 * `{ supported: true, listening, ok, reason, holders }`: when another process of this user holds
 * it, `holders` are the pids that do and `reason` names them. Every socket that takes the port must
 * pass: another user's listener on 0.0.0.0 next to ours is refused (`holders` stays empty).
 */
export function checkListener(port, { pids = null, uid = process.getuid?.() ?? null, procRoot = "/proc" } = {}) {
  const listeners = loopbackListeners(port, { procRoot });
  if (listeners === null || uid === null) return { supported: false, listening: null, ok: null, reason: "no /proc/net here", holders: [] };
  if (listeners.length === 0) return { supported: true, listening: false, ok: false, reason: `nothing listens on 127.0.0.1:${port}`, holders: [] };
  const foreign = listeners.find((listener) => listener.uid !== uid);
  if (foreign) return { supported: true, listening: true, ok: false, reason: `a process of another user (uid ${foreign.uid}) listens on 127.0.0.1:${port}`, holders: [] };
  if (pids === null) return { supported: true, listening: true, ok: true, reason: null, holders: [] };
  const held = socketHolders(listeners.map((listener) => listener.inode), pids, { procRoot });
  const unheld = listeners.filter((listener) => !held.has(`socket:[${listener.inode}]`));
  if (unheld.length > 0) {
    const holders = processesHolding(unheld.map((listener) => listener.inode), { procRoot });
    const who = holders.length > 0 ? pidList(holders) : "pid unknown";
    const ours = pids.length > 0 ? pidList(pids) : "it is not running";
    return { supported: true, listening: true, ok: false, reason: `another process of yours (${who}) listens on 127.0.0.1:${port}, not this install's (${ours})`, holders };
  }
  return { supported: true, listening: true, ok: true, reason: null, holders: [] };
}

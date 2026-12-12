// Who listens on a loopback port (security review of fresh-install QA FI-03). Before the CLI hands
// this install's secrets to a port (a pairing link with the pairing code and the launcher token, a
// cached T3 session it checks), it checks that the socket listening there is held by this install's
// own process: the supervisor (the launcher API, the web app) or a process in its group (T3).
// Linux: the socket's owner is in /proc/net/tcp{,6}; which process holds it, in /proc/<pid>/fd
// (readable for this user's processes only). macOS: `netstat -anv` lists every user's listening
// sockets with the pid that holds each, and `ps` says whose that pid is (lsof sees only this user's
// processes, so it can't tell a foreign listener). Where neither can be read `supported` is false.
import { spawnSync } from "node:child_process";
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

/**
 * A `netstat -anv -p tcp` row: proto, the queues, the local and foreign address, the state, four
 * counters, then who holds it. macOS prints that two ways, and the header says which:
 *   `process:pid`  `<process>:<pid>` in one column (a name may hold spaces); macOS 26
 *   `pid   epid`   the pid and the effective pid in two columns; macOS 15 and older
 */
const NETSTAT_ROWS = Object.freeze({
  named: /^tcp(?:4|6|46)?\s+\d+\s+\d+\s+(\S+)\s+\S+\s+LISTEN\s+\d+\s+\d+\s+\d+\s+\d+\s+.*?:(\d+)\s/,
  columns: /^tcp(?:4|6|46)?\s+\d+\s+\d+\s+(\S+)\s+\S+\s+LISTEN\s+\d+\s+\d+\s+\d+\s+\d+\s+(\d+)\s+\d+\s/,
});

/** Which row shape a netstat table has, from its header; null for a header this doesn't know (the caller then can't tell, and refuses). */
function netstatRowShape(table) {
  const header = table.split("\n").find((line) => /\bLocal Address\b/.test(line)) ?? "";
  if (/\bprocess:pid\b/.test(header)) return NETSTAT_ROWS.named;
  if (/\bpid\s+epid\b/.test(header)) return NETSTAT_ROWS.columns;
  return null;
}

/** netstat's local address (`127.0.0.1.4773`, `*.4773`, `::1.4773`) taking 127.0.0.1:`port` (and [::1] with `v6Loopback`). */
function netstatTakesLoopback(local, port, { v6Loopback = false } = {}) {
  const at = local.lastIndexOf(".");
  if (at < 0 || Number(local.slice(at + 1)) !== port) return false;
  const address = local.slice(0, at);
  return ["127.0.0.1", "*", "0.0.0.0", "::", "::ffff:127.0.0.1"].includes(address) || (v6Loopback && address === "::1");
}

/**
 * macOS: LISTEN sockets that take 127.0.0.1:`port` (and [::1] with `v6Loopback`), every user's,
 * from `netstat -anv -p tcp`: `[{ uid, pid }]`, `uid` from `ps` (null: the process is gone). null
 * when netstat can't be run, prints no table, or prints one whose columns this doesn't know.
 */
export function netstatListeners(port, { v6Loopback = false, run = spawnSync } = {}) {
  const table = run("/usr/sbin/netstat", ["-anv", "-p", "tcp"], { encoding: "utf8", timeout: 5000, env: { PATH: "/usr/bin:/bin:/usr/sbin" } });
  if (table.status !== 0 || typeof table.stdout !== "string" || !/\bLocal Address\b/.test(table.stdout)) return null;
  const row = netstatRowShape(table.stdout);
  if (row === null) return null;
  const pids = [];
  for (const line of table.stdout.split("\n")) {
    const match = row.exec(line.trim());
    if (match && netstatTakesLoopback(match[1], port, { v6Loopback })) pids.push(Number(match[2]));
  }
  if (pids.length === 0) return [];
  const owners = run("/bin/ps", ["-o", "pid=,uid=", "-p", [...new Set(pids)].join(",")], { encoding: "utf8", timeout: 5000, env: { PATH: "/usr/bin:/bin" } });
  const uids = new Map();
  for (const line of String(owners.stdout ?? "").split("\n")) {
    const [pid, uid] = line.trim().split(/\s+/).map(Number);
    if (Number.isInteger(pid) && Number.isInteger(uid)) uids.set(pid, uid);
  }
  return pids.map((pid) => ({ uid: uids.get(pid) ?? null, pid }));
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

/**
 * A process's working directory and argv (this user's processes only), or null. macOS: argv from
 * `ps` (split at spaces, for messages only) and the working directory from `lsof` (null if unknown).
 */
export function processInfo(pid, { procRoot = "/proc", platform = process.platform, run = spawnSync } = {}) {
  if (platform === "darwin") {
    const result = run("/bin/ps", ["-ww", "-o", "args=", "-p", String(pid)], { encoding: "utf8", timeout: 5000, env: { PATH: "/usr/bin:/bin" } });
    const argv = result.status === 0 ? String(result.stdout ?? "").trim().split(/\s+/).filter(Boolean) : [];
    if (argv.length === 0) return null;
    // Its working directory, from lsof's machine-readable cwd line ("n/path"); null when lsof can't say.
    const cwdResult = run("/usr/sbin/lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"], { encoding: "utf8", timeout: 5000, env: { PATH: "/usr/bin:/bin:/usr/sbin" } });
    const cwdLine = cwdResult.status === 0 ? String(cwdResult.stdout ?? "").split("\n").find((line) => line.startsWith("n/")) : undefined;
    return { cwd: cwdLine === undefined ? null : cwdLine.slice(1), argv };
  }
  try {
    return {
      cwd: fs.readlinkSync(path.join(procRoot, String(pid), "cwd")),
      argv: fs.readFileSync(path.join(procRoot, String(pid), "cmdline"), "utf8").split("\0").filter(Boolean),
    };
  } catch {
    return null;
  }
}

/** The pids in process group `pgid` (the supervisor leads its own; T3 is in it), from /proc/<pid>/stat; macOS: from `ps`. */
export function processGroup(pgid, { procRoot = "/proc", platform = process.platform, run = spawnSync } = {}) {
  if (!Number.isInteger(pgid) || pgid <= 1) return [];
  if (platform === "darwin") {
    const result = run("/bin/ps", ["-A", "-o", "pid=,pgid="], { encoding: "utf8", timeout: 5000, env: { PATH: "/usr/bin:/bin" } });
    return String(result.stdout ?? "")
      .split("\n")
      .map((line) => line.trim().split(/\s+/).map(Number))
      .filter(([pid, group]) => Number.isInteger(pid) && group === pgid)
      .map(([pid]) => pid);
  }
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
 * The verdict on `listeners` (`[{ uid, … }]`, every socket taking the port): another user's fails;
 * with `pids`, so does one no pid among them holds. `unheld(pids)`: the listeners none of `pids`
 * holds; `holdersOf(listeners)`: the pids of this user that do hold them.
 */
function verdict(port, listeners, { pids, uid, unheld, holdersOf }) {
  if (listeners.length === 0) return { supported: true, listening: false, ok: false, reason: `nothing listens on 127.0.0.1:${port}`, holders: [] };
  const foreign = listeners.find((listener) => listener.uid !== uid);
  if (foreign) {
    const who = foreign.uid === null ? "a process that is gone or can't be read" : `a process of another user (uid ${foreign.uid})`;
    return { supported: true, listening: true, ok: false, reason: `${who} listens on 127.0.0.1:${port}`, holders: [] };
  }
  if (pids === null) return { supported: true, listening: true, ok: true, reason: null, holders: [] };
  const left = unheld(pids);
  if (left.length > 0) {
    const holders = holdersOf(left);
    const who = holders.length > 0 ? pidList(holders) : "pid unknown";
    const ours = pids.length > 0 ? pidList(pids) : "it is not running";
    return { supported: true, listening: true, ok: false, reason: `another process of yours (${who}) listens on 127.0.0.1:${port}, not this install's (${ours})`, holders };
  }
  return { supported: true, listening: true, ok: true, reason: null, holders: [] };
}

/**
 * Is the listener on 127.0.0.1:`port` this install's? `pids`: the processes that may hold it, or
 * null for "any process of this user". Answers `{ supported: false }` where the listeners can't be
 * read (no /proc/net on Linux, no netstat on macOS, another platform); else `{ supported: true,
 * listening, ok, reason, holders }`: when another process of this user holds it, `holders` are the
 * pids that do and `reason` names them. Every socket that takes the port must pass: another user's
 * listener on 0.0.0.0 next to ours is refused (`holders` stays empty).
 */
export function checkListener(port, { pids = null, uid = process.getuid?.() ?? null, procRoot = "/proc", platform = process.platform, run = spawnSync } = {}) {
  const unsupported = (reason) => ({ supported: false, listening: null, ok: null, reason, holders: [] });
  if (uid === null) return unsupported("no user id here");
  if (platform === "darwin") {
    const listeners = netstatListeners(port, { run });
    if (listeners === null) return unsupported("netstat can't be read here");
    return verdict(port, listeners, {
      pids,
      uid,
      unheld: (ours) => listeners.filter((listener) => !ours.includes(listener.pid)),
      holdersOf: (left) => [...new Set(left.map((listener) => listener.pid))].toSorted((a, b) => a - b),
    });
  }
  const listeners = platform === "linux" ? loopbackListeners(port, { procRoot }) : null;
  if (listeners === null) return unsupported(platform === "linux" ? "no /proc/net here" : `no listener check on ${platform}`);
  return verdict(port, listeners, {
    pids,
    uid,
    unheld: (ours) => {
      const held = socketHolders(listeners.map((listener) => listener.inode), ours, { procRoot });
      return listeners.filter((listener) => !held.has(`socket:[${listener.inode}]`));
    },
    holdersOf: (left) => processesHolding(left.map((listener) => listener.inode), { procRoot }),
  });
}

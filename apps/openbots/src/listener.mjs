// Who listens on a loopback port (security review of fresh-install QA FI-03). Before the CLI hands
// this install's secrets to a port (a pairing link with the pairing code and the launcher token, a
// cached T3 session it checks), it checks that the socket listening there is held by this install's
// own process: the supervisor (the launcher API, the web app) or a process in its group (T3).
// Linux: the socket's owner is in /proc/net/tcp{,6}; which process holds it, in /proc/<pid>/fd
// (readable for this user's processes only). macOS: `netstat -anv` lists every user's listening
// sockets with the pid that holds each, and `ps` says whose that pid is. Where that can't be read
// `supported` is false.
//
// macOS 27 gives programs no netstat table at all: exit 0, not one byte (issue #603: on 27.3 those
// signed ad hoc, as the desktop app is; on GitHub's 27.0.1 every one tried). Only then is `lsof` asked
// (macSockets). Without root it shows this user's processes alone, so it can say "one of ours holds
// this", never "nobody does": with nothing seen `listening` is null, not false, and no caller may read
// that as a free port.
import { execFile, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const LISTEN = "0A";
const ESTABLISHED = "01";
const SYN_RECEIVED = "03";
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

const SOCKET_TABLES = Object.freeze(["tcp", "tcp6"]);

/** /proc/net/tcp{,6} as text, read off this thread: whole, they take 50 to 100 ms with 6,000 connections on the computer. */
async function socketTables(procRoot) {
  // No IPv6, or no /proc/net at all: null.
  const read = await Promise.all(SOCKET_TABLES.map((name) => fs.promises.readFile(path.join(procRoot, "net", name), "utf8").catch(() => null)));
  return read.filter((table) => table !== null);
}

function socketTablesNow(procRoot) {
  const tables = [];
  for (const name of SOCKET_TABLES) {
    try {
      tables.push(fs.readFileSync(path.join(procRoot, "net", name), "utf8"));
    } catch {
      // no IPv6, or no /proc/net at all
    }
  }
  return tables;
}

/** The rows of the socket tables that name `port`, as fields; null without any (no /proc/net at all). */
function socketRows(tables, port) {
  if (tables.length === 0) return null;
  // sl local_address rem_address st tx:rx tr:when retrnsmt uid timeout inode …
  const named = `:${port.toString(16).toUpperCase().padStart(4, "0")} `;
  return tables.flatMap((table) => table.split("\n").slice(1).filter((line) => line.includes(named)).map((line) => line.trim().split(/\s+/)).filter((fields) => fields.length >= 10));
}

/** LISTEN sockets that take 127.0.0.1:`port` (and [::1] with `v6Loopback`): `[{ uid, inode }]`, or null without /proc/net. */
export function loopbackListeners(port, { procRoot = "/proc", v6Loopback = false, tables = socketTablesNow(procRoot) } = {}) {
  const rows = socketRows(tables, port);
  if (rows === null) return null;
  const found = [];
  for (const fields of rows) {
    if (fields[3] !== LISTEN) continue;
    const [address, portHex] = fields[1].split(":");
    if (Number.parseInt(portHex, 16) !== port || !takesLoopback(address, { v6Loopback })) continue;
    found.push({ uid: Number(fields[7]), inode: Number(fields[9]) });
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
  named: /^tcp(?:4|6|46)?\s+\d+\s+\d+\s+(?<local>\S+)\s+(?<foreign>\S+)\s+(?<state>[A-Z_0-9]+)\s+\d+\s+\d+\s+\d+\s+\d+\s+.*?:(?<pid>\d+)\s/,
  columns: /^tcp(?:4|6|46)?\s+\d+\s+\d+\s+(?<local>\S+)\s+(?<foreign>\S+)\s+(?<state>[A-Z_0-9]+)\s+\d+\s+\d+\s+\d+\s+\d+\s+(?<pid>\d+)\s+\d+\s/,
});

/** Which row shape a netstat table has, from its header; null for a header this doesn't know (the caller then can't tell, and refuses). */
function netstatRowShape(table) {
  const header = table.split("\n").find((line) => /\bLocal Address\b/.test(line)) ?? "";
  if (/\bprocess:pid\b/.test(header)) return NETSTAT_ROWS.named;
  if (/\bpid\s+epid\b/.test(header)) return NETSTAT_ROWS.columns;
  return null;
}

/** An address as netstat or lsof prints it that takes 127.0.0.1 (and [::1] with `v6Loopback`). */
const nameTakesLoopback = (address, { v6Loopback = false } = {}) => ["127.0.0.1", "*", "0.0.0.0", "::", "::ffff:127.0.0.1"].includes(address) || (v6Loopback && address === "::1");

/** `<address><separator><port>` as `{ address, port }` (`*.*`: port NaN); lsof's [::1] without its brackets. */
function endOf(text, separator) {
  const at = text.lastIndexOf(separator);
  return { address: text.slice(0, Math.max(at, 0)).replace(/^\[(.*)\]$/, "$1"), port: at < 0 ? Number.NaN : Number(text.slice(at + 1)) };
}

/** netstat's table as rows `{ near, far, state, pid }`, or null for one this doesn't know. */
function netstatRows(table) {
  const shape = netstatRowShape(table);
  if (shape === null) return null;
  return table.split("\n").flatMap((line) => {
    const match = shape.exec(line.trim())?.groups;
    return match ? [{ near: endOf(match.local, "."), far: endOf(match.foreign, "."), state: match.state, pid: Number(match.pid) }] : [];
  });
}

/**
 * `lsof -F` output as rows `{ near, far, state, pid, uid }`, or null for one this doesn't know: a line
 * a field, `p` and `u` for each process, then `f`, `n` (`near` or `near->far`) and `TST=<state>` for
 * each of its sockets.
 */
function lsofRows(text) {
  const rows = [];
  let holder = { pid: Number.NaN, uid: Number.NaN };
  for (const line of text.split("\n")) {
    const value = line.slice(1);
    if (line[0] === "p") holder = { pid: Number(value), uid: Number.NaN };
    else if (line[0] === "u") holder.uid = value === "" ? Number.NaN : Number(value);
    else if (line[0] === "f") rows.push({ holder, name: "", state: null });
    else if (line[0] === "n" && rows.length > 0) rows.at(-1).name = value;
    else if (line.startsWith("TST=") && rows.length > 0) rows.at(-1).state = line.slice(4);
  }
  if (rows.length === 0 || rows.some((row) => !Number.isInteger(row.holder.pid) || !Number.isInteger(row.holder.uid) || row.name === "" || row.state === null)) return null;
  return rows.map(({ holder: { pid, uid }, name, state }) => {
    const [near, far = ""] = name.split("->");
    return { near: endOf(near, ":"), far: endOf(far, ":"), state, pid, uid };
  });
}

const NETSTAT = Object.freeze(["/usr/sbin/netstat", Object.freeze(["-anv", "-p", "tcp"])]);
const LSOF = "/usr/sbin/lsof";
// -w: without its warnings (a disk that is slow or gone); an error is still said, and then it can't tell.
const lsofCommand = (port) => [LSOF, ["-w", "-nP", "-a", `-iTCP:${port}`, "-FpuftnPT"]];
const MAC_RUN = Object.freeze({ encoding: "utf8", timeout: 5000, maxBuffer: 16 * 1024 * 1024, env: { PATH: "/usr/bin:/bin:/usr/sbin" } });

/** What came back from a command, for the log: its exit code and byte count, never the output itself. */
const cameBack = ({ status, stdout }) => `${Number.isInteger(status) ? `exit ${status}` : "no exit code"}, ${Buffer.byteLength(String(stdout ?? ""))} bytes`;
const silent = ({ stdout, stderr }) => stdout === "" && (stderr ?? "") === "";

/**
 * macOS: the sockets that name `port`, as `{ rows, everyone }`, or `{ rows: null, reason }` when it
 * can't tell. `everyone`: every user's (netstat); false: only this user's (lsof, asked when netstat
 * exits 0 with no output at all, and for nothing else: a netstat that fails, or prints a table this
 * doesn't know, can't tell). A generator, so there is one reader for both ways to run a command
 * (macSocketsNow, macSocketsAway): it yields `[command, args]` and takes `{ status, stdout, stderr }`.
 */
function* macSockets(port) {
  const table = yield NETSTAT;
  if (table.status !== 0 || typeof table.stdout !== "string" || !silent(table)) {
    const rows = table.status === 0 && typeof table.stdout === "string" ? netstatRows(table.stdout) : null;
    return rows === null ? { rows, reason: `netstat can't be read here (${cameBack(table)})` } : { rows, everyone: true };
  }
  const listed = yield lsofCommand(port);
  // Exit 1 and not a word: no socket of this user's names the port.
  if (listed.status === 1 && silent(listed)) return { rows: [], everyone: false };
  const rows = listed.status === 0 && typeof listed.stdout === "string" ? lsofRows(listed.stdout) : null;
  return rows === null ? { rows, reason: `netstat can't be read here (${cameBack(table)}), nor lsof (${cameBack(listed)})` } : { rows, everyone: false };
}

/** macSockets on this thread. */
function macSocketsNow(port, run) {
  const steps = macSockets(port);
  let step = steps.next();
  while (!step.done) step = steps.next(run(step.value[0], step.value[1], MAC_RUN));
  return step.value;
}

/** A command off this thread: spawnSync's `{ status, stdout, stderr }`. */
const runAway = (command, args) =>
  new Promise((resolve) => {
    execFile(command, args, MAC_RUN, (error, stdout, stderr) => resolve({ status: error === null ? 0 : typeof error.code === "number" ? error.code : null, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") }));
  });
const netstatAsync = () => runAway(...NETSTAT);
const lsofAsync = (port) => runAway(...lsofCommand(port));

/** macSockets off this thread. */
async function macSocketsAway(port, { netstat, lsof }) {
  const steps = macSockets(port);
  let step = steps.next();
  while (!step.done) step = steps.next(await (step.value[0] === LSOF ? lsof(port) : netstat()));
  return step.value;
}

/**
 * macOS: LISTEN sockets that take 127.0.0.1:`port` (and [::1] with `v6Loopback`), as `{ listeners:
 * [{ uid, pid }], everyone }` (`uid` null: the process is gone), or `{ listeners: null, reason }` when
 * it can't tell. `everyone: false`: only this user's could be seen, so an empty list doesn't say that
 * nobody listens (macSockets).
 */
export function macListeners(port, { v6Loopback = false, run = spawnSync, sockets = macSocketsNow(port, run) } = {}) {
  if (sockets.rows === null) return { listeners: null, reason: sockets.reason };
  const { everyone } = sockets;
  const rows = sockets.rows.filter((row) => row.state === "LISTEN" && row.near.port === port && nameTakesLoopback(row.near.address, { v6Loopback }));
  if (!everyone || rows.length === 0) return { listeners: rows.map(({ uid, pid }) => ({ uid, pid })), everyone };
  const owners = run("/bin/ps", ["-o", "pid=,uid=", "-p", [...new Set(rows.map((row) => row.pid))].join(",")], { encoding: "utf8", timeout: 5000, env: { PATH: "/usr/bin:/bin" } });
  const uids = new Map();
  for (const line of String(owners.stdout ?? "").split("\n")) {
    const [pid, uid] = line.trim().split(/\s+/).map(Number);
    if (Number.isInteger(pid) && Number.isInteger(uid)) uids.set(pid, uid);
  }
  return { listeners: rows.map(({ pid }) => ({ uid: uids.get(pid) ?? null, pid })), everyone };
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
  const steps = holdingSteps(inodes, { procRoot });
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/** The same scan with the thread given back every few processes: whole, it took 140 ms on a computer with many. */
async function processesHoldingInTurns(inodes, { procRoot = "/proc", perTurn = 8 } = {}) {
  const steps = holdingSteps(inodes, { procRoot });
  let step = steps.next();
  for (let count = 1; !step.done; count += 1) {
    if (count % perTurn === 0) await new Promise((resolve) => setImmediate(resolve));
    step = steps.next();
  }
  return step.value;
}

/** The scan: it pauses (yields) before each process. */
function* holdingSteps(inodes, { procRoot }) {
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
    yield;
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
function verdict(port, listeners, { pids, uid, unheld, holdersOf, names }) {
  if (listeners.length === 0) return { supported: true, listening: false, ok: false, reason: `nothing listens on 127.0.0.1:${port}`, holders: [] };
  const foreign = listeners.find((listener) => listener.uid !== uid);
  if (foreign) {
    const who = foreign.uid === null ? "a process that is gone or can't be read" : `a process of another user (uid ${foreign.uid})`;
    return { supported: true, listening: true, ok: false, reason: `${who} listens on 127.0.0.1:${port}`, holders: [] };
  }
  if (pids === null) return { supported: true, listening: true, ok: true, reason: null, holders: [] };
  const left = unheld(pids);
  if (left.length > 0) {
    const holders = names ? holdersOf(left) : [];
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
 * listening, ok, reason, holders }`. On macOS `listening` is null when no process of this user's listens
 * and another user's could not have been seen (macSockets): not ok, and no proof that the port is free.
 * Else: when another process of this user holds it, `holders` are the
 * pids that do and `reason` names them. Every socket that takes the port must pass: another user's
 * listener on 0.0.0.0 next to ours is refused (`holders` stays empty). `names: false`: `holders` is
 * left empty and the reason names no pid, which spares reading every process of the computer.
 */
export function checkListener(port, { pids = null, uid = process.getuid?.() ?? null, procRoot = "/proc", platform = process.platform, run = spawnSync, names = true, tables, sockets } = {}) {
  const unsupported = (reason) => ({ supported: false, listening: null, ok: null, reason, holders: [] });
  if (uid === null) return unsupported("no user id here");
  if (platform === "darwin") {
    const { listeners, everyone, reason } = macListeners(port, { run, ...(sockets === undefined ? {} : { sockets }) });
    if (listeners === null) return unsupported(reason);
    if (listeners.length === 0 && !everyone) return { supported: true, listening: null, ok: false, reason: `no program of this account listens on 127.0.0.1:${port}, and another account's can't be seen here`, holders: [] };
    return verdict(port, listeners, {
      pids,
      uid,
      names,
      unheld: (ours) => listeners.filter((listener) => !ours.includes(listener.pid)),
      holdersOf: (left) => [...new Set(left.map((listener) => listener.pid))].toSorted((a, b) => a - b),
    });
  }
  const listeners = platform === "linux" ? loopbackListeners(port, { procRoot, ...(tables === undefined ? {} : { tables }) }) : null;
  if (listeners === null) return unsupported(platform === "linux" ? "no /proc/net here" : `no listener check on ${platform}`);
  return verdict(port, listeners, {
    pids,
    uid,
    names,
    unheld: (ours) => {
      const held = socketHolders(listeners.map((listener) => listener.inode), ours, { procRoot });
      return listeners.filter((listener) => !held.has(`socket:[${listener.inode}]`));
    },
    holdersOf: (left) => processesHolding(left.map((listener) => listener.inode), { procRoot }),
  });
}

/** checkListener with the system's table read off this thread (Linux's /proc files, macOS's netstat or lsof): the launcher's thread answers meanwhile. */
export async function checkListenerAway(port, options = {}) {
  const { procRoot = "/proc", platform = process.platform, netstat = netstatAsync, lsof = lsofAsync } = options;
  if (platform === "linux") return checkListener(port, { ...options, tables: await socketTables(procRoot) });
  if (platform !== "darwin") return checkListener(port, options);
  return checkListener(port, { ...options, sockets: await macSocketsAway(port, { netstat, lsof }) });
}

/**
 * Who holds the far end of ONE open connection, this process's from 127.0.0.1:`localPort` to
 * 127.0.0.1:`port`: `ours` (one of `pids`), `other`, `waiting` (nobody has accepted it yet), `gone`
 * (closed at that end, or the process there is ending), or `unknown` (it can't be read here), each but `ours` with a `reason`. `doubt`: gone, and whoever accepted it wasn't seen, so it may have been another program. Unlike a look at who listens, this can't be
 * out of date: an accepted connection stays with the process that accepted it, whoever takes the
 * port next. Linux: the far end is a row of its own in /proc/net/tcp{,6}, whose inode is 0 until a
 * process accepts it. macOS: netstat names the pid (the listener's until it is accepted, and a
 * listener that closes takes its unaccepted connections with it); lsof has no row for that end until a
 * process of this user's accepts it, so an unaccepted connection and another user's both read `waiting`.
 */
export async function connectionPeer(port, localPort, { pids, uid = process.getuid?.() ?? null, procRoot = "/proc", platform = process.platform, netstat = netstatAsync, lsof = lsofAsync } = {}) {
  if (platform === "linux") {
    const rows = socketRows(await socketTables(procRoot), port);
    if (rows === null) return { peer: "unknown", reason: "no /proc/net here" };
    const ends = rows.filter((fields) => {
      const [near, nearPort] = fields[1].split(":");
      const [far, farPort] = fields[2].split(":");
      return Number.parseInt(nearPort, 16) === port && Number.parseInt(farPort, 16) === localPort && takesLoopback(near) && takesLoopback(far);
    });
    if (ends.length === 0 || ends.every((fields) => fields[3] === SYN_RECEIVED)) return { peer: "waiting", reason: "the connection has no other end yet" };
    // An ordinary connection has one far end; more than one can't be told apart, so all must be ours.
    if (ends.some((fields) => fields[3] !== ESTABLISHED)) return { peer: "gone", reason: "the other end closed the connection" };
    const inodes = ends.map((fields) => Number(fields[9]));
    if (inodes.includes(0)) return { peer: "waiting", reason: "nobody has accepted the connection yet" };
    const held = socketHolders(inodes, pids, { procRoot });
    if (inodes.every((inode) => held.has(`socket:[${inode}]`))) return { peer: "ours", reason: null };
    const holders = await processesHoldingInTurns(inodes, { procRoot });
    // Ours by its user and held by nobody: the process that accepted it is ending, as our server does at a
    // restart. (Another user's processes can't be read, so theirs is told by the uid. A program of this
    // user's that hides its files from it reads the same: refused either way, with nothing sent.)
    if (holders.length === 0 && ends.every((fields) => Number(fields[7]) === uid)) return { peer: "gone", doubt: true, reason: "the process at the other end is ending" };
    return { peer: "other", reason: `another process (${holders.length > 0 ? pidList(holders) : "pid unknown"}) accepted the connection to 127.0.0.1:${port}` };
  }
  if (platform === "darwin") {
    const { rows, reason } = await macSocketsAway(port, { netstat, lsof });
    if (rows === null) return { peer: "unknown", reason };
    const ends = rows.filter(({ near, far }) => near.port === port && far.port === localPort && nameTakesLoopback(near.address) && nameTakesLoopback(far.address));
    if (ends.length === 0) return { peer: "waiting", reason: "the connection has no other end yet" };
    if (ends.some((end) => end.state !== "ESTABLISHED")) return { peer: "gone", reason: "the other end closed the connection" };
    const holders = ends.map((end) => end.pid);
    return holders.every((pid) => pids.includes(pid)) ? { peer: "ours", reason: null } : { peer: "other", reason: `another process (${pidList(holders)}) holds the connection to 127.0.0.1:${port}` };
  }
  return { peer: "unknown", reason: `no connection check on ${platform}` };
}

// The launcher API's private door: a Unix socket in <state>/control/ that only this user (and root)
// can open or replace, for OpenBots' own programs. The API's port is a number any account on the
// computer may take while the launcher is down; the door is not. It is an address, not a permission:
// a request that comes through it needs the same key, and meets the same scopes and limits, as one on
// the port (server.mjs serves both with one handler).
//
//   openDoor()             the API's side: listens on it beside the port
//   launcherConnection()   the callers' side (controlCall.mjs, launcher.mjs, setup.mjs, t3GuardHook.mjs)
//
// Both use the door only where `doorAt` allows it. Where there is none (a path too long for a socket, a
// folder others can change, a launcher from before the door), a caller connects to the port and
// writes nothing until the other end is known to be this install's launcher (serverGuard.mjs
// checkedConnection). There is no third way. One door a port, so a dev sidecar has its own.
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";

import { isRecorded, lookAt, ownStart } from "../ownProcess.mjs";
import { ourProcess, readPidFile, writeWhole } from "../pidFile.mjs";
import { checkedConnection, createServerGuard } from "../serverGuard.mjs";

/** The longest path a socket takes, in bytes (sun_path without its final zero: 104 on macOS, 108 on Linux). */
export const DOOR_MAX_BYTES = Object.freeze({ darwin: 103, linux: 107 });

const doorName = (port) => `door-${port}`;
/** Who serves the port, for a caller that can't use the door: `{ pid, started }`. */
const recordName = (port) => `door-${port}.json`;

/**
 * Where the door of the API on `port` is, `{ file, problem: null }`, or `{ file: null, problem }` where there
 * may be none: the folder must be this user's alone (0700), and every folder above it one that only this
 * user or root can change. A sticky folder (/tmp) is one anyone can change, so it is refused too.
 */
export function doorAt(controlDir, port, { platform = process.platform, uid = process.getuid?.() ?? null } = {}) {
  const none = (problem) => ({ file: null, problem });
  if (uid === null || DOOR_MAX_BYTES[platform] === undefined) return none("this system has none");
  let folder;
  try {
    folder = fs.realpathSync(controlDir);
    for (let dir = folder; ; dir = path.dirname(dir)) {
      const { mode, uid: owner } = fs.lstatSync(dir);
      if (dir === folder ? owner !== uid || (mode & 0o077) !== 0 : (owner !== uid && owner !== 0) || (mode & 0o022) !== 0) return none(`others can change ${dir}`);
      if (dir === path.dirname(dir)) break;
    }
  } catch (error) {
    return none(`its folder can't be checked (${error?.code ?? error?.message})`);
  }
  const file = path.join(folder, doorName(port));
  const bytes = Buffer.byteLength(file);
  return bytes > DOOR_MAX_BYTES[platform] ? none(`its path is too long for a socket (${bytes} bytes)`) : { file, problem: null };
}

/** Records this process as the one that serves `port` for the install of `controlDir`. */
export function recordLauncher(controlDir, port) {
  writeWhole(path.join(controlDir, recordName(port)), `${JSON.stringify({ pid: process.pid, started: ownStart() })}\n`);
}

/** The accepted connections that came through a door: they have no address of their own to check. */
const doorSockets = new WeakSet();
export const cameThroughDoor = (socket) => doorSockets.has(socket);

/** Removes what the API on `port` left in `controlDir` (after a crash, a kill or a stop). Only while no launcher runs on that port. */
export function removeDoor(controlDir, port) {
  for (const name of [doorName(port), recordName(port)]) fs.rmSync(path.join(controlDir, name), { force: true });
}

/**
 * Listens on the door of `server`, an http.Server that already holds `port`: whatever has the door's
 * name then is a dead launcher's. Its connections are the server's own from there on (its handler, its
 * time limits). Also records who serves the port, for callers that can't use the door. Resolves
 * `{ problem, close() }`; `problem`: why there is no door, or null. Call `close()` before the port is
 * let go, or it could remove the next launcher's.
 */
export async function openDoor({ controlDir, port, server }) {
  let door = null;
  const close = () => {
    door?.close();
    removeDoor(controlDir, port);
  };
  try {
    removeDoor(controlDir, port);
    const { mode, uid } = fs.lstatSync(controlDir);
    if (uid === process.getuid?.() && (mode & 0o077) !== 0) fs.chmodSync(controlDir, 0o700);
    recordLauncher(controlDir, port);
    const { file, problem } = doorAt(controlDir, port);
    if (file === null) return { problem, close };
    door = net.createServer({ allowHalfOpen: true }, (socket) => {
      doorSockets.add(socket);
      server.emit("connection", socket);
    });
    await new Promise((resolve, reject) => {
      door.on("error", reject);
      door.listen(file, resolve);
    });
    fs.chmodSync(file, 0o600);
    return { problem: null, close };
  } catch (error) {
    close();
    return { problem: String(error?.message ?? error), close: () => {} };
  }
}

/** A file of this user's own, parsed; null for another account's (who could have put it there where the folder is one others can change). */
function readOwn(file, read) {
  try {
    const uid = process.getuid();
    const stat = fs.lstatSync(file);
    return stat.isFile() && stat.uid === uid ? read(file) : null;
  } catch {
    return null;
  }
}
const json = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

/** The processes that may answer on `port` as this install's launcher: the one that recorded itself, and the supervisor started on it. */
export function launcherPids(controlDir, port) {
  const pids = [];
  const record = readOwn(path.join(controlDir, recordName(port)), json);
  if (isRecorded(lookAt(record?.pid), record?.started)) pids.push(record.pid);
  const runDir = path.join(path.dirname(controlDir), "run");
  const marker = path.join(runDir, "supervisor.json");
  const supervisor = readOwn(path.join(runDir, "supervisor.pid"), readPidFile);
  if (supervisor !== null && readOwn(marker, json)?.control?.port === port && ourProcess(supervisor, marker) !== null) pids.push(supervisor);
  return pids;
}

/** The door's socket when it is there and this user's alone, else null. */
function doorFor(controlDir, port) {
  const { file } = doorAt(controlDir, port);
  if (file === null) return null;
  try {
    const stat = fs.lstatSync(file);
    return stat.isSocket() && stat.uid === process.getuid() && (stat.mode & 0o077) === 0 ? file : null;
  } catch {
    return null;
  }
}

/**
 * A `createConnection` for a request to this install's launcher API on `port`: through the door, else
 * on the port once its other end is known to be the launcher (then ServerNotOurs when it isn't, with
 * nothing written). A door nobody answers at is one a dead launcher left.
 */
export function launcherConnection({ controlDir, port, refused }) {
  const onPort = checkedConnection(createServerGuard({ port, pids: () => launcherPids(controlDir, port) }), { refused });
  return (options, callback) => {
    const file = doorFor(controlDir, port);
    if (file === null) return onPort(options, callback);
    const socket = net.connect({ path: file });
    const failed = () => onPort(options, callback);
    socket.once("error", failed);
    socket.once("connect", () => {
      socket.off("error", failed);
      callback(null, socket);
    });
    return undefined;
  };
}

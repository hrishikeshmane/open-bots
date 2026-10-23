// One gateway per token (docs/hld/channels.md §3.3), the locks the gateway child takes before
// any socket opens:
//
//   1. `instance.lock` in the channels dir: one gateway per state root;
//   2. a host-wide lock per bot token, `<runtimeLockDir>/<sha256(botToken)[:16]>.lock`: a second
//      state root on this computer (a dev root beside the installed one) with the same tokens
//      stands down instead of splitting Slack's events between two consumers.
//
// Both hold `{ pid, startedAt, root, nonce }` and are made O_CREAT|O_EXCL|O_NOFOLLOW (0600);
// a lock whose pid is gone (or that can't be read) is stale and taken over, like events/store.mjs's
// worker lock. The lock dir is 0700 and must be ours (not a symlink, our uid). A third gateway on
// another computer can't be locked out: that is the nonce detector's job (gateway.mjs).
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { resolveManaged } from "../control/fsguard.mjs";

export const INSTANCE_LOCK = "instance.lock";

/** Someone else holds a lock: `other` is same-root or another-root; `holder` its contents. */
export class LockHeldError extends Error {
  constructor(message, other, holder) {
    super(message);
    this.name = "LockHeldError";
    this.other = other;
    this.holder = holder;
  }
}

const uid = () => (typeof process.getuid === "function" ? process.getuid() : 0);

/** `$XDG_RUNTIME_DIR/openbots/channels`, else `<tmpdir>/openbots-<uid>/channels`. */
export function runtimeLockDir(env = process.env) {
  const runtime = typeof env.XDG_RUNTIME_DIR === "string" && path.isAbsolute(env.XDG_RUNTIME_DIR) ? env.XDG_RUNTIME_DIR : null;
  return runtime ? path.join(runtime, "openbots", "channels") : path.join(os.tmpdir(), `openbots-${uid()}`, "channels");
}

/** The per-token lock's file name: the first 16 hex characters of the bot token's sha256. */
export const tokenLockName = (botToken) => `${crypto.createHash("sha256").update(String(botToken)).digest("hex").slice(0, 16)}.lock`;

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

/** Makes `dir` (0700) and checks it and its parent are plain directories of ours. */
function ensurePrivateDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const each of [path.dirname(dir), dir]) {
    const stat = fs.lstatSync(each);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`${each} is not a plain directory; refusing it as the lock directory`);
    if (typeof process.getuid === "function" && stat.uid !== uid()) throw new Error(`${each} belongs to another user; refusing it as the lock directory`);
  }
  fs.chmodSync(dir, 0o700);
  return dir;
}

function readHolder(file) {
  try {
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      return JSON.parse(fs.readFileSync(fd, "utf8"));
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

/**
 * Takes the lock at `file` or throws LockHeldError (`classify(holder)` names `other`). A stale
 * one (dead pid, unreadable) is removed and taken. Returns `release()`.
 */
function takeLock(file, body, classify) {
  const text = `${JSON.stringify(body)}\n`;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
      try {
        fs.writeSync(fd, text);
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      return () => {
        const now = readHolder(file);
        if (now?.pid === body.pid && now?.nonce === body.nonce) fs.rmSync(file, { force: true });
      };
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      const holder = readHolder(file);
      if (holder && Number.isInteger(holder.pid) && holder.pid !== process.pid && alive(holder.pid)) {
        throw new LockHeldError(`another gateway holds ${path.basename(file)} (pid ${holder.pid})`, classify(holder), holder);
      }
      if (holder && holder.pid === process.pid && holder.nonce !== body.nonce) throw new LockHeldError(`this process already holds ${path.basename(file)}`, "same-root", holder);
      fs.rmSync(file, { force: true });
    }
  }
  throw new Error(`could not take ${file}`);
}

/** The per-state-root lock (`instance.lock` in the channels dir; another surface's gateway: `instance-<surface>.lock`). Returns `release()`. */
export function takeInstanceLock(channelsDir, { nonce, startedAt, root = channelsDir, name = INSTANCE_LOCK }) {
  const { path: file } = resolveManaged(channelsDir, [name], { create: true });
  return takeLock(file, { pid: process.pid, startedAt, root, nonce }, () => "same-root");
}

/** The host-wide per-token lock in `lockDir` (runtimeLockDir()). Returns `release()`. */
export function takeTokenLock(lockDir, botToken, { nonce, startedAt, root }) {
  const dir = ensurePrivateDir(lockDir);
  const file = path.join(dir, tokenLockName(botToken));
  return takeLock(file, { pid: process.pid, startedAt, root, nonce }, (holder) => (holder.root === root ? "same-root" : "another-root"));
}

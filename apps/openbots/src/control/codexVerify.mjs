// The offline suite's last pass, pinned to the Codex binary it ran (Fable round 2, change 2).
//
// "Allow this session" on a Codex Bot's command is safe only because Codex's session cache keeps
// the escalation bit: the same line asked again with `require_escalated` raises a new request,
// which the gate refuses (verify e2). If a Codex update dropped that bit, the escalated line would
// run with no request at all. Codex can update on its own, so the launcher allows the
// session option only while the installed binary is the one `npm run verify:codex-bots-offline`
// last passed on: the suite writes `<state>/control/codex-verified.json`, the launcher compares.
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

export const CODEX_VERIFY_FILE = "codex-verified.json";

/**
 * `$OPEN_BOTS_CODEX_NATIVE` resolved: the native binary a wrapper around `codex` runs (absolute
 * only), else null.
 */
export function codexNativeOverride(env = process.env) {
  const value = typeof env?.OPEN_BOTS_CODEX_NATIVE === "string" ? env.OPEN_BOTS_CODEX_NATIVE.trim() : "";
  if (value === "" || !path.isAbsolute(value)) return null;
  try {
    return fs.realpathSync(value);
  } catch {
    return path.resolve(value);
  }
}

/**
 * The native Codex binary behind `codex` (resolveCodex's answer): its own file, or for a wrapper
 * the binary `$OPEN_BOTS_CODEX_NATIVE` names (what the wrapper runs). Null when it can't be told.
 */
export function nativeCodexBinary(codex, { env = process.env } = {}) {
  if (codex === null || codex === undefined || typeof codex.realpath !== "string") return null;
  if (codex.wrapper !== true) return codex.realpath;
  return codexNativeOverride(env);
}

/** What identifies a binary without reading it: path, inode, size, mtime. Null when it can't be stat'ed. */
export function binaryIdentity(file) {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile()) return null;
    return { path: file, ino: stat.ino, size: stat.size, mtimeMs: stat.mtimeMs };
  } catch {
    return null;
  }
}

const hashes = new Map();
/** sha256 of a binary, cached per identity (a few hundred MB: read only when the identity changes). */
export function binarySha256(identity) {
  const key = `${identity.path}\0${identity.ino}\0${identity.size}\0${identity.mtimeMs}`;
  if (hashes.has(key)) return hashes.get(key);
  const hash = crypto.createHash("sha256");
  const fd = fs.openSync(identity.path, "r");
  try {
    const buffer = Buffer.allocUnsafe(4 * 1024 * 1024);
    for (;;) {
      const read = fs.readSync(fd, buffer, 0, buffer.length, null);
      if (read === 0) break;
      hash.update(buffer.subarray(0, read));
    }
  } finally {
    fs.closeSync(fd);
  }
  const value = hash.digest("hex");
  if (hashes.size >= 8) hashes.clear();
  hashes.set(key, value);
  return value;
}

/** The stamp in a control dir, or null (missing, unreadable, or not ours). */
export function readCodexVerifyStamp(controlDir) {
  try {
    const value = JSON.parse(fs.readFileSync(path.join(controlDir, CODEX_VERIFY_FILE), "utf8"));
    if (value?.version !== 1 || typeof value.sha256 !== "string" || typeof value.path !== "string") return null;
    return value;
  } catch {
    return null;
  }
}

/**
 * Writes the stamp for `binary` (the native Codex the suite ran) into `controlDir`, 0600 by
 * atomic rename. Called by scripts/verify-codex-bots-offline.mjs after every check passed.
 */
export function writeCodexVerifyStamp(controlDir, { binary, codexVersion, checks }) {
  const identity = binaryIdentity(binary);
  if (identity === null) throw new Error(`cannot stat ${binary}`);
  const stamp = { version: 1, ...identity, sha256: binarySha256(identity), codexVersion, checks, passedAt: new Date().toISOString() };
  const file = path.join(controlDir, CODEX_VERIFY_FILE);
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(stamp, null, 2)}\n`, { mode: 0o600 });
  fs.chmodSync(temp, 0o600);
  fs.renameSync(temp, file);
  return stamp;
}

/**
 * Whether the installed Codex is the one the suite last passed on: `verified` (same file, or the
 * same bytes), `changed` (another binary: an update), or `unverified` (no stamp, no binary).
 * Only `verified` allows "Allow this session" on a Codex command.
 */
export function codexVerifyStatus(controlDir, codex, { env = process.env } = {}) {
  const stamp = readCodexVerifyStamp(controlDir);
  const native = nativeCodexBinary(codex, { env });
  const identity = native === null ? null : binaryIdentity(native);
  const summary = stamp === null ? null : { path: stamp.path, codexVersion: stamp.codexVersion ?? null, passedAt: stamp.passedAt ?? null };
  if (identity === null) return { state: "unverified", binary: native, stamp: summary, reason: "the installed Codex binary could not be found" };
  if (stamp === null) return { state: "unverified", binary: native, stamp: null, reason: "npm run verify:codex-bots-offline has not passed on this machine yet" };
  const same = stamp.path === identity.path && stamp.ino === identity.ino && stamp.size === identity.size && stamp.mtimeMs === identity.mtimeMs;
  if (same) return { state: "verified", binary: native, stamp: summary, reason: null };
  let sha = null;
  try {
    sha = binarySha256(identity);
  } catch {
    sha = null;
  }
  if (sha === stamp.sha256) return { state: "verified", binary: native, stamp: summary, reason: null };
  return { state: "changed", binary: native, stamp: summary, reason: `Codex changed since npm run verify:codex-bots-offline last passed (on ${stamp.codexVersion ?? stamp.path})` };
}

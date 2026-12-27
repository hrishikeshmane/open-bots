// The offline suite's last pass, pinned to the Codex binary it ran (Fable round 2, change 2).
//
// "Allow this session" on a Codex Bot's command is safe only because Codex's session cache keeps
// the escalation bit: the same line asked again with `require_escalated` raises a new request,
// which the gate refuses (verify e2). If a Codex update dropped that bit, the escalated line would
// run with no request at all. Codex can update on its own, so the launcher allows the
// session option only while the installed binary is the one `npm run verify:codex-bots-offline`
// last passed on: the suite writes `<state>/control/codex-verified.json`, the launcher compares.
import { spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { childAnswer } from "./childAnswer.mjs";
import { codexTooOld, codexVersionNumber } from "./codexFloor.mjs";
import { nativeBinaryProblem, nativeResolveNote, resolveNativeBinary, wrappedNativeBinary } from "../paths.mjs";
import { SYSTEM_PATH_DIRS } from "./sandbox.mjs";

/**
 * The command that stamps this state root's Codex (scripts/verify-codex-bots-offline.mjs, run in a
 * checkout). The suite stamps the dev root by itself and an install only when named, so an
 * installed OpenBots's copyable command names its own root: `-- --stamp-root ~/.openbots`.
 */
export function codexVerifyCommand({ root, dev, home = os.homedir() }) {
  const base = "npm run verify:codex-bots-offline";
  if (dev) return base;
  const rel = path.relative(home, root);
  const underHome = rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
  const shown = underHome && /^[\w./-]+$/.test(rel) ? `~/${rel}` : `'${root.replaceAll("'", "'\\''")}'`;
  return `${base} -- --stamp-root ${shown}`;
}

export const CODEX_VERIFY_FILE = "codex-verified.json";

/** Whether `$OPEN_BOTS_CODEX_NATIVE` is set at all (a rejected value still says `codex` is a wrapper). */
export const codexNativeNamed = (env = process.env) => typeof env?.OPEN_BOTS_CODEX_NATIVE === "string" && env.OPEN_BOTS_CODEX_NATIVE.trim() !== "";

/**
 * `$OPEN_BOTS_CODEX_NATIVE` resolved (paths.mjs resolveNativeBinary), or null while unset: the
 * named binary while it runs, else the newest sibling version of it, else what the wrapper `codex`
 * on PATH (`pathFile`) is seen to run. A version manager deletes the old version's dir on every
 * update, so the setting is a hint, never the only truth; OpenBots never rewrites it.
 */
export function codexNativeResolution(env = process.env, { pathFile = null, home = os.homedir() } = {}) {
  if (!codexNativeNamed(env)) return null;
  return resolveNativeBinary(env.OPEN_BOTS_CODEX_NATIVE, {
    ownName: (name) => name === "codex",
    // Never the `codex` on PATH itself: a host names the native binary because that one is a wrapper.
    fallbacks: [() => (typeof pathFile === "string" ? wrappedNativeBinary(pathFile, "codex", { home }) : null)],
  });
}

/** The native binary codexNativeResolution found, else null (unset, or nothing usable). */
export function codexNativeOverride(env = process.env, options = {}) {
  return codexNativeResolution(env, options)?.path ?? null;
}

/** What status and readiness say about `$OPEN_BOTS_CODEX_NATIVE` (paths.mjs nativeResolveNote), or null. */
export const codexNativeNote = (resolution) => nativeResolveNote("Codex", "OPEN_BOTS_CODEX_NATIVE", resolution);

/**
 * The native Codex binary behind `codex` (resolveCodex's answer): its own file, or for a wrapper
 * the binary `$OPEN_BOTS_CODEX_NATIVE` resolves to (codexNativeResolution), else the one the
 * wrapper is seen to run (paths.mjs wrappedNativeBinary), looked up again each time so a
 * wrapper's Codex update is followed. Null when it can't be told.
 */
export function nativeCodexBinary(codex, { env = process.env } = {}) {
  if (codex === null || codex === undefined || typeof codex.realpath !== "string") return null;
  if (codex.wrapper !== true) return codex.realpath;
  // With the `$HOME` it was resolved with (the instance's), else this process's.
  const options = { pathFile: typeof codex.path === "string" ? codex.path : null, ...(typeof codex.home === "string" ? { home: codex.home } : {}) };
  if (codexNativeNamed(env)) return codexNativeOverride(env, options);
  return options.pathFile !== null ? wrappedNativeBinary(options.pathFile, "codex", options) : null;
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
  const value = fileSha256(identity.path);
  if (hashes.size >= 8) hashes.clear();
  hashes.set(key, value);
  return value;
}

/** sha256 of a file, read now (no cache). */
function fileSha256(file) {
  const hash = crypto.createHash("sha256");
  const fd = fs.openSync(file, "r");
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
  return hash.digest("hex");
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
 * `wrapperVersion`: what the wrapper in front of it printed for `--version`, when there is one.
 */
export function writeCodexVerifyStamp(controlDir, { binary, codexVersion, checks, wrapperVersion = null }) {
  const identity = binaryIdentity(binary);
  if (identity === null) throw new Error(`cannot stat ${binary}`);
  const stamp = { version: 1, ...identity, sha256: binarySha256(identity), codexVersion, ...(wrapperVersion ? { wrapperVersion } : {}), checks, passedAt: new Date().toISOString() };
  const file = path.join(controlDir, CODEX_VERIFY_FILE);
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(stamp, null, 2)}\n`, { mode: 0o600 });
  fs.chmodSync(temp, 0o600);
  fs.renameSync(temp, file);
  return stamp;
}

/**
 * For a private QA stack (scripts/qa/*-real.ts, a scratch state of its own): copies the stamp in
 * `fromControlDir` (the dev root's, where the offline suite writes it) into `toControlDir`, only
 * while it names `binary` exactly: the same path (resolved), inode, size and bytes (sha256). The
 * launcher never calls this, and the private stack's launcher still makes its own codexVerifyStatus
 * comparison against the Codex it runs, so nothing about that check changes: a stamp is moved,
 * never made. Returns `{ seeded, reason }` (`reason`: why not, else null).
 */
export function seedCodexVerifyStamp(fromControlDir, toControlDir, binary) {
  const stamp = readCodexVerifyStamp(fromControlDir);
  if (stamp === null) return { seeded: false, reason: `no stamp in ${fromControlDir} (npm run verify:codex-bots-offline)` };
  let real;
  try {
    real = fs.realpathSync(binary);
  } catch {
    return { seeded: false, reason: `${binary} is not there` };
  }
  const identity = binaryIdentity(real);
  if (identity === null) return { seeded: false, reason: `${real} is not a file` };
  if (stamp.path !== identity.path || stamp.ino !== identity.ino || stamp.size !== identity.size) {
    return { seeded: false, reason: `the stamp names ${stamp.path} (Codex ${stamp.codexVersion ?? "?"}), not ${real}` };
  }
  // Read now, not from binarySha256's cache: an in-place rewrite within one mtime tick keeps its key.
  if (fileSha256(real) !== stamp.sha256) return { seeded: false, reason: `${real} changed since the stamp (other bytes)` };
  fs.mkdirSync(toControlDir, { recursive: true, mode: 0o700 });
  const file = path.join(toControlDir, CODEX_VERIFY_FILE);
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(stamp, null, 2)}\n`, { mode: 0o600 });
  fs.chmodSync(temp, 0o600);
  fs.renameSync(temp, file);
  return { seeded: true, reason: null };
}

/** Whether `stamp` is for the binary `identity` names: the same file, or the same bytes. */
function stampNames(stamp, identity) {
  if (stamp.path === identity.path && stamp.ino === identity.ino && stamp.size === identity.size && stamp.mtimeMs === identity.mtimeMs) return true;
  try {
    return binarySha256(identity) === stamp.sha256;
  } catch {
    return false;
  }
}

/** The first version number in a `--version` line: "codex-cli 0.162.1" → "0.162.1", "0.162.1.656 (stable)" → "0.162.1.656". */
export const versionNumber = (text) => /\d+(?:\.\d+)+/.exec(String(text ?? ""))?.[0] ?? null;

/** A wrapper's version names the native one: the same number, or it with a build number after it. */
export const wrapperRunsVersion = (wrapperVersion, nativeVersion) => {
  const wrapper = versionNumber(wrapperVersion);
  const native = versionNumber(nativeVersion);
  return wrapper !== null && native !== null && (wrapper === native || wrapper.startsWith(`${native}.`));
};

/**
 * `environment` when it names the homes a Codex would write in, else a throw: without it a child
 * inherits this process's own, and a wrapper keeps its files in the person's home. No default, so
 * no caller can leave it out (codexBotsConfig.mjs codexEnvironment builds it).
 */
export function codexRunEnvironment(environment) {
  for (const name of ["HOME", "CODEX_HOME", "PATH"]) if (typeof environment?.[name] !== "string" || environment[name] === "") throw new TypeError(`a Codex wrapper is run only with an environment of its own: ${name} is missing`);
  return environment;
}

/**
 * The first line `file --version` prints, or null. A native Codex runs with an empty home of its
 * own and nothing of this process's; a wrapper (`wrapper: true`) with `environment`, what the
 * server's own Codex gets, which it needs to find what it wraps.
 */
export function codexVersionLine(file, { wrapper = false, environment, run = spawnSync } = {}) {
  if (wrapper) codexRunEnvironment(environment);
  const scratch = wrapper ? null : fs.mkdtempSync(path.join(os.tmpdir(), "openbots-codex-version-"));
  try {
    return versionAnswer(run(file, ["--version"], versionOptions(file, { environment, scratch })));
  } catch {
    return null;
  } finally {
    if (scratch) fs.rmSync(scratch, { recursive: true, force: true });
  }
}

/** codexVersionLine without holding the launcher's thread: the same run (file, args, environment, timeout), awaited. */
export async function codexVersionLineAsync(file, { wrapper = false, environment, run = spawnOutput } = {}) {
  if (wrapper) codexRunEnvironment(environment);
  const scratch = wrapper ? null : fs.mkdtempSync(path.join(os.tmpdir(), "openbots-codex-version-"));
  try {
    return versionAnswer(await run(file, ["--version"], versionOptions(file, { environment, scratch })));
  } catch {
    return null;
  } finally {
    if (scratch) fs.rmSync(scratch, { recursive: true, force: true });
  }
}

function versionOptions(file, { environment, scratch }) {
  return {
    encoding: "utf8",
    timeout: 20_000,
    stdio: ["ignore", "pipe", "ignore"],
    env: scratch === null ? environment : { PATH: [path.dirname(file), ...SYSTEM_PATH_DIRS].join(path.delimiter), HOME: scratch, CODEX_HOME: scratch },
  };
}

function versionAnswer(result) {
  if (result?.status !== 0) return null;
  const line = String(result.stdout ?? "").trim().split("\n")[0]?.trim() ?? "";
  return line === "" ? null : line;
}

/** spawnSync's `{ status, stdout }` for `--version`, awaited (the same file, args, environment, timeout and stdio). */
const spawnOutput = (file, args, options) => childAnswer(file, args, options);

const VERSION_TTL_MS = 30_000;
const versions = new Map();
const versionKey = (file, options) => {
  const identity = binaryIdentity(file);
  return `${options.wrapper ? environmentDigest(options.environment) : "n"}\0${file}\0${identity?.ino}\0${identity?.size}\0${identity?.mtimeMs}`;
};
/** An environment as a cache key: any change of any variable is another one, and no value is kept. */
export const environmentDigest = (environment) => crypto.createHash("sha256").update(JSON.stringify(Object.entries(environment).toSorted(([a], [b]) => (a < b ? -1 : 1)))).digest("hex");
const keepVersion = (key, line, now) => {
  if (versions.size >= 16) versions.clear();
  versions.set(key, { line, at: now });
};
/** codexVersionLine, kept 30 s per file, identity and environment (a wrapper's own file doesn't change when what it runs does). */
function cachedVersionLine(file, options, now) {
  const key = versionKey(file, options);
  const hit = versions.get(key);
  if (hit && now - hit.at < VERSION_TTL_MS) return hit.line;
  const line = codexVersionLine(file, options);
  keepVersion(key, line, now);
  return line;
}

/** cachedVersionLine with the run awaited (the same cache: the same key, the same 30 s). */
async function cachedVersionLineAsync(file, options, now) {
  const key = versionKey(file, options);
  const hit = versions.get(key);
  if (hit && now - hit.at < VERSION_TTL_MS) return hit.line;
  const line = await codexVersionLineAsync(file, options);
  keepVersion(key, line, now);
  return line;
}

/**
 * The version of the Codex codex-bots runs (nativeCodexBinary: the native binary, else the wrapper
 * itself) and the binary it was read from: `{ version, binary }`, `version` null when it could not
 * be read; null when there is no Codex. `environment`: what a wrapper runs with (codexVersionLine).
 * `run` (tests) skips the 30 s cache.
 */
export function installedCodexVersion(codex, { env = process.env, environment, run, now = Date.now() } = {}) {
  if (codex === null || codex === undefined) return null;
  const native = nativeCodexBinary(codex, { env });
  const file = native ?? (codex.wrapper === true && typeof codex.path === "string" ? codex.path : null);
  if (file === null) return null;
  const options = { wrapper: native === null, environment, ...(run ? { run } : {}) };
  const line = run ? codexVersionLine(file, options) : cachedVersionLine(file, options, now);
  return { version: codexVersionNumber(line), binary: binaryIdentity(file) };
}

/** installedCodexVersion with `--version` awaited off the launcher's thread (the launcher's ensure). `run` (tests) as there. */
export async function installedCodexVersionAsync(codex, { env = process.env, environment, run, now = Date.now() } = {}) {
  if (codex === null || codex === undefined) return null;
  const native = nativeCodexBinary(codex, { env });
  const file = native ?? (codex.wrapper === true && typeof codex.path === "string" ? codex.path : null);
  if (file === null) return null;
  const options = { wrapper: native === null, environment, ...(run ? { run } : {}) };
  const line = run ? codexVersionLine(file, options) : await cachedVersionLineAsync(file, options, now);
  return { version: codexVersionNumber(line), binary: binaryIdentity(file) };
}

/**
 * `{ version, floor }` (codexFloor.mjs codexTooOld) when the version a codex-bots ensure recorded is
 * older than Codex Bots need and its binary is still the one installed (same path, inode, size and
 * mtime: an update since makes it unknown until the next ensure, never a stale "too old"); else null.
 */
export function recordedCodexTooOld(recorded) {
  if (recorded === null || typeof recorded !== "object" || typeof recorded.version !== "string") return null;
  const then = recorded.binary;
  if (then === null || typeof then !== "object" || typeof then.path !== "string") return null;
  const now = binaryIdentity(then.path);
  if (now === null || now.ino !== then.ino || now.size !== then.size || now.mtimeMs !== then.mtimeMs) return null;
  return codexTooOld(recorded.version);
}

/**
 * Whether the installed Codex is the one the suite last passed on: `verified` (same file, or the
 * same bytes), `changed` (another binary: an update), or `unverified` (no stamp, no binary).
 * Only `verified` allows "Allow this session" on a Codex command. Through a wrapper its `--version`
 * is run, with `environment` (codexVersionLine), which a caller must then give.
 */
export function codexVerifyStatus(controlDir, codex, { env = process.env, environment, run = spawnSync, now = Date.now() } = {}) {
  if (codex?.wrapper === true) codexRunEnvironment(environment);
  const stamp = readCodexVerifyStamp(controlDir);
  const native = nativeCodexBinary(codex, { env });
  const resolution = codex?.wrapper === true ? codexNativeResolution(env, { pathFile: typeof codex.path === "string" ? codex.path : null, ...(typeof codex.home === "string" ? { home: codex.home } : {}) }) : null;
  const identity = native === null ? null : binaryIdentity(native);
  const summary = stamp === null ? null : { path: stamp.path, codexVersion: stamp.codexVersion ?? null, passedAt: stamp.passedAt ?? null };
  if (identity === null && codex?.wrapper === true && !codexNativeNamed(env)) {
    return { state: "unverified", binary: null, stamp: summary, reason: `${codex.path} is a wrapper whose Codex binary OpenBots can't see: set $OPEN_BOTS_CODEX_NATIVE to the binary it runs` };
  }
  if (identity === null && codexNativeNamed(env)) {
    // A Codex update removed the old version's folder the variable names, and no other was found.
    const named = env.OPEN_BOTS_CODEX_NATIVE.trim();
    return { state: "unverified", binary: null, stamp: summary, reason: (resolution && codexNativeNote(resolution)) ?? `OPEN_BOTS_CODEX_NATIVE names ${named}, which is ${nativeBinaryProblem(named) ?? "not usable"}: point it at the binary the wrapper runs now` };
  }
  if (identity === null) return { state: "unverified", binary: native, stamp: summary, reason: "the installed Codex binary could not be found" };
  if (stamp === null) return { state: "unverified", binary: native, stamp: null, reason: "npm run verify:codex-bots-offline has not passed on this machine yet" };
  const changed = (reason) => ({ state: "changed", binary: native, stamp: summary, reason });
  // Found in place of a stale `$OPEN_BOTS_CODEX_NATIVE`: a version the suite hasn't passed on is
  // "not verified yet", exactly as a first install, until its stamp names it.
  const found = resolution !== null && resolution.source !== "hint" && !stampNames(stamp, identity);
  const notYet = () => ({ state: "unverified", binary: native, stamp: summary, reason: `${codexNativeNote(resolution)}; that Codex is not verified yet: npm run verify:codex-bots-offline last passed on ${stamp.codexVersion ?? stamp.path}` });
  if (codex.wrapper === true) {
    // `$OPEN_BOTS_CODEX_NATIVE` is a fixed path, and a detected one is the newest installed; a
    // wrapper that updates (or pins) Codex runs another binary while that one still matches its stamp. So what the wrapper runs must be the named
    // binary's version and the version the suite passed on (and the wrapper's own, if recorded).
    const wrapperLine = cachedVersionLine(codex.path, { wrapper: true, environment, run }, now);
    const nativeLine = cachedVersionLine(native, { wrapper: false, run }, now);
    if (wrapperLine === null || nativeLine === null) {
      return { state: "unverified", binary: native, stamp: summary, reason: `the ${wrapperLine === null ? "wrapper's" : "native"} Codex version could not be read` };
    }
    const why = `the wrapper runs Codex ${versionNumber(wrapperLine)}`;
    if (!wrapperRunsVersion(wrapperLine, nativeLine)) return changed(`${why}, not ${native} (${versionNumber(nativeLine)}): set $OPEN_BOTS_CODEX_NATIVE to the binary it runs`);
    if (found) return notYet();
    if (typeof stamp.codexVersion === "string" && versionNumber(nativeLine) !== versionNumber(stamp.codexVersion)) return changed(`${why}; npm run verify:codex-bots-offline last passed on ${stamp.codexVersion}`);
    if (typeof stamp.wrapperVersion === "string" && versionNumber(wrapperLine) !== versionNumber(stamp.wrapperVersion)) return changed(`${why}; npm run verify:codex-bots-offline last passed through ${versionNumber(stamp.wrapperVersion)}`);
  }
  if (found) return notYet();
  if (stampNames(stamp, identity)) return { state: "verified", binary: native, stamp: summary, reason: null };
  return changed(`Codex changed since npm run verify:codex-bots-offline last passed (on ${stamp.codexVersion ?? stamp.path})`);
}

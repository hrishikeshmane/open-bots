// Claude Code installed by OpenBots itself, for a person who has none ("Connect Claude" in the app,
// and `openbots setup`). It goes into a folder OpenBots owns, `<state>/cli/bin/claude`, never
// `~/.claude`, `~/.local` or a global prefix, and the launcher finds it there the way it finds one
// anywhere else (sandbox.mjs cliInstallDirs: after PATH and the usual install dirs).
//
// The source is the one Claude Code's own installer (claude.ai/install.sh) reads, over https only:
//   <base>/stable                              the version, `1.2.3`
//   <base>/<version>/manifest.json             `platforms[<platform>].checksum` (sha256) and `size`
//   <base>/<version>/<platform>/claude         the binary
// The binary streams into `<state>/cli/tmp/<random>/` (0700, created exclusively), hashed as it
// arrives; it is checked against the manifest's size and sha256 BEFORE anything runs it, then run
// once as `claude --version` (a scratch HOME and config dir, no auto-update) and must say that
// version, and only then renamed into `bin/`. A failure or an interrupted run leaves `bin/` as it
// was and removes its own temp folder (a crash's is swept on the next install), so it can be retried.
// Unlike the vendor's installer it never runs `claude install` (that writes ~/.local and the shell).
import { execFile } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { CLI_INSTALL_DIRS, cliSearchPath, findOnPath } from "./control/sandbox.mjs";

/** Where Claude Code's own installer downloads from. */
export const CLAUDE_RELEASES = "https://downloads.claude.ai/claude-code-releases";
/** The release channel read: the one Claude Code calls stable. */
export const CLAUDE_CHANNEL = "stable";
/** A dev launcher's stand-in release host (QA): honoured only by a dev launcher, and only on loopback. */
export const DEV_RELEASES_ENV = "OPEN_BOTS_DEV_CLAUDE_RELEASES";

const VERSION = /^\d+\.\d+\.\d+$/;
const SHA256 = /^[a-f0-9]{64}$/;
const MAX_TEXT_BYTES = 1024 * 1024;
const MAX_BINARY_BYTES = 2 * 1024 * 1024 * 1024;
/** No byte for this long: the download is given up (a slow one keeps going). */
export const STALL_MS = 60_000;
const PROBE_TIMEOUT_MS = 30_000;
/** A temp folder older than this is a crashed run's, removed by the next install. */
const STALE_TMP_MS = 60 * 60_000;

/** Each failure: one sentence, and the one next step. */
export const INSTALL_FAILURES = Object.freeze({
  network: { message: "Claude Code couldn't be downloaded.", next: "Check this computer's internet connection, then try again." },
  checksum: { message: "The download didn't match its published checksum, so nothing was installed.", next: "Try again. If it keeps happening, something on your network is changing downloads." },
  platform: { message: "Claude Code doesn't run on this kind of computer.", next: "Install Claude Code yourself from code.claude.com, and OpenBots picks it up." },
  probe: { message: "Claude Code downloaded but didn't start on this computer.", next: "Install Claude Code yourself from code.claude.com, and OpenBots picks it up." },
  disk: { message: "Claude Code couldn't be saved on this computer.", next: "Free some disk space, then try again." },
});

export class InstallError extends Error {
  constructor(reason, detail) {
    super(`${INSTALL_FAILURES[reason].message} (${detail})`);
    this.name = "InstallError";
    this.reason = reason;
    this.word = "CLAUDE_INSTALL_FAILED";
  }
}

/** Claude Code's name for this computer (`linux-x64`, `linux-arm64-musl`, `darwin-arm64`), or null when it ships none. */
export function claudePlatform({ platform = process.platform, arch = process.arch, musl = isMusl(platform) } = {}) {
  const cpu = arch === "x64" ? "x64" : arch === "arm64" ? "arm64" : null;
  if (cpu === null) return null;
  if (platform === "darwin") return `darwin-${cpu}`;
  if (platform === "linux") return `linux-${cpu}${musl ? "-musl" : ""}`;
  return null;
}

function isMusl(platform) {
  return platform === "linux" && ["/lib/libc.musl-x86_64.so.1", "/lib/libc.musl-aarch64.so.1"].some((file) => fs.existsSync(file));
}

/**
 * The release host: Claude Code's own, or on a dev launcher `$OPEN_BOTS_DEV_CLAUDE_RELEASES` when it
 * is an http(s) address on 127.0.0.1 (QA's stand-in host). Anything else is refused.
 */
export function releaseBase({ env = process.env, dev = false } = {}) {
  const wanted = dev ? (env[DEV_RELEASES_ENV] ?? "").trim() : "";
  if (wanted === "") return CLAUDE_RELEASES;
  const url = new URL(wanted);
  if (url.hostname !== "127.0.0.1" || url.username !== "" || url.password !== "") throw new Error(`${DEV_RELEASES_ENV}: only an address on 127.0.0.1`);
  return wanted.replace(/\/+$/, "");
}

/** https, or the dev stand-in's loopback http: the only addresses a download may come from. */
function allowedUrl(raw, base) {
  const url = new URL(raw);
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && url.hostname === "127.0.0.1" && raw.startsWith(`${base}/`) && new URL(base).protocol === "http:";
}

async function get(url, { base, fetchImpl, signal }) {
  if (!allowedUrl(url, base)) throw new InstallError("network", `refused address ${url}`);
  let response;
  try {
    response = await fetchImpl(url, { redirect: "follow", signal });
  } catch (error) {
    if (signal?.aborted) throw signal.reason instanceof InstallError ? signal.reason : new InstallError("network", "stopped");
    throw new InstallError("network", error?.cause?.code ?? error?.message ?? "no answer");
  }
  // A redirect may not leave https.
  if (response.url && !allowedUrl(response.url, base)) throw new InstallError("network", `redirected to ${new URL(response.url).protocol}`);
  if (!response.ok) throw new InstallError("network", `HTTP ${response.status} from ${new URL(url).host}`);
  return response;
}

async function getText(url, options) {
  const response = await get(url, options);
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > MAX_TEXT_BYTES) throw new InstallError("network", "answer too large");
  const text = await response.text();
  if (Buffer.byteLength(text) > MAX_TEXT_BYTES) throw new InstallError("network", "answer too large");
  return text;
}

/** The newest release on the channel and its manifest entry for `platform`: `{ version, sha256, size, url }`. */
export async function resolveRelease({ base = CLAUDE_RELEASES, platform, channel = CLAUDE_CHANNEL, fetchImpl = globalThis.fetch, signal } = {}) {
  const version = (await getText(`${base}/${channel}`, { base, fetchImpl, signal })).trim();
  if (!VERSION.test(version)) throw new InstallError("network", "the release host didn't name a version");
  let manifest;
  try {
    manifest = JSON.parse(await getText(`${base}/${version}/manifest.json`, { base, fetchImpl, signal }));
  } catch (error) {
    if (error instanceof InstallError) throw error;
    throw new InstallError("network", "the release's manifest isn't JSON");
  }
  const entry = manifest?.platforms?.[platform];
  if (entry === undefined || entry === null) throw new InstallError("platform", `no ${platform} build of ${version}`);
  const sha256 = typeof entry.checksum === "string" ? entry.checksum.toLowerCase() : "";
  if (!SHA256.test(sha256)) throw new InstallError("network", "the manifest has no sha256 for this computer");
  if (!Number.isSafeInteger(entry.size) || entry.size <= 0 || entry.size > MAX_BINARY_BYTES) throw new InstallError("network", "the manifest has no size for this computer");
  return { version, sha256, size: entry.size, url: `${base}/${version}/${platform}/claude` };
}

/** `<cliDir>` and its `bin`/`tmp`, made 0700 when missing; a symlink in their place is refused. */
function ownedDir(dir) {
  try {
    fs.mkdirSync(dir, { mode: 0o700 });
  } catch (error) {
    if (error.code !== "EEXIST") throw new InstallError("disk", error.code ?? error.message);
  }
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new InstallError("disk", `${dir} isn't a folder of OpenBots'`);
  if (typeof process.getuid === "function" && stat.uid !== process.getuid()) throw new InstallError("disk", `${dir} belongs to another user`);
  return dir;
}

/** A crashed run's temp folders (older than an hour): removed. A running one is never that old. */
function sweepStale(tmpDir, now = Date.now()) {
  for (const name of fs.readdirSync(tmpDir)) {
    const entry = path.join(tmpDir, name);
    try {
      if (now - fs.lstatSync(entry).mtimeMs > STALE_TMP_MS) fs.rmSync(entry, { recursive: true, force: true });
    } catch {
      // gone already
    }
  }
}

/** `claude --version` in a scratch HOME and config dir, no network update: the version it says, or null. */
export function probeVersion(file, scratch, { timeoutMs = PROBE_TIMEOUT_MS } = {}) {
  const home = path.join(scratch, "home");
  fs.mkdirSync(path.join(home, "config"), { recursive: true, mode: 0o700 });
  // node's own dir too, for a CLI that is a node script (QA's stand-in); the native one ignores it.
  const env = { PATH: ["/usr/bin", "/bin", path.dirname(process.execPath)].join(path.delimiter), HOME: home, CLAUDE_CONFIG_DIR: path.join(home, "config"), DISABLE_AUTOUPDATER: "1", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", LANG: "C.UTF-8" };
  return new Promise((resolve) => {
    execFile(file, ["--version"], { env, cwd: home, timeout: timeoutMs, maxBuffer: 64 * 1024, windowsHide: true }, (error, stdout) => {
      if (error) return resolve(null);
      const match = /^(\d+\.\d+\.\d+)/.exec(String(stdout).trim());
      resolve(match ? match[1] : null);
    });
  });
}

/**
 * Download, check, probe and place Claude Code at `<cliDir>/bin/claude`. `onProgress({ phase,
 * receivedBytes, totalBytes, version })`: `downloading` with bytes, then `checking`. Resolves
 * `{ path, version, bytes, ms }`; throws an InstallError (its `reason` a key of INSTALL_FAILURES).
 */
export async function installClaude({ cliDir, base = CLAUDE_RELEASES, platform = claudePlatform(), fetchImpl = globalThis.fetch, onProgress = () => {}, signal, stallMs = STALL_MS, probe = probeVersion, now = Date.now } = {}) {
  const started = now();
  if (platform === null) throw new InstallError("platform", `${process.platform}-${process.arch}`);
  ownedDir(cliDir);
  const binDir = ownedDir(path.join(cliDir, "bin"));
  const tmpDir = ownedDir(path.join(cliDir, "tmp"));
  sweepStale(tmpDir);
  const release = await resolveRelease({ base, platform, fetchImpl, signal });
  onProgress({ phase: "downloading", receivedBytes: 0, totalBytes: release.size, version: release.version });
  let staging;
  try {
    staging = fs.mkdtempSync(path.join(tmpDir, "claude-"));
  } catch (error) {
    throw new InstallError("disk", error.code ?? error.message);
  }
  try {
    const file = path.join(staging, "claude");
    // The stall timer aborts a download that stops sending; the caller's signal stops it too.
    const stall = new AbortController();
    const onAbort = () => stall.abort(signal.reason);
    signal?.addEventListener("abort", onAbort, { once: true });
    let timer = setTimeout(() => stall.abort(new InstallError("network", "the download stopped")), stallMs);
    const hash = crypto.createHash("sha256");
    let received = 0;
    let handle;
    try {
      const response = await get(release.url, { base, fetchImpl, signal: stall.signal });
      try {
        handle = await fs.promises.open(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0), 0o700);
      } catch (error) {
        throw new InstallError("disk", error.code ?? error.message);
      }
      for await (const chunk of response.body) {
        received += chunk.byteLength;
        if (received > release.size) throw new InstallError("checksum", "larger than the manifest says");
        hash.update(chunk);
        try {
          await handle.write(chunk);
        } catch (error) {
          throw new InstallError("disk", error.code ?? error.message);
        }
        clearTimeout(timer);
        timer = setTimeout(() => stall.abort(new InstallError("network", "the download stopped")), stallMs);
        onProgress({ phase: "downloading", receivedBytes: received, totalBytes: release.size, version: release.version });
      }
    } catch (error) {
      if (error instanceof InstallError) throw error;
      if (stall.signal.aborted) throw stall.signal.reason instanceof InstallError ? stall.signal.reason : new InstallError("network", "stopped");
      throw new InstallError("network", error?.code ?? error?.message ?? "the download broke off");
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      await handle?.close().catch(() => {});
    }
    onProgress({ phase: "checking", receivedBytes: received, totalBytes: release.size, version: release.version });
    // The check comes before anything runs the file.
    if (received !== release.size) throw new InstallError("checksum", `${received} of ${release.size} bytes`);
    if (hash.digest("hex") !== release.sha256) throw new InstallError("checksum", "sha256 differs");
    fs.chmodSync(file, 0o755);
    const said = await probe(file, staging);
    if (said !== release.version) throw new InstallError("probe", said === null ? "it didn't say its version" : `it says ${said}, not ${release.version}`);
    const target = path.join(binDir, "claude");
    try {
      fs.renameSync(file, target);
    } catch (error) {
      throw new InstallError("disk", error.code ?? error.message);
    }
    return { path: target, version: release.version, bytes: received, ms: now() - started };
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

/**
 * One install at a time, its state for the app (GET /v1/providers/claude): `{ phase: idle |
 * downloading | checking | ready | failed, receivedBytes, totalBytes, version, failure }`, failure
 * `{ reason, message, next }`. A start while one runs joins it. `onReady(result)` after a success
 * (the launcher looks for the new CLI at once).
 */
export function createClaudeInstaller({ cliDir, base = CLAUDE_RELEASES, fetchImpl = globalThis.fetch, platform = claudePlatform(), onReady = () => {}, log = () => {}, install = installClaude }) {
  let state = { phase: "idle", receivedBytes: 0, totalBytes: null, version: null, failure: null };
  let running = null;
  const set = (next) => {
    state = { ...state, ...next };
  };
  return {
    state: () => state,
    /** Starts an install, or joins the one running. Returns the state at once. */
    start() {
      if (running !== null) return state;
      set({ phase: "downloading", receivedBytes: 0, totalBytes: null, version: null, failure: null });
      running = install({ cliDir, base, fetchImpl, platform, onProgress: (progress) => set(progress) })
        .then(
          (result) => {
            set({ phase: "ready", failure: null, version: result.version });
            log(`claude code: installed ${result.version} (${result.bytes} bytes in ${Math.round(result.ms / 100) / 10} s)`);
            try {
              onReady(result);
            } catch (error) {
              log(`claude code: ${error?.message ?? error}`);
            }
          },
          (error) => {
            const reason = error instanceof InstallError ? error.reason : "disk";
            set({ phase: "failed", failure: { reason, ...INSTALL_FAILURES[reason] } });
            log(`claude code: not installed: ${error?.message ?? error}`);
          },
        )
        .finally(() => {
          running = null;
        });
      return state;
    },
    /** Resolves once the running install (if any) ends. */
    settled: () => running ?? Promise.resolve(),
  };
}

/**
 * For `openbots setup`: the provider CLI as the launcher finds it, OpenBots' own `<root>/cli/bin`
 * included (after PATH and the usual install dirs), or null.
 */
export function findProviderCliIn(command, { root, pathValue = process.env.PATH ?? "", home = os.homedir() } = {}) {
  const dirs = root ? [...CLI_INSTALL_DIRS, path.join(path.resolve(root), "cli", "bin")] : CLI_INSTALL_DIRS;
  return findOnPath(command, cliSearchPath(pathValue, home, dirs));
}

/** For `openbots setup`: installs Claude Code into `<root>/cli/bin` (installClaude), with progress. */
export function installClaudeCli({ root, onProgress, signal } = {}) {
  return installClaude({ cliDir: path.join(path.resolve(root), "cli"), ...(onProgress ? { onProgress } : {}), ...(signal ? { signal } : {}) });
}

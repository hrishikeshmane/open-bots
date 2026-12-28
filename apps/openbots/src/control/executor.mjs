// Executor (executor.sh) as the launcher fronts it (plan-gate decision 4): the connector vault
// and app runtime that `packages/connectors-mcp` sits in front of. bot-web never talks to
// Executor and never sees its key; the control API does, on loopback, for:
//   - status: is it configured, reachable, its key file sound, its secrets read-denied to Bots;
//   - catalog: the apps a Bot could be granted, with their tools and connectors-mcp classes
//     (`connectors-mcp catalog`, the same classifier and names the Bot's adapter uses);
//   - accounts: which account is linked to each app;
//   - signing in (executorSignIn.mjs): Executor's account-connection API, returning to OpenBots'
//     own page; a connection's state is polled here as the live feed's fallback;
//   - disconnect: unlink the account from the app, and delete it when nothing else uses it.
//
// Modes (<state>/control/executor.json, written by `openbots executor setup`):
//   managed   the launcher supervises `executor serve` (pinned version) on loopback with keys it
//             minted in <state>/executor/secrets (sidecar.mjs); a first setup records the port
//             asked for (`--executor-port`, `OPEN_BOTS_EXECUTOR_PORT`), else dev 4399, prod 4312
//             moved as far as this launcher's server port moved from 4773 (executorFirstPort),
//             or the next free one up when that is taken (freeExecutorPort)
//   external  the user runs Executor (e.g. as its own Unix user); URL + raw key file given
//   fake      dev/QA only (a dev launcher): connectors-mcp's FakeBackend over a fixture file in
//             <state>/executor/fake/, which doubles as the fake vault (connect/disconnect edit it)
//
// Executor's key, encryption key and data dir stay outside Bot folders and are read- and
// write-denied to Bots in the bots settings (botsSettings.mjs: <state>/executor and
// ~/.executor always, plus the configured key file and data dir); `protection` checks that
// against the settings file actually written.
import { spawn } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { kitFile } from "../kit.mjs";
import { processInfo } from "../listener.mjs";
import { acquireLock } from "../lock.mjs";
import { LAUNCHER_DEFAULT_PORTS } from "../notify/egress.mjs";
import { canonicalPath, REPO_ROOT } from "../paths.mjs";
import { BROWSER_BLOCKED_PORTS, portBindError, portHolder } from "../ports.mjs";
import { cleanEnv } from "../env.mjs";
import { vaultFetch } from "../vaultConnection.mjs";
import { DEFAULT_T3_PORT, launcherPorts, readEndpoints } from "./endpoints.mjs";
import { ensureRoot, GuardError, readManaged, removeManaged, resolveManaged, writeManaged } from "./fsguard.mjs";
import { appDetailView, overviewLinks, overviewStatuses } from "./executorShape.mjs";

/** The Executor release this launcher runs and is tested against (CONNECTORS.md §7). */
export const EXECUTOR_VERSION = "2.0.0-beta.87";
export const DEFAULT_EXECUTOR_PORT = Object.freeze({ dev: 4399, prod: 4312 });
export const EXECUTOR_CONFIG_FILE = "executor.json";
/** The owner turned apps off on purpose (`readAppsOff`); never there next to executor.json. */
export const APPS_OFF_FILE = "apps-off.json";
/** The connectors adapter this launcher wires Bots to (Node 24 runs its TypeScript in a checkout; the package runs its bundle). */
export const CONNECTORS_CLI = kitFile("connectors-mcp/cli");
export const MODES = ["managed", "external", "fake"];
/**
 * Executor's public app feed (research 22 §3: local Executor has none by default, so a one-tap
 * managed Executor listed only our presets). A managed Executor reads it unless setup names another.
 */
export const DEFAULT_CATALOG_URL = "https://catalog.executor.sh/index.json";
const RESERVED_PORTS = new Set([3773, 3774]);
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);
const MAX_FIXTURE_BYTES = 2 * 1024 * 1024;
const PROBE_TIMEOUT_MS = 3_000;
const REQUEST_TIMEOUT_MS = 15_000;
const CATALOG_TTL_MS = 10_000;
const HOST_CHECK_TTL_MS = 60_000;
const CONNECTION_TTL_MS = 30 * 60_000;

/**
 * The glibc the managed Executor needs: its app runtime (workerd, in the pinned `executor`
 * package) links against glibc 2.35 and exits at once on an older one (QA v0.4 bug 4: on a
 * glibc 2.26 host it restarted every 30 s while setup said "apps on").
 */
export const EXECUTOR_MIN_GLIBC = Object.freeze([2, 35]);

/**
 * What this process's diagnostic report says about the C library it runs on, read once:
 * `process.report.getReport()` walks every handle the process holds, 60 to 180 ms on the
 * launcher's thread in a soak (192 blocks over 50 ms in 2 hours, from Connect apps' status,
 * twice a read), and a running process's glibc and loaded libraries do not change.
 */
let reportFacts = null;
const libcFacts = () => {
  if (reportFacts === null) {
    const report = process.report?.getReport?.();
    reportFacts = { glibc: report?.header?.glibcVersionRuntime, sharedObjects: report?.sharedObjects };
  }
  return reportFacts;
};

/** This process's glibc ("2.26"), or null (not Linux, musl, or Node can't tell). */
export function hostGlibc() {
  if (process.platform !== "linux") return null;
  const version = libcFacts().glibc;
  return typeof version === "string" && /^\d+\.\d+/.test(version) ? version : null;
}

/** Whether this process runs on musl (Alpine and the like): Linux, no glibc, and musl's loader among its libraries. */
export function hostMusl() {
  if (process.platform !== "linux" || hostGlibc() !== null) return false;
  const objects = libcFacts().sharedObjects;
  return Array.isArray(objects) && objects.some((file) => typeof file === "string" && /(?:^|\/)(?:ld-musl-[^/]*\.so|libc\.musl-[^/]*\.so)/.test(file));
}

const glibcOlder = (glibc) => {
  const [major, minor] = glibc.split(".").map(Number);
  const [needMajor, needMinor] = EXECUTOR_MIN_GLIBC;
  return !(major > needMajor || (major === needMajor && minor >= needMinor));
};

/** The architectures OpenBots has a pinned Debian bookworm glibc for (compatFetch.mjs GLIBC_RUNTIMES). */
export const COMPAT_ARCHES = Object.freeze(["x64", "arm64"]);

/**
 * Whether the managed Executor runs with OpenBots' own system libraries here: `{ glibc }` (this
 * system's, e.g. "2.26") or null. On Linux with a glibc older than Executor needs, the pinned
 * release's executables are patched (after its sha256 check) to load the pinned Debian bookworm
 * glibc 2.36 the server's compat already uses (executorCompat.mjs). `OPEN_BOTS_EXECUTOR_COMPAT=0`
 * turns that off (setup then says apps need a newer system), `=1` forces it (QA on a new glibc).
 */
export function executorCompat({ glibc = hostGlibc(), env = process.env, arch = process.arch, platform = process.platform } = {}) {
  if (platform !== "linux" || glibc === null || !COMPAT_ARCHES.includes(arch)) return null;
  if (env.OPEN_BOTS_EXECUTOR_COMPAT === "0") return null;
  return env.OPEN_BOTS_EXECUTOR_COMPAT === "1" || glibcOlder(glibc) ? { glibc } : null;
}

/** The one line setup, `status` and Connect apps' runtime details say about the compat libraries. */
export const compatLine = (glibc) => `Apps run with OpenBots' own system libraries on this computer (its glibc ${glibc} is older than they need).`;

/**
 * Why a managed Executor can't run on this computer, in the words setup, `status` and the web
 * app's apps setup show, or null. Only a glibc it can read and that is older counts, and only
 * when OpenBots' own libraries can't stand in (`compat`, executorCompat), and musl, where its app
 * runtime (a glibc build) was never tried: an external Executor (another machine, a container)
 * and the fake are never refused.
 */
export function executorHostProblem({ glibc = hostGlibc(), musl = glibc === null && hostMusl(), compat = glibc !== null && executorCompat({ glibc }) !== null } = {}) {
  if (musl) return "Connected apps are untested on musl systems (such as Alpine), so OpenBots doesn't start them here";
  if (glibc === null || !glibcOlder(glibc) || compat) return null;
  const [needMajor, needMinor] = EXECUTOR_MIN_GLIBC;
  return `Connected apps need a newer system (glibc ${needMajor}.${needMinor}+); this machine has glibc ${glibc}`;
}

const APP_ID = /^[A-Za-z0-9_-]{1,128}$/;
const NAME = /^[A-Za-z0-9_.-]{1,64}$/;
const CONNECTION_ID = /^[A-Za-z0-9_-]{1,128}$/;

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const unique = (values) => [...new Set(values)];
const spellings = (p) => unique([path.resolve(p), canonicalPath(p)]);
const inside = (child, parent) => {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};

/** Where Executor's own files live under the state root (managed and fake modes). */
export function executorDirs(paths) {
  const dir = paths.executorDir ?? path.join(paths.root, "executor");
  return {
    dir,
    dataDir: path.join(dir, "data"),
    secretsDir: path.join(dir, "secrets"),
    keyFile: path.join(dir, "secrets", "api.key"),
    encryptionKeyFile: path.join(dir, "secrets", "encryption.key"),
    runtimeDir: path.join(dir, "runtime"),
    logFile: path.join(dir, "logs", "executor.log"),
    runDir: path.join(dir, "run"),
    fakeDir: path.join(dir, "fake"),
    fixture: path.join(dir, "fake", "fixture.json"),
    connections: path.join(dir, "fake", "connections.json"),
  };
}

// ---- configuration ------------------------------------------------------------------------

const portOf = (url) => Number(url.port || (url.protocol === "https:" ? 443 : 80));

/**
 * A loopback http(s) URL with no credentials, query or fragment, not on the user's T3 ports
 * nor (`launcherPorts`) this launcher's T3 server or control API: the key would go to them.
 */
export function validateExecutorUrl(raw, { launcherPorts: taken = new Set() } = {}) {
  let url;
  try {
    url = new URL(String(raw));
  } catch {
    throw new GuardError(400, "Executor URL is not a valid URL");
  }
  if (url.username || url.password || url.search || url.hash) throw new GuardError(400, "Executor URL must not carry credentials, a query or a fragment");
  if (!["http:", "https:"].includes(url.protocol) || !LOOPBACK.has(url.hostname)) throw new GuardError(400, "Executor URL must be loopback (127.0.0.1, localhost or [::1])");
  const port = portOf(url);
  if (RESERVED_PORTS.has(port)) throw new GuardError(400, `port ${port} belongs to another app's server on this machine (3773 and 3774 are reserved)`);
  if (taken.has(port)) throw new GuardError(400, `port ${port} is this launcher's server or control API, not Executor`);
  return url.origin;
}

/** How many ports a first setup tries, from the default up. */
const PORT_SCAN = 40;

/** Names a managed Executor's port for a first setup, like `--executor-port` (which wins over it). */
export const EXECUTOR_PORT_ENV = "OPEN_BOTS_EXECUTOR_PORT";

/** The port `OPEN_BOTS_EXECUTOR_PORT` asks for, as text (askedExecutorPort checks it), or undefined when it is unset or empty. */
export function envExecutorPort(env = process.env) {
  const raw = env[EXECUTOR_PORT_ENV];
  return typeof raw === "string" && raw.trim() !== "" ? raw : undefined;
}

/**
 * Where a first managed setup starts looking for a port: this layout's default (4399 dev, 4312
 * prod) for a launcher on the default server port (4773), else that default moved as far as this
 * launcher's server port (its recorded endpoints) moved from 4773: a stack started on 6175 starts
 * at 5801 (dev). Two stacks on different server ports then never want the same Executor port,
 * even when neither runs it yet (every dev stack wanted 4399). A move that would leave
 * the usable ports keeps the default.
 */
export function executorFirstPort(paths, { dev = false } = {}) {
  const own = dev ? DEFAULT_EXECUTOR_PORT.dev : DEFAULT_EXECUTOR_PORT.prod;
  const server = Number(new URL(readEndpoints(paths).t3).port);
  const moved = own + (server - DEFAULT_T3_PORT);
  return Number.isInteger(moved) && moved >= 1024 && moved + PORT_SCAN - 1 <= 65535 ? moved : own;
}

/** A bind error on [::1] that counts (ports.mjs `busyPorts`' rule): a host without IPv6 loopback has nothing to take it. */
const v6LoopbackError = (code) => (code === null || ["EADDRNOTAVAIL", "EAFNOSUPPORT", "EINVAL"].includes(code) ? null : code);

/** Why `port` can't be listened on now, on 127.0.0.1 or [::1] ("EADDRINUSE", "EACCES"…), or null: the check `start` makes for the launcher's own ports. */
export async function executorPortBusy(port, { bindError = portBindError } = {}) {
  return (await bindError(port, "127.0.0.1")) ?? v6LoopbackError(await bindError(port, "::1"));
}

/**
 * The port a first managed setup records: executorFirstPort (this layout's default, moved with
 * this launcher's server port), or the next one up that can be listened on now. Never one browsers (and Node's fetch) refuse, the user's T3 ports, this
 * launcher's (`launcherPorts`) or another OpenBots default (an install not started yet would find
 * its own taken). `from`: start there instead. Throws (`reason: "port"`) when none of the
 * PORT_SCAN ports from there is free.
 */
export async function freeExecutorPort(paths, { dev = false, bindError = portBindError, from } = {}) {
  const own = executorFirstPort(paths, { dev });
  const first = from ?? own;
  const last = Math.min(first + PORT_SCAN - 1, 65535);
  const skip = new Set([...RESERVED_PORTS, ...launcherPorts(paths), ...[...LAUNCHER_DEFAULT_PORTS].filter((port) => port !== own), ...BROWSER_BLOCKED_PORTS]);
  for (let port = first; port <= last; port += 1) {
    if (!skip.has(port) && (await executorPortBusy(port, { bindError })) === null) return port;
  }
  throw Object.assign(new Error(`no port from ${first} to ${last} is free on this computer`), { reason: "port" });
}

/**
 * A port asked for (`--executor-port`, or `OPEN_BOTS_EXECUTOR_PORT`: `name` says which) as a number. Throws on one that is no port, one browsers and
 * Node's fetch refuse (the Bots' adapters could never reach it), the user's T3 ports or this
 * launcher's (validateExecutorUrl).
 */
export function askedExecutorPort(paths, raw, { name = "--executor-port" } = {}) {
  const text = String(raw).trim();
  const port = /^\d{1,5}$/.test(text) ? Number(text) : 0;
  if (port < 1 || port > 65535) throw new GuardError(400, `${name} takes a port (1-65535), not ${JSON.stringify(String(raw)).slice(0, 40)}`);
  if (BROWSER_BLOCKED_PORTS.has(port)) throw new GuardError(400, `port ${port} is one browsers and Node refuse to connect to; pick another`);
  validateExecutorUrl(`http://127.0.0.1:${port}`, { launcherPorts: launcherPorts(paths) });
  return port;
}

/** A managed Executor's binary as executorFetch.mjs installs it: `<state>/executor/runtime/<version>-<platform>/executor`. */
const EXECUTOR_BINARY = /[/\\]executor[/\\]runtime[/\\][^/\\]+[/\\]executor(?:\.exe)?$/;

/**
 * Who holds `port`, in the apps' own words ("another program (pid 4242, python3)"), or null when
 * the listener table names no one (ports.mjs `portHolder`). An OpenBots Executor, another
 * install's or this one's left running, is named for what it is, never by its binary (the apps UI
 * never says "Executor").
 */
export function executorPortUser(paths, port, { holder = portHolder, info = processInfo } = {}) {
  const who = holder(port);
  if (who === null || who === "a program of another user") return who;
  const pid = /^pid (\d+), executor(?:\.exe)?$/.exec(who)?.[1];
  const exe = pid === undefined ? null : (info(Number(pid))?.argv[0] ?? null);
  if (exe === null || !EXECUTOR_BINARY.test(exe)) return `another program (${who})`;
  const ours = spellings(exe).some((spelling) => spellings(executorDirs(paths).runtimeDir).some((dir) => inside(spelling, dir)));
  return ours ? `this install's apps, still running from an earlier start (pid ${pid})` : `another OpenBots install's apps (pid ${pid})`;
}

/**
 * Where a managed Executor reads its app catalog (`EXECUTOR_CATALOG_URL`; without one its catalog
 * is empty): an https feed, or http on loopback (QA), no credentials, query or fragment.
 */
export function validateCatalogUrl(raw) {
  let url;
  try {
    url = new URL(String(raw));
  } catch {
    throw new GuardError(400, "the catalog URL is not a valid URL");
  }
  if (url.username || url.password || url.search || url.hash) throw new GuardError(400, "the catalog URL must not carry credentials, a query or a fragment");
  if (!(url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK.has(url.hostname)))) throw new GuardError(400, "the catalog URL must be https (http only on loopback)");
  if (url.href.length > 2048) throw new GuardError(400, "the catalog URL is too long");
  return url.href;
}

/**
 * An app on this computer the owner added (a loopback http origin, exact: no path): the one kind
 * of loopback address a managed Executor may reach (`EXECUTOR_URL_ALLOW_HTTP_ORIGINS`; its
 * blanket `EXECUTOR_URL_ALLOW_LOOPBACK_HTTP` stays off, so OAuth metadata can't steer it at
 * OpenBots' own ports). Never 3773/3774.
 */
export function validateLocalOrigin(raw) {
  let url;
  try {
    url = new URL(String(raw));
  } catch {
    throw new GuardError(400, "a local app origin is not a URL");
  }
  if (url.protocol !== "http:" || !LOOPBACK.has(url.hostname) || url.origin !== String(raw)) throw new GuardError(400, "a local app origin is exactly http://127.0.0.1:<port> (or localhost, [::1])");
  if (RESERVED_PORTS.has(portOf(url))) throw new GuardError(400, `port ${portOf(url)} belongs to another app's server on this machine`);
  return url.origin;
}

/**
 * Checks an Executor config against the launcher's paths: absolute paths, never inside the
 * projects dir (Bot folders) or the repo, a fixture only under <state>/executor (fake, dev only).
 */
export function validateExecutorConfig(value, paths, { dev = false } = {}) {
  if (!isRecord(value) || value.version !== 1 || !MODES.includes(value.mode)) throw new GuardError(400, `executor config must be { version: 1, mode: ${MODES.join(" | ")} }`);
  const dirs = executorDirs(paths);
  const absolute = (label, p) => {
    if (typeof p !== "string" || !path.isAbsolute(p)) throw new GuardError(400, `${label} must be an absolute path`);
    for (const spelling of spellings(p)) {
      for (const forbidden of [paths.projectsDir, REPO_ROOT].filter(Boolean).flatMap(spellings)) {
        if (inside(spelling, forbidden)) throw new GuardError(400, `${label} must be outside ${forbidden}`);
      }
    }
    return path.resolve(p);
  };
  if (value.mode === "fake") {
    if (!dev) throw new GuardError(400, "the fake Executor is for a dev launcher only");
    const fixture = absolute("fixture", value.fixture ?? dirs.fixture);
    if (!spellings(fixture).some((spelling) => spellings(dirs.fakeDir).some((dir) => inside(spelling, dir)))) {
      throw new GuardError(400, `the fake fixture must live in ${dirs.fakeDir} (the launcher edits it on connect)`);
    }
    return { version: 1, mode: "fake", fixture };
  }
  const url = validateExecutorUrl(value.url ?? `http://127.0.0.1:${value.port ?? (dev ? DEFAULT_EXECUTOR_PORT.dev : DEFAULT_EXECUTOR_PORT.prod)}`, { launcherPorts: launcherPorts(paths) });
  const keyFile = absolute("keyFile", value.keyFile ?? dirs.keyFile);
  const dataDir = absolute("dataDir", value.dataDir ?? dirs.dataDir);
  const out = { version: 1, mode: value.mode, url, keyFile, dataDir };
  if (value.mode === "managed") {
    return {
      ...out,
      // The pinned release is what runs (executorFetch.mjs); a stored older value is from an earlier setup.
      executorVersion: EXECUTOR_VERSION,
      ...(value.catalogUrl === undefined || value.catalogUrl === null ? {} : { catalogUrl: validateCatalogUrl(value.catalogUrl) }),
      ...(Array.isArray(value.localOrigins) && value.localOrigins.length > 0 ? { localOrigins: [...new Set(value.localOrigins.map(validateLocalOrigin))].slice(0, 20) } : {}),
      // bot-web origins a sign-in returns to (`<origin>/apps/callback`), beyond the registered ones (executorSignIn.mjs).
      ...(Array.isArray(value.callbackOrigins) && value.callbackOrigins.length > 0 ? { callbackOrigins: [...new Set(value.callbackOrigins.map(validateLocalOrigin))].slice(0, 20) } : {}),
    };
  }
  return out;
}

/** The stored config, or null when Executor is not set up. A broken file is reported, never trusted. */
export function readExecutorConfig(paths, { dev = false } = {}) {
  let raw;
  try {
    raw = readManaged(paths.controlDir, [EXECUTOR_CONFIG_FILE], { maxBytes: 64 * 1024 });
  } catch (error) {
    return { config: null, problem: `${EXECUTOR_CONFIG_FILE}: ${error.message}` };
  }
  if (raw === null) return { config: null, problem: null };
  try {
    return { config: validateExecutorConfig(JSON.parse(raw.toString("utf8")), paths, { dev }), problem: null };
  } catch (error) {
    return { config: null, problem: `${EXECUTOR_CONFIG_FILE}: ${error.message}` };
  }
}

/** The port this install's Executor is recorded on (it may have moved off the default: `freeExecutorPort`), or null. */
export function recordedExecutorPort(paths, { dev = false } = {}) {
  try {
    const url = readExecutorConfig(paths, { dev }).config?.url;
    return typeof url === "string" ? Number(new URL(url).port) || null : null;
  } catch {
    return null;
  }
}

export function writeExecutorConfig(paths, value, { dev = false } = {}) {
  const config = validateExecutorConfig(value, paths, { dev });
  writeManaged(paths.controlDir, [EXECUTOR_CONFIG_FILE], `${JSON.stringify(config, null, 2)}\n`);
  // Apps set up are apps turned on: an earlier off goes with it.
  removeManaged(paths.controlDir, [APPS_OFF_FILE]);
  return config;
}

/**
 * The owner's "apps off" (`openbots executor off`, `openbots setup --no-apps`): `{ at, by }`, or
 * null. Apps are on by default: a launcher that starts gets them ready unless this is here. One
 * it can't read still counts as off (the owner's choice, never guessed away).
 */
export function readAppsOff(paths) {
  let raw;
  try {
    raw = readManaged(paths.controlDir, [APPS_OFF_FILE], { maxBytes: 4096 });
  } catch {
    return { at: null, by: null };
  }
  if (raw === null) return null;
  try {
    const value = JSON.parse(raw.toString("utf8"));
    return { at: typeof value?.at === "string" ? value.at : null, by: typeof value?.by === "string" ? value.by : null };
  } catch {
    return { at: null, by: null };
  }
}

/** Records the owner's "apps off" (`by`: the command that said it); setting apps up again removes it. */
export function writeAppsOff(paths, by) {
  writeManaged(paths.controlDir, [APPS_OFF_FILE], `${JSON.stringify({ version: 1, at: new Date().toISOString(), by }, null, 2)}\n`);
}

export function removeExecutorConfig(paths) {
  return removeManaged(paths.controlDir, [EXECUTOR_CONFIG_FILE]);
}

/** Paths the bots settings must deny beyond the default Executor dirs (botsSettings.mjs). */
export function executorDenyPaths(paths, { dev = false } = {}) {
  const { config } = readExecutorConfig(paths, { dev });
  if (config === null || config.mode === "fake") return { dirs: [], files: [] };
  return { dirs: [config.dataDir], files: [config.keyFile] };
}

/** The folder's entries on disk (a new name survives a power cut); best effort where a folder can't be opened. */
function syncDir(dir) {
  let fd;
  try {
    fd = fs.openSync(dir, fs.constants.O_RDONLY);
    fs.fsyncSync(fd);
  } catch {
    // not supported here
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/**
 * Mints the managed sidecar's API key and vault encryption key once (raw, 0600, in
 * <state>/executor/secrets). The CLI's setup and the launcher's Turn on may both find them missing
 * at once: each key is written to a temp file and linked into place (link(2) fails when the name
 * exists), so the first mint stands and the other process keeps it, never a second key under an
 * Executor already started on the first (its vault would not open again). `beforeMint`: tests only.
 */
export function ensureManagedKeys(paths, { beforeMint = () => {} } = {}) {
  const dirs = executorDirs(paths);
  ensureRoot(dirs.dir);
  const root = dirs.dir;
  const mint = (name, bytes, encoding) => {
    if (readManaged(root, ["secrets", name], { maxBytes: 4096 }) !== null) return false;
    beforeMint();
    const target = resolveManaged(root, ["secrets", name], { create: true }).path;
    const temp = `${target}.${process.pid}-${crypto.randomUUID()}.tmp`;
    const fd = fs.openSync(temp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
    try {
      fs.writeSync(fd, crypto.randomBytes(bytes).toString(encoding));
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    try {
      fs.linkSync(temp, target);
      syncDir(path.dirname(target));
      return true;
    } catch (error) {
      if (error.code === "EEXIST") return false;
      throw error;
    } finally {
      fs.rmSync(temp, { force: true });
    }
  };
  const minted = [mint("api.key", 32, "base64url"), mint("encryption.key", 32, "hex")];
  fs.chmodSync(dirs.secretsDir, 0o700);
  return { minted: minted.some(Boolean), keyFile: dirs.keyFile, encryptionKeyFile: dirs.encryptionKeyFile };
}

// ---- checks -------------------------------------------------------------------------------

/** The key file holds only a raw key (32+ chars, no whitespace; never Executor's keys.json) and is owner-only. Never returns the key. */
export function checkKeyFile(file) {
  let stat;
  try {
    stat = fs.lstatSync(file);
  } catch {
    return { ok: false, problem: "missing" };
  }
  if (stat.isSymbolicLink() || !stat.isFile()) return { ok: false, problem: "not a regular file" };
  if ((stat.mode & 0o077) !== 0) return { ok: false, problem: `readable by group or others (mode ${(stat.mode & 0o777).toString(8)}); chmod 600 it` };
  let text;
  try {
    text = fs.readFileSync(file, "utf8").trim();
  } catch (error) {
    return { ok: false, problem: `unreadable (${error.code ?? "error"})` };
  }
  if (text.startsWith("{")) return { ok: false, problem: "holds JSON (Executor's keys.json also holds the vault key); point at a file with the API key only" };
  if (text.length < 32 || /\s/.test(text)) return { ok: false, problem: "does not hold a raw key (32+ characters, no whitespace)" };
  return { ok: true, problem: null };
}

const readKey = (file) => {
  const check = checkKeyFile(file);
  if (!check.ok) throw new GuardError(409, `the Executor key file ${check.problem}`);
  return fs.readFileSync(file, "utf8").trim();
};

/**
 * Whether the bots settings actually deny Bots the Executor key file and data dir (Read and
 * Edit, every spelling: `$HOME` may be a symlink), and that neither sits in a Bot folder.
 */
export function checkProtection(paths, config) {
  if (config === null || config.mode === "fake") return { ok: true, uncovered: [], settings: null };
  return denyCoverage(paths, [
    [config.keyFile, false],
    [config.dataDir, true],
  ]);
}

/**
 * Whether the written bots settings.json denies Read and Edit of each `[path, isDir]` to Bots: a
 * deny of the path itself or of any ancestor directory, in every spelling. Used for Executor's
 * key and data dir, and for the push notifications config and token (notify/config.mjs).
 */
export function denyCoverage(paths, targets) {
  let deny = [];
  let settings = "missing";
  try {
    const raw = readManaged(paths.claudeBotsDir, ["settings.json"], { maxBytes: 4 * 1024 * 1024 });
    if (raw !== null) {
      const doc = JSON.parse(raw.toString("utf8"));
      deny = Array.isArray(doc?.permissions?.deny) ? doc.permissions.deny.filter((rule) => typeof rule === "string") : [];
      settings = "present";
    }
  } catch {
    settings = "unreadable";
  }
  const rules = new Set(deny);
  const covered = (tool, target, isDir) =>
    spellings(target).every((spelling) => {
      if (rules.has(`${tool}(/${spelling}${isDir ? "/**" : ""})`)) return true;
      // A deny of any ancestor directory covers it too.
      for (let dir = path.dirname(spelling); dir !== path.dirname(dir); dir = path.dirname(dir)) {
        if (rules.has(`${tool}(/${dir}/**)`)) return true;
      }
      return false;
    });
  const uncovered = [];
  for (const [target, isDir] of targets) {
    for (const tool of ["Read", "Edit"]) if (!covered(tool, target, isDir)) uncovered.push(`${tool}: ${target}`);
  }
  return { ok: settings === "present" && uncovered.length === 0, uncovered, settings };
}

// ---- talking to Executor ------------------------------------------------------------------

export class ExecutorError extends GuardError {
  constructor(status, message, tag) {
    super(status, message);
    this.tag = tag ?? null;
  }
}

/** One request to Executor with the launcher's key; JSON in and out. No `Origin` (Executor refuses browsers). */
export async function executorRequest(config, method, route, options) {
  return call(config, method, route, options);
}

async function call(config, method, route, { body, timeoutMs = REQUEST_TIMEOUT_MS, stream = false, signal } = {}) {
  const key = readKey(config.keyFile);
  // The vault we run gets its key only on a connection known to be its own; an external one is its owner's to name.
  const send = config.mode === "managed" ? vaultFetch(config.keyFile) : fetch;
  let response;
  try {
    response = await send(new URL(route, config.url), {
      method,
      headers: { authorization: `Bearer ${key}`, accept: stream ? "text/event-stream" : "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      // A stream (the live feed) runs until its caller aborts it.
      signal: stream ? signal : signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
      redirect: "error",
      ...(config.mode === "managed" ? { stream } : {}),
    });
  } catch (error) {
    throw new ExecutorError(503, `Executor is not reachable at ${config.url} (${error?.cause?.code ?? error?.name ?? "error"})`, "unreachable");
  }
  if (stream && response.ok) return { body: response.body };
  const text = await response.text();
  let value = null;
  try {
    value = text.length === 0 ? null : JSON.parse(text);
  } catch {
    value = null;
  }
  if (response.status === 401) throw new ExecutorError(502, "Executor refused the launcher's key (rotated?); check the key file", "unauthorized");
  if (!response.ok) {
    const tag = typeof value?._tag === "string" ? value._tag : null;
    const message = typeof value?.message === "string" ? value.message.slice(0, 300) : `HTTP ${response.status}`;
    const error = new ExecutorError(response.status >= 500 ? 502 : response.status === 404 ? 404 : 409, `Executor: ${tag ? `${tag}: ` : ""}${message}`, tag);
    // Executor's own words and fields (a sign-in's `reason`, an import's `code`): mapped to plain words by the caller.
    error.executor = { status: response.status, tag, message, ...(isRecord(value) ? { fields: value } : {}) };
    throw error;
  }
  return value;
}

const seg = (value, pattern, what) => {
  if (typeof value !== "string" || !pattern.test(value)) throw new GuardError(400, `invalid ${what}`);
  return encodeURIComponent(value);
};

/** Is Executor answering with our key? `{ reachable, error }`, quickly. */
export async function probeExecutor(config) {
  if (config.mode === "fake") {
    try {
      return { reachable: readFixture(config) !== null, error: null };
    } catch (error) {
      return { reachable: false, error: error.message };
    }
  }
  try {
    await call(config, "GET", "/v1/apps?owner=local", { timeoutMs: PROBE_TIMEOUT_MS });
    return { reachable: true, error: null };
  } catch (error) {
    return { reachable: false, error: error.message };
  }
}

/** The connectors-mcp backend flags for a config (never the key itself: only the path to its file). */
export function backendArgs(config) {
  // The fake has no vault; its dir stands in for the data dir the bundle's rules deny.
  if (config.mode === "fake") return ["--backend", "fake", "--fixture", config.fixture, "--executor-data-dir", path.dirname(path.dirname(config.fixture))];
  return ["--executor-url", config.url, "--executor-key-file", config.keyFile, "--executor-data-dir", config.dataDir];
}

/** Runs the connectors-mcp CLI with a scrubbed environment; resolves `{ code, stdout, stderr }`. */
export function runConnectorsCli(args, { cwd, timeoutMs = 120_000 } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CONNECTORS_CLI, ...args], { cwd, env: cleanEnv(), stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.once("error", (error) => {
      clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: `${stderr}${error.message}` });
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

let catalogCache = null;
/** Bumped on every change (connect, disconnect…): a listing that started before it is never cached. */
let catalogGeneration = 0;
const changeListeners = new Set();
/** Called on every change OpenBots makes or learns of (the live feed, executorLive.mjs, tells bot-web). */
export function onExecutorChange(listener) {
  changeListeners.add(listener);
  return () => changeListeners.delete(listener);
}
export const invalidateCatalog = () => {
  catalogCache = null;
  catalogGeneration += 1;
  for (const listener of changeListeners) {
    try {
      listener();
    } catch {
      // a listener's failure never stops a write
    }
  }
};

/** A fake app's status from its fixture (dev QA): what a real overview would say. */
function fakeStatus(app) {
  if (!(app.requirements ?? []).length) return "no_sign_in";
  const linked = Object.values(app.accounts ?? {}).flat();
  if (app.failWith === "AccountRequired" || linked.length === 0) return "not_signed_in";
  if (/OAuth|Credentials|AccountNotFound|Reconnect/.test(app.failWith ?? "")) return "signed_out";
  if (/Unavailable|Upstream/.test(app.failWith ?? "")) return "down";
  return "connected";
}

/**
 * Executor apps beyond what connectors-mcp lists, keyed by app id: each requirement's provider,
 * cardinality and sign-in methods (a key's fields, an OAuth issuer), the app's own icons, the
 * catalog package it came from, and its status with its linked accounts (executorShape.mjs).
 */
async function appDetails(config) {
  if (config.mode === "fake") {
    const fixture = readFixture(config);
    return new Map(
      (fixture?.apps ?? []).map((app) => {
        const id = app.id ?? `app_${app.slug}`;
        const info = fixture.accountInfo ?? {};
        return [
          id,
          {
            requirements: Object.fromEntries(
              (app.requirements ?? []).map((req) => [
                req.name,
                { providerName: req.providerName ?? app.name ?? app.slug, cardinality: req.cardinality === "one" ? "one" : "many", health: false, methods: Array.isArray(req.methods) ? req.methods : [{ method: "oauth", type: "oauth2", label: `Sign in with ${app.name ?? app.slug}` }] },
              ]),
            ),
            icons: Array.isArray(app.icons) ? app.icons.filter((icon) => typeof icon?.url === "string" && icon.url.startsWith("data:image/")) : [],
            copiedFrom: app.copiedFrom?.name ?? null,
            deployed: true,
            status: fakeStatus(app),
            accounts: Object.values(app.accounts ?? {})
              .flat()
              .map((accountId) => ({ id: accountId, label: info[accountId]?.label ?? accountId, provider: info[accountId]?.provider ?? null, method: info[accountId]?.method ?? null, signIn: /OAuth|Reconnect/.test(app.failWith ?? "") ? "reconnect" : "saved", health: null, createdAt: info[accountId]?.createdAt ?? null })),
          },
        ];
      }),
    );
  }
  const [apps, overview] = await Promise.all([call(config, "GET", "/v1/apps?owner=local"), call(config, "GET", "/dashboard/api/overview").catch(() => null)]);
  const statuses = overviewStatuses(overview);
  return new Map(
    (Array.isArray(apps) ? apps : [])
      .filter((app) => isRecord(app) && typeof app.id === "string")
      .map((app) => [app.id, { ...appDetailView(app), ...(statuses.has(app.id) ? { status: statuses.get(app.id).status, accounts: statuses.get(app.id).accounts } : {}) }]),
  );
}

/** Executor's accounts (`acc_…` → { label, provider, method, createdAt }). */
async function accountDetails(config) {
  if (config.mode === "fake") return new Map(Object.entries(readFixture(config)?.accountInfo ?? {}));
  const accounts = await call(config, "GET", "/v1/accounts?owner=local");
  return new Map(
    (Array.isArray(accounts) ? accounts : [])
      .filter((account) => isRecord(account) && typeof account.id === "string")
      .map((account) => [account.id, { label: account.label ?? account.id, provider: account.provider ?? null, method: account.method ?? null, createdAt: account.createdAt ?? null }]),
  );
}

/** connectors-mcp's state when Executor's overview couldn't say (an older Executor, a failed read). */
const statusOfState = (app) => (app.state === "connected" ? "connected" : app.state === "not_connected" ? ((app.requirements ?? []).length > 0 ? "not_signed_in" : "no_sign_in") : app.state === "blocked" ? "blocked" : "not_deployed");

/**
 * GET /v1/executor/catalog: every app a Bot could be granted, with its requirements (provider
 * name, cardinality, sign-in methods with a key's fields), the linked accounts (sign-in state and
 * health), its icons, its `status` (executorShape.mjs `appStatus`), and its tools with
 * connectors-mcp names and classes. Without Executor that is a state, not an error (every Bot chat
 * reads it, R3-008): no apps, `configured: false`, as `GET /v1/executor` says. Acting without it
 * (connect, grants) is a 409.
 */
export async function executorCatalog(paths, config, { fresh = false } = {}) {
  if (config === null) return { version: 1, configured: false, mode: null, apps: [], at: new Date().toISOString() };
  const key = JSON.stringify(config);
  if (!fresh && catalogCache?.key === key && Date.now() - catalogCache.at < CATALOG_TTL_MS) return catalogCache.value;
  const generation = catalogGeneration;
  ensureRoot(executorDirs(paths).dir);
  // The CLI treats its cwd as the Bot folder (no secrets inside): run it from the connectors dir.
  const run = await runConnectorsCli(["catalog", ...backendArgs(config)], { cwd: ensureRoot(paths.connectorsDir) });
  if (run.code !== 0) throw new GuardError(502, `connectors-mcp catalog failed: ${run.stderr.trim().split("\n").at(-1) ?? "error"}`);
  let listed;
  try {
    listed = JSON.parse(run.stdout);
  } catch {
    throw new GuardError(502, "connectors-mcp catalog printed no JSON");
  }
  const [details, accounts] = await Promise.all([appDetails(config).catch(() => new Map()), accountDetails(config).catch(() => new Map())]);
  const apps = (Array.isArray(listed.apps) ? listed.apps : []).map((app) => {
    const detail = details.get(app.id) ?? null;
    const live = new Map((detail?.accounts ?? []).map((account) => [account.id, account]));
    return {
      ...app,
      status: detail?.status ?? statusOfState(app),
      icons: detail?.icons ?? [],
      copiedFrom: detail?.copiedFrom ?? null,
      requirements: (app.requirements ?? []).map((req) => ({ ...req, ...(detail?.requirements?.[req.name] ?? { providerName: req.name, cardinality: "one", health: false, methods: [] }) })),
      accounts: Object.entries(app.accounts ?? {}).flatMap(([requirement, ids]) =>
        (Array.isArray(ids) ? ids : []).map((id) => ({
          requirement,
          id,
          label: live.get(id)?.label ?? accounts.get(id)?.label ?? id,
          method: live.get(id)?.method ?? accounts.get(id)?.method ?? null,
          signIn: live.get(id)?.signIn ?? null,
          health: live.get(id)?.health ?? null,
        })),
      ),
    };
  });
  const value = { version: 1, configured: true, mode: config.mode, apps, ...(listed.error ? { error: listed.error } : {}), at: new Date().toISOString() };
  // A connect or disconnect while this listing ran makes it stale: answer with it, don't cache it.
  if (generation === catalogGeneration) catalogCache = { key, at: Date.now(), value };
  return value;
}

// ---- connect / disconnect -----------------------------------------------------------------

/** GET /v1/executor/connections/:id: `{ connection, state: pending|completed|expired|cancelled, account? }`. */
export async function connectionState(paths, config, id) {
  if (config === null) throw new GuardError(409, "Apps aren't running");
  const connection = seg(id, CONNECTION_ID, "connection id");
  const over = await cancelledHere(id);
  if (over !== null) return { connection: id, state: over };
  if (config.mode === "fake") {
    // Same as a real Executor: a completed connection changes the app list (C-001: no stale row).
    const fake = fakeConnectionState(paths, config, id);
    if (fake.state === "completed") invalidateCatalog();
    return fake;
  }
  const value = await call(config, "GET", `/v1/account-connections/${connection}`);
  const status = value?.state?.status;
  const state = ["pending", "completed", "expired", "cancelled"].includes(status) ? status : "pending";
  if (state === "completed") invalidateCatalog();
  return {
    connection: id,
    state,
    app: value?.target?.app ?? null,
    requirement: value?.target?.requirement ?? null,
    ...(state === "completed" && isRecord(value.state.account) ? { account: { id: value.state.account.id, label: value.state.account.label ?? value.state.account.id } } : {}),
    ...(isRecord(value?.state?.failure) ? { failure: String(value.state.failure.error?._tag ?? "failed") } : {}),
  };
}

/**
 * Sign-ins cancelled in this launcher, by connection: a promise of why it is over ("cancelled", or
 * "expired" for the page's time limit), or null when it finished after all.
 * Executor closes a pending one itself; this also covers one that finished first and was undone (Executor
 * keeps calling that "completed"), and one it couldn't be told about.
 */
const cancels = new Map();
const CANCELS_KEPT = 200;
/** Why `id` is over when it was cancelled here, else null (a cancel under way is waited for). */
export const cancelledHere = async (id) => (await cancels.get(id)) ?? null;

/**
 * What was there before a sign-in finished, by connection: the accounts in the vault, and every link
 * (`app account`), read right before Executor finishes it. An undo removes only what this shows to be new; one it
 * knows nothing of (the launcher started since, or the read failed) removes nothing.
 */
const priors = new Map();
const linkOf = (app, account) => `${app} ${account}`;
const vaultLinks = async (config) => {
  const overview = await call(config, "GET", "/dashboard/api/overview");
  if (!Array.isArray(overview?.links)) throw new ExecutorError(502, "Executor didn't say which accounts are linked", "no_links");
  return overviewLinks(overview).map((link) => linkOf(link.app, link.account));
};

/** The accounts and links there are now, or null when Executor didn't say. */
export async function readPrior(config) {
  try {
    const [accounts, links] = await Promise.all([call(config, "GET", "/v1/accounts?owner=local"), vaultLinks(config)]);
    return Array.isArray(accounts) ? { accounts: accounts.map((account) => account?.id), links } : null;
  } catch {
    return null;
  }
}

/** Remembers a `readPrior` for a sign-in that hasn't finished yet. */
export function rememberPrior(connection, prior) {
  priors.delete(connection);
  if (prior === null) return;
  priors.set(connection, prior);
  if (priors.size > CANCELS_KEPT) priors.delete(priors.keys().next().value);
}

/** The authorization servers a provider's browser sign-ins use (none for a key's); null when Executor couldn't say. */
const issuersOf = (config, provider) =>
  call(config, "GET", `/v1/oauth-client-issuers?provider=${encodeURIComponent(provider)}`).then(
    (listed) => (Array.isArray(listed) && listed.every((entry) => typeof entry?.issuer === "string") ? listed.map((entry) => entry.issuer) : null),
    () => null,
  );

/**
 * Whether removing `account` could sign another one out. Executor asks the service to revoke what it removes, and
 * a service may take that as the person's whole grant to this client (Google does), whichever account or app it
 * came through. Who signed in isn't known, so any other account of the same authorization server counts, and so
 * does one whose server can't be told.
 */
async function revokesOthers(config, account, accounts) {
  const { revocation } = await call(config, "GET", `/v1/accounts/${seg(account.id, APP_ID, "account id")}/revocation`);
  if (revocation === "manual") return false;
  const others = [...new Set(accounts.filter((other) => other.id !== account.id).map((other) => other.provider))];
  if (others.length === 0) return false;
  const [mine, ...theirs] = await Promise.all([account.provider, ...others].map((provider) => issuersOf(config, provider)));
  return mine === null || mine.length === 0 || theirs.some((issuers) => issuers === null || issuers.some((issuer) => mine.includes(issuer)));
}

/**
 * POST /v1/executor/connections/:id/cancel: `{ connection, state, account? }`. A sign-in that finished just
 * before the Cancel is undone: the account it made is unlinked and removed, the one it took the place of (an app
 * that takes one account) is linked again, and it is `cancelled`. Only an account that wasn't in the vault, nor
 * linked to any app, before the sign-in finished is ever removed, and only when that can't sign another one out
 * (`revokesOthers`). Any other, or one that couldn't be unlinked, is `completed`, with its account: the page says
 * it is connected. `keep`: a finished one stays (the page's time limit, not a person).
 */
export async function cancelConnection(paths, config, id, { keep = false } = {}) {
  if (config === null) throw new GuardError(409, "Apps aren't running");
  const connection = seg(id, CONNECTION_ID, "connection id");
  const ended = config.mode === "fake" ? Promise.resolve().then(() => fakeCancel(paths, config, id, { keep })) : cancelAndUndo(config, id, connection, { keep });
  // One Executor couldn't be told about counts as cancelled: its late answer is refused here.
  cancels.delete(id);
  const why = keep ? "expired" : "cancelled";
  cancels.set(id, ended.then((value) => (value.state === "completed" ? null : why), () => (keep ? null : why)));
  if (cancels.size > CANCELS_KEPT) cancels.delete(cancels.keys().next().value);
  return ended;
}

async function cancelAndUndo(config, id, connection, { keep }) {
  const value = await call(config, "POST", `/v1/account-connections/${connection}/cancel`, { body: {} });
  if (value?.state?.status !== "completed") return { connection: id, state: "cancelled" };
  const { account } = value.state;
  if (!isRecord(account) || typeof account.id !== "string") throw new ExecutorError(502, "Executor finished the sign-in without saying which account", "no_account");
  invalidateCatalog();
  const connected = { connection: id, state: "completed", app: value.target?.app ?? null, requirement: value.target?.requirement ?? null, account: { id: account.id, label: account.label ?? account.id } };
  if (keep || (value.reconnectAccount ?? null) !== null) return connected;
  const prior = priors.get(id);
  if (prior === undefined || prior.accounts.includes(account.id) || prior.links.some((link) => link.endsWith(` ${account.id}`))) return connected;
  const app = seg(value.target?.app, APP_ID, "app id");
  const requirement = seg(value.target?.requirement, NAME, "requirement");
  const scope = value.target?.scope === "app" ? "app" : "user";
  const linkRoute = (accountId) => `/dashboard/api/apps/${app}/accounts/${scope}/${requirement}/${seg(accountId, APP_ID, "account id")}`;
  const gone = (error) => {
    if (error?.status !== 404) throw error;
  };
  try {
    const [links, accounts] = await Promise.all([vaultLinks(config), call(config, "GET", "/v1/accounts?owner=local")]);
    const now = new Set(links);
    const made = accounts.find((other) => other.id === account.id);
    // Used by another app since: no longer only this sign-in's.
    if ([...now].some((link) => link.endsWith(` ${account.id}`) && link !== linkOf(value.target.app, account.id))) return connected;
    if (made !== undefined && (await revokesOthers(config, made, accounts))) return connected;
    // An app that takes one account let go of the one it had: linking that one again unlinks this one.
    const apps = await call(config, "GET", "/v1/apps?owner=local");
    const takesOne = apps.find((candidate) => candidate.id === value.target.app)?.requirements?.accounts?.[requirement]?.cardinality === "one";
    const replaced = takesOne ? accounts.find((other) => other.provider === made?.provider && prior.links.includes(linkOf(value.target.app, other.id)) && !now.has(linkOf(value.target.app, other.id))) : undefined;
    if (replaced !== undefined) await call(config, "PUT", linkRoute(replaced.id));
    else await call(config, "DELETE", linkRoute(account.id)).catch(gone);
  } catch {
    return connected;
  }
  await call(config, "DELETE", `/v1/accounts/${seg(account.id, APP_ID, "account id")}?owner=local`).catch(gone);
  invalidateCatalog();
  return { connection: id, state: "cancelled", undone: true };
}

/**
 * POST /v1/executor/disconnect { app, requirement, account, scope? }: unlinks the account from
 * the app; when no other app uses it, deletes it from Executor's vault too. `revocation:
 * "manual"` means the service keeps the grant until the user revokes it there.
 */
export async function disconnect(paths, config, body) {
  if (config === null) throw new GuardError(409, "Apps aren't running");
  if (!isRecord(body)) throw new GuardError(400, "body must be { app, requirement, account }");
  const app = seg(body.app, APP_ID, "app id");
  const requirement = seg(body.requirement, NAME, "requirement");
  const account = seg(body.account, APP_ID, "account id");
  const scope = body.scope === "app" ? "app" : "user";
  invalidateCatalog();
  if (config.mode === "fake") return fakeDisconnect(paths, config, body);
  await call(config, "DELETE", `/dashboard/api/apps/${app}/accounts/${scope}/${requirement}/${account}`);
  const catalog = await executorCatalog(paths, config, { fresh: true }).catch(() => null);
  const stillUsed = catalog?.apps.some((other) => other.accounts.some((linked) => linked.id === body.account)) ?? true;
  if (stillUsed) return { unlinked: true, deleted: false, revocation: null };
  const revocation = await call(config, "GET", `/v1/accounts/${account}/revocation`).catch(() => null);
  try {
    await call(config, "DELETE", `/v1/accounts/${account}?owner=local`);
  } catch (error) {
    return { unlinked: true, deleted: false, revocation: null, problem: error.message };
  }
  invalidateCatalog();
  return { unlinked: true, deleted: true, revocation: revocation?.revocation === "manual" ? "manual" : revocation?.revocation === "automatic" ? "automatic" : null };
}

// ---- status -------------------------------------------------------------------------------

let hostCheckCache = null;

/** connectors-mcp check-host: Codex Bots or instances next to the Executor vault, a readable keys.json. Cached a minute. */
async function hostFindings(paths, config) {
  if (config === null || config.mode === "fake") return [];
  const key = config.dataDir;
  if (hostCheckCache?.key === key && Date.now() - hostCheckCache.at < HOST_CHECK_TTL_MS) return hostCheckCache.value;
  const t3Settings = paths.t3Home ? path.join(paths.t3Home, "userdata", "settings.json") : null;
  const args = ["check-host", "--executor-data-dir", config.dataDir, "--executor-key-file", config.keyFile, ...(paths.projectsDir ? ["--bots-root", paths.projectsDir] : []), ...(t3Settings ? ["--t3-settings", t3Settings] : [])];
  const run = await runConnectorsCli(args, { cwd: ensureRoot(paths.connectorsDir), timeoutMs: 20_000 });
  let value = [];
  try {
    value = (JSON.parse(run.stdout).findings ?? []).filter((finding) => isRecord(finding) && finding.level !== "ok");
  } catch {
    value = [{ id: "check_host_failed", level: "info", message: "connectors-mcp check-host did not run" }];
  }
  hostCheckCache = { key, at: Date.now(), value };
  return value;
}

/**
 * GET /v1/executor: `{ configured, mode, url, version, reachable, error, keyFile, protection,
 * sidecar, findings, problems, hostProblem, compat }`. Never the key.
 */
export async function executorStatus(paths, { dev = false, sidecar = () => null, hostProblem = executorHostProblem(), compat = executorCompat() } = {}) {
  ensureRoot(paths.controlDir);
  const { config, problem } = readExecutorConfig(paths, { dev });
  if (config === null) {
    return { configured: false, off: readAppsOff(paths) !== null, mode: null, url: null, version: null, reachable: false, error: null, keyFile: null, dataDir: null, protection: null, sidecar: null, findings: [], problems: problem ? [problem] : [], hostProblem, cli: CONNECTORS_CLI };
  }
  const probe = await probeExecutor(config);
  const keyFile = config.mode === "fake" ? null : { path: config.keyFile, ...checkKeyFile(config.keyFile) };
  const side = config.mode === "managed" ? sidecar(config) : null;
  // A legacy managed data dir with keys in the environment, keys.json mismatches, …: shown, never hidden.
  const problems = side?.keys?.problem ? [side.keys.problem] : [];
  return {
    configured: true,
    off: false,
    mode: config.mode,
    url: config.mode === "fake" ? null : config.url,
    version: config.executorVersion ?? null,
    reachable: probe.reachable,
    error: probe.error,
    keyFile,
    dataDir: config.mode === "fake" ? null : config.dataDir,
    protection: checkProtection(paths, config),
    sidecar: side,
    findings: await hostFindings(paths, config),
    problems,
    // Only a managed Executor runs here; an external or fake one is not this computer's to run.
    hostProblem: config.mode === "managed" ? hostProblem : null,
    // A managed Executor on OpenBots' own system libraries (executorCompat): `{ glibc, line }`.
    compat: config.mode === "managed" && compat && !hostProblem ? { glibc: compat.glibc, line: compatLine(compat.glibc) } : null,
    cli: CONNECTORS_CLI,
  };
}

// ---- the fake Executor (dev/QA) -----------------------------------------------------------

const fakeRoot = (config) => path.dirname(config.fixture);

/** The fake's fixture (its apps, the fake vault and, for adding apps, its `catalog`); executorApps.mjs edits it. */
export const readFakeFixture = (config) => readFixture(config);
export const writeFakeFixture = (config, value) => writeFixture(config, value);

function readFixture(config) {
  const raw = readManaged(fakeRoot(config), [path.basename(config.fixture)], { maxBytes: MAX_FIXTURE_BYTES });
  if (raw === null) throw new GuardError(409, `the fake Executor fixture ${config.fixture} is missing`);
  const value = JSON.parse(raw.toString("utf8"));
  if (!isRecord(value) || !Array.isArray(value.apps)) throw new GuardError(500, "the fake Executor fixture has no apps");
  return value;
}

function writeFixture(config, value) {
  writeManaged(fakeRoot(config), [path.basename(config.fixture)], `${JSON.stringify(value, null, 2)}\n`);
  invalidateCatalog();
}

function readConnections(config) {
  const raw = readManaged(fakeRoot(config), ["connections.json"], { maxBytes: 256 * 1024 });
  const value = raw === null ? null : JSON.parse(raw.toString("utf8"));
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

const writeConnections = (config, list) => writeManaged(fakeRoot(config), ["connections.json"], `${JSON.stringify(list.slice(-50), null, 2)}\n`);

function fakeApp(fixture, appId) {
  const app = fixture.apps.find((candidate) => (candidate.id ?? `app_${candidate.slug}`) === appId);
  if (!app) throw new GuardError(404, `Executor: AppNotFound: no app ${appId}`);
  return app;
}

function fakeConnectionState(paths, config, id) {
  const list = readConnections(config);
  const record = list.find((entry) => entry.connection === id);
  if (!record) throw new GuardError(404, "Executor: no such connection");
  if (record.state === "pending" && Date.parse(record.expiresAt) < Date.now()) record.state = "expired";
  if (record.state === "pending") {
    const fixture = readFixture(config);
    const app = fakeApp(fixture, record.app);
    const accountId = record.account ?? `acc_fake_${crypto.randomBytes(4).toString("hex")}`;
    fixture.accountInfo = { ...(fixture.accountInfo ?? {}), [accountId]: fixture.accountInfo?.[accountId] ?? { label: `${app.name ?? app.slug} (fake)`, provider: `prv_fake_${app.slug}`, method: "fake", createdAt: new Date().toISOString() } };
    app.accounts = { ...(app.accounts ?? {}), [record.requirement]: [accountId] };
    // A first sign-in, or signing in again after an expired one (the reconnect QA): the app works again.
    if (app.failWith === "AccountRequired" || /OAuth|Credentials|AccountNotFound/.test(app.failWith ?? "")) delete app.failWith;
    writeFixture(config, fixture);
    record.state = "completed";
    record.accountId = accountId;
  }
  writeConnections(config, list);
  const label = record.accountId ? (readFixture(config).accountInfo?.[record.accountId]?.label ?? record.accountId) : null;
  return { connection: id, state: record.state, app: record.app, requirement: record.requirement, ...(record.accountId ? { account: { id: record.accountId, label } } : {}) };
}

function fakeCancel(paths, config, id, { keep }) {
  // A sign-in inside OpenBots (executorSignIn.mjs fakeStart), waiting for its key or finished.
  const fixture = readFixture(config);
  const signIn = (fixture.signIns ?? []).find((entry) => entry.connection === id);
  if (signIn) {
    if (signIn.linked && (keep || signIn.account)) return { connection: id, state: "completed", app: signIn.app, requirement: signIn.requirement, account: { id: signIn.linked, label: fixture.accountInfo?.[signIn.linked]?.label ?? signIn.linked } };
    writeFixture(config, { ...fixture, signIns: fixture.signIns.filter((entry) => entry !== signIn) });
    if (signIn.linked) fakeDisconnect(paths, config, { app: signIn.app, requirement: signIn.requirement, account: signIn.linked });
    return { connection: id, state: "cancelled", ...(signIn.linked ? { undone: true } : {}) };
  }
  const list = readConnections(config);
  const record = list.find((entry) => entry.connection === id);
  if (!record) throw new GuardError(404, "Executor: no such connection");
  if (record.state === "pending") record.state = "cancelled";
  writeConnections(config, list);
  return { connection: id, state: record.state };
}

function fakeDisconnect(paths, config, body) {
  const fixture = readFixture(config);
  const app = fakeApp(fixture, body.app);
  const linked = app.accounts?.[body.requirement] ?? [];
  if (!linked.includes(body.account)) throw new GuardError(404, "Executor: AccountNotFound: not linked to this app");
  app.accounts = { ...app.accounts, [body.requirement]: linked.filter((id) => id !== body.account) };
  if (Object.values(app.accounts).every((ids) => ids.length === 0)) app.failWith = "AccountRequired";
  const stillUsed = fixture.apps.some((other) => Object.values(other.accounts ?? {}).some((ids) => ids.includes(body.account)));
  if (!stillUsed && fixture.accountInfo) delete fixture.accountInfo[body.account];
  writeFixture(config, fixture);
  return { unlinked: true, deleted: !stillUsed, revocation: !stillUsed ? "automatic" : null };
}

/** `openbots executor setup --fake`: copy a fixture into <state>/executor/fake (dev only). */
export function installFakeFixture(paths, source) {
  const dirs = executorDirs(paths);
  ensureRoot(dirs.dir);
  const text = fs.readFileSync(source, "utf8");
  const value = JSON.parse(text);
  if (!isRecord(value) || !Array.isArray(value.apps)) throw new GuardError(400, "a fake Executor fixture is { apps: [...] }");
  writeManaged(dirs.dir, ["fake", "fixture.json"], `${JSON.stringify(value, null, 2)}\n`);
  removeManaged(dirs.dir, ["fake", "connections.json"]);
  invalidateCatalog();
  return dirs.fixture;
}

/**
 * One fake-Executor run at a time on a dev state root. Its config (<state>/control/executor.json)
 * and fixture (<state>/executor/fake/) are shared by every control API on the root (the shared
 * server and each agent's sidecar), so two QA runs that install, edit and restore them clobber
 * each other: one restores the other's config as "previous", or removes it mid-run. Every writer
 * (the QA scripts, `openbots executor setup --fake`, `executor off` over a fake config) holds
 * <state>/run/fake-executor.lock while it does (lock.mjs: pid and time, exclusive create, a dead
 * holder's lock is taken over). A waiter says so, and gives up after 10 minutes.
 */
export const FAKE_EXECUTOR_LOCK = "fake-executor.lock";
export const FAKE_EXECUTOR_WAIT_MS = 10 * 60_000;

export async function holdFakeExecutor(layout, { say = (line) => process.stderr.write(`${line}\n`), timeoutMs = FAKE_EXECUTOR_WAIT_MS } = {}) {
  fs.mkdirSync(layout.runDir, { recursive: true, mode: 0o700 });
  return acquireLock(path.join(layout.runDir, FAKE_EXECUTOR_LOCK), {
    timeoutMs,
    onWait: (pid) => say(`waiting for another fake-Executor run (pid ${pid ?? "?"})…`),
  });
}

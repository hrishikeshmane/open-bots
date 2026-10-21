// Executor (executor.sh) as the launcher fronts it (plan-gate decision 4): the connector vault
// and app runtime that `packages/connectors-mcp` sits in front of. bot-web never talks to
// Executor and never sees its key; the control API does, on loopback, for:
//   - status: is it configured, reachable, its key file sound, its secrets read-denied to Bots;
//   - catalog: the apps a Bot could be granted, with their tools and connectors-mcp classes
//     (`connectors-mcp catalog`, the same classifier and names the Bot's adapter uses);
//   - accounts: which account is linked to each app;
//   - the connect flow: a one-use Executor connect link the user opens (Executor's own page,
//     no dashboard pairing), then polling the connection until it completes;
//   - disconnect: unlink the account from the app, and delete it when nothing else uses it.
//
// Modes (<state>/control/executor.json, written by `openbots executor setup`):
//   managed   the launcher supervises `executor serve` (pinned version) on loopback with keys it
//             minted in <state>/executor/secrets (sidecar.mjs); dev port 4399, prod 4312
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
import { acquireLock } from "../lock.mjs";
import { canonicalPath, REPO_ROOT } from "../paths.mjs";
import { cleanEnv } from "../env.mjs";
import { launcherPorts } from "./endpoints.mjs";
import { ensureRoot, GuardError, readManaged, removeManaged, writeManaged } from "./fsguard.mjs";

/** The Executor release this launcher runs and is tested against (CONNECTORS.md §7). */
export const EXECUTOR_VERSION = "2.0.0-beta.18";
export const DEFAULT_EXECUTOR_PORT = Object.freeze({ dev: 4399, prod: 4312 });
export const EXECUTOR_CONFIG_FILE = "executor.json";
/** The connectors adapter this launcher wires Bots to (Node 24 runs its TypeScript in a checkout; the package runs its bundle). */
export const CONNECTORS_CLI = kitFile("connectors-mcp/cli");
export const MODES = ["managed", "external", "fake"];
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

/** This process's glibc ("2.26"), or null (not Linux, musl, or Node can't tell). */
export function hostGlibc() {
  if (process.platform !== "linux") return null;
  const version = process.report?.getReport?.().header?.glibcVersionRuntime;
  return typeof version === "string" && /^\d+\.\d+/.test(version) ? version : null;
}

/** Whether this process runs on musl (Alpine and the like): Linux, no glibc, and musl's loader among its libraries. */
export function hostMusl() {
  if (process.platform !== "linux" || hostGlibc() !== null) return false;
  const objects = process.report?.getReport?.().sharedObjects;
  return Array.isArray(objects) && objects.some((file) => typeof file === "string" && /(?:^|\/)(?:ld-musl-[^/]*\.so|libc\.musl-[^/]*\.so)/.test(file));
}

/**
 * Why a managed Executor can't run on this computer, in the words setup, `status` and the web
 * app's Turn on apps show, or null. Only a glibc it can read and that is older counts, and musl,
 * where its app runtime (a glibc build) was never tried: an external Executor (another machine, a
 * container) and the fake are never refused.
 */
export function executorHostProblem({ glibc = hostGlibc(), musl = glibc === null && hostMusl() } = {}) {
  if (musl) return "Connected apps are untested on musl systems (such as Alpine), so OpenBots doesn't start them here";
  if (glibc === null) return null;
  const [major, minor] = glibc.split(".").map(Number);
  const [needMajor, needMinor] = EXECUTOR_MIN_GLIBC;
  if (major > needMajor || (major === needMajor && minor >= needMinor)) return null;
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
 * A link Executor returned opens Executor itself: same scheme and port as the configured URL,
 * on a loopback host (Executor may spell it localhost), never one of the user's T3 ports.
 */
function isExecutorLink(link, config) {
  const base = new URL(config.url);
  return link.protocol === base.protocol && portOf(link) === portOf(base) && LOOPBACK.has(link.hostname) && !RESERVED_PORTS.has(portOf(link)) && !link.username && !link.password;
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
      executorVersion: typeof value.executorVersion === "string" ? value.executorVersion : EXECUTOR_VERSION,
      ...(value.catalogUrl === undefined || value.catalogUrl === null ? {} : { catalogUrl: validateCatalogUrl(value.catalogUrl) }),
      ...(Array.isArray(value.localOrigins) && value.localOrigins.length > 0 ? { localOrigins: [...new Set(value.localOrigins.map(validateLocalOrigin))].slice(0, 20) } : {}),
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

export function writeExecutorConfig(paths, value, { dev = false } = {}) {
  const config = validateExecutorConfig(value, paths, { dev });
  writeManaged(paths.controlDir, [EXECUTOR_CONFIG_FILE], `${JSON.stringify(config, null, 2)}\n`);
  return config;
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

/** Mints the managed sidecar's API key and vault encryption key once (raw, 0600, in <state>/executor/secrets). */
export function ensureManagedKeys(paths) {
  const dirs = executorDirs(paths);
  ensureRoot(dirs.dir);
  const root = dirs.dir;
  const mint = (name, bytes, encoding) => {
    if (readManaged(root, ["secrets", name], { maxBytes: 4096 }) !== null) return false;
    writeManaged(root, ["secrets", name], crypto.randomBytes(bytes).toString(encoding));
    return true;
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

async function call(config, method, route, { body, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  const key = readKey(config.keyFile);
  let response;
  try {
    response = await fetch(new URL(route, config.url), {
      method,
      headers: { authorization: `Bearer ${key}`, accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "error",
    });
  } catch (error) {
    throw new ExecutorError(503, `Executor is not reachable at ${config.url} (${error?.cause?.code ?? error?.name ?? "error"})`, "unreachable");
  }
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
    throw new ExecutorError(response.status >= 500 ? 502 : response.status === 404 ? 404 : 409, `Executor: ${tag ? `${tag}: ` : ""}${message}`, tag);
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
export const invalidateCatalog = () => {
  catalogCache = null;
  catalogGeneration += 1;
};

/** Executor apps with their provider names and auth methods (managed/external), keyed by app id. */
async function appDetails(config) {
  if (config.mode === "fake") {
    const fixture = readFixture(config);
    return new Map(
      (fixture?.apps ?? []).map((app) => [
        app.id ?? `app_${app.slug}`,
        Object.fromEntries((app.requirements ?? []).map((req) => [req.name, { providerName: app.name ?? app.slug, methods: [{ method: "fake", type: "secrets", label: "Fake account" }] }])),
      ]),
    );
  }
  const apps = await call(config, "GET", "/v1/apps?owner=local");
  return new Map(
    (Array.isArray(apps) ? apps : []).filter(isRecord).map((app) => {
      const accounts = isRecord(app.requirements?.accounts) ? app.requirements.accounts : {};
      return [
        app.id,
        Object.fromEntries(
          Object.entries(accounts).map(([name, req]) => {
            const definition = isRecord(req?.definition) ? req.definition : {};
            const auth = isRecord(definition.auth) ? definition.auth : {};
            return [
              name,
              {
                providerName: typeof definition.name === "string" ? definition.name : name,
                cardinality: req?.cardinality === "many" ? "many" : "one",
                methods: Object.entries(auth).map(([method, declared]) => ({
                  method,
                  type: declared?.type === "oauth2" ? "oauth2" : "secrets",
                  label: typeof declared?.label === "string" ? declared.label : declared?.type === "oauth2" ? `Sign in with ${definition.name ?? name}` : method,
                })),
              },
            ];
          }),
        ),
      ];
    }),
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

/**
 * GET /v1/executor/catalog: every app a Bot could be granted, with its requirements (provider
 * name, auth methods), the linked accounts, and its tools with connectors-mcp names and classes.
 * Without Executor that is a state, not an error (every Bot chat reads it, R3-008): no apps,
 * `configured: false`, as `GET /v1/executor` says. Acting without it (connect, grants) is a 409.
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
  const apps = (Array.isArray(listed.apps) ? listed.apps : []).map((app) => ({
    ...app,
    requirements: (app.requirements ?? []).map((req) => ({ ...req, ...(details.get(app.id)?.[req.name] ?? { providerName: req.name, methods: [] }) })),
    accounts: Object.entries(app.accounts ?? {}).flatMap(([requirement, ids]) =>
      (Array.isArray(ids) ? ids : []).map((id) => ({ requirement, id, label: accounts.get(id)?.label ?? id, method: accounts.get(id)?.method ?? null })),
    ),
  }));
  const value = { version: 1, configured: true, mode: config.mode, apps, ...(listed.error ? { error: listed.error } : {}), at: new Date().toISOString() };
  // A connect or disconnect while this listing ran makes it stale: answer with it, don't cache it.
  if (generation === catalogGeneration) catalogCache = { key, at: Date.now(), value };
  return value;
}

// ---- connect / disconnect -----------------------------------------------------------------

/**
 * POST /v1/executor/connections { app, requirement, scope?, account? }: a one-use connect link
 * for Executor's own page (`/account-connect/<con_…>#token=…`, no dashboard pairing needed),
 * valid 30 minutes. The user finishes there; bot-web polls `connectionState`.
 */
export async function startConnection(paths, config, body) {
  if (config === null) throw new GuardError(409, "Apps aren't set up yet");
  if (!isRecord(body)) throw new GuardError(400, "body must be { app, requirement }");
  const app = seg(body.app, APP_ID, "app id");
  const requirement = seg(body.requirement, NAME, "requirement");
  const scope = body.scope === "app" ? "app" : "user";
  const account = body.account === undefined ? undefined : seg(body.account, APP_ID, "account id") && body.account;
  if (config.mode === "fake") return fakeStartConnection(paths, config, { app: body.app, requirement: body.requirement, account });
  const link = await call(config, "POST", `/account-connect/api/apps/${app}/accounts/${scope}/${requirement}/connections`, { body: account === undefined ? {} : { account } });
  if (!isRecord(link) || typeof link.connection !== "string" || typeof link.url !== "string") throw new GuardError(502, "Executor returned no connect link");
  const url = new URL(link.url);
  // Only Executor's own origin: the page this link opens is Executor's.
  if (!isExecutorLink(url, config)) throw new GuardError(502, "Executor's connect link points somewhere else; refusing");
  return { connection: link.connection, url: url.href, expiresAt: link.expiresAt ?? null, state: "pending" };
}

/** GET /v1/executor/connections/:id: `{ connection, state: pending|completed|expired|cancelled, account? }`. */
export async function connectionState(paths, config, id) {
  if (config === null) throw new GuardError(409, "Apps aren't set up yet");
  const connection = seg(id, CONNECTION_ID, "connection id");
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

export async function cancelConnection(paths, config, id) {
  if (config === null) throw new GuardError(409, "Apps aren't set up yet");
  const connection = seg(id, CONNECTION_ID, "connection id");
  if (config.mode === "fake") return fakeCancel(paths, config, id);
  await call(config, "POST", `/v1/account-connections/${connection}/cancel`, { body: {} });
  return { connection: id, state: "cancelled" };
}

/**
 * POST /v1/executor/disconnect { app, requirement, account, scope? }: unlinks the account from
 * the app; when no other app uses it, deletes it from Executor's vault too. `revocation:
 * "manual"` means the service keeps the grant until the user revokes it there.
 */
export async function disconnect(paths, config, body) {
  if (config === null) throw new GuardError(409, "Apps aren't set up yet");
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

/** Dashboard paths a link may open: Executor's app list, its catalog, one app, accounts. */
const DASHBOARD_PATHS = [/^\/apps$/, /^\/apps\/add$/, /^\/apps\/app_[A-Za-z0-9_-]{1,120}$/, /^\/accounts$/];

/** POST /v1/executor/dashboard-link { path }: a one-use (5 min) pairing link into Executor's dashboard at `path`. */
export async function dashboardLink(config, body) {
  if (config === null) throw new GuardError(409, "Apps aren't set up yet");
  if (config.mode === "fake") throw new GuardError(409, "the fake Executor has no dashboard");
  const target = typeof body?.path === "string" ? body.path : "/apps";
  if (!DASHBOARD_PATHS.some((pattern) => pattern.test(target))) throw new GuardError(400, "path must be /apps, /apps/add, /apps/<app id> or /accounts");
  const pairing = await call(config, "POST", "/auth/pair", { body: {} });
  if (typeof pairing?.url !== "string") throw new GuardError(502, "Executor returned no pairing link");
  const url = new URL(pairing.url);
  if (!isExecutorLink(url, config)) throw new GuardError(502, "Executor's pairing link points somewhere else; refusing");
  url.pathname = target;
  return { url: url.href, expiresAt: pairing.expiresAt ?? null };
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
 * sidecar, findings, problems }`. Never the key.
 */
export async function executorStatus(paths, { dev = false, sidecar = () => null, hostProblem = executorHostProblem() } = {}) {
  ensureRoot(paths.controlDir);
  const { config, problem } = readExecutorConfig(paths, { dev });
  if (config === null) {
    return { configured: false, mode: null, url: null, version: null, reachable: false, error: null, keyFile: null, dataDir: null, protection: null, sidecar: null, findings: [], problems: problem ? [problem] : [], hostProblem, cli: CONNECTORS_CLI };
  }
  const probe = await probeExecutor(config);
  const keyFile = config.mode === "fake" ? null : { path: config.keyFile, ...checkKeyFile(config.keyFile) };
  const side = config.mode === "managed" ? sidecar(config) : null;
  // A legacy managed data dir with keys in the environment, keys.json mismatches, …: shown, never hidden.
  const problems = side?.keys?.problem ? [side.keys.problem] : [];
  return {
    configured: true,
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

function fakeStartConnection(paths, config, { app, requirement, account }) {
  const fixture = readFixture(config);
  const target = fakeApp(fixture, app);
  if (!(target.requirements ?? []).some((req) => req.name === requirement)) throw new GuardError(422, `Executor: RequirementMismatch: ${requirement}`);
  const connection = `con_fake_${crypto.randomBytes(6).toString("hex")}`;
  const now = Date.now();
  writeConnections(config, [
    ...readConnections(config),
    { connection, app, requirement, ...(account ? { account } : {}), createdAt: new Date(now).toISOString(), expiresAt: new Date(now + CONNECTION_TTL_MS).toISOString(), state: "pending" },
  ]);
  // No page to open: the fake "finishes in the browser" on the first poll.
  return { connection, url: null, expiresAt: new Date(now + CONNECTION_TTL_MS).toISOString(), state: "pending", fake: true };
}

function fakeConnectionState(paths, config, id) {
  const list = readConnections(config);
  const record = list.find((entry) => entry.connection === id);
  if (!record) throw new GuardError(404, "Executor: no such connection");
  if (record.state === "pending" && Date.parse(record.expiresAt) < Date.now()) record.state = "expired";
  // A fixture app with `connectFailure` (an error tag, e.g. "OAuthSetupFailed") never completes: like a
  // real sign-in page that failed, the connection stays pending with the failure recorded on it.
  const failing = record.state === "pending" ? (fakeApp(readFixture(config), record.app).connectFailure ?? null) : null;
  if (typeof failing === "string") return { connection: id, state: "pending", app: record.app, requirement: record.requirement, failure: failing };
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

function fakeCancel(paths, config, id) {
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

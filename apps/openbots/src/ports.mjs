// The ports an install runs on. `start` records them in <state>/run/ports.json, and every later
// command (status, pair, token, logs, a plain start) uses them unless a flag or an OPEN_BOTS_*
// variable says otherwise, so `pair` and `status` never fall back to the default ports, which may
// belong to another OpenBots on this machine (fresh-install QA FI-03).
//
// `start` also checks every port is free before it starts anything (busyPorts), and watches for one
// taken while it starts (startupPortFailure): a port another program holds fails fast and says
// which, instead of a server restarting on it for two minutes (fix/cli-polish).
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";

import { aliasedEnv } from "./env.mjs";
import { loopbackListeners, macListeners, processesHolding, processInfo } from "./listener.mjs";

export const DEFAULT_PORTS = Object.freeze({ t3: 4773, web: 5174, control: 4779 });
// `env`: the variable a person sets (OPEN_BOTS_SERVER_PORT's older name, OPEN_BOTS_T3_PORT, works too: env.mjs ENV_ALIASES).
const NAMES = Object.freeze({
  t3: { flag: "port", env: "OPEN_BOTS_SERVER_PORT", label: "server" },
  web: { flag: "web-port", env: "OPEN_BOTS_WEB_PORT", label: "web app" },
  control: { flag: "control-port", env: "OPEN_BOTS_CONTROL_PORT", label: "launcher API" },
});

const portOf = (value) => {
  const port = typeof value === "number" ? value : typeof value === "string" && /^\d{1,5}$/.test(value.trim()) ? Number(value.trim()) : Number.NaN;
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : null;
};

/**
 * The ports browsers (and Node's fetch) refuse to connect to: the Fetch standard's "bad port" list.
 * The web app, the server and the launcher API are all opened from a browser, so a start on one of
 * them would come up and never answer (QA v0.5 bug 12: 6000 hung).
 */
export const BROWSER_BLOCKED_PORTS = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139,
  143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659,
  4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080,
]);

/** A port to suggest instead of `port`: ten above it, or the next one up from there that browsers open. */
const openablePortAbove = (port) => {
  let next = port + 10;
  while (BROWSER_BLOCKED_PORTS.has(next)) next += 1;
  return next;
};

export const portsFile = (layout) => path.join(layout.runDir, "ports.json");

/** `{ t3, web, control }` as the last `start` recorded them, or null (never started, unreadable). */
export function readRecordedPorts(layout) {
  try {
    const stat = fs.lstatSync(portsFile(layout));
    if (!stat.isFile() || stat.size > 4096) return null;
    const value = JSON.parse(fs.readFileSync(portsFile(layout), "utf8"));
    const ports = { t3: portOf(value?.t3), web: portOf(value?.web), control: portOf(value?.control) };
    return ports.t3 && ports.web && ports.control ? ports : null;
  } catch {
    return null;
  }
}

/** Records the ports `start` used (0600, atomic). */
export function writeRecordedPorts(layout, { t3, web, control }) {
  fs.mkdirSync(layout.runDir, { recursive: true, mode: 0o700 });
  const tmp = `${portsFile(layout)}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify({ t3, web, control, recordedAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, portsFile(layout));
}

/**
 * The default ports, or for a test `OPEN_BOTS_TEST_DEFAULT_PORTS=<server>,<web>,<control>`: what a
 * first start on a machine whose usual ports are taken does, without a test holding 4773, 5174 and
 * 4779 (another stack's, docs/dev/environment.md). They are still defaults: a first start moves a
 * taken one, and every command's isolation check refuses 3773 and 3774 whatever this says.
 */
export function defaultPorts(env = {}) {
  const raw = env.OPEN_BOTS_TEST_DEFAULT_PORTS;
  if (raw === undefined || raw === "") return DEFAULT_PORTS;
  const ports = String(raw).split(",").map(portOf);
  if (ports.length !== 3 || ports.includes(null)) throw new Error(`OPEN_BOTS_TEST_DEFAULT_PORTS is not three ports (server,web,control): ${JSON.stringify(String(raw)).slice(0, 40)}`);
  return { t3: ports[0], web: ports[1], control: ports[2] };
}

/**
 * The ports a command uses, each `{ port, source }`: a flag, else its OPEN_BOTS_* variable, else
 * what `start` recorded, else the default (defaultPorts). Throws on a value that is not a port.
 */
export function resolvePorts({ flags = {}, env = {}, recorded = null } = {}) {
  const defaults = defaultPorts(env);
  const out = {};
  for (const [key, { flag, env: variable }] of Object.entries(NAMES)) {
    const fromFlag = flags[flag];
    // Its older name too; both set to different values throw.
    const fromEnv = aliasedEnv(env, variable, { same: (a, b) => a.trim() === b.trim() || (portOf(a) !== null && portOf(a) === portOf(b)) });
    const pick =
      fromFlag !== undefined
        ? { raw: fromFlag, source: `--${flag}` }
        : fromEnv !== null
          ? { raw: fromEnv.value, source: fromEnv.name }
          : recorded?.[key]
            ? { raw: recorded[key], source: "recorded" }
            : { raw: defaults[key], source: "default" };
    const port = portOf(pick.raw);
    if (port === null) throw new Error(`${pick.source} is not a port: ${JSON.stringify(String(pick.raw)).slice(0, 40)}`);
    if (BROWSER_BLOCKED_PORTS.has(port)) throw new Error(`${pick.source} ${port} is a port browsers refuse to open; pick another, such as ${openablePortAbove(port)}`);
    out[key] = { port, source: pick.source };
  }
  return out;
}

/** The explicit ports (a flag or a variable) that differ from the recorded ones: `[{ key, label, port, recorded, source }]`. */
export function portConflicts(resolved, recorded, keys = Object.keys(NAMES)) {
  if (!recorded) return [];
  return keys
    .filter((key) => resolved[key] && resolved[key].source !== "recorded" && resolved[key].source !== "default" && resolved[key].port !== recorded[key])
    .map((key) => ({ key, label: NAMES[key].label, port: resolved[key].port, recorded: recorded[key], source: resolved[key].source }));
}

/** "T3 on 4874 (--port), but this install's is on 4873" lines for an error. */
export function describeConflicts(conflicts) {
  return conflicts.map((entry) => `${entry.label} :${entry.port} (${entry.source}), but this install's is :${entry.recorded}`).join("; ");
}

// ---- Free ports before a start, and one taken while it starts (fix/cli-polish) -----------------

/** The flags and variables that pick the ports, for messages. */
export const PORT_CHOICES = "--port, --web-port and --control-port (or OPEN_BOTS_SERVER_PORT, OPEN_BOTS_WEB_PORT and OPEN_BOTS_CONTROL_PORT)";

/** Codes that say the port itself can't be had (another listener, or a privileged port). */
const PORT_CODES = new Set(["EADDRINUSE", "EACCES"]);

/**
 * Why 127.0.0.1:`port` can't be listened on now ("EADDRINUSE", "EACCES"…), or null when it can.
 * Binds the way the server, the web app and the launcher API do (127.0.0.1), then lets go: a
 * program listening on 0.0.0.0 or [::] holds the port as well. macOS lets 127.0.0.1 bind beside
 * such a program of the same user's, so there the listener table says whether anything listens there
 * (never a probe on every address, which could raise the firewall's prompt). Null means only that this
 * bind worked and no such program was seen: a table that shows this user's programs alone
 * (listener.mjs macSockets), or none, proves nothing about another's, whose port the bind itself is refused.
 */
export function portBindError(port, host = "127.0.0.1", { platform = process.platform, listeners = macListeners } = {}) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once("error", (error) => resolve(error?.code ?? "EUNKNOWN"));
    probe.listen({ port, host, exclusive: true }, () =>
      probe.close(() => resolve(platform === "darwin" && (listeners(port, { v6Loopback: host === "::1" }).listeners ?? []).length > 0 ? "EADDRINUSE" : null)),
    );
  });
}

const RUNTIMES = new Set(["node", "nodejs", "bun", "deno", "python", "ruby", "perl", "java"]);

/** "pid 4242, python3 http.server": a process of this user, as a message names it. */
function describeProcess(pid, { procRoot, platform }) {
  const info = processInfo(pid, { procRoot, platform });
  if (info === null || info.argv.length === 0) return `pid ${pid}`;
  const [exe, ...rest] = info.argv;
  if (rest.some((arg) => /[/\\]apps[/\\]openbots[/\\]src[/\\]supervisor\.mjs$/.test(arg))) return `pid ${pid}, another OpenBots install's launcher`;
  // The server runs from a runtime copy (runtime.mjs installRuntime): never say its binary's name.
  if (/[/\\]runtime[/\\]t3-[^/\\]+[/\\]t3(?:\.bin|\.exe)?$/.test(exe)) return `pid ${pid}, another OpenBots install's server`;
  const name = path.basename(exe);
  const script = RUNTIMES.has(name.replace(/[\d.]+$/, "")) ? rest.find((arg) => !arg.startsWith("-")) : undefined;
  return `pid ${pid}, ${script === undefined ? name : `${name} ${path.basename(script)}`}`;
}

/**
 * Who holds 127.0.0.1:`port`, for a message ("pid 4242, python3"), from Linux's /proc or macOS's
 * table: this user's processes only. "a program of another user" when no listener is this
 * user's; null when it can't tell (no listener table, one that shows this user's programs alone, or
 * nothing listens any more).
 */
export function portHolder(port, { procRoot = "/proc", uid = process.getuid?.() ?? null, platform = process.platform, mac = macListeners } = {}) {
  if (platform === "darwin") {
    const { listeners } = mac(port, { v6Loopback: true });
    if (listeners === null || listeners.length === 0) return null;
    const own = listeners.find((listener) => uid !== null && listener.uid === uid);
    if (own === undefined) return uid !== null && listeners.every((listener) => listener.uid !== null) ? "a program of another user" : null;
    return describeProcess(own.pid, { procRoot, platform });
  }
  const listeners = loopbackListeners(port, { procRoot, v6Loopback: true });
  if (listeners === null || listeners.length === 0) return null;
  if (uid !== null && listeners.every((listener) => listener.uid !== uid)) return "a program of another user";
  const pids = processesHolding(listeners.map((listener) => listener.inode), { procRoot });
  return pids.length === 0 ? null : describeProcess(pids[0], { procRoot, platform });
}

/**
 * The ports other OpenBots installs on this machine recorded (`roots`: their state dirs, `own`
 * left out): a first start never takes one, so a stopped dev stack or app install keeps its ports.
 */
export function otherInstallPorts(roots, own) {
  const ports = new Set();
  for (const root of new Set(roots.map((dir) => path.resolve(dir)))) {
    if (root === path.resolve(own)) continue;
    const recorded = readRecordedPorts({ runDir: path.join(root, "run") });
    if (recorded) for (const port of Object.values(recorded)) ports.add(port);
  }
  return ports;
}

/**
 * A first start's ports (nothing recorded yet): each default one that is taken (`taken(port)`, async)
 * or recorded by another install (`reserved`) moves ten up, skipping ports browsers refuse, until a
 * free one. Ports a flag or a variable set stay as they are, so `start` still says they're busy.
 * The moved ones get the source "free".
 */
export async function firstStartPorts(resolved, { taken, reserved = new Set(), tries = 20 }) {
  const out = { ...resolved };
  const used = new Set(Object.values(resolved).map((entry) => entry.port));
  for (const key of Object.keys(NAMES)) {
    const entry = resolved[key];
    if (entry?.source !== "default" || (!reserved.has(entry.port) && !(await taken(entry.port)))) continue;
    let port = entry.port;
    for (let attempt = 0; attempt < tries; attempt += 1) {
      port = openablePortAbove(port);
      if (used.has(port) || reserved.has(port) || (await taken(port))) continue;
      used.add(port);
      out[key] = { port, source: "free" };
      break;
    }
  }
  return out;
}

/** Keys among `keys` that share a port: `[{ keys: [a, b], labels, port }]` (the server and the web app on one port can't both listen). */
export function sharedPorts(resolved, keys) {
  const out = [];
  for (let i = 0; i < keys.length; i += 1) {
    for (let j = i + 1; j < keys.length; j += 1) {
      if (resolved[keys[i]].port === resolved[keys[j]].port) out.push({ keys: [keys[i], keys[j]], labels: [NAMES[keys[i]].label, NAMES[keys[j]].label], port: resolved[keys[i]].port });
    }
  }
  return out;
}

/**
 * A bind error on [::1] that counts: a program there gets a browser's `localhost` (the launcher
 * takes that origin). A host without IPv6 loopback has nothing to take it.
 */
const v6LoopbackError = (code) => (code === null || ["EADDRNOTAVAIL", "EAFNOSUPPORT", "EINVAL"].includes(code) ? null : code);

/**
 * The ports among `keys` that can't be listened on now, on 127.0.0.1 or [::1]: `[{ key, label, port, code, holder }]`.
 * With `settleMs` a busy port is tried again until then (right after a stop, a socket may still be
 * closing). `bindError` and `holder` are for tests.
 */
export async function busyPorts(resolved, keys, { settleMs = 0, bindError = portBindError, holder = portHolder } = {}) {
  const deadline = Date.now() + settleMs;
  for (;;) {
    const busy = [];
    for (const key of keys) {
      const code = (await bindError(resolved[key].port, "127.0.0.1")) ?? v6LoopbackError(await bindError(resolved[key].port, "::1"));
      if (code !== null) busy.push({ key, label: NAMES[key].label, port: resolved[key].port, code });
    }
    if (busy.length === 0 || Date.now() >= deadline) return busy.map((entry) => ({ ...entry, holder: holder(entry.port) }));
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

const and = (items) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/**
 * The error for ports `start` can't have: "Port 4773 (the server; pid 4242, python3) is in use by
 * another program. Pick free ports with --port, …". `during`: taken while it started, after which
 * everything it started was stopped.
 */
export function busyPortsMessage(busy, { during = false, stopped = "everything this start began is stopped" } = {}) {
  const what = (entry) => `${entry.port} (the ${entry.label}${entry.holder ? `; ${entry.holder}` : ""})`;
  const inUse = busy.filter((entry) => entry.code === "EADDRINUSE");
  const parts = [];
  if (inUse.length === 1) parts.push(`Port ${what(inUse[0])} ${during ? "was taken by another program while OpenBots started" : "is in use by another program"}.`);
  if (inUse.length > 1) parts.push(`Ports ${and(inUse.map(what))} ${during ? "were taken by other programs while OpenBots started" : "are in use by other programs"}.`);
  for (const entry of busy.filter((each) => each.code !== "EADDRINUSE")) parts.push(`Port ${what(entry)} can't be opened here (${entry.code}).`);
  // Looked for and not found: never as if nobody held it.
  if (inUse.some((entry) => entry.holder === null)) parts.push("OpenBots couldn't see which program: it may be another account's, or closed by now.");
  if (during) parts.push(`${stopped[0].toUpperCase()}${stopped.slice(1)}.`);
  parts.push(`Pick free ports with ${PORT_CHOICES}.`);
  return parts.join(" ");
}

/** The error for two of the ports set to one: "The server and the web app are both on port 5000: each needs its own. Pick …". */
export function sharedPortsMessage(shared) {
  const lines = shared.map((entry) => `The ${entry.labels[0]} and the ${entry.labels[1]} are both on port ${entry.port}`);
  return `${lines.join("; ")}: each needs its own. Pick free ports with ${PORT_CHOICES}.`;
}

/**
 * What went wrong while `start` waited, from the server's log since this start (`serverLog`: a
 * listen error names its address) and the supervisor's state.json (`state.listeners`: how binding
 * the web app's and the launcher API's ports went), for `keys`: `{ ports: [{ key, label, port,
 * code }], other: [{ key, label, message }] }` (a listener that failed for another reason).
 */
export function startupProblem({ serverLog = "", state = null, ports, keys }) {
  const problem = { ports: [], other: [] };
  if (keys.includes("t3")) {
    for (const match of serverLog.matchAll(/\b(EADDRINUSE|EACCES)\b[^\n]*?:(\d{1,5})\b/g)) {
      if (Number(match[2]) !== ports.t3.port) continue;
      problem.ports.push({ key: "t3", label: NAMES.t3.label, port: ports.t3.port, code: match[1] });
      break;
    }
  }
  for (const key of ["web", "control"]) {
    const result = state?.listeners?.[key];
    if (!keys.includes(key) || !result || result.ok !== false) continue;
    if (PORT_CODES.has(result.code)) problem.ports.push({ key, label: NAMES[key].label, port: ports[key].port, code: result.code });
    else problem.other.push({ key, label: NAMES[key].label, message: String(result.message ?? result.code ?? "unknown error") });
  }
  return problem;
}

/** Whether the supervisor has tried every listener among `keys` (the web app's, the launcher API's) yet. */
export function listenersSettled(state, keys) {
  return keys.filter((key) => key === "web" || key === "control").every((key) => state?.listeners?.[key] !== undefined);
}

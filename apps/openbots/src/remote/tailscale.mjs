// What remote access reads from Tailscale (docs/hld/phone-loop.md §7.3): `tailscale status --json`
// (logged in, the node's MagicDNS name, the owner's login, other people's devices) and `tailscale
// serve status --json` (each mapped port, Funnel). The supervisor only reads; the CLI (`openbots
// url`, `remote enable`) runs the one `tailscale serve --bg --https=<port>` line itself, as T3's own
// Tailscale option does, on a port nothing else maps (it never changes a mapping it didn't make).
// Both the CLI's enable and the supervisor's 10-minute re-verification use `verifyRemote`, so the
// same drift turns remote access off.
//
// ServeConfig (tailscale ipn/serve.go): { TCP: { "<port>": { HTTPS, HTTP, TCPForward } },
// Web: { "<host>:<port>": { Handlers: { "<path>": { Proxy, Path, Text } } } },
// AllowFunnel: { "<host>:<port>": true }, Foreground: { "<session>": ServeConfig } }.
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { NEVER_MAPPED_PORTS, normalizeTailnetHost } from "./config.mjs";

/** The Mac app's own CLI (Tailscale's docs): the app installs no `tailscale` on PATH unless asked to. */
export const MAC_APP_TAILSCALE = "/Applications/Tailscale.app/Contents/MacOS/Tailscale";

/**
 * The tailscale CLI: OPEN_BOTS_TAILSCALE (a path), else `tailscale` on PATH, else on macOS the
 * Tailscale app's own binary when the app is installed, else `tailscale` (which then reads as not installed).
 */
export function tailscaleBin(env = process.env, { platform = process.platform, exists = fs.existsSync } = {}) {
  if (typeof env.OPEN_BOTS_TAILSCALE === "string" && env.OPEN_BOTS_TAILSCALE.trim() !== "") return env.OPEN_BOTS_TAILSCALE.trim();
  const onPath = String(env.PATH ?? "").split(path.delimiter).some((dir) => dir !== "" && exists(path.join(dir, "tailscale")));
  return !onPath && platform === "darwin" && exists(MAC_APP_TAILSCALE) ? MAC_APP_TAILSCALE : "tailscale";
}

/** Runs the tailscale CLI: `{ ok, code, stdout, stderr, missing }` (missing: not installed). */
export function runTailscale(args, { bin = tailscaleBin(), env = process.env, timeoutMs = 10_000 } = {}) {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let child;
    try {
      child = spawn(bin, args, { env, stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      resolve({ ok: false, code: null, stdout, stderr: String(error?.message ?? error), missing: true });
      return;
    }
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (chunk) => {
      if (stdout.length < 4 * 1024 * 1024) stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      if (stderr.length < 64 * 1024) stderr += chunk;
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ ok: false, code: null, stdout, stderr: String(error?.message ?? error), missing: error?.code === "ENOENT" });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, code, stdout, stderr, missing: false });
    });
  });
}

const parseJson = (text) => {
  try {
    const at = String(text).search(/[[{]/);
    return at === -1 ? null : JSON.parse(String(text).slice(at));
  } catch {
    return null;
  }
};

/**
 * This node on its tailnet, from `tailscale status --json`: `{ ok, host, owner, problem, code,
 * others, tagged }`. `owner`: the self-node's user login (Fable change 4: remote access needs one; a
 * tagged node has none). `others`: devices owned by someone else, or tagged, that the tailnet may
 * let in. `code` names the problem for the web app (`tailscaleReadiness`): `no_json`, `logged_out`,
 * `not_running`, `no_magicdns`, `no_https`, `tagged`, `no_owner`.
 */
export function readTailnet(statusText) {
  const status = typeof statusText === "string" ? parseJson(statusText) : statusText;
  if (status === null || typeof status !== "object") return { ok: false, code: "no_json", problem: "`tailscale status --json` gave no JSON" };
  if (status.BackendState !== "Running") {
    return status.BackendState === "NeedsLogin" ? { ok: false, code: "logged_out", problem: "Tailscale is logged out. Log in, then try again." } : { ok: false, code: "not_running", problem: `Tailscale isn't running (${String(status.BackendState ?? "unknown")}).` };
  }
  const self = status.Self ?? {};
  const host = normalizeTailnetHost(self.DNSName);
  if (host === null) return { ok: false, code: "no_magicdns", problem: "This computer has no MagicDNS name on a ts.net tailnet. Turn on MagicDNS in the Tailscale admin console." };
  if (status.CurrentTailnet && status.CurrentTailnet.MagicDNSEnabled === false) return { ok: false, code: "no_magicdns", problem: "MagicDNS is off for this tailnet. Turn it on in the Tailscale admin console." };
  if (Array.isArray(status.CertDomains) && !status.CertDomains.map((name) => normalizeTailnetHost(name)).includes(host)) {
    return { ok: false, code: "no_https", problem: "HTTPS certificates are off for this tailnet. Turn on HTTPS in the Tailscale admin console." };
  }
  const tagged = Array.isArray(self.Tags) && self.Tags.length > 0;
  if (tagged) return { ok: false, code: "tagged", host, tagged: true, problem: "This computer is a tagged device, so there's no owner to check requests against. Remote access needs a computer logged in to Tailscale as you." };
  const user = status.User?.[String(self.UserID)];
  const owner = typeof user?.LoginName === "string" && user.LoginName.trim() !== "" ? user.LoginName.trim() : null;
  if (owner === null) return { ok: false, code: "no_owner", host, problem: "Tailscale doesn't name the user this computer is logged in as, so requests can't be checked against you." };
  const peers = Object.values(status.Peer ?? {});
  const others = peers.filter((peer) => (Array.isArray(peer?.Tags) && peer.Tags.length > 0) || String(peer?.UserID) !== String(self.UserID)).length;
  return { ok: true, host, owner, others, tagged: false, problem: null, code: null };
}

/**
 * What stands between this computer and remote access, read-only (Settings › Computer asks before
 * it offers the switch): `{ ready, code, problem, host, owner, others }`. `code`: readTailnet's, or
 * `not_installed` (no tailscale command), `not_running` (the CLI can't reach Tailscale),
 * `logged_out`, `serve_denied` (this user may not run Tailscale Serve: an operator, once, on Linux)
 * or `serve_unreadable`. Changes nothing in Tailscale.
 */
export async function tailscaleReadiness({ run = runTailscale } = {}) {
  const fail = (code, problem, extra = {}) => ({ ready: false, code, problem, host: null, owner: null, others: 0, ...extra });
  const status = await run(["status", "--json"]);
  if (!status.ok && status.missing) return fail("not_installed", "Tailscale isn't installed on this computer.");
  // `status --json` answers a logged-out Tailscale with JSON and a failing exit code on some versions.
  const tailnet = readTailnet(status.stdout);
  if (!status.ok && tailnet.code === "no_json") {
    return stderrLabel(status.stderr) === "not-logged-in" ? fail("logged_out", "Tailscale is logged out. Log in, then try again.") : fail("not_running", "Tailscale isn't running on this computer.");
  }
  if (!tailnet.ok) return fail(tailnet.code, tailnet.problem, { host: tailnet.host ?? null });
  const serve = await run(["serve", "status", "--json"]);
  if (!serve.ok) {
    const denied = stderrLabel(serve.stderr) === "permission-denied";
    return fail(denied ? "serve_denied" : "serve_unreadable", denied ? "Tailscale doesn't let OpenBots set up its address yet: this user isn't a Tailscale operator." : "Tailscale didn't say what it serves, so remote access can't watch for Funnel.", { host: tailnet.host, owner: tailnet.owner });
  }
  return { ready: true, code: null, problem: null, host: tailnet.host, owner: tailnet.owner, others: tailnet.others };
}

/**
 * A Serve proxy target's port, whatever its host: `{ port, scheme, path, loopback }`, or null.
 * The watchdog matches the never-mapped and our own ports by port alone (security review of phase
 * C: `0.0.0.0`, `[::ffff:127.0.0.1]`, `127.0.0.2` and `localhost.` all reach this machine);
 * `loopback`: exactly 127.0.0.1 or localhost, the only hosts our own mappings use.
 */
export function proxyPort(proxy) {
  const text = String(proxy ?? "").trim();
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== "http:" && url.protocol !== "https:" && url.protocol !== "https+insecure:") return null;
    const port = Number(url.port || (url.protocol === "http:" ? 80 : 443));
    return Number.isInteger(port) ? { port, scheme: url.protocol.replace(/:$/, ""), path: url.pathname, loopback: url.hostname === "127.0.0.1" || url.hostname === "localhost" } : null;
  } catch {
    return null;
  }
}

/**
 * T3's habit (packages/tailscale/src/tailscale.ts `stderrDiagnosticOf`): a failed CLI call is named
 * by a label, never by its stderr, which can hold auth keys (`tskey-…`) and node names.
 */
const STDERR_LABELS = [
  [/handler does not exist/i, "no-existing-handler"],
  [/not logged in|logged out|needs? login/i, "not-logged-in"],
  [/permission denied|access denied|must be root|operation not permitted/i, "permission-denied"],
];
export const stderrLabel = (stderr) => (String(stderr ?? "").trim() === "" ? "unknown" : (STDERR_LABELS.find(([pattern]) => pattern.test(String(stderr)))?.[1] ?? "unknown"));

/** Every config in a serve status: the main one and each foreground session's. */
const configsOf = (serve) => [serve, ...Object.values(serve?.Foreground ?? {})].filter((config) => config && typeof config === "object");

/**
 * Checks a serve status against the mappings remote access needs. `ports`: `{ <key>: port }`, the
 * Serve ports to check (`serveExpectations`: `{ router }` for one origin, `{ web, server, launcher }`
 * for three); `targets`: every loopback port of ours (`targets[key]` is where `ports[key]` must go);
 * `forbidden`: loopback ports no mapping may reach (the server itself, Executor). Returns `{ ok,
 * mapped, free, conflicts, problems, funnel, others }`: `mapped[key]` true when the port maps exactly
 * to its target; `free[key]` when nothing is on it; `conflicts`: a port someone else's mapping holds;
 * `problems`: drift that turns remote off; `others`: `{ port, target, userServer }` for every web
 * mapping that isn't ours (`userServer`: to the user's own T3, 3773/3774, research 20 §7.5: someone
 * else's mapping, a conflict on that port, never a problem).
 */
export function checkServe(serveText, { host, ports, targets, forbidden = [] }) {
  const serve = typeof serveText === "string" ? parseJson(serveText) ?? (String(serveText).trim() === "" ? {} : null) : serveText;
  if (serve === null || typeof serve !== "object") return { ok: false, mapped: {}, free: {}, conflicts: [], funnel: [], problems: ["`tailscale serve status --json` gave no JSON"] };
  const problems = [];
  const conflicts = [];
  const funnel = [];
  const mapped = {};
  const free = {};
  const configs = configsOf(serve);
  // Raw TCP forwards may reach none of these; web mappings none but the user's own T3 (below).
  const never = new Set([...forbidden, ...NEVER_MAPPED_PORTS]);
  const userServer = new Set(NEVER_MAPPED_PORTS);
  const ourTargets = new Set(Object.values(targets));
  const expectedTarget = new Map(Object.entries(ports).map(([key, port]) => [port, targets[key]]));
  const others = [];
  for (const config of configs) {
    for (const [hostPort, on] of Object.entries(config.AllowFunnel ?? {})) {
      if (on === true) funnel.push(hostPort);
    }
  }
  // Funnel anywhere on a port we use, whatever it maps to.
  const ourPorts = new Set(Object.values(ports));
  for (const hostPort of new Set(funnel)) {
    const port = Number(hostPort.split(":").at(-1));
    if (ourPorts.has(port)) problems.push(`Funnel is on for port ${port}. Remote access stays off while it is: Funnel puts it on the public internet.`);
  }
  for (const config of configs) {
    for (const [hostPort, web] of Object.entries(config.Web ?? {})) {
      for (const [prefix, handler] of Object.entries(web?.Handlers ?? {})) {
        const target = proxyPort(handler?.Proxy);
        const servePort = Number(hostPort.split(":").at(-1));
        if (!(target !== null && target.loopback && prefix === "/" && expectedTarget.get(servePort) === target.port)) others.push({ port: servePort, target: target?.port ?? null, userServer: target !== null && userServer.has(target.port) });
        // The user's own T3 behind its own Tailscale HTTPS: someone else's mapping, not ours to judge.
        if (target !== null && userServer.has(target.port)) continue;
        if (target !== null && never.has(target.port)) problems.push(`${hostPort}${prefix} is served straight to 127.0.0.1:${target.port}, around the gate. Remove that mapping (tailscale serve --https=${hostPort.split(":").at(-1)} off).`);
        if (target !== null && ourTargets.has(target.port) && funnel.includes(hostPort) && !ourPorts.has(Number(hostPort.split(":").at(-1)))) problems.push(`Funnel is on for port ${hostPort.split(":").at(-1)}, which reaches this launcher. Remote access stays off while it is.`);
      }
    }
    for (const [port, tcp] of Object.entries(config.TCP ?? {})) {
      const forward = proxyPort(tcp?.TCPForward);
      if (forward !== null && (never.has(forward.port) || ourTargets.has(forward.port))) problems.push(`port ${port} forwards raw TCP to 127.0.0.1:${forward.port}, around the gate. Remove it (tailscale serve --tcp=${port} off).`);
    }
  }
  for (const [key, port] of Object.entries(ports)) {
    const hostPort = `${host}:${port}`;
    const tcp = configs.map((config) => config.TCP?.[String(port)]).find(Boolean);
    const web = configs.map((config) => config.Web?.[hostPort]).find(Boolean);
    if (!tcp && !web) {
      free[key] = true;
      mapped[key] = false;
      continue;
    }
    free[key] = false;
    const handlers = Object.entries(web?.Handlers ?? {});
    const exact =
      tcp?.HTTPS === true &&
      tcp?.HTTP !== true &&
      !tcp?.TCPForward &&
      handlers.length === 1 &&
      handlers[0][0] === "/" &&
      (() => {
        const target = proxyPort(handlers[0][1]?.Proxy);
        return target !== null && target.loopback && target.scheme === "http" && target.port === targets[key] && (target.path === "/" || target.path === "");
      })();
    mapped[key] = exact;
    if (!exact) {
      if (tcp?.HTTP === true) problems.push(`port ${port} serves plain HTTP. Remote access uses HTTPS only.`);
      conflicts.push({ key, port });
    }
  }
  return { ok: problems.length === 0, mapped, free, conflicts, funnel, problems, others };
}

/**
 * The Serve mappings a record (or `{ layout, ports, targets }`) needs: `[{ key, port, target }]`.
 * One origin: the one port to the router. Three origins (no layout): web, server (the gate), launcher.
 */
export function serveMappings({ layout, ports, targets }) {
  if (layout === "one-origin") return [{ key: "router", port: ports.web, target: targets.router }];
  return ["web", "server", "launcher"].map((key) => ({ key, port: ports[key], target: targets[key] }));
}

/** `checkServe`'s `{ host, ports, targets }` for a record: the ports it maps, and every target of ours. */
export function serveExpectations(record) {
  const ports = Object.fromEntries(serveMappings(record).map(({ key, port }) => [key, port]));
  return { host: record.host, ports, targets: { ...record.targets } };
}

/** The `tailscale serve` lines that make a record's mappings (`openbots url` runs them; `--no-apply` prints them). */
export function serveCommands(record, bin = "tailscale") {
  return serveMappings(record).map(({ port, target }) => [bin, "serve", "--bg", `--https=${port}`, `http://127.0.0.1:${target}`]);
}

/** The lines that remove them (`openbots remote off` prints these; it never edits Tailscale itself). */
export function serveOffCommands(record, bin = "tailscale") {
  return serveMappings(record).map(({ port }) => [bin, "serve", `--https=${port}`, "off"]);
}

/** An access rule that lets only `owner` reach this computer's ports (printed when others share the tailnet). */
export function ownerAclRule({ owner, ports }) {
  return JSON.stringify({ action: "accept", src: [owner], dst: [`${owner}:${[...new Set([ports.web, ports.server, ports.launcher])].join(",")}`] });
}

/** Who holds a Serve port, for a person: "another app on this computer (127.0.0.1:3773 …)". Never a product name. */
export function mappingHolder(checked, port) {
  const other = checked.others?.find((entry) => entry.port === port);
  if (other === undefined) return "something else";
  if (other.target === null) return "something that isn't a web app on this computer";
  return `another app on this computer (127.0.0.1:${other.target}${other.userServer ? ", most likely another server's own Tailscale HTTPS" : ""})`;
}

/**
 * Re-verification (supervisor, every 10 minutes; CLI `remote check`): the record still matches
 * Tailscale. `{ ok, reason, transient }`: `transient` (Tailscale not running, logged out, the CLI
 * failed) doesn't turn remote off by itself, but the record isn't re-verified, so it reads as off
 * once stale (config.mjs STALE_AFTER_MS); anything else is drift, and remote access turns off.
 */
export async function verifyRemote(record, { run = runTailscale, forbidden = [] } = {}) {
  const status = await run(["status", "--json"]);
  if (!status.ok) return { ok: false, transient: true, reason: status.missing ? "The tailscale command isn't installed or isn't on PATH." : `\`tailscale status\` failed: ${firstLine(status.stderr || status.stdout)}` };
  const tailnet = readTailnet(status.stdout);
  if (!tailnet.ok) return { ok: false, transient: tailnet.tagged !== true && tailnet.host === undefined, reason: tailnet.problem };
  if (tailnet.host !== record.host) return { ok: false, transient: false, reason: `This computer's tailnet name is now ${tailnet.host}, not ${record.host}.` };
  if (tailnet.owner !== record.owner.login) return { ok: false, transient: false, reason: `Tailscale is now logged in as ${tailnet.owner}, not ${record.owner.login}.` };
  const serve = await run(["serve", "status", "--json"]);
  if (!serve.ok) return { ok: false, transient: true, reason: `\`tailscale serve status\` failed (remote access can't be verified without it): ${firstLine(serve.stderr || serve.stdout)}` };
  const expected = serveExpectations(record);
  const checked = checkServe(serve.stdout, { ...expected, forbidden });
  if (!checked.ok) return { ok: false, transient: false, reason: checked.problems[0] };
  const unmapped = Object.entries(checked.mapped).filter(([, ok]) => !ok).map(([key]) => key);
  if (unmapped.length > 0 && record.layout === "one-origin") {
    // Our one port, now someone else's (the user's own server's Tailscale HTTPS took it, say): our
    // URL reaches something else, so remote access goes off and the reason says which port to change.
    const port = expected.ports.router;
    if (checked.free.router) return { ok: false, transient: false, reason: `Tailscale Serve no longer maps port ${port} to this launcher.` };
    return { ok: false, transient: false, reason: `Tailscale Serve now sends port ${port} to ${mappingHolder(checked, port)}, not to this launcher. Run \`openbots url\` to use another port.` };
  }
  if (unmapped.length > 0) return { ok: false, transient: false, reason: `Tailscale Serve no longer maps ${unmapped.map((key) => `${key} (port ${record.ports[key]})`).join(", ")} to this launcher.` };
  return { ok: true, transient: false, reason: null, others: tailnet.others };
}

const firstLine = (text) => String(text ?? "").trim().split("\n")[0]?.slice(0, 200) || "no output";

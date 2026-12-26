// `openbots url`, `openbots remote enable|status|check|off`, `openbots pair --phone` and `openbots
// devices` (docs/hld/phone-loop.md §7.3, §7.7, §7.8; docs/build/v04-plan.md M4). Only this CLI turns
// remote access on: it reads Tailscale (the owner's login is mandatory, Funnel refused, `serve
// status` required), makes the one Serve mapping to the router (one origin: `tailscale serve --bg
// --https=443 http://127.0.0.1:4778`, run for you as T3's own Tailscale option runs its line, on a
// port nothing else maps; `--no-apply` only prints it), writes remote.json as `pending`, waits for
// the supervisor's gate and router, then proves each remote URL is this install's through the
// tailnet name with no secret sent: the web app's /openbots.json, the server's environment id
// through the gate, and the launcher's token challenge (bound to its port; its answer says which
// Host the launcher saw, which settles `hostHeader`). Only then is remote.json `on`. A failed
// self-test leaves it off. `openbots url` then prints the URL, a terminal QR code of a one-use
// pairing link (T3's renderer, remote/qr.mjs) and the code; `phoneUrl` is the same for `openbots
// setup`. `--ports web=…,server=…,launcher=…` still makes phase C's three origins.
//
// Dev launchers only (QA's offline fake Serve): OPEN_BOTS_DEV_TAILNET_ADDRESS (where the tailnet
// name resolves) and OPEN_BOTS_DEV_TAILNET_CA (a PEM file the self-test trusts).
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as https from "node:https";

import { CHALLENGE_PATH, proofMatches } from "./control/challenge.mjs";
import { controlPaths } from "./control/config.mjs";
import { createDevices } from "./control/devices.mjs";
import { createControlCall } from "./controlCall.mjs";
import { endSignIns } from "./endSignIns.mjs";
import { recordedExecutorPort } from "./control/executor.mjs";
import { DEFAULT_REMOTE_PORTS, NEVER_MAPPED_PORTS, ONE_ORIGIN_PORTS, readRemote, remoteState, remoteUrls, turnRemoteOff, updateRemote } from "./remote/config.mjs";
import { deviceCredentialsIn } from "./remote/deviceSessions.mjs";
import { authorityOf, GATE_DEFAULT_PORT } from "./remote/gate.mjs";
import { terminalQr } from "./remote/qr.mjs";
import { ROUTER_DEFAULT_PORT } from "./remote/router.mjs";
import { checkServe, mappingHolder, ownerAclRule, readTailnet, runTailscale, serveCommands, serveExpectations, serveMappings, serveOffCommands, stderrLabel, tailscaleBin, verifyRemote } from "./remote/tailscale.mjs";
import { StatusError, wordOf } from "./statusWords.mjs";

const PORT_KEYS = ["web", "server", "launcher"];

/** `--https-port N`: the one origin's Serve port, or null (443, then 8443, then 10443: the first one free). */
export function parseHttpsPort(text) {
  if (text === undefined) return null;
  const port = /^\d{1,5}$/.test(String(text)) ? Number(text) : Number.NaN;
  if (!(port > 0 && port < 65536)) throw new Error(`--https-port takes a port number, not ${JSON.stringify(String(text))}`);
  return port;
}

/** What a failed `tailscale serve` call means for a person, by T3's stderr label (never the stderr itself). */
export function serveFailure(stderr, cli) {
  const label = stderrLabel(stderr);
  if (label === "permission-denied") return `Tailscale needs you as its operator once: run \`sudo tailscale set --operator=$USER\`, then \`${cli} url\` again.`;
  if (label === "not-logged-in") return "Tailscale is logged out on this computer. Log in, then try again.";
  return `\`tailscale serve\` failed (${label}). \`tailscale serve status\` shows what Tailscale has; then try again.`;
}

/** "14:32", the local time a code expires, for the terminal. */
const clock = (iso) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** `web=443,server=8443,launcher=9443` (any subset) over the defaults. Throws on anything else. */
export function parseRemotePorts(text) {
  const ports = { ...DEFAULT_REMOTE_PORTS };
  if (text === undefined) return ports;
  for (const part of String(text).split(",").map((entry) => entry.trim()).filter(Boolean)) {
    const match = /^(web|server|launcher)=(\d{1,5})$/.exec(part);
    const port = match ? Number(match[2]) : Number.NaN;
    if (!match || !(port > 0 && port < 65536)) throw new Error(`--ports takes web=N,server=N,launcher=N, not ${JSON.stringify(part)}`);
    ports[match[1]] = port;
  }
  if (new Set(Object.values(ports)).size !== 3) throw new Error("--ports: the three ports must differ");
  return ports;
}

/** One HTTPS GET to the tailnet name (`lookup`, `ca`: the dev fake Serve only). `{ status, json, text }`. */
export function tailnetGet(url, { lookup, ca, timeoutMs = 10_000 } = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const request = https.request(
      {
        host: target.hostname,
        port: target.port || 443,
        path: `${target.pathname}${target.search}`,
        method: "GET",
        servername: target.hostname,
        headers: { accept: "application/json" },
        ...(lookup ? { lookup } : {}),
        ...(ca ? { ca } : {}),
        timeout: timeoutMs,
        agent: false,
      },
      (response) => {
        let text = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => {
          if (text.length < 256 * 1024) text += chunk;
        });
        response.on("end", () => {
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            json = null;
          }
          resolve({ status: response.statusCode, json, text, headers: response.headers });
        });
      },
    );
    request.on("timeout", () => request.destroy(new Error(`no answer from ${target.origin} within ${timeoutMs / 1000} s`)));
    request.on("error", reject);
    request.end();
  });
}

/**
 * `tailnetGet`, retried while Serve isn't answering yet (a mapping just added; Tailscale's first
 * certificate for the name can take half a minute): connection and TLS errors only, up to `waitMs`.
 */
export async function patientGet(url, options = {}, { waitMs = 60_000, onWait = () => {}, get = tailnetGet } = {}) {
  const deadline = Date.now() + waitMs;
  let told = false;
  for (;;) {
    try {
      return await get(url, options);
    } catch (error) {
      const transient = /ECONNREFUSED|ECONNRESET|EPROTO|socket hang up|certificate|TLS|SSL|timeout|no answer/i.test(String(error?.code ?? "") + String(error?.message ?? ""));
      if (!transient || Date.now() >= deadline) throw error;
      if (!told) {
        onWait();
        told = true;
      }
      await sleep(1000);
    }
  }
}

/** The dev-only self-test overrides (QA's fake Serve), or {} for a prod launcher. */
export function devTailnetOptions({ dev, env = process.env }) {
  if (dev !== true) return {};
  const options = {};
  const address = String(env.OPEN_BOTS_DEV_TAILNET_ADDRESS ?? "").trim();
  if (address !== "") options.lookup = (_host, opts, callback) => (opts?.all ? callback(null, [{ address, family: address.includes(":") ? 6 : 4 }]) : callback(null, address, address.includes(":") ? 6 : 4));
  const ca = String(env.OPEN_BOTS_DEV_TAILNET_CA ?? "").trim();
  if (ca !== "") options.ca = fs.readFileSync(ca, "utf8");
  return options;
}

/**
 * The self-test (§7.3 step 4), through the tailnet name, with no secret sent. `local`: what this
 * install's loopback services say ({ environmentId, buildId }). Returns `{ ok, hostHeader, steps }`.
 */
export async function selfTest(record, { token, controlPort, local, get = tailnetGet, options = {} }) {
  const urls = remoteUrls(record);
  const steps = [];
  const fail = (step, why) => {
    steps.push({ step, ok: false, why });
    return { ok: false, hostHeader: null, steps };
  };
  // 1. The launcher: its token challenge, bound to its own port; and which Host it saw.
  const nonce = crypto.randomBytes(32).toString("base64url");
  let challenge;
  try {
    challenge = await get(`${urls.launcher}${CHALLENGE_PATH}?nonce=${nonce}`, options);
  } catch (error) {
    return fail("launcher", `${urls.launcher} didn't answer: ${error.message}`);
  }
  // One origin: the router answers only the tailnet name as the Host (421 otherwise).
  if (challenge.status === 421 && record.layout === "one-origin") return fail("launcher", `${urls.launcher} refused the Host Tailscale Serve sent: one origin needs Serve to pass the tailnet name through (HTTP 421)`);
  if (challenge.status !== 200 || !proofMatches(token, { port: controlPort, nonce }, challenge.json?.proof)) return fail("launcher", `${urls.launcher} didn't prove it holds this install's token (HTTP ${challenge.status}): Serve maps that port somewhere else`);
  const seen = String(challenge.json?.host ?? "").toLowerCase();
  const hostHeader = seen === authorityOf(record.host, record.ports.launcher) ? "preserved" : seen === `127.0.0.1:${controlPort}` || seen === `localhost:${controlPort}` ? "rewritten" : null;
  if (hostHeader === null) return fail("launcher", `the launcher saw the Host ${JSON.stringify(seen.slice(0, 80))}, neither the tailnet name nor its own loopback address`);
  steps.push({ step: "launcher", ok: true, why: `proved this install's token; Serve ${hostHeader === "preserved" ? "passes the tailnet name through" : "rewrites the Host to the loopback target"}` });
  // 2. The server, through the gate: this install's environment.
  let environment;
  try {
    environment = await get(`${urls.server}/.well-known/t3/environment`, options);
  } catch (error) {
    return fail("server", `${urls.server} didn't answer: ${error.message}`);
  }
  if (environment.status !== 200 || environment.json?.environmentId !== local.environmentId) return fail("server", `${urls.server} isn't this install's server through the gate (HTTP ${environment.status})`);
  steps.push({ step: "server", ok: true, why: "this install's server, through the gate" });
  // 3. The web app: this install's build, naming the remote server.
  let config;
  try {
    config = await get(`${urls.web}/openbots.json`, options);
  } catch (error) {
    return fail("web", `${urls.web} didn't answer: ${error.message}`);
  }
  if (config.status !== 200 || config.json?.remote?.server !== urls.server) return fail("web", `${urls.web}/openbots.json doesn't name ${urls.server} (HTTP ${config.status}): another web app, or Serve maps that port elsewhere`);
  if (local.buildId !== null && config.json?.buildId !== local.buildId) return fail("web", `${urls.web} serves another build than this install's web app`);
  steps.push({ step: "web", ok: true, why: "this install's web app" });
  return { ok: true, hostHeader, steps };
}

async function fetchJson(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(3000), redirect: "error" });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The commands. `ctx`: { layout, ports: { t3, web, control }, values, say, die, running: () =>
 * boolean (this install's supervisor is up), ownEnvironmentId: () => string | null, serverCli:
 * (args) => stdout (the server's own CLI; throws; `devices --revoke` only) }. The
 * supervisor runs `turnOn` for the web app's switch (POST /v1/remote/on) in process, so it also
 * passes `token()` (its own), `listeners()` (its gate's and router's status, as GET /v1/remote
 * has them), `bin` (its tailscale command) and two hooks: `progress(phase)` ("tailscale", "serve",
 * "check") and `warn(text)`. The steps and checks are the CLI's, unchanged.
 */
export function createRemoteCli(ctx) {
  const { layout, ports, values, say, die } = ctx;
  // What goes to stdout as it is (the QR code, --plain): `ctx.write` for a caller that captures it (openbots setup, tests).
  const write = ctx.write ?? ((text) => process.stdout.write(text));
  const progress = ctx.progress ?? (() => {});
  const warn = ctx.warn ?? (() => {});
  const paths = controlPaths(layout);
  const controlDir = paths.controlDir;
  const bin = ctx.bin ?? tailscaleBin();
  const run = (args, timeoutMs) => runTailscale(args, { bin, ...(timeoutMs === undefined ? {} : { timeoutMs }) });
  const forbidden = [ports.t3, 4312, 4399, ...[recordedExecutorPort(paths, { dev: layout.dev === true })].filter((port) => port !== null), ...NEVER_MAPPED_PORTS];
  const cli = layout.dev ? "npm run openbots --" : "openbots";

  // The master token and this install's launcher API, after its proof (controlCall.mjs).
  const call = createControlCall({ layout, port: ports.control, die, running: ctx.running, notRunning: ctx.notRunning });
  const { api } = call;
  const token = ctx.token ?? call.token;
  const listenerStatus = ctx.listeners ?? (() => api("GET", "/v1/remote"));

  /**
   * Polls the launcher's remote status until its gate (and, for one origin, its router) hold the
   * record's ports, or says why they can't: the supervisor says so, a listener on the port is not
   * enough (security review: a squatter there would get the phone's pairing exchange).
   */
  async function waitForListeners(record, timeoutMs = 20_000) {
    const deadline = Date.now() + timeoutMs;
    const wanted = [["gate", "the server gate", record.targets.server, "--gate-port"], ...(record.layout === "one-origin" ? [["router", "the router", record.targets.router, "--router-port"]] : [])];
    for (;;) {
      const status = await listenerStatus();
      let ready = true;
      for (const [key, name, port, flag] of wanted) {
        const listener = status?.[key] ?? null;
        if (listener?.listening === true && listener.port === port) continue;
        if (listener?.error?.port === port) return { ok: false, why: `${name} can't listen on 127.0.0.1:${port} (${listener.error.code}): another program holds that port. Free it, or pick another with ${flag}` };
        ready = false;
      }
      if (ready) return { ok: true };
      if (Date.now() >= deadline) return { ok: false, why: `${wanted.map(([, name, port]) => `${name} on 127.0.0.1:${port}`).join(" and ")} didn't start (\`${cli} logs\`)` };
      await sleep(300);
    }
  }

  async function localFacts() {
    const environment = await fetchJson(`http://127.0.0.1:${ports.t3}/.well-known/t3/environment`);
    const web = await fetchJson(`http://127.0.0.1:${ports.web}/openbots.json`);
    if (environment === null) die(`this install's server doesn't answer on :${ports.t3}: \`${cli} start\` first`, "SERVER_NOT_RUNNING");
    if (web === null) die(`this install's web app doesn't answer on :${ports.web} (remote access needs the launcher to serve it)`, "WEB_APP_MISSING");
    const own = ctx.ownEnvironmentId();
    if (own !== null && environment.environmentId !== own) die(`another server answers on :${ports.t3}`, "NOT_THIS_INSTALL");
    return { environmentId: environment.environmentId, buildId: typeof web.buildId === "string" ? web.buildId : null };
  }

  async function readTailscale() {
    const status = await run(["status", "--json"]);
    if (!status.ok) die(status.missing ? `the tailscale command isn't installed or isn't on PATH (set OPEN_BOTS_TAILSCALE to its path). Install Tailscale and log in, then run this again.` : `\`tailscale status\` failed (${stderrLabel(status.stderr)}). Is Tailscale running and logged in?`, "TAILSCALE_PROBLEM");
    const tailnet = readTailnet(status.stdout);
    if (!tailnet.ok) die(tailnet.problem, "TAILSCALE_PROBLEM");
    const serve = await run(["serve", "status", "--json"]);
    if (!serve.ok) die(`\`tailscale serve status\` failed (${stderrLabel(serve.stderr)}). Remote access needs it to watch for Funnel, so it stays off. If Tailscale says access is denied, run \`sudo tailscale set --operator=$USER\` once.`, "TAILSCALE_PROBLEM");
    return { tailnet, serveText: serve.stdout };
  }

  /** The gate's and the router's loopback ports (--gate-port, --router-port): free ones, never the launcher's. */
  function listenerPorts({ gate = values["gate-port"], router = values["router-port"] } = {}) {
    const gatePort = gate === undefined ? GATE_DEFAULT_PORT : Number(gate);
    const routerPort = router === undefined ? ROUTER_DEFAULT_PORT : Number(router);
    const taken = [ports.t3, ports.web, ports.control, ...NEVER_MAPPED_PORTS];
    const valid = (port) => Number.isInteger(port) && port > 0 && port < 65536 && !taken.includes(port);
    if (!valid(gatePort)) die("--gate-port: a free loopback port, not one of the launcher's", "USAGE");
    if (!valid(routerPort) || routerPort === gatePort) die("--router-port: a free loopback port, not one of the launcher's or the gate's", "USAGE");
    return { gatePort, routerPort };
  }

  /** The Serve ports this install mapped (exactly what its stored record maps, on this name): ours to change. */
  function ownMappings(stored, serveText, host) {
    if (stored === null || stored.host !== host) return new Map();
    const checked = checkServe(serveText, serveExpectations(stored));
    return new Map(serveMappings(stored).filter(({ key }) => checked.mapped[key]).map((mapping) => [mapping.port, mapping]));
  }

  /**
   * Removes one Serve mapping this install made (`{ port, target }` on `record.host`), only if
   * Tailscale shows it exactly so when read right now (security review of M4: never from a view
   * read before a minute-long self-test). `{ removed, gone, why }`.
   */
  async function removeOwnMapping(record, { port, target }) {
    const fresh = await run(["serve", "status", "--json"]);
    if (!fresh.ok) return { removed: false, gone: false, why: `\`tailscale serve status\` failed (${stderrLabel(fresh.stderr)})` };
    const now = checkServe(fresh.stdout, { host: record.host, ports: { mine: port }, targets: { mine: target } });
    if (now.free.mine) return { removed: false, gone: true, why: "it's gone already" };
    // Someone else's now: not ours to remove, and nothing of ours is left there.
    if (!now.mapped.mine) return { removed: false, gone: true, why: `it changed: Tailscale Serve sends it to ${mappingHolder(now, port)} now, so it's left alone` };
    const result = await run(["serve", `--https=${port}`, "off"], 30_000);
    return result.ok ? { removed: true, gone: true, why: null } : { removed: false, gone: false, why: `\`tailscale serve\` failed (${stderrLabel(result.stderr || result.stdout)})` };
  }

  /** Removes a record's own mappings (each re-read first); true when none of them is left. */
  async function releaseMappings(record) {
    let clear = true;
    for (const mapping of serveMappings(record)) {
      const result = await removeOwnMapping(record, mapping);
      if (result.removed) say(`removed this install's Tailscale Serve mapping on port ${mapping.port}`);
      else if (result.gone && result.why !== "it's gone already") say(`port ${mapping.port}: ${result.why}`);
      else if (!result.gone) {
        clear = false;
        say(`port ${mapping.port}'s mapping wasn't removed: ${result.why}. To remove it: tailscale serve --https=${mapping.port} off`);
      }
    }
    return clear;
  }

  /**
   * Runs `tailscale serve` lines (T3's way: no flag needed); a failure is named by its label, never
   * its stderr. Without blocking: the supervisor runs this too, and it answers requests meanwhile.
   */
  async function runServe(lines) {
    for (const line of lines) {
      const result = await run(line.slice(1), 30_000);
      if (!result.ok) die(serveFailure(result.stderr || result.stdout, cli), "TAILSCALE_PROBLEM");
      say(`ran: ${line.join(" ")}`);
    }
  }

  /**
   * Turns remote access on and returns its record. One origin by default: one Serve port
   * (`httpsPort`, else the first of 443, 8443, 10443 nothing else maps) to the router;
   * `--ports web=…,server=…,launcher=…` makes phase C's three. The Serve line runs here unless
   * `apply` is false (`--no-apply`: printed, exit code 2, null returned). `preferredPort`: tried
   * before those three (the web app's switch passes the last record's, so a phone's address stays).
   */
  async function enable({ httpsPort = values["https-port"], apply = values["no-apply"] !== true, gatePort: gateOverride, routerPort: routerOverride, preferredPort = null } = {}) {
    if (!ctx.running()) {
      const [message, word] = (ctx.notRunning ?? ((line) => [line, "SERVER_NOT_RUNNING"]))(`this install isn't running: \`${cli} start\` first, then \`${cli} url\``);
      die(message, word);
    }
    const threeOrigins = values.ports !== undefined;
    const previous = readRemote(controlDir);
    let remotePorts = null;
    let wanted = null;
    try {
      if (threeOrigins) remotePorts = parseRemotePorts(values.ports);
      else wanted = parseHttpsPort(httpsPort);
    } catch (error) {
      die(error.message, wordOf(error, "USAGE"));
    }
    const { gatePort, routerPort } = listenerPorts({ ...(gateOverride === undefined ? {} : { gate: gateOverride }), ...(routerOverride === undefined ? {} : { router: routerOverride }) });
    progress("tailscale");
    const local = await localFacts();
    const { tailnet, serveText } = await readTailscale();
    say(`tailnet: ${tailnet.host}, logged in as ${tailnet.owner}`);
    const own = ownMappings(previous, serveText, tailnet.host);
    const shape = (servePorts) =>
      threeOrigins
        ? { layout: "three-origin", host: tailnet.host, ports: servePorts, targets: { web: ports.web, server: gatePort, launcher: ports.control } }
        : { layout: "one-origin", host: tailnet.host, ports: { web: servePorts, server: servePorts, launcher: servePorts }, targets: { web: ports.web, server: gatePort, launcher: ports.control, router: routerPort } };
    // A port someone else's mapping holds is never changed (research 20 §7.5: the user's own server's
    // Tailscale HTTPS on 443 is one); a mapping this install made last time may be.
    const heldPorts = (servePorts) => {
      const expected = serveExpectations(shape(servePorts));
      const checked = checkServe(serveText, { ...expected, forbidden });
      return { checked, held: Object.entries(expected.ports).filter(([key, port]) => !checked.free[key] && !checked.mapped[key] && !own.has(port)).map(([, port]) => port) };
    };
    const candidates = threeOrigins ? [remotePorts] : wanted !== null ? [wanted] : [...new Set([...(preferredPort === null ? [] : [preferredPort]), ...ONE_ORIGIN_PORTS])];
    let chosen = null;
    let checked = null;
    for (const candidate of candidates) {
      const tried = heldPorts(candidate);
      if (tried.held.length === 0) {
        chosen = shape(candidate);
        checked = tried.checked;
        break;
      }
      const why = tried.held.map((port) => `port ${port} is taken: Tailscale Serve sends it to ${mappingHolder(tried.checked, port)}`).join("; ");
      if (candidates.length === 1) {
        const free = threeOrigins ? null : ONE_ORIGIN_PORTS.find((port) => port !== candidate && heldPorts(port).held.length === 0);
        const hint = threeOrigins ? `\`${cli} remote enable --ports ${tried.held.map((port) => `${Object.entries(remotePorts).find(([, value]) => value === port)[0]}=${port + 1000}`).join(",")}\`` : `\`${cli} url --https-port ${free ?? candidate + 1000}\``;
        die(`${why}. OpenBots never changes a mapping it didn't make: pick another port, e.g. ${hint}.`, "TAILSCALE_PROBLEM");
      }
      say(`${why}. OpenBots never changes a mapping it didn't make, so it tries another port.`);
    }
    if (chosen === null) die(`ports ${candidates.join(", ")} are all taken on Tailscale Serve: pick a free one with \`${cli} url --https-port N\`.`, "TAILSCALE_PROBLEM");
    if (!checked.ok) die(checked.problems.join(" "), "TAILSCALE_PROBLEM");
    const servePorts = [...new Set(Object.values(chosen.ports))];
    if (tailnet.others > 0) {
      say(`warning: other people's devices (or tagged ones) are on this tailnet (${tailnet.others}). Add an access rule so only yours can reach port${servePorts.length === 1 ? "" : "s"} ${servePorts.join(", ")}:`);
      say(`  ${ownerAclRule({ owner: tailnet.owner, ports: chosen.ports })}`);
      warn(`Other people's devices are on this tailnet (${tailnet.others}). They can't get in (every request must come from a device signed in as ${tailnet.owner}), but an access rule in Tailscale keeps them off the port too: \`${ownerAclRule({ owner: tailnet.owner, ports: chosen.ports })}\``);
      say(`  Requests from anyone else are refused here anyway (the owner check); the rule keeps them off ${servePorts.length === 1 ? "the port" : "the ports"}.`);
    }
    const mappings = serveMappings(chosen);
    const lines = serveCommands(chosen, bin).filter((_, index) => !checked.mapped[mappings[index].key]);
    if (lines.length > 0) {
      if (!apply) {
        say("Map it with Tailscale Serve (HTTPS on your tailnet only; never Funnel), then run this again:");
        for (const line of lines) say(`  ${line.join(" ")}`);
        say(`(\`${cli} url\` runs ${lines.length === 1 ? "it" : "them"} for you)`);
        process.exitCode = 2;
        return null;
      }
      progress("serve");
      await runServe(lines);
      const again = await readTailscale();
      const after = checkServe(again.serveText, { ...serveExpectations(chosen), forbidden });
      if (!after.ok || mappings.some(({ key }) => !after.mapped[key])) {
        // Nothing records these yet, so `url off` would never find them: what this run mapped comes out again.
        for (const { key, port, target } of mappings) if (after.mapped[key] && own.get(port)?.target !== target) await run(["serve", `--https=${port}`, "off"], 30_000);
        die(`Tailscale Serve doesn't show the mapping after running it: ${after.problems.join(" ") || "check `tailscale serve status`"}`, "TAILSCALE_PROBLEM");
      }
    }
    // Ours to remove again (url off, stop): a line this run made, or the mapping an earlier one made.
    const managed = lines.length > 0 || (previous?.managed === true && mappings.every(({ port, target }) => own.get(port)?.target === target));
    const record = updateRemote(controlDir, () => ({
      version: 1,
      provider: "tailscale-serve",
      ...chosen,
      state: "pending",
      owner: { login: tailnet.owner },
      hostHeader: null,
      enabledAt: null,
      verifiedAt: null,
      pendingSince: new Date().toISOString(),
      off: null,
      problem: null,
      managed,
      resumeOnStart: false,
    }));
    say("checking it through the tailnet name (nothing secret is sent)…");
    progress("check");
    const listening = await waitForListeners(record);
    if (!listening.ok) {
      turnRemoteOff(controlDir, `The self-test didn't run: ${listening.why}`);
      die(`${listening.why}; remote access stays off`, "TAILSCALE_PROBLEM");
    }
    const get = (url, options) => patientGet(url, options, { onWait: () => say("  waiting for Tailscale Serve to answer (its first certificate for this name can take a minute)…") });
    const result = await selfTest(record, { token: token(), controlPort: ports.control, local, options: devTailnetOptions({ dev: layout.dev }), get });
    for (const step of result.steps) say(`  ${step.ok ? "ok" : "failed"}: ${step.step}: ${step.why}`);
    if (!result.ok) {
      turnRemoteOff(controlDir, `The self-test failed: ${result.steps.at(-1)?.why ?? "unknown"}`);
      die(`the address didn't check out through your tailnet (${result.steps.at(-1)?.why ?? "unknown"}); remote access stays off`, "TAILSCALE_PROBLEM");
    }
    const at = new Date().toISOString();
    const on = updateRemote(controlDir, (current) => ({ ...current, state: "on", hostHeader: result.hostHeader, enabledAt: at, verifiedAt: at, pendingSince: null, off: null, problem: null }));
    // What this install mapped before and no longer uses (phase C's other two ports): it made them,
    // so it removes them, each only if Tailscale still shows it so right now (the self-test took a while).
    const leftovers = [...own.values()].filter(({ port }) => !serveMappings(on).some((mapping) => mapping.port === port));
    for (const leftover of apply ? leftovers : []) {
      const removed = await removeOwnMapping(previous, leftover);
      if (removed.removed) say(`removed this install's old mapping on port ${leftover.port}`);
      else if (removed.why !== "it's gone already") say(`this install's old mapping on port ${leftover.port} wasn't removed: ${removed.why}`);
    }
    const urls = remoteUrls(on);
    say(`remote access is on: ${urls.web}${on.layout === "one-origin" ? "" : ` (server ${urls.server} through the gate, launcher ${urls.launcher})`}`);
    say(`  private to your tailnet; re-checked every 10 minutes (Funnel or a changed mapping turns it off). \`${cli} url off\` turns it off.`);
    return on;
  }

  /** `openbots remote enable`: `enable`, then where to go next. */
  async function enableCommand() {
    const on = await enable();
    if (on !== null) say(`next: \`${cli} url\` shows the QR code that pairs a phone (or Settings › Computer › Add a phone on this computer)`);
  }

  /**
   * `openbots url`: the phone URL (turned on first while it's off, unless `enable` is false), a
   * terminal QR code of a one-use pairing link, and its code. `plain`: the URL only (no code, no
   * change), for scripts. Returns `{ url, link, code, expiresAt, owner }`, or null (`--no-apply`
   * printed the Serve line instead).
   */
  async function url({ label = values.label, qr = values["no-qr"] !== true, enable: turnOn = true, httpsPort = values["https-port"], plain = values.plain === true, apply = values["no-apply"] !== true } = {}) {
    const stored = readRemote(controlDir);
    let on = remoteState(stored) === "on" ? stored : null;
    if (plain) {
      if (on === null) die(`the phone URL is off: \`${cli} url\` turns it on`, "REMOTE_OFF");
      write(`${remoteUrls(on).web}\n`);
      return { url: remoteUrls(on).web, link: null, code: null, expiresAt: null, owner: on.owner.login };
    }
    let wanted = null;
    try {
      wanted = parseHttpsPort(httpsPort);
    } catch (error) {
      die(error.message, wordOf(error, "TAILSCALE_PROBLEM"));
    }
    const moved = on !== null && wanted !== null && on.ports.web !== wanted;
    if (on === null || moved) {
      if (!turnOn) die(`remote access is off: \`${cli} url\` turns it on`, "REMOTE_OFF");
      on = await enable({ httpsPort, apply });
      if (on === null) return null;
    }
    const minted = await api("POST", "/v1/devices/codes", label === undefined ? {} : { label });
    const address = remoteUrls(on).web;
    const minutes = Math.max(0, Math.round((Date.now() - Date.parse(on.verifiedAt)) / 60_000));
    say(`Your phone URL: ${address} (private to your tailnet; checked ${minutes === 0 ? "just now" : `${minutes} min ago`})`);
    if (qr) write(`\n${await terminalQr(minted.link)}\n\n`);
    say(`Scan it with your phone's camera: it pairs one phone, once, until ${clock(minted.expiresAt)}. The phone needs Tailscale, signed in as ${on.owner.login}.`);
    say(`No camera at hand: open ${minted.link} on the phone.`);
    say(`On an iPhone, add OpenBots to the Home Screen first, open it there and enter the code: ${minted.code}`);
    return { url: address, link: minted.link, code: minted.code, expiresAt: minted.expiresAt, owner: on.owner.login };
  }

  function status() {
    const stored = readRemote(controlDir);
    const state = remoteState(stored);
    const devices = fs.existsSync(controlDir) ? createDevices({ controlDir }).list() : [];
    if (values.json) {
      process.stdout.write(`${JSON.stringify({ state, record: stored, urls: stored === null ? null : remoteUrls(stored), devices: devices.length }, null, 2)}\n`);
      return;
    }
    if (stored === null) {
      say(`remote access is off (never turned on). \`${cli} url\` sets it up with Tailscale Serve.`);
      return;
    }
    const urls = remoteUrls(stored);
    const where = stored.layout === "one-origin" ? urls.web : `${urls.web} (server ${urls.server}, launcher ${urls.launcher})`;
    if (state === "on") say(`remote access is on: ${where}; verified ${stored.verifiedAt}${stored.problem ? `; last check: ${stored.problem}` : ""}`);
    else if (state === "pending") say(`remote access is being checked (\`${cli} url\` is running)`);
    else if (stored.state === "on") say(`remote access is off: not verified since ${stored.verifiedAt}${stored.problem ? ` (${stored.problem})` : ""}. It comes back when the launcher can read Tailscale again, or run \`${cli} url check\`.`);
    else say(`remote access is off${stored.off ? `: ${stored.off.reason} (${stored.off.at})` : ""}. \`${cli} url\` turns it on again.`);
    say(`owner ${stored.owner.login}; ${devices.length} phone(s) paired (\`${cli} devices\`)`);
  }

  async function check() {
    const stored = readRemote(controlDir);
    if (stored === null || stored.state === "off") {
      say(`remote access is off${stored?.off ? `: ${stored.off.reason}` : ""}`);
      process.exitCode = 1;
      return;
    }
    const now = await listenerStatus();
    const listeners = [["gate", "The server gate", stored.targets.server], ...(stored.layout === "one-origin" ? [["router", "The router", stored.targets.router]] : [])];
    for (const [key, name, port] of listeners) {
      const listener = now?.[key] ?? null;
      if (listener?.listening === true && listener.port === port) continue;
      const reason = `${name} isn't listening on 127.0.0.1:${port}${listener?.error ? ` (${listener.error.code})` : ""}.`;
      turnRemoteOff(controlDir, reason);
      say(`remote access turned off: ${reason}`);
      process.exitCode = 1;
      return;
    }
    const verified = await verifyRemote(stored, { run, forbidden });
    if (!verified.ok && !verified.transient) {
      turnRemoteOff(controlDir, verified.reason);
      say(`remote access turned off: ${verified.reason}`);
      process.exitCode = 1;
      return;
    }
    if (!verified.ok) {
      say(`can't verify now: ${verified.reason}`);
      process.exitCode = 1;
      return;
    }
    const local = await localFacts();
    const result = await selfTest(stored, { token: token(), controlPort: ports.control, local, options: devTailnetOptions({ dev: layout.dev }) });
    for (const step of result.steps) say(`  ${step.ok ? "ok" : "failed"}: ${step.step}: ${step.why}`);
    if (!result.ok) {
      turnRemoteOff(controlDir, `The self-test failed: ${result.steps.at(-1)?.why ?? "unknown"}`);
      say("remote access turned off");
      process.exitCode = 1;
      return;
    }
    updateRemote(controlDir, (current) => ({ ...current, state: "on", hostHeader: result.hostHeader, verifiedAt: new Date().toISOString(), problem: null }));
    say(`remote access is on and verified: ${remoteUrls(stored).web}`);
  }

  /**
   * `openbots url off`: off at once (every listener refuses the remote name), then the Serve
   * mapping this install made goes too, each re-read first (one someone else changed stays). A
   * mapping the user made (`--no-apply`) is theirs: the lines to remove it are printed.
   */
  async function off() {
    const stored = readRemote(controlDir);
    if (stored === null || stored.state === "off") say("remote access was already off");
    else {
      turnRemoteOff(controlDir, `Turned off with \`${cli} url off\`.`);
      say("remote access is off: the launcher refuses the remote name at once. Phones stay paired; turning it on again brings them back.");
    }
    if (stored === null) return;
    if (stored.managed) {
      const clear = await releaseMappings(stored);
      updateRemote(controlDir, (current) => (current === null ? undefined : { ...current, managed: !clear, resumeOnStart: false }));
      return;
    }
    if (stored.resumeOnStart) updateRemote(controlDir, (current) => (current === null ? undefined : { ...current, resumeOnStart: false }));
    const lines = serveOffCommands(stored, bin);
    say(`Tailscale Serve still maps ${lines.length === 1 ? "the port" : "the ports"} you mapped. To remove ${lines.length === 1 ? "it" : "them"}:`);
    for (const line of lines) say(`  ${line.join(" ")}`);
  }

  /**
   * `openbots stop` (and `restart`, `reset`), before the supervisor stops: the Serve mapping this
   * install made goes, so while nothing of ours holds the router's port, no phone's request (its
   * device token, its pairing exchange) can reach whatever program takes that port (security review
   * of M4). An on record turns off and is brought back by the next start (`resumeAfterStart`).
   * Resolves whether it turned a phone URL off: null, or `{ back }`, whether the next start brings it back.
   */
  async function releaseForStop() {
    const stored = readRemote(controlDir);
    if (stored === null || !stored.managed) return null;
    const wasOn = stored.state === "on" || stored.state === "pending";
    if (wasOn) {
      // "Turned off…": a person's doing, so the launcher sends no remote-off push.
      turnRemoteOff(controlDir, "Turned off while OpenBots is stopped: the phone URL comes back at the next start.");
      updateRemote(controlDir, (current) => (current === null ? undefined : { ...current, resumeOnStart: current.layout === "one-origin" }));
    }
    const clear = await releaseMappings(stored);
    updateRemote(controlDir, (current) => (current === null ? undefined : { ...current, managed: !clear }));
    return wasOn ? { back: stored.layout === "one-origin" } : null;
  }

  /** After `openbots start`/`restart`: a phone URL `stop` took away comes back (the mapping, the self-test), or says why not. */
  async function resumeAfterStart() {
    const stored = readRemote(controlDir);
    if (stored === null || stored.state !== "off" || stored.resumeOnStart !== true || stored.layout !== "one-origin") return null;
    say("bringing the phone URL back…");
    const quiet = createRemoteCli({ ...ctx, values: {}, die: (message) => {
      throw new Error(message);
    } });
    try {
      return await quiet.turnOn({ httpsPort: String(stored.ports.web), apply: true, gatePort: stored.targets.server, routerPort: stored.targets.router });
    } catch (error) {
      say(`the phone URL didn't come back: ${error.message}. \`${cli} url\` tries again.`);
      return null;
    }
  }

  /** `openbots pair --phone`: `openbots url` without turning anything on. */
  async function pairPhone() {
    await url({ enable: false });
  }

  /**
   * After the launcher signed these phones out: whatever sign-in or unused pairing of theirs the
   * server still has is ended, and asked about again. The ids of the phones it still names.
   */
  function stillSignedIn(ids) {
    if (ids.length === 0) return [];
    const read = (kind) => {
      const raw = ctx.serverCli(["auth", kind, "list", "--json"]);
      return JSON.parse(raw.slice(raw.search(/[[{]/)));
    };
    // Pairings first: one used between the two answers is then a session in the second.
    const list = () => {
      const pairings = read("pairing");
      return deviceCredentialsIn(read("session"), pairings).filter((credential) => ids.includes(credential.deviceId));
    };
    return [...new Set(endSignIns({ list, end: (credential) => ctx.serverCli(["auth", credential.kind, "revoke", credential.id]) }).map((credential) => credential.deviceId))];
  }

  /** What a phone's revoke says, from the server's answer; `named`: "revoked dev_…", "revoked 2 phone(s)"; `pushes`: "its pushes". */
  function sayRevoked(named, ids, pushes) {
    let left;
    try {
      left = stillSignedIn(ids);
    } catch (error) {
      die(`${named}: signed out of the launcher, but maybe not of the server: ${error?.message ?? error}. OpenBots tries again by itself for 5 minutes and at every start; \`${cli} sessions\` lists what is left`, error?.word ?? "SERVER_COMMAND_FAILED");
    }
    if (left.length > 0) die(`${named}: signed out of the launcher, but the server still has a sign-in of ${left.join(", ")}. OpenBots tries again by itself for 5 minutes and at every start; \`${cli} sessions\` lists it, and \`${cli} sessions --revoke <id>\` ends it`, "SERVER_COMMAND_FAILED");
    say(`${named}: signed out of the launcher and the server, ${pushes} stopped`);
  }

  async function devices() {
    if (values["revoke-all"]) {
      const result = await api("DELETE", "/v1/devices");
      sayRevoked(`revoked ${result.revoked.length} phone(s)`, result.revoked.map((entry) => entry.id), "their pushes");
      return;
    }
    if (values.revoke) {
      // A phone id nobody paired: the CLI's own words and next step, not the app's "reload".
      await call.apiTry("DELETE", `/v1/devices/${encodeURIComponent(values.revoke)}`).catch((error) =>
        error?.word === "NOT_FOUND" ? die(`no paired phone has the id ${JSON.stringify(String(values.revoke))}: \`${cli} devices\` lists them`, "NO_SUCH_SESSION") : die(error?.message ?? String(error), error?.word ?? "INTERNAL"),
      );
      sayRevoked(`revoked ${values.revoke}`, [values.revoke], "its pushes");
      return;
    }
    const listed = ctx.running() ? (await api("GET", "/v1/devices")).devices : fs.existsSync(controlDir) ? createDevices({ controlDir }).list() : [];
    if (values.json) {
      process.stdout.write(`${JSON.stringify(listed, null, 2)}\n`);
      return;
    }
    if (listed.length === 0) {
      say(`no phones paired. \`${cli} pair --phone\` adds one (remote access must be on).`);
      return;
    }
    for (const device of listed) say(`${device.id}  ${device.label}  paired ${device.createdAt}  last seen ${device.lastSeenAt}`);
    say(`revoke one: \`${cli} devices --revoke <id>\`; all: \`${cli} devices --revoke-all\``);
  }

  return { enable: enableCommand, turnOn: enable, url, status, check, off, pairPhone, devices, releaseForStop, resumeAfterStart, removeOwnMapping };
}

/**
 * Turning remote access on inside the supervisor (the web app's switch, POST /v1/remote/on): the
 * CLI's own `turnOn`, with the supervisor's state paths (`root`, `dev`, `t3Home`), ports, token,
 * listeners and tailscale command; `say` lines go to `log`, and a refusal throws its status word.
 * `stored`: the record from before (turned off, or stopped), whose loopback ports are kept and whose
 * address is tried first. Resolves to the record now on.
 */
export function turnOnInProcess({ root, dev, t3Home, ports, token, listeners, bin, log, ownEnvironmentId, progress, warn, stored }) {
  const cli = createRemoteCli({
    layout: { root, dev: dev === true, t3Home },
    ports,
    values: {},
    say: (line) => log(`remote: ${line}`),
    die: (message, word) => {
      throw new StatusError(word, message);
    },
    running: () => true,
    ownEnvironmentId,
    token,
    listeners,
    bin,
    progress,
    warn,
  });
  return cli.turnOn({
    apply: true,
    ...(stored === null ? {} : { preferredPort: stored.ports.web, gatePort: stored.targets.server, ...(stored.targets.router === undefined ? {} : { routerPort: stored.targets.router }) }),
  });
}

/**
 * `openbots url` as one function, for `openbots setup` (the install flow): turns the phone URL on
 * when it's off (one origin; the one Tailscale Serve line run for you; Funnel and other people's
 * mappings refused), then prints the URL, a terminal QR code of a one-use pairing link and its code.
 * `ctx`: as `createRemoteCli`'s (`values` may be left out; `write(text)`, stdout by default, gets the
 * QR code as it is); `options`: `{ label, qr = true, enable =
 * true, httpsPort, plain = false, apply = true }`. Resolves to `{ url, link, code, expiresAt, owner }`
 * (null when `apply` is false and the line was only printed). Errors go through `ctx.die`.
 */
export function phoneUrl(ctx, options = {}) {
  return createRemoteCli({ values: {}, ...ctx }).url(options);
}

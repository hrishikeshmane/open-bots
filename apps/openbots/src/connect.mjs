// `openbots connect [user@]host`: from a laptop, reach OpenBots on another computer the way T3's
// desktop app reaches a T3 server over SSH (docs/hld/connect-like-t3.md §3; T3's
// vendor/t3code/packages/ssh/src/{command,tunnel}.ts, read at the pin and copied in shape):
//   1. one `ssh … -- host sh -l -s` with a script on stdin: `openbots start --quiet`, then
//      `openbots pair --json` (the remote's real ports and a one-time pairing link);
//   2. one tunnel with T3's flags (ExitOnForwardFailure, no ControlMaster, ServerAlive 15 s × 3),
//      forwarding the remote's web app, server and launcher API to the SAME port numbers on this
//      computer's 127.0.0.1, so every origin check holds as it does on the server itself;
//   3. the rebuilt loopback link opened in this computer's browser (printed only with --print);
//   4. in the foreground: a dropped tunnel comes back with backoff (1, 3, 10, 30 s), Ctrl-C closes
//      it and stops nothing on the remote.
// The launcher's master token never leaves the remote: `pair --json` carries a one-time, 60-second
// ticket for it (control/tickets.mjs), which the web app swaps for the token over the forwarded
// launcher API. The pairing code and that ticket ride the ssh channel's stdout into this process
// and are never printed (unless --print), but they do reach an argv: the browser opener's
// (`open`/`xdg-open <link>`), readable by other local users while it runs, which is why the link
// holds only one-time, short-lived secrets (T3 redacts its ssh errors the same way, command.ts
// redactSshErrorOutput). Node built-ins only (plus browser.mjs and paths.mjs, built-ins
// too), so `npm run pack` can ship it as one file (dist/openbots-connect.mjs) for a Mac with nothing
// installed but Node and ssh.
import { spawn } from "node:child_process";
import * as net from "node:net";
import { parseArgs } from "node:util";

import { browserLauncher, openInBrowser } from "./browser.mjs";
import { RESERVED_PORTS, STATE_MARKER } from "./paths.mjs";
import { failureText } from "./statusWords.mjs";

export const CONNECT_USAGE = (cli) => `Usage: ${cli} [user@]host [--remote-home DIR] [--print]

From this computer, reach OpenBots on another one over SSH: it starts OpenBots there if it's
stopped, forwards its three ports to the same ports here (127.0.0.1 only) and opens a one-time
pairing link in your browser. It stays in the foreground; Ctrl-C disconnects (OpenBots keeps
running there). Needs Node and the system ssh here, OpenBots installed there.

  host                  anything ssh takes: user@host, or a Host from ~/.ssh/config
  --remote-home DIR     the install's state folder there, when it isn't the default (~/.openbots)
                        and the remote's \`openbots\` command doesn't already point at it; quote a
                        ~ path so this shell leaves it alone: --remote-home '~/my-openbots'
  --print               print the link and a QR code instead of opening a browser (the link is a
                        secret: one use, within a minute)
  -h, --help            this text`;

/** The line the remote script prints before its JSON (a login shell may print anything before it). */
export const OUTPUT_MARKER = "@@openbots-connect@@";
/** Seconds between reconnect attempts, then the last one again. */
export const BACKOFF_SECONDS = Object.freeze([1, 3, 10, 30]);
// Both ssh logins may wait on a person typing a password (the tunnel is a second login: no ControlMaster).
const REMOTE_TIMEOUT_MS = 180_000;
const READY_TIMEOUT_MS = REMOTE_TIMEOUT_MS;
const SLOW_TUNNEL_MS = 15_000;
const TOKEN = /^[A-Za-z0-9._~-]{8,512}$/;

/** `{ help }` or `{ target, remoteHome, print }`; throws an Error whose message is one line for the person. */
export function parseConnectArgs(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h", default: false },
      "remote-home": { type: "string" },
      print: { type: "boolean", default: false },
    },
  });
  if (values.help) return { help: true };
  if (positionals.length !== 1) throw new Error(positionals.length === 0 ? "say which computer: user@host, or a Host from ~/.ssh/config" : `one host only, not ${positionals.length}`);
  const target = positionals[0];
  // ssh would read a leading "-" as an option (the `--` before it guards too); no spaces or controls.
  if (!/^[A-Za-z0-9_.@%+:[\]-]+$/.test(target) || target.startsWith("-")) throw new Error(`not an ssh destination: ${JSON.stringify(target.slice(0, 80))}`);
  const remoteHome = values["remote-home"];
  if (remoteHome !== undefined && (remoteHome.trim() === "" || /[\0\n\r]/.test(remoteHome))) throw new Error("--remote-home takes a folder path");
  return { help: false, target, remoteHome: remoteHome ?? null, print: values.print };
}

/** T3's baseSshArgs (command.ts): prompts allowed (a person is here), a 10 s connect timeout. */
const BASE_SSH_ARGS = ["-o", "BatchMode=no", "-o", "ConnectTimeout=10"];

/** The remote exec: `sh -l -s` reading the script from stdin (T3's launchOrReuseRemoteServer). */
export function sshExecArgs(target) {
  return [...BASE_SSH_ARGS, "--", target, "sh", "-l", "-s"];
}

/** The tunnel, T3's flags (tunnel.ts), one -L per port, the same number on both ends, bound to 127.0.0.1. */
export function tunnelArgs(target, ports) {
  return [
    ...BASE_SSH_ARGS,
    "-o",
    "ExitOnForwardFailure=yes",
    "-o",
    "ControlMaster=no",
    "-o",
    "ControlPath=none",
    "-o",
    "ControlPersist=no",
    "-o",
    "ServerAliveInterval=15",
    "-o",
    "ServerAliveCountMax=3",
    "-n",
    "-N",
    ...[ports.web, ports.server, ports.control].flatMap((port) => ["-L", `127.0.0.1:${port}:127.0.0.1:${port}`]),
    "--",
    target,
  ];
}

const shQuote = (value) => `'${String(value).replaceAll("'", "'\\''")}'`;

/**
 * The script the remote's `sh -l` runs: find `openbots` (the command setup wrote, which names its
 * install's state folder, else the PATH's, else the launcher inside --remote-home), start it if it
 * is stopped, then the marker and `pair --json` ("pair") or `status --json` ("check", on a reconnect).
 * --remote-home must name an install's state folder there (its marker file): a path this shell
 * expanded (a Mac's /Users/…, an unquoted ~) or any other folder must not become a new install.
 * `~` in it is the remote's home.
 */
export function remoteScript({ mode, remoteHome = null }) {
  const last = mode === "pair" ? 'exec "$@" pair --json' : 'exec "$@" status --json';
  return [
    `OB_HOME=${shQuote(remoteHome ?? "")}`,
    'if [ -n "$OB_HOME" ]; then',
    '  case "$OB_HOME" in "~") OB_HOME=$HOME ;; "~/"*) OB_HOME="$HOME/${OB_HOME#??}" ;; esac',
    '  case "$OB_HOME" in /*) ;; *) OB_HOME="$HOME/$OB_HOME" ;; esac',
    `  if [ ! -f "$OB_HOME/${STATE_MARKER}" ]; then printf '%s\\n' "openbots-connect: no-home $OB_HOME" >&2; exit 65; fi`,
    "  OPEN_BOTS_HOME=$OB_HOME; export OPEN_BOTS_HOME",
    "fi",
    'if [ -x "$HOME/.local/bin/openbots" ]; then set -- "$HOME/.local/bin/openbots"',
    'elif command -v openbots >/dev/null 2>&1; then set -- "$(command -v openbots)"',
    'elif [ -n "$OB_HOME" ] && [ -f "$OB_HOME/app/current/bin/openbots.mjs" ] && command -v node >/dev/null 2>&1; then set -- node "$OB_HOME/app/current/bin/openbots.mjs"',
    "else printf '%s\\n' \"openbots-connect: not-installed\" >&2; exit 64; fi",
    '"$@" start --quiet >&2 || exit $?',
    `printf '%s\\n' ${shQuote(OUTPUT_MARKER)}`,
    last,
    "",
  ].join("\n");
}

/** The JSON the remote printed after the marker, or null. */
export function parseRemoteOutput(stdout) {
  const at = stdout.lastIndexOf(`${OUTPUT_MARKER}\n`);
  if (at === -1) return null;
  try {
    return JSON.parse(stdout.slice(at + OUTPUT_MARKER.length + 1));
  } catch {
    return null;
  }
}

function checkPort(name, value) {
  if (!Number.isInteger(value) || value < 1 || value > 65535) throw new Error(`the remote reported no usable ${name} port`);
  if (RESERVED_PORTS.has(value)) throw new Error(`the remote reported port ${value} for its ${name}, a port OpenBots never uses (it belongs to another app there)`);
  return value;
}

/**
 * `pair --json`'s line, checked: three distinct ports, none reserved, and a link on exactly those
 * loopback ports carrying nothing but the server, the launcher API, the code and the token. Returns
 * the parts (the link is rebuilt from them, never opened as the remote wrote it); throws otherwise.
 */
export function pairingFromRemote(line) {
  if (line === null || typeof line !== "object") throw new Error("the remote's `openbots pair --json` printed no pairing (an older OpenBots there? update it)");
  const ports = {
    web: checkPort("web app", line.ports?.web),
    server: checkPort("server", line.ports?.server),
    control: checkPort("launcher API", line.ports?.control),
  };
  if (new Set(Object.values(ports)).size !== 3) throw new Error("the remote reported the same port twice");
  let url;
  try {
    url = new URL(String(line.link));
  } catch {
    throw new Error("the remote's pairing link is not a URL");
  }
  const serverUrl = `http://127.0.0.1:${ports.server}`;
  const controlUrl = `http://127.0.0.1:${ports.control}`;
  const query = [...url.searchParams.keys()];
  const fragment = new URLSearchParams(url.hash.slice(1));
  const fragmentKeys = [...fragment.keys()];
  const control = url.searchParams.get("control");
  const token = fragment.get("token");
  const controlTicket = fragment.get("controlTicket");
  // An OpenBots there from before tickets puts its master token in the link: never open that.
  if (fragment.has("controlToken")) throw new Error("the remote's OpenBots puts its launcher token in the pairing link (an older version): update OpenBots there");
  const problems = [
    url.protocol === "http:" && url.hostname === "127.0.0.1" && Number(url.port) === ports.web && url.pathname === "/pair" ? null : "not this install's loopback /pair page",
    url.searchParams.get("host") === serverUrl ? null : "its server is not the reported one",
    control === null || control === controlUrl ? null : "its launcher API is not the reported one",
    query.every((key) => key === "host" || key === "control") && new Set(query).size === query.length ? null : "unexpected query parameters",
    fragmentKeys.every((key) => key === "token" || key === "controlTicket") && new Set(fragmentKeys).size === fragmentKeys.length ? null : "unexpected fragment parameters",
    token !== null && TOKEN.test(token) ? null : "no usable pairing code",
    (control === null) === (controlTicket === null) && (controlTicket === null || TOKEN.test(controlTicket)) ? null : "no usable launcher ticket",
  ].filter(Boolean);
  if (problems.length > 0) throw new Error(`the remote's pairing link is unexpected: ${problems.join("; ")}`);
  return {
    ports,
    serverUrl,
    controlUrl: control === null ? null : controlUrl,
    token,
    controlTicket,
    environmentId: typeof line.environmentId === "string" ? line.environmentId : null,
    version: typeof line.openbots === "string" ? line.openbots : null,
    home: typeof line.home === "string" ? line.home : null,
    expiresIn: typeof line.expiresIn === "string" ? line.expiresIn : "15m",
  };
}

/** The link for this computer's browser: the launcher's own shape (bin/openbots.mjs mintPairingLink). */
export function localLink(pairing) {
  const control = pairing.controlUrl === null ? { query: "", fragment: "" } : { query: `&control=${encodeURIComponent(pairing.controlUrl)}`, fragment: `&controlTicket=${pairing.controlTicket}` };
  return `http://127.0.0.1:${pairing.ports.web}/pair?host=${encodeURIComponent(pairing.serverUrl)}${control.query}#token=${pairing.token}${control.fragment}`;
}

/** Output from ssh or the remote, safe to print: the known secrets, T3's JSON keys and link parameters redacted. */
export function redact(text, secrets = []) {
  let out = String(text);
  for (const secret of secrets) if (typeof secret === "string" && secret.length >= 6) out = out.split(secret).join("[redacted]");
  out = out.replace(/("(?:access_token|bearerToken|credential|pairingToken|token|controlToken|controlTicket|link)"\s*:\s*")[^"]+(")/giu, "$1[redacted]$2");
  return out.replace(/((?:^|[#&?\s])(?:token|controlToken|controlTicket)=)[^&\s"']+/giu, "$1[redacted]");
}

/** The ports in `ports` (an object) that this computer's 127.0.0.1 can't bind now. */
export async function busyLocalPorts(ports) {
  const busy = [];
  for (const port of Object.values(ports)) {
    const free = await new Promise((resolve) => {
      const server = net.createServer();
      server.once("error", () => resolve(false));
      server.listen({ port, host: "127.0.0.1", exclusive: true }, () => server.close(() => resolve(true)));
    });
    if (!free) busy.push(port);
  }
  return busy;
}

/** One ssh run: `{ code, stdout, stderr }` (code null when it was killed: the timeout, or a stop). */
function runSsh(args, { stdin, timeoutMs = REMOTE_TIMEOUT_MS, spawnImpl, env, children }) {
  return new Promise((resolve) => {
    const child = spawnImpl("ssh", args, { stdio: ["pipe", "pipe", "pipe"], env });
    children.add(child);
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    const timer = setTimeout(() => child.kill("SIGTERM"), timeoutMs);
    child.once("error", (error) => {
      clearTimeout(timer);
      children.delete(child);
      resolve({ code: null, stdout, stderr: error.code === "ENOENT" ? "ssh: command not found" : String(error.message) });
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      children.delete(child);
      resolve({ code, stdout, stderr });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(stdin);
  });
}

/**
 * Ctrl-C in a terminal reaches ssh too (one process group), and its exit can be seen before this
 * process's own SIGINT: a moment's wait after any ssh ends, so a stop is never reported as a drop.
 */
const settle = () => new Promise((resolve) => setTimeout(resolve, 200));

const lastLines = (text, count = 4) =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-count)
    .join(" / ");

/** One plain line for a remote run that failed. */
function remoteFailure(target, result, secrets) {
  const stderr = redact(result.stderr, secrets);
  if (/openbots-connect: not-installed/.test(stderr)) return `OpenBots isn't installed on ${target} (no \`openbots\` command there): install it there once (\`curl -fsSL https://raw.githubusercontent.com/hrishikeshmane/open-bots/main/install.sh | sh\`), or pass --remote-home <its state folder>`;
  const noHome = stderr.match(/openbots-connect: no-home (.*)/);
  if (noHome) return `no OpenBots install at ${noHome[1].trim()} on ${target}: --remote-home names the install's state folder there (quote a ~ path: --remote-home '~/my-openbots')`;
  if (result.code === 255 || result.code === null) return `could not reach ${target} over ssh: ${lastLines(stderr) || "no answer"}`;
  return `OpenBots on ${target} did not answer (exit ${result.code}): ${lastLines(stderr) || "no output"}`;
}

async function fetchJson(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(2000), redirect: "error" });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

/**
 * Waits until the forwards reach the remote install that minted the pairing: the web app's
 * /openbots.json names its server, the server's environment id is the one `pair` reported. False
 * when the tunnel ended first or the time ran out.
 */
async function waitForTunnel(pairing, tunnel, { timeoutMs = READY_TIMEOUT_MS, stopped, slow = () => {} }) {
  const deadline = Date.now() + timeoutMs;
  const slowAt = Date.now() + SLOW_TUNNEL_MS;
  let toldSlow = false;
  while (Date.now() < deadline && tunnel.exitCode === null && tunnel.signalCode === null && !stopped()) {
    const web = await fetchJson(`http://127.0.0.1:${pairing.ports.web}/openbots.json`);
    if (web?.defaultServerUrl === pairing.serverUrl) {
      const environment = await fetchJson(`${pairing.serverUrl}/.well-known/t3/environment`);
      if (environment !== null && (pairing.environmentId === null || environment.environmentId === pairing.environmentId)) return true;
    }
    if (!toldSlow && Date.now() > slowAt) {
      toldSlow = true;
      slow();
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

/**
 * The command. `deps`: `qr(text)` (a terminal QR code; optional), `cli` (how to name the command in
 * hints), and for tests `env`, `platform`, `out`, `err`, `spawnImpl`, `signals`, `sleep`. Resolves the
 * exit code.
 */
export async function connectMain(argv, deps = {}) {
  const { qr = null, cli = "openbots connect", env = process.env, platform = process.platform, out = process.stdout, err = process.stderr, spawnImpl = spawn, signals = process } = deps;
  const say = (message) => out.write(`[openbots] ${message}\n`);
  const fail = (message) => {
    err.write(`[openbots] error: ${message}\n`);
    return 1;
  };
  let options;
  try {
    options = parseConnectArgs(argv);
  } catch (error) {
    // a usage mistake, as every other command says one: the word's line, exit 1
    err.write(failureText(`${error.message} (\`${cli} --help\` for the options)`, "USAGE").lines);
    return 1;
  }
  if (options.help) {
    out.write(`${CONNECT_USAGE(cli)}\n`);
    return 0;
  }
  const { target } = options;
  const launcher = options.print ? null : browserLauncher({ platform, env });
  if (launcher !== null && launcher.command === null) return fail(`no browser to open the link in (${launcher.reason}): \`${cli} ${target} --print\` prints it and a QR code instead`);

  const children = new Set();
  let stopping = false;
  let wake = () => {};
  const stop = () => {
    stopping = true;
    for (const child of children) child.kill("SIGTERM");
    wake();
  };
  const onSignal = () => stop();
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) signals.on(signal, onSignal);
  const sleep = deps.sleep ?? ((ms) => new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    wake = () => {
      clearTimeout(timer);
      resolve();
    };
  }));
  const ssh = { spawnImpl, env, children };
  let secrets = [];
  try {
    say(`connecting to ${target} (OpenBots starts there if it's stopped) …`);
    const first = await runSsh(sshExecArgs(target), { ...ssh, stdin: remoteScript({ mode: "pair", remoteHome: options.remoteHome }) });
    if (first.code !== 0) await settle();
    if (stopping) return 0;
    if (first.code !== 0) return fail(remoteFailure(target, first, []));
    let pairing;
    try {
      pairing = pairingFromRemote(parseRemoteOutput(first.stdout));
    } catch (error) {
      return fail(redact(error.message));
    }
    secrets = [pairing.token, pairing.controlTicket];
    const { ports } = pairing;
    say(`OpenBots ${pairing.version ?? "?"} on ${target}${pairing.home ? ` (${pairing.home})` : ""}: web app :${ports.web}, server :${ports.server}, launcher API :${ports.control}`);
    const portList = `${ports.web}, ${ports.server} and ${ports.control}`;
    const busy = await busyLocalPorts(ports);
    if (busy.length > 0) {
      return fail(`port ${busy.join(", ")} on this computer is taken, and the browser must reach the remote's ${portList} on the same numbers here (its origin checks): stop what holds ${busy.length === 1 ? "it" : "them"}, or another \`${cli}\`, then run this again`);
    }

    let firstRound = true;
    let attempt = 0;
    while (!stopping) {
      const tunnel = spawnImpl("ssh", tunnelArgs(target, ports), { stdio: ["ignore", "ignore", "pipe"], env });
      children.add(tunnel);
      let tunnelErr = "";
      tunnel.stderr?.on("data", (chunk) => (tunnelErr += chunk));
      const ended = new Promise((resolve) => {
        tunnel.once("error", (error) => {
          tunnelErr += error.code === "ENOENT" ? "ssh: command not found" : String(error.message);
          resolve();
        });
        tunnel.once("close", () => resolve());
      }).then(() => children.delete(tunnel));
      const ready = await waitForTunnel(pairing, tunnel, { stopped: () => stopping, slow: () => say("still opening the tunnel (ssh may be asking for your password) …") });
      if (stopping) break;
      if (ready && firstRound) {
        firstRound = false;
        say(`forwarding 127.0.0.1:${portList} to ${target} over ssh`);
        const link = localLink(pairing);
        if (launcher === null) {
          say(`open this link in a browser on this computer (one use, ${pairing.controlUrl === null ? `valid ${pairing.expiresIn}` : "within a minute"}):`);
          out.write(`${link}\n`);
          if (qr) out.write(`${await qr(link)}\n`);
        } else if (await openInBrowser(link, launcher.command, { spawnImpl, env })) {
          say(`opened a one-time pairing link in your browser (valid ${pairing.expiresIn})`);
        } else {
          say(`could not start ${launcher.command}: \`${cli} ${target} --print\` prints the link instead`);
        }
        say("connected. Ctrl-C disconnects (OpenBots keeps running there).");
      } else if (ready) {
        say("reconnected");
      } else {
        tunnel.kill("SIGTERM");
      }
      if (ready) attempt = 0;
      await ended;
      await settle();
      if (stopping) break;
      const why = lastLines(redact(tunnelErr, secrets), 2);
      if (firstRound) return fail(`the tunnel to ${target} did not come up${why ? `: ${why}` : ""}`);
      const delay = BACKOFF_SECONDS[Math.min(attempt, BACKOFF_SECONDS.length - 1)];
      attempt += 1;
      say(`connection lost${why ? ` (${why})` : ""}; reconnecting in ${delay} s`);
      await sleep(delay * 1000);
      if (stopping) break;
      // T3 re-checks before it rebuilds a tunnel: the remote install is started again if it stopped.
      const check = await runSsh(sshExecArgs(target), { ...ssh, stdin: remoteScript({ mode: "check", remoteHome: options.remoteHome }) });
      if (check.code !== 0) await settle();
      if (stopping) break;
      const status = check.code === 0 || check.code === 1 ? parseRemoteOutput(check.stdout) : null;
      if (status === null) {
        say(`still unreachable: ${remoteFailure(target, check, secrets)}`);
        continue;
      }
      const now = status.ports ?? {};
      if (now.web !== ports.web || now.t3 !== ports.server || now.control !== ports.control) {
        return fail(`OpenBots on ${target} now runs on other ports (web app :${now.web}, server :${now.t3}, launcher API :${now.control}): run \`${cli} ${target}\` again`);
      }
      const taken = await busyLocalPorts(ports);
      if (taken.length > 0) say(`port ${taken.join(", ")} on this computer is taken now; trying again`);
    }
    say(`disconnected; OpenBots keeps running on ${target}`);
    return 0;
  } finally {
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) signals.off(signal, onSignal);
    for (const child of children) child.kill("SIGTERM");
  }
}

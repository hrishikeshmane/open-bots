// A started, idle OpenBots server makes no outbound request but the lookup of this computer's own name
// (which this run's hosts file answers), with OpenBots open in a browser
// past the server's 5-minute provider refresh (QA v0.6 P1, privacy review M2 and L1;
// docs/guide/safety.md "What leaves your computer"). OFFLINE: the whole run is inside a user, network
// and mount namespace of its own (`unshare -Urnm`): only loopback, plus a dummy default route that
// drops every packet, and a tmpfs over the host resolver daemons' socket dirs (nscd, systemd-resolved,
// sssd, where they exist), so a name lookup can't reach the host's resolver either. What could still
// leave: a request handed to some other host daemon through its Unix socket (none of the server's
// paths do; the controls below cover the proxy, direct connects and lookups). Two detectors watch:
//
//   - a logging proxy on loopback, in every proxy variable with NODE_USE_ENV_PROXY=1 (Node's fetch
//     and the server's HTTP client honor it): each CONNECT or request is logged with its host and the
//     process that made it, and refused;
//   - a socket sampler (every 100 ms) over the namespace's /proc/net/{tcp,tcp6,udp,udp6}: any socket
//     with a remote address off loopback (a direct connect sits in SYN_SENT on the dummy route, a DNS
//     query on its UDP socket for the resolver's timeout), with the process that owns it.
//
// A private dev launcher (scratch OPEN_BOTS_DEV_DIR, the fake agent, claude-bots off) starts the
// pinned server from the download cache and serves the built bot-web (build it first); a headless
// Chrome opens it through a pairing link and stays on it for `--idle-s` (default 330: past T3's
// 5-minute provider refresh, which runs only while a client reports activity: T3's own web UI does,
// OpenBots doesn't; `checkedAt` is read before and after), then every provider's refresh is driven by
// RPC (what Set up and Re-check send) and watched too. Meanwhile the script reads the
// server's `/.well-known/t3/environment` every 15 s (what made the relay tracer send spans);
// stand-in `claude` and `codex` first on PATH log every run of a provider CLI. Checks: every URL the
// page asked for (Network.requestWillBeSent, WebSockets, failed loads) is on 127.0.0.1/localhost; no
// proxied request and no remote socket from any process, Chrome's included; provider CLIs only
// probed (`--version`, `--help`); the server's environment holds every SERVER_ENV switch; its
// settings.json has enableProviderUpdateChecks false. Controls, after the server stops: a fetch
// through the same proxy variables is logged with its host, a direct connect to 203.0.113.7
// (TEST-NET-3) is seen by the sampler, a page loading a font from a made-up external host fails the
// page check, and a lookup of a made-up name fails with the masked resolver dirs empty (and, with a
// resolver off loopback in resolv.conf, its query is seen on the dummy route). Then usage prices: New
// Bot, Edit, Import, a Bot's panel and its settings' usage page ask for no usage summary (no GitHub), Usage asks once, and a
// minute later neither asks again while prices can't be fetched.
//
//   node scripts/qa/server-offline-e2e.ts [--idle-s 330] [--port 4971] [--control-port 4972] [--proxy-port 4973] [--web-port 4974] [--keep]
//
// The namespace has its own ports, so none of these can meet the user's or the shared stack's; the
// usual refusals apply anyway.
import "../lib/privateHome.mjs";

import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { cacheDir } from "../../apps/openbots/src/compatFetch.mjs";
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";
import { SERVER_ENV } from "../../apps/openbots/src/runtime.mjs";
import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import type { ProviderView } from "../../packages/t3-adapter/src/types.ts";
import { removeState } from "./removeState.mjs";
import { realHome } from "../lib/ownHome.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const self = fileURLToPath(import.meta.url);
const { values } = parseArgs({
  options: {
    "idle-s": { type: "string", default: "330" },
    port: { type: "string", default: "4971" },
    "control-port": { type: "string", default: "4972" },
    "proxy-port": { type: "string", default: "4973" },
    "web-port": { type: "string", default: "4974" },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values.port!, values["control-port"]!, values["proxy-port"]!, values["web-port"]!]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's T3; 4773/4779/5174 the shared dev server)`);
}

const say = (text: string) => process.stdout.write(`${text}\n`);

// ---- outside: re-run this script in a network namespace of its own ----------------------------------
if (process.env.OPEN_BOTS_OFFLINE_E2E_INSIDE !== "1") {
  const probe = spawnSync("unshare", ["-Urnm", "true"], { encoding: "utf8" });
  if (probe.status !== 0) {
    say(`SKIP unshare -Urnm doesn't work here (${(probe.stderr || probe.error?.message || "").trim()}): this check needs a network namespace`);
    process.exit(2);
  }
  // The real download cache and the shared dev state's compat glibc and patchelf (read only), resolved
  // before the namespace (same HOME inside; root there is this user outside).
  const realLayout = resolveLayout({ dev: true, home: realHome() }) as { compatDir: string; toolsDir: string };
  const glibc = path.join(realLayout.compatDir, "glibc-bookworm-x64");
  const patchelfDir = fs.existsSync(realLayout.toolsDir) ? fs.readdirSync(realLayout.toolsDir).find((name) => name.startsWith("patchelf-")) : undefined;
  const patchelf = patchelfDir === undefined ? null : path.join(realLayout.toolsDir, patchelfDir, "bin", "patchelf");
  const child = spawnSync("unshare", ["-Urnm", process.execPath, self, ...process.argv.slice(2)], {
    stdio: "inherit",
    env: {
      ...process.env,
      OPEN_BOTS_OFFLINE_E2E_INSIDE: "1",
      OPEN_BOTS_CACHE_DIR: cacheDir(),
      ...(fs.existsSync(path.join(glibc, "ld-linux-x86-64.so.2")) ? { OPEN_BOTS_GLIBC_DIR: glibc } : {}),
      ...(patchelf !== null && fs.existsSync(patchelf) ? { OPEN_BOTS_PATCHELF: patchelf } : {}),
    },
  });
  process.exit(child.status ?? 1);
}

// ---- inside the namespace ------------------------------------------------------------------------------
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail).slice(0, 1500)}`}`);
};

// The host's resolver daemons are reached through Unix sockets on the shared filesystem (glibc asks
// nscd before resolv.conf): each one's socket dir gets an empty tmpfs in this mount namespace.
const RESOLVER_SOCKET_DIRS = ["/run/nscd", "/var/run/nscd", "/run/systemd/resolve", "/var/lib/sss/pipes"];
// The nameservers the host names, read before the masking: on systemd-resolved hosts (Ubuntu, a
// GitHub runner) /etc/resolv.conf is a link into /run/systemd/resolve, which the mask empties.
const hostNameservers = (() => {
  try {
    return fs.readFileSync("/etc/resolv.conf", "utf8").split("\n").map((line) => /^nameserver\s+(\S+)/.exec(line.trim())?.[1]).filter((server): server is string => server !== undefined);
  } catch {
    return [];
  }
})();
const masked = [...new Set(RESOLVER_SOCKET_DIRS.filter((dir) => fs.existsSync(dir)).map((dir) => fs.realpathSync(dir)))];
for (const dir of masked) {
  const result = spawnSync("mount", ["-t", "tmpfs", "-o", "size=64k,mode=755", "tmpfs", dir], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`could not mask the resolver socket dir ${dir}: ${result.stderr.trim()}`);
}
say(`resolver socket dirs masked: ${masked.length === 0 ? "none found" : masked.join(", ")}`);

// From v0.1.18 the server looks up this computer's own name each time an app connects (its list of ways
// to open this machine from another, RemoteOpenTargets.ts), and no setting stops it. Where /etc/hosts
// doesn't hold the name, that question goes to the network's DNS server (safety.md says so). Here the
// name is in a hosts file of this namespace, so any lookup still seen below is of another name.
{
  const hosts = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "offline-hosts-")), "hosts");
  fs.writeFileSync(hosts, `127.0.0.1 localhost ${os.hostname()}\n::1 localhost ${os.hostname()}\n`);
  const result = spawnSync("mount", ["--bind", hosts, "/etc/hosts"], { encoding: "utf8" });
  // The mount keeps the file itself; its folder needn't stay.
  fs.rmSync(path.dirname(hosts), { recursive: true, force: true });
  if (result.status !== 0) throw new Error(`could not give the namespace its own /etc/hosts: ${result.stderr.trim()}`);
}

function ip(...args: Array<string>) {
  const result = spawnSync("ip", args, { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`ip ${args.join(" ")}: ${result.stderr.trim()}`);
}
ip("link", "set", "lo", "up");
ip("link", "add", "dummy0", "type", "dummy");
ip("link", "set", "dummy0", "up");
ip("addr", "add", "10.255.255.1/32", "dev", "dummy0");
ip("route", "add", "default", "dev", "dummy0");
ip("-6", "addr", "add", "fd00::1/128", "dev", "dummy0");
ip("-6", "route", "add", "default", "dev", "dummy0");

// Who owns a socket (by inode): a process of this network namespace, "<pid> <comm>".
const ourNetns = fs.readlinkSync("/proc/self/ns/net");
function ownerOf(inode: string): string {
  const link = `socket:[${inode}]`;
  for (const pid of fs.readdirSync("/proc").filter((name) => /^\d+$/.test(name))) {
    try {
      if (fs.readlinkSync(`/proc/${pid}/ns/net`) !== ourNetns) continue;
      for (const fd of fs.readdirSync(`/proc/${pid}/fd`)) {
        if (fs.readlinkSync(`/proc/${pid}/fd/${fd}`) === link) {
          // The program and the script it runs (`node …/executor.mjs`): which part of OpenBots asked.
          const argv = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").filter(Boolean);
          return [pid, path.basename(argv[0] ?? ""), ...(argv[1] ? [argv[1]] : [])].join(" ");
        }
      }
    } catch {
      // gone, or not ours
    }
  }
  return "unknown";
}
/** The page's URLs that leave this machine: any http(s)/ws(s) host but 127.0.0.1, localhost, [::1] (data:, blob: and about: stay); a failed load with no URL counts too. */
type PageReport = { error?: string; evals?: Array<unknown>; pageErrors?: Array<unknown>; requests?: Array<string>; failedRequestUrls?: Array<{ url: string | null; error: string }> };
function offMachine(report: PageReport | null): Array<string> {
  if (report === null || report.requests === undefined) return ["no request record"];
  const out = new Set<string>();
  for (const url of [...report.requests, ...(report.failedRequestUrls ?? []).map((entry) => entry.url)]) {
    if (url === null) {
      out.add("a failed load without a URL");
      continue;
    }
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      out.add(url);
      continue;
    }
    if (!["http:", "https:", "ws:", "wss:"].includes(parsed.protocol)) continue;
    if (!["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname)) out.add(url);
  }
  return [...out];
}
const parseReport = (stdout: string): PageReport | null => {
  try {
    return JSON.parse(stdout) as PageReport;
  } catch {
    return null;
  }
};
/** The process on the other end of a loopback connection to the proxy, by the client's port. */
function proxyClient(clientPort: number): string {
  const port = clientPort.toString(16).toUpperCase().padStart(4, "0");
  const proxyPort = Number(values["proxy-port"]).toString(16).toUpperCase().padStart(4, "0");
  for (const proto of ["tcp", "tcp6"]) {
    for (const line of fs.readFileSync(`/proc/net/${proto}`, "utf8").split("\n").slice(1)) {
      const fields = line.trim().split(/\s+/);
      if (fields[1]?.endsWith(`:${port}`) && fields[2]?.endsWith(`:${proxyPort}`)) return ownerOf(fields[9]!);
    }
  }
  return "unknown";
}

/**
 * A provider CLI run that is a probe, not a session: `--version`, a `--help`, or the Codex sandbox
 * trial (control/codexBotsConfig.mjs `codexSandboxTrial`: `codex sandbox -P openbots … -C <empty
 * temp dir> -- true`, which proves Codex's sandbox starts; it runs `true` and reaches nothing), or
 * the server's Claude capabilities probe (T3 ClaudeProvider `buildClaudeCapabilitiesProbeQueryOptions`:
 * slash-command discovery with no prompt, no tools, hooks off, nothing saved).
 */
const isProbe = (line: string) => / --version$| --help$/.test(line) || /^codex sandbox -P openbots (?:-c \S+ )*-C \S*openbots-codex-trial-\S+ -- true$/.test(line) || /^claude --output-format stream-json --verbose --input-format stream-json --setting-sources=\S+ --strict-mcp-config --no-session-persistence --settings \{\\?"disableAllHooks\\?":true\}$/.test(line);
/** The launcher reading Executor's app catalog or icons (control/executor.mjs DEFAULT_CATALOG_URL, executorIcons.mjs). */
const isCatalogRead = (entry: { readonly what: string }) => entry.what === "CONNECT catalog.executor.sh:443";

// The logging proxy: every request it sees, refused.
type ProxyEntry = { readonly at: string; readonly what: string; readonly owner: string };
let proxyLog: Array<ProxyEntry> = [];
const proxy = http.createServer((request, response) => {
  proxyLog.push({ at: new Date().toISOString(), what: `${request.method} ${request.url}`, owner: proxyClient(request.socket.remotePort ?? 0) });
  response.writeHead(403).end();
});
proxy.on("connect", (request, socket) => {
  proxyLog.push({ at: new Date().toISOString(), what: `CONNECT ${request.url}`, owner: proxyClient(request.socket.remotePort ?? 0) });
  socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
});
await new Promise<void>((resolve) => proxy.listen(Number(values["proxy-port"]), "127.0.0.1", resolve));
const proxyUrl = `http://127.0.0.1:${values["proxy-port"]}`;

// The socket sampler: remote addresses off loopback, from /proc/net (this namespace's).
type Remote = { readonly at: string; readonly proto: string; readonly remote: string; readonly state: string; readonly owner: string };
let remotes: Array<Remote> = [];
const seenRemotes = new Set<string>();
const hex4 = (text: string) => text.match(/../g)!.reverse().map((byte) => parseInt(byte, 16)).join(".");
function hex6(text: string) {
  // /proc/net/tcp6: four 32-bit words, each in host (little-endian) order.
  const words = text.match(/.{8}/g)!.map((word) => word.match(/../g)!.reverse().join(""));
  return words.join("").match(/.{4}/g)!.map((group) => group.replace(/^0+(?=.)/, "")).join(":");
}
function offLoopback(proto: string, address: string) {
  const [host, port] = address.split(":");
  if (/^0+$/.test(host!) && /^0+$/.test(port!)) return null;
  if (proto.endsWith("6")) {
    const text = hex6(host!);
    if (/^(0:){7}1$/.test(text) || /^(0:){7}0$/.test(text)) return null;
    if (/^0:0:0:0:0:ffff:/.test(text) && hex4(host!.slice(24)).startsWith("127.")) return null;
    return `[${text}]:${parseInt(port!, 16)}`;
  }
  const text = hex4(host!);
  if (text.startsWith("127.") || text === "0.0.0.0") return null;
  return `${text}:${parseInt(port!, 16)}`;
}
const sampler = setInterval(() => {
  for (const proto of ["tcp", "tcp6", "udp", "udp6"]) {
    let lines: Array<string>;
    try {
      lines = fs.readFileSync(`/proc/net/${proto}`, "utf8").split("\n").slice(1);
    } catch {
      continue;
    }
    for (const line of lines) {
      const fields = line.trim().split(/\s+/);
      if (fields.length < 4) continue;
      const remote = offLoopback(proto, fields[2]!);
      if (remote === null) continue;
      const key = `${proto} ${remote} ${fields[9] ?? ""}`;
      if (seenRemotes.has(key)) continue;
      seenRemotes.add(key);
      remotes.push({ at: new Date().toISOString(), proto, remote, state: fields[3]!, owner: ownerOf(fields[9] ?? "") });
    }
  }
}, 100);

const run = (command: string, args: ReadonlyArray<string>, options: { env: NodeJS.ProcessEnv; cwd?: string; timeoutMs?: number }) =>
  new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) => {
    const child = spawn(command, args, { env: options.env, cwd: options.cwd, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    const timer = setTimeout(() => child.kill("SIGKILL"), options.timeoutMs ?? 180_000);
    child.on("close", (status) => {
      clearTimeout(timer);
      resolve({ status, stdout, stderr });
    });
  });

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-offline-e2e-")));
const state = path.join(root, "state");
// Stand-in provider CLIs first on PATH: a host's own `claude` or `codex` (a vendor wrapper may report
// its own telemetry on every `--version`) is the provider's traffic, not the server's. Each logs how
// it was run: only probes, no session, while nothing runs a Bot.
const standIns = path.join(root, "bin");
const standInLog = path.join(root, "provider-cli.log");
fs.mkdirSync(standIns);
for (const [name, version] of [["claude", "2.1.296 (Claude Code)"], ["codex", "codex-cli 0.200.0"]] as const) {
  fs.writeFileSync(path.join(standIns, name), `#!/bin/sh\nprintf '%s %s\\n' ${name} "$*" >> ${JSON.stringify(standInLog)}\necho ${JSON.stringify(version)}\n`, { mode: 0o755 });
}
const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${standIns}:${process.env.PATH ?? "/usr/bin:/bin"}` };
for (const name of ["OPEN_BOTS_T3_HOME", "OPEN_BOTS_SERVER_HOME", "OPEN_BOTS_T3_PORT", "OPEN_BOTS_HOME", "OPEN_BOTS_OFFLINE_E2E_INSIDE", "CLAUDE_CONFIG_DIR", "CODEX_HOME"]) delete env[name];
Object.assign(env, {
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: state,
  // browser.mjs: Chrome runs without its own sandbox only here, in this user namespace.
  OPEN_BOTS_QA_USERNS: "1",
  OPEN_BOTS_SERVER_PORT: values.port!,
  OPEN_BOTS_CONTROL_PORT: values["control-port"]!,
  NODE_USE_ENV_PROXY: "1",
  HTTPS_PROXY: proxyUrl,
  HTTP_PROXY: proxyUrl,
  ALL_PROXY: proxyUrl,
  https_proxy: proxyUrl,
  http_proxy: proxyUrl,
  all_proxy: proxyUrl,
  NO_PROXY: "127.0.0.1,localhost,::1",
  no_proxy: "127.0.0.1,localhost,::1",
});
const serverArgs = ["--port", values.port!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!];
const openbots = (...args: Array<string>) => run(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { env, cwd: root });
const t3Url = `http://127.0.0.1:${values.port}`;
const idleMs = Math.max(30, Number(values["idle-s"])) * 1000;
const SCOPES = ["orchestration:read", "orchestration:operate", "providers:manage"];
let bearer: string | null = null;
async function t3() {
  if (bearer === null) {
    const minted = await openbots("token", "--json", ...SCOPES.flatMap((scope) => ["--scope", scope]));
    bearer = (JSON.parse(minted.stdout) as { token: string }).token;
  }
  return { url: t3Url, token: bearer };
}
const providers = async () => (await withT3Script(await t3(), (client) => client.providers)) as ReadonlyArray<ProviderView>;
const checkedAt = (list: ReadonlyArray<ProviderView>) => new Map(list.map((provider) => [provider.instanceId, provider.checkedAt ?? null]));

let exitCode = 0;
let started = false;
try {
  say(`network namespace of its own; proxy ${proxyUrl}; private server :${values.port}, control :${values["control-port"]}; scratch ${root}`);
  const start = await openbots("start", ...serverArgs);
  started = start.status === 0;
  if (!started) throw new Error(`openbots start failed (${start.status}): ${(start.stderr || start.stdout).trim().split("\n").slice(-6).join(" | ")}`);
  // OpenBots open in a browser for the whole idle time (a client's activity is what runs the
  // provider refresh): the built bot-web, paired through a link as a person would.
  const pair = await openbots("pair", "--web-port", values["web-port"]!);
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(pair.stdout)?.[0];
  if (!link) throw new Error(`no pairing link: ${(pair.stderr || pair.stdout).trim()}`);
  const before = checkedAt(await providers());
  const stepsFile = path.join(root, "browser-steps.json");
  fs.writeFileSync(stepsFile, JSON.stringify([{ goto: link }, { waitFor: "[data-testid=app-shell]" }, { sleep: Math.max(0, idleMs - 20_000) }, { eval: "document.querySelector('[data-testid=app-shell]') !== null" }]), { mode: 0o600 });
  const browser = run(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--steps", stepsFile, "--timeout", "60000", "--record-requests"], { env, timeoutMs: idleMs + 180_000 });
  say(`started; OpenBots open in a headless Chrome; idle for ${idleMs / 1000} s, reading ${t3Url}/.well-known/t3/environment every 15 s`);
  const until = Date.now() + idleMs;
  let reads = 0;
  while (Date.now() < until) {
    try {
      const response = await fetch(`${t3Url}/.well-known/t3/environment`, { signal: AbortSignal.timeout(3000) });
      if (response.ok) reads += 1;
      await response.arrayBuffer();
    } catch {
      // counted below
    }
    await sleep(Math.min(15_000, Math.max(0, until - Date.now())));
  }
  check("the server answered its environment descriptor while idle (the reads that sent relay traces before)", reads >= Math.floor(idleMs / 15_000) - 1, { reads });
  const browsed = await browser;
  const report = parseReport(browsed.stdout);
  check("OpenBots stayed open in the browser the whole time, with no page error", report !== null && !report.error && report.evals?.at(-1) === true && (report.pageErrors ?? []).length === 0, report ?? browsed.stderr.slice(-400));
  const pageOff = offMachine(report);
  check(`every URL the page asked for is this machine's (${report?.requests?.length ?? 0} URLs: requests, WebSockets, failed loads)`, pageOff.length === 0, pageOff);
  const after = checkedAt(await providers());
  const refreshed = [...after].filter(([id, at]) => at !== null && before.get(id) !== at && Date.parse(at) > Date.parse(before.get(id) ?? "1970-01-01"));
  // The server refreshes providers every 5 minutes only while a client reports activity for them,
  // which T3's own web UI does (apps/web backgroundActivityReporter.ts) and OpenBots doesn't: with
  // OpenBots open nothing moves by itself (measured here). The refresh a person causes (Set up,
  // Re-check, signing Bots in) is the same RPC: driven here for every instance, and watched.
  say(`     provider refresh by itself while OpenBots was open: ${refreshed.length === 0 ? "none (OpenBots reports no client activity)" : refreshed.map(([id]) => id).join(", ")}`);
  for (const id of after.keys()) await withT3Script(await t3(), (client) => client.refreshProvider(id));
  await sleep(15_000);
  const driven = checkedAt(await providers());
  const moved = [...driven].filter(([id, at]) => at !== null && at !== after.get(id));
  check("a provider refresh, driven by RPC as Set up and Re-check do, ran (checkedAt moved)", moved.length > 0, { after: [...after], driven: [...driven] });

  // What the server runs with: its environment and its settings.json.
  const runState = JSON.parse(fs.readFileSync(path.join(state, "run", "state.json"), "utf8")) as { t3Pid?: number };
  const environ = runState.t3Pid ? fs.readFileSync(`/proc/${runState.t3Pid}/environ`, "utf8").split("\0") : [];
  const missing = Object.entries(SERVER_ENV).filter(([name, value]) => !environ.includes(`${name}=${value}`)).map(([name]) => name);
  check("the server's environment holds every switch OpenBots sets (runtime.mjs SERVER_ENV)", environ.length > 0 && missing.length === 0, { missing });
  check("the server got the proxy variables (so a proxied request of its would be logged)", environ.includes(`HTTPS_PROXY=${proxyUrl}`) && environ.includes("NODE_USE_ENV_PROXY=1"));
  const settingsFile = fs.readdirSync(state).map((name) => path.join(state, name, "userdata", "settings.json")).find((file) => fs.existsSync(file));
  const settings = settingsFile ? (JSON.parse(fs.readFileSync(settingsFile, "utf8")) as { enableProviderUpdateChecks?: boolean }) : null;
  check("its settings.json turns provider update checks off (the model manifest from GitHub, the CLIs' versions from npm)", settings?.enableProviderUpdateChecks === false, { settingsFile, value: settings?.enableProviderUpdateChecks });

  const cliRuns = fs.existsSync(standInLog) ? fs.readFileSync(standInLog, "utf8").trim().split("\n").filter(Boolean) : [];
  say(`     provider CLIs run while idle (stand-ins): ${cliRuns.length === 0 ? "none" : [...new Set(cliRuns)].join("; ")}`);
  check("no provider CLI ran a session while no Bot ran (probes only: --version, a --help, the Codex sandbox trial)", cliRuns.every(isProbe), cliRuns);
  // The one thing a started OpenBots fetches by itself (docs/dev/rules.md, safety.md "What leaves
  // your computer"): with apps on, the launcher reads Executor's app catalog and icons from catalog.executor.sh, each
  // time OpenBots lists apps (at start, and on app pages and Bot chats). Nothing else.
  const idleOff = proxyLog.filter((entry) => !isCatalogRead(entry));
  check("a started, idle server, the launcher and OpenBots in a browser made no proxied request but the app catalog: Axiom, GitHub, npm, PostHog… (Chrome's own included)", idleOff.length === 0, idleOff);
  say(`     proxied while idle: ${proxyLog.length - idleOff.length} app catalog read(s) (${[...new Set(proxyLog.filter(isCatalogRead).map((entry) => entry.owner))].join("; ") || "none"})`);
  check("…and no process (Chrome's included) opened a socket to any address off this machine (direct connects, DNS)", remotes.length === 0, remotes);

  // Usage prices (safety.md: "when you open Usage, … at most once a day"; QA MVP P2): the server
  // fetches LiteLLM's price list from GitHub on each usage summary when its copy is missing or a day
  // old, and retries a minute after a failure. New Bot, Edit, Import and a Bot's panel (More open)
  // ask for none; opening Usage asks once (the control: it tries GitHub, refused here); a minute
  // later (past the server's retry floor) Usage and those pages again ask for none.
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(state, "control", "token"), "utf8").trim() });
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);
  const slug = "offline-scout";
  const workspaceRoot = path.join(listing.value.root, slug);
  await control.createBotFolder(slug);
  const spec = { specVersion: 1, id: slug, version: "1.0.0", name: "Offline Scout", description: "Finds what you need to know.", avatar: { shape: "squircle", color: "#e8590c" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa server-offline" } };
  const botJson = `${JSON.stringify(spec, null, 2)}\n`;
  const FAKE = { instanceId: "fake", model: "default" };
  // The scripts' default scopes (files, projects, threads): what quiet-e2e seeds its Bots with.
  const seeder = { url: t3Url, token: (JSON.parse((await openbots("token", "--json", "--fresh")).stdout) as { token: string }).token };
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const projectId = await withT3Script(seeder, (client) => client.ensureProject({ workspaceRoot, title: spec.name }));
  await withT3Script(seeder, (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
  const homeThreadId = await withT3Script(seeder, (client) => client.launchThread({ projectId, title: spec.name, model: FAKE, runtimeMode: "approval-required" }));
  const botState = { ...(botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
  const saved = await control.putBotState(slug, botState as never, { create: true });
  if (!saved.ok) throw new Error(`BotState ${slug}: ${saved.error}`);
  const web = `http://127.0.0.1:${values["web-port"]}`;
  const repair = await openbots("pair", "--web-port", values["web-port"]!);
  const relink = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(repair.stdout)?.[0];
  if (!relink) throw new Error(`no pairing link: ${(repair.stderr || repair.stdout).trim()}`);
  const pages = [
    { goto: `${web}/bots/new` },
    { waitFor: "[data-testid=template-tiles]" },
    { sleep: 3000 },
    // The old Edit page's address opens the Bot panel at its Advanced tab (features/details/panelNav.ts `placeOfSection`).
    { goto: `${web}/bots/${slug}/edit` },
    { waitFor: "[data-testid=details-pane] [data-testid=bot-panel-tabs]" },
    { sleep: 3000 },
    { goto: `${web}/bots/import` },
    { sleep: 3000 },
    { goto: `${web}/bots/${slug}` },
    { waitFor: "[data-testid=chat-header]" },
    { sleep: 2000 },
    // The visible panel toggle (the home chat's pill; a side chat's or the phone header's toggle may be in
    // the DOM too, hidden at 1440); the second pass finds the panel open. Its tabs show once the
    // panel is open (its safety foot and Permissions row went with the panel's redesign).
    { eval: "(() => { const toggle = [...document.querySelectorAll('[data-testid=chat-pill-toggle], [data-testid=details-toggle]')].find((element) => element.getClientRects().length > 0); if (toggle && !document.querySelector('[data-testid=details-pane] [data-testid=bot-panel-tabs]')) toggle.click(); return null; })()" },
    { waitFor: "[data-testid=details-pane] [data-testid=bot-panel-tabs]" },
    { sleep: 3000 },
    // Its usage is the Bot panel's Notifications page (the old `section=usage` link opens it): that page asks for no summary either.
    { goto: `${web}/bots/${slug}/edit?section=usage` },
    { waitFor: "[data-testid=bot-panel-subpage][data-page=notifications] [data-testid=details-usage]" },
    { sleep: 3000 },
  ];
  // Usage is the plan card under Claude in Settings › Models and usage (the account menu has none since 2026-10-20).
  const usage = [{ goto: `${web}/settings#providers` }, { waitFor: "[data-testid=plan-card]" }, { sleep: 5000 }];
  const mark = { eval: "Date.now()" };
  // From v0.1.18 the server asks for prices only while some provider's usage may be read (`usageAccess`, which
  // Set up gives claude-bots). No Bot provider is set up here, so the fake one is given it; the server watches the file.
  if (settingsFile === undefined) throw new Error("no server settings.json in this run's state");
  const open = JSON.parse(fs.readFileSync(settingsFile, "utf8")) as { providerInstances: Record<string, Record<string, unknown>> };
  if (open.providerInstances["fake"] === undefined) throw new Error("no fake provider in this run's settings.json");
  open.providerInstances["fake"]["usageAccess"] = "allowed";
  fs.writeFileSync(`${settingsFile}.e2e`, JSON.stringify(open, null, 2), { mode: 0o600 });
  fs.renameSync(`${settingsFile}.e2e`, settingsFile);
  await sleep(2000);
  const priceSteps = path.join(root, "price-steps.json");
  fs.writeFileSync(priceSteps, JSON.stringify([{ goto: relink }, { waitFor: "[data-testid=app-shell]" }, mark, ...pages, mark, ...usage, mark, { sleep: 65_000 }, mark, ...usage, ...pages, mark]), { mode: 0o600 });
  proxyLog = [];
  const priced = await run(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--steps", priceSteps, "--timeout", "60000", "--record-requests"], { env, timeoutMs: 300_000 });
  const priceReport = parseReport(priced.stdout);
  const marks = (priceReport?.evals ?? []).filter((value): value is number => typeof value === "number");
  check("the price pages ran: New Bot, Edit, Import, a Bot's panel, its settings' usage page, Usage twice", !priceReport?.error && marks.length === 5, { error: priceReport?.error ?? priced.stderr.slice(-400), evals: priceReport?.evals });
  const github = (from: number, to: number) => proxyLog.filter((entry) => /github/i.test(entry.what) && Date.parse(entry.at) >= from && Date.parse(entry.at) < to);
  if (marks.length === 5) {
    const [start, paged, used, waited, again] = marks as [number, number, number, number, number];
    check("New Bot, Edit, Import, the Bot panel and its settings' usage page ask the server for no usage summary: no price fetch from GitHub", github(start, paged).length === 0, github(start, paged));
    check("control: opening Usage asks once, and the server tries GitHub for prices (refused here)", github(paged, used).length > 0, proxyLog);
    check("a minute later (past the server's retry floor), Usage and those pages again: no retry while prices can't be fetched", github(waited, again + 1_000).length === 0, github(waited, again + 1_000));
  }
  const offPrices = proxyLog.filter((entry) => !/github/i.test(entry.what) && !isCatalogRead(entry));
  check("…and nothing else was proxied while the pages ran", offPrices.length === 0, offPrices);

  const stop = await openbots("stop");
  started = false;
  check("the private server stops", stop.status === 0, stop.stderr.trim());

  // Controls: each detector sees what it should, in this same namespace.
  proxyLog = [];
  remotes = [];
  seenRemotes.clear();
  const proxied = await run(process.execPath, ["-e", "fetch('https://registry.npmjs.org/openbots', { signal: AbortSignal.timeout(5000) }).then((r) => console.log(r.status), (e) => console.log(String(e.cause ?? e)))"], { env, timeoutMs: 20_000 });
  check("control: a fetch with the same proxy variables is logged with its host", proxyLog.some((entry) => entry.what === "CONNECT registry.npmjs.org:443"), { proxyLog, out: proxied.stdout.trim() });
  await run(process.execPath, ["-e", "const s = require('node:net').connect(443, '203.0.113.7'); s.on('error', () => {}); setTimeout(() => process.exit(0), 1500)"], { env, timeoutMs: 20_000 });
  check("control: a direct connect off this machine is seen by the sampler, with its process", remotes.some((entry) => entry.remote === "203.0.113.7:443" && /node/.test(entry.owner)), remotes);
  // The page check catches what it should: a page with a font from a made-up external host.
  const fontPage = `data:text/html,${encodeURIComponent("<style>@font-face{font-family:x;src:url(https://fonts.openbots-offline-e2e.invalid/x.woff2)}body{font-family:x}</style><body>text</body>")}`;
  const fontSteps = path.join(root, "font-steps.json");
  fs.writeFileSync(fontSteps, JSON.stringify([{ goto: fontPage }, { sleep: 3000 }]), { mode: 0o600 });
  const fontRun = await run(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--steps", fontSteps, "--timeout", "30000", "--record-requests"], { env, timeoutMs: 120_000 });
  const fontOff = offMachine(parseReport(fontRun.stdout));
  check("control: a page loading a font from a made-up external host fails the page check", fontOff.some((url) => url.startsWith("https://fonts.openbots-offline-e2e.invalid/")), { fontOff, out: fontRun.stdout.slice(-400) });
  // A lookup can't reach the host's resolver (nscd's socket is masked) or a nameserver (the dummy route).
  remotes = [];
  seenRemotes.clear();
  const lookup = await run(process.execPath, ["-e", "require('node:dns').lookup('openbots-offline-e2e.invalid', (error, address) => { console.log(error ? 'failed ' + error.code : 'resolved ' + address); setTimeout(() => process.exit(0), 300); })"], { env, timeoutMs: 60_000 });
  const notEmpty = masked.filter((dir) => fs.readdirSync(dir).length > 0);
  check(`control: the masked resolver dirs are empty here (${masked.join(", ") || "none on this host"})`, notEmpty.length === 0, notEmpty);
  check("control: a name lookup fails (no resolver reachable from the namespace)", /^failed /.test(lookup.stdout.trim()), lookup.stdout.trim() || lookup.stderr.trim());
  const offLoopbackServers = hostNameservers.filter((server) => !/^127\.|^::1$/.test(server));
  if (offLoopbackServers.length > 0) check(`control: its query to ${offLoopbackServers[0]} is seen by the sampler (and dropped on the dummy route)`, remotes.some((entry) => entry.proto.startsWith("udp") && entry.remote.endsWith(":53")), remotes);
} catch (error) {
  say(`FAIL ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  exitCode = 1;
} finally {
  if (started) {
    const stop = await openbots("stop");
    if (stop.status !== 0) say(`could not stop the private server: ${stop.stderr.trim()}`);
  }
  clearInterval(sampler);
  proxy.close();
  if (values.keep) say(`kept ${root}`);
  else removeState(root);
}
const failed = checks.filter((entry) => !entry.ok);
say(`\n${checks.length - failed.length}/${checks.length} checks passed`);
process.exit(exitCode !== 0 || failed.length > 0 ? 1 : 0);

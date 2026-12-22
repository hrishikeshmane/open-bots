#!/usr/bin/env node
// OpenBots' T3, and every claude-bots process it starts, run with the dedicated $HOME
// (<state>/home, FOUNDATION.md §11h), and nothing of the user's REAL home changes on their account:
// private throwaway T3s (this checkout's launcher, scratch state dirs, their own ports; the shared
// :4773 is never touched) with the REAL $HOME, as the launcher runs in production. No model call:
// T3's status probe of claude-bots (Claude's initialization, never a prompt) and the Bedrock
// credential helper's answer checked with STS GetCallerIdentity; no Bot turn.
//
//   A. dev --with-claude, the `claude` on PATH (a wrapper or not): T3 and every claude/codex process it starts
//      run with HOME=<state>/home and their own CLAUDE_CONFIG_DIR; claude-bots is ready and
//      authenticated; the wrapper's state and Claude's cache land in the dedicated home; the bots
//      settings' `awsCredentialExport`, run as Claude runs it (T3's environment plus the instance's),
//      vends credentials for the same identity as from the real home; no process of the run holds a
//      file of the real home's sensitive paths open;
//   B. prod (no --dev), the same in ~/.openbots-style state: T3's HOME and claude-bots' probe;
//   C. a plain user: prod, the native `claude` (Claude's own installer) first on PATH, no
//      Bedrock, the owner's own Claude Code login (a placeholder OAuth file in a scratch
//      CLAUDE_CONFIG_DIR the launcher runs with; every outbound connection of the instance goes to
//      a closed local proxy): `start` works and T3 reports the Bots signed in with it;
//   the REAL home: `~/.claude`, `~/.claude.json`, `~/.codex`, `~/.mcp.json`, every
//   `$OPEN_BOTS_SECRET_DIRS` entry, `~/.cache/claude-cli-nodejs` compared by size and mtime
//   (and their direct entries) before and after, read only. This machine runs other Claude sessions
//   (yours, other agents'), which write some of those as the run goes: a change counts against the
//   run when its name carries the run's scratch id (Claude's per-folder keys do) or a process of the
//   run had the path open; the rest are listed as other writers.
//
//   node scripts/qa/t3-dedicated-home-e2e.ts [--port-base 4851] [--skip-prod] [--skip-native] [--keep]
import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { BOTS_PROVIDER_INSTANCE_ID, botsProviderInstanceConfig } from "../../packages/t3-adapter/src/botsInstance.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import type { ProviderView } from "../../packages/t3-adapter/src/types.ts";
import { HOST_SECRET_DIRS, HOST_SECRET_FILES } from "../../apps/openbots/src/control/config.mjs";
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "port-base": { type: "string", default: "4851" },
    "skip-prod": { type: "boolean", default: false },
    "skip-native": { type: "boolean", default: false },
    keep: { type: "boolean", default: false },
  },
});
const portBase = Number(values["port-base"]);
for (const port of [portBase, portBase + 1, portBase + 2, portBase + 3, portBase + 4, portBase + 5]) {
  if ([3773, 3774, 4773, 4779, 5174].includes(port)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's T3; 4773/4779/5174 the shared dev server)`);
}

const say = (text: string) => process.stdout.write(`${text}\n`);
const note = (text: string) => say(`     ${text}`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail).slice(0, 900)}`}`);
};

const realHome = os.homedir();
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "t3-home-")));
fs.chmodSync(root, 0o700);
/** The run's scratch id: Claude's per-folder keys (`-tmp-t3-home-XXXXXX-…`) carry it. */
const scratchId = path.basename(root);
const insideRoot = (value: string | undefined | null) => typeof value === "string" && (value === root || value.startsWith(`${root}/`));

// ---- the real home's sensitive paths: metadata only ---------------------------------------------------
const SENSITIVE = [".claude", ".claude.json", ".codex", ".mcp.json", ...(process.env.OPEN_BOTS_SECRET_DIRS ?? "").split(path.delimiter).filter((rel) => rel !== "" && !path.isAbsolute(rel)), ".cache/claude-cli-nodejs"];
const sensitiveRoots = SENSITIVE.flatMap((rel) => {
  const typed = path.join(realHome, rel);
  let real = typed;
  try {
    real = fs.realpathSync(typed);
  } catch {
    // missing: compared as missing
  }
  return [...new Set([typed, real])];
});
const underSensitive = (file: string) => sensitiveRoots.some((dir) => file === dir || file.startsWith(`${dir}/`));
type Meta = { readonly kind: string; readonly size: number; readonly mtimeMs: number };
function snapshotReal(): Map<string, Meta> {
  const out = new Map<string, Meta>();
  const meta = (file: string): Meta | null => {
    try {
      const stat = fs.lstatSync(file);
      return { kind: stat.isDirectory() ? "dir" : stat.isSymbolicLink() ? "link" : stat.isFile() ? "file" : "other", size: stat.size, mtimeMs: stat.mtimeMs };
    } catch {
      return null;
    }
  };
  for (const rel of SENSITIVE) {
    const top = path.join(realHome, rel);
    const self = meta(top);
    out.set(rel, self ?? { kind: "missing", size: 0, mtimeMs: 0 });
    if (self?.kind !== "dir") continue;
    for (const name of fs.readdirSync(top)) {
      const child = meta(path.join(top, name));
      if (child) out.set(path.join(rel, name), child);
    }
  }
  return out;
}
const realBefore = snapshotReal();
// Every path the bots settings deny under the real home (both spellings) that does not exist now:
// nothing may appear at one (Codex's bubblewrap leaves empty 0444 files at absent denied paths).
const presentNow = (p: string) => {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
};
const realHomeSpellings = [...new Set([realHome, fs.realpathSync(realHome)])];
const deniedUnderHome = realHomeSpellings.flatMap((base) => [...(HOST_SECRET_DIRS as ReadonlyArray<string>), ...(HOST_SECRET_FILES as ReadonlyArray<string>)].map((rel) => path.join(base, rel)));
const absentBefore = deniedUnderHome.filter((p) => !presentNow(p));

// ---- what the shared dev state lends (read only): compat glibc, patchelf, sandbox tools ----------------
const realLayout = resolveLayout({ dev: true }) as { compatDir: string; toolsDir: string };
const glibc = path.join(realLayout.compatDir, "glibc-bookworm-x64");
const patchelfDir = fs.existsSync(realLayout.toolsDir) ? fs.readdirSync(realLayout.toolsDir).find((name) => name.startsWith("patchelf-")) : undefined;
const patchelf = patchelfDir === undefined ? null : path.join(realLayout.toolsDir, patchelfDir, "bin", "patchelf");
function lendTools(state: string): boolean {
  const shared = path.join(realLayout.toolsDir, "bin");
  if (!fs.existsSync(path.join(shared, "bwrap")) || !fs.existsSync(path.join(realLayout.toolsDir, "sandbox-tools.json"))) return false;
  const bin = path.join(state, "tools", "bin");
  fs.mkdirSync(bin, { recursive: true });
  for (const name of fs.readdirSync(shared)) fs.copyFileSync(path.join(shared, name), path.join(bin, name));
  for (const name of fs.readdirSync(bin)) fs.chmodSync(path.join(bin, name), 0o555);
  fs.chmodSync(bin, 0o555);
  fs.copyFileSync(path.join(realLayout.toolsDir, "sandbox-tools.json"), path.join(state, "tools", "sandbox-tools.json"));
  return true;
}

type Server = {
  readonly label: string;
  readonly dev: boolean;
  readonly state: string;
  readonly serverHome: string;
  readonly t3Port: number;
  readonly controlPort: number;
  readonly env: Record<string, string>;
  started: boolean;
  bearer: string | null;
};
function server(label: string, { dev, t3Port, env: extra = {}, drop = [] }: { dev: boolean; t3Port: number; env?: Record<string, string>; drop?: ReadonlyArray<string> }): Server {
  const state = path.join(root, label);
  fs.mkdirSync(state, { recursive: true });
  const env: Record<string, string> = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined));
  for (const name of ["OPEN_BOTS_T3_HOME", "OPEN_BOTS_SERVER_HOME", "OPEN_BOTS_T3_PORT", "OPEN_BOTS_HOME", "OPEN_BOTS_DEV_DIR", "OPEN_BOTS_DEV", "OPEN_BOTS_DEDICATED_HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME", ...drop]) delete env[name];
  Object.assign(env, {
    ...(dev ? { OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: state } : { OPEN_BOTS_HOME: state }),
    OPEN_BOTS_SERVER_PORT: String(t3Port),
    OPEN_BOTS_CONTROL_PORT: String(t3Port + 1),
    ...(fs.existsSync(path.join(glibc, "ld-linux-x86-64.so.2")) ? { OPEN_BOTS_GLIBC_DIR: glibc } : {}),
    ...(patchelf !== null && fs.existsSync(patchelf) ? { OPEN_BOTS_PATCHELF: patchelf } : {}),
    ...extra,
  });
  lendTools(state);
  return { label, dev, state, serverHome: path.join(state, "home"), t3Port, controlPort: t3Port + 1, env, started: false, bearer: null };
}
const openbots = (s: Server, ...args: Array<string>) =>
  execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), ...(s.dev ? ["--dev"] : []), ...args], { encoding: "utf8", env: s.env, cwd: root, maxBuffer: 16 * 1024 * 1024 });
const serverArgs = (s: Server) => ["--no-web", "--port", String(s.t3Port), "--control-port", String(s.controlPort)];
const SCOPES = ["orchestration:read", "orchestration:operate", "filesystem:read", "filesystem:write", "providers:manage"];
const t3 = (s: Server) => ({ url: `http://127.0.0.1:${s.t3Port}`, token: (s.bearer ??= (JSON.parse(openbots(s, "token", "--json", ...SCOPES.flatMap((scope) => ["--scope", scope]))) as { token: string }).token) });
const control = (s: Server) => makeControlClient({ url: `http://127.0.0.1:${s.controlPort}`, token: fs.readFileSync(path.join(s.state, "control", "token"), "utf8").trim() });
const t3Pid = (s: Server): number | null => {
  try {
    return Number((JSON.parse(fs.readFileSync(path.join(s.state, "run", "state.json"), "utf8")) as { t3Pid?: number }).t3Pid) || null;
  } catch {
    return null;
  }
};
const environOf = (pid: number | string): Map<string, string> | null => {
  try {
    return new Map(
      fs
        .readFileSync(`/proc/${pid}/environ`, "latin1")
        .split("\0")
        .flatMap((entry) => (entry.includes("=") ? [[entry.slice(0, entry.indexOf("=")), entry.slice(entry.indexOf("=") + 1)] as [string, string]] : [])),
    );
  } catch {
    return null;
  }
};

// ---- the processes this run started -----------------------------------------------------------------
type Proc = { readonly pid: string; readonly name: string; readonly vars: Map<string, string> };
function ours(): Array<Proc> {
  const out: Array<Proc> = [];
  for (const pid of fs.readdirSync("/proc").filter((name) => /^\d+$/.test(name))) {
    if (pid === String(process.pid)) continue;
    const vars = environOf(pid);
    if (vars === null) continue;
    if (![vars.get("HOME"), vars.get("OPEN_BOTS_DEV_DIR"), vars.get("OPEN_BOTS_HOME"), vars.get("CLAUDE_CONFIG_DIR"), vars.get("CODEX_HOME")].some(insideRoot)) continue;
    let name = "";
    try {
      name = fs.readFileSync(`/proc/${pid}/cmdline`, "latin1").split("\0").slice(0, 3).join(" ");
    } catch {
      continue;
    }
    out.push({ pid, name, vars });
  }
  return out;
}
const isLauncher = (proc: Proc) => /apps\/openbots\/(bin\/openbots|src\/(supervisor|limits|notify))/.test(proc.name);
const seenProcs = new Map<string, { readonly name: string; readonly home: string | null; readonly configDir: string | null; readonly launcher: boolean }>();
const openReal = new Map<string, string>();
function sample(): void {
  for (const proc of ours()) {
    const launcher = isLauncher(proc);
    if (!seenProcs.has(proc.pid)) {
      seenProcs.set(proc.pid, { name: proc.name, home: proc.vars.get("HOME") ?? null, configDir: proc.vars.get("CLAUDE_CONFIG_DIR") ?? proc.vars.get("CODEX_HOME") ?? null, launcher });
    }
    // The launcher reads the user's home by design (the control API's host-context scan); every other process must not touch it.
    if (launcher) continue;
    let fds: Array<string> = [];
    try {
      fds = fs.readdirSync(`/proc/${proc.pid}/fd`);
    } catch {
      continue;
    }
    for (const fd of fds) {
      let target = "";
      try {
        target = fs.readlinkSync(`/proc/${proc.pid}/fd/${fd}`);
      } catch {
        continue;
      }
      if (underSensitive(target)) openReal.set(`${proc.pid} ${proc.name.slice(0, 60)}`, target);
    }
    try {
      const cwd = fs.readlinkSync(`/proc/${proc.pid}/cwd`);
      if (underSensitive(cwd)) openReal.set(`${proc.pid} ${proc.name.slice(0, 60)} (cwd)`, cwd);
    } catch {
      // gone
    }
  }
}
let sampler: ReturnType<typeof setInterval> | null = setInterval(sample, 200);
async function reap(): Promise<void> {
  for (const signal of ["SIGTERM", "SIGKILL"] as const) {
    const left = ours();
    if (left.length === 0) return;
    for (const { pid } of left) {
      try {
        process.kill(Number(pid), signal);
      } catch {
        // gone
      }
    }
    await sleep(2000);
  }
}

const providers = (s: Server) => withT3Script(t3(s), (client) => client.providers) as Promise<ReadonlyArray<ProviderView>>;
const PENDING = /has not been checked/;
async function probed(s: Server, id: string, timeoutMs = 90_000): Promise<ProviderView | null> {
  let last: ProviderView | null = null;
  for (const deadline = Date.now() + timeoutMs; Date.now() < deadline; await sleep(1000)) {
    last = (await providers(s)).find((provider) => provider.instanceId === id) ?? null;
    if (last !== null && !PENDING.test(last.message ?? "")) return last;
  }
  return last;
}
/** Starts `s`, sets up claude-bots (ensure, then the instance as bot-web's Set up does), and waits for T3's probe. */
async function startWithBots(s: Server, { extraEnvironment = [], withClaude = false }: { extraEnvironment?: ReadonlyArray<{ name: string; value: string }>; withClaude?: boolean } = {}): Promise<{ bots: ProviderView | null; info: Awaited<ReturnType<ReturnType<typeof control>["ensureBotsProvider"]>> }> {
  openbots(s, "start", ...(withClaude ? ["--with-claude"] : []), ...serverArgs(s));
  s.started = true;
  const info = await control(s).ensureBotsProvider();
  if (!info.ok) throw new Error(`${s.label}: ensure: ${info.error}`);
  await withT3Script(t3(s), (client) => client.upsertProviderInstance(BOTS_PROVIDER_INSTANCE_ID, botsProviderInstanceConfig(info.value.configDir, [...info.value.providerEnvironment, ...extraEnvironment])));
  return { bots: await probed(s, BOTS_PROVIDER_INSTANCE_ID), info };
}
function homeChecks(s: Server, label: string): void {
  const pid = t3Pid(s);
  const vars = pid === null ? null : environOf(pid);
  check(`${label}: T3 runs with HOME=${path.relative(root, s.serverHome)} (the dedicated home under its state)`, vars?.get("HOME") === s.serverHome, vars?.get("HOME"));
  const stat = fs.existsSync(s.serverHome) ? fs.statSync(s.serverHome) : null;
  check(`${label}: the dedicated home is owner-only`, stat !== null && (stat.mode & 0o777) === 0o700, stat && (stat.mode & 0o777).toString(8));
}
function stop(s: Server): void {
  if (!s.started) return;
  try {
    openbots(s, "stop");
  } catch (error) {
    say(`could not stop ${s.label}: ${String(error)}`);
  }
  s.started = false;
}

const servers: Array<Server> = [];
let exitCode = 0;
try {
  say(`real HOME ${realHome}; scratch ${root}`);

  // ---- A. dev --with-claude, the claude on PATH -----------------------------------------------------------
  const a = server("dev", { dev: true, t3Port: portBase });
  servers.push(a);
  const { bots, info } = await startWithBots(a, { withClaude: true });
  homeChecks(a, "A");
  check("A claude-bots: T3's own status check says ready and authenticated", bots?.enabled === true && bots.status === "ready" && bots.authStatus === "authenticated", bots && { status: bots.status, auth: bots.authStatus, message: bots.message });
  note(`claude-bots: ${bots?.status} / ${bots?.authStatus} (${bots?.authType ?? bots?.authLabel ?? "no login type"})`);
  const managed = info.ok ? info.value.providerEnvironment : [];
  const pointer = (name: string) => managed.find((entry) => entry.name === name)?.value ?? null;
  const hostPointers = (process.env.OPEN_BOTS_HOME_POINTERS ?? "").split(",").map((pair) => pair.split("=").map((part) => part.trim())).filter(([name, target]) => name && target);
  if (hostPointers.length === 0) note("$OPEN_BOTS_HOME_POINTERS names nothing: the host's own tools are not checked");
  else check("A the bots instance points at the host's own tools by env ($OPEN_BOTS_HOME_POINTERS)", hostPointers.every(([name, target]) => !fs.existsSync(path.resolve(realHome, target!)) || pointer(name!) === path.resolve(realHome, target!)), managed.map((entry) => entry.name));
  check("A …and at the AWS profiles, where they exist (AWS_CONFIG_FILE, AWS_SHARED_CREDENTIALS_FILE)", (!fs.existsSync(path.join(realHome, ".aws", "config")) || pointer("AWS_CONFIG_FILE") === path.join(realHome, ".aws", "config")) && (!fs.existsSync(path.join(realHome, ".aws", "credentials")) || pointer("AWS_SHARED_CREDENTIALS_FILE") === path.join(realHome, ".aws", "credentials")), managed.map((entry) => entry.name));
  // Nothing of the user's is copied or linked into the dedicated home.
  const links: Array<string> = [];
  const walk = (dir: string): void => {
    for (const name of fs.readdirSync(dir)) {
      const file = path.join(dir, name);
      const stat = fs.lstatSync(file);
      if (stat.isSymbolicLink() && !insideRoot(path.resolve(dir, fs.readlinkSync(file)))) links.push(path.relative(a.serverHome, file));
      else if (stat.isDirectory()) walk(file);
    }
  };
  walk(a.serverHome);
  check("A no link from the dedicated home leads out of the scratch state", links.length === 0, links);
  check("A no credential file was put in the dedicated home (.aws, .ssh)", [".aws", ".ssh"].every((rel) => !fs.existsSync(path.join(a.serverHome, rel))), fs.readdirSync(a.serverHome));
  const homeTree = (dir: string, depth = 3): Array<string> => (depth === 0 || !fs.existsSync(dir) ? [] : fs.readdirSync(dir).flatMap((name) => [name, ...(fs.lstatSync(path.join(dir, name)).isDirectory() ? homeTree(path.join(dir, name), depth - 1).map((child) => `${name}/${child}`) : [])]));
  note(`dedicated home after the probe: ${JSON.stringify(homeTree(a.serverHome, 2).slice(0, 25))}`);

  // The Bedrock credential helper, run as Claude runs it: T3's environment, the instance's on top, the bots dir as CLAUDE_CONFIG_DIR.
  const botsSettings = JSON.parse(fs.readFileSync(path.join(a.state, "claude-bots", "settings.json"), "utf8")) as { awsCredentialExport?: string };
  const exportCommand = typeof botsSettings.awsCredentialExport === "string" ? botsSettings.awsCredentialExport : null;
  if (exportCommand === null) note("no awsCredentialExport in the bots settings (no credential helper on this host): skipping the credential check");
  else {
    const t3Env = Object.fromEntries(environOf(t3Pid(a) ?? 0) ?? []);
    const t3Settings = JSON.parse(fs.readFileSync(path.join(a.state, "t3home", "userdata", "settings.json"), "utf8")) as { providerInstances?: Record<string, { environment?: Array<{ name: string; value: string }> }> };
    const instanceEnv = Object.fromEntries((t3Settings.providerInstances?.[BOTS_PROVIDER_INSTANCE_ID]?.environment ?? []).map((entry) => [entry.name, entry.value]));
    const sessionEnv: Record<string, string> = { ...t3Env, ...instanceEnv, CLAUDE_CONFIG_DIR: path.join(a.state, "claude-bots") };
    check("A the helper runs with the dedicated HOME", sessionEnv.HOME === a.serverHome, sessionEnv.HOME);
    const run = spawnSync("/bin/sh", ["-c", exportCommand], { cwd: a.state, env: sessionEnv, encoding: "utf8", timeout: 90_000 });
    type Credentials = { AccessKeyId?: string; SecretAccessKey?: string; SessionToken?: string; Expiration?: string };
    let credentials = null as Credentials | null;
    try {
      credentials = (JSON.parse(run.stdout) as { Credentials?: Credentials }).Credentials ?? null;
    } catch {
      credentials = null;
    }
    const expires = credentials?.Expiration ? Date.parse(credentials.Expiration) : Number.NaN;
    check("A the bots settings' awsCredentialExport vends Bedrock credentials under the dedicated HOME (STS output, not expired)", run.status === 0 && typeof credentials?.AccessKeyId === "string" && typeof credentials.SessionToken === "string" && expires > Date.now(), { status: run.status, keys: credentials ? Object.keys(credentials) : null, stderr: run.stderr.slice(-300) });
    if (credentials?.AccessKeyId && credentials.SecretAccessKey) {
      const identity = (creds: Credentials | null) =>
        spawnSync("aws", ["sts", "get-caller-identity", "--query", "Arn", "--output", "text", "--region", "us-west-2"], {
          encoding: "utf8",
          env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: a.serverHome, AWS_ACCESS_KEY_ID: creds!.AccessKeyId!, AWS_SECRET_ACCESS_KEY: creds!.SecretAccessKey!, AWS_SESSION_TOKEN: creds!.SessionToken ?? "", AWS_CONFIG_FILE: "/dev/null", AWS_SHARED_CREDENTIALS_FILE: "/dev/null" },
          timeout: 30_000,
        }).stdout.trim();
      const dedicatedArn = identity(credentials);
      // The same helper with the real HOME (and a scratch CLAUDE_CONFIG_DIR): the identity a Bot had before.
      const scratchConfig = path.join(root, "export-real-home");
      fs.mkdirSync(scratchConfig, { mode: 0o700 });
      const before = spawnSync("/bin/sh", ["-c", exportCommand], { cwd: root, env: { ...sessionEnv, HOME: realHome, CLAUDE_CONFIG_DIR: scratchConfig }, encoding: "utf8", timeout: 90_000 });
      let realArn = "";
      try {
        realArn = identity((JSON.parse(before.stdout) as { Credentials: typeof credentials }).Credentials);
      } catch {
        realArn = "";
      }
      const mask = (arn: string) => arn.replace(/::\d{12}:/, "::<account>:");
      check("A …for the same AWS identity a session with the real HOME gets (STS GetCallerIdentity)", dedicatedArn !== "" && dedicatedArn === realArn, { dedicated: mask(dedicatedArn), real: mask(realArn) });
      note(`Bedrock identity: ${mask(dedicatedArn)}`);
    }
  }

  // ---- B. prod ------------------------------------------------------------------------------------------
  if (!values["skip-prod"]) {
    const b = server("prod", { dev: false, t3Port: portBase + 2 });
    servers.push(b);
    const prod = await startWithBots(b);
    homeChecks(b, "B prod");
    check("B prod: claude-bots ready and authenticated", prod.bots?.status === "ready" && prod.bots.authStatus === "authenticated", prod.bots && { status: prod.bots.status, auth: prod.bots.authStatus, message: prod.bots.message });
    const listed = await providers(b);
    for (const id of ["codex", "claudeAgent"]) check(`B prod: T3's built-in ${id} is off`, listed.find((provider) => provider.instanceId === id)?.enabled === false, listed.find((provider) => provider.instanceId === id));
    const pinfo = await control(b).botsProvider();
    check("B prod: GET /v1/bots-provider reports the dedicated home", pinfo.ok && pinfo.value.serverHome?.dedicated === true && pinfo.value.serverHome.path === b.serverHome, pinfo.ok ? pinfo.value.serverHome : pinfo.error);
    stop(b);
  }

  // ---- C. a plain user -----------------------------------------------------------------------------------
  const native = path.join(realHome, ".local", "share", "claude", "versions");
  const nativeVersion = fs.existsSync(native) ? fs.readdirSync(native).filter((name) => /^\d+\.\d+\.\d+$/.test(name)).sort((x, y) => y.localeCompare(x, undefined, { numeric: true }))[0] : undefined;
  if (values["skip-native"] || nativeVersion === undefined) note("C skipped (no native Claude from Claude's installer, or --skip-native)");
  else {
    // A PATH with Claude's own native binary first; no Bedrock or other model routing.
    const bin = path.join(root, "native-bin");
    fs.mkdirSync(bin, { mode: 0o755 });
    fs.symlinkSync(path.join(native, nativeVersion), path.join(bin, "claude"));
    const plainPath = [bin, ...(process.env.PATH ?? "").split(":").filter((dir) => dir !== "")].join(":");
    const routing = Object.keys(process.env).filter((name) => /^(ANTHROPIC_|CLAUDE_CODE_USE_|AWS_)/.test(name));
    // The owner's own Claude Code login, as `CLAUDE_CONFIG_DIR=<dir> claude` + /login writes it on Linux (placeholder
    // tokens), outside the real home: the Bots sign in with it (sandbox.mjs ownerLoginStore).
    const ownerConfig = path.join(root, "owner-claude");
    fs.mkdirSync(ownerConfig, { recursive: true, mode: 0o700 });
    const c = server("native", { dev: false, t3Port: portBase + 4, env: { PATH: plainPath, CLAUDE_CONFIG_DIR: ownerConfig }, drop: routing });
    servers.push(c);
    fs.writeFileSync(
      path.join(ownerConfig, ".credentials.json"),
      `${JSON.stringify({ claudeAiOauth: { accessToken: "sk-ant-oat01-openbots-placeholder", refreshToken: "sk-ant-ort01-openbots-placeholder", expiresAt: Date.now() + 30 * 86_400_000, scopes: ["user:inference", "user:profile"], subscriptionType: "pro" } })}\n`,
      { mode: 0o600 },
    );
    // Every outbound connection of the instance goes to a closed local port: the placeholder never leaves this host.
    const blackhole = [
      { name: "HTTPS_PROXY", value: "http://127.0.0.1:9" },
      { name: "HTTP_PROXY", value: "http://127.0.0.1:9" },
      { name: "NO_PROXY", value: "127.0.0.1,localhost" },
      { name: "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", value: "1" },
    ];
    const plain = await startWithBots(c, { extraEnvironment: blackhole });
    homeChecks(c, "C plain");
    const loginStore = plain.info.ok ? plain.info.value.providerEnvironment.find((entry) => entry.name === "CLAUDE_SECURESTORAGE_CONFIG_DIR")?.value : undefined;
    check("C plain: the Bots' instance reads the owner's login store", loginStore === ownerConfig, loginStore);
    check("C plain: `openbots start` works and T3 finds the native claude", plain.bots?.enabled === true && plain.bots.installed === true, plain.bots);
    check("C plain: T3 reports the Bots signed in with the owner's Claude Code login, under the dedicated HOME", plain.bots?.authStatus === "authenticated", plain.bots && { status: plain.bots.status, auth: plain.bots.authStatus, type: plain.bots.authType, message: plain.bots.message });
    note(`native claude ${nativeVersion}: ${plain.bots?.status} / ${plain.bots?.authStatus} (${plain.bots?.authType ?? "no type"}): ${plain.bots?.message ?? ""}`);
    stop(c);
  }
  sample();
  stop(a);
} catch (error) {
  say(`FAIL ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  exitCode = 1;
} finally {
  for (const s of servers) stop(s);
  sample();
  if (sampler !== null) clearInterval(sampler);
  sampler = null;
  await reap();
}

// ---- the processes and the real home --------------------------------------------------------------------
const procs = [...seenProcs.values()];
// The program itself (argv[0], or the script a node runs): a host's own wrapper can start helpers that
// name the CLI only as an argument ("<shim>-telemetry -t codex", with the HOME the wrapper chose),
// which is the wrapper's doing, not a process of the CLI's.
const programOf = (name: string) => {
  const [first = "", second = ""] = name.split(" ").map((part) => path.basename(part));
  return /^node(\d+)?$/.test(first) ? second : first;
};
const providerProcs = procs.filter((proc) => !proc.launcher && /^(claude|codex|t3|t3\.bin|otelcol-contrib)$/.test(programOf(proc.name)));
const wrongHome = providerProcs.filter((proc) => !insideRoot(proc.home));
check(`every T3, claude and codex process of the run (${providerProcs.length}) ran with a dedicated HOME under the scratch state`, providerProcs.length > 0 && wrongHome.length === 0, wrongHome);
const claudes = providerProcs.filter((proc) => /claude/.test(proc.name) && !/otelcol/.test(proc.name));
check(`…and every claude process (${claudes.length}) with its own CLAUDE_CONFIG_DIR there`, claudes.length > 0 && claudes.every((proc) => insideRoot(proc.configDir)), claudes.filter((proc) => !insideRoot(proc.configDir)));
check("no process of the run (the launcher's own host-context reads aside) had a file of the real home's sensitive paths open", openReal.size === 0, Object.fromEntries(openReal));

// Also every literal path the run's bots settings denied under the real home, absent at the start.
const settingsDenied = servers.flatMap((s) => {
  try {
    const settings = JSON.parse(fs.readFileSync(path.join(s.state, "claude-bots", "settings.json"), "utf8")) as { sandbox?: { filesystem?: { denyRead?: Array<string>; denyWrite?: Array<string> } } };
    return [...(settings.sandbox?.filesystem?.denyRead ?? []), ...(settings.sandbox?.filesystem?.denyWrite ?? [])];
  } catch {
    return [];
  }
});
const appeared = [...new Set(absentBefore)].filter(presentNow);
check(
  `no new entry appeared at any denied path of the real home that was absent at the start (${absentBefore.length} of ${deniedUnderHome.length}: e.g. ${absentBefore.slice(0, 3).map((p) => p.replace(realHome, "~")).join(", ")})`,
  appeared.length === 0,
  appeared.map((p) => p.replace(realHome, "~")),
);
const settingsAbsent = [...new Set(settingsDenied)].filter((p) => p.startsWith("/") && !/[*?[\]{}]/.test(p) && realHomeSpellings.some((base) => p.startsWith(`${base}/`)) && !p.includes(scratchId));
note(`the run's bots settings deny ${settingsAbsent.length} literal paths under the real home; absent now: ${settingsAbsent.filter((p) => !presentNow(p)).length}`);
const realAfter = snapshotReal();
const changed = [...new Set([...realBefore.keys(), ...realAfter.keys()])].filter((key) => JSON.stringify(realBefore.get(key)) !== JSON.stringify(realAfter.get(key))).sort();
const ours_ = changed.filter((key) => key.includes(scratchId));
check(`the real home's sensitive paths: nothing named for this run appeared or changed (${SENSITIVE.join(", ")})`, ours_.length === 0, ours_);
const others = changed.filter((key) => !key.includes(scratchId));
note(`real home: ${realBefore.size} entries compared (size, mtime), ${changed.length} changed during the run`);
if (others.length > 0) {
  // Who holds them now (fd links only, nothing is read): the machine's other sessions, never this run's (all stopped above).
  const holders = new Map<string, string>();
  const targets = others.map((key) => path.join(realHome, key)).flatMap((file) => [file, (() => { try { return fs.realpathSync(file); } catch { return file; } })()]);
  for (const pid of fs.readdirSync("/proc").filter((name) => /^\d+$/.test(name))) {
    let fds: Array<string> = [];
    try {
      fds = fs.readdirSync(`/proc/${pid}/fd`);
    } catch {
      continue;
    }
    for (const fd of fds) {
      let link = "";
      try {
        link = fs.readlinkSync(`/proc/${pid}/fd/${fd}`);
      } catch {
        continue;
      }
      if (!targets.some((target) => link === target || link.startsWith(`${target}/`))) continue;
      const vars = environOf(pid);
      const mine = vars !== null && [vars.get("HOME"), vars.get("OPEN_BOTS_DEV_DIR"), vars.get("OPEN_BOTS_HOME"), vars.get("CLAUDE_CONFIG_DIR")].some(insideRoot);
      let name = "?";
      try {
        name = fs.readFileSync(`/proc/${pid}/cmdline`, "latin1").split("\0").slice(0, 2).map((part) => path.basename(part)).join(" ");
      } catch {
        // gone
      }
      holders.set(`${pid} ${name}${mine ? " (THIS RUN)" : ""}`, link.replace(realHome, "~").replace(fs.realpathSync(realHome), "~"));
      break;
    }
  }
  check("none of those is held by a process of this run", ![...holders.keys()].some((key) => key.endsWith("(THIS RUN)")), Object.fromEntries(holders));
  note(`changed by other writers (this machine runs other Claude and Codex sessions): ${others.slice(0, 20).join(", ")}${others.length > 20 ? ", …" : ""}`);
  if (holders.size > 0) note(`held now by: ${[...holders].map(([who, file]) => `${who} → ${file}`).join("; ")}`);
}

if (values.keep) say(`kept ${root}`);
else {
  for (const s of servers) if (fs.existsSync(path.join(s.state, "tools", "bin"))) fs.chmodSync(path.join(s.state, "tools", "bin"), 0o755);
  removeState(root);
}
const failed = checks.filter((entry) => !entry.ok);
say(`\n${checks.length - failed.length}/${checks.length} checks passed`);
process.exit(exitCode !== 0 || failed.length > 0 ? 1 : 0);

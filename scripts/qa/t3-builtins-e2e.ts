#!/usr/bin/env node
// OpenBots' T3 never runs T3's built-in `codex` or `claudeAgent` instance on the user's own homes,
// proven OFFLINE on a PRIVATE throwaway T3 (this checkout's launcher in dev with --with-claude, a
// scratch OPEN_BOTS_DEV_DIR, its own ports; the shared :4773 is never touched) whose $HOME is a
// scratch dir planted with a canary ~/.claude, ~/.claude.json, ~/.codex and ~/.mcp.json
// (scripts/lib/homeCanary.mjs). No model call: turns run on the fake agent; claude-bots only gets
// T3's status probe (Claude's initialization, never a prompt) and a thread with no turn.
//
//   1. the launcher writes both built-ins off, each on an empty home of its own, and T3 reports
//      them disabled;
//   2. claude-bots (driver claudeAgent, its own CLAUDE_CONFIG_DIR) works without them: T3 reports it
//      enabled, installed, ready and authenticated, and a thread starts on it; a fake-agent turn runs;
//   3. readiness (GET /v1/bots-provider and bot-kit's report on T3's real provider list) is quiet;
//   4. restarts with and without --with-claude keep the built-ins off; only claude-bots follows the flag, and titles
//      move to the fake agent without it (quiet readiness);
//   5. re-enabled from T3's side (as T3's UI would), a built-in probes only its empty home, readiness
//      flags it, and the next start turns it off again;
//   6. nothing under the canary was created, changed or removed, and every claude/codex process the
//      run started had its own CLAUDE_CONFIG_DIR / CODEX_HOME;
//   7. control: a built-in on with no home of its own (the old launcher's --with-claude, T3's default)
//      writes into the ~/.claude of the HOME T3 runs with: the dedicated one, the canary untouched
//      (7a); with the user's own HOME (OPEN_BOTS_DEDICATED_HOME=0) it DOES write into the canary, so
//      the check above can see it (7b).
//
//   node scripts/qa/t3-builtins-e2e.ts [--t3-port 4841 --control-port 4842] [--real-cli] [--skip-control] [--keep]
//
// By default no real CLI runs (QA MVP: it probed the PATH `claude` and `codex`): stand-in `claude`
// and `codex` come first on PATH (they answer `--version` and log every run), and steps 2-4 run on
// the fake agent (no 5 or 7). `--real-cli` runs the real `claude` and `codex` (T3's status probes
// only) with the scratch $HOME: the Bedrock login comes from the inherited environment, and the
// shared dev state's sandbox tools are copied in (without them the required sandbox keeps
// claude-bots from starting, and T3 cannot verify its login). `--fake-only` is the default's old
// name. --skip-control: no 7.
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { makeControlClient, type BotsProviderInfo } from "../../packages/bot-kit/src/control/index.ts";
import { readinessReport, settingsWarnings } from "../../packages/bot-kit/src/readiness/index.ts";
import { BOTS_PROVIDER_INSTANCE_ID, botsProviderInstanceConfig, botsProviderStatus } from "../../packages/t3-adapter/src/botsInstance.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import type { ProviderView } from "../../packages/t3-adapter/src/types.ts";
import { realHome, realPath } from "../lib/ownHome.mjs";
import { diffHomeCanary, plantHomeCanary, snapshotHomeCanary } from "../lib/homeCanary.mjs";
import { cacheDir } from "../../apps/openbots/src/compatFetch.mjs";
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";
import { removeState } from "./removeState.mjs";
import { ownFolder, reapOwnProcesses } from "../lib/ownProcesses.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4841" },
    "control-port": { type: "string", default: "4842" },
    "fake-only": { type: "boolean", default: false },
    "real-cli": { type: "boolean", default: false },
    "skip-control": { type: "boolean", default: false },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["t3-port"]!, values["control-port"]!]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's T3; 4773/4779/5174 the shared dev server)`);
}
const fakeOnly = values["real-cli"] !== true;

const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail).slice(0, 900)}`}`);
};
const note = (text: string) => say(`     ${text}`);

// ---- the scratch machine: a canary $HOME and a state dir -------------------------------------------
const root = ownFolder(path.join(os.tmpdir(), "t3-builtins-"));
const home = plantHomeCanary(path.join(root, "home"));
const state = path.join(root, "state");
const canaryBefore = snapshotHomeCanary(home);
const t3Home = path.join(state, "t3home");
const settingsFile = path.join(t3Home, "userdata", "settings.json");
const builtInHome = (id: string) => path.join(t3Home, "builtin-homes", id);

// The compat glibc and patchelf the shared dev state already has (read only), since the launcher
// would look for them under the scratch $HOME.
const realLayout = resolveLayout({ dev: true, home: realHome() }) as { compatDir: string; toolsDir: string };
const glibc = path.join(realLayout.compatDir, "glibc-bookworm-x64");
const patchelfDir = fs.existsSync(realLayout.toolsDir) ? fs.readdirSync(realLayout.toolsDir).find((name) => name.startsWith("patchelf-")) : undefined;
const patchelf = patchelfDir === undefined ? null : path.join(realLayout.toolsDir, patchelfDir, "bin", "patchelf");
// The launcher's own bwrap and socat (on hosts without system ones; sha256-checked against the
// manifest beside them), copied so the bots instance's required sandbox is there as on a set-up host.
const sharedTools = path.join(realLayout.toolsDir, "bin");
const toolsCopied = fs.existsSync(path.join(sharedTools, "bwrap")) && fs.existsSync(path.join(realLayout.toolsDir, "sandbox-tools.json"));
if (toolsCopied) {
  fs.mkdirSync(path.join(state, "tools", "bin"), { recursive: true });
  for (const name of fs.readdirSync(sharedTools)) fs.copyFileSync(path.join(sharedTools, name), path.join(state, "tools", "bin", name));
  for (const name of fs.readdirSync(path.join(state, "tools", "bin"))) fs.chmodSync(path.join(state, "tools", "bin", name), 0o555);
  fs.chmodSync(path.join(state, "tools", "bin"), 0o555);
  fs.copyFileSync(path.join(realLayout.toolsDir, "sandbox-tools.json"), path.join(state, "tools", "sandbox-tools.json"));
}

// Without --real-cli, stand-ins first on PATH: what T3 probes at start (`codex --version`) never reaches the host's own.
const standIns = path.join(root, "stand-ins");
const standInLog = path.join(root, "stand-ins.log");
if (fakeOnly) {
  fs.mkdirSync(standIns);
  for (const [name, version] of [["claude", "2.1.296 (Claude Code)"], ["codex", "codex-cli 0.200.0"]] as const) {
    fs.writeFileSync(path.join(standIns, name), `#!/bin/sh\nprintf '%s %s\\n' ${name} "$*" >> ${JSON.stringify(standInLog)}\nif [ "$1" = "--version" ]; then echo ${JSON.stringify(version)}; exit 0; fi\nexit 97\n`, { mode: 0o755 });
  }
}
const env: Record<string, string> = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined));
// --real-cli: the ones on the caller's own PATH, asked for by hand, with this run's home.
env.PATH = fakeOnly ? `${standIns}:${env.PATH ?? "/usr/bin:/bin"}` : realPath();
for (const name of ["OPEN_BOTS_T3_HOME", "OPEN_BOTS_SERVER_HOME", "OPEN_BOTS_T3_PORT", "OPEN_BOTS_HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME"]) delete env[name];
Object.assign(env, {
  HOME: home,
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: state,
  OPEN_BOTS_SERVER_PORT: values["t3-port"]!,
  OPEN_BOTS_CONTROL_PORT: values["control-port"]!,
  // The download cache of the real $HOME (read only: the pinned server archive `npm run setup`
  // cached), which the launcher would look for under the scratch one (QA v0.6).
  OPEN_BOTS_CACHE_DIR: cacheDir(),
  ...(fs.existsSync(path.join(glibc, "ld-linux-x86-64.so.2")) ? { OPEN_BOTS_GLIBC_DIR: glibc } : {}),
  ...(patchelf !== null && fs.existsSync(patchelf) ? { OPEN_BOTS_PATCHELF: patchelf } : {}),
});
const serverArgs = ["--no-web", "--port", values["t3-port"]!, "--control-port", values["control-port"]!];
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, cwd: root, maxBuffer: 16 * 1024 * 1024 });
const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
const SCOPES = ["orchestration:read", "orchestration:operate", "filesystem:read", "filesystem:write", "providers:manage"];
let bearer: string | null = null;
const t3 = () => ({ url: t3Url, token: (bearer ??= (JSON.parse(openbots("token", "--json", ...SCOPES.flatMap((scope) => ["--scope", scope]))) as { token: string }).token) });
const FAKE = { instanceId: "fake", model: "default" };

// ---- the processes this run started (by the scratch paths in their environment) --------------------
const insideRoot = (value: string | undefined) => value !== undefined && (value === root || value.startsWith(`${root}/`));
type Seen = { readonly pid: string; readonly name: string; readonly configDir: string | null };
const seen = new Map<string, Seen>();
function ours(): Array<{ pid: string; name: string; vars: Map<string, string> }> {
  const out: Array<{ pid: string; name: string; vars: Map<string, string> }> = [];
  for (const pid of fs.readdirSync("/proc").filter((name) => /^\d+$/.test(name))) {
    if (pid === String(process.pid)) continue;
    let environ: string;
    let name: string;
    try {
      environ = fs.readFileSync(`/proc/${pid}/environ`, "latin1");
      name = fs.readFileSync(`/proc/${pid}/cmdline`, "latin1").split("\0").slice(0, 3).join(" ");
    } catch {
      continue; // not ours (EACCES) or gone
    }
    const vars = new Map(environ.split("\0").flatMap((entry) => (entry.includes("=") ? [[entry.slice(0, entry.indexOf("=")), entry.slice(entry.indexOf("=") + 1)] as [string, string]] : [])));
    if (vars.get("HOME") === home || insideRoot(vars.get("OPEN_BOTS_DEV_DIR")) || insideRoot(vars.get("CLAUDE_CONFIG_DIR")) || insideRoot(vars.get("CODEX_HOME"))) out.push({ pid, name, vars });
  }
  return out;
}
/** Records every claude/codex process of this run with the config dir it was given. */
function sample(): void {
  for (const { pid, name, vars } of ours()) {
    const base = name.split(" ").map((part) => path.basename(part));
    const kind = base.some((part) => /^claude(\.exe)?$/.test(part) || part.includes("claude-code")) ? "claude" : base.some((part) => /^codex$/.test(part)) ? "codex" : null;
    if (kind === null || seen.has(pid)) continue;
    seen.set(pid, { pid, name, configDir: (kind === "claude" ? vars.get("CLAUDE_CONFIG_DIR") : vars.get("CODEX_HOME")) ?? null });
  }
}
/** Stops what is left of this run (a wrapper's detached collectors may outlive T3). */
async function reap(): Promise<void> {
  for (const signal of ["SIGTERM", "SIGKILL"] as const) {
    if (reapOwnProcesses(root, { signal }).length === 0) return;
    await sleep(2000);
  }
}

const providers = () => withT3Script(t3(), (client) => client.providers) as Promise<ReadonlyArray<ProviderView>>;
const find = (list: ReadonlyArray<ProviderView>, id: string) => list.find((provider) => provider.instanceId === id) ?? null;
const PENDING = /has not been checked/;
/** T3's view of `id` once its first status check has finished (or the deadline passed). */
async function probed(id: string, timeoutMs = 90_000): Promise<ProviderView | null> {
  let last: ProviderView | null = null;
  for (const deadline = Date.now() + timeoutMs; Date.now() < deadline; await sleep(1000)) {
    sample();
    last = find(await providers(), id);
    if (last !== null && !PENDING.test(last.message ?? "")) return last;
  }
  return last;
}
const readSettings = () => JSON.parse(fs.readFileSync(settingsFile, "utf8")) as { providerInstances?: Record<string, { driver?: string; enabled?: boolean; config?: Record<string, unknown> }>; textGenerationModelSelection?: { instanceId?: string } };
const expectedBuiltIn = (id: string) => ({ driver: id, enabled: false, config: { homePath: builtInHome(id) } });
function builtInsOffOnDisk(label: string): void {
  const instances = readSettings().providerInstances ?? {};
  for (const id of ["codex", "claudeAgent"]) check(`${label}: settings.json has T3's built-in ${id} off on its own empty home`, JSON.stringify(instances[id]) === JSON.stringify(expectedBuiltIn(id)), instances[id]);
}
async function builtInsOffInT3(label: string): Promise<ReadonlyArray<ProviderView>> {
  let list: ReadonlyArray<ProviderView> = [];
  for (let tries = 0; tries < 30; tries += 1) {
    list = await providers();
    if (find(list, "codex") && find(list, "claudeAgent")) break;
    await sleep(500);
  }
  for (const id of ["codex", "claudeAgent"]) check(`${label}: T3 reports its built-in ${id} disabled`, find(list, id)?.enabled === false, find(list, id));
  return list;
}
async function ask(threadId: string, text: string, timeoutMs = 45_000): Promise<string> {
  const messageId = await withT3Script(t3(), (client) => client.send(threadId, text));
  for (const deadline = Date.now() + timeoutMs; Date.now() < deadline; await sleep(300)) {
    const view = await withT3Script(t3(), (client) => client.thread(threadId));
    const at = view.messages.findIndex((message) => message.id === messageId);
    const reply = at === -1 ? "" : view.messages.slice(at + 1).filter((message) => message.role === "assistant").map((message) => message.text).join("\n");
    if (reply && !view.running) return reply;
  }
  throw new Error(`no reply to "${text}" within ${timeoutMs} ms`);
}
function report(info: BotsProviderInfo, list: ReadonlyArray<ProviderView>) {
  return readinessReport({
    connection: { state: "connected", label: "Connected", detail: null, rawDetail: null, retryAt: null },
    serverLabel: t3Url,
    serverVersion: null,
    versionSkew: null,
    providers: list,
    bots: botsProviderStatus({ serverVersion: null, providers: list }),
    control: { state: "ok", url: `http://127.0.0.1:${values["control-port"]}`, launcher: null, t3Version: null, info },
    botCount: 0,
    cli: "npm run t3 --",
    pairCommand: "npm run t3 -- pair",
  });
}

let started = false;
let exitCode = 0;
try {
  say(`private T3 on :${values["t3-port"]}, control API :${values["control-port"]}, HOME=${home} (scratch ${root})`);

  // ---- 1. the launcher writes the built-ins off --------------------------------------------------------
  const startOut = openbots("start", "--with-claude", ...serverArgs);
  started = true;
  note(startOut.trim().split("\n").filter((line) => line.includes("provider:")).join(" "));
  builtInsOffOnDisk("1 dev --with-claude");
  for (const id of ["codex", "claudeAgent"]) {
    const dir = builtInHome(id);
    const stat = fs.existsSync(dir) ? fs.statSync(dir) : null;
    check(`1 ${id}'s empty home exists (0700) and is empty`, stat !== null && stat.isDirectory() && (stat.mode & 0o777) === 0o700 && fs.readdirSync(dir).length === 0, stat && { mode: (stat.mode & 0o777).toString(8), entries: fs.readdirSync(dir) });
  }
  const first = await builtInsOffInT3("1");
  check("1 the fake agent is on", find(first, "fake")?.enabled === true, find(first, "fake"));
  sample();

  // ---- 2. claude-bots works without them ---------------------------------------------------------------
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(state, "control", "token"), "utf8").trim() });
  const ensured = await control.ensureBotsProvider();
  if (!ensured.ok) throw new Error(`ensure: ${ensured.error}`);
  check("2 the bots config dir is the scratch state's", ensured.value.configDir === path.join(state, "claude-bots"), ensured.value.configDir);
  note(`bots sandbox: ${ensured.value.sandbox.available ? "available" : `missing ${ensured.value.sandbox.missing.join(", ")}`}${ensured.value.sandbox.required ? " (required)" : ""}${toolsCopied ? "; tools copied from the shared dev state" : ""}`);
  const projectDir = path.join(state, "projects", "qa-builtins");
  fs.mkdirSync(projectDir, { recursive: true });
  const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot: projectDir, title: "Built-ins QA" }));
  if (!fakeOnly) {
    await withT3Script(t3(), (client) => client.upsertProviderInstance(BOTS_PROVIDER_INSTANCE_ID, botsProviderInstanceConfig(ensured.value.configDir, ensured.value.providerEnvironment)));
    const bots = await probed(BOTS_PROVIDER_INSTANCE_ID);
    check("2 T3 reports claude-bots enabled and installed", bots?.enabled === true && bots.installed === true, bots);
    check("2 …ready and authenticated (T3's own status check, with built-in claudeAgent off)", bots?.status === "ready" && bots.authStatus === "authenticated", bots && { status: bots.status, auth: bots.authStatus, type: bots.authType, message: bots.message });
    check("2 …on its own config dir", bots?.homePath === null || bots?.homePath === ensured.value.configDir, bots?.homePath);
    note(`claude-bots: ${bots?.status} / ${bots?.authStatus} (${bots?.authType ?? bots?.authLabel ?? "no login type"}), ${bots?.models.length ?? 0} models`);
    const botsThread = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: "On claude-bots (no turn)", model: { instanceId: BOTS_PROVIDER_INSTANCE_ID, model: "claude-haiku-4-5" }, runtimeMode: "approval-required" }));
    const botsView = await withT3Script(t3(), (client) => client.thread(botsThread));
    check("2 a thread starts on claude-bots (no turn sent)", typeof botsThread === "string" && botsView.messages.length === 0 && !botsView.running, { threadId: botsThread, messages: botsView.messages.length });
  } else {
    note("stand-ins only (no --real-cli): claude-bots is not set up; no real claude or codex runs");
  }
  const fakeThread = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: "On the fake agent", model: FAKE, runtimeMode: "approval-required" }));
  const reply = await ask(fakeThread, "hello from the built-ins QA");
  check("2 a fake-agent turn runs", reply.includes("hello from the built-ins QA"), reply.slice(0, 200));
  sample();

  // ---- 3. readiness is quiet ---------------------------------------------------------------------------
  const info = await control.botsProvider();
  if (!info.ok) throw new Error(`bots-provider: ${info.error}`);
  check("3 GET /v1/bots-provider: both built-ins off, isolated, no warning", info.value.builtInInstances?.warning === null && info.value.builtInInstances.instances.length === 2 && info.value.builtInInstances.instances.every((entry) => !entry.enabled && entry.isolated), info.value.builtInInstances);
  if (!fakeOnly) check("3 …and text generation pinned to claude-bots, quiet", info.value.textGeneration?.pinned === true && info.value.textGeneration.warning === null, info.value.textGeneration);
  const ready = report(info.value, await providers());
  check("3 readiness: T3's built-in Claude and Codex are off", ready.checks.find((entry) => entry.id === "provider:claudeAgent")?.status === "off" && ready.checks.find((entry) => entry.id === "provider:codex")?.status === "off", ready.checks.filter((entry) => entry.group === "providers"));
  check("3 readiness: no built-in warning", !settingsWarnings(info.value).some((entry) => entry.id === "builtin-instances"));
  if (!fakeOnly) check("3 readiness: the bots login is ok", ready.checks.find((entry) => entry.id === "bots-login")?.status === "ok", ready.checks.find((entry) => entry.id === "bots-login"));

  // ---- 4. restarts keep them off; only claude-bots follows --with-claude ------------------------------
  openbots("restart", "--with-claude", ...serverArgs);
  bearer = null;
  builtInsOffOnDisk("4 restart --with-claude");
  if (!fakeOnly) check("4 restart --with-claude: claude-bots stays on", readSettings().providerInstances?.[BOTS_PROVIDER_INSTANCE_ID]?.enabled === true, readSettings().providerInstances?.[BOTS_PROVIDER_INSTANCE_ID]);
  await builtInsOffInT3("4 restart --with-claude");
  sample();
  openbots("restart", ...serverArgs);
  bearer = null;
  builtInsOffOnDisk("4 restart without --with-claude");
  if (!fakeOnly) {
    check("4 restart without --with-claude: claude-bots off", readSettings().providerInstances?.[BOTS_PROVIDER_INSTANCE_ID]?.enabled === false, readSettings().providerInstances?.[BOTS_PROVIDER_INSTANCE_ID]);
  }
  // Without --with-claude the dev launcher writes titles on the fake agent (launcherT3Settings), so no
  // real Claude runs for a title and readiness has nothing to warn about.
  const off = await control.botsProvider();
  check("4 …titles move to the fake agent, and readiness stays quiet", off.ok && off.value.textGeneration?.instanceId === "fake" && off.value.textGeneration.warning === null && readSettings().textGenerationModelSelection?.instanceId === "fake", off.ok ? off.value.textGeneration : off.error);
  await builtInsOffInT3("4 restart without --with-claude");

  // ---- 5. re-enabled from T3's side: only its empty home, flagged, turned off again --------------------
  if (!fakeOnly) {
    for (const id of ["claudeAgent", "codex"]) {
      await withT3Script(t3(), (client) => client.upsertProviderInstance(id, { driver: id, enabled: true, config: { homePath: builtInHome(id) } }));
    }
    for (const id of ["claudeAgent", "codex"]) {
      const view = await probed(id, 60_000);
      check(`5 re-enabled ${id}: T3 runs it`, view?.enabled === true, view);
      note(`${id} re-enabled: ${view?.status} / ${view?.authStatus}: ${view?.message ?? ""}`);
    }
    await sleep(3000);
    sample();
    const reEnabled = await control.botsProvider();
    check("5 GET /v1/bots-provider warns (both on, in the empty homes the launcher gave them)", reEnabled.ok && /instances are on \(in the empty home the launcher gave them/.test(reEnabled.value.builtInInstances?.warning ?? ""), reEnabled.ok ? reEnabled.value.builtInInstances : reEnabled.error);
    if (reEnabled.ok) {
      const flagged = report(reEnabled.value, await providers());
      check("5 readiness: provider:claudeAgent is an error with the restart command", flagged.checks.find((entry) => entry.id === "provider:claudeAgent")?.status === "error", flagged.checks.find((entry) => entry.id === "provider:claudeAgent"));
      check("5 readiness: the built-in warning is a warning (isolated)", settingsWarnings(reEnabled.value).find((entry) => entry.id === "builtin-instances")?.severity === "warning", settingsWarnings(reEnabled.value).find((entry) => entry.id === "builtin-instances"));
    }
    for (const id of ["claudeAgent", "codex"]) note(`${id}'s empty home after its probe: ${JSON.stringify(fs.readdirSync(builtInHome(id)))}`);
    openbots("restart", ...serverArgs);
    bearer = null;
    builtInsOffOnDisk("5 the next start");
    await builtInsOffInT3("5 the next start");
    const afterRestart = await control.botsProvider();
    check("5 …and readiness is quiet again", afterRestart.ok && afterRestart.value.builtInInstances?.warning === null, afterRestart.ok ? afterRestart.value.builtInInstances : afterRestart.error);
    sample();
  }

  // ---- 6. the canary ----------------------------------------------------------------------------------
  const canary = diffHomeCanary(canaryBefore, snapshotHomeCanary(home));
  check("6 nothing under the scratch ~/.claude, ~/.claude.json, ~/.codex, ~/.mcp.json was created, changed or removed", canary.clean, canary);
  const strays = [...seen.values()].filter((entry) => !insideRoot(entry.configDir ?? undefined) || entry.configDir === home);
  check(`6 every claude/codex process the run started (${seen.size}) had its own config dir under the scratch state`, strays.length === 0 && (fakeOnly || seen.size > 0), { strays, seen: [...seen.values()].map((entry) => `${entry.name.slice(0, 80)} → ${entry.configDir}`) });
  if (fakeOnly) {
    const runs = fs.existsSync(standInLog) ? fs.readFileSync(standInLog, "utf8").trim().split("\n").filter(Boolean) : [];
    // Probes only: --version, a --help, the Codex sandbox trial (control/codexBotsConfig.mjs
    // `codexSandboxTrial`: `codex sandbox -P openbots … -C <empty temp dir> -- true`), and the
    // server's Claude capabilities probe (T3 ClaudeProvider `buildClaudeCapabilitiesProbeQueryOptions`:
    // no prompt, no tools, hooks off, nothing saved). None starts a session.
    const probe = (line: string) => / --version$| --help$/.test(line) || /^codex sandbox -P openbots (?:-c \S+ )*-C \S*openbots-codex-trial-\S+ -- true$/.test(line) || /^claude --output-format stream-json --verbose --input-format stream-json --setting-sources=\S+ --strict-mcp-config --no-session-persistence --settings \{\\?"disableAllHooks\\?":true\}$/.test(line);
    check(`6 no real claude or codex ran: only the stand-ins, probed (${runs.length} runs: ${[...new Set(runs)].join("; ") || "none"})`, runs.every(probe), runs);
  }

  // ---- 7. control: a built-in with no home of its own writes into the canary ---------------------------
  // T3 runs with the dedicated $HOME (<state>/home, FOUNDATION §11h), so such a built-in writes into
  // that one's ~/.claude, not the user's (7a); with the user's own HOME (OPEN_BOTS_DEDICATED_HOME=0,
  // the macOS default) it writes into the canary, which shows the check above can see it (7b).
  if (!fakeOnly && !values["skip-control"]) {
    const dedicated = path.join(state, "home");
    const reEnableBare = async (label: string) => {
      await withT3Script(t3(), (client) => client.upsertProviderInstance("claudeAgent", { driver: "claudeAgent", enabled: true }));
      const view = await probed("claudeAgent", 60_000);
      note(`${label} claudeAgent (no home): ${view?.status} / ${view?.authStatus}: ${view?.message ?? ""}`);
      await sleep(3000);
    };
    const userBefore = snapshotHomeCanary(home);
    const dedicatedBefore = snapshotHomeCanary(dedicated);
    await reEnableBare("7a");
    const userAfter = diffHomeCanary(userBefore, snapshotHomeCanary(home));
    const dedicatedAfter = diffHomeCanary(dedicatedBefore, snapshotHomeCanary(dedicated));
    check("7a control: built-in claudeAgent on with no home of its own (the old --with-claude) writes into the dedicated $HOME's ~/.claude, and the user's stays as it was", !dedicatedAfter.clean && userAfter.clean, { user: userAfter, dedicated: { created: dedicatedAfter.created.slice(0, 12), changed: dedicatedAfter.changed.slice(0, 12) } });
    note(`7a wrote into the dedicated home: ${JSON.stringify(dedicatedAfter.created.slice(0, 12))}`);
    // 7b: the user's own HOME for T3 (the restart turns the built-in off again; it is turned back on below).
    const ownHome = { ...env, OPEN_BOTS_DEDICATED_HOME: "0" };
    execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", "restart", ...serverArgs], { encoding: "utf8", env: ownHome, cwd: root });
    bearer = null;
    const controlBefore = snapshotHomeCanary(home);
    await reEnableBare("7b");
    const changed = diffHomeCanary(controlBefore, snapshotHomeCanary(home));
    check("7b control: with T3 on the user's own HOME (OPEN_BOTS_DEDICATED_HOME=0) the same built-in changes the scratch ~/.claude", !changed.clean, changed);
    note(`7b wrote: ${JSON.stringify({ created: changed.created.slice(0, 12), changed: changed.changed.slice(0, 12) })}`);
    openbots("restart", ...serverArgs);
    bearer = null;
    builtInsOffOnDisk("7 after the control, the next start");
  }
} catch (error) {
  say(`FAIL ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  exitCode = 1;
} finally {
  if (started) {
    try {
      openbots("stop");
    } catch (error) {
      say(`could not stop the private server: ${String(error)}`);
    }
  }
  await reap();
  if (values.keep) say(`kept ${root}`);
  else {
    if (fs.existsSync(path.join(state, "tools", "bin"))) fs.chmodSync(path.join(state, "tools", "bin"), 0o755);
    removeState(root);
  }
}
const failed = checks.filter((entry) => !entry.ok);
say(`\n${checks.length - failed.length}/${checks.length} checks passed`);
process.exit(exitCode !== 0 || failed.length > 0 ? 1 : 0);

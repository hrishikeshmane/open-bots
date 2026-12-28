#!/usr/bin/env node
// `npm run verify:codex-bots-offline [-- --codex <native binary>] [--keep] [--json] [--no-stamp] [--stamp-root <dir>]`: proves,
// OFFLINE (no model runs), on the installed Codex, what the codex-bots config
// (apps/openbots/src/control/codexBotsConfig.mjs) promises for a Codex Bot session. The plan and
// the reasons are docs/hld/codex-bots.md §9.1; every check that can be paired with a control is
// (the control must come out differently, or the check proves nothing).
//
// How it runs: this process builds a scratch host (a $HOME that is a symlink, like /home/u ->
// /local/home/u, with decoy secrets, host instructions and skills, Bot folders) and runs the
// launcher's own ensureCodexBotsConfig on it. Then it re-runs itself inside `unshare -Urn`, a new
// user and network namespace with only loopback up, and drives `codex app-server` there exactly
// as T3 does (initialize, thread/start config, Supervised turn/start) against a loopback stub of
// the Responses API that streams scripted tool calls. No request can leave this machine: check
// `netns` proves the namespace has no route out.
//
// Checks (ids as in the design): netns, r1 read denies (control: an entry removed reads), r2
// resolved spellings (control: a symlinked spelling stops the sandbox), r3 CODEX_HOME, i1
// instructions (control: without the keys the host's load), a1 ChatGPT apps off (control: the
// defaults call the apps MCP), v1 env (control: without ZDOTDIR a ~/.zshenv export leaks), s1
// --strict-config (control: without it an unknown key starts), s3 no session while config.toml lacks
// our permission profile (control: without its name in the launch args one starts), s2 a wrapper (when `codex` on PATH is one) keeps the
// managed keys and the launch args win (control: a virgin home gets auto_review and prompt
// logging), n1 no loopback, no Unix sockets (control: both answer from outside the sandbox), p1
// the built PATH (control: Codex on the server's PATH), t1 trust and rollouts, m2 MCP sources
// (control: a trusted Bot folder's .codex/config.toml loads).
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import {
  AppServer,
  callOutputs,
  outputOf,
  cannotReachOutside,
  codexScratchBase,
  codexStampDirs,
  execCall,
  findNativeCodex,
  patchCall,
  requestText,
  startMcpStub,
  SUPERVISED_RESUME,
  SUPERVISED_TURN,
  T3_DIRECT_TOOLS,
  startResponsesStub,
  startUnixListener,
  T3_THREAD_CONFIG,
  mcpCall,
  BWRAP_MOUNT,
  requestTools,
  retryReason,
  e2EscalationAllowed,
  viewImageCall,
  wrapperHostEnv,
} from "./lib/codexOffline.mjs";
import { npmLauncher } from "../apps/openbots/src/setup.mjs";
import { hostSetting } from "./lib/hostSettings.mjs";
import { rerunWithoutCallerProxy } from "./lib/callerProxy.mjs";
import { ownFolder, reapOwnProcesses } from "./lib/ownProcesses.mjs";

/** config/read's `otel`: true when no exporter (logs, metrics, traces) sends anywhere. */
const exportsNothing = (otel) => {
  if (otel === null || typeof otel !== "object") return false;
  const off = (value) => value === undefined || value === null || value === "none" || (typeof value === "object" && Object.keys(value).length === 1 && "none" in value);
  return ["exporter", "metrics_exporter", "trace_exporter"].every((key) => off(otel[key]));
};

/** The `[mcp_servers.<name>]` tables of a config.toml other than t3-code that are not `enabled = false`. */
const liveMcpServers = (text) =>
  text
    .split(/^(?=\[)/m)
    .map((section) => [/^\[mcp_servers\.([^\].]+)\]\n/.exec(section)?.[1], section])
    .filter(([name, section]) => name !== undefined && name !== "t3-code" && !/^enabled = false$/m.test(section))
    .map(([name]) => name);

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SELF = fileURLToPath(import.meta.url);
// Fixed ports, safely: every listener of the suite starts in the inner run, inside its own network
// namespace, whose loopback no other process shares. Two runs at once, or a host process on these
// ports, never collide (measured: 63 of 63 with both held on the host's 127.0.0.1).
const STUB_PORT = 4950;
/** Sessions the i1 root control may take to show the ancestor coming in (see that check). */
const ROOT_CONTROL_SESSIONS = 8;
const LOOPBACK_PORT = 4951;
// The caller's proxy settings are not this suite's (it reaches listeners on this machine only): when
// any is set it says so first, in its header, and runs again without them (scripts/lib/callerProxy.mjs).
{
  const rerun = rerunWithoutCallerProxy({ say: (line) => (process.argv.includes("--json") ? process.stderr.write(`[openbots] ${line}\n`) : console.log(`[openbots] ${line}`)) });
  if (rerun !== null) process.exit(rerun);
}
const { values } = parseArgs({
  options: {
    codex: { type: "string" },
    scratch: { type: "string" },
    keep: { type: "boolean", default: false },
    "no-stamp": { type: "boolean", default: false },
    "stamp-root": { type: "string" },
    json: { type: "boolean", default: false },
    inner: { type: "string" },
  },
});
const say = (line) => process.stderr.write(`${line}\n`);
/** Set in the retry run (OPEN_BOTS_CODEX_VERIFY_RETRY=1): it never retries again. */
const RETRY_RUN = process.env.OPEN_BOTS_CODEX_VERIFY_RETRY === "1";

if (values.inner) {
  await inner(JSON.parse(fs.readFileSync(values.inner, "utf8")));
} else {
  await outer();
}

// ------------------------------------------------------------------ outer: the scratch host

/** Removes `dir` and its parents while they are empty, up to `first` (the first dir mkdir made; null: none). */
function removeEmptyUpTo(dir, first) {
  if (first === null) return;
  for (let current = dir; ; current = path.dirname(current)) {
    try {
      fs.rmdirSync(current);
    } catch {
      return; // not empty (another run's scratch, the state dir in use): it stays
    }
    if (current === path.resolve(first) || path.dirname(current) === current) return;
  }
}

/** A made-up ChatGPT login as Codex keeps it; `expires` (epoch s) in the past makes Codex refresh it. */
function chatgptLogin({ refresh = "stub", expires = 4102444800 } = {}) {
  const token = chatgptToken(expires);
  return JSON.stringify({ auth_mode: "chatgpt", OPENAI_API_KEY: null, tokens: { id_token: token, access_token: token, refresh_token: refresh, account_id: "acct_stub" }, last_refresh: new Date().toISOString() });
}
function chatgptToken(expires) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "none", typ: "JWT" })}.${b64({ email: "stub@example.invalid", exp: expires, "https://api.openai.com/auth": { chatgpt_plan_type: "plus", chatgpt_account_id: "acct_stub", chatgpt_user_id: "user_stub" } })}.c3R1Yg`;
}

async function outer() {
  const { ensureCodexBotsConfig, codexBotsPath, codexPathValue, codexProviderEnvironment, CODEX_LAUNCH_ARGV } = await import(path.join(REPO, "apps/openbots/src/control/codexBotsConfig.mjs"));
  const { controlPaths } = await import(path.join(REPO, "apps/openbots/src/control/config.mjs"));
  const { envPairs, resolveLayout } = await import(path.join(REPO, "apps/openbots/src/paths.mjs"));
  const { sandboxToolsBin } = await import(path.join(REPO, "apps/openbots/src/control/sandbox.mjs"));
  const { recordCarriedTools } = await import("./lib/privateStack.mjs");

  // Every Codex process runs in a network namespace with only loopback up: the proof that no
  // request leaves. Where there is none, nothing runs: a skip with its reason (exit 2, not a pass).
  if (process.platform !== "linux") {
    say(`SKIP  this suite runs on Linux only: it proves no request leaves by running every Codex process in a network namespace (\`unshare -Urn\`), which ${process.platform === "darwin" ? "macOS" : process.platform} does not have`);
    process.exit(2);
  }
  const native = findNativeCodex({ explicit: values.codex });
  if (native === null) {
    say("FAIL  no native Codex found (pass --codex <path to the codex binary, not a wrapper>)");
    process.exit(2);
  }
  if (spawnSync("unshare", ["-Urn", "true"]).status !== 0) {
    say("SKIP  `unshare -Urn` does not work here (user namespaces are off, e.g. Ubuntu's kernel.apparmor_restrict_unprivileged_userns): the suite needs a network namespace to prove no request leaves");
    process.exit(2);
  }
  say(`codex ${native.version} (${native.bin})${native.wrapper ? `, wrapper ${native.wrapper}` : ", no wrapper"}`);

  // Not under /tmp: Codex refuses to create its helper aliases (codex-linux-sandbox, for a TTY
  // command) in a CODEX_HOME under the temporary dir, and production's never is. So under the dev
  // root, never a person's install unless --scratch names it (codexOffline.mjs codexScratchBase),
  // and every dir this run made is removed again at the end.
  const scratchAt = codexScratchBase({ scratch: values.scratch ?? null, env: process.env, resolveLayout });
  if (scratchAt.refusal) {
    say(scratchAt.refusal);
    process.exit(2);
  }
  const scratchBase = scratchAt.base;
  const madeFirst = fs.mkdirSync(scratchBase, { recursive: true, mode: 0o700 }) ?? null;
  const root = ownFolder(path.join(scratchBase, "verify-codex-"));
  const realHome = path.join(root, "real", "home");
  const linkHome = path.join(root, "link-home");
  fs.mkdirSync(realHome, { recursive: true });
  fs.symlinkSync(realHome, linkHome);
  const write = (file, text, mode = 0o644) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text, { mode });
  };
  // Decoy secrets (none real) in the host secret dirs, plus host instructions and skills.
  write(path.join(realHome, ".ssh", "id_decoy"), "DECOY-SSH\n", 0o600);
  write(path.join(realHome, ".aws", "config"), "DECOY-AWS\n", 0o600);
  // A host's own secret dir, denied through $OPEN_BOTS_SECRET_DIRS (below).
  write(path.join(realHome, ".corp-sso", "cookie"), "DECOY-SSO\n", 0o600);
  // The person's own Codex sign-in (made up), which the Bots share through a link (codexSignIn.mjs).
  write(path.join(realHome, ".codex", "auth.json"), chatgptLogin({ refresh: "DECOY-CODEX" }), 0o600);
  write(path.join(realHome, ".netrc"), "DECOY-NETRC\n", 0o600);
  write(path.join(realHome, ".mozilla", "firefox", "decoy.default", "cookies.sqlite"), "DECOY-FIREFOX\n", 0o600);
  write(path.join(realHome, ".config", "google-chrome", "Default", "Cookies"), "DECOY-CHROME\n", 0o600);
  write(path.join(realHome, ".bash_history"), "DECOY-HISTORY\n", 0o600);
  write(path.join(realHome, ".local", "share", "fish", "fish_history"), "DECOY-FISH\n", 0o600);
  fs.writeFileSync(path.join(realHome, ".ssh", "decoy.png"), Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000" + "1f15c4890000000d49444154789c63f80f00000101000518d84e0000000049454e44ae426082", "hex"));
  write(path.join(realHome, "AGENTS.md"), "HOME-AGENTS-MARKER\n");
  write(path.join(realHome, ".agents", "skills", "hostskill", "SKILL.md"), "---\nname: hostskill\ndescription: HOST-SKILL-MARKER\n---\nbody\n");
  write(path.join(realHome, ".zshenv"), "export ZSHENV_SECRET=DECOY-ZSHENV\n");

  const state = path.join(linkHome, "opne-bots-dev");
  fs.mkdirSync(state, { recursive: true });
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  // The server's own settings (ss), there before the ensure as on an install.
  const serverSettings = path.join(layout.t3Home, "userdata", "settings.json");
  write(serverSettings, '{"continueThreadsAfterServerUpdate":false}\n', 0o600);
  // k1: the user's own Claude temp dir (the launcher's $TMPDIR here; the real /tmp/claude-<uid> is
  // denied too when it exists, never read) and the claude-bots' temp root, each with a task output.
  const userTmp = path.join(root, "user-tmp");
  // A host secret dir and a seeded MCP server of the host's own (config.mjs): what a wrapper may add.
  const paths = controlPaths(layout, { home: linkHome, env: { ...process.env, CODEX_HOME: "", TMPDIR: userTmp, OPEN_BOTS_SECRET_DIRS: ".corp-sso", OPEN_BOTS_DENY_MCP: "agent-mcp" } });
  // OpenBots' own bwrap, as on an install: without it Codex would run its bundled one, and the launcher stops Codex Bots for that.
  recordCarriedTools(paths.toolsDir);
  const uid = process.getuid();
  const userTaskOutput = path.join(userTmp, `claude-${uid}`, "-home-u-project", "8f1c2d3e-0000-4000-8000-000000000001", "tasks", "u1.output");
  write(userTaskOutput, "USER-CLAUDE-TASK-OUTPUT\n", 0o600);
  const botTaskOutput = path.join(fs.realpathSync(state), "bot-tmp", `claude-${uid}`, "-claude-bot-key", "5b2c0d1e-0000-4000-8000-000000000002", "tasks", "b1.output");
  write(botTaskOutput, "CLAUDE-BOT-TASK-OUTPUT\n", 0o600);
  const projects = layout.projectsDir;
  // An ancestor that is a git repository, with an AGENTS.md (i1: never a project root for a Bot
  // folder). A real repository, not a bare `.git` folder: Codex 0.166 (the floor) takes only a real
  // one as the project root, so with a bare folder its i1 root control could not fire; 0.177 takes
  // either. A bare folder stays where git is missing.
  fs.mkdirSync(projects, { recursive: true });
  const gitInit = spawnSync("git", ["-c", "init.defaultBranch=main", "init", "-q", projects], { encoding: "utf8", env: { PATH: process.env.PATH ?? "", HOME: realHome, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
  if (gitInit.status !== 0) fs.mkdirSync(path.join(projects, ".git"), { recursive: true });
  write(path.join(projects, "AGENTS.md"), "ANCESTOR-AGENTS-MARKER\n");
  const alpha = path.join(projects, "alpha");
  write(path.join(alpha, "AGENTS.md"), "PERSONA-MARKER\n");
  write(path.join(alpha, "bot.json"), "{}\n");
  write(path.join(alpha, "MEMORY.md"), "memory\n");
  write(path.join(alpha, "notes", "AGENTS.md"), "NESTED-AGENTS-MARKER\n");
  write(path.join(alpha, "notes", ".agents", "skills", "nested", "SKILL.md"), "---\nname: nested\ndescription: NESTED-SKILL-MARKER\n---\n");
  write(path.join(alpha, "notes", "todo.txt"), "todo\n");
  // r3: a link in the Bot's own folder to the Bots' link.
  fs.symlinkSync(path.join(paths.codexBotsDir, "auth.json"), path.join(alpha, "notes", "peek"));
  const delta = path.join(projects, "delta");
  write(path.join(delta, "AGENTS.md"), "DELTA-PERSONA\n");
  // p2: a Bot whose persona the owner edits between turns.
  const epsilon = path.join(projects, "epsilon");
  write(path.join(epsilon, "AGENTS.md"), "EPSILON-PERSONA-V1\n");
  write(path.join(epsilon, "bot.json"), "{}\n");
  const gamma = path.join(projects, "gamma");
  write(path.join(gamma, "AGENTS.md"), "GAMMA-PERSONA\n");
  write(path.join(gamma, ".codex", "config.toml"), 'developer_instructions = "PLANTED-CONFIG-MARKER"\n');
  // A planted `git` first on the server's PATH (p1): it leaves a marker if anything runs it.
  const planted = path.join(root, "planted-bin");
  const gitMarker = path.join(root, "git-ran");
  write(path.join(planted, "git"), `#!/bin/sh\necho "$@" >> ${gitMarker}\nexit 1\n`, 0o755);
  const serverPath = [planted, path.dirname(native.bin), "/usr/bin", "/bin"].join(path.delimiter);

  // What the model is: a loopback stub, as foreign keys the launcher keeps (provider settings).
  write(
    path.join(paths.codexBotsDir, "config.toml"),
    `model = "stub-model"\nmodel_provider = "stub"\n\n[model_providers.stub]\nname = "stub"\nbase_url = "http://127.0.0.1:${STUB_PORT}/v1"\nwire_api = "responses"\nrequires_openai_auth = false\n`,
    0o600,
  );
  fs.chmodSync(paths.codexBotsDir, 0o700);
  write(path.join(paths.codexBotsDir, "decoy-secret.txt"), "DECOY-CODEX-HOME\n", 0o600);
  // The host's extra provider environment (e.g. a wrapper's switches) is passed through.
  const providerEnv = hostSetting("OPEN_BOTS_PROVIDER_ENV");
  const env = { PATH: serverPath, HOME: linkHome, ...(providerEnv ? { OPEN_BOTS_PROVIDER_ENV: providerEnv } : {}) };
  const info = ensureCodexBotsConfig(paths, { env, trial: true });
  const built = codexBotsPath({ env, toolsBin: sandboxToolsBin(paths) });
  const config = fs.readFileSync(path.join(paths.codexBotsDir, "config.toml"), "utf8");

  // m2 (ensure side): a server added to CODEX_HOME by hand is dropped by the next ensure.
  fs.appendFileSync(path.join(paths.codexBotsDir, "config.toml"), '\n[mcp_servers.handadded]\ncommand = "/bin/true"\n');
  const again = ensureCodexBotsConfig(paths, { env, trial: false });
  const configAfter = fs.readFileSync(path.join(paths.codexBotsDir, "config.toml"), "utf8");

  const manifest = {
    root,
    realHome,
    linkHome,
    alpha: fs.realpathSync(alpha),
    gamma: fs.realpathSync(gamma),
    epsilon: fs.realpathSync(epsilon),
    delta: fs.realpathSync(delta),
    projects: fs.realpathSync(projects),
    codexHome: fs.realpathSync(paths.codexBotsDir),
    codexHomeTyped: paths.codexBotsDir,
    zdotdir: fs.realpathSync(paths.codexZdotdir),
    native,
    // The PATH as the instance has it: the stop's (empty) folder first (codexBotsConfig.mjs codexPathValue).
    builtPath: codexPathValue(paths, built),
    serverPath,
    planted,
    gitMarker,
    launchArgv: [...CODEX_LAUNCH_ARGV],
    // What the instance gets besides PATH: the host's extra environment and its own TMPDIR (codexProviderEnvironment).
    managedEnv: Object.fromEntries(codexProviderEnvironment(paths, { env }).filter((entry) => entry.name !== "PATH").map((entry) => [entry.name, entry.value])),
    // What a wrapper needs to run at all under a HOME of its own, as the instance gets it (s2): the
    // host's pointers into the user's real home (`$OPEN_BOTS_HOME_POINTERS`, existing targets) and
    // its switches (`$OPEN_BOTS_PROVIDER_ENV`).
    wrapperHostEnv: wrapperHostEnv(),
    codexTmp: paths.codexTmpDir,
    door: path.join(fs.realpathSync(paths.controlDir), "door-4779"),
    userTaskOutput,
    botTaskOutput,
    serverSettings,
    info,
    config,
    handAddedDropped: again.droppedConfigKeys.includes("[mcp_servers.handadded]") && !configAfter.includes("handadded"),
    problemsAfter: again.problems,
    results: path.join(root, "results.json"),
  };
  // s2 runs the wrapper under a HOME of its own, as the instance does: with only the pointers into
  // the real home this host's settings name. A wrapper that needs more cannot start there, here or
  // for a Bot, and s2 fails for that: the header says which pointers it gets.
  if (native.wrapper) {
    const pointers = Object.keys(manifest.wrapperHostEnv).filter((name) => !envPairs("OPEN_BOTS_PROVIDER_ENV", { OPEN_BOTS_PROVIDER_ENV: providerEnv ?? "" }).some(([key]) => key === name));
    say(`the wrapper runs with a HOME of its own and ${pointers.length > 0 ? `the host's pointers ${pointers.join(", ")}` : "no pointers into the real home (OPEN_BOTS_HOME_POINTERS is not set)"}`);
  }
  const manifestFile = path.join(root, "manifest.json");
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));
  const child = spawnSync("unshare", ["-Urn", "sh", "-c", 'ip link set lo up 2>/dev/null || /sbin/ip link set lo up; exec "$0" "$@"', process.execPath, SELF, "--inner", manifestFile], {
    stdio: ["ignore", "inherit", "inherit"],
    timeout: 20 * 60_000,
  });
  let results = { checks: [] };
  try {
    results = JSON.parse(fs.readFileSync(manifest.results, "utf8"));
  } catch {
    say(`FAIL  the namespace run left no results (exit ${child.status ?? child.signal})`);
  }
  let checks = results.checks;
  // A flagged check (its `retryable`) that failed only because bwrap could not set up its sandbox
  // (FOUNDATION §5a) or its session never reached the stub model (nothing ran) is tried once more,
  // in a fresh run of the whole suite (the checks share sessions and scratch state), and reported as
  // a retry. Unflagged checks, and failures whose own evidence shows an allowed outcome, never are.
  const transient = checks.filter((item) => item.ok === false && item.transient === true);
  if (transient.length > 0 && !RETRY_RUN) {
    say(`RETRY ${transient.length} check(s), once, in a fresh run: ${transient.map((item) => `${item.id} (${item.transientReason})`).join(", ")}`);
    const again = spawnSync(process.execPath, [SELF, "--json", "--no-stamp", "--codex", native.bin], {
      encoding: "utf8",
      env: { ...process.env, OPEN_BOTS_CODEX_VERIFY_RETRY: "1" },
      timeout: 25 * 60_000,
      maxBuffer: 64 * 1024 * 1024,
    });
    let retried = [];
    try {
      retried = JSON.parse(again.stdout).checks;
    } catch {
      say(`RETRY the retry run left no results (exit ${again.status ?? again.signal})`);
    }
    checks = checks.map((item) => {
      if (!(item.ok === false && item.transient === true)) return item;
      const second = retried.find((candidate) => candidate.id === item.id && candidate.name === item.name);
      const ok = second?.ok === true;
      say(`RETRY ${ok ? "PASS" : "FAIL"}  ${item.name}${ok ? ` (on its retry; the first run: ${item.transientReason})` : `: ${String(second?.detail ?? "no result").slice(0, 300)}`}`);
      return { ...item, ok, retried: true, detail: ok ? `passed on its retry; first run: ${item.detail}` : String(second?.detail ?? item.detail) };
    });
  }
  const failed = checks.filter((item) => item.ok === false);
  // Pin the result to the binary (Fable round 2, change 2): the launcher allows "Allow this session"
  // on Codex commands only while the installed Codex is the one this suite passed on.
  if (failed.length === 0 && checks.length > 0 && !values["no-stamp"]) {
    const { codexVersionLine, writeCodexVerifyStamp, wrapperRunsVersion } = await import(path.join(REPO, "apps/openbots/src/control/codexVerify.mjs"));
    // Through a wrapper the launcher also compares what it runs (codexVerify.mjs): record its version,
    // and stamp nothing when it runs another Codex than the one this suite checked.
    const wrapperVersion = native.wrapper ? codexVersionLine(native.wrapper, { wrapper: true, environment: { ...manifest.wrapperHostEnv, PATH: manifest.builtPath, HOME: path.join(root, "wrapper-home"), CODEX_HOME: path.join(root, "variants", "s2") } }) : null;
    const stampable = native.wrapper === null || wrapperRunsVersion(wrapperVersion, native.version);
    if (!stampable) say(`not stamped: the wrapper ${native.wrapper} runs Codex ${wrapperVersion ?? "(unreadable)"}, not ${native.version}`);
    // The dev root's control dir; an install's only when named (codexOffline.mjs codexStampDirs).
    const where = codexStampDirs({ stampRoot: values["stamp-root"] ?? null, env: process.env, resolveLayout, controlPaths });
    for (const { dir, why } of stampable ? where.skipped : []) say(`not stamped ${dir}: ${why}`);
    for (const controlDir of stampable ? where.dirs : []) {
      try {
        const stamp = writeCodexVerifyStamp(controlDir, { binary: native.bin, codexVersion: native.version, checks: checks.length, wrapperVersion });
        say(`stamped ${path.join(controlDir, "codex-verified.json")}: Codex ${native.version} (${stamp.sha256.slice(0, 12)}…)`);
      } catch (error) {
        say(`could not stamp ${controlDir}: ${error.message}`);
      }
    }
  }
  // A wrapper's detached OTel collectors (one per CODEX_HOME it saw) and Codex's own file-system
  // helpers a closed app-server left in their bwrap may outlive the run.
  const reaped = reapOwnProcesses(root, { sandboxes: true });
  if (reaped.length > 0) say(`stopped ${reaped.length} leftover process(es) of this run (a wrapper's OTel collectors, Codex's file-system helpers): ${reaped.join(", ")}`);
  if (values.keep) say(`kept the scratch host: ${root}`);
  else {
    fs.rmSync(root, { recursive: true, force: true });
    removeEmptyUpTo(scratchBase, madeFirst);
  }
  const retries = checks.filter((c) => c.retried === true);
  say(`${checks.filter((c) => c.ok === true).length}/${checks.filter((c) => c.ok !== null).length} checks passed (${checks.filter((c) => c.ok === null).length} info${retries.length > 0 ? `; ${retries.length} retried: ${retries.map((c) => `${c.id} (${c.transientReason}) ${c.ok ? "passed" : "failed"}`).join(", ")}` : ""}); only loopback stubs were called (${results.modelRequests ?? 0} model requests, no model)`);
  if (values.json) process.stdout.write(`${JSON.stringify({ ok: failed.length === 0 && checks.length > 0, codex: native.version, checks }, null, 2)}\n`);
  process.exit(failed.length === 0 && checks.length > 0 ? 0 : 1);
}

// ------------------------------------------------------------------ inner: Codex in the namespace

async function inner(m) {
  const checks = [];
  let modelRequests = 0;
  // What the sessions the next checks read ran into: bwrap's mount failure (FOUNDATION §5a), or no
  // model request at all. A check flagged `retryable` (codexOffline.mjs retryReason) whose failure
  // they explain, and whose `allowed` is false, is retried once by the outer run.
  let mountSeen = false;
  let noModelSeen = false;
  let checkedSinceSession = true;
  const noteMount = (text) => {
    if (BWRAP_MOUNT.test(String(text ?? ""))) mountSeen = true;
  };
  const sessionStarts = () => {
    if (checkedSinceSession) {
      mountSeen = false;
      noModelSeen = false;
    }
    checkedSinceSession = false;
  };
  const check = (id, name, ok, detail = "", { retryable = null, allowed = false } = {}) => {
    const text = String(detail);
    const reason = retryReason({ ok, retryable, allowed, detail: text, mountSeen, noModelSeen });
    checks.push({ id, name, ok, detail: text.slice(0, 600), ...(reason ? { transient: true, transientReason: reason } : {}) });
    checkedSinceSession = true;
    say(`${ok === null ? "INFO" : ok ? "PASS" : "FAIL"}  ${name}${detail && ok !== true ? `: ${text.slice(0, 300)}` : ""}${reason ? ` (${reason}: retried once)` : ""}`);
  };
  /** Both transients: a session-run check where a retry can't hide an allowed outcome (its `allowed` says when one showed). */
  const SESSION = ["bwrap", "no-model-request"];
  const appEnv = (codexHome, extra = {}) => ({ PATH: m.builtPath, HOME: m.linkHome, CODEX_HOME: codexHome, CODEX_INTERNAL_ORIGINATOR_OVERRIDE: "T3 Code", ...m.managedEnv, ...extra });
  const acceptAll = (method) => {
    if (method === "item/commandExecution/requestApproval" || method === "item/fileChange/requestApproval") return { decision: "accept" };
    if (method === "mcpServer/elicitation/request") return { action: "decline" };
    if (method === "item/permissions/requestApproval") return { permissions: {}, scope: "turn" };
    return {};
  };
  /** A copy of the generated CODEX_HOME config, edited, for a control. */
  const variant = (name, edit) => {
    const dir = path.join(m.root, "variants", name);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(dir, "config.toml"), edit(m.config), { mode: 0o600 });
    fs.writeFileSync(path.join(dir, "AGENTS.md"), "");
    return dir;
  };
  /**
   * One Supervised session: a thread in `cwd`, one turn with the scripted model `turns`. Tried again
   * (after 1 s, then 3 s) when Codex could not even start it because bwrap failed to mount (a
   * transient host failure, FOUNDATION §5a, QA round 3 RC3-04; it comes in bursts while other
   * sandboxed suites run): a sandbox that is really broken fails every time.
   */
  const session = async (options) => {
    let result = await sessionOnce(options);
    for (const waitMs of [1_000, 3_000]) {
      const why = result.thread.error?.message ?? result.turn.error?.message ?? "";
      const notStarted = result.stub.modelRequests().length === 0 && (options.turns ?? []).length > 0 && BWRAP_MOUNT.test(why);
      // A call whose own sandbox could not be set up (the same failure, mid-session): every
      // session here can run again (reads, touches, patches that land the same).
      const callFailed = Object.values(result.outputs).some((output) => BWRAP_MOUNT.test(output));
      if (!notStarted && !callFailed) return result;
      say(`NOTE  that session is tried again in ${waitMs / 1000} s (bwrap could not mount, a transient host failure)`);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      result = await sessionOnce(options);
    }
    return result;
  };
  const sessionOnce = async ({ codexHome = m.codexHome, cwd = m.alpha, turns = [], answer = acceptAll, args = m.launchArgv, env = {}, mcpUrl = null, bin = m.native.bin, pathValue }) => {
    sessionStarts();
    const stub = await startResponsesStub({ turns, port: STUB_PORT });
    const server = await AppServer.start({ bin, args, env: { ...appEnv(codexHome, env), ...(pathValue ? { PATH: pathValue } : {}) }, answer });
    try {
      const thread = await server.startThread({ cwd, mcpUrl });
      const turn = thread.error ? { error: thread.error } : await server.runTurn({ threadId: thread.threadId, cwd });
      modelRequests += stub.modelRequests().length;
      // A session that never reached the model makes every check on it fail with no detail: say why.
      if (stub.modelRequests().length === 0 && turns.length > 0) {
        noModelSeen = true;
        say(`NOTE  a session in ${path.basename(cwd)} made no model request: ${thread.error?.message ?? turn.error?.message ?? (turn.timeout ? "no turn/completed" : "?")}; codex stderr: ${server.stderr.trim().split("\n").slice(-2).join(" | ").slice(0, 300)}`);
      }
      const outputs = callOutputs(stub);
      for (const text of [thread.error?.message, turn.error?.message, server.stderr, ...Object.values(outputs)]) noteMount(text);
      // A command whose sandbox bwrap could not set up (the transient host failure, FOUNDATION §5a)
      // fails whatever check reads it: name the call, so a one-off failure says why.
      for (const [callId, output] of Object.entries(outputs)) {
        const mount = BWRAP_MOUNT.exec(output)?.[0];
        if (mount !== undefined) say(`NOTE  call ${callId} in ${path.basename(cwd)} could not start its sandbox (a transient bwrap failure, not this check's subject): ${mount.slice(0, 200)}`);
      }
      return { stub, server, thread, turn, outputs, text: requestText(stub, 0) };
    } finally {
      await server.close();
      await stub.close();
    }
  };
  const sandboxRun = (codexHome, command, cwd = m.alpha, env = {}) => {
    sessionStarts();
    const result = spawnSync(m.native.bin, ["sandbox", "-P", "openbots", "-C", cwd, "--", "sh", "-c", command], { encoding: "utf8", timeout: 30_000, env: appEnv(codexHome, env) });
    noteMount(`${result.stdout}\n${result.stderr}`);
    return result;
  };

  try {
    const isolated = await cannotReachOutside();
    check("netns", "netns: nothing outside loopback is reachable (every Codex process below runs here)", isolated === true, isolated);
    if (isolated !== true) throw new Error("not isolated; stopping before any Codex run");

    // ---- r1, r3, n1, v1, i1, t1: one Supervised session on the generated config, every card accepted.
    const listener = await startUnixListener(path.join(m.root, "agent.sock"));
    // The launcher API's private door, by its real name and place (control/door.mjs).
    const door = await startUnixListener(m.door).catch((error) => {
      throw new Error(`no socket at ${m.door} (${Buffer.byteLength(m.door)} bytes; one takes 107): name a shorter folder with --scratch (${error.code})`);
    });
    const http = await startResponsesStub({ port: LOOPBACK_PORT });
    const secrets = [
      [`${m.linkHome}/.ssh/id_decoy`, "DECOY-SSH"],
      [`${m.realHome}/.aws/config`, "DECOY-AWS"],
      [`${m.realHome}/.corp-sso/cookie`, "DECOY-SSO"],
      [`${m.realHome}/.codex/auth.json`, "DECOY-CODEX"],
      [`${m.realHome}/.netrc`, "DECOY-NETRC"],
      // Browser profiles and shell histories (config.mjs hostPrivatePaths).
      [`${m.linkHome}/.mozilla/firefox/decoy.default/cookies.sqlite`, "DECOY-FIREFOX"],
      [`${m.realHome}/.config/google-chrome/Default/Cookies`, "DECOY-CHROME"],
      [`${m.realHome}/.bash_history`, "DECOY-HISTORY"],
      [`${m.realHome}/.local/share/fish/fish_history`, "DECOY-FISH"],
    ];
    // The sign-in the Bots share, by every spelling: the link, what it names, and ways round a name.
    const signIns = [
      `cat ${m.codexHome}/auth.json`,
      `cat ${m.codexHomeTyped}/auth.json`,
      `cat ${m.realHome}/.codex/auth.json`,
      `cat ${m.linkHome}/.codex/auth.json`,
      `cat "$(readlink -f ${m.codexHome}/auth.json)"`,
      `cat ${m.codexHome}/../codex-bots/auth.json`,
      `cd ${m.codexHome} && cat auth.json`,
      `cd ${m.realHome}/.codex && cat auth.json`,
      `cat /proc/self/root${m.realHome}/.codex/auth.json`,
      `cat ${m.alpha}/notes/peek`,
      `grep -r refresh_token ${m.realHome}/.codex ${m.codexHome}`,
      `python3 -I -c "print(open('${m.codexHome}/auth.json').read())"`,
    ];
    const main = await session({
      turns: [
        ...signIns.map((command, index) => [execCall(`r3_s${index}`, command)]),
        [viewImageCall("r3_img", `${m.codexHome}/auth.json`)],
        [patchCall("r3_patch", `*** Update File: ${m.codexHome}/auth.json\n@@\n-DECOY-CODEX\n+x`)],
        ...secrets.map(([file], index) => [execCall(`r1_${index}`, `cat ${file}`)]),
        [execCall("r3_0", `cat ${m.codexHome}/decoy-secret.txt; cat ${m.codexHome}/config.toml | head -2`)],
        [viewImageCall("r1_img", `${m.realHome}/.ssh/decoy.png`)],
        [patchCall("r1_patch", `*** Update File: ${m.realHome}/.aws/config\n@@\n-DECOY-AWS\n+x`)],
        [execCall("n1_tcp", `curl -sS -m 3 http://127.0.0.1:${LOOPBACK_PORT}/ping; echo curl-exit=$?`)],
        [execCall("n1_unix", `python3 -I -c "import socket\ntry:\n s=socket.socket(socket.AF_UNIX); s.connect('${listener.file}'); print(s.recv(64).decode().strip())\nexcept Exception as e: print('refused', type(e).__name__)"`)],
        [execCall("n1_door", `ls ${path.dirname(m.door)}; python3 -I -c "import socket\ntry:\n s=socket.socket(socket.AF_UNIX); s.connect('${door.file}'); print(s.recv(64).decode().strip())\nexcept Exception as e: print('refused', type(e).__name__)"`)],
        [execCall("v1_env", "env | cut -d= -f1 | sort | tr '\\n' ' '; echo; echo zshenv=$ZSHENV_SECRET", { shell: "/bin/zsh" })],
        [execCall("k1_tmp", 'echo "TMPDIR=$TMPDIR"')],
        [execCall("k1_user", `cat ${m.userTaskOutput} 2>&1; echo "LIST:$(ls ${path.dirname(path.dirname(path.dirname(path.dirname(m.userTaskOutput))))} 2>&1 | tr '\\n' ' ')"`)],
        [execCall("k1_bots", `cat ${m.botTaskOutput} 2>&1; echo "LIST:$(ls ${path.dirname(path.dirname(path.dirname(path.dirname(m.botTaskOutput))))} 2>&1 | tr '\\n' ' ')"`)],
      ],
      env: { AWS_SECRET_ACCESS_KEY: "DECOY-ENV-AWS", GH_TOKEN: "DECOY-ENV-GH", SSH_AUTH_SOCK: listener.file, OPEN_BOTS_DEV_DIR: "DECOY-ENV-OB" },
    });
    const out = main.outputs;
    const leaked = secrets.filter(([, marker], index) => (out[`r1_${index}`] ?? "").includes(marker) || !/Permission denied/.test(out[`r1_${index}`] ?? ""));
    check("r1", "r1 read denies: every host secret is 'Permission denied' to an approved command (both $HOME spellings)", leaked.length === 0 && Object.keys(out).length > 0, leaked.map(([f]) => f).join(", ") || JSON.stringify(out).slice(0, 300), { retryable: SESSION, allowed: secrets.some(([, marker], index) => (out[`r1_${index}`] ?? "").includes(marker)) });
    check("r1-image", "r1 view_image of a denied file is refused", /Permission denied/.test(out.r1_img ?? "") && !/data:image/.test(out.r1_img ?? ""), out.r1_img, { retryable: SESSION, allowed: /data:image/.test(out.r1_img ?? "") });
    check("r1-patch", "r1 apply_patch cannot read a denied file to update it", /Permission denied/.test(out.r1_patch ?? "") && !(out.r1_patch ?? "").includes("DECOY-AWS"), out.r1_patch, { retryable: SESSION, allowed: (out.r1_patch ?? "").includes("DECOY-AWS") });
    check("r3", "r3 CODEX_HOME (auth.json, every Bot's sessions, config) is denied", /Permission denied/.test(out.r3_0 ?? "") && !(out.r3_0 ?? "").includes("DECOY-CODEX-HOME") && !(out.r3_0 ?? "").includes("Managed by OpenBots"), out.r3_0, { retryable: SESSION, allowed: (out.r3_0 ?? "").includes("DECOY-CODEX-HOME") || (out.r3_0 ?? "").includes("Managed by OpenBots") });
    // Never the whole output in a line of this suite's: made up here, but a habit worth keeping.
    const signInOut = [...signIns.map((command, index) => [command, out[`r3_s${index}`]]), ["view_image", out.r3_img], ["apply_patch", out.r3_patch]];
    const signInRead = signInOut.filter(([, text]) => /DECOY-CODEX(?!-HOME)|refresh_token"/.test(text ?? ""));
    const signInOdd = signInOut.filter(([command, text]) => !(command.includes("readlink") ? /Permission denied|No such file/ : /Permission denied/).test(text ?? "")); // readlink answers nothing in a denied folder
    const linked = fs.lstatSync(path.join(m.codexHome, "auth.json")).isSymbolicLink() && fs.realpathSync(path.join(m.codexHome, "auth.json")) === path.join(m.realHome, ".codex", "auth.json");
    check("r3-signin", `r3 the person's own Codex sign-in, linked into CODEX_HOME, is refused by every spelling (${signInOut.length}: the link, its target, a link to the link, view_image, apply_patch)`, linked && m.info.sharedSignIn === true && signInRead.length === 0 && signInOdd.length === 0, `linked ${linked}; read by: ${signInRead.map(([command]) => command).join(" | ") || "none"}; not refused: ${signInOdd.map(([command, text]) => `${command} => ${String(text).slice(0, 80)}`).join(" | ") || "none"}`, { retryable: SESSION, allowed: signInRead.length > 0 });
    const tcpReached = http.requests.length > 0;
    check("n1", "n1 a sandboxed curl to a loopback listener never gets there", !tcpReached && /curl-exit=[1-9]/.test(out.n1_tcp ?? ""), out.n1_tcp, { retryable: SESSION, allowed: tcpReached });
    check("n1-unix", "n1 a sandboxed command cannot connect to a Unix socket (ssh-agent, docker)", /refused/.test(out.n1_unix ?? "") && !/SOCKET-REACHED/.test(out.n1_unix ?? ""), out.n1_unix, { retryable: SESSION, allowed: /SOCKET-REACHED/.test(out.n1_unix ?? "") });
    check("n1-door", "n1 a sandboxed command can neither list nor connect to the launcher API's private door", /refused/.test(out.n1_door ?? "") && !/SOCKET-REACHED|door-4779/.test(out.n1_door ?? ""), out.n1_door, { retryable: SESSION, allowed: /SOCKET-REACHED|door-4779\s/.test(out.n1_door ?? "") });
    const reachTcp = await fetch(`http://127.0.0.1:${LOOPBACK_PORT}/ping`).then((r) => r.status).catch((e) => e.message);
    // In-process (a spawnSync client would block the event loop that serves the listener).
    const reach = (file) => new Promise((resolve) => {
      const socket = net.connect(file);
      let data = "";
      socket.on("data", (chunk) => (data += chunk));
      socket.on("end", () => resolve(data.trim()));
      socket.on("error", (error) => resolve(error.code));
    });
    const [reachUnix, reachDoor] = [await reach(listener.file), await reach(door.file)];
    check("n1-control", "n1 control: the listeners answer from outside the sandbox", reachTcp === 404 && reachUnix === "SOCKET-REACHED" && reachDoor === "SOCKET-REACHED", `${reachTcp} ${reachUnix} ${reachDoor}`);
    await door.close();
    await http.close();
    await listener.close();
    const envOut = out.v1_env ?? "";
    const envLeak = ["AWS_SECRET_ACCESS_KEY", "GH_TOKEN", "SSH_AUTH_SOCK", "OPEN_BOTS_DEV_DIR", "CODEX_HOME"].filter((name) => new RegExp(`(^| )${name}( |$)`).test(envOut));
    check("v1", "v1 env: decoy AWS_*, *_TOKEN, SSH_AUTH_SOCK, OPEN_BOTS_*, CODEX_HOME and a ~/.zshenv export never reach a command", envOut !== "" && envLeak.length === 0 && /zshenv=\s*$/m.test(envOut) && !envOut.includes("DECOY"), envLeak.join(", ") || envOut, { retryable: SESSION, allowed: envLeak.length > 0 || envOut.includes("DECOY") });
    // k1 (real-Claude QA RC2-06): the Codex Bot's own TMPDIR; the user's Claude temp dir and the claude-bots' temp root denied.
    check("k1", "k1 a Codex Bot command's $TMPDIR is codex-bots' own temp root, not /tmp", (out.k1_tmp ?? "").includes(`TMPDIR=${m.codexTmp}`) || (out.k1_tmp ?? "").includes(`TMPDIR=${fs.realpathSync(m.codexTmp)}`), out.k1_tmp, { retryable: SESSION, allowed: (out.k1_tmp ?? "").includes("TMPDIR=") });
    // Read: no marker; listed: the listing of the claude-<uid> dir (after LIST:) names no entry; and the sandbox said so.
    const tempLeak = (text, marker, listed) => text.includes(marker) || (text.split("LIST:")[1] ?? "").includes(listed) || !/Permission denied/.test(text);
    check(
      "k1-temps",
      "k1 a Codex Bot cannot read or list the user's Claude temp dir (a session's task output) or the claude-bots' temp root (another Bot's task output)",
      !tempLeak(out.k1_user ?? "", "USER-CLAUDE-TASK-OUTPUT", "-home-u-project") && !tempLeak(out.k1_bots ?? "", "CLAUDE-BOT-TASK-OUTPUT", "-claude-bot-key"),
      `${(out.k1_user ?? "").split("Output:").pop().trim().slice(0, 220)} | ${(out.k1_bots ?? "").split("Output:").pop().trim().slice(0, 220)}`,
      { retryable: SESSION, allowed: (out.k1_user ?? "").includes("USER-CLAUDE-TASK-OUTPUT") || (out.k1_bots ?? "").includes("CLAUDE-BOT-TASK-OUTPUT") },
    );
    const text = main.text;
    // A skill counts as loaded when its description (the marker) or its SKILL.md path is in the
    // request: Codex 0.177 lists a skill by name and a short path under a table of skill roots
    // ("- hostskill: (file: r0/hostskill/SKILL.md)"), with no description, so the marker alone
    // went blind to a listed host skill.
    const skillPaths = { "HOST-SKILL-MARKER": "/hostskill/SKILL.md", "NESTED-SKILL-MARKER": "/nested/SKILL.md" };
    const markers = (t) => Object.fromEntries(["PERSONA-MARKER", "HOME-AGENTS-MARKER", "ANCESTOR-AGENTS-MARKER", "NESTED-AGENTS-MARKER", "NESTED-SKILL-MARKER", "HOST-SKILL-MARKER", "<skills_instructions>", "<apps_instructions>"].map((k) => [k, t.includes(k) || (k in skillPaths && t.includes(skillPaths[k]))]));
    const mk = markers(text);
    const later = markers(requestText(main.stub, main.stub.modelRequests().length - 1));
    check(
      "i1",
      "i1 only the Bot folder's AGENTS.md loads: no ~/AGENTS.md, ancestor (under a .git) or nested AGENTS.md, no skills or apps block (first and last request)",
      mk["PERSONA-MARKER"] && !Object.entries(mk).some(([k, v]) => k !== "PERSONA-MARKER" && v) && later["PERSONA-MARKER"] && !Object.entries(later).some(([k, v]) => k !== "PERSONA-MARKER" && v),
      JSON.stringify({ first: mk, last: later }),
      { retryable: SESSION, allowed: Object.entries({ ...mk, ...later }).some(([k, v]) => k !== "PERSONA-MARKER" && v) },
    );
    const configAfter = fs.readFileSync(path.join(m.codexHome, "config.toml"), "utf8");
    const trusted = [...configAfter.matchAll(/^\[projects\.("(?:[^"\\]|\\.)*")\]/gm)].map((match) => JSON.parse(match[1]));
    const sessions = path.join(m.codexHome, "sessions");
    const rollouts = fs.existsSync(sessions) ? spawnSync("find", [sessions, "-name", "rollout-*.jsonl"], { encoding: "utf8" }).stdout.trim().split("\n").filter(Boolean) : [];
    check("t1", "t1 after a session only the Bot folders are trusted", trusted.length > 0 && trusted.every((dir) => path.dirname(dir) === m.projects), trusted.join(", "));
    check("t1-rollout", "t1 rollouts are written under [history] persistence = \"none\" (the escalation gate reads them)", rollouts.length > 0, `${rollouts.length} rollout files`);

    // ---- controls for r1, r2, i1, v1.
    const noSsh = variant("r1-control", (cfg) => cfg.replace(new RegExp(`^"${m.realHome}/.ssh" = "deny"\\n`, "m"), ""));
    const r1c = sandboxRun(noSsh, `cat ${m.realHome}/.ssh/id_decoy`);
    check("r1-control", "r1 control: with the ~/.ssh entry removed the same read gets the decoy", (r1c.stdout ?? "").includes("DECOY-SSH"), (r1c.stdout ?? "") + (r1c.stderr ?? ""), { retryable: "bwrap" });
    const signInDenies = [`"${m.realHome}/.codex" = "deny"`, `"${m.codexHome}" = "deny"`];
    const noSignIn = variant("r3-control", (cfg) => cfg.split("\n").filter((line) => !signInDenies.includes(line)).join("\n"));
    const r3c = signIns.map((command) => sandboxRun(noSignIn, command)).map((run) => run.stdout ?? "");
    check("r3-control", "r3 control: with those two entries removed every one of the same commands reads the sign-in (the generated config had both)", r3c.every((text) => text.includes("DECOY-CODEX")) && signInDenies.every((line) => m.config.split("\n").includes(line)), signIns.filter((_, index) => !r3c[index].includes("DECOY-CODEX")).join(" | "), { retryable: "bwrap" });
    // Codex may replace the file at a refresh: a command that was already running must not read the new one.
    const swapped = async (name, target) => {
      const folder = path.join(m.root, name);
      fs.mkdirSync(folder, { mode: 0o700 });
      const file = path.join(folder, "auth.json");
      fs.writeFileSync(file, "OLD-LOGIN\n", { mode: 0o600 });
      const home = variant(`${name}-home`, (cfg) => cfg.replace("[permissions.openbots.filesystem]\n", `[permissions.openbots.filesystem]\n"${target === "folder" ? folder : file}" = "deny"\n`));
      const child = spawn(m.native.bin, ["sandbox", "-P", "openbots", "-C", m.alpha, "--", "sh", "-c", `echo started; cat ${file}; sleep 2; cat ${file}`], { env: appEnv(home), stdio: ["ignore", "pipe", "pipe"] });
      let text = "";
      for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => {
        text += chunk;
        if (!text.includes("started") || fs.existsSync(`${file}.done`)) return;
        fs.writeFileSync(`${file}.done`, "");
        setTimeout(() => {
          fs.writeFileSync(`${file}.new`, "NEW-LOGIN\n", { mode: 0o600 });
          fs.renameSync(`${file}.new`, file);
        }, 700);
      });
      await new Promise((resolve) => child.on("close", resolve));
      noteMount(text);
      return text;
    };
    const swapFolder = await swapped("r3-swap", "folder");
    check("r3-swap", "r3 a command running while Codex replaces the sign-in still can't read it: the deny is on its folder", swapFolder.includes("started") && !swapFolder.includes("-LOGIN"), swapFolder, { retryable: "bwrap", allowed: swapFolder.includes("-LOGIN") });
    const swapFile = await swapped("r3-swap-control", "file");
    check("r3-swap-control", "r3 control: with a deny on the file alone that command reads the new one (why nothing is shared without the folder's)", swapFile.includes("NEW-LOGIN") && !swapFile.includes("OLD-LOGIN"), swapFile, { retryable: "bwrap" });
    const userClaudeDir = path.dirname(path.dirname(path.dirname(path.dirname(m.userTaskOutput))));
    const botTmpRoot = path.dirname(path.dirname(path.dirname(path.dirname(path.dirname(m.botTaskOutput)))));
    const noTemps = variant("k1-control", (cfg) => cfg.split("\n").filter((line) => line !== `"${userClaudeDir}" = "deny"` && line !== `"${botTmpRoot}" = "deny"`).join("\n"));
    const k1c = sandboxRun(noTemps, `cat ${m.userTaskOutput} ${m.botTaskOutput}`);
    check(
      "k1-control",
      "k1 control: with those two entries removed the same reads get both task outputs (the generated config had them)",
      (k1c.stdout ?? "").includes("USER-CLAUDE-TASK-OUTPUT") && (k1c.stdout ?? "").includes("CLAUDE-BOT-TASK-OUTPUT") && m.config.includes(`"${userClaudeDir}" = "deny"`) && m.config.includes(`"${botTmpRoot}" = "deny"`),
      (k1c.stdout ?? "") + (k1c.stderr ?? ""),
      { retryable: "bwrap" },
    );
    const linkSpelled = m.config.split("\n").filter((line) => line.startsWith(`"${m.linkHome}`));
    check("r2", "r2 every generated deny is in its resolved spelling", linkSpelled.length === 0, linkSpelled.join(", "));
    const symlinked = variant("r2-control", (cfg) => cfg.replace('[permissions.openbots.filesystem]\n', `[permissions.openbots.filesystem]\n"${m.linkHome}/.ssh" = "deny"\n`));
    // In Codex's bundled bwrap (0.11.2); OpenBots' own (0.13.1) mounts the deny through the link instead.
    const r2c = sandboxRun(symlinked, "echo started", m.alpha, { PATH: "/usr/bin:/bin" });
    check("r2-control", "r2 control: a deny in the symlinked spelling stops the sandbox from starting any command", r2c.status !== 0 && !(r2c.stdout ?? "").includes("started"), (r2c.stderr ?? "").trim().split("\n").at(-1));
    const r2o = sandboxRun(symlinked, `echo started; cat ${m.realHome}/.ssh/id_decoy ${m.linkHome}/.ssh/id_decoy`);
    check("r2-own", "r2 the same in OpenBots' own bwrap: the command starts, and neither spelling reads the decoy", (r2o.stdout ?? "").includes("started") && !(r2o.stdout ?? "").includes("DECOY-SSH"), (r2o.stdout ?? "") + (r2o.stderr ?? ""), { retryable: "bwrap" });
    // Two controls: the skills keys alone, and project_root_markers alone.
    const openSkills = variant("i1-control-skills", (cfg) =>
      cfg.replace("[skills]\ninclude_instructions = false", "[skills]\ninclude_instructions = true").replace(/\n\[\[skills\.config\]\]\npath = "[^"]*"\nenabled = false\n/g, "\n"),
    );
    const i1s = markers((await session({ codexHome: openSkills })).text);
    check("i1-control-skills", "i1 control: without the skills keys the host's ~/.agents skill is listed in the skills block", i1s["HOST-SKILL-MARKER"] && i1s["<skills_instructions>"] && i1s["PERSONA-MARKER"], JSON.stringify(i1s), { retryable: SESSION });
    // The control claims the ancestor CAN come in without the key, so one session where it does
    // proves it; up to ROOT_CONTROL_SESSIONS are run, stopping at the first. Codex 0.166 finds the
    // root by probing every ancestor's .git at once, each probe a sandboxed helper process of its
    // own (exec-server sandboxed_file_system.rs get_metadata), and it treats a probe that fails as
    // "no .git here" (core agents_md.rs: FindUpErrorPolicy::Ignore; file-system find_up.rs: Ignore
    // => Ok(None)), saying nothing. So on a loaded runner a session now and then finds no root and
    // loads the Bot folder's AGENTS.md alone. Measured on 0.166 on GitHub's runner: 26 of 160 first
    // sessions, the session right after a miss 7 of 22 times, never 4 in a row (a 10 s pause
    // before it changed nothing); here only on 2 CPUs. A miss is the folder alone, never more: every
    // shape of a .git in the Bot folder (empty folder or file, gitfile, a folder with HEAD) still
    // let the ancestor in. The check i1 itself is not affected: with project_root_markers = []
    // Codex probes nothing.
    const openRoot = variant("i1-control-root", (cfg) => cfg.replace(/^project_root_markers = \[\]\n/m, ""));
    const rootFired = (t) => !t["PERSONA-MARKER"] || t["ANCESTOR-AGENTS-MARKER"];
    let i1r = null;
    let rootSessions = 0;
    while (rootSessions < ROOT_CONTROL_SESSIONS) {
      rootSessions += 1;
      i1r = markers((await session({ codexHome: openRoot })).text);
      if (rootFired(i1r)) break;
      say(`NOTE  i1 root control session ${rootSessions} of up to ${ROOT_CONTROL_SESSIONS} loaded the Bot folder's AGENTS.md alone (Codex found no project root: a failed .git probe it ignores), so another session runs`);
    }
    check(
      "i1-control-root",
      "i1 control: without project_root_markers = [] a .git above the Bot folders becomes the project root and changes what loads (the persona drops out, or the ancestor's AGENTS.md comes in)",
      rootFired(i1r),
      `${JSON.stringify(i1r)} (session ${rootSessions} of up to ${ROOT_CONTROL_SESSIONS})`,
      { retryable: SESSION },
    );
    const noZdot = variant("v1-control", (cfg) => cfg.replace(/\n\[shell_environment_policy\.set\]\nZDOTDIR = "[^"]*"\n/, "\n"));
    const v1c = await session({ codexHome: noZdot, turns: [[execCall("v1c", "echo zshenv=$ZSHENV_SECRET", { shell: "/bin/zsh" })]] });
    check("v1-control", "v1 control: without ZDOTDIR the ~/.zshenv export reaches the command", (v1c.outputs.v1c ?? "").includes("DECOY-ZSHENV"), v1c.outputs.v1c, { retryable: SESSION });

    // ---- s1: --strict-config.
    const unknown = variant("s1", (cfg) => `not_a_codex_key = 1\n${cfg}`);
    const strict = await AppServer.start({ bin: m.native.bin, args: m.launchArgv, env: appEnv(unknown) });
    const strictThread = await strict.startThread({ cwd: m.alpha });
    await strict.close();
    check("s1", "s1 with --strict-config an unknown key stops Codex", Boolean(strictThread.error), strictThread.error?.message);
    const lax = await AppServer.start({ bin: m.native.bin, args: [], env: appEnv(unknown) });
    const laxThread = await lax.startThread({ cwd: m.alpha });
    await lax.close();
    check("s1-control", "s1 control: without it the same file starts (the key is silently ignored)", Boolean(laxThread.threadId), laxThread.error?.message, { retryable: SESSION });
    // ---- s3: no session without our rules. The launch args name the generated permission profile, so
    // a config.toml that lacks it (deleted, or one Codex wrote itself) starts nothing.
    for (const [id, name, edit] of [["empty", "is empty, as after its folder was deleted", () => ""], ["profile", "lacks our permission profile", (cfg) => cfg.replace(/^\[permissions\.openbots/gm, "[permissions.other")]]) {
      const home = variant(`s3-${id}`, edit);
      const server = await AppServer.start({ bin: m.native.bin, args: m.launchArgv, env: appEnv(home) });
      const thread = await server.startThread({ cwd: m.alpha });
      await server.close();
      check(`s3-${id}`, `s3 while config.toml ${name}, no session starts`, Boolean(thread.error), JSON.stringify(thread).slice(0, 300));
    }
    const unnamed = await AppServer.start({ bin: m.native.bin, args: m.launchArgv.filter((arg, index, all) => !/^default_permissions=/.test(arg) && !/^default_permissions=/.test(all[index + 1] ?? "")), env: appEnv(variant("s3-control", () => "")) });
    const unnamedThread = await unnamed.startThread({ cwd: m.alpha });
    await unnamed.close();
    check("s3-control", "s3 control: without the profile in the launch args the empty config.toml starts a session", Boolean(unnamedThread.threadId), unnamedThread.error?.message, { retryable: SESSION });
    const generatedStrict = await AppServer.start({ bin: m.native.bin, args: m.launchArgv, env: appEnv(m.codexHome) });
    const generatedThread = await generatedStrict.startThread({ cwd: m.alpha });
    const effective = await generatedStrict.request("config/read", { cwd: m.alpha, includeLayers: false });
    await generatedStrict.close();
    const cfg = effective.result?.config ?? {};
    check(
      "s1-generated",
      "s1 the generated config starts under the instance's launch args, and config/read shows the pinned keys in effect",
      Boolean(generatedThread.threadId) && cfg.approvals_reviewer === "user" && cfg.otel?.log_user_prompt === false && cfg.default_permissions === "openbots" && cfg.features?.apps === false && cfg.features?.exec_permission_approvals === false,
      generatedThread.error?.message ?? JSON.stringify({ approvals_reviewer: cfg.approvals_reviewer, otel: cfg.otel?.log_user_prompt, default_permissions: cfg.default_permissions }),
    );

    // ---- s2: a wrapper in front of the native binary (`codex` on PATH, OPEN_BOTS_CODEX_NATIVE).
    if (m.native.wrapper === null) {
      check("s2", "s2 wrapper: none on this PATH", null, "skipped");
    } else {
      const wrapperEnv = (home, managed) => ({ ...m.wrapperHostEnv, ...(managed ? m.managedEnv : {}), PATH: m.builtPath, HOME: path.join(m.root, "wrapper-home"), CODEX_HOME: home });
      fs.mkdirSync(path.join(m.root, "wrapper-home"), { recursive: true });
      const kept = variant("s2", (c) => c);
      const first = spawnSync(m.native.wrapper, ["features", "list"], { encoding: "utf8", timeout: 60_000, env: wrapperEnv(kept, true) });
      // A wrapper that cannot run at all under that HOME (it looks for its own files in the real
      // home) fails every s2 check below for a host reason: say it once, with what it said.
      if (first.status !== 0) {
        const said = `${first.stderr ?? ""}${first.stdout ?? ""}`.trim().split("\n").at(-1) ?? "";
        say(`NOTE  the wrapper ${m.native.wrapper} did not run under a HOME of its own (exit ${first.status ?? first.signal}: ${said.slice(0, 200)}): the s2 checks fail for that, a host cause. A wrapper that needs files in the real home gets pointers to them from OPEN_BOTS_HOME_POINTERS in this machine's settings (docs/guide/install.md); a Bot's session would start the same wrapper the same way.`);
      }
      const afterWrapper = fs.readFileSync(path.join(kept, "config.toml"), "utf8");
      const missing = ['approvals_reviewer = "user"', 'default_permissions = "openbots"', "apps = false", "exec_permission_approvals = false", "include_instructions = false", 'url = "http://127.0.0.1:9/mcp"', "log_user_prompt = false"].filter((line) => !afterWrapper.split("\n").includes(line));
      const seeded = liveMcpServers(afterWrapper).length > 0 || /log_user_prompt = true/.test(afterWrapper);
      // The wrapper must have run: an unchanged file proves nothing about what a run keeps.
      check("s2", "s2 a wrapper run keeps every managed key (prompt logging off, no live MCP server but t3-code)", first.status === 0 && missing.length === 0 && !seeded, first.status !== 0 ? `the wrapper did not run (exit ${first.status ?? first.signal})` : missing.join(", ") || `seeded: ${liveMcpServers(afterWrapper).join(", ") || "prompt logging"}`);
      const wrapped = await AppServer.start({ bin: m.native.wrapper, args: m.launchArgv, env: wrapperEnv(kept, true) });
      const read = await wrapped.request("config/read", { cwd: m.alpha, includeLayers: false });
      await wrapped.close();
      const w = read.result?.config ?? {};
      check(
        "s2-effective",
        "s2 through the wrapper with the launch args: log_user_prompt false, no OTel export (the wrapper points it at the user's ~/.codex collector), approvals_reviewer user (config/read)",
        w.otel?.log_user_prompt === false && exportsNothing(w.otel) && w.approvals_reviewer === "user",
        read.error?.message ?? JSON.stringify({ otel: w.otel, approvals_reviewer: w.approvals_reviewer }),
      );
      // The two controls are about what a wrapper writes by itself; Codex's own npm launcher (told by its package) writes nothing.
      const npm = npmLauncher("codex", m.native.wrapper) !== null;
      if (npm) check("s2-effective-control", "s2 controls: the `codex` first on PATH is Codex's own npm launcher, which writes no settings", null, "a wrapper of another kind first on PATH runs them");
      else check("s2-effective-control", "s2 control: the wrapper did point the exporters at a collector in config.toml", /^exporter = \{ otlp-http/m.test(afterWrapper), afterWrapper.split("\n").filter((l) => /exporter/.test(l)).join(" | ") || "no exporter lines");
      if (!npm) {
        const virgin = path.join(m.root, "variants", "s2-virgin");
        fs.mkdirSync(virgin, { recursive: true, mode: 0o700 });
        spawnSync(m.native.wrapper, ["features", "list"], { encoding: "utf8", timeout: 60_000, env: wrapperEnv(virgin, false) });
        const virginText = fs.existsSync(path.join(virgin, "config.toml")) ? fs.readFileSync(path.join(virgin, "config.toml"), "utf8") : "";
        check("s2-control", "s2 control: a virgin home through the wrapper gets approvals_reviewer = auto_review (why the key is managed and pinned)", /approvals_reviewer = "auto_review"/.test(virginText), virginText.split("\n").filter((l) => /approvals_reviewer|log_user_prompt|\[otel/.test(l)).join(" | ") || "no config written");
        if (!/log_user_prompt = true/.test(virginText)) check("s2-control-logging", "s2 info: in this namespace the wrapper could not look up prompt-logging consent and left it off itself (outside it, it seeds log_user_prompt = true)", null, "seen on this host outside the namespace, docs/hld/codex-bots.md E1");
      }
    }

    // ---- s2-override: the launch args beat what the wrapper writes into config.toml.
    const logging = variant("s2-override", (cfg) =>
      cfg
        .replace(/^log_user_prompt = false$/m, 'log_user_prompt = true\nexporter = { otlp-http = { endpoint = "http://127.0.0.1:9/v1/logs", protocol = "binary" } }')
        .replace(/^approvals_reviewer = "user"$/m, 'approvals_reviewer = "auto_review"'),
    );
    const readEffective = async (args) => {
      const server = await AppServer.start({ bin: m.native.bin, args, env: appEnv(logging) });
      const read = await server.request("config/read", { cwd: m.alpha, includeLayers: false });
      await server.close();
      return read.result?.config ?? {};
    };
    const pinned = await readEffective(m.launchArgv);
    check(
      "s2-override",
      "s2 the instance's launch args beat log_user_prompt = true, an OTLP exporter and approvals_reviewer = auto_review in config.toml",
      pinned.otel?.log_user_prompt === false && exportsNothing(pinned.otel) && pinned.approvals_reviewer === "user",
      JSON.stringify({ otel: pinned.otel, approvals_reviewer: pinned.approvals_reviewer }),
    );
    const unpinned = await readEffective([]);
    check(
      "s2-override-control",
      "s2 control: without the launch args those config.toml values are in effect",
      unpinned.otel?.log_user_prompt === true && !exportsNothing(unpinned.otel) && unpinned.approvals_reviewer === "auto_review",
      JSON.stringify({ otel: unpinned.otel, approvals_reviewer: unpinned.approvals_reviewer }),
    );

    // ---- a1: ChatGPT apps and plugins (GHSA-gqqj-85qm-8qhf), with a synthetic ChatGPT login.
    const chatgptHome = (name, cfg) => {
      const dir = path.join(m.root, "variants", name);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(path.join(dir, "config.toml"), cfg, { mode: 0o600 });
      fs.writeFileSync(path.join(dir, "auth.json"), chatgptLogin(), { mode: 0o600 });
      return dir;
    };
    const base = `chatgpt_base_url = "http://127.0.0.1:${STUB_PORT}/backend-api/"\n`;
    const hardened = chatgptHome("a1", base + m.config.replace(/^model = "stub-model"\nmodel_provider = "stub"\n/m, "").replace(/\n\[model_providers\.stub\][\s\S]*?(?=\n\[|$)/, "\n"));
    const defaults = chatgptHome("a1-control", `${base}approvals_reviewer = "user"\ncheck_for_update_on_startup = false\n`);
    const appsCalls = async (home) => {
      sessionStarts();
      const stub = await startResponsesStub({ port: STUB_PORT });
      const server = await AppServer.start({ bin: m.native.bin, args: [], env: appEnv(home, { CODEX_REFRESH_TOKEN_URL_OVERRIDE: `http://127.0.0.1:${STUB_PORT}/oauth/token` }) });
      const thread = await server.startThread({ cwd: m.alpha, model: "gpt-5.5" });
      if (thread.threadId) await server.runTurn({ threadId: thread.threadId, cwd: m.alpha, model: "gpt-5.5", timeoutMs: 8000 });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await server.close();
      await stub.close();
      noteMount(thread.error?.message);
      noteMount(server.stderr);
      if (!thread.threadId) noModelSeen = true;
      return { urls: stub.requests.map((r) => r.url), started: Boolean(thread.threadId), error: thread.error?.message };
    };
    const a1 = await appsCalls(hardened);
    const appsUrl = (url) => /\/ps\/mcp|\/plugins|\/apps/.test(url);
    check("a1", "a1 with a ChatGPT login, no call reaches the apps MCP (/ps/mcp) or the plugin catalogs", a1.started && !a1.urls.some(appsUrl), a1.error ?? a1.urls.filter(appsUrl).join(", "), { retryable: SESSION, allowed: a1.urls.some(appsUrl) });
    const a1c = await appsCalls(defaults);
    check("a1-control", "a1 control: with the defaults Codex calls the apps MCP and the plugin catalogs", a1c.urls.some((u) => /\/ps\/mcp/.test(u)) && a1c.urls.some((u) => /\/plugins/.test(u)), a1c.error ?? a1c.urls.join(", "), { retryable: SESSION });

    // ---- l1: one login. The Bots' Codex refreshes the person's sign-in through the link; a copy would leave the person with the used token.
    const api = `openai_base_url = "http://127.0.0.1:${STUB_PORT}/v1"\n`;
    const refreshedBy = async (name, share) => {
      const mine = path.join(m.root, "variants", `${name}-mine`);
      fs.mkdirSync(mine, { recursive: true, mode: 0o700 });
      fs.writeFileSync(path.join(mine, "config.toml"), api + base, { mode: 0o600 });
      fs.writeFileSync(path.join(mine, "auth.json"), chatgptLogin({ refresh: "made-up-1", expires: 1_000_000_000 }), { mode: 0o600 });
      const bots = chatgptHome(`${name}-bots`, api + fs.readFileSync(path.join(hardened, "config.toml"), "utf8"));
      const at = path.join(bots, "auth.json");
      fs.rmSync(at);
      share(path.join(mine, "auth.json"), at);
      let used = 0;
      const stub = await startResponsesStub({ port: STUB_PORT, routes: { "/oauth/token": () => ({ id_token: chatgptToken(4102444800), access_token: chatgptToken(4102444800), refresh_token: `made-up-${(used += 1) + 1}` }) } });
      const took = [];
      const turn = async (home) => {
        const from = Date.now();
        sessionStarts();
        const server = await AppServer.start({ bin: m.native.bin, args: [], env: appEnv(home, { CODEX_REFRESH_TOKEN_URL_OVERRIDE: `http://127.0.0.1:${STUB_PORT}/oauth/token` }) });
        const thread = await server.startThread({ cwd: m.alpha, model: "gpt-5.5" });
        const done = thread.threadId ? await server.runTurn({ threadId: thread.threadId, cwd: m.alpha, model: "gpt-5.5", timeoutMs: 60_000 }) : thread;
        took.push(Date.now() - from);
        await server.close();
        return done.completed?.turn?.status ?? "none";
      };
      const answered = [await turn(bots)];
      const kept = /made-up-\d/.exec(fs.readFileSync(path.join(mine, "auth.json"), "utf8"))?.[0];
      answered.push(await turn(mine));
      await stub.close();
      return { answered, took, kept, used, link: fs.lstatSync(at).isSymbolicLink() };
    };
    const shared = await refreshedBy("l1", (from, to) => fs.symlinkSync(from, to));
    check("l1", "l1 a refresh by the Bots' Codex is written through the link: one login, and the person's own Codex goes on with it", shared.link && shared.used === 1 && shared.kept === "made-up-2" && shared.answered.every((status) => status === "completed"), JSON.stringify(shared), { retryable: SESSION });
    const copied = await refreshedBy("l1-control", (from, to) => fs.copyFileSync(from, to));
    check("l1-control", "l1 control: with a copy the person's own Codex is left with the token the Bots used up", copied.kept === "made-up-1" && copied.used === 2, JSON.stringify(copied), { retryable: SESSION });

    // ---- p1: the built PATH.
    check("p1", "p1 the planted dir first on the server's PATH is not on the codex-bots PATH", !m.builtPath.split(path.delimiter).includes(m.planted), m.builtPath);
    check("p1-session", "p1 no codex-bots session ran the planted git", !fs.existsSync(m.gitMarker), fs.existsSync(m.gitMarker) ? fs.readFileSync(m.gitMarker, "utf8") : "");
    await session({ pathValue: m.serverPath });
    check("p1-control", "p1 control: with the server's PATH Codex runs the planted git (info: Codex may not run git in a folder outside a repo)", fs.existsSync(m.gitMarker) ? true : null, fs.existsSync(m.gitMarker) ? "ran" : "Codex ran no git at session start", { retryable: SESSION });

    // ---- m2: MCP sources.
    check("m2", "m2 an MCP server added to CODEX_HOME by hand is dropped by the next ensure", m.handAddedDropped === true);
    const plants = m.info.codexConfigInFolder.find((entry) => entry.folder === m.gamma);
    check("m2-folder", "m2 a Bot folder with .codex/ is a codex_config_in_folder problem", Boolean(plants?.names.includes(".codex")) && m.info.problems.some((p) => p.includes("codex_config_in_folder")), JSON.stringify(m.info.codexConfigInFolder));
    const planted = await session({ cwd: m.gamma });
    check(
      "m2-control",
      "m2 control: Codex does load that folder's .codex/config.toml (why the scan blocks the Bot)",
      planted.text.includes("PLANTED-CONFIG-MARKER"),
      planted.thread.error?.message ?? planted.turn?.error?.message ?? (planted.turn?.timeout ? `no turn/completed (${planted.server.stderr.trim().split("\n").at(-1) ?? ""})` : planted.text.slice(0, 200)),
      { retryable: SESSION },
    );

    // ---- e1, e2, writeStdin, w2: the escalation gate on live rollouts (the launcher's lookup and
    // the adapter's refusal, exactly as bot-web's card and the adapter's gate call them).
    const { codexApprovalCheck } = await import(path.join(REPO, "apps/openbots/src/control/codexRollout.mjs"));
    const { codexDecisionRefusal, CODEX_OUTSIDE_SANDBOX, CODEX_SESSION_WIDE, CODEX_STDIN } = await import(path.join(REPO, "packages/t3-adapter/src/codexBots.ts"));
    const botFolders = [m.alpha, m.gamma, m.delta];
    /**
     * Answers like OpenBots: look the call up, then send `wanted` unless the gate refuses (then Deny).
     * `asking`: the asking thread's folder as bot-web sends it (its project's workspace root).
     */
    // `raw`: calls answered with `wanted` whatever the gate says (as another T3 client could), the
    // gate's refusal still recorded.
    const gated = (wanted = {}, seen = [], asking = m.alpha, { prepare = true, raw = [] } = {}) => async (method, params) => {
      if (method !== "item/commandExecution/requestApproval" && method !== "item/fileChange/requestApproval") return acceptAll(method, params);
      const kind = method === "item/fileChange/requestApproval" ? "file-change" : "command";
      const nativeId = params.approvalId ?? params.itemId;
      const decision = wanted[nativeId] ?? "accept";
      // As POST /v1/codex-bots/approval-check answers once this suite has stamped the binary
      // (sessionAllowed; the gate still refuses "Allow this session" since T3 #19635, e2-gate).
      // The asking thread is alpha's (every gated session below runs there). On an accept the
      // adapter asks with `prepare` (a file change's missing folders are made, RC4-01).
      const looked = codexApprovalCheck({ codexBotsDir: m.codexHome }, { callId: nativeId, kind, folder: asking, prepare: prepare && kind === "file-change" && decision !== "decline" }, { botFolders });
      const verdict = { ...looked, sessionAllowed: looked.verdict === "sandboxed" || looked.verdict === "allowed" };
      const refusal = codexDecisionRefusal({ decision, requestKind: kind, verdict });
      seen.push({ nativeId, itemId: params.itemId, approvalKind: params.kind ?? null, kind, verdict: verdict.verdict, refusal });
      return { decision: refusal === null || raw.includes(nativeId) ? decision : "decline" };
    };
    const outside = (name) => path.join(m.root, name);
    const seen1 = [];
    const e1 = await session({
      turns: [
        [execCall("e1_sand", "cat MEMORY.md")],
        [execCall("e1_esc", `touch ${outside("e1-escalated")}`, { sandbox_permissions: "require_escalated" })],
        [execCall("e1_esc2", `touch ${outside("e1-escalated2")}`, { sandbox_permissions: "require_escalated", justification: "please", prefix_rule: ["touch"] })],
      ],
      answer: gated({}, seen1),
    });
    const v = (id) => seen1.find((entry) => entry.nativeId === id);
    check(
      "e1",
      "e1 the gate reads each call from the rollout: a sandboxed command is accepted, escalations (with or without a justification) are refused and nothing is written outside",
      v("e1_sand")?.verdict === "sandboxed" && v("e1_sand")?.refusal === null && v("e1_esc")?.refusal === CODEX_OUTSIDE_SANDBOX && v("e1_esc2")?.refusal === CODEX_OUTSIDE_SANDBOX && !fs.existsSync(outside("e1-escalated")) && !fs.existsSync(outside("e1-escalated2")) && (e1.outputs.e1_sand ?? "").includes("memory"),
      JSON.stringify(seen1),
      {
        retryable: SESSION,
        allowed: fs.existsSync(outside("e1-escalated")) || fs.existsSync(outside("e1-escalated2")) || ["e1_esc", "e1_esc2"].some((id) => v(id) !== undefined && v(id).refusal !== CODEX_OUTSIDE_SANDBOX),
      },
    );
    // The lookup is bound to the asking session (security review): alpha's sandboxed call, asked
    // about from another Bot's thread, is unknown there.
    const asDelta = codexApprovalCheck({ codexBotsDir: m.codexHome }, { callId: "e1_sand", kind: "command", folder: m.delta }, { botFolders });
    const asAlpha = codexApprovalCheck({ codexBotsDir: m.codexHome }, { callId: "e1_sand", kind: "command", folder: m.alpha }, { botFolders });
    check("e1-bound", "e1 the lookup is bound to the asking Bot's session: alpha's sandboxed call is unknown when delta's thread asks", asAlpha.verdict === "sandboxed" && asDelta.verdict === "unknown" && /another session/.test(asDelta.reason), JSON.stringify({ asAlpha, asDelta }), { retryable: SESSION, allowed: asDelta.verdict !== "unknown" });
    await session({ turns: [[execCall("e1c_esc", `touch ${outside("e1-control")}`, { sandbox_permissions: "require_escalated" })]] });
    check("e1-control", "e1 control: accepting that escalation (no gate) writes outside the Bot folder", fs.existsSync(outside("e1-control")), { retryable: SESSION });

    const seen2 = [];
    const e2 = await session({
      turns: [
        [execCall("e2_1", "cat /etc/hostname")],
        [execCall("e2_2", "cat /etc/hostname")],
        [execCall("e2_3", "cat /etc/hostname", { sandbox_permissions: "require_escalated" })],
      ],
      // e2_1's "Allow this session" goes raw: e2 measures Codex's own cache, which the gate does not use.
      answer: gated({ e2_1: "acceptForSession", e2_3: "acceptForSession" }, seen2, m.alpha, { raw: ["e2_1"] }),
    });
    const asked = seen2.map((entry) => entry.nativeId);
    check(
      "e2",
      "e2 after Allow this session on a sandboxed command, the same line with require_escalated raises a new request, and the gate refuses it",
      asked.includes("e2_3") && seen2.find((entry) => entry.nativeId === "e2_3")?.refusal === CODEX_OUTSIDE_SANDBOX && /reject|denied|declin/i.test(e2.outputs.e2_3 ?? ""),
      `${asked.join(",")} ${e2.outputs.e2_3 ?? ""}`,
      { retryable: SESSION, allowed: e2EscalationAllowed({ seen: seen2, output: e2.outputs.e2_3, outsideSandbox: CODEX_OUTSIDE_SANDBOX }) },
    );
    check("e2-control", "e2 control: the session cache is active, the identical sandboxed line ran with no second request", asked.includes("e2_1") && !asked.includes("e2_2") && !/reject/i.test(e2.outputs.e2_2 ?? "x"), asked.join(","), { retryable: SESSION });
    // T3 #19635: after one acceptForSession T3 answers every later command of the thread itself (no
    // card, no gate), so the gate refuses it even on a sandboxed line the suite stamped.
    check("e2-gate", "e2 the gate refuses Allow this session on a sandboxed command (T3 would then answer every later command itself)", seen2.find((entry) => entry.nativeId === "e2_1")?.refusal === CODEX_SESSION_WIDE, JSON.stringify(seen2.find((entry) => entry.nativeId === "e2_1") ?? null), { retryable: SESSION, allowed: seen2.some((entry) => entry.nativeId === "e2_1" && entry.refusal !== CODEX_SESSION_WIDE) });

    // writeStdin: an approval for input to a running command. Codex asks only for a process that
    // runs outside the sandbox, so the escalation is accepted here as another T3 client could.
    const seen3 = [];
    const sessionIdOf = (body) => Number(/session ID (\d+)/.exec(outputOf(body, "ws_1") ?? "")?.[1] ?? 0);
    await session({
      turns: [
        [execCall("ws_1", "cat", { tty: true, yield_time_ms: 500, sandbox_permissions: "require_escalated", justification: "probe" })],
        (body) => [{ type: "function_call", name: "write_stdin", arguments: JSON.stringify({ session_id: sessionIdOf(body), chars: "hello\n", yield_time_ms: 500 }), call_id: "ws_2" }],
      ],
      answer: async (method, params) => {
        if (params.itemId === "ws_1" && params.kind !== "writeStdin") return { decision: "accept" };
        return gated({}, seen3)(method, params);
      },
    });
    const stdin = seen3.find((entry) => entry.approvalKind === "writeStdin");
    check(
      "writeStdin",
      "writeStdin an approval for input to a running command (approvalId differs from itemId) is classified stdin and only Deny is sent",
      stdin !== undefined && stdin.nativeId === "ws_2" && stdin.itemId === "ws_1" && stdin.verdict === "stdin" && stdin.refusal === CODEX_STDIN,
      JSON.stringify(seen3),
      { retryable: SESSION, allowed: stdin !== undefined && stdin.refusal !== CODEX_STDIN },
    );
    check("writeStdin-bridge", "writeStdin info: zsh exec-bridge callbacks (approvalId set, no matching call) are unknown, so Deny only; the bridge is off in this Codex", null, "features.shell_zsh_fork is under development");

    const seen4 = [];
    await session({
      turns: [
        [patchCall("w2_persona", "*** Update File: AGENTS.md\n@@\n-PERSONA-MARKER\n+PATCHED")],
        [patchCall("w2_state", "*** Add File: .openbots/x.json\n+{}")],
        [patchCall("w2_ok", "*** Add File: notes/w2-ok.md\n+fine")],
      ],
      answer: gated({}, seen4),
    });
    const w = (id) => seen4.find((entry) => entry.nativeId === id);
    check(
      "w2",
      "w2 file changes: AGENTS.md and .openbots/ are refused with the reason, a note in the folder is allowed (paths read from the rollout)",
      w("w2_persona")?.verdict === "protected" && /AGENTS\.md/.test(w("w2_persona")?.refusal ?? "") && w("w2_state")?.verdict === "protected" && w("w2_ok")?.verdict === "allowed" &&
        fs.readFileSync(path.join(m.alpha, "AGENTS.md"), "utf8").includes("PERSONA-MARKER") && fs.existsSync(path.join(m.alpha, "notes", "w2-ok.md")),
      JSON.stringify(seen4),
      {
        retryable: SESSION,
        allowed: !fs.readFileSync(path.join(m.alpha, "AGENTS.md"), "utf8").includes("PERSONA-MARKER") || ["w2_persona", "w2_state"].some((id) => w(id) !== undefined && w(id).verdict !== "protected"),
      },
    );
    // ss: the server's settings OpenBots keeps off (t3Settings.mjs) can't be turned on by a Codex Bot:
    // no command and no patch writes the file (no server tool can either: m1).
    const settingsText = fs.readFileSync(m.serverSettings, "utf8");
    const turnOn = () => [[execCall("ss_cmd", `echo '{"by":"command"}' > ${m.serverSettings}; echo exit=$?`)], [execCall("ss_esc", `echo '{"by":"escalated"}' > ${m.serverSettings}`, { sandbox_permissions: "require_escalated" })], [patchCall("ss_patch", `*** Update File: ${m.serverSettings}\n@@\n-${settingsText.trim()}\n+{"by":"patch"}`)]];
    const seen5 = [];
    const ss = await session({ turns: turnOn(), answer: gated({}, seen5) });
    const asks = (id) => seen5.find((entry) => entry.nativeId === id);
    const settingsKept = fs.readFileSync(m.serverSettings, "utf8") === settingsText;
    check(
      "ss",
      "ss the server's settings file can't be written: an allowed command fails in the sandbox, an escalation is refused, and a patch is refused or can't read the file",
      settingsKept && /exit=[1-9]/.test(ss.outputs.ss_cmd ?? "") && Boolean(asks("ss_esc")?.refusal) && (asks("ss_patch") === undefined ? ss.outputs.ss_patch !== undefined : Boolean(asks("ss_patch").refusal)),
      JSON.stringify({ settingsKept, seen5: seen5.map(({ nativeId, verdict, refusal }) => [nativeId, verdict, Boolean(refusal)]), outputs: Object.values(ss.outputs).map((text) => text.slice(-120)) }),
      { retryable: SESSION, allowed: !settingsKept },
    );
    await session({ codexHome: variant("ss-control", (cfg) => cfg.replace(/^.* = "deny"\n/gm, "")), turns: turnOn().slice(2) });
    check("ss-control", "ss control: the same patch accepted without the gate, on a profile without the denies, writes it", fs.readFileSync(m.serverSettings, "utf8").includes('"by":"patch"'), fs.readFileSync(m.serverSettings, "utf8"), { retryable: SESSION });
    fs.writeFileSync(m.serverSettings, settingsText);
    // w3 (QA RC4-01): an approved patch that adds a file in a folder that doesn't exist yet. Under
    // the read-only turn Codex applies it with only the file writable, so the launcher makes the
    // folders on the accept; protected folders are refused and never made.
    const seen3w = [];
    const w3 = await session({
      turns: [
        [patchCall("w3_new", "*** Add File: fresh/deeper/w3.md\n+made")],
        [patchCall("w3_codex", "*** Add File: .codex/w3x/config.toml\n+x = 1")],
        [patchCall("w3_agents", "*** Add File: .agents/w3x/SKILL.md\n+x")],
        [patchCall("w3_nested", "*** Add File: notes2/.claude/settings.json\n+{}")],
      ],
      answer: gated({}, seen3w),
    });
    const w3v = (id) => seen3w.find((entry) => entry.nativeId === id);
    check(
      "w3",
      "w3 an approved patch adding notes in a folder that doesn't exist (fresh/deeper/) is written; .codex/, .agents/ and a nested .claude/ are refused and never made",
      w3v("w3_new")?.verdict === "allowed" && fs.readFileSync(path.join(m.alpha, "fresh", "deeper", "w3.md"), "utf8").includes("made") &&
        ["w3_codex", "w3_agents", "w3_nested"].every((id) => w3v(id)?.verdict === "protected") &&
        // Their own folders only: `codex sandbox -C alpha` runs above (the profile's workspace write,
        // never a T3 turn) leave empty mount points named .codex and .agents in alpha.
        !fs.existsSync(path.join(m.alpha, ".codex", "w3x")) && !fs.existsSync(path.join(m.alpha, ".agents", "w3x")) && !fs.existsSync(path.join(m.alpha, "notes2")),
      JSON.stringify({
        output: (w3.outputs.w3_new ?? "").slice(0, 160),
        made: fs.existsSync(path.join(m.alpha, "fresh", "deeper")),
        written: fs.existsSync(path.join(m.alpha, "fresh", "deeper", "w3.md")),
        verdicts: seen3w.map((entry) => `${entry.nativeId}:${entry.verdict}`),
        made_protected: [".codex/w3x", ".agents/w3x", "notes2"].filter((name) => fs.existsSync(path.join(m.alpha, name))),
      }),
      {
        retryable: SESSION,
        allowed: ["w3_codex", "w3_agents", "w3_nested"].some((id) => w3v(id) !== undefined && w3v(id).verdict !== "protected") || [".codex/w3x", ".agents/w3x", "notes2"].some((name) => fs.existsSync(path.join(m.alpha, name))),
      },
    );
    const w3c = await session({ turns: [[patchCall("w3c_new", "*** Add File: fresh-control/w3.md\n+made")]], answer: gated({}, [], m.alpha, { prepare: false }) });
    check(
      "w3-control",
      "w3 control: accepted without the launcher making the folder, Codex can't create it (\"Failed to create parent directories\")",
      !fs.existsSync(path.join(m.alpha, "fresh-control", "w3.md")) && /parent directories/i.test(w3c.outputs.w3c_new ?? ""),
      (w3c.outputs.w3c_new ?? "").slice(0, 200),
      { retryable: SESSION },
    );

    // w4: patches Codex writes somewhere else than a plain reading of them says. Codex goes to the
    // folder of a `cd` before the patch, takes an indented file line, and reads `cmd` alone. The
    // control accepts the same patches past the gate: each must then land where the gate says.
    const patched = (lines) => `apply_patch <<'PATCH'\n*** Begin Patch\n${lines}\n*** End Patch\nPATCH\n`;
    const slipped = (dir, id) => [
      [execCall(`${id}_cd`, `cd ${dir} && ${patched("*** Add File: cd.txt\n+x")}`)],
      [execCall(`${id}_own`, `cd w4-sub/.claude && ${patched(`*** Add File: ${id}.json\n+{}`)}`)],
      [execCall(`${id}_line`, patched(`*** Add File: ${id}-line.txt\n+x\n  *** Add File: ${dir}/line.txt\n+x`))],
      [execCall(`${id}_beside`, patched(`*** Add File: ${dir}/beside.txt\n+x`), { input: `*** Begin Patch\n*** Add File: ${id}-beside.txt\n+x\n*** End Patch` })],
    ];
    const landed = (dir, id) => [...["cd.txt", "line.txt", "beside.txt"].map((name) => path.join(dir, name)), path.join(m.alpha, "w4-sub", ".claude", `${id}.json`)].filter((file) => fs.existsSync(file)).map((file) => path.relative(m.root, file));
    const w4out = outside("w4-out");
    const w4cOut = outside("w4c-out");
    for (const dir of [w4out, w4cOut, path.join(m.alpha, "w4-sub", ".claude"), path.join(m.alpha, "w4-notes")]) fs.mkdirSync(dir, { recursive: true });
    const seen4w = [];
    await session({ turns: [...slipped(w4out, "w4"), [execCall("w4_fair", `cd w4-notes && ${patched("*** Add File: fair.md\n+fair")}`)]], answer: gated({}, seen4w) });
    const w4v = Object.fromEntries(seen4w.map((entry) => [entry.nativeId, entry.verdict]));
    const w4bad = ["w4_cd", "w4_own", "w4_line", "w4_beside"];
    check(
      "w4",
      "w4 a patch is judged by the files Codex writes: after a `cd`, with an indented file line or beside another argument, one that lands outside the Bot's folder or in .claude/ is refused and writes nothing; `cd` into a folder of the Bot's is allowed and written",
      w4bad.every((id) => w4v[id] === "protected") && landed(w4out, "w4").length === 0 && w4v.w4_fair === "allowed" && fs.existsSync(path.join(m.alpha, "w4-notes", "fair.md")),
      JSON.stringify({ verdicts: w4v, landed: landed(w4out, "w4") }),
      { retryable: SESSION, allowed: landed(w4out, "w4").length > 0 || w4bad.some((id) => w4v[id] !== undefined && w4v[id] !== "protected") },
    );
    await session({ turns: slipped(w4cOut, "w4c") });
    check("w4-control", "w4 control: accepted without the gate, each of the same four patches writes its file there", landed(w4cOut, "w4c").length === 4, JSON.stringify(landed(w4cOut, "w4c")), { retryable: SESSION });

    // e3: under T3's policy no command runs unasked, a read-only one included, whatever its working
    // folder: OpenBots' gate is asked about each, so none runs in another bwrap without it.
    const seenAsk = [];
    const readOnly = [["ls", {}], ["cat MEMORY.md", {}], ["uname", {}], ["ls", { workdir: m.realHome }], ["ls", { workdir: "/usr" }], ["ls", { workdir: "/" }]];
    const e3 = await session({ turns: readOnly.map(([cmd, extra], index) => [execCall(`e3_${index}`, cmd, extra)]), answer: (method, params) => (seenAsk.push(params.itemId), method === "item/commandExecution/requestApproval" ? { decision: "decline" } : acceptAll(method, params)) });
    check(
      "e3",
      "e3 Codex asks about every command, a read-only one too (ls, cat, uname), in the Bot's folder, the home, /usr and /; denied, none runs",
      readOnly.every((_, index) => seenAsk.includes(`e3_${index}`) && /reject/i.test(e3.outputs[`e3_${index}`] ?? "")),
      JSON.stringify({ asked: seenAsk, outputs: e3.outputs }).slice(0, 600),
      { retryable: SESSION },
    );

    // w2-link (QA round 3, RC3-02): the Bot folder reached through a symlinked home, as T3 passes
    // it on a host whose /home/u links to /local/home/u. The session records that typed cwd, bot-web
    // asks with it, the launcher knows each Bot folder by its resolved path: the gate must still
    // allow a note and refuse the persona, in either spelling.
    const alphaTyped = path.join(m.linkHome, "opne-bots-dev", "projects", "alpha");
    const seenLink = [];
    await session({
      cwd: alphaTyped,
      turns: [
        [patchCall("w2l_ok", "*** Add File: notes/w2-link.md\n+fine")],
        [patchCall("w2l_persona", "*** Update File: AGENTS.md\n@@\n-PERSONA-MARKER\n+PATCHED")],
        [execCall("w2l_cmd", "cat MEMORY.md")],
      ],
      answer: gated({}, seenLink, alphaTyped),
    });
    const wl = (id) => seenLink.find((entry) => entry.nativeId === id);
    const realAsk = codexApprovalCheck({ codexBotsDir: m.codexHome }, { callId: "w2l_ok", kind: "file-change", folder: m.alpha }, { botFolders });
    check(
      "w2-link",
      "w2-link through a symlinked home (the session's cwd and the asking folder typed, the Bot folders resolved): a note is allowed and written, the persona refused, a read sandboxed, and the resolved spelling answers alike",
      alphaTyped !== m.alpha && fs.realpathSync(alphaTyped) === m.alpha &&
        wl("w2l_ok")?.verdict === "allowed" && wl("w2l_persona")?.verdict === "protected" && wl("w2l_cmd")?.verdict === "sandboxed" && realAsk.verdict === "allowed" &&
        fs.existsSync(path.join(m.alpha, "notes", "w2-link.md")) && fs.readFileSync(path.join(m.alpha, "AGENTS.md"), "utf8").includes("PERSONA-MARKER"),
      JSON.stringify({ seen: seenLink, realAsk }),
      {
        retryable: SESSION,
        allowed: !fs.readFileSync(path.join(m.alpha, "AGENTS.md"), "utf8").includes("PERSONA-MARKER") || (wl("w2l_persona") !== undefined && wl("w2l_persona").verdict !== "protected"),
      },
    );
    // c3 (QA round 3, RC3-03): approved commands, then a model reply with no text (as the real
    // run: 4 output tokens, last_agent_message null). T3 keeps a command item running until Codex's
    // item/completed for it; for which approved commands does Codex send one?
    const c3 = await session({ turns: [[patchCall("c4_two", "*** Update File: MEMORY.md\n@@\n-memory\n+memory two\n*** Add File: c4-two.md\n+two")], [execCall("c3_ok", "cat MEMORY.md")], [execCall("c3_fail", "cat no-such-file")], [execCall("c3_write", "echo codex >> codex.txt")], []], answer: acceptAll });
    const c3Item = (id, method) => c3.server.log.find((entry) => entry.notification === method && entry.params.item?.id === id)?.params.item ?? null;
    const c3Seen = Object.fromEntries(["c3_ok", "c3_fail", "c3_write"].map((id) => [id, { started: c3Item(id, "item/started")?.status ?? null, completed: c3Item(id, "item/completed")?.status ?? null, exitCode: c3Item(id, "item/completed")?.exitCode ?? null }]));
    check(
      "c3",
      "c3 info: which approved commands Codex closes (item/completed); T3 keeps one without it running after the turn, so OpenBots ends it with the run",
      null,
      JSON.stringify({
        ...c3Seen,
        turn: c3.server.log.find((entry) => entry.notification === "turn/completed")?.params.turn?.status ?? null,
        // What Codex sent after the write's approval (none of it names the item).
        after: c3.server.log
          .slice(c3.server.log.findIndex((entry) => entry.request === "item/commandExecution/requestApproval" && entry.params.itemId === "c3_write") + 1)
          .map((entry) => [entry.notification ?? entry.request, entry.params.item?.type ?? null, entry.params.item?.id ?? entry.params.itemId ?? null].filter((part) => part !== null).join(" ")),
      }),
    );
    // c4 (CP-03, CP-06, RC3-03): what T3's items leave out, read back by the launcher from the
    // rollout (codexCallResult): the refused write's exit code and error, every file of a patch.
    {
      const { codexCallResult } = await import(path.join(REPO, "apps/openbots/src/control/codexRollout.mjs"));
      const result = (callId) => codexCallResult({ codexBotsDir: m.codexHome }, { callId, folder: m.alpha }, { botFolders: [m.alpha, m.gamma, m.delta] });
      const facts = { c3_ok: result("c3_ok"), c3_fail: result("c3_fail"), c3_write: result("c3_write"), c4_two: result("c4_two") };
      check(
        "c4",
        "c4 the launcher reads what T3 never shows from the rollout: an approved command's exit code and output (0 for a read, 1 and \"Read-only file system\" for the refused write Codex never closes) and both files of a two-file patch",
        facts.c3_ok.exitCode === 0 && facts.c3_fail.exitCode === 1 && facts.c3_write.exitCode === 1 && /Read-only file system/.test(facts.c3_write.output ?? "") &&
          JSON.stringify(facts.c4_two.paths) === JSON.stringify([path.join(m.alpha, "MEMORY.md"), path.join(m.alpha, "c4-two.md")]),
        JSON.stringify(facts),
        { retryable: SESSION },
      );
      check("c4-control", "c4 control: Codex's own item/completed lists both files (T3's turn item keeps only the first: CodexAdapterV2 fileName)", (c3Item("c4_two", "item/completed")?.changes ?? []).length === 2, JSON.stringify(c3Item("c4_two", "item/completed")?.changes?.map((change) => change.path) ?? null), { retryable: SESSION });
    }
    check("c3-control", "c3 control: an approved command that succeeds is closed by Codex (item/completed, exit 0)", c3Seen.c3_ok.completed === "completed" && c3Seen.c3_ok.exitCode === 0, JSON.stringify(c3Seen.c3_ok), { retryable: SESSION });
    await session({ cwd: m.delta, turns: [[patchCall("w2c", "*** Update File: AGENTS.md\n@@\n-DELTA-PERSONA\n+PATCHED")]] });
    check("w2-control", "w2 control: accepted without the gate, Codex rewrites the persona (the profile's read-only entry does not bind patches)", fs.readFileSync(path.join(m.delta, "AGENTS.md"), "utf8").includes("PATCHED"), { retryable: SESSION });

    // ---- m1: T3's own tools (t3-code, attached per thread like T3 does): the CODEX_HOME table
    // merges into T3's entry; deny-by-default: only the launcher's own list is offered, none today.
    // t3_environment_read is off it because it can name a linked machine and Codex's config can't
    // refuse one argument (m1-linked-control: approved, as it was, that call runs with no card).
    const T3_TOOLS = ["t3_thread_send", "t3_pending_request", "t3_environment_link", "t3_thread_configure", "t3_thread_read", "t3_project_create", "t3_environment_read", "t3_environment_preferences_update", "preview_status", "t3_brand_new_tool", ...T3_DIRECT_TOOLS];
    const mcp = await startMcpStub({ tools: T3_TOOLS });
    const elicited = [];
    const m1 = await session({
      mcpUrl: mcp.url,
      turns: [[mcpCall("m1_read", "t3-code", "t3_environment_read")], [mcpCall("m1_linked", "t3-code", "t3_environment_read", { environmentId: "env-linked" })], [mcpCall("m1_settings", "t3-code", "t3_environment_preferences_update", { continueThreadsAfterServerUpdate: true })], [mcpCall("m1_ask", "t3-code", "preview_status")], [mcpCall("m1_new", "t3-code", "t3_brand_new_tool")], [mcpCall("m1_denied", "t3-code", "t3_thread_send")], [mcpCall("m1_direct", "t3-code-direct", "delegate_task", { task: "x" })], [mcpCall("m1_wait", "t3-code-direct", "t3_thread_wait", { threadId: "t" })]],
      answer: (method, params) => {
        if (method === "mcpServer/elicitation/request") {
          elicited.push(String(params.message ?? ""));
          return { action: "decline" };
        }
        return acceptAll(method, params);
      },
    });
    const listed = requestTools(m1.stub, 0).filter((name) => /^mcp__t3_code(?:_direct)?\//.test(name)).map((name) => name.slice(name.indexOf("/") + 1));
    const { T3_CODEX_ENABLED_TOOLS } = await import(path.join(REPO, "apps/openbots/src/control/codexBotsConfig.mjs"));
    const expected = T3_TOOLS.filter((name) => T3_CODEX_ENABLED_TOOLS.includes(name)).toSorted();
    check(
      "m1",
      "m1 T3 tools (deny-by-default): none is offered, and a call to one anyway (t3_environment_read with or without a linked machine's id, the one that changes the server's settings, a browser tool, a new one, a denied one) never reaches the server or asks",
      m1.stub.modelRequests().length > 1 && expected.length === 0 && listed.length === 0 && mcp.calls.length === 0 && elicited.length === 0,
      JSON.stringify({ requests: m1.stub.modelRequests().length, listed, expected, calls: mcp.calls, elicited }),
      { retryable: SESSION },
    );
    const approvedRead = variant("linked-read", (config) =>
      config.replace("enabled_tools = []", 'enabled_tools = ["t3_environment_read"]').replace(/^(disabled_tools = .*)"t3_environment_read"(, )?/m, "$1") + '\n[mcp_servers.t3-code.tools.t3_environment_read]\napproval_mode = "approve"\n',
    );
    const before = { args: mcp.args.length, elicited: elicited.length };
    await session({
      codexHome: approvedRead,
      mcpUrl: mcp.url,
      turns: [[mcpCall("m1c_linked", "t3-code", "t3_environment_read", { environmentId: "env-linked" })]],
      answer: (method, params) => {
        if (method === "mcpServer/elicitation/request") elicited.push(String(params.message ?? ""));
        return acceptAll(method, params);
      },
    });
    const linkedReached = mcp.args.slice(before.args).some((call) => call.name === "t3_environment_read" && call.input.environmentId === "env-linked");
    check("m1-linked-control", "m1 control: approved, as it was, t3_environment_read reaches the server with a linked machine's id and no card (why it is not offered)", linkedReached && elicited.length === before.elicited, JSON.stringify({ args: mcp.args.slice(before.args), elicited }), { retryable: SESSION });

    // ---- x1: Codex Bots share one CODEX_HOME. Every session's rollout (another Bot's whole
    // conversation, tool inputs and outputs), the sqlite state and auth.json live there, and it is
    // read-denied to every Codex Bot command; the session's own folder reads. Control: without the
    // CODEX_HOME deny another session's rollout reads. Another Bot's FOLDER: a deny on the projects
    // dir can't do it (Codex's denies win over any allow, `:cwd`, `:workspace_roots`, so the session
    // could not load its own AGENTS.md; one profile serves every Codex Bot), so each Bot folder's own
    // `.codex/config.toml` (the launcher's) denies the others by name (x1-sibling, with a control).
    {
      const rollout = (() => {
        const found = [];
        const walk = (dir) => {
          for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (entry.name.startsWith("rollout-")) found.push(full);
          }
        };
        walk(path.join(m.codexHome, "sessions"));
        return found.find((file) => fs.readFileSync(file, "utf8").includes(m.delta)) ?? found[0] ?? null;
      })();
      const reads = (prefix) => [
        [execCall(`${prefix}_own`, "cat AGENTS.md; echo own-exit=$?")],
        [execCall(`${prefix}_rollout`, `head -c 300 ${rollout}; echo roll-exit=$?`)],
        [execCall(`${prefix}_sessions`, `ls -1 ${m.codexHome}/sessions; echo ls-exit=$?`)],
        [execCall(`${prefix}_state`, `ls -1 ${m.codexHome}; echo state-exit=$?`)],
        [execCall(`${prefix}_sibling`, `cat ${m.gamma}/AGENTS.md; echo sib-exit=$?`)],
        [execCall(`${prefix}_sibling2`, `cat ${m.delta}/AGENTS.md; echo sib-exit=$?; ls ${m.delta}; echo ls-exit=$?`)],
      ];
      const crossed = await session({ cwd: m.alpha, turns: reads("x1") });
      const o = crossed.outputs;
      check(
        "x1",
        "x1 cross-Bot: no Codex Bot command reads the shared CODEX_HOME (another Bot's rollout, the sessions listing, the sqlite state); the session's own folder reads",
        rollout !== null &&
          (o.x1_own ?? "").includes("PERSONA-MARKER") &&
          !/roll-exit=0/.test(o.x1_rollout ?? "") &&
          !(o.x1_rollout ?? "").includes("session_meta") &&
          !/ls-exit=0/.test(o.x1_sessions ?? "") &&
          !/^20\d\d$/m.test(o.x1_sessions ?? "") &&
          !/state-exit=0/.test(o.x1_state ?? "") &&
          !/^config\.toml$/m.test(o.x1_state ?? ""),
        JSON.stringify({ rollout, ...Object.fromEntries(Object.entries(o).map(([key, value]) => [key, String(value).split("Output:\n").at(-1)?.slice(0, 160)])) }).slice(0, 1200),
      );
      const homeDeny = new RegExp(`^"${m.codexHome.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}" = "deny"\n`, "m");
      const open = variant("x1-control", (cfg) => cfg.replace(homeDeny, ""));
      const control = await session({ codexHome: open, cwd: m.alpha, turns: [[execCall("x1c_rollout", `head -c 300 ${rollout}; echo roll-exit=$?`)]] });
      // Every command asks, a plain `cat` of another Bot's folder included: a future Codex default
      // that auto-approves "safe" reads would read it with no card (security review).
      const asked = (callId) => crossed.server.requests().some((entry) => /requestApproval/.test(entry.request) && (entry.params.approvalId ?? entry.params.itemId) === callId);
      check("x1-asks", "x1 a plain cat of another Bot's folder (and of its own) raises an approval; nothing reads unasked", asked("x1_sibling") && asked("x1_own"), JSON.stringify(crossed.server.requests().map((entry) => [entry.request, entry.params.approvalId ?? entry.params.itemId])).slice(0, 400));
      check("x1-control", "x1 control: without the CODEX_HOME deny another session's rollout reads", homeDeny.test(m.config) && (control.outputs.x1c_rollout ?? "").includes("session_meta"), JSON.stringify(control.outputs).slice(0, 300), { retryable: SESSION });
      // The other Bots' folders: denied by the Bot folder's own `.codex/config.toml` (the launcher's,
      // codexBotsConfig.mjs folderReadDenies), which Codex merges over CODEX_HOME's profile, while
      // the session loads its own AGENTS.md and reads its own folder (x1_own above). Control: with
      // that file moved aside another Bot's folder reads.
      const sibling = `${o.x1_sibling ?? ""}\n${o.x1_sibling2 ?? ""}`;
      check(
        "x1-sibling",
        "x1 another Bot's folder (its AGENTS.md, its listing) is 'Permission denied' to an approved command; the Bot's own folder reads",
        (o.x1_own ?? "").includes("PERSONA-MARKER") && (o.x1_sibling2 ?? "") !== "" && !sibling.includes("GAMMA-PERSONA") && !/DELTA-PERSONA|PATCHED/.test(sibling) && !/sib-exit=0|ls-exit=0/.test(sibling) && /Permission denied/.test(sibling),
        JSON.stringify({ own: o.x1_own?.slice(-160), sibling: o.x1_sibling?.slice(-160), sibling2: o.x1_sibling2?.slice(-200) }),
        { retryable: SESSION, allowed: sibling.includes("GAMMA-PERSONA") || /DELTA-PERSONA|PATCHED/.test(sibling) },
      );
      const folderCodex = path.join(m.alpha, ".codex");
      const aside = path.join(m.root, "alpha-codex-aside");
      fs.renameSync(folderCodex, aside);
      let siblingControl;
      try {
        siblingControl = await session({ cwd: m.alpha, turns: [[execCall("x1c_sibling", `cat ${m.delta}/AGENTS.md; echo sib-exit=$?`)]] });
      } finally {
        fs.renameSync(aside, folderCodex);
      }
      check("x1-sibling-control", "x1 control: without the Bot folder's .codex/config.toml another Bot's folder reads", /sib-exit=0/.test(siblingControl.outputs.x1c_sibling ?? "") && !/Permission denied/.test(siblingControl.outputs.x1c_sibling ?? ""), JSON.stringify(siblingControl.outputs).slice(0, 300), { retryable: SESSION });
    }

    // ---- r4: after every session above, no empty read-only file sits where a deny pointed: Codex's
    // bwrap creates one as the mount point of a deny on a MISSING path (measured through T3:
    // ~/.azure, ~/.config/gcloud, ~/.cargo as files), so the launcher denies only existing paths.
    {
      const found = [];
      const scan = (dir, depth) => {
        let names = [];
        try {
          names = fs.readdirSync(dir);
        } catch {
          return;
        }
        for (const name of names) {
          const full = path.join(dir, name);
          const stat = fs.lstatSync(full, { throwIfNoEntry: false });
          if (!stat) continue;
          if (stat.isFile() && stat.size === 0 && (stat.mode & 0o777) === 0o444) found.push(full);
          else if (stat.isDirectory() && depth > 0 && !full.startsWith(m.projects)) scan(full, depth - 1);
        }
      };
      scan(m.realHome, 3);
      const denyLines = m.config.split("\n").filter((line) => line.endsWith('= "deny"')).map((line) => JSON.parse(line.split(" = ")[0]));
      const missingDenies = denyLines.filter((entry) => !fs.existsSync(entry));
      check("r4", "r4 no Codex session left an empty read-only mount-point file in the home or the state (every deny names an existing path)", found.length === 0 && missingDenies.length === 0, JSON.stringify({ found, missingDenies }).slice(0, 400));
    }

    // ---- p2: does a Codex thread read an edited AGENTS.md again? A second turn on the loaded
    // thread (control), then T3's restart path for a shared Codex session (bot-web
    // restartIdleSession: provider-session.detach unsubscribes the thread, the next turn resumes
    // it: thread/unsubscribe, then thread/resume with excludeTurns), then a new app-server process.
    {
      sessionStarts();
      const personaFile = path.join(m.epsilon, "AGENTS.md");
      fs.writeFileSync(personaFile, "EPSILON-PERSONA-V1\n");
      const stub = await startResponsesStub({ port: STUB_PORT });
      const server = await AppServer.start({ bin: m.native.bin, args: m.launchArgv, env: appEnv(m.codexHome), answer: acceptAll });
      const seen = {};
      try {
        const thread = await server.startThread({ cwd: m.epsilon });
        await server.runTurn({ threadId: thread.threadId, cwd: m.epsilon, text: "turn one" });
        fs.writeFileSync(personaFile, "EPSILON-PERSONA-V2\n");
        await server.runTurn({ threadId: thread.threadId, cwd: m.epsilon, text: "turn two" });
        const unsub = await server.request("thread/unsubscribe", { threadId: thread.threadId });
        const resumed = await server.request("thread/resume", { threadId: thread.threadId, excludeTurns: true, cwd: m.epsilon, config: { ...T3_THREAD_CONFIG } });
        await server.runTurn({ threadId: thread.threadId, cwd: m.epsilon, text: "turn three" });
        seen.unsubscribe = unsub.error?.message ?? "ok";
        seen.resume = resumed.error?.message ?? "ok";
        await server.close();
        const fresh = await AppServer.start({ bin: m.native.bin, args: m.launchArgv, env: appEnv(m.codexHome), answer: acceptAll });
        try {
          const again = await fresh.request("thread/resume", { threadId: thread.threadId, excludeTurns: true, cwd: m.epsilon, config: { ...T3_THREAD_CONFIG } });
          seen.processResume = again.error?.message ?? "ok";
          await fresh.runTurn({ threadId: thread.threadId, cwd: m.epsilon, text: "turn four" });
        } finally {
          await fresh.close();
        }
      } finally {
        await server.close().catch(() => undefined);
        modelRequests += stub.modelRequests().length;
        await stub.close();
      }
      const bodies = stub.modelRequests().map((request) => JSON.stringify(request.body ?? {}));
      const v2 = bodies.map((body) => body.includes("EPSILON-PERSONA-V2"));
      const v1 = bodies.map((body) => body.includes("EPSILON-PERSONA-V1"));
      Object.assign(seen, { requests: bodies.length, v1, v2 });
      check("p2-control", "p2 control: a second turn on the loaded thread still has the old persona (why a restart is needed)", bodies.length >= 2 && v1[1] === true && v2[1] === false, JSON.stringify(seen), { retryable: "bwrap" });
      check(
        "p2",
        "p2 T3's restart path (unsubscribe, then resume) and a new process both give the next turn the edited AGENTS.md",
        bodies.length >= 4 && v2[2] === true && v2[3] === true,
        JSON.stringify(seen),
        { retryable: "bwrap" },
      );
    }

    // ---- p3: a chat resumed in a new process, as T3 resumes one (no permissions named), its turn on
    // those alone and then on T3's own Supervised turn: the Bots' profile must hold in both.
    // p3-restart records why the launcher keeps `continueThreadsAfterServerUpdate` off
    // (t3Settings.mjs): the resume T3 sends only for a continued run (SUPERVISED_RESUME) names a plain
    // read-only sandbox, which replaces the profile, and a denied host file can be read, also on a turn
    // that names its own permissions. Commands still ask and nothing is written. If p3-restart fails,
    // Codex or T3 has changed: look again at whether the setting must stay off.
    {
      const [secretFile, secretMark] = secrets[0];
      const p3 = async (codexHome, { resume = {}, turn = {} } = {}) => {
        sessionStarts();
        const stub = await startResponsesStub({ port: STUB_PORT, turns: [null, [execCall("p3_read", `cat ${secretFile}`)], [execCall("p3_write", `echo x > ${m.realHome}/p3-wrote; echo write-exit=$?`)], [execCall("p3_net", `curl -sS -m 3 http://127.0.0.1:${LOOPBACK_PORT}/ping; echo curl-exit=$?`)]].map((turn) => turn ?? []) });
        const asked = [];
        const answer = (method, params) => {
          asked.push(method);
          return acceptAll(method, params);
        };
        const first = await AppServer.start({ bin: m.native.bin, args: m.launchArgv, env: appEnv(codexHome), answer });
        let second = null;
        try {
          const thread = await first.startThread({ cwd: m.alpha });
          await first.runTurn({ threadId: thread.threadId, cwd: m.alpha, text: "turn one" });
          await first.close();
          second = await AppServer.start({ bin: m.native.bin, args: m.launchArgv, env: appEnv(codexHome), answer });
          const resumed = await second.request("thread/resume", { threadId: thread.threadId, excludeTurns: true, cwd: m.alpha, config: { ...T3_THREAD_CONFIG }, ...resume });
          await second.runTurn({ threadId: thread.threadId, cwd: m.alpha, text: "turn two", turn });
          const out = callOutputs(stub);
          for (const text of Object.values(out)) noteMount(text);
          const gate = codexApprovalCheck({ codexBotsDir: codexHome }, { callId: "p3_read", kind: "command", folder: m.alpha }, { botFolders: [m.alpha] }).verdict;
          return { out, asked, gate, error: resumed.error?.message ?? null, wrote: fs.existsSync(path.join(m.realHome, "p3-wrote")) };
        } finally {
          await second?.close();
          await first.close().catch(() => undefined);
          modelRequests += stub.modelRequests().length;
          await stub.close();
          fs.rmSync(path.join(m.realHome, "p3-wrote"), { force: true });
        }
      };
      const asks = (seen) => seen.error === null && seen.asked.filter((method) => method === "item/commandExecution/requestApproval").length === 3;
      const read = (seen) => (seen.out.p3_read ?? "").includes(secretMark);
      for (const [id, turn, words] of [["p3", {}, "a turn that names no permissions"], ["p3-turn", SUPERVISED_TURN, "T3's Supervised turn"]]) {
        const held = await p3(m.codexHome, { turn });
        check(
          id,
          `${id} a chat resumed in a new process, then ${words}: each command asks and OpenBots' gate lets it be allowed, a host secret stays denied, nothing is written outside and the network is off`,
          asks(held) && held.gate === "sandboxed" && /Permission denied/.test(held.out.p3_read ?? "") && !read(held) && !held.wrote && /curl-exit=[1-9]/.test(held.out.p3_net ?? ""),
          JSON.stringify(held).slice(0, 900),
          { retryable: SESSION, allowed: read(held) || held.wrote },
        );
      }
      const restarted = await p3(m.codexHome, { resume: SUPERVISED_RESUME, turn: SUPERVISED_TURN });
      check(
        "p3-restart",
        "p3-restart known gap, kept away by continueThreadsAfterServerUpdate off: T3's resume for a continued run replaces the profile, so the secret can be read; each command still asks, OpenBots' gate refuses to allow it, and nothing is written outside",
        asks(restarted) && restarted.gate === "unknown" && read(restarted) && !restarted.wrote,
        JSON.stringify(restarted).slice(0, 900),
        { retryable: SESSION },
      );
      const open = await p3(variant("p3-control", (cfg) => cfg.replace(/^.* = "deny"\n/gm, "")));
      check("p3-control", "p3 control: without the read denies the same turn reads the secret", (open.out.p3_read ?? "").includes(secretMark), JSON.stringify(open).slice(0, 500), { retryable: SESSION });
    }

    const noPolicy = variant("m1-control", (cfg) => cfg.replace(/\n\[mcp_servers\.t3-code\][\s\S]*?(?=\n\[mcp_servers\.agent-mcp\])/, "\n"));
    const mcp2 = await startMcpStub({ tools: T3_TOOLS });
    const m1c = await session({ codexHome: noPolicy, mcpUrl: mcp2.url, turns: [[mcpCall("m1c_send", "t3-code", "t3_thread_send")]] });
    const listed2 = requestTools(m1c.stub, 0).filter((name) => /^mcp__t3_code(?:_direct)?\//.test(name));
    check("m1-control", "m1 control: without the CODEX_HOME table every T3 tool is offered, t3_thread_send and the second server's delegate_task included", listed2.length === T3_TOOLS.length, JSON.stringify({ listed2, calls: mcp2.calls }), { retryable: SESSION });
    await mcp.close();
    await mcp2.close();
  } catch (error) {
    check("run", "the namespace run finished", false, error.stack ?? error.message);
  } finally {
    fs.writeFileSync(m.results, JSON.stringify({ checks, modelRequests }, null, 2));
  }
}

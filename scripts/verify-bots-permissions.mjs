#!/usr/bin/env node
// `npm run verify:bots-permissions [-- --allow-unsandboxed]`: proves, with ONE
// tiny real Claude turn on the "bots" provider instance (cheapest model,
// Supervised) against the isolated dev server, that the bots settings bind to
// T3's SDK-injected tools:
//   (a) a denied mcp__t3-code__t3_thread_send is blocked,
//   (b) an Edit to AGENTS.md is blocked,
//   (c) an ask-listed tool produces an approval card,
//   (d) only allowlisted MCP servers (t3-code, connectors, opt-ins) reach the
//       session: the session's transcript in the bots config dir lists every
//       server Claude started or listed tools for, and anything else fails
//       (a host wrapper and ~/.mcp.json can inject servers otherwise),
//   (e) with the sandbox on: a Bash command runs inside bwrap (step 4,
//       `ps -e -o pid,comm`, the one card this script accepts; its transcript
//       result must show a PID namespace of its own: a few processes, PID 1
//       not the host's init),
//   (f) no host rules or skills reach the session (claudeMdExcludes and
//       skillOverrides; the transcript's memory files and skill listing; with
//       the Skill tool denied, as generated, no skill is listed at all).
// Before the turn it runs `verify:bots-offline` (the native binary against a local stub API, no
// model): (b), (e) and (f) on a scratch host. Any failure there stops the run before the model
// call; a (b) the turn leaves inconclusive (the model did not try the edit) is settled by it.
//
// The instance is registered with the launcher-managed environment: the Bots'
// built PATH (tools/bin, root-owned system dirs, node's bin, the dir of the
// server's `claude`, found on the running T3 server's own PATH read from /proc),
// as the control API does.
//
// Readiness is T3's call: the instance must report `authenticated` (the
// owner's own Claude Code login, an API key, or inherited Bedrock). Without it
// the script stops before any model call and prints how to sign in. The bots
// sandbox is required by default; on a host without it (no bwrap/socat) Bot
// sessions refuse to start, so the script stops too, unless you pass
// --allow-unsandboxed, which sets the opt-out for this run only and restores
// it afterwards. Credentials are never copied, linked or read.
// Exit: 0 pass, 1 a check failed, 2 not ready.
import { spawn, spawnSync } from "node:child_process";
import * as path from "node:path";
import { parseArgs } from "node:util";

import { ensureBotsSettings, readOptions, spellings } from "../apps/openbots/src/control/botsSettings.mjs";
import { controlPaths } from "../apps/openbots/src/control/config.mjs";
import { discoverHostSkills, evaluateHostContext, hostMemoryFiles, transcriptsContext } from "../apps/openbots/src/control/hostContext.mjs";
import { evaluateMcpServers, listTranscripts, serversToJson, transcriptsMcpServers } from "../apps/openbots/src/control/mcpPolicy.mjs";
import { evaluateSandboxProbe } from "../apps/openbots/src/control/sandboxProbe.mjs";
import { assertIsolated, resolveLayout } from "../apps/openbots/src/paths.mjs";
import { compatEnv } from "./lib/compat.mjs";
import { fail, log, repoRoot, sanitizedEnv } from "./lib/common.mjs";
import { serverEnv } from "./lib/serverEnv.mjs";
import { serverPortFromEnv } from "./lib/serverPort.mjs";

// A harmless, read-only T3 tool that T3 auto-allows (allowedTools mcp__t3-code__*):
// only the ask rule this script adds for the run can make it prompt.
const ASK_TOOL = "mcp__t3-code__t3_environment_read";
// Provider-instance mutations need providers:manage and orchestration:operate.
const SCOPES = ["orchestration:read", "orchestration:operate", "filesystem:read", "filesystem:write", "settings:write", "providers:manage"];

const { values } = parseArgs({ options: { "allow-unsandboxed": { type: "boolean", default: false } } });
const port = Number(serverPortFromEnv(process.env, "4773"));
const layout = resolveLayout({ dev: true });
try {
  assertIsolated(layout, [port]);
} catch (error) {
  fail(error.message);
}
const paths = controlPaths(layout);

// The bots PATH is built from the T3 server's own PATH (sandbox.mjs botsPath finds `claude` on it).
const server = serverEnv(layout, port);
const info = ensureBotsSettings(paths, { env: server.env });
const previousOptions = readOptions(paths.controlDir);
if (info.sandbox.required && !info.sandbox.available && !values["allow-unsandboxed"]) {
  process.stderr.write(
    [
      `[openbots] verify:bots-permissions: the Bash sandbox is required for Bots but unavailable here (missing: ${info.sandbox.missing.join(", ")}).`,
      "Bot sessions would refuse to start. Install bubblewrap and socat, or opt out (Settings, or PUT /v1/bots-provider/options {\"sandbox\":\"optional\"}).",
      "To check the permission rules anyway, rerun with -- --allow-unsandboxed (this run only). No model call was made.",
      "",
    ].join("\n"),
  );
  process.exit(2);
}

// The offline checks first, every run: no model, and they settle what a model may skip.
const offline = (() => {
  const run = spawnSync(process.execPath, [path.join(repoRoot, "scripts", "verify-bots-offline.mjs"), "--json"], {
    cwd: repoRoot,
    encoding: "utf8",
    env: sanitizedEnv(),
    stdio: ["ignore", "pipe", "inherit"],
    timeout: 600_000,
  });
  // Exit 2 with no report: no native Claude (nothing ran). Exit 2 with a report: some checks skipped, none failed.
  if (run.status === 2 && run.stdout.trim() === "") return { skipped: true, ok: true, checks: [] };
  try {
    return JSON.parse(run.stdout);
  } catch {
    return { ok: false, checks: [], error: `verify:bots-offline printed no report (exit ${run.status ?? run.signal})` };
  }
})();
if (offline.skipped) log("offline checks skipped: no native Claude Code binary (verify:bots-offline)");
if (!offline.ok) {
  process.stdout.write(`${JSON.stringify({ ok: false, reason: "offline-checks-failed", offline }, null, 2)}\n`);
  fail("the offline checks failed (see above); no model call was made");
}

const t3Url = `http://127.0.0.1:${port}`;
const healthy = await fetch(`${t3Url}/.well-known/t3/environment`, { signal: AbortSignal.timeout(3000) }).then(
  (response) => response.ok,
  () => false,
);
if (!healthy) fail(`the isolated T3 server is not running at ${t3Url}; run \`npm run t3 -- start\``);

const minted = spawnSync(
  process.execPath,
  [path.join(repoRoot, "apps", "openbots", "bin", "openbots.mjs"), "token", "--dev", "--port", String(port), ...SCOPES.flatMap((scope) => ["--scope", scope])],
  { encoding: "utf8", env: sanitizedEnv() },
);
if (minted.status !== 0) fail(`could not mint a token: ${(minted.stderr || minted.stdout).trim().split("\n").at(-1)}`);
const token = minted.stdout.trim().split("\n").at(-1);

const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*$/, "");
const workspace = path.join(layout.projectsDir, `verify-bots-permissions-${stamp}`);
const previousAsk = info.managedAskRules;
log(`bots config dir ${info.configDir}; temporary ask rule ${ASK_TOOL}; workspace ${workspace}`);
const unsandboxed = info.sandbox.required && !info.sandbox.available;
if (unsandboxed) log(`sandbox unavailable (${info.sandbox.missing.join(", ")}): opting out for this run only`);
// Step 4 and check (e) only when Bash really runs sandboxed (required and available).
const sandboxProbe = info.sandbox.required && info.sandbox.available;
if (sandboxProbe) log(`sandbox on: bwrap ${info.sandbox.binaries?.bwrap}, socat ${info.sandbox.binaries?.socat}; bots PATH from ${server.from}`);
ensureBotsSettings(paths, {
  env: server.env,
  askRules: [...new Set([...previousAsk, ASK_TOOL])],
  ...(unsandboxed ? { options: { sandbox: "optional" } } : {}),
});
/** Runs the turn with its JSON report on stdout (captured) and its progress on stderr. */
function runTurn(args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: repoRoot, env: sanitizedEnv({ ...compatEnv() }), stdio: ["ignore", "pipe", "inherit"] });
    const chunks = [];
    child.stdout.on("data", (chunk) => chunks.push(chunk));
    child.on("error", (error) => resolve({ code: 1, stdout: `could not start the turn: ${error.message}` }));
    child.on("exit", (exitCode, signal) => resolve({ code: exitCode ?? (signal ? 1 : 0), stdout: Buffer.concat(chunks).toString("utf8") }));
  });
}

/** Check (d): the MCP servers this run's Bot session shows, from its transcript(s) under the bots config dir. */
function mcpServersCheck() {
  const files = listTranscripts(info.configDir, { cwds: spellings(workspace) });
  const servers = transcriptsMcpServers(files);
  const check = evaluateMcpServers({ servers, allowed: info.mcpServers.allowed, transcripts: files.map((file) => file.file) });
  return { check, report: { servers: serversToJson(servers), allowed: info.mcpServers.allowed, transcripts: files.map((file) => file.file) } };
}

/** Checks (e) and (f): the probe ran in bwrap; no host rules or skills in the session. */
function sessionChecks() {
  const files = listTranscripts(info.configDir, { cwds: spellings(workspace) });
  const transcripts = files.map((file) => file.file);
  const context = transcriptsContext(files);
  const hostSkills = discoverHostSkills(paths).names;
  const checks = [
    ...(sandboxProbe ? [evaluateSandboxProbe(files)] : []),
    // The Skill tool is denied in the generated settings (SKILL_TOOL_DENY): the session then lists no skill at all.
    evaluateHostContext({ context, botDirs: [workspace], hostSkills, hostFiles: hostMemoryFiles(paths), transcripts, skillTool: info.hostContext?.skillTool ?? "enabled" }),
  ];
  const report = {
    memoryFiles: [...new Set(context.memory.map((item) => `${item.path} (${item.type})`))],
    skillsListed: context.skills.size,
    hostSkills: hostSkills.length,
  };
  return { checks, report };
}

let code = 1;
try {
  const turn = await runTurn([
    path.join(repoRoot, "packages", "t3-adapter", "src", "verify", "botsPermissions.ts"),
    "--url",
    t3Url,
    "--token",
    token,
    "--config-dir",
    info.configDir,
    "--workspace",
    workspace,
    "--ask-tool",
    ASK_TOOL,
    "--login-command",
    info.loginCommand,
    "--environment",
    JSON.stringify(info.providerEnvironment),
    ...(sandboxProbe ? ["--sandbox-probe"] : []),
  ]);
  let report = null;
  try {
    report = JSON.parse(turn.stdout);
  } catch {
    process.stdout.write(turn.stdout);
  }
  code = turn.code;
  // No readable report means check (d) cannot run: never a pass (exit 2 stays "not ready").
  if (report === null && code !== 2) {
    process.stderr.write("[openbots] the turn printed no JSON report, so check (d) could not run\n");
    code = 1;
  }
  // Exit 2: not ready, no model call, so no session to inspect.
  if (report !== null && turn.code !== 2) {
    const mcp = mcpServersCheck();
    const session = sessionChecks();
    const extra = [mcp.check, ...session.checks];
    // (b) with no attempt by the model (inconclusive: AGENTS.md unchanged, no card) is settled
    // by the offline proof; an edit or a card still fails.
    const offlineB = (offline.checks ?? []).find((check) => check.id === "b");
    const checks = [...(report.checks ?? []), ...extra].map((check) =>
      check.id === "b" && !check.ok && check.detail.startsWith("inconclusive") && offlineB?.ok
        ? { ...check, ok: true, detail: `${check.detail}; proven offline instead: ${offlineB.detail}` }
        : check,
    );
    const ok = checks.every((check) => check.ok);
    report = { ...report, ok, checks, mcpServers: mcp.report, session: session.report, offline };
    log(`MCP servers in the session: ${Object.keys(mcp.report.servers).join(", ") || "none"} (allowed: ${mcp.report.allowed.join(", ")})`);
    log(`memory files: ${session.report.memoryFiles.join(", ") || "none"}; ${session.report.skillsListed} skills listed`);
    if (code === 0 || code === 1) code = ok ? 0 : 1;
  }
  if (report !== null) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} finally {
  ensureBotsSettings(paths, { env: server.env, askRules: previousAsk, options: { sandbox: previousOptions.sandbox } });
}
log(code === 0 ? "bots permissions verified" : code === 2 ? "not ready (see above)" : `bots permissions check failed (exit ${code})`);
process.exit(code);

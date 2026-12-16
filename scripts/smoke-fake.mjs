#!/usr/bin/env node
// Runs packages/fake-agent/src/smoke.ts against this checkout's isolated dev server
// (`npm run openbots -- start`). Exit 0 = every run met its expectations.
//
//   npm run smoke:fake [-- --host 127.0.0.1 --port 4773] [smoke.ts options…]
//   npm run smoke:fake -- --script demo | --all [--record] | --prompt "/approve x"
//   npm run smoke:fake -- --worktree-agent --all
//   npm run smoke:fake -- --cleanup [--instance fake]
//
// --worktree-agent runs *this* checkout's fake agent instead of the main
// checkout's (which the shared server's `fake` instance points at): it
// registers a provider instance `fake-wt-<checkout hash>-<pid>` for this
// invocation and, whatever happens to the run (failure, Ctrl-C, SIGTERM),
// stops and detaches its threads and removes it afterwards. --keep-instance
// registers the stable `fake-wt-<checkout hash>` instead and leaves it for
// bot-web QA; --remove-instance removes that one (or --instance <id>).
//
// Bearers are sessions issued for this invocation, passed to children through
// the environment (never argv) and revoked as soon as each child exits.
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import * as path from "node:path";

import { assertIsolated, resolveLayout } from "../apps/openbots/src/paths.mjs";
import { resolveT3 } from "../apps/openbots/src/runtime.mjs";
import { cleanEnv } from "../apps/openbots/src/env.mjs";
import { assertWorktreeInstance, processAlive, staleSessions } from "../packages/fake-agent/src/dev/instance.ts";
import { compatEnv } from "./lib/compat.mjs";
import { devServerAnswers, devServerMissing } from "./lib/devServer.mjs";
import { serverPortFromEnv } from "./lib/serverPort.mjs";
import { fail, gentlePrefix, repoRoot, sanitizedEnv } from "./lib/common.mjs";

const passthrough = [];
let host = "127.0.0.1";
let port = serverPortFromEnv(process.env, "4773");
let worktreeAgent = false;
let keepInstance = false;
let removeInstance = false;
let cleanup = false;
let instance = null;
let tokenTtl = "1h";
const argv = process.argv.slice(2);
for (let index = 0; index < argv.length; index += 1) {
  const arg = argv[index];
  const [flag, inline] = arg.split(/=(.*)/s, 2);
  const value = () => inline ?? argv[++index];
  if (flag === "--host") host = value();
  else if (flag === "--port") port = value();
  else if (flag === "--worktree-agent") worktreeAgent = true;
  else if (flag === "--keep-instance") keepInstance = true;
  else if (flag === "--remove-instance") removeInstance = true;
  else if (flag === "--instance") instance = value();
  else if (flag === "--token-ttl") tokenTtl = value();
  else {
    if (flag === "--cleanup") cleanup = true;
    passthrough.push(arg);
  }
}
if (["3773", "3774"].includes(String(port))) fail(`port ${port} belongs to the user's live T3; use the isolated server (4773)`);

// Same isolation guard, runtime and home as `npm run t3 -- token`, but with a
// session id (`--json`) so every bearer can be revoked when we are done.
const layout = resolveLayout({ dev: true });
try {
  assertIsolated(layout, [Number(port)]);
} catch (error) {
  fail(error.message);
}
// Nothing answering (never started, or only an install made with `openbots setup`): say so
// before the server's own CLI fails on it in its own words.
if (!(await devServerAnswers({ host, port }))) fail(devServerMissing({ host, port, script: "npm run smoke:fake" }));
let t3;
try {
  t3 = resolveT3(layout);
} catch (error) {
  fail(`could not resolve the t3 runtime: ${error.message}`);
}
/**
 * One `t3` CLI call against the isolated home. In its own process group, like
 * the instance changes, so a Ctrl-C cannot kill the issue/revoke a cleanup needs.
 */
const t3Cli = (args) =>
  new Promise((resolve) => {
    const cli = spawn(t3.command, [...args, "--base-dir", layout.t3Home], {
      cwd: layout.t3Home,
      env: cleanEnv({ ...t3.env, T3CODE_TELEMETRY_ENABLED: "false" }),
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });
    let stdout = "";
    let stderr = "";
    cli.stdout.on("data", (chunk) => (stdout += chunk));
    cli.stderr.on("data", (chunk) => (stderr += chunk));
    cli.on("error", (error) => resolve({ status: 1, stdout, stderr: error.message }));
    cli.on("close", (status) => resolve({ status: status ?? 1, stdout, stderr }));
  });

const RUN_SCOPES = ["orchestration:read", "orchestration:operate", "filesystem:read", "filesystem:write"];
// T3 closes an open socket when its bearer session expires (verified: close
// 1000 mid-turn), so the run's bearer must outlive the run (--token-ttl,
// default 1h); it is revoked when the run ends anyway. Instance changes get a
// fresh 10-minute pair per call, so removal works even after a long run.
const OP_TTL = "10m";
async function issueSession(label, scopes, ttl) {
  const result = await t3Cli(["auth", "session", "issue", "--json", "--ttl", ttl, "--label", label, ...scopes.flatMap((scope) => ["--scope", scope])]);
  if (result.status !== 0) {
    throw new Error(`could not issue a ${label} session; is the dev server still running (\`npm run openbots -- start\`)?\n${(result.stderr || result.stdout).trim()}`);
  }
  // Pretty-printed JSON; skip anything the CLI logs before it.
  return JSON.parse(result.stdout.slice(result.stdout.indexOf("{")));
}
async function revokeSession(sessionId) {
  const result = await t3Cli(["auth", "session", "revoke", sessionId]);
  if (result.status !== 0) process.stderr.write(`[openbots] could not revoke session ${sessionId}: ${(result.stderr || result.stdout).trim()}\n`);
}

const smokeTs = path.join(repoRoot, "packages", "fake-agent", "src", "smoke.ts");
const url = `http://${host}:${port}`;
let child = null;
let childProtected = false;
let stopping = null;
// Forward stops to a run and let it release its thread before we clean up (the
// terminal also signals it directly; it ignores repeats). Instance changes run
// in their own process group and are never signalled: a second Ctrl-C during
// cleanup must not leave the instance registered.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => {
    stopping ??= signal;
    if (child === null) return;
    if (childProtected) process.stderr.write(`[openbots] ${signal}: still cleaning up the provider instance, one moment…\n`);
    else child.kill(signal);
  });
}

/** Runs smoke.ts with `env` (the bearers); resolves with its exit code. `protect`: own process group, no signals. */
function smoke(args, env, { protect = false } = {}) {
  const prefix = gentlePrefix();
  const command = prefix.length > 0 ? prefix[0] : process.execPath;
  const commandArgs = [...prefix.slice(1), ...(prefix.length > 0 ? [process.execPath] : []), smokeTs, "--url", url, ...args];
  return new Promise((resolve) => {
    childProtected = protect;
    child = spawn(command, commandArgs, {
      cwd: repoRoot,
      env: sanitizedEnv({ ...compatEnv(), ...env }),
      stdio: "inherit",
      detached: protect,
    });
    child.on("exit", (code, signal) => {
      child = null;
      resolve(code ?? (signal ? 1 : 0));
    });
    child.on("error", (error) => {
      child = null;
      process.stderr.write(`[openbots] could not start smoke.ts: ${error.message}\n`);
      resolve(1);
    });
  });
}

/** Runs smoke.ts with freshly issued bearers, revoked as soon as it exits. */
async function withSessions(args, sessions, options) {
  const ids = [];
  try {
    const env = {};
    for (const [name, label, scopes, ttl] of sessions) {
      const session = await issueSession(label, scopes, ttl);
      ids.push(session.sessionId);
      env[name] = session.token;
    }
    return await smoke(args, env, options);
  } finally {
    for (const id of ids) await revokeSession(id);
  }
}
// Labels carry this wrapper's pid so a later sweep can revoke what a killed
// wrapper never could (packages/fake-agent/src/dev/instance.ts staleSessions).
const runSession = ["OPEN_BOTS_SMOKE_TOKEN", `fake-agent-smoke-${process.pid}`, RUN_SCOPES, tokenTtl];
/** sweep | upsert | remove: protected from signals, with their own short-lived bearers. */
const instanceOp = (args) =>
  withSessions(
    args,
    [
      ["OPEN_BOTS_SMOKE_TOKEN", `fake-agent-instance-op-${process.pid}`, RUN_SCOPES, OP_TTL],
      ["OPEN_BOTS_SMOKE_MANAGE_TOKEN", `fake-agent-instance-${process.pid}`, ["providers:manage"], OP_TTL],
    ],
    { protect: true },
  );

/** Revokes the `fake-agent-*-<pid>` bearers of wrappers that are gone (SIGKILL, a crash). */
async function sweepSessions() {
  const listed = await t3Cli(["auth", "session", "list", "--json"]);
  if (listed.status !== 0) {
    process.stderr.write(`[openbots] warning: could not list sessions for the sweep: ${(listed.stderr || listed.stdout).trim()}\n`);
    return;
  }
  const stale = staleSessions(JSON.parse(listed.stdout.slice(listed.stdout.indexOf("["))), processAlive);
  for (const sessionId of stale) await revokeSession(sessionId);
  if (stale.length > 0) process.stderr.write(`[openbots] sweep: revoked ${stale.length} bearer(s) of dead smoke wrappers\n`);
}

/** Exits non-zero unless `id` is one of this tooling's own `fake-wt-…` instances. */
function guardInstance(id) {
  try {
    assertWorktreeInstance(id);
  } catch (error) {
    fail(error.message, 2);
  }
  return id;
}

const checkoutHash = createHash("sha256").update(repoRoot).digest("hex").slice(0, 8);
const stableInstance = `fake-wt-${checkoutHash}`;
// Checked before anything runs: --instance must never name a shared instance.
const target = removeInstance
  ? guardInstance(instance ?? stableInstance)
  : worktreeAgent && !cleanup
    ? guardInstance(instance ?? (keepInstance ? stableInstance : `${stableInstance}-${process.pid}`))
    : null;
let code = 1;
try {
  await sweepSessions();
  if (removeInstance) {
    code = await instanceOp(["--instance-op", "remove", "--instance", target]);
  } else if (worktreeAgent && !cleanup) {
    const id = target;
    const agent = path.join(repoRoot, "packages", "fake-agent", "src", "main.ts");
    // First remove what wrappers that died without cleaning up left behind
    // (fake-wt-<hash>-<pid> whose pid is gone, from any checkout).
    if ((await instanceOp(["--instance-op", "sweep"])) !== 0) {
      process.stderr.write("[openbots] warning: the stale-instance sweep failed; continuing\n");
    }
    if (stopping === null) {
      try {
        code = await instanceOp(["--instance-op", "upsert", "--instance", id, "--agent", agent]);
        if (code === 0 && stopping === null) code = await withSessions(["--instance", id, ...passthrough], [runSession]);
      } finally {
        if (!keepInstance) {
          // Runs even after a failure, Ctrl-C or SIGTERM: stop and detach what is
          // left on this invocation's instance, then remove it.
          const removed = await instanceOp(["--instance-op", "remove", "--instance", id]);
          if (removed !== 0 && code === 0) code = removed;
        }
      }
    }
  } else {
    code = await withSessions([...(instance === null ? [] : ["--instance", instance]), ...passthrough], [runSession]);
  }
} catch (error) {
  process.stderr.write(`[openbots] error: ${error instanceof Error ? error.message : String(error)}\n`);
  code = 1;
}
process.exit(stopping === "SIGINT" ? 130 : stopping !== null ? 143 : code);

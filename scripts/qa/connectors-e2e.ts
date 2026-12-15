#!/usr/bin/env node
// F5 connectors end to end, with the connectors-mcp FAKE backend and the integration mock API:
//
//   grant Gmail read+outbound to a fake QA Bot (refused first without the sandbox, then with this
//   run's opt-in) → files written (allowlist, rules bundle, manifest, install record, the Bot
//   folder's .mcp.json) → ask/allow rules, the serverCommand pin and T3's serverUrl pin in the
//   bots settings → the installed entry refuses another CLAUDE_CONFIG_DIR, starts under the bots
//   one (connectors-mcp checkMcpJson: exact argv, env, cwd) and serves the granted tools; a read
//   runs, an outbound send reaches the mock API, both audited → revoke → the audit archived and
//   still served, everything else cleaned up, and the adapter that was running refuses.
//
//   node scripts/qa/connectors-e2e.ts [--t3-port 4981 --control-port 4982] [--keep] [--json]
//
// Starts a PRIVATE throwaway stack (this checkout's launcher, a scratch state dir, T3 on
// --t3-port, its control API on --control-port, no web; the shared :4773/:4779 are never touched),
// runs THIS checkout's control API in-process on a random loopback port against that state (like
// scripts/qa/control-sidecar.mjs: same state and token), and creates the QA Bot on the private T3
// with the fake provider. The fake Executor is configured for the run. Everything it creates is
// removed (Bot project, folder, state, connector state, fixture), then the stack and its state.
import { execFileSync, spawn } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { startMockApi } from "../../packages/connectors-mcp/integration/mock-api.ts";
// @ts-ignore: plain JS launcher modules
import { controlPaths } from "../../apps/openbots/src/control/config.mjs";
// @ts-ignore
import { forgetHeads } from "../../apps/openbots/src/control/auditChain.mjs";
// @ts-ignore
import { executorDirs, holdFakeExecutor, installFakeFixture, readExecutorConfig, removeExecutorConfig, writeExecutorConfig } from "../../apps/openbots/src/control/executor.mjs";
// @ts-ignore
import { startControlServer } from "../../apps/openbots/src/control/server.mjs";
// @ts-ignore
import { readControlToken } from "../../apps/openbots/src/control/token.mjs";
// @ts-ignore
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: { keep: { type: "boolean", default: false }, json: { type: "boolean", default: false }, "t3-port": { type: "string", default: "4981" }, "control-port": { type: "string", default: "4982" } },
});
for (const port of [values["t3-port"]!, values["control-port"]!]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's T3; 4773/4779/5174 the shared dev server)`);
}
const stackRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-connectors-e2e-")));
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: stackRoot, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]! };
for (const name of ["OPEN_BOTS_T3_HOME", "OPEN_BOTS_SERVER_HOME", "OPEN_BOTS_T3_PORT"]) delete (env as Record<string, string | undefined>)[name];
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
if (!values.json) process.stdout.write(`private T3 on :${values["t3-port"]}, control API :${values["control-port"]} (state ${stackRoot})\n`);
openbots("start", "--no-web", "--port", values["t3-port"]!, "--control-port", values["control-port"]!);

type Check = { readonly check: string; readonly ok: boolean; readonly detail?: string };
const results: Check[] = [];
const check = (name: string, ok: boolean, detail?: string) => {
  results.push({ check: name, ok, ...(detail === undefined ? {} : { detail }) });
  if (!values.json) process.stdout.write(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}\n`);
};
const readJson = (file: string): any => JSON.parse(fs.readFileSync(file, "utf8"));

const layout = resolveLayout({ dev: true, env });
const paths = controlPaths(layout);
const token = readControlToken(paths.controlDir);
if (!token) throw new Error("no control token: the private launcher did not start");
const t3Token = (JSON.parse(openbots("token", "--json")) as { token: string }).token;
const t3 = { url: `http://127.0.0.1:${values["t3-port"]}`, token: t3Token };

/**
 * The installed .mcp.json entry, started the way Claude starts it: cwd = the Bot folder, and the
 * session's CLAUDE_CONFIG_DIR (the bots config dir; `configDir` overrides it).
 */
function adapter(entry: { command: string; args: string[]; env: Record<string, string> }, cwd: string, configDir: string = paths.claudeBotsDir) {
  const child = spawn(entry.command, entry.args, { cwd, stdio: ["pipe", "pipe", "pipe"], env: { PATH: process.env.PATH ?? "", CLAUDE_CONFIG_DIR: configDir, ...entry.env } });
  // An adapter that refused to start has closed its stdin already.
  child.stdin.on("error", () => undefined);
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
  let buffer = "";
  let id = 0;
  const waiting = new Map<number, (message: any) => void>();
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    buffer += chunk;
    for (let index = buffer.indexOf("\n"); index !== -1; index = buffer.indexOf("\n")) {
      const message = JSON.parse(buffer.slice(0, index));
      buffer = buffer.slice(index + 1);
      waiting.get(message.id)?.(message);
    }
  });
  return {
    request(method: string, params?: unknown): Promise<any> {
      id += 1;
      const current = id;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`timeout ${method}: ${stderr}`)), 20_000);
        waiting.set(current, (message) => {
          clearTimeout(timer);
          resolve(message);
        });
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: current, method, ...(params === undefined ? {} : { params }) })}\n`);
      });
    },
    // `close`: after its stdio is drained too, so stderr is complete.
    exited: new Promise<number | null>((resolve) => child.once("close", resolve)),
    async close() {
      child.stdin.end();
      await new Promise((resolve) => (child.exitCode === null ? child.once("exit", resolve) : resolve(null)));
      return stderr;
    },
  };
}

const slug = `qa-connectors-${crypto.randomBytes(3).toString("hex")}`;
// One fake-Executor run at a time on this state root (another agent's run would restore ours).
const releaseFakeExecutor = await holdFakeExecutor(layout);
const previous = fs.existsSync(path.join(paths.controlDir, "executor.json")) ? fs.readFileSync(path.join(paths.controlDir, "executor.json")) : null;
const fakeDirExisted = fs.existsSync(executorDirs(paths).fakeDir);
const archiveExisted = fs.existsSync(paths.connectorsArchiveDir);
const mock = await startMockApi();
const server = await startControlServer({ port: 0, paths, launcherVersion: "e2e", t3Version: null, dev: true, ensureOnStart: false });
const control = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
const api = async (method: string, route: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; json: any }> => {
  const response = await fetch(`${control}${route}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, json: text ? JSON.parse(text) : null };
};

let projectId: string | null = null;
let folder: string | null = null;
/** The unsandboxed-connectors opt-in before this run (null: not read yet). */
let previousOptIn: boolean | null = null;
try {
  // The fake Executor for this run, its Gmail send forwarded to the mock API.
  const fixture = readJson(path.join(repo, "packages/connectors-mcp/integration/fake-executor.json"));
  for (const app of fixture.apps) for (const tool of app.tools) if (tool.name === "users.messages.send") tool.forward = `${mock.origin}/messages/send`;
  fs.mkdirSync(path.join(layout.root, "qa"), { recursive: true, mode: 0o700 });
  const scratch = fs.mkdtempSync(path.join(layout.root, "qa", "connectors-e2e-"));
  fs.chmodSync(scratch, 0o700);
  const fixtureFile = path.join(scratch, "fixture.json");
  fs.writeFileSync(fixtureFile, JSON.stringify(fixture), { mode: 0o600 });
  writeExecutorConfig(paths, { version: 1, mode: "fake", fixture: installFakeFixture(paths, fixtureFile) }, { dev: true });
  fs.rmSync(scratch, { recursive: true, force: true });
  const status = await api("GET", "/v1/executor");
  check("the fake Executor is set up and answers", status.json?.configured === true && status.json.mode === "fake" && status.json.reachable === true);

  // A QA Bot the way the create flow makes one: its folder (control API), bot.json and a pinned
  // Supervised home thread on the fake provider (T3), and its stored state (control API).
  const made = await api("POST", `/v1/bots/${slug}/folder`, {});
  check("the Bot folder is created exclusively", made.status === 200, JSON.stringify(made.json));
  folder = made.json.path as string;
  projectId = await withT3Script(t3, (client) => client.ensureProject({ workspaceRoot: folder!, title: "QA Connectors" }));
  await withT3Script(t3, (client) =>
    client.writeFile(folder!, "bot.json", `${JSON.stringify({ specVersion: 1, id: slug, version: "1.0.0", name: "QA Connectors", description: "QA", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa" } }, null, 2)}\n`),
  );
  const threadId = await withT3Script(t3, (client) => client.launchThread({ projectId: projectId!, title: "QA Connectors", model: { instanceId: "fake", model: "default" }, runtimeMode: "approval-required" }));
  await withT3Script(t3, (client) => client.pinThread(threadId));
  const environmentId = ((await (await fetch(`${t3.url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const now = new Date().toISOString();
  const state = {
    stateVersion: 1, slug, environmentId, projectId, workspaceRoot: folder, homeThreadId: threadId, previousThreadIds: [],
    placement: { section: null, pinned: false, hidden: false }, primary: false, providerInstanceId: "fake", model: "default",
    install: { source: { kind: "authored" }, specId: slug, version: "1.0.0", installedAt: now, baseFiles: {} }, trust: { origin: "authored" },
    routines: {}, grants: [], generated: {}, memory: { audiences: {} }, rooms: [], createdAt: now, updatedAt: now,
  };
  const saved = await api("PUT", `/v1/bots/${slug}/state`, state, { "if-none-match": "*" });
  check("the Bot's state is stored (fake provider)", saved.status === 200, saved.status === 200 ? undefined : JSON.stringify(saved.json));

  // Without the sandbox an acting grant is refused, unless opted in (its own confirm): on such a
  // host the run checks the refusal, then opts in for itself (restored after).
  const provider = await api("GET", "/v1/bots-provider");
  previousOptIn = provider.json?.options?.unsandboxedConnectors === true;
  if (provider.json?.connectors?.nonReadAllowed === false) {
    const refusedGrant = await api("PUT", `/v1/connectors/${slug}/grants`, { version: 1, apps: [{ slug: "gmail", classes: ["read", "outbound"] }] });
    check("no sandbox here: an acting grant is refused (sandbox_required)", refusedGrant.status === 409 && refusedGrant.json?.code === "sandbox_required", refusedGrant.json?.error);
    const opted = await api("PUT", "/v1/bots-provider/options", { unsandboxedConnectors: true, confirm: provider.json.connectors.confirm });
    check("the unsandboxed-connectors opt-in (for this run) is accepted with its confirm", opted.status === 200 && opted.json?.connectors?.nonReadAllowed === true);
  }

  // Grant Gmail read + outbound.
  const grant = await api("PUT", `/v1/connectors/${slug}/grants`, { version: 1, apps: [{ slug: "gmail", classes: ["read", "outbound"] }] });
  check("grant Gmail read+outbound applied", grant.status === 200, grant.status === 200 ? `${grant.json.tools.read} read, ${grant.json.tools.ask} ask` : JSON.stringify(grant.json));
  const dir = path.join(paths.connectorsDir, slug);
  const files = ["allowlist.json", "manifest.json", "installed.json", "bundle/manifest.json", "bundle/mcp.json", "bundle/claude-settings.json", "bundle/bundle.json"];
  check("files written outside the Bot folder, 0600", files.every((file) => fs.existsSync(path.join(dir, file)) && (fs.statSync(path.join(dir, file)).mode & 0o077) === 0), files.join(", "));
  const mcp = readJson(path.join(folder, ".mcp.json"));
  const entry = mcp.mcpServers?.connectors;
  check(".mcp.json has exactly the launcher's connectors entry", Object.keys(mcp.mcpServers).join(",") === "connectors" && entry.args.includes("gmail:read+outbound") && entry.args[entry.args.indexOf("--bot-dir") + 1] === folder);
  const settings = readJson(path.join(paths.claudeBotsDir, "settings.json"));
  check(
    "ask rules installed for non-read tools, reads allowed by exact name",
    settings.permissions.ask.includes("mcp__connectors__gmail_users_messages_send") &&
      settings.permissions.allow.includes("mcp__connectors__gmail_users_messages_list") &&
      !settings.permissions.allow.some((rule: string) => rule.includes("send")),
  );
  check("connectors pinned by serverCommand", settings.allowedMcpServers.some((item: { serverCommand?: string[] }) => JSON.stringify(item.serverCommand) === JSON.stringify([entry.command, ...entry.args])));
  check("remote servers pinned by URL: T3's own /mcp", settings.allowedMcpServers.some((item: { serverUrl?: string }) => item.serverUrl === `${t3.url}/mcp`), JSON.stringify(settings.allowedMcpServers.filter((item: { serverUrl?: string }) => item.serverUrl)));
  check("the bundle's own denies are covered by the bots settings", Array.isArray(grant.json.uncoveredDenies) && grant.json.uncoveredDenies.length === 0, (grant.json.uncoveredDenies ?? []).join(", "));

  // Another Claude config in the Bot folder (T3's own Claude, a terminal `claude`) gets nothing.
  const foreign = adapter(entry, folder, path.join(layout.root, "not-the-bots-config"));
  const foreignCode = await foreign.exited;
  const foreignErr = await foreign.close();
  check("under another CLAUDE_CONFIG_DIR the adapter refuses to start", foreignCode === 2 && /not the config dir this adapter was installed for/.test(foreignErr), foreignErr.trim().split("\n").at(-1));

  // connectors-mcp starts from the installed entry (checkMcpJson: exact argv, env, cwd, config dir) and serves the grant.
  const live = adapter(entry, folder);
  const init = await live.request("initialize", { protocolVersion: "2025-11-25", clientInfo: { name: "claude-code", version: "e2e" } });
  check("checkMcpJson passes: the adapter starts from the installed .mcp.json", init.result?.serverInfo?.name === "open-bots-connectors");
  const tools = ((await live.request("tools/list")).result?.tools ?? []).map((tool: { name: string }) => tool.name);
  check("it lists Gmail's read and send tools, not drafts or trash (above the ceiling)", tools.includes("gmail_users_messages_list") && tools.includes("gmail_users_messages_send") && !tools.some((name: string) => /drafts|trash|delete/.test(name)), tools.join(" "));
  const read = (await live.request("tools/call", { name: "gmail_users_messages_list", arguments: {} })).result;
  check("a read runs", read?.isError === false);
  const before = mock.requests.length;
  const sent = (await live.request("tools/call", { name: "gmail_users_messages_send", arguments: { to: "pat@example.com", body: "from the e2e" } })).result;
  check("an outbound send (CLI-approved) reaches the mock API", sent?.isError === false && mock.requests.slice(before).some((request) => request.path === "/messages/send"));
  const audit = await api("GET", `/v1/connectors/${slug}/audit?limit=10`);
  check("both calls are in the audit, with class and outcome", audit.json.entries.length === 2 && audit.json.entries[0].tool === "gmail_users_messages_send" && audit.json.entries[0].class === "outbound" && audit.json.entries[0].decision === "approved" && audit.json.entries[1].decision === "auto");
  check("the audit holds no inputs", !fs.readFileSync(path.join(dir, "audit.jsonl"), "utf8").includes("pat@example.com"));
  const lines = fs.readFileSync(path.join(dir, "audit.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
  check("the send wrote its intent before its outcome (same callId)", lines.findIndex((line) => line.phase === "intent") >= 0 && lines.findIndex((line) => line.phase === "intent") < lines.findIndex((line) => line.phase === "outcome") && lines.find((line) => line.phase === "intent")?.callId === lines.find((line) => line.phase === "outcome")?.callId);
  check("the audit is hash-chained and verifies", audit.json.chain?.status === "verified", JSON.stringify(audit.json.chain));

  // Revoke: one call.
  const revoked = await api("DELETE", `/v1/connectors/${slug}`);
  check("revoke answers", revoked.status === 200 && revoked.json.deleted === true && revoked.json.uninstalled === true);
  check("the Bot folder's .mcp.json is gone (it had only our entry)", !fs.existsSync(path.join(folder, ".mcp.json")));
  check("the connector state is gone", !fs.existsSync(dir));
  const kept = await api("GET", `/v1/connectors/${slug}/audit?limit=10`);
  check("the audit is archived, not deleted, and still served", typeof revoked.json.archivedAudit === "string" && fs.existsSync(revoked.json.archivedAudit) && kept.json?.archived === true && kept.json.entries.length === 2, revoked.json.archivedAudit);
  const after = readJson(path.join(paths.claudeBotsDir, "settings.json"));
  check(
    "ask/allow rules and the pin are gone",
    !after.permissions.ask.some((rule: string) => rule.startsWith("mcp__connectors__gmail")) &&
      !(after.permissions.allow ?? []).some((rule: string) => rule.startsWith("mcp__connectors")) &&
      !after.allowedMcpServers.some((item: { serverCommand?: unknown }) => item.serverCommand !== undefined),
  );
  const refused = (await live.request("tools/call", { name: "gmail_users_messages_list", arguments: {} })).result;
  check("the adapter that was running refuses from its next call (rules_changed)", refused?.structuredContent?.error?.code === "rules_changed");
  await live.close();
} catch (error) {
  check("no unexpected error", false, error instanceof Error ? error.message : String(error));
} finally {
  if (!values.keep) {
    await api("DELETE", `/v1/connectors/${slug}`).catch(() => undefined);
    if (projectId) await withT3Script(t3, (client) => client.deleteProject(projectId!)).catch(() => undefined);
    if (folder) await api("DELETE", `/v1/bots/${slug}/folder`).catch(() => undefined);
    await api("DELETE", `/v1/bots/${slug}/state`).catch(() => undefined);
    // Restore the Executor config this run replaced, and drop the fake fixture it installed.
    if (previous === null) removeExecutorConfig(paths);
    else fs.writeFileSync(path.join(paths.controlDir, "executor.json"), previous, { mode: 0o600 });
    if (!fakeDirExisted) fs.rmSync(executorDirs(paths).fakeDir, { recursive: true, force: true });
    if (previousOptIn === false) await api("PUT", "/v1/bots-provider/options", { unsandboxedConnectors: false }).catch(() => undefined);
    // The QA Bot's archived audit is this run's too.
    fs.rmSync(path.join(paths.connectorsArchiveDir, slug), { recursive: true, force: true });
    forgetHeads(paths, slug);
    if (!archiveExisted) fs.rmSync(paths.connectorsArchiveDir, { recursive: true, force: true });
    const restored = await api("GET", "/v1/bots-provider").catch(() => null);
    const leftovers = [
      fs.existsSync(path.join(paths.connectorsDir, slug)),
      fs.existsSync(path.join(paths.connectorsArchiveDir, slug)),
      folder !== null && fs.existsSync(folder),
      fs.existsSync(path.join(paths.botsStateDir, slug)),
      previousOptIn === false && restored?.json?.options?.unsandboxedConnectors === true,
    ];
    const names = ["connector state", "archived audit", "Bot folder", "Bot state", "opt-in"];
    check("cleaned up (Bot, folder, state, connector state, archived audit, fixture, opt-in)", leftovers.every((left) => !left), names.filter((_name, index) => leftovers[index]).join(", "));
  }
  server.close();
  await mock.close();
  releaseFakeExecutor();
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  if (!values.keep) fs.rmSync(stackRoot, { recursive: true, force: true });
}
const failed = results.filter((result) => !result.ok);
if (values.json) process.stdout.write(`${JSON.stringify({ slug, results }, null, 2)}\n`);
else process.stdout.write(`\n${results.length - failed.length}/${results.length} checks passed\n`);
process.exit(failed.length === 0 ? 0 : 1);

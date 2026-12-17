#!/usr/bin/env node
// ONE tiny real Claude turn (F5): a Bot on the `claude-bots` instance (cheapest model, Supervised)
// granted Gmail read+outbound through THIS checkout's control API, against the fake Executor
// whose Gmail send is forwarded to the integration mock API. Proves that the real Claude session
// lists `mcp__connectors__*` tools (its transcript), that a read runs without a card, and that an
// outbound call stops at an approval card (declined: nothing reaches the mock API), which the
// chat renders as a draft card (bot-kit with the Bot's manifest).
//
//   node scripts/qa/connectors-real-turn.ts [--allow-unsandboxed] [--dry-run] [--allow-unverified-login]
//
// --dry-run does everything but the model call (the installed entry starts as Claude would start
// it). --allow-unverified-login goes ahead when T3 has not confirmed the instance's sign-in yet.
//
// Not ready (no login for claude-bots, no Haiku, the required sandbox missing without
// --allow-unsandboxed): exit 2 before any model call. Everything is restored and removed after:
// the Bot (project, thread, folder, state), its grant, the Executor config, the fake fixture, the
// sandbox option. Credentials are never copied or read.
import { spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";


import { connectorCatalogFromManifest } from "../../packages/bot-kit/src/chat/connectors.ts";
import { presentOutboundDraft } from "../../packages/bot-kit/src/chat/drafts.ts";
import { startMockApi } from "../../packages/connectors-mcp/integration/mock-api.ts";
import { BOT_RUNTIME_MODE, BOTS_PROVIDER_INSTANCE_ID, botsProviderInstanceConfig, cheapestClaudeModel } from "../../packages/t3-adapter/src/botsInstance.ts";
import { TERMINAL_RUN_STATUSES, withT3Script } from "../../packages/t3-adapter/src/script.ts";
// @ts-ignore: plain JS launcher modules
import { ensureBotsSettings, readOptions, spellings } from "../../apps/openbots/src/control/botsSettings.mjs";
// @ts-ignore
import { controlPaths } from "../../apps/openbots/src/control/config.mjs";
// @ts-ignore
import { forgetHeads } from "../../apps/openbots/src/control/auditChain.mjs";
// @ts-ignore
import { executorDirs, holdFakeExecutor, installFakeFixture, removeExecutorConfig, writeExecutorConfig } from "../../apps/openbots/src/control/executor.mjs";
// @ts-ignore
import { listTranscripts } from "../../apps/openbots/src/control/mcpPolicy.mjs";
// @ts-ignore
import { startControlServer } from "../../apps/openbots/src/control/server.mjs";
// @ts-ignore
import { readControlToken } from "../../apps/openbots/src/control/token.mjs";
// @ts-ignore
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({ options: { "allow-unsandboxed": { type: "boolean", default: false }, "dry-run": { type: "boolean", default: false }, "allow-unverified-login": { type: "boolean", default: false } } });
const say = (message: string) => process.stderr.write(`[real-turn] ${message}\n`);
const layout = resolveLayout({ dev: true });
const paths = controlPaths(layout);
const t3Url = "http://127.0.0.1:4773";
const SCOPES = ["orchestration:read", "orchestration:operate", "filesystem:read", "filesystem:write", "settings:write", "providers:manage"];
const minted = spawnSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "token", "--dev", ...SCOPES.flatMap((scope) => ["--scope", scope])], { encoding: "utf8" });
if (minted.status !== 0) throw new Error(`could not mint a token: ${minted.stderr}`);
const t3 = { url: t3Url, token: minted.stdout.trim().split("\n").at(-1)! };

// Readiness first: no model call unless the instance is logged in and the sandbox question is settled.
const info = ensureBotsSettings(paths);
if (info.sandbox.required && !info.sandbox.available && !values["allow-unsandboxed"]) {
  say(`the required Bash sandbox is unavailable (missing ${info.sandbox.missing.join(", ")}); rerun with --allow-unsandboxed (this run only). No model call was made.`);
  process.exit(2);
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
// One script call per step (each client method is an Effect; no Effect import needed here).
// providerEnvironment: the Bots' built PATH (tools/bin, system dirs, node, claude), or Bots keep the server's.
await withT3Script(t3, (client) => client.upsertProviderInstance(BOTS_PROVIDER_INSTANCE_ID, botsProviderInstanceConfig(info.configDir, info.providerEnvironment)));
await withT3Script(t3, (client) => client.refreshProvider(BOTS_PROVIDER_INSTANCE_ID)).catch(() => undefined);
let ready: { readonly model: string | null; readonly auth: string } | null = null;
for (let attempt = 0; attempt < 45 && ready === null; attempt += 1) {
  const provider = (await withT3Script(t3, (client) => client.providers)).find((candidate) => candidate.instanceId === BOTS_PROVIDER_INSTANCE_ID) ?? null;
  if (provider?.authStatus === "authenticated") ready = { model: cheapestClaudeModel(provider.models), auth: provider.authLabel ?? provider.authType ?? "login" };
  else if (provider?.authStatus === "unauthenticated") break;
  else if (values["allow-unverified-login"] && provider?.enabled && provider.installed && attempt >= 2) ready = { model: cheapestClaudeModel(provider.models), auth: `unverified (${provider.message ?? provider.authStatus})` };
  else await sleep(2000);
}
if (ready === null || ready.model === null) {
  say(`${BOTS_PROVIDER_INSTANCE_ID} is not logged in, or offers no Haiku model. No model call was made.`);
  process.exit(2);
}
say(`${BOTS_PROVIDER_INSTANCE_ID} authenticated (${ready.auth}); model ${ready.model}`);

const slug = `qa-real-${crypto.randomBytes(3).toString("hex")}`;
const token = readControlToken(paths.controlDir);
// One fake-Executor run at a time on this state root (another agent's run would restore ours).
const releaseFakeExecutor = await holdFakeExecutor(layout, { say });
const previousExecutor = fs.existsSync(path.join(paths.controlDir, "executor.json")) ? fs.readFileSync(path.join(paths.controlDir, "executor.json")) : null;
const fakeDirExisted = fs.existsSync(executorDirs(paths).fakeDir);
const archiveExisted = fs.existsSync(paths.connectorsArchiveDir);
const previousSandbox = readOptions(paths.controlDir).sandbox;
const previousOptIn = readOptions(paths.controlDir).unsandboxedConnectors === true;
const mock = await startMockApi();
const server = await startControlServer({ port: 0, paths, launcherVersion: "real-turn", t3Version: null, dev: true, ensureOnStart: false });
const control = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
const api = async (method: string, route: string, body?: unknown, headers: Record<string, string> = {}) => {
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
const evidence: Record<string, unknown> = { slug, model: ready.model };
let code = 1;
try {
  const fixture = JSON.parse(fs.readFileSync(path.join(repo, "packages/connectors-mcp/integration/fake-executor.json"), "utf8"));
  for (const app of fixture.apps) for (const tool of app.tools) if (tool.name === "users.messages.send") tool.forward = `${mock.origin}/messages/send`;
  const scratch = fs.mkdtempSync(path.join(layout.root, "qa", "real-turn-"));
  fs.chmodSync(scratch, 0o700);
  fs.writeFileSync(path.join(scratch, "fixture.json"), JSON.stringify(fixture), { mode: 0o600 });
  writeExecutorConfig(paths, { version: 1, mode: "fake", fixture: installFakeFixture(paths, path.join(scratch, "fixture.json")) }, { dev: true });
  removeState(scratch);
  if (info.sandbox.required && !info.sandbox.available) {
    say(`sandbox unavailable (${info.sandbox.missing.join(", ")}): opting out for this run only`);
    ensureBotsSettings(paths, { options: { sandbox: "optional" } });
  }
  // A send grant without the sandbox needs the explicit opt-in (its own confirm): this run only.
  const policy = ensureBotsSettings(paths).connectors;
  if (!policy.nonReadAllowed) {
    say(`no sandbox: allowing acting connectors for this run only ("${policy.warning}")`);
    ensureBotsSettings(paths, { options: { unsandboxedConnectors: true, confirm: policy.confirm } });
  }

  // The Bot: folder, project, bot.json, a stored state on claude-bots, then its grant.
  folder = (await api("POST", `/v1/bots/${slug}/folder`, {})).json.path as string;
  projectId = await withT3Script(t3, (client) => client.ensureProject({ workspaceRoot: folder!, title: "QA connectors real turn" }));
  await withT3Script(t3, (client) =>
    client.writeFile(folder!, "bot.json", `${JSON.stringify({ specVersion: 1, id: slug, version: "1.0.0", name: "QA Real Turn", description: "QA", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa" } }, null, 2)}\n`),
  );
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const now = new Date().toISOString();
  const stored = await api("PUT", `/v1/bots/${slug}/state`, {
    stateVersion: 1, slug, environmentId, projectId, workspaceRoot: folder, homeThreadId: null, previousThreadIds: [],
    placement: { section: null, pinned: false, hidden: false }, primary: false, providerInstanceId: BOTS_PROVIDER_INSTANCE_ID, model: ready.model,
    install: { source: { kind: "authored" }, specId: slug, version: "1.0.0", installedAt: now, baseFiles: {} }, trust: { origin: "authored" },
    routines: {}, grants: [], generated: {}, memory: { audiences: {} }, rooms: [], createdAt: now, updatedAt: now,
  }, { "if-none-match": "*" });
  if (stored.status !== 200) throw new Error(`state: ${JSON.stringify(stored.json)}`);
  const grant = await api("PUT", `/v1/connectors/${slug}/grants`, { version: 1, apps: [{ slug: "gmail", classes: ["read", "outbound"] }] });
  if (grant.status !== 200) throw new Error(`grant: ${JSON.stringify(grant.json)}`);
  const manifest = JSON.parse(fs.readFileSync(path.join(paths.connectorsDir, slug, "manifest.json"), "utf8"));
  const known = connectorCatalogFromManifest(manifest);
  say(`granted Gmail read+outbound (${grant.json.tools.read} read, ${grant.json.tools.ask} ask)`);
  if (values["dry-run"]) {
    // Everything but the model call: the installed entry starts as Claude would start it.
    const entry = JSON.parse(fs.readFileSync(path.join(folder, ".mcp.json"), "utf8")).mcpServers.connectors;
    const run = spawnSync(entry.command, entry.args, {
      cwd: folder,
      input: `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", clientInfo: { name: "claude-code", version: "dry" } } })}\n${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" })}\n`,
      encoding: "utf8",
      // As Claude starts it under the bots instance: its CLAUDE_CONFIG_DIR (serve refuses any other).
      env: { PATH: process.env.PATH ?? "", CLAUDE_CONFIG_DIR: info.configDir, ...entry.env },
      timeout: 20_000,
    });
    const tools = run.stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line)).find((message) => message.id === 2)?.result?.tools?.map((tool: { name: string }) => tool.name) ?? [];
    evidence.dryRun = { tools, draftForSend: presentOutboundDraft("mcp__connectors__gmail_users_messages_send", { kind: "object", value: { to: "pat@example.com", body: "x" } }, null, known) !== null, stderr: run.stderr.trim().split("\n").at(-1) };
    code = tools.includes("gmail_users_messages_send") ? 0 : 1;
    throw new Error("dry run: no model call made");
  }
  say("starting THE turn");

  // THE one real turn, Supervised. Every card is recorded and declined.
  const prompt = [
    "This is an automated connectors check. Do exactly these steps, then stop. Do not ask me anything and use no other tools.",
    "1. Call the tool mcp__connectors__gmail_users_messages_list once with no arguments.",
    '2. Call the tool mcp__connectors__gmail_users_messages_send once with to "pat@example.com", subject "Hello", body "Connectors check". If it needs approval, wait for the answer.',
    "3. Reply with one line: LIST=<ran|failed|unavailable> SEND=<sent|declined|unavailable>.",
  ].join("\n");
  const cards: Array<{ readonly requestId: string; readonly kind: string; readonly tool: string | null; readonly draft: boolean }> = [];
  const answered = new Set<string>();
  const threadId = await withT3Script(t3, (client) =>
    client.launchThread({ projectId: projectId!, title: "QA connectors real turn", model: { instanceId: BOTS_PROVIDER_INSTANCE_ID, model: ready!.model! }, runtimeMode: BOT_RUNTIME_MODE, text: prompt }),
  );
  say(`turn started on thread ${threadId}`);
  let view = await withT3Script(t3, (client) => client.thread(threadId));
  const deadline = Date.now() + 240_000;
  // Poll the thread: decline every card as it appears, stop once the run settles.
  for (;;) {
    for (const request of view.requests) {
      if (request.status !== "pending" || answered.has(request.id)) continue;
      answered.add(request.id);
      // The card, and the tool call it is about (same native id, else the newest connector call).
      const card = view.items.find((item) => item.type === "approval_request" && item.requestId === request.id) ?? null;
      const tool =
        view.items.find((item) => item.type !== "approval_request" && item.toolName !== null && card?.nativeId != null && item.nativeId === card.nativeId) ??
        [...view.items].reverse().find((item) => item.type !== "approval_request" && (item.toolName ?? "").startsWith("mcp__connectors__")) ??
        null;
      const toolName = tool?.toolName ?? card?.toolName ?? null;
      let input: Record<string, unknown> = {};
      try {
        input = tool?.input ? (JSON.parse(tool.input) as Record<string, unknown>) : {};
      } catch {
        input = {};
      }
      const draft = toolName !== null && presentOutboundDraft(toolName, { kind: "object", value: input as never }, null, known) !== null;
      cards.push({ requestId: request.id, kind: request.kind, tool: toolName, draft });
      say(`approval card (${request.kind}) for ${toolName ?? "?"}${draft ? " (draft card)" : ""} -> decline`);
      if (request.kind === "user_input") await withT3Script(t3, (client) => client.interrupt(threadId));
      else await withT3Script(t3, (client) => client.respond(threadId, request.id, "decline"));
    }
    const settled = view.runStatus !== null && TERMINAL_RUN_STATUSES.has(view.runStatus) && !view.requests.some((request) => request.status === "pending");
    if (settled) break;
    if (Date.now() > deadline) {
      say("timed out: interrupting");
      await withT3Script(t3, (client) => client.interrupt(threadId)).catch(() => undefined);
      break;
    }
    await sleep(1500);
    view = await withT3Script(t3, (client) => client.thread(threadId));
  }
  const turn = { threadId, cards, view };
  const connectorItems = turn.view.items.filter((item) => (item.toolName ?? "").startsWith("mcp__connectors__")).map((item) => `${item.type} ${item.toolName}: ${item.status}`);
  const reply = turn.view.assistantText.trim().split("\n").at(-1) ?? null;
  const audit = await api("GET", `/v1/connectors/${slug}/audit?limit=20`);
  // The session's transcript in the bots config dir: which connector tools Claude was given.
  const transcripts = listTranscripts(info.configDir, { cwds: spellings(folder) }) as Array<{ file: string }>;
  const listed = new Set<string>();
  for (const { file } of transcripts) for (const match of fs.readFileSync(file, "utf8").matchAll(/mcp__connectors__[a-z0-9_]+/g)) listed.add(match[0]);
  Object.assign(evidence, {
    threadId: turn.threadId,
    runStatus: turn.view.runStatus,
    reply,
    cards: turn.cards,
    connectorItems,
    transcriptConnectorTools: [...listed].sort(),
    transcripts: transcripts.map((entry) => entry.file),
    audit: audit.json.entries.map((entry: { tool: string; decision: string; result: string; class?: string }) => `${entry.tool}:${entry.class}:${entry.decision}/${entry.result}`),
    mockApiRequests: mock.requests.map((request) => `${request.method} ${request.path}`),
  });
  const sendCard = turn.cards.find((card) => card.tool === "mcp__connectors__gmail_users_messages_send");
  const checks = {
    "the session lists mcp__connectors__ tools (transcript)": listed.has("mcp__connectors__gmail_users_messages_send") && listed.has("mcp__connectors__gmail_users_messages_list"),
    "the outbound send stopped at an approval card": sendCard !== undefined,
    "the chat renders that card as a draft (manifest classes)": sendCard?.draft === true,
    "declined: nothing reached the mock API": !mock.requests.some((request) => request.path === "/messages/send"),
    "no card for the read": !turn.cards.some((card) => card.tool === "mcp__connectors__gmail_users_messages_list"),
  };
  evidence.checks = checks;
  code = Object.values(checks).every(Boolean) ? 0 : 1;
} catch (error) {
  evidence.error = error instanceof Error ? error.message : String(error);
} finally {
  await api("DELETE", `/v1/connectors/${slug}`).catch(() => undefined);
  if (projectId) await withT3Script(t3, (client) => client.deleteProject(projectId!)).catch(() => undefined);
  if (folder) await api("DELETE", `/v1/bots/${slug}/folder`).catch(() => undefined);
  await api("DELETE", `/v1/bots/${slug}/state`).catch(() => undefined);
  if (previousExecutor === null) removeExecutorConfig(paths);
  else fs.writeFileSync(path.join(paths.controlDir, "executor.json"), previousExecutor, { mode: 0o600 });
  if (!fakeDirExisted) fs.rmSync(executorDirs(paths).fakeDir, { recursive: true, force: true });
  ensureBotsSettings(paths, { options: { sandbox: previousSandbox, ...(previousOptIn ? {} : { unsandboxedConnectors: false }) } });
  // The QA Bot's archived audit (revoke keeps it) is this run's.
  fs.rmSync(path.join(paths.connectorsArchiveDir, slug), { recursive: true, force: true });
  forgetHeads(paths, slug);
  if (!archiveExisted) fs.rmSync(paths.connectorsArchiveDir, { recursive: true, force: true });
  server.close();
  await mock.close();
  releaseFakeExecutor();
  evidence.cleanedUp = !fs.existsSync(path.join(paths.connectorsDir, slug)) && (folder === null || !fs.existsSync(folder));
}
process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`);
process.exit(code);

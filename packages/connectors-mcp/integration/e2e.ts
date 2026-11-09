/**
 * End-to-end check against a real Executor v2 (`integration/executor-dev.sh`) and a local mock
 * OpenAPI service. Proves, through the real adapter process over stdio:
 *  - tools are listed per app with <app>_<tool> names and classes;
 *  - a read call runs without any approval;
 *  - mutation calls hit Executor's approval policy and are approved by the adapter (standing in for
 *    the CLI gate), then reach the mock service;
 *  - a read tool whose app policy asks is declined, and never reaches the service;
 *  - unattended mode returns a proposal and nothing reaches the service;
 *  - the management app is blocked; status reports states; audit lines are written;
 *  - the generated bundle drives both .mcp.json entries; Codex clients and `rules --codex` are refused.
 *
 * Env: EXECUTOR_URL (default http://127.0.0.1:4399), EXECUTOR_KEY_FILE, DEV_ROOT.
 * The e2e script itself deploys the mock apps with the key (the app's role); the adapter only
 * ever uses its four read/call endpoints.
 */
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { startMockApi } from "./mock-api.ts";

const DEV_ROOT = process.env.DEV_ROOT ?? join(homedir(), "opne-bots-dev", "executor");
const EXECUTOR_URL = process.env.EXECUTOR_URL ?? "http://127.0.0.1:4399";
const KEY_FILE = process.env.EXECUTOR_KEY_FILE ?? join(DEV_ROOT, "secrets", "api.key");
const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const APPS_VERSION = process.env.APPS_VERSION ?? "0.0.1-beta.120";

const results: { check: string; ok: boolean; detail?: string }[] = [];
const check = (name: string, ok: boolean, detail?: string) => {
  results.push({ check: name, ok, ...(detail === undefined ? {} : { detail }) });
  process.stdout.write(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}\n`);
};

const key = readFileSync(KEY_FILE, "utf8").trim();
const api = async (method: string, path: string, body?: unknown): Promise<any> => {
  const response = await fetch(new URL(path, EXECUTOR_URL), {
    method,
    headers: { authorization: `Bearer ${key}`, accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  const parsed = text.length > 0 ? JSON.parse(text) : undefined;
  if (!response.ok) throw new Error(`${method} ${path} -> ${response.status} ${parsed?._tag ?? ""} ${parsed?.message ?? ""}`);
  return parsed;
};

const appSource = (document: Record<string, unknown>, origin: string, policy: string, name: string) => [
  {
    path: "index.ts",
    content: `import { defineApp, withApprovals } from "apps"
import { liveOpenapiRouter } from "apps/openapi"
import { always } from "apps/operations/approval"
import configuration from "./openapi.json"

export default defineApp({}, async ({ cache, fetch, signal }) => ({
  tools: withApprovals(
    liveOpenapiRouter({ ...configuration, cache, fetch, ...(signal === undefined ? {} : { signal }) }),
    (tool) => (${policy}),
  ),
}))
`,
  },
  {
    path: "openapi.json",
    content: JSON.stringify({ source: { document }, allowedOrigin: origin, securitySchemes: {}, methods: {}, oauth: [] }),
  },
  { path: "package.json", content: JSON.stringify({ name, private: true, type: "module", dependencies: { apps: APPS_VERSION } }, null, 2) },
];

const deploy = async (name: string, slug: string, files: unknown) => {
  const apps = (await api("GET", "/v1/apps?owner=local")) as { id: string; slug: string }[];
  const existing = apps.find((app) => app.slug === slug);
  const result = existing
    ? await api("POST", "/v1/apps/deploy", { owner: "local", app: existing.id, files })
    : await api("POST", "/v1/apps/deploy", { owner: "local", name, files });
  return result.app as { id: string; slug: string; activeDeployment: string };
};

/** Minimal MCP client over an adapter spawned exactly as `.mcp.json` describes it. */
type Entry = { command: string; args: string[]; env: Record<string, string> };
/** Claude passes its own config dir to stdio servers; serve runs only under the one it was installed for. */
const claudeEnv = (env: Record<string, string>) => (env.CONNECTORS_CLAUDE_SETTINGS ? { CLAUDE_CONFIG_DIR: dirname(env.CONNECTORS_CLAUDE_SETTINGS) } : {});
const adapter = (entry: Entry, cwd: string) => {
  const child = spawn(entry.command, entry.args, { cwd, stdio: ["pipe", "pipe", "pipe"], env: { PATH: process.env.PATH ?? "", ...claudeEnv(entry.env), ...entry.env } });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
  let buffer = "";
  let id = 0;
  const waiting = new Map<number, (message: any) => void>();
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    buffer += chunk;
    let index = buffer.indexOf("\n");
    while (index !== -1) {
      const message = JSON.parse(buffer.slice(0, index));
      buffer = buffer.slice(index + 1);
      waiting.get(message.id)?.(message);
      index = buffer.indexOf("\n");
    }
  });
  return {
    request(method: string, params?: unknown): Promise<any> {
      id += 1;
      const current = id;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`timeout: ${method}\n${stderr}`)), 300_000);
        waiting.set(current, (message) => {
          clearTimeout(timer);
          resolve(message);
        });
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: current, method, ...(params === undefined ? {} : { params }) })}\n`);
      });
    },
    async close() {
      child.stdin.end();
      await new Promise((resolve) => child.once("exit", resolve));
      return stderr;
    },
  };
};

const CLIENT = { name: "claude-code", version: "e2e" };

const main = async () => {
  const mock = await startMockApi();
  const work = mkdtempSync(join(DEV_ROOT, "e2e-"));
  const botDir = join(work, "bots", "e2e");
  const state = join(work, "state");
  mkdirSync(join(botDir, ".claude"), { recursive: true });
  mkdirSync(state, { recursive: true });
  const audit = join(state, "audit.jsonl");
  const proposals = join(state, "proposals.jsonl");
  const out = join(state, "bundle");
  try {
    process.stdout.write(`mock API ${mock.origin}; Executor ${EXECUTOR_URL}; work dir ${work}\n`);
    const notes = await deploy("Mock Notes", "mock-notes", appSource(mock.document, mock.origin, 'tool.kind === "mutation" ? always() : undefined', "mock-notes"));
    const strict = await deploy("Mock Strict", "mock-strict", appSource(mock.document, mock.origin, "always()", "mock-strict"));
    check("deployed mock OpenAPI apps through Executor", Boolean(notes.activeDeployment && strict.activeDeployment), `${notes.slug}, ${strict.slug}`);

    // The app's step: one bundle from one snapshot (rules, .mcp.json entries, manifest).
    const common = ["--bot", "e2e", "--bot-dir", botDir, "--executor-url", EXECUTOR_URL, "--executor-key-file", KEY_FILE, "--audit-file", audit, "--proposals-file", proposals, "--claude-settings", join(state, "claude-config", "settings.json")];
    const apps = "mock-notes:read+write+outbound+destructive,mock-strict:read,executor,not-installed";
    const rulesRun = (extra: string[], dir: string) =>
      spawnSync(process.execPath, [CLI, "rules", ...common, "--apps", apps, "--out", dir, ...extra], { cwd: botDir, encoding: "utf8", env: { PATH: process.env.PATH ?? "" } });
    const rules = rulesRun([], out);
    check("rules --out wrote the bundle", rules.status === 0, rules.status === 0 ? JSON.parse(rules.stdout).snapshot : rules.stderr.trim());
    const mcp = JSON.parse(readFileSync(join(out, "mcp.json"), "utf8")) as { mcpServers: Record<string, Entry> };
    const claude = JSON.parse(readFileSync(join(out, "claude-settings.json"), "utf8")) as { permissions: { allow: string[]; ask: string[]; deny: string[] } };
    check("v1 bundle: mcp.json has the interactive entry only", Object.keys(mcp.mcpServers).join(",") === "connectors");
    // Install it the way the app does; serve checks .mcp.json keys and the installed ask rules.
    const install = (dir: string) => {
      copyFileSync(join(dir, "mcp.json"), join(botDir, ".mcp.json"));
      copyFileSync(join(dir, "claude-settings.json"), join(botDir, ".claude", "settings.json"));
    };
    install(out);

    const a = adapter(mcp.mcpServers.connectors as Entry, botDir);
    const init = await a.request("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: CLIENT });
    check("initialize", init.result?.serverInfo?.name === "open-bots-connectors");
    const list = (await a.request("tools/list")).result.tools as { name: string; description: string; _meta: Record<string, string> }[];
    const byTool = (app: string, tool: string) => list.find((t) => t._meta["open-bots/app"] === app && (t._meta["open-bots/tool"] ?? "").endsWith(tool));
    const listNotes = byTool("mock-notes", "listNotes");
    const createNote = byTool("mock-notes", "createNote");
    const deleteNote = byTool("mock-notes", "deleteNote");
    const sendMessage = byTool("mock-notes", "sendMessage");
    const strictList = byTool("mock-strict", "listNotes");
    check(
      "tools/list exposes <app>_<tool> names with classes",
      Boolean(listNotes && createNote && deleteNote && sendMessage && strictList),
      list.map((t) => `${t.name}:${t._meta["open-bots/class"]}`).join(", "),
    );
    check(
      "classes: list=read, create=write, delete=destructive, send=outbound",
      listNotes?._meta["open-bots/class"] === "read" &&
        createNote?._meta["open-bots/class"] === "write" &&
        deleteNote?._meta["open-bots/class"] === "destructive" &&
        sendMessage?._meta["open-bots/class"] === "outbound",
    );
    check("read-only ceiling: mock-strict exposes only its read tool", list.filter((t) => t._meta["open-bots/app"] === "mock-strict").length === 1);
    check("management app tools are never listed", !list.some((t) => t._meta["open-bots/app"] === "executor"));

    const status = (await a.request("tools/call", { name: "connectors_status", arguments: {} })).result.structuredContent as { apps: { app: string; state: string; reason?: string }[] };
    const states = Object.fromEntries(status.apps.map((s) => [s.app, s.state]));
    check(
      "status: mock apps connected, executor blocked, unknown not installed",
      states["mock-notes"] === "connected" && states["mock-strict"] === "connected" && states.executor === "blocked" && states["not-installed"] === "not_installed",
      JSON.stringify(states),
    );

    const before = mock.requests.length;
    const read = (await a.request("tools/call", { name: listNotes?.name, arguments: {} })).result;
    check("read call runs directly and reaches the service", read.isError === false && mock.requests.slice(before).some((r) => r.method === "GET" && r.path === "/notes"));

    const created = (await a.request("tools/call", { name: createNote?.name, arguments: { body: { text: "from the adapter" } } })).result;
    const createdReq = mock.requests.find((r) => r.method === "POST" && r.path === "/notes");
    check(
      "write call: Executor asked; manifest says the rules ask; adapter answered; service got the POST",
      created.isError === false && createdReq !== undefined,
      created.content?.[0]?.text?.replace(/\s+/g, " ").slice(0, 80),
    );

    const sent = (await a.request("tools/call", { name: sendMessage?.name, arguments: { body: { to: "pat@example.com", body: "hello" } } })).result;
    check("outbound call (interactive) is approved and sent", sent.isError === false && mock.requests.some((r) => r.path === "/messages/send"));

    const strictBefore = mock.requests.length;
    const ungated = (await a.request("tools/call", { name: strictList?.name, arguments: {} })).result;
    check(
      "read tool whose app policy asks: declined, never auto-approved, service not called",
      ungated.isError === true && ungated.structuredContent?.error?.code === "approval_required_ungated" && mock.requests.length === strictBefore,
      ungated.structuredContent?.error?.code,
    );

    const unknown = await a.request("tools/call", { name: "executor_apps_deploy", arguments: {} });
    check("unknown/management tool call is JSON-RPC -32602", unknown.error?.code === -32602);
    const stderr = await a.close();
    check("adapter stderr never shows the key", !stderr.includes(key));

    // Installed rules are checked: drop the ask rule for createNote and the call is refused.
    const settingsPath = join(botDir, ".claude", "settings.json");
    const installed = readFileSync(settingsPath, "utf8");
    const withoutAsk = JSON.parse(installed) as typeof claude;
    withoutAsk.permissions.ask = withoutAsk.permissions.ask.filter((rule) => rule !== `mcp__connectors__${createNote?.name}`);
    writeFileSync(settingsPath, JSON.stringify(withoutAsk));
    const postsBefore = mock.requests.filter((r) => r.method === "POST" && r.path === "/notes").length;
    const a2 = adapter(mcp.mcpServers.connectors as Entry, botDir);
    await a2.request("initialize", { protocolVersion: "2025-11-25", clientInfo: CLIENT });
    const noAsk = (await a2.request("tools/call", { name: createNote?.name, arguments: { body: { text: "should not land" } } })).result;
    await a2.close();
    writeFileSync(settingsPath, installed);
    check(
      "installed rules checked: without the ask rule a write call is refused and never sent",
      noAsk.structuredContent?.error?.code === "rules_stale" && mock.requests.filter((r) => r.method === "POST" && r.path === "/notes").length === postsBefore,
    );

    // v1.1 opt-in: a bundle with the unattended entry.
    const out2 = join(state, "bundle-unattended");
    const rules2 = rulesRun(["--with-unattended"], out2);
    const mcp2 = JSON.parse(readFileSync(join(out2, "mcp.json"), "utf8")) as { mcpServers: Record<string, Entry> };
    check("--with-unattended adds the unattended entry", rules2.status === 0 && Object.keys(mcp2.mcpServers).join(",") === "connectors,connectors-unattended");
    install(out2);
    const u = adapter(mcp2.mcpServers["connectors-unattended"] as Entry, botDir);
    await u.request("initialize", { protocolVersion: "2025-11-25", clientInfo: CLIENT });
    await u.request("tools/list");
    const sendsBefore = mock.requests.filter((r) => r.path === "/messages/send").length;
    const proposal = (await u.request("tools/call", { name: sendMessage?.name, arguments: { body: { to: "pat@example.com", body: "again" } } })).result;
    check(
      "unattended entry: outbound call returns a proposal; nothing sent",
      proposal.structuredContent?.status === "proposal" && mock.requests.filter((r) => r.path === "/messages/send").length === sendsBefore,
      proposal.structuredContent?.proposalId,
    );
    await u.close();

    install(out);
    const codexClient = adapter(mcp.mcpServers.connectors as Entry, botDir);
    await codexClient.request("initialize", { protocolVersion: "2025-11-25", clientInfo: { name: "codex-mcp-client", version: "0.162" } });
    const codexTools = (await codexClient.request("tools/list")).result.tools as { name: string }[];
    check("a Codex client gets no connector tools (v1 is Claude-only)", codexTools.length === 1 && codexTools[0]?.name === "connectors_status");
    await codexClient.close();

    const auditLines = readFileSync(audit, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    // An acting call writes an intent line before it is sent, then its outcome (audit.ts).
    const outcomes = auditLines.filter((l) => l.phase !== "intent");
    const intents = auditLines.filter((l) => l.phase === "intent");
    check(
      "audit: one outcome line per call with bot/tool/class/hash/decision/result, an intent before each acting call",
      outcomes.length === 8 &&
        auditLines.every((l) => l.bot === "e2e" && l.inputHash?.startsWith("sha256:") && l.decision && l.result) &&
        intents.length > 0 &&
        intents.every((i) => outcomes.some((o) => o.callId === i.callId)),
      auditLines.map((l) => `${l.tool}:${l.decision}/${l.result}${l.backendApproval ? `/${l.backendApproval}` : ""}`).join(", "),
    );
    check("audit never contains inputs", !readFileSync(audit, "utf8").includes("pat@example.com"));

    check(
      "claude rules: read in allow, others ask, unattended key denied, key and data dir denied",
      claude.permissions.allow.includes(`mcp__connectors__${listNotes?.name}`) &&
        [createNote, deleteNote, sendMessage].every((t) => claude.permissions.ask.includes(`mcp__connectors__${t?.name}`)) &&
        claude.permissions.deny.includes("mcp__connectors-unattended") &&
        !claude.permissions.allow.some((rule) => rule.startsWith("mcp__connectors-unattended")) &&
        claude.permissions.deny.some((r) => r.startsWith("Read(//") && r.includes("api.key")) &&
        claude.permissions.deny.some((r) => r.startsWith("Read(//") && r.endsWith("/.executor/**)")),
    );
    const codex = spawnSync(process.execPath, [CLI, "rules", "--codex", ...common, "--apps", apps, "--out", join(state, "codex")], { cwd: botDir, encoding: "utf8", env: { PATH: process.env.PATH ?? "" } });
    check("rules --codex is refused in v1", codex.status === 2 && /Codex connectors are disabled in v1/.test(codex.stderr));
  } finally {
    await mock.close();
  }
  const failed = results.filter((r) => !r.ok);
  process.stdout.write(`\n${results.length - failed.length}/${results.length} checks passed\n`);
  process.exitCode = failed.length === 0 ? 0 : 1;
};

main().catch((error: unknown) => {
  process.stderr.write(`e2e failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});

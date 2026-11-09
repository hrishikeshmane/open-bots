/** ExecutorBackend against a scripted fetch: no network. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { inspect } from "node:util";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExecutorBackend, readExecutorKey, validateExecutorUrl } from "../src/backend/executor.ts";
import { BackendError } from "../src/backend/backend.ts";

const KEY = "k".repeat(40);
const keyFile = (content: string = KEY): string => {
  const dir = mkdtempSync(join(tmpdir(), "connectors-key-"));
  const path = join(dir, "api.key");
  writeFileSync(path, content, { mode: 0o600 });
  return path;
};

interface Seen {
  method: string;
  url: URL;
  headers: Record<string, string>;
  body: unknown;
  redirect: string | undefined;
}

const scripted = (responses: Record<string, { status?: number; body: unknown }>) => {
  const seen: Seen[] = [];
  const fetch = (async (input: URL | string, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    seen.push({
      method,
      url,
      headers: Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>)),
      body: init.body === undefined ? undefined : JSON.parse(String(init.body)),
      redirect: init.redirect,
    });
    const reply = responses[`${method} ${url.pathname}`];
    if (reply === undefined) return new Response("{}", { status: 404 });
    return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200, headers: { "content-type": "application/json" } });
  }) as typeof globalThis.fetch;
  return { seen, fetch };
};

const APP = {
  id: "app_1",
  slug: "notes",
  code: "code_1",
  repository: null,
  owner: "local",
  name: "Notes",
  activeDeployment: "dpl_1",
  copiedFrom: null,
  requirements: { accounts: { service: { scope: "user", provider: "prv_1", cardinality: "many", definition: {} } } },
  createdAt: "2026-10-14T00:00:00.000Z",
};

test("URL policy: loopback only unless remote is explicitly allowed (https)", () => {
  assert.equal(validateExecutorUrl("http://127.0.0.1:4312").host, "127.0.0.1:4312");
  assert.ok(validateExecutorUrl("http://localhost:4312"));
  assert.ok(validateExecutorUrl("http://[::1]:4312"));
  assert.throws(() => validateExecutorUrl("http://10.0.0.5:4312"), /loopback/);
  assert.throws(() => validateExecutorUrl("https://executor.example.com"), /loopback/);
  assert.ok(validateExecutorUrl("https://executor.example.com", true));
  assert.throws(() => validateExecutorUrl("http://executor.example.com", true));
  assert.throws(() => validateExecutorUrl("http://user:pw@127.0.0.1:4312"), /credentials/);
  assert.throws(() => validateExecutorUrl("http://127.0.0.1:4312/?x=1"), /query/);
});

test("key file: raw key only (Executor keys.json is refused), validated, and the key never shows in errors", () => {
  assert.equal(readExecutorKey(keyFile()), KEY);
  assert.equal(readExecutorKey(keyFile(`${KEY}\n`)), KEY);
  assert.throws(
    () => readExecutorKey(keyFile(JSON.stringify({ apiKey: KEY, encryptionKey: "e".repeat(64) }))),
    (error: Error) => /keys\.json/.test(error.message) && !error.message.includes(KEY),
  );
  assert.throws(() => readExecutorKey(keyFile("short")), (error: Error) => !error.message.includes("short"));
  assert.throws(() => readExecutorKey("/nonexistent/api.key"), /Cannot read/);
});

test("requests carry the bearer key, refuse redirects, and the key is not inspectable", async () => {
  const { seen, fetch } = scripted({ "GET /v1/apps": { body: [APP] } });
  const backend = new ExecutorBackend({ url: "http://127.0.0.1:4312", keyFile: keyFile(), fetch });
  const apps = await backend.listApps();
  assert.deepEqual(apps, [
    { id: "app_1", slug: "notes", name: "Notes", owner: "local", deployed: true, requirements: [{ name: "service", scope: "user", provider: "prv_1" }] },
  ]);
  assert.equal(seen[0]?.headers.authorization, `Bearer ${KEY}`);
  assert.equal(seen[0]?.redirect, "error");
  assert.equal(seen[0]?.url.searchParams.get("owner"), null, "all owners are listed so the management app can be recognised");
  assert.ok(!inspect(backend, { showHidden: true, depth: 5 }).includes(KEY));
  assert.ok(!JSON.stringify(backend).includes(KEY));
});

test("deployed: beta.37's activeVersion, or the legacy activeDeployment alone", async () => {
  const { activeDeployment: _legacy, ...current } = APP;
  const apps = [
    { ...current, id: "app_v", slug: "v", activeVersion: "ver_1" },
    { ...APP, id: "app_d", slug: "d" },
    { ...current, id: "app_none", slug: "none", activeVersion: null, activeDeployment: null },
  ];
  const { fetch } = scripted({ "GET /v1/apps": { body: apps } });
  const backend = new ExecutorBackend({ url: "http://127.0.0.1:4312", keyFile: keyFile(), fetch });
  assert.deepEqual((await backend.listApps()).map((app) => [app.slug, app.deployed]), [["v", true], ["d", true], ["none", false]]);
});

test("tool listing pages, parses tools, accounts and router errors", async () => {
  const pages: Record<string, unknown>[] = [
    {
      deployment: "dpl_1",
      accounts: { app: {}, user: { service: ["acct_1"] } },
      items: [{ name: "notes.list", description: "List", inputSchema: { type: "object" }, readOnly: true, app: "app_1", deployment: "dpl_1" }],
      routers: [{ path: "" }, { path: "admin", error: { _tag: "McpError" } }],
      next: "c2",
    },
    { deployment: "dpl_1", accounts: { app: {}, user: { service: ["acct_1"] } }, items: [{ name: "notes.create", description: "Create", inputSchema: { type: "object" }, annotations: { destructiveHint: false } }], routers: [] },
  ];
  let call = 0;
  const seen: URL[] = [];
  const fetch = (async (input: URL | string) => {
    seen.push(new URL(String(input)));
    return new Response(JSON.stringify(pages[call++]), { status: 200 });
  }) as typeof globalThis.fetch;
  const backend = new ExecutorBackend({ url: "http://127.0.0.1:4312", keyFile: keyFile(), fetch });
  const listing = await backend.listTools({ id: "app_1", slug: "notes", name: "Notes", owner: "local", deployed: true, requirements: [] });
  assert.deepEqual(listing.tools.map((t) => [t.name, t.readOnly]), [["notes.list", true], ["notes.create", undefined]]);
  assert.deepEqual(listing.accounts, { service: ["acct_1"] });
  assert.deepEqual(listing.routerErrors, ["admin: McpError"]);
  assert.equal(seen[1]?.searchParams.get("cursor"), "c2");
});

test("call: completed and approval-required results; resume sends only accept/decline", async () => {
  const { seen, fetch } = scripted({
    "POST /v1/tools/call": {
      body: {
        status: "approval-required",
        requestId: "apr_1",
        invocation: {
          app: "app_1",
          owner: "local",
          deployment: "dpl_1",
          tool: "notes.create",
          kind: "mutation",
          input: { text: "x" },
          accounts: { app: {}, user: { service: [{ id: "acct_1", owner: "local", provider: "prv_1", method: "apiKey" }] } },
        },
        elicitation: { mode: "form", message: "Approve notes.create?", requestedSchema: { type: "object", properties: {} } },
        expiresAt: 123,
      },
    },
    "POST /v1/tools/resume": { body: { status: "completed", value: { id: "n2" } } },
  });
  const backend = new ExecutorBackend({ url: "http://127.0.0.1:4312", keyFile: keyFile(), fetch });
  const outcome = await backend.callTool({ appId: "app_1", tool: "notes.create", input: { text: "x" }, kind: "mutation" });
  assert.equal(outcome.status, "approval-required");
  if (outcome.status !== "approval-required") return;
  assert.deepEqual(outcome.invocation, { appId: "app_1", tool: "notes.create", input: { text: "x" }, accounts: { service: ["acct_1"] } });
  assert.deepEqual(seen[0]?.body, { app: "app_1", tool: "notes.create", kind: "mutation", input: { text: "x" } });
  const resumed = await backend.resolveApproval("apr_1", "accept");
  assert.deepEqual(resumed, { status: "completed", value: { id: "n2" } });
  assert.deepEqual(seen[1]?.body, { requestId: "apr_1", response: { action: "accept" } });
});

test("errors map to safe BackendError fields; recovery instructions are dropped", async () => {
  const { fetch } = scripted({
    "POST /v1/tools/call": {
      status: 409,
      body: {
        _tag: "AccountRequired",
        message: "This app needs an account that is not linked to it yet.",
        recovery: { action: "Open the app's Accounts tab.", instructions: "Use appAccounts.userConnect with the Executor app…" },
      },
    },
  });
  const backend = new ExecutorBackend({ url: "http://127.0.0.1:4312", keyFile: keyFile(), fetch });
  await assert.rejects(
    backend.callTool({ appId: "app_1", tool: "x", input: {}, kind: "query" }),
    (error: BackendError) =>
      error.tag === "AccountRequired" &&
      error.info.httpStatus === 409 &&
      error.info.recovery === "Open the app's Accounts tab." &&
      !JSON.stringify(error.info).includes("appAccounts"),
  );
});

test("401 maps to backend_unauthorized and network failures to backend_unreachable", async () => {
  const unauthorized = (async () => new Response("", { status: 401 })) as typeof globalThis.fetch;
  const down = (async () => {
    throw new TypeError("fetch failed");
  }) as typeof globalThis.fetch;
  const a = new ExecutorBackend({ url: "http://127.0.0.1:4312", keyFile: keyFile(), fetch: unauthorized });
  await assert.rejects(a.listApps(), (error: BackendError) => error.tag === "backend_unauthorized");
  const b = new ExecutorBackend({ url: "http://127.0.0.1:4312", keyFile: keyFile(), fetch: down });
  await assert.rejects(b.listApps(), (error: BackendError) => error.tag === "backend_unreachable" && !error.message.includes(KEY));
});

test("source guard: the package only ever names the four allowed Executor endpoints", async () => {
  const { readdirSync, readFileSync } = await import("node:fs");
  const root = new URL("../src/", import.meta.url);
  const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts"));
  const found = new Set<string>();
  for (const file of files) {
    const text = readFileSync(new URL(file, root), "utf8");
    for (const match of text.matchAll(/["'`](\/v1\/[^"'`\s]*)["'`]/g)) found.add(match[1] ?? "");
  }
  assert.deepEqual([...found].sort(), ["/v1/apps", "/v1/tools", "/v1/tools/call", "/v1/tools/resume"]);
});

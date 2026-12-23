import { describe, it } from "vite-plus/test";

import { checkDecodeCase, type DecodeCase, without } from "./decode.fixtures.ts";

const allowlist = { version: 1, apps: [{ slug: "gmail", classes: ["read", "write"], off: ["users.messages.send"] }] };
const revoke = { deleted: true, uninstalled: true, mcpJson: null, archivedAudit: null };
const grant = {
  botId: "scout",
  allowlist,
  snapshot: "s1",
  apps: [{ app: "gmail", state: "connected", tools: 3 }],
  tools: { read: 2, ask: 1 },
  mcpJson: "/bots/scout/.mcp.json",
  otherServers: [],
  uncoveredDenies: [],
  rules: { ask: 1, allow: 2, pins: 0 },
};
const overview = {
  bots: [{ botId: "scout", allowlist, installed: true, snapshot: "s1", installedAt: "2026-12-14T00:00:00Z", problem: null, paused: null }],
  policy: { nonReadAllowed: true, sandboxed: true, unsandboxedOptIn: false, available: true, required: true, missing: [], escapes: [], warning: "w", confirm: "c" },
  toolsOff: { gmail: ["users.messages.send"] },
};
const auditEntry = { ts: "2026-12-14T00:00:00Z", bot: "scout", tool: "gmail_send", class: "outbound", decision: "approved", result: "ok", phase: "outcome", callId: "c1", durationMs: 12 };
const audit = {
  entries: [auditEntry],
  total: 1,
  truncated: false,
  file: "/state/connectors/scout/audit.jsonl",
  archived: false,
  archivedAt: null,
  chain: { status: "verified", breaks: [], chained: 1, unchained: 0 },
};
const turnOn = { state: "starting", error: null, at: "2026-12-14T00:00:00Z", progress: 40, reason: null };
const status = {
  configured: true,
  off: false,
  mode: "managed",
  url: "http://127.0.0.1:4788",
  version: "2.0.0",
  reachable: true,
  error: null,
  keyFile: { path: "/state/executor/key", ok: true, problem: null },
  dataDir: "/state/executor/data",
  protection: { ok: true, uncovered: [], settings: "/state/bots/settings.json" },
  sidecar: { running: true, pid: 42, restarts: 0, quickFailures: 0, gaveUp: false, lastExit: null, log: "/state/executor.log", keys: { storage: "file", problem: null } },
  findings: [{ id: "f1", level: "warn", message: "m" }],
  problems: [],
  hostProblem: null,
  compat: null,
  turnOn,
  heldApps: [{ slug: "gmail", appId: "app_1", name: "Gmail", at: null }],
};
const icon = { url: "/v1/executor/icons/0123456789abcdef.svg", theme: null };
const method = { method: "oauth", type: "oauth2", label: "Sign in with Google", family: "google", issuer: "https://accounts.google.com" };
const field = { name: "token", label: "Key", secret: true, required: true, hint: null };
const tool = { name: "gmail_send", qualifiedName: "mcp__connectors__gmail_send", appTool: "users.messages.send", title: "Send", class: "outbound", kind: "mutation" };
const app = {
  id: "app_1",
  slug: "gmail",
  name: "Gmail",
  state: "connected",
  status: "connected",
  icons: [icon],
  copiedFrom: "@executor.sh/gmail",
  requirements: [{ name: "google", scope: "user", provider: "google", providerName: "Google", cardinality: "one", methods: [method, { method: "key", type: "secrets", label: "Key", fields: [field] }] }],
  accounts: [{ requirement: "google", id: "acc_1", label: "me@example.com", method: "oauth", signIn: "saved", health: "healthy" }],
  tools: [tool],
  filtered: [],
  classes: { read: 2, write: 0, outbound: 1, destructive: 0, financial: 0 },
};
const catalog = { version: 1, configured: true, mode: "managed", apps: [app], at: "2026-12-14T00:00:00Z" };
const availableEntry = { id: "e1", package: "@executor.sh/gmail", name: "Gmail", description: "Mail", category: "email", rank: 1, auth: [{ method: "oauth", kind: "oauth2", label: null }], icons: [icon], added: true };
const available = {
  version: 1,
  configured: true,
  mode: "managed",
  entries: [availableEntry],
  custom: ["mcp", "openapi"],
  allowLocal: false,
  at: "2026-12-14T00:00:00Z",
};
const added = { app: { id: "app_2", slug: "notes", name: "Notes", needsAccount: false }, granted: [] };
const account = { id: "acc_1", label: "me@example.com" };
const key = { family: "google", clientId: "cid", issuers: ["https://accounts.google.com"], ids: ["k1"], hasSecret: true, createdAt: null };
const failed = [{ botId: "scout", error: "e" }];

const cases: ReadonlyArray<DecodeCase> = [
  { route: "GET /v1/connectors/:bot", run: (c) => c.connectors("scout"), good: { botId: "scout", allowlist, manifest: { any: 1 }, bundle: [{ name: "rules.json", size: 3 }] }, bad: [{ botId: "scout", allowlist, manifest: null }, { botId: "scout", allowlist: { version: 2, apps: [] }, manifest: null, bundle: [] }] },
  { route: "DELETE /v1/connectors/:bot", run: (c) => c.removeConnectors("scout"), good: revoke, bad: [without(revoke, "uninstalled"), { ...revoke, mcpJson: 1 }] },
  { route: "POST /v1/connectors/:bot/edits", run: (c) => c.handOverDraftEdit("scout", { tool: "t", input: {}, fields: {} }), good: { expiresAt: "x", fields: ["body"] }, bad: [{ fields: [] }, { expiresAt: "x", fields: "body" }] },
  { route: "DELETE /v1/connectors/:bot/edits", run: (c) => c.dropDraftEdit("scout", { tool: "t", input: {} }), good: { deleted: false }, bad: [{}] },
  { route: "PUT /v1/connectors/:bot/grants (a grant)", run: (c) => c.applyGrants("scout", allowlist as never), good: grant, bad: [without(grant, "rules"), { ...grant, apps: [{ app: "gmail", state: "maybe", tools: 3 }] }, { ...grant, tools: { read: 2 } }] },
  { route: "PUT /v1/connectors/:bot/grants (a revoke)", run: (c) => c.applyGrants("scout", { version: 1, apps: [] }), good: revoke, bad: [{ deleted: true }] },
  { route: "GET /v1/connectors", run: (c) => c.connectorsOverview(), good: overview, bad: [{ policy: overview.policy }, { ...overview, bots: [{ ...overview.bots[0], paused: "tired" }] }, { ...overview, toolsOff: { gmail: "all" } }, { ...overview, policy: without(overview.policy, "warning") }] },
  { route: "PUT /v1/connectors/tools-off", run: (c) => c.setToolsOff("gmail", []), good: { slug: "gmail", off: [], refreshed: ["scout"], failed }, bad: [{ slug: "gmail", off: [], refreshed: [] }, { slug: "gmail", off: [], refreshed: [], failed: [{ botId: "scout" }] }] },
  { route: "POST /v1/connectors/refresh", run: (c) => c.refreshConnectors(), good: { refreshed: [], failed: [] }, bad: [{ refreshed: [] }, { refreshed: [1], failed: [] }] },
  { route: "GET /v1/connectors/:bot/audit", run: (c) => c.connectorAudit("scout"), good: audit, bad: [without(audit, "file"), { ...audit, entries: [{ ...auditEntry, decision: "maybe" }] }, { ...audit, entries: [without(auditEntry, "tool")] }, { ...audit, chain: { status: "verified" } }] },
  { route: "GET /v1/executor", run: (c) => c.executor(), good: status, bad: [without(status, "reachable"), { ...status, mode: "cloud" }, { ...status, sidecar: { ...status.sidecar, pid: "42" } }, { ...status, turnOn: { state: "on" } }, { ...status, findings: [{ id: "f1", level: "error", message: "m" }] }] },
  { route: "GET /v1/executor/catalog", run: (c) => c.executorCatalog(), good: catalog, bad: [without(catalog, "apps"), { ...catalog, apps: [{ ...app, classes: { read: 1 } }] }, { ...catalog, apps: [{ ...app, accounts: [{ ...app.accounts[0], health: "sick" }] }] }, { ...catalog, apps: [{ ...app, tools: [without(tool, "kind")] }] }] },
  {
    route: "POST /v1/executor/sign-in",
    run: (c) => c.signIn({ app: "gmail", requirement: "google" }),
    good: { kind: "redirect", connection: "c1", authorizationUrl: "https://accounts.google.com/o", expiresAt: null, redirectUri: "http://127.0.0.1/apps/callback" },
    bad: [{ kind: "redirect", connection: "c1" }, { kind: "popup", connection: "c1" }, { kind: "fields", connection: "c1", method: "key", label: "Key", fields: [{ name: "token" }], providerName: "G", expiresAt: null }],
  },
  { route: "POST /v1/executor/sign-in (fields)", run: (c) => c.signIn({ app: "gmail", requirement: "google", method: "key" }), good: { kind: "fields", connection: "c1", method: "key", label: "Key", fields: [field], providerName: "Google", expiresAt: null }, bad: [{ kind: "client-required", connection: "c1", method: "oauth" }] },
  { route: "POST /v1/executor/sign-in/complete", run: (c) => c.completeSignIn("http://127.0.0.1/apps/callback?code=1"), good: { account, app: "gmail", appName: "Gmail", connection: "c1" }, bad: [{ app: "gmail" }, { account, connection: 7 }, { account: { id: "acc_1" } }] },
  { route: "POST /v1/executor/sign-in/submit", run: (c) => c.submitSignIn({ connection: "c1", method: "key", fields: { token: "t" } }), good: { account }, bad: [{ account, app: 3 }] },
  { route: "GET /v1/executor/sign-in-keys", run: (c) => c.signInKeys(), good: { keys: [key] }, bad: [{}, { keys: [{ ...key, family: "apple" }] }, { keys: [without(key, "hasSecret")] }] },
  { route: "PUT /v1/executor/sign-in-keys/:family", run: (c) => c.saveSignInKey("google", { clientId: "cid", clientSecret: "s" }), good: { keys: [key] }, bad: [{ keys: [{ ...key, ids: "k1" }] }] },
  { route: "DELETE /v1/executor/sign-in-keys/:family", run: (c) => c.removeSignInKey("google"), good: { keys: [] }, bad: [{ keys: null }] },
  { route: "POST /v1/executor/accounts/:id/rename", run: (c) => c.renameAccount("acc_1", "Work"), good: { account }, bad: [{}, { account: { label: "Work" } }] },
  { route: "GET /v1/executor/connections/:id", run: (c) => c.connection("c1"), good: { connection: "c1", state: "completed", app: "gmail", requirement: "google", account }, bad: [{ connection: "c1" }, { connection: "c1", state: "done" }] },
  { route: "POST /v1/executor/connections/:id/cancel", run: (c) => c.cancelConnection("c1"), good: { connection: "c1", state: "cancelled" }, bad: [{ state: "cancelled" }] },
  { route: "POST /v1/executor/disconnect", run: (c) => c.disconnectAccount({ app: "gmail", requirement: "google", account: "acc_1" }), good: { unlinked: true, deleted: false, revocation: "manual" }, bad: [{ unlinked: true, deleted: false }, { unlinked: true, deleted: false, revocation: "later" }] },
  { route: "POST /v1/executor/turn-on", run: (c) => c.turnOnExecutor(), good: turnOn, bad: [without(turnOn, "at"), { ...turnOn, reason: "disk" }] },
  { route: "POST /v1/executor/remote", run: (c) => c.remoteExecutor("me@host"), good: { state: "coming_soon", host: "me@host", message: "m" }, bad: [{ state: "ready", host: "me@host", message: "m" }] },
  { route: "GET /v1/executor/available", run: (c) => c.availableApps(), good: available, bad: [without(available, "custom"), { ...available, entries: [without(availableEntry, "added")] }, { ...available, custom: ["graphql"] }] },
  { route: "GET /v1/executor/icons/<file>", run: (c) => c.executorIcon(icon.url), good: new Uint8Array([60, 115]), bad: [{ svg: "<svg/>" }] },
  { route: "POST /v1/executor/apps", run: (c) => c.addCatalogApp({ entry: "e1" }), good: added, bad: [without(added, "granted"), { ...added, app: without(added.app, "needsAccount") }] },
  { route: "POST /v1/executor/apps/custom", run: (c) => c.addCustomApp({ name: "Notes", url: "https://notes.example/mcp" }), good: { ...added, kind: "mcp", tools: null, keySent: { in: "header", name: "Authorization" }, keyChecked: false }, bad: [{ ...added, kind: "soap" }, { ...added, keySent: { in: "body", name: "x" } }] },
  { route: "POST /v1/executor/apps/remove", run: (c) => c.removeApp("app_1"), good: { removed: { id: "app_1", slug: "gmail", name: "Gmail" }, bots: ["scout"], failed: [], accounts: 1 }, bad: [{ removed: { id: "app_1" }, bots: [], failed: [] }, { removed: { id: "a", slug: "s", name: "n" }, bots: [], failed: [], accounts: "1" }] },
  { route: "POST /v1/executor/held/release", run: (c) => c.releaseHeldApp("gmail"), good: { released: "gmail" }, bad: [{}, { released: true }] },
  { route: "GET /v1/connectors/:bot/bundle/:file", run: (c) => c.getBundleFile("scout", "rules.json"), good: new Uint8Array([123, 125]), bad: [{ rules: [] }] },
  { route: "DELETE /v1/connectors/:bot/bundle/:file", run: (c) => c.removeBundleFile("scout", "rules.json"), good: { deleted: true }, bad: [{ deleted: "yes" }] },
];

describe("apps for Bots (connectors, Executor): every answer decoded", () => {
  for (const c of cases) it(c.route, () => checkDecodeCase(c));
});

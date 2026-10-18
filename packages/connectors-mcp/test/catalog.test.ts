import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeBackend } from "../src/backend/fake.ts";
import { buildCatalog } from "../src/catalog.ts";
import { parseOverrides } from "../src/classify.ts";
import { parseAllowlist } from "../src/scope.ts";
import { fixture, gmail } from "./fixtures.ts";

const build = (apps: string, options: Parameters<typeof buildCatalog>[2] = {}, backend = new FakeBackend(fixture())) =>
  buildCatalog(backend, parseAllowlist(apps), options);

test("default deny: an empty allowlist exposes nothing and never lists apps", async () => {
  const backend = new FakeBackend(fixture());
  let listed = false;
  const original = backend.listApps.bind(backend);
  backend.listApps = async () => {
    listed = true;
    return original();
  };
  const catalog = await buildCatalog(backend, []);
  assert.deepEqual(catalog.tools, []);
  assert.deepEqual(catalog.apps, []);
  assert.equal(listed, false);
});

test("only allowlisted apps are exposed, with <app>_<tool> names", async () => {
  const catalog = await build("notes:read+write+destructive");
  assert.ok(catalog.tools.length > 0);
  assert.ok(catalog.tools.every((tool) => tool.app === "notes" && tool.name.startsWith("notes_")));
  assert.deepEqual(
    catalog.tools.map((t) => t.name),
    ["notes_delete_notes", "notes_notes_create", "notes_notes_export", "notes_notes_list", "notes_notes_touch"],
  );
});

test("Executor's management app is blocked even when allowlisted", async () => {
  const catalog = await build("executor,gmail");
  assert.ok(catalog.tools.every((tool) => tool.app !== "executor"));
  assert.deepEqual(catalog.apps.find((a) => a.app === "executor"), {
    app: "executor",
    state: "blocked",
    tools: 0,
    reason: "management_app",
    hint: "executor is not available to Bots.",
  });
});

test("an app that requires the management app's provider (its API key) is blocked", async () => {
  const catalog = await build("sneaky");
  assert.equal(catalog.tools.length, 0);
  assert.equal(catalog.apps[0]?.state, "blocked");
  assert.equal(catalog.apps[0]?.reason, "management_credentials");
});

test("apps of other owners are not installed for this Bot", async () => {
  const catalog = await build("linear");
  assert.equal(catalog.apps[0]?.state, "not_installed");
  assert.equal(catalog.tools.length, 0);
});

test("status states: connected, not connected, unhealthy, not installed, with hints and connect links", async () => {
  const catalog = await build("gmail:read+write+outbound+destructive,slack,github,nope", { connectUrl: "https://bots.example/connect/{app}" });
  const byApp = Object.fromEntries(catalog.apps.map((a) => [a.app, a]));
  assert.equal(byApp.gmail?.state, "connected");
  assert.equal(byApp.gmail?.tools, gmail.tools.length);
  assert.equal(byApp.gmail?.hint, undefined);
  assert.equal(byApp.slack?.state, "not_connected");
  assert.equal(byApp.slack?.reason, "AccountRequired");
  assert.match(byApp.slack?.hint ?? "", /Connect apps → Slack/);
  assert.equal(byApp.slack?.connectUrl, "https://bots.example/connect/slack");
  assert.equal(byApp.github?.state, "unhealthy");
  assert.match(byApp.github?.hint ?? "", /sign in again/);
  assert.equal(byApp.nope?.state, "not_installed");
});

test("Executor down: every allowlisted app is unhealthy, no tools", async () => {
  const backend = new FakeBackend({ ...fixture(), unreachable: true });
  const catalog = await buildCatalog(backend, parseAllowlist("gmail,notes"));
  assert.equal(catalog.tools.length, 0);
  assert.deepEqual(catalog.apps.map((a) => [a.app, a.state, a.reason]), [
    ["gmail", "unhealthy", "backend_unreachable"],
    ["notes", "unhealthy", "backend_unreachable"],
  ]);
});

test("account pins: a matching pin exposes tools, a mismatch exposes none", async () => {
  const ok = await build("gmail@acct_work");
  assert.ok(ok.tools.length > 0);
  assert.ok(ok.tools.every((tool) => tool.account === "acct_work"));
  const bad = await build("gmail@acct_personal");
  assert.equal(bad.tools.length, 0);
  assert.equal(bad.apps[0]?.reason, "account_mismatch");
});

test("override deny filters a tool and reports it for the deny list", async () => {
  const overrides = parseOverrides({ rules: [{ match: "gmail/users.messages.batchDelete", deny: true }] });
  const catalog = await build("gmail:read+write+outbound+destructive", { overrides });
  assert.ok(!catalog.tools.some((tool) => tool.appTool === "users.messages.batchDelete"));
  assert.deepEqual(catalog.filtered, [
    { name: "gmail_users_messages_batch_delete", app: "gmail", appTool: "users.messages.batchDelete", class: "destructive", reason: "override:deny" },
  ]);
});

test("each exposed tool carries class, permission, annotations and a prefixed description", async () => {
  const catalog = await build("gmail:read+outbound");
  const send = catalog.tools.find((tool) => tool.appTool === "users.messages.send");
  assert.equal(send?.classification.class, "outbound");
  assert.equal(send?.permission, "ask");
  assert.equal(send?.annotations.readOnlyHint, false);
  assert.match(send?.description ?? "", /^\[outbound, asks the user first\] Gmail: Send an email\./);
  const list = catalog.tools.find((tool) => tool.appTool === "users.messages.list");
  assert.equal(list?.permission, "allow");
  assert.equal(list?.annotations.readOnlyHint, true);
});

test("a non-object input schema is wrapped under `input`", async () => {
  const backend = new FakeBackend({
    apps: [{ slug: "calc", tools: [{ name: "sum", readOnly: true, inputSchema: { type: "array", items: { type: "number" } } }] }],
  });
  const catalog = await buildCatalog(backend, parseAllowlist("calc"));
  assert.equal(catalog.tools[0]?.wrapped, true);
  assert.deepEqual(catalog.tools[0]?.inputSchema, {
    type: "object",
    properties: { input: { type: "array", items: { type: "number" } } },
    required: ["input"],
  });
});

test("per-app ceiling: the default is read-only; other classes are hidden and listed for the deny rules", async () => {
  const catalog = await build("gmail");
  assert.deepEqual(catalog.tools.map((t) => t.appTool), ["users.messages.get", "users.messages.list"]);
  assert.deepEqual(
    catalog.filtered.map((f) => [f.appTool, f.reason]),
    [
      ["users.drafts.create", "class_not_allowed:write"],
      ["users.messages.batchDelete", "class_not_allowed:destructive"],
      ["users.messages.send", "class_not_allowed:outbound"],
      ["users.messages.trash", "class_not_allowed:destructive"],
    ],
  );
  assert.equal(catalog.apps[0]?.tools, 2);
});

test("per-app ceiling: only the named classes are exposed", async () => {
  const catalog = await build("gmail:read+outbound");
  assert.deepEqual(catalog.tools.map((t) => t.classification.class).sort(), ["outbound", "read", "read"]);
});

test("per-app ceiling: financial is denied unless explicitly allowed", async () => {
  const without = await build("stripe:read+write+outbound+destructive");
  assert.ok(!without.tools.some((t) => t.classification.class === "financial"));
  assert.deepEqual(without.filtered.map((f) => f.reason), ["class_not_allowed:financial", "class_not_allowed:financial"]);
  const withFinancial = await build("stripe:read+financial");
  assert.deepEqual(withFinancial.tools.map((t) => t.appTool).sort(), ["charges.list", "customers.update", "refunds.create"]);
});

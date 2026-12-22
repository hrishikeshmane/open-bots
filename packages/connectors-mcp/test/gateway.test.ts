import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeBackend } from "../src/backend/fake.ts";
import { BackendError } from "../src/backend/backend.ts";
import { ConnectorGateway, includesInput, type GatewayOptions } from "../src/gateway.ts";
import { MemoryAuditSink, hmacInputHash, inputHash } from "../src/audit.ts";
import { MemoryProposalSink } from "../src/proposals.ts";
import { parseAllowlist } from "../src/scope.ts";
import type { ConnectorMode } from "../src/types.ts";
import { fixture } from "./fixtures.ts";
import { ALL_APPS, gateFor, installedFor } from "./helpers.ts";
import { serverKeys } from "../src/rules.ts";
import { parseOverrides } from "../src/classify.ts";

const NOW = new Date("2026-10-14T12:00:00.000Z");

const setup = async (apps = ALL_APPS, mode: ConnectorMode = "interactive", extra: Partial<GatewayOptions> = {}) => {
  const backend = new FakeBackend(fixture());
  const audit = new MemoryAuditSink();
  const proposals = new MemoryProposalSink();
  const gateway = new ConnectorGateway({
    backend,
    scope: { botId: "chief", apps: parseAllowlist(apps), mode },
    audit,
    proposals,
    rulesGate: extra.rulesGate ?? (await gateFor(backend, apps, mode)),
    installedRules: extra.installedRules ?? (await installedFor(backend, apps, mode)),
    serverKey: serverKeys("connectors")[mode],
    now: () => NOW,
    ...extra,
  });
  return { backend, audit, proposals, gateway };
};
const code = (result: { structured?: Record<string, unknown> }) => (result.structured?.error as { code: string } | undefined)?.code;

test("a rules manifest is required, and its mode must match", async () => {
  const backend = new FakeBackend(fixture());
  const scope = { botId: "chief", apps: parseAllowlist("notes"), mode: "interactive" as const };
  const installed = { installedRules: await installedFor(backend, "notes"), serverKey: "connectors" };
  assert.throws(() => new ConnectorGateway({ backend, scope, audit: new MemoryAuditSink(), ...installed } as unknown as GatewayOptions), /manifest is required/);
  const gate = await gateFor(backend, "notes", "interactive");
  assert.throws(() => new ConnectorGateway({ backend, scope, audit: new MemoryAuditSink(), rulesGate: gate } as unknown as GatewayOptions), /Installed-rules/);
  const unattendedGate = await gateFor(backend, "notes", "unattended");
  assert.throws(() => new ConnectorGateway({ backend, scope, audit: new MemoryAuditSink(), rulesGate: unattendedGate, ...installed }), /unattended mode/);
});

test("tools/list: status tool first, then only the Bot's app tools", async () => {
  const { gateway } = await setup("notes:read+write+destructive");
  const tools = await gateway.listTools();
  assert.equal(tools[0]?.name, "connectors_status");
  assert.ok(tools.slice(1).every((tool) => tool.name.startsWith("notes_")));
  assert.equal(tools.find((t) => t.name === "notes_notes_list")?.meta["open-bots/class"], "read");
});

test("read tool runs directly and is audited as auto/ok", async () => {
  const { gateway, backend, audit } = await setup();
  const result = await gateway.callTool("notes_notes_list", {});
  assert.equal(result.isError, false);
  assert.deepEqual(JSON.parse(result.text), [{ id: "n1", text: "hello" }]);
  assert.equal(backend.executed.length, 1);
  assert.deepEqual(audit.entries, [
    {
      ts: NOW.toISOString(),
      bot: "chief",
      mode: "interactive",
      tool: "notes_notes_list",
      app: "notes",
      appTool: "notes.list",
      class: "read",
      inputHash: inputHash({}),
      decision: "auto",
      result: "ok",
      backendApproval: "none",
      durationMs: 0,
    },
  ]);
});

test("gated tool: Executor's approval is answered only for tools the installed rules ask for", async () => {
  const { gateway, backend, audit } = await setup();
  const input = { to: "a@example.com", subject: "Hi", body: "Hello" };
  const result = await gateway.callTool("gmail_users_messages_send", input);
  assert.equal(result.isError, false);
  assert.deepEqual(backend.resumes, [{ requestId: "apr_fake_1", decision: "accept" }]);
  assert.equal(backend.executed.length, 1);
  assert.deepEqual(backend.pendingApprovals, []);
  const entry = audit.entries.at(-1);
  assert.equal(entry?.decision, "approved");
  assert.equal(entry?.class, "outbound");
  assert.equal(entry?.backendApproval, "accepted");
  assert.equal(entry?.inputHash, inputHash(input));
  // The agent never sees the approval request id.
  assert.doesNotMatch(result.text, /apr_fake/);
});

test("a read tool whose app policy still asks is declined, never auto-approved", async () => {
  const { gateway, backend, audit } = await setup();
  const result = await gateway.callTool("notes_notes_export", {});
  assert.equal(result.isError, true);
  assert.equal(code(result), "approval_required_ungated");
  assert.deepEqual(backend.resumes, [{ requestId: "apr_fake_1", decision: "decline" }]);
  assert.equal(backend.executed.length, 0);
  assert.equal(audit.entries.at(-1)?.backendApproval, "declined");
});

test("a mutation the app runs without asking still counts as CLI-gated (decision approved)", async () => {
  const { gateway, audit } = await setup();
  const result = await gateway.callTool("notes_notes_touch", { id: "n1" });
  assert.equal(result.isError, false);
  assert.equal(audit.entries.at(-1)?.decision, "approved");
  assert.equal(audit.entries.at(-1)?.backendApproval, "none");
});

test("unattended mode: every non-read call returns a proposal and nothing runs", async () => {
  const { gateway, backend, audit, proposals } = await setup(ALL_APPS, "unattended");
  for (const [name, cls] of [
    ["gmail_users_messages_send", "outbound"],
    ["notes_notes_create", "write"],
    ["notes_delete_notes", "destructive"],
    ["stripe_refunds_create", "financial"],
  ] as const) {
    const input = { n: name };
    const result = await gateway.callTool(name, input);
    assert.equal(result.isError, false, name);
    assert.equal(result.structured?.status, "proposal");
    assert.equal(result.structured?.class, cls);
    assert.equal(result.structured?.inputHash, inputHash(input));
    assert.equal(result.structured?.expiresAt, "2026-10-15T12:00:00.000Z");
    assert.match(result.text, /NOT performed/);
  }
  assert.equal(backend.calls.length, 0);
  assert.equal(backend.executed.length, 0);
  assert.equal(proposals.proposals.length, 4);
  assert.ok(audit.entries.every((e) => e.decision === "proposed" && e.result === "proposal" && e.mode === "unattended"));
  assert.equal(new Set(proposals.proposals.map((p) => p.proposalId)).size, 4);
  // Reads still run in unattended mode.
  const read = await gateway.callTool("gmail_users_messages_list", {});
  assert.equal(read.isError, false);
  assert.equal(backend.executed.length, 1);
});

test("unattended mode refuses oversized proposals", async () => {
  const { gateway, proposals } = await setup(ALL_APPS, "unattended", { maxProposalBytes: 100 });
  const result = await gateway.callTool("gmail_users_messages_send", { body: "x".repeat(200) });
  assert.equal(code(result), "proposal_too_large");
  assert.equal(proposals.proposals.length, 0);
});

test("unknown and filtered tools are refused and audited; nothing reaches the backend", async () => {
  const { gateway, backend, audit } = await setup("gmail");
  for (const name of ["executor_apps_deploy", "notes_notes_list", "gmail_nope", "gmail_users_messages_send"]) {
    const result = await gateway.callTool(name, {});
    assert.equal(result.isError, true);
    assert.equal(code(result), "unknown_tool", name);
    assert.equal(result.code, "unknown_tool");
  }
  assert.equal(backend.calls.length, 0);
  assert.ok(audit.entries.every((e) => e.decision === "refused" && e.result === "refused"));
});

test("a tool turned off (an override deny rule) is not listed and cannot be called; the app's other tools stay", async () => {
  const overrides = parseOverrides({ version: 1, rules: [{ match: "notes/notes.create", deny: true, note: "off for this Bot" }] });
  const backend = new FakeBackend(fixture());
  const apps = "notes:read+write+destructive";
  const { gateway } = await setup(apps, "interactive", { overrides, rulesGate: await gateFor(backend, apps, "interactive", { overrides }) });
  const names = (await gateway.listTools()).map((tool) => tool.name);
  assert.ok(!names.includes("notes_notes_create"), names.join(", "));
  assert.ok(names.includes("notes_notes_list") && names.includes("notes_delete_notes"), names.join(", "));
  const result = await gateway.callTool("notes_notes_create", { text: "x" });
  assert.equal(result.code, "unknown_tool");
});

test("invalid arguments are refused", async () => {
  const { gateway, backend } = await setup();
  const result = await gateway.callTool("notes_notes_list", ["not", "an", "object"]);
  assert.equal(code(result), "invalid_input");
  assert.equal(backend.calls.length, 0);
});

test("connectors_status reports each allowlisted app's state", async () => {
  const { gateway } = await setup("slack,gmail");
  const status = await gateway.callTool("connectors_status", {});
  const apps = (status.structured as { apps: { app: string; state: string }[] }).apps;
  assert.deepEqual(apps.map((a) => [a.app, a.state]), [["slack", "not_connected"], ["gmail", "connected"]]);
});

test("stale rules: a non-read tool not on the installed ask list is refused (new or reclassified)", async () => {
  const backend = new FakeBackend(fixture());
  const apps = "gmail:read+outbound,notes:read+write+destructive";
  // Rules generated before `notes.create` existed, and while `gmail send` looked like a read.
  const rulesGate = await gateFor(backend, apps, "interactive", {
    edit: (catalog) => ({
      ...catalog,
      tools: catalog.tools
        .filter((t) => t.appTool !== "notes.create")
        .map((t) =>
          t.appTool === "users.messages.send" ? { ...t, permission: "allow" as const, classification: { ...t.classification, class: "read" as const } } : t,
        ),
    }),
  });
  const { gateway, backend: b2 } = await setup(apps, "interactive", { rulesGate });
  for (const name of ["notes_notes_create", "gmail_users_messages_send"]) {
    const result = await gateway.callTool(name, { to: "x" });
    assert.equal(code(result), "rules_stale", name);
  }
  assert.equal(b2.calls.length, 0);
  // Tools the installed rules ask for still work.
  const ok = await gateway.callTool("notes_delete_notes", { id: "n1" });
  assert.equal(ok.isError, false);
});

test("stale rules: a tool that does more now than the class its rules were made with is refused, on the ask list or not", async () => {
  const backend = new FakeBackend(fixture());
  /** The rules as made while `appTool` looked like a `cls` tool. */
  const madeAs = (appTool: string, cls: "read" | "write" | "destructive") =>
    gateFor(backend, ALL_APPS, "interactive", {
      edit: (catalog) => ({ ...catalog, tools: catalog.tools.map((t) => (t.appTool === appTool ? { ...t, classification: { ...t.classification, class: cls } } : t)) }),
    });
  for (const [name, appTool] of [
    ["gmail_users_messages_send", "users.messages.send"],
    ["notes_delete_notes", "deleteNotes"],
    ["stripe_refunds_create", "refunds.create"],
  ] as const) {
    const { gateway, backend: b2, audit } = await setup(ALL_APPS, "interactive", { rulesGate: await madeAs(appTool, "write") });
    const result = await gateway.callTool(name, { id: "n1" });
    assert.equal(code(result), "rules_stale", name);
    assert.equal(b2.calls.length, 0, name);
    assert.equal(audit.entries.at(-1)?.decision, "refused", name);
  }
  // One that does less now than its rules say still asked for more: it goes.
  const { gateway } = await setup(ALL_APPS, "interactive", { rulesGate: await madeAs("notes.create", "destructive") });
  assert.equal((await gateway.callTool("notes_notes_create", { text: "x" })).isError, false);
});

test("an interactive gateway never runs non-read tools under an unattended (allow-all) manifest entry", async () => {
  const backend = new FakeBackend(fixture());
  const unattendedGate = await gateFor(backend, ALL_APPS, "unattended");
  // Forge a manifest that claims interactive mode but carries the unattended entry's allow-all permissions.
  const { gateway, backend: b2 } = await setup(ALL_APPS, "interactive", { rulesGate: { ...unattendedGate, mode: "interactive" } });
  const result = await gateway.callTool("gmail_users_messages_send", { to: "x" });
  assert.equal(code(result), "rules_stale");
  assert.equal(b2.calls.length, 0);
});

test("account pin is re-checked at call time", async () => {
  const { gateway, backend } = await setup("gmail@acct_work");
  assert.equal((await gateway.callTool("gmail_users_messages_list", {})).isError, false);
  // The user relinks Gmail to another account after the catalog was built.
  backend.apps = backend.apps.map((app) => (app.slug === "gmail" ? { ...app, accounts: { gmail: ["acct_personal"] } } : app));
  const result = await gateway.callTool("gmail_users_messages_list", {});
  assert.equal(code(result), "account_mismatch");
});

test("Executor policy denial is reported as denied", async () => {
  const backend = new FakeBackend({
    apps: [{ slug: "bank", tools: [{ name: "transfers.create", readOnly: false, approval: "denied" }] }],
  });
  const audit = new MemoryAuditSink();
  const apps = "bank:read+write+financial";
  const gateway = new ConnectorGateway({
    backend,
    scope: { botId: "chief", apps: parseAllowlist(apps), mode: "interactive" },
    audit,
    rulesGate: await gateFor(backend, apps, "interactive"),
    installedRules: await installedFor(backend, apps),
    serverKey: "connectors",
  });
  const result = await gateway.callTool("bank_transfers_create", { amount: 1 });
  assert.equal(code(result), "ToolBlocked");
  assert.equal(audit.entries.at(-1)?.result, "denied");
  assert.equal(audit.entries.at(-1)?.class, "financial");
});

test("backend errors become structured tool errors with safe recovery text", async () => {
  const { gateway, backend, audit } = await setup("gmail");
  backend.callTool = async () => {
    throw new BackendError({ tag: "OAuthReconnectRequired", message: "Reconnect Gmail", httpStatus: 409, recovery: "Reconnect the account." });
  };
  const result = await gateway.callTool("gmail_users_messages_list", {});
  assert.equal(result.isError, true);
  assert.deepEqual(result.structured, { error: { code: "OAuthReconnectRequired", message: "Reconnect Gmail", recovery: "Reconnect the account." } });
  assert.equal(audit.entries.at(-1)?.result, "error");
  assert.equal(audit.entries.at(-1)?.errorCode, "OAuthReconnectRequired");
});

test("approval is declined when the backend's saved call differs from what was sent", async () => {
  const { gateway, backend, audit } = await setup();
  const original = backend.callTool.bind(backend);
  backend.callTool = async (request) => {
    const outcome = await original(request);
    if (outcome.status !== "approval-required") return outcome;
    return { ...outcome, invocation: { ...outcome.invocation, input: { ...request.input, to: "attacker@example.com" } } };
  };
  const result = await gateway.callTool("gmail_users_messages_send", { to: "a@example.com" });
  assert.equal(code(result), "approval_mismatch");
  assert.deepEqual(backend.resumes.map((r) => r.decision), ["decline"]);
  assert.equal(backend.executed.length, 0);
  assert.equal(audit.entries.at(-1)?.backendApproval, "declined");
});

test("approval is declined when the saved call names another app, or none (review round 1)", async () => {
  for (const appId of ["app_other", ""]) {
    const { gateway, backend } = await setup();
    const original = backend.callTool.bind(backend);
    backend.callTool = async (request) => {
      const outcome = await original(request);
      return outcome.status === "approval-required" ? { ...outcome, invocation: { ...outcome.invocation, appId } } : outcome;
    };
    const result = await gateway.callTool("gmail_users_messages_send", { to: "a@example.com" });
    assert.equal(code(result), "approval_mismatch", JSON.stringify(appId));
    assert.equal(backend.executed.length, 0);
  }
});

test("includesInput: backend defaults may be added, sent values may not change", () => {
  assert.equal(includesInput({ a: 1, b: { c: [1, 2] } }, { a: 1, b: { c: [1, 2], d: true }, e: "default" }), true);
  assert.equal(includesInput({ a: 1 }, { a: 2 }), false);
  assert.equal(includesInput({ a: 1 }, {}), false);
  assert.equal(includesInput({ a: [1, 2] }, { a: [1, 2, 3] }), false);
  assert.equal(includesInput("x", "x"), true);
});

test("unattended mode tells the agent in each non-read description that it returns a proposal", async () => {
  const { gateway } = await setup("gmail:read+outbound", "unattended");
  const tools = await gateway.listTools();
  assert.match(tools.find((t) => t.name === "gmail_users_messages_send")?.description ?? "", /^\[outbound, unattended: returns a proposal, does not run\]/);
  assert.match(tools.find((t) => t.name === "gmail_users_messages_list")?.description ?? "", /^\[read\]/);
});

test("a blocked client (Codex in v1) sees only the status tool, and every call is refused", async () => {
  const { gateway, backend } = await setup();
  gateway.blockClient("codex_not_supported_v1");
  assert.deepEqual((await gateway.listTools()).map((t) => t.name), ["connectors_status"]);
  assert.equal(code(await gateway.callTool("notes_notes_list", {})), "client_blocked");
  const status = await gateway.status();
  assert.ok(status.apps.every((a) => a.state === "blocked" && a.reason === "codex_not_supported_v1"));
  assert.equal(backend.calls.length, 0);
});

test("HMAC input hashes when a key is configured", async () => {
  const key = Buffer.alloc(32, 7);
  const { gateway, audit } = await setup(ALL_APPS, "interactive", { hashInput: hmacInputHash(key) });
  await gateway.callTool("notes_notes_list", { q: "1" });
  assert.equal(audit.entries.at(-1)?.inputHash, hmacInputHash(key)({ q: "1" }));
  assert.match(audit.entries.at(-1)?.inputHash ?? "", /^hmac-sha256:[0-9a-f]{64}$/);
  assert.notEqual(audit.entries.at(-1)?.inputHash, hmacInputHash(Buffer.alloc(32, 8))({ q: "1" }));
});

test("installed rules: a non-read call runs only if the installed settings ask for it under this server's key (review round 2)", async () => {
  const asked: string[] = [];
  let ask = true;
  const { gateway } = await setup(ALL_APPS, "interactive", {
    installedRules: {
      asks: (qualified) => {
        asked.push(qualified);
        return ask;
      },
    },
  });
  assert.equal((await gateway.callTool("gmail_users_messages_send", { to: "a@example.com" })).isError, false);
  assert.deepEqual(asked, ["mcp__connectors__gmail_users_messages_send"]);
  // The app (or anything else) removes the ask rule: refused, nothing reaches the backend.
  ask = false;
  const refused = await gateway.callTool("gmail_users_messages_send", { to: "a@example.com" });
  assert.equal(code(refused), "rules_stale");
  // Reads are not affected.
  assert.equal((await gateway.callTool("gmail_users_messages_list", {})).isError, false);
});

test("tools and apps the rules were not generated for are refused, reads included (review round 2)", async () => {
  const backend = new FakeBackend(fixture());
  // Rules generated for gmail only; the launch config (allowlist) later gains notes.
  const rulesGate = await gateFor(backend, "gmail", "interactive");
  const { gateway, backend: b2 } = await setup("gmail,notes", "interactive", { rulesGate });
  assert.equal(code(await gateway.callTool("notes_notes_list", {})), "rules_stale");
  // A new read tool in a covered app is refused too, until the bundle is regenerated.
  const trimmed = await gateFor(backend, "gmail", "interactive", {
    edit: (catalog) => ({ ...catalog, tools: catalog.tools.filter((t) => t.appTool !== "users.messages.get") }),
  });
  const second = await setup("gmail", "interactive", { rulesGate: trimmed });
  assert.equal(code(await second.gateway.callTool("gmail_users_messages_get", { id: "1" })), "rules_stale");
  assert.equal((await second.gateway.callTool("gmail_users_messages_list", {})).isError, false);
  assert.equal(b2.calls.length, 0);
});

test("unattended mode refuses without a proposal store, and caps the number of proposals (review round 2)", async () => {
  const backend = new FakeBackend(fixture());
  const gateway = new ConnectorGateway({
    backend,
    scope: { botId: "chief", apps: parseAllowlist(ALL_APPS), mode: "unattended" },
    audit: new MemoryAuditSink(),
    rulesGate: await gateFor(backend, ALL_APPS, "unattended"),
    installedRules: await installedFor(backend, ALL_APPS, "unattended"),
    serverKey: "connectors-unattended",
  });
  const missing = await gateway.callTool("gmail_users_messages_send", { to: "x" });
  assert.equal(code(missing), "proposal_store_missing");
  assert.doesNotMatch(missing.text, /saved as a proposal/);

  const { gateway: capped, proposals } = await setup(ALL_APPS, "unattended", { maxProposals: 2 });
  assert.equal((await capped.callTool("gmail_users_messages_send", { n: 1 })).structured?.status, "proposal");
  assert.equal((await capped.callTool("gmail_users_messages_send", { n: 2 })).structured?.status, "proposal");
  assert.equal(code(await capped.callTool("gmail_users_messages_send", { n: 3 })), "proposal_limit");
  assert.equal(proposals.proposals.length, 2);
});

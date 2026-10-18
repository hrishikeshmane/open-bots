import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { closeSync, constants, mkdtempSync, openSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeBackend } from "../src/backend/fake.ts";
import { ConnectorGateway } from "../src/gateway.ts";
import { canonicalJson, FileAuditSink, inputHash } from "../src/audit.ts";
import { FileProposalSink } from "../src/proposals.ts";
import { parseAllowlist } from "../src/scope.ts";
import { fixture } from "./fixtures.ts";
import { gateFor, installedFor } from "./helpers.ts";

test("canonical JSON sorts keys at every level, so equal inputs hash equally", () => {
  assert.equal(canonicalJson({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: null } }), '{"a":{"c":null,"d":[1,{"y":2,"z":1}]},"b":1}');
  assert.equal(inputHash({ a: 1, b: 2 }), inputHash({ b: 2, a: 1 }));
  assert.notEqual(inputHash({ a: 1 }), inputHash({ a: 2 }));
  assert.match(inputHash({}), /^sha256:[0-9a-f]{64}$/);
});

test("file audit: one JSON line per call, mode 0600, inputs never written", async () => {
  const dir = mkdtempSync(join(tmpdir(), "connectors-audit-"));
  const path = join(dir, "logs", "chief.jsonl");
  const audit = new FileAuditSink(path);
  const proposalsPath = join(dir, "proposals.jsonl");
  const proposals = new FileProposalSink(proposalsPath);
  const backend = new FakeBackend(fixture());
  const apps = "gmail:read+outbound,notes";
  const interactive = new ConnectorGateway({
    backend,
    scope: { botId: "chief", apps: parseAllowlist(apps), mode: "interactive" },
    audit,
    rulesGate: await gateFor(backend, apps, "interactive"),
    installedRules: await installedFor(backend, apps),
    serverKey: "connectors",
  });
  const unattended = new ConnectorGateway({
    backend,
    scope: { botId: "chief", apps: parseAllowlist("gmail:read+outbound"), mode: "unattended" },
    audit,
    proposals,
    rulesGate: await gateFor(backend, "gmail:read+outbound", "unattended"),
    installedRules: await installedFor(backend, "gmail:read+outbound", "unattended"),
    serverKey: "connectors-unattended",
  });
  const secret = "top-secret-body-text";
  await interactive.callTool("gmail_users_messages_list", { q: "from:boss" });
  await interactive.callTool("gmail_users_messages_send", { to: "a@example.com", body: secret });
  await interactive.callTool("does_not_exist", {});
  await interactive.callTool("connectors_status", {});
  await unattended.callTool("gmail_users_messages_send", { to: "b@example.com", body: secret });
  audit.close();
  proposals.close();

  const text = readFileSync(path, "utf8");
  const lines = text.trimEnd().split("\n");
  // The send writes two lines: its intent before it is sent, then its outcome.
  assert.equal(lines.length, 6);
  const all = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
  for (const entry of all) {
    for (const key of ["ts", "bot", "tool", "inputHash", "decision", "result", "mode", "durationMs", "seg", "seq", "prev"]) assert.ok(key in entry, key);
    assert.equal(entry.bot, "chief");
  }
  const intent = all.find((entry) => entry.phase === "intent");
  assert.equal(intent?.tool, "gmail_users_messages_send");
  const entries = all.filter((entry) => entry.phase !== "intent");
  assert.equal(entries.find((entry) => entry.callId === intent?.callId)?.phase, "outcome");
  assert.deepEqual(
    entries.map((e) => [e.tool, e.class, e.decision, e.result]),
    [
      ["gmail_users_messages_list", "read", "auto", "ok"],
      ["gmail_users_messages_send", "outbound", "approved", "ok"],
      ["does_not_exist", undefined, "refused", "refused"],
      ["connectors_status", "read", "auto", "ok"],
      ["gmail_users_messages_send", "outbound", "proposed", "proposal"],
    ],
  );
  assert.equal(entries[1]?.inputHash, inputHash({ to: "a@example.com", body: secret }));
  assert.ok(!text.includes(secret), "audit must not contain inputs");
  assert.ok(!text.includes("from:boss"));
  assert.equal(statSync(path).mode & 0o777, 0o600);
  // Proposals do hold the input (the user reviews it), and are 0600 too.
  const proposal = JSON.parse(readFileSync(proposalsPath, "utf8").trim()) as { input: { body: string }; proposalId: string };
  assert.equal(proposal.input.body, secret);
  assert.equal(entries[4]?.proposalId, proposal.proposalId);
  assert.equal(statSync(proposalsPath).mode & 0o777, 0o600);
});

test("audit and proposal files refuse to follow a symlink (O_NOFOLLOW)", () => {
  const dir = mkdtempSync(join(tmpdir(), "connectors-audit-"));
  const target = join(dir, "elsewhere.jsonl");
  writeFileSync(target, "");
  const link = join(dir, "audit.jsonl");
  symlinkSync(target, link);
  assert.throws(() => new FileAuditSink(link), /ELOOP|symbolic link|too many levels/i);
  assert.throws(() => new FileProposalSink(link), /ELOOP|symbolic link|too many levels/i);
});

test("audit and proposal files refuse a FIFO at once instead of hanging (O_NONBLOCK)", () => {
  const dir = mkdtempSync(join(tmpdir(), "connectors-audit-"));
  try {
    const fifo = join(dir, "audit.jsonl");
    const made = spawnSync("mkfifo", ["-m", "600", fifo]);
    assert.equal(made.status, 0, "mkfifo");
    // No reader: the open fails right away (ENXIO) rather than blocking for one.
    assert.throws(() => new FileAuditSink(fifo), /ENXIO|no such device/i);
    assert.throws(() => new FileProposalSink(fifo), /ENXIO|no such device/i);
    // A reader waiting on it: the open succeeds, then the regular-file check refuses it.
    const reader = openSync(fifo, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      assert.throws(() => new FileAuditSink(fifo), /not a regular file/);
      assert.throws(() => new FileProposalSink(fifo), /not a regular file/);
    } finally {
      closeSync(reader);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

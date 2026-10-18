/**
 * The audit is written BEFORE an acting call is sent, and the call is refused when it can't be
 * (fail closed); reads stay write-after but a failed write is reported, not swallowed. The file
 * sink hash-chains its lines per process segment (`seg`, `seq`, `prev`).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeBackend } from "../src/backend/fake.ts";
import { ConnectorGateway } from "../src/gateway.ts";
import { FileAuditSink, lineHash, MemoryAuditSink, type AuditEntry, type AuditSink } from "../src/audit.ts";
import { parseAllowlist } from "../src/scope.ts";
import { fixture } from "./fixtures.ts";
import { ALL_APPS, gateFor, installedFor } from "./helpers.ts";

const gatewayWith = async (audit: AuditSink, backend = new FakeBackend(fixture())) => {
  const gateway = new ConnectorGateway({
    backend,
    scope: { botId: "chief", apps: parseAllowlist(ALL_APPS), mode: "interactive" },
    audit,
    rulesGate: await gateFor(backend, ALL_APPS, "interactive"),
    installedRules: await installedFor(backend, ALL_APPS),
    serverKey: "connectors",
  });
  gateway.setClient("claude-code");
  return { gateway, backend };
};
const code = (result: { structured?: Record<string, unknown> }) => (result.structured?.error as { code: string } | undefined)?.code;

/** A sink that fails on demand (a full disk, a closed log). */
class FailingSink implements AuditSink {
  readonly entries: AuditEntry[] = [];
  failing = false;
  write(entry: AuditEntry): void {
    if (this.failing) throw new Error("ENOSPC: no space left on device");
    this.entries.push(entry);
  }
}

test("an acting call writes its intent line before it is sent, then its outcome under the same callId", async () => {
  const audit = new MemoryAuditSink();
  const backend = new FakeBackend(fixture());
  const seenAtCall: number[] = [];
  const original = backend.callTool.bind(backend);
  backend.callTool = async (request) => {
    seenAtCall.push(audit.entries.length);
    return original(request);
  };
  const { gateway } = await gatewayWith(audit, backend);
  const sent = await gateway.callTool("gmail_users_messages_send", { to: "a@example.com" });
  assert.equal(sent.isError, false);
  assert.deepEqual(seenAtCall, [1], "the intent was already written when the backend ran");
  const [intent, outcome] = audit.entries;
  assert.equal(intent?.phase, "intent");
  assert.equal(intent?.client, "claude-code");
  assert.equal(intent?.class, "outbound");
  assert.equal(intent?.result, "pending");
  assert.match(intent?.callId ?? "", /^[0-9a-f]{16}$/);
  assert.equal(outcome?.phase, "outcome");
  assert.equal(outcome?.callId, intent?.callId);
  assert.equal(outcome?.result, "ok");
  assert.equal(outcome?.inputHash, intent?.inputHash);
});

test("fail closed: when the intent line can't be written, the acting call is refused and nothing is sent", async () => {
  const audit = new FailingSink();
  const { gateway, backend } = await gatewayWith(audit);
  audit.failing = true;
  const refused = await gateway.callTool("gmail_users_messages_send", { to: "a@example.com" });
  assert.equal(code(refused), "audit_unavailable");
  assert.equal(backend.executed.length, 0, "never reached the backend");
  // Reads still run (written after); the failure is reported, not swallowed.
  const read = await gateway.callTool("notes_notes_list", {});
  assert.equal(read.isError, false);
  assert.equal(gateway.auditHealth.failures, 2);
  assert.match(gateway.auditHealth.lastError ?? "", /ENOSPC/);
  audit.failing = false;
  const status = (await gateway.callTool("connectors_status", {})).structured as { audit?: { failures: number; hint: string } };
  assert.equal(status.audit?.failures, 2);
  assert.match(status.audit?.hint ?? "", /acting tools refuse/);
});

test("an unwritable audit file (closed under the adapter) refuses acting calls", async () => {
  const dir = mkdtempSync(join(tmpdir(), "connectors-audit-order-"));
  const sink = new FileAuditSink(join(dir, "audit.jsonl"));
  const { gateway, backend } = await gatewayWith(sink);
  sink.close();
  const refused = await gateway.callTool("gmail_users_messages_send", { to: "a@example.com" });
  assert.equal(code(refused), "audit_unavailable");
  assert.equal(backend.executed.length, 0);
});

test("the file sink hash-chains its lines per process segment", async () => {
  const dir = mkdtempSync(join(tmpdir(), "connectors-audit-chain-"));
  const path = join(dir, "audit.jsonl");
  const first = new FileAuditSink(path);
  const second = new FileAuditSink(path);
  const entry = (tool: string): AuditEntry => ({ ts: "2026-10-14T12:00:00.000Z", bot: "chief", tool, inputHash: "sha256:x", decision: "auto", result: "ok", mode: "interactive", durationMs: 1 });
  first.write(entry("a"));
  second.write(entry("b"));
  first.write(entry("c"));
  first.write(entry("d"));
  first.close();
  second.close();
  const lines = readFileSync(path, "utf8").trim().split("\n");
  const parsed = lines.map((line) => JSON.parse(line) as { seg: string; seq: number; prev: string | null; tool: string });
  assert.notEqual(parsed[0]?.seg, parsed[1]?.seg, "two adapters, two segments");
  const mine = parsed.map((line, index) => ({ ...line, raw: lines[index]! })).filter((line) => line.seg === first.segment);
  assert.deepEqual(mine.map((line) => [line.tool, line.seq]), [["a", 0], ["c", 1], ["d", 2]]);
  assert.equal(mine[0]?.prev, null);
  assert.equal(mine[1]?.prev, lineHash(mine[0]!.raw));
  assert.equal(mine[2]?.prev, lineHash(mine[1]!.raw));
});

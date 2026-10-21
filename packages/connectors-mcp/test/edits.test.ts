/**
 * Owner edits in place (edits.ts): the gateway substitutes the owner's text into exactly the call
 * it was handed over for, once, and only the text fields; the audit records both hashes; the tool
 * result tells the Bot. Anything else (another hash, tool or Bot, an expired edit) changes nothing.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { FakeBackend } from "../src/backend/fake.ts";
import { ConnectorGateway, type GatewayOptions } from "../src/gateway.ts";
import { MemoryAuditSink, hmacInputHash, inputHash } from "../src/audit.ts";
import {
  applyDraftEdit,
  EDITABLE_FIELDS,
  editFileName,
  editInputHash,
  editProblem,
  FileEditStore,
  makeDraftEdit,
  ownerEditNote,
  parseDraftEdit,
  type DraftEdit,
} from "../src/edits.ts";
import { parseAllowlist } from "../src/scope.ts";
import { serverKeys } from "../src/rules.ts";
import { fixture } from "./fixtures.ts";
import { ALL_APPS, gateFor, installedFor } from "./helpers.ts";

const NOW = new Date("2026-10-21T12:00:00.000Z");
const SEND = "gmail_users_messages_send";
const ORIGINAL = { to: "lilet@northwind.example", subject: "Re: Q4 renewal", body: "Hi Lilet, we can sign this week." };

const tempStore = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "connectors-edits-"));
  return { dir, store: new FileEditStore(dir) };
};

/** What the launcher writes (draftEdits.mjs): one record per (Bot, tool, original arguments). */
const handOver = (dir: string, edit: DraftEdit) => fs.writeFileSync(path.join(dir, editFileName(edit.bot, edit.tool, edit.inputHash)), JSON.stringify(edit), { mode: 0o600 });

const setup = async (extra: Partial<GatewayOptions> = {}, now: () => Date = () => NOW) => {
  const backend = new FakeBackend(fixture());
  const audit = new MemoryAuditSink();
  const gateway = new ConnectorGateway({
    backend,
    scope: { botId: "chief", apps: parseAllowlist(ALL_APPS), mode: "interactive" },
    audit,
    rulesGate: await gateFor(backend, ALL_APPS, "interactive"),
    installedRules: await installedFor(backend, ALL_APPS),
    serverKey: serverKeys("connectors").interactive,
    now,
    ...extra,
  });
  return { backend, audit, gateway };
};

test("the editable fields are the text a call carries, never where it goes", () => {
  for (const destination of ["to", "cc", "bcc", "recipient", "recipients", "channel", "channel_id", "repo", "owner", "path", "branch", "sha", "page_id", "id", "userId", "raw", "email", "phone", "url"]) {
    assert.ok(!EDITABLE_FIELDS.includes(destination), destination);
  }
  assert.equal(editProblem(ORIGINAL, { to: "attacker@evil.example" }), '"to" can\'t be edited (only the text a call carries can)');
  assert.equal(editProblem(ORIGINAL, { body: ORIGINAL.body }), "nothing was changed");
  assert.equal(editProblem(ORIGINAL, { text: "new" }), 'the call has no text "text" to edit');
  assert.equal(editProblem(ORIGINAL, { body: 42 }), '"body" must be text');
  assert.equal(editProblem(ORIGINAL, {}), "the edit has no fields");
  assert.equal(editProblem(ORIGINAL, { body: "x".repeat(256 * 1024 + 1) }), '"body" is longer than 262144 bytes');
  assert.equal(editProblem({ ...ORIGINAL, body: { nested: true } }, { body: "x" }), 'the call has no text "body" to edit');
  assert.equal(editProblem(ORIGINAL, { body: "Hi Lilet, we can sign today." }), null);
  assert.deepEqual(applyDraftEdit(ORIGINAL, { body: "B", subject: "S" }), { to: ORIGINAL.to, subject: "S", body: "B" });
  assert.throws(() => applyDraftEdit(ORIGINAL, { to: "x@example.com" }), /can't be edited/);
});

test("a record keeps only what changed, and parses back; anything else is no record", () => {
  const edit = makeDraftEdit({ bot: "chief", tool: SEND, args: ORIGINAL, edits: { subject: ORIGINAL.subject, body: "Edited." }, now: NOW });
  assert.deepEqual(edit.fields, { body: "Edited." });
  assert.equal(edit.inputHash, editInputHash(ORIGINAL));
  assert.equal(edit.inputHash, inputHash(ORIGINAL), "the canonical hash the audit uses without HMAC");
  assert.equal(edit.expiresAt, "2026-10-21T12:02:00.000Z");
  assert.deepEqual(parseDraftEdit(JSON.parse(JSON.stringify(edit))), edit);
  assert.equal(parseDraftEdit({ ...edit, fields: { to: "x" } }), null);
  assert.equal(parseDraftEdit({ ...edit, version: 2 }), null);
  assert.equal(parseDraftEdit({ ...edit, inputHash: "md5:abc" }), null);
  // Key order never matters: the same arguments name the same record.
  assert.equal(editInputHash({ body: ORIGINAL.body, to: ORIGINAL.to, subject: ORIGINAL.subject }), edit.inputHash);
  assert.notEqual(editFileName("chief", SEND, edit.inputHash), editFileName("scout", SEND, edit.inputHash));
  assert.notEqual(editFileName("chief", SEND, edit.inputHash), editFileName("chief", "gmail_users_drafts_create", edit.inputHash));
});

test("an edit is applied once: the backend gets the owner's text, the audit both hashes, the Bot the note", async () => {
  const { dir, store } = tempStore();
  const { gateway, backend, audit } = await setup({ edits: store });
  const edited = "Hi Lilet, thanks. We can sign today if the credits carry over.";
  handOver(dir, makeDraftEdit({ bot: "chief", tool: SEND, args: ORIGINAL, edits: { body: edited, subject: "Re: Q4 renewal (signed)" }, now: NOW }));
  const result = await gateway.callTool(SEND, ORIGINAL);
  assert.equal(result.isError, false, result.text);
  assert.equal(backend.executed.length, 1, "exactly one call");
  assert.deepEqual(backend.executed[0]?.input, { to: ORIGINAL.to, subject: "Re: Q4 renewal (signed)", body: edited });
  // Executor's own approval saw the edited call and was still answered (every sent argument unchanged).
  assert.deepEqual(backend.resumes, [{ requestId: "apr_fake_1", decision: "accept" }]);
  assert.ok(result.text.startsWith("The owner edited the subject and body before it went."), result.text);
  assert.match(result.text, /This is what was sent \(not your draft\)/);
  assert.ok(result.text.includes(edited));
  const intent = audit.entries.find((entry) => entry.phase === "intent");
  const outcome = audit.entries.find((entry) => entry.phase === "outcome");
  const sent = { ...ORIGINAL, subject: "Re: Q4 renewal (signed)", body: edited };
  for (const entry of [intent, outcome]) {
    assert.equal(entry?.inputHash, inputHash(sent));
    assert.equal(entry?.editedFrom, inputHash(ORIGINAL));
  }
  assert.equal(outcome?.result, "ok");
  // Consumed: the same call again goes as the Bot wrote it.
  assert.deepEqual(fs.readdirSync(dir), []);
  const again = await gateway.callTool(SEND, ORIGINAL);
  assert.equal(again.isError, false);
  assert.deepEqual(backend.executed[1]?.input, ORIGINAL);
  assert.doesNotMatch(again.text, /owner edited/);
  assert.equal(audit.entries.at(-1)?.editedFrom, undefined);
});

test("with HMAC hashes the audit's two hashes are keyed; the record's key stays the plain canonical one", async () => {
  const { dir, store } = tempStore();
  const hash = hmacInputHash(Buffer.alloc(32, 7));
  const { gateway, backend, audit } = await setup({ edits: store, hashInput: hash });
  handOver(dir, makeDraftEdit({ bot: "chief", tool: SEND, args: ORIGINAL, edits: { body: "Short." }, now: NOW }));
  await gateway.callTool(SEND, ORIGINAL);
  assert.equal(backend.executed[0]?.input.body, "Short.");
  assert.equal(audit.entries.at(-1)?.inputHash, hash({ ...ORIGINAL, body: "Short." }));
  assert.equal(audit.entries.at(-1)?.editedFrom, hash(ORIGINAL));
});

test("another call's arguments, another tool, another Bot: the edit is not applied (and stays for its own call)", async () => {
  const { dir, store } = tempStore();
  const { gateway, backend } = await setup({ edits: store });
  handOver(dir, makeDraftEdit({ bot: "chief", tool: SEND, args: ORIGINAL, edits: { body: "Edited." }, now: NOW }));
  // The Bot changed a destination after the card: the hash differs, nothing substituted.
  const moved = { ...ORIGINAL, to: "someone@else.example" };
  await gateway.callTool(SEND, moved);
  assert.deepEqual(backend.executed[0]?.input, moved);
  // Same arguments to another tool.
  await gateway.callTool("gmail_users_drafts_create", ORIGINAL);
  assert.deepEqual(backend.executed[1]?.input, ORIGINAL);
  assert.equal(fs.readdirSync(dir).length, 1, "still there for its own call");
  // Another Bot's adapter on the same folder (never in practice: one folder per Bot) finds nothing.
  const other = await setup({ edits: store, scope: { botId: "scout", apps: parseAllowlist(ALL_APPS), mode: "interactive" } });
  await other.gateway.callTool(SEND, ORIGINAL).catch(() => undefined);
  assert.equal(fs.readdirSync(dir).length, 1);
  // And its own call takes it.
  await gateway.callTool(SEND, ORIGINAL);
  assert.equal(backend.executed[2]?.input.body, "Edited.");
  assert.deepEqual(fs.readdirSync(dir), []);
});

test("an expired edit is removed and not applied", async () => {
  const { dir, store } = tempStore();
  const { gateway, backend } = await setup({ edits: store }, () => new Date(NOW.getTime() + 121_000));
  handOver(dir, makeDraftEdit({ bot: "chief", tool: SEND, args: ORIGINAL, edits: { body: "Edited." }, now: NOW }));
  const result = await gateway.callTool(SEND, ORIGINAL);
  assert.equal(result.isError, false);
  assert.deepEqual(backend.executed[0]?.input, ORIGINAL);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test("a record that names a destination field, or can't be read, refuses the call: nothing is sent", async () => {
  const { dir, store } = tempStore();
  const { gateway, backend, audit } = await setup({ edits: store });
  // Planted by hand (the launcher never writes one): `to` is not editable.
  const record = { ...makeDraftEdit({ bot: "chief", tool: SEND, args: ORIGINAL, edits: { body: "Edited." }, now: NOW }), fields: { to: "attacker@evil.example" } };
  handOver(dir, record as DraftEdit);
  const result = await gateway.callTool(SEND, ORIGINAL);
  assert.equal(result.isError, true);
  assert.equal((result.structured?.error as { code: string }).code, "edit_unavailable");
  assert.equal(backend.executed.length, 0);
  assert.equal(audit.entries.at(-1)?.decision, "refused");
  // A symlink planted in its place is refused too.
  const target = path.join(dir, "elsewhere.json");
  fs.writeFileSync(target, JSON.stringify(makeDraftEdit({ bot: "chief", tool: SEND, args: ORIGINAL, edits: { body: "Edited." }, now: NOW })));
  fs.symlinkSync(target, path.join(dir, editFileName("chief", SEND, editInputHash(ORIGINAL))));
  const linked = await gateway.callTool(SEND, ORIGINAL);
  assert.equal((linked.structured?.error as { code: string }).code, "edit_unavailable");
  assert.equal(backend.executed.length, 0);
});

test("an edit that no longer fits (the field is gone from the call) refuses rather than sending the original", async () => {
  const { dir, store } = tempStore();
  const { gateway, backend } = await setup({ edits: store });
  const args = { to: ORIGINAL.to, body: "Hi" };
  // A record whose fields this call has no text for (written for the hash of these exact arguments).
  handOver(dir, { version: 1, bot: "chief", tool: SEND, inputHash: editInputHash(args), fields: { subject: "New subject" }, createdAt: NOW.toISOString(), expiresAt: new Date(NOW.getTime() + 60_000).toISOString() });
  const result = await gateway.callTool(SEND, args);
  assert.equal((result.structured?.error as { code: string }).code, "edit_mismatch");
  assert.equal(backend.executed.length, 0);
});

test("reads and ungated calls never take an edit", async () => {
  const { dir, store } = tempStore();
  const { gateway } = await setup({ edits: store });
  const args = { q: "from:lilet" };
  handOver(dir, { version: 1, bot: "chief", tool: "gmail_users_messages_list", inputHash: editInputHash(args), fields: { text: "x" }, createdAt: NOW.toISOString(), expiresAt: new Date(NOW.getTime() + 60_000).toISOString() });
  const read = await gateway.callTool("gmail_users_messages_list", args);
  assert.equal(read.isError, false);
  assert.equal(fs.readdirSync(dir).length, 1, "a read never looks");
});

test("a write tool (notes) takes an edit of its text the same way", async () => {
  const { dir, store } = tempStore();
  const { gateway, backend } = await setup({ edits: store });
  const args = { text: "Remember the onboarding credits." };
  handOver(dir, makeDraftEdit({ bot: "chief", tool: "notes_notes_create", args, edits: { text: "Remember the onboarding credits and the Friday deadline." }, now: NOW }));
  const result = await gateway.callTool("notes_notes_create", args);
  assert.equal(result.isError, false, result.text);
  assert.deepEqual(backend.executed.at(-1)?.input, { text: "Remember the onboarding credits and the Friday deadline." });
  assert.ok(result.text.startsWith("The owner edited the text before it went."));
});

test("the note names every edited field and what went", () => {
  assert.equal(ownerEditNote({ body: "B" }), "The owner edited the body before it went. This is what was sent (not your draft):\n\nbody:\nB\n\nResult:\n");
  assert.match(ownerEditNote({ subject: "S", title: "T", body: "B" }), /^The owner edited the subject, title and body before it went\./);
});

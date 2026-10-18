import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyTool, parseOverrides, type ClassifiableTool } from "../src/classify.ts";

const cls = (tool: ClassifiableTool, overrides?: Parameters<typeof classifyTool>[1]) => classifyTool(tool, overrides).class;

test("queries are read; tools without readOnly are mutations (Executor's policy convention)", () => {
  assert.equal(cls({ app: "notes", name: "notes.list", readOnly: true }), "read");
  assert.equal(cls({ app: "notes", name: "notes.create", readOnly: false }), "write");
  assert.equal(cls({ app: "notes", name: "notes.create" }), "write");
});

test("outbound: send/reply/publish verbs and mutations in messaging apps", () => {
  assert.equal(cls({ app: "gmail", name: "users.messages.send", readOnly: false }), "outbound");
  assert.equal(cls({ app: "slack", name: "chat.postMessage", readOnly: false }), "outbound");
  assert.equal(cls({ app: "slack", name: "reactions.add", readOnly: false }), "outbound");
  assert.equal(cls({ app: "notes", name: "sendDigest", readOnly: false }), "outbound");
  // Private changes in a messaging app stay write.
  assert.equal(cls({ app: "gmail", name: "users.drafts.create", readOnly: false }), "write");
  assert.equal(cls({ app: "gmail", name: "users.messages.modify", readOnly: false }), "write");
  // `post` alone is HTTP-ish, not publishing.
  assert.equal(cls({ app: "notes", name: "postNotes", readOnly: false }), "write");
});

test("destructive: delete-like verbs, DELETE method hints and destructiveHint", () => {
  assert.equal(cls({ app: "gmail", name: "users.messages.trash", readOnly: false }), "destructive");
  assert.equal(cls({ app: "gmail", name: "users.messages.batchDelete", readOnly: false }), "destructive");
  assert.equal(cls({ app: "notes", name: "deleteNotes", readOnly: false }), "destructive");
  assert.equal(cls({ app: "notes", name: "notes.purge" }), "destructive");
  assert.equal(cls({ app: "x", name: "items.update", readOnly: false, meta: { method: "delete" } }), "destructive");
  assert.equal(cls({ app: "mcpapp", name: "wipe_it_all", readOnly: false, annotations: { destructiveHint: true } }), "destructive");
});

test("financial: money verbs, money nouns in mutations, mutations in payment apps", () => {
  assert.equal(cls({ app: "stripe", name: "refunds.create", readOnly: false }), "financial");
  assert.equal(cls({ app: "stripe", name: "customers.update", readOnly: false }), "financial");
  assert.equal(cls({ app: "shop", name: "payNow", readOnly: false }), "financial");
  assert.equal(cls({ app: "crm", name: "invoices.create", readOnly: false }), "financial");
  // Reading financial data is still a read.
  assert.equal(cls({ app: "stripe", name: "charges.list", readOnly: true }), "read");
  assert.equal(cls({ app: "crm", name: "invoices.get", readOnly: true }), "read");
});

test("a query that looks like an action is raised above read (ask rather than guess)", () => {
  const result = classifyTool({ app: "notes", name: "sendTestEmail", readOnly: true });
  assert.equal(result.class, "outbound");
  assert.ok(result.reasons.some((r) => r.includes("raised above read")));
  assert.equal(cls({ app: "x", name: "items.list", readOnly: true, annotations: { readOnlyHint: false } }), "write");
});

test("the most severe tag is the primary class; all tags are kept", () => {
  const result = classifyTool({ app: "stripe", name: "refunds.cancel", readOnly: false });
  assert.equal(result.class, "financial");
  assert.deepEqual(result.tags, ["write", "destructive", "financial"]);
});

test("overrides win, first match first, globs allowed, and can deny", () => {
  const overrides = parseOverrides({
    version: 1,
    rules: [
      { match: "notes/notes.search", class: "read", note: "POST search is read-only" },
      { match: "notes/*", class: "write" },
      { match: "gmail/users.messages.*", class: "outbound" },
      { match: "github/repos.delete", deny: true },
    ],
  });
  assert.equal(cls({ app: "notes", name: "notes.search", readOnly: false }, overrides), "read");
  assert.equal(cls({ app: "notes", name: "deleteNotes", readOnly: false }, overrides), "write");
  assert.equal(cls({ app: "gmail", name: "users.messages.list", readOnly: true }, overrides), "outbound");
  assert.equal(classifyTool({ app: "notes", name: "notes.search" }, overrides).source, "override");
});

test("override documents are validated", () => {
  assert.throws(() => parseOverrides({ rules: [{ match: "nope", class: "read" }] }), /<app>\/<tool>/);
  assert.throws(() => parseOverrides({ rules: [{ match: "a/b", class: "dangerous" }] }), /unknown class/);
  assert.throws(() => parseOverrides({ rules: [{ match: "a/b" }] }), /class/);
  assert.throws(() => parseOverrides({ version: 2, rules: [] }), /version/);
  assert.throws(() => parseOverrides([]), /object/);
});

test("classification is deterministic", () => {
  const tool = { app: "gmail", name: "users.messages.send", readOnly: false } as const;
  assert.deepEqual(classifyTool(tool), classifyTool(tool));
});

test("queries are judged by every word of the name, not just the first (review round 1)", () => {
  for (const [app, name] of [
    ["mail", "messages_send"],
    ["mail", "UsersMessagesSend"],
    ["mail", "emails_send"],
    ["hooks", "webhook.trigger"],
    ["ifttt", "trigger_event"],
    ["mail", "drafts.batch.send"],
  ] as const) {
    assert.equal(cls({ app, name, readOnly: true }), "outbound", `${app}/${name}`);
  }
  assert.equal(cls({ app: "files", name: "files_delete", readOnly: true }), "destructive");
  assert.equal(cls({ app: "shop", name: "cartCheckout", readOnly: true }), "financial");
  // Plain reads stay reads, including nouns that are verbs elsewhere.
  for (const name of ["users.messages.get", "message.get", "listEmails", "get_issue_comments", "charges.list", "getShareSettings"]) {
    assert.equal(cls({ app: "x", name, readOnly: true }), "read", name);
  }
});

test("exfiltration set-ups are outbound: forwarding, delegation, filters, sharing, attendees (review round 1)", () => {
  const mutation = (app: string, name: string) => cls({ app, name, readOnly: false });
  assert.equal(mutation("gmail", "users.settings.forwardingAddresses.create"), "outbound");
  assert.equal(mutation("gmail", "users.settings.updateAutoForwarding"), "outbound");
  assert.equal(mutation("gmail", "users.settings.filters.create"), "outbound");
  assert.equal(mutation("gmail", "users.settings.delegates.create"), "outbound");
  assert.equal(mutation("gmail", "users.settings.updateVacation"), "outbound");
  assert.equal(mutation("google-drive", "permissions.create"), "outbound");
  assert.equal(mutation("google-calendar", "events.insert"), "outbound");
  assert.equal(mutation("google-calendar", "events.patch"), "outbound");
  assert.equal(mutation("any", "webhooks.create"), "outbound");
  assert.equal(mutation("any", "addCollaborator"), "outbound");
  // Private Gmail changes stay write.
  assert.equal(mutation("gmail", "users.labels.create"), "write");
  assert.equal(mutation("gmail", "users.messages.modify"), "write");
});

test("GitHub: issues and comments are outbound, merging is destructive (review round 1)", () => {
  const mutation = (name: string) => cls({ app: "github", name, readOnly: false });
  assert.equal(mutation("create_issue"), "outbound");
  assert.equal(mutation("add_issue_comment"), "outbound");
  assert.equal(mutation("issues.createComment"), "outbound");
  assert.equal(mutation("merge_pull_request"), "destructive");
  assert.equal(mutation("pulls.merge"), "destructive");
  assert.equal(cls({ app: "github", name: "list_issues", readOnly: true }), "read");
});

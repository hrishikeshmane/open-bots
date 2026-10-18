import { test } from "node:test";
import assert from "node:assert/strict";
import { assignToolNames, baseToolName, maxToolNameLength, qualifiedToolName, snake, validateServerName } from "../src/naming.ts";

test("snake_cases dotted and camelCase Executor tool names", () => {
  assert.equal(snake("users.messages.send"), "users_messages_send");
  assert.equal(snake("chat.postMessage"), "chat_post_message");
  assert.equal(snake("users.getKeys"), "users_get_keys");
  assert.equal(snake("HTTPRequest.v2"), "http_request_v2");
  assert.equal(snake("  weird--name!!  "), "weird_name");
});

test("names are <app>_<tool> with only [a-z0-9_]", () => {
  assert.equal(baseToolName("gmail", "users.messages.send"), "gmail_users_messages_send");
  assert.equal(baseToolName("gmail-work", "users.drafts.create"), "gmail_work_users_drafts_create");
  for (const pair of [["a-b", "x.y/z"], ["notes", "deleteNotes"], ["app9", "ÜnicodeTöol"]] as const) {
    assert.match(baseToolName(pair[0], pair[1]), /^[a-z0-9_]+$/);
  }
});

test("Executor's generated Google names drop the service repeated after the group (and fit unhashed)", () => {
  // Executor names OpenAPI tools <tag>.<operationId>: APIs.guru's Gmail spec tags `users`, ids `gmail.users.…`.
  assert.equal(baseToolName("gmail", "users.gmailUsersMessagesSend"), "gmail_users_messages_send");
  // Still over 36 characters: cut and hashed, but from the readable form.
  assert.match(baseToolName("gmail", "users.gmailUsersSettingsForwardingAddressesCreate"), /^gmail_users_settings_forwarding_addres_[0-9a-f]{8}$/);
  assert.equal(baseToolName("google-calendar", "events.calendarEventsList"), "google_calendar_events_list");
  // Nothing else changes: no repeated group after the app words, or app words that carry meaning.
  assert.equal(baseToolName("google-calendar", "calendarList.list"), "google_calendar_calendar_list_list");
  assert.equal(baseToolName("slack", "chat.postMessage"), "slack_chat_post_message");
  assert.equal(baseToolName("gmail", "users.gmailUsers"), "gmail_users_gmail_users", "never empties the name");
  assert.ok(qualifiedToolName("connectors-unattended", baseToolName("gmail", "users.gmailUsersMessagesSend")).length <= 64);
});

test("qualified names stay within 64 characters and are deterministic", () => {
  const long = "a".repeat(30) + ".very.long.operation.name.that.keeps.going.and.going";
  const name = baseToolName("someapp", long);
  assert.ok(qualifiedToolName("connectors", name).length <= 64, name);
  assert.equal(name, baseToolName("someapp", long));
  assert.match(name, /_[0-9a-f]{8}$/);
  assert.equal(maxToolNameLength("connectors"), 64 - "mcp__connectors__".length);
});

test("collisions get hash suffixes on every colliding tool, independent of order", () => {
  const pairs = [
    { app: "gmail", tool: "work.send" },
    { app: "gmail-work", tool: "send" },
    { app: "notes", tool: "list" },
  ];
  const forward = assignToolNames(pairs);
  const backward = assignToolNames([...pairs].reverse()).reverse();
  assert.deepEqual(forward, backward);
  assert.equal(forward[2]?.name, "notes_list");
  assert.notEqual(forward[0]?.name, forward[1]?.name);
  assert.match(forward[0]?.name ?? "", /^gmail_work_send_[0-9a-f]{8}$/);
});

test("an app cannot claim the adapter's reserved connectors_ namespace", () => {
  const [named] = assignToolNames([{ app: "connectors", tool: "status" }]);
  assert.notEqual(named?.name, "connectors_status");
  assert.match(named?.name ?? "", /^connectors_status_[0-9a-f]{8}$/);
});

test("server names are validated", () => {
  assert.equal(validateServerName("connectors"), "connectors");
  assert.throws(() => validateServerName("bad__name"));
  assert.throws(() => validateServerName("Bad"));
});

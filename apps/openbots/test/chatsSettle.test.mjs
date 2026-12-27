// Before a copy of the chats is put back (chatsSettle.mjs): nothing in it can be sent, answered or
// run a second time, and a browser signed out since stays signed out. On the server's own tables.
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";

import { settleCopy } from "../src/chatsSettle.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { loadHandoffsKit, readLedger, writeLedger } from "../src/control/handoffs.mjs";
import { newRoomMessageId, readRoom, readRoomLog, writeRoomSpec, writeRoomState } from "../src/control/roomStore.mjs";
import { readFallbackLedger, recordFallbackSwitch } from "../src/limits/fallbackLedger.mjs";
import { importKit } from "../src/kit.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { makeDatabase, messages, put, rows, run, sound } from "./chatsDatabase.mjs";
import { scratchDir } from "./scratch.mjs";

const T = "2026-10-18T07:30:00.000Z";
const LATER = "2099-01-01T00:00:00.000Z";

/** The copy and the newer database (made from the same chats), and the launcher's folders. */
function machine() {
  const root = path.join(fs.realpathSync(scratchDir("openbots-chats-settle-")), "state");
  const paths = controlPaths(resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: root } }));
  for (const dir of [paths.controlDir, paths.handoffsDir, paths.roomsStateDir, paths.channelsDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const files = { copy: path.join(root, "copy.sqlite"), newer: path.join(root, "newer.sqlite") };
  for (const file of Object.values(files)) makeDatabase(file, { head: 185, say: ["first"] });
  /** The same change to both: it was there when the copy was made. */
  const both = (body) => Object.values(files).forEach(body);
  return { paths, ...files, both, settle: () => settleCopy(paths, files) };
}
const P = "orchestration_v2_projection_";
const statuses = (file, table) => rows(file, `SELECT status, json_extract(payload_json, '$.status') AS said FROM ${P}${table}`).map(({ status, said }) => `${status}/${said}`);

describe("sign-ins", () => {
  const session = (file, id, revoked = null) => run(file, "INSERT INTO auth_sessions (session_id, subject, scopes, method, issued_at, expires_at, revoked_at) VALUES (?, 'x', '[]', 'browser', ?, ?, ?)", id, T, LATER, revoked);
  const link = (file, id, used = null) => run(file, "INSERT INTO auth_pairing_links (id, credential, method, scopes, subject, created_at, expires_at, consumed_at) VALUES (?, ?, 'one-time', '[]', 'x', ?, ?, ?)", id, id, T, LATER, used);
  const signedIn = (file) => rows(file, "SELECT session_id AS id FROM auth_sessions WHERE revoked_at IS NULL ORDER BY 1").map((row) => row.id);
  const usable = (file) => rows(file, "SELECT id FROM auth_pairing_links WHERE revoked_at IS NULL AND consumed_at IS NULL ORDER BY 1").map((row) => row.id);

  it("one ended, or a link used, since the copy stays that way; the others stay signed in", async () => {
    const m = machine();
    m.both((file) => (session(file, "stays"), session(file, "ended since"), session(file, "removed since"), link(file, "open"), link(file, "used since")));
    run(m.newer, "UPDATE auth_sessions SET revoked_at = ? WHERE session_id = 'ended since'", T);
    run(m.newer, "DELETE FROM auth_sessions WHERE session_id = 'removed since'");
    run(m.newer, "UPDATE auth_pairing_links SET consumed_at = ? WHERE id = 'used since'", T);
    m.both((file) => run(file, "INSERT INTO auth_connect_devices VALUES ('kept', NULL, ?)", T));
    run(m.copy, "INSERT INTO auth_connect_devices VALUES ('forgotten since', NULL, ?)", T);
    const settled = await m.settle();
    assert.deepEqual([signedIn(m.copy), usable(m.copy), rows(m.copy, "SELECT proof_key_thumbprint AS id FROM auth_connect_devices")], [["stays"], ["open"], [{ id: "kept" }]]);
    assert.deepEqual([settled.signIns, settled.allSignIns], [4, false]);
  });

  it("every one of them ends when the newer database can't be read", async () => {
    const m = machine();
    m.both((file) => (session(file, "stays"), link(file, "open")));
    fs.writeFileSync(m.newer, "not a database");
    const settled = await m.settle();
    assert.deepEqual([signedIn(m.copy), usable(m.copy), settled.allSignIns], [[], [], true]);
  });
});

describe("routines", () => {
  const routine = (file, id, columns = {}) => {
    const row = { task_id: id, title: id, prompt: "say hi", enabled: 1, schedule_json: "{}", project_id: "project-1", thread_id: "chat-1", workspace_strategy_json: "{}", model_selection_json: "{}", runtime_mode: "approval-required", interaction_mode: "default", created_by: "user", creation_source: "web", created_at: T, updated_at: T, next_run_at: T, last_run_status: "never", run_count: 0, ...columns };
    run(file, `INSERT INTO scheduled_tasks (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`, ...Object.values(row));
  };
  const now = (file) => rows(file, "SELECT task_id AS id, enabled, next_run_at AS next, run_count AS ran FROM scheduled_tasks ORDER BY 1");

  it("one that ran since isn't due again; one changed, deleted or running since comes back paused, by name", async () => {
    const m = machine();
    m.both((file) => ["changed", "deleted", "off", "ran", "running"].forEach((id) => routine(file, id)));
    run(m.newer, "UPDATE scheduled_tasks SET next_run_at = ?, run_count = 1, last_run_at = ?, last_run_status = 'succeeded' WHERE task_id = 'ran'", LATER, T);
    run(m.newer, "UPDATE scheduled_tasks SET prompt = 'other words' WHERE task_id = 'changed'");
    run(m.newer, "UPDATE scheduled_tasks SET enabled = 0, next_run_at = NULL WHERE task_id = 'off'");
    run(m.newer, "UPDATE scheduled_tasks SET last_run_status = 'running' WHERE task_id = 'running'");
    run(m.newer, "DELETE FROM scheduled_tasks WHERE task_id = 'deleted'");
    run(m.copy, "INSERT INTO scheduled_task_webhook_pending (delivery_id, task_id, coalesce_key, due_at, task_json, request_json, delivery_ids_json) VALUES ('event', 'ran', 'k', 1, '{}', '{}', '[]')");
    const { routines } = await m.settle();
    const paused = (id) => ({ id, enabled: 0, next: null, ran: 0 });
    assert.deepEqual(now(m.copy), [paused("changed"), paused("deleted"), paused("off"), { id: "ran", enabled: 1, next: LATER, ran: 1 }, paused("running")]);
    assert.deepEqual(routines.toSorted(), ["changed", "deleted", "running"], "the one the person had turned off is no news");
    assert.deepEqual(rows(m.copy, "SELECT delivery_id FROM scheduled_task_webhook_pending"), []);
  });

  it("one with any other setting now is paused, a setting of a newer server's too", async () => {
    const m = machine();
    const run_ = /^(task_id|enabled|next_run_at|updated_at|run_count|last_run_.*|pending_outcome_.*)$/;
    const settings = rows(m.copy, "PRAGMA table_info(scheduled_tasks)").map((column) => column.name).filter((name) => !run_.test(name));
    assert.ok(settings.includes("prompt") && settings.includes("runtime_mode"), "(witness)");
    m.both((file) => settings.forEach((name) => routine(file, `other ${name}`)));
    for (const name of settings) run(m.newer, `UPDATE scheduled_tasks SET ${name} = 'other' WHERE task_id = ?`, `other ${name}`);
    assert.deepEqual((await m.settle()).routines.toSorted(), settings.map((name) => `other ${name}`).toSorted());
  });

  it("all are paused when the newer database can't be read", async () => {
    const m = machine();
    m.both((file) => routine(file, "daily"));
    fs.writeFileSync(m.newer, "not a database");
    assert.deepEqual((await m.settle()).routines, ["daily"]);
    assert.equal(now(m.copy)[0].enabled, 0);
  });
});

describe("what was open in the chats", () => {
  it("queued and running messages, questions, approvals and helpers' answers are closed", async () => {
    const m = machine();
    m.both((file) => {
      put(file, "runs", { run_id: "queued", ordinal: 2, status: "queued" }, { queuePosition: 1, queueHeld: true });
      put(file, "runs", { run_id: "running", ordinal: 1, status: "running" }, { delegatedCompletion: { disposition: "open", nextGeneration: 2, delivery: { messageId: "m" } } });
      put(file, "runs", { run_id: "done", ordinal: 0, status: "completed" });
      put(file, "run_attempts", { attempt_id: "a", run_id: "running", status: "running" });
      put(file, "nodes", { node_id: "n", status: "waiting" });
      put(file, "provider_turns", { provider_turn_id: "t", status: "running" });
      put(file, "runtime_requests", { runtime_request_id: "approval", status: "pending" });
      put(file, "turn_items", { turn_item_id: "steer", type: "user_message", status: "pending" }, { inputIntent: "steer" });
      put(file, "turn_items", { turn_item_id: "secret", type: "secret_request", status: "waiting" }, { secretStatus: "pending" });
      put(file, "turn_items", { turn_item_id: "words", type: "assistant_message", status: "running" }, { streaming: true });
      put(file, "messages", { message_id: "half", role: "assistant", streaming: 1 }, { streaming: true });
      put(file, "subagents", { subagent_id: "helper", origin: "app_owned", status: "completed", completion_delivery_state: "claimed" }, { completionDelivery: { state: "claimed", observedByRunId: null } });
      run(file, "INSERT INTO orchestration_v2_effect_outbox (effect_id, command_id, thread_id, effect_type, payload_json, status, available_at, created_at, updated_at) VALUES ('e', 'c', 'chat-1', 'provider-turn.start', '{}', 'pending', ?, ?, ?)", T, T, T);
      run(file, "INSERT INTO pending_settle_scripts VALUES ('chat-1', ?)", T);
    });
    const settled = await m.settle();
    assert.deepEqual([settled.messages, settled.questions], [2, 1]);
    assert.deepEqual(statuses(m.copy, "runs").toSorted(), ["cancelled/cancelled", "cancelled/cancelled", "completed/completed"]);
    for (const table of ["run_attempts", "nodes", "provider_turns", "runtime_requests", "turn_items"]) assert.deepEqual([...new Set(statuses(m.copy, table))], ["cancelled/cancelled"], table);
    const one = (sql) => Object.values(rows(m.copy, sql)[0]);
    assert.deepEqual(one(`SELECT COUNT(*) FROM ${P}messages WHERE streaming = 1 OR json_extract(payload_json, '$.streaming')`), [0]);
    assert.deepEqual(one(`SELECT json_extract(payload_json, '$.secretStatus') FROM ${P}turn_items WHERE turn_item_id = 'secret'`), ["cancelled"]);
    assert.deepEqual(one(`SELECT completion_delivery_state, json_extract(payload_json, '$.completionDelivery.state') FROM ${P}subagents`), ["disposed", "disposed"]);
    assert.deepEqual(one(`SELECT json_extract(payload_json, '$.delegatedCompletion.disposition'), json_extract(payload_json, '$.delegatedCompletion.delivery') FROM ${P}runs WHERE run_id = 'running'`), ["disposed", null]);
    assert.deepEqual(one("SELECT status FROM orchestration_v2_effect_outbox"), ["cancelled"]);
    assert.deepEqual(rows(m.copy, "SELECT * FROM pending_settle_scripts"), []);
    assert.deepEqual([messages(m.copy), sound(m.copy)], [["first", "half"], true]);
  });

  it("a chat stopped by the plan's limit doesn't go on by itself again", async () => {
    const m = machine();
    m.both((file) => {
      put(file, "runs", { run_id: "limited", ordinal: 1, status: "failed", completed_at: T });
      put(file, "turn_items", { turn_item_id: "error", run_id: "limited", type: "error", status: "failed", updated_at: T }, { failure: { class: "usage_limit", resetAt: LATER } });
    });
    await m.settle();
    assert.deepEqual(JSON.parse(rows(m.copy, `SELECT json_extract(payload_json, '$.limitRecovery') AS it FROM ${P}threads`)[0].it), { runId: "limited", resetAt: LATER, autoResume: false });
  });

  it("a chat deleted since stays deleted, and one allows what it allows now", async () => {
    const m = machine();
    m.both((file) => put(file, "threads", { thread_id: "chat-2", project_id: "project-1", runtime_mode: "full-access" }));
    run(m.newer, `UPDATE ${P}threads SET deleted_at = ? WHERE thread_id = 'chat-1'`, T);
    run(m.newer, `UPDATE ${P}threads SET runtime_mode = 'approval-required' WHERE thread_id = 'chat-2'`);
    await m.settle();
    assert.deepEqual(rows(m.copy, `SELECT deleted_at AS at, json_extract(payload_json, '$.deletedAt') AS said, runtime_mode AS mode FROM ${P}threads ORDER BY thread_id`), [{ at: T, said: T, mode: "approval-required" }, { at: null, said: null, mode: "approval-required" }]);
  });

  it("a Bot deleted since stays deleted, the others are there", async () => {
    const m = machine();
    const bot = "INSERT INTO projection_projects (project_id, title, workspace_root, scripts_json, created_at, updated_at) VALUES (?, 'A Bot', '/', '[]', '', '')";
    m.both((file) => ["gone", "here"].forEach((id) => run(file, bot, id)));
    run(m.newer, "UPDATE projection_projects SET deleted_at = ? WHERE project_id = 'gone'", T);
    await m.settle();
    assert.deepEqual(rows(m.copy, "SELECT project_id AS id, deleted_at AS at FROM projection_projects WHERE project_id IN ('gone', 'here') ORDER BY id"), [{ id: "gone", at: T }, { id: "here", at: null }]);
  });

  it("new events are numbered after the newer database's, so an open tab reads its chats again", async () => {
    const m = machine();
    const event = (file, sequence) => run(file, "INSERT INTO orchestration_events (sequence, event_id, aggregate_kind, stream_id, stream_version, event_type, occurred_at, actor_kind, payload_json, metadata_json) VALUES (?, ?, 'thread', 'chat-1', ?, 'x', '', 'user', '{}', '{}')", sequence, `${sequence}`, sequence);
    m.both((file) => event(file, 40));
    event(m.newer, 90);
    await m.settle();
    run(m.copy, "INSERT INTO orchestration_events (event_id, aggregate_kind, stream_id, stream_version, event_type, occurred_at, actor_kind, payload_json, metadata_json) VALUES ('next', 'thread', 'chat-1', 91, 'x', '', 'user', '{}', '{}')");
    assert.equal(rows(m.copy, "SELECT sequence FROM orchestration_events WHERE event_id = 'next'")[0].sequence, 91);
    assert.equal(rows(m.copy, `SELECT last_sequence AS at FROM ${P}metadata WHERE projection_name = 'event-log-pruned-through'`)[0].at, 90);
  });
});

describe("the launcher's own records", () => {
  it("handoffs on their way are stopped, one waiting for the person still waits", async () => {
    const m = machine();
    const kit = await loadHandoffsKit();
    const states = ["queued", "working", "answer-queued", "awaiting-owner", "done"];
    const record = (state, n) => ({ id: `ho_${String(n).padStart(16, "0")}`, key: `handoff:r:${n}`, source: { botId: "chief", identity: "a", threadId: "chat-1", itemId: "r", index: n, runId: null }, target: { botId: "writer", identity: "b", threadId: "chat-9" }, chain: { rootKind: "owner", hop: 1 }, task: "write", context: "", files: [], reply: true, removed: 0, state, reason: null, consent: null, delivery: null, answer: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    writeLedger(m.paths, states.map(record), { problemOf: kit.handoffRecordProblem, openStates: kit.OPEN_HANDOFF_STATES, chats: [] });
    assert.equal((await m.settle()).handoffs, 3);
    assert.deepEqual(readLedger(m.paths, { problemOf: kit.handoffRecordProblem }).records.map(({ state }) => state), ["stopped", "stopped", "kept", "awaiting-owner", "done"]);
  });

  it("a group chat with a message on its way stops, says so, and its Bot is back in a chat that is there", async () => {
    const m = machine();
    const rootId = newRoomMessageId();
    const member = (slug, role) => ({ kind: "bot", slug, role, mentionName: slug });
    const seat = (slug, chat, earlier) => ({ slug, memberProjectId: `project-${slug}`, memberThreadId: chat, personaSyncedFrom: `sha256-${crypto.createHash("sha256").digest("base64")}`, delivered: [], outside: [], earlierThreads: earlier });
    const kit = await importKit("bot-kit/domain/room");
    await writeRoomSpec(m.paths, "team", { roomVersion: 1, slug: "team", name: "Team", kind: "local", members: [member("chief", "lead"), member("writer", "member")], policy: kit.defaultRoomPolicy(2) });
    const chain = { rootId, pending: [], current: { id: `${rootId}-1`, slug: "chief", round: 1, cause: "lead" }, turnsUsed: 1, handoffs: 0, handedTo: [], replies: [], seq: 1 };
    await writeRoomState(m.paths, "team", { stateVersion: 1, slug: "team", environmentId: "env-1", folder: "/rooms/team", members: [seat("chief", "made-since", ["chat-1"]), seat("writer", null, [])], router: { state: "active", cursor: null, queue: [{ id: newRoomMessageId(), mentions: [] }], chain }, placement: { section: null, pinned: false, hidden: false }, createdAt: T, updatedAt: T });
    assert.equal((await m.settle()).rooms, 1);
    const { state } = await readRoom(m.paths, "team");
    assert.deepEqual([state.router.state, state.router.pausedReason, state.router.queue, state.router.chain, state.members[0].memberThreadId], ["paused", "stopped", [], null, "chat-1"]);
    assert.match((await readRoomLog(m.paths, "team")).lines.at(-1).text, /^Stopped: OpenBots went back to an earlier copy of your chats\. Write again to go on\.$/);
  });

  it("a Slack or Telegram message given to a Bot isn't given again; one still waiting for it is", async () => {
    const m = machine();
    for (const file of ["host.json", "host-telegram.json"]) fs.writeFileSync(path.join(m.paths.channelsDir, file), JSON.stringify({ cursors: { slack: 4 }, records: [{ key: "a", state: "delivering", deliveryId: "d1" }, { key: "b", state: "started", deliveryId: "d2" }, { key: "c", state: "queued" }], deliveries: [{ id: "d1", state: "delivering" }, { id: "d2", state: "started" }, { id: "d0", state: "replied" }] }), { mode: 0o600 });
    assert.equal((await m.settle()).channels, 4);
    for (const file of ["host.json", "host-telegram.json"]) {
      const host = JSON.parse(fs.readFileSync(path.join(m.paths.channelsDir, file), "utf8"));
      assert.deepEqual([host.records.map(({ state }) => state), host.deliveries.map(({ state }) => state), host.cursors], [["failed", "failed", "queued"], ["failed", "failed", "replied"], { slack: 4 }]);
    }
  });

  it("a message a fallback model answered since isn't sent to it again", async () => {
    const m = machine();
    const model = (name) => ({ instanceId: "claude-bots", model: name });
    const at = Date.now();
    const entry = (messageId, retryMessageId) => ({ botId: "chief", threadId: `chat-${messageId}`, messageId, retryMessageId, retryCommandId: `${retryMessageId}:c`, from: model("a"), to: model("b"), reason: "usage-limit", cause: "usage-limit", at, until: null, backAt: null });
    recordFallbackSwitch(m.paths, entry("since", "not-in-the-copy"));
    recordFallbackSwitch(m.paths, entry("before", "first"));
    await m.settle();
    assert.deepEqual(readFallbackLedger(m.paths).switches.map(({ messageId, backAt }) => [messageId, backAt !== null]).toSorted(), [["before", false], ["since", true]]);
  });

  it("the sweep of deleted chats forgets the ones the copy doesn't know", async () => {
    const m = machine();
    const file = path.join(m.paths.controlDir, "chat-sweep.json");
    fs.writeFileSync(file, JSON.stringify({ version: 1, bots: { chief: { chats: { "chat-1": { sessions: [] }, "made-since": { sessions: [] } } } } }));
    await m.settle();
    assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, "utf8")).bots.chief.chats), ["chat-1"]);
  });

  it("settled twice (a power cut between) says the same and changes nothing more", async () => {
    const m = machine();
    m.both((file) => put(file, "runs", { run_id: "queued", ordinal: 1, status: "queued" }));
    await m.settle();
    const [after] = rows(m.copy, `SELECT payload_json FROM ${P}runs`);
    await m.settle();
    assert.deepEqual(rows(m.copy, `SELECT payload_json FROM ${P}runs`), [after]);
    assert.equal(fs.existsSync(`${m.copy}-wal`), false, "all of it in the one file");
  });
});

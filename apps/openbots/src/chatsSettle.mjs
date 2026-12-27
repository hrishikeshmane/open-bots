// Before a copy of the chats' database is put back (chatsCopy.mjs): nothing in it may happen a
// second time. What was open when it was made went on in the newer database since, and the
// launcher's own records (handoffs, group chats, Slack and Telegram, fallback models) are of now, so
// they name messages and runs the copy doesn't have. Here everything open is closed, a routine takes
// up where the newer database left it or comes back paused, and a sign-in ended since stays ended.
// All of it before the server first opens the copy, so it never answers with any of it undone.
//
// Written into the server's own tables, as its own recovery at a start writes them; tried against
// the servers that refuse a newer database. One change (a transaction): cut off, it is done again.
import * as fs from "node:fs";
import * as path from "node:path";

import { readChannelsJson, SURFACES, writeChannelsJson } from "./channels/config.mjs";
import { HOST_FILE } from "./channels/hostFiles.mjs";
import { surfaceFile } from "./channels/journal.mjs";
import { GuardError } from "./control/fsguard.mjs";
import { loadHandoffsKit, readLedger, writeLedger } from "./control/handoffs.mjs";
import { appendRoomLog, installId, listRoomSlugs, newRoomMessageId, readRoom, writeRoomState } from "./control/roomStore.mjs";
import { FallbackLedgerError, markFallbackBack, readFallbackLedger } from "./limits/fallbackLedger.mjs";
import { writeWhole } from "./pidFile.mjs";
import { openDatabase } from "./sqlite.mjs";

const NOT_SENT = "OpenBots went back to an earlier copy of your chats";
/** Past every event the newer database can have when that can't be read. */
const FAR_AHEAD = 1_000_000_000;

/** What the newer database says of sign-ins, routines and deletions, or null when it can't be read (then none of them is trusted). */
function readNewer(file) {
  let database;
  try {
    database = openDatabase(file, { readOnly: true });
    const all = (sql) => database.prepare(sql).all();
    return {
      sessions: new Set(all("SELECT session_id AS id FROM auth_sessions WHERE revoked_at IS NULL").map((row) => row.id)),
      links: new Set(all("SELECT id FROM auth_pairing_links WHERE revoked_at IS NULL AND consumed_at IS NULL").map((row) => row.id)),
      devices: new Set(all("SELECT proof_key_thumbprint AS id FROM auth_connect_devices").map((row) => row.id)),
      routines: new Map(all("SELECT * FROM scheduled_tasks").map((row) => [row.task_id, row])),
      threads: all("SELECT thread_id AS id, deleted_at AS at, runtime_mode AS mode FROM orchestration_v2_projection_threads"),
      projects: new Map(all("SELECT project_id AS id, deleted_at AS at FROM projection_projects WHERE deleted_at IS NOT NULL").map((row) => [row.id, row.at])),
      sequence: database.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'orchestration_events'").get()?.seq ?? 0,
    };
  } catch {
    return null;
  } finally {
    database?.close();
  }
}

/** Sign-ins and pairing links ended or used since end again; all of them when the newer database can't say. */
function settleSignIns(database, newer, now) {
  let ended = 0;
  const end = (table, id, open, kept) => {
    for (const row of database.prepare(`SELECT ${id} AS id FROM ${table} WHERE ${open}`).all()) {
      if (kept?.has(row.id)) continue;
      if (table === "auth_connect_devices") database.prepare(`DELETE FROM ${table} WHERE ${id} = ?`).run(row.id);
      else database.prepare(`UPDATE ${table} SET revoked_at = ? WHERE ${id} = ?`).run(now, row.id);
      ended += 1;
    }
  };
  end("auth_sessions", "session_id", "revoked_at IS NULL", newer?.sessions);
  end("auth_pairing_links", "id", "revoked_at IS NULL AND consumed_at IS NULL", newer?.links);
  end("auth_connect_devices", "proof_key_thumbprint", "1", newer?.devices);
  return ended;
}

/** What a run of a routine writes; every other column is a setting, one a newer server added too. */
const RUN_COLUMN = /^(enabled|next_run_at|updated_at|run_count|last_run_\w+|pending_outcome_\w+)$/;

/** A routine's clock comes from the newer database; one that was changed, deleted or running since is paused. The paused ones' names. */
function settleRoutines(database, newer, now) {
  const paused = [];
  const columns = database.prepare("PRAGMA table_info(scheduled_tasks)").all().map((column) => column.name);
  const settings = columns.filter((column) => !RUN_COLUMN.test(column));
  const runs = columns.filter((column) => RUN_COLUMN.test(column));
  const asRun = database.prepare(`UPDATE scheduled_tasks SET ${runs.map((column) => `${column} = ?`).join(", ")} WHERE task_id = ?`);
  const pause = database.prepare("UPDATE scheduled_tasks SET enabled = 0, next_run_at = NULL, last_run_status = CASE last_run_status WHEN 'running' THEN 'failed' ELSE last_run_status END, updated_at = ? WHERE task_id = ?");
  for (const row of database.prepare("SELECT * FROM scheduled_tasks").all()) {
    const since = newer?.routines.get(row.task_id);
    const same = since !== undefined && since.last_run_status !== "running" && [...settings, ...runs].every((column) => column in since) && settings.every((column) => since[column] === row[column]);
    if (same) asRun.run(...runs.map((column) => since[column]), row.task_id);
    else {
      pause.run(now, row.task_id);
      if (row.enabled === 1) paused.push(row.title);
    }
  }
  // Nothing waits for its chat's answer any more.
  database.exec(`UPDATE scheduled_tasks SET pending_outcome_thread_id = NULL, pending_outcome_message_id = NULL${runs.includes("last_run_queued") ? ", last_run_queued = 0" : ""}`);
  // An event that waited for its routine has had its run.
  database.exec("DELETE FROM scheduled_task_webhook_pending");
  return paused;
}

/** Every run, queued message, question and approval that was open is closed: `{ messages, questions }`. */
function closeOpen(database, now) {
  const table = (name) => `orchestration_v2_projection_${name}`;
  const count = (sql) => database.prepare(sql).get().n;
  const active = "status IN ('preparing', 'queued', 'starting', 'pending', 'running', 'waiting')";
  const messages = count(`SELECT COUNT(*) AS n FROM ${table("runs")} WHERE ${active}`);
  const questions = count(`SELECT COUNT(*) AS n FROM ${table("runtime_requests")} WHERE status = 'pending'`);
  const cancel = (name, { columns = "", ended = "completedAt", also = "" }) =>
    database.prepare(`UPDATE ${table(name)} SET status = 'cancelled'${columns}, payload_json = json_set(payload_json, '$.status', 'cancelled', '$.${ended}', @now${also}) WHERE ${active}`).run({ now });
  cancel("runs", { columns: ", completed_at = @now", also: ", '$.queuePosition', NULL" });
  cancel("run_attempts", {});
  cancel("nodes", { columns: ", completed_at = @now" });
  cancel("provider_turns", { columns: ", completed_at = @now" });
  cancel("runtime_requests", { columns: ", resolved_at = @now", ended: "resolvedAt" });
  cancel("subagents", { columns: ", completed_at = @now, updated_at = @now", also: ", '$.updatedAt', @now" });
  database.exec(`UPDATE ${table("turn_items")} SET payload_json = json_set(payload_json, '$.secretStatus', 'cancelled') WHERE type = 'secret_request' AND json_extract(payload_json, '$.secretStatus') = 'pending'`);
  database.exec(`UPDATE ${table("turn_items")} SET payload_json = json_set(payload_json, '$.streaming', json('false')) WHERE ${active} AND json_type(payload_json, '$.streaming') = 'true'`);
  cancel("turn_items", { columns: ", updated_at = @now", also: ", '$.updatedAt', @now" });
  database.exec(`UPDATE ${table("messages")} SET streaming = 0, payload_json = json_set(payload_json, '$.streaming', json('false')) WHERE streaming = 1`);
  // A helper's answer that its Bot had not been given would start that Bot again.
  database.exec(`UPDATE ${table("subagents")} SET completion_delivery_state = 'disposed', payload_json = json_set(payload_json, '$.completionDelivery', json('{"state":"disposed","observedByRunId":null}'))
    WHERE origin = 'app_owned' AND COALESCE(json_extract(payload_json, '$.completionDelivery.state'), 'pending') IN ('pending', 'claimed')`);
  database.exec(`UPDATE ${table("runs")} SET payload_json = json_set(payload_json, '$.delegatedCompletion.disposition', 'disposed', '$.delegatedCompletion.delivery', NULL) WHERE json_type(payload_json, '$.delegatedCompletion') = 'object'`);
  // A chat that hit the plan's limit would say "Continue where you left off." once it resets: it did.
  const limited = database.prepare(`SELECT item.thread_id AS chat, item.run_id AS run, json_extract(item.payload_json, '$.failure.resetAt') AS resets FROM ${table("turn_items")} item JOIN ${table("runs")} run ON run.run_id = item.run_id
    WHERE item.type = 'error' AND json_extract(item.payload_json, '$.failure.class') = 'usage_limit' AND json_extract(item.payload_json, '$.failure.resetAt') IS NOT NULL ORDER BY run.completed_at, run.ordinal, item.updated_at`);
  const notAgain = database.prepare(`UPDATE ${table("threads")} SET payload_json = json_set(payload_json, '$.limitRecovery', json(?)) WHERE thread_id = ?`);
  for (const { chat, run, resets } of limited.all()) notAgain.run(JSON.stringify({ runId: run, resetAt: resets, autoResume: false }), chat);
  // What the server had still to do for its chats, it did.
  database.prepare("UPDATE orchestration_v2_effect_outbox SET status = 'cancelled', lease_owner = NULL, completed_at = @now, updated_at = @now, last_error = @why WHERE status IN ('pending', 'running')").run({ now, why: NOT_SENT });
  database.exec("DELETE FROM pending_settle_scripts");
  return { messages, questions };
}

/** A chat or Bot deleted since is deleted here too (`keep`: the chats a group chat still needs), and a chat may do what it may do now. */
function carryChats(database, newer, keep) {
  const thread = database.prepare("UPDATE orchestration_v2_projection_threads SET deleted_at = @at, payload_json = json_set(payload_json, '$.deletedAt', @at) WHERE thread_id = @id AND deleted_at IS NULL");
  const mode = database.prepare("UPDATE orchestration_v2_projection_threads SET runtime_mode = @mode, payload_json = json_set(payload_json, '$.runtimeMode', @mode) WHERE thread_id = @id AND runtime_mode <> @mode");
  for (const { id, at, mode: now } of newer?.threads ?? []) {
    if (at !== null && !keep.has(id)) thread.run({ id, at });
    mode.run({ id, mode: now });
  }
  const project = database.prepare("UPDATE projection_projects SET deleted_at = ? WHERE project_id = ? AND deleted_at IS NULL");
  for (const [id, at] of newer?.projects ?? []) project.run(at, id);
}

/**
 * New events are numbered after every one the newer database had, and the history before counts as
 * trimmed: an open tab that was further along reads its chats again instead of missing what comes.
 */
function moveOn(database, newer, now) {
  const last = database.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'orchestration_events'").get()?.seq ?? 0;
  const next = Math.max(last, newer === null ? last + FAR_AHEAD : newer.sequence);
  database.prepare("DELETE FROM sqlite_sequence WHERE name = 'orchestration_events'").run();
  database.prepare("INSERT INTO sqlite_sequence (name, seq) VALUES ('orchestration_events', ?)").run(next);
  database
    .prepare("INSERT INTO orchestration_v2_projection_metadata (projection_name, schema_version, last_sequence, updated_at) VALUES ('event-log-pruned-through', 2, @next, @now) ON CONFLICT (projection_name) DO UPDATE SET last_sequence = @next, updated_at = @now")
    .run({ next, now });
}

// ---- the launcher's own records ---------------------------------------------------------------------

/** Handoffs on their way, or answered in a chat that may not be there: stopped, never sent again. The number. */
async function settleHandoffs(paths, now) {
  const kit = await loadHandoffsKit();
  const ledger = readLedger(paths, { problemOf: kit.handoffRecordProblem });
  if (ledger.status !== "ok") return 0;
  const closed = { queued: "stopped", working: "stopped", "answer-queued": "kept" };
  const open = ledger.records.filter((record) => record.state in closed);
  if (open.length === 0) return 0;
  const records = ledger.records.map((record) => (record.state in closed ? { ...record, state: closed[record.state], reason: `${NOT_SENT}, so this wasn't sent again.`, updatedAt: now } : record));
  writeLedger(paths, records, { problemOf: kit.handoffRecordProblem, nowMs: Date.parse(now), openStates: kit.OPEN_HANDOFF_STATES, chats: ledger.chats ?? [] });
  return open.length;
}

/** Group chats: `{ stopped, keep }`: those with a message on its way stop, and each Bot's seat goes back to a chat the copy has. */
async function settleRooms(paths, database, now) {
  const here = database.prepare("SELECT 1 FROM orchestration_v2_projection_threads WHERE thread_id = ? AND deleted_at IS NULL");
  const keep = new Set();
  let stopped = 0;
  for (const slug of listRoomSlugs(paths)) {
    const { spec, state, problem } = await readRoom(paths, slug);
    if (problem) continue;
    const members = state.members.map((member) => {
      const chat = [member.memberThreadId, ...member.earlierThreads.toReversed()].find((id) => id !== null && here.get(id) !== undefined) ?? member.memberThreadId;
      if (chat !== null) keep.add(chat);
      return chat === member.memberThreadId ? member : { ...member, memberThreadId: chat };
    });
    const { router } = state;
    const rootId = router.chain?.rootId ?? router.queue[0]?.id ?? null;
    const moved = members.some((member, index) => member !== state.members[index]);
    if (rootId === null && !moved) continue;
    const quiet = rootId === null ? router : { ...router, state: "paused", pausedReason: "stopped", queue: [], chain: null };
    await writeRoomState(paths, slug, { ...state, members, router: quiet, updatedAt: now });
    if (rootId === null) continue;
    stopped += 1;
    await appendRoomLog(paths, slug, [
      { v: 1, id: newRoomMessageId(Date.parse(now)), room: spec.slug, kind: "event", author: { kind: "system" }, createdAt: now, text: `Stopped: ${NOT_SENT}. Write again to go on.`, mentions: [], causation: { rootId, round: 0 }, event: { code: "stopped" } },
    ]);
  }
  return { stopped, keep };
}

/** Slack and Telegram messages given to a Bot and not finished: closed, never given again. The number. */
function settleChannels(paths, now) {
  let closed = 0;
  for (const surface of SURFACES) {
    const file = surfaceFile(HOST_FILE, surface);
    let host;
    try {
      host = readChannelsJson(paths, [file]);
    } catch (error) {
      // A damaged one delivers nothing until it is fixed.
      if (error instanceof GuardError) continue;
      throw error;
    }
    const open = new Set((Array.isArray(host?.deliveries) ? host.deliveries : []).filter((entry) => ["delivering", "started"].includes(entry.state)).map((entry) => entry.id));
    if (open.size === 0) continue;
    const records = (host.records ?? []).map((record) => (open.has(record.deliveryId) ? { ...record, state: "failed" } : record));
    writeChannelsJson(paths, [file], { ...host, records, deliveries: host.deliveries.map((entry) => (open.has(entry.id) ? { ...entry, state: "failed", endedAt: now } : entry)) });
    closed += open.size;
  }
  return closed;
}

/** A message a fallback model answered, where that answer is in the newer database only: not sent to it again. */
function settleFallbacks(paths, database, now) {
  let ledger;
  try {
    ledger = readFallbackLedger(paths);
  } catch (error) {
    if (error instanceof FallbackLedgerError) return;
    throw error;
  }
  const here = database.prepare("SELECT 1 FROM orchestration_v2_projection_messages WHERE message_id = ?");
  for (const entry of ledger.switches) if (entry.backAt === null && here.get(entry.retryMessageId) === undefined) markFallbackBack(paths, entry.threadId, entry.messageId, { now: Date.parse(now) });
}

/** The sweep of deleted chats' files removes nothing for a Bot while a chat it knows is missing: it forgets those. */
function settleSweep(paths, database) {
  const file = path.join(paths.controlDir, "chat-sweep.json");
  let sweep;
  try {
    sweep = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return; // none, or damaged: the sweeper starts over
  }
  const here = database.prepare("SELECT 1 FROM orchestration_v2_projection_threads WHERE thread_id = ?");
  for (const bot of Object.values(sweep?.bots ?? {})) for (const id of Object.keys(bot?.chats ?? {})) if (here.get(id) === undefined) delete bot.chats[id];
  writeWhole(file, `${JSON.stringify(sweep)}\n`);
}

/**
 * Settles the copy at `copy` against the database it replaces (`newer`) and the launcher's records
 * under `paths` (control/config.mjs controlPaths). What was closed: `{ signIns, allSignIns, messages, questions,
 * routines: [names], handoffs, rooms, channels }`.
 */
export async function settleCopy(paths, { copy, newer: newerFile }) {
  const now = new Date().toISOString();
  const newer = readNewer(newerFile);
  const database = openDatabase(copy);
  try {
    const rooms = await settleRooms(paths, database, now);
    database.exec("PRAGMA synchronous = FULL; BEGIN IMMEDIATE");
    const signIns = settleSignIns(database, newer, now);
    const routines = settleRoutines(database, newer, now);
    const open = closeOpen(database, now);
    carryChats(database, newer, rooms.keep);
    moveOn(database, newer, now);
    database.exec("COMMIT");
    const handoffs = await settleHandoffs(paths, now);
    const channels = settleChannels(paths, now);
    settleFallbacks(paths, database, now);
    settleSweep(paths, database);
    // All of it in the one file that is moved into place.
    database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    return { signIns, allSignIns: newer === null, ...open, routines, handoffs, rooms: rooms.stopped, channels };
  } finally {
    database.close();
  }
}

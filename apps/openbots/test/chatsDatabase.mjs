// A chats' database for tests: the server's own tables, as 0.1.18 makes them (those the launcher
// writes when it puts a copy back), and rows with the fields those writes look at.
import * as fs from "node:fs";
import * as path from "node:path";

import { openDatabase } from "../src/sqlite.mjs";

const TABLES = [
  "CREATE TABLE \"effect_sql_migrations\" (migration_id integer PRIMARY KEY NOT NULL, created_at datetime NOT NULL DEFAULT current_timestamp, name VARCHAR(255) NOT NULL);",
  "CREATE TABLE auth_sessions (session_id TEXT PRIMARY KEY, subject TEXT NOT NULL, scopes TEXT NOT NULL, method TEXT NOT NULL, client_label TEXT, client_ip_address TEXT, client_user_agent TEXT, client_device_type TEXT NOT NULL DEFAULT 'unknown', client_os TEXT, client_browser TEXT, issued_at TEXT NOT NULL, expires_at TEXT NOT NULL, last_connected_at TEXT, revoked_at TEXT, client_surface TEXT, client_app_version TEXT, proof_key_thumbprint TEXT);",
  "CREATE TABLE auth_pairing_links (id TEXT PRIMARY KEY, credential TEXT NOT NULL UNIQUE, method TEXT NOT NULL, scopes TEXT NOT NULL, subject TEXT NOT NULL, label TEXT, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, consumed_at TEXT, revoked_at TEXT, proof_key_thumbprint TEXT, requires_connect_approval INTEGER NOT NULL DEFAULT 0, requested_client_json TEXT, connect_denied INTEGER NOT NULL DEFAULT 0);",
  "CREATE TABLE auth_connect_devices (proof_key_thumbprint TEXT PRIMARY KEY, client_json TEXT, approved_at TEXT NOT NULL);",
  "CREATE TABLE scheduled_tasks (task_id TEXT PRIMARY KEY, title TEXT NOT NULL, prompt TEXT NOT NULL, enabled INTEGER NOT NULL, schedule_json TEXT NOT NULL, project_id TEXT NOT NULL, thread_id TEXT, workspace_strategy_json TEXT NOT NULL, model_selection_json TEXT NOT NULL, runtime_mode TEXT NOT NULL, interaction_mode TEXT NOT NULL, created_by TEXT NOT NULL, creation_source TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, next_run_at TEXT, last_run_at TEXT, last_run_status TEXT NOT NULL, last_run_error TEXT, run_count INTEGER NOT NULL, webhook_token TEXT, webhook_secret TEXT, last_run_webhook_delivery_id TEXT, thread_mode TEXT NOT NULL DEFAULT 'new_thread', pending_outcome_thread_id TEXT, pending_outcome_message_id TEXT, gate_script TEXT, send_mode TEXT NOT NULL DEFAULT 'queue', last_run_queued INTEGER NOT NULL DEFAULT 0, created_from_json TEXT);",
  "CREATE TABLE scheduled_task_webhook_pending (delivery_id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES scheduled_tasks(task_id) ON DELETE CASCADE, coalesce_key TEXT NOT NULL, due_at INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'pending', task_json TEXT NOT NULL, request_json TEXT NOT NULL, delivery_ids_json TEXT NOT NULL);",
  "CREATE TABLE orchestration_events (sequence INTEGER PRIMARY KEY AUTOINCREMENT, event_id TEXT NOT NULL UNIQUE, aggregate_kind TEXT NOT NULL, stream_id TEXT NOT NULL, stream_version INTEGER NOT NULL, event_type TEXT NOT NULL, occurred_at TEXT NOT NULL, command_id TEXT, causation_event_id TEXT, correlation_id TEXT, actor_kind TEXT NOT NULL, payload_json TEXT NOT NULL, metadata_json TEXT NOT NULL, application_event_version INTEGER NOT NULL DEFAULT 1);",
  "CREATE TABLE projection_projects (project_id TEXT PRIMARY KEY, title TEXT NOT NULL, workspace_root TEXT NOT NULL, scripts_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT, default_model_selection_json TEXT, default_thread_env_mode TEXT, favicon_path TEXT, auto_pull INTEGER NOT NULL DEFAULT 0, project_icon_json TEXT, pinned_at TEXT, archived_at TEXT, has_custom_title INTEGER NOT NULL DEFAULT 0, tracked_folders_json TEXT NOT NULL DEFAULT '[]');",
  "CREATE TABLE pending_settle_scripts (thread_id TEXT PRIMARY KEY, settled_at TEXT NOT NULL);",
  "CREATE TABLE \"orchestration_v2_effect_outbox\" (effect_id TEXT PRIMARY KEY, command_id TEXT NOT NULL, thread_id TEXT NOT NULL, effect_type TEXT NOT NULL, payload_json TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('pending', 'running', 'succeeded', 'failed', 'cancelled')), attempt_count INTEGER NOT NULL DEFAULT 0, available_at TEXT NOT NULL, lease_owner TEXT, lease_expires_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, completed_at TEXT, last_error TEXT, deleted_thread_cleanup INTEGER NOT NULL DEFAULT 0);",
  "CREATE TABLE orchestration_v2_projection_metadata (projection_name TEXT PRIMARY KEY, schema_version INTEGER NOT NULL, last_sequence INTEGER NOT NULL, updated_at TEXT NOT NULL);",
  "CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT PRIMARY KEY, project_id TEXT NOT NULL, title TEXT NOT NULL, default_provider TEXT NOT NULL, runtime_mode TEXT NOT NULL, interaction_mode TEXT NOT NULL, active_provider_thread_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, archived_at TEXT, deleted_at TEXT, payload_json TEXT NOT NULL, provider_instance_id TEXT, fork_run_ids_json TEXT);",
  "CREATE TABLE orchestration_v2_projection_runs (run_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, ordinal INTEGER NOT NULL, provider TEXT NOT NULL, provider_thread_id TEXT, status TEXT NOT NULL, requested_at TEXT NOT NULL, completed_at TEXT, payload_json TEXT NOT NULL, provider_instance_id TEXT, model_anchor INTEGER NOT NULL DEFAULT 0);",
  "CREATE TABLE orchestration_v2_projection_run_attempts (attempt_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, run_id TEXT NOT NULL, attempt_ordinal INTEGER NOT NULL, root_node_id TEXT NOT NULL, provider TEXT NOT NULL, provider_thread_id TEXT NOT NULL, provider_turn_id TEXT, status TEXT NOT NULL, payload_json TEXT NOT NULL, provider_instance_id TEXT);",
  "CREATE TABLE orchestration_v2_projection_nodes (node_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, run_id TEXT, parent_node_id TEXT, root_node_id TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, provider_thread_id TEXT, provider_turn_id TEXT, runtime_request_id TEXT, checkpoint_scope_id TEXT, started_at TEXT, completed_at TEXT, payload_json TEXT NOT NULL);",
  "CREATE TABLE orchestration_v2_projection_provider_turns (provider_turn_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, provider_thread_id TEXT NOT NULL, node_id TEXT NOT NULL, run_attempt_id TEXT, ordinal INTEGER NOT NULL, status TEXT NOT NULL, started_at TEXT, completed_at TEXT, payload_json TEXT NOT NULL);",
  "CREATE TABLE orchestration_v2_projection_runtime_requests (runtime_request_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, node_id TEXT NOT NULL, provider_turn_id TEXT, kind TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL, resolved_at TEXT, payload_json TEXT NOT NULL);",
  "CREATE TABLE orchestration_v2_projection_subagents (subagent_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, run_id TEXT, parent_node_id TEXT NOT NULL, provider TEXT NOT NULL, provider_thread_id TEXT, child_thread_id TEXT, origin TEXT NOT NULL, status TEXT NOT NULL, started_at TEXT, completed_at TEXT, updated_at TEXT NOT NULL, payload_json TEXT NOT NULL, driver TEXT, provider_instance_id TEXT, completion_delivery_state TEXT);",
  "CREATE TABLE orchestration_v2_projection_turn_items (turn_item_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, run_id TEXT, node_id TEXT, provider_thread_id TEXT, provider_turn_id TEXT, parent_item_id TEXT, ordinal INTEGER NOT NULL, type TEXT NOT NULL, status TEXT NOT NULL, updated_at TEXT NOT NULL, payload_json TEXT NOT NULL, inline_work_output INTEGER NOT NULL DEFAULT 0);",
  "CREATE TABLE orchestration_v2_projection_messages (message_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, run_id TEXT, node_id TEXT, role TEXT NOT NULL, streaming INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, payload_json TEXT NOT NULL, search_text TEXT, cjk_bigrams TEXT);",
];

/** `npm run chats:check` runs chatsSettle.test.mjs on the tables the pinned server makes: a JSON list of their statements. */
const SCHEMA = process.env.OPEN_BOTS_TEST_CHATS_SCHEMA;
/** The tables above, by name. */
export const TABLE_NAMES = TABLES.map((sql) => /^CREATE TABLE "?(\w+)"? /.exec(sql)[1]);

export const databaseFile = (layout) => path.join(layout.t3Home, "userdata", "statev2.sqlite");

/** Makes the database at `file` with migrations up to `head`, one chat, and `say`ings in it. */
export function makeDatabase(file, { head, say = [] }) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const database = openDatabase(file);
  database.exec(`PRAGMA journal_mode = WAL; ${(SCHEMA ? JSON.parse(fs.readFileSync(SCHEMA, "utf8")) : TABLES).join("\n")}`);
  database.prepare("INSERT INTO effect_sql_migrations (migration_id, name) VALUES (?, 'made')").run(head);
  database.close();
  put(file, "threads", { thread_id: "chat-1", project_id: "project-1", runtime_mode: "approval-required" }, { id: "chat-1" });
  for (const text of say) addMessage(file, text);
}

const withDatabase = (file, body) => {
  const database = openDatabase(file);
  try {
    return body(database);
  } finally {
    database.close();
  }
};

/** One row of a projection table: every column it must have, `columns` over them, `payload` as its JSON. */
export function put(file, table, columns, payload = {}) {
  withDatabase(file, (database) => {
    const name = `orchestration_v2_projection_${table}`;
    const needed = Object.fromEntries(database.prepare(`PRAGMA table_info(${name})`).all().filter((column) => column.notnull === 1 && column.dflt_value === null).map((column) => [column.name, column.type === "INTEGER" ? 1 : "x"]));
    const row = { ...needed, thread_id: "chat-1", ...columns, payload_json: JSON.stringify({ ...("status" in columns ? { status: columns.status } : {}), ...payload }) };
    if (!database.prepare(`PRAGMA table_info(${name})`).all().some((column) => column.name === "thread_id")) delete row.thread_id;
    database.prepare(`INSERT INTO ${name} (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`).run(...Object.values(row));
  });
}

export const addMessage = (file, text) => put(file, "messages", { message_id: text, role: "user", streaming: 0 }, { text });
/** A server of a newer version changed the database. */
export const migrate = (file, head) => withDatabase(file, (database) => database.prepare("INSERT INTO effect_sql_migrations (migration_id, name) VALUES (?, 'newer')").run(head));
export const run = (file, sql, ...values) => withDatabase(file, (database) => database.prepare(sql).run(...values));
export const rows = (file, sql) => withDatabase(file, (database) => database.prepare(sql).all().map((row) => ({ ...row })));
export const messages = (file) => rows(file, "SELECT message_id AS id FROM orchestration_v2_projection_messages ORDER BY rowid").map((row) => row.id);
export const sound = (file) => rows(file, "PRAGMA integrity_check")[0].integrity_check === "ok";

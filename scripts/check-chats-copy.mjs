#!/usr/bin/env node
// Going back a version puts a copy of the chats' database back and closes what was open in it, in the
// server's own tables, by name (apps/openbots/src/chatsSettle.mjs). A server that renames one would
// leave a rollback with no version that starts. So on every bump, and in CI: the pinned server makes a
// database of its own, a copy of it is made and put back, and the settling's tests run on its tables.
//
//   npm run chats:check
//
// No port, no download (`npm run setup` or the bump installed the server); a scratch folder only.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { cleanEnv } from "../apps/openbots/src/env.mjs";
import { resolveLayout } from "../apps/openbots/src/paths.mjs";
import { resolveT3 } from "../apps/openbots/src/runtime.mjs";
import { openDatabase } from "../apps/openbots/src/sqlite.mjs";
import { TABLE_NAMES } from "../apps/openbots/test/chatsDatabase.mjs";
import { fail, log, repoRoot } from "./lib/common.mjs";

const scratch = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "openbots-chats-check-"));
process.on("exit", () => fs.rmSync(scratch, { recursive: true, force: true }));
const home = path.join(scratch, "home");
fs.mkdirSync(home);
const run = (what, command, args, options) => {
  const result = spawnSync(command, args, { encoding: "utf8", timeout: 120_000, ...options });
  if (result.status !== 0) fail(`${what}: ${`${result.stdout ?? ""}${result.stderr ?? ""}`.trim().slice(-3000) || result.error?.message}`);
  return result.stdout;
};

const server = resolveT3(resolveLayout({ dev: true }), log);
// Its own command line makes the database, with every migration it has and one sign-in.
run("the pinned server made no database", server.command, ["auth", "session", "issue", "--json", "--base-dir", home], { cwd: home, env: cleanEnv({ ...server.env, HOME: home, T3CODE_TELEMETRY_ENABLED: "false" }) });
const database = path.join(home, "userdata", "statev2.sqlite");

const said = run("a copy of its database, or putting it back, failed", process.execPath, [path.join(repoRoot, "scripts", "lib", "chatsTrial.mjs"), "--launcher", path.join(repoRoot, "apps", "openbots"), "--database", database]);
log(`the chats' copy and restore on the server ${server.version}'s own database: ${said.trim()}`);

const opened = openDatabase(database, { readOnly: true });
const made = new Map(opened.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table'").all().map((row) => [row.name, row.sql]));
opened.close();
const gone = TABLE_NAMES.filter((name) => !made.has(name));
if (gone.length > 0) fail(`the server ${server.version} has no table ${gone.join(", ")}: chatsSettle.mjs writes them, so follow what the server did with them`);
const schema = path.join(scratch, "schema.json");
fs.writeFileSync(schema, JSON.stringify(TABLE_NAMES.map((name) => `${made.get(name)};`)));
run("what a restore closes (chatsSettle.mjs) doesn't fit its tables", process.execPath, ["--import", "./test/standInPath.mjs", "--test", "test/chatsSettle.test.mjs"], { cwd: path.join(repoRoot, "apps", "openbots"), env: { ...process.env, OPEN_BOTS_TEST_CHATS_SCHEMA: schema } });
log(`the tests of what a restore closes pass on the server ${server.version}'s tables`);

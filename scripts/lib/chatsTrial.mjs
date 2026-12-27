// The copy of the chats' database and its restore (apps/openbots/src/chatsCopy.mjs), tried on a
// database a real server made, by whichever program runs this file: Node here
// (scripts/check-chats-copy.mjs), the packaged app's own binary in apps/desktop/scripts/launchCheck.mjs.
//
//   node scripts/lib/chatsTrial.mjs --launcher <a folder with the launcher's src/> --database <statev2.sqlite>
//
// The database is only read. Prints one line of JSON, `{ ok, … }`; exit 0 only when every step did
// what it must.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { launcher: { type: "string" }, database: { type: "string" } } });
const from = (file) => import(pathToFileURL(path.join(path.resolve(values.launcher), "src", file)).href);
const { beforeStart, noteRan, orderRestore, readCopy, setAside } = await from("chatsCopy.mjs");
const { settleCopy } = await from("chatsSettle.mjs");
const { controlPaths } = await from("control/config.mjs");
const { resolveLayout } = await from("paths.mjs");
const { openDatabase } = await from("sqlite.mjs");

// Two made-up servers, both of the kind that refuses a newer one's database.
const [OLDER, NEWER] = ["1000.0.0", "1000.0.1"];
const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "openbots-chats-trial-"));
const steps = {};
try {
  const layout = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: path.join(root, "state") } });
  const live = path.join(layout.t3Home, "userdata", "statev2.sqlite");
  fs.mkdirSync(path.dirname(live), { recursive: true });
  const using = (file, body, options) => {
    const database = openDatabase(file, options);
    try {
      return body(database);
    } finally {
      database.close();
    }
  };
  using(values.database, (database) => database.prepare("VACUUM INTO ?").run(live), { readOnly: true });
  const signedIn = (file) => using(file, (database) => database.prepare("SELECT COUNT(*) AS n FROM auth_sessions WHERE revoked_at IS NULL").get().n);
  const head = (file) => using(file, (database) => database.prepare("SELECT MAX(migration_id) AS n FROM effect_sql_migrations").get().n);
  const sound = (file) => using(file, (database) => database.prepare("PRAGMA integrity_check").get().integrity_check === "ok");
  const start = (server) => beforeStart(layout, server, { words: { cannotOpen: () => "too new", noRoom: () => "no room", cannotRead: ({ problem }) => problem }, settle: (files) => settleCopy(controlPaths(layout), files) });
  const before = { head: head(live), signedIn: signedIn(live) };
  noteRan(layout, OLDER);
  steps.copied = (await start(NEWER)).copied === true && readCopy(layout)?.head === before.head;
  using(live, (database) => {
    database.prepare("INSERT INTO effect_sql_migrations (migration_id, name) VALUES (?, 'later')").run(before.head + 1);
    database.prepare("UPDATE auth_sessions SET revoked_at = '2026-01-01T00:00:00.000Z'").run();
  });
  noteRan(layout, NEWER);
  steps.refused = await start(OLDER).then(() => false, (error) => error.word === "CHATS_TOO_NEW");
  orderRestore(layout, OLDER);
  steps.restored = (await start(OLDER)).restored !== null && head(live) === before.head && sound(live);
  steps.keptNewer = setAside(layout).length === 1 && head(path.join(setAside(layout)[0].dir, "statev2.sqlite")) === before.head + 1;
  // Whoever signed out since the copy is out; one sign-in at least, or this says nothing.
  steps.signedOut = before.signedIn > 0 && signedIn(live) === 0;
} catch (error) {
  steps.error = String(error?.message ?? error);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
const ok = steps.error === undefined && Object.values(steps).every(Boolean);
console.log(JSON.stringify({ ok, runtime: process.versions.electron ? `Electron ${process.versions.electron}` : `Node ${process.versions.node}`, sqlite: process.versions.sqlite ?? null, ...steps }));
process.exitCode = ok ? 0 : 1;

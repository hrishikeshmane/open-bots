// The commands around the copy of the chats (chatsCopy.mjs), as a person or a service runs them: two
// OpenBots, one with a newer chat server, on one state folder. Stand-in servers that change the
// database, refuse a newer one, hold the server's lock and say who is signed in when they first answer.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import * as path from "node:path";
import { text } from "node:stream/consumers";
import { describe, it } from "node:test";

import { chatsPaths, noteRan, orderRestore, readCopy, readOrder, roomFor, setAside } from "../src/chatsCopy.mjs";
import { mayRestore } from "../src/cli/install.mjs";
import { writeAppsOff } from "../src/control/executor.mjs";
import { appPaths, COMPLETE_FILE, currentVersion, switchCurrent } from "../src/install.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { installRuntime } from "../src/runtime.mjs";
import { readPin, serverArchivePin } from "../src/serverFetch.mjs";
import { runUpdate } from "../src/update.mjs";
import { addMessage, databaseFile, makeDatabase, messages, migrate, run } from "./chatsDatabase.mjs";
import { freePorts } from "./freePorts.mjs";
import { scratchDir } from "./scratch.mjs";
import { baseEnv } from "./standInServer.mjs";
import { until } from "./until.mjs";

const APP = path.resolve(import.meta.dirname, "..");
const REPO = path.resolve(APP, "..", "..");
const A = { tag: "v0.1.18", head: 185 };
const B = { tag: "v0.1.19", head: 187 };

/** A launcher of its own whose pinned server is `tag`'s, as another release of OpenBots is. */
function launcher(base, { tag }) {
  const root = path.join(base, tag);
  fs.mkdirSync(path.join(root, "apps", "openbots"), { recursive: true });
  for (const name of ["bin", "src", "package.json"]) fs.cpSync(path.join(APP, name), path.join(root, "apps", "openbots", name), { recursive: true });
  for (const name of ["packages", "vendor", "executor-pin.json", "package.json"]) fs.symlinkSync(path.join(REPO, name), path.join(root, name));
  fs.writeFileSync(path.join(root, "t3-pin.json"), JSON.stringify({ ...readPin(), tag }));
  return path.join(root, "apps", "openbots", "bin", "openbots.mjs");
}

const serverText = ({ tag, head }, notes) => `
if (process.argv.includes("--version")) { console.log(${JSON.stringify(tag.slice(1))}); process.exit(0); }
const fs = require("node:fs");
const { DatabaseSync } = require("node:sqlite");
const at = (name) => process.argv[process.argv.indexOf(name) + 1];
const data = at("--base-dir") + "/userdata";
fs.appendFileSync(${JSON.stringify(notes)}, ${JSON.stringify(tag)} + " " + process.argv.slice(2, 5).join(" ") + "\\n");
const database = new DatabaseSync(data + "/statev2.sqlite");
const max = () => database.prepare("SELECT MAX(migration_id) AS head FROM effect_sql_migrations").get().head;
if (max() > ${head}) { console.error("this server does not support the database's migrations"); process.exit(1); }
if (process.argv[2] === "auth") { console.log(JSON.stringify({ credential: "stand-in" })); process.exit(0); }
const lock = new DatabaseSync(data + "/server-owner.sqlite");
lock.exec("BEGIN EXCLUSIVE");
let up = false;
const signedIn = database.prepare("SELECT session_id FROM auth_sessions WHERE revoked_at IS NULL").all().map((row) => row.session_id);
require("node:http").createServer((request, response) => {
  response.writeHead(up ? 200 : 503, { "content-type": "application/json" });
  response.end(JSON.stringify(up ? { environmentId: "stand-in", serverVersion: ${JSON.stringify(tag.slice(1))}, capabilities: {} } : { status: "starting", migration: { current: max(), total: ${head} } }));
  if (up) fs.appendFileSync(${JSON.stringify(notes)}, "answered with signed in: " + signedIn.join(",") + "\\n");
}).listen(Number(at("--port")), "127.0.0.1", () => {
  const next = () => {
    if (max() >= ${head}) return void (up = true);
    database.prepare("INSERT INTO effect_sql_migrations (migration_id, name) VALUES (?, 'stand-in')").run(max() + 1);
    setTimeout(next, 50);
  };
  next();
});
`;

/** The state folder with a chat in it that \`A\` made, both servers installed; `openbots(which, ...args)`. */
async function machine() {
  const base = fs.realpathSync(scratchDir("openbots-chats-start-"));
  const state = path.join(base, "state");
  const layout = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: state } });
  const controlDir = path.join(state, "control");
  fs.mkdirSync(controlDir, { recursive: true, mode: 0o700 });
  writeAppsOff({ controlDir }, "the launcher's tests");
  const notes = path.join(base, "servers.txt");
  fs.writeFileSync(notes, "");
  const bins = new Map();
  for (const which of [A, B]) {
    bins.set(which, launcher(base, which));
    const pkgDir = path.join(base, `server-${which.tag}`);
    fs.mkdirSync(pkgDir);
    fs.writeFileSync(path.join(pkgDir, "server.cjs"), serverText(which, notes));
    fs.writeFileSync(path.join(pkgDir, "t3"), `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} --disable-warning=ExperimentalWarning ${JSON.stringify(path.join(pkgDir, "server.cjs"))} "$@"\n`, { mode: 0o755 });
    installRuntime({ layout: { runtimeDir: path.join(state, "runtime") }, pkgDir, version: which.tag.slice(1), compat: false, glibc: null, sha256: serverArchivePin(readPin()).sha256 });
  }
  const file = databaseFile(layout);
  makeDatabase(file, { head: A.head, say: ["first"] });
  noteRan(layout, "0.1.18", "0.7.0");
  // How much is free, as a test says: read by the launcher in place of the disk's own answer.
  const room = path.join(base, "free.txt");
  const disk = path.join(base, "disk.mjs");
  fs.writeFileSync(disk, `import fs from "node:fs"; import { syncBuiltinESMExports } from "node:module"; const real = fs.statfsSync; fs.statfsSync = (dir, options) => { const stats = real(dir, options); try { return { ...stats, bavail: Number(fs.readFileSync(${JSON.stringify(room)}, "utf8")), bsize: 1 }; } catch { return stats; } }; syncBuiltinESMExports();`);
  const [t3, web, control] = await freePorts(3);
  const env = { ...baseEnv(), OPEN_BOTS_HOME: state, XDG_CACHE_HOME: path.join(base, "cache"), OPEN_BOTS_CACHE_DIR: "", OPEN_BOTS_DEV_DIR: path.join(base, "dev"), OPEN_BOTS_GLIBC_COMPAT: "0", OPEN_BOTS_SERVER_PORT: `${t3}`, OPEN_BOTS_WEB_PORT: `${web}`, OPEN_BOTS_CONTROL_PORT: `${control}`, NODE_OPTIONS: `--import=${disk}` };
  const begin = (which, ...args) => {
    const child = spawn(process.execPath, [bins.get(which), ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
    const it = { child, stdout: "", stderr: "" };
    child.stdout.on("data", (chunk) => (it.stdout += chunk));
    child.stderr.on("data", (chunk) => (it.stderr += chunk));
    it.exited = new Promise((resolve) => child.once("close", (status) => resolve({ status, stdout: it.stdout, stderr: it.stderr })));
    return it;
  };
  const openbots = (which, ...args) => begin(which, ...args).exited;
  return {
    layout, file, begin, openbots,
    freeBytes: (bytes) => (bytes === null ? fs.rmSync(room, { force: true }) : fs.writeFileSync(room, `${bytes}`)),
    listsLocally: (which) => {
      const pairing = path.join(path.dirname(bins.get(which)), "..", "src", "cli", "pairing.mjs");
      const child = spawn(process.execPath, ["--input-type=module", "-e", `const { sessionListedLocally } = await import(${JSON.stringify(pairing)}); process.stdout.write(String(sessionListedLocally({ layout: ${JSON.stringify(layout)}, say() {} }, "none")));`], { env, stdio: ["ignore", "pipe", "inherit"] });
      return text(child.stdout);
    },
    served: () => fs.readFileSync(notes, "utf8").trim().split("\n"),
    async start(which) {
      const result = await openbots(which, "start", "--no-web", "--quiet");
      assert.equal(result.status, 0, result.stdout + result.stderr);
      return result.stdout;
    },
    stop: () => openbots(B, "stop"),
  };
}
const contents = (m) => [fs.readFileSync(m.file), fs.readFileSync(readCopy(m.layout).file)];

describe("starting a newer OpenBots, and going back", { concurrency: 4 }, () => {
  it("copies first, says so; an older one then stops before it touches anything, whichever way it is started", async () => {
    const m = await machine();
    try {
      // Another command of the newer one, before its first start: its server's own CLI would change the database.
      const early = await m.openbots(B, "sessions");
      assert.match(early.stderr, /hasn't started since the update yet/);
      // The same where a listener can't be told apart (a Mac), so the server's CLI is asked for a sign-in.
      assert.equal(await m.listsLocally(B), "true");
      assert.deepEqual([m.served(), readCopy(m.layout)], [[""], null]);
      assert.match(await m.start(B), /changes your chats' database: copying it first, so you can go back/);
      assert.deepEqual([readCopy(m.layout).head, messages(readCopy(m.layout).file)], [A.head, ["first"]]);
      // A restart by the older one leaves the newer one running.
      const pid = fs.readFileSync(path.join(m.layout.runDir, "supervisor.pid"), "utf8");
      const refused = await m.openbots(A, "restart");
      assert.match(refused.stderr, /changed by a newer OpenBots, and .* can't open them\. `openbots update \S+` starts that one again/);
      assert.match(refused.stderr, /\(CHATS_TOO_NEW\)/);
      assert.equal(fs.readFileSync(path.join(m.layout.runDir, "supervisor.pid"), "utf8"), pid);
      await m.stop();
      const before = contents(m);
      for (const args of [["start", "--no-web"], ["start", "--quiet", "--from-service"]]) assert.equal((await m.openbots(A, ...args)).status, 1, args.join(" "));
      assert.match((await m.openbots(A, "status")).stdout, /! your chats were changed by a newer OpenBots/);
      // cron's watchdog: nothing more is tried, or logged, every few minutes.
      const watchdog = await m.openbots(A, "start", "--if-stopped", "--quiet", "--from-service");
      assert.deepEqual([watchdog.status, watchdog.stderr], [0, ""]);
      assert.deepEqual(contents(m), before);
      assert.ok(!m.served().some((line) => line.startsWith(A.tag)), "its server never ran");
    } finally {
      await m.stop();
    }
  });

  it("a restore: the chats are back, who signed out since is out at the server's first answer, and it is told once", async () => {
    const m = await machine();
    try {
      for (const id of ["stays", "signed out since"]) run(m.file, "INSERT INTO auth_sessions (session_id, subject, scopes, method, issued_at, expires_at) VALUES (?, 'x', '[]', 'browser', '', '2099')", id);
      await m.start(B);
      await m.stop();
      addMessage(m.file, "since");
      run(m.file, "UPDATE auth_sessions SET revoked_at = '2026' WHERE session_id = 'signed out since'");
      orderRestore(m.layout, "0.1.18");
      const said = await m.start(A);
      assert.match(said, /putting your chats back/);
      assert.match(said, /your chats are back as they were on .*\. Messages, routines and sign-ins since then are not in them/);
      assert.equal(m.served().find((line) => line.startsWith("answered") && !line.includes("signed out since")), "answered with signed in: stays");
      assert.equal(m.served().slice(m.served().findIndex((line) => line.startsWith(A.tag))).some((line) => line.includes("signed out since")), false);
      assert.deepEqual([messages(m.file), messages(path.join(setAside(m.layout)[0].dir, "statev2.sqlite"))], [["first"], ["first", "since"]]);
      assert.match((await m.openbots(A, "status")).stdout, /the newer chats from before you went back .* are kept in .*OpenBots never deletes them/);
      await m.stop();
      assert.doesNotMatch(await m.start(A), /your chats are back/);
      const reset = await m.openbots(A, "reset", "--confirm", m.layout.t3Home);
      assert.equal(reset.status, 0, reset.stderr);
      assert.deepEqual(fs.readdirSync(chatsPaths(m.layout).controlDir).filter((name) => name.startsWith("chats-")), []);
    } finally {
      await m.stop();
    }
  });

  it("too little room: `setup --check` and `start` say how much, and the version to go back to", async () => {
    const m = await machine();
    m.freeBytes(300 * 1024 * 1024);
    fs.mkdirSync(path.join(m.layout.root, "config"), { recursive: true });
    fs.writeFileSync(path.join(m.layout.root, "config", "install.json"), JSON.stringify({ version: "0.8.0", previous: "0.7.0" }));
    m.freeBytes(200 * 1024 * 1024);
    for (const args of [["setup", "--check"], ["start", "--no-web"]]) {
      const refused = await m.openbots(B, ...args);
      assert.equal(refused.status, 1, args.join(" "));
      assert.match(refused.stderr, /needs 25\d MB free on the disk holding \S+, and 200 MB is: free up \d+ MB more, or go back to the version before with `openbots update 0\.\d\.0`/);
      assert.match(refused.stderr, /\(DISK_FULL\)/);
    }
    // Just short of a whole copy: some disks need less for one, and `status` writes nothing to find out.
    m.freeBytes(roomFor(m.layout, "0.1.19", { report: true }).needed - 1);
    assert.match((await m.openbots(B, "status")).stdout, /^(?!.*!).*may need 25\d MB free/m);
    assert.deepEqual([m.served(), readCopy(m.layout)], [[""], null]);
  });

  it("a database it can't read: `status`, `setup --check` and `start` say so, and write nothing", async () => {
    const m = await machine();
    fs.mkdirSync(path.join(m.layout.root, "config"), { recursive: true });
    fs.writeFileSync(path.join(m.layout.root, "config", "install.json"), JSON.stringify({ version: "0.8.0", previous: "0.7.0" }));
    const chats = () => [fs.readdirSync(path.dirname(m.file)).sort(), fs.readdirSync(chatsPaths(m.layout).controlDir).filter((name) => name.includes("chats") || name.includes("probe"))];
    const fine = chats();
    for (const args of [["status"], ["setup", "--check"]]) await m.openbots(B, ...args);
    assert.deepEqual(chats(), fine, "a database it can read either");
    fs.writeFileSync(m.file, "not a database ".repeat(100));
    const said = /OpenBots \S+ can't read your chats' database \S+statev2\.sqlite \(file is not a database\), and might change it, so it wasn't started\. `openbots update 0\.\d\.0` goes back to the version before/;
    assert.match((await m.openbots(B, "status")).stdout, said);
    for (const args of [["setup", "--check"], ["start", "--no-web"]]) {
      const refused = await m.openbots(B, ...args);
      assert.equal(refused.status, 1, args.join(" "));
      assert.match(refused.stderr, said);
      assert.match(refused.stderr, /\(CHATS_UNREADABLE\)/);
    }
    assert.match((await m.openbots(B, "sessions")).stderr, /hasn't started since the update yet/, "nor is its server's own command line run on it");
    assert.deepEqual([m.served(), chats()], [[""], fine]);
  });

  it("under a service it waits instead of ending, says why once, and starts by itself once there is room", async () => {
    const m = await machine();
    m.freeBytes(200 * 1024 * 1024);
    const service = m.begin(B, "run", "--no-web");
    try {
      await until("it says why", () => service.stdout.includes("not started:"));
      await new Promise((resolve) => setTimeout(resolve, 6_000)); // past one look: nothing more is said or started
      assert.deepEqual([service.child.exitCode, service.stdout.match(/not started/g).length, m.served()], [null, 1, [""]]);
      m.freeBytes(null);
      await until("it starts", () => service.stdout.includes("is up"), 30_000);
      assert.equal(readCopy(m.layout).head, A.head);
    } finally {
      service.child.kill("SIGTERM");
      assert.equal((await service.exited).status, 0);
      await m.stop();
    }
  });
});

describe("`openbots update` and the chats", () => {
  /** An install of 0.7.0 and 0.8.0 (servers A, B), `current` as given, and an update that is driven. */
  function installed(current) {
    const layout = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: path.join(fs.realpathSync(scratchDir("openbots-chats-update-")), "state") } });
    const { versionsDir } = appPaths(layout);
    for (const [version, { tag }] of [["0.7.0", A], ["0.8.0", B]]) {
      const dir = path.join(versionsDir, version);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, COMPLETE_FILE), `${version}\n`);
      fs.writeFileSync(path.join(dir, "t3-pin.json"), JSON.stringify({ ...readPin(), tag }));
      fs.writeFileSync(path.join(dir, "SHA256SUMS"), `${"0".repeat(64)}  t3-pin.json\n`);
    }
    switchCurrent(layout, current);
    makeDatabase(databaseFile(layout), { head: A.head, say: ["first"] });
    noteRan(layout, "0.1.18", "0.7.0");
    const log = [];
    const update = (version, { tag }, steps = {}) =>
      runUpdate({ layout, say: (line) => log.push(line), fetch: () => ({ version, dir: null, serverPin: { ...readPin(), tag }, cleanup() {} }), install: () => log.push("installed"), check: () => true, confirm: async () => true, running: () => true, healthy: async () => true, restart: (to) => (log.push(`restart ${to}`), null), ...steps });
    return { layout, log, update };
  }
  /** What B's first start leaves: the copy from before, the database changed. */
  function changedByB(layout) {
    fs.cpSync(databaseFile(layout), path.join(chatsPaths(layout).copy, "statev2.sqlite"), { recursive: true });
    fs.writeFileSync(path.join(chatsPaths(layout).copy, "copy.json"), JSON.stringify({ at: "2026-10-18T07:30:00.000Z", server: "0.1.18", for: "0.1.19", head: A.head }));
    migrate(databaseFile(layout), B.head);
  }

  it("a new version that didn't come up: the one before is told to put the copy back", async () => {
    const { layout, log, update } = installed("0.7.0");
    const orders = [];
    const result = await update("0.8.0", B, {
      restart: (to) => (to === "0.8.0" ? changedByB(layout) : null, orders.push([to, readOrder(layout)?.server ?? null]), null),
      healthy: async (to) => to === "0.7.0",
    });
    assert.equal(result.outcome, "rolled-back");
    assert.deepEqual(orders, [["0.8.0", null], ["0.7.0", "0.1.18"]]);
    assert.match(log.join("\n"), /OpenBots 0\.8\.0 didn't come up in time: going back to 0\.7\.0/);
  });

  it("going back by hand: refused before anything is installed unless the loss was accepted, then ordered", async () => {
    const { layout, log, update } = installed("0.8.0");
    changedByB(layout);
    noteRan(layout, "0.1.19", "0.8.0");
    let asked = "";
    const no = await update("0.7.0", A, { mayRestore: async (words) => ((asked = words), false) });
    assert.match(asked, /OpenBots 0\.7\.0 can't open your chats as they are now\. .* puts back the copy from Oct 18, 2026.*: every message, routine and sign-in since then is lost to it/);
    assert.deepEqual([no.outcome, log, currentVersion(layout), readOrder(layout)], ["refused", [], "0.8.0", null]);
    const yes = await update("0.7.0", A, { mayRestore: async () => true, restart: () => (log.push(`ordered ${readOrder(layout).server}`), null) });
    assert.deepEqual([yes.outcome, log.includes("ordered 0.1.18")], ["updated", true]);
  });

  it("no copy to go back to: refused, and nothing changes", async () => {
    const { layout, log, update } = installed("0.8.0");
    changedByB(layout);
    noteRan(layout, "0.1.19", "0.8.0");
    fs.rmSync(chatsPaths(layout).copy, { recursive: true });
    await assert.rejects(update("0.7.0", A), (error) => error.word === "CHATS_TOO_NEW" && /there is no copy of them from before: 0\.8\.0 stays current/.test(error.message));
    assert.deepEqual([log, currentVersion(layout)], [[], "0.8.0"]);
  });

  it("a database nobody can read: refused before anything is installed, except to the version that ran on it", async () => {
    const { layout, log, update } = installed("0.7.0");
    fs.writeFileSync(databaseFile(layout), "not a database ".repeat(100));
    await assert.rejects(update("0.8.0", B), (error) => error.word === "CHATS_UNREADABLE" && /can't be read \(file is not a database\), and OpenBots 0\.8\.0 might change it: 0\.7\.0 stays current/.test(error.message));
    assert.deepEqual([log, currentVersion(layout)], [[], "0.7.0"]);
    switchCurrent(layout, "0.8.0");
    assert.equal((await update("0.7.0", A)).outcome, "updated");
  });

  it("too little room: refused before anything is installed", async () => {
    const { layout, log, update } = installed("0.7.0");
    const real = fs.default.statfsSync;
    fs.default.statfsSync = (dir, options) => ({ ...real(dir, options), bavail: 1, bsize: 4096 });
    syncBuiltinESMExports();
    try {
      await assert.rejects(update("0.8.0", B), (error) => error.word === "DISK_FULL" && /0\.7\.0 stays current/.test(error.message));
    } finally {
      fs.default.statfsSync = real;
      syncBuiltinESMExports();
    }
    assert.deepEqual([log, currentVersion(layout)], [[], "0.7.0"]);
  });

  it("the version there couldn't be stopped: nothing is ordered any more", async () => {
    const { layout, update } = installed("0.8.0");
    changedByB(layout);
    noteRan(layout, "0.1.19", "0.8.0");
    let ordered = null;
    await assert.rejects(update("0.7.0", A, { mayRestore: async () => true, restart: () => ((ordered = readOrder(layout)?.server), 4242) }), (error) => error.word === "SERVER_NOT_STOPPED");
    assert.deepEqual([ordered, readOrder(layout), currentVersion(layout)], ["0.1.18", null, "0.8.0"]);
  });

  it("`--yes` doesn't accept losing messages: a script is told the flag that does", async () => {
    const cli = (values) => ({ values, say() {} });
    const never = () => assert.fail("nobody to ask");
    for (const [values, interactive] of [[{}, false], [{ yes: true }, false], [{ yes: true }, true]]) await assert.rejects(mayRestore(cli(values), "Lost.", { interactive, ask: never }), (error) => error.word === "NOT_CONFIRMED" && /Nothing was changed\. .*`--restore-chats`/.test(error.message));
    assert.equal(await mayRestore(cli({ "restore-chats": true }), "Lost.", { interactive: false, ask: never }), true);
    const asked = [];
    assert.equal(await mayRestore(cli({}), "Lost.", { interactive: true, ask: async (question, yes) => (asked.push([question.trim(), yes]), yes) }), false);
    assert.deepEqual(asked, [["Go back, and lose what came since? [y/N]", false]]);
  });
});

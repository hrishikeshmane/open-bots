// The copy of the chats' database a newer server's first start makes, and putting it back
// (chatsCopy.mjs): which start copies, refuses or restores, what is there after a process is killed
// at each point, and how long a start waits (chatsWords.mjs startWait).
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";

import { beforeStart, ChatsRefusal, chatsPaths, dropOrder, goingBack, noteRan, orderRestore, readCopy, readDatabase, readOrder, removeCopies, roomFor, setAside, startRefusal, untoldRestores } from "../src/chatsCopy.mjs";
import { startWait, STALL_MS } from "../src/chatsWords.mjs";
import { ensureBotsSettings } from "../src/control/botsSettings.mjs";
import { ensureCodexBotsConfig } from "../src/control/codexBotsConfig.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { openDatabase } from "../src/sqlite.mjs";
import { addMessage, databaseFile, makeDatabase, messages, migrate, rows, sound } from "./chatsDatabase.mjs";
import { scratchDir } from "./scratch.mjs";

const OLD = "0.1.15"; // opens any database
const A = "0.1.18"; // refuses a newer one's
const B = "0.1.19";
const words = { cannotRead: ({ problem }) => problem, cannotOpen: ({ changedBy }) => `can't open (${changedBy})`, noRoom: ({ needed, free }) => `no room (${needed}, ${free})` };
const settle = async () => ({ messages: 0, routines: [] });
const start = (layout, server, options = {}) => beforeStart(layout, server, { words, settle, ...options });
/** A start that came up: what `server` adds to the database, then the record. */
async function comesUp(layout, server, { head, version = null, ...options }) {
  const done = await start(layout, server, options);
  const file = databaseFile(layout);
  if (head > rows(file, "SELECT MAX(migration_id) AS head FROM effect_sql_migrations")[0].head) migrate(file, head);
  noteRan(layout, server, version);
  return done;
}

/** An install whose chats `server` ran on last, as the last start's own record says it. */
function installed({ server = OLD, head = 134, say = ["first"] } = {}) {
  const layout = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: path.join(fs.realpathSync(scratchDir("openbots-chats-copy-")), "state") } });
  fs.mkdirSync(layout.runDir, { recursive: true });
  if (server !== null) fs.writeFileSync(path.join(layout.runDir, "supervisor.json"), JSON.stringify({ t3Version: server }));
  makeDatabase(databaseFile(layout), { head, say });
  return { layout, file: databaseFile(layout) };
}
/** One that went OLD → A → B: the copy is from before B. */
async function onB() {
  const { layout, file } = installed({ server: A, head: 185 });
  await comesUp(layout, A, { head: 185, version: "0.7.0" });
  await comesUp(layout, B, { head: 186, version: "0.8.0" });
  addMessage(file, "since");
  return { layout, file };
}
const modeOf = (file) => (fs.statSync(file).mode & 0o777).toString(8);

describe("a newer server's first start copies the chats' database", () => {
  it("with what is only in its -wal, for the owner only, once", async () => {
    const { layout, file } = installed();
    const open = openDatabase(file); // as a server that was killed leaves it: rows in the -wal only
    open.exec("PRAGMA wal_autocheckpoint = 0");
    open.prepare("INSERT INTO orchestration_v2_projection_messages (message_id, thread_id, role, streaming, created_at, updated_at, payload_json) VALUES ('in the wal', 'chat-1', 'user', 0, '', '', '{}')").run();
    assert.ok(fs.statSync(`${file}-wal`).size > 0, "(witness)");
    assert.equal((await start(layout, A)).copied, true);
    open.close();
    const copy = readCopy(layout);
    assert.deepEqual([copy.server, copy.for, copy.head], [OLD, A, 134]);
    assert.deepEqual([modeOf(path.dirname(copy.file)), ...fs.readdirSync(path.dirname(copy.file)).map((name) => modeOf(path.join(path.dirname(copy.file), name)))].filter((mode) => mode !== "700" && mode !== "600"), []);
    assert.deepEqual(messages(copy.file), ["first", "in the wal"]);
    migrate(file, 185);
    noteRan(layout, A);
    addMessage(file, "later");
    assert.equal((await start(layout, A)).copied, false, "the same server again");
    assert.deepEqual(messages(readCopy(layout).file), ["first", "in the wal"]);
  });

  it("nothing on a new install, or for a server that adds nothing", async () => {
    const { layout, file } = installed({ server: A, head: 185 });
    noteRan(layout, A);
    noteRan(layout, B);
    assert.equal((await start(layout, B)).copied, false);
    fs.rmSync(file);
    assert.deepEqual(await start(layout, B), { restored: null, copied: false, skippedCopy: null });
  });

  it("doesn't start beside a server that has the chats open", async () => {
    const { layout, file } = installed();
    const server = openDatabase(path.join(path.dirname(file), "server-owner.sqlite"));
    server.exec("BEGIN EXCLUSIVE");
    await assert.rejects(start(layout, A), (error) => error.word === "SERVER_NOT_STOPPED");
    assert.equal(readCopy(layout), null);
    server.close();
    assert.equal((await start(layout, A)).copied, true);
  });
});

describe("the good copy is never replaced by a newer database", () => {
  for (const [name, change] of [
    ["an older server starts", () => {}],
    ["… and nothing says any more which ran", (layout) => fs.rmSync(chatsPaths(layout).record)],
  ]) {
    it(`${name}: it stops there, and every file stays as it was`, async () => {
      const { layout, file } = await onB();
      change(layout);
      const before = [fs.readFileSync(readCopy(layout).file), fs.readFileSync(file)];
      await assert.rejects(start(layout, A), (error) => error instanceof ChatsRefusal && error.word === "CHATS_TOO_NEW");
      assert.deepEqual([fs.readFileSync(readCopy(layout).file), fs.readFileSync(file)], before);
      assert.deepEqual(messages(readCopy(layout).file), ["first"]);
      assert.deepEqual(setAside(layout), []);
    });
  }

  it("the newer server was cut off half way: its next start keeps the copy from before", async () => {
    const { layout, file } = installed({ server: A, head: 185 });
    await comesUp(layout, A, { head: 185 });
    await start(layout, B);
    migrate(file, 186); // one step of several, then the power went
    assert.equal((await start(layout, B)).copied, false);
    assert.equal(readCopy(layout).head, 185);
    assert.equal(goingBack(layout, A).copy.head, 185);
  });

  it("the server before those that refuse opens it as it is: nothing is copied or put back", async () => {
    const { layout, file } = await onB();
    const copy = fs.readFileSync(readCopy(layout).file);
    assert.deepEqual(await start(layout, OLD), { restored: null, copied: false, skippedCopy: null });
    assert.deepEqual([messages(file), fs.readFileSync(readCopy(layout).file)], [["first", "since"], copy]);
  });
});

describe("a database that is there and can't be read is never taken for none", () => {
  const everything = (layout) => fs.readdirSync(layout.root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name)).sort().map((file) => [file, fs.readFileSync(file, "utf8")]);
  const unreadable = (error) => error instanceof ChatsRefusal && error.word === "CHATS_UNREADABLE" && error.message === "file is not a database";

  it("a file that isn't a database: no server that might change it starts, nothing is touched, and it isn't called too new", async () => {
    for (const [server, next] of [[OLD, A], [A, B]]) {
      const { layout, file } = installed({ server });
      fs.writeFileSync(file, "not a database ".repeat(100));
      const before = everything(layout);
      await assert.rejects(start(layout, next), unreadable, server);
      assert.ok(unreadable(startRefusal(layout, next, { words, report: true })));
      assert.deepEqual(everything(layout), before);
      // The version before is the way on: its server says itself what is wrong with the file.
      assert.equal(startRefusal(layout, server, { words }), null);
      assert.deepEqual(await start(layout, server), { restored: null, copied: false, skippedCopy: null });
    }
  });

  it("nor one that would refuse it, unless its copy was ordered back; then it is set aside unread", async () => {
    const { layout, file } = await onB();
    fs.writeFileSync(file, "not a database ".repeat(100));
    fs.rmSync(`${file}-wal`, { force: true });
    await assert.rejects(start(layout, A), unreadable);
    assert.equal(startRefusal(layout, OLD, { words }), null, "one that opens any database changes nothing");
    orderRestore(layout, A);
    assert.ok((await start(layout, A)).restored);
    assert.deepEqual(messages(file), ["first"]);
    assert.match(fs.readFileSync(path.join(setAside(layout)[0].dir, "statev2.sqlite"), "utf8"), /^not a database/);
  });

  it("no file, and one with nothing in it, are a new install; a folder or a link to nowhere there isn't", () => {
    const { file } = installed();
    const beside = (name, make) => (make(path.join(path.dirname(file), name)), readDatabase(path.join(path.dirname(file), name)));
    assert.deepEqual(beside("none", () => {}), { head: null, problem: null });
    assert.deepEqual(beside("empty", (it) => fs.writeFileSync(it, "")), { head: null, problem: null });
    assert.equal(typeof beside("folder", (it) => fs.mkdirSync(it)).problem, "string");
    assert.equal(typeof beside("link", (it) => fs.symlinkSync(`${it}-gone`, it)).problem, "string");
  });

  it("a runtime without node:sqlite: the same, before and in the middle of a restore", async () => {
    const without = (layout, server) => {
      const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
        import Module from "node:module";
        const load = Module._load;
        Module._load = (name, ...rest) => { if (name === "node:sqlite") throw new Error("No such built-in module: node:sqlite"); return load(name, ...rest); };
        const { beforeStart } = await import(${JSON.stringify(new URL("../src/chatsCopy.mjs", import.meta.url).href)});
        await beforeStart(JSON.parse(process.argv[1]), ${JSON.stringify(server)}, { words: { cannotRead: ({ problem }) => problem } }).then(() => console.log("started"), (error) => console.log(error.word, error.message));
      `, JSON.stringify(layout)], { encoding: "utf8" });
      return child.stdout.trim() || child.stderr;
    };
    const refused = "CHATS_UNREADABLE No such built-in module: node:sqlite";
    const { layout } = installed();
    const before = everything(layout);
    assert.equal(without(layout, A), refused);
    assert.deepEqual(everything(layout), before);
    fs.rmSync(databaseFile(layout));
    assert.equal(without(layout, A), "started", "a new install");
    const half = await onB();
    orderRestore(half.layout, A);
    assert.equal(without(half.layout, A), refused);
    fs.writeFileSync(chatsPaths(half.layout).order, JSON.stringify({ server: A, moving: "2026-01-01T00-00-00", live: half.file, restored: {} }));
    assert.equal(without(half.layout, A), refused);
    assert.deepEqual(messages(half.file), ["first", "since"]);
  });
});

describe("room for it", () => {
  const plenty = () => 1e12;
  it("too little for the copy stops a start only where the copy could be needed", async () => {
    for (const [server, ok] of [[OLD, true], [A, false]]) {
      const { layout } = installed({ server });
      const { needed } = roomFor(layout, B, { free: plenty });
      const short = () => needed - 1;
      assert.deepEqual({ ...roomFor(layout, B, { free: short }), needed: 0, free: 0 }, { ok, copy: false, needed: 0, free: 0 }, server);
      if (ok) assert.equal((await start(layout, B, { free: short })).skippedCopy.needed, needed);
      else await assert.rejects(start(layout, B, { free: short }), (error) => error.word === "DISK_FULL" && error.message === `no room (${needed}, ${needed - 1})`);
      assert.equal(readCopy(layout), null);
      assert.equal(roomFor(layout, B, { free: () => needed }).copy, true, "just enough");
    }
  });

  it("too little to change the database at all always stops it, before anything is made", async () => {
    const { layout, file } = installed();
    const before = fs.readFileSync(file);
    await assert.rejects(start(layout, A, { free: () => 1024 * 1024 }), (error) => error.word === "DISK_FULL");
    assert.deepEqual([readCopy(layout), fs.readFileSync(file)], [null, before]);
  });
});

describe("a command that only tells", () => {
  it("writes nothing: neither a folder nor a try at a copy, and leaves no file beside the database", async () => {
    const { layout, file } = installed({ server: A, head: 185 });
    const tree = () => [".", ...fs.readdirSync(layout.root, { recursive: true })].sort().map((name) => [name, fs.statSync(path.join(layout.root, name)).mtimeMs]);
    const before = tree();
    assert.ok(!before.some(([name]) => name === "control" || name.includes("-shm")), "(witness)");
    const room = roomFor(layout, B, { report: true });
    assert.deepEqual([room.ok, room.copy], [true, true]);
    // Too little for a copy that shares nothing: it may do with less, so this only says it.
    const short = roomFor(layout, B, { report: true, free: () => room.needed - 1 });
    assert.deepEqual([short.ok, short.copy, short.unsure], [true, false, true]);
    assert.equal(startRefusal(layout, B, { words, report: true, free: () => room.needed - 1 }), null);
    assert.equal(startRefusal(layout, B, { words, report: true, free: () => 1 }).word, "DISK_FULL");
    assert.deepEqual(tree(), before);
    assert.deepEqual(messages(file), ["first"]);
  });
});

describe("going back", () => {
  it("puts the copy back when that was ordered, and keeps the newer chats beside it", async () => {
    const { layout, file } = await onB();
    orderRestore(layout, A);
    assert.equal(startRefusal(layout, A, { words }), null);
    const { restored } = await start(layout, A);
    assert.deepEqual([messages(file), sound(file)], [["first"], true]);
    const [aside] = setAside(layout);
    assert.deepEqual([aside.dir, messages(path.join(aside.dir, "statev2.sqlite"))], [restored.dir, ["first", "since"]]);
    assert.deepEqual([readOrder(layout), readCopy(layout), modeOf(aside.dir)], [null, null, "700"]);
    assert.equal(untoldRestores(layout).length, 1);
    assert.equal(untoldRestores(layout).length, 0, "told once");
    // And forward again: a new copy, the set-aside one stays.
    assert.equal((await start(layout, B)).copied, true);
    assert.equal(setAside(layout).length, 1);
    removeCopies(layout);
    assert.deepEqual(fs.readdirSync(chatsPaths(layout).controlDir), []);
  });

  it("an order is only for the version it names, and only when it can't open the database", async () => {
    const { layout, file } = await onB();
    orderRestore(layout, A);
    await start(layout, B);
    assert.equal(readOrder(layout), null, "B's start took it back");
    orderRestore(layout, OLD);
    await start(layout, OLD);
    assert.deepEqual([messages(file), readOrder(layout), setAside(layout)], [["first", "since"], null, []]);
  });

  it("a copy no version here can open is never put back", async () => {
    const { layout } = await onB();
    const between = "0.1.17";
    orderRestore(layout, between);
    await assert.rejects(start(layout, between), (error) => error.word === "CHATS_TOO_NEW");
    dropOrder(layout);
    assert.equal(goingBack(layout, between).copy, null);
  });
});

/** Runs a start in a process of its own that stops at `at`, and kills that process there. */
async function killedAt(layout, server, at) {
  const child = spawn(process.execPath, ["--input-type=module", "-e", `
    const { beforeStart } = await import(${JSON.stringify(new URL("../src/chatsCopy.mjs", import.meta.url).href)});
    const layout = JSON.parse(process.argv[1]);
    const step = (name) => { if (name === ${JSON.stringify(at)}) { process.stdout.write("there"); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0); } };
    await beforeStart(layout, ${JSON.stringify(server)}, { step, words: {}, settle: async () => ({ messages: 0, routines: [] }) });
    step("done");
  `, JSON.stringify(layout)], { stdio: ["ignore", "pipe", "inherit"] });
  const exited = new Promise((resolve) => child.once("exit", (_code, signal) => resolve(signal)));
  const there = await Promise.race([new Promise((resolve) => child.stdout.once("data", () => resolve(true))), exited.then(() => false)]);
  assert.ok(there, `it never got to ${at}`);
  process.kill(child.pid, "SIGKILL");
  assert.equal(await exited, "SIGKILL");
}

describe("the process is killed", { concurrency: 4 }, () => {
  for (const at of ["copying", "swapping", "done"]) {
    it(`copying (${at}): the live database is the true one, and the next start copies it`, async () => {
      const { layout, file } = await onB();
      await killedAt(layout, "0.1.20", at);
      assert.deepEqual([messages(file), sound(file)], [["first", "since"], true]);
      addMessage(file, "after the power came back");
      await start(layout, "0.1.20");
      const copy = readCopy(layout);
      assert.deepEqual([copy.head, messages(copy.file), sound(copy.file)], [186, messages(file), true]);
      assert.deepEqual(fs.readdirSync(chatsPaths(layout).controlDir).filter((name) => name.startsWith("chats-backup")), ["chats-backup"]);
    });
  }

  it("copying: until the new copy is whole, the one before is still there", async () => {
    const { layout } = await onB();
    await killedAt(layout, "0.1.20", "copying");
    assert.deepEqual([readCopy(layout).head, messages(readCopy(layout).file)], [185, ["first"]]);
  });

  it("copying: killed as the new copy takes the old one's place, there is one again after any start", async () => {
    const { layout } = await onB();
    await killedAt(layout, "0.1.20", "swapping");
    assert.equal(readCopy(layout), null, "(witness)");
    await start(layout, B); // the version before, which copies nothing
    assert.deepEqual([readCopy(layout).head, messages(readCopy(layout).file)], [186, ["first", "since"]]);
  });

  for (const at of ["ordered", "aside", "aside-wal", "between", "placed"]) {
    it(`restoring (${at}): the next start ends it, and no message is in both or in neither`, async () => {
      const { layout, file } = await onB();
      const open = openDatabase(file);
      open.exec("PRAGMA wal_autocheckpoint = 0");
      open.prepare("UPDATE orchestration_v2_projection_threads SET title = 'only in the wal'").run();
      orderRestore(layout, A);
      await killedAt(layout, A, at);
      open.close();
      // Whatever starts next, even the newer version, ends the restore first.
      const { restored } = await start(layout, at === "between" ? B : A);
      assert.ok(restored);
      assert.deepEqual([messages(file), sound(file)], [["first"], true]);
      const [aside, ...more] = setAside(layout);
      const newer = path.join(aside.dir, "statev2.sqlite");
      assert.deepEqual([more, messages(newer), sound(newer)], [[], ["first", "since"], true]);
      assert.equal(readOrder(layout), null);
    });
  }
});

describe("no database is moved over another", () => {
  for (const at of ["aside", "aside-wal", "between"]) {
    it(`one that an OpenBots started by hand made in the middle of a restore (${at}) is kept too`, async () => {
      const { layout, file } = await onB();
      orderRestore(layout, A);
      await killedAt(layout, A, at);
      makeDatabase(file, { head: 134, say: ["made meanwhile"] });
      await start(layout, A);
      assert.deepEqual([messages(file), sound(file)], [["first"], true]);
      assert.deepEqual(setAside(layout).map(({ dir }) => messages(path.join(dir, "statev2.sqlite"))), [["first", "since"], ["made meanwhile"]]);
      assert.deepEqual([readOrder(layout), untoldRestores(layout).length], [null, 1], "one restore, told once");
    });
  }

  it("two restores in the same second have a folder each", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-10-18T07:30:00Z") });
    const { layout, file } = await onB();
    for (const text of ["since", "again"]) {
      orderRestore(layout, A);
      await start(layout, A);
      if (text === "since") {
        await comesUp(layout, B, { head: 186 });
        addMessage(file, "again");
      }
    }
    assert.deepEqual(setAside(layout).map(({ dir }) => messages(path.join(dir, "statev2.sqlite"))), [["first", "since"], ["first", "again"]]);
    assert.equal(untoldRestores(layout).length, 2, "each says what it was");
  });
});

describe("no Bot reads or changes the copies (they hold every chat and sign-in)", () => {
  it("their folders are inside one that a Claude Bot's and a Codex Bot's rules both refuse", async () => {
    const { layout } = await onB();
    const { copy, staging, replaced, aside } = chatsPaths(layout);
    assert.ok(fs.existsSync(copy), "(witness)");
    orderRestore(layout, A);
    await start(layout, A);
    assert.ok(fs.existsSync(aside), "(witness)");
    const paths = controlPaths(layout, { home: scratchDir("openbots-chats-home-"), env: {} });
    const env = { PATH: "/usr/bin:/bin" };
    ensureBotsSettings(paths, { env });
    ensureCodexBotsConfig(paths, { env, trial: false });
    const claude = JSON.parse(fs.readFileSync(path.join(paths.claudeBotsDir, "settings.json"), "utf8"));
    const codex = fs.readFileSync(path.join(paths.codexBotsDir, "config.toml"), "utf8");
    for (const dir of [copy, staging, replaced, aside]) {
      const above = path.dirname(dir);
      assert.ok(claude.sandbox.filesystem.denyRead.includes(above), `a Claude Bot's command: ${dir}`);
      assert.ok(claude.sandbox.filesystem.denyWrite.includes(above), `… nor changes what a restore brings back: ${dir}`);
      assert.ok(claude.permissions.deny.includes(`Read(/${above}/**)`), `a Claude Bot's Read: ${dir}`);
      assert.ok(codex.split("\n").includes(`${JSON.stringify(above)} = "deny"`), `a Codex Bot's command: ${dir}`);
    }
  });
});

describe("how long a start waits", () => {
  const MINUTE = 60_000;
  /** Steps through `states` (one a minute) and answers after how many minutes the wait gave up. */
  async function gaveUpAfter(states) {
    let minute = 0;
    const at = () => states[Math.min(minute, states.length - 1)];
    const goOn = startWait({ layout: {}, timeoutMs: 2 * MINUTE, now: () => minute * MINUTE, state: async () => ({ answer: null, pid: 7, restarts: 0, ...at() }), moves: () => ({ busy: at().busy === true, mark: at().mark ?? "" }) });
    while (await goOn()) if ((minute += 1) > 200) return null;
    return minute;
  }
  const migrating = (current) => ({ answer: { status: "starting", migration: { current, total: 52 } } });
  const stall = STALL_MS / MINUTE;

  it("two minutes without a copy or a change, as before", async () => {
    assert.equal(await gaveUpAfter([{}]), 2);
    assert.equal(await gaveUpAfter([{ answer: { status: "starting", migration: null } }]), 2);
  });
  it("goes on while the copy grows, the steps move or the files do, then ten minutes", async () => {
    assert.equal(await gaveUpAfter(Array.from({ length: 30 }, (_, n) => ({ busy: true, mark: `${n}` }))), 29 + stall);
    assert.equal(await gaveUpAfter(Array.from({ length: 30 }, (_, n) => migrating(n))), 29 + stall);
    assert.equal(await gaveUpAfter(Array.from({ length: 30 }, (_, n) => ({ ...(n === 0 ? migrating(1) : {}), mark: `${n}` }))), 29 + stall, "one long step that answers nothing");
  });
  it("two minutes from the last step until it is up, and once its server exits", async () => {
    assert.equal(await gaveUpAfter([...Array.from({ length: 20 }, (_, n) => migrating(n)), { answer: { status: "starting", migration: null } }]), 22);
    assert.equal(await gaveUpAfter([...Array.from({ length: 20 }, (_, n) => migrating(n)), { ...migrating(20), restarts: 1 }]), 22);
    assert.equal(await gaveUpAfter([...Array.from({ length: 20 }, (_, n) => migrating(n)), { ...migrating(20), pid: 8 }]), 22, "a service that starts it again and again");
  });
});

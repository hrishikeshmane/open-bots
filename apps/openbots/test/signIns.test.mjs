// Who may be signed in to the server (src/signIns.mjs): linked machines, outside agents, what they
// paired and what that paired are ended; the person's browsers and phones, and the launcher's own, never.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";

import { createSignInWatch, endBeforeStart, toEnd } from "../src/signIns.mjs";
import { openDatabase } from "../src/sqlite.mjs";
import { scratchDir } from "./scratch.mjs";
import { until } from "./until.mjs";

const FULL = ["orchestration:read", "access:read", "access:write"];
const session = (id, subject, label, at, scopes = FULL) => ({ kind: "session", id, subject, label, scopes, at });
const code = (id, label, at, subject = "one-time-token", scopes = FULL) => ({ kind: "code", id, subject, label, scopes, at });
const ids = (records) => records.map((record) => record.id).sort();

const BROWSER = session("browser", "one-time-token", "bot-web:brw_0123456789abcdef", 10);
const PHONE = session("phone", "one-time-token", "openbots-device:dev_0123456789abcdef", 11, ["orchestration:read", "orchestration:operate"]);
const LAUNCHER = [session("launcher", "cli-issued-session", "openbots-launcher", 500), session("cli", "cli", "t3 cli", 500), code("startup", null, 500, "administrative-bootstrap")];
const LINK = session("link", "mcp-client", "T3 Code · mini", 100, ["orchestration:read", "settings:write"]);

describe("which sign-ins are ended", () => {
  it("a link or an agent whatever it calls itself, its codes and what they signed in; nobody else", () => {
    const kept = [BROWSER, PHONE, ...LAUNCHER, session("later", "one-time-token", "bot-web:brw_1111111111111111", 900), code("open", "bot-web:brw_2222222222222222", 900)];
    const ended = [LINK, session("agent", "mcp-client", "bot-web:brw_3333333333333333", 100), code("approve", "x", 100, "mcp-approval:peer-link:read-only"), code("made", "phone · via mini", 101), session("used", "one-time-token", "phone · via mini", 102, ["orchestration:read"])];
    assert.deepEqual(ids(toEnd([...kept, ...ended])), ids(ended));
    assert.deepEqual(toEnd(kept), []);
  });

  it("what was made while a session that makes codes was signed in goes too, under any label, and what that made; never the launcher's own", () => {
    const maker = session("maker", "one-time-token", "x · via mini", 200);
    const second = session("second", "one-time-token", "bot-web:brw_4444444444444444", 210);
    const third = code("third", "bot-web", 220);
    assert.deepEqual(ids(toEnd([BROWSER, PHONE, ...LAUNCHER, third, second, maker])), ["maker", "second", "third"]);
    assert.deepEqual(ids(toEnd([BROWSER, second, third], [{ from: 200, to: 215 }])), ["second", "third"], "its time is over: second made third");
    assert.deepEqual(ids(toEnd([second, session("other", "one-time-token", "bot-web", 205)], [{ from: 200, to: 300, label: second.label }])), ["second"]);
  });
});

describe("what ended ones led to", () => {
  it("a session made while an ended one was signed in, and the one an ended maker's used code made, go; one made after doesn't", () => {
    const maker = { ...session("maker", "one-time-token", "x · via mini", 200), endedAt: 300 };
    const hop = { ...code("hop", "bot-web", 250), usedAt: 5_000 };
    const records = [maker, hop, session("inside", "one-time-token", "bot-web:brw_7777777777777777", 299, ["access:read"]), session("late", "one-time-token", "bot-web", 5_100, ["access:read"]), session("after", "one-time-token", "bot-web:brw_8888888888888888", 5_100), BROWSER];
    assert.deepEqual(ids(toEnd(records)), ["inside", "late"]);
  });
});

describe("before a server start", () => {
  const database = (root, rows) => {
    const file = path.join(root, "statev2.sqlite");
    const db = openDatabase(file);
    // The server's own tables (Migrations/031, 021, 041): the columns used here.
    db.exec("CREATE TABLE auth_sessions (session_id TEXT PRIMARY KEY, subject TEXT, scopes TEXT, client_label TEXT, issued_at TEXT, revoked_at TEXT); CREATE TABLE auth_pairing_links (id TEXT PRIMARY KEY, subject TEXT, scopes TEXT, label TEXT, created_at TEXT, consumed_at TEXT, revoked_at TEXT)");
    for (const row of rows) {
      const at = new Date(row.at).toISOString();
      if (row.kind === "session") db.prepare("INSERT INTO auth_sessions VALUES (?, ?, ?, ?, ?, NULL)").run(row.id, row.subject, JSON.stringify(row.scopes), row.label, at);
      else db.prepare("INSERT INTO auth_pairing_links VALUES (?, ?, ?, ?, ?, NULL, NULL)").run(row.id, row.subject, JSON.stringify(row.scopes), row.label, at);
    }
    db.close();
    return file;
  };
  const open = (file) => {
    const db = openDatabase(file, { readOnly: true });
    const left = [...db.prepare("SELECT session_id AS id FROM auth_sessions WHERE revoked_at IS NULL").all(), ...db.prepare("SELECT id FROM auth_pairing_links WHERE revoked_at IS NULL").all()];
    db.close();
    return ids(left);
  };

  it("ends in the server's database what must not be there, says each by its name, and writes nothing the next time", () => {
    const root = scratchDir("openbots-sign-ins-");
    const file = database(root, [BROWSER, PHONE, ...LAUNCHER, LINK, code("made", "my\nphone · via mini", 101)]);
    const lines = [];
    assert.equal(endBeforeStart({ file, log: (line) => lines.push(line) }), 2);
    assert.deepEqual(open(file), ids([BROWSER, PHONE, ...LAUNCHER]));
    assert.match(lines[0], /^sign-ins: before the start, signed out "mini": another machine or agent/);
    assert.match(lines[1], /^sign-ins: before the start, voided a pairing code another machine or agent may have made \("my phone · via mini"\)$/);
    assert.equal(endBeforeStart({ file, log: (line) => lines.push(line) }), 0);
    assert.equal(lines.length, 2);
  });

  it("no database yet, or one without those tables: nothing; one it can't read is said and doesn't stop the start", () => {
    const root = scratchDir("openbots-sign-ins-");
    const lines = [];
    const look = (file) => endBeforeStart({ file, log: (line) => lines.push(line) });
    assert.equal(look(path.join(root, "none.sqlite")), 0);
    openDatabase(path.join(root, "empty.sqlite")).close();
    assert.equal(look(path.join(root, "empty.sqlite")), 0);
    assert.deepEqual(lines, []);
    fs.writeFileSync(path.join(root, "bad.sqlite"), "not a database, and long enough to be read as one".repeat(40));
    assert.equal(look(path.join(root, "bad.sqlite")), 0);
    assert.match(lines[0], /could not look before the start who is signed in .*looking again once the server runs/);
  });
});

describe("while the server runs", () => {
  /** A server's live list: `sign` adds a record, ending one takes it away (`refuse` this many times first). */
  const rig = ({ refuse = 0, used = [] } = {}) => {
    const ended = [];
    const lines = [];
    let handlers = null;
    let drop = null;
    let connections = 0;
    let left = refuse;
    const records = new Map();
    const watch = createSignInWatch({
      t3Url: "http://127.0.0.1:1",
      session: { token: async () => "t", connection: () => () => undefined, invalidate: () => {} },
      log: (line) => lines.push(line),
      now: () => 1_000,
      retryMs: 5,
      watch: (_options, given) =>
        new Promise((resolve, reject) => {
          connections += 1;
          handlers = given;
          drop = reject;
          given.signal.addEventListener("abort", () => resolve());
          given.onOpen(async (_kind, id) => {
            if (left > 0) {
              left -= 1;
              throw new Error("busy");
            }
            ended.push(id);
            records.delete(id);
            return !used.includes(id);
          });
          given.onEvent({ type: "seen", records: [...records.values()] });
        }),
    });
    const sign = (...added) => {
      for (const record of added) records.set(record.id, record);
      handlers?.onEvent({ type: "seen", records: added });
    };
    return { watch, sign, ended, lines, records, connections: () => connections, drop: (error) => drop(error) };
  };

  it("ends each as it appears, those there at the connect too, and leaves the person's and the launcher's own", async () => {
    const r = rig();
    r.sign(BROWSER, PHONE, ...LAUNCHER, LINK);
    r.watch.start();
    try {
      await until("the link is ended", () => r.ended.includes("link"));
      r.sign(...Array.from({ length: 5 }, (_, i) => code(`c${i}`, "fast · via mini", 101)), session("browser2", "one-time-token", "bot-web:brw_5555555555555555", 990));
      await until("the five codes are ended", () => r.ended.length === 6);
      await new Promise((resolve) => setTimeout(resolve, 30));
      assert.deepEqual(ids([...r.records.values()]), ids([BROWSER, PHONE, ...LAUNCHER, { id: "browser2" }]));
      assert.equal(r.lines.filter((line) => /^sign-ins: voided a pairing code/.test(line)).length, 5);
    } finally {
      r.watch.stop();
    }
  });

  it("a code spent before it was ended: the session it makes is ended when it comes, under any label", async () => {
    const r = rig({ used: ["hop"] });
    r.watch.start();
    try {
      await until("connected", () => r.connections() === 1);
      r.sign(session("maker", "one-time-token", "x · via mini", 200));
      await until("its maker is ended", () => r.ended.includes("maker"));
      r.sign(code("hop", "bot-web:brw_6666666666666666", 300));
      await until("the code is ended", () => r.ended.includes("hop"));
      r.sign(session("late", "one-time-token", "bot-web:brw_6666666666666666", 1_200));
      await until("its session is ended", () => r.ended.includes("late"));
    } finally {
      r.watch.stop();
    }
  });

  it("tries again when the server doesn't end one, and connects again when the list breaks off", async () => {
    const r = rig({ refuse: 2 });
    r.watch.start();
    try {
      await until("connected", () => r.connections() === 1);
      r.sign(LINK);
      await until("ended at the third try", () => r.ended.includes("link"));
      assert.equal(r.lines.filter((line) => /could not end "mini" \(busy\); trying again/.test(line)).length, 2);
      r.records.set("agent", session("agent", "mcp-client", "agent", 400));
      r.drop(new Error("gone"));
      await until("ended after the reconnect", () => r.ended.includes("agent"));
      assert.equal(r.connections(), 2);
    } finally {
      r.watch.stop();
    }
  });
});

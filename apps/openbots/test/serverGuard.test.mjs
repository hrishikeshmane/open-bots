import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import { t3Connector } from "../src/limits/t3.mjs";
import { createServerGuard, guardedSession, QUIET_WATCH_FAILURES, ServerNotOurs, watchFailureMatters } from "../src/serverGuard.mjs";
import { netstatIsSilent } from "./macTables.mjs";

const linux = fs.existsSync("/proc/net/tcp");

/** A squatter: a listener in a process of its own (another pid than the "server" the guard trusts). */
async function squatter() {
  const child = spawn(process.execPath, ["-e", "const s = require('net').createServer((c) => c.destroy()); s.listen(0, '127.0.0.1', () => process.stdout.write(String(s.address().port) + '\\n'));"], { stdio: ["ignore", "pipe", "ignore"] });
  const port = await new Promise((resolve) => child.stdout.once("data", (chunk) => resolve(Number(String(chunk).trim()))));
  return { port, pid: child.pid, stop: () => child.kill("SIGKILL") };
}

async function listenHere() {
  const server = net.createServer((socket) => socket.destroy());
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { port: server.address().port, close: () => new Promise((resolve) => server.close(resolve)) };
}

/** A cached session that records what it did (limits/t3.mjs cachedSession's shape). */
function recordingSession() {
  const calls = [];
  let held = false;
  return {
    calls,
    token() {
      calls.push("token");
      held = true;
      return "the-launcher-bearer";
    },
    invalidate() {
      calls.push("invalidate");
      held = false;
    },
    close() {
      calls.push("close");
    },
    issued: () => held,
  };
}

describe("the server guard: no credential to a port this install's server doesn't hold (review of fix/cli-polish)", () => {
  it("passes for the server's own listener, refuses a squatter in another process (exposed) and an empty port (not exposed)", { skip: !linux && process.platform !== "darwin" }, async () => {
    const own = await listenHere();
    const other = await squatter();
    try {
      assert.deepEqual(createServerGuard({ port: own.port, pids: () => [process.pid] }).check(), { ok: true, exposed: false, reason: null });
      const squatted = createServerGuard({ port: other.port, pids: () => [process.pid] }).check();
      assert.equal(squatted.ok, false);
      assert.equal(squatted.exposed, true);
      assert.match(squatted.reason, new RegExp(`pid ${other.pid}`));
      // The server between restarts: nobody holds it, nothing was sent anywhere.
      const port = own.port;
      await own.close();
      assert.deepEqual({ ...createServerGuard({ port, pids: () => [] }).check(), reason: null }, { ok: false, exposed: false, ...(netstatIsSilent() ? { doubt: true } : {}), reason: null });
    } finally {
      other.stop();
    }
  });

  it("fails closed on Linux and macOS when the listener table can't tell; passes on a platform with no check", () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-guard-"));
    try {
      const linuxVerdict = createServerGuard({ port: 4773, pids: () => [1], platform: "linux", procRoot: empty }).check();
      assert.equal(linuxVerdict.ok, false);
      assert.equal(linuxVerdict.exposed, true);
      assert.match(linuxVerdict.reason, /can't tell who holds 127\.0\.0\.1:4773/);
      const unreadable = () => ({ supported: false, reason: "netstat can't be read here" });
      assert.deepEqual(createServerGuard({ port: 4773, pids: () => [1], platform: "darwin", check: unreadable }).check(), { ok: false, exposed: true, told: false, reason: "can't tell who holds 127.0.0.1:4773 (netstat can't be read here)" });
      assert.equal(createServerGuard({ port: 4773, pids: () => [1], platform: "freebsd", check: unreadable }).check().ok, true);
    } finally {
      fs.rmSync(empty, { recursive: true, force: true });
    }
  });

  it("nobody seen where another account's program could not be: refused, and a session given out is withdrawn", async () => {
    const check = () => ({ supported: true, listening: null, ok: false, reason: "no program of this account listens on 127.0.0.1:4773, and another account's can't be seen here", holders: [] });
    const guard = createServerGuard({ port: 4773, pids: () => [1], platform: "darwin", check });
    assert.deepEqual(guard.check(), { ok: false, exposed: false, doubt: true, reason: check().reason });
    const inner = recordingSession();
    let down = false;
    const session = guardedSession(inner, { check: () => (down ? guard.check() : { ok: true, exposed: false, reason: null }) });
    await session.token();
    down = true;
    await assert.rejects(session.token(), ServerNotOurs);
    assert.deepEqual(inner.calls, ["token", "invalidate"]);
  });

  it("the launcher's session: no token while the port is someone else's, the issued one revoked; a new one once the server is back", async () => {
    let verdict = { ok: false, exposed: false, reason: "nothing listens on 127.0.0.1:4773" };
    const inner = recordingSession();
    const session = guardedSession(inner, { check: () => verdict });
    // Booting: refused, nothing minted, nothing revoked.
    await assert.rejects(session.token(), ServerNotOurs);
    assert.deepEqual(inner.calls, []);
    verdict = { ok: true, exposed: false, reason: null };
    assert.equal(await session.token(), "the-launcher-bearer");
    // Another program took the port: refused, and the session it may have seen is withdrawn.
    verdict = { ok: false, exposed: true, reason: "a process of another user (uid 4242) listens on 127.0.0.1:4773" };
    await assert.rejects(session.token(), (error) => error instanceof ServerNotOurs && /nothing sent/.test(error.message) && error.verdict === verdict);
    assert.deepEqual(inner.calls, ["token", "invalidate"]);
    // Still there: refused again, nothing more to revoke.
    await assert.rejects(session.token(), ServerNotOurs);
    assert.deepEqual(inner.calls, ["token", "invalidate"]);
    verdict = { ok: true, exposed: false, reason: null };
    await session.token();
    assert.deepEqual(inner.calls, ["token", "invalidate", "token"]);
  });

  it("the limits, session-restart, rules and chat-delete connections send nothing to a squatter, and don't take the refusal for a 401", { skip: !linux && process.platform !== "darwin" }, async () => {
    const other = await squatter();
    try {
      const inner = recordingSession();
      inner.token(); // issued earlier, while the server was ours
      const session = guardedSession(inner, createServerGuard({ port: other.port, pids: () => [process.pid] }));
      const connect = t3Connector({ url: `http://127.0.0.1:${other.port}`, session });
      let ran = false;
      await assert.rejects(
        connect(async () => {
          ran = true;
        }),
        ServerNotOurs,
      );
      assert.equal(ran, false, "no RPC session was opened");
      // Revoked once by the guard (exposed), not again by the connector's 401 path.
      assert.deepEqual(inner.calls, ["token", "invalidate"]);
    } finally {
      other.stop();
    }
  });

  it("a refusal naming a pid or port that reads 401 is still not a 401 (flaked when the squatter's pid held 401)", async () => {
    for (const verdict of [
      { ok: false, exposed: true, reason: "another process of yours (pid 14012) listens on 127.0.0.1:4773, not this install's (pid 1)" },
      { ok: false, exposed: false, reason: "nothing listens on 127.0.0.1:401" },
    ]) {
      const inner = recordingSession();
      inner.token();
      const connect = t3Connector({ url: "http://127.0.0.1:1", session: guardedSession(inner, { check: () => verdict }) });
      await assert.rejects(connect(async () => {}), ServerNotOurs);
      assert.deepEqual(inner.calls, verdict.exposed ? ["token", "invalidate"] : ["token"], verdict.reason);
    }
  });
});

describe("a worker's failed shell watch is logged only when it matters (QA v0.5)", () => {
  const notListening = new ServerNotOurs({ ok: false, exposed: false, reason: "nothing listens on 127.0.0.1:4773" });
  const squatter = new ServerNotOurs({ ok: false, exposed: true, reason: "another program listens on 127.0.0.1:4773" });
  const closed = new Error("SocketCloseError: 1000");

  it("is quiet while the server is starting or went away cleanly, then logs one that keeps on", () => {
    for (const error of [notListening, closed]) {
      for (let failures = 1; failures <= QUIET_WATCH_FAILURES; failures += 1) assert.equal(watchFailureMatters(error, failures), false, `${error.message} #${failures}`);
      assert.equal(watchFailureMatters(error, QUIET_WATCH_FAILURES + 1), true, error.message);
    }
  });

  it("always logs another program on the port, a refused bearer and anything else", () => {
    for (const error of [squatter, new Error("401 Unauthorized"), new Error("SocketCloseError: 1006"), "boom"]) assert.equal(watchFailureMatters(error, 1), true, String(error?.message ?? error));
    assert.equal(watchFailureMatters(new Error('POST /api/auth/websocket-ticket failed: 503 {"status":"failed","migration":null}'), 1), true, "a 503 that isn't a start");
    assert.equal(watchFailureMatters(new Error("SocketCloseError: 10010"), 1), true);
  });

  // Every stop wrote one per worker, every start the server's "still starting" answer.
  it("is quiet for a normal stop (the server going away, 1001) and a server still starting (503 starting)", () => {
    const goingAway = new Error("SocketCloseError: 1001");
    const starting = new Error('POST /api/auth/websocket-ticket failed: 503 {"status":"starting","migration":null}');
    for (const error of [goingAway, starting]) {
      for (let failures = 1; failures <= QUIET_WATCH_FAILURES; failures += 1) assert.equal(watchFailureMatters(error, failures), false, `${error.message} #${failures}`);
      assert.equal(watchFailureMatters(error, QUIET_WATCH_FAILURES + 1), true, error.message);
    }
  });
});

describe("the guard's check with the system's tables read off the thread", { skip: process.platform !== "linux" && "reads /proc" }, () => {
  it("answers as the check on the thread does, and other work of the thread runs while the tables are read", async () => {
    const server = http.createServer(() => {});
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    try {
      for (const pids of [[process.pid], [1]]) {
        const guard = createServerGuard({ port, pids: () => pids });
        assert.deepEqual(await guard.checkAway(), guard.check());
      }
      let ran = false;
      const asked = createServerGuard({ port, pids: () => [process.pid] }).checkAway();
      setImmediate(() => (ran = true));
      await asked;
      assert.equal(ran, true);
    } finally {
      server.close();
    }
  });

  it("only a yes is taken from those tables: what they refuse is looked at again on the thread", async () => {
    const no = { supported: true, listening: true, ok: false, reason: "old tables", holders: [] };
    const yes = { supported: true, listening: true, ok: true, reason: null, holders: [] };
    const guard = (away, now) => createServerGuard({ port: 1, pids: () => [], platform: "linux", check: () => now, checkAway: async () => away });
    assert.equal((await guard(no, yes).checkAway()).ok, true);
    assert.deepEqual(await guard(no, { ...no, reason: "now" }).checkAway(), { ok: false, exposed: true, reason: "now" });
  });
});

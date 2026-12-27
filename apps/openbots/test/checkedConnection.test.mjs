// A credential goes out only on a connection whose other end is this install's server
// (serverGuard.mjs checkedConnection). Every test here has real processes hold the port: "the
// server" and "another program" are children of their own, each logging what it was sent.
import assert from "node:assert/strict";
import { fork, spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { freshFetch as unboundedFetch } from "../src/control/freshFetch.mjs";
import { sessionStillValid } from "../src/cli/pairing.mjs";
import { postSignedBy } from "../src/events/service.mjs";
import { loadScriptClient } from "../src/limits/kit.mjs";
import { guardedWatch, t3Connector } from "../src/limits/t3.mjs";
import { startGate } from "../src/remote/gate.mjs";
import { checkedConnection, createServerGuard, guardedSession, ServerNotOurs } from "../src/serverGuard.mjs";
import { scratchDir } from "./scratch.mjs";

const skip = process.platform !== "linux" && process.platform !== "darwin";
const root = fs.realpathSync(scratchDir("openbots-checked-connection-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));

const PROGRAM = path.join(root, "program.cjs");
fs.writeFileSync(
  PROGRAM,
  `const fs = require("node:fs"), http = require("node:http");
const [port, log] = process.argv.slice(2);
const note = (request, upgrade) => fs.appendFileSync(log, JSON.stringify({ method: request.method, url: request.url, upgrade, authorization: request.headers.authorization ?? null }) + "\\n");
const server = http.createServer((request, response) => {
  note(request, false);
  response.writeHead(200, { "content-type": "application/json" });
  response.end(JSON.stringify({ ticket: "the-ticket" }));
});
server.on("upgrade", (request, socket) => (note(request, true), socket.destroy()));
server.on("connection", (socket) => socket.on("error", () => {}));
process.on("message", (message) => message === "stop listening" && server.close(), process.send("closed"));
server.listen(Number(port), "127.0.0.1", () => process.send({ port: server.address().port }));
`,
);

const children = new Set();
after(() => {
  for (const child of children) child.kill("SIGKILL");
});
let programs = 0;
/** Another process listening on `port` (0: a free one): `{ port, pid, asked(), stop() }`. */
async function program(port = 0) {
  const log = path.join(root, `log-${(programs += 1)}`);
  fs.writeFileSync(log, "");
  const child = spawn(process.execPath, [PROGRAM, String(port), log], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
  children.add(child);
  const at = await new Promise((resolve, reject) => {
    child.on("message", (message) => message?.port && resolve(message.port));
    child.once("exit", () => reject(new Error("the program ended before it listened")));
  });
  return {
    port: at,
    pid: child.pid,
    child,
    asked: () => fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)),
    stop: () =>
      new Promise((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) return resolve();
        child.once("exit", resolve);
        child.kill("SIGKILL");
      }),
  };
}

/** A request that ends by itself when the check it is here for is broken and it was sent after all. */
const freshFetch = (url, init) => unboundedFetch(url, { ...init, signal: AbortSignal.timeout(5_000) });
const guardFor = (server) => createServerGuard({ port: server.port, pids: () => [server.pid] });
/** A cached session holding one bearer (limits/t3.mjs cachedSession's shape). */
function heldSession() {
  let token = "the-bearer";
  return { withdrawn: 0, token: async () => token, holds: (value) => value === token, issued: () => token !== null, close() {}, invalidate() { token = null; this.withdrawn += 1; } };
}
/** The server dies and another program takes its port, as fast as that goes. */
async function swap(server) {
  await server.stop();
  return program(server.port);
}
const notOurs = (error) => error instanceof ServerNotOurs && /nothing sent to the server's port/.test(error.message);

describe("a credential goes out only on a connection to this install's server", { skip, timeout: 120_000 }, () => {
  it("the port changes hands between the launcher's look and its send: the other program gets nothing, and the session is withdrawn", async () => {
    const server = await program();
    const inner = heldSession();
    const session = guardedSession(inner, guardFor(server));
    let other;
    // Exactly the gap: the guard has passed and the bearer is out of its hands, nothing is sent yet.
    const gap = { ...session, token: async () => { const token = await session.token(); other = await swap(server); return token; } };
    try {
      await assert.rejects(t3Connector({ url: `http://127.0.0.1:${server.port}`, session: gap })(async () => {}));
      assert.deepEqual(other.asked(), [], "the other program was sent nothing");
      assert.equal(inner.withdrawn, 1);
    } finally {
      await other?.stop();
    }
  });

  it("the port changes hands between the ticket and the socket: the upgrade, which carries the ticket, is not sent", async () => {
    const server = await program();
    const session = guardedSession(heldSession(), guardFor(server));
    let other;
    let connections = 0;
    const gap = {
      ...session,
      connection: (token) => (options, callback) => {
        connections += 1;
        if (connections === 1) return session.connection(token)(options, callback);
        swap(server).then((taken) => ((other = taken), session.connection(token)(options, callback)));
        return undefined;
      },
    };
    try {
      await assert.rejects(guardedWatch(gap)({ url: `http://127.0.0.1:${server.port}`, token: "the-bearer" }, { onItem() {} }), notOurs);
      assert.deepEqual(server.asked().map((each) => each.url), ["/api/auth/websocket-ticket"], "(witness) the server was asked for the ticket");
      assert.equal(connections, 2, "(witness) the socket had a connection of its own");
      assert.deepEqual(other.asked(), [], "the other program was sent nothing");
    } finally {
      await other?.stop();
      await server.stop();
    }
  });

  it("another program accepted the connection and then let the server have the port back: who listens now says nothing about it", async () => {
    const other = await program();
    const guard = createServerGuard({ port: other.port, pids: () => [process.pid], check: () => ({ supported: true, ok: true, listening: true, reason: null }) });
    try {
      await assert.rejects(freshFetch(`http://127.0.0.1:${other.port}/x`, { headers: { authorization: "Bearer x" }, createConnection: checkedConnection(guard) }), (error) => notOurs(error) && error.verdict.exposed === true && error.message.includes(`pid ${other.pid}`));
      assert.deepEqual(other.asked(), []);
    } finally {
      await other.stop();
    }
  });

  it("the server's own connection is used, for the request it was checked for", async () => {
    const server = await program();
    try {
      const answer = await freshFetch(`http://127.0.0.1:${server.port}/mine`, { headers: { authorization: "Bearer x" }, createConnection: checkedConnection(guardFor(server)) });
      assert.equal(answer.status, 200);
      assert.deepEqual(server.asked(), [{ method: "GET", url: "/mine", upgrade: false, authorization: "Bearer x" }]);
    } finally {
      await server.stop();
    }
  });

  it("a session withdrawn while its request was being connected is not sent, even to the server", async () => {
    const server = await program();
    const session = guardedSession(heldSession(), guardFor(server));
    try {
      const token = await session.token();
      const createConnection = session.connection(token);
      session.invalidate();
      await assert.rejects(freshFetch(`http://127.0.0.1:${server.port}/late`, { headers: { authorization: `Bearer ${token}` }, createConnection }), notOurs);
      assert.deepEqual(server.asked(), []);
    } finally {
      await server.stop();
    }
  });

  it("a server that accepts nothing yet: the request reaches it or nobody", async () => {
    const server = await program();
    process.kill(server.pid, "SIGSTOP");
    let other = null;
    try {
      const started = Date.now();
      const sent = freshFetch(`http://127.0.0.1:${server.port}/x`, { headers: { authorization: "Bearer x" }, createConnection: checkedConnection(guardFor(server), { acceptWaitMs: 300 }) });
      // A Mac that gives this program no netstat table reads lsof (listener.mjs macSockets), which says it as Linux does.
      const lsof = process.platform === "darwin" && spawnSync("/usr/sbin/netstat", ["-anv", "-p", "tcp"], { encoding: "utf8" }).stdout === "";
      if (process.platform === "linux" || lsof) {
        // Linux says nobody has the connection until it is accepted: it is waited for, then sent nothing.
        await assert.rejects(sent, (error) => notOurs(error) && error.verdict.exposed === false);
        assert.ok(Date.now() - started >= 300, "it waited");
        process.kill(server.pid, "SIGCONT");
        await new Promise((resolve) => setTimeout(resolve, 200));
        assert.deepEqual(server.asked(), []);
      } else {
        // macOS says it is the listening process's, so the request is written. It waits in that
        // process's queue and ends with it: a program that takes the port next never sees it.
        const failed = assert.rejects(sent, (error) => !notOurs(error));
        await new Promise((resolve) => setTimeout(resolve, 500));
        other = await swap(server);
        await failed;
        await new Promise((resolve) => setTimeout(resolve, 200));
        assert.deepEqual([...server.asked(), ...other.asked()], []);
      }
    } finally {
      await server.stop();
      await other?.stop();
    }
  });

  it("an end that was gone before anyone saw who it was: the session is withdrawn too, without a word in the log", async () => {
    const server = await program();
    try {
      for (const [peer, withdrawn] of [[{ peer: "gone", doubt: true, reason: "ending" }, 1], [{ peer: "gone", reason: "closed" }, 0]]) {
        const inner = heldSession();
        const said = [];
        const guard = createServerGuard({ port: server.port, pids: () => [server.pid], peer: async () => peer });
        const session = guardedSession(inner, guard, { log: (line) => said.push(line) });
        await assert.rejects(freshFetch(`http://127.0.0.1:${server.port}/x`, { createConnection: session.connection("the-bearer") }), notOurs);
        assert.deepEqual([inner.withdrawn, said], [withdrawn, []]);
      }
      assert.deepEqual(server.asked(), []);
    } finally {
      await server.stop();
    }
  });

  it("where nobody can say who holds the connection, nothing is sent", async () => {
    const server = await program();
    const guard = createServerGuard({ port: server.port, pids: () => [server.pid], peer: async () => ({ peer: "unknown", reason: "no /proc/net here" }) });
    try {
      await assert.rejects(freshFetch(`http://127.0.0.1:${server.port}/x`, { createConnection: checkedConnection(guard) }), notOurs);
      assert.deepEqual(server.asked(), []);
    } finally {
      await server.stop();
    }
  });

  it("nothing on the port is an ordinary restart: refused, not exposed", async () => {
    const server = await program();
    await server.stop();
    await assert.rejects(freshFetch(`http://127.0.0.1:${server.port}/x`, { createConnection: checkedConnection(guardFor(server)) }), (error) => notOurs(error) && error.verdict.exposed === false);
  });

  it("a phone's bearer through the gate: the port taken after the gate's own look gets neither the request nor the upgrade", async () => {
    const server = await program();
    const other = await swap(server);
    const HOST = "box.tail1234.ts.net";
    const REMOTE = { host: HOST, ports: { web: 443, server: 8443, launcher: 9443 }, owner: { login: "you@example.com" }, hostHeader: "preserved" };
    const gate = await startGate({ port: 0, upstreamPort: server.port, remote: () => REMOTE, upstreamGuard: () => true, upstreamConnection: checkedConnection(guardFor(server)) });
    const ask = (lines) =>
      new Promise((resolve) => {
        const socket = net.connect(gate.address().port, "127.0.0.1");
        let data = "";
        socket.on("data", (chunk) => (data += chunk));
        socket.on("error", () => {});
        socket.on("close", () => resolve(data));
        socket.write([...lines, "", ""].join("\r\n"));
        setTimeout(() => socket.destroy(), 3000).unref();
      });
    const same = [`Host: ${HOST}:8443`, "Tailscale-User-Login: you@example.com", `Origin: https://${HOST}`];
    try {
      assert.match(await ask(["GET /api/orchestration/threads/t1/bounded HTTP/1.1", ...same, "Authorization: Bearer phone", "Connection: close"]), /^HTTP\/1\.1 502 /);
      assert.match(await ask(["GET /ws?wsTicket=good HTTP/1.1", ...same, "Connection: Upgrade", "Upgrade: websocket", "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==", "Sec-WebSocket-Version: 13"]), /^HTTP\/1\.1 502 /);
      assert.deepEqual(other.asked(), []);
    } finally {
      gate.close();
      gate.closeAllConnections();
      await other.stop();
    }
  });

  it("a webhook post (its address holds the routine's token) and the CLI's look at its cached session: the same", async () => {
    const server = await program();
    const guard = guardFor(server);
    const other = await swap(server);
    try {
      assert.deepEqual(await postSignedBy(guard)(`http://127.0.0.1:${server.port}/api/hooks/id/token`, "{}", "secret"), { status: 0, deliveryId: null });
      // The CLI's first look had passed: `listener` is what it saw then.
      assert.equal(await sessionStillValid({ t3Url: `http://127.0.0.1:${server.port}` }, { token: "script-bearer" }, { listener: { supported: true, ok: true }, connection: checkedConnection(guard) }), true, "the cached session is kept");
      assert.deepEqual(other.asked(), []);
    } finally {
      await other.stop();
    }
  });

  it("the notifier's worker, a process of its own: its bearer goes only to the server it was told about", async () => {
    const server = await program();
    const other = await swap(server);
    const dir = path.join(root, "notifier");
    fs.mkdirSync(dir);
    const file = path.join(dir, "worker.json");
    fs.writeFileSync(file, JSON.stringify({ paths: { root: dir, controlDir: dir, notificationsDir: dir }, t3Url: `http://127.0.0.1:${server.port}` }));
    const run = async (serverPids) => {
      const worker = fork(path.join(import.meta.dirname, "..", "src", "notify", "worker.mjs"), [file], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
      children.add(worker);
      const asks = await new Promise((resolve) => {
        let count = 0;
        worker.on("message", (message) => {
          if (message?.type !== "need-token") return;
          count += 1;
          // Its second ask comes after its first connection has failed.
          if (count === 1) worker.send({ type: "token", token: "notifier-bearer", expiresAt: "2099-01-01T00:00:00Z", serverPids });
          else resolve(count);
        });
      });
      worker.kill("SIGKILL");
      return asks;
    };
    try {
      await run([server.pid]);
      assert.deepEqual(other.asked(), []);
      await run([other.pid]);
      assert.equal(other.asked()[0]?.authorization, "Bearer notifier-bearer", "(witness) it does send to the one it was told about");
    } finally {
      await other.stop();
    }
  });

  it("the server's client refuses a launcher call that names no checked connection", async () => {
    const server = await program();
    const client = await loadScriptClient();
    const options = { url: `http://127.0.0.1:${server.port}`, token: "x" };
    try {
      await assert.rejects(client.withRoutinesSession(options, async () => {}), /no checked connection/);
      await assert.rejects(client.withT3Script(options, () => {}), /no checked connection/);
      await assert.rejects(client.watchShell(options, { onItem() {} }), /no checked connection/);
      assert.deepEqual(server.asked(), []);
    } finally {
      await server.stop();
    }
  });
});

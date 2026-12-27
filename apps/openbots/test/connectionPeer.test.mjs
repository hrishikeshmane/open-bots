// Who holds the far end of a connection (listener.mjs connectionPeer), read from this computer's own
// tables: real processes, real connections. listener.test.mjs has the same answers from recorded
// tables; a table that reads differently on a real Mac would refuse every connection, and the
// launcher would then reach its server with none. Linux: /proc. macOS: netstat, which runs before
// every connection that carries a credential, so its time is said too.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { freshFetch } from "../src/control/freshFetch.mjs";
import { connectionPeer } from "../src/listener.mjs";
import { checkedConnection, createServerGuard, ServerNotOurs } from "../src/serverGuard.mjs";
import { netstatIsSilent } from "./macTables.mjs";
import { scratchDir } from "./scratch.mjs";

const mac = process.platform === "darwin";
const root = fs.realpathSync(scratchDir("openbots-connection-peer-"));
const children = new Set();
after(() => {
  for (const child of children) child.kill("SIGKILL");
  fs.rmSync(root, { recursive: true, force: true });
});
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const PROGRAM = path.join(root, "program.cjs");
fs.writeFileSync(
  PROGRAM,
  `const fs = require("node:fs"), http = require("node:http");
const log = process.argv[2];
const server = http.createServer((request, response) => {
  fs.appendFileSync(log, request.url + " " + (request.headers.authorization ?? "none") + "\\n");
  response.end("ok");
});
server.keepAliveTimeout = 60000;
server.on("connection", (socket) => socket.on("error", () => {}));
server.listen(0, "127.0.0.1", () => process.send({ port: server.address().port }));
`,
);
/** Another process listening on a free port. */
async function program() {
  const log = path.join(root, `log-${children.size}`);
  fs.writeFileSync(log, "");
  const child = spawn(process.execPath, [PROGRAM, log], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
  children.add(child);
  const port = await new Promise((resolve, reject) => {
    child.once("message", (message) => resolve(message.port));
    child.once("exit", () => reject(new Error("the program ended before it listened")));
  });
  const ended = new Promise((resolve) => child.once("exit", resolve));
  return { port, pid: child.pid, asked: () => fs.readFileSync(log, "utf8").split("\n").filter(Boolean), stop: () => (child.kill("SIGKILL"), ended) };
}
/** A connection to `port`, open here until it is destroyed, whatever its far end does: `{ near, destroy() }`, `near` its port here. */
const connected = (port) =>
  new Promise((resolve, reject) => {
    const socket = net.connect({ host: "127.0.0.1", port, allowHalfOpen: true });
    socket.once("error", reject);
    socket.once("connect", () => (socket.on("error", () => {}), resolve({ near: socket.localPort, destroy: () => socket.destroy() })));
  });
/** What the system's own table says about that connection, for a run that fails. */
const table = ({ near }) => {
  const text = mac ? execFileSync("/usr/sbin/netstat", ["-anv", "-p", "tcp"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }) : fs.readFileSync("/proc/net/tcp", "utf8");
  const needle = mac ? `.${near} ` : `:${near.toString(16).toUpperCase().padStart(4, "0")} `;
  return text.split("\n").filter((line, index) => line.includes(needle) || (mac && index === 1)).map((line) => line.trim());
};
/** The answer once it is one of `want` (an accept takes a moment), or the last one. */
async function peerOf(socket, port, pids, want) {
  let last = null;
  for (const until = Date.now() + 3_000; Date.now() < until; await sleep(20)) {
    last = await connectionPeer(port, socket.near, { pids });
    if (want.includes(last.peer)) return last.peer;
  }
  return `${last.peer} (${last.reason})`;
}

describe("who holds the far end of a real connection", { skip: !mac && process.platform !== "linux", timeout: 120_000 }, () => {
  it("our own process, and another one", async (t) => {
    const [ours, other] = [await program(), await program()];
    const [mine, theirs] = [await connected(ours.port), await connected(other.port)];
    try {
      const pids = [ours.pid];
      assert.equal(await peerOf(mine, ours.port, pids, ["ours"]), "ours", table(mine).join("\n"));
      assert.equal(await peerOf(theirs, other.port, pids, ["other"]), "other", table(theirs).join("\n"));
      assert.match((await connectionPeer(other.port, theirs.near, { pids })).reason, new RegExp(`pid ${other.pid}\\b`), "and it names it");
      t.diagnostic(`a connection to our own process: ${table(mine).join(" | ")}`);
    } finally {
      mine.destroy();
      theirs.destroy();
      await Promise.all([ours.stop(), other.stop()]);
    }
  });

  it("a listener that accepts nothing: another program's is never ours", async (t) => {
    const [ours, other] = [await program(), await program()];
    // Stopped: the system still completes the connection, and nobody takes it.
    for (const { pid } of [ours, other]) process.kill(pid, "SIGSTOP");
    const [mine, theirs] = [await connected(ours.port), await connected(other.port)];
    try {
      const pids = [ours.pid];
      t.diagnostic(`nobody accepted it, our own process listens: ${table(mine).join(" | ")}`);
      // macOS's netstat names the process that listens until one accepts, and a listener that ends takes its
      // connections with it. Its lsof (no netstat table here) says it as Linux does.
      const named = mac && !netstatIsSilent();
      assert.equal(await peerOf(mine, ours.port, pids, named ? ["ours"] : ["waiting"]), named ? "ours" : "waiting", table(mine).join("\n"));
      assert.equal(await peerOf(theirs, other.port, pids, named ? ["other"] : ["waiting"]), named ? "other" : "waiting", table(theirs).join("\n"));
    } finally {
      for (const { pid } of [ours, other]) process.kill(pid, "SIGCONT");
      mine.destroy();
      theirs.destroy();
      await Promise.all([ours.stop(), other.stop()]);
    }
  });

  it("the process at the far end ended: gone, as at every restart", async (t) => {
    const ours = await program();
    const socket = await connected(ours.port);
    try {
      assert.equal(await peerOf(socket, ours.port, [ours.pid], ["ours"]), "ours");
      await ours.stop();
      const peer = await peerOf(socket, ours.port, [ours.pid], ["gone", "waiting"]);
      t.diagnostic(`after it ended: ${peer}; ${table(socket).join(" | ")}`);
      // Its row may be gone already (`waiting`): the guard then looks at the port, which nobody holds.
      assert.ok(["gone", "waiting"].includes(peer), `${peer}\n${table(socket).join("\n")}`);
    } finally {
      socket.destroy();
    }
  });

  it("a request through a checked connection arrives at our own process, and never at another", async () => {
    const [ours, other] = [await program(), await program()];
    const send = (to) => freshFetch(`http://127.0.0.1:${to.port}/hello`, { headers: { authorization: "Bearer x" }, createConnection: checkedConnection(createServerGuard({ port: to.port, pids: () => [ours.pid] })), signal: AbortSignal.timeout(20_000) });
    try {
      assert.equal((await send(ours)).status, 200);
      assert.deepEqual(ours.asked(), ["/hello Bearer x"]);
      await assert.rejects(send(other), (error) => error instanceof ServerNotOurs && error.verdict.exposed === true);
      assert.deepEqual(other.asked(), []);
    } finally {
      await Promise.all([ours.stop(), other.stop()]);
    }
  });

  it("the time one look takes", async (t) => {
    const ours = await program();
    const socket = await connected(ours.port);
    try {
      assert.equal(await peerOf(socket, ours.port, [ours.pid], ["ours"]), "ours");
      const times = [];
      for (let look = 0; look < 50; look += 1) {
        const at = performance.now();
        const { peer } = await connectionPeer(ours.port, socket.near, { pids: [ours.pid] });
        times.push(performance.now() - at);
        assert.equal(peer, "ours");
      }
      times.sort((a, b) => a - b);
      t.diagnostic(`50 looks on ${os.type()} ${os.release()}: median ${times[25].toFixed(1)} ms, worst ${times[49].toFixed(1)} ms (load ${os.loadavg()[0].toFixed(1)})`);
      // Every connection waits for one: far under the 10 s it may wait for the server to accept it.
      assert.ok(times[25] < 2_000, `median ${times[25]} ms`);
    } finally {
      socket.destroy();
      await ours.stop();
    }
  });
});

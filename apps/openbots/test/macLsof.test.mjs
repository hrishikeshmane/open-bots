// macOS gives some programs an empty netstat table (issue #603): lsof is asked then, and only then.
// Without root it shows this user's processes alone, so what it doesn't show is never a free port.
// The last part runs on a real Mac, against real sockets and the real lsof.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { waitForStart } from "../src/cli/lifecycle.mjs";
import { checkListener, checkListenerAway, connectionPeer, macListeners } from "../src/listener.mjs";
import { portHolder } from "../src/ports.mjs";
import { checkedConnection, createServerGuard, ServerNotOurs } from "../src/serverGuard.mjs";
import { freePort, freePorts } from "./freePorts.mjs";
import { lsofText, macRun } from "./macTables.mjs";
import { scratchDir } from "./scratch.mjs";
import { baseEnv, cli, plantStandInServer, processesNaming } from "./standInServer.mjs";
import { spawnStandIn } from "./standInSupervisor.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));

const EMPTY = Object.freeze({ status: 0, stdout: "", stderr: "" });
const NONE = Object.freeze({ status: 1, stdout: "", stderr: "" });
const FORMS = [["IPv4", "127.0.0.1"], ["IPv4", "*"], ["IPv6", "*"], ["IPv6", "127.0.0.1"]];
const me = 501;

/** The answers of checkListener and of checkListenerAway, which must be one. */
async function look(port, pids, { netstat = EMPTY, lsof = NONE } = {}) {
  const ran = [];
  const now = checkListener(port, { pids, uid: me, platform: "darwin", run: macRun({ netstat, lsof, ran }) });
  const away = await checkListenerAway(port, { pids, uid: me, platform: "darwin", netstat: async () => netstat, lsof: async (asked) => (assert.equal(asked, port), lsof), run: () => NONE });
  assert.deepEqual(away, now);
  return { ...now, ran };
}
const listed = (...holders) => ({ status: 0, stdout: lsofText(...holders), stderr: "" });

describe("who listens, from lsof, when netstat exits 0 and prints nothing", () => {
  it("our server on every address that takes 127.0.0.1, another process of ours, and [::1] only when asked", async () => {
    for (const [type, address] of FORMS) {
      const lsof = listed([700, me, [[type, `${address}:4861`, "LISTEN"], [type, "127.0.0.1:4861->127.0.0.1:50000", "ESTABLISHED"]]]);
      const ours = await look(4861, [700], { lsof });
      assert.deepEqual([ours.supported, ours.listening, ours.ok], [true, true, true], `${type} ${address}`);
      assert.deepEqual(ours.ran, ["/usr/sbin/netstat", "/usr/sbin/lsof"], "lsof names the user: no ps");
      const other = await look(4861, [900], { lsof });
      assert.equal(other.ok, false);
      assert.match(other.reason, /another process of yours \(pid 700\)/);
    }
    const lsof = listed([700, me, [["IPv6", "[::1]:4861", "LISTEN"]]]);
    assert.equal((await look(4861, [700], { lsof })).listening, null, "[::1] doesn't take 127.0.0.1");
    assert.deepEqual(macListeners(4861, { v6Loopback: true, run: macRun({ lsof: lsof.stdout }) }), { listeners: [{ uid: me, pid: 700 }], everyone: false });
  });

  it("our own end of a connection to that port is no listener", async () => {
    const found = await look(4861, [700], { lsof: listed([700, me, [["IPv4", "127.0.0.1:50000->127.0.0.1:4861", "ESTABLISHED"]]]) });
    assert.deepEqual([found.listening, found.ok], [null, false]);
  });

  it("nothing seen is not a free port: another account's program could be there", async () => {
    const found = await look(4861, [700]);
    assert.deepEqual([found.supported, found.listening, found.ok], [true, null, false]);
    assert.match(found.reason, /no program of this account listens on 127\.0\.0\.1:4861, and another account's can't be seen here/);
  });

  it("lsof is asked for an empty table alone, and what came back is said by exit code and byte count", async () => {
    const lsof = listed([700, me, [["IPv4", "127.0.0.1:4861", "LISTEN"]]]);
    for (const [netstat, said] of [
      [{ status: 1, stdout: "", stderr: "" }, "exit 1, 0 bytes"],
      [{ status: null, stdout: "", stderr: "" }, "no exit code, 0 bytes"],
      [{ status: 0, stdout: "", stderr: "netstat: secret words\n" }, "exit 0, 0 bytes"],
      [{ status: 0, stdout: "\n", stderr: "" }, "exit 0, 1 bytes"],
      [{ status: 0, stdout: "Proto  Local Address  secret words\n", stderr: "" }, "exit 0, 35 bytes"],
    ]) {
      const found = await look(4861, [700], { netstat, lsof });
      assert.equal(found.supported, false, said);
      assert.equal(found.reason, `netstat can't be read here (${said})`);
      assert.deepEqual(found.ran, ["/usr/sbin/netstat"]);
    }
  });

  it("an lsof that fails, or prints what this doesn't know, can't tell", async () => {
    for (const [lsof, said] of [
      [{ status: 1, stdout: "", stderr: "lsof: secret words\n" }, "exit 1, 0 bytes"],
      [{ status: null, stdout: "", stderr: "" }, "no exit code, 0 bytes"],
      [EMPTY, "exit 0, 0 bytes"],
      [{ status: 0, stdout: "COMMAND PID\nnode 700\n", stderr: "" }, "exit 0, 21 bytes"],
      [{ status: 0, stdout: "p700\nf12\nn127.0.0.1:4861\nTST=LISTEN\n", stderr: "" }, "exit 0, 36 bytes"],
      [{ status: 0, stdout: "p700\nu501\nf12\nn127.0.0.1:4861\n", stderr: "" }, "exit 0, 30 bytes"],
    ]) {
      const found = await look(4861, [700], { lsof });
      assert.equal(found.supported, false, said);
      assert.equal(found.reason, `netstat can't be read here (exit 0, 0 bytes), nor lsof (${said})`);
    }
  });
});

describe("who holds the far end of one connection, from lsof", () => {
  const near = (localPort) => [1, me, [["IPv4", `127.0.0.1:${localPort}->127.0.0.1:4861`, "ESTABLISHED"]]];
  const far = (pid, localPort, state = "ESTABLISHED", type = "IPv4") => [pid, me, [[type, "127.0.0.1:4861", "LISTEN"], [type, `127.0.0.1:4861->127.0.0.1:${localPort}`, state]]];
  const peer = async (lsof, netstat = EMPTY) => (await connectionPeer(4861, 50000, { pids: [700], platform: "darwin", netstat: async () => netstat, lsof: async () => lsof })).peer;

  it("ours, another process's, closed at that end", async () => {
    assert.equal(await peer(listed(near(50000), far(700, 50000))), "ours");
    assert.equal(await peer(listed(near(50000), far(700, 50000, "ESTABLISHED", "IPv6"))), "ours", "a server on [::]");
    assert.equal(await peer(listed(near(50000), far(900, 50000))), "other");
    assert.equal(await peer(listed(near(50000), far(700, 50000, "CLOSE_WAIT"))), "gone");
  });

  it("not accepted yet, or another account's: waiting, though our own process listens there", async () => {
    assert.equal(await peer(listed(near(50000), [700, me, [["IPv4", "127.0.0.1:4861", "LISTEN"]]])), "waiting");
    assert.equal(await peer(listed(near(50000), far(700, 50001))), "waiting", "another connection of ours");
    assert.equal(await peer(NONE), "waiting");
  });

  it("can't tell: unknown", async () => {
    assert.equal(await peer({ status: 1, stdout: "", stderr: "x" }), "unknown");
    assert.equal(await peer(listed(near(50000), far(700, 50000)), { status: 1, stdout: "", stderr: "" }), "unknown", "netstat failed: lsof isn't asked");
  });
});

/** Everything a server on 127.0.0.1 was sent, and how to stop it. */
async function recorder() {
  const got = [];
  const server = net.createServer((socket) => socket.on("error", () => {}).on("data", (chunk) => got.push(String(chunk))));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { port: server.address().port, got, close: () => server.close() };
}
/** A request with a bearer through `guard`: null once it went out, or the refusal. */
const send = (guard, acceptWaitMs = 300) =>
  new Promise((resolve) => {
    const request = http.request({ host: "127.0.0.1", port: guard.port, headers: { authorization: "Bearer secret" }, createConnection: checkedConnection(guard, { acceptWaitMs }) });
    request.once("error", resolve);
    request.end(() => setTimeout(() => (request.destroy(), resolve(null)), 200));
  });

it("another account's program behind a connection is sent nothing, whoever else listens", async () => {
  // As lsof has it: our end of the connection only. The listener beside it is seen as ours, or not at all.
  for (const ours of [true, false]) {
    const there = await recorder();
    const mine = () => listed([1, me, [["IPv4", `127.0.0.1:50000->127.0.0.1:${there.port}`, "ESTABLISHED"]]], ...(ours ? [[700, me, [["IPv4", `127.0.0.1:${there.port}`, "LISTEN"]]]] : []));
    const guard = createServerGuard({
      port: there.port,
      pids: () => [700],
      platform: "darwin",
      check: (port, options) => checkListener(port, { ...options, uid: me, run: macRun({ lsof: mine() }) }),
      peer: (port, localPort, options) => connectionPeer(port, localPort, { ...options, netstat: async () => EMPTY, lsof: async () => mine() }),
    });
    const refusal = await send(guard);
    there.close();
    assert.ok(refusal instanceof ServerNotOurs, String(refusal));
    assert.deepEqual(there.got, []);
  }
});

describe("start says it couldn't check, and never blames another program for it", () => {
  /** `migrating()`: what the server says while it changes its database (503), or null: it is up. */
  const start = async (verdict, timeoutMs = 1_500, migrating = () => null) => {
    const server = http.createServer((_request, response) => {
      const migration = migrating();
      response.writeHead(migration === null ? 200 : 503, { "content-type": "application/json" }).end(JSON.stringify(migration === null ? { environmentId: "e", serverVersion: "1" } : { status: "starting", migration }));
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const root = scratchDir("openbots-unchecked-");
    const runDir = path.join(root, "run");
    const child = spawnStandIn(path.join(runDir, "supervisor.json"), "setTimeout(() => {}, 30000);");
    const install = { t3Port: port, t3Url: `http://127.0.0.1:${port}`, statePath: path.join(runDir, "state.json"), serverLog: path.join(runDir, "server.log"), pidFile: path.join(runDir, "supervisor.pid"), layout: { root, runDir, t3Home: path.join(root, "t3") }, ports: { t3: { port } } };
    try {
      return await waitForStart(install, child.pid, { keys: ["t3"], serverLogFrom: 0, ours: { check: () => (typeof verdict === "function" ? verdict() : Array.isArray(verdict) ? (verdict.length > 1 ? verdict.shift() : verdict[0]) : verdict) }, timeoutMs });
    } finally {
      child.kill();
      server.close();
    }
  };
  it("can't tell, look after look: unchecked, and once is not enough; nobody seen: unchecked in the end; another program: its port is taken", { skip: process.platform === "win32" }, async () => {
    assert.deepEqual(await start({ ok: false, exposed: true, told: false, reason: "why" }, 60_000), { unchecked: "why" });
    const untold = { ok: false, exposed: true, told: false, reason: "why" };
    assert.ok((await start([untold, untold, untold, { ok: true, exposed: false, reason: null }], 60_000)).env, "three looks were ended before they answered");
    assert.deepEqual(await start({ ok: false, exposed: false, doubt: true, reason: "unseen" }), { unchecked: "unseen" });
    assert.equal((await start({ ok: false, exposed: true, reason: "theirs" }, 60_000)).problem.ports[0].code, "EADDRINUSE");
    assert.ok((await start({ ok: true, exposed: false, reason: null }, 60_000)).env);
  });

  it("a server that changes its database for longer than a start waits is asked nothing meanwhile, so it is never unchecked", { skip: process.platform === "win32" }, async () => {
    const untold = { ok: false, exposed: true, told: false, reason: "why" };
    for (const [after, expected] of [[{ ok: true, exposed: false, reason: null }, "up"], [untold, "unchecked"]]) {
      const until = Date.now() + 4_000; // eight looks, and more than twice the wait
      let early = 0;
      const verdict = () => (Date.now() < until ? ((early += 1), untold) : after);
      const migrating = () => (Date.now() < until ? { current: Math.floor((until - Date.now()) / 100), total: 52 } : null);
      const said = await start(verdict, 1_500, migrating);
      assert.deepEqual([said.env ? "up" : said.unchecked ? "unchecked" : said, early], [expected, 0]);
    }
  });

  it("a server that keeps ending on a full disk: said at once to a person, after the whole wait to a service, never for another reason", { skip: process.platform === "win32" }, async () => {
    const wait = async ({ log, restarts, endOnFullDisk, timeoutMs }) => {
      const root = scratchDir("openbots-full-start-");
      const runDir = path.join(root, "run");
      fs.mkdirSync(runDir);
      const child = spawnStandIn(path.join(runDir, "supervisor.json"), "setTimeout(() => {}, 30000);");
      const port = await freePort(); // nothing listens: the server is between two starts
      const install = { t3Port: port, t3Url: `http://127.0.0.1:${port}`, statePath: path.join(runDir, "state.json"), serverLog: path.join(runDir, "server.log"), pidFile: path.join(runDir, "supervisor.pid"), layout: { root, runDir, t3Home: root }, ports: { t3: { port } } };
      const before = "an older start: database or disk is full\n";
      fs.writeFileSync(install.serverLog, `${before}${log}\n`);
      fs.writeFileSync(install.statePath, JSON.stringify({ restarts }));
      try {
        const { disk, ...said } = await waitForStart(install, child.pid, { keys: ["t3"], serverLogFrom: before.length, timeoutMs, endOnFullDisk });
        return { ...said, disk: /^the disk holding .* is full/.test(disk?.text ?? "") };
      } finally {
        child.kill();
      }
    };
    const full = "[cause]: Error: database or disk is full";
    assert.deepEqual(await wait({ log: full, restarts: 2, endOnFullDisk: true, timeoutMs: 60_000 }), { diskFull: true, disk: true });
    assert.deepEqual(await wait({ log: full, restarts: 2, endOnFullDisk: false, timeoutMs: 1_200 }), { timedOut: true, disk: true });
    assert.deepEqual(await wait({ log: full, restarts: 1, endOnFullDisk: true, timeoutMs: 1_200 }), { timedOut: true, disk: true });
    assert.deepEqual(await wait({ log: "Error: boom", restarts: 5, endOnFullDisk: true, timeoutMs: 1_200 }), { timedOut: true, disk: false });
  });

  // The whole command, with netstat silent and lsof failing (emptyNetstat.mjs): real processes, on any computer.
  it("the command says so with its own word and the next step, and leaves nothing running", { skip: process.platform === "win32", timeout: 120_000 }, async () => {
    const base = scratchDir("openbots-unchecked-");
    const state = path.join(base, "state");
    const [server, web, control] = await freePorts(3);
    const env = { ...baseEnv(), OPEN_BOTS_HOME: state, OPEN_BOTS_DEV_DIR: path.join(base, "dev"), OPEN_BOTS_GLIBC_COMPAT: "0", NODE_OPTIONS: `--import ${HERE}/emptyNetstat.mjs?lsof=fails` };
    plantStandInServer(state);
    const started = await cli(["start", "--no-web", "--port", String(server), "--web-port", String(web), "--control-port", String(control)], env);
    assert.equal(started.status, 1, started.stdout + started.stderr);
    assert.match(started.stderr, new RegExp(`error: OpenBots couldn't check who holds its port ${server}, so it didn't go on: can't tell who holds 127\\.0\\.0\\.1:${server} \\(netstat can't be read here \\(exit 0, 0 bytes\\), nor lsof \\(exit 2, 0 bytes\\)\\); everything this start began is stopped\\n\\[openbots\\] Run \`openbots restart\`, then try again\\. .*\\(PORT_UNCHECKED\\)\\n$`));
    assert.doesNotMatch(started.stderr, /another program|taken|PORT_BUSY/);
    assert.deepEqual(processesNaming(path.join(state, "run", "supervisor.json")), [], "nothing left running");
    assert.equal(fs.existsSync(path.join(state, "run", "ports.json")), false);
  });
});

describe("on this Mac, the real lsof against real sockets", { skip: process.platform !== "darwin" && "macOS only", timeout: 120_000 }, () => {
  const away = (port, localPort, pids) => connectionPeer(port, localPort, { pids, netstat: async () => EMPTY });
  const run = (command, ...rest) => (command === "/usr/sbin/netstat" ? EMPTY : spawnSync(command, ...rest));
  const PROGRAM = `const s = require("net").createServer((c) => c.on("error", () => {})); s.listen(0, process.argv[1], () => console.log(s.address().port));`;
  const settled = async (ask, want) => {
    let last;
    for (const until = Date.now() + 3_000; Date.now() < until; await new Promise((resolve) => setTimeout(resolve, 50))) if ((last = (await ask()).peer) === want) break;
    return last;
  };
  for (const host of ["127.0.0.1", "0.0.0.0", "::", "::ffff:127.0.0.1", "::1"]) {
    it(`a server on ${host}: its listener, both ends, and one it hasn't accepted`, async () => {
      const child = spawn(process.execPath, ["-e", PROGRAM, host], { stdio: ["ignore", "pipe", "inherit"] });
      const ended = new Promise((resolve) => child.once("exit", resolve));
      const port = Number(await new Promise((resolve) => child.stdout.once("data", resolve)));
      const sockets = [];
      const connect = () => new Promise((resolve, reject) => { const socket = net.connect({ host: host === "::1" ? "::1" : "127.0.0.1", port }); sockets.push(socket.on("error", reject)); socket.once("connect", () => resolve(socket.localPort)); });
      try {
        assert.match(portHolder(port, { mac: (asked, options) => macListeners(asked, { ...options, run }) }), new RegExp(`^pid ${child.pid}, `));
        const listener = checkListener(port, { pids: [child.pid], run });
        const first = await connect();
        if (host === "::1") return assert.equal(listener.listening, null, "it doesn't take 127.0.0.1");
        assert.equal(listener.ok, true, listener.reason);
        assert.equal(await settled(() => away(port, first, [child.pid]), "ours"), "ours");
        assert.equal((await away(port, first, [1])).peer, "other");
        process.kill(child.pid, "SIGSTOP");
        const second = await connect();
        assert.equal((await away(port, second, [child.pid])).peer, "waiting");
        process.kill(child.pid, "SIGCONT");
        assert.equal(await settled(() => away(port, second, [child.pid]), "ours"), "ours", "once it accepts");
      } finally {
        for (const socket of sockets) socket.destroy();
        child.kill("SIGKILL");
        await ended;
      }
      assert.equal(checkListener(port, { pids: [child.pid], run }).listening, null, "after it ended");
    });
  }

  it("a request reaches our own server when every look is lsof's", async () => {
    const there = await recorder();
    const result = spawnSync(process.execPath, ["--import", path.join(HERE, "emptyNetstat.mjs"), "--input-type=module", "-e", `
      const { createServerGuard } = await import(${JSON.stringify(new URL("../src/serverGuard.mjs", import.meta.url).href)});
      process.stdout.write(JSON.stringify(await createServerGuard({ port: ${there.port}, pids: () => [${process.pid}] }).checkAway()));`], { encoding: "utf8" });
    assert.deepEqual(JSON.parse(result.stdout), { ok: true, exposed: false, reason: null }, result.stderr);
    const guard = createServerGuard({ port: there.port, pids: () => [process.pid], check: (port, options) => checkListener(port, { ...options, run }), peer: (port, localPort, options) => connectionPeer(port, localPort, { ...options, netstat: async () => EMPTY }) });
    assert.equal(await send(guard, 10_000), null);
    there.close();
    assert.match(there.got.join(""), /Bearer secret/);
  });
});

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import {
  busyPorts,
  busyPortsMessage,
  DEFAULT_PORTS,
  describeConflicts,
  listenersSettled,
  portBindError,
  portConflicts,
  portHolder,
  portsFile,
  readRecordedPorts,
  resolvePorts,
  sharedPorts,
  sharedPortsMessage,
  startupProblem,
  writeRecordedPorts,
} from "../src/ports.mjs";
import { macListeners } from "../src/listener.mjs";
import { freePorts } from "./freePorts.mjs";
import { macRun } from "./macTables.mjs";

describe("the ports an install runs on (fresh-install QA FI-03)", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-ports-"));
  after(() => fs.rmSync(root, { recursive: true, force: true }));
  const layout = { runDir: path.join(root, "run") };

  it("are recorded by start (0600) and read back; anything odd reads as none", () => {
    assert.equal(readRecordedPorts(layout), null);
    writeRecordedPorts(layout, { t3: 4873, web: 5274, control: 4879 });
    assert.deepEqual(readRecordedPorts(layout), { t3: 4873, web: 5274, control: 4879 });
    assert.equal(fs.statSync(portsFile(layout)).mode & 0o777, 0o600);
    for (const bad of ["{", JSON.stringify({ t3: 4873, web: 5274 }), JSON.stringify({ t3: 0, web: 5274, control: 4879 }), JSON.stringify({ t3: "x", web: 1, control: 2 })]) {
      fs.writeFileSync(portsFile(layout), bad);
      assert.equal(readRecordedPorts(layout), null, bad);
    }
  });

  it("refuses a port browsers won't open, up front, in one line (QA v0.5 bug 12: 6000 hung)", () => {
    assert.throws(() => resolvePorts({ flags: { port: "6000" } }), /^Error: --port 6000 is a port browsers refuse to open; pick another, such as 6010$/);
    assert.throws(() => resolvePorts({ env: { OPEN_BOTS_WEB_PORT: "6669" } }), /OPEN_BOTS_WEB_PORT 6669 is a port browsers refuse to open; pick another, such as 6680/);
    assert.throws(() => resolvePorts({ flags: { "control-port": "10080" } }), /--control-port 10080/);
    assert.equal(resolvePorts({ flags: { port: "6010" } }).t3.port, 6010);
  });

  it("resolve as a flag, else OPEN_BOTS_*_PORT, else the recorded start, else the defaults", () => {
    const recorded = { t3: 4873, web: 5274, control: 4879 };
    assert.deepEqual(resolvePorts({}), { t3: { port: DEFAULT_PORTS.t3, source: "default" }, web: { port: 5174, source: "default" }, control: { port: 4779, source: "default" } });
    const fromRecord = resolvePorts({ recorded });
    assert.deepEqual([fromRecord.t3.port, fromRecord.web.port, fromRecord.control.port], [4873, 5274, 4879]);
    assert.equal(fromRecord.web.source, "recorded");
    const mixed = resolvePorts({ flags: { port: "4999" }, env: { OPEN_BOTS_WEB_PORT: "5999", OPEN_BOTS_CONTROL_PORT: "" }, recorded });
    assert.deepEqual(mixed, { t3: { port: 4999, source: "--port" }, web: { port: 5999, source: "OPEN_BOTS_WEB_PORT" }, control: { port: 4879, source: "recorded" } });
    assert.throws(() => resolvePorts({ flags: { "web-port": "70000" } }), /--web-port is not a port/);
    assert.throws(() => resolvePorts({ env: { OPEN_BOTS_T3_PORT: "abc" } }), /OPEN_BOTS_T3_PORT is not a port/);
  });

  it("take the server's port from OPEN_BOTS_SERVER_PORT, or its older name OPEN_BOTS_T3_PORT; the two disagreeing are refused", () => {
    assert.deepEqual(resolvePorts({ env: { OPEN_BOTS_SERVER_PORT: "4981" } }).t3, { port: 4981, source: "OPEN_BOTS_SERVER_PORT" });
    assert.deepEqual(resolvePorts({ env: { OPEN_BOTS_T3_PORT: "4982" } }).t3, { port: 4982, source: "OPEN_BOTS_T3_PORT" });
    assert.deepEqual(resolvePorts({ env: { OPEN_BOTS_SERVER_PORT: "4983", OPEN_BOTS_T3_PORT: " 4983" } }).t3, { port: 4983, source: "OPEN_BOTS_SERVER_PORT" });
    assert.deepEqual(resolvePorts({ env: { OPEN_BOTS_SERVER_PORT: "", OPEN_BOTS_T3_PORT: "4984" } }).t3, { port: 4984, source: "OPEN_BOTS_T3_PORT" }, "empty is unset");
    // A QA script that sets the old name must never land on the install a shell's new one points at.
    assert.throws(() => resolvePorts({ env: { OPEN_BOTS_SERVER_PORT: "4873", OPEN_BOTS_T3_PORT: "4841" } }), /OPEN_BOTS_SERVER_PORT=4873 and OPEN_BOTS_T3_PORT=4841 disagree/);
    // A flag still wins over both.
    assert.equal(resolvePorts({ flags: { port: "4985" }, env: { OPEN_BOTS_SERVER_PORT: "4981" } }).t3.port, 4985);
    assert.throws(() => resolvePorts({ env: { OPEN_BOTS_SERVER_PORT: "x" } }), /OPEN_BOTS_SERVER_PORT is not a port/);
  });

  it("name every explicit port that disagrees with the recorded ones", () => {
    const recorded = { t3: 4873, web: 5274, control: 4879 };
    const resolved = resolvePorts({ flags: { port: "4773", "web-port": "5274" }, env: { OPEN_BOTS_CONTROL_PORT: "4779" }, recorded });
    const conflicts = portConflicts(resolved, recorded);
    assert.deepEqual(conflicts.map((entry) => [entry.key, entry.port, entry.recorded, entry.source]), [
      ["t3", 4773, 4873, "--port"],
      ["control", 4779, 4879, "OPEN_BOTS_CONTROL_PORT"],
    ]);
    assert.deepEqual(portConflicts(resolved, recorded, ["t3"]).map((entry) => entry.key), ["t3"]);
    assert.match(describeConflicts(conflicts), /server :4773 \(--port\), but this install's is :4873; launcher API :4779/);
    // Nothing recorded (never started): nothing to disagree with.
    assert.deepEqual(portConflicts(resolved, null), []);
  });
});

describe("a port another program holds fails start fast, naming the port (fix/cli-polish)", () => {
  const linux = fs.existsSync("/proc/net/tcp");
  const mac = process.platform === "darwin";
  const hold = (host) =>
    new Promise((resolve, reject) => {
      const server = net.createServer();
      server.once("error", reject);
      server.listen(0, host, () => resolve(server));
    });
  const close = (server) => new Promise((resolve) => server.close(resolve));
  const resolved = (t3, web, control) => ({ t3: { port: t3 }, web: { port: web }, control: { port: control } });

  it("finds a port held on 127.0.0.1 or on every address, and lets a free one go again", async () => {
    for (const host of ["127.0.0.1", "0.0.0.0", "::"]) {
      const server = await hold(host);
      const { port } = server.address();
      try {
        assert.equal(await portBindError(port), "EADDRINUSE", host);
      } finally {
        await close(server);
      }
      assert.equal(await portBindError(port), null, `${host}, after it closed`);
      assert.equal(await portBindError(port), null, "the probe itself let go");
    }
  });

  it("names who holds it (Linux's /proc, macOS's netstat): this test's own node process", { skip: !linux && !mac }, async () => {
    const server = await hold("127.0.0.1");
    const { port } = server.address();
    try {
      assert.match(portHolder(port), new RegExp(`^pid ${process.pid}, node`));
      const [busy] = await busyPorts(resolved(port, 1, 2), ["t3"]);
      assert.deepEqual({ ...busy, holder: null }, { key: "t3", label: "server", port, code: "EADDRINUSE", holder: null });
      assert.match(busy.holder, new RegExp(`^pid ${process.pid}, node`));
    } finally {
      await close(server);
    }
    assert.equal(portHolder(port), null, "nothing listens any more");
  });

  it("on a Mac whose netstat prints nothing, lsof finds and names a program of ours on every address, and nothing seen names nobody", async () => {
    const [free] = await freePorts(1);
    const run = macRun({ lsof: `p${process.pid}\nu501\nf12\ntIPv4\nPTCP\nn*:${free}\nTST=LISTEN\n` });
    const unseen = macRun({});
    const mac = (how) => (port, options) => macListeners(port, { ...options, run: how });
    assert.equal(await portBindError(free, "127.0.0.1", { platform: "darwin", listeners: mac(run) }), "EADDRINUSE");
    assert.equal(await portBindError(free, "127.0.0.1", { platform: "darwin", listeners: mac(unseen) }), null);
    assert.match(portHolder(free, { platform: "darwin", uid: 501, mac: mac(run) }), new RegExp(`^pid ${process.pid}`));
    assert.equal(portHolder(free, { platform: "darwin", uid: 501, mac: mac(unseen) }), null);
    // The bind failed all the same (another account's): the message says it couldn't see who, not that nobody is there.
    assert.match(busyPortsMessage([{ key: "t3", label: "server", port: free, code: "EADDRINUSE", holder: null }]), /is in use by another program\. OpenBots couldn't see which program: it may be another account's/);
  });

  it("checks every key it is given, waits for a busy one to free up when told to, and says nothing of free ones", async () => {
    const codes = new Map([[4801, "EADDRINUSE"], [4803, "EACCES"]]);
    const busy = await busyPorts(resolved(4801, 4802, 4803), ["t3", "web", "control"], { bindError: async (port) => codes.get(port) ?? null, holder: (port) => (port === 4801 ? "pid 7, python3 http.server" : null) });
    assert.deepEqual(busy, [
      { key: "t3", label: "server", port: 4801, code: "EADDRINUSE", holder: "pid 7, python3 http.server" },
      { key: "control", label: "launcher API", port: 4803, code: "EACCES", holder: null },
    ]);
    let tries = 0;
    const settled = await busyPorts(resolved(4801, 4802, 4803), ["t3"], { settleMs: 2_000, bindError: async (port, host) => (host === "::1" ? null : ++tries < 3 ? "EADDRINUSE" : null), holder: () => null });
    assert.deepEqual(settled, []);
    assert.equal(tries, 3);
    // [::1] counts too (a browser's localhost); a host without IPv6 loopback has nothing there.
    const v6 = (code) => busyPorts(resolved(4801, 4802, 4803), ["t3"], { bindError: async (port, host) => (host === "::1" ? code : null), holder: () => null });
    assert.deepEqual((await v6("EADDRINUSE")).map((entry) => entry.code), ["EADDRINUSE"]);
    for (const code of ["EADDRNOTAVAIL", "EAFNOSUPPORT", null]) assert.deepEqual(await v6(code), [], String(code));
  });

  it("finds a program on [::1] only (where a browser's localhost goes)", { skip: !linux && !mac }, async () => {
    let server;
    try {
      server = await hold("::1");
    } catch {
      return; // no IPv6 loopback here
    }
    const { port } = server.address();
    try {
      const [busy] = await busyPorts(resolved(port, 1, 2), ["t3"]);
      assert.equal(busy?.code, "EADDRINUSE");
      assert.match(busy.holder, new RegExp(`^pid ${process.pid}, node`));
    } finally {
      await close(server);
    }
  });

  it("says which port, whose, and how to pick others: the flags and the variables", () => {
    const one = busyPortsMessage([{ key: "t3", label: "server", port: 4773, code: "EADDRINUSE", holder: "pid 7, python3 http.server" }]);
    assert.equal(
      one,
      "Port 4773 (the server; pid 7, python3 http.server) is in use by another program. Pick free ports with --port, --web-port and --control-port (or OPEN_BOTS_SERVER_PORT, OPEN_BOTS_WEB_PORT and OPEN_BOTS_CONTROL_PORT).",
    );
    const two = busyPortsMessage([
      { key: "web", label: "web app", port: 5174, code: "EADDRINUSE", holder: null },
      { key: "control", label: "launcher API", port: 4779, code: "EADDRINUSE", holder: "a program of another user" },
    ]);
    assert.match(two, /^Ports 5174 \(the web app\) and 4779 \(the launcher API; a program of another user\) are in use by other programs\. OpenBots couldn't see which program: it may be another account's, or closed by now\. Pick free ports with --port/);
    const during = busyPortsMessage([{ key: "t3", label: "server", port: 4773, code: "EADDRINUSE", holder: null }], { during: true });
    assert.match(during, /^Port 4773 \(the server\) was taken by another program while OpenBots started\. OpenBots couldn't see which program: it may be another account's, or closed by now\. Everything this start began is stopped\. Pick free ports/);
    assert.match(busyPortsMessage([{ key: "web", label: "web app", port: 80, code: "EACCES", holder: null }]), /^Port 80 \(the web app\) can't be opened here \(EACCES\)\. Pick free ports/);
    for (const text of [one, two, during]) assert.doesNotMatch(text, /\bt3\b/i);
  });

  it("refuses two of its ports set to one", () => {
    assert.deepEqual(sharedPorts(resolved(5000, 5000, 4779), ["t3", "web", "control"]), [{ keys: ["t3", "web"], labels: ["server", "web app"], port: 5000 }]);
    assert.deepEqual(sharedPorts(resolved(5000, 5000, 4779), ["t3", "control"]), [], "no web app served: no clash");
    assert.match(sharedPortsMessage(sharedPorts(resolved(5000, 5000, 4779), ["t3", "web", "control"])), /^The server and the web app are both on port 5000: each needs its own\. Pick free ports with --port/);
  });

  it("reads a port taken while starting from the server's log and the supervisor's listeners", () => {
    const ports = resolved(4893, 5293, 4894);
    // The server's own words when its port is taken (a real run, trimmed).
    const serverLog = [
      "=== 2026-10-17T01:07:09.628Z starting /x/runtime/server/bin serve --host 127.0.0.1 --port 4893",
      "[01:07:10.829] ERROR (#11): ServeError: ",
      "    at Server.onError (file:///x/bin:83174:19) {",
      "  [cause]: Error: listen EADDRINUSE: address already in use 127.0.0.1:4893",
    ].join("\n");
    assert.deepEqual(startupProblem({ serverLog, state: null, ports, keys: ["t3", "control"] }), { ports: [{ key: "t3", label: "server", port: 4893, code: "EADDRINUSE" }], other: [] });
    assert.deepEqual(startupProblem({ serverLog: serverLog.replaceAll("4893", "4999"), state: null, ports, keys: ["t3"] }).ports, [], "another address's error is not this port's");
    assert.deepEqual(startupProblem({ serverLog: "", state: null, ports, keys: ["t3", "web", "control"] }), { ports: [], other: [] });
    const state = { listeners: { web: { ok: false, code: "EADDRINUSE", message: "listen EADDRINUSE: address already in use 127.0.0.1:5293" }, control: { ok: false, code: null, message: "boom" } } };
    assert.deepEqual(startupProblem({ serverLog: "", state, ports, keys: ["t3", "web", "control"] }), {
      ports: [{ key: "web", label: "web app", port: 5293, code: "EADDRINUSE" }],
      other: [{ key: "control", label: "launcher API", message: "boom" }],
    });
    assert.deepEqual(startupProblem({ serverLog: "", state, ports, keys: ["t3"] }), { ports: [], other: [] }, "a dev Vite's web port is not waited on");
    assert.equal(listenersSettled(null, ["t3", "web", "control"]), false);
    assert.equal(listenersSettled({ listeners: { control: { ok: true } } }, ["t3", "web", "control"]), false);
    assert.equal(listenersSettled({ listeners: { control: { ok: true } } }, ["t3", "control"]), true);
    assert.equal(listenersSettled(null, ["t3"]), true);
  });
});

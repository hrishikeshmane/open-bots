import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import { checkListener, loopbackListeners, processesHolding, processGroup, processInfo, socketHolders } from "../src/listener.mjs";
import { scratchDir } from "./scratch.mjs";

/** An address as /proc/net/tcp{,6} prints it: 32-bit words in host byte order. */
function procHex(bytes) {
  let hex = "";
  for (let word = 0; word < bytes.length / 4; word += 1) {
    const chunk = Buffer.from(bytes.slice(word * 4, word * 4 + 4));
    const value = os.endianness() === "LE" ? chunk.readUInt32LE(0) : chunk.readUInt32BE(0);
    hex += value.toString(16).toUpperCase().padStart(8, "0");
  }
  return hex;
}
const v4 = (text) => procHex(text.split(".").map(Number));
const v6 = (bytes) => procHex(bytes);
const portHex = (port) => port.toString(16).toUpperCase().padStart(4, "0");
const row = (address, port, state, uid, inode) => `   0: ${address}:${portHex(port)} 00000000:0000 ${state} 00000000:00000000 00:00000000 00000000 ${String(uid).padStart(5)}        0 ${inode} 1 0000000000000000 100 0 0 10 0`;
const HEADER = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode";

/** A fake /proc: net/tcp{,6} rows, and per pid its socket fds and process group. */
function fakeProc({ tcp = [], tcp6 = null, pids = {} }) {
  const root = scratchDir("openbots-proc-");
  fs.mkdirSync(path.join(root, "net"));
  fs.writeFileSync(path.join(root, "net", "tcp"), [HEADER, ...tcp].join("\n") + "\n");
  if (tcp6 !== null) fs.writeFileSync(path.join(root, "net", "tcp6"), [HEADER, ...tcp6].join("\n") + "\n");
  for (const [pid, { sockets = [], pgrp = Number(pid), comm = "node", cwd = "/", argv = ["node"] }] of Object.entries(pids)) {
    fs.mkdirSync(path.join(root, pid, "fd"), { recursive: true });
    sockets.forEach((inode, index) => fs.symlinkSync(`socket:[${inode}]`, path.join(root, pid, "fd", String(index + 3))));
    fs.writeFileSync(path.join(root, pid, "stat"), `${pid} (${comm}) S 1 ${pgrp} ${pgrp} 0 -1 4194560`);
    fs.symlinkSync(cwd, path.join(root, pid, "cwd"));
    fs.writeFileSync(path.join(root, pid, "cmdline"), `${argv.join("\0")}\0`);
  }
  return root;
}

describe("who listens on a loopback port (/proc; security review of FI-03)", () => {
  const me = process.getuid?.() ?? 1000;

  it("reads LISTEN sockets that take 127.0.0.1:port, from tcp and tcp6", () => {
    const procRoot = fakeProc({
      tcp: [
        row(v4("127.0.0.1"), 4861, "0A", me, 111),
        row(v4("127.0.0.2"), 4861, "0A", 4242, 112), // another loopback address: not 127.0.0.1
        row(v4("127.0.0.1"), 4861, "01", 4242, 0), // an established connection, not a listener
        row(v4("0.0.0.0"), 4862, "0A", 4242, 113),
      ],
      tcp6: [
        row(v6(new Array(16).fill(0)), 4863, "0A", me, 114), // ::
        row(v6([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, 127, 0, 0, 1]), 4864, "0A", me, 115), // ::ffff:127.0.0.1
        row(v6([...new Array(15).fill(0), 1]), 4865, "0A", me, 116), // ::1 does not take 127.0.0.1
      ],
    });
    assert.deepEqual(loopbackListeners(4861, { procRoot }), [{ uid: me, inode: 111 }]);
    assert.deepEqual(loopbackListeners(4862, { procRoot }), [{ uid: 4242, inode: 113 }]);
    assert.deepEqual(loopbackListeners(4863, { procRoot }), [{ uid: me, inode: 114 }]);
    assert.deepEqual(loopbackListeners(4864, { procRoot }), [{ uid: me, inode: 115 }]);
    assert.deepEqual(loopbackListeners(4865, { procRoot }), []);
    assert.equal(loopbackListeners(4861, { procRoot: path.join(procRoot, "nope") }), null, "no /proc/net: unsupported");
  });

  it("is this install's only when its own process holds every socket on the port", () => {
    const procRoot = fakeProc({
      tcp: [row(v4("127.0.0.1"), 4861, "0A", me, 111), row(v4("127.0.0.1"), 4862, "0A", me, 222), row(v4("0.0.0.0"), 4863, "0A", 4242, 333), row(v4("127.0.0.1"), 4863, "0A", me, 334)],
      pids: { 700: { sockets: [111, 334], pgrp: 700 }, 701: { sockets: [], pgrp: 700 }, 900: { sockets: [222], pgrp: 900, cwd: "/repo/vendor/t3code/apps/bot-web", argv: ["node", "/repo/vite/cli.js", "dev"] } },
    });
    assert.deepEqual(checkListener(4861, { pids: [700], uid: me, procRoot }), { supported: true, listening: true, ok: true, reason: null, holders: [] });
    const other = checkListener(4862, { pids: [700, 701], uid: me, procRoot });
    assert.equal(other.ok, false);
    // It names the process that holds the port (900), then this install's.
    assert.match(other.reason, /another process of yours \(pid 900\) listens on 127\.0\.0\.1:4862, not this install's \(pid 700, 701\)/);
    assert.deepEqual(other.holders, [900]);
    assert.deepEqual(processesHolding([222, 111], { procRoot }), [700, 900]);
    assert.deepEqual(processInfo(900, { procRoot }), { cwd: "/repo/vendor/t3code/apps/bot-web", argv: ["node", "/repo/vite/cli.js", "dev"] });
    assert.equal(processInfo(12345, { procRoot }), null);
    assert.equal(checkListener(4862, { pids: null, uid: me, procRoot }).ok, true, "any process of this user (a dev sidecar)");
    const foreign = checkListener(4863, { pids: [700], uid: me, procRoot });
    assert.equal(foreign.ok, false, "another user's 0.0.0.0 listener next to ours");
    assert.match(foreign.reason, /a process of another user \(uid 4242\) listens on 127\.0\.0\.1:4863/);
    assert.match(checkListener(4863, { pids: null, uid: me, procRoot }).reason, /another user/);
    const none = checkListener(4869, { pids: [700], uid: me, procRoot });
    assert.deepEqual([none.listening, none.ok], [false, false]);
    assert.match(checkListener(4861, { pids: [], uid: me, procRoot }).reason, /not this install's \(it is not running\)/);
    assert.equal(checkListener(4861, { pids: [700], uid: me, procRoot: path.join(procRoot, "nope") }).supported, false);
    assert.deepEqual([...socketHolders([111, 222], [700, 900], { procRoot })].toSorted(), [["socket:[111]", 700], ["socket:[222]", 900]]);
    assert.deepEqual(processGroup(700, { procRoot }).toSorted(), [700, 701]);
    assert.deepEqual(processGroup(1, { procRoot }), [], "never group 1");
    fs.rmSync(procRoot, { recursive: true, force: true });
  });

  it("reads a command name with spaces and parentheses in /proc/<pid>/stat", () => {
    const procRoot = fakeProc({ pids: { 800: { pgrp: 800, comm: "t3 (main) x" }, 801: { pgrp: 800, comm: "a) 9 9 9" } } });
    assert.deepEqual(processGroup(800, { procRoot }).toSorted(), [800, 801]);
    fs.rmSync(procRoot, { recursive: true, force: true });
  });

  it("on this machine: this process's server is its own, not pid 1's", { skip: !fs.existsSync("/proc/net/tcp") }, async () => {
    const server = http.createServer((_request, response) => response.end("ok"));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    try {
      assert.equal(checkListener(port, { pids: [process.pid] }).ok, true);
      assert.equal(checkListener(port, { pids: null }).ok, true);
      const notOurs = checkListener(port, { pids: [1] });
      assert.deepEqual([notOurs.listening, notOurs.ok], [true, false]);
      // A detached child leads its own process group, as the supervisor does.
      const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { detached: true, stdio: "ignore" });
      await new Promise((resolve) => setTimeout(resolve, 200));
      try {
        assert.ok(processGroup(child.pid).includes(child.pid));
        assert.equal(checkListener(port, { pids: processGroup(child.pid) }).ok, false, "the child does not hold this server's socket");
      } finally {
        child.kill();
      }
    } finally {
      server.close();
    }
    assert.equal(checkListener(port, { pids: [process.pid] }).listening, false, "closed");
  });
});

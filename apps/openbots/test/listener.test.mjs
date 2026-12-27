import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import { checkListener, checkListenerAway, connectionPeer, loopbackListeners, macListeners, processesHolding, processGroup, processInfo, socketHolders } from "../src/listener.mjs";
import { netstatIsSilent } from "./macTables.mjs";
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
    assert.deepEqual(checkListener(4861, { pids: [700], uid: me, procRoot, platform: "linux" }), { supported: true, listening: true, ok: true, reason: null, holders: [] });
    const other = checkListener(4862, { pids: [700, 701], uid: me, procRoot, platform: "linux" });
    assert.equal(other.ok, false);
    // It names the process that holds the port (900), then this install's.
    assert.match(other.reason, /another process of yours \(pid 900\) listens on 127\.0\.0\.1:4862, not this install's \(pid 700, 701\)/);
    assert.deepEqual(other.holders, [900]);
    assert.deepEqual(processesHolding([222, 111], { procRoot }), [700, 900]);
    assert.deepEqual(processInfo(900, { procRoot, platform: "linux" }), { cwd: "/repo/vendor/t3code/apps/bot-web", argv: ["node", "/repo/vite/cli.js", "dev"] });
    assert.equal(processInfo(12345, { procRoot, platform: "linux" }), null);
    assert.equal(checkListener(4862, { pids: null, uid: me, procRoot, platform: "linux" }).ok, true, "any process of this user (a dev sidecar)");
    const foreign = checkListener(4863, { pids: [700], uid: me, procRoot, platform: "linux" });
    assert.equal(foreign.ok, false, "another user's 0.0.0.0 listener next to ours");
    assert.match(foreign.reason, /a process of another user \(uid 4242\) listens on 127\.0\.0\.1:4863/);
    assert.match(checkListener(4863, { pids: null, uid: me, procRoot, platform: "linux" }).reason, /another user/);
    const none = checkListener(4869, { pids: [700], uid: me, procRoot, platform: "linux" });
    assert.deepEqual([none.listening, none.ok], [false, false]);
    assert.match(checkListener(4861, { pids: [], uid: me, procRoot, platform: "linux" }).reason, /not this install's \(it is not running\)/);
    assert.equal(checkListener(4861, { pids: [700], uid: me, procRoot: path.join(procRoot, "nope"), platform: "linux" }).supported, false);
    assert.deepEqual([...socketHolders([111, 222], [700, 900], { procRoot })].toSorted(), [["socket:[111]", 700], ["socket:[222]", 900]]);
    assert.deepEqual(processGroup(700, { procRoot, platform: "linux" }).toSorted(), [700, 701]);
    assert.deepEqual(processGroup(1, { procRoot, platform: "linux" }), [], "never group 1");
    fs.rmSync(procRoot, { recursive: true, force: true });
  });

  it("on macOS reads netstat's listeners, every user's, with ps for the owner, to the same verdicts", () => {
    const me = 501;
    const netstat = [
      "Active Internet connections (including servers)",
      "Proto Recv-Q Send-Q  Local Address          Foreign Address        (state)          rxbytes      txbytes  rhiwat  shiwat          process:pid    state  options",
      "tcp4       0      0  127.0.0.1.4861         *.*                    LISTEN                 0            0  131072  131072               t3:700  00100 00000106",
      "tcp4       0      0  127.0.0.1.4862         *.*                    LISTEN                 0            0  131072  131072  T3 Code (Nightly:900  00100 00000106",
      "tcp46      0      0  *.4863                 *.*                    LISTEN                 0            0  131072  131072           python:333  00100 00000106",
      "tcp4       0      0  127.0.0.1.4863         *.*                    LISTEN                 0            0  131072  131072               t3:700  00100 00000106",
      "tcp6       0      0  ::1.4864               *.*                    LISTEN                 0            0  131072  131072             node:701  00100 00000106",
      "tcp4       0      0  127.0.0.1.4861         127.0.0.1.50000        ESTABLISHED            0            0  131072  131072             node:702  00102 00000108",
      "tcp4       0      0  10.0.0.2.4865          *.*                    LISTEN                 0            0  131072  131072             node:703  00100 00000106",
    ].join("\n");
    const owners = { 700: me, 701: me, 900: me, 333: 4242 };
    const run = (command, args) => {
      if (command === "/usr/sbin/netstat") return { status: 0, stdout: netstat };
      if (command === "/bin/ps" && args[1] === "pid=,uid=") return { status: 0, stdout: args[3].split(",").filter((pid) => pid in owners).map((pid) => `${pid} ${owners[pid]}`).join("\n") };
      return { status: 1, stdout: "" };
    };
    const at = (port, pids) => checkListener(port, { pids, uid: me, platform: "darwin", run });
    assert.deepEqual(at(4861, [700]), { supported: true, listening: true, ok: true, reason: null, holders: [] }, "an ESTABLISHED row is no listener");
    assert.match(at(4862, [700]).reason, /another process of yours \(pid 900\) listens on 127\.0\.0\.1:4862, not this install's \(pid 700\)/);
    assert.deepEqual(at(4862, [700]).holders, [900]);
    assert.match(at(4863, [700]).reason, /a process of another user \(uid 4242\) listens on 127\.0\.0\.1:4863/, "another user's listener on every address");
    assert.deepEqual([at(4864, [701]).listening, at(4865, [703]).listening], [false, false], "[::1] and another address don't take 127.0.0.1");
    assert.deepEqual(macListeners(4864, { v6Loopback: true, run }), { listeners: [{ uid: me, pid: 701 }], everyone: true });
    assert.match(checkListener(4861, { pids: [702], uid: me, platform: "darwin", run: (command) => (command === "/usr/sbin/netstat" ? { status: 0, stdout: netstat } : { status: 1, stdout: "" }) }).reason, /a process that is gone or can't be read/, "no owner from ps: refused");
    assert.equal(checkListener(4861, { pids: [700], uid: me, platform: "darwin", run: () => ({ status: 1, stdout: "" }) }).supported, false, "no netstat: unsupported");
  });

  it("on macOS 15 reads netstat's older table, with the pid in its own column", () => {
    // `netstat -anv -p tcp` on macOS 15.8: `pid epid` columns where macOS 26 prints `process:pid`.
    const me = 501;
    const header = "Proto Recv-Q Send-Q  Local Address          Foreign Address        (state)          rxbytes      txbytes  rhiwat  shiwat    pid   epid state  options           gencnt    flags   flags1 usecnt rtncnt fltrs";
    const rest = "00080 00000006 0000000000002614 00000001 00000900      1      0 000000";
    const netstat = [
      "Active Internet connections (including servers)",
      header,
      `tcp4       0      0  127.0.0.1.4861         *.*                    LISTEN                 0            0  131072  131072    700      0 ${rest}`,
      `tcp4       0      0  127.0.0.1.4862         *.*                    LISTEN                 0            0  131072  131072    900    900 ${rest}`,
      `tcp46      0      0  *.4863                 *.*                    LISTEN                 0            0  131072  131072    333      0 ${rest}`,
      `tcp6       0      0  ::1.4864               *.*                    LISTEN                 0            0  131072  131072    701      0 ${rest}`,
      `tcp4       0      0  127.0.0.1.4861         127.0.0.1.50000        ESTABLISHED            0            0  131072  131072    702      0 ${rest}`,
    ].join("\n");
    const owners = { 700: me, 701: me, 900: me, 333: 4242 };
    const run = (command, args) => {
      if (command === "/usr/sbin/netstat") return { status: 0, stdout: netstat };
      if (command === "/bin/ps" && args[1] === "pid=,uid=") return { status: 0, stdout: args[3].split(",").filter((pid) => pid in owners).map((pid) => `${pid} ${owners[pid]}`).join("\n") };
      return { status: 1, stdout: "" };
    };
    const at = (port, pids) => checkListener(port, { pids, uid: me, platform: "darwin", run });
    assert.deepEqual(at(4861, [700]), { supported: true, listening: true, ok: true, reason: null, holders: [] }, "this install's server is seen, and an ESTABLISHED row is no listener");
    assert.deepEqual(at(4862, [700]).holders, [900], "the pid column, not the effective pid's");
    assert.match(at(4863, [700]).reason, /a process of another user \(uid 4242\) listens on 127\.0\.0\.1:4863/);
    assert.equal(at(4864, [701]).listening, false, "[::1] doesn't take 127.0.0.1");
    assert.equal(at(4999, [700]).listening, false, "a free port");
    // A table whose columns it doesn't know: it can't tell, so it refuses instead of reading "nothing listens".
    const unknown = netstat.replace("    pid   epid state", "  owner  other state");
    assert.equal(checkListener(4861, { pids: [700], uid: me, platform: "darwin", run: (command) => (command === "/usr/sbin/netstat" ? { status: 0, stdout: unknown } : { status: 1, stdout: "" }) }).supported, false);
  });

  it("on macOS the check off the thread takes netstat's table from the asynchronous run, and only the owners from the other", async () => {
    const header = "Proto Recv-Q Send-Q  Local Address          Foreign Address        (state)          rxbytes      txbytes  rhiwat  shiwat          process:pid    state  options";
    const table = { status: 0, stdout: `${header}\ntcp4       0      0  127.0.0.1.4861         *.*                    LISTEN                 0            0  131072  131072               t3:700  00100 00000106` };
    const ran = [];
    const run = (command) => (ran.push(command), { status: 0, stdout: "700 501" });
    const at = (pids) => checkListenerAway(4861, { pids, uid: 501, platform: "darwin", netstat: async () => table, run });
    assert.equal((await at([700])).ok, true);
    assert.equal((await at([701])).ok, false);
    assert.deepEqual([...new Set(ran)], ["/bin/ps"]);
  });

  it("says who holds the far end of one connection on Linux: ours, another's, nobody yet, or a process that is ending", async () => {
    const near = `${v4("127.0.0.1")}:${(4861).toString(16).toUpperCase().padStart(4, "0")}`;
    const end = (localPort, state, uid, inode) => `   0: ${near} ${v4("127.0.0.1")}:${localPort.toString(16).toUpperCase().padStart(4, "0")} ${state} 00000000:00000000 00:00000000 00000000 ${String(uid).padStart(5)}        0 ${inode} 1 0000000000000000 100 0 0 10 0`;
    const procRoot = fakeProc({
      tcp: [
        end(50000, "01", me, 211),
        end(50001, "01", me, 212),
        end(50002, "01", me, 0),
        end(50003, "01", me, 213), // held by nobody of this user's: its process is ending
        end(50004, "01", 4242, 214), // another user's, whose processes can't be read
        end(50005, "08", me, 211),
      ],
      pids: { 700: { sockets: [211] }, 900: { sockets: [212] } },
    });
    const at = async (localPort) => (await connectionPeer(4861, localPort, { pids: [700], uid: me, procRoot, platform: "linux" })).peer;
    assert.deepEqual([await at(50000), await at(50001), await at(50002), await at(50003), await at(50004), await at(50005), await at(50006)], ["ours", "other", "waiting", "gone", "other", "gone", "waiting"]);
    fs.rmSync(procRoot, { recursive: true, force: true });
  });

  it("says who holds the far end of one connection on macOS, in both of netstat's tables", async () => {
    const tables = [
      { header: "Proto Recv-Q Send-Q  Local Address          Foreign Address        (state)          rxbytes      txbytes  rhiwat  shiwat          process:pid    state  options", who: (pid) => `node:${pid}  00102 00000108` },
      { header: "Proto Recv-Q Send-Q  Local Address          Foreign Address        (state)          rxbytes      txbytes  rhiwat  shiwat    pid   epid state  options           gencnt    flags   flags1 usecnt rtncnt fltrs", who: (pid) => `${pid}      0 00102 00000108 0000000000002614 00000001 00000900      1      0 000000` },
    ];
    for (const { header, who } of tables) {
      const row = (near, far, state, pid) => `tcp4       0      0  ${near}         ${far}        ${state}            0            0  131072  131072    ${who(pid)}`;
      const rows = [
        row("127.0.0.1.4861", "*.*", "LISTEN", 900),
        row("127.0.0.1.50000", "127.0.0.1.4861", "ESTABLISHED", 1),
        row("127.0.0.1.4861", "127.0.0.1.50000", "ESTABLISHED", 700),
        row("127.0.0.1.4861", "127.0.0.1.50001", "ESTABLISHED", 900),
        row("127.0.0.1.4861", "127.0.0.1.50002", "CLOSE_WAIT", 700),
      ];
      const at = async (localPort) => (await connectionPeer(4861, localPort, { pids: [700], platform: "darwin", netstat: async () => ({ status: 0, stdout: ["Active Internet connections (including servers)", header, ...rows].join("\n") }) })).peer;
      assert.deepEqual([await at(50000), await at(50001), await at(50002), await at(50003)], ["ours", "other", "gone", "waiting"], header);
    }
    assert.equal((await connectionPeer(4861, 50000, { pids: [700], platform: "darwin", netstat: async () => ({ status: 1, stdout: "" }) })).peer, "unknown");
    assert.equal((await connectionPeer(4861, 50000, { pids: [700], platform: "freebsd" })).peer, "unknown");
  });

  it("reads a command name with spaces and parentheses in /proc/<pid>/stat", () => {
    const procRoot = fakeProc({ pids: { 800: { pgrp: 800, comm: "t3 (main) x" }, 801: { pgrp: 800, comm: "a) 9 9 9" } } });
    assert.deepEqual(processGroup(800, { procRoot, platform: "linux" }).toSorted(), [800, 801]);
    fs.rmSync(procRoot, { recursive: true, force: true });
  });

  it("on this machine: this process's server is its own, not pid 1's", { skip: !fs.existsSync("/proc/net/tcp") && process.platform !== "darwin" }, async () => {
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
    assert.equal(checkListener(port, { pids: [process.pid] }).listening, netstatIsSilent() ? null : false, "closed");
  });
});

// The soak's readings and its summary (scripts/qa/soak-lib.mjs): what a /proc file says, which role
// a process has, the sockets a set of inodes is, a folder's bytes by kind, and the late-half slope.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import { atMinutes, descendants, diskSummary, fileKind, flatten, grows, latencyStats, parseNetTcp, parseNetUnix, parseStat, parseStatus, profileBlocks, roleOf, slope, socketSummary, summarize } from "../qa/soak-lib.mjs";

describe("soak-lib", () => {
  it("names each of the stack's processes by its command line", () => {
    assert.equal(roleOf("/usr/bin/node /x/apps/openbots/src/supervisor.mjs /s/run/supervisor.json"), "launcher");
    assert.equal(roleOf("/s/runtime/t3-0.1.15/t3.bin serve --host 127.0.0.1 --port 7083"), "server");
    assert.equal(roleOf("/s/runtime/t3-0.1.15/t3.bin __process-launcher"), "server-process-launcher");
    assert.equal(roleOf("/usr/bin/node /x/apps/openbots/src/sidecar.mjs /s/executor/run/sidecar.json"), "executor-sidecar");
    assert.equal(roleOf("/usr/bin/node /x/packages/fake-agent/src/main.ts --resume"), "agent");
    assert.equal(roleOf("/usr/bin/whatever --flag"), "other:whatever");
  });

  it("reads RSS, threads and the parent from status, and CPU ticks from stat (a name with spaces and parentheses)", () => {
    assert.deepEqual(parseStatus("Name:\tnode\nPPid:\t12\nVmRSS:\t  2048 kB\nThreads:\t11\n"), { rss: 2048 * 1024, threads: 11, ppid: 12 });
    const stat = "4242 (a (weird) name) S 12 4242 4242 0 -1 4194560 100 0 0 0 250 50 0 0 20 0 11 0 987654 1000 100 0";
    assert.deepEqual(parseStat(stat), { ppid: 12, ticks: 300, startTicks: 987654 });
  });

  it("walks a process tree from its roots, each process once", () => {
    const parents = new Map([[1, 0], [10, 1], [11, 10], [12, 10], [13, 11], [20, 1]]);
    assert.deepEqual(descendants([10], parents).pids.sort((a, b) => a - b), [10, 11, 12, 13]);
    assert.deepEqual(descendants([99], parents).pids, []);
  });

  it("counts a set of socket inodes by TCP state, listened ports and unix listeners", () => {
    const tcp = parseNetTcp(
      [
        "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode",
        "   0: 0100007F:1BAB 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 111 1",
        "   1: 0100007F:1BAB 0100007F:9C40 01 00000000:00000000 00:00000000 00000000  1000        0 112 1",
        "   2: 0100007F:1BB1 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 999 1",
      ].join("\n"),
    );
    const unix = parseNetUnix(["Num       RefCount Protocol Flags    Type St Inode Path", "0000: 00000002 00000000 00010000 0001 01 201 /tmp/x.sock", "0000: 00000003 00000000 00000000 0001 03 202"].join("\n"));
    assert.deepEqual(socketSummary(["111", "112", "201", "202"], { tcp, unix }), { tcp: 2, tcpByState: { listen: 1, established: 1 }, listeners: ["loopback:7083"], unix: 2, unixListening: 1 });
  });

  it("sorts files by kind", () => {
    assert.equal(fileKind("state.sqlite"), "db");
    assert.equal(fileKind("state.sqlite-wal"), "wal");
    assert.equal(fileKind("server.log"), "log");
    assert.equal(fileKind("server.log.1"), "log");
    assert.equal(fileKind("telegram.jsonl"), "log");
    assert.equal(fileKind("x.tmp"), "tmp");
    assert.equal(fileKind("bot.json.bak"), "set-aside");
    assert.equal(fileKind("bot.json"), "other");
  });

  it("sums a folder per first and second level and by kind, never through a link", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "soak-lib-"));
    try {
      fs.mkdirSync(path.join(root, "logs"));
      fs.writeFileSync(path.join(root, "logs", "a.log"), "x".repeat(10));
      fs.mkdirSync(path.join(root, "t3home", "db"), { recursive: true });
      fs.writeFileSync(path.join(root, "t3home", "db", "s.sqlite"), "x".repeat(100));
      fs.writeFileSync(path.join(root, "t3home", "db", "s.sqlite-wal"), "x".repeat(50));
      fs.mkdirSync(path.join(root, "runtime"));
      fs.writeFileSync(path.join(root, "runtime", "big"), "x".repeat(1000));
      fs.symlinkSync(path.join(root, "runtime"), path.join(root, "logs", "link"));
      const disk = await diskSummary(root, { deeper: ["logs", "t3home"], skip: ["runtime"] });
      assert.equal(disk.bytes, 160);
      assert.equal(disk.files, 3 + 0);
      assert.deepEqual(disk.top.logs, { bytes: 10, files: 1 });
      assert.deepEqual(disk.second["t3home/db"], { bytes: 150, files: 2 });
      assert.deepEqual(disk.second["logs/a.log"], { bytes: 10, files: 1 });
      assert.equal(disk.kinds.wal.bytes, 50);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("gives the slope per hour over the last half of the run, and which numbers grow", () => {
    assert.equal(slope([[0, 1]]), null);
    assert.equal(slope([[0, 0], [1, 2], [2, 4]]), 2);
    // Flat for the first half, then 1 a second: the late slope sees only the growth.
    const samples = Array.from({ length: 21 }, (_, index) => ({ elapsedS: index * 30, metrics: { a: { b: index < 10 ? 100 : 100 + (index - 10) * 30 }, flat: 5 } }));
    const summary = summarize(samples);
    assert.equal(summary.samples, 21);
    assert.equal(Math.round(summary.metrics["a.b"].lateSlopePerHour), 3600);
    assert.equal(summary.metrics.flat.lateSlopePerHour, 0);
    assert.equal(grows(summary.metrics["a.b"]), true);
    assert.equal(grows(summary.metrics.flat), false);
    assert.deepEqual(flatten({ a: { b: 1, c: "x", d: [1] }, e: null, f: 2 }), { "a.b": 1, f: 2 });
  });

  it("reads the event-loop probe's window", () => {
    assert.deepEqual(latencyStats([]), { count: 0, maxMs: null, p50Ms: null, p99Ms: null });
    const stats = latencyStats([1, 2, 3, 100]);
    assert.equal(stats.maxMs, 100);
    assert.equal(stats.count, 4);
  });
  it("finds the thread's blocks in a CPU profile: a busy run over the bound, a system call's late sample, never idle time", () => {
    const frame = (functionName, url = "", lineNumber = 0) => ({ functionName, url, lineNumber, columnNumber: 0, scriptId: "0" });
    const profile = {
      nodes: [
        { id: 1, callFrame: frame("(root)"), children: [2, 3, 6] },
        { id: 2, callFrame: frame("(idle)") },
        { id: 3, callFrame: frame("serve", "file:///x/apps/openbots/src/supervisor.mjs", 9), children: [4, 5] },
        { id: 4, callFrame: frame("readRuleAudit", "file:///x/apps/openbots/src/control/rules.mjs", 99) },
        { id: 5, callFrame: frame("fsyncSync", "node:fs", 1) },
        { id: 6, callFrame: frame("(garbage collector)") },
      ],
      // idle 10 ms, a 60 ms run (55 in readRuleAudit, 5 GC), idle, a 3 ms run, idle, an 88 ms fsync in one sample
      samples: [2, 4, 4, 4, 4, 4, 6, 2, 4, 2, 5, 2],
      timeDeltas: [10_000, 11_000, 11_000, 11_000, 11_000, 11_000, 5_000, 20_000, 3_000, 1_000, 88_000, 1_000],
    };
    const blocks = profileBlocks(profile, { overMs: 50 });
    assert.equal(blocks.length, 2);
    assert.deepEqual([blocks[0].startMs, blocks[0].ms, blocks[0].longestSampleMs], [10, 60, 11]);
    assert.deepEqual(blocks[0].functions.map((entry) => [entry.name, entry.ms]), [["readRuleAudit apps/openbots/src/control/rules.mjs:100", 55], ["(garbage collector)", 5]]);
    assert.deepEqual(blocks[0].stack, ["readRuleAudit apps/openbots/src/control/rules.mjs:100", "serve apps/openbots/src/supervisor.mjs:10"]);
    assert.deepEqual([blocks[1].startMs, blocks[1].ms, blocks[1].longestSampleMs], [94, 88, 88]);
    assert.equal(blocks[1].stack[0], "fsyncSync node:fs:2");
    assert.equal(profileBlocks(profile, { overMs: 100 }).length, 0);
  });

  it("takes the first sample at or after each minute, and none past the run's end", () => {
    const samples = [0, 30, 60, 90, 1200, 1230].map((elapsedS) => ({ elapsedS }));
    const marks = atMinutes(samples, [1, 20, 60]);
    assert.deepEqual(marks.map((mark) => [mark.minute, mark.sample?.elapsedS ?? null]), [[1, 60], [20, 1200], [60, null]]);
  });
});

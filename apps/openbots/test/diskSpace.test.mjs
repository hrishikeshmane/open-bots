import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { diskFullText, diskProblem, LOW_DISK_BYTES, roomWords, startDiskProblem } from "../src/diskSpace.mjs";

/** The tail of what the server's `auth session issue` wrote on a full disk (a 12 MB tmpfs). */
const SERVER_OUTPUT = `{
  reason: {
    _tag: 'Unknown',
    module: 'FileSystem',
    method: 'writeAll',
    syscall: 'write',
    cause: [Error: ENOSPC: no space left on device, write] {
      code: 'ENOSPC',
    }
  }
}`;
const statfsWith = (free) => () => ({ bavail: free / 4096, bsize: 4096 });

describe("a full disk under the state folder", () => {
  it("knows the server's full-disk failures and nothing else", () => {
    assert.equal(diskFullText(SERVER_OUTPUT), true);
    assert.equal(diskFullText("SqliteError: SQLITE_FULL: database or disk is full"), true);
    for (const text of ["", null, "auth session issue failed: }", "EACCES: permission denied, open 'x'", "the server is busy (SQLITE_BUSY)"]) assert.equal(diskFullText(text), false, String(text));
  });

  it("after a failed command says the disk is full and how much is left, in MB", () => {
    assert.deepEqual(diskProblem("/s", { shown: "~/.openbots/t3", failed: true, statfs: statfsWith(0) }), { bytes: 0, text: "the disk holding ~/.openbots/t3 is full (no room left)" });
    assert.match(diskProblem("/s", { shown: "~/s", failed: true, statfs: statfsWith(12 * 1024 * 1024) }).text, /is full \(12 MB left\)$/);
    assert.equal(diskProblem("/s", { shown: "~/s", failed: true, statfs: () => { throw new Error("ENOSYS"); } }).text, "the disk holding ~/s is full");
  });

  it("unasked (status), speaks only when the disk is nearly full", () => {
    assert.equal(diskProblem("/s", { statfs: statfsWith(LOW_DISK_BYTES) }), null);
    assert.equal(diskProblem("/s", { statfs: statfsWith(10 * 1024 ** 3) }), null);
    assert.equal(diskProblem("/s", { statfs: () => { throw new Error("ENOENT"); } }), null);
    assert.equal(diskProblem("/s", { shown: "~/s", statfs: statfsWith(5 * 1024 * 1024) }).text, "the disk holding ~/s is almost full (5 MB left)");
    assert.equal(diskProblem("/s", { shown: "~/s", statfs: statfsWith(0) }).text, "the disk holding ~/s is full (no room left)");
  });

  it("a start that failed: the disk when the server's log says so or nothing fits, never for a server that failed with room", () => {
    const log = "ServerOwnershipError: Could not acquire server ownership of /s.\n  [cause]: Error: database or disk is full";
    const text = (free, serverLog) => startDiskProblem("/s", serverLog, { shown: "~/s", statfs: statfsWith(free) })?.text ?? null;
    assert.equal(text(80 * 1024, log), "the disk holding ~/s is full (under 1 MB left)");
    assert.equal(text(5 * 1024 * 1024, log), "the disk holding ~/s is full (5 MB left)", "some room came back since");
    assert.equal(text(0, ""), "the disk holding ~/s is full (no room left)", "its log may be on that disk too");
    assert.equal(text(5 * 1024 * 1024, "Error: boom"), null);
    assert.equal(startDiskProblem("/s", "", { statfs: () => { throw new Error("ENOSYS"); } }), null);
  });

  it("says room plainly", () => {
    assert.equal(roomWords(0), "no room");
    assert.equal(roomWords(1000), "under 1 MB");
    assert.equal(roomWords(3 * 1024 ** 3 + 1), "3.0 GB");
  });
});

describe("the launcher's log line for a failed server command", async () => {
  const { failureWords } = await import("../src/limits/t3.mjs");
  it("says a full disk, never the JSON stack's last brace", () => {
    assert.equal(failureWords({ status: 1, stderr: SERVER_OUTPUT, stdout: "" }), "its disk is full");
  });
  it("keeps the last line with words in it that is not a stack frame", () => {
    const stderr = "Error: migrations are still running\n    at auth.runWithEnvironmentAuth (definition) (file:///x/server.mjs:1:2)\n}";
    assert.equal(failureWords({ status: 1, stderr, stdout: "" }), "Error: migrations are still running");
    assert.equal(failureWords({ status: 3, stderr: "}\n", stdout: "" }), "exit 3");
  });
});

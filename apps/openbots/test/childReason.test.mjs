// A failed tar (or any program the launcher runs) is never reported with an empty reason (#208's
// "doesn't unpack: " after a stop cut the unpack): what it printed, why it couldn't start, the
// signal that stopped it, or its exit code.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, it } from "node:test";

import { childReason } from "../src/childReason.mjs";

describe("childReason", () => {
  it("says what the program printed", () => {
    assert.equal(childReason("tar", { status: 2, stderr: "  tar: this does not look like a tar archive\n" }), "tar: this does not look like a tar archive");
  });

  it("a program stopped by a signal says so, even when it printed nothing (a stop during an unpack)", () => {
    const run = spawnSync("sh", ["-c", "kill -TERM $$"], { encoding: "utf8" });
    assert.equal(run.signal, "SIGTERM");
    assert.equal(childReason("tar", run), "tar was stopped by SIGTERM before it finished");
    assert.equal(childReason("tar", { status: null, signal: "SIGKILL", stderr: "gzip: stdin: Broken pipe" }), "tar was stopped by SIGKILL before it finished (gzip: stdin: Broken pipe)");
  });

  it("a program that couldn't start says why", () => {
    const run = spawnSync("openbots-no-such-program-here", [], { encoding: "utf8" });
    assert.match(childReason("tar", run), /^tar could not run: .*ENOENT/);
  });

  it("an exit with nothing printed names the code", () => {
    assert.equal(childReason("tar", spawnSync("sh", ["-c", "exit 2"], { encoding: "utf8" })), "tar exited 2 and printed nothing");
    assert.equal(childReason("tar", {}), "tar exited with no code and printed nothing");
  });

  it("is never empty and never longer than its cap plus the words around it", () => {
    for (const run of [{}, { stderr: "   " }, { status: 1 }, { signal: "SIGHUP" }, { error: new Error("") }, { stderr: "x".repeat(5000) }]) {
      const reason = childReason("tar", run);
      assert.ok(reason.trim().length > 0, JSON.stringify(run));
      assert.ok(reason.length <= 360, JSON.stringify(run));
    }
  });
});

// A failed tar (or any program the launcher runs) is never reported with an empty reason (#208's
// "doesn't unpack: " after a stop cut the unpack): what it printed, why it couldn't start, the
// signal that stopped it, or its exit code.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import { childReason } from "../src/childReason.mjs";
import { patchElf } from "../src/runtime.mjs";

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

describe("patchelf on Executor's programs (a stop during a first start on an old glibc)", () => {
  it("a patchelf stopped by the stop, or one that fails, says why", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-patchelf-"));
    try {
      const patchelf = path.join(dir, "patchelf");
      fs.writeFileSync(patchelf, "#!/bin/sh\nkill -TERM $$\n", { mode: 0o755 });
      assert.throws(() => patchElf(patchelf, "/glibc", path.join(dir, "executor")), /--set-rpath .* failed: patchelf was stopped by SIGTERM before it finished$/);
      fs.writeFileSync(patchelf, "#!/bin/sh\necho 'cannot find section .dynamic' >&2\nexit 1\n", { mode: 0o755 });
      assert.throws(() => patchElf(patchelf, "/glibc", path.join(dir, "executor")), /failed: cannot find section \.dynamic$/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

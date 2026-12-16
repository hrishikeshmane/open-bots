// `npm run dev` stops Vite by the pids under it (scripts/dev.mjs): the `ps` it reads them from must
// give parent links on every host's ps, procps-ng 3.3 included.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { describe, it } from "node:test";

import { PS_TREE_ARGS, childrenByParent, descendants } from "../lib/processTree.mjs";

describe("processTree", () => {
  it("finds a child and a grandchild of this process in the real ps output", async () => {
    // node → sh → sleep: two levels, like ws.mjs → pnpm → vp dev.
    const child = spawn("sh", ["-c", "sleep 30 & wait"], { stdio: "ignore" });
    let tree = [];
    try {
      for (let tries = 0; tries < 50 && tree.length < 2; tries += 1) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        const table = spawnSync("ps", PS_TREE_ARGS, { encoding: "utf8" }).stdout;
        tree = descendants(process.pid, table);
      }
      assert.ok(tree.includes(child.pid), `the child ${child.pid} is among ${JSON.stringify(tree)}`);
      assert.ok(tree.length >= 2, `a grandchild is found too: ${JSON.stringify(tree)}`);
    } finally {
      // By pid, grandchild first (the ones this test made; never by name).
      for (const pid of [...tree].reverse()) {
        try {
          process.kill(pid, "SIGKILL");
        } catch {
          // already gone
        }
      }
      child.kill("SIGKILL");
    }
  });

  it("reads pid/ppid pairs and skips a header or blank line", () => {
    const table = ",ppid=\n    1     0\n   10     1\n   11    10\n   12    11\n\n   20     1\n";
    assert.deepEqual(childrenByParent(table).get(10), [11]);
    assert.deepEqual(descendants(10, table), [11, 12]);
    assert.deepEqual(descendants(99, table), []);
  });
});

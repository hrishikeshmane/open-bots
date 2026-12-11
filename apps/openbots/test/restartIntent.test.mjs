import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import { clearRestartIntent, markRestartIntent, RESTART_INTENT_MAX_AGE_MS, restartIntended } from "../src/restartIntent.mjs";

describe("restart intent (qa-fresh Q-05)", () => {
  it("a restart says it will come back; a stop on purpose, a stale or cleared intent does not", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "obt-intent-"));
    try {
      const now = 1_800_000_000_000;
      // A stop: no intent left.
      assert.equal(restartIntended(dir, now), false);
      markRestartIntent(dir, now);
      assert.equal(restartIntended(dir, now + 1_000), true);
      assert.equal(fs.statSync(path.join(dir, "restart-intent")).mode & 0o777, 0o600);
      // A restart that died before it cleaned up is not a later stop's.
      assert.equal(restartIntended(dir, now + RESTART_INTENT_MAX_AGE_MS), false);
      clearRestartIntent(dir);
      assert.equal(restartIntended(dir, now + 1_000), false);
      clearRestartIntent(dir);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

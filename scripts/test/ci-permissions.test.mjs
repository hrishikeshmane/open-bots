// Every workflow says its token's permissions at the top, read-only (sec-beta P3): a job that
// needs more asks for it on the job.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

const WORKFLOWS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", ".github", "workflows");

describe("CI workflows", () => {
  it("each has a top-level permissions block granting only contents: read", () => {
    const files = fs.readdirSync(WORKFLOWS).filter((name) => /\.ya?ml$/u.test(name));
    assert.ok(files.length > 0);
    for (const name of files) {
      const text = fs.readFileSync(path.join(WORKFLOWS, name), "utf8");
      const block = /^permissions:\n((?:[ \t]+\S.*\n)+)/mu.exec(text);
      assert.ok(block, `${name}: no top-level permissions block`);
      assert.deepEqual(block[1].trim().split("\n").map((line) => line.trim()), ["contents: read"], name);
    }
  });
});

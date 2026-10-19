// The scratch cleanup's fallback opens up only what is inside the scratch dir (privacy review L4).
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";

import { openUp, scratchDir } from "./scratch.mjs";

describe("scratch.mjs openUp", () => {
  it("opens the dir's own entries and never follows a link out of it", () => {
    const outside = scratchDir("openbots-scratch-outside-");
    const target = path.join(outside, "target");
    fs.writeFileSync(target, "x", { mode: 0o400 });
    fs.chmodSync(outside, 0o500);
    const dir = scratchDir("openbots-scratch-test-");
    fs.mkdirSync(path.join(dir, "sub"));
    fs.writeFileSync(path.join(dir, "sub", "file"), "y", { mode: 0o400 });
    fs.symlinkSync(target, path.join(dir, "sub", "link-file"));
    fs.symlinkSync(outside, path.join(dir, "link-dir"));
    fs.chmodSync(path.join(dir, "sub"), 0o500);
    openUp(dir);
    assert.equal(fs.statSync(path.join(dir, "sub")).mode & 0o777, 0o700);
    assert.equal(fs.statSync(path.join(dir, "sub", "file")).mode & 0o777, 0o700);
    assert.equal(fs.statSync(target).mode & 0o777, 0o400, "a link's target outside is left as it was");
    assert.equal(fs.statSync(outside).mode & 0o777, 0o500);
    fs.chmodSync(outside, 0o700);
  });
});

// Whether a Mac has Apple's command line tools (src/macDevTools.mjs), from `xcode-select -p` and the
// developer dir it names, with both stood in: nothing here runs a Mac tool.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { macDeveloperTools } from "../src/macDevTools.mjs";

const answers = (status, stdout, error) => () => (error ? { error: new Error(error), status: null, stdout: "" } : { status, stdout, stderr: status === 0 ? "" : "xcode-select: error: unable to get active developer directory" });

describe("macDeveloperTools", () => {
  it("is ok when the active developer dir has git (the command line tools or Xcode)", () => {
    for (const dir of ["/Library/Developer/CommandLineTools", "/Applications/Xcode.app/Contents/Developer"]) {
      const looked = [];
      const found = macDeveloperTools({ platform: "darwin", run: answers(0, `${dir}\n`), exists: (file) => (looked.push(file), true) });
      assert.deepEqual(found, { state: "ok", dir });
      assert.deepEqual(looked, [`${dir}/usr/bin/git`]);
    }
  });
  it("is missing with no developer dir, or one an update emptied", () => {
    assert.deepEqual(macDeveloperTools({ platform: "darwin", run: answers(2, ""), exists: () => true }), { state: "missing", dir: null });
    assert.deepEqual(macDeveloperTools({ platform: "darwin", run: answers(0, "/Library/Developer/CommandLineTools\n"), exists: () => false }), { state: "missing", dir: "/Library/Developer/CommandLineTools" });
  });
  it("says nothing it can't know: xcode-select not there to ask, or not a Mac", () => {
    assert.equal(macDeveloperTools({ platform: "darwin", run: answers(0, "", "spawn xcode-select ENOENT"), exists: () => true }).state, "unknown");
    let ran = false;
    assert.equal(macDeveloperTools({ platform: "linux", run: () => ((ran = true), {}), exists: () => true }).state, "n/a");
    assert.equal(ran, false);
  });
});

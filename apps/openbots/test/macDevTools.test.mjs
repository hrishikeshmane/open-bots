// Whether a Mac has Apple's command line tools (src/macDevTools.mjs), from `xcode-select -p` and the
// developer dir it names, and the lookup cache the launcher fills for the Bots, with every Mac tool
// stood in: nothing here runs one.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { fillXcrunCache, macDeveloperTools, xcrunCacheFile } from "../src/macDevTools.mjs";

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

describe("fillXcrunCache", () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-xcrun-"));
  after(() => {
    for (const dir of [path.join(scratch, "xcrun")]) if (fs.existsSync(dir)) fs.chmodSync(dir, 0o700);
    fs.rmSync(scratch, { recursive: true, force: true });
  });
  const ok = () => ({ state: "ok", dir: "/Library/Developer/CommandLineTools" });
  /** Apple's stand-ins as far as the cache goes: each run adds its line to the file `xcrun_db` names. */
  const stand = (calls) => (command, args, options) => {
    calls.push([command, args, options.env.xcrun_db]);
    fs.appendFileSync(options.env.xcrun_db, `${command}\n`);
    return { status: 0 };
  };

  it("fills the Bots' cache with git's and python3's lookups, afresh, then makes it read-only", () => {
    const calls = [];
    const file = xcrunCacheFile(scratch);
    assert.equal(file, path.join(scratch, "xcrun", "db"));
    assert.deepEqual(fillXcrunCache(scratch, { platform: "darwin", run: stand(calls), devTools: ok }), { filled: true, problem: null });
    assert.deepEqual(calls.map(([command, args, db]) => [command, args.join(" "), db]), [["/usr/bin/git", "--version", file], ["/usr/bin/python3", "-c ", file]]);
    assert.equal(fs.statSync(file).mode & 0o777, 0o400);
    assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o500);
    // A second fill starts from nothing: an old answer (an Xcode since moved) is never kept.
    assert.equal(fillXcrunCache(scratch, { platform: "darwin", run: stand([]), devTools: ok }).filled, true);
    assert.equal(fs.readFileSync(file, "utf8"), "/usr/bin/git\n/usr/bin/python3\n");
  });

  it("runs nothing off a Mac or without the tools (their stand-ins would offer to install them), and leaves no cache when a run fails", () => {
    const calls = [];
    assert.deepEqual(fillXcrunCache(scratch, { platform: "linux", run: stand(calls), devTools: ok }), { filled: false, problem: null });
    assert.deepEqual(fillXcrunCache(scratch, { platform: "darwin", run: stand(calls), devTools: () => ({ state: "missing", dir: null }) }), { filled: false, problem: "no developer tools" });
    assert.deepEqual(calls, []);
    const failing = fillXcrunCache(scratch, { platform: "darwin", run: () => ({ status: 1 }), devTools: ok });
    assert.deepEqual(failing, { filled: false, problem: "/usr/bin/git --version: exit 1" });
    assert.equal(fs.existsSync(path.join(scratch, "xcrun")), false);
  });
});

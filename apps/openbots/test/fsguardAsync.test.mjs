// writeManagedAsync (fsguard.mjs): writeManaged's steps with the wait for the disk off the launcher's
// thread. What must hold: the data is on disk (fsync'ed) before the rename that names it, the
// folder is checked again after the wait, two writes of one file land in the order called, and
// a failed fsync leaves the old file and no temp file.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";

import { fdChecksAvailable, writeManaged, writeManagedAsync } from "../src/control/fsguard.mjs";

const cjsFs = createRequire(import.meta.url)("node:fs");
const originals = { fsync: cjsFs.fsync, fsyncSync: cjsFs.fsyncSync, renameSync: cjsFs.renameSync };
function patch(name, replacement) {
  cjsFs[name] = replacement;
  syncBuiltinESMExports();
}
afterEach(() => {
  Object.assign(cjsFs, originals);
  syncBuiltinESMExports();
});

function scratch() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-fsguard-async-")));
  const root = path.join(base, "root");
  const outside = path.join(base, "outside");
  fs.mkdirSync(path.join(root, "bot"), { recursive: true });
  fs.mkdirSync(outside);
  return { base, root, outside, cleanup: () => fs.rmSync(base, { recursive: true, force: true }) };
}
const tmpFiles = (dir) => fs.readdirSync(dir).filter((name) => name.startsWith(".tmp-"));
/** The inode an fd is open on. */
const inoOf = (fd) => fs.fstatSync(fd).ino;

describe("writeManagedAsync", () => {
  it("writes what writeManaged writes, fsyncs each file before its rename, and never on the thread", async () => {
    const box = scratch();
    try {
      const events = [];
      patch("fsyncSync", () => {
        throw new Error("fsyncSync on the thread");
      });
      patch("fsync", (fd, callback) => {
        events.push(["fsync", inoOf(fd)]);
        return originals.fsync(fd, callback);
      });
      patch("renameSync", (from, to) => {
        events.push(["rename", fs.lstatSync(from).ino]);
        return originals.renameSync(from, to);
      });
      const files = await Promise.all(["a.json", "b.json", "c.json"].map((name, index) => writeManagedAsync(box.root, ["bot", name], `{"n":${index}}\n`, { mode: 0o640 })));
      assert.deepEqual(files, ["a.json", "b.json", "c.json"].map((name) => path.join(box.root, "bot", name)));
      for (const [index, file] of files.entries()) {
        assert.equal(fs.readFileSync(file, "utf8"), `{"n":${index}}\n`);
        assert.equal(fs.statSync(file).mode & 0o777, 0o640);
        const ino = fs.statSync(file).ino;
        const synced = events.findIndex(([kind, at]) => kind === "fsync" && at === ino);
        const renamed = events.findIndex(([kind, at]) => kind === "rename" && at === ino);
        assert.ok(synced !== -1 && renamed !== -1 && synced < renamed, `${file}: fsync before rename (${JSON.stringify(events)})`);
      }
      assert.deepEqual(tmpFiles(path.join(box.root, "bot")), []);
      // The same file the sync way, for the bytes and mode.
      Object.assign(cjsFs, originals);
      syncBuiltinESMExports();
      writeManaged(box.root, ["bot", "sync.json"], `{"n":0}\n`, { mode: 0o640 });
      assert.equal(fs.readFileSync(path.join(box.root, "bot", "sync.json"), "utf8"), fs.readFileSync(files[0], "utf8"));
      assert.equal(fs.statSync(path.join(box.root, "bot", "sync.json")).mode & 0o777, 0o640);
    } finally {
      box.cleanup();
    }
  });

  it("checks the folder again after the wait: a folder swapped for a link meanwhile is refused, nothing lands outside", { skip: !fdChecksAvailable() && "needs fd checks (Linux)" }, async () => {
    const box = scratch();
    try {
      let swapped = false;
      patch("fsync", (fd, callback) =>
        originals.fsync(fd, (error) => {
          if (!swapped) {
            swapped = true;
            fs.renameSync(path.join(box.root, "bot"), path.join(box.root, "bot.moved"));
            fs.symlinkSync(box.outside, path.join(box.root, "bot"));
          }
          callback(error);
        }),
      );
      await assert.rejects(writeManagedAsync(box.root, ["bot", "allowlist.json"], "{}"), (error) => error.status === 409);
      assert.ok(swapped);
      assert.deepEqual(fs.readdirSync(box.outside), [], "no temp or target file outside");
      assert.deepEqual(fs.readdirSync(path.join(box.root, "bot.moved")), [], "no temp file left, nothing renamed in");
    } finally {
      box.cleanup();
    }
  });

  it("lands two writes of one file in the order they were called, even when the first one's disk is slower", async () => {
    const box = scratch();
    try {
      let calls = 0;
      patch("fsync", (fd, callback) => {
        calls += 1;
        // The first write's fsync answers last.
        const wait = calls === 1 ? 80 : 0;
        return originals.fsync(fd, (error) => setTimeout(() => callback(error), wait));
      });
      const first = writeManagedAsync(box.root, ["bot", "state.json"], "first\n");
      const second = writeManagedAsync(box.root, ["bot", "state.json"], "second\n");
      await Promise.all([first, second]);
      assert.equal(fs.readFileSync(path.join(box.root, "bot", "state.json"), "utf8"), "second\n");
      assert.equal(calls, 2);
    } finally {
      box.cleanup();
    }
  });

  it("a failed fsync leaves the file as it was and no temp file, and says why", async () => {
    const box = scratch();
    try {
      writeManaged(box.root, ["bot", "state.json"], "before\n");
      patch("fsync", (fd, callback) => originals.fsync(fd, () => callback(Object.assign(new Error("EIO: i/o error, fsync"), { code: "EIO" }))));
      await assert.rejects(writeManagedAsync(box.root, ["bot", "state.json"], "after\n"), /EIO/);
      assert.equal(fs.readFileSync(path.join(box.root, "bot", "state.json"), "utf8"), "before\n");
      assert.deepEqual(tmpFiles(path.join(box.root, "bot")), []);
      // The next write of the file is not held back by the failed one.
      Object.assign(cjsFs, originals);
      syncBuiltinESMExports();
      await writeManagedAsync(box.root, ["bot", "state.json"], "again\n");
      assert.equal(fs.readFileSync(path.join(box.root, "bot", "state.json"), "utf8"), "again\n");
    } finally {
      box.cleanup();
    }
  });
});

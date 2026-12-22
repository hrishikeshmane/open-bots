import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { fdChecksAvailable, GuardError, namedByFolders, readManaged, readManagedDir, statManaged, writeManaged } from "../src/control/fsguard.mjs";
import { listMemory, readMemory } from "../src/control/memory.mjs";
import { addAllowedOrigins, readAllowedOrigins } from "../src/control/token.mjs";
import { resolveLayout } from "../src/paths.mjs";

// The CommonJS fs object behind every `import * as fs`; patching it plus syncBuiltinESMExports()
// lets a test run code at an exact point inside writeManaged (a deterministic race).
const cjsFs = createRequire(import.meta.url)("node:fs");
const originals = { openSync: cjsFs.openSync, renameSync: cjsFs.renameSync, readlinkSync: cjsFs.readlinkSync, fsyncSync: cjsFs.fsyncSync };
function patch(name, replacement) {
  cjsFs[name] = replacement;
  syncBuiltinESMExports();
}
afterEach(() => {
  Object.assign(cjsFs, originals);
  syncBuiltinESMExports();
});

function scratch() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-fsguard-")));
  const root = path.join(base, "root");
  const outside = path.join(base, "outside");
  fs.mkdirSync(path.join(root, "bot"), { recursive: true });
  fs.mkdirSync(outside);
  return { base, root, outside, cleanup: () => fs.rmSync(base, { recursive: true, force: true }) };
}

/** Moves root/bot aside and puts a symlink to `outside` in its place. */
function swapParent({ root, outside }) {
  fs.renameSync(path.join(root, "bot"), path.join(root, "bot.moved"));
  fs.symlinkSync(outside, path.join(root, "bot"));
}

const tmpFiles = (dir) => fs.readdirSync(dir).filter((name) => name.startsWith(".tmp-"));

describe("writeManaged under a race", () => {
  it("leaves no temp file outside the root when the parent is swapped before the temp file is created", () => {
    const box = scratch();
    try {
      let swapped = false;
      patch("openSync", (file, ...rest) => {
        if (!swapped && String(file).includes(".tmp-")) {
          swapped = true;
          swapParent(box);
        }
        return originals.openSync(file, ...rest);
      });
      assert.throws(() => writeManaged(box.root, ["bot", "allowlist.json"], "{}"), /path changed/);
      assert.ok(swapped);
      assert.deepEqual(fs.readdirSync(box.outside), [], "no temp or target file outside");
      assert.deepEqual(tmpFiles(path.join(box.root, "bot.moved")), []);
    } finally {
      box.cleanup();
    }
  });

  it("unlinks its own file but never someone else's when the parent is swapped after the rename", () => {
    const box = scratch();
    try {
      fs.writeFileSync(path.join(box.outside, "allowlist.json"), "theirs");
      patch("renameSync", (from, to) => {
        originals.renameSync(from, to);
        if (String(to).endsWith("allowlist.json")) swapParent(box);
      });
      assert.throws(() => writeManaged(box.root, ["bot", "allowlist.json"], "ours"), /path changed/);
      assert.equal(fs.readFileSync(path.join(box.outside, "allowlist.json"), "utf8"), "theirs");
      assert.deepEqual(tmpFiles(box.outside), []);
      assert.deepEqual(tmpFiles(path.join(box.root, "bot.moved")), []);
    } finally {
      box.cleanup();
    }
  });

  it("removes the temp file when the write itself fails", () => {
    const box = scratch();
    try {
      patch("renameSync", () => {
        throw Object.assign(new Error("EIO: simulated"), { code: "EIO" });
      });
      assert.throws(() => writeManaged(box.root, ["bot", "manifest.json"], "{}"), /simulated/);
      assert.deepEqual(tmpFiles(path.join(box.root, "bot")), []);
    } finally {
      box.cleanup();
    }
  });

  it("writes normally (0600, no leftovers)", () => {
    const box = scratch();
    try {
      const file = writeManaged(box.root, ["bot", "manifest.json"], "{}");
      assert.equal(fs.readFileSync(file, "utf8"), "{}");
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
      assert.deepEqual(tmpFiles(path.join(box.root, "bot")), []);
    } finally {
      box.cleanup();
    }
  });
});

/**
 * Every file writeManaged creates (an open with O_CREAT), and what each rename moved: with
 * `tempDirs`, nothing is ever created in the target's folder; the file appears there only by
 * the rename, under its own name.
 */
function recordWrites() {
  const created = [];
  const renames = [];
  patch("openSync", (file, flags, ...rest) => {
    if (typeof flags === "number" && (flags & fs.constants.O_CREAT) !== 0) created.push(String(file));
    return originals.openSync(file, flags, ...rest);
  });
  patch("renameSync", (from, to) => {
    renames.push({ from: String(from), to: String(to), beside: fs.readdirSync(path.dirname(String(to))) });
    return originals.renameSync(from, to);
  });
  return { created, renames };
}

/** A filesystem other than os.tmpdir()'s (Linux's /dev/shm), or null. */
function otherFilesystem() {
  try {
    const shm = fs.realpathSync("/dev/shm");
    return fs.statSync(shm).dev !== fs.statSync(os.tmpdir()).dev && fs.statSync(shm).isDirectory() ? shm : null;
  } catch {
    return null;
  }
}

describe("writeManaged with tempDirs (a write into a Bot folder)", () => {
  it("makes the temp file in the launcher's dir, never in the target's folder, and renames it in", () => {
    const box = scratch();
    try {
      const launcherTmp = path.join(box.base, "control", "tmp");
      const writes = recordWrites();
      const file = writeManaged(box.root, ["bot", "AGENTS.md"], "rules\n", { mode: 0o644, tempDirs: [launcherTmp], verify: true });
      assert.equal(fs.readFileSync(file, "utf8"), "rules\n");
      assert.equal(fs.statSync(file).mode & 0o777, 0o644);
      assert.equal(writes.created.length, 1);
      assert.equal(path.dirname(writes.created[0]), launcherTmp, "created in the launcher's dir");
      // Renamed to its name inside the open Bot folder (Linux: through /proc/self/fd, like renameat).
      assert.deepEqual(writes.renames.map(({ from, to }) => [path.dirname(from), path.basename(to)]), [[launcherTmp, "AGENTS.md"]]);
      if (process.platform === "linux") assert.match(writes.renames[0].to, /^\/proc\/self\/fd\/\d+\/AGENTS\.md$/);
      assert.deepEqual(writes.renames[0].beside, [], "nothing in the Bot folder before the rename");
      assert.equal(fs.statSync(launcherTmp).mode & 0o777, 0o700);
      assert.deepEqual(fs.readdirSync(launcherTmp), [], "no leftovers");
    } finally {
      box.cleanup();
    }
  });

  it("uses the next temp dir when the first is on another filesystem (a rename can't cross: EXDEV), and refuses when none is on the target's", { skip: otherFilesystem() === null && "no second filesystem here" }, () => {
    const box = scratch();
    const shm = fs.mkdtempSync(path.join(otherFilesystem() ?? os.tmpdir(), "openbots-fsguard-"));
    try {
      // The Bots root on another filesystem than the state root (box.base, under os.tmpdir()).
      const bots = path.join(shm, "projects");
      fs.mkdirSync(path.join(bots, "bot"), { recursive: true });
      const launcherTmp = path.join(box.base, "control", "tmp");
      const fallback = path.join(bots, ".openbots-tmp");
      const writes = recordWrites();
      const file = writeManaged(bots, ["bot", "AGENTS.md"], "rules\n", { tempDirs: [launcherTmp, fallback], verify: true });
      assert.equal(fs.readFileSync(file, "utf8"), "rules\n");
      assert.equal(path.dirname(writes.created[0]), fallback);
      assert.deepEqual(writes.renames[0].beside, [], "nothing in the Bot folder before the rename");
      assert.deepEqual(fs.readdirSync(fallback), []);
      // Only dirs on another filesystem: nothing written anywhere.
      assert.throws(() => writeManaged(bots, ["bot", "other.md"], "x", { tempDirs: [launcherTmp] }), (error) => error.status === 409 && /temp dir/.test(error.message));
      assert.deepEqual(fs.readdirSync(path.join(bots, "bot")), ["AGENTS.md"]);
      assert.equal(fs.existsSync(launcherTmp), false, "the dir on the other filesystem never made or used");
    } finally {
      fs.rmSync(shm, { recursive: true, force: true });
      box.cleanup();
    }
  });

  it("with verify: a file that doesn't hold what was written right after the rename is reported (409) and left as it is", () => {
    const box = scratch();
    try {
      patch("renameSync", (from, to) => {
        originals.renameSync(from, to);
        // Someone writes to it between the rename and the read back.
        if (String(to).endsWith("AGENTS.md")) fs.appendFileSync(String(to), "- and mine\n");
      });
      assert.throws(
        () => writeManaged(box.root, ["bot", "AGENTS.md"], "rules\n", { tempDirs: [path.join(box.base, "tmp")], verify: true }),
        (error) => error.status === 409 && /changed right after/.test(error.message),
      );
      assert.equal(fs.readFileSync(path.join(box.root, "bot", "AGENTS.md"), "utf8"), "rules\n- and mine\n", "not removed: the caller reports it");
    } finally {
      box.cleanup();
    }
  });
});

describe("reads never follow a folder swapped for a link between the walk and the open (security review, round 2)", () => {
  /** root/bot/memory/a/x.md is the Bot's; outside/a/x.md is not. Just before the open, memory/a becomes a link to outside/a. */
  function swapped() {
    const box = scratch();
    fs.mkdirSync(path.join(box.root, "bot", "memory", "a"), { recursive: true });
    fs.writeFileSync(path.join(box.root, "bot", "memory", "a", "x.md"), "mine");
    fs.mkdirSync(path.join(box.outside, "a"));
    fs.writeFileSync(path.join(box.outside, "a", "x.md"), "SECRET");
    let done = false;
    patch("openSync", (file, ...rest) => {
      if (!done && String(file).includes(`${path.sep}memory${path.sep}`)) {
        done = true;
        fs.renameSync(path.join(box.root, "bot", "memory", "a"), path.join(box.root, "bot", "memory", "a.real"));
        fs.symlinkSync(path.join(box.outside, "a"), path.join(box.root, "bot", "memory", "a"));
      }
      return originals.openSync(file, ...rest);
    });
    return box;
  }

  const noProc = () => patch("readlinkSync", (file, ...rest) => (String(file).startsWith("/proc/self/fd/") ? (() => { throw Object.assign(new Error("no /proc"), { code: "ENOENT" }); })() : originals.readlinkSync(file, ...rest)));
  /** Runs `fn` as if on a host with neither /proc nor macOS's O_NOFOLLOW_ANY, then puts the platform back. */
  const asOtherHost = (fn) => {
    const real = Object.getOwnPropertyDescriptor(process, "platform");
    Object.defineProperty(process, "platform", { value: "freebsd", configurable: true });
    try {
      return fn();
    } finally {
      Object.defineProperty(process, "platform", real);
    }
  };

  it("readManaged refuses it (Linux: the fd's own path; macOS: O_NOFOLLOW_ANY at the open)", () => {
    const box = swapped();
    try {
      assert.throws(() => readManaged(path.join(box.root, "bot"), ["memory", "a", "x.md"], { maxBytes: 1024 }), (error) => error.status === 409 || error.status === 403);
    } finally {
      box.cleanup();
    }
  });

  it("Linux: a /proc readlink that fails fails closed, never falls back to a walk (round 3)", () => {
    const box = scratch();
    try {
      fs.mkdirSync(path.join(box.root, "bot", "memory"), { recursive: true });
      fs.writeFileSync(path.join(box.root, "bot", "MEMORY.md"), "m");
      noProc();
      if (process.platform === "linux") assert.throws(() => readManaged(path.join(box.root, "bot"), ["MEMORY.md"], { maxBytes: 10 }), (error) => error.status === 409);
    } finally {
      box.cleanup();
    }
  });

  it("on a host with neither, a phone's read (strictFolders) never reaches into a folder: the re-walk could be raced (round 3)", () => {
    const box = scratch();
    try {
      fs.mkdirSync(path.join(box.root, "bot", "memory", "a"), { recursive: true });
      fs.writeFileSync(path.join(box.root, "bot", "memory", "a", "x.md"), "mine");
      fs.writeFileSync(path.join(box.root, "bot", "MEMORY.md"), "root");
      noProc();
      asOtherHost(() => {
        const bot = path.join(box.root, "bot");
        assert.throws(() => readManaged(bot, ["memory", "a", "x.md"], { maxBytes: 64, strictFolders: true }), (error) => error.status === 409 && error.code === "no_fd_check");
        assert.throws(() => statManaged(bot, ["memory", "a", "x.md"], { strictFolders: true }), (error) => error.code === "no_fd_check");
        assert.throws(() => readManagedDir(bot, ["memory"], { strictFolders: true }), (error) => error.code === "no_fd_check");
        assert.equal(readManaged(bot, ["MEMORY.md"], { maxBytes: 64, strictFolders: true }).toString(), "root", "root-level files stay readable");
        // The computer's own reads keep the re-walk (dev and inode of the fd).
        assert.equal(readManaged(bot, ["memory", "a", "x.md"], { maxBytes: 64 }).toString(), "mine");
        assert.deepEqual(readManagedDir(bot, ["memory"]).map((entry) => entry.name), ["a"]);
      });
    } finally {
      box.cleanup();
    }
  });

  it("the reviewer's race (dir, link at the open, dir at the re-walk's first lstat, link at its last) can't reach a phone on a host with neither", () => {
    const box = swapped();
    try {
      noProc();
      asOtherHost(() => assert.throws(() => readManaged(path.join(box.root, "bot"), ["memory", "a", "x.md"], { maxBytes: 1024, singleLink: true, strictFolders: true }), (error) => error.status === 409));
    } finally {
      box.cleanup();
    }
  });

  it("statManaged and readManagedDir refuse it too", () => {
    const box = swapped();
    try {
      assert.throws(() => statManaged(path.join(box.root, "bot"), ["memory", "a", "x.md"]), (error) => error.status === 409 || error.status === 403);
    } finally {
      box.cleanup();
    }
    const listing = swapped();
    try {
      // memory/a itself swapped: O_NOFOLLOW refuses it at the open (403); a folder above it is caught by the fd check (409).
      assert.throws(() => readManagedDir(path.join(listing.root, "bot"), ["memory", "a"]), (error) => error.status === 403 || error.status === 409);
    } finally {
      listing.cleanup();
    }
    const deeper = swapped();
    try {
      fs.mkdirSync(path.join(deeper.root, "bot", "memory", "a", "b"));
      fs.mkdirSync(path.join(deeper.outside, "a", "b"));
      fs.writeFileSync(path.join(deeper.outside, "a", "b", "secret-name.md"), "x");
      assert.throws(() => readManagedDir(path.join(deeper.root, "bot"), ["memory", "a", "b"]), (error) => error.status === 409 || error.status === 403);
    } finally {
      deeper.cleanup();
    }
  });

  it("a listing is streamed and takes from a shared budget (round 3)", () => {
    const box = scratch();
    try {
      fs.mkdirSync(path.join(box.root, "bot", "memory"), { recursive: true });
      for (let index = 0; index < 50; index += 1) fs.mkdirSync(path.join(box.root, "bot", "memory", `d${index}`));
      const budget = { left: 20 };
      assert.equal(readManagedDir(path.join(box.root, "bot"), ["memory"], { maxEntries: 500, budget }).length, 20);
      assert.equal(budget.left, 0);
      assert.deepEqual(readManagedDir(path.join(box.root, "bot"), ["memory"], { maxEntries: 500, budget }), [], "an empty budget reads nothing");
    } finally {
      box.cleanup();
    }
  });

  it("without a swap they read, stat and list as before (and cap a listing)", () => {
    const box = scratch();
    try {
      fs.mkdirSync(path.join(box.root, "bot", "memory"), { recursive: true });
      for (let index = 0; index < 5; index += 1) fs.writeFileSync(path.join(box.root, "bot", "memory", `n${index}.md`), "x");
      assert.equal(readManaged(path.join(box.root, "bot"), ["memory", "n0.md"], { maxBytes: 10 }).toString(), "x");
      assert.equal(statManaged(path.join(box.root, "bot"), ["memory", "n0.md"]).size, 1);
      // Capped while streaming (the folder's own order), then sorted.
      const capped = readManagedDir(path.join(box.root, "bot"), ["memory"], { maxEntries: 3 }).map((entry) => entry.name);
      assert.equal(capped.length, 3);
      assert.deepEqual(capped, capped.toSorted());
      assert.ok(capped.every((name) => /^n[0-4]\.md$/.test(name)));
    } finally {
      box.cleanup();
    }
  });
});

describe("writes go through open folders: a folder swapped at any point never lets a file land outside (security review, round 4)", { skip: process.platform !== "linux" && "the fd write path is Linux's" }, () => {
  /** root/bot/memory/a is the Bot's folder; `toLink()` swaps it for a link to outside, `toReal()` back. */
  function racing() {
    const box = scratch();
    const a = path.join(box.root, "bot", "memory", "a");
    fs.mkdirSync(a, { recursive: true });
    // The unpatched calls: the swap itself must not trip the patches that trigger it.
    const toLink = () => {
      if (fs.lstatSync(a).isSymbolicLink()) return;
      originals.renameSync(a, `${a}.real`);
      fs.symlinkSync(box.outside, a);
    };
    const toReal = () => {
      if (!fs.lstatSync(a).isSymbolicLink()) return;
      fs.unlinkSync(a);
      originals.renameSync(`${a}.real`, a);
    };
    return { box, a, toLink, toReal };
  }
  const outsideFiles = (box) => fs.readdirSync(box.outside);
  const write = (box) => () => writeManaged(box.root, ["bot", "memory", "a", "evil.md"], "PHONE-CONTROLLED", { mode: 0o644 });

  it("the reviewer's order: a link at the temp open, real at the check, a link at the rename, real at the check after", () => {
    const { box, toLink, toReal } = racing();
    try {
      let created = false;
      let checks = 0;
      patch("openSync", (file, flags, ...rest) => {
        if (!created && typeof flags === "number" && (flags & fs.constants.O_CREAT) !== 0 && String(file).includes(".tmp-")) {
          created = true;
          toLink();
        }
        return originals.openSync(file, flags, ...rest);
      });
      patch("readlinkSync", (file, ...rest) => {
        if (created && String(file).startsWith("/proc/self/fd/")) {
          checks += 1;
          toReal();
        }
        return originals.readlinkSync(file, ...rest);
      });
      patch("renameSync", (from, to) => {
        toLink();
        return originals.renameSync(from, to);
      });
      try {
        write(box)();
      } catch (error) {
        assert.ok(error instanceof Error);
      }
      toReal();
      assert.deepEqual(outsideFiles(box), [], "nothing landed outside");
      assert.ok(checks >= 1);
      const inside = fs.readdirSync(path.join(box.root, "bot", "memory", "a")).filter((name) => !name.startsWith(".tmp-"));
      assert.ok(inside.length <= 1, "at most the file itself, inside the Bot's folder");
    } finally {
      box.cleanup();
    }
  });

  for (const [point, arm] of [
    ["the temp file's open", (toLink) => patch("openSync", (file, flags, ...rest) => {
      if (typeof flags === "number" && (flags & fs.constants.O_CREAT) !== 0 && String(file).includes(".tmp-")) toLink();
      return originals.openSync(file, flags, ...rest);
    })],
    ["the fsync", (toLink) => {
      const fsync = cjsFs.fsyncSync;
      patch("fsyncSync", (fd) => {
        toLink();
        return fsync(fd);
      });
    }],
    ["the rename", (toLink) => patch("renameSync", (from, to) => {
      toLink();
      return originals.renameSync(from, to);
    })],
    ["after the rename", (toLink) => patch("renameSync", (from, to) => {
      originals.renameSync(from, to);
      toLink();
    })],
  ]) {
    it(`a link from ${point} on: refused or written inside, never outside, no temp left`, () => {
      const { box, a, toLink, toReal } = racing();
      try {
        arm(toLink);
        let threw = null;
        try {
          write(box)();
        } catch (error) {
          threw = error;
        }
        Object.assign(cjsFs, originals);
        syncBuiltinESMExports();
        toReal();
        assert.deepEqual(outsideFiles(box), [], "nothing landed outside");
        assert.ok(threw === null || threw.status === 409 || threw.status === 403, String(threw));
        assert.deepEqual(fs.readdirSync(a).filter((name) => name.startsWith(".tmp-")), []);
      } finally {
        box.cleanup();
      }
    });
  }
});

describe("a write the folder refuses names the folder, not its /proc/self/fd path", { skip: (process.platform !== "linux" && "the fd write path is Linux's") || (process.getuid?.() === 0 && "root writes anywhere") }, () => {
  /** The control API's 403 keeps a path's last two parts (server.mjs): what the owner reads. */
  const shown = (error) => String(error.path).split(/[\\/]/).slice(-2).join("/");
  const quoted = (file) => new RegExp(`'${file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}'`);

  it("a folder on the way it can't make (the Bot folder read-only): memory/ under the Bot's folder", () => {
    const box = scratch();
    try {
      fs.chmodSync(path.join(box.root, "bot"), 0o500);
      assert.throws(
        () => writeManaged(box.root, ["bot", "memory", "notes.md"], "x"),
        (error) => {
          assert.equal(error.code, "EACCES");
          assert.equal(error.path, path.join(box.root, "bot", "memory"));
          assert.equal(shown(error), "bot/memory", "not “7/memory”");
          assert.doesNotMatch(error.message, /\/proc\/self\/fd/);
          assert.match(error.message, quoted(path.join(box.root, "bot", "memory")));
          return true;
        },
      );
    } finally {
      fs.chmodSync(path.join(box.root, "bot"), 0o700);
      box.cleanup();
    }
  });

  it("a file it can't put in a folder (memory/ read-only), its temp file beside it or in the launcher's dir: the file asked for", () => {
    const box = scratch();
    const memory = path.join(box.root, "bot", "memory");
    fs.mkdirSync(memory);
    const tempDir = path.join(box.base, "tmp");
    try {
      fs.chmodSync(memory, 0o500);
      for (const options of [{}, { tempDirs: [tempDir] }]) {
        assert.throws(
          () => writeManaged(box.root, ["bot", "memory", "notes.md"], "x", options),
          (error) => {
            assert.equal(error.code, "EACCES");
            // Never the temp file's name: the launcher's own, beside the file or renamed in from its dir.
            assert.equal(error.path, path.join(memory, "notes.md"), JSON.stringify(options));
            assert.equal(shown(error), "memory/notes.md");
            assert.match(error.message, quoted(path.join(memory, "notes.md")));
            assert.doesNotMatch(`${error.message} ${error.path} ${error.dest ?? ""}`, /\/proc\/self\/fd/);
            return true;
          },
        );
      }
      assert.deepEqual(fs.readdirSync(tempDir), [], "no temp file left");
    } finally {
      fs.chmodSync(memory, 0o700);
      box.cleanup();
    }
  });

  it("names only the fds it opened, and leaves guard errors alone", () => {
    const error = Object.assign(new Error("EACCES: permission denied, rename '/tmp/x/.tmp-1' -> '/proc/self/fd/7/notes.md'"), { code: "EACCES", syscall: "rename", path: "/tmp/x/.tmp-1", dest: "/proc/self/fd/7/notes.md" });
    namedByFolders(error, new Map([[7, "/state/projects/chief/memory"]]));
    assert.deepEqual([error.path, error.dest, error.message], ["/state/projects/chief/memory/notes.md", "/state/projects/chief/memory/notes.md", "EACCES: permission denied, rename '/tmp/x/.tmp-1' -> '/state/projects/chief/memory/notes.md'"]);
    const other = Object.assign(new Error("EACCES: permission denied, open '/proc/self/fd/71/a'"), { code: "EACCES", path: "/proc/self/fd/71/a" });
    namedByFolders(other, new Map([[7, "/state/projects/chief"]]));
    assert.equal(other.path, "/proc/self/fd/71/a", "fd 71 isn't fd 7");
    const guard = new GuardError(403, "refusing to follow a symlink at /proc/self/fd/7/x");
    assert.equal(namedByFolders(guard, new Map([[7, "/a"]])).message, "refusing to follow a symlink at /proc/self/fd/7/x");
  });
});

describe("a phone's read inside a Bot folder holds while the Bot's shell swaps a folder for a link, as fast as it can", { skip: !fdChecksAvailable() && "no fd checks on this host" }, () => {
  it("never reads, stats or lists what the link points at (macOS: O_NOFOLLOW_ANY; Linux: /proc/self/fd)", async () => {
    const box = scratch();
    const paths = controlPaths(resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(box.root, "state") } }), { home: box.base });
    const a = path.join(paths.projectsDir, "scout", "memory", "a");
    fs.mkdirSync(a, { recursive: true });
    fs.writeFileSync(path.join(paths.projectsDir, "scout", "bot.json"), "{}");
    fs.writeFileSync(path.join(a, "x.md"), "mine");
    fs.mkdirSync(path.join(box.outside, "a"));
    fs.writeFileSync(path.join(box.outside, "a", "x.md"), "SECRET");
    fs.writeFileSync(path.join(box.outside, "a", "leak.md"), "SECRET");
    // The swapper: memory/a becomes a link to outside/a and back, in a loop, in its own process.
    const source = `const fs = require("node:fs"); const [a, target, ms] = process.argv.slice(1); let swaps = 0; const end = Date.now() + Number(ms);
      while (Date.now() < end) { fs.renameSync(a, a + ".real"); fs.symlinkSync(target, a); fs.unlinkSync(a); fs.renameSync(a + ".real", a); swaps += 1; }
      console.log(swaps);`;
    const swapper = spawn(process.execPath, ["-e", source, a, path.join(box.outside, "a"), "2500"], { stdio: ["ignore", "pipe", "inherit"] });
    const swaps = new Promise((resolve) => swapper.stdout.on("data", (chunk) => resolve(Number(String(chunk).trim()))));
    const seen = { mine: 0, refused: 0, listed: 0 };
    try {
      const end = Date.now() + 2_000;
      while (Date.now() < end) {
        try {
          const read = readMemory(paths, "scout", ["memory", "a", "x.md"], class { constructor(body) { this.body = body; } }, { strict: true }).body.contents;
          assert.equal(read, "mine", "a strict read never returns the link's file");
          seen.mine += 1;
        } catch (error) {
          if (error instanceof assert.AssertionError) throw error;
          seen.refused += 1;
        }
        try {
          assert.notEqual(statManaged(path.join(paths.projectsDir, "scout"), ["memory", "a", "leak.md"], { strictFolders: true })?.size, 6, "never the link's file");
        } catch (error) {
          if (error instanceof assert.AssertionError) throw error;
        }
        const listed = listMemory(paths, "scout", { strict: true }).files.map((file) => file.path);
        assert.ok(!listed.includes("memory/a/leak.md"), `a phone's list names only the folder's own files: ${listed.join(", ")}`);
        if (listed.includes("memory/a/x.md")) seen.listed += 1;
        await new Promise((resolve) => setImmediate(resolve));
      }
    } finally {
      await new Promise((resolve) => swapper.on("exit", resolve));
      box.cleanup();
    }
    assert.ok((await swaps) > 100, "the swapper raced the reads");
    assert.ok(seen.mine > 0 && seen.refused > 0 && seen.listed > 0, `reads both got through and were refused mid-swap: ${JSON.stringify(seen)}`);
  });
});

describe("a read whose file another process replaces meanwhile (its atomic write)", { skip: process.platform === "linux" ? false : "Linux: the open file's path says it was replaced; macOS checks at the open" }, () => {
  /** Runs `replace()` between a read's open and its check of what it opened, the first `times` times. */
  const between = (times, replace) => {
    let left = times;
    patch("readlinkSync", (file, ...rest) => {
      if (left > 0 && String(file).startsWith("/proc/self/fd/")) {
        left -= 1;
        replace();
      }
      return originals.readlinkSync(file, ...rest);
    });
  };
  const replaceWith = (file, text) => {
    fs.writeFileSync(`${file}.next`, text);
    originals.renameSync(`${file}.next`, file);
  };

  it("reads the new file, and the allowed origins stay allowed while `pair` rewrites them", () => {
    const box = scratch();
    try {
      const file = path.join(box.root, "bot", "x.json");
      fs.writeFileSync(file, "old");
      between(1, () => replaceWith(file, "new"));
      assert.equal(readManaged(box.root, ["bot", "x.json"], { maxBytes: 64 }).toString(), "new");
      Object.assign(cjsFs, originals);
      addAllowedOrigins(box.root, ["http://127.0.0.1:5174"]);
      const origins = path.join(box.root, "origins.json");
      const same = fs.readFileSync(origins, "utf8");
      between(1, () => replaceWith(origins, same));
      assert.deepEqual(readAllowedOrigins(box.root), ["http://127.0.0.1:5174"]);
    } finally {
      box.cleanup();
    }
  });

  it("checks the new file as the first: one swapped for a link, or too big, is refused; one replaced every time is too, not read for ever", () => {
    const box = scratch();
    const file = path.join(box.root, "bot", "x.json");
    const read = () => readManaged(box.root, ["bot", "x.json"], { maxBytes: 8 });
    try {
      fs.writeFileSync(file, "old");
      fs.writeFileSync(path.join(box.outside, "secret"), "SECRET");
      between(1, () => (fs.rmSync(file), fs.symlinkSync(path.join(box.outside, "secret"), file)));
      assert.throws(read, (error) => error.status === 403);
      fs.rmSync(file);
      fs.writeFileSync(file, "old");
      between(1, () => replaceWith(file, "x".repeat(20)));
      assert.throws(read, (error) => error.status === 413);
      fs.writeFileSync(file, "old");
      let times = 0;
      between(1_000, () => (times += 1, replaceWith(file, "again")));
      assert.throws(read, (error) => error.status === 409);
      assert.ok(times >= 2 && times <= 10, `${times} tries`);
    } finally {
      box.cleanup();
    }
  });
});

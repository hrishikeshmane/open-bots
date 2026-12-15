import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import { installRuntime, pruneRuntimes } from "../src/runtime.mjs";

/** A stand-in for @t3code/t3-<platform>: a `t3` script plus bundled dirs. */
function fakePackage(root, version = "1.0.0", body = "") {
  const pkg = path.join(root, "pkg");
  fs.mkdirSync(path.join(pkg, "client"), { recursive: true });
  fs.mkdirSync(path.join(pkg, "node_modules", "dep"), { recursive: true });
  fs.writeFileSync(path.join(pkg, "client", "index.html"), "<html></html>");
  fs.writeFileSync(path.join(pkg, "t3"), `#!/bin/sh\n# ${body}\nif [ "$1" = "--version" ]; then echo "t3 v${version}"; exit 0; fi\nsleep 30\n`);
  fs.chmodSync(path.join(pkg, "t3"), 0o755);
  return pkg;
}

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-runtime-"));
  return { root, layout: { runtimeDir: path.join(root, "runtime") }, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

describe("installRuntime", () => {
  it("makes its copy of an installed (read-only) release writable, so patchelf can patch it and a stale copy can go", () => {
    const { root, layout, cleanup } = setup();
    const pkg = fakePackage(path.join(root, "release"));
    const readOnly = (dir) => {
      for (const name of fs.readdirSync(dir)) {
        const full = path.join(dir, name);
        if (fs.statSync(full).isDirectory()) readOnly(full);
        fs.chmodSync(full, fs.statSync(full).mode & 0o555);
      }
    };
    readOnly(pkg);
    try {
      const copy = installRuntime({ layout, pkgDir: pkg, version: "4.0.0", compat: false });
      assert.notEqual(fs.statSync(path.join(copy.dir, copy.binary)).mode & 0o200, 0);
      assert.notEqual(fs.statSync(path.join(copy.dir, "node_modules", "dep")).mode & 0o200, 0);
    } finally {
      fs.chmodSync(pkg, 0o755);
      for (const dir of ["client", "node_modules", path.join("node_modules", "dep")]) fs.chmodSync(path.join(pkg, dir), 0o755);
      cleanup();
    }
  });

  it("installs a self-contained copy keyed by version, not by checkout", () => {
    const { root, layout, cleanup } = setup();
    try {
      const first = installRuntime({ layout, pkgDir: fakePackage(path.join(root, "checkout-a")), version: "1.0.0", compat: false });
      assert.match(path.basename(first.dir), /^t3-1\.0\.0-/);
      assert.ok(fs.existsSync(path.join(first.dir, "client", "index.html")));
      assert.equal(fs.lstatSync(path.join(first.dir, "client")).isSymbolicLink(), false);
      // A second worktree with the same version reuses it without writing.
      const inode = fs.statSync(path.join(first.dir, first.binary)).ino;
      const second = installRuntime({ layout, pkgDir: fakePackage(path.join(root, "checkout-b")), version: "1.0.0", compat: false });
      assert.equal(second.dir, first.dir);
      assert.equal(fs.statSync(path.join(second.dir, second.binary)).ino, inode);
    } finally {
      cleanup();
    }
  });

  it("never writes into a runtime whose binary is running", async () => {
    const { root, layout, cleanup } = setup();
    try {
      const first = installRuntime({ layout, pkgDir: fakePackage(path.join(root, "a")), version: "2.0.0", compat: false });
      // Its own process group: the stand-in is a shell script whose `sleep 30` is a child of its own,
      // and both are stopped below (a SIGKILL of the shell alone left the sleep running past the file).
      const binary = path.join(first.dir, first.binary);
      const running = spawn(binary, [], { stdio: "ignore", detached: true });
      // Running once the shell has the script (its command line names it), not after a fixed wait.
      const cmdline = () => {
        try {
          return fs.readFileSync(`/proc/${running.pid}/cmdline`, "utf8");
        } catch {
          return "";
        }
      };
      for (const deadline = Date.now() + 10_000; fs.existsSync("/proc") && !cmdline().includes(binary); ) {
        assert.ok(Date.now() < deadline, `the stand-in binary never started: ${JSON.stringify(cmdline())}`);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      if (!fs.existsSync("/proc")) await new Promise((resolve) => setTimeout(resolve, 100));
      // A different build of the same version (size differs): installed beside it, old one moved aside.
      const next = installRuntime({ layout, pkgDir: fakePackage(path.join(root, "b"), "2.0.0", "a longer body changes the size"), version: "2.0.0", compat: false });
      assert.equal(next.dir, first.dir);
      const names = fs.readdirSync(layout.runtimeDir);
      assert.ok(names.some((name) => name.includes(".stale-")), names.join(","));
      const exited = new Promise((resolve) => running.once("exit", resolve));
      process.kill(-running.pid, "SIGKILL");
      await exited;
      assert.deepEqual(pruneRuntimes(layout).length, 1);
    } finally {
      cleanup();
    }
  });

  it("a prune leaves another live process's half-made runtime and unpack alone (two setups at once, qa-4 f-20)", async () => {
    const { layout, cleanup } = setup();
    // A process that is alive for the test, and the pid of one that has exited.
    const live = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore" });
    const gone = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
    await new Promise((resolve) => gone.once("exit", resolve));
    try {
      fs.mkdirSync(layout.runtimeDir, { recursive: true });
      const names = [
        `t3-1.0.0-linux-x64.tmp-${live.pid}-1765000000000`,
        `.server-staging-${live.pid}-AbC123`,
        `t3-1.0.0-linux-x64.tmp-${gone.pid}-1765000000000`,
        `.server-staging-${gone.pid}-AbC123`,
        ".server-staging-AbC123",
        "t3-1.0.0-linux-x64.stale-1765000000000",
        // This process's pid: a leftover of an earlier process that had it (this one isn't copying now).
        `t3-1.0.0-linux-x64.tmp-${process.pid}-1765000000000`,
        "t3-1.0.0-linux-x64",
      ];
      for (const name of names) fs.mkdirSync(path.join(layout.runtimeDir, name));
      assert.deepEqual(pruneRuntimes(layout).sort(), [names[2], names[3], names[4], names[5], names[6]].sort());
      assert.deepEqual(fs.readdirSync(layout.runtimeDir).sort(), [names[0], names[1], names[7]].sort());
    } finally {
      live.kill("SIGKILL");
      cleanup();
    }
  });

  it("leaves nothing behind when the runtime does not start", () => {
    const { root, layout, cleanup } = setup();
    try {
      const pkg = fakePackage(path.join(root, "broken"));
      fs.writeFileSync(path.join(pkg, "t3"), "#!/bin/sh\nexit 3\n");
      assert.throws(() => installRuntime({ layout, pkgDir: pkg, version: "3.0.0", compat: false }), /does not start/);
      assert.deepEqual(fs.readdirSync(layout.runtimeDir), []);
    } finally {
      cleanup();
    }
  });
});

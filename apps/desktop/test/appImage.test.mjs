import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";

import { COMPLETE_FILE, MENU_MARKER, appImageFile, dataHome, execArgument, menuEntry, pruneRuntimes, runtimePaths, runtimeReady, runtimesInUse, writeMenuEntry } from "../src/appImage.mjs";

test("only a Linux app started from an AppImage counts as one", () => {
  assert.equal(appImageFile({ APPIMAGE: "/home/ana/Apps/OpenBots.AppImage" }, "linux"), "/home/ana/Apps/OpenBots.AppImage");
  assert.equal(appImageFile({}, "linux"), null, "a .deb install");
  assert.equal(appImageFile({ APPIMAGE: "OpenBots.AppImage" }, "linux"), null, "a relative path names nothing");
  assert.equal(appImageFile({ APPIMAGE: "/x/OpenBots.AppImage" }, "darwin"), null);
});

test("the launcher's runtime is a per-version copy under the data home, laid out like the mount", () => {
  assert.equal(dataHome({}, "/home/ana"), "/home/ana/.local/share");
  assert.equal(dataHome({ XDG_DATA_HOME: "/data" }, "/home/ana"), "/data");
  assert.equal(dataHome({ XDG_DATA_HOME: "relative" }, "/home/ana"), "/home/ana/.local/share");
  const paths = runtimePaths({ env: {}, home: "/home/ana", version: "0.7.0", execPath: "/tmp/.mount_OpenBoAbC/openbots-desktop", resourcesPath: "/tmp/.mount_OpenBoAbC/resources" });
  assert.deepEqual(paths, {
    root: "/home/ana/.local/share/openbots/runtime",
    dir: "/home/ana/.local/share/openbots/runtime/0.7.0",
    execPath: "/home/ana/.local/share/openbots/runtime/0.7.0/openbots-desktop",
    resourcesPath: "/home/ana/.local/share/openbots/runtime/0.7.0/resources",
  });
  const there = new Set([path.join(paths.dir, COMPLETE_FILE), paths.execPath]);
  assert.equal(runtimeReady(paths, (file) => there.has(file)), true);
  assert.equal(runtimeReady(paths, (file) => file === paths.execPath), false, "a copy that was cut off has no marker");
});

test("the menu entry opens the AppImage wherever it is: a plain path bare, odd characters in its path quoted", () => {
  // Bare, so xdg-open's own reader (Exec's first word, quotes and all, run as a command) finds it.
  assert.equal(execArgument("/home/ana/Apps/OpenBots-0.6.0-alpha.13-x86_64.AppImage"), "/home/ana/Apps/OpenBots-0.6.0-alpha.13-x86_64.AppImage");
  assert.equal(execArgument("/home/ana/My Apps/OpenBots.AppImage"), '"/home/ana/My Apps/OpenBots.AppImage"');
  assert.equal(execArgument('/x/a"b$c`d%e\\f'), '"/x/a\\\\"b\\\\$c\\\\`d%%e\\\\\\\\f"');
  const entry = menuEntry({ appImage: "/home/ana/OpenBots.AppImage", icon: "/home/ana/.local/share/openbots/icon.png" });
  assert.match(entry, /^\[Desktop Entry\]\nType=Application\nName=OpenBots\n/);
  assert.match(entry, /^Exec=\/home\/ana\/OpenBots\.AppImage %U$/m);
  assert.match(entry, /^MimeType=x-scheme-handler\/openbots;$/m);
  assert.match(entry, /^StartupWMClass=OpenBots$/m);
  assert.ok(entry.includes(MENU_MARKER));
});

test("the app writes its menu entry once, again when it moved, and never over another program's", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-menu-"));
  try {
    const iconSource = path.join(home, "icon.png");
    fs.writeFileSync(iconSource, "png");
    const write = (appImage) => writeMenuEntry({ appImage, iconSource, env: {}, home });
    const first = write("/home/ana/OpenBots.AppImage");
    assert.equal(first.changed, true);
    assert.equal(first.file, path.join(home, ".local", "share", "applications", "openbots.desktop"));
    assert.equal(fs.readFileSync(path.join(home, ".local", "share", "openbots", "icon.png"), "utf8"), "png");
    assert.equal(write("/home/ana/OpenBots.AppImage").changed, false, "the same file: nothing to write");
    assert.equal(write("/home/ana/Apps/OpenBots.AppImage").changed, true, "it moved");
    assert.match(fs.readFileSync(first.file, "utf8"), /Exec=\/home\/ana\/Apps\/OpenBots\.AppImage %U/);
    fs.writeFileSync(first.file, "[Desktop Entry]\nName=Something else\n");
    const kept = write("/home/ana/OpenBots.AppImage");
    assert.equal(kept.changed, false);
    assert.match(kept.reason, /another program/);
    assert.equal(fs.readFileSync(first.file, "utf8"), "[Desktop Entry]\nName=Something else\n");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("older runtime copies go, except one a running process is still on", () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-runtime-"));
  try {
    const root = path.join(scratch, "runtime");
    for (const name of ["0.6.0", "0.7.0", "0.8.0", ".staging-abc"]) fs.mkdirSync(path.join(root, name), { recursive: true });
    // A stand-in /proc: one process whose binary is in the 0.6.0 copy, one elsewhere, one unreadable.
    const proc = path.join(scratch, "proc");
    for (const [pid, exe] of [["41", path.join(root, "0.6.0", "openbots-desktop")], ["42", "/usr/bin/bash"]]) {
      fs.mkdirSync(path.join(proc, pid), { recursive: true });
      fs.symlinkSync(exe, path.join(proc, pid, "exe"));
    }
    fs.mkdirSync(path.join(proc, "43"));
    fs.mkdirSync(path.join(proc, "self"));
    const inUse = runtimesInUse(root, { procDir: proc });
    assert.deepEqual([...inUse], ["0.6.0"]);
    const removed = pruneRuntimes({ root, dir: path.join(root, "0.8.0") }, { inUse });
    assert.deepEqual(removed.sort(), [".staging-abc", "0.7.0"]);
    assert.deepEqual(fs.readdirSync(root).sort(), ["0.6.0", "0.8.0"]);
    assert.deepEqual(pruneRuntimes({ root: path.join(scratch, "none"), dir: path.join(scratch, "none", "1") }), [], "nothing unpacked yet");
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});

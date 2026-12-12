import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";

import { AT_LOGIN_FLAG, AUTOSTART_MARKER, LOGIN_ERRORS, autostartExec, configHome, createLoginItem, transientAppProblem } from "../src/loginItem.mjs";

/** Reads an Exec line back the way a desktop reads it (the Desktop Entry spec): the string's escapes, then the quoted arguments, then `%%`. */
function execArguments(line) {
  const unescaped = line.replace(/\\([\\nrts])/g, (_, c) => ({ "\\": "\\", n: "\n", r: "\r", t: "\t", s: " " })[c]);
  const args = [];
  let current = null;
  let quoted = false;
  for (let i = 0; i < unescaped.length; i++) {
    const c = unescaped[i];
    if (quoted) {
      if (c === "\\" && '"`$\\'.includes(unescaped[i + 1])) current += unescaped[++i];
      else if (c === '"') quoted = false;
      else current += c;
    } else if (c === '"') {
      quoted = true;
      current ??= "";
    } else if (c === " ") {
      if (current !== null) args.push(current);
      current = null;
    } else {
      current = (current ?? "") + c;
    }
  }
  if (current !== null) args.push(current);
  return args.map((arg) => arg.replaceAll("%%", "%"));
}

const scratch = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-login-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

const execLine = (text) => text.split("\n").find((line) => line.startsWith("Exec=")).slice("Exec=".length);

test("the autostart folder is $XDG_CONFIG_HOME's when it is absolute, else ~/.config's", () => {
  assert.equal(configHome({}, "/home/ana"), "/home/ana/.config");
  assert.equal(configHome({ XDG_CONFIG_HOME: "/cfg" }, "/home/ana"), "/cfg");
  assert.equal(configHome({ XDG_CONFIG_HOME: "cfg" }, "/home/ana"), "/home/ana/.config", "a relative path names nothing");
});

test("Exec runs the app's own file, every odd character in its path quoted, then the at-login flag", () => {
  for (const odd of ["/opt/My Apps/OpenBots", '/opt/a"b/OpenBots', "/opt/100%/OpenBots", "/opt/back\\slash/OpenBots", "/opt/$HOME/OpenBots", "/opt/`id`/OpenBots", '/x/a b"c%d\\e$f`g/OpenBots.AppImage']) {
    assert.deepEqual(execArguments(autostartExec({ execPath: odd })), [odd, AT_LOGIN_FLAG], odd);
    assert.deepEqual(execArguments(autostartExec({ appImage: odd, execPath: "/tmp/.mount_x/openbots", mainScript: "/ignored/main.mjs" })), [odd, AT_LOGIN_FLAG], "an AppImage: the file, not the mount");
  }
  assert.deepEqual(execArguments(autostartExec({ execPath: "/src/node_modules/electron/dist/electron", mainScript: "/src/my app/src/main.mjs" })), ["/src/node_modules/electron/dist/electron", "/src/my app/src/main.mjs", AT_LOGIN_FLAG], "a dev build: Electron on main.mjs");
});

test("Linux: on writes our entry atomically with mode 0644, off removes it, and the app knows a login started it", (t) => {
  const home = scratch(t);
  const appImage = path.join(home, "My Apps", 'Open"Bots$.AppImage');
  const item = createLoginItem({ app: null, platform: "linux", dev: false, env: {}, home, execPath: "/tmp/.mount_abc/openbots", appImage });
  assert.equal(item.supported, true);
  assert.equal(item.file, path.join(home, ".config", "autostart", "openbots.desktop"));
  assert.equal(item.isOn(), false);
  assert.deepEqual(item.set(false), { ok: true, on: false }, "off when it is off: nothing to do");
  assert.deepEqual(item.set(true), { ok: true, on: true });
  assert.equal(item.isOn(), true);
  const text = fs.readFileSync(item.file, "utf8");
  assert.match(text, /^\[Desktop Entry\]\nType=Application\nName=OpenBots\n/);
  assert.ok(text.split("\n").includes(AUTOSTART_MARKER));
  assert.deepEqual(execArguments(execLine(text)), [appImage, AT_LOGIN_FLAG]);
  assert.equal(fs.statSync(item.file).mode & 0o777, 0o644);
  assert.deepEqual(fs.readdirSync(path.dirname(item.file)), ["openbots.desktop"], "no temp file left behind");
  assert.deepEqual(item.set(true), { ok: true, on: true }, "on again: the same file");
  assert.equal(item.openedAtLogin(["/x/OpenBots.AppImage", AT_LOGIN_FLAG]), true);
  assert.equal(item.openedAtLogin(["/x/OpenBots.AppImage"]), false);
  assert.deepEqual(item.set(false), { ok: true, on: false });
  assert.equal(fs.existsSync(item.file), false);
});

test("Linux: XDG_CONFIG_HOME is honoured, a .deb runs its binary, a dev build has its own file", (t) => {
  const home = scratch(t);
  const config = path.join(home, "cfg");
  const deb = createLoginItem({ app: null, platform: "linux", dev: false, env: { XDG_CONFIG_HOME: config }, home, execPath: "/opt/OpenBots/openbots" });
  assert.equal(deb.set(true).ok, true);
  assert.equal(deb.file, path.join(config, "autostart", "openbots.desktop"));
  assert.deepEqual(execArguments(execLine(fs.readFileSync(deb.file, "utf8"))), ["/opt/OpenBots/openbots", AT_LOGIN_FLAG]);
  const dev = createLoginItem({ app: null, platform: "linux", dev: true, env: { XDG_CONFIG_HOME: config }, home, execPath: "/src/electron", mainScript: "/src/main.mjs", name: "OpenBots (Dev)" });
  assert.equal(dev.supported, true);
  assert.equal(dev.file, path.join(config, "autostart", "openbots-dev.desktop"), "never the installed app's file");
  assert.equal(dev.isOn(), false, "the installed app's entry isn't the dev build's");
  assert.equal(dev.set(true).ok, true);
  const text = fs.readFileSync(dev.file, "utf8");
  assert.match(text, /^Name=OpenBots \(Dev\)$/m);
  assert.deepEqual(execArguments(execLine(text)), ["/src/electron", "/src/main.mjs", AT_LOGIN_FLAG]);
  assert.equal(dev.set(false).ok, true);
  assert.equal(fs.existsSync(deb.file), true, "turning the dev build off leaves the installed app's entry");
});

test("Linux: another program's file at the same path is never replaced or removed", (t) => {
  const home = scratch(t);
  const item = createLoginItem({ app: null, platform: "linux", dev: false, env: {}, home, execPath: "/opt/OpenBots/openbots" });
  fs.mkdirSync(path.dirname(item.file), { recursive: true });
  const foreign = "[Desktop Entry]\nName=Something else\nExec=something\n";
  fs.writeFileSync(item.file, foreign);
  assert.equal(item.isOn(), false);
  assert.deepEqual(item.set(false), { ok: true, on: false });
  assert.deepEqual(item.set(true), { ok: false, on: false, error: LOGIN_ERRORS.foreign });
  item.refresh();
  assert.equal(fs.readFileSync(item.file, "utf8"), foreign);
  // A symlink there is someone else's too, even to a file that has our marker.
  fs.rmSync(item.file);
  const elsewhere = path.join(home, "elsewhere.desktop");
  fs.writeFileSync(elsewhere, `${AUTOSTART_MARKER}\n`);
  fs.symlinkSync(elsewhere, item.file);
  assert.equal(item.isOn(), false);
  assert.equal(item.set(false).ok, true);
  assert.equal(item.set(true).ok, false);
  assert.equal(fs.lstatSync(item.file).isSymbolicLink(), true);
  assert.equal(fs.readFileSync(elsewhere, "utf8"), `${AUTOSTART_MARKER}\n`);
});

test("Linux: a start re-points our entry at the app where it is now, and never makes one", (t) => {
  const home = scratch(t);
  const at = (appImage) => createLoginItem({ app: null, platform: "linux", dev: false, env: {}, home, execPath: "/tmp/.mount_x/openbots", appImage });
  const before = at("/home/ana/OpenBots.AppImage");
  before.refresh();
  assert.equal(fs.existsSync(before.file), false, "off stays off");
  before.set(true);
  const moved = at("/home/ana/Apps/OpenBots.AppImage");
  moved.refresh();
  assert.deepEqual(execArguments(execLine(fs.readFileSync(moved.file, "utf8"))), ["/home/ana/Apps/OpenBots.AppImage", AT_LOGIN_FLAG]);
});

test("macOS: a packaged app's login item through Electron; a dev build offers none", () => {
  const calls = [];
  let settings = { openAtLogin: false, wasOpenedAtLogin: true };
  const app = {
    getLoginItemSettings: () => settings,
    setLoginItemSettings: (value) => {
      calls.push(value);
      settings = { ...settings, ...value };
    },
  };
  const item = createLoginItem({ app, platform: "darwin", dev: false, home: "/Users/ana", execPath: "/Applications/OpenBots.app/Contents/MacOS/OpenBots" });
  assert.equal(item.supported, true);
  assert.equal(item.isOn(), false);
  item.refresh();
  assert.deepEqual(calls, [], "off: nothing registered at start");
  assert.deepEqual(item.set(true), { ok: true, on: true });
  item.refresh();
  assert.deepEqual(calls, [{ openAtLogin: true }, { openAtLogin: true }], "on: registered again from where the app is now");
  assert.equal(item.openedAtLogin([]), true);
  assert.deepEqual(item.set(false), { ok: true, on: false });
  // macOS can say no (a managed Mac): the answer says what is really in place.
  const stuck = createLoginItem({ app: { getLoginItemSettings: () => ({ openAtLogin: false }), setLoginItemSettings() {} }, platform: "darwin", dev: false, home: "/Users/ana", execPath: "/x" });
  assert.deepEqual(stuck.set(true), { ok: false, on: false, error: LOGIN_ERRORS.macRefused });
  const dev = createLoginItem({ app, platform: "darwin", dev: true, home: "/Users/ana", execPath: "/x/Electron" });
  assert.equal(dev.supported, false);
  assert.deepEqual(dev.set(true), { ok: false, on: false, error: LOGIN_ERRORS.unsupported });
  assert.equal(dev.openedAtLogin([AT_LOGIN_FLAG]), false);
});

test("nothing is offered on any other platform", () => {
  const item = createLoginItem({ app: null, platform: "win32", dev: false, home: "C:\\Users\\ana", execPath: "C:\\OpenBots.exe" });
  assert.equal(item.supported, false);
  assert.equal(item.isOn(), false);
  assert.equal(item.set(true).ok, false);
});

test("never a login item on a path that is gone after a restart (as the launcher's service refuses)", (t) => {
  // macOS: the disk image, App Translocation. Off still works.
  for (const execPath of ["/Volumes/OpenBots/OpenBots.app/Contents/MacOS/OpenBots", "/private/var/folders/x/AppTranslocation/ABC/d/OpenBots.app/Contents/MacOS/OpenBots"]) {
    const calls = [];
    const app = { getLoginItemSettings: () => ({ openAtLogin: false }), setLoginItemSettings: (value) => calls.push(value) };
    const item = createLoginItem({ app, platform: "darwin", dev: false, execPath });
    assert.deepEqual(item.set(true), { ok: false, on: false, error: LOGIN_ERRORS.macTransient }, execPath);
    assert.deepEqual(calls, [], "nothing registered");
    assert.equal(item.set(false).ok, true);
  }
  assert.equal(transientAppProblem({ platform: "darwin", execPath: "/Applications/OpenBots.app/Contents/MacOS/OpenBots" }), null);
  // Linux: a binary inside an AppImage's mount with no AppImage file to name.
  const home = scratch(t);
  const item = createLoginItem({ app: null, platform: "linux", dev: false, env: {}, home, execPath: "/tmp/.mount_OpenBoXy/openbots" });
  assert.deepEqual(item.set(true), { ok: false, on: false, error: LOGIN_ERRORS.linuxMount });
  assert.equal(fs.existsSync(item.file), false);
  assert.equal(transientAppProblem({ platform: "linux", execPath: "/tmp/.mount_OpenBoXy/openbots", appImage: "/home/a/OpenBots.AppImage" }), null, "with the AppImage file, Exec names the file");
  assert.equal(transientAppProblem({ platform: "linux", execPath: "/opt/OpenBots/openbots" }), null, "a .deb");
});

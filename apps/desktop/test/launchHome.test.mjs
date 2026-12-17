import assert from "node:assert/strict";
import * as NodePath from "node:path";
import { test } from "node:test";

import { homeChanges, launchEnv, macPreferencesFile, realHomes, snapshotHomes, watchedPaths } from "../scripts/launchHome.mjs";

const scratch = "/tmp/openbots-launch-abc";
const base = { HOME: "/Users/someone", PATH: "/usr/bin", XDG_CONFIG_HOME: "/Users/someone/.config", XDG_CACHE_HOME: "/Users/someone/.cache", OPEN_BOTS_DEV_DIR: "/Users/someone/dev", ELECTRON_RUN_AS_NODE: "1" };
const env = launchEnv({ base, scratch, ports: { server: 4983, web: 5383, control: 4989 } });
const inside = (value) => typeof value === "string" && value.startsWith(`${scratch}${NodePath.sep}`);

test("the app under a launch check has a home of its own", () => {
  for (const name of ["HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME", "OPEN_BOTS_HOME", "OPEN_BOTS_BIN_DIR", "OPEN_BOTS_CACHE_DIR", "OPEN_BOTS_DESKTOP_USER_DATA"]) {
    assert.ok(inside(env[name]), `${name} is ${env[name]}, not inside the scratch folder`);
  }
  assert.equal(env.PATH, "/usr/bin", "the rest of the check's environment is passed on");
  assert.deepEqual([env.OPEN_BOTS_SERVER_PORT, env.OPEN_BOTS_WEB_PORT, env.OPEN_BOTS_CONTROL_PORT], ["4983", "5383", "4989"]);
  assert.ok(!("OPEN_BOTS_DEV_DIR" in env) && !("ELECTRON_RUN_AS_NODE" in env), "a dev stack's variables and plain-Node mode are dropped");
  assert.ok(!("APPIMAGE_EXTRACT_AND_RUN" in env));
  assert.equal(launchEnv({ base, scratch, ports: { server: 1, web: 2, control: 3 }, appImage: true }).APPIMAGE_EXTRACT_AND_RUN, "1");
});

test("on macOS the app under a launch check leaves the account's openbots:// handler alone; on Linux it registers inside the scratch folder", () => {
  const ports = { server: 1, web: 2, control: 3 };
  assert.equal(launchEnv({ base, scratch, ports, platform: "darwin" }).OPEN_BOTS_DESKTOP_NO_URL_SCHEME, "1");
  assert.ok(!("OPEN_BOTS_DESKTOP_NO_URL_SCHEME" in launchEnv({ base, scratch, ports, platform: "linux" })), "--deep-link needs the handler, in $XDG_CONFIG_HOME");
  assert.ok(inside(launchEnv({ base, scratch, ports, platform: "linux" }).XDG_CONFIG_HOME));
  assert.ok(watchedPaths("darwin").includes("Library/Preferences/com.apple.LaunchServices/com.apple.launchservices.secure.plist"), "a check that changes the handlers fails");
});

test("the real homes are the account's and the shell's", () => {
  assert.deepEqual(realHomes({ env: { HOME: "/home/a" }, account: "/home/a" }), ["/home/a"]);
  assert.deepEqual(realHomes({ env: { HOME: "/tmp/elsewhere" }, account: "/Users/a" }), ["/Users/a", "/tmp/elsewhere"]);
  assert.deepEqual(realHomes({ env: {}, account: "/Users/a" }), ["/Users/a"]);
});

test("the watched paths name the macOS preferences file and the Linux folders the app could write", () => {
  assert.ok(watchedPaths("darwin").includes("Library/Preferences/com.openbots.desktop.plist"));
  assert.equal(macPreferencesFile("/Users/a"), "/Users/a/Library/Preferences/com.openbots.desktop.plist", "the file the check removes is the one it watches");
  assert.ok(watchedPaths("darwin").includes(".pki") && watchedPaths("linux").includes(".pki"), "Chromium's NSS database lives under $HOME");
  assert.ok(watchedPaths("linux").includes(".config/OpenBots") && watchedPaths("linux").includes(".config/autostart/openbots.desktop"));
});

test("a file that appeared or changed in a real home is reported; one left alone is not", () => {
  const times = new Map([["/Users/a/Library/Preferences/com.openbots.desktop.plist", undefined], ["/Users/a/.pki", 100], ["/Users/a/.openbots", 7]]);
  const stat = (file) => (times.get(file) === undefined ? undefined : { mtimeMs: times.get(file) });
  const before = snapshotHomes(["/Users/a"], "darwin", { stat });
  assert.deepEqual(homeChanges(before, snapshotHomes(["/Users/a"], "darwin", { stat })), [], "nothing changed");
  times.set("/Users/a/Library/Preferences/com.openbots.desktop.plist", 200);
  times.set("/Users/a/.pki", 101);
  times.delete("/Users/a/.openbots");
  assert.deepEqual(homeChanges(before, snapshotHomes(["/Users/a"], "darwin", { stat })).sort(), ["/Users/a/.pki", "/Users/a/Library/Preferences/com.openbots.desktop.plist"]);
});

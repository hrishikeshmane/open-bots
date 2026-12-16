// The throwaway home a launch check opens the app in, and what of the person's own home it watches.
//
// A check runs on a release runner and on a developer's computer alike, so the app it opens must
// write nothing in the home of whoever runs it. Pointing the app's own folders elsewhere is not
// enough: Chromium keeps its NSS database and caches under $HOME, and on macOS CoreFoundation
// writes the app's preferences (~/Library/Preferences/<app id>.plist) under the home of the user's
// account, whatever $HOME says, unless CFFIXED_USER_HOME names another. So the app gets a home of
// its own, and the check compares the paths below in the real home before and after.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

/** Variables a check never passes on: a dev stack's, or one that turns the app into plain Node. */
const DROPPED = /^(OPEN_BOTS_DEV|OPEN_BOTS_DEV_DIR|OPEN_BOTS_T3_PORT|OPEN_BOTS_SERVER_HOME|OPEN_BOTS_T3_HOME|ELECTRON_RUN_AS_NODE)$/;

/**
 * The app's environment under a check: `base` (the check's own) with every home-like place inside
 * `scratch`. `home` is the throwaway HOME the app, its launcher and the always-on service share.
 */
export function launchEnv({ base, scratch, ports, appImage = false }) {
  const home = NodePath.join(scratch, "home");
  const env = {
    ...base,
    HOME: home,
    // CoreFoundation's own home (CFPreferences, NSUserDefaults): it reads the account's home, not $HOME.
    CFFIXED_USER_HOME: home,
    OPEN_BOTS_HOME: NodePath.join(scratch, "state"),
    OPEN_BOTS_BIN_DIR: NodePath.join(scratch, "bin"),
    OPEN_BOTS_CACHE_DIR: NodePath.join(scratch, "cache"),
    OPEN_BOTS_DESKTOP_USER_DATA: NodePath.join(scratch, "user-data"),
    OPEN_BOTS_SERVER_PORT: String(ports.server),
    OPEN_BOTS_WEB_PORT: String(ports.web),
    OPEN_BOTS_CONTROL_PORT: String(ports.control),
    XDG_DATA_HOME: NodePath.join(scratch, "share"),
    XDG_CONFIG_HOME: NodePath.join(scratch, "config"),
    XDG_CACHE_HOME: NodePath.join(scratch, "xdg-cache"),
    XDG_STATE_HOME: NodePath.join(scratch, "xdg-state"),
    ...(appImage ? { APPIMAGE_EXTRACT_AND_RUN: "1" } : {}),
  };
  for (const name of Object.keys(env)) if (DROPPED.test(name)) delete env[name];
  return env;
}

/**
 * The homes a check must leave alone: the account's (what CoreFoundation and getpwuid name) and the
 * shell's $HOME, when they differ.
 */
export const realHomes = ({ env = process.env, account = NodeOS.userInfo().homedir } = {}) => [...new Set([account, env.HOME].filter((home) => typeof home === "string" && NodePath.isAbsolute(home)))];

/** What the app could write in a home, by its id (`com.openbots.desktop`) and name (`OpenBots`), relative to the home. */
export function watchedPaths(platform) {
  const common = [".openbots", ".cache/openbots", ".local/bin/openbots", ".pki"];
  if (platform === "darwin") {
    return [
      ...common,
      "Library/Preferences/com.openbots.desktop.plist",
      "Library/Application Support/OpenBots",
      "Library/Caches/com.openbots.desktop",
      "Library/Caches/OpenBots",
      "Library/HTTPStorages/com.openbots.desktop",
      "Library/Saved Application State/com.openbots.desktop.savedState",
      "Library/LaunchAgents/com.openbots.desktop.plist",
    ];
  }
  return [
    ...common,
    ".config/OpenBots",
    ".config/autostart/openbots.desktop",
    ".config/systemd/user/openbots.service",
    ".cache/OpenBots",
    ".local/share/openbots",
    ".local/share/applications/openbots.desktop",
  ];
}

/** Each watched path in each home, with its modification time, or null when it is not there. */
export function snapshotHomes(homes, platform, { stat = (file) => NodeFS.lstatSync(file, { throwIfNoEntry: false }) } = {}) {
  const shot = new Map();
  for (const home of homes) {
    for (const relative of watchedPaths(platform)) {
      const file = NodePath.join(home, relative);
      shot.set(file, stat(file)?.mtimeMs ?? null);
    }
  }
  return shot;
}

/** The paths that appeared or changed between two snapshots. */
export const homeChanges = (before, after) => [...after].filter(([file, time]) => time !== null && before.get(file) !== time).map(([file]) => file);

/**
 * Open at login. macOS: Electron's login item (`app.setLoginItemSettings`), in a packaged app only,
 * since a dev build would register Electron itself. Linux: an XDG autostart entry
 * (`$XDG_CONFIG_HOME/autostart/openbots.desktop`, `openbots-dev.desktop` for a dev build), in a
 * packaged app and in a dev build too. Nowhere else.
 *
 * The entry's Exec is built from the app's own path only, never from anything a page sends: the
 * AppImage file (`APPIMAGE`, the real file and not its mount), the installed binary (a .deb), or
 * the dev Electron with main.mjs. It carries `--openbots-at-login`, so the app knows a login
 * started it, and a marker line, so turning it off never removes another program's file.
 * Everything the module touches is injected (`fs`, `app`, `env`, `home`, `platform`) for the tests.
 */
import * as nodeFs from "node:fs";
import * as path from "node:path";

import { execArgument } from "./appImage.mjs";

export const AT_LOGIN_FLAG = "--openbots-at-login";
/** The line that marks an autostart entry as this app's own. */
export const AUTOSTART_MARKER = "X-OpenBots-Autostart=true";
export const AUTOSTART_FILE = "openbots.desktop";
export const DEV_AUTOSTART_FILE = "openbots-dev.desktop";

/** What `set` answers when it can't do what was asked (the web app shows `error` as it is). */
export const LOGIN_ERRORS = {
  unsupported: "Open at login isn't available here.",
  notBoolean: "Open at login is on or off.",
  foreign: "Another program's autostart entry is in the way, so OpenBots left it alone.",
  macRefused: "macOS didn't change the login item. Try again, or check System Settings > General > Login Items.",
  macTransient: "OpenBots is running from its disk image or from a copy macOS made for this one open, which is gone after a restart. Move OpenBots to Applications, open it from there, then turn this on.",
  linuxMount: "OpenBots is running from its AppImage's mount, which is gone when the app quits. Open the AppImage again, then turn this on.",
};

/**
 * Why a login item here would point at a path that is gone after a restart, else null: the same
 * cases the launcher's service refuses (apps/openbots/src/serviceCli.mjs `serviceNodeProblem`): a
 * Mac app on its disk image or in App Translocation, a Linux binary inside an AppImage's mount with
 * no AppImage file to name instead.
 */
export function transientAppProblem({ platform, execPath, appImage = null }) {
  if (platform === "darwin" && typeof execPath === "string" && (execPath.startsWith("/Volumes/") || execPath.includes("/AppTranslocation/"))) return LOGIN_ERRORS.macTransient;
  if (platform === "linux" && appImage === null && typeof execPath === "string" && /\/\.mount_[^/]+\//u.test(execPath)) return LOGIN_ERRORS.linuxMount;
  return null;
}

/** `$XDG_CONFIG_HOME` when it is an absolute path, else `~/.config`. */
export const configHome = (env, home) => (typeof env.XDG_CONFIG_HOME === "string" && path.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : path.join(home, ".config"));

const escapeEntryString = (value) => value.replaceAll("\\", "\\\\").replaceAll("\n", "\\n").replaceAll("\r", "\\r").replaceAll("\t", "\\t");

/** The command a login runs: the AppImage, else the binary, else (dev) Electron on main.mjs; each argument quoted per the Desktop Entry spec. */
export function autostartExec({ appImage = null, execPath, mainScript = null }) {
  const program = appImage ?? execPath;
  return [execArgument(program), ...(appImage === null && mainScript !== null ? [execArgument(mainScript)] : []), AT_LOGIN_FLAG].join(" ");
}

export function autostartEntry({ name, exec }) {
  return [
    "[Desktop Entry]",
    "Type=Application",
    `Name=${escapeEntryString(name)}`,
    "Comment=Opens OpenBots when you log in",
    `Exec=${exec}`,
    "Terminal=false",
    "X-GNOME-Autostart-enabled=true",
    AUTOSTART_MARKER,
    "",
  ].join("\n");
}

/**
 * The login item for this app. `dev`: a dev build (`app.isPackaged` false); `appImage`: the AppImage
 * file or null; `mainScript`: main.mjs, what a dev build's Electron runs.
 * Returns `{ supported, file, isOn(), set(on), refresh(), openedAtLogin(argv) }`.
 */
export function createLoginItem({ app, platform, dev, env = {}, home, execPath, appImage = null, mainScript = null, name = "OpenBots", fs = nodeFs }) {
  if (platform === "darwin") return macLoginItem({ app, dev, problem: transientAppProblem({ platform, execPath, appImage }) });
  if (platform === "linux") return linuxLoginItem({ fs, dev, env, home, execPath, appImage, mainScript, name });
  return unsupported();
}

function unsupported() {
  return {
    supported: false,
    file: null,
    isOn: () => false,
    set: () => ({ ok: false, on: false, error: LOGIN_ERRORS.unsupported }),
    refresh: () => {},
    openedAtLogin: () => false,
  };
}

function macLoginItem({ app, dev, problem = null }) {
  if (dev) return unsupported();
  const isOn = () => app.getLoginItemSettings().openAtLogin === true;
  return {
    supported: true,
    file: null,
    isOn,
    set(on) {
      // Turning on from a path that goes away would leave a login item that opens nothing; off always works.
      if (on && problem !== null) return { ok: false, on: isOn(), error: problem };
      try {
        app.setLoginItemSettings({ openAtLogin: on });
      } catch {
        return { ok: false, on: isOn(), error: LOGIN_ERRORS.macRefused };
      }
      const now = isOn();
      return now === on ? { ok: true, on } : { ok: false, on: now, error: LOGIN_ERRORS.macRefused };
    },
    // A login item names the app where it was when it was turned on: register it again from here (the app may have moved).
    refresh() {
      if (isOn() && problem === null) app.setLoginItemSettings({ openAtLogin: true });
    },
    openedAtLogin: () => app.getLoginItemSettings().wasOpenedAtLogin === true,
  };
}

function linuxLoginItem({ fs, dev, env, home, execPath, appImage, mainScript, name }) {
  const problem = transientAppProblem({ platform: "linux", execPath, appImage });
  const file = path.join(configHome(env, home), "autostart", dev ? DEV_AUTOSTART_FILE : AUTOSTART_FILE);
  const text = autostartEntry({ name, exec: autostartExec({ appImage, execPath, mainScript: dev ? mainScript : null }) });

  /** What is at `file`: "none", "ours" (a regular file with our marker, and its text) or "foreign". */
  const inspect = () => {
    let stat;
    try {
      stat = fs.lstatSync(file);
    } catch {
      return { kind: "none", text: null };
    }
    if (!stat.isFile()) return { kind: "foreign", text: null };
    const existing = fs.readFileSync(file, "utf8");
    return existing.split("\n").includes(AUTOSTART_MARKER) ? { kind: "ours", text: existing } : { kind: "foreign", text: existing };
  };

  const write = () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp-${process.pid}`;
    fs.rmSync(tmp, { force: true });
    fs.writeFileSync(tmp, text, { mode: 0o644, flag: "wx" });
    fs.chmodSync(tmp, 0o644);
    fs.renameSync(tmp, file);
  };

  const isOn = () => inspect().kind === "ours";
  return {
    supported: true,
    file,
    isOn,
    set(on) {
      const found = inspect();
      try {
        if (on) {
          if (found.kind === "foreign") return { ok: false, on: false, error: LOGIN_ERRORS.foreign };
          if (problem !== null) return { ok: false, on: found.kind === "ours", error: problem };
          if (found.text !== text) write();
        } else if (found.kind === "ours") {
          fs.rmSync(file);
        }
      } catch (error) {
        return { ok: false, on: isOn(), error: `OpenBots couldn't change its autostart entry (${error?.code ?? error?.message ?? error}).` };
      }
      return { ok: true, on };
    },
    // The app may have moved since it was turned on: point our entry at it again. Never creates one.
    refresh() {
      const found = inspect();
      if (found.kind === "ours" && found.text !== text && problem === null) write();
    },
    openedAtLogin: (argv) => Array.isArray(argv) && argv.includes(AT_LOGIN_FLAG),
  };
}

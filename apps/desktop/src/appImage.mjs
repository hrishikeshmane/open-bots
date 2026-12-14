/**
 * What an AppImage needs that a .deb or a Mac app doesn't.
 *
 * An AppImage runs from a mount that exists only while the app does (`/tmp/.mount_…`, or a temp
 * folder with `--appimage-extract-and-run`). OpenBots' launcher outlives the app: "Quit, Keep Bots
 * Running" leaves its supervisor up, and the `openbots` command runs on the app's binary. So an
 * AppImage unpacks itself once per version into a folder that stays
 * (`<data home>/openbots/runtime/<version>/`, with the AppImage's own `--appimage-extract`, which
 * needs no FUSE) and runs the launcher from there. The window keeps running from the mount.
 *
 * An AppImage also has no installer, so nothing puts it in the applications menu: the app writes
 * its own entry (`<data home>/applications/openbots.desktop`) and icon, and writes them again when
 * the file has moved. T3 Code's desktop does the same for its link handler
 * (apps/desktop/src/app/DesktopLinuxUrlHandler.ts); the Exec escaping is its rule.
 */
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

export const COMPLETE_FILE = ".openbots-runtime-complete";
export const MENU_ENTRY = "openbots.desktop";
/** The line that marks a menu entry as this app's own: any other file there is left alone. */
export const MENU_MARKER = "X-OpenBots-AppImage=true";

/** The AppImage file this process runs from (the runtime sets `APPIMAGE`), or null. */
export const appImageFile = (env = process.env, platform = process.platform) => (platform === "linux" && typeof env.APPIMAGE === "string" && path.isAbsolute(env.APPIMAGE) ? env.APPIMAGE : null);

/** `$XDG_DATA_HOME` when it is an absolute path, else `~/.local/share`. */
export const dataHome = (env, home) => (typeof env.XDG_DATA_HOME === "string" && path.isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : path.join(home, ".local", "share"));

/** Where this version's unpacked runtime lives, and what the launcher runs from it. */
export function runtimePaths({ env, home, version, execPath, resourcesPath }) {
  const root = path.join(dataHome(env, home), "openbots", "runtime");
  const dir = path.join(root, version);
  // The binary and its resources, at the same places under the unpacked folder as under the mount.
  const appDir = path.dirname(execPath);
  return { root, dir, execPath: path.join(dir, path.basename(execPath)), resourcesPath: path.join(dir, path.relative(appDir, resourcesPath)) };
}

export const runtimeReady = (paths, exists = fs.existsSync) => exists(path.join(paths.dir, COMPLETE_FILE)) && exists(paths.execPath);

function run(command, args, options) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ["ignore", "ignore", "pipe"], ...options });
    let stderr = "";
    child.stderr.on("data", (chunk) => (stderr = `${stderr}${chunk}`.slice(-2000)));
    const timer = setTimeout(() => child.kill("SIGKILL"), 5 * 60_000);
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ ok: false, message: error.message });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve(code === 0 ? { ok: true } : { ok: false, message: stderr.trim().split("\n").at(-1) || `exit ${code}` });
    });
  });
}

/**
 * Unpacks the AppImage into `paths.dir` unless this version is there already. Into a staging
 * folder beside it first, renamed into place when whole, so a run that was cut off leaves nothing
 * half-made. The bundled chat server archive is dropped from the copy (setup takes it from the
 * mount; the copy is only the launcher's runtime). `{ ok, message, unpacked }`.
 */
export async function ensureRuntime({ appImage, paths }) {
  if (runtimeReady(paths)) return { ok: true, unpacked: false };
  fs.mkdirSync(paths.root, { recursive: true, mode: 0o700 });
  const staging = fs.mkdtempSync(path.join(paths.root, ".staging-"));
  try {
    // `--appimage-extract` writes `squashfs-root` into the working directory.
    const result = await run(appImage, ["--appimage-extract"], { cwd: staging, env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined, APPIMAGE_EXTRACT_AND_RUN: undefined } });
    const unpacked = path.join(staging, "squashfs-root");
    if (!result.ok || !fs.existsSync(unpacked)) return { ok: false, message: `OpenBots couldn't unpack itself (${result.message ?? "nothing was unpacked"})`, unpacked: false };
    fs.rmSync(path.join(unpacked, "resources", "server"), { recursive: true, force: true });
    fs.rmSync(paths.dir, { recursive: true, force: true });
    fs.renameSync(unpacked, paths.dir);
    if (!fs.existsSync(paths.execPath)) return { ok: false, message: "OpenBots unpacked itself, but its runtime isn't where it should be", unpacked: false };
    fs.writeFileSync(path.join(paths.dir, COMPLETE_FILE), "");
    return { ok: true, unpacked: true };
  } catch (error) {
    return { ok: false, message: `OpenBots couldn't unpack itself (${error?.message ?? error})`, unpacked: false };
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

/** The copies under `root` that a running process's binary is in (Linux: each `/proc/<pid>/exe`). */
export function runtimesInUse(root, { procDir = "/proc" } = {}) {
  const used = new Set();
  let pids = [];
  try {
    pids = fs.readdirSync(procDir).filter((name) => /^\d+$/.test(name));
  } catch {
    return used;
  }
  for (const pid of pids) {
    try {
      const exe = fs.readlinkSync(path.join(procDir, pid, "exe"));
      if (exe.startsWith(`${root}${path.sep}`)) used.add(exe.slice(root.length + 1).split(path.sep)[0]);
    } catch {
      // another user's process, or one that just ended
    }
  }
  return used;
}

/**
 * Removes the unpacked copies of other versions, and what a cut-off unpack left, except a copy
 * something still runs from: Bots keep running after the app quits, on the version that started
 * them, until OpenBots restarts. Returns the names removed.
 */
export function pruneRuntimes(paths, { inUse = runtimesInUse(paths.root) } = {}) {
  const removed = [];
  let names = [];
  try {
    names = fs.readdirSync(paths.root);
  } catch {
    return removed;
  }
  for (const name of names) {
    if (name === path.basename(paths.dir) || inUse.has(name)) continue;
    fs.rmSync(path.join(paths.root, name), { recursive: true, force: true });
    removed.push(name);
  }
  return removed;
}

const escapeEntryString = (value) => value.replaceAll("\\", "\\\\").replaceAll("\n", "\\n").replaceAll("\r", "\\r").replaceAll("\t", "\\t");

/**
 * One Exec argument: bare when it has only plain characters (a path with no space or quote), else
 * quoted, with the characters a desktop entry reads specially escaped (its own unescaping runs
 * first, then Exec's). Bare where it can be: `xdg-open` without a desktop's own opener (no GNOME or
 * KDE: a plain window manager, a CI runner) takes Exec's first word with its quotes and can't run
 * it, so an `openbots://` link went nowhere (always-on.yml's launch check, --deep-link).
 */
export function execArgument(value) {
  if (/^[A-Za-z0-9_@+=:,./-]+$/.test(value)) return value;
  const quoted = value
    .replaceAll("\\", () => "\\\\")
    .replaceAll("`", () => "\\`")
    .replaceAll("$", () => "\\$")
    .replaceAll('"', () => '\\"')
    .replaceAll("%", () => "%%");
  return escapeEntryString(`"${quoted}"`);
}

/** The applications-menu entry for an AppImage at `appImage`: opens it, and `openbots://` links with it. */
export function menuEntry({ appImage, icon, name = "OpenBots", scheme = "openbots" }) {
  return [
    "[Desktop Entry]",
    "Type=Application",
    `Name=${escapeEntryString(name)}`,
    "Comment=AI teammates on your own computer",
    `Exec=${execArgument(appImage)} %U`,
    `Icon=${escapeEntryString(icon)}`,
    "Terminal=false",
    "Categories=Utility;",
    "StartupWMClass=OpenBots",
    `MimeType=x-scheme-handler/${scheme};`,
    MENU_MARKER,
    "",
  ].join("\n");
}

/**
 * Writes the menu entry and its icon when they are missing or name another file. Never replaces
 * an entry this app didn't write. `{ changed, file, reason }`.
 */
export function writeMenuEntry({ appImage, iconSource, env, home }) {
  const share = dataHome(env, home);
  const file = path.join(share, "applications", MENU_ENTRY);
  const icon = path.join(share, "openbots", "icon.png");
  const text = menuEntry({ appImage, icon });
  let existing = null;
  try {
    existing = fs.readFileSync(file, "utf8");
  } catch {
    // none yet
  }
  if (existing !== null && !existing.includes(MENU_MARKER)) return { changed: false, file, reason: "another program's entry is there" };
  fs.mkdirSync(path.dirname(icon), { recursive: true });
  if (!fs.existsSync(icon) || !fs.readFileSync(icon).equals(fs.readFileSync(iconSource))) fs.copyFileSync(iconSource, icon);
  if (existing === text) return { changed: false, file, reason: null };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, text, { mode: 0o644 });
  fs.renameSync(tmp, file);
  return { changed: true, file, reason: null };
}

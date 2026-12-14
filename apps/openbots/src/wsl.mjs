// Windows through WSL (docs/guide/windows.md; the route reports/windows-scope chose first). Inside
// WSL 2 OpenBots is the Linux build with the Linux sandbox (bubblewrap works there: user namespaces),
// so nothing about a Bot's safety changes. What differs is around it, and this file says each:
//
//   which WSL      WSL 1 has no real Linux kernel, so no sandbox for a Bot's commands: refused
//                  (`wslRefusal`, word NEEDS_WSL_TWO), never run with the sandbox off.
//   the browser    the person's browser is on Windows: a link opens there through WSL's interop
//                  (`windowsOpener`), found on PATH or at Windows' own path, never assumed.
//   the address    WSL forwards Windows' 127.0.0.1 to WSL's (localhostForwarding, on by default, or
//                  mirrored networking), so every listener stays on 127.0.0.1 and nothing binds wider.
//   the state      on a Windows drive (/mnt/c) files are slow and every file reads as open to
//                  everyone, so the state folder must be on WSL's own disk (`windowsDriveOf`).
//   always on      needs systemd in the distribution (`wsl.systemd`); without it there is no
//                  service to install (service.mjs detectKind), and setup says how to turn it on.
//                  Windows stops WSL a while after its last window closes, and OpenBots with it.
//                  A Windows login item that keeps WSL running is the owner's decision, not made
//                  here: `windowsKeepAlivePlan` only says what it would be.
//
// install.sh has the same checks in its own WSL block, in sh; keep the two in step. Node built-ins
// only: browser.mjs imports this, and `openbots connect` runs from one bundled file.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const readOrNull = (file) => {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
};

/**
 * Whether this is WSL, and what of it matters: null (not WSL), or `{ version: 1 | 2, distro,
 * systemd, interop }`. `release` is the kernel's (`uname -r`): WSL 1 says `4.4.0-<build>-Microsoft`,
 * WSL 2 `<version>-microsoft-standard-WSL2`; a WSL 2 on a kernel of the person's own still has
 * WSL_DISTRO_NAME. `systemd`: process 1 is systemd (wsl.conf `[boot] systemd=true`). `interop`: WSL may
 * start Windows programs (the WSLInterop binfmt entry is enabled; wsl.conf `[interop]` turns it off).
 */
export function wslInfo({ platform = process.platform, release = os.release(), env = process.env, readFile = readOrNull } = {}) {
  if (platform !== "linux") return null;
  const kernel = String(release ?? "");
  const distro = typeof env.WSL_DISTRO_NAME === "string" && env.WSL_DISTRO_NAME.trim() !== "" ? env.WSL_DISTRO_NAME.trim() : null;
  if (!/microsoft/i.test(kernel) && distro === null) return null;
  const version = /Microsoft/.test(kernel) && !/WSL2/i.test(kernel) ? 1 : 2;
  const systemd = (readFile("/proc/1/comm") ?? "").trim() === "systemd";
  const interop = ["/proc/sys/fs/binfmt_misc/WSLInterop", "/proc/sys/fs/binfmt_misc/WSLInterop-late"].some((file) => /^enabled/.test(readFile(file) ?? ""));
  return { version, distro, systemd, interop };
}

/** `/proc/self/mounts` escapes a space, tab, newline and backslash as octal (\040 …). */
const unescapeMount = (field) => field.replace(/\\([0-7]{3})/g, (_, octal) => String.fromCharCode(Number.parseInt(octal, 8)));

/**
 * The mount point of the Windows drive `target` is on (`/mnt/c`), or null. Read from the mount table
 * (a drive is mounted by WSL as drvfs: `C:\ /mnt/c 9p …aname=drvfs…`, wherever wsl.conf's automount
 * root puts it); without one, a path under /mnt/<letter> counts.
 */
export function windowsDriveOf(target, { mounts = readOrNull("/proc/self/mounts") } = {}) {
  const at = path.resolve(String(target));
  const inside = (mountPoint) => at === mountPoint || at.startsWith(mountPoint.endsWith("/") ? mountPoint : `${mountPoint}/`);
  if (typeof mounts !== "string") {
    const match = /^\/mnt\/[A-Za-z](?=\/|$)/.exec(at);
    return match ? match[0] : null;
  }
  let best = null;
  for (const line of mounts.split("\n")) {
    const [device, point, type, options = ""] = line.trim().split(/\s+/);
    if (!device || !point || !type) continue;
    const drive = type === "drvfs" || /(^|[,;])aname=drvfs([,;]|$)/.test(options) || /^[A-Za-z]:(\\|\/|$)/.test(unescapeMount(device));
    const mountPoint = unescapeMount(point);
    if (drive && inside(mountPoint) && (best === null || mountPoint.length > best.length)) best = mountPoint;
  }
  return best;
}

/**
 * Why OpenBots won't run here, or null: `{ word, message }`. WSL 1 (no sandbox for a Bot's commands),
 * or a state folder on a Windows drive. `stateDir`: the install's (OPEN_BOTS_HOME).
 */
export function wslRefusal(wsl, { stateDir = null, mounts } = {}) {
  if (wsl === null || wsl === undefined) return null;
  if (wsl.version === 1) {
    return { word: "NEEDS_WSL_TWO", message: `this is WSL 1${wsl.distro ? ` (${wsl.distro})` : ""}, where a Bot's commands can't be kept in their sandbox. Make it WSL 2 in PowerShell: wsl --set-version ${wsl.distro ?? "<distribution>"} 2` };
  }
  if (stateDir !== null) {
    const drive = windowsDriveOf(stateDir, mounts === undefined ? {} : { mounts });
    if (drive !== null) {
      return { word: "BAD_SETTING", message: `the state folder ${stateDir} is on a Windows drive (${drive}), where files are slow and every file reads as open to everyone: keep it on WSL's own disk, like ~/.openbots (OPEN_BOTS_HOME)` };
    }
  }
  return null;
}

/** An executable file `name` on `env.PATH`, or null (WSL appends Windows' PATH unless wsl.conf says not to). */
function onPath(name, env, isExecutable) {
  for (const dir of String(env.PATH ?? "").split(path.delimiter)) {
    if (dir === "") continue;
    const file = path.join(dir, name);
    if (isExecutable(file)) return file;
  }
  return null;
}

const executable = (file) => {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
};

/** Where Windows keeps rundll32.exe, seen from WSL with the default automount root. */
export const WINDOWS_RUNDLL32 = "/mnt/c/Windows/System32/rundll32.exe";

/**
 * The Windows program that opens a URL in the person's default Windows browser, started from WSL:
 * `{ command, args }` (the URL goes after `args`), or null when WSL can't start Windows programs or
 * none is found. rundll32's FileProtocolHandler takes the URL as one argument and parses nothing in it
 * (`cmd /c start` would split it at `&`); explorer.exe and wslu's wslview are the fallbacks.
 */
export function windowsOpener(wsl, { env = process.env, isExecutable = executable } = {}) {
  if (!wsl || wsl.version !== 2 || !wsl.interop) return null;
  const rundll32 = onPath("rundll32.exe", env, isExecutable) ?? (isExecutable(WINDOWS_RUNDLL32) ? WINDOWS_RUNDLL32 : null);
  if (rundll32 !== null) return { command: rundll32, args: ["url.dll,FileProtocolHandler"] };
  for (const name of ["explorer.exe", "wslview"]) {
    const file = onPath(name, env, isExecutable);
    if (file !== null) return { command: file, args: [] };
  }
  return null;
}

/** Why no Windows browser can be opened from this WSL (for "nothing opened, because …"). */
export const noOpenerReason = (wsl) => (wsl?.interop ? "no Windows program to open it was found from WSL" : "WSL can't start Windows programs here (its interop is off)");

/**
 * What a Windows login item that keeps OpenBots up would be. The hook only: nothing writes it until
 * the owner decides (decisions D109, D127). It would be a shortcut in the person's Windows Startup
 * folder (no admin) running `wsl.exe -d <distro> --exec <command> run`, hidden, so WSL starts at
 * Windows sign-in and stays up while OpenBots runs.
 */
export function windowsKeepAlivePlan(wsl, { command = "openbots" } = {}) {
  if (!wsl || wsl.version !== 2) return null;
  return { written: false, folder: "%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\Startup", program: "wsl.exe", args: ["-d", wsl.distro ?? "<distribution>", "--exec", command, "run"] };
}

/**
 * Setup's always-on truth inside WSL: `{ none, running, row }`. `none`: the row when there is no
 * service manager (systemd off). `running`: the Running line's ending with a service. `row`: the
 * line about WSL stopping, said once with a service.
 */
export function wslAlwaysOnWords(wsl) {
  if (!wsl || wsl.version !== 2) return null;
  return {
    none: "WSL has systemd off here, so OpenBots runs only until WSL stops: turn systemd on to keep it on (docs/guide/windows.md); meanwhile `openbots start` starts it",
    running: ", and it starts by itself whenever WSL starts",
    row: "Windows stops WSL a while after its last window closes, and OpenBots with it: keep a WSL window open (docs/guide/windows.md)",
  };
}

/** Setup's one row about WSL: what was found, in a few words. */
export const wslFoundText = (wsl) => `WSL 2${wsl.distro ? ` (${wsl.distro})` : ""}: OpenBots runs here and opens in your Windows browser${wsl.systemd ? "" : "; systemd is off"}`;

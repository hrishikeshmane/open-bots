// Windows through WSL (src/wsl.mjs, docs/guide/windows.md), with every input injected (the kernel
// string, WSL_DISTRO_NAME, /proc/1/comm, the interop entry, the mount table, PATH): nothing here reads
// whether this host is WSL. Covers what is found, WSL 1 and a Windows-drive state folder refused, the
// Windows browser opened through interop, always-on without systemd, and install.sh's WSL block (on a
// stand-in `uname`, --dry-run with --version: no network, nothing written).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { browserLauncher, openInBrowser } from "../src/browser.mjs";
import { detectKind } from "../src/service.mjs";
import { alwaysOnReport } from "../src/setup.mjs";
import { STATUS_WORDS } from "../src/statusWords.mjs";
import { noOpenerReason, windowsDriveOf, windowsKeepAlivePlan, windowsOpener, WINDOWS_RUNDLL32, wslInfo, wslRefusal } from "../src/wsl.mjs";
import { scratchDir } from "./scratch.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const WSL2_KERNEL = "6.6.87.2-microsoft-standard-WSL2";
const WSL1_KERNEL = "4.4.0-26100-Microsoft";

/** A /proc reader with the files given (anything else: missing). */
const procFiles = (files) => (file) => (Object.hasOwn(files, file) ? files[file] : null);
const INTEROP = { "/proc/sys/fs/binfmt_misc/WSLInterop": "enabled\ninterpreter /init\nflags: PF\noffset 0\nmagic 4d5a\n" };
const SYSTEMD = { "/proc/1/comm": "systemd\n" };
const wsl2 = (over = {}) => ({ version: 2, distro: "Ubuntu-24.04", systemd: true, interop: true, ...over });

// The mount table of a WSL 2 Ubuntu (drvfs drives as 9p, a backslash as \134), trimmed.
const MOUNTS = [
  "none /usr/lib/wsl/drivers 9p ro,nosuid,nodev,noatime,dirsync,aname=drivers;fmask=222;dmask=222,mmap,access=client,msize=65536,trans=fd,rfd=7,wfd=7 0 0",
  "/dev/sdc / ext4 rw,relatime,discard,errors=remount-ro,data=ordered 0 0",
  "C:\\134 /mnt/c 9p rw,noatime,dirsync,aname=drvfs;path=C:\\;uid=1000;gid=1000;symlinkroot=/mnt/,mmap,access=client,msize=65536,trans=fd,rfd=5,wfd=5 0 0",
  "D:\\134 /win/d\\040drive drvfs rw,noatime 0 0",
].join("\n");

describe("wslInfo: what kind of computer this is", () => {
  it("is null off Linux and on a Linux that isn't WSL", () => {
    assert.equal(wslInfo({ platform: "darwin", release: WSL2_KERNEL, env: { WSL_DISTRO_NAME: "Ubuntu" }, readFile: procFiles({}) }), null);
    assert.equal(wslInfo({ platform: "linux", release: "6.8.0-49-generic", env: {}, readFile: procFiles(SYSTEMD) }), null);
  });

  it("tells WSL 2 from WSL 1 by the kernel, and a WSL 2 on the person's own kernel by WSL_DISTRO_NAME", () => {
    assert.deepEqual(wslInfo({ platform: "linux", release: WSL2_KERNEL, env: { WSL_DISTRO_NAME: "Ubuntu-24.04" }, readFile: procFiles({ ...SYSTEMD, ...INTEROP }) }), { version: 2, distro: "Ubuntu-24.04", systemd: true, interop: true });
    assert.deepEqual(wslInfo({ platform: "linux", release: WSL1_KERNEL, env: { WSL_DISTRO_NAME: "Debian" }, readFile: procFiles({ "/proc/1/comm": "init\n", ...INTEROP }) }), { version: 1, distro: "Debian", systemd: false, interop: true });
    assert.equal(wslInfo({ platform: "linux", release: "6.12.1-custom", env: { WSL_DISTRO_NAME: "Arch" }, readFile: procFiles({}) }).version, 2);
    assert.equal(wslInfo({ platform: "linux", release: WSL2_KERNEL, env: {}, readFile: procFiles({}) }).distro, null);
  });

  it("reads systemd from process 1 and interop from its binfmt entry (enabled, the late one, or off)", () => {
    const at = (files) => wslInfo({ platform: "linux", release: WSL2_KERNEL, env: {}, readFile: procFiles(files) });
    assert.equal(at({ "/proc/1/comm": "init\n" }).systemd, false);
    assert.equal(at({}).systemd, false);
    assert.equal(at({ "/proc/sys/fs/binfmt_misc/WSLInterop": "disabled\n" }).interop, false);
    assert.equal(at({ "/proc/sys/fs/binfmt_misc/WSLInterop-late": "enabled\n" }).interop, true);
    assert.equal(at({}).interop, false);
  });
});

describe("windowsDriveOf and wslRefusal: what OpenBots won't run on", () => {
  it("finds the Windows drive a path is on from the mount table, wherever it is mounted", () => {
    assert.equal(windowsDriveOf("/mnt/c/Users/ana/.openbots", { mounts: MOUNTS }), "/mnt/c");
    assert.equal(windowsDriveOf("/mnt/c", { mounts: MOUNTS }), "/mnt/c");
    assert.equal(windowsDriveOf("/win/d drive/openbots", { mounts: MOUNTS }), "/win/d drive");
    assert.equal(windowsDriveOf("/home/ana/.openbots", { mounts: MOUNTS }), null);
    assert.equal(windowsDriveOf("/mnt/cache/x", { mounts: MOUNTS }), null);
    assert.equal(windowsDriveOf("/usr/lib/wsl/drivers/x", { mounts: MOUNTS }), null, "WSL's own 9p mounts are not drives");
  });

  it("without a mount table, a path under /mnt/<letter> counts", () => {
    assert.equal(windowsDriveOf("/mnt/d/work", { mounts: null }), "/mnt/d");
    assert.equal(windowsDriveOf("/mnt/data/work", { mounts: null }), null);
  });

  it("refuses WSL 1 with NEEDS_WSL_TWO and the one PowerShell command, naming the distribution", () => {
    const refused = wslRefusal({ version: 1, distro: "Debian", systemd: false, interop: true }, { stateDir: "/home/ana/.openbots", mounts: MOUNTS });
    assert.equal(refused.word, "NEEDS_WSL_TWO");
    assert.match(refused.message, /^this is WSL 1 \(Debian\), where a Bot's commands can't be kept in their sandbox\. Make it WSL 2 in PowerShell: wsl --set-version Debian 2$/);
    assert.match(wslRefusal({ version: 1, distro: null }).message, /wsl --set-version <distribution> 2$/);
    assert.ok(Object.hasOwn(STATUS_WORDS, "NEEDS_WSL_TWO") && /wsl --set-version/.test(STATUS_WORDS.NEEDS_WSL_TWO));
  });

  it("refuses a state folder on a Windows drive (BAD_SETTING) and lets WSL 2 on its own disk through", () => {
    const refused = wslRefusal(wsl2(), { stateDir: "/mnt/c/Users/ana/.openbots", mounts: MOUNTS });
    assert.equal(refused.word, "BAD_SETTING");
    assert.match(refused.message, /is on a Windows drive \(\/mnt\/c\).*keep it on WSL's own disk, like ~\/\.openbots \(OPEN_BOTS_HOME\)$/);
    assert.equal(wslRefusal(wsl2(), { stateDir: "/home/ana/.openbots", mounts: MOUNTS }), null);
    assert.equal(wslRefusal(null, { stateDir: "/mnt/c/x", mounts: MOUNTS }), null, "off WSL, /mnt is someone's own business");
  });
});

describe("the Windows browser, opened from WSL", () => {
  const files = (list) => (file) => list.includes(file);
  const WIN_PATH = "/usr/local/bin:/usr/bin:/mnt/c/Windows/system32:/mnt/c/Windows";

  it("prefers rundll32's FileProtocolHandler on PATH, then Windows' own path, then explorer.exe, then wslview", () => {
    assert.deepEqual(windowsOpener(wsl2(), { env: { PATH: WIN_PATH }, isExecutable: files(["/mnt/c/Windows/system32/rundll32.exe", "/mnt/c/Windows/explorer.exe"]) }), { command: "/mnt/c/Windows/system32/rundll32.exe", args: ["url.dll,FileProtocolHandler"] });
    assert.deepEqual(windowsOpener(wsl2(), { env: { PATH: "/usr/bin" }, isExecutable: files([WINDOWS_RUNDLL32]) }), { command: WINDOWS_RUNDLL32, args: ["url.dll,FileProtocolHandler"] });
    assert.deepEqual(windowsOpener(wsl2(), { env: { PATH: WIN_PATH }, isExecutable: files(["/mnt/c/Windows/explorer.exe"]) }), { command: "/mnt/c/Windows/explorer.exe", args: [] });
    assert.deepEqual(windowsOpener(wsl2(), { env: { PATH: WIN_PATH }, isExecutable: files(["/usr/bin/wslview"]) }), { command: "/usr/bin/wslview", args: [] });
    assert.equal(windowsOpener(wsl2(), { env: { PATH: WIN_PATH }, isExecutable: files([]) }), null);
  });

  it("starts nothing on Windows when interop is off, or on WSL 1", () => {
    const everything = () => true;
    assert.equal(windowsOpener(wsl2({ interop: false }), { env: { PATH: WIN_PATH }, isExecutable: everything }), null);
    assert.equal(windowsOpener({ version: 1, distro: null, systemd: false, interop: true }, { env: { PATH: WIN_PATH }, isExecutable: everything }), null);
    assert.equal(noOpenerReason(wsl2({ interop: false })), "WSL can't start Windows programs here (its interop is off)");
  });

  it("browserLauncher opens Windows' browser in WSL even with WSLg's DISPLAY, and still nothing over SSH", () => {
    const isExecutable = files(["/mnt/c/Windows/system32/rundll32.exe"]);
    const env = { PATH: WIN_PATH, DISPLAY: ":0", WAYLAND_DISPLAY: "wayland-0" };
    assert.deepEqual(browserLauncher({ platform: "linux", env, wsl: wsl2(), isExecutable }), { command: "/mnt/c/Windows/system32/rundll32.exe", args: ["url.dll,FileProtocolHandler"], windows: true });
    assert.equal(browserLauncher({ platform: "linux", env: { ...env, SSH_CONNECTION: "10.0.0.2 5 10.0.0.1 22" }, wsl: wsl2(), isExecutable }).command, null);
    // No Windows program: WSLg's own browser if there is a desktop, else the reason.
    assert.equal(browserLauncher({ platform: "linux", env, wsl: wsl2(), isExecutable: files([]) }).command, "xdg-open");
    assert.deepEqual(browserLauncher({ platform: "linux", env: { PATH: WIN_PATH }, wsl: wsl2({ interop: false }), isExecutable }), { command: null, reason: "WSL can't start Windows programs here (its interop is off)" });
    // A test's own env is not WSL unless it says so: plain Linux as before.
    assert.equal(browserLauncher({ platform: "linux", env: { DISPLAY: ":0" } }).command, "xdg-open");
  });

  it("openInBrowser puts the URL after the opener's own arguments, as one argv entry", async () => {
    const calls = [];
    const spawnImpl = (command, args, options) => {
      calls.push({ command, args, detached: options.detached, stdio: options.stdio });
      const child = new EventEmitter();
      child.unref = () => {};
      queueMicrotask(() => child.emit("spawn"));
      return child;
    };
    const link = "http://127.0.0.1:4774/pair?host=a&control=b#token=T&controlTicket=C";
    assert.equal(await openInBrowser(link, { command: "/mnt/c/Windows/system32/rundll32.exe", args: ["url.dll,FileProtocolHandler"] }, { spawnImpl }), true);
    assert.deepEqual(calls[0], { command: "/mnt/c/Windows/system32/rundll32.exe", args: ["url.dll,FileProtocolHandler", link], detached: true, stdio: "ignore" });
    assert.equal(await openInBrowser(link, "xdg-open", { spawnImpl }), true);
    assert.deepEqual(calls[1].args, [link]);
    assert.equal(await openInBrowser(link, { command: null }, { spawnImpl }), false);
    assert.equal(calls.length, 2);
  });
});

describe("always on inside WSL", () => {
  const manager = (calls = []) => (command, args) => {
    calls.push([command, ...args].join(" "));
    if (command === "crontab") return { status: 0, stdout: "", stderr: "" };
    return { status: 0, stdout: "", stderr: "" };
  };

  it("without systemd there is no service (a crontab line would never fire), with it the user service", () => {
    const calls = [];
    assert.equal(detectKind({ platform: "linux", run: manager(calls), wsl: wsl2({ systemd: false }) }), null);
    assert.deepEqual(calls, [], "nothing asked of a manager that isn't there");
    assert.equal(detectKind({ platform: "linux", run: manager(), wsl: wsl2() }), "systemd-user");
    assert.equal(detectKind({ platform: "linux", run: manager() }), "systemd-user", "a fake computer is not WSL unless it says so");
  });

  it("setup's rows say so: turn systemd on, or it lives as long as WSL does", () => {
    const none = alwaysOnReport({ outcome: { none: true }, wsl: wsl2({ systemd: false }), cli: "openbots" });
    assert.equal(none.on, false);
    assert.deepEqual(none.rows, [{ mark: "-", text: "WSL has systemd off here, so OpenBots runs only until WSL stops: turn systemd on to keep it on (docs/guide/windows.md); meanwhile `openbots start` starts it" }]);
    assert.match(alwaysOnReport({ outcome: { none: true }, wsl: wsl2({ systemd: false }), cli: "npm run openbots --" }).rows[0].text, /`npm run openbots -- start`/);
    const on = alwaysOnReport({ outcome: { kind: "systemd-user", linger: [] }, wsl: wsl2(), cli: "openbots" });
    assert.equal(on.on, true);
    assert.equal(on.running, ", and it starts by itself whenever WSL starts");
    assert.deepEqual(on.rows.map((row) => row.text), ["Windows stops WSL a while after its last window closes, and OpenBots with it: keep a WSL window open (docs/guide/windows.md)"]);
    // Off WSL: as before.
    assert.equal(alwaysOnReport({ outcome: { kind: "systemd-user", linger: [] } }).running, ", and it starts by itself after a restart");
  });

  it("the Windows login item is a plan only: nothing is written until the owner decides", () => {
    assert.deepEqual(windowsKeepAlivePlan(wsl2()), { written: false, folder: "%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\Startup", program: "wsl.exe", args: ["-d", "Ubuntu-24.04", "--exec", "openbots", "run"] });
    assert.equal(windowsKeepAlivePlan(null), null);
  });
});

describe("install.sh's WSL block", () => {
  /** install.sh on a stand-in `uname` (kernel `release`), --dry-run --version: no network, nothing written. */
  const installSh = (release, { args = [], env = {}, home: givenHome = null } = {}) => {
    const dir = scratchDir("wsl-install-");
    const bin = path.join(dir, "bin");
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "uname"), `#!/bin/sh\ncase "$1" in -s) echo Linux ;; -m) echo x86_64 ;; -r) echo '${release}' ;; *) echo Linux ;; esac\n`, { mode: 0o755 });
    const home = givenHome ?? path.join(dir, "home");
    if (givenHome === null) fs.mkdirSync(home);
    const result = spawnSync("sh", [path.join(REPO, "install.sh"), "--dry-run", "--version", "0.6.0", ...args], {
      encoding: "utf8",
      env: { PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin`, HOME: home, ...env },
      input: "",
    });
    return { ...result, home, written: givenHome === null ? fs.readdirSync(home) : null };
  };

  it("WSL 2: says what it found in the plan, and installs as on Linux", () => {
    const result = installSh(WSL2_KERNEL, { env: { WSL_DISTRO_NAME: "Ubuntu-24.04" } });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^OpenBots 0\.6\.0 for linux-x64/);
    assert.match(result.stdout, /\n {2}windows {3}WSL 2 \(Ubuntu-24\.04\): opens in your Windows browser\n/);
    assert.deepEqual(result.written, []);
  });

  it("plain Linux: no Windows line", () => {
    const result = installSh("6.8.0-49-generic");
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout, /windows|WSL/);
  });

  it("refuses WSL 1 in one line with the PowerShell command, before anything is written", () => {
    const result = installSh(WSL1_KERNEL, { env: { WSL_DISTRO_NAME: "Debian" } });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr, "openbots install: this is WSL 1 (Debian), where a Bot's commands can't be kept in their sandbox: make it WSL 2 in PowerShell (wsl --set-version Debian 2), then run this again\n");
    assert.deepEqual(result.written, []);
  });

  it("spells a folder under a top folder that doesn't exist with one slash (/mnt/c on a Mac, which has no /mnt)", () => {
    // canonical() alone, from install.sh. The drive check below matches "/mnt/<letter>/...": with
    // no /mnt (a Mac running this file) the old spelling was "//mnt/c/...", which it missed.
    const text = fs.readFileSync(path.join(REPO, "install.sh"), "utf8");
    const fn = /^canonical\(\) \{\n[\s\S]*?\n\}\n/m.exec(text)?.[0];
    assert.ok(fn, "install.sh has canonical()");
    const missing = `/openbots-no-such-root-${process.pid}`;
    assert.equal(fs.existsSync(missing), false);
    const spell = (dir) => spawnSync("sh", ["-c", `${fn}canonical "$1"`, "sh", dir], { encoding: "utf8" }).stdout;
    assert.equal(spell(`${missing}/c/Users/ana/.openbots`), `${missing}/c/Users/ana/.openbots`);
    assert.equal(spell(missing), missing);
    assert.equal(spell("/"), "/");
  });

  it("refuses the desktop app in WSL, and a state folder on a Windows drive", () => {
    const app = installSh(WSL2_KERNEL, { args: ["--app"] });
    assert.equal(app.status, 1);
    assert.equal(app.stderr, "openbots install: the desktop app isn't made for WSL: run this without --app, then open OpenBots in your Windows browser\n");
    // HOME itself on the C: drive (someone pointed it there): the default state folder is refused.
    const drive = installSh(WSL2_KERNEL, { home: "/mnt/c/Users/ana" });
    assert.equal(drive.status, 1);
    assert.match(drive.stderr, /^openbots install: \/mnt\/c\/Users\/ana\/\.openbots is on a Windows drive, where files are slow and every file reads as open to everyone: keep OpenBots on WSL's own disk/);
  });
});

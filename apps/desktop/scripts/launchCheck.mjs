// Opens a packaged desktop app the way a person's first open does, on a throwaway state dir, and
// checks it gets all the way: its own setup runs from the chat server it carries (nothing is
// downloaded for it), the launcher starts, and the window's web app connects to the server.
// A release job runs it on every app it built, so a build that packages fine but can't open fails
// before it is attached. After T3 Code's scripts/smoke-desktop-app.ts (the app's DevTools port,
// since a packaged app has no Node inspector), without its browser driver.
//
//   node scripts/launchCheck.mjs --executable <OpenBots.AppImage | /opt/OpenBots/openbots | OpenBots.app/Contents/MacOS/OpenBots>
//        [--artifacts-dir DIR] [--ports 4983,5383,4989] [--timeout-s 600] [--keep]
//        [--starts N] [--browser] [--second-instance] [--deep-link] [--tray]
//
// Linux needs a display (`xvfb-run -a node scripts/launchCheck.mjs …`). An AppImage runs with
// APPIMAGE_EXTRACT_AND_RUN=1, so the check needs no FUSE. Exit 0 = the app opened and connected.
//
// Nothing of whoever runs it is touched: the app runs in a throwaway HOME (on macOS with a mock
// keychain), and a last check fails if a file of OpenBots' appeared or changed in the real home
// meanwhile (launchHome.mjs). macOS keeps the app's defaults in the account's home whatever HOME
// says: the check removes that file again when it made it.
//
// Always on (D83): the app's first run keeps no "no" for the person, and the service Settings'
// switch would write for this install runs with the app closed. Never on the runner's own service
// manager: the same throwaway HOME, and on Linux scripts/qa/fake-systemctl.mjs first on PATH (it runs the
// unit's ExecStart as systemd would); on macOS the agent's ProgramArguments are run by hand.
//
// The launcher's private door (apps/openbots/src/control/door.mjs): the state folder is one only this
// user can change, so the launcher opens it, and the app, opened again as a new one, asks for its
// pairing through it: a relay in the door's place writes down what passes. With no door there, the
// command pairs over the port.
//
// Beyond "it opened" (Linux, under xvfb):
//   --second-instance  a second launch hands over to the first and exits 0: one app, one window
//   --deep-link        `openbots://settings` given to a second launch opens Settings in the first
//                      window; then the desktop's own handler for the scheme (`xdg-open`, which
//                      reads the app's desktop entry) brings a link to the same window
//   --tray             the tray icon registers with a StatusNotifier watcher (sniWatcher.py, run
//                      by this script on the session bus: wrap the run in `dbus-run-session --`),
//                      its menu reads as tray.mjs builds it, and the menu's "Quit, Keep Bots
//                      Running" quits the app (the quit step below then uses it)
// A window manager's focus is not shown: xvfb has none, so "focuses the first" is seen only as
// the first window navigating to the link a second launch passed.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimers from "node:timers/promises";
import * as NodeUrl from "node:url";
import * as NodeUtil from "node:util";

import { homeChanges, launchEnv, MAC_DEFAULTS_DOMAIN, MAC_KEYCHAIN_SERVICE, macPreferencesFile, realHomes, snapshotHomes } from "./launchHome.mjs";
import { doorAt } from "../../openbots/src/control/door.mjs";
import { ownShortBotTmp, resolveLayout } from "../../openbots/src/paths.mjs";
import { groupOf, rememberedChild, signalEach, signalGroup } from "../../../scripts/lib/ownProcesses.mjs";

const { values } = NodeUtil.parseArgs({
  options: {
    executable: { type: "string" },
    "artifacts-dir": { type: "string", default: "launch-check" },
    ports: { type: "string", default: "4983,5383,4989" },
    "timeout-s": { type: "string", default: "600" },
    keep: { type: "boolean", default: false },
    // After the app quit: restart the launcher this many times (each is a stop and a start).
    starts: { type: "string", default: "0" },
    // … and fetch the browser a Bot's computer runs, with the launcher the app installed.
    browser: { type: "boolean", default: false },
    "second-instance": { type: "boolean", default: false },
    "deep-link": { type: "boolean", default: false },
    tray: { type: "boolean", default: false },
  },
});
if (!values.executable) throw new Error("Usage: launchCheck.mjs --executable <the app> [--artifacts-dir DIR] [--ports S,W,C] [--timeout-s N] [--starts N] [--browser] [--keep]");
const starts = Number(values.starts);
if (!Number.isInteger(starts) || starts < 0 || starts > 50) throw new Error("--starts takes a count from 0 to 50");
const executable = NodePath.resolve(values.executable);
const artifacts = NodePath.resolve(values["artifacts-dir"]);
const [serverPort, webPort, controlPort] = values.ports.split(",").map(Number);
for (const port of [serverPort, webPort, controlPort]) {
  if (!Number.isInteger(port) || [3773, 3774, 4773, 4779, 5174].includes(port)) throw new Error(`refusing port ${port}: pick private ports`);
}
const deadline = Date.now() + Number(values["timeout-s"]) * 1000;

/**
 * This run's own folder, `{ dir, noDoor }`: in the first place where the launcher can have its private
 * door (a runner's temp folder, a Mac's own, the dev root when one is named), else in /tmp, where it
 * has none and `noDoor` says why. A short name: sockets live under the state dir.
 */
function makeScratch() {
  let noDoor = null;
  for (const base of [process.env.RUNNER_TEMP, process.platform === "darwin" ? NodeOS.tmpdir() : null, process.env.OPEN_BOTS_DEV_DIR, "/tmp"]) {
    if (!base || !NodeFS.existsSync(base)) continue;
    const dir = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(base, "openbots-launch-")));
    const controlDir = NodePath.join(dir, "state", "control");
    NodeFS.mkdirSync(controlDir, { recursive: true, mode: 0o700 });
    const { problem } = doorAt(controlDir, controlPort);
    NodeFS.rmSync(NodePath.join(dir, "state"), { recursive: true });
    if (problem === null) return { dir, noDoor: null };
    noDoor = problem;
    if (base === "/tmp") return { dir, noDoor };
    NodeFS.rmdirSync(dir);
  }
  throw new Error(`no folder for this run: ${noDoor}`);
}
const { dir: scratch, noDoor } = makeScratch();
// The app, its launcher and the always-on service share one throwaway HOME (launchHome.mjs): the
// person's own home is compared before and after, and a check fails if the app wrote in it.
const env = launchEnv({ base: process.env, scratch, ports: { server: serverPort, web: webPort, control: controlPort }, appImage: executable.endsWith(".AppImage") });
const state = env.OPEN_BOTS_HOME;
const bin = env.OPEN_BOTS_BIN_DIR;
NodeFS.mkdirSync(env.OPEN_BOTS_CACHE_DIR, { mode: 0o700 });
NodeFS.mkdirSync(env.HOME, { mode: 0o700 });
const homesWatched = realHomes();
const homesBefore = snapshotHomes(homesWatched, process.platform);
// macOS: the app's defaults file (written in the account's home whatever HOME says) and its keychain item, before.
const accountPrefs = macPreferencesFile(NodeOS.userInfo().homedir);
const prefsBefore = process.platform === "darwin" && NodeFS.existsSync(accountPrefs);
const keychainHas = () => NodeChildProcess.spawnSync("/usr/bin/security", ["find-generic-password", "-s", MAC_KEYCHAIN_SERVICE], { stdio: "ignore" }).status === 0;
const keychainBefore = process.platform === "darwin" && keychainHas();

const say = (message) => console.log(`[launch-check] ${message}`);
const results = [];
const check = (name, ok, detail = "") => {
  results.push(ok);
  say(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
};

/** systemd's words of a unit value: bare, or "quoted" with \\ and \" inside (service.mjs quoteSystemdValue). */
function unitWords(text) {
  const out = [];
  let word = null;
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === "\\" && index + 1 < text.length) word += text[(index += 1)];
      else if (char === '"') quoted = false;
      else word += char;
    } else if (char === '"') {
      quoted = true;
      word ??= "";
    } else if (/\s/.test(char)) {
      if (word !== null) out.push(word);
      word = null;
    } else word = (word ?? "") + char;
  }
  if (word !== null) out.push(word);
  return out;
}
/** The command a service runs: the unit's ExecStart, or the agent's ProgramArguments. */
function serviceProgram(text) {
  const execStart = /^ExecStart=(.*)$/m.exec(text)?.[1];
  if (execStart !== undefined) return unitWords(execStart);
  const array = /<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(text)?.[1] ?? "";
  const unescape = (value) => value.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
  return [...array.matchAll(/<string>([\s\S]*?)<\/string>/g)].map((match) => unescape(match[1]));
}
/** The agent's PATH (EnvironmentVariables), or null. */
const plistPath = (text) => /<key>PATH<\/key>\s*<string>([\s\S]*?)<\/string>/.exec(text)?.[1] ?? null;
const realOrSelf = (file) => {
  try {
    return NodeFS.realpathSync(file);
  } catch {
    return file;
  }
};

// The tray's host, before the app starts (the app looks for it once, when it makes its tray).
let watcher = null;
let watcherOutput = "";
let busMonitor = null;
if (values.tray) {
  if (!process.env.DBUS_SESSION_BUS_ADDRESS) throw new Error("--tray needs a session bus: run under `dbus-run-session --`");
  watcher = NodeChildProcess.spawn("python3", [NodePath.join(import.meta.dirname, "sniWatcher.py")], { stdio: ["ignore", "pipe", "pipe"] });
  watcher.stdout.on("data", (chunk) => (watcherOutput += chunk));
  watcher.stderr.on("data", (chunk) => (watcherOutput += chunk));
  for (const by = Date.now() + 15_000; Date.now() < by && !watcherOutput.includes('"ready"') && watcher.exitCode === null; ) await NodeTimers.setTimeout(100);
  if (!watcherOutput.includes('"ready"')) throw new Error(`the StatusNotifier watcher didn't start: ${watcherOutput.trim().slice(0, 300)}`);
  // Everything on the session bus, for the run's artifacts: what the app asked the watcher, and when.
  NodeFS.mkdirSync(artifacts, { recursive: true });
  const busLog = NodeFS.openSync(NodePath.join(artifacts, "dbus-monitor.log"), "w");
  busMonitor = NodeChildProcess.spawn("dbus-monitor", ["--session"], { stdio: ["ignore", busLog, busLog] });
  busMonitor.on("error", () => {});
}
/** The items that registered with the watcher. */
const trayItems = () =>
  watcherOutput
    .split("\n")
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter((event) => event?.event === "item");
/** One session-bus call, through gdbus. Each argument is GVariant text: a number with its type (`int32 -1`), as gdbus reads a bare `-1` as an option. */
const gdbus = (args) => NodeChildProcess.spawnSync("gdbus", ["call", "--session", ...args], { encoding: "utf8", timeout: 30_000 });

let output = "";
// Linux CI runners and containers don't allow the Chromium sandbox's user namespaces.
// macOS: Chromium keeps its cookie key in a mock keychain, not in the login keychain of whoever runs the check.
const args = [...(process.platform === "linux" ? ["--no-sandbox"] : []), ...(process.platform === "darwin" ? ["--use-mock-keychain"] : []), "--remote-debugging-port=0"];
say(`${executable} ${args.join(" ")} (state ${state})`);
// Its own process group: an AppImage's runtime starts the app as its child, and both must go at the end.
// Run from the scratch folder, so nothing the app leaves in its working directory lands in a checkout.
const child = NodeChildProcess.spawn(executable, args, { env, cwd: scratch, stdio: ["ignore", "pipe", "pipe"], detached: true });
/** Every process of the app's group seen so far: kept, as the group can't be told once the app itself is gone. */
const appProcesses = new Map();
const noteApp = (app = child) => {
  const now = groupOf(app);
  for (const seen of now) appProcesses.set(`${seen.pid} ${seen.start}`, seen);
  return now;
};
/** Ends what is left of the app, one process at a time. */
const endApp = () => {
  noteApp();
  signalEach([...appProcesses.values()], "SIGKILL");
};
/**
 * The app's main process. On Linux: the process of its group that is neither one of Chromium's
 * helpers (`--type=gpu-process`, `--type=zygote`, the crash handler; a helper the zygote forked
 * has its whole command line as ONE string, so this looks in the text, not at each argument) nor
 * the AppImage's own runtime, which only waits for the app. Elsewhere: the process this script started.
 */
function mainProcesses(app = child) {
  if (process.platform !== "linux") return noteApp(app).filter((seen) => seen.pid === app.pid);
  return noteApp(app).filter(({ pid }) => {
    try {
      const commandLine = NodeFS.readFileSync(`/proc/${pid}/cmdline`, "utf8");
      if (commandLine.includes("--type=") || commandLine.includes("crashpad")) return false;
      return !(executable.endsWith(".AppImage") && NodeFS.readlinkSync(`/proc/${pid}/exe`) === executable);
    } catch {
      return false; // ended meanwhile
    }
  });
}
/**
 * Quits the app as a person does: SIGTERM to its main process only, which closes its own helpers.
 * A SIGTERM to the whole group ends the GPU process first, and the main process then aborts.
 */
function quitApp(app = child) {
  signalEach(mainProcesses(app), "SIGTERM");
}
let exited = null;
child.on("exit", (code, signal) => (exited = { code, signal }));
child.on("error", (error) => (exited = { code: null, signal: null, error: error.message }));
for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (output += chunk));

/** Waits until `test()` is truthy, the app exits, or the time is up. */
async function until(test, what) {
  while (Date.now() < deadline) {
    noteApp();
    const value = await test();
    if (value) return value;
    if (exited !== null) throw new Error(`the app exited (${JSON.stringify(exited)}) while ${what}`);
    await NodeTimers.setTimeout(500);
  }
  throw new Error(`timed out ${what}`);
}

/** One DevTools call on a page target. */
async function cdp(target, method, params = {}) {
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error("the page's DevTools socket didn't open"));
  });
  try {
    socket.send(JSON.stringify({ id: 1, method, params }));
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${method} didn't answer`)), 30_000);
      socket.onmessage = (event) => {
        const message = JSON.parse(event.data);
        if (message.id !== 1) return;
        clearTimeout(timer);
        if (message.error) reject(new Error(message.error.message));
        else resolve(message.result);
      };
    });
  } finally {
    socket.close();
  }
}

let step = "waiting for the app's DevTools port";
let failure = null;
// Always on's throwaway HOME and stand-ins (see the header), and the login item's command run by hand.
const serviceHome = env.HOME;
const fakeBin = NodePath.join(scratch, "fake-bin");
let serviceEnv = null;
let byHand = null;
try {
  const endpoint = await until(() => /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(output)?.[1], step);
  const pages = async () => (await (await fetch(`http://127.0.0.1:${endpoint}/json/list`)).json()).filter((target) => target.type === "page");
  check("the app started", true, `DevTools on 127.0.0.1:${endpoint}`);

  step = "waiting for the window's web app to connect to the server";
  // main.mjs logs the web app's report: "ready" is a window paired with this install's server.
  await until(() => {
    // The app's own words when it gives up (its window then shows them with Try again): no need to wait out the clock.
    const gaveUp = /\[desktop\] could not connect: (.*)/.exec(output)?.[1];
    if (gaveUp) throw new Error(`the app said it couldn't start: ${gaveUp}`);
    return /\[desktop\] web app: ready\b/.test(output);
  }, step);
  const origin = `http://127.0.0.1:${webPort}`;
  const page = await until(async () => (await pages()).find((target) => target.url.startsWith(origin)), "finding the main window");
  check("the window shows the web app, connected to the server", true, page.url);

  step = "reading the page";
  const read = await cdp(page, "Runtime.evaluate", { expression: "JSON.stringify({ path: location.pathname, title: document.title, text: document.body.innerText.replace(/\\s+/g, ' ').slice(0, 160) })", returnByValue: true });
  const shown = JSON.parse(read.result.value);
  check("the page rendered", shown.text.length > 0 && shown.path !== "/pair", JSON.stringify(shown));
  NodeFS.mkdirSync(artifacts, { recursive: true });
  const shot = await cdp(page, "Page.captureScreenshot", { format: "png" });
  NodeFS.writeFileSync(NodePath.join(artifacts, "window.png"), Buffer.from(shot.data, "base64"));

  // The first open's setup, as main.mjs logged it.
  const setupLine = /\[desktop\] setup \(install\): (.*)/.exec(output)?.[1] ?? "";
  check("setup ran from the chat server the app carries", setupLine.includes("--server-archive"), setupLine || "no setup line");
  check("nothing downloaded the chat server", !/downloading the (chat )?server/i.test(output));
  check("the chat server was installed", NodeFS.existsSync(NodePath.join(state, "runtime")) && NodeFS.readdirSync(NodePath.join(state, "runtime")).some((name) => name.startsWith("t3-")), NodeFS.existsSync(NodePath.join(state, "runtime")) ? NodeFS.readdirSync(NodePath.join(state, "runtime")).join(", ") : "no runtime folder");
  check("the install's command was written", NodeFS.existsSync(NodePath.join(bin, "openbots")));
  // What the app installed from the package it carries: the third-party notices and the avatars' animations.
  const versionsDir = NodePath.join(state, "app", "versions");
  const installedDirs = NodeFS.existsSync(versionsDir) ? NodeFS.readdirSync(versionsDir).map((name) => NodePath.join(versionsDir, name)) : [];
  const notices = installedDirs.map((dir) => NodePath.join(dir, "src", "notices", "NOTICES.md")).find((file) => NodeFS.existsSync(file));
  const assets = installedDirs.flatMap((dir) => (NodeFS.existsSync(NodePath.join(dir, "web", "assets")) ? NodeFS.readdirSync(NodePath.join(dir, "web", "assets")) : []));
  const animations = NodeFS.readdirSync(NodePath.join(import.meta.dirname, "..", "..", "..", "packages", "bot-ui", "src", "avatar", "generated")).filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -".json".length));
  const absent = animations.filter((name) => !assets.some((file) => file.startsWith(`${name}-`) && file.endsWith(".js")));
  check("the app installed NOTICES.md (it names the avatars' player) and every avatar animation", notices !== undefined && /lottie-web/.test(NodeFS.readFileSync(notices, "utf8")) && animations.length > 0 && absent.length === 0, `${animations.length} animations${absent.length ? `, missing: ${absent.slice(0, 5).join(", ")}` : ""}${notices === undefined ? ", no NOTICES.md" : ""}`);
  if (process.platform === "linux" && executable.endsWith(".AppImage")) {
    const entry = NodePath.join(env.XDG_DATA_HOME, "applications", "openbots.desktop");
    const text = NodeFS.existsSync(entry) ? NodeFS.readFileSync(entry, "utf8") : "";
    check("the AppImage put itself in the applications menu", text.includes(`Exec="${executable}" %U`) || text.includes(`Exec=${executable} %U`), entry);
    const runtime = NodePath.join(env.XDG_DATA_HOME, "openbots", "runtime");
    const versions = NodeFS.existsSync(runtime) ? NodeFS.readdirSync(runtime) : [];
    check("the launcher runs from a copy that outlives the app", versions.length === 1 && NodeFS.existsSync(NodePath.join(runtime, versions[0], ".openbots-runtime-complete")), versions.join(", "));
  }

  /** Launches the app again as a person would (the same user data), and waits for that launch to end. */
  const launchAgain = async (extra) => {
    const again = NodeChildProcess.spawn(executable, [...args, ...extra], { env, cwd: scratch, stdio: ["ignore", "pipe", "pipe"], detached: true });
    let said = "";
    for (const stream of [again.stdout, again.stderr]) stream.on("data", (chunk) => (said += chunk));
    const ended = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), 60_000);
      again.once("exit", (code, signal) => {
        clearTimeout(timer);
        resolve({ code, signal });
      });
    });
    if (ended === null) signalGroup(again, "SIGKILL");
    return { ended, said };
  };
  const pathOf = async () => JSON.parse((await cdp(page, "Runtime.evaluate", { expression: "JSON.stringify({ path: location.pathname, hash: location.hash })", returnByValue: true })).result.value);
  const appPages = async () => (await pages()).filter((target) => target.url.startsWith(origin)).length;
  if (values["second-instance"]) {
    step = "launching the app a second time";
    const mainPids = () => mainProcesses().map((seen) => seen.pid).join(",");
    const mains = mainPids();
    const again = await launchAgain([]);
    check("a second launch hands over to the first and exits", again.ended?.code === 0 && exited === null, again.ended === null ? "still running after 60 s" : `exit ${JSON.stringify(again.ended)}; first app ${exited === null ? "still running" : `exited ${JSON.stringify(exited)}`}`);
    check("… leaving one app with one window", mainPids() === mains && (await appPages()) === 1, `main process ${mains} -> ${mainPids()}, ${await appPages()} window(s)`);
  }
  if (values["deep-link"]) {
    step = "opening a link with a second launch";
    const mark = output.length;
    const again = await launchAgain(["openbots://settings"]);
    const landed = await until(async () => /\[desktop\] link: openbots:\/\/settings → \/settings\b/.test(output.slice(mark)) && (await pathOf()).path === "/settings", "waiting for the link to reach the open window").catch((error) => error.message);
    check("openbots://settings given to a second launch opens Settings in the first window", again.ended?.code === 0 && landed === true && (await appPages()) === 1, `second launch ${JSON.stringify(again.ended)}; ${landed === true ? `at ${JSON.stringify(await pathOf())}` : landed}`);
    if (process.platform === "linux") {
      // The desktop's own way in: xdg-open finds the scheme's handler in the app's desktop entry
      // (an AppImage's is the one it writes in the applications menu; a deb's is installed with it).
      step = "opening a link through xdg-open";
      const query = NodeChildProcess.spawnSync("xdg-mime", ["query", "default", "x-scheme-handler/openbots"], { env, encoding: "utf8" });
      const handler = `${query.stdout}${query.stderr}`.trim();
      say(`xdg-mime query default x-scheme-handler/openbots: ${handler || "(none)"}`);
      const before = output.length;
      // BROWSER=false: with no handler xdg-open would hand the link to a web browser instead.
      const opener = NodeChildProcess.spawn("xdg-open", ["openbots://settings/general"], { env: { ...env, BROWSER: "/bin/false" }, cwd: scratch, stdio: ["ignore", "pipe", "pipe"], detached: true });
      let said = "";
      for (const stream of [opener.stdout, opener.stderr]) stream.on("data", (chunk) => (said += chunk));
      const ended = await new Promise((resolve) => {
        const timer = setTimeout(() => resolve(null), 90_000);
        opener.once("exit", (code) => {
          clearTimeout(timer);
          resolve(code);
        });
      });
      if (ended === null) signalGroup(opener, "SIGKILL");
      const reached = await until(async () => output.slice(before).includes("[desktop] link: openbots://settings/general → /settings#general") && (await pathOf()).hash === "#general", "waiting for xdg-open's link to reach the open window").catch((error) => error.message);
      check("xdg-open openbots://settings/general reaches the open window (the scheme's handler is this app)", ended === 0 && reached === true && exited === null && (await appPages()) === 1, `handler ${handler || "none"}; xdg-open exit ${ended}${said.trim() ? ` (${said.trim().split("\n").at(-1).slice(0, 160)})` : ""}; ${reached === true ? `at ${JSON.stringify(await pathOf())}` : reached}`);
    }
  }
  // The tray, as a panel reads it: the registered item's properties and its menu (dbusmenu).
  let quitByTray = false;
  if (values.tray) {
    step = "reading the tray";
    const item = await until(() => trayItems()[0], "waiting for the tray icon to register with the StatusNotifier watcher").catch(() => null);
    check("the tray icon registers with a StatusNotifier host", item !== null, item ? `${item.bus}${item.path}` : `nothing registered; the watcher saw: ${watcherOutput.trim().split("\n").join(" ").slice(0, 400)}`);
    if (item) {
      const props = gdbus(["--dest", item.bus, "--object-path", item.path, "--method", "org.freedesktop.DBus.Properties.GetAll", "org.kde.StatusNotifierItem"]);
      const menuPath = /'Menu': <objectpath '([^']+)'>/.exec(props.stdout)?.[1] ?? null;
      say(`tray item: ${props.stdout.replace(/<\[\(\d+, \d+, \[byte [^\]]*\]\)\]>/g, "<pixmap>").trim().slice(0, 500) || props.stderr.trim()}`);
      const layout = menuPath ? gdbus(["--dest", item.bus, "--object-path", menuPath, "--method", "com.canonical.dbusmenu.GetLayout", "int32 0", "int32 -1", "@as []"]) : { stdout: "", stderr: "no Menu property" };
      const labels = [...layout.stdout.matchAll(/'label': <'([^']*)'>/g)].map((match) => match[1].replaceAll("_", ""));
      const want = ["Open OpenBots", "Quick Ask…", "Quit, Keep Bots Running", "Quit and Stop Bots"];
      check("its menu has the app's items", want.every((label) => labels.includes(label)), labels.join(" | ") || layout.stderr.trim().slice(0, 200));
      // Each item is "(id, {props…}, [children])": the id of the quit item, clicked as a panel does.
      const quitId = /\((\d+), \{[^}]*'label': <'Quit, Keep Bots Running'>/.exec(layout.stdout)?.[1] ?? null;
      if (quitId !== null) {
        const clicked = gdbus(["--dest", item.bus, "--object-path", menuPath, "--method", "com.canonical.dbusmenu.Event", `int32 ${quitId}`, "'clicked'", "<int32 0>", "uint32 0"]);
        quitByTray = clicked.status === 0;
        if (!quitByTray) say(`the tray's quit item didn't take the click: ${clicked.stderr.trim().slice(0, 200)}`);
      } else say("no id for the tray's quit item in its menu layout");
    }
  }

  // "Quit, Keep Bots Running": the app goes, the launcher stays up and still answers.
  step = "quitting the app";
  if (!quitByTray) quitApp();
  const quitBy = Date.now() + 30_000;
  while (exited === null && Date.now() < quitBy) {
    noteApp();
    await NodeTimers.setTimeout(250);
  }
  // Ended by its own exit, never by a crash (Chromium's fatal errors end in SIGTRAP or SIGABRT).
  const crashed = exited !== null && ["SIGTRAP", "SIGABRT", "SIGSEGV", "SIGBUS", "SIGILL"].includes(exited.signal);
  if (values.tray) check("the tray's Quit, Keep Bots Running quits the app", quitByTray && exited !== null, exited === null ? "still running after 30 s" : JSON.stringify(exited));
  check("the app quit by itself when asked, without crashing", exited !== null && !crashed && !/FATAL:/.test(output), exited === null ? "still running after 30 s" : `${JSON.stringify(exited)}${/FATAL:/.exec(output) ? `: ${/.*FATAL:.*/.exec(output)[0].slice(-120)}` : ""}`);
  endApp();
  const status = NodeChildProcess.spawnSync(NodePath.join(bin, "openbots"), ["status", "--json"], { env, encoding: "utf8", timeout: 60_000 });
  let running = null;
  try {
    running = JSON.parse(status.stdout).running;
  } catch {
    // not JSON: the check below says what it printed
  }
  check("OpenBots keeps running after the app quits, and its command answers", status.status === 0 && running === true, `${status.stdout}${status.stderr}`.trim().slice(0, 200));

  // The private door, by its real name in this install (door.mjs). In CI there must be a place for it.
  step = "looking at the launcher's private door";
  const door = NodePath.join(state, "control", `door-${controlPort}`);
  if (noDoor !== null && !process.env.CI) say(`no private door in this folder (${noDoor}): its checks are left out`);
  else {
    const socket = NodeFS.lstatSync(door, { throwIfNoEntry: false });
    check("the launcher opened its private door, this user's alone", socket?.isSocket() === true && (socket.mode & 0o777) === 0o600, noDoor ?? `${door}, ${socket ? `mode ${(socket.mode & 0o777).toString(8)}` : "not there"}`);
    if (socket?.isSocket()) {
      // Shorter than the door's own name: a Mac takes 103 bytes for a socket's path, and the door's may be all of them.
      const aside = NodePath.join(NodePath.dirname(door), "a");
      NodeFS.renameSync(door, aside);
      try {
        // Its link signs a browser in: never printed.
        const byPort = NodeChildProcess.spawnSync(NodePath.join(bin, "openbots"), ["pair", "--json"], { env, encoding: "utf8", timeout: 60_000 });
        check("with no door there, the command pairs over the port, once it knows who answers", byPort.status === 0 && /controlTicket=obt_/.test(byPort.stdout), byPort.status === 0 ? "" : byPort.stderr.trim().slice(0, 200));

        step = "opening the app as a new one, with a relay in the door's place";
        const asked = [];
        const relay = NodeNet.createServer((from) => {
          const to = NodeNet.connect(aside);
          from.on("data", (bytes) => asked.push(...(bytes.toString("latin1").match(/^(?:GET|POST) \/\S*/gm) ?? [])));
          for (const [one, other] of [[from, to], [to, from]]) one.on("error", () => other.destroy());
          from.pipe(to).pipe(from);
        });
        await new Promise((resolve, reject) => relay.once("error", reject).listen(door, resolve));
        NodeFS.chmodSync(door, 0o600);
        let again = null;
        let said = "";
        let ended = false;
        try {
          again = NodeChildProcess.spawn(executable, args, { env: { ...env, OPEN_BOTS_DESKTOP_USER_DATA: NodePath.join(scratch, "user-data-2") }, cwd: scratch, stdio: ["ignore", "pipe", "pipe"], detached: true });
          again.on("error", (error) => ((ended = true), (said += error.message)));
          again.on("exit", () => (ended = true));
          for (const stream of [again.stdout, again.stderr]) stream.on("data", (chunk) => (said += chunk));
          const ready = () => /\[desktop\] web app: ready\b/.test(said);
          for (const by = Date.now() + 120_000; Date.now() < by && !ended && !ready(); ) {
            noteApp(again);
            await NodeTimers.setTimeout(250);
          }
          const tickets = asked.filter((line) => line === "POST /v1/pairing/tickets").length;
          check("the app pairs through the door", ready() && tickets === 1, `${ready() ? "connected" : `not connected: ${said.trim().split("\n").at(-1)?.slice(0, 200)}`}; through the door: ${[...new Set(asked)].map((line) => line.split("?")[0]).join(", ") || "nothing"}`);
        } finally {
          if (again !== null && !ended) quitApp(again);
          for (const by = Date.now() + 30_000; Date.now() < by && again !== null && !ended; ) await NodeTimers.setTimeout(250);
          endApp();
          // Closing it takes its socket away: the launcher's own goes back after.
          await new Promise((resolve) => relay.close(resolve));
        }
      } finally {
        NodeFS.rmSync(door, { force: true });
        NodeFS.renameSync(aside, door);
      }
    }
  }

  // The first run decided nothing about always on for the person (setup --service-later): no "no"
  // kept, no service installed, so Settings reads Off with its switch and a later setup turns it on.
  let install = {};
  try {
    install = JSON.parse(NodeFS.readFileSync(NodePath.join(state, "config", "install.json"), "utf8"));
  } catch {
    // none: the check below says so
  }
  check("the app's first run kept no \"no\" to always on, and installed no service", Object.keys(install).length > 0 && !install.serviceOff && !install.service, `serviceOff ${JSON.stringify(install.serviceOff ?? null)}, service ${JSON.stringify(install.service ?? null)}`);
  // The switch runs in this supervisor (the one the app's setup started): the Node it would write
  // into a service is its OPEN_BOTS_NODE, the install's node shim, never the app's binary.
  const nodeShim = NodePath.join(state, "node", "bin", "node");
  if (process.platform === "linux") {
    let environ = "";
    try {
      const pid = NodeFS.readFileSync(NodePath.join(state, "run", "supervisor.pid"), "utf8").trim();
      environ = NodeFS.readFileSync(`/proc/${pid}/environ`, "utf8");
    } catch (error) {
      environ = `unreadable: ${error.message}`;
    }
    const given = environ.split("\0").find((pair) => pair.startsWith("OPEN_BOTS_NODE="))?.slice("OPEN_BOTS_NODE=".length) ?? null;
    check("the supervisor the app started hands services the install's node shim", given === nodeShim, `OPEN_BOTS_NODE=${given}`);
  }

  // The launcher's own start, again and again: a start that takes its new supervisor for gone
  // ("the server stopped while starting") fails here. Each restart is a stop and a start.
  if (starts > 0) {
    step = "restarting the launcher";
    let good = 0;
    let bad = "";
    for (let round = 0; round < starts; round += 1) {
      const again = NodeChildProcess.spawnSync(NodePath.join(bin, "openbots"), ["restart", "--quiet"], { env, encoding: "utf8", timeout: 300_000 });
      if (again.status === 0) good += 1;
      else bad ||= `round ${round + 1}: ${`${again.stdout}${again.stderr}`.trim().split("\n").at(-1)?.slice(0, 200)}`;
    }
    check(`the launcher starts again ${starts} times in a row`, good === starts, `${good} of ${starts}${bad ? `; ${bad}` : ""}`);
  }

  // The app's binary is the launcher's Node, so its SQLite is what copies the chats before an update
  // and puts them back (chatsCopy.mjs). An Electron without it would lose that without a word.
  {
    step = "copying the chats and putting them back";
    const trial = NodePath.join(import.meta.dirname, "..", "..", "..", "scripts", "lib", "chatsTrial.mjs");
    const tried = NodeChildProcess.spawnSync(nodeShim, [trial, "--launcher", NodePath.join(state, "app", "current"), "--database", NodePath.join(state, "t3", "userdata", "statev2.sqlite")], { env, encoding: "utf8", timeout: 120_000 });
    const said = `${tried.stdout}${tried.stderr}`.trim();
    check("the app's binary copies the chats' database before an update and puts it back", tried.status === 0 && /"ok":true,"runtime":"Electron /.test(tried.stdout), said.slice(-500));
  }

  // The browser a Bot's computer runs, fetched by the launcher this app installed: the pinned
  // archive for this system, its size and sha256 checked before it is unpacked. On Linux through
  // `openbots tools install` (what a person runs). A Mac has no Bot browser yet, so its command
  // fetches none: there the packaged installer is called directly, into a folder of this run's.
  if (values.browser) {
    step = "installing the Bots' browser";
    const kind = `${process.platform}-${process.arch}`;
    if (process.platform === "linux") {
      const tools = () => NodeChildProcess.spawnSync(NodePath.join(bin, "openbots"), ["tools", "install"], { env, encoding: "utf8", timeout: 900_000 });
      const lineOf = (run) => `${run.stdout}${run.stderr}`.split("\n").filter((line) => /browser for Bots/.test(line)).join(" | ").slice(0, 300);
      const first = tools();
      check(`openbots tools install fetched the pinned browser on ${kind}`, /browser for Bots: installed \S+ \(checked against its pinned size and sha256\)/.test(`${first.stdout}${first.stderr}`), lineOf(first) || `${first.stdout}${first.stderr}`.trim().split("\n").slice(-2).join(" | ").slice(0, 300));
      const second = tools();
      check("… and a second run says it is installed already", /browser for Bots: installed already/.test(`${second.stdout}${second.stderr}`), lineOf(second));
    } else {
      const moduleFile = installedDirs.map((dir) => NodePath.join(dir, "src", "computer", "browserInstall.mjs")).find((file) => NodeFS.existsSync(file));
      const script = `const m = await import(${JSON.stringify(NodeUrl.pathToFileURL(moduleFile ?? "/missing").href)}); const paths = { t3Home: ${JSON.stringify(NodePath.join(scratch, "browser-home"))} }; const release = m.browserRelease(); const a = await m.installBrowser({ paths, release }); const b = await m.installBrowser({ paths, release }); process.stdout.write(JSON.stringify({ platform: release.platform, version: release.version, bytes: release.bytes, path: a.path, firstAlready: a.already === true, secondAlready: b.already === true }));`;
      const direct = NodeChildProcess.spawnSync(process.execPath, ["--input-type=module", "-e", script], { env, encoding: "utf8", timeout: 900_000 });
      let got = null;
      try {
        got = JSON.parse(direct.stdout);
      } catch {
        // the check below prints what it said
      }
      const runs = got !== null && NodeFS.existsSync(got.path) && (NodeFS.statSync(got.path).mode & 0o111) !== 0;
      check(`the packaged browser installer fetched and unpacked the pinned archive on ${kind}`, direct.status === 0 && runs && got.firstAlready === false, got ? `${got.platform} ${got.version}, ${got.bytes} bytes (size and sha256 as pinned)` : `${direct.stdout}${direct.stderr}`.trim().split("\n").slice(-2).join(" | ").slice(0, 300));
      check("… and a second call finds it installed already", got?.secondAlready === true);
    }
  }

  // Always on, with the app closed: the service the switch writes for this install, started by a
  // service manager of this run's own (Linux) or by hand (macOS), in a throwaway HOME.
  step = "starting OpenBots as the always-on service would, with the app closed";
  NodeFS.mkdirSync(fakeBin, { recursive: true });
  const managerDir = NodePath.join(scratch, "manager");
  const standIn = (name, body) => NodeFS.writeFileSync(NodePath.join(fakeBin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  const fakeSystemctl = NodePath.join(import.meta.dirname, "..", "..", "..", "scripts", "qa", "fake-systemctl.mjs");
  standIn("systemctl", `FAKE_SYSTEMD_DIR=${JSON.stringify(managerDir)} exec ${JSON.stringify(process.execPath)} ${JSON.stringify(fakeSystemctl)} "$@"`);
  standIn("loginctl", ['case "$1" in', "  show-user) echo Linger=yes ;;", "  enable-linger) ;;", "  *) exit 1 ;;", "esac"].join("\n"));
  for (const name of ["launchctl", "crontab", "sudo"]) standIn(name, `echo "${name}: not part of this check" >&2\nexit 1`);
  serviceEnv = { ...env, PATH: `${fakeBin}${NodePath.delimiter}${process.env.PATH}` };
  const cli = (args, timeout = 180_000) => NodeChildProcess.spawnSync(NodePath.join(bin, "openbots"), args, { env: serviceEnv, encoding: "utf8", timeout });
  const said = (result) => `${result.stdout}${result.stderr}`.trim().split("\n").slice(-2).join(" | ").slice(0, 300);
  const isRunning = () => {
    try {
      return JSON.parse(cli(["status", "--json"], 60_000).stdout).running === true;
    } catch {
      return false;
    }
  };
  const shimTarget = NodeFS.existsSync(nodeShim) ? (/exec '([^']+)' "\$@"/.exec(NodeFS.readFileSync(nodeShim, "utf8"))?.[1] ?? null) : null;
  const staysPut =
    shimTarget !== null &&
    NodeFS.existsSync(shimTarget) &&
    !/\/\.mount_|appimage_extracted/.test(shimTarget) &&
    (executable.endsWith(".AppImage") ? shimTarget.startsWith(NodePath.join(env.XDG_DATA_HOME, "openbots", "runtime") + NodePath.sep) : realOrSelf(shimTarget) === realOrSelf(executable));
  check("the node shim runs the app's binary where it stays (an AppImage: its unpacked copy, never its mount)", staysPut, `${nodeShim} -> ${shimTarget}`);
  const launcherFile = NodePath.join(state, "app", "current", "bin", "openbots.mjs");
  if (process.platform === "linux") {
    // `openbots service install`, as a person types it: the running OpenBots hands over, the manager starts the unit.
    const installed = cli(["service", "install"]);
    check("openbots service install, with a service manager of this run's own", installed.status === 0, said(installed));
    const unitText = NodeFS.readFileSync(NodePath.join(serviceHome, ".config", "systemd", "user", "openbots.service"), "utf8");
    const program = serviceProgram(unitText);
    check("the unit runs the install's launcher on the node shim", JSON.stringify(program) === JSON.stringify([nodeShim, launcherFile, "run"]), `ExecStart ${JSON.stringify(program)}`);
    let unitPid = null;
    try {
      unitPid = Number(NodeFS.readFileSync(NodePath.join(managerDir, "pid-openbots.service"), "utf8").trim());
    } catch {
      // never started: the checks below say so
    }
    const unitExe = unitPid ? realOrSelf(`/proc/${unitPid}/exe`) : null;
    check("OpenBots runs from the unit, on the app's binary as Node, with the app closed", exited !== null && isRunning() && unitExe !== null && unitExe === realOrSelf(shimTarget ?? ""), `unit pid ${unitPid}, exe ${unitExe}`);
    // As systemd stops a unit: SIGTERM to its process, which stops the supervisor first.
    if (unitPid) {
      const unit = rememberedChild(NodePath.join(managerDir, "process-openbots.service"));
      if (unit !== null) signalEach([unit], "SIGTERM");
      const by = Date.now() + 40_000;
      while (Date.now() < by && NodeFS.existsSync(`/proc/${unitPid}`)) await NodeTimers.setTimeout(250);
    }
    check("… and a stop of the unit stops OpenBots", unitPid !== null && !NodeFS.existsSync(`/proc/${unitPid}`) && !isRunning());
    const removed = cli(["service", "uninstall"]);
    check("openbots service uninstall removes the unit", removed.status === 0 && !NodeFS.existsSync(NodePath.join(serviceHome, ".config", "systemd", "user", "openbots.service")), said(removed));
  } else {
    const shown = cli(["service", "show"], 60_000);
    const program = serviceProgram(shown.stdout);
    check("the login item runs the install's launcher on the node shim", shown.status === 0 && JSON.stringify(program) === JSON.stringify(["/usr/bin/caffeinate", "-i", "-s", "--", nodeShim, launcherFile, "run"]), `ProgramArguments ${JSON.stringify(program)} ${shown.status === 0 ? "" : said(shown)}`);
    // By hand, as launchd would start it: its PATH, OPEN_BOTS_HOME and the home folder, nothing of this shell.
    const stopped = cli(["stop"]);
    check("OpenBots stopped before the login item's command runs", stopped.status === 0 && !isRunning(), said(stopped));
    const logFile = NodeFS.openSync(NodePath.join(scratch, "service-by-hand.log"), "a");
    const user = NodeOS.userInfo().username;
    byHand = NodeChildProcess.spawn(program[0], program.slice(1), {
      cwd: serviceHome,
      detached: true,
      stdio: ["ignore", logFile, logFile],
      env: { HOME: serviceHome, USER: user, LOGNAME: user, PATH: plistPath(shown.stdout) ?? "/usr/bin:/bin", OPEN_BOTS_HOME: state },
    });
    let up = false;
    for (const by = Date.now() + 150_000; Date.now() < by && !up; ) {
      await NodeTimers.setTimeout(2_000);
      up = isRunning();
    }
    check("OpenBots runs from the login item's command, with the app closed", exited !== null && up && byHand.exitCode === null, `pid ${byHand.pid}`);
    const stoppedAgain = cli(["stop"]);
    const by = Date.now() + 40_000;
    while (Date.now() < by && byHand.exitCode === null && byHand.signalCode === null) await NodeTimers.setTimeout(250);
    check("… and openbots stop stops it", stoppedAgain.status === 0 && !isRunning() && (byHand.exitCode !== null || byHand.signalCode !== null), said(stoppedAgain));
  }
} catch (error) {
  failure = `${error.message} (while ${step})`;
  check("the app opened and connected", false, failure);
} finally {
  endApp();
  if (watcher !== null && watcher.exitCode === null) watcher.kill("SIGTERM");
  if (busMonitor !== null && busMonitor.exitCode === null) busMonitor.kill("SIGTERM");
  if (values.tray) NodeFS.writeFileSync(NodePath.join(artifacts, "sni-watcher.log"), watcherOutput);
  // The by-hand login item's command, if it is still up: only the process this script started.
  if (byHand !== null && byHand.exitCode === null && byHand.signalCode === null) byHand.kill("SIGTERM");
  if (NodeFS.existsSync(NodePath.join(bin, "openbots"))) {
    // With the service's stand-ins once they are in play: never the runner's own service manager.
    const stopped = NodeChildProcess.spawnSync(NodePath.join(bin, "openbots"), ["stop"], { env: serviceEnv ?? env, encoding: "utf8", timeout: 120_000 });
    say(`stop: ${`${stopped.stdout}${stopped.stderr}`.trim().split("\n").at(-1) ?? ""}`);
  }
  if (process.platform === "darwin") {
    if (!prefsBefore && NodeFS.existsSync(accountPrefs)) {
      // Through the preferences daemon, which would write its cached copy back over a plain unlink.
      const removed = NodeChildProcess.spawnSync("/usr/bin/defaults", ["delete", MAC_DEFAULTS_DOMAIN], { encoding: "utf8" });
      say(`macOS wrote the app's defaults in the account's home (it ignores HOME): defaults delete ${MAC_DEFAULTS_DOMAIN} exit ${removed.status}`);
      if (NodeFS.existsSync(accountPrefs)) NodeFS.rmSync(accountPrefs, { force: true });
    } else if (prefsBefore) say(`the account already had ${accountPrefs}: left as it was (macOS may have added to it)`);
    check("no OpenBots item was added to the keychain of whoever runs the check", keychainBefore || !keychainHas());
  }
  const written = homeChanges(homesBefore, snapshotHomes(homesWatched, process.platform)).filter((file) => !(prefsBefore && file === accountPrefs));
  check("nothing was written in the home of whoever runs the check", written.length === 0, written.join(", "));
  NodeFS.mkdirSync(artifacts, { recursive: true });
  NodeFS.writeFileSync(NodePath.join(artifacts, "app-output.log"), output);
  const logs = NodePath.join(state, "logs");
  if (NodeFS.existsSync(logs)) NodeFS.cpSync(logs, NodePath.join(artifacts, "logs"), { recursive: true });
}

const failed = results.some((ok) => !ok);
if (failed) {
  say("the app's last output:");
  console.log(output.trim().split("\n").slice(-60).join("\n"));
  for (const name of ["supervisor.log", "server.log"]) {
    const file = NodePath.join(artifacts, "logs", name);
    if (!NodeFS.existsSync(file)) continue;
    say(`${name}, its last lines:`);
    console.log(NodeFS.readFileSync(file, "utf8").split("\n").filter((line) => /^\[|^===|Listening/.test(line)).slice(-12).join("\n"));
  }
  if (process.platform === "darwin") {
    // What the launcher's own check of the server's port reads on macOS (listener.mjs macSockets).
    const table = NodeChildProcess.spawnSync("/usr/sbin/netstat", ["-anv", "-p", "tcp"], { encoding: "utf8" });
    say(`netstat -anv -p tcp (exit ${table.status}), its header and LISTEN rows:`);
    console.log(String(table.stdout ?? "").split("\n").filter((line) => /^Proto|LISTEN/.test(line)).slice(0, 12).join("\n"));
    say(`sw_vers: ${NodeChildProcess.spawnSync("/usr/bin/sw_vers", ["-productVersion"], { encoding: "utf8" }).stdout?.trim()}`);
  }
}
say(`${results.filter(Boolean).length}/${results.length} checks passed; output in ${artifacts}`);
if (failed || values.keep) say(`scratch kept: ${scratch}`);
else {
  // A Mac's Bots have their temp folder outside a state folder with a long path (paths.mjs botTmpRoot): this install's own only.
  const botTmp = ownShortBotTmp(resolveLayout({ dev: false, env, home: env.HOME }));
  if (botTmp !== null) NodeFS.rmSync(botTmp, { recursive: true, force: true });
  NodeChildProcess.spawnSync("chmod", ["-R", "u+w", scratch]);
  NodeFS.rmSync(scratch, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);

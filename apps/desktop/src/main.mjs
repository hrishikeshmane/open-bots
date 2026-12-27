/**
 * OpenBots for the desktop: one window on the web app, signed in on open. It asks the launcher for
 * a pairing link (./launcher.mjs) and opens it, so there is no link, code or port to handle; then
 * it adds what a browser tab can't: a menu bar item with every Bot, native notifications, a quick
 * ask from anywhere, `openbots://` links, popped-out chats and the window where you left it.
 *
 * A packaged app works out of the box: it reads the login shell's environment (./shellEnv.mjs, so
 * Claude Code is found as in a Terminal), sets OpenBots up itself on first open and when it carries
 * a newer one (./firstRun.mjs, the launcher's `setup`), opens Terminal for "Sign in to Claude"
 * (./signIn.mjs), and stays in the menu bar with Start at Login and Quit and Stop Bots.
 *
 * Patterns from T3 Code's desktop shell (vendor/t3code/apps/desktop, see ../SYNC.md): the hidden
 * inset title bar, sandboxed windows behind a preload bridge, same-origin navigation only, the
 * single-instance lock, the login-shell environment and the dev .app bundle that gives macOS a
 * name, an icon and a URL scheme.
 */
import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeImage, nativeTheme, Notification, screen, shell, Tray } from "electron";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { appImageFile, ensureRuntime, pruneRuntimes, runtimePaths, runtimeReady, writeMenuEntry } from "./appImage.mjs";
import { botPath } from "./botPath.mjs";
import { deepLinkInArgv, deepLinkPath, registersUrlScheme } from "./deepLink.mjs";
import { REPAIR_WORDS, bundledServerArchive, failureCommand, failureDetail, setupArgs, setupPlan, setupProgress } from "./firstRun.mjs";
import { launcherCommand, launcherModule, pairWindow, runSetup, stopBots } from "./launcher.mjs";
import { AT_LOGIN_FLAG, createLoginItem } from "./loginItem.mjs";
import { menuTemplate } from "./menu.mjs";
import { createNotices, parseNotice } from "./notices.mjs";
import { progressPage, statusPage as renderStatusPage } from "./pages.mjs";
import { parseReport, quickAskTarget } from "./report.mjs";
import { createDesktopStore, createQuickAskShortcut, createSettingsHandlers, senderWindow } from "./settings.mjs";
import { captureShellEnvironment, environmentPatch, readShellCache, shellCacheKey, writeShellCache } from "./shellEnv.mjs";
import { signInCommand } from "./signIn.mjs";
import { needsYouCount, trayTemplate } from "./tray.mjs";
import { initialBounds, MIN_SIZE, readWindowState, trackWindowState } from "./windowState.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, "..");
const DEV = !app.isPackaged;
const IS_MAC = process.platform === "darwin";
const APP_NAME = DEV ? "OpenBots (Dev)" : "OpenBots";
const SCHEME = DEV ? "openbots-dev" : "openbots";
const PARTITION = "persist:openbots";
// The traffic lights sit in the web app's 52px top bar (bot-ui windowControlsOverlay MACOS_TITLEBAR_HEIGHT).
const TRAFFIC_LIGHTS = { x: 18, y: 19 };

const log = (...parts) => console.log("[desktop]", ...parts);

app.setName(APP_NAME);
app.setPath("userData", process.env.OPEN_BOTS_DESKTOP_USER_DATA ?? path.join(app.getPath("appData"), DEV ? "OpenBots Dev" : "OpenBots"));

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

const files = {
  desktop: path.join(app.getPath("userData"), "desktop.json"),
  window: path.join(app.getPath("userData"), "window-state.json"),
};

/** What the app remembers (desktop.json, settings.mjs): the web app's address, the last Bot, the Quick ask keys and the window background. */
const desktopStore = createDesktopStore({ file: files.desktop });
const readDesktop = desktopStore.read;
const saveDesktop = desktopStore.save;

/**
 * The app's one state. `phase`: connecting (asking the launcher), setting-up (the launcher's setup
 * runs, its progress on screen), open (the web app is loaded), failed (the status page says the
 * launcher's words). `report` is the web app's latest word on its Bots.
 */
const state = {
  phase: "connecting",
  webUrl: readDesktop().webUrl,
  report: null,
  lastSlug: readDesktop().lastSlug,
  pendingPath: null,
  // One automatic re-pair per launch: a page that still has no server after it gets a link shows its own notice.
  repaired: false,
  // Setup runs at most once per launch by itself (a first open, an upgrade, or a repair).
  setUp: false,
  quitting: false,
};

// An AppImage runs from a mount that goes when the app does, and the launcher outlives the app: it
// runs from this version's unpacked copy instead (appImage.mjs; `prepareRuntime` unpacks it once).
const APP_IMAGE = app.isPackaged ? appImageFile() : null;
/** The launcher package this build carries: its version names the unpacked copy (a build to try has its own, buildVersion.mjs). */
const carriedVersion = () => {
  try {
    return JSON.parse(fs.readFileSync(path.join(process.resourcesPath, "openbots", "package.json"), "utf8")).version;
  } catch {
    return app.getVersion();
  }
};
const stableRuntime = APP_IMAGE === null ? null : runtimePaths({ env: process.env, home: app.getPath("home"), version: carriedVersion(), execPath: process.execPath, resourcesPath: process.resourcesPath });
const launcher = launcherCommand({
  packaged: app.isPackaged,
  resourcesPath: stableRuntime?.resourcesPath ?? process.resourcesPath,
  appRoot,
  env: process.env,
  execPath: stableRuntime?.execPath ?? process.execPath,
});

let mainWindow = null;
let quickWindow = null;
let tray = null;
let trayKey = "";
let trayItems = [];
const popOuts = new Set();
const pendingSends = new Map();

// The page's palette as it last said (setWindowBackground), so a new window doesn't flash; the system's light or dark before it has.
const background = () => readDesktop().background ?? (nativeTheme.shouldUseDarkColors ? "#000000" : "#fcfcfc");
const originOf = (url) => {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
};
const isAppUrl = (url) => state.webUrl !== null && originOf(url) === originOf(state.webUrl);

const statusPage = (title, detail, { retry = false, command = null } = {}) => renderStatusPage({ appName: APP_NAME, dark: nativeTheme.shouldUseDarkColors, title, detail, command, retry, reduced: readDesktop().reducedMotion });
const showPage = (url) => {
  if (mainWindow !== null && !mainWindow.isDestroyed()) void mainWindow.loadURL(url);
};

/**
 * The login shell's environment (shellEnv.mjs): PATH and the provider variables a profile exports go
 * into this process's environment, which every launcher command inherits. As T3's desktop: the last
 * capture (userData/shell-environment.json) is applied at once and a fresh one runs in the
 * background; `wait` (before setup, a start or a sign-in) waits for the fresh one. Pairing with a
 * running install never waits. The owner's Claude Code settings need nothing from here: the
 * launcher reads them itself.
 */
let shellCapture = null;
let shellCached = false;
function shellEnvironment({ wait = false } = {}) {
  if (shellCapture === null) {
    const file = path.join(app.getPath("userData"), "shell-environment.json");
    const key = shellCacheKey();
    const inherited = { ...process.env };
    const cached = readShellCache(file, key);
    if (cached !== null) {
      Object.assign(process.env, environmentPatch(cached, inherited));
      shellCached = true;
      log("shell environment from the last capture; refreshing it");
    }
    shellCapture = captureShellEnvironment({ env: inherited }).then(
      ({ patch, from }) => {
        Object.assign(process.env, patch);
        log(`shell environment from ${from ?? "nowhere"}: ${Object.keys(patch).join(", ") || "nothing new"}`);
        if (from !== null) {
          try {
            fs.mkdirSync(path.dirname(file), { recursive: true });
            writeShellCache(file, key, patch);
          } catch (error) {
            log("shell environment cache:", error?.message ?? error);
          }
        }
      },
      (error) => log("shell environment:", error?.message ?? error),
    );
  }
  return wait || !shellCached ? shellCapture : Promise.resolve();
}

/**
 * An AppImage's launcher runtime (appImage.mjs): unpacked once per version, before anything runs
 * the launcher. `{ ok, message }`; every other build is ready as it is.
 */
async function prepareRuntime() {
  if (APP_IMAGE === null || stableRuntime === null) return { ok: true };
  let result = { ok: true };
  if (!runtimeReady(stableRuntime)) {
    showPage(statusPage("Getting OpenBots ready…", null));
    result = await ensureRuntime({ appImage: APP_IMAGE, paths: stableRuntime });
    log(result.ok ? `unpacked the launcher's runtime into ${stableRuntime.dir}` : `runtime: ${result.message}`);
  }
  try {
    const removed = pruneRuntimes(stableRuntime);
    if (removed.length > 0) log("removed older runtime copies:", removed.join(", "));
  } catch (error) {
    log("runtime copies:", error?.message ?? error);
  }
  return result;
}

/** The chat server archive this app carries for this computer (firstRun.mjs bundledServerArchive), or null. */
async function carriedServerArchive() {
  try {
    const { archiveName, platformKey, readPin } = await launcherModule(launcher, "serverFetch.mjs");
    const pin = readPin(path.join(launcher.root, "t3-pin.json"));
    return bundledServerArchive({ resourcesPath: process.resourcesPath, name: archiveName(pin.tag, platformKey()), exists: fs.existsSync });
  } catch (error) {
    log("bundled chat server:", error?.message ?? error);
    return null;
  }
}

/** Runs the launcher's setup with its progress on screen (firstRun.mjs). `plan`: install, upgrade or repair. `{ ok, message }`. */
async function runSetupScreen(plan) {
  state.phase = "setting-up";
  const serverArchive = await carriedServerArchive();
  const serverBundled = serverArchive !== null;
  const args = setupArgs({ serverArchive });
  const title = plan === "upgrade" ? "Updating OpenBots" : plan === "repair" ? "Repairing OpenBots" : "Setting up OpenBots";
  const line = plan === "install" ? (serverBundled ? "The first time takes about a minute." : "The first time takes a minute or two: it downloads the server once.") : "This takes a moment.";
  let shown = "";
  const render = (lines, finished = false) => {
    const steps = setupProgress(lines, { finished, serverBundled });
    const key = JSON.stringify(steps);
    if (key === shown) return;
    shown = key;
    showPage(progressPage({ appName: APP_NAME, dark: nativeTheme.shouldUseDarkColors, title, line, steps, reduced: readDesktop().reducedMotion }));
  };
  render([]);
  log(`setup (${plan}):`, args.join(" "));
  const result = await runSetup(launcher, args, {
    onLine: (text, lines) => {
      if (text.trim() !== "") log("setup:", text);
      render(lines);
    },
  });
  if (result.ok) render(result.lines, true);
  return result;
}

/**
 * A packaged app sets OpenBots up itself before it pairs (firstRun.mjs setupPlan): on a first open,
 * when it carries a newer OpenBots than the installed one, or (`repair`) after a pairing said the
 * server or the web app is missing. No question on the way, as in T3 Code's desktop app: the app
 * works from wherever it is, and each open points the install's command at it again (the app may
 * have moved). `{ ok, message, ran }`.
 */
async function setUpIfNeeded(repair = false) {
  if (!app.isPackaged || state.setUp) return { ok: true, ran: false };
  let plan;
  try {
    const [{ resolveLayout }, install] = await Promise.all(["paths.mjs", "install.mjs"].map((file) => launcherModule(launcher, file)));
    const layout = resolveLayout({ dev: false });
    const bundled = JSON.parse(fs.readFileSync(path.join(launcher.root, "package.json"), "utf8")).version;
    const installed = install.currentVersion(layout);
    if (installed !== null && install.linkRuntime(layout, launcher.command)) log("the openbots command now runs", launcher.command);
    plan = repair ? "repair" : setupPlan({ packaged: true, installed, bundled, newer: install.newerVersion });
  } catch (error) {
    return { ok: false, message: error?.message ?? String(error), ran: false };
  }
  if (plan === null) return { ok: true, ran: false };
  state.setUp = true;
  await shellEnvironment({ wait: true });
  const result = await runSetupScreen(plan);
  return { ok: result.ok, message: result.message, word: result.word ?? null, ran: true };
}

/** Asks the launcher for a link and opens it; the web app's `/pair` signs this window in. */
async function pairAndOpen() {
  state.phase = "connecting";
  if (state.report === null) showPage(statusPage("Starting OpenBots…", null));
  await shellEnvironment();
  const beforeStart = () => shellEnvironment({ wait: true });
  let result = await pairWindow(launcher, { log, beforeStart });
  if (!result.ok && REPAIR_WORDS.has(result.word) && !state.setUp) {
    log(`pairing said ${result.word}; running setup again`);
    const setup = await setUpIfNeeded(true);
    if (!setup.ok) return void failed(setup.message, setup.word);
    result = await pairWindow(launcher, { log, beforeStart });
  }
  if (!result.ok) return void failed(result.message, result.word);
  state.webUrl = result.pairing.webUrl;
  state.phase = "open";
  saveDesktop({ webUrl: state.webUrl });
  log("paired with", state.webUrl);
  showPage(result.pairing.link);
}

function failed(message, word = null) {
  state.phase = "failed";
  log("could not connect:", message);
  showPage(statusPage("OpenBots couldn't start", failureDetail(message, word), { retry: true, command: failureCommand(word) }));
}

/**
 * Opens the web app: set up first when this app has to (a packaged app's first open, an upgrade),
 * then straight into the last Bot's chat when this app was signed in before (a link's page instead,
 * when a link opened the app), through a fresh pairing link otherwise.
 */
async function openApp() {
  if (app.isPackaged && !state.setUp) {
    showPage(statusPage("Starting OpenBots…", null));
    const runtime = await prepareRuntime();
    if (!runtime.ok) return void failed(runtime.message);
    const setup = await setUpIfNeeded();
    if (!setup.ok) return void failed(setup.message, setup.word);
    if (setup.ran) state.webUrl = null;
  }
  if (state.webUrl === null) return void pairAndOpen();
  state.phase = "open";
  const start = state.pendingPath ?? (state.lastSlug ? botPath(state.lastSlug) : "/");
  showPage(new URL(start, state.webUrl).href);
  state.pendingPath = null;
}

function guardNavigation(window) {
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isAppUrl(url)) popOut(new URL(url).pathname + new URL(url).hash);
    else if (/^https?:/i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    if (isAppUrl(url)) return;
    event.preventDefault();
    if (/^https?:/i.test(url)) void shell.openExternal(url);
  });
}

const webPreferences = (role) => ({
  preload: path.join(here, "preload.cjs"),
  partition: PARTITION,
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
  // Hidden to the tray, the page still hears its Bots finish and keeps notifications coming.
  backgroundThrottling: false,
  additionalArguments: [`--openbots-window=${role}`],
});

const titleBar = () => (IS_MAC ? { titleBarStyle: "hiddenInset", trafficLightPosition: TRAFFIC_LIGHTS } : {});

/** `hidden`: opened at login, the window waits in the menu bar until asked for. */
function createMainWindow({ hidden = false } = {}) {
  const saved = readWindowState(files.window);
  const window = new BrowserWindow({
    ...initialBounds(saved, screen.getAllDisplays().map((display) => display.workArea)),
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    show: false,
    title: APP_NAME,
    backgroundColor: background(),
    ...titleBar(),
    webPreferences: webPreferences("main"),
  });
  if (saved?.maximized) window.maximize();
  trackWindowState(window, files.window);
  guardNavigation(window);
  if (!hidden) window.once("ready-to-show", () => window.show());
  window.webContents.on("did-fail-load", (_event, code, description, url, isMainFrame) => {
    // -3: a navigation replaced this one. A saved address that no longer answers gets a fresh link.
    if (!isMainFrame || code === -3 || !isAppUrl(url)) return;
    log("load failed:", description, url);
    if (!state.repaired) {
      state.repaired = true;
      void pairAndOpen();
    } else {
      void window.loadURL(statusPage("OpenBots isn't answering", description, { retry: true }));
    }
  });
  window.on("close", (event) => {
    // macOS: closing hides it; ⌘Q quits. The page keeps running for notifications and the menu bar.
    if (IS_MAC && !state.quitting) {
      event.preventDefault();
      window.hide();
    }
  });
  window.on("closed", () => {
    mainWindow = null;
  });
  return window;
}

function showMain() {
  if (mainWindow === null || mainWindow.isDestroyed()) {
    mainWindow = createMainWindow();
    void openApp();
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  // A tray item or the quick ask doesn't make the app active by itself on macOS.
  if (IS_MAC) app.focus({ steal: true });
  mainWindow.focus();
}

/** Opens a path in the main window: in place once the web app listens, else when it loads. */
function openPath(target) {
  showMain();
  if (target === null) return;
  if (state.report !== null && state.report.connection === "ready") mainWindow.webContents.send("openbots:navigate", target);
  else state.pendingPath = target;
}

function popOut(target) {
  const pathname = target ?? (state.report?.openSlug ? botPath(state.report.openSlug) : null);
  if (pathname === null || state.webUrl === null) return;
  const parent = mainWindow?.getBounds();
  const window = new BrowserWindow({
    width: 520,
    height: 760,
    ...(parent ? { x: parent.x + parent.width - 540, y: parent.y + 40 } : {}),
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    show: false,
    title: APP_NAME,
    backgroundColor: background(),
    ...titleBar(),
    webPreferences: webPreferences("popout"),
  });
  popOuts.add(window);
  guardNavigation(window);
  window.once("ready-to-show", () => window.show());
  window.on("closed", () => popOuts.delete(window));
  void window.loadURL(new URL(pathname, state.webUrl).href);
  return window;
}

/** Sends `text` to a Bot's chat through the main window's web app (it holds the session). */
function sendToBot(slug, text) {
  if (mainWindow === null || state.report?.connection !== "ready") return Promise.resolve({ ok: false, error: "OpenBots is still opening. Try again in a moment." });
  const id = randomUUID();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingSends.delete(id);
      resolve({ ok: false, error: "The message didn't go out. Try again." });
    }, 15_000);
    pendingSends.set(id, (result) => {
      clearTimeout(timer);
      resolve(result);
    });
    mainWindow.webContents.send("openbots:send", { id, slug, text });
  });
}

const notices = createNotices(
  { Notification, app },
  {
    onClick: (slug) => openPath(botPath(slug)),
    onReply: (slug, text) => void sendToBot(slug, text),
    log,
  },
);

function quickAskBounds() {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const width = 640;
  const height = quickWindow?.getBounds().height ?? 104;
  return { width, height, x: Math.round(display.x + (display.width - width) / 2), y: Math.round(display.y + display.height * 0.22) };
}

/** The global quick ask: a small composer that sends to the last Bot you chatted with. */
function toggleQuickAsk() {
  if (quickWindow !== null && !quickWindow.isDestroyed() && quickWindow.isVisible()) return closeQuickAsk();
  if (quickWindow === null || quickWindow.isDestroyed()) {
    quickWindow = new BrowserWindow({
      ...quickAskBounds(),
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: false,
      title: "Quick Ask",
      webPreferences: { preload: path.join(here, "quickAsk", "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    quickWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    quickWindow.on("blur", () => closeQuickAsk());
    quickWindow.webContents.on("will-navigate", (event) => event.preventDefault());
    quickWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    void quickWindow.loadFile(path.join(here, "quickAsk", "index.html"), readDesktop().reducedMotion ? { query: { motion: "reduced" } } : {});
    quickWindow.once("ready-to-show", () => {
      quickWindow.show();
      quickWindow.focus();
    });
    return;
  }
  quickWindow.setBounds(quickAskBounds());
  quickWindow.show();
  quickWindow.focus();
  quickWindow.webContents.send("quick-ask:shown");
}

function closeQuickAsk() {
  if (quickWindow === null || quickWindow.isDestroyed() || !quickWindow.isVisible()) return;
  quickWindow.hide();
  // Back to the app you were in, unless OpenBots itself was in front.
  if (IS_MAC && !(mainWindow?.isVisible() && mainWindow.isFocused()) && BrowserWindow.getFocusedWindow() === null) app.hide();
}

/**
 * Open at login (loginItem.mjs): a packaged Mac app's login item, or a Linux autostart entry (a dev
 * build's too). `startsAtLogin()` is null where it isn't offered (a Mac dev build would register
 * Electron itself).
 */
const loginItem = createLoginItem({ app, platform: process.platform, dev: DEV, env: process.env, home: app.getPath("home"), execPath: process.execPath, appImage: APP_IMAGE, mainScript: path.join(here, "main.mjs"), name: APP_NAME });
const startsAtLogin = () => (loginItem.supported ? loginItem.isOn() : null);

function toggleStartAtLogin() {
  const on = startsAtLogin();
  if (on === null) return;
  const result = loginItem.set(!on);
  log(`start at login: ${result.ok ? (result.on ? "on" : "off") : result.error}`);
  updateTray();
}

/** The global Quick ask keys (settings.mjs): the saved ones, a change from Settings, shown in the menu and the tray. */
const quickAsk = createQuickAskShortcut({
  globalShortcut,
  store: desktopStore,
  env: process.env,
  onPress: () => toggleQuickAsk(),
  onChange: () => {
    installMenu();
    updateTray();
  },
  log,
});

/**
 * Quit and Stop Bots: the launcher's `stop` (server, web app, launcher API, Executor), then quit.
 * A dev build has none: its launcher is the shared dev stack.
 */
async function quitAndStopBots() {
  if (DEV) return;
  log("stopping the Bots, then quitting");
  if (tray !== null) tray.setToolTip(`${APP_NAME}: stopping your Bots…`);
  const result = await stopBots(launcher);
  if (!result.ok) dialog.showErrorBox("OpenBots couldn't stop your Bots", `${result.message}\n\n${result.next}`);
  app.quit();
}

function updateTray() {
  const bots = state.report?.bots ?? [];
  const count = needsYouCount(bots);
  const actions = { open: openPath, quickAsk: toggleQuickAsk, quit: () => app.quit(), quitAndStop: DEV ? null : () => void quitAndStopBots(), toggleStartAtLogin };
  const template = trayTemplate(bots, actions, { quickAskAccelerator: quickAsk.current().accelerator, startAtLogin: startsAtLogin() });
  const key = JSON.stringify([count, template.map((item) => [item.label ?? item.type, item.checked ?? null, item.accelerator ?? null])]);
  if (tray === null || key === trayKey) return;
  trayKey = key;
  trayItems = template;
  tray.setContextMenu(Menu.buildFromTemplate(template));
  if (IS_MAC) tray.setTitle(count > 0 ? String(count) : "");
  tray.setToolTip(count > 0 ? `${APP_NAME}: ${count} need${count === 1 ? "s" : ""} you` : APP_NAME);
  app.setBadgeCount(count);
}

function createTray() {
  // macOS tints a template image for the menu bar; a Linux panel shows the file as it is, so it gets the app's own icon.
  const icon = IS_MAC ? nativeImage.createFromPath(path.join(appRoot, "resources", "trayTemplate.png")) : nativeImage.createFromPath(path.join(appRoot, "resources", "icon.png")).resize({ width: 22, height: 22 });
  if (IS_MAC) icon.setTemplateImage(true);
  try {
    tray = new Tray(icon);
  } catch (error) {
    // A desktop without a tray: the window and the menu still do everything.
    log("no tray:", error?.message ?? error);
    return;
  }
  updateTray();
}

/** An AppImage has no installer: the app puts itself in the applications menu (appImage.mjs). */
function registerAppImage() {
  if (APP_IMAGE === null) return;
  try {
    const entry = writeMenuEntry({ appImage: APP_IMAGE, iconSource: path.join(appRoot, "resources", "icon.png"), env: process.env, home: app.getPath("home") });
    if (entry.changed) log("menu entry:", entry.file);
    else if (entry.reason) log(`menu entry: ${entry.reason}; left as it is`);
  } catch (error) {
    log("menu entry:", error?.message ?? error);
  }
}

/** Presses an accelerator ("CmdOrCtrl+K") in the main window's page, as the keyboard would. */
function pressInPage(accelerator) {
  if (mainWindow === null) return;
  showMain();
  const parts = accelerator.split("+");
  const keyCode = parts.pop();
  const modifiers = parts.map((part) => (part === "CmdOrCtrl" ? (IS_MAC ? "meta" : "control") : part.toLowerCase()));
  for (const type of ["keyDown", "keyUp"]) mainWindow.webContents.sendInputEvent({ type, keyCode, modifiers });
}

function installMenu() {
  const focusedContents = () => (BrowserWindow.getFocusedWindow() ?? mainWindow)?.webContents ?? null;
  const actions = {
    open: openPath,
    press: pressInPage,
    quickAsk: toggleQuickAsk,
    popOut: () => popOut(null),
    back: () => focusedContents()?.navigationHistory.goBack(),
    forward: () => focusedContents()?.navigationHistory.goForward(),
    external: (url) => void shell.openExternal(url),
    quitAndStop: DEV ? null : () => void quitAndStopBots(),
  };
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate(actions, { appName: APP_NAME, isMac: IS_MAC, quickAskAccelerator: quickAsk.current().accelerator })));
}

/** Only the web app's own pages (the main window and popped-out chats, their top frame) talk to the app (settings.mjs senderWindow). */
const trustedWindow = (event) => senderWindow(event, { isAppUrl, windowOf: (contents) => BrowserWindow.fromWebContents(contents), windows: () => [mainWindow, ...popOuts] });
const trustedSender = (event) => trustedWindow(event) !== null;

function handleReport(value) {
  const report = parseReport(value);
  if (report === null) return;
  const before = state.report;
  state.report = report;
  if ((report.connection === "no-server" || report.connection === "no-control") && !state.repaired) {
    state.repaired = true;
    log(`the web app has no ${report.connection === "no-server" ? "server" : "launcher"}; pairing`);
    void pairAndOpen();
    return;
  }
  if (report.connection === "ready" && state.pendingPath !== null) {
    mainWindow?.webContents.send("openbots:navigate", state.pendingPath);
    state.pendingPath = null;
  }
  if (report.openSlug !== null && report.openSlug !== state.lastSlug) {
    state.lastSlug = report.openSlug;
    saveDesktop({ lastSlug: report.openSlug });
  }
  if (before?.connection !== report.connection) log("web app:", report.connection, `${report.bots.length} Bots`);
  notices.sync(report.bots, report.watching ? report.openSlug : null);
  updateTray();
}

function installIpc() {
  ipcMain.on("openbots:report", (event, value) => {
    if (trustedSender(event) && BrowserWindow.fromWebContents(event.sender) === mainWindow) handleReport(value);
  });
  ipcMain.on("openbots:notify", (event, value) => {
    const notice = parseNotice(value);
    if (notice === null || !trustedSender(event) || BrowserWindow.fromWebContents(event.sender) !== mainWindow) return;
    log(`notice: ${notice.kind} "${notice.title}"`);
    notices.show(notice);
  });
  ipcMain.on("openbots:pop-out", (event, value) => {
    if (trustedSender(event) && typeof value === "string" && value.startsWith("/")) popOut(value);
  });
  ipcMain.on("openbots:send-result", (event, value) => {
    if (!trustedSender(event) || typeof value?.id !== "string") return;
    pendingSends.get(value.id)?.({ ok: value.ok === true, error: typeof value.error === "string" ? value.error : null });
    pendingSends.delete(value.id);
  });
  ipcMain.on("openbots:retry", (event) => {
    if (BrowserWindow.fromWebContents(event.sender) !== mainWindow) return;
    state.repaired = false;
    state.setUp = false;
    void openApp();
  });
  ipcMain.on("openbots:sign-in-claude", (event) => {
    if (trustedSender(event)) void signIn("claude");
  });
  ipcMain.on("openbots:sign-in-codex", (event) => {
    if (trustedSender(event)) void signIn("codex");
  });
  const fromQuickAsk = (event) => quickWindow !== null && event.sender === quickWindow.webContents;
  ipcMain.handle("quick-ask:target", (event) => (fromQuickAsk(event) ? quickAskTarget(state.report?.bots ?? [], state.lastSlug) : null));
  ipcMain.handle("quick-ask:send", async (event, text) => {
    if (!fromQuickAsk(event) || typeof text !== "string" || text.trim() === "") return { ok: false, error: "Type a message first." };
    const target = quickAskTarget(state.report?.bots ?? [], state.lastSlug);
    if (target === null) return { ok: false, error: "Make a Bot first." };
    const result = await sendToBot(target.slug, text.trim());
    return result.ok ? { ok: true, name: target.name } : { ok: false, error: result.error ?? "The message didn't go out." };
  });
  ipcMain.on("quick-ask:resize", (event, height) => {
    if (!fromQuickAsk(event) || !Number.isFinite(height)) return;
    const bounds = quickWindow.getBounds();
    quickWindow.setBounds({ ...bounds, height: Math.round(Math.min(Math.max(height, 72), 260)) });
  });
  ipcMain.on("quick-ask:close", (event) => {
    if (fromQuickAsk(event)) closeQuickAsk();
  });
  // Settings › General's Desktop app rows (preload.cjs; settings.mjs checks each sender and argument).
  const settings = createSettingsHandlers({
    trust: (event) => {
      const window = trustedWindow(event);
      return window === null ? null : { window, main: window === mainWindow };
    },
    loginItem,
    quickAsk,
    store: desktopStore,
    onLoginItemChanged: updateTray,
    // The Quick ask panel reads its motion when it loads: a change takes effect on its next open.
    onMotionChanged: () => {
      if (quickWindow !== null && !quickWindow.isDestroyed() && !quickWindow.isVisible()) quickWindow.destroy();
    },
    log,
  });
  ipcMain.handle("openbots:get-open-at-login", settings.getOpenAtLogin);
  ipcMain.handle("openbots:set-open-at-login", settings.setOpenAtLogin);
  ipcMain.handle("openbots:get-quick-ask", settings.getQuickAsk);
  ipcMain.handle("openbots:set-quick-ask", settings.setQuickAsk);
  ipcMain.on("openbots:window-background", settings.setWindowBackground);
  ipcMain.on("openbots:reduced-motion", settings.setReducedMotion);
}

/**
 * Opens Terminal on a provider's login (signIn.mjs): `claude auth login` (the owner's login the
 * Bots use), or `codex login` into the Codex Bots' home (the owner's own while the Bots use theirs). The CLI is found the way the launcher
 * finds it, and the script gets the login shell's PATH.
 */
async function signIn(provider) {
  await shellEnvironment({ wait: true });
  let binary = null;
  const env = {};
  let shared = false;
  try {
    const { cliSearchPath, findOnPath } = await launcherModule(launcher, "control/sandbox.mjs");
    binary = findOnPath(provider, cliSearchPath(process.env.PATH ?? ""));
    if (provider === "codex") {
      const [{ resolveLayout }, { controlPaths }] = await Promise.all([launcherModule(launcher, "paths.mjs"), launcherModule(launcher, "control/config.mjs")]);
      const paths = controlPaths(resolveLayout({ dev: DEV }));
      env.CODEX_HOME = paths.codexBotsDir;
      // A launcher from before the Bots used the owner's own sign-in has no such module.
      const login = await launcherModule(launcher, "control/codexSignIn.mjs").then(({ codexLogin }) => codexLogin(paths), () => null);
      if (login !== null) [env.CODEX_HOME, shared] = [login.codexHome, login.shared];
    }
  } catch (error) {
    log(`sign in: ${provider} lookup failed:`, error?.message ?? error);
  }
  const { command, args, file } = signInCommand({ dir: app.getPath("userData"), provider, binary, pathValue: process.env.PATH ?? "", env, shared });
  log(`sign in: Terminal runs ${binary ?? provider} (${file})`);
  execFile(command, args, (error) => {
    if (error) dialog.showErrorBox("Terminal didn't open", `Open Terminal and run \`${provider === "claude" ? "claude auth login" : "codex login"}\`.\n\n${error.message}`);
  });
}

function handleLink(url) {
  const target = deepLinkPath(url, SCHEME);
  log("link:", url, "→", target);
  if (target !== null) openPath(target);
}

// macOS hands links over before `ready` too (a link that launched the app).
app.on("open-url", (event, url) => {
  event.preventDefault();
  if (app.isReady()) handleLink(url);
  else state.pendingPath = deepLinkPath(url, SCHEME) ?? state.pendingPath;
});

app.on("second-instance", (_event, argv) => {
  const link = deepLinkInArgv(argv, SCHEME);
  if (link !== null) handleLink(link);
  else if (!argv.includes(AT_LOGIN_FLAG)) showMain();
});

app.on("before-quit", () => {
  state.quitting = true;
});

app.on("will-quit", () => globalShortcut.unregisterAll());

app.on("activate", () => showMain());

app.on("window-all-closed", () => {
  if (!IS_MAC) app.quit();
});

app.whenReady().then(() => {
  if (registersUrlScheme({ packaged: !DEV })) app.setAsDefaultProtocolClient(SCHEME);
  else if (!IS_MAC) app.setAsDefaultProtocolClient(SCHEME, process.execPath, [path.join(here, "main.mjs")]);
  const link = deepLinkInArgv(process.argv, SCHEME);
  if (link !== null) state.pendingPath = deepLinkPath(link, SCHEME);
  installIpc();
  installMenu();
  createTray();
  registerAppImage();
  // A login item names the app where it was when it was turned on: register it again from here (the app may have moved).
  try {
    loginItem.refresh();
  } catch (error) {
    log("open at login:", error?.message ?? error);
  }
  quickAsk.start();
  // Opened at login: Bots come up, the window waits in the menu bar (on Linux only when there is a tray to open it from).
  const atLogin = loginItem.openedAtLogin(process.argv);
  if (atLogin) log("opened at login");
  mainWindow = createMainWindow({ hidden: atLogin && (IS_MAC || tray !== null) });
  void openApp();
  // scripts/qa.mjs drives these through the main process's inspector (dev only).
  if (DEV && process.env.OPEN_BOTS_DESKTOP_QA === "1") {
    const windowOf = (which) => (which === "quick" ? quickWindow : which === "popout" ? [...popOuts].at(-1) : mainWindow);
    globalThis.openbotsQa = {
      state: () => ({ phase: state.phase, webUrl: state.webUrl, lastSlug: state.lastSlug, report: state.report, url: mainWindow?.webContents.getURL() ?? null, windows: BrowserWindow.getAllWindows().length }),
      tray: () => ({ title: tray?.getTitle() ?? null, items: trayItems.map((item) => item.label ?? "—") }),
      clickTray: (label) => trayItems.find((item) => item.label === label)?.click?.() ?? null,
      hideMain: () => mainWindow?.hide(),
      quickAskText: (text) => quickWindow?.webContents.executeJavaScript(`document.getElementById("text").value = ${JSON.stringify(text)}; document.getElementById("text").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); 1`),
      capture: async (which, file) => {
        const image = await windowOf(which).webContents.capturePage();
        fs.writeFileSync(file, image.toPNG());
        return { file, ...image.getSize() };
      },
      popUpTray: () => tray?.popUpContextMenu(),
      quickAsk: toggleQuickAsk,
      popOut: () => popOut(null)?.id ?? null,
      press: pressInPage,
      run: (which, script) => windowOf(which).webContents.executeJavaScript(script),
      windowIds: () => BrowserWindow.getAllWindows().map((window) => ({ id: window.id, title: window.getTitle(), native: window.getNativeWindowHandle().readUInt32LE(0), bounds: window.getBounds(), visible: window.isVisible() })),
    };
  }
});

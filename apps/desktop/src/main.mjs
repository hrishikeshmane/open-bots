/**
 * OpenBots for the desktop: one window on the web app, signed in on open. It asks the launcher for
 * a pairing link (./launcher.mjs) and opens it, so there is no link, code or port to handle; then
 * it adds what a browser tab can't: a menu bar item with every Bot, native notifications, a quick
 * ask from anywhere, `openbots://` links, popped-out chats and the window where you left it.
 *
 * Patterns from T3 Code's desktop shell (vendor/t3code/apps/desktop, see ../SYNC.md): the hidden
 * inset title bar, sandboxed windows behind a preload bridge, same-origin navigation only, the
 * single-instance lock and the dev .app bundle that gives macOS a name, an icon and a URL scheme.
 */
import { app, BrowserWindow, globalShortcut, ipcMain, Menu, nativeImage, nativeTheme, Notification, screen, shell, Tray } from "electron";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { deepLinkInArgv, deepLinkPath } from "./deepLink.mjs";
import { launcherCommand, pairWindow } from "./launcher.mjs";
import { menuTemplate } from "./menu.mjs";
import { createNotices, parseNotice } from "./notices.mjs";
import { parseReport, quickAskTarget } from "./report.mjs";
import { needsYouCount, trayTemplate } from "./tray.mjs";
import { initialBounds, MIN_SIZE, readWindowState, trackWindowState } from "./windowState.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, "..");
const DEV = !app.isPackaged;
const IS_MAC = process.platform === "darwin";
const APP_NAME = DEV ? "OpenBots (Dev)" : "OpenBots";
const SCHEME = DEV ? "openbots-dev" : "openbots";
const QUICK_ASK_SHORTCUT = process.env.OPEN_BOTS_DESKTOP_QUICK_ASK ?? "Alt+Shift+Space";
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

function readDesktop() {
  try {
    const value = JSON.parse(fs.readFileSync(files.desktop, "utf8"));
    return { webUrl: typeof value.webUrl === "string" ? value.webUrl : null, lastSlug: typeof value.lastSlug === "string" ? value.lastSlug : null };
  } catch {
    return { webUrl: null, lastSlug: null };
  }
}

function saveDesktop(patch) {
  const next = { ...readDesktop(), ...patch };
  fs.mkdirSync(path.dirname(files.desktop), { recursive: true });
  fs.writeFileSync(files.desktop, `${JSON.stringify(next)}\n`);
}

/**
 * The app's one state. `phase`: connecting (asking the launcher), open (the web app is loaded),
 * failed (the status page says the launcher's words). `report` is the web app's latest word on its Bots.
 */
const state = {
  phase: "connecting",
  webUrl: readDesktop().webUrl,
  report: null,
  lastSlug: readDesktop().lastSlug,
  pendingPath: null,
  // One automatic re-pair per launch: a page that still has no server after it gets a link shows its own notice.
  repaired: false,
  quitting: false,
};

const launcher = launcherCommand({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, appRoot, env: process.env, execPath: process.execPath });

let mainWindow = null;
let quickWindow = null;
let tray = null;
let trayKey = "";
let trayItems = [];
const popOuts = new Set();
const pendingSends = new Map();

const background = () => (nativeTheme.shouldUseDarkColors ? "#000000" : "#fcfcfc");
const originOf = (url) => {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
};
const isAppUrl = (url) => state.webUrl !== null && originOf(url) === originOf(state.webUrl);

function statusPage(title, detail, { retry = false } = {}) {
  const dark = nativeTheme.shouldUseDarkColors;
  const ink = dark ? "#f4f4f5" : "#111111";
  const faint = dark ? "rgba(244,244,245,.55)" : "rgba(17,17,17,.55)";
  const escape = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"><title>${APP_NAME}</title><style>
html,body{margin:0;height:100%}body{background:${background()};color:${ink};font:14px/1.45 -apple-system,BlinkMacSystemFont,system-ui,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;-webkit-app-region:drag;user-select:none;text-align:center;padding:0 48px}
h1{font-size:17px;font-weight:600;margin:0}p{margin:0;color:${faint};max-width:440px}button{-webkit-app-region:no-drag;margin-top:8px;font:inherit;padding:6px 14px;border-radius:999px;border:1px solid ${faint};background:transparent;color:inherit}
.dot{width:8px;height:8px;border-radius:50%;background:${faint};animation:pulse 1.2s ease-in-out infinite}@keyframes pulse{50%{opacity:.25}}@media (prefers-reduced-motion:reduce){.dot{animation:none}}
</style></head><body>${retry ? "" : '<div class="dot"></div>'}<h1>${escape(title)}</h1>${detail ? `<p>${escape(detail)}</p>` : ""}${retry ? '<button onclick="window.openbotsDesktop.retry()">Try again</button>' : ""}</body></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

/** Asks the launcher for a link and opens it; the web app's `/pair` signs this window in. */
async function pairAndOpen() {
  state.phase = "connecting";
  if (mainWindow && !mainWindow.isDestroyed() && state.report === null) void mainWindow.loadURL(statusPage("Starting OpenBots…", null));
  const result = await pairWindow(launcher, { log });
  if (!result.ok) {
    state.phase = "failed";
    log("could not connect:", result.message);
    void mainWindow?.loadURL(statusPage("OpenBots couldn't start", result.message, { retry: true }));
    return;
  }
  state.webUrl = result.pairing.webUrl;
  state.phase = "open";
  saveDesktop({ webUrl: state.webUrl });
  log("paired with", state.webUrl);
  void mainWindow?.loadURL(result.pairing.link);
}

/**
 * Opens the web app: straight into the last Bot's chat when this app was signed in before (a link's
 * page instead, when a link opened the app), through a fresh pairing link otherwise.
 */
function openApp() {
  if (state.webUrl === null) return void pairAndOpen();
  state.phase = "open";
  const start = state.pendingPath ?? (state.lastSlug ? `/bots/${encodeURIComponent(state.lastSlug)}` : "/");
  void mainWindow.loadURL(new URL(start, state.webUrl).href);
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

function createMainWindow() {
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
  window.once("ready-to-show", () => window.show());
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
    openApp();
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
  const pathname = target ?? (state.report?.openSlug ? `/bots/${encodeURIComponent(state.report.openSlug)}` : null);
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
    onClick: (slug) => openPath(`/bots/${encodeURIComponent(slug)}`),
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
    void quickWindow.loadFile(path.join(here, "quickAsk", "index.html"));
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

function updateTray() {
  const bots = state.report?.bots ?? [];
  const count = needsYouCount(bots);
  const template = trayTemplate(bots, { open: openPath, quickAsk: toggleQuickAsk, quit: () => app.quit() }, { quickAskAccelerator: QUICK_ASK_SHORTCUT });
  const key = JSON.stringify([count, template.map((item) => item.label ?? item.type)]);
  if (tray === null || key === trayKey) return;
  trayKey = key;
  trayItems = template;
  tray.setContextMenu(Menu.buildFromTemplate(template));
  if (IS_MAC) tray.setTitle(count > 0 ? String(count) : "");
  tray.setToolTip(count > 0 ? `${APP_NAME}: ${count} need${count === 1 ? "s" : ""} you` : APP_NAME);
  app.setBadgeCount(count);
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(appRoot, "resources", "trayTemplate.png"));
  icon.setTemplateImage(true);
  tray = new Tray(icon);
  updateTray();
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
  };
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate(actions, { appName: APP_NAME, isMac: IS_MAC, quickAskAccelerator: QUICK_ASK_SHORTCUT })));
}

/** Only the web app's own pages (the main window and popped-out chats) talk to the app. */
function trustedSender(event) {
  const url = event.senderFrame?.url ?? "";
  const owner = BrowserWindow.fromWebContents(event.sender);
  return isAppUrl(url) && owner !== null && (owner === mainWindow || popOuts.has(owner));
}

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
    void pairAndOpen();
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
  else showMain();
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
  if (!DEV) app.setAsDefaultProtocolClient(SCHEME);
  else if (!IS_MAC) app.setAsDefaultProtocolClient(SCHEME, process.execPath, [path.join(here, "main.mjs")]);
  const link = deepLinkInArgv(process.argv, SCHEME);
  if (link !== null) state.pendingPath = deepLinkPath(link, SCHEME);
  installIpc();
  installMenu();
  createTray();
  if (!globalShortcut.register(QUICK_ASK_SHORTCUT, toggleQuickAsk)) log(`quick ask: ${QUICK_ASK_SHORTCUT} is taken by another app`);
  mainWindow = createMainWindow();
  openApp();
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

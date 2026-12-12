import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";

import { createLoginItem } from "../src/loginItem.mjs";
import { DEFAULT_QUICK_ASK, REFUSED, createDesktopStore, createQuickAskShortcut, createSettingsHandlers, parseAccelerator, parseColour, senderWindow } from "../src/settings.mjs";

const scratch = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-settings-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

/** Electron's globalShortcut, with `taken` keys another app holds. */
function fakeShortcuts(taken = []) {
  const held = new Set();
  return {
    held,
    register: (keys) => {
      if (taken.includes(keys) || held.has(keys)) return false;
      held.add(keys);
      return true;
    },
    unregister: (keys) => held.delete(keys),
  };
}

test("a shortcut is modifiers from a fixed set, at least one not Shift, then one key from a fixed set", () => {
  for (const good of ["Alt+Shift+Space", "CmdOrCtrl+Shift+K", "Control+Alt+F12", "Super+1", "Alt+`", "CmdOrCtrl+/", "Control+Shift+Alt+Super+Z", "CommandOrControl+Shift+2"]) assert.equal(parseAccelerator(good, "linux"), good, good);
  assert.equal(parseAccelerator("Command+Option+K", "darwin"), null, "Option is spelled Alt");
  assert.equal(parseAccelerator("Command+Alt+K", "darwin"), "Command+Alt+K");
  const bad = [
    "K", // a bare key steals typing
    "Shift+K", // so does Shift alone
    "Shift+Shift+K",
    "Alt+Alt+K", // twice
    "CmdOrCtrl+Control+K", // one key on Linux
    "CommandOrControl+CmdOrCtrl+K",
    "Alt+k", // spelled as Electron spells it, never coerced
    "alt+K",
    "Alt+Shift+space",
    "Alt+Enter", // not in the key set
    "Alt+F13",
    "Alt+Plus",
    "Alt+K+J", // one key
    "Alt+",
    "+K",
    "Alt++",
    " Alt+K",
    "Alt+K ",
    "Alt + K",
    "Hyper+K",
    "Meta+K",
    "Alt+Shift",
    "",
    `${"Alt+".repeat(20)}K`, // bounded length
    "Alt+K\n",
  ];
  for (const value of bad) assert.equal(parseAccelerator(value, "linux"), null, JSON.stringify(value));
  assert.equal(parseAccelerator("Command+Super+K", "darwin"), null, "one key on a Mac");
  assert.equal(parseAccelerator("CmdOrCtrl+Command+K", "darwin"), null);
  for (const value of [null, undefined, 1, true, ["Alt", "K"], { toString: () => "Alt+K" }]) assert.equal(parseAccelerator(value, "linux"), null);
});

test("a colour is #rrggbb and nothing else", () => {
  assert.equal(parseColour("#0a0B0c"), "#0a0b0c");
  assert.equal(parseColour("#000000"), "#000000");
  for (const value of ["red", "#fff", "#12345g", "#123456; x", "#1234567", "123456", " #123456", "#123456\n", "rgb(0,0,0)", "", null, undefined, 0x123456, ["#123456"], { toString: () => "#123456" }]) {
    assert.equal(parseColour(value), null, JSON.stringify(value));
  }
});

test("desktop.json keeps every key it knows, drops what fails its check, and is replaced whole", (t) => {
  const file = path.join(scratch(t), "user-data", "desktop.json");
  const store = createDesktopStore({ file, platform: "linux" });
  assert.deepEqual(store.read(), { webUrl: null, lastSlug: null, quickAsk: null, background: null, reducedMotion: false });
  store.save({ webUrl: "http://127.0.0.1:5174" });
  store.save({ lastSlug: "ana" });
  store.save({ quickAsk: "CmdOrCtrl+Shift+K", background: "#101010" });
  store.save({ lastSlug: "ben" });
  assert.deepEqual(store.read(), { webUrl: "http://127.0.0.1:5174", lastSlug: "ben", quickAsk: "CmdOrCtrl+Shift+K", background: "#101010", reducedMotion: false });
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ["desktop.json"]);
  fs.writeFileSync(file, JSON.stringify({ webUrl: "http://x", quickAsk: "K", background: "red", other: 1 }));
  assert.deepEqual(store.read(), { webUrl: "http://x", lastSlug: null, quickAsk: null, background: null, reducedMotion: false });
  fs.writeFileSync(file, "[1]");
  assert.deepEqual(store.read(), { webUrl: null, lastSlug: null, quickAsk: null, background: null, reducedMotion: false });
});

test("Quick ask starts on the saved keys, else the variable, else Alt+Shift+Space", (t) => {
  const dir = scratch(t);
  const store = createDesktopStore({ file: path.join(dir, "desktop.json"), platform: "linux" });
  const start = (env, shortcuts = fakeShortcuts()) => {
    const quick = createQuickAskShortcut({ globalShortcut: shortcuts, store, env, platform: "linux", onPress() {} });
    quick.start();
    return quick.current();
  };
  assert.deepEqual(start({}), { accelerator: DEFAULT_QUICK_ASK, registered: true, defaultAccelerator: DEFAULT_QUICK_ASK });
  assert.equal(start({ OPEN_BOTS_DESKTOP_QUICK_ASK: "Control+Alt+Q" }).accelerator, "Control+Alt+Q");
  assert.equal(start({ OPEN_BOTS_DESKTOP_QUICK_ASK: "Q" }).accelerator, DEFAULT_QUICK_ASK, "a variable it doesn't take: the default");
  store.save({ quickAsk: "Super+J" });
  assert.equal(start({ OPEN_BOTS_DESKTOP_QUICK_ASK: "Control+Alt+Q" }).accelerator, "Super+J");
  assert.deepEqual(start({}, fakeShortcuts(["Super+J"])), { accelerator: "Super+J", registered: false, defaultAccelerator: DEFAULT_QUICK_ASK }, "taken at start: it says so");
});

/** The app around the handlers: a main window, a popped-out chat, the trust rule main.mjs uses. */
function fakeApp(t, { platform = "linux", taken = [], dir = scratch(t) } = {}) {
  const origin = "http://127.0.0.1:5174";
  const windows = { main: { colours: [], setBackgroundColor(c) { this.colours.push(c); } }, popout: { colours: [], setBackgroundColor(c) { this.colours.push(c); } }, other: { colours: [], setBackgroundColor(c) { this.colours.push(c); } } };
  const store = createDesktopStore({ file: path.join(dir, "user-data", "desktop.json"), platform });
  const shortcuts = fakeShortcuts(taken);
  const changes = [];
  const quickAsk = createQuickAskShortcut({ globalShortcut: shortcuts, store, env: {}, platform, onPress() {}, onChange: (keys) => changes.push(keys) });
  quickAsk.start();
  const loginItem = createLoginItem({ app: null, platform: "linux", dev: false, env: { XDG_CONFIG_HOME: path.join(dir, "config") }, home: dir, execPath: "/opt/OpenBots/openbots" });
  let trayUpdates = 0;
  const isAppUrl = (url) => {
    try {
      return new URL(url).origin === origin;
    } catch {
      return false;
    }
  };
  const trust = (event) => {
    const window = senderWindow(event, { isAppUrl, windowOf: (sender) => sender.window, windows: () => [windows.main, windows.popout] });
    return window === null ? null : { window, main: window === windows.main };
  };
  const handlers = createSettingsHandlers({ trust, loginItem, quickAsk, store, onLoginItemChanged: () => trayUpdates++ });
  /** An IPC event from `which` window; `frame`: "top" or "sub"; `url`: the frame's address. */
  const event = (which = "main", { frame = "top", url = `${origin}/bots/ana` } = {}) => {
    const mainFrame = { url };
    const sender = { window: windows[which], mainFrame };
    return { sender, senderFrame: frame === "top" ? mainFrame : { url } };
  };
  return { handlers, event, windows, store, shortcuts, loginItem, changes, dir, trayUpdates: () => trayUpdates };
}

test("a call from an embedded frame, another origin, or another window is refused", async (t) => {
  const { handlers, event, windows, loginItem } = fakeApp(t);
  const refused = [
    event("main", { frame: "sub" }),
    event("main", { url: "https://example.com/" }),
    event("main", { url: "http://127.0.0.1:5175/" }),
    event("main", { url: "not a url" }),
    event("other"),
    { sender: null, senderFrame: null },
    {},
  ];
  for (const bad of refused) {
    for (const [name, arg] of [["getOpenAtLogin"], ["setOpenAtLogin", true], ["getQuickAsk"], ["setQuickAsk", "Super+K"]]) assert.throws(() => handlers[name](bad, arg), { message: REFUSED }, name);
    handlers.setWindowBackground(bad, "#123456");
  }
  for (const [name, arg] of [["getOpenAtLogin"], ["setOpenAtLogin", true], ["getQuickAsk"], ["setQuickAsk", "Super+K"]]) assert.throws(() => handlers[name](event("popout"), arg), { message: REFUSED }, `${name} from a popped-out chat`);
  assert.equal(loginItem.isOn(), false);
  assert.deepEqual([windows.main.colours, windows.other.colours], [[], []]);
});

test("Open at login: only a boolean, and it round-trips through the autostart entry", (t) => {
  const { handlers, event, loginItem, trayUpdates } = fakeApp(t);
  assert.deepEqual(handlers.getOpenAtLogin(event()), { supported: true, on: false });
  for (const bad of ["true", 1, null, undefined, {}, [true]]) assert.deepEqual(handlers.setOpenAtLogin(event(), bad), { ok: false, on: false, error: "Open at login is on or off." }, JSON.stringify(bad));
  assert.equal(fs.existsSync(loginItem.file), false);
  assert.deepEqual(handlers.setOpenAtLogin(event(), true), { ok: true, on: true });
  assert.deepEqual(handlers.getOpenAtLogin(event()), { supported: true, on: true });
  assert.ok(fs.existsSync(loginItem.file));
  assert.deepEqual(handlers.setOpenAtLogin(event(), false), { ok: true, on: false });
  assert.equal(fs.existsSync(loginItem.file), false);
  assert.equal(trayUpdates(), 2, "the tray's checkbox follows");
});

test("Quick ask: a bad shortcut is refused, a taken one leaves the old one, a change survives a restart", (t) => {
  const dir = scratch(t);
  const first = fakeApp(t, { dir, taken: ["Control+Alt+T"] });
  assert.deepEqual(first.handlers.getQuickAsk(first.event()), { accelerator: DEFAULT_QUICK_ASK, registered: true, defaultAccelerator: DEFAULT_QUICK_ASK });
  for (const bad of ["K", "Shift+K", "alt+k", "Alt+Alt+K", "Alt+Shift+Space; rm -rf", 42, null, { accelerator: "Alt+K" }]) {
    assert.deepEqual(first.handlers.setQuickAsk(first.event(), bad), { ok: false, reason: "invalid", accelerator: DEFAULT_QUICK_ASK }, JSON.stringify(bad));
  }
  assert.deepEqual(first.handlers.setQuickAsk(first.event(), "Control+Alt+T"), { ok: false, reason: "taken", accelerator: DEFAULT_QUICK_ASK });
  assert.deepEqual([...first.shortcuts.held], [DEFAULT_QUICK_ASK], "the old one is still registered");
  assert.deepEqual(first.handlers.setQuickAsk(first.event(), DEFAULT_QUICK_ASK), { ok: true, accelerator: DEFAULT_QUICK_ASK }, "the one in place");
  assert.deepEqual(first.changes, []);
  assert.deepEqual(first.handlers.setQuickAsk(first.event(), "CmdOrCtrl+Shift+K"), { ok: true, accelerator: "CmdOrCtrl+Shift+K" });
  assert.deepEqual([...first.shortcuts.held], ["CmdOrCtrl+Shift+K"], "the old one is let go");
  assert.deepEqual(first.changes, ["CmdOrCtrl+Shift+K"], "the menu and tray are rebuilt");
  // A restart: new handlers over the same desktop.json.
  const second = fakeApp(t, { dir });
  assert.deepEqual(second.handlers.getQuickAsk(second.event()), { accelerator: "CmdOrCtrl+Shift+K", registered: true, defaultAccelerator: DEFAULT_QUICK_ASK });
  assert.deepEqual([...second.shortcuts.held], ["CmdOrCtrl+Shift+K"]);
});

test("Quick ask taken at start: setting the same keys tries again", (t) => {
  const app = fakeApp(t, { taken: [DEFAULT_QUICK_ASK] });
  assert.equal(app.handlers.getQuickAsk(app.event()).registered, false);
  assert.deepEqual(app.handlers.setQuickAsk(app.event(), DEFAULT_QUICK_ASK), { ok: false, reason: "taken", accelerator: DEFAULT_QUICK_ASK });
  assert.deepEqual(app.handlers.setQuickAsk(app.event(), "Super+K"), { ok: true, accelerator: "Super+K" });
  assert.equal(app.handlers.getQuickAsk(app.event()).registered, true);
});

test("the window background: #rrggbb only, on the sender's window, remembered from the main one", (t) => {
  const { handlers, event, windows, store } = fakeApp(t);
  for (const bad of ["red", "#fff", "#12345g", "#123456; x", 123456, null, undefined, ["#123456"]]) handlers.setWindowBackground(event(), bad);
  assert.deepEqual(windows.main.colours, []);
  assert.equal(store.read().background, null);
  handlers.setWindowBackground(event(), "#0B0B0B");
  assert.deepEqual(windows.main.colours, ["#0b0b0b"]);
  assert.equal(store.read().background, "#0b0b0b", "the next window starts on it");
  handlers.setWindowBackground(event("popout"), "#fafafa");
  assert.deepEqual(windows.popout.colours, ["#fafafa"]);
  assert.equal(store.read().background, "#0b0b0b", "a popped-out chat isn't remembered");
});

test("Settings › Motion › Reduced: a boolean from the main window only, remembered for the app's own pages", (t) => {
  const { handlers, event, store } = fakeApp(t);
  for (const bad of ["true", 1, null, undefined, {}]) handlers.setReducedMotion(event(), bad);
  handlers.setReducedMotion(event("popout"), true);
  handlers.setReducedMotion(event("main", { frame: "sub" }), true);
  assert.equal(store.read().reducedMotion, false);
  handlers.setReducedMotion(event(), true);
  assert.equal(store.read().reducedMotion, true);
  handlers.setReducedMotion(event(), false);
  assert.equal(store.read().reducedMotion, false);
});

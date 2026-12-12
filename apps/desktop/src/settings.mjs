/**
 * The settings the web app drives through the preload bridge (preload.cjs): Open at login
 * (./loginItem.mjs), the global Quick ask shortcut, and the window background following the page's
 * palette. Every argument is checked here, in the main process, as if the page were hostile:
 * refused when it doesn't match, never coerced. Every sender is checked too (`senderWindow`): the
 * app's own top frame, on the app's origin, in one of the app's windows.
 *
 * Also what the app remembers (desktop.json, `createDesktopStore`): the web app's address, the last
 * Bot, the Quick ask shortcut and the main window's background, each checked again on read.
 */
import * as nodeFs from "node:fs";
import * as path from "node:path";

import { LOGIN_ERRORS } from "./loginItem.mjs";

export const DEFAULT_QUICK_ASK = "Alt+Shift+Space";
const MAX_ACCELERATOR = 64;

/** Each modifier a shortcut may use (`CommandOrControl` is how T3's shortcut recorder spells CmdOrCtrl, snapShot.ts toElectronAccelerator), and the key it is on this platform (two names for one key are one modifier). */
const MODIFIER_KEYS = {
  darwin: { CmdOrCtrl: "command", CommandOrControl: "command", Command: "command", Super: "command", Control: "control", Alt: "alt", Shift: "shift" },
  other: { CmdOrCtrl: "control", CommandOrControl: "control", Control: "control", Command: "super", Super: "super", Alt: "alt", Shift: "shift" },
};
const KEYS = new Set([
  ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789",
  ...Array.from({ length: 12 }, (_, index) => `F${index + 1}`),
  "Space",
  ...",./;'[]-=`",
]);

/**
 * A shortcut for Quick ask, or null: modifiers from a fixed set, none twice (CmdOrCtrl and Control
 * are one key on Linux), at least one that isn't Shift (so it can never steal typing), then exactly
 * one key from a fixed set, joined by "+", spelled exactly as Electron spells them.
 */
export function parseAccelerator(value, platform = process.platform) {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_ACCELERATOR) return null;
  const parts = value.split("+");
  if (parts.length < 2) return null;
  const key = parts.at(-1);
  if (!KEYS.has(key)) return null;
  const names = platform === "darwin" ? MODIFIER_KEYS.darwin : MODIFIER_KEYS.other;
  const held = new Set();
  for (const part of parts.slice(0, -1)) {
    if (!Object.hasOwn(names, part) || held.has(names[part])) return null;
    held.add(names[part]);
  }
  if (![...held].some((modifier) => modifier !== "shift")) return null;
  return value;
}

/** A background colour, "#rrggbb" and nothing else, lowercased; or null. */
export const parseColour = (value) => (typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : null);

/** desktop.json: every key checked on read; a save merges over what is there and replaces the file whole. */
export function createDesktopStore({ file, platform = process.platform, fs = nodeFs }) {
  const read = () => {
    let value = {};
    try {
      value = JSON.parse(fs.readFileSync(file, "utf8")) ?? {};
    } catch {
      // none yet
    }
    if (typeof value !== "object" || Array.isArray(value)) value = {};
    return {
      webUrl: typeof value.webUrl === "string" ? value.webUrl : null,
      lastSlug: typeof value.lastSlug === "string" ? value.lastSlug : null,
      quickAsk: parseAccelerator(value.quickAsk, platform),
      background: parseColour(value.background),
      reducedMotion: value.reducedMotion === true,
    };
  };
  const save = (patch) => {
    const next = { ...read(), ...patch };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, `${JSON.stringify(next)}\n`);
    fs.renameSync(tmp, file);
  };
  return { read, save };
}

/**
 * The global Quick ask shortcut: the saved one, else `OPEN_BOTS_DESKTOP_QUICK_ASK`, else
 * Alt+Shift+Space. A change registers the new one first and keeps the old one when another app has
 * the new one. `onChange(accelerator)` runs after a change (the menu and the tray show the keys).
 */
export function createQuickAskShortcut({ globalShortcut, store, env = {}, platform = process.platform, onPress, onChange = () => {}, log = () => {} }) {
  const fromEnv = env.OPEN_BOTS_DESKTOP_QUICK_ASK === undefined ? null : parseAccelerator(env.OPEN_BOTS_DESKTOP_QUICK_ASK, platform);
  if (env.OPEN_BOTS_DESKTOP_QUICK_ASK !== undefined && fromEnv === null) log(`quick ask: OPEN_BOTS_DESKTOP_QUICK_ASK=${JSON.stringify(env.OPEN_BOTS_DESKTOP_QUICK_ASK)} isn't a shortcut it takes; using ${DEFAULT_QUICK_ASK}`);
  let accelerator = store.read().quickAsk ?? fromEnv ?? DEFAULT_QUICK_ASK;
  let registered = false;

  const tryRegister = (keys) => {
    try {
      return globalShortcut.register(keys, onPress) === true;
    } catch {
      return false;
    }
  };

  return {
    start() {
      registered = tryRegister(accelerator);
      if (!registered) log(`quick ask: ${accelerator} is taken by another app`);
      return registered;
    },
    current: () => ({ accelerator, registered, defaultAccelerator: DEFAULT_QUICK_ASK }),
    /** `{ ok: true, accelerator }`, or `{ ok: false, reason: "invalid" | "taken", accelerator }` with the one still in place. */
    change(value) {
      const next = parseAccelerator(value, platform);
      if (next === null) return { ok: false, reason: "invalid", accelerator };
      if (next === accelerator) {
        if (!registered) registered = tryRegister(next);
        return registered ? { ok: true, accelerator } : { ok: false, reason: "taken", accelerator };
      }
      if (!tryRegister(next)) return { ok: false, reason: "taken", accelerator };
      if (registered) globalShortcut.unregister(accelerator);
      accelerator = next;
      registered = true;
      store.save({ quickAsk: next });
      log(`quick ask: now ${next}`);
      onChange(next);
      return { ok: true, accelerator: next };
    },
  };
}

/**
 * The window a message came from when it may be trusted, else null: the sender's top frame (not an
 * embedded one), on the app's origin, in one of `windows()` (the app's own windows).
 */
export function senderWindow(event, { isAppUrl, windowOf, windows }) {
  const frame = event?.senderFrame;
  const sender = event?.sender;
  if (frame === null || frame === undefined || sender === null || sender === undefined || frame !== sender.mainFrame) return null;
  if (typeof frame.url !== "string" || !isAppUrl(frame.url)) return null;
  const owner = windowOf(sender);
  return owner !== null && owner !== undefined && windows().includes(owner) ? owner : null;
}

export const REFUSED = "This window can't change OpenBots' settings.";

/**
 * The bridge's handlers, `(event, arg)` each. `trust(event)` is `{ window, main }` for a trusted
 * sender (`main`: the main window, not a popped-out chat), else null. The login item and the
 * shortcut answer the main window only; the background answers any of the app's windows and is
 * remembered when it comes from the main one. An untrusted `invoke` is rejected; an untrusted
 * `send` does nothing.
 */
export function createSettingsHandlers({ trust, loginItem, quickAsk, store, onLoginItemChanged = () => {}, onMotionChanged = () => {}, log = () => {} }) {
  const fromMain = (event) => {
    const sender = trust(event);
    if (sender === null || !sender.main) throw new Error(REFUSED);
    return sender;
  };
  return {
    getOpenAtLogin(event) {
      fromMain(event);
      return { supported: loginItem.supported, on: loginItem.supported ? loginItem.isOn() : false };
    },
    setOpenAtLogin(event, on) {
      fromMain(event);
      if (typeof on !== "boolean") return { ok: false, on: loginItem.supported ? loginItem.isOn() : false, error: LOGIN_ERRORS.notBoolean };
      const result = loginItem.set(on);
      log(`open at login: ${result.ok ? (result.on ? "on" : "off") : result.error}`);
      onLoginItemChanged();
      return result;
    },
    getQuickAsk(event) {
      fromMain(event);
      return quickAsk.current();
    },
    setQuickAsk(event, accelerator) {
      fromMain(event);
      return quickAsk.change(accelerator);
    },
    /** Settings › Motion › Reduced in the main window (`<html data-motion>`): the app's own pages (status, setup, Quick ask) follow it. */
    setReducedMotion(event, value) {
      const sender = trust(event);
      if (sender === null || !sender.main || typeof value !== "boolean") return;
      if (store.read().reducedMotion === value) return;
      store.save({ reducedMotion: value });
      onMotionChanged(value);
    },
    setWindowBackground(event, value) {
      const sender = trust(event);
      const colour = parseColour(value);
      if (sender === null || colour === null) return;
      sender.window.setBackgroundColor(colour);
      if (sender.main && store.read().background !== colour) store.save({ background: colour });
    },
  };
}

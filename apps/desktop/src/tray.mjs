/**
 * The menu bar item: each Bot with its state, then Open, Quick ask, Start at Login and the two ways
 * to quit. The Bots come from the web app (`report.bots`, the roster's rows), so the menu says what
 * the sidebar says. It stays after the window closes: Bots run in the background either way.
 */
import { botPath } from "./botPath.mjs";

const STATE_WORDS = {
  "needs-you": "Needs you",
  error: "Failed",
  working: "Working",
  unread: "Unread",
  idle: null,
};

const MAX_BOTS = 12;

/** "Ana · Needs you", "● Ben" (unread), "Cleo". */
export function botLabel(bot) {
  const word = STATE_WORDS[bot.status] ?? null;
  const shown = bot.status === "unread" ? null : word;
  return `${bot.unread ? "● " : ""}${bot.name}${shown ? ` · ${shown}` : ""}`;
}

/** How many Bots need you: the menu bar's count and the Dock's badge. */
export const needsYouCount = (bots) => bots.filter((bot) => bot.status === "needs-you").length;

/** The plain quit: the app goes, the Bots (a separate launcher) keep running. */
export const QUIT_LABEL = "Quit, Keep Bots Running";
export const QUIT_AND_STOP_LABEL = "Quit and Stop Bots";

/**
 * The tray menu as Electron menu items. `actions` opens a path, opens the quick-ask window, quits,
 * and (when given) quits after stopping the Bots and turns Start at Login on or off.
 * `startAtLogin`: its checkbox's state, null where it isn't offered (a dev build).
 * Before the web app reports (still signing in), the menu has no Bots, only the app's own items.
 */
export function trayTemplate(bots, actions, { quickAskAccelerator = null, startAtLogin = null } = {}) {
  const rows = bots.slice(0, MAX_BOTS).map((bot) => ({ label: botLabel(bot), click: () => actions.open(botPath(bot.slug)) }));
  return [
    ...(rows.length > 0 ? [{ label: "Bots", enabled: false }, ...rows, ...(bots.length > MAX_BOTS ? [{ label: `${bots.length - MAX_BOTS} more…`, click: () => actions.open("/") }] : []), { type: "separator" }] : []),
    { label: "Open OpenBots", click: () => actions.open(null) },
    { label: "Quick Ask…", accelerator: quickAskAccelerator ?? undefined, registerAccelerator: false, click: () => actions.quickAsk() },
    ...(startAtLogin === null ? [] : [{ type: "separator" }, { label: "Start at Login", type: "checkbox", checked: startAtLogin, click: () => actions.toggleStartAtLogin() }]),
    { type: "separator" },
    { label: QUIT_LABEL, click: () => actions.quit() },
    ...(actions.quitAndStop ? [{ label: QUIT_AND_STOP_LABEL, click: () => actions.quitAndStop() }] : []),
  ];
}

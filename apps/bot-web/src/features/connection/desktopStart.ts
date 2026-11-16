/**
 * Start in the OpenBots app's window while OpenBots is stopped: the desktop app's preload has
 * `retry()` (apps/desktop/src/preload.cjs: start OpenBots if it isn't running, then sign this
 * window in again). null in a browser and in an app without it.
 */
import { desktop } from "../../lib/desktop";

export const startFromDesktop: (() => void) | null = (() => {
  const retry = desktop?.role === "main" ? desktop.retry : undefined;
  return retry === undefined ? null : () => retry.call(desktop);
})();

/** The OpenBots app exists for this computer (a Mac), so the stopped page may point to it. */
export const onMac = typeof navigator !== "undefined" && /Macintosh|Mac OS X/.test(navigator.userAgent);

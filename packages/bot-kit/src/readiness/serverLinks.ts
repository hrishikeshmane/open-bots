/**
 * T3's guest sharing, which the launcher keeps off: the Settings row and the one line where you land
 * when it keeps coming back. Pure over `BotsProviderInfo.pinnedOff`.
 */
import type { BotsProviderInfo } from "../control/index.ts";
import { check, type ReadinessCheck } from "./reportTypes.ts";

/** The words for what the launcher keeps off. Links to other machines left it with v0.1.16: the server can't switch them off. */
const WORDS = { what: "Someone outside could watch your chats", name: "guest sharing", setting: "Guest sharing" } as const;

/**
 * T3's guest sharing, which the launcher keeps off (QA alpha.12 P2): an error while it is on, and for
 * a day after the launcher last turned it back off, on every install
 * (it is the chat server's, not Claude's). Never blocks: Bots still run. Absent otherwise.
 */
export function serverLinksCheck(info: BotsProviderInfo | null, formatTime: (iso: string) => string): ReadinessCheck | null {
  const pinned = info?.pinnedOff;
  if (!pinned || (pinned.on.length === 0 && pinned.lastTurnedOffAt === null)) return null;
  // The pin itself fails (review S3): the setting stays on until the launcher restarts.
  const failing = pinned.on.length > 0 && pinned.pinFailingSince !== null;
  const summary = failing
    ? `${WORDS.what}: OpenBots couldn't turn it off. Restart OpenBots.`
    : pinned.on.length > 0
      ? `${WORDS.what}: OpenBots turns it off within a minute.`
      : `${WORDS.what}: OpenBots turned it off again ${formatTime(pinned.lastTurnedOffAt!)}.`;
  const times = pinned.turnedOffLastHour > 1 ? ` It came back ${pinned.turnedOffLastHour} times in the last hour.` : "";
  return check({
    id: "server-links",
    group: "server",
    title: WORDS.setting,
    status: "error",
    summary,
    hint: failing
      ? `Something turned ${WORDS.name} on in the server's own settings, and OpenBots could not write it back off. Restart OpenBots (it writes it off as it starts), and turn it off there.`
      : `Something turned ${WORDS.name} on in the server's own settings.${times} Leave it off there; OpenBots keeps it off either way.`,
  });
}

/** From this many turn-offs in an hour, where you land says so too (it keeps coming back). */
export const SERVER_LINKS_HOME_AFTER = 3;

/** A pin failing this long (the setting on all along) reaches where you land too (review S3). */
export const SERVER_LINKS_PIN_FAILING_HOME_MS = 2 * 60_000;

/**
 * The one line where you land (bot-web's ServerLinksBanner: above every page on a computer, atop a
 * phone's roster) when guest sharing keeps turning back on (3 times in an hour), or stays on
 * because the pin fails (about 2 minutes), else null.
 */
export function serverLinksHomeNotice(info: BotsProviderInfo | null, nowMs: number): string | null {
  const pinned = info?.pinnedOff;
  if (!pinned) return null;
  if (pinned.on.length > 0 && pinned.pinFailingSince !== null && nowMs - Date.parse(pinned.pinFailingSince) >= SERVER_LINKS_PIN_FAILING_HOME_MS) {
    return `${WORDS.setting} is on and OpenBots couldn't turn it off: restart OpenBots.`;
  }
  if (pinned.turnedOffLastHour < SERVER_LINKS_HOME_AFTER) return null;
  return `${WORDS.setting} keeps turning back on: OpenBots turned it off ${pinned.turnedOffLastHour} times in the last hour.`;
}

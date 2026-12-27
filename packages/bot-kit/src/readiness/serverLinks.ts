/**
 * T3's links to other machines and guest sharing, which the launcher keeps off: the Settings row
 * and the one line where you land when they keep coming back. Pure over `BotsProviderInfo.pinnedOff`.
 */
import type { BotsProviderInfo } from "../control/index.ts";
import { check, type ReadinessCheck } from "./reportTypes.ts";

const LINKED = "linkedEnvironmentsEnabled";
const GUESTS = "guestSharingEnabled";

/**
 * The words for the pinned settings `keys` names (none known: links), agreeing in number like the
 * launcher's (t3Settings.mjs `pinnedNumber`): "links … are"/"them", "guest sharing is"/"it", both "them".
 */
const serverLinksWords = (keys: ReadonlyArray<string>) => {
  const links = keys.includes(LINKED) || !keys.includes(GUESTS);
  const guests = keys.includes(GUESTS);
  const both = links && guests;
  return {
    what: both
      ? "Another computer could read your chats and start work here, and someone outside could watch your chats"
      : links
        ? "Another computer could read your chats and start work here"
        : "Someone outside could watch your chats",
    name: both ? "links to your other machines and guest sharing" : links ? "links to your other machines" : "guest sharing",
    setting: both ? "Links to other machines and guest sharing" : links ? "Links to other machines" : "Guest sharing",
    it: links ? "them" : "it",
    is: links ? "are" : "is",
    keeps: links ? "keep" : "keeps",
  };
};

/**
 * T3's links to other machines and guest sharing, which the launcher keeps off (QA alpha.12 P2): an
 * error while one is on, and for a day after the launcher last turned one back off, on every install
 * (it is the chat server's, not Claude's). Never blocks: Bots still run. Absent otherwise.
 */
export function serverLinksCheck(info: BotsProviderInfo | null, formatTime: (iso: string) => string): ReadinessCheck | null {
  const pinned = info?.pinnedOff;
  if (!pinned || (pinned.on.length === 0 && pinned.lastTurnedOffAt === null)) return null;
  const words = serverLinksWords(pinned.on.length > 0 ? pinned.on : pinned.lastKeys);
  // The pin itself fails (review S3): the setting stays on until the launcher restarts.
  const failing = pinned.on.length > 0 && pinned.pinFailingSince !== null;
  const summary = failing
    ? `${words.what}: OpenBots couldn't turn ${words.it} off. Restart OpenBots.`
    : pinned.on.length > 0
      ? `${words.what}: OpenBots turns ${words.it} off within a minute.`
      : `${words.what}: OpenBots turned ${words.it} off again ${formatTime(pinned.lastTurnedOffAt!)}.`;
  const times = pinned.turnedOffLastHour > 1 ? ` It came back ${pinned.turnedOffLastHour} times in the last hour.` : "";
  return check({
    id: "server-links",
    group: "server",
    title: words.setting,
    status: "error",
    summary,
    hint: failing
      ? `Something turned ${words.name} on in the server's own settings, and OpenBots could not write ${words.it} back off. Restart OpenBots (it writes ${words.it} off as it starts), and turn ${words.it} off there.`
      : `Something turned ${words.name} on in the server's own settings.${times} Leave ${words.it} off there; OpenBots keeps ${words.it} off either way.`,
  });
}

/** From this many turn-offs in an hour, where you land says so too (it keeps coming back). */
export const SERVER_LINKS_HOME_AFTER = 3;

/** A pin failing this long (the setting on all along) reaches where you land too (review S3). */
export const SERVER_LINKS_PIN_FAILING_HOME_MS = 2 * 60_000;

/**
 * The one line where you land (bot-web's ServerLinksBanner: above every page on a computer, atop a
 * phone's roster) when the server's links keep turning back on (3 times in an hour), or stay on
 * because the pin fails (about 2 minutes), else null.
 */
export function serverLinksHomeNotice(info: BotsProviderInfo | null, nowMs: number): string | null {
  const pinned = info?.pinnedOff;
  if (!pinned) return null;
  if (pinned.on.length > 0 && pinned.pinFailingSince !== null && nowMs - Date.parse(pinned.pinFailingSince) >= SERVER_LINKS_PIN_FAILING_HOME_MS) {
    const on = serverLinksWords(pinned.on);
    return `${on.setting} ${on.is} on and OpenBots couldn't turn ${on.it} off: restart OpenBots.`;
  }
  if (pinned.turnedOffLastHour < SERVER_LINKS_HOME_AFTER) return null;
  const words = serverLinksWords(pinned.on.length > 0 ? pinned.on : pinned.lastKeys);
  return `${words.setting} ${words.keeps} turning back on: OpenBots turned ${words.it} off ${pinned.turnedOffLastHour} times in the last hour.`;
}

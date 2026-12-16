/**
 * `openbots://` links: where each one opens in the web app.
 *
 *   openbots://                          Home
 *   openbots://bot/<slug>                the Bot's chat (a hand-made folder named like a page, `new`, opens `/bots/~new`; `bot/~new` too)
 *   openbots://chat/<slug>/<threadId>    one of its side chats
 *   openbots://settings[/<id>]           Settings, at a section or row (`/settings#<id>`)
 *   openbots://settings/<section>/<row>  a row in its section (`/settings?row=<row>#<section>`)
 *
 * A dev build answers `openbots-dev://` instead, so it never takes links from an installed app.
 */
import { botPath, slugOfSegment } from "./botPath.mjs";

const KINDS = {
  "": (parts) => (parts.length === 0 ? "/" : null),
  home: (parts) => (parts.length === 0 ? "/" : null),
  bot: (parts) => (parts.length === 1 && slugOfSegment(parts[0]) !== "" ? botPath(slugOfSegment(parts[0])) : null),
  chat: (parts) => (parts.length === 2 && slugOfSegment(parts[0]) !== "" ? botPath(slugOfSegment(parts[0]), `/chats/${segment(parts[1])}`) : null),
  settings: (parts) =>
    parts.length === 0 ? "/settings" : parts.length === 1 ? `/settings#${segment(parts[0])}` : parts.length === 2 ? `/settings?row=${segment(parts[1])}#${segment(parts[0])}` : null,
};

const segment = (value) => encodeURIComponent(value);

/**
 * Whether this run makes the app the `openbots://` handler: a packaged app does, except with
 * `OPEN_BOTS_DESKTOP_NO_URL_SCHEME=1`, which a launch check sets on macOS (scripts/launchHome.mjs
 * launchEnv). LaunchServices keeps that choice in the account's own preferences
 * (~/Library/Preferences/com.apple.LaunchServices/com.apple.launchservices.secure.plist) whatever
 * $HOME says, so a check of a throwaway build pointed the person's links at it (measured on a Mac).
 */
export const registersUrlScheme = ({ packaged, env = process.env }) => packaged && env.OPEN_BOTS_DESKTOP_NO_URL_SCHEME !== "1";

/** The web app path a link opens, or null when it is not one of ours. */
export function deepLinkPath(url, scheme) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== `${scheme}:`) return null;
  // `openbots://bot/ana`: the host is the kind. `openbots:bot/ana` has none; both work.
  const parts = [parsed.host, ...parsed.pathname.split("/")].filter((part) => part !== "").map(decode);
  if (parts.some((part) => part === null)) return null;
  const [kind = "", ...rest] = parts;
  const build = Object.hasOwn(KINDS, kind) ? KINDS[kind] : null;
  return build === null ? null : build(rest);
}

function decode(part) {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
}

/** The first `<scheme>://` link in a second instance's argv (Windows and Linux pass links there). */
export function deepLinkInArgv(argv, scheme) {
  return argv.find((arg) => typeof arg === "string" && arg.startsWith(`${scheme}:`)) ?? null;
}

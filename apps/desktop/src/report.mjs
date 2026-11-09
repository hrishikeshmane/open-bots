/**
 * The web app's report (`desktop:report`, apps/bot-web/src/lib/desktop.ts `DesktopReport`): is it
 * signed in, which Bot's chat is open and seen, and each Bot's state. The tray, the Dock badge, the
 * notices' clearing and the quick ask's target all read it; nothing else is trusted from the page.
 */
const CONNECTIONS = new Set(["no-server", "no-control", "loading", "ready", "error"]);
const STATUSES = new Set(["needs-you", "error", "unread", "working", "idle"]);
const MAX_BOTS = 500;

const text = (value, max) => (typeof value === "string" && value !== "" ? value.slice(0, max) : null);

function parseBot(value) {
  const slug = text(value?.slug, 200);
  if (slug === null || !STATUSES.has(value.status)) return null;
  return { slug, name: text(value.name, 120) ?? slug, status: value.status, unread: value.unread === true, primary: value.primary === true };
}

/** A checked report, or null when it isn't one. */
export function parseReport(value) {
  if (value === null || typeof value !== "object" || !CONNECTIONS.has(value.connection) || !Array.isArray(value.bots)) return null;
  return {
    connection: value.connection,
    openSlug: text(value.openSlug, 200),
    watching: value.watching === true,
    bots: value.bots.slice(0, MAX_BOTS).map(parseBot).filter((bot) => bot !== null),
  };
}

/** Who a quick ask goes to: the last Bot you chatted with, else the primary Bot, else the first. */
export function quickAskTarget(bots, lastSlug) {
  const bot = bots.find((entry) => entry.slug === lastSlug) ?? bots.find((entry) => entry.primary) ?? bots[0] ?? null;
  return bot === null ? null : { slug: bot.slug, name: bot.name };
}

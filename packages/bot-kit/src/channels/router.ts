/**
 * Which Bot answers a channel (docs/hld/channels.md §2.4, M2): one bound Bot per surface (the
 * Bot chosen at connect), plus the Bots the owner made reachable from it in the app. A message that
 * is exactly `switch to <name>` (or `/bot <name>`) moves the surface's pointer among those; `/bot`
 * alone lists them. A plain `switch to <something>` that names none of the owner's Bots is an
 * ordinary message ("switch to the staging branch" reaches the Bot as M1 delivered it). It is not an access change: the reachable list is set in the app only, a switch
 * to anything else is refused with the names that work, and the binding is per surface (Slack and
 * Telegram each have their own). One line confirms a switch. Pure.
 */

/** `slash`: it was `/bot <name>` (a command, always answered), not the plain `switch to <name>` (which is only the router's when it names a Bot). */
export type RouterCommand = { readonly kind: "switch"; readonly name: string; readonly slash: boolean } | { readonly kind: "list" } | null;

/** The router command a message is, or null: `switch to Ana`, `Switch to "Research Analyst".`, `/bot ana`, `/bot`. */
export function routerCommand(text: string): RouterCommand {
  const switched = /^\s*switch\s+to\s+(.{1,80}?)\s*[.!]?\s*$/isu.exec(text);
  if (switched) return { kind: "switch", name: switched[1]!, slash: false };
  const slash = /^\s*\/bots?(?:@[A-Za-z0-9_]{3,64})?(?:\s+(.{1,80}?))?\s*$/isu.exec(text);
  if (slash) return slash[1] === undefined || slash[1].trim() === "" ? { kind: "list" } : { kind: "switch", name: slash[1], slash: true };
  return null;
}

const fold = (value: string) =>
  value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/^[\s"'“”‘’@]+|[\s"'“”‘’.!]+$/gu, "")
    .replace(/\s+/gu, " ");

/** The reachable Bot `name` names (its display name or its slug, any case, quotes and a final dot ignored), else null (none, or two). */
export function findReachableBot<T extends { readonly botId: string; readonly name: string }>(name: string, bots: ReadonlyArray<T>): T | null {
  const matches = matchReachableBots(name, bots);
  return matches.length === 1 ? matches[0]! : null;
}

/** Every Bot `name` names: the slug's (always one), else every display name's (two Bots may share one). */
export function matchReachableBots<T extends { readonly botId: string; readonly name: string }>(name: string, bots: ReadonlyArray<T>): ReadonlyArray<T> {
  const wanted = fold(name);
  if (wanted === "") return [];
  const bySlug = bots.filter((bot) => fold(bot.botId) === wanted);
  if (bySlug.length > 0) return bySlug.slice(0, 1);
  return bots.filter((bot) => fold(bot.name) === wanted);
}

/** The lines the router posts (OpenBots' own words, never a Bot's). */
export const ROUTER_LINES = Object.freeze({
  switched: (bot: string) => `Now talking to ${bot}.`,
  already: (bot: string) => `You're already talking to ${bot}.`,
  unknown: (asked: string, names: ReadonlyArray<string>) => `I can't switch to ${asked.trim().slice(0, 60)} here. You can switch to: ${names.join(", ")}.`,
  list: (current: string, names: ReadonlyArray<string>) => `You're talking to ${current}. Send "switch to <name>" to talk to: ${names.join(", ")}.`,
  only: (current: string) => `You're talking to ${current}. To reach your other Bots here, add them in the app (Settings › Notifications › Channels).`,
  none: "No Bot is chosen for this chat yet: choose one in the app (Settings › Notifications › Channels).",
  ambiguous: (asked: string, slugs: ReadonlyArray<string>) => `More than one of your Bots is called ${asked.trim().slice(0, 60)}. Switch by name: ${slugs.map((slug) => `switch to ${slug}`).join(" or ")}.`,
  switchedAfter: (bot: string, busy: string) => `Now talking to ${bot}, after ${busy} finishes.`,
  back: (left: string, bot: string, waiting: number) =>
    `${left} isn't here any more; you're talking to ${bot}.${waiting > 0 ? ` ${waiting === 1 ? "The message you sent it waits" : `The ${waiting} messages you sent it wait`} in the app (Settings › Notifications › Channels).` : ""}`,
});

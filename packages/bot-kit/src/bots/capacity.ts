/**
 * How many Bots OpenBots can keep apart on one computer, in a person's words. The launcher refuses
 * a Bot past it (409 with a `code`, apps/openbots/src/control/botsSettings.mjs assertRoomForBot),
 * and locks every Bot down (no tools) when the Bots' safety settings would be larger than Claude
 * reads; the app chooses its words by the code, never by the status alone.
 */

/** The create's refusal codes: `bots_limit` (the most Bots, MAX_BOTS), `sandbox_limit` (the settings' size). */
export type CreateRefusalCode = "bots_limit" | "sandbox_limit";

/** A create the launcher refused for room (either code): its words carry the way to delete a Bot. */
export function isCreateRefusalCode(code: string | null | undefined): code is CreateRefusalCode {
  return code === "bots_limit" || code === "sandbox_limit";
}

/** The words for a create the launcher refused for room, or null for any other code. */
export function createRefusalWords(code: string | null | undefined): string | null {
  switch (code) {
    case "bots_limit":
      return "You have as many Bots as OpenBots can keep safely apart on this computer. Delete a Bot you no longer use, then try again.";
    case "sandbox_limit":
      return "OpenBots can't keep another Bot safely apart on this computer: their safety settings would grow past what Claude can read. Delete a Bot you no longer use, then try again.";
    default:
      return null;
  }
}

/** The lock-down's name wherever setup is named: the setup screen's title, the sidebar's and Home's row. */
export const LOCKED_DOWN_TITLE = "Too many Bots to keep apart";

/** Readiness (the sandbox row) and a Bot's chat, while every Bot is locked down. */
export const LOCKED_DOWN_SUMMARY = "Bots can't use their tools: there are more Bots than OpenBots can keep safely apart on this computer.";
export const LOCKED_DOWN_HINT = "Delete Bots or group chats you no longer use. Your Bots work again by themselves once there are few enough.";

/** The readiness check that says every Bot is locked down (the sandbox row with the lock-down's words). */
export function isLockedDownCheck(check: { readonly id: string; readonly summary: string }): boolean {
  return check.id === "sandbox" && check.summary === LOCKED_DOWN_SUMMARY;
}

/**
 * The Bot the lock-down's "Delete a Bot you don't use" opens (its Delete dialog, which names it and
 * asks first): the one used least recently, a Bot never used before any other, and never the
 * primary Bot. `usedAt`: its home chat's last activity (epoch ms), null when there is none. Null
 * when no Bot but the primary one is left.
 */
export function leastUsedBot(bots: ReadonlyArray<{ readonly slug: string; readonly usedAt: number | null }>, primary: string | null): string | null {
  let pick: { readonly slug: string; readonly usedAt: number | null } | null = null;
  for (const bot of bots) {
    if (bot.slug === primary) continue;
    const at = bot.usedAt ?? -Infinity;
    const best = pick === null ? null : (pick.usedAt ?? -Infinity);
    if (pick === null || at < best! || (at === best && bot.slug < pick.slug)) pick = bot;
  }
  return pick?.slug ?? null;
}

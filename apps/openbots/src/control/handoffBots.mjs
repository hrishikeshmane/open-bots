// Who a handoff can name: the Bots that may send or receive (a stored state with its project, home
// chat and identity), their display names, and the sender's pair rule toward a target. Plain reads of
// the Bot folders and the rules store; no worker state. The handoff worker (handoffWorker.mjs) and
// the room host (roomHost.mjs) both use them.
import * as Bots from "./bots.mjs";
import { HANDOFF_RULE_SCOPE, usableRules } from "./rules.mjs";

/** A Bot's display name: its bot.json `name`, else its project's title, else the slug (bots.mjs, shared with channels). */
export const botName = (paths, botId, fallback = null) => Bots.botDisplayName(paths, botId, fallback);

/** The Bots that may send or receive: a stored state with its project, home chat and identity. */
export function handoffBots(paths, titles = new Map()) {
  return Bots.listBots(paths)
    .bots.filter((bot) => bot.state && typeof bot.state.projectId === "string" && typeof bot.state.homeThreadId === "string")
    .map((bot) => ({
      botId: bot.botId,
      projectId: bot.state.projectId,
      homeThreadId: bot.state.homeThreadId,
      identity: Bots.botIdentityOf(bot.state),
      name: botName(paths, bot.botId, titles.get(bot.state.projectId) ?? null),
    }))
    .filter((bot) => bot.identity !== null);
}

/** The sender's active pair rule for `to` (bound to `to`'s identity now), or null. Broken store: null (the card asks). */
export function pairRule(paths, from, to) {
  const usable = usableRules(paths, from.botId, { identity: from.identity });
  if (!usable.ok) return null;
  return usable.rules.find((rule) => rule.kind === "handoff" && rule.suspended === undefined && rule.match.to === to.botId && rule.match.toIdentity === to.identity && rule.match.scope === HANDOFF_RULE_SCOPE) ?? null;
}

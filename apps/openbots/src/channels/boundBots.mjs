// The Bots a channel may be bound to or switched to (host.mjs, api.mjs, statusLine.mjs): every Bot
// folder's state with its project, home chat and identity.
import * as Bots from "../control/bots.mjs";

const boundable = (bot) => bot.state && typeof bot.state.projectId === "string" && typeof bot.state.homeThreadId === "string";
const channelBot = (paths, bot) => ({ botId: bot.botId, projectId: bot.state.projectId, homeThreadId: bot.state.homeThreadId, identity: Bots.botIdentityOf(bot.state), name: Bots.botDisplayName(paths, bot.botId) });

/** The Bots a channel may be bound to: a stored state with its project, home chat and identity. */
export function channelBots(paths) {
  return Bots.listBots(paths)
    .bots.filter(boundable)
    .map((bot) => channelBot(paths, bot))
    .filter((bot) => bot.identity !== null);
}

const NAMES_PER_TURN = 8;
/**
 * `channelBots`, giving the launcher's one thread back after the Bot list and after every few
 * names (each is a guarded read of a bot.json): what Settings shows, read whenever channels change.
 */
export async function channelBotsInTurns(paths) {
  const listed = (await Bots.listBotsInTurns(paths)).bots.filter(boundable);
  const bots = [];
  for (const [index, bot] of listed.entries()) {
    if (index % NAMES_PER_TURN === 0) await new Promise((resolve) => setImmediate(resolve));
    bots.push(channelBot(paths, bot));
  }
  return bots.filter((bot) => bot.identity !== null);
}

/** Whether a reachable entry still names the Bot the owner added (its identity then; an entry saved without one holds no Bot). */
export const reachableHolds = (config, bot) => typeof config.reachableIdentity?.[bot.botId] === "string" && config.reachableIdentity[bot.botId] === bot.identity;

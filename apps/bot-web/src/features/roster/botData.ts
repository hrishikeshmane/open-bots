/**
 * The roster's one seam to the Bot data: `~/lib/bots` (the Bot directory from F2). Records join
 * T3's projects and home threads, bot.json and the launcher's BotState; pin, hide, section and
 * tag are BotState writes (`updateBotState`, over the revision it read; `{ ok: false }` on
 * failure, never a throw), and so is the primary Bot's star (`setPrimary`, `primarySlugOf`).
 */
export {
  lastBotRecord,
  markBotRead,
  primarySlugOf,
  setPrimary,
  updateBotState,
  useBotDirectory,
  type ActionResult,
  type BotDirectory,
  type BotPlacementPatch,
  type BotRecord,
} from "../../lib/bots";

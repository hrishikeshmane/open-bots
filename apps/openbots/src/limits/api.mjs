// Control API routes for the automatic-work limits (served by server.mjs):
//
//   GET  /v1/limits                 { version, timeZone, day, resetsAt, defaults, worker, bots: [BotLimitsStatus] }
//   PUT  /v1/limits                 { defaults: { runsPerDay?, weightedTokensPerDay?, awayDeclineMinutes? } } → the overview
//   GET  /v1/bots/:botId/limits     BotLimitsStatus & { timeZone, worker }: with `routineCosts` (by routine
//                                   id: lastRunAt, last, average, runs, measured) and `week` (the last
//                                   seven days' routine runs and weighted tokens on the owner's clock)
//   PUT  /v1/bots/:botId/limits     { runsPerDay?: n | null, weightedTokensPerDay?: n | null | "default",
//                                     resume?: true, acknowledge?: true } → the Bot's status
//                                   (404 for a Bot the launcher doesn't know: no stored state)
//   DELETE /v1/bots/:botId/limits  { removed: { config, ledger } }: the Bot was deleted
//
// Entries are kept per slug AND Bot identity (bots.mjs `botIdentity`, as connector archives): a new
// Bot made on a deleted one's slug never inherits its caps, counts or pause.
//
// Statuses: 400 a bad body; 409 resume/acknowledge with nothing paused today, or a resume while
// the cap is still at or below today's count (`code: "still_over_cap"`); 503 a resume when this
// launcher can't reach T3. Shapes: bot-kit `limits` (BotLimitsStatus, LimitsOverview).
import * as Bots from "../control/bots.mjs";
import { GuardError } from "../control/fsguard.mjs";
import { LOCAL_ONLY_MESSAGE } from "../control/scopes.mjs";

/** The routes, given the limits service and the server's JSON body reader. */
export function limitsRoutes({ service, readJson }) {
  return [
    ["GET", ["v1", "limits"], () => service.overview()],
    ["PUT", ["v1", "limits"], async (request) => service.putDefaults(await readJson(request))],
    ["GET", ["v1", "bots", ":bot", "limits"], (_request, params) => {
      Bots.assertBotId(params.bot);
      return service.botStatus(params.bot);
    }],
    ["PUT", ["v1", "bots", ":bot", "limits"], async (request, params, context) => {
      Bots.assertBotId(params.bot);
      const body = await readJson(request);
      // A phone (`limits` scope) keeps a Bot paused or resumes it; the caps are the computer's.
      if (context !== undefined && !context.can("admin")) {
        const keys = body !== null && typeof body === "object" && !Array.isArray(body) ? Object.keys(body) : [];
        if (keys.length !== 1 || !["acknowledge", "resume"].includes(keys[0])) throw new GuardError(403, `${LOCAL_ONLY_MESSAGE} (the caps)`, "local_only");
      }
      return service.putBot(params.bot, body);
    }],
    ["DELETE", ["v1", "bots", ":bot", "limits"], (_request, params) => {
      Bots.assertBotId(params.bot);
      return service.removeBot(params.bot);
    }],
  ];
}

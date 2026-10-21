// Control API routes for event triggers (served by server.mjs; service.mjs does the work):
//
//   GET    /v1/events/sources                                   { configured, sources: [{ app, appId, name }] }:
//                                                               the connected GitHub, Linear and Sentry apps
//   GET    /v1/bots/:bot/events                                 { triggers: [EventTriggerView], worker }
//   PUT    /v1/bots/:bot/events                                 EventRoutineInput → { routineId, trigger }:
//                                                               create (no routineId) or change an event routine
//   DELETE /v1/bots/:bot/events/:routine                        { removed }: the trigger goes (the routine was
//                                                               deleted, or runs on a time now)
//   GET    /v1/bots/:bot/events/:routine/deliveries             { deliveries }: what the routine received (T3's log)
//   GET    /v1/bots/:bot/events/:routine/deliveries/:delivery   { delivery }: one, with the prompt it made
//
// Shapes: bot-kit `events`. Statuses: 400 a bad body; 404 no such Bot, routine or trigger; 409 the
// app isn't connected (`not_connected`), no home chat, too many; 503 no events worker or server here.
// Making or changing one binds automatic work to a Bot, so it stays on the computer (`admin`);
// reading is `read`.
import { GuardError } from "../control/fsguard.mjs";

export const EVENT_ROUTE_SCOPES = Object.freeze({
  "GET /v1/events/sources": "read",
  "GET /v1/bots/:bot/events": "read",
  "PUT /v1/bots/:bot/events": "admin",
  "DELETE /v1/bots/:bot/events/:routine": "admin",
  "GET /v1/bots/:bot/events/:routine/deliveries": "read",
  "GET /v1/bots/:bot/events/:routine/deliveries/:delivery": "read",
});

/** The routes, given the events service (null: none in this process, every route 503) and the body reader. */
export function eventsRoutes({ service, readJson }) {
  const need = () => {
    if (service === null || service === undefined) throw new GuardError(503, "Event routines aren't running in this launcher.", "no_events");
    return service;
  };
  return [
    ["GET", ["v1", "events", "sources"], () => need().sources()],
    ["GET", ["v1", "bots", ":bot", "events"], (_request, params) => need().list(params.bot)],
    ["PUT", ["v1", "bots", ":bot", "events"], async (request, params) => need().save(params.bot, await readJson(request))],
    ["DELETE", ["v1", "bots", ":bot", "events", ":routine"], (_request, params) => need().remove(params.bot, params.routine)],
    ["GET", ["v1", "bots", ":bot", "events", ":routine", "deliveries"], (_request, params) => need().deliveries(params.bot, params.routine)],
    ["GET", ["v1", "bots", ":bot", "events", ":routine", "deliveries", ":delivery"], (_request, params) => need().delivery(params.bot, params.routine, params.delivery)],
  ];
}

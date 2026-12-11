// Control API routes for the morning brief and check-ins (served by server.mjs; service.mjs does the work):
//
//   GET  /v1/proactive         ProactiveView: the switches, the day window, who speaks, today, the routines and their cost
//   PUT  /v1/proactive         { brief?, checkIns? } → ProactiveView. Turning one on makes (or turns back on) its routine
//                              on the primary Bot and needs the computer (`admin`); a phone may turn them off.
//   POST /v1/proactive/look    { at? } → { wait, sent, error }: one look now. `at` (ISO) is honoured on a dev launcher
//                              only: QA's controllable clock.
//
// Shapes: bot-kit `proactive`. Statuses: 400 a bad body; 403 a phone turning one on, or `at` on a prod launcher;
// 409 no primary Bot (`no_primary`); 500 a damaged state file; 503 no worker or server here.
import { GuardError } from "../control/fsguard.mjs";

export const PROACTIVE_ROUTE_SCOPES = Object.freeze({
  "GET /v1/proactive": "read",
  // A phone may make OpenBots quieter (both off), never louder: the handler checks.
  "PUT /v1/proactive": "limits",
  "POST /v1/proactive/look": "admin",
});

/** The routes, given the proactive service (null: none in this process, every route 503), the body reader and whether this is a dev launcher. */
export function proactiveRoutes({ service, readJson, dev = false }) {
  const need = () => {
    if (service === null || service === undefined) throw new GuardError(503, "The morning brief isn't running in this launcher.", "no_proactive");
    return service;
  };
  return [
    ["GET", ["v1", "proactive"], () => need().view()],
    ["PUT", ["v1", "proactive"], async (request, _params, context) => need().setSwitches(await readJson(request), { canWiden: context === undefined || context.can("admin") })],
    ["POST", ["v1", "proactive", "look"], async (request) => {
      const body = (await readJson(request)) ?? {};
      if (body === null || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some((key) => key !== "at")) throw new GuardError(400, "Send {} or { at }.");
      if (body.at !== undefined) {
        if (!dev) throw new GuardError(403, "A look at another time is for a dev launcher only.", "dev_only");
        if (typeof body.at !== "string" || !Number.isFinite(Date.parse(body.at))) throw new GuardError(400, "at must be an ISO time.");
      }
      return need().cycle(body.at === undefined ? {} : { at: Date.parse(body.at) });
    }],
  ];
}

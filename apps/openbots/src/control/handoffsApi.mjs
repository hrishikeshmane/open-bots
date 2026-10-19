// Control API routes for handoffs (served by server.mjs; docs/hld/handoffs-rooms.md §2.12). The
// browser names a record and a tap; the worker (handoffWorker.mjs) does the rest, and the ledger
// is the only source of what the cards say.
//
//   GET  /v1/handoffs?bot=<slug>          { status, problem, records, settings, timeZone }: a Bot's handoffs, sent and received
//   GET  /v1/handoffs?open=1[&bot=<slug>] the same, only the open ones, of every Bot (the roster's and the badge's one read) or of one
//   POST /v1/handoffs/:id/send {always?}  the owner's tap: Send once, or Always allow (the pair's rule, this direction, owner-started chains)
//   POST /v1/handoffs/:id/decline         Don't send (a waiting handoff) / Keep here (a waiting answer)
//   POST /v1/handoffs/:id/answer          send the waiting answer back
//   POST /v1/handoffs/:id/stop            Stop (before delivery: dropped; after: the target's run is interrupted)
//   GET  /v1/handoffs/settings, PUT …     the pause switch and the daily caps (GET: and `ledgerWarning`, ledgerNearLimit)
//   POST /v1/handoffs/pause               Stop all (and a roster Stop): pause until the owner turns handoffs back on;
//                                         { stopRuns: true } (Stop all): every run in a handoff's chat is interrupted too
//
// Phone scopes (scopes.mjs): reading is `read` (a phone shows peer bubbles and cards from the
// ledger, and fails closed without it); every tap is `admin` in phase 1 (computer only). Pausing
// only narrows (nothing is delivered until the computer turns it back on), so a phone's Stop all
// may (`limits`, like pausing a Bot's automatic work).
// 503 while the ledger can't be read or the worker is off; 409 when a tap doesn't apply now.
import * as Bots from "./bots.mjs";
import { GuardError } from "./fsguard.mjs";

const RECORD_ID = /^ho_[0-9a-f]{16}$/;

export function handoffsRoutes({ worker, readJson }) {
  const needWorker = () => {
    if (worker === null) throw new GuardError(503, "handoffs are off in this launcher");
    return worker;
  };
  const recordId = (value) => {
    if (typeof value !== "string" || !RECORD_ID.test(value)) throw new GuardError(400, "not a handoff id");
    return value;
  };
  const guarded = async (call) => {
    try {
      return await call();
    } catch (error) {
      if (error instanceof GuardError) throw error;
      if (typeof error?.status === "number") throw new GuardError(error.status, String(error.message ?? error));
      throw error;
    }
  };
  return [
    ["GET", ["v1", "handoffs"], (request) => {
      const query = new URL(request.url, "http://127.0.0.1").searchParams;
      const open = query.get("open");
      if (open !== null && open !== "1") throw new GuardError(400, "open: 1, or leave it out");
      const bot = query.get("bot");
      // Every Bot's records, the open ones only (the roster's one read); one Bot's, all or the open ones.
      if (bot === null && open === "1") return guarded(() => needWorker().list(null, { open: true }));
      Bots.assertBotId(bot);
      return guarded(() => needWorker().list(bot, { open: open === "1" }));
    }],
    ["GET", ["v1", "handoffs", "settings"], async () => ({ settings: await guarded(() => needWorker().settings()), ledgerWarning: (await guarded(() => needWorker().ledgerWarning?.())) ?? null })],
    ["PUT", ["v1", "handoffs", "settings"], async (request) => {
      const body = await readJson(request);
      if (body === null || typeof body !== "object" || Array.isArray(body)) throw new GuardError(400, "a JSON object: { paused?, caps? }");
      const extra = Object.keys(body).filter((key) => key !== "paused" && key !== "caps");
      if (extra.length > 0) throw new GuardError(400, `unknown field ${extra[0]}`);
      if (body.paused !== undefined && typeof body.paused !== "boolean") throw new GuardError(400, "paused: true or false");
      if (body.caps !== undefined) {
        if (body.caps === null || typeof body.caps !== "object" || Array.isArray(body.caps)) throw new GuardError(400, "caps: { sentPerBot?, receivedPerBot?, perPair? }");
        for (const [key, value] of Object.entries(body.caps)) {
          if (!["sentPerBot", "receivedPerBot", "perPair"].includes(key)) throw new GuardError(400, `unknown cap ${key}`);
          if (!Number.isInteger(value) || value < 1 || value > 50) throw new GuardError(400, `${key}: a whole number from 1 to 50`);
        }
      }
      return { settings: await guarded(() => needWorker().saveSettings(body)) };
    }],
    ["POST", ["v1", "handoffs", "pause"], async (request) => {
      const body = await readJson(request);
      const stopRuns = body !== null && typeof body === "object" && body.stopRuns === true;
      if (!stopRuns) return { settings: await guarded(() => needWorker().pause()) };
      return guarded(() => needWorker().pause({ stopRuns: true }));
    }],
    ["POST", ["v1", "handoffs", ":id", "send"], async (request, params) => {
      const body = await readJson(request);
      if (body?.always !== undefined && typeof body.always !== "boolean") throw new GuardError(400, "always: true or false");
      return guarded(() => needWorker().tapSend(recordId(params.id), { always: body?.always === true }));
    }],
    ["POST", ["v1", "handoffs", ":id", "decline"], async (_request, params) => ({ record: await guarded(() => needWorker().tapDecline(recordId(params.id))) })],
    ["POST", ["v1", "handoffs", ":id", "answer"], async (_request, params) => ({ record: await guarded(() => needWorker().tapAnswer(recordId(params.id))) })],
    ["POST", ["v1", "handoffs", ":id", "stop"], async (_request, params) => ({ record: await guarded(() => needWorker().tapStop(recordId(params.id))) })],
  ];
}

/** Their phone scopes (spread into scopes.mjs ROUTE_SCOPES). */
export const HANDOFF_ROUTE_SCOPES = Object.freeze({
  "GET /v1/handoffs": "read",
  "GET /v1/handoffs/settings": "read",
  "PUT /v1/handoffs/settings": "admin",
  "POST /v1/handoffs/pause": "limits",
  "POST /v1/handoffs/:id/send": "admin",
  "POST /v1/handoffs/:id/decline": "admin",
  "POST /v1/handoffs/:id/answer": "admin",
  "POST /v1/handoffs/:id/stop": "admin",
});

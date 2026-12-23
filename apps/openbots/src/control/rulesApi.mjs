// Control API routes for saved approval rules (served by server.mjs; docs/hld/saved-rules.md,
// Fable round 1). Rules are created only from a card the launcher reads from T3 itself: the
// browser names the card, never the rule.
//
//   GET    /v1/bots/:bot/rules                      { status, problem, rules } (the Rules page)
//   POST   /v1/bots/:bot/rules/check {threadId, requestId}   { offered, kind, summary, exact, next, saved, tool, note, reason, leadsTo? }: may this card be "Always allow"? (`tool`: for a web card, the tool Claude's own record names, WebFetch or WebSearch, which T3 shows alike; else null) (`exact`: the bytes it would match; `next`: it can't be answered any more (its session ended, or T3 closed it with nobody's answer: a Stop, a restart), the offer is "Allow next time"; `saved`: an Allow next time whose rule is already saved and active; `note`: why this tool and place never get a rule, for the card to say)
//   POST   /v1/bots/:bot/rules {threadId, requestId, exact, nextTime?}  "Always allow": the rule from the card, and Allow once for the card (`exact`: the bytes the card showed; 409 unless they are the rule's now); `nextTime: true` for a card whose session ended: the rule only
//                                                    `place` given (as below): an edit's Allow once takes the folder's turn, `allowed` says how it went
//   DELETE /v1/bots/:bot/rules/:rule                 revoke (audited)
//   POST   /v1/bots/:bot/allow-edit {threadId, requestId, place, session?, waitMs?}   a person's Allow of an edit, sent once no command
//                                                    runs in the Bot's folder (handAllows.mjs): { state, command?, place?, session?, reason? };
//                                                    `place`: where the card said the file really goes (`leadsTo`), else null
//   GET    /v1/bots/:bot/edit-grant?thread=<id>      { granted, allowed, waiting }: "Allow edits this session" in that chat
//   DELETE /v1/bots/:bot/edit-grant?thread=<id>      takes it back: { ended }
//   POST   /v1/bots/:bot/rules/:rule/suspend {requestId?, reason}   e.g. the user's Deny lost the race to the rule
//   POST   /v1/bots/:bot/rules/:rule/resume
//   GET    /v1/bots/:bot/rules/uses?thread=<id>      [{ ruleId, requestId, summary, at }]: the feed's "Allowed by rule"
//   GET    /v1/bots/:bot/rules/closers?thread=<id>   { closers: { [requestId]: "away" | "rule" | "terminal" } } (closers.mjs): the
//                                                    feed's "Declined while you were away", not the owner's "Denied"
//   GET    /v1/permissions                          { defaultLevel, bots: { [slug]: level } } (permissions.mjs; Settings › Permissions)
//   PUT    /v1/permissions {defaultLevel} | {bot, level}   the default, or one Bot's own level (`level: null`: back on the default)
//   POST   /v1/rules/claims {threadId, requestId, owner}     { claimed, holder }: a card on screen ("user") or a tab's edit grant ("grant"),
//                                                    on the computer or a phone (its device token: `approve` scope; its claims are its own)
//   DELETE /v1/rules/claims {threadId, requestId, owner}
//
// A computer confirm card (`mcp__computer__preview_confirm`) to open a site checks as `kind:
// "browser-site"`, summary `Use <site> in the browser` ("Allow for this site"); a send or a click
// checks with its `note` (never a rule). Creating it answers the card Allow once, so the replay runs.
//
// 404: not a thread of this Bot; 409: the card does not qualify, a broken store or altered audit;
// 503: the launcher is not connected to T3 yet.
import * as Bots from "./bots.mjs";
import { GuardError } from "./fsguard.mjs";
import { closersOf } from "./closers.mjs";
import { readRules, resumeRule, revokeRule, ruleUses, suspendRule, usableRules } from "./rules.mjs";
import { levelUses, readPermissions, updatePermissions } from "./permissions.mjs";

/** A T3 thread or request id (runtime request ids carry %-escaped native refs and run past 300 characters). */
const SAFE_ID = /^[A-Za-z0-9:_.%-]{1,1024}$/;
const RULE_ID = /^r_[0-9a-f]{16}$/;

const ids = (body) => {
  const threadId = body?.threadId;
  const requestId = body?.requestId;
  if (typeof threadId !== "string" || !SAFE_ID.test(threadId) || typeof requestId !== "string" || !SAFE_ID.test(requestId)) throw new GuardError(400, "threadId and requestId: the card's ids");
  return { threadId, requestId };
};

/** The longest one request waits for a command to end: the caller asks again, so an Allow never outlives who gave it by more. */
export const MAX_ALLOW_WAIT_MS = 10_000;

/** An Allow's options from the request that brings it (handAllows.mjs `allow`). */
const allowOptions = (request, body, context) => {
  const { place, session, waitMs = 0 } = body;
  if (place !== null && (typeof place !== "string" || place === "" || place.length > 4096)) throw new GuardError(400, "place: where the card said the file goes, or null");
  if (session !== undefined && typeof session !== "boolean") throw new GuardError(400, "session: true for every later edit of this session");
  if (!Number.isFinite(waitMs) || waitMs < 0) throw new GuardError(400, "waitMs: how long to wait for a command to end");
  return {
    place,
    session: session === true,
    waitMs: Math.min(waitMs, MAX_ALLOW_WAIT_MS),
    by: context?.deviceId ?? "computer",
    ...(context?.alive === undefined ? {} : { alive: context.alive }),
    left: () => request.socket?.destroyed === true,
  };
};

/** The chat an edit-grant route is about. */
const grantThread = (request, params) => {
  Bots.assertBotId(params.bot);
  const thread = new URL(request.url, "http://127.0.0.1").searchParams.get("thread");
  if (thread === null || !SAFE_ID.test(thread)) throw new GuardError(400, "thread: a thread id"); // thread-copy-ok: names the API's own `thread` parameter
  return thread;
};

/** The routes, given the answerer (null: rules are inspected but nothing reads T3), the claims and the body reader. */
export function rulesRoutes({ paths, answerer, claims, readJson }) {
  const identityOf = (botId) => {
    Bots.assertBotId(botId);
    const identity = Bots.botIdentity(paths, botId);
    if (identity === null) throw new GuardError(404, `no stored state for Bot "${botId}"`);
    return identity;
  };
  const ruleId = (value) => {
    if (typeof value !== "string" || !RULE_ID.test(value)) throw new GuardError(400, "not a rule id");
    return value;
  };
  const fromAnswerer = async (call) => {
    if (answerer === null) throw new GuardError(503, "saved rules are off in this launcher");
    const result = await call();
    if (!result.ok) throw new GuardError(result.status ?? 409, result.reason);
    return result;
  };
  return [
    ["GET", ["v1", "bots", ":bot", "rules"], (_request, params) => {
      const identity = identityOf(params.bot);
      const usable = usableRules(paths, params.bot, { identity });
      const store = readRules(paths, params.bot, { identity });
      return { status: usable.ok ? "ok" : "broken", problem: usable.ok ? null : usable.reason, rules: store.status === "ok" ? store.rules : [] };
    }],
    ["POST", ["v1", "bots", ":bot", "rules", "check"], async (request, params) => {
      const identity = identityOf(params.bot);
      const { threadId, requestId } = ids(await readJson(request));
      // Said of every edit card, one that never gets a rule too.
      const place = answerer === null ? null : await answerer.leadsTo(params.bot, threadId, requestId).catch(() => null);
      const leads = place === null ? {} : { leadsTo: place };
      const none = (reason, next = false, note = null, kind = null, tool = null) => ({ offered: false, kind, summary: null, exact: null, next, saved: false, tool, note, reason, ...leads });
      if (answerer === null) return none("saved rules are off in this launcher");
      const seen = await answerer.inspect(params.bot, threadId, requestId, { forOffer: true });
      if (!seen.ok) return none(seen.reason);
      // `next`: the card's session ended, so the offer is "Allow next time" (the rule, nothing answered).
      const next = seen.closed === true;
      // A refusal no later card of this tool and place can change (a channel, a DM, an outside address…): the card says why.
      // A web card says which tool Claude recorded (a WebSearch reads like a WebFetch in T3): the card's title.
      const tool = typeof seen.card.tool === "string" ? seen.card.tool : null;
      if (!seen.qualified.ok) return none(seen.qualified.reason, next, seen.qualified.standing === true ? seen.qualified.reason : null, seen.card.ok ? seen.card.kind : null, tool);
      // An ended card stays on screen: once its rule is saved (active, in a store whose audit
      // verifies: one that answers), the card says so instead of offering it again.
      const usable = next ? usableRules(paths, params.bot, { identity }) : null;
      const saved = usable?.ok === true && usable.rules.some((rule) => rule.kind === seen.qualified.kind && rule.suspended === undefined && JSON.stringify(rule.match) === JSON.stringify(seen.qualified.match));
      return { offered: true, kind: seen.qualified.kind, summary: seen.qualified.summary, exact: seen.qualified.exact, next, saved, tool, note: null, reason: null, ...leads };
    }],
    ["POST", ["v1", "bots", ":bot", "allow-edit"], async (request, params, context) => {
      Bots.assertBotId(params.bot);
      const body = await readJson(request);
      const { threadId, requestId } = ids(body);
      const options = allowOptions(request, body, context);
      return answerer === null ? { state: "unavailable" } : answerer.handAllows.allow(params.bot, threadId, requestId, options);
    }],
    ["GET", ["v1", "bots", ":bot", "edit-grant"], (request, params) => {
      const thread = grantThread(request, params);
      return answerer === null ? { granted: null, allowed: {}, waiting: {} } : answerer.handAllows.session(params.bot, thread);
    }],
    ["DELETE", ["v1", "bots", ":bot", "edit-grant"], (request, params) => ({ ended: answerer?.handAllows.revoke(params.bot, grantThread(request, params)) === true })],
    ["POST", ["v1", "bots", ":bot", "rules"], async (request, params, context) => {
      identityOf(params.bot);
      const body = await readJson(request);
      const { threadId, requestId } = ids(body);
      if (typeof body?.exact !== "string" || body.exact.length > 4096) throw new GuardError(400, "exact: the bytes the card showed");
      if (body?.nextTime !== undefined && typeof body.nextTime !== "boolean") throw new GuardError(400, "nextTime: true for a card whose session ended");
      const created = await fromAnswerer(() => answerer.createFromCard(params.bot, threadId, requestId, { exact: body.exact, nextTime: body?.nextTime === true, turn: body.place === undefined ? null : { ...allowOptions(request, body, context), session: false } }));
      return { rule: created.rule, existing: created.existing, answered: created.answered, summary: created.summary, ...(created.allowed === undefined ? {} : { allowed: created.allowed }) };
    }],
    ["DELETE", ["v1", "bots", ":bot", "rules", ":rule"], (_request, params) => {
      revokeRule(paths, params.bot, { identity: identityOf(params.bot), ruleId: ruleId(params.rule) });
      return { revoked: true };
    }],
    ["POST", ["v1", "bots", ":bot", "rules", ":rule", "suspend"], async (request, params) => {
      const body = await readJson(request);
      const reason = body?.reason === "deny-race" ? "deny-race" : "paused";
      const requestId = typeof body?.requestId === "string" && SAFE_ID.test(body.requestId) ? body.requestId : null;
      return { rule: suspendRule(paths, params.bot, { identity: identityOf(params.bot), ruleId: ruleId(params.rule), reason, requestId }) };
    }],
    ["POST", ["v1", "bots", ":bot", "rules", ":rule", "resume"], (_request, params) => ({ rule: resumeRule(paths, params.bot, { identity: identityOf(params.bot), ruleId: ruleId(params.rule) }) })],
    ["GET", ["v1", "bots", ":bot", "rules", "uses"], (request, params) => {
      Bots.assertBotId(params.bot);
      const thread = new URL(request.url, "http://127.0.0.1").searchParams.get("thread");
      if (thread !== null && !SAFE_ID.test(thread)) throw new GuardError(400, "thread: a thread id"); // thread-copy-ok: names the API's own `thread` parameter (scripts and bot-web send it)
      // A level's answers read like a rule's (`ruleId: "level:<level>"`): the feed's "Allowed" line.
      const uses = [...ruleUses(paths, params.bot, { threadId: thread }), ...levelUses(paths, params.bot, { threadId: thread })].sort((a, b) => String(a.at).localeCompare(String(b.at)));
      return { uses };
    }],
    ["GET", ["v1", "bots", ":bot", "rules", "closers"], (request, params) => {
      Bots.assertBotId(params.bot);
      const thread = new URL(request.url, "http://127.0.0.1").searchParams.get("thread");
      if (thread === null || !SAFE_ID.test(thread)) throw new GuardError(400, "thread: a thread id"); // thread-copy-ok: names the API's own `thread` parameter (bot-web sends it)
      return { closers: closersOf(paths, params.bot, thread) };
    }],
    ["GET", ["v1", "permissions"], () => readPermissions(paths)],
    ["PUT", ["v1", "permissions"], async (request) => {
      const body = await readJson(request);
      if (body?.bot !== undefined) return updatePermissions(paths, { bot: body.bot, level: body.level === undefined ? null : body.level });
      return updatePermissions(paths, { defaultLevel: body?.defaultLevel });
    }],
    // `by`: the computer, or the phone (its device id; phase C): a phone's claims are its own.
    ["POST", ["v1", "rules", "claims"], async (request, _params, context) => {
      const body = await readJson(request);
      const { threadId, requestId } = ids(body);
      const owner = body?.owner === "grant" ? "grant" : body?.owner === "user" ? "user" : null;
      if (owner === null) throw new GuardError(400, 'owner: "user" or "grant"');
      return { claimed: claims.claim(threadId, requestId, owner, { by: context?.deviceId ?? "computer" }), holder: claims.holder(threadId, requestId) };
    }],
    ["DELETE", ["v1", "rules", "claims"], async (request, _params, context) => {
      const body = await readJson(request);
      const { threadId, requestId } = ids(body);
      const owner = body?.owner === "grant" ? "grant" : body?.owner === "user" ? "user" : null;
      if (owner === null) throw new GuardError(400, 'owner: "user" or "grant"');
      claims.release(threadId, requestId, owner, { by: context?.deviceId ?? "computer" });
      return { released: true };
    }],
  ];
}

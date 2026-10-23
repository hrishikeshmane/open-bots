// Control API routes for channels (docs/hld/channels.md §5.1; served by control/server.mjs; the
// service and host do the work):
//
//   GET    /v1/channels                              { surfaces: [SlackView], whatsapp }
//   GET    /v1/channels/:surface/manifest?profile=&name=   { profile, manifest, json, createUrl }
//   PUT    /v1/channels/:surface/tokens              { appToken, botToken } → SlackView (checked with Slack first)
//   PUT    /v1/channels/:surface                     { enabled?, botId?, profile?, notify?, session?, disclaimer?, transitAccepted? }
//   POST   /v1/channels/:surface/pairing             {} → { code, expiresAt }: a new code
//   GET    /v1/channels/:surface/pairing             the pairing (its code on this computer only)
//   POST   /v1/channels/:surface/pairing/confirm     { userId } → SlackView: the candidate becomes the owner
//   DELETE /v1/channels/:surface/pairing             cancel
//   POST   /v1/channels/:surface/session             { link? } → { armed, released }: re-arm
//   POST   /v1/channels/:surface/test                {} → { queued }
//   POST   /v1/channels/:surface/takeover            {} → SlackView ("Use this computer")
//   DELETE /v1/channels/:surface                     { revoked, wiped, steps }: Disconnect
//   GET    /v1/channels/:surface/messages?bot=       { threadId, messages }: the "via Slack" bubbles
//
// No route returns a token (fingerprints only). Phones may read and re-arm, nothing else
// (CHANNEL_ROUTE_SCOPES); re-arming without a link only from this computer. Every route is in the
// §4.1 route-completeness table (test/channels-routes.test.mjs): none of them, and nothing the
// channel path reaches, answers a card, makes a rule or grant, or touches a routine or handoff.
import { GuardError } from "../control/fsguard.mjs";
import { appendManagedLine } from "./audit.mjs";
import { fingerprint, hasTokens, readChannelsConfig, saveSlackTokens, SURFACES, writeChannelsConfig } from "./config.mjs";
import { channelBots } from "./host.mjs";
import { loadChannelsKit } from "./kit.mjs";
import { cancelPairing, confirmPairing, pairingFor, startPairing } from "./pairing.mjs";
import { ownerOf } from "./principals.mjs";
import { armSession, checkLink, sessionFor, spendLink } from "./session.mjs";
import { validateSlackTokens } from "./slack.mjs";

export const CHANNEL_ROUTE_SCOPES = Object.freeze({
  "GET /v1/channels": "read",
  "GET /v1/channels/:surface/manifest": "read",
  "PUT /v1/channels/:surface/tokens": "admin",
  "PUT /v1/channels/:surface": "admin",
  "POST /v1/channels/:surface/pairing": "admin",
  "GET /v1/channels/:surface/pairing": "admin",
  "POST /v1/channels/:surface/pairing/confirm": "admin",
  "DELETE /v1/channels/:surface/pairing": "admin",
  // A phone that holds a device token may re-arm (with the link the channel posted): it adds no access.
  "POST /v1/channels/:surface/session": "approve",
  // What waited while the session was off, listed before the owner sends or discards it (same rule as the re-arm).
  "GET /v1/channels/:surface/held": "approve",
  "POST /v1/channels/:surface/test": "admin",
  "POST /v1/channels/:surface/takeover": "admin",
  "DELETE /v1/channels/:surface": "admin",
  "GET /v1/channels/:surface/messages": "read",
});

const WHATSAPP = Object.freeze({ available: false, reason: "WhatsApp doesn't allow personal AI assistants." });
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function assertSurface(surface) {
  if (!SURFACES.includes(surface)) throw new GuardError(404, surface === "telegram" ? "Telegram is coming next." : "no such channel", "no_surface");
  return surface;
}

/** What Settings shows for Slack (never a token). */
export async function slackView(paths, service, { nowMs = Date.now() } = {}) {
  const config = (await readChannelsConfig(paths)).surfaces.slack;
  const owner = ownerOf(paths, "slack");
  const bots = channelBots(paths);
  const bot = config.botId === null ? null : (bots.find((candidate) => candidate.botId === config.botId) ?? null);
  const session = await sessionFor(paths, "slack", owner, config.session, nowMs);
  const hostStatus = service?.host?.status?.() ?? { held: 0, counts: { dropped: 0, delivered: 0, repliedToday: 0 } };
  const chat = service?.host?.channelChats?.().find((entry) => entry.surface === "slack") ?? null;
  const problems = [];
  if (config.botId !== null && bot === null) problems.push("The Bot this DM talked to is gone. Choose another.");
  if (config.enabled && owner === null) problems.push("Pair with your Slack account to start.");
  const gateway = service?.status?.() ?? { state: "off", detail: null, since: null, other: null };
  return {
    surface: "slack",
    connected: hasTokens(paths, "slack"),
    enabled: config.enabled,
    profile: config.profile,
    tokens: config.fingerprints === null ? null : { app: config.fingerprints.app, bot: config.fingerprints.bot, teamId: config.team?.id ?? null, teamName: config.team?.name ?? null, botUserId: config.botUserId ?? null, appId: config.appId ?? null },
    bot: bot === null ? (config.botId === null ? null : { botId: config.botId, name: config.botId }) : { botId: bot.botId, name: bot.name },
    principal: owner === null ? null : { userId: owner.userId, teamId: owner.teamId, teamName: config.team?.id === owner.teamId ? (config.team?.name ?? null) : null, convId: owner.convId, pairedAt: owner.pairedAt },
    pairing: await pairingFor(paths, "slack", { nowMs }),
    session: { armed: session.armed, reason: session.reason, armedAt: session.armedAt, lastActiveAt: session.lastActiveAt, expiresAt: session.expiresAt, limits: config.session, held: hostStatus.held },
    notify: config.notify,
    disclaimer: config.profile === "locked-down" ? true : config.disclaimer,
    transitAccepted: config.transitAccepted,
    gateway: { state: gateway.state, detail: gateway.detail, since: gateway.since, other: gateway.other ?? null },
    chat: chat === null ? null : { botId: chat.botId, threadId: chat.threadId },
    counts: hostStatus.counts,
    problems,
  };
}

/** The routes, given the channels service (null: none in this process; the reads still answer). */
export function channelsRoutes({ paths, service, readJson, log = () => {}, onChange = () => {} }) {
  const need = () => {
    if (service === null || service === undefined) throw new GuardError(503, "Channels aren't running in this launcher.", "no_channels");
    return service;
  };
  // After any change: the gateway runs or stops, and the notifier re-reads whether this sink is on.
  const reload = async () => {
    try {
      await service?.reload();
      onChange();
    } catch (error) {
      log(`channels: reload failed: ${error?.message ?? error}`);
    }
  };
  const audit = (event, extra = {}) => appendManagedLine(paths, { at: new Date().toISOString(), event, ...extra });
  return [
    ["GET", ["v1", "channels"], async () => ({ surfaces: [await slackView(paths, service)], whatsapp: WHATSAPP })],
    ["GET", ["v1", "channels", ":surface", "manifest"], async (request, params) => {
      assertSurface(params.surface);
      const kit = await loadChannelsKit();
      const query = new URL(request.url, "http://127.0.0.1").searchParams;
      const profile = query.get("profile") ?? "locked-down";
      if (profile !== "locked-down" && profile !== "full") throw new GuardError(400, "profile: locked-down or full");
      const manifest = kit.slackManifest(profile, query.get("name"));
      return { profile, manifest, json: JSON.stringify(manifest, null, 2), createUrl: kit.createAppUrl(manifest) };
    }],
    ["PUT", ["v1", "channels", ":surface", "tokens"], async (request, params) => {
      assertSurface(params.surface);
      const body = await readJson(request);
      if (!isRecord(body) || typeof body.appToken !== "string" || typeof body.botToken !== "string") throw new GuardError(400, "appToken and botToken, both strings");
      const appToken = body.appToken.trim();
      const botToken = body.botToken.trim();
      let checked;
      try {
        checked = await validateSlackTokens({ appToken, botToken }, { slackApi: paths.slackTestService ?? null });
      } catch (error) {
        const code = error?.code === "bad_app_token" || error?.code === "bad_bot_token" ? error.code : "network";
        throw new GuardError(code === "network" ? 502 : 422, code === "bad_app_token" ? "Slack didn't accept the app-level token (xapp-…). Check it has connections:write." : code === "bad_bot_token" ? "Slack didn't accept the bot token (xoxb-…). Install the app, then copy the Bot User OAuth Token." : "Couldn't reach Slack to check the tokens. Try again.", code);
      }
      const save = () => saveSlackTokens(paths, { appToken, botToken, teamId: checked.teamId, teamName: checked.teamName ?? null, botUserId: checked.botUserId ?? null, appId: checked.appId ?? null });
      const before = (await readChannelsConfig(paths)).surfaces.slack.fingerprints;
      const rotated = hasTokens(paths, "slack") && (before?.bot !== fingerprint(botToken) || before?.app !== fingerprint(appToken));
      // New tokens: the running gateway (holding the old ones and their lock) stops, the old bot token
      // is revoked at Slack when it changed, and the gateway starts again on the new pair.
      if (rotated && service?.rotateTokens) await service.rotateTokens(save, { revokeOld: before?.bot !== fingerprint(botToken) });
      else await save();
      audit(rotated ? "tokens-rotated" : "tokens-saved", { teamId: checked.teamId });
      await reload();
      return slackView(paths, service);
    }],
    ["PUT", ["v1", "channels", ":surface"], async (request, params) => {
      assertSurface(params.surface);
      const body = await readJson(request);
      if (!isRecord(body)) throw new GuardError(400, "a JSON object");
      const allowed = new Set(["enabled", "botId", "profile", "notify", "session", "disclaimer", "transitAccepted"]);
      for (const key of Object.keys(body)) if (!allowed.has(key)) throw new GuardError(400, `unknown field ${key}`);
      const kit = await loadChannelsKit();
      const stored = await readChannelsConfig(paths);
      let next = { ...stored.surfaces.slack };
      if (body.profile !== undefined) {
        if (body.profile !== "locked-down" && body.profile !== "full") throw new GuardError(400, "profile: locked-down or full");
        if (body.profile !== next.profile) next = { ...next, profile: body.profile, session: { ...kit.SESSION_DEFAULTS[body.profile] }, disclaimer: true };
      }
      if (body.transitAccepted !== undefined) {
        if (typeof body.transitAccepted !== "boolean") throw new GuardError(400, "transitAccepted: true or false");
        next.transitAccepted = body.transitAccepted;
      }
      if (body.botId !== undefined) {
        if (body.botId === null) next = { ...next, botId: null, botIdentity: null };
        else {
          const bot = channelBots(paths).find((candidate) => candidate.botId === body.botId);
          if (bot === undefined) throw new GuardError(404, "no such Bot", "no_bot");
          next = { ...next, botId: bot.botId, botIdentity: bot.identity };
        }
      }
      if (body.notify !== undefined) {
        if (!isRecord(body.notify)) throw new GuardError(400, "notify: { all?, privacy? }");
        if (body.notify.all !== undefined && typeof body.notify.all !== "boolean") throw new GuardError(400, "notify.all: true or false");
        if (body.notify.privacy !== undefined && !kit.CHANNEL_PRIVACY.includes(body.notify.privacy)) throw new GuardError(400, "notify.privacy: title-only, summary or full");
        next.notify = { ...next.notify, ...body.notify };
      }
      if (body.session !== undefined) {
        if (!isRecord(body.session)) throw new GuardError(400, "session: { idleMs?, maxMs?, never? }");
        const checked = kit.checkSessionLimits(next.session, body.session, next.profile, Number.isInteger(paths.devChannelSessionMinMs) ? { minMs: paths.devChannelSessionMinMs } : {});
        if (!checked.ok) throw new GuardError(400, checked.error, checked.code);
        next.session = checked.value;
      }
      if (body.disclaimer !== undefined) {
        if (typeof body.disclaimer !== "boolean") throw new GuardError(400, "disclaimer: true or false");
        next.disclaimer = next.profile === "locked-down" ? true : body.disclaimer;
      }
      if (body.enabled !== undefined) {
        if (typeof body.enabled !== "boolean") throw new GuardError(400, "enabled: true or false");
        if (body.enabled) {
          if (!hasTokens(paths, "slack")) throw new GuardError(409, "Paste the two tokens first.", "no_tokens");
          if (!next.transitAccepted) throw new GuardError(409, "Tick the box that says messages pass through Slack first.", "transit_required");
          if (next.botId === null) throw new GuardError(409, "Choose the Bot this DM talks to first.", "no_bot");
          if (ownerOf(paths, "slack") === null) throw new GuardError(409, "Pair with your Slack account first.", "not_paired");
        }
        next.enabled = body.enabled;
      }
      writeChannelsConfig(paths, { ...stored, surfaces: { ...stored.surfaces, slack: next } });
      if (body.enabled !== undefined) audit(body.enabled ? "on" : "paused");
      await reload();
      return slackView(paths, service);
    }],
    ["POST", ["v1", "channels", ":surface", "pairing"], async (request, params) => {
      assertSurface(params.surface);
      await readJson(request);
      if (!hasTokens(paths, "slack")) throw new GuardError(409, "Paste the two tokens first.", "no_tokens");
      const started = await startPairing(paths, "slack");
      await reload();
      return started;
    }],
    ["GET", ["v1", "channels", ":surface", "pairing"], async (_request, params) => {
      assertSurface(params.surface);
      return pairingFor(paths, "slack");
    }],
    ["POST", ["v1", "channels", ":surface", "pairing", "confirm"], async (request, params) => {
      assertSurface(params.surface);
      const body = await readJson(request);
      const principal = await confirmPairing(paths, "slack", body?.userId);
      armSession(paths, "slack", principal);
      const stored = await readChannelsConfig(paths);
      const config = stored.surfaces.slack;
      // The sheet chose the Bot and ticked the box before pairing: Confirm turns it on.
      if (config.transitAccepted && config.botId !== null && !config.enabled) writeChannelsConfig(paths, { ...stored, surfaces: { ...stored.surfaces, slack: { ...config, enabled: true } } });
      audit("paired", { teamId: principal.teamId, userId: principal.userId });
      await reload();
      const kit = await loadChannelsKit();
      const view = await slackView(paths, service);
      if (view.bot !== null) await service?.host?.postLine(kit.CHANNEL_LINES.paired(view.bot.name));
      return view;
    }],
    ["DELETE", ["v1", "channels", ":surface", "pairing"], async (_request, params) => {
      assertSurface(params.surface);
      cancelPairing(paths, "slack");
      await reload();
      return slackView(paths, service);
    }],
    ["GET", ["v1", "channels", ":surface", "held"], async (request, params, context) => {
      assertSurface(params.surface);
      const owner = ownerOf(paths, "slack");
      if (owner === null) throw new GuardError(409, "Slack isn't paired.", "not_paired");
      const link = new URL(request.url, "http://127.0.0.1").searchParams.get("link");
      if (link !== null) await checkLink(paths, "slack", link, owner);
      else if (context?.remote === true || (context?.device ?? null) !== null) throw new GuardError(403, "Open the link from Slack on this device, or press Continue on your computer.", "link_required");
      const config = (await readChannelsConfig(paths)).surfaces.slack;
      return { messages: service?.host?.held() ?? [], defaultChoice: config.profile === "locked-down" ? "discard" : "ask" };
    }],
    ["POST", ["v1", "channels", ":surface", "session"], async (request, params, context) => {
      assertSurface(params.surface);
      const body = await readJson(request);
      const owner = ownerOf(paths, "slack");
      if (owner === null) throw new GuardError(409, "Slack isn't paired.", "not_paired");
      const link = isRecord(body) && body.link !== undefined && body.link !== null ? body.link : null;
      if (link !== null) await checkLink(paths, "slack", link, owner);
      // Without a link only this computer's own token (Settings › Channels › Continue).
      else if (context?.remote === true || (context?.device ?? null) !== null) throw new GuardError(403, "Open the link from Slack on this device, or press Continue on your computer.", "link_required");
      // What waited never runs unseen (security review 2, #2): the owner saw the list and chose. Without
      // a choice the workspace-approved profile discards; the full one asks.
      const choice = isRecord(body) ? body.held : undefined;
      if (choice !== undefined && choice !== "send" && choice !== "discard") throw new GuardError(400, "held: send or discard");
      const waiting = service?.host?.held().length ?? 0;
      const config = (await readChannelsConfig(paths)).surfaces.slack;
      if (waiting > 0 && choice === undefined && config.profile !== "locked-down") throw new GuardError(409, "Choose whether to send or discard the messages that waited.", "held_choice_required");
      if (link !== null) await spendLink(paths, "slack", link, owner);
      armSession(paths, "slack", owner);
      const outcome = (await service?.host?.release(choice ?? "discard")) ?? { released: 0, discarded: 0 };
      audit("armed", { via: link !== null ? "link" : "settings", held: waiting, choice: choice ?? (waiting > 0 ? "discard" : null) });
      service?.host?.nudge();
      return { armed: true, released: outcome.released, discarded: outcome.discarded };
    }],
    ["POST", ["v1", "channels", ":surface", "test"], async (request, params) => {
      assertSurface(params.surface);
      await readJson(request);
      if (ownerOf(paths, "slack") === null) throw new GuardError(409, "Slack isn't paired.", "not_paired");
      const kit = await loadChannelsKit();
      await need().host.postLine(kit.CHANNEL_LINES.test);
      return { queued: true };
    }],
    ["POST", ["v1", "channels", ":surface", "takeover"], async (request, params) => {
      assertSurface(params.surface);
      await readJson(request);
      await need().takeover();
      return slackView(paths, service);
    }],
    ["DELETE", ["v1", "channels", ":surface"], async (_request, params) => {
      assertSurface(params.surface);
      const result = await need().disconnect();
      onChange();
      return result;
    }],
    ["GET", ["v1", "channels", ":surface", "messages"], (request, params) => {
      assertSurface(params.surface);
      const bot = new URL(request.url, "http://127.0.0.1").searchParams.get("bot");
      if (typeof bot !== "string" || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(bot)) throw new GuardError(400, "bot: a Bot's slug");
      return service?.host?.messages(bot) ?? { threadId: null, messages: [] };
    }],
  ];
}

// Control API routes for channels (docs/hld/channels.md §5.1; served by control/server.mjs; the
// service and host do the work). `:surface` is slack or telegram, each its own service:
//
//   GET    /v1/channels                              { surfaces: [SlackView, TelegramView], whatsapp }
//   GET    /v1/channels/:surface/manifest?profile=&name=   { profile, manifest, json, createUrl } (Slack only)
//   PUT    /v1/channels/:surface/tokens              Slack { appToken, botToken }, Telegram { botToken } → the view (checked with the platform first)
//   PUT    /v1/channels/:surface                     { enabled?, botId?, reachable?, profile? (Slack), files? (Telegram), notify?, session?, disclaimer?, transitAccepted? }
//   POST   /v1/channels/:surface/pairing             {} → { code, expiresAt, startLink? }: a new code (Telegram: the t.me link that sends it)
//   GET    /v1/channels/:surface/pairing             the pairing (its code on this computer only)
//   POST   /v1/channels/:surface/pairing/confirm     { userId } → the view: the candidate becomes the owner
//   DELETE /v1/channels/:surface/pairing             cancel
//   POST   /v1/channels/:surface/session             { link?, held?, keys? } → { armed, released, discarded, remaining }: re-arm
//   POST   /v1/channels/:surface/test                {} → { queued }
//   POST   /v1/channels/:surface/takeover            {} → the view ("Use this computer")
//   DELETE /v1/channels/:surface                     { revoked, wiped, steps }: Disconnect
//   GET    /v1/channels/:surface/messages?bot=       { threadId, messages }: the "via Slack/Telegram" bubbles
//
// No route returns a token (fingerprints only). Phones may read and re-arm, nothing else
// (CHANNEL_ROUTE_SCOPES); re-arming without a link only from this computer. Every route is in the
// §4.1 route-completeness table (test/channels-routes.test.mjs): none of them, and nothing the
// channel path reaches, answers a card, makes a rule or grant, or touches a routine or handoff.
// `reachable` (the router's list, §2.4) is set here only: a channel message can switch among it,
// never add to it.
import { GuardError } from "../control/fsguard.mjs";
import { appendManagedLine } from "./audit.mjs";
import { channelBots, channelBotsInTurns, reachableHolds } from "./boundBots.mjs";
import { fingerprint, hasTokens, orgWideEnterprise, readChannelsConfig, saveSlackTokens, saveTelegramToken, SURFACE_NAMES, SURFACES, writeChannelsConfig } from "./config.mjs";
import { loadChannelsKit } from "./kit.mjs";
import { cancelPairing, confirmPairing, pairingFor, startPairing } from "./pairing.mjs";
import { ownerOf } from "./principals.mjs";
import { armSession, checkLink, sessionFor, spendLink } from "./session.mjs";
import { validateSlackTokens } from "./slack.mjs";
import { validateTelegramToken } from "./telegram.mjs";

/** The most Bots one surface can reach through the router. */
export const MAX_REACHABLE = 20;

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
  if (!SURFACES.includes(surface)) throw new GuardError(404, "no such channel", "no_surface");
  return surface;
}

/**
 * The service of one surface: the hub's (`service.surfaces[surface]`), or, given one service
 * (tests, an older caller), that one when it is this surface's.
 */
function serviceFor(service, surface) {
  if (service === null || service === undefined) return null;
  if (service.surfaces) return service.surfaces[surface] ?? null;
  return (service.surface ?? "slack") === surface ? service : null;
}

/** What Settings shows for a surface (never a token). Telegram's adds `startLink` and `files`. */
export async function surfaceView(paths, service, surface, { nowMs = Date.now(), bots = channelBots(paths) } = {}) {
  const config = (await readChannelsConfig(paths)).surfaces[surface];
  const name = SURFACE_NAMES[surface];
  const owner = ownerOf(paths, surface);
  const bot = config.botId === null ? null : (bots.find((candidate) => candidate.botId === config.botId) ?? null);
  const session = await sessionFor(paths, surface, owner, config.session, nowMs);
  const hostStatus = service?.host?.status?.() ?? { held: 0, counts: { dropped: 0, delivered: 0, repliedToday: 0 } };
  const chats = service?.host?.channelChats?.() ?? [];
  const chat = chats.find((entry) => entry.botId === config.botId) ?? chats[0] ?? null;
  // The bound Bot was deleted (or a new one took its name): the row, the detail and the picker say so.
  const gone = config.botId !== null && (bot === null || (config.botIdentity !== null && bot.identity !== config.botIdentity));
  const problems = [];
  if (config.enabled && owner === null) problems.push(`Pair with your ${name} account to start.`);
  // A token for another bot (Telegram's pairing is bound to the bot): the old owner no longer matches; nothing answers until a new pairing.
  if (surface === "telegram" && owner !== null && typeof config.team?.id === "string" && owner.teamId !== config.team.id) problems.push("This token is for another bot than the one you paired with. Pair again.");
  const gateway = service?.status?.() ?? { state: "off", detail: null, since: null, other: null };
  // Tokens pasted from another workspace keep the old pairing (it fails closed: the owner's DMs no
  // longer match): Settings says so and offers Pair again (security review 1, residual). Slack's only:
  // a Telegram token for another bot starts the surface over (its line above).
  const sameOrg = owner?.enterpriseId && orgWideEnterprise(config.team) === owner.enterpriseId;
  const workspace = surface === "slack" && owner !== null && config.team?.id && owner.teamId !== config.team.id && !sameOrg ? { pairedIn: owner.teamName ?? owner.teamId, tokensFor: config.team.name ?? config.team.id } : null;
  const reachable = (config.reachable ?? []).flatMap((botId) => bots.filter((candidate) => candidate.botId === botId && candidate.botId !== config.botId && reachableHolds(config, candidate))).map((candidate) => ({ botId: candidate.botId, name: candidate.name }));
  const activeId = hostStatus.activeBotId ?? null;
  // The router's pointer, while it still holds (the host clears one a rebind or the reachable list voided).
  const active = activeId === null || !(config.reachable ?? []).includes(activeId) ? null : (bots.find((candidate) => candidate.botId === activeId) ?? null);
  const kit = surface === "telegram" ? await loadChannelsKit() : null;
  const username = surface === "telegram" ? (config.team?.name ?? null) : null;
  return {
    surface,
    connected: hasTokens(paths, surface),
    enabled: config.enabled,
    profile: config.profile,
    tokens:
      config.fingerprints === null
        ? null
        : surface === "telegram"
          ? { bot: config.fingerprints.bot, botId: config.team?.id ?? null, username, botName: config.telegramBotName ?? null }
          : { app: config.fingerprints.app, bot: config.fingerprints.bot, teamId: config.team?.id ?? null, teamName: config.team?.name ?? null, botUserId: config.botUserId ?? null, appId: config.appId ?? null },
    bot: config.botId === null ? null : gone ? { botId: config.botId, name: typeof config.botName === "string" && config.botName !== "" ? config.botName : config.botId, gone: true } : { botId: bot.botId, name: bot.name, gone: false },
    reachable,
    active: active === null || active.botId === config.botId ? null : { botId: active.botId, name: active.name },
    principal: owner === null ? null : { userId: owner.userId, teamId: owner.teamId, teamName: config.team?.id === owner.teamId ? (config.team?.name ?? null) : null, convId: owner.convId, pairedAt: owner.pairedAt, ...(owner.userName ? { userName: owner.userName } : {}) },
    pairing: await pairingFor(paths, surface, { nowMs }),
    workspaceMismatch: workspace,
    session: { armed: session.armed, reason: session.reason, armedAt: session.armedAt, lastActiveAt: session.lastActiveAt, expiresAt: session.expiresAt, limits: config.session, held: hostStatus.held },
    notify: config.notify,
    disclaimer: config.profile === "locked-down" ? true : config.disclaimer,
    transitAccepted: config.transitAccepted,
    gateway: { state: gateway.state, detail: gateway.detail, since: gateway.since, other: gateway.other ?? null },
    chat: chat === null ? null : { botId: chat.botId, threadId: chat.threadId },
    chats: chats.map((entry) => ({ botId: entry.botId, threadId: entry.threadId })),
    counts: hostStatus.counts,
    problems,
    ...(surface === "telegram" ? { files: config.files === true, startLink: kit.telegramStartLink(username) } : {}),
  };
}


/** The routes, given the channels hub (or one service; null: none in this process, the reads still answer). */
export function channelsRoutes({ paths, service, readJson, log = () => {}, onChange = () => {} }) {
  const need = (surface) => {
    const own = serviceFor(service, surface);
    if (own === null) throw new GuardError(503, "Channels aren't running in this launcher.", "no_channels");
    return own;
  };
  const view = (surface) => surfaceView(paths, serviceFor(service, surface), surface);
  // After any change: the gateway runs or stops, and the notifier re-reads whether this sink is on.
  const reload = async (surface) => {
    try {
      await serviceFor(service, surface)?.reload();
      onChange();
    } catch (error) {
      log(`channels: reload failed: ${error?.message ?? error}`);
    }
  };
  const audit = (event, extra = {}) => appendManagedLine(paths, { at: new Date().toISOString(), event, ...extra });
  const noTokens = (surface) => (surface === "telegram" ? "Paste the bot token from BotFather first." : "Paste the two tokens first.");
  return [
    ["GET", ["v1", "channels"], async () => {
      // One Bot list for every surface, read in turns: the launcher's thread is never held for all of it (D135).
      const bots = await channelBotsInTurns(paths);
      const surfaces = [];
      for (const surface of SURFACES) {
        await new Promise((resolve) => setImmediate(resolve));
        surfaces.push(await surfaceView(paths, serviceFor(service, surface), surface, { bots }));
      }
      return { surfaces, whatsapp: WHATSAPP };
    }],
    ["GET", ["v1", "channels", ":surface", "manifest"], async (request, params) => {
      assertSurface(params.surface);
      if (params.surface !== "slack") throw new GuardError(404, "Only Slack has an app manifest.", "no_manifest");
      const kit = await loadChannelsKit();
      const query = new URL(request.url, "http://127.0.0.1").searchParams;
      const profile = query.get("profile") ?? "locked-down";
      if (profile !== "locked-down" && profile !== "full") throw new GuardError(400, "profile: locked-down or full");
      const manifest = kit.slackManifest(profile, query.get("name"));
      return { profile, manifest, json: JSON.stringify(manifest, null, 2), createUrl: kit.createAppUrl(manifest) };
    }],
    ["PUT", ["v1", "channels", ":surface", "tokens"], async (request, params) => {
      const surface = assertSurface(params.surface);
      const body = await readJson(request);
      let save;
      let changed;
      let revokeOld = false;
      let fresh = false;
      let extra;
      const before = (await readChannelsConfig(paths)).surfaces[surface].fingerprints;
      if (surface === "telegram") {
        if (!isRecord(body) || typeof body.botToken !== "string") throw new GuardError(400, "botToken, a string");
        const botToken = body.botToken.trim();
        let checked;
        try {
          checked = await validateTelegramToken(botToken, { telegramApi: paths.telegramTestService ?? null });
        } catch (error) {
          const code = error?.code === "bad_bot_token" ? error.code : "network";
          throw new GuardError(code === "network" ? 502 : 422, code === "bad_bot_token" ? "Telegram didn't accept that bot token. Copy it again from @BotFather (it looks like 123456789:AA…)." : "Couldn't reach Telegram to check the token. Try again.", code);
        }
        save = () => saveTelegramToken(paths, { botToken, botId: checked.botId, username: checked.username, name: checked.name });
        changed = before?.bot !== fingerprint(botToken);
        // Another bot (not a /revoke'd token of the same one): the surface starts over.
        fresh = (await readChannelsConfig(paths)).surfaces.telegram.team?.id !== checked.botId;
        extra = { botId: checked.botId };
      } else {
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
        save = () => saveSlackTokens(paths, { appToken, botToken, teamId: checked.teamId, teamName: checked.teamName ?? null, enterpriseId: checked.enterpriseId ?? null, enterpriseInstall: checked.enterpriseInstall === true, botUserId: checked.botUserId ?? null, appId: checked.appId ?? null });
        changed = before?.bot !== fingerprint(botToken) || before?.app !== fingerprint(appToken);
        revokeOld = before?.bot !== fingerprint(botToken);
        extra = { teamId: checked.teamId };
      }
      const rotated = hasTokens(paths, surface) && changed;
      // New tokens: the running gateway (holding the old ones and their lock) stops, the old bot token
      // is revoked where the platform can (Slack), and the gateway starts again on the new one.
      const own = serviceFor(service, surface);
      if (rotated && own?.rotateTokens) await own.rotateTokens(save, surface === "telegram" ? { revokeOld, fresh } : { revokeOld });
      else await save();
      audit(rotated ? "tokens-rotated" : "tokens-saved", { surface, ...extra });
      await reload(surface);
      return view(surface);
    }],
    ["PUT", ["v1", "channels", ":surface"], async (request, params) => {
      const surface = assertSurface(params.surface);
      const body = await readJson(request);
      if (!isRecord(body)) throw new GuardError(400, "a JSON object");
      const allowed = new Set(["enabled", "botId", "reachable", "profile", "notify", "session", "disclaimer", "transitAccepted", ...(surface === "telegram" ? ["files"] : [])]);
      for (const key of Object.keys(body)) if (!allowed.has(key)) throw new GuardError(400, `unknown field ${key}`);
      const kit = await loadChannelsKit();
      const stored = await readChannelsConfig(paths);
      let next = { ...stored.surfaces[surface] };
      if (body.profile !== undefined) {
        if (body.profile !== "locked-down" && body.profile !== "full") throw new GuardError(400, "profile: locked-down or full");
        if (surface !== "slack" && body.profile !== "full") throw new GuardError(400, "Telegram has one profile.", "one_profile");
        if (body.profile !== next.profile) next = { ...next, profile: body.profile, session: { ...kit.SESSION_DEFAULTS[body.profile] }, disclaimer: true };
      }
      if (body.transitAccepted !== undefined) {
        if (typeof body.transitAccepted !== "boolean") throw new GuardError(400, "transitAccepted: true or false");
        next.transitAccepted = body.transitAccepted;
      }
      if (body.botId !== undefined) {
        if (body.botId === null) next = { ...next, botId: null, botIdentity: null, botName: null };
        else {
          const bot = channelBots(paths).find((candidate) => candidate.botId === body.botId);
          if (bot === undefined) throw new GuardError(404, "no such Bot", "no_bot");
          // Its name too: once the Bot is deleted, Settings still says which one is gone.
          next = { ...next, botId: bot.botId, botIdentity: bot.identity, botName: bot.name };
        }
      }
      if (body.reachable !== undefined) {
        // The router's list (§2.4): saved Bots only, set here only.
        if (!Array.isArray(body.reachable) || body.reachable.length > MAX_REACHABLE || !body.reachable.every((botId) => typeof botId === "string")) throw new GuardError(400, `reachable: at most ${MAX_REACHABLE} Bot ids`);
        const bots = channelBots(paths);
        const unknown = body.reachable.filter((botId) => !bots.some((candidate) => candidate.botId === botId));
        if (unknown.length > 0) throw new GuardError(404, `no such Bot: ${unknown[0]}`, "no_bot");
        next.reachable = [...new Set(body.reachable)];
        // Each with the Bot it is now (its identity): a later Bot that reuses a slug isn't reachable until added.
        next.reachableIdentity = Object.fromEntries(next.reachable.map((botId) => [botId, bots.find((candidate) => candidate.botId === botId)?.identity ?? null]));
      }
      if (body.files !== undefined) {
        if (typeof body.files !== "boolean") throw new GuardError(400, "files: true or false");
        next.files = body.files;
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
          if (!hasTokens(paths, surface)) throw new GuardError(409, noTokens(surface), "no_tokens");
          if (!next.transitAccepted) throw new GuardError(409, `Tick the box that says messages pass through ${SURFACE_NAMES[surface]} first.`, "transit_required");
          if (next.botId === null || !channelBots(paths).some((bot) => bot.botId === next.botId && (next.botIdentity === null || bot.identity === next.botIdentity))) throw new GuardError(409, `Choose the Bot this ${surface === "slack" ? "DM" : "chat"} talks to first.`, "no_bot");
          if (ownerOf(paths, surface) === null) throw new GuardError(409, `Pair with your ${SURFACE_NAMES[surface]} account first.`, "not_paired");
        }
        next.enabled = body.enabled;
      }
      writeChannelsConfig(paths, { ...stored, surfaces: { ...stored.surfaces, [surface]: next } });
      if (body.enabled !== undefined) audit(body.enabled ? "on" : "paused", { surface });
      if (body.reachable !== undefined) audit("reachable", { surface, bots: next.reachable.length });
      await reload(surface);
      return view(surface);
    }],
    ["POST", ["v1", "channels", ":surface", "pairing"], async (request, params) => {
      const surface = assertSurface(params.surface);
      await readJson(request);
      if (!hasTokens(paths, surface)) throw new GuardError(409, noTokens(surface), "no_tokens");
      const started = await startPairing(paths, surface);
      await reload(surface);
      if (surface !== "telegram") return started;
      // One tap in Telegram: t.me/<bot>?start=<code> sends "/start <code>".
      const kit = await loadChannelsKit();
      return { ...started, startLink: kit.telegramStartLink((await readChannelsConfig(paths)).surfaces.telegram.team?.name ?? null, started.code) };
    }],
    ["GET", ["v1", "channels", ":surface", "pairing"], async (_request, params) => {
      const surface = assertSurface(params.surface);
      return pairingFor(paths, surface);
    }],
    ["POST", ["v1", "channels", ":surface", "pairing", "confirm"], async (request, params) => {
      const surface = assertSurface(params.surface);
      const body = await readJson(request);
      const principal = await confirmPairing(paths, surface, body?.userId);
      armSession(paths, surface, principal);
      const stored = await readChannelsConfig(paths);
      const config = stored.surfaces[surface];
      // The sheet chose the Bot and ticked the box before pairing: Confirm turns it on.
      if (config.transitAccepted && config.botId !== null && !config.enabled) writeChannelsConfig(paths, { ...stored, surfaces: { ...stored.surfaces, [surface]: { ...config, enabled: true } } });
      audit("paired", { surface, teamId: principal.teamId, userId: principal.userId });
      await reload(surface);
      const kit = await loadChannelsKit();
      const result = await view(surface);
      if (result.bot !== null && !result.bot.gone) await serviceFor(service, surface)?.host?.postLine(kit.CHANNEL_LINES.paired(result.bot.name));
      return result;
    }],
    ["DELETE", ["v1", "channels", ":surface", "pairing"], async (_request, params) => {
      const surface = assertSurface(params.surface);
      cancelPairing(paths, surface);
      await reload(surface);
      return view(surface);
    }],
    ["GET", ["v1", "channels", ":surface", "held"], async (request, params, context) => {
      const surface = assertSurface(params.surface);
      const owner = ownerOf(paths, surface);
      if (owner === null) throw new GuardError(409, `${SURFACE_NAMES[surface]} isn't paired.`, "not_paired");
      const link = new URL(request.url, "http://127.0.0.1").searchParams.get("link");
      if (link !== null) await checkLink(paths, surface, link, owner);
      else if (context?.remote === true || (context?.device ?? null) !== null) throw new GuardError(403, `Open the link from ${SURFACE_NAMES[surface]} on this device, or press Continue on your computer.`, "link_required");
      const config = (await readChannelsConfig(paths)).surfaces[surface];
      return { messages: serviceFor(service, surface)?.host?.held() ?? [], defaultChoice: config.profile === "locked-down" ? "discard" : "ask" };
    }],
    ["POST", ["v1", "channels", ":surface", "session"], async (request, params, context) => {
      const surface = assertSurface(params.surface);
      const body = await readJson(request);
      const owner = ownerOf(paths, surface);
      if (owner === null) throw new GuardError(409, `${SURFACE_NAMES[surface]} isn't paired.`, "not_paired");
      const link = isRecord(body) && body.link !== undefined && body.link !== null ? body.link : null;
      if (link !== null) await checkLink(paths, surface, link, owner);
      // Without a link only this computer's own token (Settings › Notifications › Channels › Continue).
      else if (context?.remote === true || (context?.device ?? null) !== null) throw new GuardError(403, `Open the link from ${SURFACE_NAMES[surface]} on this device, or press Continue on your computer.`, "link_required");
      // What waited never runs unseen (security review 2, #2): the owner saw the list and chose. Without
      // a choice the workspace-approved profile discards; the full one asks.
      const choice = isRecord(body) ? body.held : undefined;
      if (choice !== undefined && choice !== "send" && choice !== "discard") throw new GuardError(400, "held: send or discard");
      // The keys of the messages the owner was shown: only those move (one held since stays listed; sec2).
      const keys = isRecord(body) && body.keys !== undefined ? body.keys : null;
      if (keys !== null && (!Array.isArray(keys) || keys.length > 500 || !keys.every((key) => typeof key === "string" && key.length <= 200))) throw new GuardError(400, "keys: the held messages' keys");
      // Send moves only what was listed: never "everything held", which may include one the owner never saw.
      if (choice === "send" && keys === null) throw new GuardError(400, "keys: the held messages the owner was shown", "keys_required");
      const own = serviceFor(service, surface);
      const waiting = own?.host?.held().length ?? 0;
      const config = (await readChannelsConfig(paths)).surfaces[surface];
      if (waiting > 0 && choice === undefined && config.profile !== "locked-down") throw new GuardError(409, "Choose whether to send or discard the messages that waited.", "held_choice_required");
      if (link !== null) await spendLink(paths, surface, link, owner);
      armSession(paths, surface, owner);
      const outcome = (await own?.host?.release(choice ?? "discard", keys)) ?? { released: 0, discarded: 0, remaining: 0 };
      audit("armed", { surface, via: link !== null ? "link" : "settings", held: waiting, choice: choice ?? (waiting > 0 ? "discard" : null) });
      own?.host?.nudge();
      return { armed: true, released: outcome.released, discarded: outcome.discarded, remaining: outcome.remaining ?? 0 };
    }],
    ["POST", ["v1", "channels", ":surface", "test"], async (request, params) => {
      const surface = assertSurface(params.surface);
      await readJson(request);
      if (ownerOf(paths, surface) === null) throw new GuardError(409, `${SURFACE_NAMES[surface]} isn't paired.`, "not_paired");
      const kit = await loadChannelsKit();
      await need(surface).host.postLine(surface === "telegram" ? kit.CHANNEL_LINES.testTelegram : kit.CHANNEL_LINES.test);
      return { queued: true };
    }],
    ["POST", ["v1", "channels", ":surface", "takeover"], async (request, params) => {
      const surface = assertSurface(params.surface);
      await readJson(request);
      await need(surface).takeover();
      return view(surface);
    }],
    ["DELETE", ["v1", "channels", ":surface"], async (_request, params) => {
      const surface = assertSurface(params.surface);
      const result = await need(surface).disconnect();
      onChange();
      return result;
    }],
    ["GET", ["v1", "channels", ":surface", "messages"], (request, params) => {
      const surface = assertSurface(params.surface);
      const bot = new URL(request.url, "http://127.0.0.1").searchParams.get("bot");
      if (typeof bot !== "string" || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(bot)) throw new GuardError(400, "bot: a Bot's slug");
      return serviceFor(service, surface)?.host?.messages(bot) ?? { threadId: null, messages: [] };
    }],
  ];
}

// A stub Slack for the channels gateway's tests and e2es (docs/hld/channels.md §7): the Web API
// and the Socket Mode WebSocket server on one loopback port, reusing the gateway's own frame
// codec (apps/openbots/src/channels/wsClient.mjs). Its URL reaches the gateway only through
// gateway.json `slackApi` (a dev test config); nothing here talks to the network.
//
//   const slack = await startSlackStub({ teamId, teamName, botUserId, appToken, botToken });
//   slack.url                         http://127.0.0.1:<port>   (gateway.json slackApi)
//   slack.dm({ user, text, ts?, files?, team?, channel?, to? })   an events_api envelope (ts: now);
//                                     kept in `history`; `to: "all"` sends a copy on every link
//   slack.grid({ enterpriseId, install?, users? })   an Enterprise Grid workspace: every payload's
//                                     outer `enterprise_id` is the INSTALLATION's organization (as
//                                     Slack's is, whoever sent it); `install` is auth.test's
//                                     is_enterprise_install; `users`: user id → their own organization
//                                     (users.info `enterprise_user`); null turns Grid off
//   slack.event(payload, { type? })   a raw envelope (events_api, interactive, slash_commands)
//   slack.retry(envelopeId)           Slack's redelivery of an envelope (retry_attempt + 1)
//   slack.botMessage({ channel, blocks, text? })   a post by "another gateway" with the same bot,
//                                     echoed like Slack echoes the bot's own posts
//   slack.foreignBotMessage({ channel, blocks, user?, botId?, subtype?, profile? })   a post by
//                                     ANOTHER app's bot (a forged echo: its own bot user and bot id)
//   slack.disconnectWarning()         `disconnect` reason warning on every link (closed after graceMs)
//   slack.drop()                      kills every link (no close handshake); the gateway reconnects at once
//   slack.outage(ms)                  drops every link and refuses new ones for ms (a gap to fill)
//   slack.rateLimit(method, retryAfterS, times)   the next `times` calls answer 429
//   slack.slow(method, ms, match?)    answers `method` (a Web API method, or "files" for a download)
//                                     `ms` late while match(params) holds (params: the call's, or
//                                     { path } for a file); slow(method, 0) ends it
//   slack.addFile({ name, content, mime? })       a file served at /files/… (bot token only)
//   slack.calls / posts / reactions / acks / revoked / history / connections / opens
//   slack.onAck(fn)                   fn(envelopeId) when an ack arrives (synchronously)
//   await slack.waitFor(predicate, timeoutMs)
//   await slack.close()
//
// Echoes: every chat.postMessage comes back as a message event with `bot_id`, the bot user and
// the posted blocks (their block_ids), like Slack's echo of a bot's own DM posts.
import * as crypto from "node:crypto";
import * as http from "node:http";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const { acceptWebSocket } = await import(pathToFileURL(path.join(here, "..", "..", "..", "apps", "openbots", "src", "channels", "wsClient.mjs")).href);

const nowTs = (() => {
  let last = 0;
  // Unique and increasing, like Slack's ts within a channel.
  return () => {
    let micros = Date.now() * 1000;
    if (micros <= last) micros = last + 1;
    last = micros;
    return `${Math.floor(micros / 1e6)}.${String(micros % 1e6).padStart(6, "0")}`;
  };
})();

/** A DM channel id for a user: D + the user id's tail. */
export const dmChannelOf = (user) => `D${String(user).replace(/^U/, "")}`;

function parseBody(request, raw) {
  const type = String(request.headers["content-type"] ?? "");
  if (type.includes("application/json")) {
    try {
      return JSON.parse(raw || "{}");
    } catch {
      return {};
    }
  }
  const params = {};
  for (const [key, value] of new URLSearchParams(raw)) {
    if (key === "blocks" || key === "attachments") {
      try {
        params[key] = JSON.parse(value);
        continue;
      } catch {
        // kept as text
      }
    }
    params[key] = value;
  }
  return params;
}

/**
 * Starts the stub on `port` (0: any free one). `botId`: the bot's bot id (B…), `appId` the app's.
 */
export async function startSlackStub({ port = 0, teamId = "T0STUB", teamName = "Stub Workspace", botUserId = "U0BOT", botId = "B0BOT", appId = "A0STUB", appToken, botToken, graceMs = 3000 } = {}) {
  const calls = [];
  const posts = [];
  const reactions = [];
  const acks = [];
  const revoked = [];
  const history = new Map();
  const envelopes = new Map();
  const files = new Map();
  const limits = new Map();
  const links = new Set();
  const ackListeners = new Set();
  let opens = 0;
  let seq = 0;
  let origin = null;
  let roundRobin = 0;
  let downUntil = 0;
  /** Enterprise Grid (`grid()`): `{ enterpriseId, install, users }` or null. */
  let grid = null;

  const remember = (channel, message) => {
    const list = history.get(channel) ?? [];
    list.push(message);
    history.set(channel, list);
  };

  const live = () => [...links].filter((link) => link.ws.state === "open");

  function sendEnvelope(envelope, { to = "one" } = {}) {
    envelopes.set(envelope.envelope_id, envelope);
    const targets = live();
    if (targets.length === 0) return false;
    const chosen = to === "all" ? targets : [targets[roundRobin++ % targets.length]];
    for (const link of chosen) link.ws.send(JSON.stringify(envelope));
    return true;
  }

  function eventsEnvelope(event, { eventId = `Ev${String(++seq).padStart(8, "0")}`, team = teamId } = {}) {
    return {
      envelope_id: crypto.randomUUID(),
      type: "events_api",
      accepts_response_payload: false,
      retry_attempt: 0,
      retry_reason: "",
      payload: { token: "verification-unused", team_id: team, ...(grid ? { enterprise_id: grid.enterpriseId } : {}), api_app_id: appId, event, type: "event_callback", event_id: eventId, event_time: Math.floor(Date.now() / 1000), authorizations: [{ team_id: teamId, user_id: botUserId, is_bot: true }] },
    };
  }

  const json = (response, status, body, headers = {}) => {
    response.writeHead(status, { "content-type": "application/json; charset=utf-8", ...headers });
    response.end(JSON.stringify(body));
  };

  function api(method, params, token) {
    if (method === "apps.connections.open") {
      if (token !== appToken) return { ok: false, error: "invalid_auth" };
      if (Date.now() < downUntil) return { ok: false, error: "service_unavailable" };
      opens += 1;
      return { ok: true, url: `ws://127.0.0.1:${server.address().port}/link/?ticket=${crypto.randomUUID()}&app_id=${appId}` };
    }
    if (token !== botToken) return { ok: false, error: "invalid_auth" };
    switch (method) {
      case "auth.test":
        return { ok: true, url: `https://stub.slack.com/`, team: teamName, user: "openbots", team_id: teamId, user_id: botUserId, bot_id: botId, ...(grid ? { enterprise_id: grid.enterpriseId } : {}), is_enterprise_install: grid?.install === true };
      case "users.info": {
        const org = grid?.users?.[params.user];
        if (typeof params.user !== "string") return { ok: false, error: "user_not_found" };
        return { ok: true, user: { id: params.user, ...(org ? { enterprise_user: { id: params.user, enterprise_id: org } } : {}) } };
      }
      case "auth.revoke":
        revoked.push(Date.now());
        return { ok: true, revoked: true };
      case "chat.postMessage": {
        if (typeof params.channel !== "string") return { ok: false, error: "channel_not_found" };
        const ts = nowTs();
        const message = { type: "message", user: botUserId, bot_id: botId, text: params.text ?? "", ts, ...(Array.isArray(params.blocks) ? { blocks: params.blocks } : {}), app_id: appId, team: teamId };
        posts.push({ channel: params.channel, text: params.text ?? "", blocks: params.blocks ?? null, ts });
        remember(params.channel, message);
        // Slack echoes the bot's own DM post back as a message event.
        setTimeout(() => sendEnvelope(eventsEnvelope({ ...message, channel: params.channel, channel_type: "im", event_ts: ts })), 5);
        return { ok: true, channel: params.channel, ts, message };
      }
      case "reactions.add":
      case "reactions.remove":
        reactions.push({ op: method === "reactions.add" ? "add" : "remove", channel: params.channel, name: params.name, timestamp: params.timestamp });
        return { ok: true };
      case "conversations.history": {
        const oldest = Number(params.oldest ?? 0);
        const list = (history.get(params.channel) ?? []).filter((message) => Number(message.ts) > oldest).toSorted((a, b) => Number(b.ts) - Number(a.ts));
        // Pages like Slack's: newest first, `limit` a page, an opaque cursor for the next one.
        const start = Number.parseInt(String(params.cursor ?? "0"), 10) || 0;
        const limit = Number(params.limit ?? 100);
        const more = start + limit < list.length;
        return { ok: true, messages: list.slice(start, start + limit), has_more: more, response_metadata: { next_cursor: more ? String(start + limit) : "" } };
      }
      default:
        return { ok: false, error: "unknown_method" };
    }
  }

  /** `slow()`: method → { ms, match }. */
  const slowed = new Map();
  const later = (method, params, answer) => {
    const slow = slowed.get(method);
    if (slow && slow.match(params)) setTimeout(answer, slow.ms);
    else answer();
  };

  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const auth = /^Bearer (.+)$/.exec(String(request.headers.authorization ?? ""))?.[1] ?? null;
    if (request.method === "GET" && url.pathname.startsWith("/files/")) {
      const file = files.get(url.pathname);
      if (!file || auth !== botToken) {
        response.writeHead(file ? 403 : 404, { "content-type": "text/plain" });
        return response.end("no");
      }
      return later("files", { path: url.pathname }, () => {
        response.writeHead(200, { "content-type": file.mime, "content-length": file.content.length });
        response.end(file.content);
      });
    }
    const match = /^\/api\/([a-zA-Z.]+)$/.exec(url.pathname);
    if (!match) return json(response, 404, { ok: false, error: "unknown_method" });
    let raw = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      raw += chunk;
    });
    request.on("end", () => {
      const method = match[1];
      const params = { ...Object.fromEntries(url.searchParams), ...parseBody(request, raw) };
      calls.push({ method, params, at: Date.now() });
      const limit = limits.get(method);
      if (limit && limit.times > 0) {
        limit.times -= 1;
        return json(response, 429, { ok: false, error: "ratelimited" }, { "retry-after": String(limit.retryAfterS) });
      }
      later(method, params, () => json(response, 200, api(method, params, auth)));
    });
  });

  server.on("upgrade", (request, socket, head) => {
    if (!String(request.url ?? "").startsWith("/link/")) return socket.destroy();
    const ws = acceptWebSocket(request, socket, head);
    if (ws === null) return;
    const link = { ws, id: links.size + 1, at: Date.now() };
    links.add(link);
    ws.on("message", (text) => {
      let message;
      try {
        message = JSON.parse(text);
      } catch {
        return;
      }
      if (typeof message?.envelope_id === "string") {
        acks.push({ envelopeId: message.envelope_id, at: Date.now(), link: link.id });
        for (const listener of ackListeners) listener(message.envelope_id);
      }
    });
    ws.on("close", () => links.delete(link));
    ws.on("error", () => {});
    ws.send(JSON.stringify({ type: "hello", num_connections: links.size, debug_info: { host: "stub", approximate_connection_time: 3600 }, connection_info: { app_id: appId } }));
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  origin = `http://127.0.0.1:${server.address().port}`;

  const stub = {
    url: origin,
    teamId,
    teamName,
    botUserId,
    botId,
    appId,
    calls,
    posts,
    reactions,
    acks,
    revoked,
    history,
    envelopes,
    get connections() {
      return live().length;
    },
    get opens() {
      return opens;
    },
    dmChannelOf,
    grid(value) {
      grid = value === null ? null : { enterpriseId: value.enterpriseId, install: value.install === true, users: { ...(value.users ?? {}) } };
    },
    /**
     * A DM from `user` (an events_api envelope). Returns `{ envelopeId, eventId, ts, channel, delivered }`.
     * @param {{ user: string, text?: string, ts?: string, files?: ReadonlyArray<object>, team?: string, channel?: string, to?: string, extra?: object }} dm
     */
    dm({ user, text = "", ts = nowTs(), files: attached, team = teamId, channel = dmChannelOf(user), to = "one", extra = {} }) {
      const event = { type: "message", channel, user, text, ts, team, channel_type: "im", event_ts: ts, ...(attached ? { files: attached, subtype: "file_share" } : {}), ...extra };
      remember(channel, { type: "message", user, text, ts, team, ...(attached ? { files: attached, subtype: "file_share" } : {}), ...extra });
      const envelope = eventsEnvelope(event, { team });
      const delivered = sendEnvelope(envelope, { to });
      return { envelopeId: envelope.envelope_id, eventId: envelope.payload.event_id, ts, channel, delivered };
    },
    /** A raw envelope: `type` events_api (payload wrapped as given), interactive or slash_commands. */
    event(payload, { type = "events_api" } = {}) {
      const envelope = { envelope_id: crypto.randomUUID(), type, accepts_response_payload: type !== "events_api", retry_attempt: 0, retry_reason: "", payload };
      const delivered = sendEnvelope(envelope);
      return { envelopeId: envelope.envelope_id, delivered };
    },
    /** Slack's redelivery of an envelope it thinks wasn't acked. */
    retry(envelopeId, { to = "one" } = {}) {
      const original = envelopes.get(envelopeId);
      if (!original) throw new Error(`no envelope ${envelopeId}`);
      const again = { ...original, retry_attempt: (original.retry_attempt ?? 0) + 1, retry_reason: "timeout" };
      envelopes.set(envelopeId, again);
      return sendEnvelope(again, { to });
    },
    /** A post by another gateway with the same bot (a foreign nonce in its blocks), echoed. */
    botMessage({ channel, blocks, text = "", ts = nowTs() }) {
      const message = { type: "message", user: botUserId, bot_id: botId, text, ts, blocks, app_id: appId, team: teamId };
      remember(channel, message);
      const envelope = eventsEnvelope({ ...message, channel, channel_type: "im", event_ts: ts });
      return { envelopeId: envelope.envelope_id, eventId: envelope.payload.event_id, delivered: sendEnvelope(envelope), ts };
    },
    /**
     * A message by another app's bot (not ours): its own bot user and bot id, `bot_profile`
     * unless `profile: false`, `subtype` (e.g. bot_message) if given. For forged-echo tests.
     */
    foreignBotMessage({ channel, blocks, text = "", ts = nowTs(), user = "U0FOREIGNBOT", botId: foreignBotId = "B0FOREIGN", subtype, profile = true }) {
      const message = { type: "message", ...(user ? { user } : {}), bot_id: foreignBotId, ...(profile ? { bot_profile: { id: foreignBotId, name: "openbots", app_id: "A0FOREIGN", team_id: teamId } } : {}), ...(subtype ? { subtype } : {}), text, ts, blocks, app_id: "A0FOREIGN", team: teamId };
      remember(channel, message);
      const envelope = eventsEnvelope({ ...message, channel, channel_type: "im", event_ts: ts });
      return { envelopeId: envelope.envelope_id, eventId: envelope.payload.event_id, delivered: sendEnvelope(envelope), ts };
    },
    /** `disconnect` reason warning on every live link; the stub closes them after `graceMs`. */
    disconnectWarning({ reason = "warning" } = {}) {
      const old = live();
      for (const link of old) link.ws.send(JSON.stringify({ type: "disconnect", reason, debug_info: { host: "stub" } }));
      setTimeout(() => {
        for (const link of old) if (link.ws.state === "open") link.ws.close(1000, "refresh");
      }, graceMs).unref();
      return old.length;
    },
    /** Kills every link at once (no close handshake). */
    drop() {
      for (const link of [...links]) link.ws.terminate();
    },
    /** Drops every link and refuses new ones for `ms` (Slack unreachable): what is sent meanwhile is only in history. */
    outage(ms) {
      downUntil = Date.now() + ms;
      for (const link of [...links]) link.ws.terminate();
    },
    rateLimit(method, retryAfterS = 1, times = 1) {
      limits.set(method, { retryAfterS, times });
    },
    slow(method, ms, match = () => true) {
      if (ms > 0) slowed.set(method, { ms, match });
      else slowed.delete(method);
    },
    /**
     * A file the stub serves; returns the Slack file object for a DM's `files`.
     * @param {{ name: string, content: string | Buffer, mime?: string, size?: number }} file `size`: what the stub claims, when not the real one
     */
    addFile({ name, content, mime = "application/octet-stream", size }) {
      const id = `F${String(++seq).padStart(8, "0")}`;
      const bytes = Buffer.isBuffer(content) ? content : Buffer.from(String(content));
      const route = `/files/${id}/${encodeURIComponent(name)}`;
      files.set(route, { content: bytes, mime });
      return { id, name, title: name, mimetype: mime, size: size ?? bytes.length, mode: "hosted", url_private: `${origin}${route}`, url_private_download: `${origin}${route}` };
    },
    onAck(listener) {
      ackListeners.add(listener);
      return () => ackListeners.delete(listener);
    },
    async waitFor(predicate, timeoutMs = 5000, what = "a condition") {
      const until = Date.now() + timeoutMs;
      for (;;) {
        const value = await predicate();
        if (value) return value;
        if (Date.now() > until) throw new Error(`stub Slack: timed out waiting for ${what}`);
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    },
    async close() {
      for (const link of [...links]) link.ws.terminate();
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
  return stub;
}

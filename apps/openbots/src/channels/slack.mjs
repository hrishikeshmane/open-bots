// Slack for the gateway child (docs/hld/channels.md §3.1–3.3): the Web API calls it makes and
// its Socket Mode link. Everything goes out through egress.mjs (slack.com only, DNS-pinned), so
// nothing here opens a socket of its own.
//
// Web API (`createSlackWeb`): form-encoded POSTs with the bot token (`apps.connections.open` with
// the app token), `ok: false` → SlackError(code = Slack's error), HTTP 429 → SlackError
// `ratelimited` with `retryAfterMs` from Retry-After (waited out and retried only where the caller
// asks: history and reactions; a post reports it, the host's outbox retries). `auth.test`,
// `chat.postMessage`, `reactions.add/remove`, `conversations.history`, `auth.revoke`, `users.info`
// (only on an org-wide install: a code sender's organization) and a file download
// (`url_private_download`, Bearer bot token, capped).
//
// Socket Mode (`SocketModeClient`): `apps.connections.open` → the wss URL (checked like every
// other) → wait for `hello`; each `events_api` / `interactive` / `slash_commands` envelope goes to
// `onEnvelope`, and its ack `{ envelope_id }` is sent only after that resolves (the gateway's
// journal fsync: journal first, ack second). A `disconnect` with reason warning or
// refresh_requested opens a second link and closes the old one only after the new one's hello
// (overlap: nothing in between is lost; the old one closing first waits for that new link, never a
// second connect beside it); an unexpected close reconnects with backoff (1 s → 30 s);
// a link with nothing heard for 90 s (we ping every 30 s) is dropped and reconnected; a 429 on
// `apps.connections.open` waits its Retry-After, but never more than 5 min.
// `link_disabled` or a rejected app token is fatal (`fatal` event).
//
// `validateSlackTokens` is what the control API runs on PUT tokens (no socket is opened).
import { EventEmitter } from "node:events";

import { secrets } from "./kit.mjs";
import { checkSlackUrl, EgressError, parseTestOrigin, resolveSlackTarget, retryAfterMs, slackRequest } from "./egress.mjs";
import { CLOSE_CODES, connectWebSocket } from "./wsClient.mjs";

// The token shapes and their redaction are bot-kit `secrets` (the one list).
export const APP_TOKEN = secrets.SLACK_APP_TOKEN;
export const BOT_TOKEN = secrets.SLACK_BOT_TOKEN;

/** `text` with every Slack token replaced (logs, status details, IPC errors). */
export const redactTokens = secrets.redactSlackTokens;

/** A Web API refusal or failure. `code`: Slack's error (`invalid_auth`, `ratelimited`, …) or the egress's. */
export class SlackError extends Error {
  constructor(message, code, { status = null, retryAfterMs: wait = null, permanent = false } = {}) {
    super(redactTokens(message));
    this.name = "SlackError";
    this.code = code;
    this.status = status;
    this.retryAfterMs = wait;
    this.permanent = permanent;
  }
}

/** Slack errors a retry won't fix: the request itself is wrong (a post the outbox should drop). */
const TRANSIENT = new Set(["ratelimited", "internal_error", "fatal_error", "request_timeout", "service_unavailable", "network", "timeout", "dns_failed"]);
const AUTH_ERRORS = new Set(["invalid_auth", "not_authed", "account_inactive", "token_revoked", "token_expired", "not_allowed_token_type", "missing_scope", "no_permission"]);
export const isAuthError = (error) => AUTH_ERRORS.has(error?.code);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** The longest a reconnect waits on a 429's Retry-After (Slack may say an hour; the link would be gone that long). */
export const MAX_RECONNECT_RATE_LIMIT_MS = 300_000;

/** The Web API's base: Slack's, or the dev test origin's. */
export const slackApiBase = (testOrigin) => (testOrigin ? `${testOrigin.origin}/api/` : "https://slack.com/api/");

function formBody(params) {
  const form = new URLSearchParams();
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value === undefined || value === null) continue;
    form.set(key, typeof value === "object" ? JSON.stringify(value) : String(value));
  }
  return form.toString();
}

/**
 * The Web API client. `testOrigin`: parseTestOrigin's result (null in the product). Tokens stay
 * in this closure; nothing returned carries them.
 */
export function createSlackWeb({ botToken, appToken = null, testOrigin = null, lookup, timeoutMs = 15_000 }) {
  const base = slackApiBase(testOrigin);

  async function call(method, params = {}, { token = "bot", retries429 = 0, maxWaitMs = 30_000 } = {}) {
    const bearer = token === "app" ? appToken : botToken;
    if (typeof bearer !== "string" || bearer === "") throw new SlackError(`no ${token} token`, token === "app" ? "no_app_token" : "no_bot_token", { permanent: true });
    for (let attempt = 0; ; attempt += 1) {
      let response;
      try {
        response = await slackRequest(`${base}${method}`, {
          method: "POST",
          headers: { authorization: `Bearer ${bearer}`, "content-type": "application/x-www-form-urlencoded; charset=utf-8", accept: "application/json" },
          body: formBody(params),
          testOrigin,
          lookup,
          timeoutMs,
        });
      } catch (error) {
        if (error instanceof EgressError) throw new SlackError(`${method}: ${error.message}`, error.code === "timeout" ? "timeout" : "network");
        throw error;
      }
      if (response.status === 429) {
        const wait = retryAfterMs(response.headers["retry-after"]);
        if (attempt < retries429 && wait <= maxWaitMs) {
          await sleep(wait);
          continue;
        }
        throw new SlackError(`${method}: rate limited`, "ratelimited", { status: 429, retryAfterMs: wait });
      }
      let json = null;
      try {
        json = JSON.parse(response.body.toString("utf8"));
      } catch {
        json = null;
      }
      if (json === null || typeof json !== "object") {
        throw new SlackError(`${method}: Slack answered ${response.status} without JSON`, response.status >= 500 ? "service_unavailable" : "bad_response", { status: response.status });
      }
      if (json.ok !== true) {
        const code = typeof json.error === "string" ? json.error : "unknown_error";
        throw new SlackError(`${method}: ${code}`, code, { status: response.status, permanent: !TRANSIENT.has(code) });
      }
      return json;
    }
  }

  return {
    call,
    authTest: () => call("auth.test"),
    connectionsOpen: () => call("apps.connections.open", {}, { token: "app", retries429: 1 }),
    postMessage: ({ channel, text, blocks }) => call("chat.postMessage", { channel, text, blocks, unfurl_links: false, unfurl_media: false }),
    reactionsAdd: ({ channel, name, timestamp }) => call("reactions.add", { channel, name, timestamp }, { retries429: 1, maxWaitMs: 5000 }),
    reactionsRemove: ({ channel, name, timestamp }) => call("reactions.remove", { channel, name, timestamp }, { retries429: 1, maxWaitMs: 5000 }),
    history: ({ channel, oldest, limit = 200, cursor }) => call("conversations.history", { channel, oldest, limit, cursor, inclusive: false }, { retries429: 2 }),
    revoke: () => call("auth.revoke"),
    /** A user's record (the gateway reads only `enterprise_user.enterprise_id`, on an org-wide install). */
    usersInfo: ({ user }) => call("users.info", { user }),
    /**
     * A file Slack hosts (`url_private_download`), with the bot token, at most `maxBytes`:
     * a Buffer. EgressError too_large past the cap; SlackError on a refusal.
     */
    async download(url, { maxBytes, timeoutMs: downloadMs = 120_000 }) {
      const chunks = [];
      let response;
      try {
        response = await slackRequest(url, { method: "GET", headers: { authorization: `Bearer ${botToken}` }, testOrigin, lookup, timeoutMs: downloadMs, maxBytes, sink: (chunk) => chunks.push(chunk) });
      } catch (error) {
        if (error instanceof EgressError && error.code === "too_large") throw new SlackError(error.message, "too_large", { permanent: true });
        if (error instanceof EgressError) throw new SlackError(`download: ${error.message}`, ["not_slack", "https_required", "bad_url", "redirect_refused"].includes(error.code) ? "refused" : "network", { permanent: error.code !== "network" && error.code !== "timeout" });
        throw error;
      }
      if (response.status !== 200) throw new SlackError(`download: Slack answered ${response.status}`, "download_failed", { status: response.status, permanent: response.status < 500 });
      // Slack answers an HTML sign-in page (200) to a request whose token it didn't take.
      if (String(response.headers["content-type"] ?? "").startsWith("text/html")) throw new SlackError("download: Slack sent a sign-in page instead of the file", "download_failed", { permanent: true });
      return Buffer.concat(chunks);
    },
  };
}

/**
 * The app's Socket Mode link. `onEnvelope(message)` gets every envelope (`events_api`,
 * `interactive`, `slash_commands`) and must resolve once it is journaled; its ack follows.
 * Events: `ready` ({ reconnected, downSince }) when a link's hello arrives and none was live
 * before; `down` (at) when the last live link is gone; `fatal` (error); `note` (text, for the log).
 */
export class SocketModeClient extends EventEmitter {
  #web;
  #testOrigin;
  #lookup;
  #onEnvelope;
  #links = new Set();
  #stopping = false;
  #reconnecting = false;
  #replacing = false;
  #backoffMs;
  #timers = new Set();
  #downSince = null;
  #everReady = false;
  #helloTimeoutMs;
  #pingMs;
  #staleMs;
  #minBackoffMs;
  #maxBackoffMs;
  #maxRateLimitMs;
  #seq = 0;

  constructor({ web, testOrigin = null, lookup, onEnvelope, helloTimeoutMs = 10_000, pingMs = 30_000, staleMs = 90_000, minBackoffMs = 1000, maxBackoffMs = 30_000, maxRateLimitMs = MAX_RECONNECT_RATE_LIMIT_MS }) {
    super();
    this.#web = web;
    this.#testOrigin = testOrigin;
    this.#lookup = lookup;
    this.#onEnvelope = onEnvelope;
    this.#helloTimeoutMs = helloTimeoutMs;
    this.#pingMs = pingMs;
    this.#staleMs = staleMs;
    this.#minBackoffMs = minBackoffMs;
    this.#maxBackoffMs = maxBackoffMs;
    this.#maxRateLimitMs = maxRateLimitMs;
    this.#backoffMs = minBackoffMs;
  }

  /** Links whose hello arrived and that haven't closed. */
  get live() {
    return [...this.#links].filter((link) => link.hello && !link.closed).length;
  }

  start() {
    const watch = setInterval(() => this.#watch(), Math.min(this.#pingMs, 15_000));
    watch.unref?.();
    this.#timers.add(watch);
    void this.#reconnect();
  }

  stop() {
    this.#stopping = true;
    for (const timer of this.#timers) clearTimeout(timer);
    this.#timers.clear();
    for (const link of this.#links) {
      link.byUs = true;
      link.ws.close(CLOSE_CODES.normal, "stopping");
    }
  }

  #later(ms, fn) {
    const timer = setTimeout(() => {
      this.#timers.delete(timer);
      fn();
    }, ms);
    timer.unref?.();
    this.#timers.add(timer);
  }

  #watch() {
    const now = Date.now();
    for (const link of this.#links) {
      if (!link.hello || link.closed) continue;
      if (now - link.ws.lastReceivedAt > this.#staleMs) {
        this.emit("note", `link ${link.id}: nothing heard for ${Math.round((now - link.ws.lastReceivedAt) / 1000)} s; reconnecting`);
        link.ws.terminate();
      } else if (now - link.ws.lastReceivedAt > this.#pingMs) link.ws.ping();
    }
  }

  /** Opens one link and resolves when its hello arrives (rejects on failure). */
  async #open() {
    const opened = await this.#web.connectionsOpen();
    if (typeof opened.url !== "string") throw new SlackError("apps.connections.open gave no URL", "bad_response");
    const checked = checkSlackUrl(opened.url, { testOrigin: this.#testOrigin });
    if (checked.url.protocol !== "wss:" && checked.url.protocol !== "ws:") throw new SlackError("the Socket Mode URL isn't a WebSocket", "bad_response", { permanent: true });
    const target = await resolveSlackTarget(checked, { lookup: this.#lookup });
    const id = ++this.#seq;
    return new Promise((resolve, reject) => {
      const ws = connectWebSocket(target, { path: checked.path, timeoutMs: this.#helloTimeoutMs });
      const link = { id, ws, hello: false, closed: false, byUs: false };
      this.#links.add(link);
      const helloTimer = setTimeout(() => {
        if (!link.hello) {
          link.byUs = true;
          ws.terminate();
          reject(new SlackError("no hello on the Socket Mode link", "timeout"));
        }
      }, this.#helloTimeoutMs);
      helloTimer.unref?.();
      ws.on("error", (error) => this.emit("note", `link ${id}: ${redactTokens(error?.message ?? error)}`));
      ws.on("message", (text) => {
        let message;
        try {
          message = JSON.parse(text);
        } catch {
          return;
        }
        if (message?.type === "hello") {
          if (link.hello) return;
          link.hello = true;
          clearTimeout(helloTimer);
          const wasDown = this.live === 1;
          resolve(link);
          if (wasDown) this.#ready();
          return;
        }
        this.#onMessage(link, message);
      });
      ws.on("close", (code, reason) => {
        clearTimeout(helloTimer);
        link.closed = true;
        this.#links.delete(link);
        if (!link.hello) reject(new SlackError(`the Socket Mode link closed before its hello (${code})`, "network"));
        if (!link.hello || link.byUs || this.#stopping) return;
        this.emit("note", `link ${id} closed (${code}${reason ? ` ${reason}` : ""})`);
        // A replacement already opening (a disconnect warning, the old link closed before its hello):
        // it, not a second connect, brings the link back; #overlap reconnects if it fails.
        if (this.live === 0 && this.#replacing) this.#downSince = Date.now();
        else if (this.live === 0) {
          this.#downSince = Date.now();
          this.emit("down", this.#downSince);
          void this.#reconnect();
        }
      });
    });
  }

  #ready() {
    const reconnected = this.#everReady;
    this.#everReady = true;
    const downSince = this.#downSince;
    this.#downSince = null;
    this.#backoffMs = this.#minBackoffMs;
    this.emit("ready", { reconnected, downSince });
  }

  async #reconnect() {
    if (this.#reconnecting || this.#stopping) return;
    this.#reconnecting = true;
    try {
      while (!this.#stopping && this.live === 0) {
        try {
          await this.#open();
          return;
        } catch (error) {
          if (this.#stopping) return;
          if (isAuthError(error) || error?.permanent) {
            this.emit("fatal", error);
            this.stop();
            return;
          }
          const wait = error?.code === "ratelimited" ? Math.min(Math.max(error.retryAfterMs ?? 0, this.#backoffMs), this.#maxRateLimitMs) : this.#backoffMs;
          this.emit("note", `connecting failed (${redactTokens(error?.message ?? error)}); retrying in ${Math.round(wait / 1000)} s`);
          await new Promise((resolve) => this.#later(wait, resolve));
          this.#backoffMs = Math.min(this.#backoffMs * 2, this.#maxBackoffMs);
        }
      }
    } finally {
      this.#reconnecting = false;
    }
  }

  /** A `disconnect` warning: a new link first, the old one closed after the new one's hello. */
  async #overlap(old) {
    if (this.#replacing || this.#stopping) return;
    this.#replacing = true;
    try {
      await this.#open();
      old.byUs = true;
      old.ws.close(CLOSE_CODES.normal, "replaced");
    } catch (error) {
      this.emit("note", `the replacement link failed (${redactTokens(error?.message ?? error)}); keeping the old one until it closes`);
    } finally {
      this.#replacing = false;
    }
    if (this.live === 0 && !this.#stopping) {
      this.#downSince ??= Date.now();
      this.emit("down", this.#downSince);
      void this.#reconnect();
    }
  }

  #onMessage(link, message) {
    if (message?.type === "disconnect") {
      const reason = message.reason;
      if (reason === "link_disabled") {
        this.emit("fatal", new SlackError("Socket Mode is turned off for this app", "link_disabled", { permanent: true }));
        this.stop();
        return;
      }
      this.emit("note", `link ${link.id}: disconnect (${reason ?? "no reason"}); opening a new link first`);
      void this.#overlap(link);
      return;
    }
    if (typeof message?.envelope_id !== "string") return;
    void this.#deliver(link, message);
  }

  async #deliver(link, message) {
    try {
      await this.#onEnvelope(message);
    } catch (error) {
      // Not journaled: no ack, so Slack delivers it again.
      this.emit("note", `envelope not handled (${redactTokens(error?.message ?? error)}); leaving it for Slack to redeliver`);
      return;
    }
    const ack = JSON.stringify({ envelope_id: message.envelope_id });
    if (link.ws.state === "open") link.ws.send(ack);
    else [...this.#links].find((other) => other.hello && other.ws.state === "open")?.ws.send(ack);
  }
}

/** A token check error for the control API: `code` bad_app_token | bad_bot_token | network. */
const tokenError = (code, message) => Object.assign(new Error(message), { code });

/**
 * Checks a pasted token pair (control API, PUT tokens): `auth.test` with the bot token, then
 * `apps.connections.open` with the app token (a ticket, never connected). `slackApi`: the dev
 * test origin string (null in the product). Resolves `{ ok, teamId, teamName, enterpriseId, enterpriseInstall,
 * botUserId, botId, appId }`; throws an Error with `code` bad_app_token | bad_bot_token | network.
 */
export async function validateSlackTokens({ appToken, botToken }, { slackApi = null, lookup } = {}) {
  if (typeof appToken !== "string" || !APP_TOKEN.test(appToken.trim())) throw tokenError("bad_app_token", "The app-level token starts with xapp-.");
  if (typeof botToken !== "string" || !BOT_TOKEN.test(botToken.trim())) throw tokenError("bad_bot_token", "The bot token starts with xoxb-.");
  const testOrigin = parseTestOrigin(slackApi);
  const web = createSlackWeb({ appToken: appToken.trim(), botToken: botToken.trim(), testOrigin, lookup, timeoutMs: 10_000 });
  const transient = (error) => !(error instanceof SlackError) || TRANSIENT.has(error.code) || error.code === "bad_response";
  let auth;
  try {
    auth = await web.authTest();
  } catch (error) {
    if (transient(error)) throw tokenError("network", `Couldn't reach Slack (${redactTokens(error?.message ?? error)}).`);
    throw tokenError("bad_bot_token", `Slack refused the bot token (${error.code}).`);
  }
  if (typeof auth.team_id !== "string" || typeof auth.user_id !== "string") throw tokenError("bad_bot_token", "Slack's answer for the bot token names no workspace or bot user.");
  let opened;
  try {
    opened = await web.connectionsOpen();
  } catch (error) {
    if (transient(error)) throw tokenError("network", `Couldn't reach Slack (${redactTokens(error?.message ?? error)}).`);
    throw tokenError("bad_app_token", `Slack refused the app-level token (${error.code}); it needs the connections:write scope and Socket Mode on.`);
  }
  let linkAppId = null;
  try {
    linkAppId = new URL(opened.url).searchParams.get("app_id");
  } catch {
    linkAppId = null;
  }
  const appId = typeof auth.app_id === "string" ? auth.app_id : linkAppId;
  if (linkAppId && typeof auth.app_id === "string" && linkAppId !== auth.app_id) throw tokenError("bad_app_token", "The two tokens belong to different Slack apps.");
  // A Grid workspace names its organization; only an org-wide install (`is_enterprise_install`) lets
  // that organization's other workspaces in (a workspace install on Grid is that workspace alone).
  const enterpriseId = typeof auth.enterprise_id === "string" && auth.enterprise_id !== "" ? auth.enterprise_id : null;
  return { ok: true, teamId: auth.team_id, teamName: typeof auth.team === "string" ? auth.team : null, enterpriseId, enterpriseInstall: enterpriseId !== null && auth.is_enterprise_install === true, botUserId: auth.user_id, botId: typeof auth.bot_id === "string" ? auth.bot_id : null, appId: appId ?? null };
}

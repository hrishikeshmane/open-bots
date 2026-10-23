// Telegram for the gateway child (docs/hld/channels.md §2.2, §3.1–3.3): the Bot API calls it
// makes. Everything goes out through egress.mjs `telegramRequest` (exactly api.telegram.org, https,
// DNS-pinned; the dev test origin only from a dev test config), so nothing here opens a socket.
//
// Calls are JSON POSTs to `/bot<token>/<method>` (the token sits in the path, Telegram's design: it
// is never logged, `redactTelegramTokens` scrubs every message). `ok: false` → TelegramError with
// Telegram's `error_code`: 401/404 `unauthorized` (a revoked or wrong token: fatal), 409
// `conflict` (another getUpdates poller or a webhook: the gateway stands down after 3 in a row),
// 429 `ratelimited` with `retryAfterMs` from `parameters.retry_after` (honoured, capped at
// MAX_RETRY_AFTER_MS), 400 `bad_request` (with Telegram's description; a reply it can't parse as
// HTML is sent again as plain text by the gateway), 403 `forbidden` (the owner blocked the bot).
//
//   getMe, deleteWebhook (at start: a webhook and getUpdates exclude each other), getUpdates (long
//   poll, timeout 30), sendMessage (HTML, link previews off), sendChatAction (typing), getFile +
//   the file download (capped like Slack's: 25 MB), sendDocument (multipart, files out).
//
// `validateTelegramToken` is what the control API runs on PUT tokens (getMe only).
import * as crypto from "node:crypto";

import { EgressError, MAX_FILE_BYTES, parseTestOrigin, retryAfterMs, telegramRequest } from "./egress.mjs";

/** A bot token as BotFather hands it out: `<bot id>:<35 characters>`. */
export const TELEGRAM_TOKEN = /^\d{5,15}:[A-Za-z0-9_-]{30,64}$/;
/** A token anywhere in a text (a URL's `/bot<token>/`, an error), for redaction. */
const ANY_TOKEN = /(\d{5,15}):[A-Za-z0-9_-]{30,64}/g;
/** The long poll's own timeout (s): Telegram holds the request open this long when nothing is new. */
export const POLL_TIMEOUT_S = 30;
/** The longest a `retry_after` is waited (Telegram may ask for more; the gateway tries again then). */
export const MAX_RETRY_AFTER_MS = 5 * 60_000;
/** Files out: the channels' cap (egress.mjs). Files in: Telegram's own download limit for bots, 20 MB. */
export { MAX_FILE_BYTES };
export const TELEGRAM_DOWNLOAD_MAX_BYTES = 20 * 1024 * 1024;

/** `text` with every bot token replaced by `<bot id>:[redacted]` (logs, status details, IPC errors). */
export const redactTelegramTokens = (text) => String(text ?? "").replace(ANY_TOKEN, (_all, id) => `${id}:[redacted]`);

/** A Bot API refusal or failure. `code`: unauthorized | conflict | ratelimited | bad_request | forbidden | not_found | network | timeout | bad_response | too_large. */
export class TelegramError extends Error {
  constructor(message, code, { status = null, retryAfterMs = null, permanent = false, description = null } = {}) {
    super(redactTelegramTokens(message));
    this.name = "TelegramError";
    this.code = code;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
    this.permanent = permanent;
    this.description = description === null ? null : redactTelegramTokens(description).slice(0, 200);
  }
}

/** `retry_after` (seconds) in ms, between 1 s and MAX_RETRY_AFTER_MS; `fallbackMs` when absent. */
export function retryAfterOf(parameters, { fallbackMs = 1000, maxMs = MAX_RETRY_AFTER_MS } = {}) {
  // Egress's reading (seconds, at least 1 s, capped): Telegram's `parameters.retry_after` is seconds.
  const seconds = parameters?.retry_after;
  return typeof seconds === "number" && seconds >= 0 ? retryAfterMs(String(seconds), { fallbackMs, maxMs }) : fallbackMs;
}

const codeOf = (status) => (status === 401 || status === 404 ? "unauthorized" : status === 409 ? "conflict" : status === 429 ? "ratelimited" : status === 403 ? "forbidden" : status === 400 ? "bad_request" : status >= 500 ? "service_unavailable" : "bad_response");

/** The Bot API's base for a token: Telegram's, or the dev test origin's. */
const apiBase = (testOrigin, token) => `${testOrigin ? testOrigin.origin : "https://api.telegram.org"}/bot${token}`;
const fileBase = (testOrigin, token) => `${testOrigin ? testOrigin.origin : "https://api.telegram.org"}/file/bot${token}`;

/** A file path `getFile` returned (`documents/file_7.pdf`): plain segments only. */
const FILE_PATH = /^(?!.*\.\.)[A-Za-z0-9_][A-Za-z0-9_./-]{0,255}$/;

/** A multipart/form-data body: string fields, and one file. */
function multipart(fields, file) {
  const boundary = `----openbots${crypto.randomBytes(12).toString("hex")}`;
  const parts = [];
  for (const [name, value] of Object.entries(fields)) {
    if (value === undefined || value === null) continue;
    parts.push(Buffer.from(`--${boundary}\r\ncontent-disposition: form-data; name="${name}"\r\n\r\n${String(value)}\r\n`));
  }
  if (file) {
    const filename = String(file.filename).replace(/["\r\n\\]/g, "_");
    parts.push(Buffer.from(`--${boundary}\r\ncontent-disposition: form-data; name="${file.field}"; filename="${filename}"\r\ncontent-type: application/octet-stream\r\n\r\n`), file.bytes, Buffer.from("\r\n"));
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return { body: Buffer.concat(parts), contentType: `multipart/form-data; boundary=${boundary}` };
}

/**
 * The Bot API client. `testOrigin`: parseTestOrigin's result (null in the product). The token
 * stays in this closure; nothing returned carries it.
 */
export function createTelegramApi({ botToken, testOrigin = null, lookup, timeoutMs = 15_000 }) {
  if (typeof botToken !== "string" || !TELEGRAM_TOKEN.test(botToken)) throw new TelegramError("no usable bot token", "unauthorized", { permanent: true });
  const base = apiBase(testOrigin, botToken);

  async function call(method, params = {}, { timeout = timeoutMs, body: raw = null } = {}) {
    let response;
    try {
      const body = raw ?? { body: Buffer.from(JSON.stringify(params ?? {})), contentType: "application/json" };
      response = await telegramRequest(`${base}/${method}`, { method: "POST", headers: { "content-type": body.contentType, accept: "application/json" }, body: body.body, testOrigin, lookup, timeoutMs: timeout });
    } catch (error) {
      if (error instanceof EgressError) throw new TelegramError(`${method}: ${error.message}`, error.code === "timeout" ? "timeout" : "network");
      throw new TelegramError(`${method}: ${error?.message ?? error}`, "network");
    }
    let json = null;
    try {
      json = JSON.parse(response.body.toString("utf8"));
    } catch {
      json = null;
    }
    if (json === null || typeof json !== "object") throw new TelegramError(`${method}: Telegram answered ${response.status} without JSON`, response.status >= 500 ? "service_unavailable" : "bad_response", { status: response.status });
    if (json.ok !== true) {
      const status = Number.isInteger(json.error_code) ? json.error_code : response.status;
      const code = codeOf(status);
      const description = typeof json.description === "string" ? json.description : null;
      throw new TelegramError(`${method}: ${status} ${description ?? code}`, code, {
        status,
        description,
        retryAfterMs: code === "ratelimited" ? retryAfterOf(json.parameters) : null,
        permanent: code === "unauthorized" || code === "forbidden" || code === "bad_request",
      });
    }
    return json.result;
  }

  return {
    getMe: () => call("getMe"),
    deleteWebhook: () => call("deleteWebhook", { drop_pending_updates: false }),
    /** The long poll: Telegram answers within `timeout` s; the request's own deadline is longer. */
    getUpdates: ({ offset, timeout = POLL_TIMEOUT_S, limit = 100 }) => call("getUpdates", { ...(offset ? { offset } : {}), timeout, limit, allowed_updates: ["message"] }, { timeout: (timeout + 15) * 1000 }),
    sendMessage: ({ chatId, html, text }) => call("sendMessage", html !== undefined ? { chat_id: chatId, text: html, parse_mode: "HTML", link_preview_options: { is_disabled: true } } : { chat_id: chatId, text, link_preview_options: { is_disabled: true } }),
    sendChatAction: ({ chatId, action = "typing" }) => call("sendChatAction", { chat_id: chatId, action }),
    getFile: ({ fileId }) => call("getFile", { file_id: fileId }),
    /** A file as bytes (at most `maxBytes`): getFile's `file_path` from the file base. */
    async download(filePath, { maxBytes = MAX_FILE_BYTES, timeoutMs: downloadMs = 120_000 } = {}) {
      if (typeof filePath !== "string" || !FILE_PATH.test(filePath)) throw new TelegramError("download: Telegram gave an odd file path", "bad_response", { permanent: true });
      const chunks = [];
      let response;
      try {
        response = await telegramRequest(`${fileBase(testOrigin, botToken)}/${filePath}`, { method: "GET", testOrigin, lookup, timeoutMs: downloadMs, maxBytes, sink: (chunk) => chunks.push(chunk) });
      } catch (error) {
        if (error instanceof EgressError && error.code === "too_large") throw new TelegramError(error.message, "too_large", { permanent: true });
        if (error instanceof EgressError) throw new TelegramError(`download: ${error.message}`, "network", { permanent: error.code !== "network" && error.code !== "timeout" });
        throw error;
      }
      if (response.status !== 200) throw new TelegramError(`download: Telegram answered ${response.status}`, "download_failed", { status: response.status, permanent: response.status < 500 });
      return Buffer.concat(chunks);
    },
    /** A document to a chat (files out): multipart, at most MAX_FILE_BYTES. */
    sendDocument: ({ chatId, filename, bytes, caption = null }) => {
      if (!Buffer.isBuffer(bytes) || bytes.length > MAX_FILE_BYTES) throw new TelegramError("sendDocument: over the file cap", "too_large", { permanent: true });
      return call("sendDocument", null, { timeout: 120_000, body: multipart({ chat_id: chatId, ...(caption ? { caption } : {}) }, { field: "document", filename, bytes }) });
    },
  };
}

/** A token check error for the control API: `code` bad_bot_token | network. */
const tokenError = (code, message) => Object.assign(new Error(message), { code });

/**
 * Checks a pasted bot token (control API, PUT tokens): `getMe`. `telegramApi`: the dev test
 * origin string (null in the product). Resolves `{ ok, botId, username, name }`; throws an Error
 * with `code` bad_bot_token | network.
 */
export async function validateTelegramToken(botToken, { telegramApi = null, lookup } = {}) {
  const token = typeof botToken === "string" ? botToken.trim() : "";
  if (!TELEGRAM_TOKEN.test(token)) throw tokenError("bad_bot_token", "A bot token looks like 123456789:AA… (from @BotFather).");
  const api = createTelegramApi({ botToken: token, testOrigin: parseTestOrigin(telegramApi), lookup, timeoutMs: 10_000 });
  let me;
  try {
    me = await api.getMe();
  } catch (error) {
    if (error instanceof TelegramError && error.code === "unauthorized") throw tokenError("bad_bot_token", "Telegram didn't accept the bot token.");
    throw tokenError("network", `Couldn't reach Telegram (${redactTelegramTokens(error?.message ?? error)}).`);
  }
  if (me === null || typeof me !== "object" || me.is_bot !== true || !Number.isSafeInteger(me.id)) throw tokenError("bad_bot_token", "That token isn't a bot's.");
  // The token's own id must be the bot's: a pasted token for another bot is caught here.
  if (String(me.id) !== token.split(":")[0]) throw tokenError("bad_bot_token", "Telegram's answer names another bot than the token's.");
  return { ok: true, botId: String(me.id), username: typeof me.username === "string" ? me.username : null, name: typeof me.first_name === "string" ? me.first_name : null };
}


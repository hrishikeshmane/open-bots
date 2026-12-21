// Outbound HTTP for the channel gateways (docs/hld/channels.md §3.1), the channels' only door out.
// It wraps notify/egress.mjs (`resolveServer`'s address checks and DNS pinning) with a host
// allowlist per surface, so a token-bearing request can only ever reach its platform (Telegram:
// exactly `api.telegram.org`, https on 443, through the same pinned sender: `telegramRequest`):
//
//   - hosts `slack.com` and `*.slack.com` only (`files.slack.com` and the Socket Mode
//     `wss-*.slack.com` included; `slack.com.evil.com` is not), https/wss on 443 only, no
//     credentials in the URL;
//   - every address the name resolves to must be public (never `allowPrivate`), and the
//     connection goes to exactly the address that was checked (TLS still verifies the name);
//   - redirects only to another allowlisted URL, at most 3; a deadline over the whole chain; the
//     body capped (a bigger one is refused, never truncated); status and headers returned (the
//     caller reads Retry-After);
//   - the one exception: the dev test service origin (gateway.json `slackApi`), exactly
//     `http://127.0.0.1:<port>` on a port that is none of the user's T3 or the launcher's own.
//     Tests and the e2e point the gateway at the stub Slack with it; it is never a product flag
//     (the service passes it only from a dev test config), and a URL Slack hands out (the
//     Socket Mode link, a file) must then be on that same origin.
import * as http from "node:http";
import * as https from "node:https";
import * as net from "node:net";

import { boundedLookupAll } from "../boundedLookup.mjs";
import { EgressError, LAUNCHER_DEFAULT_PORTS, resolveServer } from "../notify/egress.mjs";

export { EgressError };

/** Ports the dev test origin may never be: the user's T3 (3773/3774), the launcher's own, the dev stack's. */
const REFUSED_TEST_PORTS = new Set([3773, 3774, 4773, 4779, 5174, 5284, 5384, 5484, ...LAUNCHER_DEFAULT_PORTS]);
/** The channels' file cap, in and out, on every surface (Telegram's bot downloads stop at 20 MB before it). */
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
/** A JSON answer from the Web API is small; the gateway's history page is the biggest. */
export const MAX_JSON_BYTES = 2 * 1024 * 1024;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/**
 * The dev test origin from gateway.json `slackApi`: null for none, else `{ origin, port }`.
 * Throws EgressError(bad_test_origin) for anything but exactly `http://127.0.0.1:<port>`.
 */
export function parseTestOrigin(value) {
  if (value === null || value === undefined) return null;
  const match = typeof value === "string" ? /^http:\/\/127\.0\.0\.1:(\d{1,5})$/.exec(value) : null;
  const port = match ? Number(match[1]) : NaN;
  if (!match || port < 1024 || port > 65535) throw new EgressError("the test Slack origin must be exactly http://127.0.0.1:<port>", "bad_test_origin", "not_url");
  if (REFUSED_TEST_PORTS.has(port)) throw new EgressError(`port ${port} belongs to another server on this machine; refusing it as the test Slack`, "bad_test_origin", "launcher_port");
  return Object.freeze({ origin: value, port });
}

/** Whether a host name is Slack's: `slack.com` or a name under it, plain DNS labels only. */
export function isSlackHost(host) {
  if (typeof host !== "string") return false;
  const name = host.toLowerCase();
  if (name !== "slack.com" && !name.endsWith(".slack.com")) return false;
  return name.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
}

/**
 * A URL the gateway may request: `{ url, kind: "slack" | "test", host, port, path }` (path with
 * its query). Throws EgressError: bad_url, not_slack, https_required.
 */
export function checkSlackUrl(value, { testOrigin = null } = {}) {
  let url;
  try {
    url = value instanceof URL ? value : new URL(String(value));
  } catch {
    throw new EgressError("not a URL", "bad_url", "not_url");
  }
  if (url.username || url.password) throw new EgressError("no credentials in a Slack URL", "bad_url", "credentials");
  const path = `${url.pathname || "/"}${url.search}`;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (testOrigin !== null && (url.protocol === "http:" || url.protocol === "ws:") && host === "127.0.0.1" && Number(url.port) === testOrigin.port) {
    return { url, kind: "test", host, port: testOrigin.port, path };
  }
  if (!isSlackHost(host)) throw new EgressError(`${host || "that URL"} isn't Slack; the gateway talks only to slack.com`, "not_slack", "host");
  if (url.protocol !== "https:" && url.protocol !== "wss:") throw new EgressError("Slack is reached over https or wss only", "https_required", "scheme");
  if (url.port !== "" && url.port !== "443") throw new EgressError("Slack is reached on port 443 only", "not_slack", "port");
  return { url, kind: "slack", host: host.toLowerCase(), port: 443, path };
}

/**
 * Where to connect for a checked URL: the pinned `{ url, host, port, address, family }`
 * (`url.protocol` https: or http:). Slack's names go through `resolveServer` with no private
 * address allowed; the test origin is loopback by construction.
 */
// Slack's and Telegram's names are looked up on the event loop with one deadline (boundedLookup.mjs):
// a lookup in flight never holds the exit of a gateway or of the launcher (its token check), and
// every request still goes only to the address resolveServer checked (`once`, wsClient.mjs).
const CHANNEL_LOOKUP = boundedLookupAll();

export async function resolveSlackTarget(checked, { lookup = CHANNEL_LOOKUP } = {}) {
  if (checked.kind === "test") {
    return { url: new URL(`http://127.0.0.1:${checked.port}`), host: "127.0.0.1", port: checked.port, address: "127.0.0.1", family: 4, private: true };
  }
  const parsed = { url: new URL(`https://${checked.host}`), host: checked.host, port: 443, path: "" };
  return resolveServer(parsed, { allowPrivate: false, ...(lookup ? { lookup } : {}) });
}

/** Retry-After (seconds, or an HTTP date) in ms, at least 1 s, at most `maxMs`; `fallbackMs` when absent or unreadable. */
export function retryAfterMs(value, { fallbackMs = 1000, maxMs = 3_600_000, now = Date.now() } = {}) {
  const text = Array.isArray(value) ? value[0] : value;
  if (text === undefined || text === null || String(text).trim() === "") return fallbackMs;
  const trimmed = String(text).trim();
  let ms;
  if (/^\d+(\.\d+)?$/.test(trimmed)) ms = Math.ceil(Number(trimmed) * 1000);
  else {
    const at = Date.parse(trimmed);
    if (!Number.isFinite(at)) return fallbackMs;
    ms = at - now;
  }
  return Math.min(Math.max(ms, 1000), maxMs);
}

function once(target, { method, path, headers, body, timeoutMs, maxBytes, sink }) {
  return new Promise((resolve, reject) => {
    const client = target.url.protocol === "https:" ? https : http;
    const literal = net.isIP(target.host) !== 0;
    const payload = body === undefined || body === null ? undefined : Buffer.from(body);
    let finished = false;
    const finish = (fn, value) => {
      if (finished) return;
      finished = true;
      clearTimeout(deadline);
      fn(value);
    };
    const request = client.request(
      {
        method,
        host: target.host,
        port: target.port,
        path,
        headers: { ...headers, ...(payload ? { "content-length": payload.length } : {}) },
        lookup: (_host, options, callback) => (options?.all ? callback(null, [{ address: target.address, family: target.family }]) : callback(null, target.address, target.family)),
        ...(literal ? {} : { servername: target.host }),
        // Explicit, so no environment (NODE_TLS_REJECT_UNAUTHORIZED) or default can turn it off.
        ...(client === https ? { rejectUnauthorized: true } : {}),
        agent: false,
      },
      (response) => {
        const status = response.statusCode ?? 0;
        const redirect = REDIRECTS.has(status) && typeof response.headers.location === "string";
        const declared = Number(response.headers["content-length"]);
        if (!redirect && Number.isFinite(declared) && declared > maxBytes) {
          finish(reject, new EgressError(`the answer is ${declared} bytes, over the ${maxBytes}-byte cap`, "too_large"));
          return request.destroy();
        }
        const chunks = [];
        let size = 0;
        response.on("data", (chunk) => {
          if (redirect) return;
          size += chunk.length;
          if (size > maxBytes) {
            finish(reject, new EgressError(`the answer is over the ${maxBytes}-byte cap`, "too_large"));
            return request.destroy();
          }
          if (sink) sink(chunk);
          else chunks.push(chunk);
        });
        response.on("end", () => finish(resolve, { status, headers: response.headers, body: sink ? null : Buffer.concat(chunks), bytes: size, redirect }));
        response.on("error", (error) => finish(reject, new EgressError(`the answer broke off (${error?.code ?? "error"})`, "network")));
        response.on("aborted", () => finish(reject, new EgressError("the answer broke off", "network")));
      },
    );
    const deadline = setTimeout(() => {
      request.destroy();
      finish(reject, new EgressError(`no answer within ${Math.round(timeoutMs / 1000)} s`, "timeout"));
    }, Math.max(1, timeoutMs));
    request.on("error", (error) => finish(reject, error instanceof EgressError ? error : new EgressError(`could not reach ${target.host} (${error?.code ?? error?.message ?? "error"})`, "network")));
    request.end(payload);
  });
}

/**
 * One request to Slack (or the test origin): `{ status, headers, body (Buffer, null with a
 * sink), bytes, url (the last one) }`. `sink(chunk)`: stream the body instead of buffering it
 * (a file download), still capped by `maxBytes`. Redirects are followed only to allowlisted
 * URLs (EgressError redirect_refused otherwise), at most `maxRedirects`.
 */
export async function slackRequest(value, { method = "GET", headers = {}, body, testOrigin = null, lookup, timeoutMs = 15_000, maxBytes = MAX_JSON_BYTES, sink, maxRedirects = 3 } = {}) {
  const started = Date.now();
  let checked = checkSlackUrl(value, { testOrigin });
  let currentMethod = method;
  let currentBody = body;
  for (let hop = 0; ; hop += 1) {
    const left = timeoutMs - (Date.now() - started);
    if (left <= 0) throw new EgressError(`no answer within ${Math.round(timeoutMs / 1000)} s`, "timeout");
    const target = await resolveSlackTarget(checked, { lookup });
    const result = await once(target, { method: currentMethod, path: checked.path, headers, body: currentBody, timeoutMs: left, maxBytes, sink });
    if (!result.redirect) return { ...result, url: checked.url.href };
    if (hop >= maxRedirects) throw new EgressError(`more than ${maxRedirects} redirects`, "redirect_refused", "count");
    let next;
    try {
      next = checkSlackUrl(new URL(result.headers.location, checked.url), { testOrigin });
    } catch (error) {
      throw new EgressError(`a redirect off Slack was refused (${error.message})`, "redirect_refused", "host");
    }
    // The test origin redirects only to itself; Slack only within Slack.
    if (next.kind !== checked.kind) throw new EgressError("a redirect between the test service and Slack was refused", "redirect_refused", "host");
    if (result.status === 303 || ((result.status === 301 || result.status === 302) && currentMethod === "POST")) {
      currentMethod = "GET";
      currentBody = undefined;
    }
    checked = next;
  }
}

// ---- Telegram: exactly api.telegram.org -------------------------------------------------------

export const TELEGRAM_HOST = "api.telegram.org";

/**
 * A URL the Telegram gateway may request: `{ url, kind: "telegram" | "test", host, port, path }`.
 * Exactly `https://api.telegram.org` (no other name, no subdomain, port 443, no userinfo), or the
 * dev test origin. Throws EgressError: bad_url, not_telegram, https_required.
 */
export function checkTelegramUrl(value, { testOrigin = null } = {}) {
  let url;
  try {
    url = value instanceof URL ? value : new URL(String(value));
  } catch {
    throw new EgressError("not a URL", "bad_url", "not_url");
  }
  if (url.username || url.password) throw new EgressError("no credentials in a Telegram URL", "bad_url", "credentials");
  const path = `${url.pathname || "/"}${url.search}`;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (testOrigin !== null && url.protocol === "http:" && host === "127.0.0.1" && Number(url.port) === testOrigin.port) return { url, kind: "test", host, port: testOrigin.port, path };
  if (host.toLowerCase() !== TELEGRAM_HOST) throw new EgressError(`${host || "that URL"} isn't Telegram; the gateway talks only to ${TELEGRAM_HOST}`, "not_telegram", "host");
  if (url.protocol !== "https:") throw new EgressError("Telegram is reached over https only", "https_required", "scheme");
  if (url.port !== "" && url.port !== "443") throw new EgressError("Telegram is reached on port 443 only", "not_telegram", "port");
  return { url, kind: "telegram", host: TELEGRAM_HOST, port: 443, path };
}

/**
 * One request to Telegram (or the test origin), through the same pinned sender as Slack's: `{
 * status, headers, body, bytes, url }`. Redirects are refused outright (the Bot API never sends
 * one; a file download is a plain GET). `sink`: stream the body, still capped by `maxBytes`.
 */
export async function telegramRequest(value, { method = "GET", headers = {}, body, testOrigin = null, lookup = CHANNEL_LOOKUP, timeoutMs = 15_000, maxBytes = MAX_JSON_BYTES, sink } = {}) {
  const checked = checkTelegramUrl(value, { testOrigin });
  const target = checked.kind === "test" ? await resolveSlackTarget(checked) : await resolveServer({ url: new URL(`https://${checked.host}`), host: checked.host, port: 443, path: "" }, { allowPrivate: false, ...(lookup ? { lookup } : {}) });
  const result = await once(target, { method, path: checked.path, headers, body, timeoutMs, maxBytes, sink });
  if (result.redirect) throw new EgressError("Telegram sent a redirect; refused", "redirect_refused", "host");
  return { ...result, url: checked.url.href };
}

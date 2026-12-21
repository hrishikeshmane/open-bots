// Push notifications config (ntfy), owned by the launcher. Everything lives in
// <state>/notifications/, never in a Bot folder, and the whole directory is read- and
// write-denied to Bots in the bots settings (botsSettings.mjs), the token file explicitly too:
//
//   config.json         the config below (0600)
//   secrets/ntfy-token  the optional ntfy access token (0600 in a 0700 dir); never sent back
//   secrets/vapid.json  the install's Web Push (VAPID) key pair, minted on the first subscription
//   secrets/webpush.json the browsers subscribed to Web Push (endpoints and keys: capabilities)
//   push-log.json       what was pushed (dedupe, hourly limits), written by the worker (0600)
//   status.json         the worker's state and its last delivery (0600)
//
// Writes come only from the control API (`PUT /v1/notifications`, a patch, validated here, the
// server URL checked by egress.mjs). bot-kit `notify/config.ts` mirrors the shape for bot-web.
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";

import { boundedLookupAll } from "../boundedLookup.mjs";
import { BOT_SLUG } from "../control/botState.mjs";
import { readEndpoints } from "../control/endpoints.mjs";
import { denyCoverage, readExecutorConfig } from "../control/executor.mjs";
import { GuardError, readManaged, removeManaged, writeManaged } from "../control/fsguard.mjs";
import { readAllowedOrigins } from "../control/token.mjs";
import { readRemote } from "../remote/config.mjs";
import { classifyAddress, EgressError, LAUNCHER_DEFAULT_PORTS, parseServerUrl, resolveServer } from "./egress.mjs";

export const CONFIG_FILE = "config.json";
export const SECRETS_DIR = "secrets";
export const TOKEN_FILE = "ntfy-token";
export const LOG_FILE = "push-log.json";
export const STATUS_FILE = "status.json";
/** PUT bodies are small; this is generous. */
export const MAX_NOTIFICATIONS_BODY = 16 * 1024;
const MAX_STORED = 64 * 1024;
const MAX_MUTED = 500;
const TOPIC = /^[A-Za-z0-9_-]{1,64}$/;
/** ntfy tokens are `tk_…`; any printable ASCII without spaces, as a bearer. */
const ACCESS_TOKEN = /^[\x21-\x7e]{1,256}$/;
const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const DEFAULT_NOTIFICATIONS = Object.freeze({
  version: 1,
  enabled: false,
  server: "https://ntfy.sh",
  topic: "",
  allowPrivateNetwork: false,
  privacy: "summary",
  events: Object.freeze({ needsYou: true, routineDone: true, failed: true, limits: true, replyReady: false, reminders: true }),
  quietHours: Object.freeze({ enabled: false, start: "22:00", end: "07:00", timeZone: null }),
  maxPerBotPerHour: 6,
  clickOrigin: null,
  mutedBots: Object.freeze([]),
});

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

export function notificationFiles(paths) {
  const dir = paths.notificationsDir;
  return {
    dir,
    config: path.join(dir, CONFIG_FILE),
    secrets: path.join(dir, SECRETS_DIR),
    token: path.join(dir, SECRETS_DIR, TOKEN_FILE),
    vapid: path.join(dir, SECRETS_DIR, "vapid.json"),
    subscriptions: path.join(dir, SECRETS_DIR, "webpush.json"),
    log: path.join(dir, LOG_FILE),
    status: path.join(dir, STATUS_FILE),
  };
}

function validZone(zone) {
  if (typeof zone !== "string" || zone.length === 0 || zone.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** An origin for push links: http(s)://host[:port] (a trailing "/" is dropped), nothing else. */
export function parseClickOrigin(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > 200) throw new GuardError(400, "clickOrigin must be an http(s) origin up to 200 characters");
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    throw new GuardError(400, "clickOrigin is not a URL");
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password || url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) {
    throw new GuardError(400, "clickOrigin must be just an origin, like https://bots.example.com");
  }
  return url.origin;
}

/** A stored config, read leniently: every field that is missing or wrong takes its default. */
export function normalizeConfig(value) {
  const raw = isRecord(value) ? value : {};
  const d = DEFAULT_NOTIFICATIONS;
  const flag = (input, fallback) => (typeof input === "boolean" ? input : fallback);
  const events = isRecord(raw.events) ? raw.events : {};
  const quiet = isRecord(raw.quietHours) ? raw.quietHours : {};
  let server = d.server;
  try {
    server = typeof raw.server === "string" ? parseServerUrl(raw.server).normalized : d.server;
  } catch {
    server = d.server;
  }
  let clickOrigin = null;
  try {
    clickOrigin = raw.clickOrigin === null || raw.clickOrigin === undefined ? null : parseClickOrigin(raw.clickOrigin);
  } catch {
    clickOrigin = null;
  }
  const topic = typeof raw.topic === "string" && TOPIC.test(raw.topic) ? raw.topic : "";
  return {
    version: 1,
    enabled: flag(raw.enabled, d.enabled) && topic !== "",
    server,
    topic,
    allowPrivateNetwork: flag(raw.allowPrivateNetwork, d.allowPrivateNetwork),
    privacy: raw.privacy === "title-only" ? "title-only" : "summary",
    events: { needsYou: flag(events.needsYou, true), routineDone: flag(events.routineDone, true), failed: flag(events.failed, true), limits: flag(events.limits, true), replyReady: flag(events.replyReady, false), reminders: flag(events.reminders, true) },
    quietHours: {
      enabled: flag(quiet.enabled, false),
      start: typeof quiet.start === "string" && CLOCK.test(quiet.start) ? quiet.start : d.quietHours.start,
      end: typeof quiet.end === "string" && CLOCK.test(quiet.end) ? quiet.end : d.quietHours.end,
      timeZone: validZone(quiet.timeZone) ? quiet.timeZone : null,
    },
    maxPerBotPerHour: Number.isInteger(raw.maxPerBotPerHour) && raw.maxPerBotPerHour >= 1 && raw.maxPerBotPerHour <= 60 ? raw.maxPerBotPerHour : d.maxPerBotPerHour,
    clickOrigin,
    mutedBots: Array.isArray(raw.mutedBots) ? [...new Set(raw.mutedBots.filter((slug) => typeof slug === "string" && BOT_SLUG.test(slug)))].sort().slice(0, MAX_MUTED) : [],
  };
}

/** `{ config, problem }`: the stored config (defaults when there is none or it is unreadable). */
export function readNotificationsConfig(paths) {
  let raw;
  try {
    raw = readManaged(paths.notificationsDir, [CONFIG_FILE], { maxBytes: MAX_STORED });
  } catch (error) {
    return { config: normalizeConfig(null), problem: `config.json unreadable (${error.message})` };
  }
  if (raw === null) return { config: normalizeConfig(null), problem: null };
  try {
    return { config: normalizeConfig(JSON.parse(raw.toString("utf8"))), problem: null };
  } catch {
    return { config: normalizeConfig(null), problem: "config.json is not JSON; using the defaults" };
  }
}

/**
 * The access token, or null. Only a regular, owner-only (0600) file, never through a symlink:
 * a token that others could read is not used (and the status says why).
 */
export function readNotificationsToken(paths) {
  const file = notificationFiles(paths).token;
  let stat;
  try {
    stat = fs.lstatSync(file);
  } catch {
    return { token: null, problem: null };
  }
  if (stat.isSymbolicLink() || !stat.isFile()) return { token: null, problem: "the token file is not a regular file" };
  if ((stat.mode & 0o077) !== 0) return { token: null, problem: "the token file is readable by others (chmod 600 it, or save the token again)" };
  const raw = readManaged(paths.notificationsDir, [SECRETS_DIR, TOKEN_FILE], { maxBytes: 1024 });
  const token = raw === null ? "" : raw.toString("utf8").trim();
  return { token: ACCESS_TOKEN.test(token) ? token : null, problem: token === "" || ACCESS_TOKEN.test(token) ? null : "the token file holds no valid token" };
}

/** A control-API refusal from an egress refusal: its `code` and `reason` go to the client (server.mjs). */
export function refusal(status, message, error) {
  const guard = new GuardError(status, message, error.code);
  if (typeof error.reason === "string") guard.reason = error.reason;
  return guard;
}

const KNOWN = new Set(["enabled", "server", "topic", "allowPrivateNetwork", "privacy", "events", "quietHours", "maxPerBotPerHour", "clickOrigin", "mutedBots", "token"]);

function bool(value, field) {
  if (typeof value !== "boolean") throw new GuardError(400, `${field} must be true or false`);
  return value;
}

function subRecord(value, field, keys) {
  if (!isRecord(value)) throw new GuardError(400, `${field} must be an object`);
  for (const key of Object.keys(value)) if (!keys.includes(key)) throw new GuardError(400, `unknown field ${field}.${key}`);
  return value;
}

/**
 * The next config from a PUT patch (strict: unknown fields, wrong types and out-of-range values
 * are 400s). Returns `{ config, token, serverOriginChanged }` where token is undefined (keep), null
 * (remove: asked for, or the server's origin changed without a new token) or the new value.
 */
export function applyNotificationsPatch(current, body) {
  if (!isRecord(body)) throw new GuardError(400, "expected a JSON object");
  for (const key of Object.keys(body)) if (!KNOWN.has(key)) throw new GuardError(400, `unknown field ${key}`);
  const next = structuredClone(current);
  if (body.enabled !== undefined) next.enabled = bool(body.enabled, "enabled");
  if (body.server !== undefined) {
    try {
      next.server = parseServerUrl(body.server).normalized;
    } catch (error) {
      throw refusal(400, `server: ${error.message}`, error);
    }
  }
  if (body.topic !== undefined) {
    if (typeof body.topic !== "string" || (body.topic !== "" && !TOPIC.test(body.topic.trim()))) throw new GuardError(400, "topic: letters, digits, - and _ only (up to 64)", "bad_topic");
    next.topic = body.topic.trim();
  }
  if (body.allowPrivateNetwork !== undefined) next.allowPrivateNetwork = bool(body.allowPrivateNetwork, "allowPrivateNetwork");
  if (body.privacy !== undefined) {
    if (body.privacy !== "summary" && body.privacy !== "title-only") throw new GuardError(400, 'privacy must be "summary" or "title-only"');
    next.privacy = body.privacy;
  }
  if (body.events !== undefined) {
    const events = subRecord(body.events, "events", ["needsYou", "routineDone", "failed", "limits", "replyReady", "reminders"]);
    for (const [key, value] of Object.entries(events)) next.events[key] = bool(value, `events.${key}`);
  }
  if (body.quietHours !== undefined) {
    const quiet = subRecord(body.quietHours, "quietHours", ["enabled", "start", "end", "timeZone"]);
    if (quiet.enabled !== undefined) next.quietHours.enabled = bool(quiet.enabled, "quietHours.enabled");
    for (const key of ["start", "end"]) {
      if (quiet[key] === undefined) continue;
      if (typeof quiet[key] !== "string" || !CLOCK.test(quiet[key])) throw new GuardError(400, `quietHours.${key} must be HH:MM (24 h)`);
      next.quietHours[key] = quiet[key];
    }
    if (quiet.timeZone !== undefined) {
      if (quiet.timeZone !== null && !validZone(quiet.timeZone)) throw new GuardError(400, "quietHours.timeZone must be an IANA time zone or null");
      next.quietHours.timeZone = quiet.timeZone;
    }
  }
  if (body.maxPerBotPerHour !== undefined) {
    if (!Number.isInteger(body.maxPerBotPerHour) || body.maxPerBotPerHour < 1 || body.maxPerBotPerHour > 60) throw new GuardError(400, "maxPerBotPerHour must be a whole number from 1 to 60");
    next.maxPerBotPerHour = body.maxPerBotPerHour;
  }
  if (body.clickOrigin !== undefined) next.clickOrigin = body.clickOrigin === null || body.clickOrigin === "" ? null : parseClickOrigin(body.clickOrigin);
  if (body.mutedBots !== undefined) {
    if (!Array.isArray(body.mutedBots) || body.mutedBots.length > MAX_MUTED) throw new GuardError(400, `mutedBots must be a list of up to ${MAX_MUTED} Bot slugs`);
    for (const slug of body.mutedBots) if (typeof slug !== "string" || !BOT_SLUG.test(slug)) throw new GuardError(400, "mutedBots: not a Bot slug");
    next.mutedBots = [...new Set(body.mutedBots)].sort();
  }
  let token;
  if (body.token !== undefined) {
    if (body.token === null || body.token === "") token = null;
    else if (typeof body.token !== "string" || !ACCESS_TOKEN.test(body.token.trim())) throw new GuardError(400, "token: printable characters without spaces, up to 256", "bad_token");
    else token = body.token.trim();
  }
  if (next.enabled && next.topic === "") throw new GuardError(400, "set a topic before turning push on", "no_topic");
  // An access token belongs to the server it was given for: a new origin (scheme, host, port)
  // removes it unless the same patch brings a token (a base path change on one origin keeps it).
  const serverOriginChanged = new URL(next.server).origin !== new URL(current.server).origin;
  if (serverOriginChanged && token === undefined) token = null;
  return { config: next, token, serverOriginChanged };
}

const portOf = (raw) => {
  try {
    const url = new URL(String(raw));
    const port = url.port === "" ? (url.protocol === "https:" ? 443 : url.protocol === "http:" ? 80 : NaN) : Number(url.port);
    return Number.isInteger(port) && port > 0 && port < 65536 ? port : null;
  } catch {
    return null;
  }
};

/**
 * The ports this launcher's own loopback services use, which a loopback ntfy server may never
 * be: the defaults (egress.mjs), plus the recorded T3 and control API endpoints, the Executor's
 * configured URL and every registered bot-web origin (`extraOrigins`: a sidecar's in-memory ones).
 */
export function launcherLoopbackPorts(paths, { extraOrigins = [] } = {}) {
  // The user's live T3 (3773, 3774) too, though parseServerUrl already refuses those on every host.
  const ports = new Set([...LAUNCHER_DEFAULT_PORTS, 3773, 3774]);
  const add = (raw) => {
    const port = portOf(raw);
    if (port !== null) ports.add(port);
  };
  try {
    const endpoints = readEndpoints(paths);
    add(endpoints.t3);
    add(endpoints.control);
  } catch {
    // the defaults stand
  }
  const executor = readExecutorConfig(paths, { dev: paths.dev === true }).config;
  if (typeof executor?.url === "string") add(executor.url);
  // Remote access's own listeners, wherever remote.json put them (the gate, the one-origin router).
  const remote = paths.controlDir ? readRemote(paths.controlDir) : null;
  for (const port of Object.values(remote?.targets ?? {})) if (Number.isInteger(port)) ports.add(port);
  try {
    for (const origin of readAllowedOrigins(paths.controlDir)) add(origin);
  } catch {
    // no origins file yet
  }
  for (const origin of extraOrigins) add(origin);
  return ports;
}

// The lookup every ntfy push uses (ntfy.mjs publishNtfy): this check answers as the send will, and
// one in flight never holds the launcher's stop (boundedLookup.mjs).
const SERVER_LOOKUP = boundedLookupAll();

/**
 * Checks the server against the SSRF rules as of now (egress.mjs). A name that does not resolve
 * right now is saved anyway (`warning`); every send checks again.
 */
export async function checkNotificationsServer(config, { lookup = SERVER_LOOKUP, loopbackPorts } = {}) {
  try {
    const target = await resolveServer(config.server, { allowPrivate: config.allowPrivateNetwork, ...(lookup ? { lookup } : {}), ...(loopbackPorts ? { loopbackPorts } : {}) });
    return { host: target.host, private: target.private, warning: null };
  } catch (error) {
    if (error instanceof EgressError && error.code === "dns_failed") {
      const host = parseServerUrl(config.server).host;
      return { host, private: false, warning: `Couldn't find ${host} right now. It's saved, and every push looks it up again.` };
    }
    if (error instanceof EgressError) throw refusal(400, `server: ${error.message}`, error);
    throw error;
  }
}

/** Writes config.json and applies a token change (0600; removing deletes the file). */
export function writeNotifications(paths, config, token) {
  writeManaged(paths.notificationsDir, [CONFIG_FILE], `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  if (token === null) removeManaged(paths.notificationsDir, [SECRETS_DIR, TOKEN_FILE]);
  else if (typeof token === "string") writeManaged(paths.notificationsDir, [SECRETS_DIR, TOKEN_FILE], `${token}\n`, { mode: 0o600 });
}

function readJsonFile(paths, name, maxBytes = MAX_STORED) {
  try {
    const raw = readManaged(paths.notificationsDir, [name], { maxBytes });
    return raw === null ? null : JSON.parse(raw.toString("utf8"));
  } catch {
    return null;
  }
}

/** The worker's status file (state, last delivery, counts), or null. */
export const readWorkerStatus = (paths) => readJsonFile(paths, STATUS_FILE);

/** The server's host and whether it is on a private network, without resolving it (names: by suffix). */
export function serverSummary(config) {
  try {
    const { host } = parseServerUrl(config.server);
    if (net.isIP(host)) {
      const kind = classifyAddress(host).kind;
      return { host, private: kind === "private" || kind === "loopback" };
    }
    return { host, private: host === "localhost" || /\.(local|lan|internal|home\.arpa)$/.test(host) };
  } catch {
    return null;
  }
}

/** The bots settings deny Read and Edit of the notifications dir, config and token to Bots (executor.mjs `denyCoverage`). */
export function checkNotificationsProtection(paths) {
  const files = notificationFiles(paths);
  return denyCoverage(paths, [
    [files.dir, true],
    [files.config, false],
    [files.token, false],
    [files.vapid, false],
    [files.subscriptions, false],
  ]);
}

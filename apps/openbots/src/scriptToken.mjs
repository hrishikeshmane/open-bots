// Scoped bearer tokens for repo scripts (smoke tests, QA helpers).
//
// Every `t3 auth session issue` creates a server-side session, so minting one
// per script run piles them up. `openbots token` therefore reuses one cached
// session per state root (<state>/run/script-token.json, 0600) while it has
// more than REUSE_MARGIN_MS left, issues new ones with a short TTL, and can
// revoke or prune them. Sessions are labeled SCRIPT_LABEL so pruning never
// touches anyone else's sessions.
import * as fs from "node:fs";

export const SCRIPT_LABEL = "openbots-scripts";
export const SCRIPT_SCOPES = Object.freeze(["orchestration:read", "orchestration:operate", "filesystem:read", "filesystem:write"]);
export const DEFAULT_SCRIPT_TTL = "15m";
/**
 * `openbots token --scope read|operate` (the skill pack's words, research 28 §6): `read` is the
 * server's `orchestration:read`, `operate` adds `orchestration:operate`; any other scope passes as
 * it is.
 */
export const SCOPE_ALIASES = Object.freeze({ read: ["orchestration:read"], operate: ["orchestration:read", "orchestration:operate"] });
export const expandScopes = (scopes) => [...new Set(scopes.flatMap((scope) => SCOPE_ALIASES[scope] ?? [scope]))];
/**
 * What `openbots token --scope` takes: the two words, the default token's own scopes, and
 * `providers:manage` (the QA scripts that register provider instances). Nothing else reaches the server.
 */
export const TOKEN_SCOPES = Object.freeze([...Object.keys(SCOPE_ALIASES), ...SCRIPT_SCOPES, "providers:manage"]);
/** A duration the server's CLI reads the same way: 15m, 1h, 30d (s, m, h, d, w), or "15 minutes"; never zero. */
const TTL = /^(?<amount>\d+)(?:(?<short>s|m|h|d|w)|\s+(?<long>seconds?|minutes?|hours?|days?|weeks?))$/iu;

/** Why `openbots token`'s --ttl or --scope can't be sent (a USAGE line for the person), or null. */
export function tokenOptionsProblem({ ttl, scope } = {}) {
  if (ttl !== undefined) {
    const match = TTL.exec(String(ttl).trim());
    if (!match) return `--ttl takes a duration like 15m or 1h, not ${JSON.stringify(ttl)}`;
    if (Number(match.groups.amount) === 0) return `--ttl takes a duration longer than zero, not ${JSON.stringify(ttl)}`;
  }
  const unknown = (scope ?? []).filter((name) => !TOKEN_SCOPES.includes(name));
  if (unknown.length > 0) return `--scope takes read or operate (or ${TOKEN_SCOPES.filter((name) => !(name in SCOPE_ALIASES)).join(", ")}), not ${unknown.map((name) => JSON.stringify(name)).join(", ")}`;
  return null;
}
export const DEFAULT_PAIRING_TTL = "15m";
/** A cached token is reused only while it has at least this long left. */
export const REUSE_MARGIN_MS = 2 * 60_000;

/** Parses `t3 auth session issue --json` output (may be preceded by log lines). */
export function parseIssuedSession(raw) {
  const start = raw.indexOf("{");
  if (start === -1) throw new Error(`unexpected session output: ${raw.slice(0, 200)}`);
  const parsed = JSON.parse(raw.slice(start));
  const token = parsed.token ?? parsed.accessToken ?? parsed.access_token;
  if (typeof token !== "string" || typeof parsed.sessionId !== "string") {
    throw new Error("session output has no token/sessionId");
  }
  return { token, sessionId: parsed.sessionId, expiresAt: parsed.expiresAt ?? null, scopes: parsed.scopes ?? [] };
}

/** The cached session if it is still usable at `now`, else null. */
export function readCachedSession(file, now = Date.now(), { scopes = SCRIPT_SCOPES } = {}) {
  let cached;
  try {
    cached = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
  if (typeof cached?.token !== "string" || typeof cached?.sessionId !== "string") return null;
  const expires = Date.parse(cached.expiresAt ?? "");
  if (!Number.isFinite(expires) || expires - now < REUSE_MARGIN_MS) return null;
  if (scopes.some((scope) => !(cached.scopes ?? []).includes(scope))) return null;
  return cached;
}

export function writeCachedSession(file, session) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(session)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export function clearCachedSession(file, sessionId = null) {
  if (sessionId === null) {
    fs.rmSync(file, { force: true });
    return;
  }
  try {
    if (JSON.parse(fs.readFileSync(file, "utf8")).sessionId === sessionId) fs.rmSync(file, { force: true });
  } catch {
    // nothing cached
  }
}

/** Session ids from `t3 auth session list --json` labeled `label` (SCRIPT_LABEL by default), except `keep`. */
export function scriptSessionsToPrune(listJson, keep = null, label = SCRIPT_LABEL) {
  const sessions = Array.isArray(listJson) ? listJson : (listJson?.sessions ?? []);
  return sessions
    .filter((session) => session?.client?.label === label && session.sessionId !== keep)
    .map((session) => session.sessionId);
}

/** Labels of the sessions the launcher issues for itself (scripts, the limits worker, the notifier, the pairing challenge). */
const LAUNCHER_LABEL = /^openbots-(?!device:)/;
/** The subject of a session issued with the server's CLI on this computer. */
const CLI_SUBJECT = "cli-issued-session";
/** A phone paired over remote access (devices.mjs deviceSessionLabel): listed, marked, revoked with `openbots devices`. */
const DEVICE_LABEL = /^openbots-device:(dev_[0-9a-f]{16})$/;
/** A browser paired with a link (control/browsers.mjs browserSessionLabel): its launcher token goes with its session. */
const BROWSER_LABEL = /^bot-web:(brw_[0-9a-f]{16})$/;

/**
 * The browsers and devices paired with this install, from `auth session list --json`: every
 * session but the launcher's own (labeled `openbots-…`), newest use first, as
 * `{ sessionId, label, device, issuedAt, lastSeenAt, connected, expiresAt }`. `label` is what the
 * pairing named it (bot-web), `device` what the server knows of the client (type, OS, browser).
 */
export function pairedSessions(listJson) {
  const sessions = Array.isArray(listJson) ? listJson : (listJson?.sessions ?? []);
  const text = (value) => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);
  return sessions
    // By the subject too, which only the server's CLI sets: a paired client may have given itself such a label.
    .filter((session) => typeof session?.sessionId === "string" && !session.revokedAt && !(LAUNCHER_LABEL.test(text(session.client?.label) ?? "") && (session.subject ?? CLI_SUBJECT) === CLI_SUBJECT))
    .map((session) => ({
      sessionId: session.sessionId,
      label: text(session.client?.label),
      ...(DEVICE_LABEL.test(text(session.client?.label) ?? "") ? { phone: DEVICE_LABEL.exec(session.client.label)[1] } : {}),
      ...(BROWSER_LABEL.test(text(session.client?.label) ?? "") ? { browser: BROWSER_LABEL.exec(session.client.label)[1] } : {}),
      device: deviceOf(session, text),
      issuedAt: text(session.issuedAt),
      lastSeenAt: text(session.lastConnectedAt),
      connected: session.connected === true,
      expiresAt: text(session.expiresAt),
    }))
    .sort((a, b) => (b.lastSeenAt ?? b.issuedAt ?? "").localeCompare(a.lastSeenAt ?? a.issuedAt ?? ""));
}

/**
 * What the server knows of the client: a browser's device, OS and browser, or "access token" for a
 * token issued on the command line (the server files those under a "bot" device type, which is not
 * one of this product's Bots).
 */
function deviceOf(session, text) {
  const type = text(session.client?.deviceType);
  const seen = [type === "unknown" || type === "bot" ? null : type, text(session.client?.os), text(session.client?.browser)].filter(Boolean).join(", ") || null;
  // A browser paired with a link holds an access token too: its device, OS and browser tell it apart.
  const browser = /^bot-web(?::|$)/.test(text(session.client?.label) ?? "");
  if (session.method === "bearer-access-token" || session.method === "dpop-access-token") return browser ? seen : (seen ?? "access token");
  return seen;
}

/**
 * A session's time as a person reads it, in this computer's zone: "just now", "12 min ago", else
 * "Dec 13, 9:26 PM" (a date alone for `dateOnly`, the year only when it isn't this one).
 */
export function sessionTime(iso, { now = Date.now(), timeZone, locale, dateOnly = false } = {}) {
  const at = Date.parse(iso ?? "");
  if (!Number.isFinite(at)) return null;
  const ago = now - at;
  if (!dateOnly && ago >= 0 && ago < 60_000) return "just now";
  if (!dateOnly && ago >= 0 && ago < 3_600_000) return `${Math.floor(ago / 60_000)} min ago`;
  const zone = timeZone ? { timeZone } : {};
  const year = (ms) => new Intl.DateTimeFormat("en", { year: "numeric", ...zone }).format(ms);
  return new Intl.DateTimeFormat(locale ?? "en-US", {
    month: "short",
    day: "numeric",
    ...(year(at) === year(now) ? {} : { year: "numeric" }),
    ...(dateOnly ? {} : { hour: "numeric", minute: "2-digit" }),
    ...zone,
  }).format(at);
}

/** `openbots sessions` as text: one block per session, or a line saying there are none. */
export function formatPairedSessions(sessions, { cli = "openbots", now = Date.now(), timeZone, locale } = {}) {
  if (sessions.length === 0) return "No paired browsers.";
  const when = (iso, options = {}) => sessionTime(iso, { now, timeZone, locale, ...options });
  // "bot-web" is the app's package name: a browser is said as one, with its device, OS and browser.
  const what = (session) => (session.browser || session.label === "bot-web" ? "browser" : (session.label ?? "unlabeled"));
  const lines = sessions.map((session) =>
    [
      `${session.sessionId}${session.connected ? " (connected now)" : ""}`,
      session.phone ? `  phone ${session.phone}: \`${cli} devices\` lists it and signs it out` : `  ${what(session)}${session.device ? ` · ${session.device}` : ""}`,
      `  paired ${when(session.issuedAt) ?? "?"} · last seen ${when(session.lastSeenAt) ?? "never"} · expires ${when(session.expiresAt, { dateOnly: true }) ?? "?"}`,
    ].join("\n"),
  );
  return `${lines.join("\n")}\nRevoke one: ${cli} sessions --revoke <id> (that browser is signed out; pair it again to use it).`;
}

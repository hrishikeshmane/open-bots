// The gates (docs/hld/computer-use.md "Gates"): what a Bot's act may do in its browser, decided
// from browser facts (the request Chromium is about to send, the element under the pointer, the
// field's autocomplete), never from the model's words. A gated act does nothing and returns a
// token with a summary the host wrote; the Bot calls `preview_confirm` with both, the owner sees
// an ordinary card, and on Allow the host records an in-memory grant and replays the act. Grants
// end with the session, Sign out, or when the Bot's computer is turned off.
import * as crypto from "node:crypto";
import * as net from "node:net";

import { isLocalAddress } from "./proxy.mjs";

/** How long a token may wait for the owner. */
export const TOKEN_TTL_MS = 10 * 60 * 1000;
/** `cu_` + 22 base64url characters (16 random bytes). */
export const TOKEN_PATTERN = /^cu_[A-Za-z0-9_-]{22}$/;
/** What a refused secret field, payment or sign-in tells the Bot. */
export const TAKE_OVER = "Ask the owner to take over";

/**
 * Multi-label public suffixes the registrable domain counts as one label. A small built-in list,
 * not the Public Suffix List (the launcher carries no npm dependencies; T3's tldts is a web-only
 * dependency): a site under a suffix that is missing here reads as its parent, so e.g. two shops
 * under an unlisted `*.example-hosting.net` share one grant. Known limit, said in the HLD's risks.
 */
const MULTI_SUFFIXES = new Set([
  // second-level country domains
  ...["co", "com", "net", "org", "gov", "ac", "edu", "ltd", "plc", "me", "nhs", "police", "sch"].map((label) => `${label}.uk`),
  ...["com", "net", "org", "edu", "gov", "asn", "id"].map((label) => `${label}.au`),
  ...["co", "or", "ne", "ac", "ad", "ed", "go", "gr", "lg"].map((label) => `${label}.jp`),
  ...["co", "ac", "go", "or", "ne", "re", "pe"].map((label) => `${label}.kr`),
  ...["com", "net", "org", "gov", "edu", "ac"].map((label) => `${label}.cn`),
  ...["com", "net", "org", "gov", "edu", "idv"].map((label) => `${label}.tw`),
  ...["com", "net", "org", "gov", "edu", "idv"].map((label) => `${label}.hk`),
  ...["com", "net", "org", "gov", "edu"].map((label) => `${label}.sg`),
  ...["co", "net", "org", "gen", "ac", "govt", "school"].map((label) => `${label}.nz`),
  ...["co", "org", "ac", "gov", "net", "web", "nom"].map((label) => `${label}.za`),
  ...["co", "net", "org", "firm", "gen", "ind", "ac", "edu", "gov", "res"].map((label) => `${label}.in`),
  ...["com", "net", "org", "gov", "edu", "art", "blog"].map((label) => `${label}.br`),
  ...["com", "net", "org", "gob", "edu"].map((label) => `${label}.mx`),
  ...["com", "net", "org", "gob", "edu"].map((label) => `${label}.ar`),
  ...["com", "net", "org", "gov", "edu"].map((label) => `${label}.tr`),
  ...["co", "org", "ac", "gov", "muni", "net"].map((label) => `${label}.il`),
  ...["com", "net", "org", "gov", "edu"].map((label) => `${label}.my`),
  ...["co", "or", "ac", "go", "web"].map((label) => `${label}.id`),
  ...["com", "net", "org", "gov", "edu"].map((label) => `${label}.ph`),
  ...["com", "net", "org", "gov", "edu"].map((label) => `${label}.vn`),
  ...["co", "or", "ac", "go", "in"].map((label) => `${label}.th`),
  ...["com", "net", "org", "gov", "edu"].map((label) => `${label}.pk`),
  ...["com", "net", "org", "gov", "edu"].map((label) => `${label}.sa`),
  ...["com", "net", "org", "gov", "edu"].map((label) => `${label}.eg`),
  ...["com", "net", "org"].map((label) => `${label}.ua`),
  ...["com", "net", "org", "co"].map((label) => `${label}.pl`),
  ...["com", "org", "net"].map((label) => `${label}.ru`),
  ...["com", "org", "net", "gov", "edu"].map((label) => `${label}.co`),
  ...["co", "or", "ne", "go", "ac"].map((label) => `${label}.ke`),
  ...["com", "org", "net", "gov", "edu"].map((label) => `${label}.ng`),
  "gv.at", "co.at", "or.at", "ac.at",
  "qc.ca", "on.ca", "bc.ca", "ab.ca",
  // hosting platforms where every subdomain is someone else's site
  "github.io", "gitlab.io", "pages.dev", "workers.dev", "netlify.app", "vercel.app", "herokuapp.com",
  "appspot.com", "web.app", "firebaseapp.com", "azurewebsites.net", "cloudfront.net", "blogspot.com",
  "wordpress.com", "glitch.me", "fly.dev", "onrender.com", "repl.co", "replit.app", "s3.amazonaws.com",
  "translate.goog", "ngrok.io", "ngrok-free.app", "trycloudflare.com", "myshopify.com", "wixsite.com",
  "carrd.co", "notion.site", "substack.com", "tumblr.com", "neocities.org", "surge.sh", "deno.dev",
]);

/**
 * The registrable domain ("site") of a host: an IP address as itself, else its last two labels,
 * or three under a multi-label suffix (MULTI_SUFFIXES). Lowercased, without a trailing dot.
 */
export function registrableDomain(host) {
  const bare = String(host ?? "").trim().replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (bare === "" || net.isIP(bare)) return bare;
  const labels = bare.split(".").filter(Boolean);
  if (labels.length <= 2) return labels.join(".");
  const lastTwo = labels.slice(-2).join(".");
  if (MULTI_SUFFIXES.has(lastTwo)) return labels.slice(-3).join(".");
  return lastTwo;
}

/** The site of a URL (registrableDomain of its host), or "" for one without a host. */
export function siteOf(url) {
  try {
    return registrableDomain(new URL(url).hostname);
  } catch {
    return "";
  }
}

const LOCAL_NAMES = /(^|\.)(localhost|local|internal|intranet|lan|home\.arpa|localdomain)$/i;

/**
 * Whether a Bot may ask to open `url` at all: `{ ok: true, site }` for http(s) to a public-looking
 * host and for about:blank; `{ ok: false, why }` for another scheme, or a host that is this
 * computer, its network or a metadata address (refused with no card; the proxy refuses them too).
 */
export function classifyUrl(text) {
  let url;
  try {
    url = new URL(String(text));
  } catch {
    return { ok: false, why: "That isn't a web address." };
  }
  if (url.href === "about:blank") return { ok: true, site: "", url: url.href, blank: true };
  if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, why: `The browser opens only http and https pages, not ${url.protocol.replace(/:$/, "")}.` };
  // A fully qualified spelling (`localhost.`) names the same host: the trailing dots go before the checks.
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  const local = "That address is on this computer or its network; the browser can't open it.";
  if (host === "") return { ok: false, why: local };
  if (net.isIP(host) ? isLocalAddress(host) : LOCAL_NAMES.test(host) || !host.includes(".")) return { ok: false, why: local };
  if (url.username || url.password) return { ok: false, why: "Addresses with a user name or password in them aren't opened." };
  return { ok: true, site: registrableDomain(host), url: url.href };
}

/** A URL normalized from a T3-style input (a schemeless public host takes https, like T3's). */
export function normalizeUrl(text) {
  const raw = String(text ?? "").trim();
  if (raw === "about:blank") return raw;
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^[^/:]+:\d+(\/|$)/.test(raw)) return raw;
  return `https://${raw}`;
}

/** The text a field gets refused for: a password, one-time code, card or other secret, from its DOM facts. */
export function secretField(facts) {
  if (!facts) return null;
  const autocomplete = String(facts.autocomplete ?? "").toLowerCase().split(/\s+/);
  const type = String(facts.type ?? "").toLowerCase();
  if (type === "password") return "a password";
  if (autocomplete.some((token) => token === "current-password" || token === "new-password")) return "a password";
  if (autocomplete.includes("one-time-code")) return "a one-time code";
  if (autocomplete.some((token) => token.startsWith("cc-"))) return "a card";
  const words = [facts.name, facts.id, facts.label, facts.placeholder].filter(Boolean).join(" ");
  if (/pass(word|code|phrase)|\bpin\b|\botp\b|one.?time|verification.?code|\bcvv\b|\bcvc\b|card.?number|security.?code|\bssn\b/i.test(words)) return "a secret";
  return null;
}

/** A session key: the provider session (or the MCP connection when nothing names one) and the thread. */
export function sessionKey(ctx) {
  const session = ctx?.sessionId ?? (ctx?.connId != null ? `conn:${ctx.connId}` : "none");
  return `${session}\u0000${ctx?.threadId ?? ""}`;
}

/**
 * The tokens and grants of one host (every Bot). `issue` makes a token for a gated act and
 * remembers the act to replay; `confirm` checks a token and summary and answers the act and the
 * grant it recorded; `granted` asks whether a site is allowed for a Bot's session.
 */
export function createGates({ now = () => Date.now(), random = crypto.randomBytes } = {}) {
  /** token -> { botId, key, summary, site, method, url, scope, act, issuedAt, used } */
  const tokens = new Map();
  /** botId -> [grant] */
  const grants = new Map();

  const sweep = () => {
    for (const [token, entry] of tokens) if (entry.used || now() - entry.issuedAt > TOKEN_TTL_MS) tokens.delete(token);
  };

  return {
    /**
     * A token for a gated act. `summary` is the host's own sentence (from browser facts); `scope`
     * "session" grants `site` for the rest of the session, "once" only for the replay.
     */
    issue({ botId, ctx, summary, site, method = "GET", url = "", scope = "session", act }) {
      sweep();
      const token = `cu_${random(16).toString("base64url")}`;
      tokens.set(token, { botId, key: sessionKey(ctx), summary, site, method, url, scope, act, issuedAt: now(), used: false });
      return { token, summary, site, method, url };
    },
    /**
     * `{ ok: true, act, grant }` (the token is spent) or `{ ok: false, code, message }`:
     * bad_token (not issued, used, or another Bot's or session's), expired, summary_mismatch
     * (byte for byte against the host's own summary).
     */
    confirm({ botId, ctx, token, summary }) {
      const entry = typeof token === "string" && TOKEN_PATTERN.test(token) ? tokens.get(token) : undefined;
      if (!entry || entry.used || entry.botId !== botId) return { ok: false, code: "bad_token", message: "That approval isn't one this browser asked for. Try the step again." };
      if (now() - entry.issuedAt > TOKEN_TTL_MS) {
        tokens.delete(token);
        return { ok: false, code: "expired", message: "That approval waited too long. Try the step again." };
      }
      if (entry.key !== sessionKey(ctx)) return { ok: false, code: "bad_token", message: "That approval belongs to another chat. Try the step again." };
      if (typeof summary !== "string" || summary !== entry.summary) {
        return { ok: false, code: "summary_mismatch", message: "The summary must be exactly the one the browser gave, word for word." };
      }
      entry.used = true;
      tokens.delete(token);
      const grant = { kind: "browser-site", botId, threadId: ctx?.threadId ?? null, providerSessionId: ctx?.sessionId ?? null, site: entry.site, scope: entry.scope, fromToken: token, grantedAt: new Date(now()).toISOString(), key: entry.key };
      const list = grants.get(botId) ?? [];
      list.push(grant);
      grants.set(botId, list);
      return { ok: true, act: entry.act, grant, entry };
    },
    /** Whether `site` is granted to this Bot's session for the session. */
    granted(botId, ctx, site) {
      const key = sessionKey(ctx);
      return (grants.get(botId) ?? []).some((grant) => grant.key === key && grant.site === site && grant.scope === "session");
    },
    /** Whether a "once" grant for `site` waits in this Bot's session (a cross-site send or a covered click). */
    grantedOnce(botId, ctx, site) {
      const key = sessionKey(ctx);
      return (grants.get(botId) ?? []).some((grant) => grant.key === key && grant.site === site && grant.scope === "once");
    },
    /** Drops the "once" grants of a Bot's session (after the replay they were for). */
    spendOnce(botId, ctx) {
      const key = sessionKey(ctx);
      const list = grants.get(botId);
      if (list) grants.set(botId, list.filter((grant) => !(grant.key === key && grant.scope === "once")));
    },
    /** The unexpired, unused tokens of a Bot, without their values (CONTRACT M3 `pending`). */
    pending(botId) {
      sweep();
      return [...tokens.values()].filter((entry) => entry.botId === botId).map(({ summary, site, method, url, issuedAt }) => ({ summary, site, method, url, issuedAt: new Date(issuedAt).toISOString() }));
    },
    /** A Bot's grants (for tests and status). */
    grantsOf(botId) {
      return [...(grants.get(botId) ?? [])];
    },
    /** Ends a session's grants and tokens (its MCP connection closed). */
    endSession(botId, ctx) {
      const key = sessionKey(ctx);
      const list = grants.get(botId);
      if (list) grants.set(botId, list.filter((grant) => grant.key !== key));
      for (const [token, entry] of tokens) if (entry.botId === botId && entry.key === key) tokens.delete(token);
    },
    /** Ends the grants and tokens keyed on one MCP connection (sessions nothing else named). */
    endConnection(botId, connId) {
      const prefix = `conn:${connId}\u0000`;
      const list = grants.get(botId);
      if (list) grants.set(botId, list.filter((grant) => !grant.key.startsWith(prefix)));
      for (const [token, entry] of tokens) if (entry.botId === botId && entry.key.startsWith(prefix)) tokens.delete(token);
    },
    /** Every grant and token of a Bot (Sign out, turned off, removed). */
    dropBot(botId) {
      grants.delete(botId);
      for (const [token, entry] of tokens) if (entry.botId === botId) tokens.delete(token);
    },
  };
}

/** The summary of a gated navigation: `Open shop.example? https://shop.example/cart`. */
export const navigateSummary = (site, url) => `Open ${site}? ${url}`;
/** The summary of a gated send: `Send a form (POST) to shop.example? https://shop.example/pay (fields: card, name)`. */
export function sendSummary({ site, method, url, fields = [], crossSite = false, pageSite = "" }) {
  const what = crossSite ? `Send a form (${method}) from ${pageSite} to ${site}?` : `Send data (${method}) to ${site}?`;
  return `${what} ${url}${fields.length ? ` (fields: ${fields.slice(0, 12).join(", ")})` : ""}`;
}
/** The summary of a click whose target is covered, hidden or in another site's frame. */
export const clickSummary = (site, what, why) => `Click ${what} on ${site}? ${why}`;

/** Field names of a form body (urlencoded or multipart), at most 12, never their values. */
export function fieldNames(postData, contentType = "") {
  if (typeof postData !== "string" || postData === "") return [];
  const names = new Set();
  if (/multipart\/form-data/i.test(contentType)) {
    for (const match of postData.matchAll(/name="([^"]{1,64})"/g)) names.add(match[1]);
  } else if (/application\/x-www-form-urlencoded/i.test(contentType) || /^[^{[\s][^=&\s]*=/.test(postData)) {
    for (const part of postData.split("&")) {
      const name = part.split("=", 1)[0];
      try {
        if (name) names.add(decodeURIComponent(name.replace(/\+/g, " ")).slice(0, 64));
      } catch {
        names.add(name.slice(0, 64));
      }
    }
  } else if (/json/i.test(contentType)) {
    try {
      const body = JSON.parse(postData);
      if (body && typeof body === "object" && !Array.isArray(body)) for (const key of Object.keys(body)) names.add(key.slice(0, 64));
    } catch {
      // not JSON after all
    }
  }
  return [...names].slice(0, 12);
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * The decision for one request Chromium paused (Fetch.requestPaused at the Request stage, redirect
 * hops included): `{ action: "continue" }`, `{ action: "fail", why }` (refused, no card), or
 * `{ action: "gate", kind, site, method, url, fields, scope }` (failed now; the host turns it
 * into a token when an act of the Bot's caused it).
 *
 * - While the owner holds the browser, everything the proxy allows goes (their own browsing).
 * - Another scheme, or this computer and its networks: refused.
 * - A main-frame document to a site not granted in this session: gate (session grant).
 * - A non-GET document (a form submit) to a site other than the page's own: gate (once), even
 *   when that site is granted.
 * - Any other non-GET to a site not granted: gate (session grant).
 */
export function decideRequest({ request, resourceType, isMainFrame, pageUrl, owner = false, granted, grantedOnce = () => false }) {
  const method = String(request?.method ?? "GET").toUpperCase();
  const url = String(request?.url ?? "");
  if (/^(data|blob):/i.test(url)) return { action: "continue" };
  const checked = classifyUrl(url);
  if (!checked.ok) return { action: "fail", why: checked.why };
  if (checked.blank) return { action: "continue" };
  if (owner) return { action: "continue" };
  const site = checked.site;
  const pageSite = siteOf(pageUrl);
  const fields = SAFE_METHODS.has(method) ? [] : fieldNames(request?.postData, request?.headers?.["Content-Type"] ?? request?.headers?.["content-type"] ?? "");
  if (resourceType === "Document" && isMainFrame) {
    if (!SAFE_METHODS.has(method) && pageSite !== "" && site !== pageSite && !grantedOnce(site)) return { action: "gate", kind: "send", site, method, url, fields, scope: "once", crossSite: true, pageSite };
    if (!granted(site) && !grantedOnce(site)) return { action: "gate", kind: SAFE_METHODS.has(method) ? "navigate" : "send", site, method, url, fields, scope: "session", pageSite };
    return { action: "continue" };
  }
  if (!SAFE_METHODS.has(method) && !granted(site) && !grantedOnce(site)) return { action: "gate", kind: "send", site, method, url, fields, scope: "session", pageSite };
  return { action: "continue" };
}

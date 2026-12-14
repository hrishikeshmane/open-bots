// The gates (docs/hld/computer-use.md "Gates"): what a Bot's act may do in its browser, decided
// from browser facts (the request Chromium is about to send, the element under the pointer, the
// field's autocomplete), never from the model's words. A gated act does nothing and returns a
// token with a summary the host wrote; the Bot calls `preview_confirm` with both, the owner sees
// an ordinary card, and on Allow the host records an in-memory grant and replays the act. Grants
// end with the session, Sign out, or when the Bot's computer is turned off.
import * as crypto from "node:crypto";
import * as net from "node:net";

import { isLocalAddress } from "./proxy.mjs";
import { registrableDomain, siteOf } from "./psl.mjs";

/** How long a token may wait for the owner. */
export const TOKEN_TTL_MS = 10 * 60 * 1000;
/** `cu_` + 22 base64url characters (16 random bytes). */
export const TOKEN_PATTERN = /^cu_[A-Za-z0-9_-]{22}$/;
/** A gate token in any text, masked (`cu_…`): QA logs that quote a tool's answer may be uploaded. */
export const maskGateTokens = (text) => String(text).replace(new RegExp(`(?<![A-Za-z0-9_-])${TOKEN_PATTERN.source.slice(1, -1)}(?![A-Za-z0-9_-])`, "gu"), "cu_…");
/** What a refused secret field, payment or sign-in tells the Bot. */
export const TAKE_OVER = "Ask the owner to take over";
/** The site of a host or URL: its registrable domain under the vendored Public Suffix List. */
export { registrableDomain, siteOf };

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

/** Autocomplete field names (HTML's autofill detail tokens) that only the owner fills in, and what each is. */
export const SECRET_AUTOCOMPLETE = Object.freeze({
  "current-password": "a password",
  "new-password": "a password",
  "one-time-code": "a one-time code",
  ...Object.fromEntries(["cc-name", "cc-given-name", "cc-additional-name", "cc-family-name", "cc-number", "cc-exp", "cc-exp-month", "cc-exp-year", "cc-csc", "cc-type"].map((token) => [token, "a card"])),
});

/**
 * The field-name tokens of an `autocomplete` attribute, lowercased: without its `section-*`
 * scope, `shipping`/`billing` hint, contact kind (home, work, mobile, fax, pager) and trailing
 * `webauthn` (a passkey hint that rides along with a field name, `username webauthn` or
 * `current-password webauthn`).
 */
export function autocompleteFields(value) {
  return String(value ?? "")
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token !== "" && !token.startsWith("section-") && !["shipping", "billing", "home", "work", "mobile", "fax", "pager", "webauthn"].includes(token));
}

/** The text a field gets refused for: a password, one-time code, card or other secret, from its DOM facts. */
export function secretField(facts) {
  if (!facts) return null;
  const type = String(facts.type ?? "").toLowerCase();
  if (type === "password") return "a password";
  for (const token of autocompleteFields(facts.autocomplete)) {
    if (Object.hasOwn(SECRET_AUTOCOMPLETE, token)) return SECRET_AUTOCOMPLETE[token];
    // A card field name a later spec adds is still a card's.
    if (token.startsWith("cc-")) return "a card";
  }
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
  /** token -> { botId, key, kind, summary, site, method, url, scope, act, issuedAt, used } */
  const tokens = new Map();
  /** botId -> [grant] */
  const grants = new Map();

  const sweep = () => {
    for (const [token, entry] of tokens) if (entry.used || now() - entry.issuedAt > TOKEN_TTL_MS) tokens.delete(token);
  };

  return {
    /**
     * A token for a gated act. `summary` is the host's own sentence (from browser facts); `scope`
     * "session" grants `site` for the rest of the session, "once" only for the replay. `kind` is
     * what the act would do: "navigate" (open a site: the only kind a saved rule can allow),
     * "send" (data to a site) or "click" (a covered, hidden or framed target).
     */
    issue({ botId, ctx, kind = "navigate", summary, site, method = "GET", url = "", scope = "session", act }) {
      if (!GATE_KINDS.includes(kind)) throw new Error(`internal: gate kind ${JSON.stringify(kind)}`);
      sweep();
      const token = `cu_${random(16).toString("base64url")}`;
      tokens.set(token, { botId, key: sessionKey(ctx), kind, summary, site, method, url, scope, act, issuedAt: now(), used: false });
      return { token, summary, site, method, url };
    },
    /**
     * What a waiting token asks, without spending it (the rule card's check):
     * `{ site, kind, method, url, summary }`, or null for a token this Bot wasn't issued, one used
     * or expired.
     */
    info(botId, token) {
      const entry = typeof token === "string" && TOKEN_PATTERN.test(token) ? tokens.get(token) : undefined;
      if (!entry || entry.used || entry.botId !== botId || now() - entry.issuedAt > TOKEN_TTL_MS) return null;
      return { site: entry.site, kind: entry.kind, method: entry.method, url: entry.url, summary: entry.summary };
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
    /** The unexpired, unused tokens of a Bot, without their values. */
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

/** What a gated act would do (a token's `kind`). */
export const GATE_KINDS = Object.freeze(["navigate", "send", "click"]);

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
 * hops included): `{ action: "continue" }` (`by: "rule"` when only the owner's saved rule for the
 * site let it through), `{ action: "fail", why }` (refused, no card), or
 * `{ action: "gate", kind, site, method, url, fields, scope }` (failed now; the host turns it
 * into a token when an act of the Bot's caused it).
 *
 * - While the owner holds the browser, everything the proxy allows goes (their own browsing).
 * - Another scheme, or this computer and its networks: refused.
 * - A main-frame document to a site not granted in this session: gate (session grant).
 * - A non-GET document (a form submit) to a site other than the page's own: gate (once), even
 *   when that site is granted.
 * - Any other non-GET to a site not granted: gate (session grant).
 *
 * `ruled(site)`: the owner saved "Allow for this site" (a browser-site rule). It counts like a
 * session grant for opening the site (a main-frame GET) and for its own non-GETs (from a page on
 * that site), never for a send from another site's page.
 */
export function decideRequest({ request, resourceType, isMainFrame, pageUrl, owner = false, granted, grantedOnce = () => false, ruled = () => false }) {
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
    if (!granted(site) && !grantedOnce(site)) {
      if ((SAFE_METHODS.has(method) || site === pageSite) && ruled(site)) return { action: "continue", by: "rule", site };
      return { action: "gate", kind: SAFE_METHODS.has(method) ? "navigate" : "send", site, method, url, fields, scope: "session", pageSite };
    }
    return { action: "continue" };
  }
  if (!SAFE_METHODS.has(method) && !granted(site) && !grantedOnce(site)) {
    if (site === pageSite && ruled(site)) return { action: "continue", by: "rule", site };
    return { action: "gate", kind: "send", site, method, url, fields, scope: "session", pageSite };
  }
  return { action: "continue" };
}

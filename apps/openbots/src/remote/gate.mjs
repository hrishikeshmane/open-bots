// The server gate (docs/hld/phone-loop.md §7.4, Fable r1 changes 1, 2, 4, 5 and 6): a small
// loopback reverse proxy in the supervisor, 127.0.0.1:4776, running only while remote access is
// on. Tailscale Serve's server port points at it, never at the server. The server stays unmodified
// on loopback; the checks it lacks for a remote client live here, in this order:
//
//   1. framing: a duplicate Host, Transfer-Encoding with Content-Length, a duplicate
//      Content-Length or Tailscale-User-Login, or a body on a GET is 400 (Node's parser refuses
//      most of these before we see them; the gate checks the raw headers again);
//   2. Host: the remote server name (or its loopback form when Serve rewrites the Host), else 421;
//   3. owner: Tailscale-User-Login must be present and equal remote.json's owner; absent fails
//      closed (Funnel traffic carries no identity), 403;
//   4. the request-target is parsed and canonicalized: origin-form only; no `//` start, `\`, `#`,
//      dot segment (raw, decoded once or twice), empty segment, encoded `/` or `\`, NUL or control
//      character; the WHATWG parse must leave the path and query unchanged. Else 400. The
//      allowlist is matched against the parsed path, and the upstream request is rebuilt from the
//      parsed path and query, never the raw bytes;
//   5. allowlist (GATE_ROUTES): anything else is 404 and one log line with the method and at most
//      the first two path segments (asset and upload paths carry capability tokens; queries carry
//      the WebSocket ticket);
//   6. Authorization: every route but the four named open ones needs the header, else 401. A
//      browser can't attach one to a navigation, so page loads are blocked structurally;
//   7. Sec-Fetch: a navigation (mode navigate, or dest document/iframe/frame/embed/object) is 403,
//      the second layer (an asset may load as a document or frame: the server sends agent HTML
//      under a `sandbox` CSP, and the gate adds one);
//   8. Origin, when sent, must be the remote web origin, 403;
//   9. headers: only an allowlist of request headers is forwarded (never Cookie, the X-Forwarded-*
//      family, Forwarded, Tailscale-*, or any hop-by-hop header or one Connection names); Host is
//      set to the remote server authority (the server's DPoP and issuer checks read it) and
//      X-Forwarded-Proto to https. Responses lose hop-by-hop headers and Set-Cookie;
//  10. limits: request bodies capped per route, POST /oauth/token at most 10 a minute in total
//      (every peer is loopback), headers within 30 s.
//
// WebSockets (change 2): an upgrade is honoured only on exact `GET /ws` with `Upgrade: websocket`;
// any other upgrade is refused and its socket destroyed. The upgrade request goes upstream through
// Node's HTTP client (never raw bytes); the two sockets are joined only after the server answers
// `101 Switching Protocols` with `Upgrade: websocket`. Any other answer is relayed as a bare status
// with `Connection: close`, and both sockets are destroyed, so a failed upgrade never leaves a raw
// pipe to the server. Non-upgrade requests are re-issued with http.request.
import * as http from "node:http";

export const GATE_DEFAULT_PORT = 4776;
const LOOPBACK_PEERS = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const SMALL_BODY = 1024 * 1024;
const UPLOAD_BODY = 64 * 1024 * 1024;
/** A dictation: five minutes of 16 kHz float PCM plus its options (the server's MAX_TRANSCRIBE_BODY_BYTES, ~19.3 MB). */
const SPEECH_BODY = 20 * 1024 * 1024;
export const TOKEN_RATE_PER_MINUTE = 10;

/**
 * Every path the gate forwards (fail closed). `path`: an exact pathname; `prefix`: the pathname
 * starts with it and has at least one more segment. `open`: no Authorization needed (the four
 * Fable named). `asset`: may load as a document or frame (Sec-Fetch). `literal`: where the path is
 * spelled in the pinned vendor (test/gate.test.mjs asserts each one is there).
 */
export const GATE_ROUTES = Object.freeze([
  { method: "GET", path: "/.well-known/t3/environment", open: true, literal: "packages/client-runtime/src/environment/descriptor.ts" },
  { method: "POST", path: "/oauth/token", open: true, rate: true, literal: "packages/client-runtime/src/authorization/remote.ts" },
  { method: "POST", path: "/api/auth/websocket-ticket", literal: "packages/client-runtime/src/authorization/remote.ts" },
  // The ticket with an audience (`/api/auth/websocket-ticket/:use`, `use` one of AuthWebSocketTicketUse
  // in packages/contracts/src/auth.ts); the bare path above stays for servers that predate it (the
  // client falls back on a 404). A media ticket is only good for the device hub's socket, which the
  // gate never upgrades (only `/ws`).
  { method: "POST", path: "/api/auth/websocket-ticket/rpc", literal: "packages/contracts/src/environmentHttp.ts" },
  { method: "POST", path: "/api/auth/websocket-ticket/media", literal: "packages/contracts/src/environmentHttp.ts" },
  { method: "GET", path: "/api/auth/session", literal: "packages/client-runtime/src/authorization/remote.ts" },
  { method: "GET", path: "/ws", open: true, upgrade: true, literal: "packages/client-runtime/src/authorization/remote.ts" },
  { method: "GET", path: "/api/orchestration/shell", literal: "packages/contracts/src/environmentHttp.ts" },
  { method: "GET", prefix: "/api/orchestration/threads/", literal: "packages/contracts/src/environmentHttp.ts" },
  { method: "GET", prefix: "/api/assets/", open: true, asset: true, literal: "apps/server/src/assets/AssetAccess.ts" },
  { method: "POST", prefix: "/api/attachments/upload/", body: UPLOAD_BODY, literal: "apps/server/src/assets/AttachmentUpload.ts" },
  // Dictation from a paired phone (the server's speech-to-text, scope orchestration:operate): what
  // it can do, its model's one-time download and progress, a recording's text, the cleanup pass.
  { method: "GET", path: "/api/voice/status", literal: "packages/contracts/src/environmentHttp.ts" },
  { method: "GET", path: "/api/voice/models", literal: "packages/contracts/src/environmentHttp.ts" },
  { method: "POST", path: "/api/voice/models/download", literal: "packages/contracts/src/environmentHttp.ts" },
  { method: "POST", path: "/api/voice/transcribe", body: SPEECH_BODY, literal: "packages/contracts/src/environmentHttp.ts" },
  { method: "POST", path: "/api/voice/post-process", literal: "packages/contracts/src/environmentHttp.ts" },
]);

/** Request headers forwarded upstream (lowercase); everything else is dropped. */
export const FORWARDED_REQUEST_HEADERS = Object.freeze(new Set([
  "accept",
  "accept-encoding",
  "accept-language",
  "authorization",
  "b3",
  "cache-control",
  "content-length",
  "content-type",
  "dpop",
  "if-modified-since",
  "if-none-match",
  "if-range",
  "origin",
  "pragma",
  "range",
  "sec-fetch-dest",
  "sec-fetch-mode",
  "sec-fetch-site",
  "traceparent",
  "user-agent",
  // t3-copy-ok: the server's protocol header name, never shown to anyone
  "x-t3-orchestration-protocol",
]));
/** The headers a preflight may ask for: the server's own CORS list (httpCors.ts browserApiCorsAllowedHeaders). */
// t3-copy-ok: header names on the wire, never shown to anyone
export const PREFLIGHT_HEADERS = Object.freeze(new Set(["authorization", "b3", "traceparent", "content-type", "dpop", "x-t3-orchestration-protocol"]));
const WEBSOCKET_REQUEST_HEADERS = new Set(["sec-websocket-key", "sec-websocket-version", "sec-websocket-extensions", "sec-websocket-protocol"]);
/** Hop-by-hop (RFC 9110 §7.6.1) plus the proxy ones: never relayed in either direction. */
const HOP_BY_HOP = new Set(["connection", "keep-alive", "proxy-connection", "proxy-authenticate", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade"]);
const NAVIGATION_DESTS = new Set(["document", "iframe", "frame", "embed", "object", "fencedframe"]);
const ASSET_DESTS = new Set(["document", "iframe"]);
/** What the gate adds to an HTML or XML asset's answer (the server sends the same sandbox). */
const ASSET_SANDBOX = "sandbox allow-scripts allow-forms allow-popups allow-downloads";
/** The asset types served without that sandbox: plain media (no SVG: it can run script) and PDF. */
export const UNSANDBOXED_TYPES = Object.freeze(
  new Set([
    "image/png",
    "image/jpeg",
    "image/jpg",
    "image/gif",
    "image/webp",
    "image/avif",
    "image/bmp",
    "image/tiff",
    "image/heic",
    "image/heif",
    "image/x-icon",
    "image/vnd.microsoft.icon",
    "audio/mpeg",
    "audio/mp4",
    "audio/aac",
    "audio/ogg",
    "audio/wav",
    "audio/webm",
    "audio/flac",
    "video/mp4",
    "video/webm",
    "video/ogg",
    "video/quicktime",
    "application/pdf",
  ]),
);

export class GateRefusal extends Error {
  constructor(status, reason) {
    super(reason);
    this.status = status;
  }
}

/** The host:port authority a client uses for `port` on `host` (no port for 443). */
export const authorityOf = (host, port) => (port === 443 ? host : `${host}:${port}`);
export const originOf = (host, port) => `https://${authorityOf(host, port)}`;

const DOT_SEGMENT = (segment) => segment === "." || segment === "..";

function decodeSegment(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    throw new GateRefusal(400, "bad percent-encoding");
  }
}

/**
 * The canonical form of a raw request-target, `{ pathname, search, segments }`, or a GateRefusal
 * (400). Change 1: the server resolves `%2e%2e`, `.%2e` and `\` the WHATWG way, so anything a parse
 * would change is refused rather than matched.
 */
export function canonicalTarget(raw) {
  const target = String(raw ?? "");
  if (!target.startsWith("/")) throw new GateRefusal(400, "not an origin-form request-target");
  if (target.startsWith("//")) throw new GateRefusal(400, "a request-target may not start with //");
  if (target.length > 8192) throw new GateRefusal(414, "request-target too long");
  if (/[^\x21-\x7e]|[#\\]/.test(target)) throw new GateRefusal(400, "a request-target may not hold #, \\, spaces, control or non-ASCII characters");
  const queryAt = target.indexOf("?");
  const rawPath = queryAt === -1 ? target : target.slice(0, queryAt);
  const rawQuery = queryAt === -1 ? "" : target.slice(queryAt);
  const rawSegments = rawPath.slice(1).split("/");
  const segments = rawSegments.map((segment, index) => {
    // A trailing slash would be an empty last segment: no allowed path has one.
    if (segment === "" && !(rawSegments.length === 1 && index === 0)) throw new GateRefusal(400, "empty path segment");
    const once = decodeSegment(segment);
    if (DOT_SEGMENT(segment) || DOT_SEGMENT(once)) throw new GateRefusal(400, "dot segment");
    // Decoded twice (`%252e%252e`): a dot segment or separator for any consumer that decodes again.
    let twice = once;
    if (/%[0-9A-Fa-f]{2}/.test(once)) {
      try {
        twice = decodeURIComponent(once);
      } catch {
        twice = once;
      }
    }
    if (DOT_SEGMENT(twice)) throw new GateRefusal(400, "dot segment (encoded twice)");
    // eslint-disable-next-line no-control-regex
    if (/[/\\\u0000-\u001f\u007f]/u.test(once) || /[/\\\u0000]/u.test(twice)) throw new GateRefusal(400, "encoded separator or control character in a path segment");
    // `;` (raw or encoded): the server's router treats it as a parameter separator (security review:
    // `GET /api/assets/;` reached its UI's index.html).
    if (once.includes(";") || twice.includes(";")) throw new GateRefusal(400, "a ; in a path segment");
    return once;
  });
  let url;
  try {
    url = new URL(target, "http://gate.invalid");
  } catch {
    throw new GateRefusal(400, "unparseable request-target");
  }
  if (url.host !== "gate.invalid" || url.pathname !== rawPath || (rawQuery !== "?" && url.search !== rawQuery) || url.hash !== "") {
    throw new GateRefusal(400, "a non-canonical request-target");
  }
  return { pathname: url.pathname, search: url.search, segments: rawPath === "/" ? [] : segments };
}

/** The allowed route for a method and canonical pathname, or null. */
export function matchRoute(method, pathname) {
  for (const route of GATE_ROUTES) {
    if (route.method !== method) continue;
    if (route.path !== undefined && pathname === route.path) return route;
    if (route.prefix !== undefined && pathname.startsWith(route.prefix) && pathname.length > route.prefix.length) return route;
  }
  return null;
}

/** What a log line may name of a path: the method and at most its first two segments (never the query). */
export function loggablePath(method, raw) {
  const target = String(raw ?? "");
  const pathOnly = target.split(/[?#]/, 1)[0];
  const parts = pathOnly.split("/").filter((part) => part !== "").slice(0, 2).map((part) => part.replace(/[^A-Za-z0-9._%-]/g, "_").slice(0, 40));
  const more = pathOnly.split("/").filter((part) => part !== "").length > 2 ? "/…" : "";
  return `${String(method ?? "?").replace(/[^A-Z]/g, "").slice(0, 10) || "?"} /${parts.join("/")}${more}`;
}

/** Header names and how often each appears, from the raw headers (Node folds or drops duplicates). */
function headerCounts(rawHeaders) {
  const counts = new Map();
  for (let index = 0; index < rawHeaders.length; index += 2) {
    const name = String(rawHeaders[index]).toLowerCase();
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return counts;
}

/** The remote config the gate needs, from remote.json's validated form, or null (remote off). */
function expectations(remote, gatePort) {
  if (remote === null || remote === undefined) return null;
  const serverAuthority = authorityOf(remote.host, remote.ports.server);
  const hosts = new Set([serverAuthority]);
  // Serve rewrites the Host to its target: the loopback form, then. Unknown yet (the self-test,
  // `pending`, which reaches only the environment descriptor): both.
  if (remote.hostHeader === "rewritten" || remote.hostHeader === null) hosts.add(`127.0.0.1:${gatePort}`);
  return { serverAuthority, hosts, owner: remote.owner.login, webOrigin: originOf(remote.host, remote.ports.web) };
}

/**
 * Checks one request's framing, Host, owner, target, route, Authorization, Sec-Fetch and Origin.
 * Returns `{ route, target, expected }` or throws a GateRefusal. `remote`: the current verified
 * remote config, or null (503). `pending`: remote.json is waiting for its self-test, when only the
 * environment descriptor is served.
 */
export function checkRequest(request, { remote, gatePort, pending = false, upgrade = false }) {
  if (!LOOPBACK_PEERS.has(request.socket?.remoteAddress ?? "")) throw new GateRefusal(403, "loopback peers only");
  const expected = expectations(remote, gatePort);
  if (expected === null) throw new GateRefusal(503, "remote access is off");
  const counts = headerCounts(request.rawHeaders ?? []);
  if ((counts.get("host") ?? 0) !== 1) throw new GateRefusal(400, "exactly one Host header");
  if ((counts.get("content-length") ?? 0) > 1) throw new GateRefusal(400, "duplicate Content-Length");
  if (counts.has("transfer-encoding") && counts.has("content-length")) throw new GateRefusal(400, "Transfer-Encoding with Content-Length");
  if ((counts.get("tailscale-user-login") ?? 0) > 1) throw new GateRefusal(400, "duplicate Tailscale-User-Login");
  if ((counts.get("authorization") ?? 0) > 1) throw new GateRefusal(400, "duplicate Authorization");
  if ((counts.get("origin") ?? 0) > 1) throw new GateRefusal(400, "duplicate Origin");
  if (!expected.hosts.has(String(request.headers.host ?? ""))) throw new GateRefusal(421, "unexpected Host");
  const login = request.headers["tailscale-user-login"];
  if (typeof login !== "string" || login === "") throw new GateRefusal(403, "no tailnet identity (Tailscale-User-Login) on the request");
  if (login !== expected.owner) throw new GateRefusal(403, "not the owner's device");
  const target = canonicalTarget(request.url);
  const method = String(request.method ?? "");
  const origin = request.headers.origin;
  if (origin !== undefined && origin !== expected.webOrigin) throw new GateRefusal(403, "origin not allowed");
  // A CORS preflight (bot-web on the web origin, a bearer on the server origin): the gate answers
  // it for an allowed route and method only, and never forwards it.
  if (method === "OPTIONS" && !upgrade) {
    const asked = String(request.headers["access-control-request-method"] ?? "");
    const route = matchRoute(asked, target.pathname);
    if (origin === undefined || route === null || route.upgrade) throw new GateRefusal(404, "not a path the gate forwards");
    if (pending) throw new GateRefusal(503, "remote access is being checked");
    return { route, target, expected, preflight: true };
  }
  const route = matchRoute(method, target.pathname);
  if (route === null) throw new GateRefusal(404, "not a path the gate forwards");
  if (pending && route.path !== "/.well-known/t3/environment") throw new GateRefusal(503, "remote access is being checked");
  if (Boolean(route.upgrade) !== upgrade) throw new GateRefusal(upgrade ? 404 : 426, upgrade ? "upgrade only on GET /ws" : "GET /ws is the WebSocket upgrade only");
  if (!upgrade && request.headers.upgrade !== undefined) throw new GateRefusal(400, "Upgrade only on GET /ws");
  if (!route.open) {
    const authorization = request.headers.authorization;
    if (typeof authorization !== "string" || authorization.trim() === "") throw new GateRefusal(401, "Authorization required");
  }
  const mode = String(request.headers["sec-fetch-mode"] ?? "").toLowerCase();
  const dest = String(request.headers["sec-fetch-dest"] ?? "").toLowerCase();
  const navigation = mode === "navigate" || NAVIGATION_DESTS.has(dest);
  if (navigation && !(route.asset && (dest === "" || ASSET_DESTS.has(dest)))) throw new GateRefusal(403, "no browser navigations");
  if (method === "GET") {
    const length = request.headers["content-length"];
    if (counts.has("transfer-encoding") || (length !== undefined && length !== "0")) throw new GateRefusal(400, "a GET carries no body");
  }
  return { route, target, expected };
}

/** The upstream request headers: the allowlist, minus anything Connection names, plus Host and X-Forwarded-Proto. */
export function upstreamHeaders(request, expected, { websocket = false } = {}) {
  const named = new Set(
    String(request.headers.connection ?? "")
      .split(",")
      .map((token) => token.trim().toLowerCase())
      .filter(Boolean),
  );
  const headers = {};
  for (const [name, value] of Object.entries(request.headers)) {
    const lower = name.toLowerCase();
    if (named.has(lower) || HOP_BY_HOP.has(lower)) continue;
    if (!FORWARDED_REQUEST_HEADERS.has(lower) && !(websocket && WEBSOCKET_REQUEST_HEADERS.has(lower))) continue;
    if (value === undefined) continue;
    headers[lower] = value;
  }
  headers.host = expected.serverAuthority;
  headers["x-forwarded-proto"] = "https";
  if (websocket) {
    headers.connection = "Upgrade";
    headers.upgrade = "websocket";
  }
  return headers;
}

/** The response headers relayed to the client: no hop-by-hop, nothing Connection names, no Set-Cookie. */
export function downstreamHeaders(upstream, route) {
  const named = new Set(
    String(upstream.headers.connection ?? "")
      .split(",")
      .map((token) => token.trim().toLowerCase())
      .filter(Boolean),
  );
  const headers = {};
  for (const [name, value] of Object.entries(upstream.headers)) {
    const lower = name.toLowerCase();
    if (named.has(lower) || HOP_BY_HOP.has(lower) || lower === "set-cookie") continue;
    if (value !== undefined) headers[lower] = value;
  }
  if (route?.asset) {
    // Every asset but plain media and PDF is sandboxed (security review: text/xsl, and any type a
    // browser may run as a document); SVG is an image that can run script, so it is sandboxed too.
    // Only an exact type from UNSANDBOXED_TYPES, in one header with no comma, goes without (security
    // review of M4: `image/png, text/html` is a list, and a browser may take its last type).
    const raw = upstream.headers["content-type"];
    const type = typeof raw === "string" && !raw.includes(",") ? raw.toLowerCase().split(";")[0].trim() : null;
    const media = type !== null && UNSANDBOXED_TYPES.has(type);
    if (!media) {
      const existing = headers["content-security-policy"];
      headers["content-security-policy"] = existing === undefined ? ASSET_SANDBOX : [...(Array.isArray(existing) ? existing : [existing]), ASSET_SANDBOX];
    }
  }
  headers["x-content-type-options"] = "nosniff";
  return headers;
}

function sendRefusal(response, error) {
  if (response.headersSent) {
    response.destroy();
    return;
  }
  const status = error instanceof GateRefusal ? error.status : 502;
  const body = JSON.stringify({ error: error instanceof GateRefusal ? error.message : "the server did not answer" });
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    connection: "close",
  });
  response.end(body);
}

/** A bare status on a raw socket (an upgrade we refuse or that failed upstream), then the socket is destroyed. */
function refuseSocket(socket, status) {
  if (socket.destroyed) return;
  const reason = http.STATUS_CODES[status] ?? "Error";
  socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\nCache-Control: no-store\r\n\r\n`, () => socket.destroy());
  setTimeout(() => socket.destroy(), 1000).unref();
}

/** At most `limit` events in any 60 s (the token route: every peer is loopback, so it's global). */
export function createRateWindow({ limit = TOKEN_RATE_PER_MINUTE, windowMs = 60_000, now = Date.now } = {}) {
  const hits = [];
  return {
    take() {
      const at = now();
      while (hits.length > 0 && at - hits[0] >= windowMs) hits.shift();
      if (hits.length >= limit) return false;
      hits.push(at);
      return true;
    },
  };
}

/**
 * The gate's request and upgrade handlers. `remote()`: the current verified remote config (from
 * remote/config.mjs) or null; `pending()`: true while `openbots remote enable` runs its
 * self-test. `upstream`: the server's loopback port. `log(line)`: one line per refusal, already
 * redacted (method and at most two path segments, never a query or header value).
 * `upstreamGuard()`: whether this install's server holds that port. `upstreamConnection`: makes each
 * connection to it and checks its other end before the phone's bearer is written on it
 * (serverGuard.mjs `checkedConnection`).
 */
export function createGate({ upstreamPort, upstreamHost = "127.0.0.1", gatePort = () => GATE_DEFAULT_PORT, remote, pending = () => false, log = () => {}, tokenRate = createRateWindow(), sockets = new Set(), upstreamGuard = null, upstreamConnection = null }) {
  const port = typeof gatePort === "function" ? gatePort : () => gatePort;
  const refuse = (request, error) => {
    const status = error instanceof GateRefusal ? error.status : 502;
    log(`gate: ${status} ${loggablePath(request.method, request.url)}${error instanceof GateRefusal ? ` (${error.message})` : ""}`);
  };

  function onRequest(request, response) {
    let checked;
    try {
      checked = checkRequest(request, { remote: remote(), gatePort: port(), pending: pending() });
      if (checked.route.rate && !tokenRate.take()) throw new GateRefusal(429, "too many token requests; wait a minute");
    } catch (error) {
      refuse(request, error);
      request.resume();
      return sendRefusal(response, error);
    }
    const { route, target, expected } = checked;
    if (checked.preflight) {
      request.resume();
      const requested = String(request.headers["access-control-request-headers"] ?? "")
        .split(",")
        .map((name) => name.trim().toLowerCase())
        .filter((name) => PREFLIGHT_HEADERS.has(name));
      response.writeHead(204, {
        "access-control-allow-origin": expected.webOrigin,
        "access-control-allow-methods": route.method,
        ...(requested.length > 0 ? { "access-control-allow-headers": [...new Set(requested)].join(", ") } : {}),
        "access-control-max-age": "600",
        vary: "Origin, Access-Control-Request-Method, Access-Control-Request-Headers",
        "cache-control": "no-store",
        "content-length": "0",
      });
      return response.end();
    }
    const limit = route.body ?? SMALL_BODY;
    const declared = Number(request.headers["content-length"] ?? 0);
    if (Number.isFinite(declared) && declared > limit) {
      const error = new GateRefusal(413, "request body too large");
      refuse(request, error);
      request.resume();
      return sendRefusal(response, error);
    }
    // The phone's bearer goes upstream only while this install's server holds the port (serverGuard.mjs).
    if (upstreamGuard !== null && !upstreamGuard()) {
      const error = new GateRefusal(502, "the server's port is not this install's server");
      refuse(request, error);
      request.resume();
      return sendRefusal(response, error);
    }
    const upstream = http.request({
      host: upstreamHost,
      port: upstreamPort,
      method: request.method,
      path: `${target.pathname}${target.search}`,
      headers: upstreamHeaders(request, expected),
      ...(upstreamConnection === null ? { agent: false } : { createConnection: upstreamConnection }),
    });
    upstream.setTimeout(120_000, () => upstream.destroy(new Error("upstream timeout")));
    upstream.on("response", (answer) => {
      const headers = downstreamHeaders(answer, route);
      // CORS: only the pinned web origin, whatever the server says (its own is a wildcard).
      delete headers["access-control-allow-origin"];
      delete headers["access-control-allow-credentials"];
      if (request.headers.origin === expected.webOrigin) {
        headers["access-control-allow-origin"] = expected.webOrigin;
        headers.vary = headers.vary === undefined ? "Origin" : `${headers.vary}, Origin`;
      }
      response.writeHead(answer.statusCode ?? 502, headers);
      answer.pipe(response);
      answer.on("error", () => response.destroy());
    });
    upstream.on("error", (error) => {
      refuse(request, error);
      sendRefusal(response, error);
    });
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        upstream.destroy();
        const error = new GateRefusal(413, "request body too large");
        refuse(request, error);
        sendRefusal(response, error);
        request.destroy();
      }
    });
    request.pipe(upstream);
    response.on("close", () => {
      if (!response.writableFinished) upstream.destroy();
    });
  }

  function onUpgrade(request, socket, head) {
    socket.on("error", () => socket.destroy());
    // Upgraded sockets leave the HTTP server's books: tracked here, so turning remote off cuts them.
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    let checked;
    try {
      checked = checkRequest(request, { remote: remote(), gatePort: port(), pending: pending(), upgrade: true });
      if (String(request.headers.upgrade ?? "").toLowerCase() !== "websocket") throw new GateRefusal(400, "only a WebSocket upgrade");
      const connection = String(request.headers.connection ?? "").toLowerCase().split(",").map((token) => token.trim());
      if (!connection.includes("upgrade")) throw new GateRefusal(400, "Connection: Upgrade required");
      if (upstreamGuard !== null && !upstreamGuard()) throw new GateRefusal(502, "the server's port is not this install's server");
    } catch (error) {
      refuse(request, error);
      return refuseSocket(socket, error instanceof GateRefusal ? error.status : 400);
    }
    const { target, expected } = checked;
    // Bytes the client sent past the request head wait until the server has said 101.
    const early = head && head.length > 0 ? Buffer.from(head) : null;
    socket.pause();
    const upstream = http.request({
      host: upstreamHost,
      port: upstreamPort,
      method: "GET",
      path: `${target.pathname}${target.search}`,
      headers: upstreamHeaders(request, expected, { websocket: true }),
      ...(upstreamConnection === null ? { agent: false } : { createConnection: upstreamConnection }),
    });
    upstream.setTimeout(30_000, () => upstream.destroy(new Error("upstream timeout")));
    let joined = false;
    upstream.on("upgrade", (answer, upstreamSocket, upstreamHead) => {
      if (answer.statusCode !== 101 || String(answer.headers.upgrade ?? "").toLowerCase() !== "websocket" || socket.destroyed) {
        upstreamSocket.destroy();
        refuse(request, new GateRefusal(502, "the server's upgrade answer was not a WebSocket 101"));
        return refuseSocket(socket, 502);
      }
      joined = true;
      sockets.add(upstreamSocket);
      upstreamSocket.on("close", () => sockets.delete(upstreamSocket));
      upstream.setTimeout(0);
      upstreamSocket.setTimeout(0);
      socket.setTimeout(0);
      const lines = [`HTTP/1.1 101 Switching Protocols`, "Connection: Upgrade", "Upgrade: websocket"];
      for (const [name, value] of Object.entries(downstreamHeaders(answer, null))) {
        if (name === "x-content-type-options") continue;
        for (const one of Array.isArray(value) ? value : [value]) lines.push(`${name}: ${String(one).replace(/[\r\n]/g, "")}`);
      }
      socket.write(`${lines.join("\r\n")}\r\n\r\n`);
      if (upstreamHead && upstreamHead.length > 0) socket.write(upstreamHead);
      if (early !== null) upstreamSocket.write(early);
      upstreamSocket.on("error", () => socket.destroy());
      socket.on("error", () => upstreamSocket.destroy());
      upstreamSocket.on("close", () => socket.destroy());
      socket.on("close", () => upstreamSocket.destroy());
      // A side that ends (FIN) is done: the pipe ends the other, and both go shortly after, so a
      // half-open peer never holds a socket.
      const finish = () => setTimeout(() => {
        socket.destroy();
        upstreamSocket.destroy();
      }, 2000).unref();
      upstreamSocket.once("end", finish);
      socket.once("end", finish);
      upstreamSocket.pipe(socket);
      socket.pipe(upstreamSocket);
      socket.resume();
    });
    // Any answer but a 101 upgrade: its status only, then both sockets go.
    upstream.on("response", (answer) => {
      answer.resume();
      refuse(request, new GateRefusal(answer.statusCode ?? 502, "the server refused the upgrade"));
      refuseSocket(socket, answer.statusCode ?? 502);
      answer.socket?.destroy();
      upstream.destroy();
    });
    upstream.on("error", (error) => {
      if (joined) return;
      refuse(request, error);
      refuseSocket(socket, 502);
    });
    socket.on("close", () => {
      if (!joined) upstream.destroy();
    });
    upstream.end();
  }

  return { onRequest, onUpgrade };
}

/** Starts the gate on 127.0.0.1:`port` (0: a free port, for tests); resolves to the http.Server. */
export function startGate({ port = GATE_DEFAULT_PORT, host = "127.0.0.1", upstreamPort, remote, pending, log = () => {}, tokenRate, upstreamGuard = null, upstreamConnection = null } = {}) {
  let bound = port;
  const upgraded = new Set();
  const gate = createGate({ upstreamPort, gatePort: () => bound, remote, pending, log, sockets: upgraded, upstreamGuard, upstreamConnection, ...(tokenRate ? { tokenRate } : {}) });
  const server = http.createServer({ requireHostHeader: true, joinDuplicateHeaders: false }, (request, response) => {
    try {
      gate.onRequest(request, response);
    } catch (error) {
      log(`gate: internal error: ${error?.message ?? error}`);
      sendRefusal(response, error);
    }
  });
  server.on("upgrade", (request, socket, head) => {
    try {
      gate.onUpgrade(request, socket, head);
    } catch (error) {
      log(`gate: internal error: ${error?.message ?? error}`);
      socket.destroy();
    }
  });
  server.on("clientError", (error, socket) => {
    log(`gate: 400 malformed request (${String(error?.code ?? "parse error")})`);
    if (socket.writable) socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    socket.destroy();
  });
  server.headersTimeout = 30_000;
  server.requestTimeout = 120_000;
  server.keepAliveTimeout = 5_000;
  /** Cuts every connection, the joined WebSockets too, and keeps the port (remote access turned off: it answers 503). */
  server.dropConnections = () => {
    server.closeAllConnections();
    for (const socket of upgraded) socket.destroy();
    upgraded.clear();
  };
  /** Stops listening and cuts every connection (the supervisor stops). */
  server.closeEverything = () => {
    server.close();
    server.dropConnections();
  };
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      bound = server.address().port;
      server.on("error", (error) => log(`gate: ${error?.message ?? error}`));
      resolve(server);
    });
  });
}

// One origin (docs/build/v04-plan.md M4, docs/design/install-v04.md §5.4): the one loopback port
// Tailscale Serve maps, 127.0.0.1:4778 by default, so a phone opens `https://<name>/` and nothing
// else. It sends each request to one of the three listeners that already serve remote access, in
// this process, as the request it is (same headers, same socket, same body):
//
//   /v1/*                                         the launcher API (its scopes, device tokens, owner check)
//   /.well-known/*, /oauth/*, /api/*, /ws, /mcp   the server gate (gate.mjs: its allowlist, owner
//                                                 check and canonicalization; the only way to the server)
//   everything else                               the web app's static server (static.mjs)
//
// It adds dispatch, never authority. Each destination runs every check it runs on its own port:
// the router only refuses, never lets anything through. What it refuses, in order:
//
//   1. remote access isn't on (or in its self-test) for this router: 503;
//   2. not exactly one Host, or a Host other than the remote name: 400 / 421 (the router serves the
//      remote name only; a computer's browser keeps its loopback ports);
//   3. a request-target the gate's own canonicalTarget refuses (absolute-form, `*`, `//`, `\`, `#`,
//      dot segments raw, decoded once or twice, empty segments, encoded `/` or `\`, `;`, control or
//      non-ASCII bytes, anything the WHATWG parse would change): its status (400 or 414). So the
//      router classifies exactly the targets the gate accepts, by the same function;
//   4. an upgrade anywhere but the gate (only `GET /ws` upgrades there): 404, socket destroyed;
//      CONNECT: 400, socket destroyed.
//
// Limits: the listener has the gate's (headers within 30 s, a request within 120 s: uploads), a
// request for the launcher or the web app must arrive whole within 30 s (theirs), and at most
// MAX_CONNECTIONS at once (security review of M4).
//
// Classification is by the first path segment, decoded once and twice, lowercased, trailing dots
// and spaces dropped: anything that might read as a server path to any consumer (`/API/…`,
// `/%61pi/…`, `/%2561pi/…`, `/api./…`) goes to the gate, which forwards only its exact allowlist
// and refuses the rest (404). Likewise anything like `v1` goes to the launcher, whose router matches
// exactly. Misrouting can't widen anything: only the gate ever forwards to the server, the launcher
// serves only its own routes and the static server never proxies.
import * as http from "node:http";

import { authorityOf, canonicalTarget, GateRefusal, loggablePath } from "./gate.mjs";

export const ROUTER_DEFAULT_PORT = 4778;
/**
 * The launcher API's and the web app's own limit on receiving a request (the launcher's
 * requestTimeout): the router's listener has the gate's looser one (uploads), so a request it hands
 * to either of them is cut at 30 s if it hasn't fully arrived (security review of M4).
 */
export const LOCAL_REQUEST_MS = 30_000;
/** Connections at once (one person's phones and a computer need a handful; WebSockets count). */
export const MAX_CONNECTIONS = 128;
/** First path segments that belong to the server (the gate's side). */
export const SERVER_SPACES = Object.freeze(new Set([".well-known", "oauth", "api", "ws", "mcp"]));
/** The launcher API's first path segment. */
export const LAUNCHER_SPACE = "v1";

const LOOPBACK_PEERS = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/** A segment as any consumer might read it: lowercased, without trailing dots or spaces. */
const spaceName = (segment) => String(segment).toLowerCase().replace(/[.\s]+$/u, "");

function decodedTwice(segment) {
  if (!/%[0-9A-Fa-f]{2}/.test(segment)) return segment;
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * Where a request-target goes: `{ to: "gate" | "launcher" | "web", target }` (`target`: the gate's
 * canonical form), or a GateRefusal (the gate's own, for a target it would refuse).
 */
export function routeOf(rawTarget) {
  const target = canonicalTarget(rawTarget);
  const first = target.segments[0];
  if (first === undefined) return { to: "web", target };
  const names = [spaceName(first), spaceName(decodedTwice(first))];
  if (names.some((name) => SERVER_SPACES.has(name))) return { to: "gate", target };
  if (names.includes(LAUNCHER_SPACE)) return { to: "launcher", target };
  return { to: "web", target };
}

/** The Host a request to this router must carry, from the remote record, or null (not this router's). */
function expectedHost(record, routerPort) {
  if (record === null || record === undefined || record.layout !== "one-origin") return null;
  if (record.targets.router !== routerPort) return null;
  return authorityOf(record.host, record.ports.web);
}

function rawCount(rawHeaders, name) {
  let count = 0;
  for (let index = 0; index < rawHeaders.length; index += 2) if (String(rawHeaders[index]).toLowerCase() === name) count += 1;
  return count;
}

/** Steps 1 to 3 for one request: `{ to, target }` or a GateRefusal. */
export function checkRouted(request, { remote, routerPort }) {
  if (!LOOPBACK_PEERS.has(request.socket?.remoteAddress ?? "")) throw new GateRefusal(403, "loopback peers only");
  const host = expectedHost(remote, routerPort);
  if (host === null) throw new GateRefusal(503, "remote access is off");
  if (rawCount(request.rawHeaders ?? [], "host") !== 1) throw new GateRefusal(400, "exactly one Host header");
  if (String(request.headers.host ?? "") !== host) throw new GateRefusal(421, "unexpected Host");
  return routeOf(request.url);
}

function sendRefusal(response, error) {
  if (response.headersSent) {
    response.destroy();
    return;
  }
  const status = error instanceof GateRefusal ? error.status : 502;
  const body = JSON.stringify({ error: error instanceof GateRefusal ? error.message : "no answer" });
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    connection: "close",
  });
  response.end(body);
}

function refuseSocket(socket, status) {
  if (socket.destroyed) return;
  const reason = http.STATUS_CODES[status] ?? "Error";
  socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\nCache-Control: no-store\r\n\r\n`, () => socket.destroy());
  setTimeout(() => socket.destroy(), 1000).unref();
}

/**
 * The router's handlers. `remote()`: the current remote record (remote/config.mjs activeRemote,
 * on or pending) or null; `routerPort()`: the port it listens on; `destinations`: `{ gate, launcher,
 * web }`, each `() => http.Server | null` (the listener whose own handlers get the request, null:
 * not running, 503). `log(line)`: one line per refusal (method and at most two path segments).
 */
export function createRouter({ remote, routerPort, destinations, log = () => {}, localRequestMs = LOCAL_REQUEST_MS }) {
  const port = typeof routerPort === "function" ? routerPort : () => routerPort;
  const refuse = (request, error, where = "router") => {
    const status = error instanceof GateRefusal ? error.status : 502;
    log(`${where}: ${status} ${loggablePath(request.method, request.url)}${error instanceof GateRefusal ? ` (${error.message})` : ""}`);
  };
  const destination = (to) => {
    const server = destinations[to]?.() ?? null;
    if (server === null) throw new GateRefusal(503, to === "web" ? "the web app isn't served by this launcher" : to === "gate" ? "the server gate isn't running" : "the launcher API isn't running");
    return server;
  };

  function onRequest(request, response) {
    let server;
    let routed;
    try {
      routed = checkRouted(request, { remote: remote(), routerPort: port() });
      server = destination(routed.to);
    } catch (error) {
      refuse(request, error);
      request.resume();
      return sendRefusal(response, error);
    }
    if (routed.to !== "gate") {
      // The launcher's and the web app's own limit: the whole request within 30 s, or the connection goes.
      const timer = setTimeout(() => {
        if (request.complete) return;
        refuse(request, new GateRefusal(408, "the request didn't arrive in time"));
        sendRefusal(response, new GateRefusal(408, "the request didn't arrive in time"));
        request.socket?.destroy();
      }, localRequestMs);
      timer.unref?.();
      response.once("close", () => clearTimeout(timer));
    }
    // The destination's own request handler, as if it had accepted the connection itself.
    server.emit("request", request, response);
  }

  function onUpgrade(request, socket, head) {
    socket.on("error", () => socket.destroy());
    let server;
    try {
      const routed = checkRouted(request, { remote: remote(), routerPort: port() });
      if (routed.to !== "gate") throw new GateRefusal(404, "upgrades only on the server's paths");
      server = destination("gate");
    } catch (error) {
      refuse(request, error);
      return refuseSocket(socket, error instanceof GateRefusal ? error.status : 400);
    }
    // The gate's upgrade handler: exact `GET /ws` only, joined after the server's 101, and tracked
    // by the gate, so turning remote access off cuts it.
    server.emit("upgrade", request, socket, head);
  }

  function onConnect(request, socket) {
    refuse(request, new GateRefusal(400, "no CONNECT"));
    refuseSocket(socket, 400);
  }

  return { onRequest, onUpgrade, onConnect };
}

/** Starts the router on 127.0.0.1:`port` (0: a free port, for tests); resolves to the http.Server. */
export function startRouter({ port = ROUTER_DEFAULT_PORT, host = "127.0.0.1", remote, destinations, log = () => {}, localRequestMs = LOCAL_REQUEST_MS, maxConnections = MAX_CONNECTIONS } = {}) {
  let bound = port;
  // The gate's parser settings: duplicate headers kept apart (the gate checks the raw ones), Host required.
  const server = http.createServer({ requireHostHeader: true, joinDuplicateHeaders: false });
  server.maxConnections = maxConnections;
  const router = createRouter({ remote, routerPort: () => bound, destinations, log, localRequestMs });
  server.on("request", (request, response) => {
    try {
      router.onRequest(request, response);
    } catch (error) {
      log(`router: internal error: ${error?.message ?? error}`);
      sendRefusal(response, error);
    }
  });
  server.on("upgrade", (request, socket, head) => {
    try {
      router.onUpgrade(request, socket, head);
    } catch (error) {
      log(`router: internal error: ${error?.message ?? error}`);
      socket.destroy();
    }
  });
  server.on("connect", (request, socket) => router.onConnect(request, socket));
  server.on("clientError", (error, socket) => {
    log(`router: 400 malformed request (${String(error?.code ?? "parse error")})`);
    if (socket.writable) socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    socket.destroy();
  });
  // The gate's limits (uploads go through here): headers within 30 s, a request within 120 s.
  server.headersTimeout = 30_000;
  server.requestTimeout = 120_000;
  server.keepAliveTimeout = 5_000;
  /** Cuts every connection through the router (remote access turned off); it keeps the port, answering 503. */
  server.dropConnections = () => server.closeAllConnections();
  /** Stops listening and cuts every connection (the supervisor stops). */
  server.closeEverything = () => {
    server.close();
    server.closeAllConnections();
  };
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      bound = server.address().port;
      server.on("error", (error) => log(`router: ${error?.message ?? error}`));
      resolve(server);
    });
  });
}

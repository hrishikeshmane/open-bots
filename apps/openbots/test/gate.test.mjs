// The server gate (src/remote/gate.mjs; docs/hld/phone-loop.md §7.4). Fable r1 changes 1 and 2
// are blocking for the security review: canonicalization (the measured bypass strings verbatim)
// and the WebSocket pipe only after a 101, with hop-by-hop stripping, TE+CL and duplicate Host.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { canonicalTarget, checkRequest, createRateWindow, downstreamHeaders, GATE_ROUTES, GateRefusal, loggablePath, matchRoute, startGate } from "../src/remote/gate.mjs";

const HOST = "box.tail1234.ts.net";
const OWNER = "you@example.com";
const WEB_ORIGIN = `https://${HOST}`;
const REMOTE = { host: HOST, ports: { web: 443, server: 8443, launcher: 9443 }, owner: { login: OWNER }, hostHeader: "preserved" };
const VENDOR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../vendor/t3code");

/** A stand-in server: records every request it gets; /ws answers 101 (echo) or, with ?bad, 401 keep-alive. */
function startUpstream() {
  const seen = [];
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      seen.push({ method: request.method, url: request.url, headers: request.headers, body, upgrade: false });
      const headers = { "content-type": "application/json", connection: "keep-alive, x-internal", "x-internal": "secret", "keep-alive": "timeout=5", "set-cookie": "t3_session=abc", "access-control-allow-origin": "*" };
      if (request.url.startsWith("/api/assets/")) headers["content-type"] = "text/html; charset=utf-8";
      response.writeHead(200, headers);
      response.end(JSON.stringify({ ok: true, url: request.url }));
    });
  });
  server.on("upgrade", (request, socket, head) => {
    seen.push({ method: request.method, url: request.url, headers: request.headers, head: head.toString("latin1"), upgrade: true });
    if (request.url.includes("bad")) {
      // A failed ticket, answered as a keep-alive HTTP response on a socket that stays open: the
      // gate must not turn this into a raw pipe (Fable change 2).
      socket.write("HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: keep-alive\r\n\r\n");
      socket.on("data", (data) => seen.push({ raw: data.toString("latin1") }));
      socket.on("end", () => socket.destroy());
      return;
    }
    socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: x\r\n\r\n");
    socket.on("data", (data) => {
      seen.push({ echoed: data.toString("latin1") });
      socket.write(`echo:${data.toString("latin1")}`);
    });
    socket.on("end", () => socket.destroy());
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, seen, port: server.address().port })));
}

/** One raw HTTP exchange on a fresh socket: what came back (until the gate closes it or `waitMs`). */
function raw(port, text, { waitMs = 400 } = {}) {
  return new Promise((resolve) => {
    const socket = net.connect(port, "127.0.0.1");
    let data = "";
    socket.on("data", (chunk) => (data += chunk.toString("latin1")));
    const done = () => resolve({ data, closed: socket.destroyed || socket.readableEnded });
    socket.on("close", () => setImmediate(done));
    socket.on("error", () => {});
    socket.write(text);
    setTimeout(() => {
      done();
      socket.destroy();
    }, waitMs);
  });
}

const statusOf = (data) => Number(/^HTTP\/1\.1 (\d{3})/.exec(data)?.[1] ?? 0);

/** A well-formed remote request's head: owner, Host, Origin, Authorization unless told otherwise. */
function head(method, target, { host = `${HOST}:8443`, login = OWNER, origin = WEB_ORIGIN, authorization = "Bearer t", extra = [] } = {}) {
  const lines = [`${method} ${target} HTTP/1.1`, `Host: ${host}`];
  if (login !== null) lines.push(`Tailscale-User-Login: ${login}`);
  if (origin !== null) lines.push(`Origin: ${origin}`);
  if (authorization !== null) lines.push(`Authorization: ${authorization}`);
  lines.push(...extra, "Connection: close");
  return `${lines.join("\r\n")}\r\n\r\n`;
}

describe("gate: canonical request-targets (Fable change 1)", () => {
  const refused = [
    // The measured bypasses, verbatim (WHATWG: these resolve to /api/hooks/x on the server).
    "/api/orchestration/%2e%2e/hooks/x",
    "/api/orchestration/.%2e/hooks/x",
    "/api/orchestration/%2e./hooks/x",
    "/api/orchestration/%2E%2E/hooks/x",
    "/api/orchestration/../hooks/x",
    "/api/orchestration/./shell",
    "/api/orchestration/threads/x/..",
    "/api/orchestration/threads/%252e%252e/hooks",
    "/api/orchestration\\..\\hooks/x",
    "/api/orchestration/threads/a%5c..%5chooks",
    "/api/orchestration/threads/a%2f..%2fhooks",
    "//evil.example/api/orchestration/shell",
    "/api/orchestration/shell#x",
    "/api/orchestration//shell",
    "/api/orchestration/shell/",
    "/api/orchestration/threads/%00",
    "/api/orchestration/threads/%zz",
    "/api/orchestration/threads/{x}",
    "/api/orchestration/threads/a?b=\"",
    "http://evil.example/api/orchestration/shell",
    "*",
    "api/orchestration/shell",
    // Security review of phase C: the server's router treats `;` as a separator.
    "/api/assets/;",
    "/api/assets/tok;/x.png",
    "/api/orchestration/threads/abc;/bounded",
    "/api/orchestration/threads/a%3Bb",
    // Encoded spellings of the ticket routes never reach the allowlist as the real one.
    "/api/auth/websocket-ticket%2Frpc",
    "/api/auth/websocket-ticket/rpc%2F..%2Fother",
    "/api/auth/websocket-ticket/rpc/../media",
    "/api/auth/websocket-ticket/./rpc",
    "/api/auth/websocket-ticket//rpc",
    "/api/auth/websocket-ticket/rpc;x",
  ];
  for (const target of refused) {
    it(`refuses ${JSON.stringify(target)}`, () => {
      assert.throws(() => canonicalTarget(target), (error) => error instanceof GateRefusal && error.status >= 400 && error.status < 500);
    });
  }

  it("keeps canonical targets exactly, path and query", () => {
    assert.deepEqual(canonicalTarget("/api/orchestration/threads/abc/bounded?compactTurnItems=1"), {
      pathname: "/api/orchestration/threads/abc/bounded",
      search: "?compactTurnItems=1",
      segments: ["api", "orchestration", "threads", "abc", "bounded"],
    });
    assert.equal(canonicalTarget("/ws?wsTicket=abc_-1&clientSurface=web").search, "?wsTicket=abc_-1&clientSurface=web");
    assert.equal(canonicalTarget("/api/assets/eyJ2.sig/plan%20v2.html").pathname, "/api/assets/eyJ2.sig/plan%20v2.html");
  });

  it("matches the allowlist on the parsed path only", () => {
    assert.equal(matchRoute("GET", "/api/orchestration/shell")?.path, "/api/orchestration/shell");
    assert.equal(matchRoute("GET", "/api/orchestration/threads/t1")?.prefix, "/api/orchestration/threads/");
    assert.equal(matchRoute("GET", "/api/orchestration/threads/"), null);
    assert.equal(matchRoute("GET", "/api/orchestration/hooks"), null);
    assert.equal(matchRoute("POST", "/api/orchestration/shell"), null);
    assert.equal(matchRoute("GET", "/api/hooks/h/token"), null);
    assert.equal(matchRoute("POST", "/api/auth/browser-session"), null);
    assert.equal(matchRoute("GET", "/"), null);
    assert.equal(matchRoute("GET", "/mcp"), null);
    assert.equal(matchRoute("GET", "/api/assets/tok/file.png")?.open, true);
    assert.equal(matchRoute("POST", "/api/attachments/upload/tok")?.open, undefined);
  });

  it("allows the audience WebSocket tickets (rpc, media) for POST only, beside the bare path (T3 #24554)", () => {
    for (const pathname of ["/api/auth/websocket-ticket", "/api/auth/websocket-ticket/rpc", "/api/auth/websocket-ticket/media"]) {
      const route = matchRoute("POST", pathname);
      assert.equal(route?.path, pathname, pathname);
      assert.equal(route.open, undefined, `${pathname} needs Authorization`);
      assert.equal(route.upgrade, undefined, pathname);
      for (const method of ["GET", "PUT", "DELETE", "PATCH", "OPTIONS", "HEAD"]) assert.equal(matchRoute(method, pathname), null, `${method} ${pathname}`);
    }
    for (const pathname of [
      "/api/auth/websocket-ticket/other",
      "/api/auth/websocket-ticket/",
      "/api/auth/websocket-ticket/rpc/",
      "/api/auth/websocket-ticket/rpc/x",
      "/api/auth/websocket-ticket/media/x",
      "/api/auth/websocket-ticket/RPC",
      "/api/auth/websocket-ticket/rpcx",
      "/api/auth/websocket-ticket/rpc%2Fx",
      "/api/auth/websocket-ticketrpc",
      "/api/auth/websocket-tickets/rpc",
    ]) {
      assert.equal(matchRoute("POST", pathname), null, pathname);
    }
    // A percent-encoded unreserved character stays encoded in the pathname, so it matches nothing.
    for (const target of ["/api/auth/websocket-ticket/%72pc", "/api/auth/websocket-ticket/%72%70%63", "/api/auth/websocket-ticket/medi%61"]) {
      assert.equal(matchRoute("POST", canonicalTarget(target).pathname), null, target);
    }
  });

  it("logs at most the method and two path segments, never a query (Fable change 6)", () => {
    assert.equal(loggablePath("GET", "/api/assets/SECRET-TOKEN/file.png?x=1"), "GET /api/assets/…");
    assert.equal(loggablePath("POST", "/api/attachments/upload/SECRET"), "POST /api/attachments/…");
    assert.equal(loggablePath("GET", "/ws?wsTicket=SECRET"), "GET /ws");
    assert.equal(loggablePath("GET", "/api/hooks/h1/SECRET"), "GET /api/hooks/…");
  });
});

describe("gate: the allowlist is the pinned client's real paths (Fable change 6)", () => {
  it("every route is spelled in the vendor file it names", () => {
    for (const route of GATE_ROUTES) {
      const text = fs.readFileSync(path.join(VENDOR, route.literal), "utf8");
      const spelled = route.path ?? route.prefix.replace(/\/$/, "");
      // The orchestration thread routes are spelled with their parameter (`/api/orchestration/threads/:threadId`).
      // The audience ticket routes are spelled with their parameter, and each `use` is one of the contract's.
      const ticketUse = /^\/api\/auth\/websocket-ticket\/([a-z]+)$/.exec(spelled)?.[1];
      if (ticketUse !== undefined) {
        assert.ok(text.includes('"/api/auth/websocket-ticket/:use"'), `${route.method} ${spelled}: not in ${route.literal}`);
        const uses = /AuthWebSocketTicketUse = Schema\.Literals\(\[([^\]]*)\]\)/.exec(fs.readFileSync(path.join(VENDOR, "packages/contracts/src/auth.ts"), "utf8"))?.[1] ?? "";
        assert.ok(uses.includes(`"${ticketUse}"`), `${ticketUse}: not an AuthWebSocketTicketUse (${uses})`);
        continue;
      }
      const needle = route.prefix === "/api/orchestration/threads/" ? "/api/orchestration/threads/:threadId" : spelled === "/api/assets" ? '"/api/assets"' : spelled === "/api/attachments/upload" ? '"/api/attachments/upload"' : `"${spelled}"`;
      assert.ok(text.includes(needle), `${route.method} ${spelled}: not in ${route.literal}`);
    }
  });

  it("the client runtime's HTTP paths the phone needs are all allowed, and nothing else it names", () => {
    const allowed = ["/.well-known/t3/environment", "/oauth/token", "/api/auth/session", "/api/auth/websocket-ticket", "/api/auth/websocket-ticket/rpc", "/api/auth/websocket-ticket/media", "/ws"];
    for (const literal of allowed) assert.ok(GATE_ROUTES.some((route) => route.path === literal), literal);
    // Named by the pinned client but not for a phone: never through the gate.
    for (const [method, literal] of [["POST", "/api/auth/browser-session"], ["GET", "/mcp"], ["GET", "/api/preview-stream/x"], ["POST", "/api/pull-requests/diff"], ["GET", "/api/projects"], ["POST", "/api/projects/mutate"], ["GET", "/api/device-hub/x"], ["POST", "/api/auth/pairing-token"], ["GET", "/api/auth/clients"], ["POST", "/api/connect/link-proof"]]) {
      assert.equal(matchRoute(method, literal), null, `${method} ${literal}`);
    }
  });
  it("a paired phone can dictate: the voice routes it uses, and no other voice route (cloud keys, model removal)", () => {
    for (const [method, literal] of [["GET", "/api/voice/status"], ["GET", "/api/voice/models"], ["POST", "/api/voice/models/download"], ["POST", "/api/voice/transcribe"], ["POST", "/api/voice/post-process"]]) {
      assert.notEqual(matchRoute(method, literal), null, `${method} ${literal}`);
    }
    // Five minutes of 16 kHz float PCM fits; the small-body cap would refuse a minute of it.
    assert.ok(matchRoute("POST", "/api/voice/transcribe").body >= 16_000 * 4 * 300 + 128_004);
    for (const [method, literal] of [["POST", "/api/voice/cloud/openai/key"], ["GET", "/api/voice/cloud/keys"], ["POST", "/api/voice/models/remove"], ["POST", "/api/voice/acceleration"], ["GET", "/api/voice/transcribe"], ["GET", "/ws/voice"]]) {
      assert.equal(matchRoute(method, literal), null, `${method} ${literal}`);
    }
  });
});

describe("gate: over HTTP", () => {
  let upstream;
  let gate;
  let port;
  let remote = REMOTE;
  const logs = [];
  before(async () => {
    upstream = await startUpstream();
    gate = await startGate({ port: 0, upstreamPort: upstream.port, remote: () => remote, log: (line) => logs.push(line), tokenRate: createRateWindow({ limit: 3 }) });
    port = gate.address().port;
  });
  after(() => {
    gate.close();
    gate.closeAllConnections();
    upstream.server.close();
    upstream.server.closeAllConnections();
  });
  beforeEach(() => {
    upstream.seen.length = 0;
    logs.length = 0;
    remote = REMOTE;
  });

  it("forwards an allowed request with the rebuilt target and only allowed headers", async () => {
    const response = await raw(port, head("GET", "/api/orchestration/threads/t1/bounded?compactTurnItems=1", {
      extra: ["Cookie: t3_session=stolen", "X-Forwarded-Host: evil.example", "X-Forwarded-For: 1.2.3.4", "Forwarded: for=1.2.3.4", "X-Secret: 1", "Keep-Alive: timeout=9", "TE: trailers", "Proxy-Authorization: Basic x", "Tailscale-User-Name: You", "x-t3-orchestration-protocol: 2"],
    }));
    assert.equal(statusOf(response.data), 200);
    assert.equal(upstream.seen.length, 1);
    const seen = upstream.seen[0];
    assert.equal(seen.url, "/api/orchestration/threads/t1/bounded?compactTurnItems=1");
    assert.equal(seen.headers.host, `${HOST}:8443`);
    assert.equal(seen.headers["x-forwarded-proto"], "https");
    assert.equal(seen.headers.authorization, "Bearer t");
    assert.equal(seen.headers["x-t3-orchestration-protocol"], "2");
    for (const gone of ["cookie", "x-forwarded-host", "x-forwarded-for", "forwarded", "x-secret", "keep-alive", "te", "proxy-authorization", "tailscale-user-login", "tailscale-user-name"]) {
      assert.equal(seen.headers[gone], undefined, gone);
    }
    // Response: no hop-by-hop, nothing Connection named, no Set-Cookie; CORS pinned to the web origin.
    assert.doesNotMatch(response.data, /x-internal/i);
    assert.doesNotMatch(response.data, /keep-alive: timeout/i);
    assert.doesNotMatch(response.data, /set-cookie/i);
    assert.match(response.data, new RegExp(`access-control-allow-origin: ${WEB_ORIGIN.replace(/\./g, "\\.")}`, "i"));
    assert.doesNotMatch(response.data, /access-control-allow-origin: \*/i);
  });

  it("the measured bypass never reaches the server", async () => {
    for (const target of ["/api/orchestration/%2e%2e/hooks/x", "/api/orchestration/.%2e/hooks/x", "/api/orchestration/%2e%2e/%2e%2e/", "/api/orchestration\\..\\hooks/x"]) {
      const response = await raw(port, head("GET", target));
      assert.equal(statusOf(response.data), 400, target);
    }
    assert.equal(upstream.seen.length, 0);
  });

  it("drops hop-by-hop headers a client names in Connection", async () => {
    await raw(port, `GET /api/auth/session HTTP/1.1\r\nHost: ${HOST}:8443\r\nTailscale-User-Login: ${OWNER}\r\nAuthorization: Bearer t\r\nConnection: close, user-agent, accept\r\nUser-Agent: x\r\nAccept: y\r\n\r\n`);
    assert.equal(upstream.seen.length, 1);
    assert.equal(upstream.seen[0].headers["user-agent"], undefined);
    assert.equal(upstream.seen[0].headers.accept, undefined);
  });

  it("refuses Transfer-Encoding with Content-Length, a duplicate Host and a duplicate Content-Length", async () => {
    const smuggle = `POST /oauth/token HTTP/1.1\r\nHost: ${HOST}:8443\r\nTailscale-User-Login: ${OWNER}\r\nContent-Length: 4\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\nGET /api/hooks/x HTTP/1.1\r\nHost: ${HOST}:8443\r\n\r\n`;
    assert.equal(statusOf((await raw(port, smuggle)).data), 400);
    const twoHosts = `GET /api/auth/session HTTP/1.1\r\nHost: ${HOST}:8443\r\nHost: evil.example\r\nTailscale-User-Login: ${OWNER}\r\nAuthorization: Bearer t\r\nConnection: close\r\n\r\n`;
    assert.equal(statusOf((await raw(port, twoHosts)).data), 400);
    const twoLengths = `POST /oauth/token HTTP/1.1\r\nHost: ${HOST}:8443\r\nTailscale-User-Login: ${OWNER}\r\nContent-Length: 2\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}`;
    assert.equal(statusOf((await raw(port, twoLengths)).data), 400);
    const getWithBody = `GET /api/auth/session HTTP/1.1\r\nHost: ${HOST}:8443\r\nTailscale-User-Login: ${OWNER}\r\nAuthorization: Bearer t\r\nContent-Length: 3\r\nConnection: close\r\n\r\nabc`;
    assert.equal(statusOf((await raw(port, getWithBody)).data), 400);
    assert.equal(upstream.seen.length, 0);
  });

  it("the owner check is mandatory and fails closed when the header is absent (Fable change 4)", async () => {
    assert.equal(statusOf((await raw(port, head("GET", "/.well-known/t3/environment", { login: null, authorization: null }))).data), 403);
    assert.equal(statusOf((await raw(port, head("GET", "/.well-known/t3/environment", { login: "other@example.com" }))).data), 403);
    const twice = `GET /.well-known/t3/environment HTTP/1.1\r\nHost: ${HOST}:8443\r\nTailscale-User-Login: ${OWNER}\r\nTailscale-User-Login: ${OWNER}\r\nConnection: close\r\n\r\n`;
    assert.equal(statusOf((await raw(port, twice)).data), 400);
    assert.equal(upstream.seen.length, 0);
  });

  it("pins Host (421), accepting the loopback form only when Serve rewrites it", async () => {
    assert.equal(statusOf((await raw(port, head("GET", "/.well-known/t3/environment", { host: "evil.example" }))).data), 421);
    assert.equal(statusOf((await raw(port, head("GET", "/.well-known/t3/environment", { host: `127.0.0.1:${port}` }))).data), 421);
    remote = { ...REMOTE, hostHeader: "rewritten" };
    assert.equal(statusOf((await raw(port, head("GET", "/.well-known/t3/environment", { host: `127.0.0.1:${port}` }))).data), 200);
    // Upstream always gets the remote authority (DPoP's htu and the issuer read it).
    assert.equal(upstream.seen.at(-1).headers.host, `${HOST}:8443`);
  });

  it("requires Authorization everywhere but the four open routes (Fable change 5)", async () => {
    assert.equal(statusOf((await raw(port, head("GET", "/api/orchestration/shell", { authorization: null }))).data), 401);
    assert.equal(statusOf((await raw(port, head("GET", "/api/auth/session", { authorization: null }))).data), 401);
    assert.equal(statusOf((await raw(port, head("POST", "/api/auth/websocket-ticket", { authorization: null, extra: ["Content-Length: 0"] }))).data), 401);
    assert.equal(statusOf((await raw(port, head("POST", "/api/attachments/upload/tok", { authorization: null, extra: ["Content-Length: 0"] }))).data), 401);
    assert.equal(upstream.seen.length, 0);
    assert.equal(statusOf((await raw(port, head("GET", "/.well-known/t3/environment", { authorization: null }))).data), 200);
    assert.equal(statusOf((await raw(port, head("GET", "/api/assets/tok.sig/a.png", { authorization: null, origin: null }))).data), 200);
    assert.equal(statusOf((await raw(port, head("POST", "/oauth/token", { authorization: null, extra: ["Content-Length: 2", "Content-Type: application/json"] }).replace("\r\n\r\n", "\r\n\r\n{}"))).data), 200);
    assert.equal(upstream.seen.length, 3);
  });

  it("forwards the audience ticket mints with Authorization, and refuses the rest (T3 #24554)", async () => {
    for (const target of ["/api/auth/websocket-ticket/rpc", "/api/auth/websocket-ticket/media"]) {
      assert.equal(statusOf((await raw(port, head("POST", target, { authorization: null, extra: ["Content-Length: 0"] }))).data), 401, target);
      assert.equal(statusOf((await raw(port, head("GET", target))).data), 404, `GET ${target}`);
    }
    for (const target of ["/api/auth/websocket-ticket/other", "/api/auth/websocket-ticket/rpc/x", "/api/auth/websocket-ticket/RPC", "/api/auth/websocket-ticket/%72pc"]) {
      assert.equal(statusOf((await raw(port, head("POST", target, { extra: ["Content-Length: 0"] }))).data), 404, target);
    }
    for (const target of ["/api/auth/websocket-ticket%2Frpc", "/api/auth/websocket-ticket/rpc/../media", "/api/auth/websocket-ticket//rpc"]) {
      assert.equal(statusOf((await raw(port, head("POST", target, { extra: ["Content-Length: 0"] }))).data), 400, target);
    }
    assert.equal(upstream.seen.length, 0);
    for (const target of ["/api/auth/websocket-ticket/rpc", "/api/auth/websocket-ticket/media"]) {
      assert.equal(statusOf((await raw(port, head("POST", target, { extra: ["Content-Length: 0"] }))).data), 200, target);
    }
    assert.deepEqual(upstream.seen.map((entry) => `${entry.method} ${entry.url} ${entry.headers.authorization}`), ["POST /api/auth/websocket-ticket/rpc Bearer t", "POST /api/auth/websocket-ticket/media Bearer t"]);
  });

  it("refuses browser navigations (the second layer), but lets an asset load as a frame", async () => {
    assert.equal(statusOf((await raw(port, head("GET", "/api/auth/session", { extra: ["Sec-Fetch-Mode: navigate", "Sec-Fetch-Dest: document"] }))).data), 403);
    assert.equal(statusOf((await raw(port, head("GET", "/api/orchestration/shell", { extra: ["Sec-Fetch-Dest: iframe"] }))).data), 403);
    assert.equal(statusOf((await raw(port, head("GET", "/api/assets/tok/a.png", { extra: ["Sec-Fetch-Dest: embed"] }))).data), 403);
    const frame = await raw(port, head("GET", "/api/assets/tok/page.html", { authorization: null, origin: null, extra: ["Sec-Fetch-Mode: navigate", "Sec-Fetch-Dest: iframe"] }));
    assert.equal(statusOf(frame.data), 200);
    // The gate adds the sandbox CSP to agent HTML (opaque origin) on top of the server's.
    assert.match(frame.data, /content-security-policy: sandbox allow-scripts allow-forms allow-popups allow-downloads/i);
  });

  it("sandboxes every asset but plain media and PDF (text/xsl, SVG, no type)", () => {
    const route = matchRoute("GET", "/api/assets/tok/x");
    const sandboxed = (type) => /sandbox/.test(String(downstreamHeaders({ headers: type === null ? {} : { "content-type": type } }, route)["content-security-policy"] ?? ""));
    for (const type of ["text/xsl", "application/xml", "image/svg+xml", "text/html; charset=utf-8", "text/plain", "application/octet-stream", null]) assert.equal(sandboxed(type), true, String(type));
    for (const type of ["image/png", "image/jpeg", "audio/mpeg", "video/mp4", "application/pdf"]) assert.equal(sandboxed(type), false, type);
  });

  it("exempts only an exact media type in one header with no comma (security review of M4)", () => {
    const route = matchRoute("GET", "/api/assets/tok/x");
    const sandboxed = (value) => /sandbox/.test(String(downstreamHeaders({ headers: { "content-type": value } }, route)["content-security-policy"] ?? ""));
    for (const value of ["image/png, text/html", "text/html, image/png", "image/png,text/html", "image/png; x=1, text/html", ["image/png", "text/html"], "image/pngx", "image/x-png-but-html", "video/mp4-html", "image/*", "image/svg+xml; charset=utf-8", " application/pdf, text/html", "", "image/heic-sequence"]) {
      assert.equal(sandboxed(value), true, JSON.stringify(value));
    }
    for (const value of ["IMAGE/PNG", "image/png; charset=binary", " image/webp ", "image/avif", "video/webm", "audio/ogg"]) assert.equal(sandboxed(value), false, value);
  });

  it("refuses a foreign Origin, unknown paths (logged without tokens or queries) and remote off", async () => {
    assert.equal(statusOf((await raw(port, head("GET", "/api/auth/session", { origin: "https://evil.example" }))).data), 403);
    assert.equal(statusOf((await raw(port, head("GET", "/api/hooks/h1/SECRETTOKEN?sig=SECRETQUERY"))).data), 404);
    assert.equal(statusOf((await raw(port, head("GET", "/api/assets/SECRETTOKEN/x.png?SECRETQUERY", { extra: [] }).replace("GET ", "PUT "))).data), 404);
    assert.equal(statusOf((await raw(port, head("POST", "/api/auth/browser-session", { extra: ["Content-Length: 0"] }))).data), 404);
    assert.equal(statusOf((await raw(port, head("GET", "/"))).data), 404);
    assert.ok(logs.length >= 4);
    for (const line of logs) {
      assert.doesNotMatch(line, /SECRET/);
      assert.doesNotMatch(line, /Bearer|you@example/);
    }
    remote = null;
    assert.equal(statusOf((await raw(port, head("GET", "/.well-known/t3/environment"))).data), 503);
    assert.equal(upstream.seen.length, 0);
  });

  it("answers a CORS preflight itself, for an allowed route and the pinned origin only", async () => {
    const ok = await raw(port, head("OPTIONS", "/api/auth/session", { authorization: null, extra: ["Access-Control-Request-Method: GET", "Access-Control-Request-Headers: authorization, x-evil"] }));
    assert.equal(statusOf(ok.data), 204);
    assert.match(ok.data, /access-control-allow-headers: authorization\r\n/i);
    assert.equal(statusOf((await raw(port, head("OPTIONS", "/api/hooks/x", { authorization: null, extra: ["Access-Control-Request-Method: GET"] }))).data), 404);
    assert.equal(statusOf((await raw(port, head("OPTIONS", "/api/auth/session", { authorization: null, extra: ["Access-Control-Request-Method: DELETE"] }))).data), 404);
    assert.equal(statusOf((await raw(port, head("OPTIONS", "/api/auth/session", { authorization: null, origin: null, extra: ["Access-Control-Request-Method: GET"] }))).data), 404);
    assert.equal(upstream.seen.length, 0);
  });

  it("limits POST /oauth/token in total, and caps bodies", async () => {
    const limited = await startGate({ port: 0, upstreamPort: upstream.port, remote: () => REMOTE, tokenRate: createRateWindow({ limit: 3 }) });
    const limitedPort = limited.address().port;
    try {
      const post = () => raw(limitedPort, `${head("POST", "/oauth/token", { authorization: null, extra: ["Content-Length: 2", "Content-Type: application/json"] })}{}`);
      const statuses = [];
      for (let index = 0; index < 4; index += 1) statuses.push(statusOf((await post()).data));
      assert.deepEqual(statuses, [200, 200, 200, 429]);
      assert.equal(statusOf((await raw(limitedPort, head("POST", "/api/auth/websocket-ticket", { extra: ["Content-Length: 2000000"] }))).data), 413);
    } finally {
      limited.close();
    }
  });

  it("checks the raw headers itself too, behind Node's parser (TE+CL, two Hosts, two logins)", () => {
    const fake = (rawHeaders, extra = {}) => {
      const headers = {};
      for (let index = 0; index < rawHeaders.length; index += 2) headers[rawHeaders[index].toLowerCase()] ??= rawHeaders[index + 1];
      return { method: "POST", url: "/oauth/token", rawHeaders, headers, socket: { remoteAddress: "127.0.0.1" }, ...extra };
    };
    const base = ["Host", `${HOST}:8443`, "Tailscale-User-Login", OWNER];
    const check = (request) => () => checkRequest(request, { remote: REMOTE, gatePort: 4776 });
    assert.doesNotThrow(check(fake(base)));
    assert.throws(check(fake([...base, "Transfer-Encoding", "chunked", "Content-Length", "3"])), /Transfer-Encoding with Content-Length/);
    assert.throws(check(fake([...base, "Host", "evil.example"])), /exactly one Host/);
    assert.throws(check(fake([...base, "Content-Length", "1", "Content-Length", "1"])), /duplicate Content-Length/);
    assert.throws(check(fake([...base, "Tailscale-User-Login", OWNER])), /duplicate Tailscale-User-Login/);
    assert.throws(check(fake(base, { socket: { remoteAddress: "100.64.0.9" } })), /loopback peers only/);
  });
});

describe("gate: a phone's bearer goes upstream only to this install's server (review of fix/cli-polish)", () => {
  it("refuses requests and WebSocket upgrades with 502 while the guard says the port is someone else's; forwards once it is ours", async () => {
    const upstream = await startUpstream();
    let ours = false;
    const logs = [];
    const gate = await startGate({ port: 0, upstreamPort: upstream.port, remote: () => REMOTE, log: (line) => logs.push(line), upstreamGuard: () => ours });
    const port = gate.address().port;
    try {
      const refused = await raw(port, head("GET", "/api/orchestration/threads/t1/bounded"));
      assert.equal(statusOf(refused.data), 502);
      assert.match(refused.data, /not this install's server/);
      const upgrade = [`GET /ws?wsTicket=good HTTP/1.1`, `Host: ${HOST}:8443`, `Tailscale-User-Login: ${OWNER}`, `Origin: ${WEB_ORIGIN}`, "Connection: Upgrade", "Upgrade: websocket", "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==", "Sec-WebSocket-Version: 13", "", ""].join("\r\n");
      const refusedUpgrade = await raw(port, upgrade, { waitMs: 300 });
      assert.equal(statusOf(refusedUpgrade.data), 502);
      assert.equal(upstream.seen.length, 0, "nothing, and no bearer, reached the port");
      assert.ok(logs.some((line) => /^gate: 502 GET \//.test(line)));
      ours = true;
      assert.equal(statusOf((await raw(port, head("GET", "/api/orchestration/threads/t1/bounded"))).data), 200);
      assert.equal(upstream.seen.length, 1);
    } finally {
      gate.close();
      gate.closeAllConnections();
      upstream.server.close();
      upstream.server.closeAllConnections();
    }
  });
});

describe("gate: WebSockets (Fable change 2)", () => {
  let upstream;
  let gate;
  let port;
  before(async () => {
    upstream = await startUpstream();
    gate = await startGate({ port: 0, upstreamPort: upstream.port, remote: () => REMOTE });
    port = gate.address().port;
  });
  after(() => {
    gate.close();
    gate.closeAllConnections();
    upstream.server.close();
    upstream.server.closeAllConnections();
  });
  beforeEach(() => {
    upstream.seen.length = 0;
  });

  const upgradeHead = (target, { upgrade = "websocket", method = "GET", extra = [] } = {}) =>
    [`${method} ${target} HTTP/1.1`, `Host: ${HOST}:8443`, `Tailscale-User-Login: ${OWNER}`, `Origin: ${WEB_ORIGIN}`, "Connection: Upgrade", `Upgrade: ${upgrade}`, "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==", "Sec-WebSocket-Version: 13", ...extra, "", ""].join("\r\n");

  it("joins the sockets after the server's 101, and only then sends what the client sent early", async () => {
    const response = await new Promise((resolve) => {
      const socket = net.connect(port, "127.0.0.1");
      let data = "";
      socket.on("data", (chunk) => {
        data += chunk.toString("latin1");
        if (data.includes("echo:EARLY") && !data.includes("echo:LATER")) socket.write("LATER");
        if (data.includes("echo:LATER")) {
          socket.destroy();
          resolve(data);
        }
      });
      socket.write(`${upgradeHead("/ws?wsTicket=good", { extra: ["Cookie: t3_session=x", "X-Forwarded-For: 1.2.3.4"] })}EARLY`);
    });
    assert.equal(statusOf(response), 101);
    const upgrade = upstream.seen.find((entry) => entry.upgrade);
    assert.equal(upgrade.url, "/ws?wsTicket=good");
    // Nothing past the request head went upstream before the 101.
    assert.equal(upgrade.head, "");
    assert.equal(upgrade.headers.cookie, undefined);
    assert.equal(upgrade.headers["x-forwarded-for"], undefined);
    assert.equal(upgrade.headers["tailscale-user-login"], undefined);
    assert.equal(upgrade.headers["sec-websocket-key"], "dGhlIHNhbXBsZSBub25jZQ==");
    assert.equal(upgrade.headers.host, `${HOST}:8443`);
  });

  it("a non-101 answer (a bad ticket) is relayed as a status and both sockets close: no raw pipe", async () => {
    // A pipelined request rides behind the failed upgrade; it must never reach the server.
    const smuggled = `GET /api/hooks/x HTTP/1.1\r\nHost: ${HOST}:8443\r\n\r\n`;
    const response = await raw(port, `${upgradeHead("/ws?wsTicket=bad")}${smuggled}`, { waitMs: 600 });
    assert.equal(statusOf(response.data), 401);
    assert.match(response.data, /connection: close/i);
    assert.equal(response.closed, true);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(upstream.seen.filter((entry) => entry.raw !== undefined).length, 0, "bytes after a failed upgrade reached the server");
    assert.equal(upstream.seen.filter((entry) => entry.upgrade).length, 1);
    assert.ok(!upstream.seen.some((entry) => entry.url === "/api/hooks/x"));
  });

  it("refuses an upgrade anywhere but exact GET /ws, or of another protocol", async () => {
    for (const [target, options] of [
      ["/api/orchestration/shell", {}],
      ["/ws/", {}],
      ["/ws/x", {}],
      ["/WS", {}],
      ["/ws/..", {}],
      ["/api/%2e%2e/ws", {}],
      ["/ws", { upgrade: "h2c" }],
      ["/ws", { method: "POST" }],
    ]) {
      const response = await raw(port, upgradeHead(target, options));
      assert.ok(statusOf(response.data) >= 400, `${options.method ?? "GET"} ${target} ${options.upgrade ?? ""}: ${response.data.slice(0, 40)}`);
      assert.equal(response.closed, true);
    }
    assert.equal(upstream.seen.length, 0);
  });

  it("refuses an Upgrade header on any other request, and GET /ws without one", async () => {
    const plain = await raw(port, head("GET", "/api/auth/session", { extra: ["Upgrade: websocket"] }));
    assert.equal(statusOf(plain.data), 400);
    const noUpgrade = await raw(port, head("GET", "/ws?wsTicket=good"));
    assert.equal(statusOf(noUpgrade.data), 426);
    assert.equal(upstream.seen.length, 0);
  });

  it("an upgrade still needs the owner, Host and Origin", async () => {
    assert.equal(statusOf((await raw(port, upgradeHead("/ws").replace(`Tailscale-User-Login: ${OWNER}\r\n`, ""))).data), 403);
    assert.equal(statusOf((await raw(port, upgradeHead("/ws").replace(`Origin: ${WEB_ORIGIN}`, "Origin: https://evil.example"))).data), 403);
    assert.equal(statusOf((await raw(port, upgradeHead("/ws").replace(`Host: ${HOST}:8443`, "Host: evil.example"))).data), 421);
    assert.equal(upstream.seen.length, 0);
  });
});

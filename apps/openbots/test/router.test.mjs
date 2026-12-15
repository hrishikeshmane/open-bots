// The one-origin router (src/remote/router.mjs; docs/build/v04-plan.md M4): dispatch only. These are
// the adversarial path tests the plan's acceptance names: the router's dispatch must match the gate's
// canonicalization exactly (encoded slashes, dot segments, double encoding, case, trailing dots,
// absolute-form targets), and nothing but the gate's own allowlist may ever reach the server.
import assert from "node:assert/strict";
import * as http from "node:http";
import * as net from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";

import { canonicalTarget, GateRefusal, matchRoute, startGate } from "../src/remote/gate.mjs";
import { checkRouted, LAUNCHER_SPACE, routeOf, SERVER_SPACES, startRouter } from "../src/remote/router.mjs";

const HOST = "box.tail1234.ts.net";
const OWNER = "you@example.com";
const WEB_ORIGIN = `https://${HOST}`;
/** A one-origin record as remote/config.mjs parses it (the router and the gate read the same one). */
const record = (routerPort, extra = {}) => ({
  version: 1,
  provider: "tailscale-serve",
  layout: "one-origin",
  state: "on",
  host: HOST,
  ports: { web: 443, server: 443, launcher: 443 },
  targets: { web: 5174, server: 4776, launcher: 4779, router: routerPort },
  owner: { login: OWNER },
  hostHeader: "preserved",
  ...extra,
});

/** A recording stand-in: the server behind the gate (WebSocket echo on /ws), or a destination. */
function startStub(name) {
  const seen = [];
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      seen.push({ method: request.method, url: request.url, headers: request.headers, body });
      const answer = JSON.stringify({ to: name, url: request.url });
      response.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(answer) });
      response.end(answer);
    });
  });
  server.on("upgrade", (request, socket) => {
    seen.push({ method: request.method, url: request.url, upgrade: true });
    socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n");
    socket.on("data", (data) => socket.write(`echo:${data.toString("latin1")}`));
    socket.on("end", () => socket.destroy());
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, seen, port: server.address().port })));
}

/** How long a raw exchange may take before it fails by name: far past any answer, even on a loaded machine. */
const ANSWER_DEADLINE_MS = 20_000;

/**
 * One raw HTTP exchange on a fresh socket: `{ data, closed }` once the far end has closed it, or,
 * with `until`, as soon as what came back satisfies it (an upgraded socket stays open). Never a
 * fixed wait: a slow answer is waited for (a 400 ms window read a loaded machine's late refusal as
 * "no answer", status 0), and nothing by the deadline fails the test by name. `closed: true` with
 * no data is the far end closing without an answer.
 */
function raw(port, text, { until = null, deadlineMs = ANSWER_DEADLINE_MS } = {}) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, "127.0.0.1");
    let data = "";
    let settled = false;
    const finish = (closed) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ data, closed });
      socket.destroy();
    };
    socket.on("data", (chunk) => {
      data += chunk.toString("latin1");
      if (until !== null && until(data)) finish(socket.destroyed || socket.readableEnded);
    });
    socket.on("close", () => setImmediate(() => finish(true)));
    socket.on("error", () => {});
    socket.write(Buffer.from(text, "latin1"));
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(new Error(`no answer within ${deadlineMs / 1000} s to ${JSON.stringify(text.split("\r\n")[0])} (got ${JSON.stringify(data.slice(0, 120))})`));
    }, deadlineMs);
  });
}

const statusOf = (data) => Number(/^HTTP\/1\.1 (\d{3})/.exec(data)?.[1] ?? 0);
const answerOf = (data) => {
  try {
    return JSON.parse(data.slice(data.indexOf("\r\n\r\n") + 4));
  } catch {
    return null;
  }
};

/** A well-formed request head as Serve relays one from the owner's phone. */
function head(method, target, { host = HOST, login = OWNER, origin = WEB_ORIGIN, authorization = "Bearer t", extra = [] } = {}) {
  const lines = [`${method} ${target} HTTP/1.1`, `Host: ${host}`];
  if (login !== null) lines.push(`Tailscale-User-Login: ${login}`);
  if (origin !== null) lines.push(`Origin: ${origin}`);
  if (authorization !== null) lines.push(`Authorization: ${authorization}`);
  lines.push(...extra, "Connection: close");
  return `${lines.join("\r\n")}\r\n\r\n`;
}

/**
 * The adversarial corpus: the paths a phone uses, each through every trick named in the plan, plus
 * targets that aren't origin-form at all. Built so each family hits every destination.
 */
const BASES = ["/api/orchestration/shell", "/api/orchestration/threads/t1", "/api/assets/tok/page.html", "/api/attachments/upload/tok", "/api/auth/session", "/api/hooks/x", "/oauth/token", "/.well-known/t3/environment", "/ws", "/mcp", "/v1/health", "/v1/devices/claim", "/v1/health/challenge", "/", "/bots/chief", "/pair/phone", "/assets/index-abc.js", "/openbots.json", "/sw.js"];
function corpus() {
  const out = new Set(BASES);
  for (const base of BASES) {
    const parts = base.split("/").slice(1);
    const [first, ...rest] = parts;
    const tail = rest.length > 0 ? `/${rest.join("/")}` : "";
    if (first === "") continue;
    // case
    out.add(`/${first.toUpperCase()}${tail}`);
    out.add(`/${first[0].toUpperCase()}${first.slice(1)}${tail}`);
    // the first letter encoded once and twice
    const code = first.charCodeAt(first[0] === "." ? 1 : 0).toString(16);
    const at = first[0] === "." ? 1 : 0;
    out.add(`/${first.slice(0, at)}%${code}${first.slice(at + 1)}${tail}`);
    out.add(`/${first.slice(0, at)}%${code.toUpperCase()}${first.slice(at + 1)}${tail}`);
    out.add(`/${first.slice(0, at)}%25${code}${first.slice(at + 1)}${tail}`);
    // trailing dots and an encoded trailing dot or space
    out.add(`/${first}.${tail}`);
    out.add(`/${first}..${tail}`);
    out.add(`/${first}%2e${tail}`);
    out.add(`/${first}%20${tail}`);
    // dot segments: raw, encoded once (both cases, mixed), encoded twice, after a launcher or web prefix
    for (const dots of ["..", ".", "%2e%2e", "%2E%2E", ".%2e", "%2e.", "%252e%252e", "%252E."]) {
      out.add(`/v1/${dots}${base}`);
      out.add(`/bots/${dots}${base}`);
      out.add(`/${dots}${base}`);
      out.add(`${base}/${dots}`);
      out.add(`/api/orchestration/${dots}/hooks/x`);
    }
    // encoded slashes and backslashes, once and twice; raw backslash; doubled slashes; empty segments
    for (const slash of ["%2f", "%2F", "%5c", "%5C", "%252f", "%255c"]) {
      out.add(`/${first}${slash}${rest.join(slash)}`);
      out.add(`/v1${slash}..${slash}${first}${tail}`);
    }
    out.add(`/${first}\\${rest.join("\\")}`);
    out.add(`//${first}${tail}`);
    out.add(`/${first}//${rest.join("//")}`);
    out.add(`${base}/`);
    // `;` parameters (the server's router splits on them), NUL, control and non-ASCII
    out.add(`/${first};x${tail}`);
    out.add(`/${first}%3b${tail}`);
    out.add(`/${first}/%00${tail}`);
    out.add(`/${first}/%C0%AE%C0%AE${tail}`);
    out.add(`/${first}/caf\xe9${tail}`);
    // a fragment, a query that holds a path
    out.add(`${base}#frag`);
    out.add(`${base}?next=/../api/hooks/x`);
    // absolute-form, in either scheme and case, aimed at this name or another
    out.add(`http://${HOST}${base}`);
    out.add(`https://${HOST}${base}`);
    out.add(`HTTP://${HOST.toUpperCase()}${base}`);
    out.add(`http://evil.example${base}`);
  }
  out.add("*");
  out.add("");
  out.add(`${HOST}:443`);
  return [...out];
}

describe("routeOf: dispatch matches the gate's canonicalization", () => {
  const targets = corpus();

  it("has a corpus that reaches every destination and every refusal", () => {
    const outcomes = new Set();
    for (const target of targets) {
      try {
        outcomes.add(routeOf(target).to);
      } catch (error) {
        outcomes.add(`refused ${error.status}`);
      }
    }
    for (const outcome of ["gate", "launcher", "web", "refused 400"]) assert.ok(outcomes.has(outcome), outcome);
    assert.ok(targets.length > 600, `${targets.length} targets`);
  });

  it("refuses exactly what the gate's canonicalTarget refuses, with its status", () => {
    for (const target of targets) {
      let gate = null;
      try {
        canonicalTarget(target);
      } catch (error) {
        gate = error;
      }
      let router = null;
      try {
        routeOf(target);
      } catch (error) {
        router = error;
      }
      assert.equal(router === null, gate === null, `${JSON.stringify(target)}: router ${router?.status ?? "routes"}, gate ${gate?.status ?? "accepts"}`);
      if (router !== null) {
        assert.ok(router instanceof GateRefusal, target);
        assert.equal(router.status, gate.status, target);
      }
    }
  });

  it("sends everything the gate would forward (any method) to the gate", () => {
    for (const target of targets) {
      let canonical;
      try {
        canonical = canonicalTarget(target);
      } catch {
        continue;
      }
      const forwarded = ["GET", "POST", "PUT", "DELETE", "OPTIONS"].some((method) => matchRoute(method, canonical.pathname) !== null);
      if (forwarded) assert.equal(routeOf(target).to, "gate", target);
    }
  });

  it("sends every server-looking path to the gate, whatever its case, encoding or trailing dots", () => {
    for (const target of ["/API/orchestration/shell", "/Api/orchestration/shell", "/%61pi/orchestration/shell", "/%41PI/orchestration/shell", "/%2561pi/orchestration/shell", "/api./orchestration/shell", "/api%2e/orchestration/shell", "/api%20/x", "/OAUTH/token", "/.WELL-KNOWN/t3/environment", "/.%77ell-known/t3/environment", "/WS", "/ws.", "/Mcp", "/mcp"]) {
      assert.equal(routeOf(target).to, "gate", target);
    }
    for (const target of ["/V1/health", "/v%31/health", "/v%2531/health", "/v1./health", "/V1%2E/health"]) assert.equal(routeOf(target).to, "launcher", target);
  });

  it("sends the web app's own paths to the web app, and nothing of the server's", () => {
    for (const target of ["/", "/bots/chief", "/bots/chief/chats/t1?card=req%3Aabc", "/pair", "/pair/phone", "/settings", "/connect", "/welcome", "/threads/env/t1", "/assets/index-abc.js", "/icons/icon-192.png", "/manifest.webmanifest", "/openbots.json", "/openbots.json?probe=123", "/sw.js", "/favicon.svg", "/apple-touch-icon.png", "/apix", "/v10/x", "/wss", "/api-docs"]) {
      assert.equal(routeOf(target).to, "web", target);
    }
    assert.ok(SERVER_SPACES.has("api") && LAUNCHER_SPACE === "v1");
  });

  it("refuses the named tricks outright (400), never classifying them", () => {
    for (const target of [
      "/v1/../api/orchestration/shell",
      "/v1/%2e%2e/api/orchestration/shell",
      "/v1/.%2e/api/orchestration/shell",
      "/v1/%2e./api/orchestration/shell",
      "/v1/%252e%252e/api/orchestration/shell",
      "/bots/%2E%2E/api/hooks/x",
      "/api/orchestration/%2e%2e/hooks/x",
      "/v1%2f..%2fapi/orchestration/shell",
      "/v1%2Fhealth",
      "/api%5corchestration%5cshell",
      "/api%252forchestration",
      "/api\\orchestration\\shell",
      "//api/orchestration/shell",
      "/api//orchestration/shell",
      "/v1/health/",
      "/api;x/orchestration/shell",
      "/api/assets/;",
      "/v1/%00/health",
      `http://${HOST}/v1/health`,
      `https://${HOST}/api/orchestration/shell`,
      "http://evil.example/api/hooks/x",
      "*",
      `${HOST}:443`,
      "/ws#x",
    ]) {
      assert.throws(() => routeOf(target), (error) => error instanceof GateRefusal && error.status === 400, target);
    }
    assert.throws(() => routeOf(`/${"a".repeat(9000)}`), (error) => error.status === 414);
  });
});

describe("checkRouted: the router only refuses", () => {
  const request = (headers, { url = "/", peer = "127.0.0.1", rawHeaders } = {}) => ({ url, headers, rawHeaders: rawHeaders ?? Object.entries(headers).flat(), socket: { remoteAddress: peer } });

  it("serves the remote name only while a one-origin record names this router", () => {
    const ok = request({ host: HOST });
    assert.equal(checkRouted(ok, { remote: record(4778), routerPort: 4778 }).to, "web");
    for (const [remote, why] of [[null, "off"], [record(4999), "another router's port"], [{ ...record(4778), layout: "three-origin" }, "the three-origin layout"]]) {
      assert.throws(() => checkRouted(ok, { remote, routerPort: 4778 }), (error) => error.status === 503, why);
    }
  });

  it("refuses another Host (a trailing dot, case, an explicit :443, loopback) and a repeated one", () => {
    for (const host of [`${HOST}.`, HOST.toUpperCase(), `${HOST}:443`, `${HOST}:8443`, "127.0.0.1:4778", "localhost", "evil.example"]) {
      assert.throws(() => checkRouted(request({ host }), { remote: record(4778), routerPort: 4778 }), (error) => error.status === 421, host);
    }
    assert.throws(() => checkRouted(request({ host: HOST }, { rawHeaders: ["Host", HOST, "Host", "evil.example"] }), { remote: record(4778), routerPort: 4778 }), (error) => error.status === 400);
    assert.throws(() => checkRouted(request({ host: HOST }, { peer: "100.64.0.2" }), { remote: record(4778), routerPort: 4778 }), (error) => error.status === 403);
  });
});

describe("the router in front of the real gate", () => {
  let upstream;
  let launcher;
  let web;
  let gate;
  let router;
  let remote;
  let logs;
  let destinations;

  before(async () => {
    upstream = await startStub("server");
    launcher = await startStub("launcher");
    web = await startStub("web");
    logs = [];
    // Placeholder until the router's port is known.
    remote = null;
    gate = await startGate({ port: 0, upstreamPort: upstream.port, remote: () => remote, log: (line) => logs.push(line) });
    destinations = { gate: () => gate, launcher: () => launcher.server, web: () => web.server };
    router = await startRouter({ port: 0, remote: () => remote, destinations: { gate: () => destinations.gate(), launcher: () => destinations.launcher(), web: () => destinations.web() }, log: (line) => logs.push(line) });
  });
  beforeEach(() => {
    remote = record(router.address().port);
    destinations = { gate: () => gate, launcher: () => launcher.server, web: () => web.server };
    for (const stub of [upstream, launcher, web]) stub.seen.length = 0;
    logs.length = 0;
  });
  after(() => {
    router.closeEverything();
    gate.closeEverything();
    for (const stub of [upstream, launcher, web]) stub.server.close();
  });
  const port = () => router.address().port;
  const hits = () => ({ server: upstream.seen.length, launcher: launcher.seen.length, web: web.seen.length });

  it("dispatches by path: the launcher, the server through the gate, the web app", async () => {
    const api = await raw(port(), head("GET", "/v1/health"));
    assert.equal(answerOf(api.data)?.to, "launcher");
    const app = await raw(port(), head("GET", "/bots/chief", { authorization: null }));
    assert.equal(answerOf(app.data)?.to, "web");
    const shell = await raw(port(), head("GET", "/api/orchestration/shell"));
    assert.equal(statusOf(shell.data), 200);
    assert.equal(answerOf(shell.data)?.to, "server");
    assert.equal(upstream.seen[0].headers.host, HOST, "the gate sends the remote authority upstream (one origin: no port)");
    assert.equal(upstream.seen[0].headers.cookie, undefined);
    assert.deepEqual(hits(), { server: 1, launcher: 1, web: 1 });
  });

  it("the gate's own checks still run behind it (owner, Authorization, allowlist)", async () => {
    assert.equal(statusOf((await raw(port(), head("GET", "/api/orchestration/shell", { login: null }))).data), 403);
    assert.equal(statusOf((await raw(port(), head("GET", "/api/orchestration/shell", { login: "them@example.com" }))).data), 403);
    assert.equal(statusOf((await raw(port(), head("GET", "/api/orchestration/shell", { authorization: null }))).data), 401);
    assert.equal(statusOf((await raw(port(), head("POST", "/api/auth/browser-session"))).data), 404);
    assert.equal(statusOf((await raw(port(), head("GET", "/mcp"))).data), 404);
    assert.equal(statusOf((await raw(port(), head("GET", "/api/orchestration/shell", { origin: "https://evil.example" }))).data), 403);
    assert.equal(upstream.seen.length, 0);
  });

  it("nothing in the corpus reaches the server unless the gate's allowlist names it, and never through the web app or the launcher", async () => {
    let reached = 0;
    for (const target of corpus()) {
      if (/[\s#]/.test(target) || target === "") continue; // not sendable as one request line
      for (const stub of [upstream, launcher, web]) stub.seen.length = 0;
      const answer = await raw(port(), head("GET", target));
      const status = statusOf(answer.data);
      let canonical = null;
      try {
        canonical = canonicalTarget(target);
      } catch {
        canonical = null;
      }
      const forwarded = canonical !== null && matchRoute("GET", canonical.pathname) !== null;
      if (canonical === null) {
        assert.ok(status === 400 || status === 414, `${JSON.stringify(target)}: ${status}`);
        assert.deepEqual(hits(), { server: 0, launcher: 0, web: 0 }, target);
        continue;
      }
      const to = routeOf(target).to;
      if (to !== "gate") assert.equal(upstream.seen.length, 0, `${target} went to ${to}, never to the server`);
      if (to === "gate") assert.deepEqual([launcher.seen.length, web.seen.length], [0, 0], target);
      if (upstream.seen.length > 0) {
        assert.ok(forwarded, `${target} reached the server without the allowlist`);
        assert.equal(upstream.seen[0].url, `${canonical.pathname}${canonical.search}`, "rebuilt from the canonical form");
        reached += 1;
      } else if (to === "gate") {
        assert.ok(!forwarded || status !== 200, target);
      }
    }
    assert.ok(reached > 0, "the allowlisted paths do reach it");
  });

  it("refuses absolute-form, asterisk-form and CONNECT before any destination", async () => {
    for (const text of [head("GET", `http://${HOST}/v1/health`), head("GET", `https://${HOST}/api/orchestration/shell`), head("OPTIONS", "*"), `CONNECT ${HOST}:443 HTTP/1.1\r\nHost: ${HOST}:443\r\n\r\n`]) {
      const answer = await raw(port(), text);
      assert.equal(statusOf(answer.data), 400, text.split("\r\n")[0]);
    }
    assert.deepEqual(hits(), { server: 0, launcher: 0, web: 0 });
  });

  it("refuses another Host, a trailing-dot Host and a second Host", async () => {
    for (const host of [`${HOST}.`, `${HOST}:443`, "127.0.0.1", "evil.example"]) {
      assert.equal(statusOf((await raw(port(), head("GET", "/v1/health", { host }))).data), 421, host);
    }
    const twice = await raw(port(), `GET /v1/health HTTP/1.1\r\nHost: ${HOST}\r\nHost: evil.example\r\nConnection: close\r\n\r\n`);
    assert.equal(statusOf(twice.data), 400);
    assert.deepEqual(hits(), { server: 0, launcher: 0, web: 0 });
  });

  it("refuses smuggling framings (the parser's 400) and keeps pipelined requests apart", async () => {
    const smuggle = await raw(port(), `POST /v1/health HTTP/1.1\r\nHost: ${HOST}\r\nContent-Length: 4\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\nGET /api/hooks/x HTTP/1.1\r\nHost: ${HOST}\r\n\r\n`);
    assert.equal(statusOf(smuggle.data), 400);
    assert.deepEqual(hits(), { server: 0, launcher: 0, web: 0 });
    const keep = head("GET", "/bots/chief", { authorization: null }).replace("Connection: close", "Connection: keep-alive");
    const pipelined = await raw(port(), `${keep}${head("GET", "/v1/health")}`);
    assert.equal((pipelined.data.match(/HTTP\/1\.1 200/g) ?? []).length, 2);
    assert.deepEqual(hits(), { server: 0, launcher: 1, web: 1 });
  });

  it("upgrades only through the gate's exact GET /ws; anything else is refused and closed", async () => {
    const upgrade = (target) => `GET ${target} HTTP/1.1\r\nHost: ${HOST}\r\nTailscale-User-Login: ${OWNER}\r\nOrigin: ${WEB_ORIGIN}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`;
    const ws = await raw(port(), `${upgrade("/ws?wsTicket=t")}hello`, { until: (data) => /echo:hello/.test(data) });
    assert.equal(statusOf(ws.data), 101);
    assert.match(ws.data, /echo:hello/);
    for (const target of ["/v1/ws", "/", "/bots/x", "/WS", "/ws.", "/%77s", "/api/orchestration/shell", "/ws/", "/v1/../ws"]) {
      const refused = await raw(port(), upgrade(target));
      assert.ok([400, 404, 426].includes(statusOf(refused.data)), `${target}: ${statusOf(refused.data)}`);
      assert.equal(refused.closed, true, target);
    }
    assert.deepEqual([launcher.seen.length, web.seen.length], [0, 0]);
    assert.equal(upstream.seen.filter((entry) => entry.upgrade).length, 1);
  });

  it("answers 503 while remote access is off, or a destination isn't running", async () => {
    remote = null;
    assert.equal(statusOf((await raw(port(), head("GET", "/v1/health"))).data), 503);
    remote = record(port());
    destinations = { ...destinations, web: () => null };
    assert.equal(statusOf((await raw(port(), head("GET", "/", { authorization: null }))).data), 503);
    assert.equal(statusOf((await raw(port(), head("GET", "/v1/health"))).data), 200);
    assert.deepEqual(hits(), { server: 0, launcher: 1, web: 0 });
  });

  it("logs a refusal with the method and at most two path segments, never a query", async () => {
    await raw(port(), head("GET", "/v1/%2e%2e/api/assets/secret-token/x?wsTicket=leak"));
    assert.equal(logs.length, 1);
    assert.match(logs[0], /^router: 400 GET \/v1\/%2e%2e\/… \(dot segment\)$/);
    assert.ok(!logs.join("\n").includes("leak") && !logs.join("\n").includes("secret-token"));
  });

  it("cuts its connections when remote access goes off", async () => {
    const socket = net.connect(port(), "127.0.0.1");
    await new Promise((resolve) => socket.once("connect", resolve));
    socket.write(head("GET", "/v1/health").replace("Connection: close", "Connection: keep-alive"));
    await new Promise((resolve) => socket.once("data", resolve));
    const closed = new Promise((resolve) => socket.once("close", resolve));
    router.dropConnections();
    await closed;
    assert.equal(socket.destroyed, true);
  });
});

describe("the router's limits (security review of M4)", () => {
  let upstream;
  let launcher;
  let gate;
  let router;
  let remote = null;
  before(async () => {
    upstream = await startStub("server");
    launcher = await startStub("launcher");
    gate = await startGate({ port: 0, upstreamPort: upstream.port, remote: () => remote });
    router = await startRouter({ port: 0, remote: () => remote, destinations: { gate: () => gate, launcher: () => launcher.server, web: () => launcher.server }, localRequestMs: 300, maxConnections: 3 });
    remote = record(router.address().port);
  });
  after(() => {
    router.closeEverything();
    gate.closeEverything();
    upstream.server.close();
    launcher.server.close();
  });
  /**
   * Opens a socket and sends a request head whose body never finishes: `closed` resolves to what
   * came back once the far end closes it (failing by name past the deadline), `now()` is what came
   * back so far. No fixed wait: a loaded machine's late 408 is waited for.
   */
  const stalled = (target) => {
    const socket = net.connect(router.address().port, "127.0.0.1");
    let data = "";
    socket.on("data", (chunk) => (data += chunk.toString("latin1")));
    socket.on("error", () => {});
    socket.write(`POST ${target} HTTP/1.1\r\nHost: ${HOST}\r\nTailscale-User-Login: ${OWNER}\r\nOrigin: ${WEB_ORIGIN}\r\nAuthorization: Bearer t\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{"a":`);
    const closed = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${target}: not closed within ${ANSWER_DEADLINE_MS / 1000} s (got ${JSON.stringify(data.slice(0, 120))})`)), ANSWER_DEADLINE_MS);
      socket.on("close", () => {
        clearTimeout(timer);
        resolve({ data, closed: true });
      });
    });
    return { closed, now: () => ({ data, closed: socket.destroyed || socket.readableEnded }), destroy: () => socket.destroy() };
  };

  it("a launcher or web request must arrive whole within the launcher's own limit; the gate's uploads keep theirs", async () => {
    const started = Date.now();
    const [launcherCall, webCall, gateCall] = [stalled("/v1/bots/x/memory/MEMORY.md"), stalled("/bots/x"), stalled("/api/attachments/upload/tok")];
    try {
      const [toLauncher, toWeb] = await Promise.all([launcherCall.closed, webCall.closed]);
      assert.ok(Date.now() - started >= 300, "not before the launcher's own limit");
      assert.equal(statusOf(toLauncher.data), 408, toLauncher.data);
      assert.equal(toLauncher.closed, true);
      assert.equal(statusOf(toWeb.data), 408);
      // Past the launcher's limit (both of those were cut by it), the gate's upload is still being received.
      const toGate = gateCall.now();
      assert.equal(statusOf(toGate.data), 0, "the gate's upload is still being received");
      assert.equal(toGate.closed, false, "the gate's upload is still open");
    } finally {
      for (const call of [launcherCall, webCall, gateCall]) call.destroy();
    }
  });

  it("caps connections at once", async () => {
    const sockets = await Promise.all([0, 1, 2, 3, 4].map(() => new Promise((resolve) => {
      const socket = net.connect(router.address().port, "127.0.0.1", () => resolve(socket));
      socket.on("error", () => {});
    })));
    // The router closes the ones over its cap: waited for (a busy machine closes them late), not a
    // fixed 200 ms; a router without the cap keeps all five open and fails at the deadline.
    const openNow = () => sockets.filter((socket) => !socket.destroyed && !socket.readableEnded).length;
    for (const deadline = Date.now() + 10_000; openNow() > 3 && Date.now() < deadline; ) await new Promise((resolve) => setTimeout(resolve, 10));
    const open = openNow();
    for (const socket of sockets) socket.destroy();
    assert.ok(open <= 3, `${open} open`);
  });
});

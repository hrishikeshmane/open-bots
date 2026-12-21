// The box's only way out: an HTTP proxy on a per-Bot Unix socket (`proxy.sock`), bound into the
// box at /run/proxy.sock, where socat bridges the box's 127.0.0.1:3128 to it (box.mjs). It speaks
// CONNECT and absolute-URI requests, resolves DNS itself, refuses every address on this computer
// or its networks (403), and connects to the address it checked, so a name that later resolves
// elsewhere (DNS rebinding) changes nothing. Each connection's host and bytes go to the Bot's
// `proxy.jsonl`.
import * as dns from "node:dns/promises";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as os from "node:os";

import { boundedLookupAll } from "../boundedLookup.mjs";

// The deny table is T3's, copied from vendor/t3code/apps/server/src/htmlRender/publicProxy.ts
// (LOCAL_ADDRESSES, NAT64, SIX_TO_FOUR, embeddedIPv4, ownAddresses): this network, RFC1918, CGNAT,
// loopback, link-local (and so the cloud metadata address), benchmarking, multicast and 240/4 (the
// last /3), and the IPv6 forms that carry an IPv4 address a translator may route to unchecked.
const LOCAL_ADDRESSES = new net.BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3],
]) {
  LOCAL_ADDRESSES.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  ["::", 96],
  ["64:ff9b:1::", 48],
  ["2001::", 32],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
]) {
  LOCAL_ADDRESSES.addSubnet(network, prefix, "ipv6");
}
// Not in T3's table: site-local (deprecated, still routed by some stacks) and the documentation
// prefix. IPv4-mapped (::ffff:a.b.c.d) is checked as the IPv4 address it is (mappedIPv4).
LOCAL_ADDRESSES.addSubnet("fec0::", 10, "ipv6");
LOCAL_ADDRESSES.addSubnet("2001:db8::", 32, "ipv6");

const NAT64 = new net.BlockList();
NAT64.addSubnet("64:ff9b::", 96, "ipv6");
const SIX_TO_FOUR = new net.BlockList();
SIX_TO_FOUR.addSubnet("2002::", 16, "ipv6");

/** The eight 16-bit groups of an IPv6 address (a trailing dotted quad folded in). */
function ipv6Groups(address) {
  const bare = address.split("%", 1)[0];
  const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(bare);
  const text = dotted ? `${bare.slice(0, dotted.index)}${((+dotted[1] << 8) | +dotted[2]).toString(16)}:${((+dotted[3] << 8) | +dotted[4]).toString(16)}` : bare;
  const [head = "", tail] = text.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const fill = tail === undefined ? 0 : 8 - left.length - right.length;
  return [...left, ...Array(fill).fill("0"), ...right].map((group) => Number.parseInt(group, 16));
}

const quad = (high, low) => [high >> 8, high & 0xff, low >> 8, low & 0xff].join(".");

/** The IPv4 address a NAT64 or 6to4 address stands for (T3's embeddedIPv4), else undefined. */
function embeddedIPv4(address) {
  const at = NAT64.check(address, "ipv6") ? 6 : SIX_TO_FOUR.check(address, "ipv6") ? 1 : -1;
  if (at === -1) return undefined;
  const groups = ipv6Groups(address);
  return quad(groups[at] ?? 0, groups[at + 1] ?? 0);
}

/** The IPv4 address of an IPv4-mapped IPv6 address (`::ffff:127.0.0.1`, `::ffff:7f00:1`), else undefined. */
function mappedIPv4(address) {
  const groups = ipv6Groups(address);
  if (groups.length !== 8 || groups.some((group) => !Number.isFinite(group))) return undefined;
  return groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff ? quad(groups[6], groups[7]) : undefined;
}

/** This computer's own interface addresses, read fresh each time (an interface can come up later). */
function ownAddresses(interfaces = os.networkInterfaces()) {
  const own = new net.BlockList();
  for (const entry of Object.values(interfaces).flat()) {
    if (entry && net.isIP(entry.address.split("%", 1)[0])) own.addAddress(entry.address.split("%", 1)[0], entry.family === "IPv6" || entry.family === 6 ? "ipv6" : "ipv4");
  }
  return own;
}

/**
 * Whether the box may not reach `address`: on this computer, its networks, or a range that is
 * not the public internet. A string that is not an IP address is refused too.
 */
export function isLocalAddress(address, { interfaces } = {}) {
  const bare = String(address).replace(/^\[|\]$/g, "").split("%", 1)[0];
  const family = net.isIP(bare);
  if (family === 0) return true;
  const type = family === 6 ? "ipv6" : "ipv4";
  if (LOCAL_ADDRESSES.check(bare, type) || ownAddresses(interfaces).check(bare, type)) return true;
  if (family === 6) {
    const inner = mappedIPv4(bare) ?? embeddedIPv4(bare);
    if (inner !== undefined) return isLocalAddress(inner, { interfaces });
  }
  return false;
}

/**
 * `{ ok: true, address, family }` for a host the box may reach (the first public address it
 * resolves to: the caller connects to exactly that), or `{ ok: false, why }`. A name with any
 * local address is refused whole, like T3's publicAddresses.
 */
export async function checkHost(host, { lookup = dns.lookup, interfaces } = {}) {
  const bare = String(host ?? "").replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (bare === "") return { ok: false, why: "no host" };
  let addresses;
  if (net.isIP(bare)) addresses = [{ address: bare, family: net.isIP(bare) }];
  else {
    try {
      addresses = await lookup(bare, { all: true, verbatim: true });
    } catch {
      return { ok: false, why: "dns" };
    }
  }
  if (!Array.isArray(addresses) || addresses.length === 0) return { ok: false, why: "dns" };
  if (addresses.some(({ address }) => isLocalAddress(address, { interfaces }))) return { ok: false, why: "local" };
  return { ok: true, address: addresses[0].address, family: addresses[0].family };
}

/** The env switch that, in a dev launcher only, lets a test's fixture servers on loopback through. */
export const TEST_ALLOW_ENV = "OPEN_BOTS_COMPUTER_TEST_ALLOW";

/**
 * The test-only allow list in force: `testAllow` (`[{host, port, to: "127.0.0.1:<p>"}]`) only when
 * `env.OPEN_BOTS_COMPUTER_TEST_ALLOW` is set AND the launcher is a dev one; otherwise none (a
 * released launcher never takes it, whatever its environment says).
 */
export function effectiveTestAllow({ testAllow, dev = false, env = process.env } = {}) {
  if (!Array.isArray(testAllow) || testAllow.length === 0) return new Map();
  if (dev !== true || !env?.[TEST_ALLOW_ENV]) return new Map();
  const allow = new Map();
  for (const entry of testAllow) {
    const match = /^127\.0\.0\.1:(\d{1,5})$/.exec(String(entry?.to ?? ""));
    if (!match || typeof entry.host !== "string" || !Number.isInteger(entry.port)) continue;
    allow.set(`${entry.host.toLowerCase()}:${entry.port}`, { host: "127.0.0.1", port: Number(match[1]) });
  }
  return allow;
}

/**
 * The test allow list a dev launcher's supervisor reads from its environment: the switch's value
 * itself, a JSON list `[{"host":"shop.test","port":80,"to":"127.0.0.1:4553"}]` (anything else: none).
 * effectiveTestAllow still decides whether it is in force (dev only, loopback targets only).
 */
export function testAllowFromEnv(env = process.env) {
  const raw = String(env?.[TEST_ALLOW_ENV] ?? "").trim();
  if (!raw.startsWith("[")) return [];
  try {
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list.filter((entry) => entry !== null && typeof entry === "object") : [];
  } catch {
    return [];
  }
}

/** `host:port` of a CONNECT target (`[v6]:443` too), or null. */
export function parseAuthority(text) {
  const match = /^(\[[0-9a-fA-F:.]+\]|[^:[\]\s/]+):(\d{1,5})$/.exec(String(text ?? ""));
  if (!match) return null;
  const port = Number(match[2]);
  if (port < 1 || port > 65535) return null;
  return { host: match[1].replace(/^\[|\]$/g, "").toLowerCase(), port };
}

const HOP_HEADERS = new Set(["connection", "keep-alive", "proxy-connection", "proxy-authorization", "proxy-authenticate", "te", "trailer", "transfer-encoding", "upgrade"]);
const REFUSED_BODY = "This address is on this computer or its network. The browser can't open it.";
const PROXY_LOG_MAX_BYTES = 2 * 1024 * 1024;

/**
 * The per-Bot proxy. `listen()` binds `sockPath` (0600), `close()` ends it and every tunnel.
 * `log` gets one entry per connection when it ends: `{ts, host, port, method, decision, why?,
 * up, down}` (bytes from and to the box); with `logFile` it is also appended there (0600, kept
 * under 2 MB by starting over).
 */
// Its own lookup, on the event loop with one deadline (boundedLookup.mjs): one in flight never holds
// the launcher's stop, and every connection goes to the address checkHost checked, whoever answered.
export function createProxy({ sockPath, logFile = null, log = () => {}, dev = false, env = process.env, testAllow = [], lookup = boundedLookupAll(), interfaces } = {}) {
  const allow = effectiveTestAllow({ testAllow, dev, env });
  const sockets = new Set();
  const stats = { allowed: 0, refused: 0, up: 0, down: 0 };

  const record = (entry) => {
    const row = { ts: new Date().toISOString(), ...entry };
    if (row.decision === "allowed") stats.allowed += 1;
    else stats.refused += 1;
    stats.up += row.up ?? 0;
    stats.down += row.down ?? 0;
    if (logFile) {
      try {
        if (fs.statSync(logFile, { throwIfNoEntry: false })?.size > PROXY_LOG_MAX_BYTES) fs.rmSync(logFile, { force: true });
        fs.appendFileSync(logFile, `${JSON.stringify(row)}\n`, { mode: 0o600 });
      } catch {
        // the log is best effort; the decision already happened
      }
    }
    try {
      log(row);
    } catch {
      // a broken logger never breaks the proxy
    }
  };

  /** Where to connect for `host:port`: the test allow's loopback target, or the checked public address. */
  const resolve = async (host, port) => {
    const allowed = allow.get(`${host}:${port}`);
    if (allowed) return { ok: true, address: allowed.host, port: allowed.port, test: true };
    const check = await checkHost(host, { lookup, interfaces });
    return check.ok ? { ...check, port } : check;
  };

  const server = http.createServer(async (req, res) => {
    let url;
    try {
      url = new URL(req.url);
    } catch {
      res.writeHead(400, { "content-type": "text/plain" }).end("Only absolute URLs.");
      return;
    }
    if (url.protocol !== "http:") {
      res.writeHead(400, { "content-type": "text/plain" }).end("Only http here; https goes through CONNECT.");
      return;
    }
    const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    const port = Number(url.port || 80);
    const target = await resolve(host, port);
    if (!target.ok) {
      record({ host, port, method: req.method, decision: "refused", why: target.why, up: 0, down: 0 });
      res.writeHead(403, { "content-type": "text/plain" }).end(REFUSED_BODY);
      req.resume();
      return;
    }
    let up = 0;
    let down = 0;
    req.on("data", (chunk) => (up += chunk.length));
    const headers = {};
    for (const [name, value] of Object.entries(req.headers)) if (!HOP_HEADERS.has(name)) headers[name] = value;
    headers.host = url.host;
    headers.connection = "close";
    const upstream = http.request({ host: target.address, port: target.port, method: req.method, path: `${url.pathname}${url.search}`, headers, agent: false }, (response) => {
      const out = {};
      for (const [name, value] of Object.entries(response.headers)) if (!HOP_HEADERS.has(name)) out[name] = value;
      res.writeHead(response.statusCode ?? 502, out);
      response.on("data", (chunk) => (down += chunk.length));
      response.pipe(res);
    });
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      record({ host, port, method: req.method, decision: "allowed", up, down });
    };
    res.on("close", finish);
    upstream.on("error", () => {
      if (!res.headersSent) res.writeHead(502, { "content-type": "text/plain" }).end("The site could not be reached.");
      else res.destroy();
    });
    req.pipe(upstream);
  });

  server.on("connect", async (req, client, head) => {
    sockets.add(client);
    client.on("close", () => sockets.delete(client));
    client.on("error", () => client.destroy());
    const authority = parseAuthority(req.url);
    if (!authority) {
      client.end("HTTP/1.1 400 Bad Request\r\n\r\n");
      return;
    }
    const target = await resolve(authority.host, authority.port);
    if (!target.ok) {
      record({ host: authority.host, port: authority.port, method: "CONNECT", decision: "refused", why: target.why, up: 0, down: 0 });
      client.end("HTTP/1.1 403 Forbidden\r\ncontent-type: text/plain\r\n\r\n");
      return;
    }
    let up = head?.length ?? 0;
    let down = 0;
    const upstream = net.connect(target.port, target.address);
    sockets.add(upstream);
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      record({ host: authority.host, port: authority.port, method: "CONNECT", decision: "allowed", up, down });
    };
    upstream.on("connect", () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head?.length) upstream.write(head);
      client.on("data", (chunk) => (up += chunk.length));
      upstream.on("data", (chunk) => (down += chunk.length));
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on("error", () => {
      if (!client.destroyed) client.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
    });
    upstream.on("close", () => {
      sockets.delete(upstream);
      client.destroy();
      finish();
    });
    client.on("close", () => upstream.destroy());
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  server.on("clientError", (_error, socket) => socket.destroy());

  return {
    stats,
    /** Whether the test allow is in force (a dev launcher with the env switch). */
    testAllowActive: allow.size > 0,
    async listen() {
      fs.rmSync(sockPath, { force: true });
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(sockPath, () => {
          server.off("error", reject);
          resolve();
        });
      });
      fs.chmodSync(sockPath, 0o600);
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(() => resolve()));
      fs.rmSync(sockPath, { force: true });
    },
  };
}

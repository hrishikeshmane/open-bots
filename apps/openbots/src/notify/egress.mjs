// Outbound HTTP for launcher-sent pushes (ntfy), guarded against SSRF. The ntfy server URL is
// the user's, set through the control API, but the launcher still refuses to be turned into a
// request cannon at this host's own network:
//
//   - every address the host name resolves to is classified (IPv4, IPv6, IPv4-mapped, NAT64 and
//     6to4 forms included): link-local and cloud metadata (169.254.0.0/16, fd00:ec2::254, …),
//     multicast, documentation, benchmark and reserved ranges are always refused; private ranges
//     (RFC 1918, CGNAT/Tailscale 100.64/10, IPv6 ULA) and loopback only with the user's explicit
//     `allowPrivateNetwork` (a ntfy on the LAN or this machine); any refused address refuses the
//     whole name (a name that also resolves to a private address is refused even if one is public);
//   - the connection then goes to exactly the address that was checked (DNS pinning: the
//     request's `lookup` returns it, so a second, rebinding DNS answer is never used), with TLS
//     still verifying the host name;
//   - plain http only for a private/loopback server; public servers need https;
//   - no redirects, no proxies, no keep-alive pool, a deadline, and a capped response that is
//     never echoed back (only its status).
// The user's live T3 ports (3773, 3774) are refused on every host, and on loopback the
// launcher's own ports (its T3, control API, bot-web and Executor) are refused even with the opt-in.
import * as dns from "node:dns";
import * as http from "node:http";
import * as https from "node:https";
import * as net from "node:net";

/**
 * `code`: what kind of refusal (bad_url, blocked_address, private_address, https_required,
 * dns_failed, ntfy_status, network, timeout, no_topic); `reason`: which one, for a sentence in the
 * UI (bot-kit notify `pushRefusalText`): metadata | reserved | launcher_port | user_t3_port |
 * loopback | private | scheme | credentials | query | path | length | not_url | no_host | not_found
 * | the ntfy status ("401").
 */
export class EgressError extends Error {
  constructor(message, code, reason = null) {
    super(message);
    this.name = "EgressError";
    this.code = code;
    this.reason = reason;
  }
}

const RESERVED_PORTS = new Set([3773, 3774]);
/**
 * The launcher's own loopback services at their default ports (T3 4773, the control API 4779,
 * bot-web 5174, Executor 4399 dev / 4312 prod, the remote gate 4776, the one-origin router 4778).
 * Callers pass the configured ones too (config.mjs `launcherLoopbackPorts`); a loopback ntfy server on
 * any of them is refused.
 */
export const LAUNCHER_DEFAULT_PORTS = Object.freeze(new Set([4773, 4779, 5174, 4399, 4312, 4776, 4778]));

/** [first address, prefix length, class, why] for IPv4. "private" and "loopback" need the opt-in. */
const V4 = [
  ["0.0.0.0", 8, "blocked", "this network"],
  ["10.0.0.0", 8, "private", "a private network (10/8)"],
  ["100.64.0.0", 10, "private", "a CGNAT or Tailscale network (100.64/10)"],
  ["127.0.0.0", 8, "loopback", "this machine (loopback)"],
  ["169.254.0.0", 16, "blocked", "link-local, where cloud metadata services live"],
  ["172.16.0.0", 12, "private", "a private network (172.16/12)"],
  ["192.0.0.0", 24, "blocked", "IETF protocol assignments"],
  ["192.0.2.0", 24, "blocked", "documentation"],
  ["192.88.99.0", 24, "blocked", "the 6to4 relay range"],
  ["192.168.0.0", 16, "private", "a private network (192.168/16)"],
  ["198.18.0.0", 15, "blocked", "benchmarking"],
  ["198.51.100.0", 24, "blocked", "documentation"],
  ["203.0.113.0", 24, "blocked", "documentation"],
  ["224.0.0.0", 4, "blocked", "multicast"],
  ["240.0.0.0", 4, "blocked", "reserved"],
];

/** Cloud metadata and host agents outside the ranges above (Alibaba's is in 100.64/10, Azure's is public). */
const METADATA = new Set(["100.100.100.200", "168.63.129.16", "fd00:ec2::254"]);

function v4Number(address) {
  const parts = address.split(".").map(Number);
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

function classifyV4(address) {
  if (METADATA.has(address)) return { kind: "blocked", why: "a cloud metadata address" };
  const value = v4Number(address);
  for (const [base, bits, kind, why] of V4) {
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    if ((value & mask) === (v4Number(base) & mask)) return { kind, why };
  }
  return { kind: "public", why: null };
}

/** The 8 hextets of an IPv6 address (a trailing dotted IPv4 included). */
function hextets(address) {
  let text = address.toLowerCase().split("%")[0];
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (dotted) {
    const value = v4Number(dotted[1]);
    text = `${text.slice(0, -dotted[1].length)}${(value >>> 16).toString(16)}:${(value & 0xffff).toString(16)}`;
  }
  const [head, tail] = text.includes("::") ? text.split("::") : [text, null];
  const left = head === "" ? [] : head.split(":");
  const right = tail === null || tail === "" ? [] : tail.split(":");
  const fill = tail === null ? [] : Array(8 - left.length - right.length).fill("0");
  return [...left, ...fill, ...right].map((part) => Number.parseInt(part, 16));
}

const v4Of = (high, low) => `${high >>> 8}.${high & 0xff}.${low >>> 8}.${low & 0xff}`;

const STRICTNESS = { blocked: 3, loopback: 2, private: 1, public: 0 };
/** The most restrictive of several classifications (blocked > loopback > private > public). */
const strictest = (results) => results.reduce((worst, next) => (STRICTNESS[next.kind] > STRICTNESS[worst.kind] ? next : worst));

function classifyV6(address) {
  const h = hextets(address);
  const canonical = h.map((part) => part.toString(16)).join(":");
  if (METADATA.has(address.toLowerCase()) || canonical === "fd00:ec2:0:0:0:0:0:254") return { kind: "blocked", why: "a cloud metadata address" };
  if (h.every((part) => part === 0)) return { kind: "blocked", why: "the unspecified address" };
  if (h.slice(0, 7).every((part) => part === 0) && h[7] === 1) return { kind: "loopback", why: "this machine (loopback)" };
  // IPv4-mapped (::ffff:a.b.c.d), IPv4-translated (::ffff:0:a.b.c.d, RFC 2765) and NAT64
  // (64:ff9b::a.b.c.d): judged as the IPv4 they carry.
  if (h.slice(0, 5).every((part) => part === 0) && h[5] === 0xffff) return classifyV4(v4Of(h[6], h[7]));
  if (h.slice(0, 4).every((part) => part === 0) && h[4] === 0xffff && h[5] === 0) return classifyV4(v4Of(h[6], h[7]));
  if (h[0] === 0x64 && h[1] === 0xff9b && h.slice(2, 6).every((part) => part === 0)) return classifyV4(v4Of(h[6], h[7]));
  // Local-use NAT64 (64:ff9b:1::/48, RFC 8215): the operator picks the prefix length inside it, so
  // the IPv4 may sit in the last 32 bits (a /96) or right after the /48 (RFC 6052: bits 48-63 and,
  // past the zero u-octet, 72-87). Both readings are judged and the stricter one wins.
  if (h[0] === 0x64 && h[1] === 0xff9b && h[2] === 1) {
    const readings = [];
    if (h[6] !== 0 || h[7] !== 0) readings.push(classifyV4(v4Of(h[6], h[7])));
    const mid = ((h[4] & 0xff) << 8) | (h[5] >>> 8);
    if (h[3] !== 0 || mid !== 0) readings.push(classifyV4(v4Of(h[3], mid)));
    return readings.length > 0 ? strictest(readings) : { kind: "blocked", why: "a NAT64 prefix without an IPv4 address" };
  }
  // 6to4 (2002:AABB:CCDD::) carries an IPv4 too.
  if (h[0] === 0x2002) {
    const inner = classifyV4(v4Of(h[1], h[2]));
    return inner.kind === "public" ? inner : { kind: "blocked", why: `6to4 for ${inner.why}` };
  }
  if (h.slice(0, 6).every((part) => part === 0)) return { kind: "blocked", why: "an IPv4-compatible address" };
  if (h[0] === 0x2001 && h[1] === 0) return { kind: "blocked", why: "Teredo" };
  if (h[0] === 0x2001 && h[1] === 0xdb8) return { kind: "blocked", why: "documentation" };
  if (h[0] === 0x100 && h.slice(1, 4).every((part) => part === 0)) return { kind: "blocked", why: "the discard prefix" };
  if ((h[0] & 0xfe00) === 0xfc00) return { kind: "private", why: "a private IPv6 network (fc00::/7)" };
  if ((h[0] & 0xffc0) === 0xfe80) return { kind: "blocked", why: "link-local" };
  if ((h[0] & 0xff00) === 0xff00) return { kind: "blocked", why: "multicast" };
  return { kind: "public", why: null };
}

/** `{ kind: "public" | "private" | "loopback" | "blocked", why }` for an IP address. */
export function classifyAddress(address) {
  const family = net.isIP(address);
  if (family === 4) return classifyV4(address);
  if (family === 6) return classifyV6(address);
  return { kind: "blocked", why: "not an IP address" };
}

/** Throws unless the address may be used: public always, private and loopback only with `allowPrivate`. */
export function assertAddressAllowed(address, { allowPrivate }) {
  const { kind, why } = classifyAddress(address);
  if (kind === "public") return kind;
  if (kind === "blocked") throw new EgressError(`refusing ${address}: ${why}`, "blocked_address", /metadata|link-local/.test(why ?? "") ? "metadata" : "reserved");
  if (!allowPrivate) {
    throw new EgressError(`${address} is ${why}: allowed only when you say this ntfy server is on your own network`, "private_address", kind === "loopback" ? "loopback" : "private");
  }
  return kind;
}

/** The server URL as the launcher accepts it: http(s), a host, no credentials, query or fragment; no trailing slash. */
export function parseServerUrl(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > 200) throw new EgressError("the server URL must be 1–200 characters", "bad_url", "length");
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    throw new EgressError("not a URL", "bad_url", "not_url");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new EgressError("the server URL must start with https:// (or http:// on your own network)", "bad_url", "scheme");
  if (url.username || url.password) throw new EgressError("no user name or password in the URL: use an access token", "bad_url", "credentials");
  if (url.search || url.hash) throw new EgressError("no query or fragment in the server URL", "bad_url", "query");
  if (!/^(\/[A-Za-z0-9._~-]+)*\/?$/.test(url.pathname)) throw new EgressError("the server path may only hold plain segments", "bad_url", "path");
  if (url.hostname === "") throw new EgressError("the URL has no host", "bad_url", "no_host");
  const port = url.port === "" ? (url.protocol === "https:" ? 443 : 80) : Number(url.port);
  if (RESERVED_PORTS.has(port)) throw new EgressError(`port ${port} belongs to another app's server on this machine; refusing`, "blocked_address", "user_t3_port");
  const path = url.pathname.replace(/\/+$/, "");
  return { url: new URL(`${url.protocol}//${url.host}${path}`), normalized: `${url.protocol}//${url.host}${path}`, host: url.hostname.replace(/^\[|\]$/g, ""), port, path };
}

const defaultLookup = (host) => dns.promises.lookup(host, { all: true, verbatim: true });

/**
 * Resolves the server's host and checks every address. Returns the address to pin and whether
 * it is private (or loopback). Plain http is refused for a public address.
 */
export async function resolveServer(server, { allowPrivate, lookup = defaultLookup, loopbackPorts = LAUNCHER_DEFAULT_PORTS } = {}) {
  const parsed = typeof server === "string" ? parseServerUrl(server) : server;
  let addresses;
  if (net.isIP(parsed.host)) {
    addresses = [{ address: parsed.host, family: net.isIP(parsed.host) }];
  } else {
    try {
      addresses = await lookup(parsed.host);
    } catch (error) {
      throw new EgressError(`can't resolve ${parsed.host} (${error?.code ?? "lookup failed"})`, "dns_failed", "not_found");
    }
    if (!Array.isArray(addresses) || addresses.length === 0) throw new EgressError(`${parsed.host} has no address`, "dns_failed", "not_found");
  }
  let isPrivate = false;
  for (const entry of addresses) {
    const kind = assertAddressAllowed(entry.address, { allowPrivate });
    if (kind !== "public") isPrivate = true;
    // Even with the LAN opt-in, this machine's launcher services are no ntfy server.
    if (kind === "loopback" && (loopbackPorts.has(parsed.port) || RESERVED_PORTS.has(parsed.port))) {
      throw new EgressError(`port ${parsed.port} on this machine belongs to the launcher (its server, control API, web app or Executor) or to another app's server; refusing`, "blocked_address", RESERVED_PORTS.has(parsed.port) ? "user_t3_port" : "launcher_port");
    }
  }
  if (!isPrivate && parsed.url.protocol === "http:") throw new EgressError(`use https for a public server (${parsed.host})`, "https_required");
  const pinned = addresses[0];
  return { ...parsed, address: pinned.address, family: pinned.family === 6 || net.isIP(pinned.address) === 6 ? 6 : 4, private: isPrivate };
}

/**
 * One request to a resolved server (resolveServer), connected to the pinned address only. No
 * redirects are followed (a 3xx is just a status), the body is read up to `maxResponseBytes`.
 * Resolves `{ status }`; with `collect`, `{ status, body, overflow, complete }` (the body kept up
 * to the cap; `overflow`: the answer was longer and was cut off). Rejects with EgressError on a
 * network failure or the deadline.
 */
export function pinnedRequest(target, { method = "POST", path = "/", headers = {}, body, timeoutMs = 10_000, maxResponseBytes = 16 * 1024, collect = false }) {
  return new Promise((resolve, reject) => {
    const client = target.url.protocol === "https:" ? https : http;
    const literal = net.isIP(target.host) !== 0;
    const payload = body === undefined ? undefined : Buffer.from(body);
    const request = client.request(
      {
        method,
        host: target.host,
        port: target.port,
        path,
        headers: { ...headers, ...(payload ? { "content-length": payload.length } : {}) },
        // DNS pinning: only the checked address, never a second lookup.
        lookup: (_host, options, callback) => (options?.all ? callback(null, [{ address: target.address, family: target.family }]) : callback(null, target.address, target.family)),
        ...(literal ? {} : { servername: target.host }),
        agent: false,
        timeout: timeoutMs,
      },
      (response) => {
        let size = 0;
        const chunks = [];
        let overflow = false;
        response.on("data", (chunk) => {
          size += chunk.length;
          if (size > maxResponseBytes) {
            overflow = true;
            response.destroy();
          } else if (collect) chunks.push(chunk);
        });
        const done = () => resolve(collect ? { status: response.statusCode ?? 0, body: Buffer.concat(chunks), overflow, complete: response.complete } : { status: response.statusCode ?? 0 });
        response.on("end", done);
        response.on("close", done);
        response.on("error", done);
      },
    );
    const deadline = setTimeout(() => request.destroy(new EgressError(`no answer within ${Math.round(timeoutMs / 1000)} s`, "timeout")), timeoutMs);
    request.on("timeout", () => request.destroy(new EgressError(`no answer within ${Math.round(timeoutMs / 1000)} s`, "timeout")));
    request.on("error", (error) => {
      clearTimeout(deadline);
      reject(error instanceof EgressError ? error : new EgressError(`could not reach the server (${error?.code ?? error?.message ?? "error"})`, "network"));
    });
    request.on("close", () => clearTimeout(deadline));
    request.end(payload);
  });
}

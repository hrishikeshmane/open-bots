// OpenBots' own downloads behind a person's proxy (D140 #2). Every download the launcher makes for
// itself (the pinned server archive, the compat glibc and patchelf, the sandbox tools, Executor, a
// Bot's browser, Claude Code, an `openbots update` release) goes through `downloadFetch`, which
// honours `https_proxy`/`HTTPS_PROXY` and `no_proxy`/`NO_PROXY` by itself: no `NODE_USE_ENV_PROXY`
// needed. These downloads are public, pinned and checked by size and sha256 (or a signature) after
// they arrive, so a proxy sees only what any network on the way sees: a host name in a CONNECT and
// TLS bytes. Calls to this computer never go through a proxy (loopbackProxy.mjs, PR #170): a
// loopback address is always fetched directly, whatever the variables say.
//
// Without a proxy for the address, `downloadFetch` is the global `fetch`, unchanged. With one, the
// request is Node's own `https.request` on an `https.Agent({ proxyEnv })` (Node 24.5 and newer):
// a CONNECT tunnel to the proxy, then TLS to the host itself, checked as always (a proxy that
// reads the bytes needs a certificate the person trusts, NODE_EXTRA_CA_CERTS). The answer is a
// standard `Response`, so every caller's https-only, redirect, size and hash checks stay as they
// are. A proxy URL is never printed with its user name or password (`redactProxy`).
//
// NO_PROXY, as curl reads it: comma-separated; `*` is every host; `example.com`, `.example.com`
// and `*.example.com` each match example.com and every name under it; `host:port` matches that
// port only; an IP address matches itself.
import https from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";

/** Statuses a fetch follows with `redirect: "follow"`. */
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const MAX_FOLLOW = 20;
/** Statuses whose Response may carry no body. */
const NO_BODY = new Set([101, 103, 204, 205, 304]);

/** The host part of a URL as a name to compare: lower case, IPv6 without its brackets. */
const bareHost = (hostname) => hostname.toLowerCase().replace(/^\[(.*)\]$/, "$1");

/** This computer: `localhost` (and names under it), 127.0.0.0/8, ::1 and ::ffff:127.x. Never proxied. */
export function isLoopbackHost(hostname) {
  const host = bareHost(hostname);
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (isIP(host) === 4) return host.startsWith("127.");
  // ::1 in any spelling, and IPv4's 127/8 mapped (URL writes ::ffff:127.0.0.1 as ::ffff:7f00:1).
  if (isIP(host) === 6) return /^(0*:){2,7}0*1$/.test(host) || host === "::1" || /^(0*:){0,5}:?ffff:(127\.|7f[0-9a-f]{2}:)/.test(host);
  return false;
}

/** `true` when `no_proxy`/`NO_PROXY` (lower case first, as curl and Node read it) names this host. */
export function noProxyMatches(hostname, port, env = process.env) {
  const list = (env.no_proxy ?? env.NO_PROXY ?? "").split(",").map((entry) => entry.trim().toLowerCase()).filter((entry) => entry !== "");
  const host = bareHost(hostname);
  for (const raw of list) {
    if (raw === "*") return true;
    let entry = raw;
    let entryPort = null;
    // host:port, [v6]:port; a bare IPv6 address has more than one colon and no port.
    const bracket = /^\[([^\]]+)\](?::(\d+))?$/.exec(entry);
    if (bracket) [entry, entryPort] = [bracket[1], bracket[2] ?? null];
    else if ((entry.match(/:/g) ?? []).length === 1) [entry, entryPort] = entry.split(":");
    if (entryPort !== null && entryPort !== "" && String(port) !== entryPort) continue;
    entry = entry.replace(/^\*?\./, "");
    if (entry === "") continue;
    if (host === entry) return true;
    if (isIP(entry) === 0 && host.endsWith(`.${entry}`)) return true;
  }
  return false;
}

/** A proxy URL fit to print: its user name and password replaced by `***`. A value that isn't a URL is not printed at all. */
export function redactProxy(value) {
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `http://${value}`);
    const hidden = url.username !== "" || url.password !== "";
    url.username = "";
    url.password = "";
    const plain = url.href.replace(/\/$/, "");
    return hidden ? plain.replace("://", "://***@") : plain;
  } catch {
    return "(an address that isn't a URL)";
  }
}

/**
 * The proxy a download of `url` goes through: `{ url, name, shown }` (`url` the proxy to connect to,
 * `name` the variable it came from, `shown` its redacted form), or null for a direct request:
 * no proxy variable, an address that isn't https, a loopback address, or one NO_PROXY names.
 * A proxy that is neither http:// nor https:// (socks5://) is refused rather than gone around.
 */
export function downloadProxy(url, env = process.env) {
  const target = url instanceof URL ? url : new URL(url);
  if (target.protocol !== "https:") return null;
  const name = ["https_proxy", "HTTPS_PROXY"].find((key) => (env[key] ?? "").trim() !== "");
  if (name === undefined) return null;
  if (isLoopbackHost(target.hostname)) return null;
  if (noProxyMatches(target.hostname, target.port || 443, env)) return null;
  const value = env[name].trim();
  const shown = redactProxy(value);
  // curl reads a bare host:port as an http:// proxy; so does this.
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `http://${value}`;
  // Marked `proxied`, so a caller's "couldn't reach <host>" carries these words.
  const refuse = (words) => Object.assign(new Error(`with ${name}=${shown}: ${words}`), { proxied: true });
  let proxy;
  try {
    proxy = new URL(withScheme);
  } catch {
    throw refuse("that isn't a proxy address (use http://host:port)");
  }
  if (proxy.protocol !== "http:" && proxy.protocol !== "https:") throw refuse(`OpenBots' downloads use an http:// or https:// proxy, not ${proxy.protocol.slice(0, -1)}`);
  return { url: proxy.href, name, shown };
}

/**
 * One sentence for a download that came back wrong (size, sha256, signature) when it came through
 * a proxy: a proxy may be in the way. Empty when the download of `url` used no proxy.
 */
export function proxyNote(url, env = process.env) {
  let proxy = null;
  try {
    proxy = downloadProxy(url, env);
  } catch {
    return "";
  }
  if (proxy === null) return "";
  return ` It came through the proxy in ${proxy.name} (${proxy.shown}): a proxy may be in the way, answering with its own page instead of the file. Check the proxy, or add ${new URL(url).hostname} to NO_PROXY if this computer can reach it directly.`;
}

/** Adds proxyNote to an error's message (the same error, its code kept) and throws it. */
export function rethrowWithProxyNote(error, url, env = process.env) {
  const note = proxyNote(url, env);
  if (note !== "" && error instanceof Error && !error.message.includes(note)) error.message = `${error.message.replace(/\.?$/, ".")}${note}`;
  throw error;
}

/** Node's IncomingMessage headers as fetch Headers (repeated ones kept). */
function headersOf(response) {
  const headers = new Headers();
  for (let i = 0; i + 1 < response.rawHeaders.length; i += 2) headers.append(response.rawHeaders[i], response.rawHeaders[i + 1]);
  return headers;
}

/** One GET or HEAD through the proxy: a Response, never following a redirect. */
function viaProxy(target, init, proxy, agentOptions) {
  return new Promise((resolve, reject) => {
    const signal = init.signal ?? null;
    if (signal?.aborted) return reject(signal.reason);
    const agent = new https.Agent({ ...agentOptions, keepAlive: false, proxyEnv: { HTTPS_PROXY: proxy.url } });
    const headers = { accept: "*/*", "user-agent": "node", ...Object.fromEntries(new Headers(init.headers ?? {})) };
    const request = https.request(target, { method: init.method ?? "GET", headers, agent, ...(signal ? { signal } : {}) }, (response) => {
      const status = response.statusCode ?? 0;
      const body = NO_BODY.has(status) || (init.method ?? "GET") === "HEAD" ? (response.resume(), null) : Readable.toWeb(response);
      const answer = new Response(body, { status, statusText: response.statusMessage ?? "", headers: headersOf(response) });
      Object.defineProperty(answer, "url", { value: target.href });
      resolve(answer);
    });
    request.on("error", (error) => {
      if (signal?.aborted) return reject(signal.reason);
      // Where it failed: the proxy as `shown` (no user name or password; Node's own words name it without them too), the code kept for the caller's words.
      const detail = error.message;
      const signIn = error.code === "ERR_PROXY_TUNNEL" && / 407\b/.test(detail) ? ` (the proxy wants a user name and password: put them in ${proxy.name} as http://user:password@host:port)` : "";
      const wrapped = new Error(`through the proxy ${proxy.shown}: ${detail}${signIn}`, { cause: error });
      wrapped.proxied = true;
      if (error.code) wrapped.code = error.code;
      reject(wrapped);
    });
    request.end();
  });
}

/**
 * A `fetch` for downloads: `makeDownloadFetch({ env, fetchImpl, agentOptions })(url, init)`.
 * `env` is read on every call (process.env by default); `fetchImpl` answers what goes direct;
 * `agentOptions` reach the TLS connection made through a proxy (tests pass a scratch `ca`).
 * Through a proxy only GET and HEAD are made, and `redirect: "follow"` follows https only.
 */
export function makeDownloadFetch({ env = process.env, fetchImpl = (...args) => globalThis.fetch(...args), agentOptions = {} } = {}) {
  return async function downloadFetch(url, init = {}) {
    const first = new URL(url instanceof Request ? url.url : String(url));
    const proxy = downloadProxy(first, env);
    if (proxy === null) return fetchImpl(url, init);
    const method = (init.method ?? "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD") throw new Error(`a download through a proxy is a GET, not a ${method}`);
    const mode = init.redirect ?? "follow";
    let target = first;
    for (let hop = 0; ; hop += 1) {
      const hopProxy = hop === 0 ? proxy : downloadProxy(target, env);
      const response = hopProxy === null ? await fetchImpl(target.href, { ...init, redirect: "manual" }) : await viaProxy(target, { ...init, method }, hopProxy, agentOptions);
      if (!REDIRECTS.has(response.status) || mode === "manual") return response;
      await response.body?.cancel().catch(() => {});
      if (mode === "error") throw new TypeError(`${target.href} redirected (redirect: "error")`);
      const location = response.headers.get("location");
      if (location === null) return response;
      if (hop >= MAX_FOLLOW) throw new TypeError(`${first.href}: more than ${MAX_FOLLOW} redirects`);
      const next = new URL(location, target);
      if (next.protocol !== "https:") throw new TypeError(`${first.href} redirects to ${next.protocol} (a download through a proxy follows https only)`);
      target = next;
    }
  };
}

/** The download fetch every launcher download uses by default (process.env, the global fetch). */
export const downloadFetch = makeDownloadFetch();

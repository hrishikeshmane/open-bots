// A small static file server for the prebuilt bot-web bundle (SPA fallback to
// index.html). bot-web talks to T3 cross-origin with a bearer token, so this
// server never proxies anything; it only serves files and /openbots.json.
//
// The installable app (docs/hld/phone-loop.md §5): /openbots.json says whether bot-web may
// register its service worker (`serviceWorker`, the launcher's flag: on for `openbots start`, off
// for a dev launcher and with --no-service-worker) and which build this is (`buildId`, from the
// bundle's openbots-build.json). While the flag is off, /sw.js is a worker that removes itself
// and every OpenBots cache (the kill switch), whatever the bundle holds.
//
// Remote access (§7.5, Fable change 7): the Host must be this server's loopback address or, while
// remote access is on (or in its self-test), the remote web name; anything else is 421. A remote
// request (src/remote/requests.mjs) needs the owner's tailnet login, absent failing closed, so
// another person's device on a shared tailnet gets neither the app nor /openbots.json. On the
// remote Host, /openbots.json adds `remote` (the three remote URLs, from remote.json, never from a
// request) and the answers carry an enforced Content-Security-Policy and HSTS. Loopback answers
// carry their own CSP (loopbackCsp: it holds the launcher token), and nothing may frame either.
//
// The bundle's text files (scripts, styles, the page) go out brotli- or gzip-compressed when the
// browser asks for it, each compressed once per file version and kept in memory (compressedBody):
// a phone on a remote link would otherwise download the whole 6 MB of script raw. Only files from
// the bundle on disk are compressed, never /openbots.json: they hold no secret and nothing from
// the request, so compression reveals nothing about either.
//
// It runs inside the supervisor, so a request must never be able to crash the
// process: every handler error becomes a 4xx/5xx response (see guard()).
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import * as zlib from "node:zlib";

import { remoteUrls } from "./remote/config.mjs";
import { isRemoteRequest, ownerRefusal, remoteAuthority } from "./remote/requests.mjs";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".map": "application/json; charset=utf-8",
};

/** What compresses well; images, fonts and WebAssembly are compressed already or hardly shrink. */
const COMPRESSIBLE = new Set([".html", ".js", ".mjs", ".css", ".json", ".svg", ".webmanifest", ".map"]);
/** Below this a compressed answer saves less than its own overhead. */
const MIN_COMPRESS_BYTES = 1024;
/** The memory the compressed copies may take; past it a file goes out raw (the bundle is about 6 MB compressed). */
const COMPRESSED_CACHE_BYTES = 64 * 1024 * 1024;

/** The encoding to answer with for an Accept-Encoding header: brotli, else gzip, else none (q=0 refuses). */
export function pickEncoding(header) {
  const offered = new Map();
  for (const part of String(header ?? "").toLowerCase().split(",")) {
    const [name, ...params] = part.trim().split(";");
    if (!name) continue;
    const q = params.map((param) => /^\s*q=([0-9.]+)\s*$/.exec(param)).find(Boolean);
    offered.set(name.trim(), q ? Number(q[1]) : 1);
  }
  const accepts = (name) => (offered.get(name) ?? offered.get("*") ?? 0) > 0;
  if (accepts("br")) return "br";
  if (accepts("gzip")) return "gzip";
  return null;
}

/**
 * The compressed bytes of `file` in `encoding`, made once per (file, size, mtime) on the thread pool
 * (the event loop never waits on it) and kept while they fit COMPRESSED_CACHE_BYTES. Brotli at
 * quality 5: about gzip's speed, a smaller file than gzip's best.
 */
function makeCompressedBodies() {
  const cache = new Map();
  let bytes = 0;
  return (file, stat, encoding) => {
    const key = `${encoding}\0${file}\0${stat.size}\0${stat.mtimeMs}`;
    const kept = cache.get(key);
    if (kept) return kept;
    const made = fs.promises.readFile(file).then(
      (data) =>
        new Promise((resolve, reject) => {
          const done = (error, out) => (error ? reject(error) : resolve(out));
          if (encoding === "br") zlib.brotliCompress(data, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: data.length } }, done);
          else zlib.gzip(data, { level: 6 }, done);
        }),
    );
    cache.set(key, made);
    made.then(
      (out) => {
        bytes += out.length;
        if (bytes > COMPRESSED_CACHE_BYTES) {
          cache.delete(key);
          bytes -= out.length;
        }
      },
      () => cache.delete(key),
    );
    return made;
  };
}

/**
 * On every answer: no MIME sniffing, no Referer (pairing links carry `?host=` and `?control=`), and
 * no framing (beside the CSPs' `frame-ancestors 'none'`, for browsers that only know the header).
 */
const BASE_HEADERS = Object.freeze({ "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "x-frame-options": "DENY" });

/** The service worker served while the launcher's flag is off: it unregisters itself and clears OpenBots' caches. */
export const KILL_SWITCH_WORKER = `// OpenBots: this launcher has the service worker turned off, so this one removes itself.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith("openbots-")) await caches.delete(key);
    await self.registration.unregister();
    for (const client of await self.clients.matchAll({ type: "window" })) client.navigate(client.url).catch(() => {});
  })());
});
`;

function send(response, status, body = "", extra = {}) {
  if (response.headersSent) {
    response.destroy();
    return;
  }
  response.writeHead(status, { ...BASE_HEADERS, ...extra, "content-type": "text/plain; charset=utf-8" });
  response.end(body);
}

/** `'sha256-…'` of every inline script in the bundle's index.html (the theme script), for script-src. */
export function inlineScriptHashes(root) {
  try {
    const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
    return [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((match) => `'sha256-${crypto.createHash("sha256").update(match[1]).digest("base64")}'`);
  } catch {
    return [];
  }
}

/**
 * The remote origin's Content-Security-Policy (§7.9, enforced there): scripts only from the app
 * (and its inline theme script, by hash), connections only to the three remote origins, agent HTML
 * frames only from the server origin, nothing framing the app.
 *
 * One origin (the server shares the app's origin, so 'self' would cover the server's
 * /api/assets/<token>/*, where agent-written scripts, styles and HTML are served): scripts and
 * styles only from the app's own /assets/, the one worker /sw.js, frames only from /api/assets/
 * (agent HTML, which the gate serves under a sandbox CSP). Security review of M4: a sanitizer slip
 * with `<script src="/api/assets/<token>/x.js">` must not run on the app's origin.
 */
export function remoteCsp(urls, scriptHashes) {
  const server = urls.server;
  const ws = server.replace(/^https:/, "wss:");
  if (server === urls.web) {
    const web = urls.web;
    return [
      "default-src 'self'",
      `script-src ${web}/assets/ 'wasm-unsafe-eval' ${scriptHashes.join(" ")}`.trim(),
      `style-src ${web}/assets/ 'unsafe-inline'`,
      "img-src 'self' data: blob: https:",
      "font-src 'self' data:",
      `connect-src 'self' ${web} ${ws} blob:`,
      `frame-src ${web}/api/assets/ blob: data:`,
      `media-src 'self' blob: data:`,
      `worker-src ${web}/sw.js blob:`,
      "manifest-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      "object-src 'none'",
    ].join("; ");
  }
  return [
    "default-src 'self'",
    `script-src 'self' 'wasm-unsafe-eval' ${scriptHashes.join(" ")}`.trim(),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src 'self' ${server} ${ws} ${urls.launcher} blob:`,
    `frame-src ${server} blob: data:`,
    `media-src 'self' ${server} blob: data:`,
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
  ].join("; ");
}

/**
 * The loopback web app's Content-Security-Policy (security review P2-1): this origin holds the
 * launcher's control token, so scripts only from the app (and its inline theme script, by hash)
 * and nothing framing it. Connections, images, media and frames stay open to any http(s)/ws(s)
 * origin: the connect page may pair with another server than this install's (phone-loop.md §7.9:
 * on loopback, connect-src stays wider in v1), and that server's images, media and agent HTML
 * frames (sandboxed, never same-origin) come from wherever it is.
 */
export function loopbackCsp(scriptHashes) {
  return [
    "default-src 'self'",
    `script-src 'self' 'wasm-unsafe-eval' ${scriptHashes.join(" ")}`.trim(),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: http: https:",
    "font-src 'self' data:",
    // blob: so the page may read Blob URLs it made itself (dictation hands the recording to the server from one).
    "connect-src 'self' blob: http: https: ws: wss:",
    "frame-src http: https: blob: data:",
    "media-src 'self' http: https: blob: data:",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
  ].join("; ");
}

/**
 * A loopback Host, any port (DNS rebinding: a page on another name can't read this one): an SSH
 * forward may use another local port (`ssh -L 8080:127.0.0.1:5174`).
 */
export const LOOPBACK_HOST = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/;

// `microphone=(self)`: Dictate (bot-web features/voice) may ask for the mic on the app's own origin
// only, never a frame's; the browser still asks the person. No camera, no location.
const REMOTE_HEADERS = Object.freeze({
  "strict-transport-security": "max-age=31536000",
  "cross-origin-opener-policy": "same-origin",
  "permissions-policy": "camera=(), microphone=(self), geolocation=()",
});

/** The bundle's build id (written by bot-web's build), or null. */
function readBuildId(root) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(root, "openbots-build.json"), "utf8"));
    return typeof parsed?.buildId === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(parsed.buildId) ? parsed.buildId : null;
  } catch {
    return null;
  }
}

/** Wraps a request handler so a thrown error or rejected promise becomes a 500. */
export function guard(handler, onError = () => {}) {
  return (request, response) => {
    try {
      const result = handler(request, response);
      if (result && typeof result.catch === "function") {
        result.catch((error) => {
          onError(error);
          send(response, 500, "Internal error");
        });
      }
    } catch (error) {
      onError(error);
      send(response, 500, "Internal error");
    }
  };
}

/**
 * `remote()`: `{ record, state }` from remote/config.mjs activeRemote (record null: remote off);
 * `allowedHosts()`: a RegExp of the Host values served besides the remote name (LOOPBACK_HOST), or
 * null to skip the Host check (a handler used without a listener).
 */
export function createStaticHandler({ root, config, serviceWorker = false, remote = () => ({ record: null, state: "off" }), allowedHosts = () => null }) {
  const resolvedRoot = path.resolve(root);
  const scriptHashes = inlineScriptHashes(resolvedRoot);
  const compressedBody = makeCompressedBodies();
  return (request, response) => {
    const hosts = allowedHosts();
    const host = String(request.headers.host ?? "").toLowerCase();
    const { record } = remote();
    const namedHost = record !== null && host === remoteAuthority(record, "web");
    if (hosts !== null && !hosts.test(host) && !namedHost) {
      send(response, 421, "Unexpected Host");
      return;
    }
    const isRemote = isRemoteRequest(request, record, "web");
    // Serve may rewrite the Host to its loopback target (remote.json `hostHeader`, measured by the
    // self-test; unknown while pending): a remote request is then the remote web app all the same.
    const remoteHost = namedHost || (isRemote && record !== null && record.hostHeader !== "preserved");
    // Loopback (and a remote request while Serve's Host rewriting is still unknown) gets the
    // loopback policy; the remote web name gets the remote one.
    let extra = { "content-security-policy": loopbackCsp(scriptHashes) };
    if (isRemote) {
      const refusal = ownerRefusal(request, record);
      if (refusal !== null) {
        send(response, refusal.status, "Forbidden");
        return;
      }
      if (remoteHost) extra = { ...REMOTE_HEADERS, "content-security-policy": remoteCsp(remoteUrls(record), scriptHashes) };
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      send(response, 405, "Method not allowed", extra);
      return;
    }
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname === "/openbots.json") {
      response.writeHead(200, { ...BASE_HEADERS, ...extra, "content-type": TYPES[".json"], "cache-control": "no-cache" });
      const body = { ...config, serviceWorker: serviceWorker === true, buildId: readBuildId(resolvedRoot) };
      if (isRemote && remoteHost) {
        // The remote URLs come from remote.json only; the loopback server URL means nothing on a phone.
        const urls = remoteUrls(record);
        Object.assign(body, { defaultServerUrl: urls.server, remote: { ...urls, name: record.host.split(".")[0] } });
        // A phone never asks to connect the way a browser on the computer does.
        delete body.controlUrl;
      }
      response.end(JSON.stringify(body));
      return;
    }
    if (url.pathname === "/sw.js" && serviceWorker !== true) {
      response.writeHead(200, { ...BASE_HEADERS, ...extra, "content-type": TYPES[".js"], "cache-control": "no-cache" });
      response.end(request.method === "HEAD" ? undefined : KILL_SWITCH_WORKER);
      return;
    }
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      send(response, 400, "Bad request", extra);
      return;
    }
    if (pathname.includes("\0")) {
      send(response, 400, "Bad request", extra);
      return;
    }
    let file = path.resolve(resolvedRoot, `.${pathname}`);
    if (file !== resolvedRoot && !file.startsWith(`${resolvedRoot}${path.sep}`)) {
      send(response, 403, "Forbidden", extra);
      return;
    }
    let stat = null;
    try {
      stat = fs.statSync(file);
    } catch {
      stat = null;
    }
    if (stat === null || stat.isDirectory()) {
      // Extensionless paths are client routes; real assets 404.
      if (path.extname(pathname) !== "") {
        send(response, 404, "Not found", extra);
        return;
      }
      file = path.join(resolvedRoot, "index.html");
      try {
        stat = fs.statSync(file);
      } catch {
        stat = null;
      }
    }
    const immutable = url.pathname.startsWith("/assets/");
    const type = TYPES[path.extname(file)] ?? "application/octet-stream";
    const cacheControl = immutable ? "public, max-age=31536000, immutable" : "no-cache";
    const compressible = COMPRESSIBLE.has(path.extname(file));
    const encoding = compressible && stat !== null && stat.size >= MIN_COMPRESS_BYTES ? pickEncoding(request.headers["accept-encoding"]) : null;
    if (encoding !== null) {
      compressedBody(file, stat, encoding).then(
        (body) => {
          response.writeHead(200, { ...BASE_HEADERS, ...extra, "content-type": type, "cache-control": cacheControl, "content-encoding": encoding, "content-length": body.length, vary: "Accept-Encoding" });
          response.end(request.method === "HEAD" ? undefined : body);
        },
        () => send(response, 404, "Not found", extra),
      );
      return;
    }
    const stream = fs.createReadStream(file);
    stream.once("open", () => {
      response.writeHead(200, {
        ...BASE_HEADERS,
        ...extra,
        "content-type": type,
        "cache-control": cacheControl,
        ...(compressible ? { vary: "Accept-Encoding" } : {}),
      });
      if (request.method === "HEAD") {
        stream.destroy();
        response.end();
        return;
      }
      stream.pipe(response);
    });
    stream.once("error", () => send(response, 404, "Not found", extra));
  };
}

export function startStaticServer({ root, host, port, config, serviceWorker = false, remote = undefined, onError = () => {} }) {
  const server = http.createServer(guard(createStaticHandler({ root, config, serviceWorker, ...(remote ? { remote } : {}), allowedHosts: () => LOOPBACK_HOST }), onError));
  // Malformed requests and dropped sockets are logged, never thrown.
  server.on("clientError", (error, socket) => {
    onError(error);
    if (socket.writable) socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
    else socket.destroy();
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.removeListener("error", reject);
      server.on("error", onError);
      resolve(server);
    });
  });
}

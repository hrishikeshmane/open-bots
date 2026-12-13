import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import * as zlib from "node:zlib";

import { guard, inlineScriptHashes, KILL_SWITCH_WORKER, loopbackCsp, pickEncoding, remoteCsp, startStaticServer } from "../src/static.mjs";
import { scratchDir } from "./scratch.mjs";

function request(port, rawPath, method = "GET") {
  return new Promise((resolve, reject) => {
    // http.request would normalize the path; send it raw like a hostile page could.
    const req = http.request({ host: "127.0.0.1", port, path: rawPath, method }, (res) => {
      let body = "";
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode, body, headers: res.headers }));
    });
    req.on("error", reject);
    req.end();
  });
}

describe("static server", () => {
  let server;
  let port;
  const errors = [];
  const root = scratchDir("openbots-static-");
  fs.mkdirSync(path.join(root, "assets"));
  fs.writeFileSync(path.join(root, "index.html"), "<p>app</p>");
  fs.writeFileSync(path.join(root, "assets", "a.js"), "export {}");

  before(async () => {
    server = await startStaticServer({ root, host: "127.0.0.1", port: 0, config: { defaultServerUrl: "x" }, onError: (e) => errors.push(e) });
    port = server.address().port;
  });
  after(() => server.close());

  it("serves files, the SPA fallback and /openbots.json", async () => {
    assert.equal((await request(port, "/assets/a.js")).status, 200);
    assert.equal((await request(port, "/bots/chief")).body, "<p>app</p>");
    assert.equal(JSON.parse((await request(port, "/openbots.json")).body).defaultServerUrl, "x");
    assert.equal((await request(port, "/missing.js")).status, 404);
  });

  it("answers malformed escapes with 400 and keeps serving", async () => {
    for (const bad of ["/%E0", "/%", "/assets/%C0%AF", "/%00index.html"]) {
      const { status } = await request(port, bad);
      assert.ok(status === 400 || status === 404, `${bad} -> ${status}`);
    }
    assert.equal((await request(port, "/%E0")).status, 400);
    assert.equal((await request(port, "/")).status, 200, "still alive");
  });

  it("refuses traversal and non-GET methods", async () => {
    assert.ok([403, 404].includes((await request(port, "/..%2F..%2Fetc%2Fpasswd")).status));
    assert.equal((await request(port, "/", "POST")).status, 405);
  });
});

/** A raw GET (or HEAD) with headers; the body as bytes, undecoded. */
function fetchRaw(port, rawPath, headers = {}, method = "GET") {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: rawPath, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, body: Buffer.concat(chunks), headers: res.headers }));
    });
    req.on("error", reject);
    req.end();
  });
}

describe("static server: compressed answers", () => {
  let server;
  let port;
  const root = scratchDir("openbots-static-compress-");
  fs.mkdirSync(path.join(root, "assets"));
  const script = `export const rows = ${JSON.stringify(Array.from({ length: 400 }, (_, index) => `row ${index}`))};\n`;
  const page = `<!doctype html><title>app</title>${"<p>shell</p>".repeat(200)}`;
  fs.writeFileSync(path.join(root, "index.html"), page);
  fs.writeFileSync(path.join(root, "assets", "big.js"), script);
  fs.writeFileSync(path.join(root, "assets", "tiny.js"), "export {}");
  fs.writeFileSync(path.join(root, "assets", "logo.png"), Buffer.alloc(4096, 7));

  before(async () => {
    server = await startStaticServer({ root, host: "127.0.0.1", port: 0, config: { defaultServerUrl: "x".repeat(2048) } });
    port = server.address().port;
  });
  after(() => server.close());

  it("sends the bundle's scripts and page brotli- or gzip-compressed when asked, and the bytes are the file's", async () => {
    const br = await fetchRaw(port, "/assets/big.js", { "accept-encoding": "gzip, deflate, br" });
    assert.equal(br.headers["content-encoding"], "br");
    assert.equal(br.headers.vary, "Accept-Encoding");
    assert.equal(br.headers["cache-control"], "public, max-age=31536000, immutable");
    assert.equal(Number(br.headers["content-length"]), br.body.length);
    assert.ok(br.body.length < script.length / 3, `${br.body.length} of ${script.length}`);
    assert.equal(zlib.brotliDecompressSync(br.body).toString(), script);
    const gzip = await fetchRaw(port, "/assets/big.js", { "accept-encoding": "gzip" });
    assert.equal(gzip.headers["content-encoding"], "gzip");
    assert.equal(zlib.gunzipSync(gzip.body).toString(), script);
    // The SPA fallback is the page, compressed too; its headers are the page's.
    const route = await fetchRaw(port, "/bots/chief", { "accept-encoding": "br" });
    assert.equal(route.headers["content-encoding"], "br");
    assert.equal(route.headers["cache-control"], "no-cache");
    assert.match(route.headers["content-security-policy"], /frame-ancestors 'none'/);
    assert.equal(zlib.brotliDecompressSync(route.body).toString(), page);
    // Asked twice: the same bytes (kept, not made again).
    assert.deepEqual((await fetchRaw(port, "/assets/big.js", { "accept-encoding": "br" })).body, br.body);
  });

  it("sends raw bytes when not asked, when refused (q=0), for tiny files, images and /openbots.json", async () => {
    const plain = await fetchRaw(port, "/assets/big.js");
    assert.equal(plain.headers["content-encoding"], undefined);
    assert.equal(plain.headers.vary, "Accept-Encoding");
    assert.equal(plain.body.toString(), script);
    assert.equal((await fetchRaw(port, "/assets/big.js", { "accept-encoding": "br;q=0, gzip;q=0" })).headers["content-encoding"], undefined);
    assert.equal((await fetchRaw(port, "/assets/tiny.js", { "accept-encoding": "br" })).headers["content-encoding"], undefined);
    const image = await fetchRaw(port, "/assets/logo.png", { "accept-encoding": "br" });
    assert.equal(image.headers["content-encoding"], undefined);
    assert.equal(image.body.length, 4096);
    const config = await fetchRaw(port, "/openbots.json", { "accept-encoding": "br" });
    assert.equal(config.headers["content-encoding"], undefined);
    assert.equal(JSON.parse(config.body.toString()).defaultServerUrl.length, 2048);
  });

  it("a HEAD gets the compressed answer's headers and no body; a missing asset is still 404", async () => {
    const head = await fetchRaw(port, "/assets/big.js", { "accept-encoding": "br" }, "HEAD");
    assert.equal(head.status, 200);
    assert.equal(head.headers["content-encoding"], "br");
    assert.equal(head.body.length, 0);
    assert.equal((await fetchRaw(port, "/assets/missing.js", { "accept-encoding": "br" })).status, 404);
  });

  it("picks brotli, then gzip, from Accept-Encoding with its q values", () => {
    assert.equal(pickEncoding("gzip, deflate, br, zstd"), "br");
    assert.equal(pickEncoding("gzip"), "gzip");
    assert.equal(pickEncoding("br;q=0, gzip;q=0.5"), "gzip");
    assert.equal(pickEncoding("*"), "br");
    assert.equal(pickEncoding("*;q=0"), null);
    assert.equal(pickEncoding("identity"), null);
    assert.equal(pickEncoding(""), null);
    assert.equal(pickEncoding(undefined), null);
  });
});

describe("static server: the installable app's flag and kill switch", () => {
  const root = scratchDir("openbots-static-sw-");
  fs.writeFileSync(path.join(root, "index.html"), "<p>app</p>");
  fs.writeFileSync(path.join(root, "sw.js"), "/* the real worker */");
  fs.writeFileSync(path.join(root, "manifest.webmanifest"), "{}");
  fs.writeFileSync(path.join(root, "openbots-build.json"), JSON.stringify({ buildId: "b1a2c3d4e5f6" }));
  const servers = [];
  const start = async (serviceWorker) => {
    const server = await startStaticServer({ root, host: "127.0.0.1", port: 0, config: { defaultServerUrl: "x" }, serviceWorker });
    servers.push(server);
    return server.address().port;
  };
  after(() => {
    for (const server of servers) server.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("on: /openbots.json says so with the build id, and /sw.js is the bundle's, never cached", async () => {
    const port = await start(true);
    const config = JSON.parse((await request(port, "/openbots.json")).body);
    assert.deepEqual(config, { defaultServerUrl: "x", serviceWorker: true, buildId: "b1a2c3d4e5f6" });
    const worker = await request(port, "/sw.js");
    assert.equal(worker.body, "/* the real worker */");
    assert.equal(worker.headers["cache-control"], "no-cache");
    assert.match(worker.headers["content-type"], /javascript/);
    assert.equal((await request(port, "/manifest.webmanifest")).headers["content-type"], "application/manifest+json");
  });

  it("off (dev, or --no-service-worker): the flag is false and /sw.js removes itself and the caches", async () => {
    const port = await start(false);
    assert.equal(JSON.parse((await request(port, "/openbots.json")).body).serviceWorker, false);
    const worker = await request(port, "/sw.js");
    assert.equal(worker.body, KILL_SWITCH_WORKER);
    assert.match(worker.body, /registration\.unregister\(\)/);
    assert.match(worker.body, /caches\.delete/);
    assert.equal(worker.headers["cache-control"], "no-cache");
  });

  it("every answer forbids sniffing and sends no Referer", async () => {
    const port = await start(true);
    for (const target of ["/", "/openbots.json", "/sw.js", "/missing.js"]) {
      const { headers } = await request(port, target);
      assert.equal(headers["x-content-type-options"], "nosniff", target);
      assert.equal(headers["referrer-policy"], "no-referrer", target);
    }
  });
});

function get(port, rawPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: rawPath, headers }, (res) => {
      let body = "";
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode, body, headers: res.headers }));
    });
    req.on("error", reject);
    req.end();
  });
}

describe("static server: Host and remote access (phone-loop §7.5, Fable change 7)", () => {
  const root = scratchDir("openbots-static-remote-");
  fs.writeFileSync(path.join(root, "index.html"), "<html><head><script>document.title='x'</script></head><body></body></html>");
  const HOST = "box.tail1234.ts.net";
  const record = { host: HOST, ports: { web: 443, server: 8443, launcher: 9443 }, owner: { login: "you@example.com" }, hostHeader: "preserved" };
  let remote = { record: null, state: "off" };
  let server;
  let port;
  before(async () => {
    server = await startStaticServer({ root, host: "127.0.0.1", port: 0, config: { defaultServerUrl: "http://127.0.0.1:4773", controlUrl: "http://127.0.0.1:4779" }, remote: () => remote });
    port = server.address().port;
  });
  after(() => server.close());

  it("serves only loopback Hosts (any port, for SSH forwards) while remote is off", async () => {
    remote = { record: null, state: "off" };
    assert.equal((await get(port, "/", { host: `127.0.0.1:${port}` })).status, 200);
    assert.equal((await get(port, "/", { host: "localhost:8080" })).status, 200);
    assert.equal((await get(port, "/", { host: "evil.example" })).status, 421);
    assert.equal((await get(port, "/", { host: HOST, "tailscale-user-login": "you@example.com" })).status, 421);
    // A loopback Host that came through a proxy (Serve rewriting the Host): remote, and remote is off.
    assert.equal((await get(port, "/", { host: `127.0.0.1:${port}`, "x-forwarded-for": "100.64.0.2" })).status, 403);
  });

  it("on the remote name: the owner only (absent fails closed), the remote URLs, CSP and HSTS", async () => {
    remote = { record, state: "on" };
    assert.equal((await get(port, "/openbots.json", { host: HOST })).status, 403);
    assert.equal((await get(port, "/openbots.json", { host: HOST, "tailscale-user-login": "them@example.com" })).status, 403);
    const answer = await get(port, "/openbots.json", { host: HOST, "tailscale-user-login": "you@example.com" });
    assert.equal(answer.status, 200);
    const body = JSON.parse(answer.body);
    assert.deepEqual(body.remote, { web: `https://${HOST}`, server: `https://${HOST}:8443`, launcher: `https://${HOST}:9443`, name: "box" });
    assert.equal(body.defaultServerUrl, `https://${HOST}:8443`);
    assert.equal(body.controlUrl, undefined, "a phone is never told where a browser on the computer asks to connect");
    assert.equal(answer.headers["strict-transport-security"], "max-age=31536000");
    // Dictate may ask for the mic on this origin only; still no camera or location.
    assert.equal(answer.headers["permissions-policy"], "camera=(), microphone=(self), geolocation=()");
    const csp = answer.headers["content-security-policy"];
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, new RegExp(`connect-src 'self' https://${HOST}:8443 wss://${HOST}:8443 https://${HOST}:9443`.replace(/\./g, "\\.")));
    assert.ok(csp.includes(inlineScriptHashes(root)[0]));
    // The remote policy is exactly remoteCsp's, whatever loopback gets.
    assert.equal(csp, remoteCsp({ web: `https://${HOST}`, server: `https://${HOST}:8443`, launcher: `https://${HOST}:9443` }, inlineScriptHashes(root)));
    assert.equal(answer.headers["x-frame-options"], "DENY");
    // Loopback: no remote URLs, no remote headers, the loopback CSP instead.
    const local = await get(port, "/openbots.json", { host: `127.0.0.1:${port}` });
    assert.equal(JSON.parse(local.body).remote, undefined);
    assert.equal(JSON.parse(local.body).controlUrl, "http://127.0.0.1:4779");
    assert.equal(local.headers["content-security-policy"], loopbackCsp(inlineScriptHashes(root)));
    assert.equal(local.headers["permissions-policy"], undefined);
    assert.equal(local.headers["strict-transport-security"], undefined);
  });

  it("the loopback web app (it holds the launcher token) gets a CSP: no framing, no inline script but the theme's hash (P2-1)", async () => {
    remote = { record, state: "on" };
    for (const host of [`127.0.0.1:${port}`, `localhost:${port}`]) {
      for (const target of ["/", "/bots/chief", "/openbots.json", "/sw.js", "/missing.js"]) {
        const answer = await get(port, target, { host });
        const csp = String(answer.headers["content-security-policy"] ?? "");
        assert.match(csp, /(?:^|; )frame-ancestors 'none'(?:;|$)/, `${host}${target}`);
        assert.equal(answer.headers["x-frame-options"], "DENY", `${host}${target}`);
        const scriptSrc = csp.split("; ").find((part) => part.startsWith("script-src ")) ?? "";
        assert.match(scriptSrc, /^script-src 'self' /, `${host}${target}`);
        assert.ok(!scriptSrc.includes("'unsafe-inline'") && !scriptSrc.includes("'unsafe-eval'"), scriptSrc);
        assert.ok(scriptSrc.includes(inlineScriptHashes(root)[0]), "the inline theme script still runs");
        for (const directive of ["object-src 'none'", "base-uri 'none'", "form-action 'none'"]) assert.ok(csp.includes(directive), directive);
      }
    }
    // Not the remote one (that names the remote origins only).
    assert.ok(!String((await get(port, "/", { host: `127.0.0.1:${port}` })).headers["content-security-policy"]).includes(HOST));
  });

  it("hashes the inline theme script for script-src", () => {
    assert.deepEqual(inlineScriptHashes(root), [`'sha256-${crypto.createHash("sha256").update("document.title='x'").digest("base64")}'`]);
  });
});

describe("static server: the one origin's CSP (v0.4 M4, security review)", () => {
  const HOST = "box.tail1234.ts.net";
  /** CSP3 "does url match expression", for the source kinds remoteCsp uses. */
  function sourceMatches(source, url, self) {
    const target = new URL(url);
    if (source === "'self'") return target.origin === self;
    if (source.startsWith("'")) return false; // keywords, hashes, nonces: never a URL
    if (/^[a-z][a-z0-9+.-]*:$/i.test(source)) return target.protocol === source.toLowerCase();
    const parsed = new URL(source);
    if (parsed.origin !== target.origin) return false;
    const want = decodeURIComponent(parsed.pathname);
    const have = target.pathname.split("/").map((segment) => decodeURIComponent(segment)).join("/");
    return want.endsWith("/") ? have.startsWith(want) : have === want;
  }
  const directive = (csp, name) => {
    const entries = new Map(csp.split(";").map((part) => part.trim().split(/\s+/)).map(([key, ...sources]) => [key, sources]));
    return entries.get(name) ?? entries.get("default-src") ?? [];
  };
  const allows = (csp, name, url, self) => directive(csp, name).some((source) => sourceMatches(source, url, self));

  for (const web of [`https://${HOST}`, `https://${HOST}:18651`]) {
    const csp = remoteCsp({ web, server: web, launcher: web }, ["'sha256-abc'"]);
    it(`no script, style or worker source covers the server's or the launcher's paths, and frames come only from /api/assets/ (${web})`, () => {
      const serverPaths = ["/api/assets/tok/x.js", "/api/assets/tok/x.css", "/api/assets/tok/page.html", "/api/attachments/upload/tok", "/api/orchestration/shell", "/api/x", "/%61pi/assets/tok/x.js", "/v1/health", "/oauth/token", "/.well-known/t3/environment", "/mcp", "/ws"];
      for (const name of ["script-src", "style-src", "worker-src"]) {
        for (const path of serverPaths) assert.equal(allows(csp, name, `${web}${path}`, web), false, `${name} ${path}`);
        assert.ok(!directive(csp, name).includes("'self'") && !directive(csp, name).includes("https:"), `${name} names no whole origin`);
      }
      for (const path of ["/api/orchestration/shell", "/api/x", "/v1/health", "/", "/assets/index.js", "/bots/x"]) assert.equal(allows(csp, "frame-src", `${web}${path}`, web), false, `frame-src ${path}`);
      // What the app itself needs still loads.
      assert.ok(allows(csp, "script-src", `${web}/assets/index-abc.js`, web));
      assert.ok(allows(csp, "style-src", `${web}/assets/index-abc.css`, web));
      assert.ok(allows(csp, "worker-src", `${web}/sw.js`, web));
      assert.ok(allows(csp, "frame-src", `${web}/api/assets/tok/page.html`, web), "agent HTML, under the gate's sandbox");
      assert.ok(csp.includes("'sha256-abc'") && csp.includes("'wasm-unsafe-eval'") && /frame-ancestors 'none'/.test(csp));
      assert.match(csp, new RegExp(`connect-src 'self' ${web.replace(/\./g, "\\.")} ${web.replace("https:", "wss:").replace(/\./g, "\\.")}`));
    });
  }

  it("a path the CSP's /assets/ prefix lets through but that climbs out never reaches the server (the router refuses it)", async () => {
    const { routeOf } = await import("../src/remote/router.mjs");
    for (const path of ["/assets/..%2fapi/assets/tok/x.js", "/assets/%2e%2e/api/assets/tok/x.js", "/assets/..%5capi/assets/tok/x.js", "/assets/%252e%252e/api/assets/tok/x.js"]) {
      assert.throws(() => routeOf(path), (error) => error.status === 400, path);
    }
  });

  it("the three-origin layout keeps its own policy (the server is another origin there)", () => {
    const csp = remoteCsp({ web: `https://${HOST}`, server: `https://${HOST}:8443`, launcher: `https://${HOST}:9443` }, []);
    assert.match(csp, /script-src 'self'/);
    assert.match(csp, new RegExp(`frame-src https://${HOST.replace(/\./g, "\\.")}:8443 `));
  });
});

describe("guard", () => {
  it("turns thrown errors and rejections into 500 responses", async () => {
    const seen = [];
    const server = http.createServer(
      guard((request) => {
        if (request.url === "/throw") throw new URIError("boom");
        return Promise.reject(new Error("async boom"));
      }, (error) => seen.push(error.message)),
    );
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    try {
      assert.equal((await request(port, "/throw")).status, 500);
      assert.equal((await request(port, "/reject")).status, 500);
      assert.deepEqual(seen, ["boom", "async boom"]);
    } finally {
      server.close();
    }
  });
});

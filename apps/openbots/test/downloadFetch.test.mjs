// OpenBots' own downloads behind a proxy (src/downloadFetch.mjs, D140 #2): each download path goes
// through HTTPS_PROXY by itself (no NODE_USE_ENV_PROXY), straight when NO_PROXY names the host or no
// proxy is set, never through a proxy to this computer; and a proxy that answers with its own page
// fails the size or hash check with a sentence that says a proxy may be in the way.
//
// The hosts are *.downloads.test: a recording CONNECT proxy on 127.0.0.1 tunnels them to a local
// https stub whose certificate a scratch CA signed (fixtures/tls-downloads, test only; the CA's key
// was thrown away). The tests trust that CA through tls.setDefaultCACertificates for this process,
// so each module's own default fetch is the one under test, its TLS checks on.
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as https from "node:https";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";
import * as tls from "node:tls";

import { startRecordingProxy } from "../../../scripts/lib/recordingProxy.mjs";
import { fetchPinned, unreachable } from "../src/compatFetch.mjs";
import { BrowserInstallError, installBrowser } from "../src/computer/browserInstall.mjs";
import { downloadProxy, isLoopbackHost, makeDownloadFetch, noProxyMatches, proxyNote, redactProxy } from "../src/downloadFetch.mjs";
import { checkReleaseSums, downloadExecutorArchive } from "../src/executorFetch.mjs";
import { fetchPrebuiltTools, parseToolsSource } from "../src/prebuiltTools.mjs";
import { installClaude, InstallError, readSigningKey, resolveRelease as resolveClaude } from "../src/providerInstall.mjs";
import { downloadArchive } from "../src/serverFetch.mjs";
import { fetchRelease, RELEASE_REPO, resolveRelease as resolveOpenBotsRelease } from "../src/update.mjs";

const FIXTURES = path.join(import.meta.dirname, "fixtures");
const TLS = path.join(FIXTURES, "tls-downloads");
const read = (name) => fs.readFileSync(path.join(TLS, name), "utf8");
const sha = (buffer) => crypto.createHash("sha256").update(buffer).digest("hex");
const PROXY_VARS = ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "NO_PROXY", "no_proxy", "NODE_USE_ENV_PROXY"];
const SECRET = "s3cret-proxy-pass";
/** A proxy's own pages: shorter than any file here, and longer than every one (with its length declared, and streamed without). */
const PAGES = {
  short: { body: Buffer.from("Blocked.\n"), declared: false },
  long: { body: Buffer.from(`<html><body>Blocked by your network's proxy${" ".repeat(4096)}</body></html>\n`), declared: true },
  "long, streamed": { body: Buffer.from(`<html><body>Blocked by your network's proxy${" ".repeat(4096)}</body></html>\n`), declared: false },
};

/** Runs `fn` with exactly these proxy variables in process.env, then puts the old ones back. */
async function withEnv(vars, fn) {
  const saved = Object.fromEntries(PROXY_VARS.map((name) => [name, process.env[name]]));
  for (const name of PROXY_VARS) delete process.env[name];
  Object.assign(process.env, vars);
  try {
    return await fn();
  } finally {
    for (const name of PROXY_VARS) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  }
}

/** An https stub for every *.downloads.test name: `files` path → bytes; anything else 404. `page`: every path answers that page (a proxy's own). */
async function httpsStub(files, { page = null } = {}) {
  const hits = [];
  const server = https.createServer({ cert: read("cert.pem"), key: read("key.pem") }, (request, response) => {
    hits.push(`${request.headers.host}${request.url}`);
    if (page !== null) return response.writeHead(200, { "content-type": "text/html", ...(page.declared ? { "content-length": String(page.body.length) } : {}) }).end(page.body);
    const file = files.get(request.url);
    if (file === undefined) return response.writeHead(404).end();
    // A Buffer is sent with its length; `{ body, declared: false }` without one (streamed).
    const { body, declared } = Buffer.isBuffer(file) ? { body: file, declared: true } : file;
    return response.writeHead(200, declared ? { "content-length": String(body.length) } : {}).end(body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { port: server.address().port, hits, close: () => new Promise((resolve) => server.close(resolve)) };
}

let defaultCAs;
before(() => {
  defaultCAs = tls.getCACertificates("default");
  tls.setDefaultCACertificates([...defaultCAs, read("ca.pem")]);
});
after(() => tls.setDefaultCACertificates(defaultCAs));

describe("downloadProxy: which downloads go through a proxy", () => {
  it("https only, from https_proxy before HTTPS_PROXY; none without a variable", () => {
    assert.equal(downloadProxy("https://github.com/x", {}), null);
    assert.equal(downloadProxy("http://github.com/x", { HTTPS_PROXY: "http://proxy.example:3128" }), null, "plain http is not a download path");
    assert.equal(downloadProxy("https://github.com/x", { HTTP_PROXY: "http://proxy.example:3128" }), null, "HTTP_PROXY is for http, as curl reads it");
    assert.equal(downloadProxy("https://github.com/x", { HTTPS_PROXY: "http://upper.example:1", https_proxy: "http://lower.example:2" }).url, "http://lower.example:2/");
    assert.equal(downloadProxy("https://github.com/x", { HTTPS_PROXY: "proxy.example:3128" }).url, "http://proxy.example:3128/", "a bare host:port is an http proxy, as curl reads it");
    assert.throws(() => downloadProxy("https://github.com/x", { HTTPS_PROXY: "socks5://proxy.example:1080" }), /^Error: with HTTPS_PROXY=socks5:\/\/proxy\.example:1080: OpenBots' downloads use an http:\/\/ or https:\/\/ proxy, not socks5$/);
  });

  it("never for this computer, whatever NO_PROXY says", () => {
    for (const url of ["https://127.0.0.1:4773/x", "https://127.8.9.10/x", "https://localhost/x", "https://app.localhost/x", "https://[::1]:4779/x", "https://[::ffff:127.0.0.1]/x"]) {
      assert.equal(downloadProxy(url, { HTTPS_PROXY: "http://proxy.example:3128", NO_PROXY: "" }), null, url);
    }
    assert.equal(isLoopbackHost("128.0.0.1"), false);
    assert.equal(isLoopbackHost("localhost.example"), false);
  });

  it("NO_PROXY as curl reads it: *, a domain and everything under it, host:port, an IP", () => {
    const env = (list) => ({ no_proxy: list });
    assert.equal(noProxyMatches("github.com", 443, env("*")), true);
    for (const entry of ["github.com", ".github.com", "*.github.com", " GitHub.com "]) {
      assert.equal(noProxyMatches("objects.github.com", 443, env(`other.example,${entry}`)), true, entry);
      assert.equal(noProxyMatches("github.com", 443, env(entry)), true, entry);
    }
    assert.equal(noProxyMatches("notgithub.com", 443, env("github.com")), false);
    assert.equal(noProxyMatches("github.com", 443, env("github.com:8443")), false);
    assert.equal(noProxyMatches("github.com", 443, env("github.com:443")), true);
    assert.equal(noProxyMatches("10.1.2.3", 443, env("10.1.2.3")), true);
    assert.equal(noProxyMatches("10.1.2.30", 443, env("10.1.2.3")), false);
    assert.equal(noProxyMatches("github.com", 443, { no_proxy: "other.example", NO_PROXY: "github.com" }), false, "no_proxy is read before NO_PROXY");
  });

  it("prints a proxy without its user name or password", () => {
    assert.equal(redactProxy(`http://alice:${SECRET}@proxy.example:3128`), "http://***@proxy.example:3128");
    assert.equal(redactProxy("http://proxy.example:3128"), "http://proxy.example:3128");
    assert.equal(redactProxy(`alice:${SECRET}@proxy.example:3128`), "http://***@proxy.example:3128");
    const note = proxyNote("https://github.com/x", { HTTPS_PROXY: `http://alice:${SECRET}@proxy.example:3128` });
    assert.match(note, /a proxy may be in the way/);
    assert.ok(!note.includes(SECRET) && !note.includes("alice"), note);
    assert.equal(proxyNote("https://github.com/x", {}), "");
  });
});

describe("makeDownloadFetch: through the proxy, or straight", () => {
  let stub;
  let proxy;
  before(async () => {
    stub = await httpsStub(new Map([["/file", Buffer.from("the file")], ["/hop", null]]));
    proxy = await startRecordingProxy({ route: () => ({ host: "127.0.0.1", port: stub.port }) });
  });
  after(async () => {
    await proxy.close();
    await stub.close();
  });

  it("tunnels to the host itself with CONNECT, the proxy's sign-in sent to the proxy only, TLS checked", async () => {
    proxy.seen.length = 0;
    const direct = [];
    const fetchVia = makeDownloadFetch({ env: { HTTPS_PROXY: `http://alice:${SECRET}@127.0.0.1:${proxy.port}` }, fetchImpl: async (url) => (direct.push(url), new Response("direct")) });
    const response = await fetchVia("https://files.downloads.test/file", { redirect: "manual" });
    assert.equal(response.status, 200);
    assert.equal(response.url, "https://files.downloads.test/file");
    assert.equal(await response.text(), "the file");
    assert.deepEqual(direct, []);
    assert.deepEqual(proxy.seen.map((entry) => [entry.kind, entry.target, entry.auth]), [["connect", "files.downloads.test:443", `Basic ${Buffer.from(`alice:${SECRET}`).toString("base64")}`]]);
    assert.deepEqual(stub.hits, ["files.downloads.test/file"]);
    // The host's certificate is checked through the tunnel: one the CA did not sign is refused.
    const strict = makeDownloadFetch({ env: { HTTPS_PROXY: proxy.url }, agentOptions: { ca: [] } });
    await assert.rejects(strict("https://files.downloads.test/file"), (error) => error.proxied === true && /certificate/.test(error.message));
  });

  it("goes straight (the given fetch) when NO_PROXY names the host, when no proxy is set, and to this computer", async () => {
    proxy.seen.length = 0;
    const direct = [];
    const fetchImpl = async (url) => (direct.push(String(url)), new Response("direct"));
    const cases = [
      [{ HTTPS_PROXY: proxy.url, NO_PROXY: "downloads.test" }, "https://files.downloads.test/file"],
      [{ HTTPS_PROXY: proxy.url, no_proxy: "*" }, "https://files.downloads.test/file"],
      [{}, "https://files.downloads.test/file"],
      [{ HTTPS_PROXY: proxy.url }, "https://127.0.0.1:1/file"],
      [{ HTTPS_PROXY: proxy.url }, "http://files.downloads.test/file"],
    ];
    for (const [env, url] of cases) assert.equal(await (await makeDownloadFetch({ env, fetchImpl })(url)).text(), "direct", JSON.stringify(env));
    assert.equal(direct.length, cases.length);
    assert.deepEqual(proxy.seen, [], "the proxy saw nothing");
  });

  it("follows redirects (https only) when asked, hands them back with manual, refuses with error", async () => {
    const hops = await httpsStub(new Map());
    const redirector = https.createServer({ cert: read("cert.pem"), key: read("key.pem") }, (request, response) => {
      if (request.url === "/to-https") return response.writeHead(302, { location: "https://files.downloads.test/file" }).end();
      if (request.url === "/to-http") return response.writeHead(302, { location: "http://files.downloads.test/file" }).end();
      return response.writeHead(200).end("the file");
    });
    await new Promise((resolve) => redirector.listen(0, "127.0.0.1", resolve));
    const via = await startRecordingProxy({ route: () => ({ host: "127.0.0.1", port: redirector.address().port }) });
    try {
      const fetchVia = makeDownloadFetch({ env: { HTTPS_PROXY: via.url } });
      const followed = await fetchVia("https://hop.downloads.test/to-https");
      assert.equal(followed.url, "https://files.downloads.test/file");
      assert.equal(await followed.text(), "the file");
      const manual = await fetchVia("https://hop.downloads.test/to-https", { redirect: "manual" });
      assert.equal(manual.status, 302);
      assert.equal(manual.headers.get("location"), "https://files.downloads.test/file");
      await assert.rejects(fetchVia("https://hop.downloads.test/to-https", { redirect: "error" }), /redirected/);
      await assert.rejects(fetchVia("https://hop.downloads.test/to-http"), /redirects to http: .*https only/);
      await assert.rejects(fetchVia("https://hop.downloads.test/file", { method: "POST" }), /a GET, not a POST/);
      assert.deepEqual([...new Set(via.seen.map((entry) => entry.target))], ["hop.downloads.test:443", "files.downloads.test:443"]);
    } finally {
      await via.close();
      await new Promise((resolve) => redirector.close(resolve));
      await hops.close();
    }
  });

  it("a proxy OpenBots can't use is named in the download's own words, never gone around", async () => {
    const direct = [];
    const fetchVia = makeDownloadFetch({ env: { HTTPS_PROXY: `socks5://alice:${SECRET}@proxy.example:1080` }, fetchImpl: async (url) => (direct.push(url), new Response("direct")) });
    const error = await fetchVia("https://files.downloads.test/file").catch((caught) => caught);
    assert.equal(unreachable("files.downloads.test", error, 1000), "couldn't reach files.downloads.test with HTTPS_PROXY=socks5://***@proxy.example:1080: OpenBots' downloads use an http:// or https:// proxy, not socks5");
    assert.deepEqual(direct, []);
  });

  it("says which proxy failed (redacted), and that one asking for a sign-in wants it in HTTPS_PROXY", async () => {
    const refusing = await startRecordingProxy({ route: () => null });
    try {
      const error = await makeDownloadFetch({ env: { HTTPS_PROXY: `http://alice:${SECRET}@127.0.0.1:${refusing.port}` } })("https://files.downloads.test/file").catch((caught) => caught);
      assert.equal(error.proxied, true);
      assert.match(error.message, /^through the proxy http:\/\/\*\*\*@127\.0\.0\.1:\d+: .*403/);
      assert.ok(!error.message.includes(SECRET));
      assert.match(unreachable("files.downloads.test", error, 1000), /^couldn't reach files\.downloads\.test through the proxy http:\/\/\*\*\*@127\.0\.0\.1/);
    } finally {
      await refusing.close();
    }
    const asking = http.createServer();
    asking.on("connect", (_request, socket) => socket.end("HTTP/1.1 407 Proxy Authentication Required\r\nproxy-authenticate: Basic\r\ncontent-length: 0\r\n\r\n"));
    await new Promise((resolve) => asking.listen(0, "127.0.0.1", resolve));
    try {
      const error = await makeDownloadFetch({ env: { HTTPS_PROXY: `http://127.0.0.1:${asking.address().port}` } })("https://files.downloads.test/file").catch((caught) => caught);
      assert.match(error.message, /407.*the proxy wants a user name and password: put them in HTTPS_PROXY as http:\/\/user:password@host:port/);
    } finally {
      await new Promise((resolve) => asking.close(resolve));
    }
  });
});

/**
 * Each of OpenBots' download paths, called with its own default fetch: `run(origin)` downloads from
 * `https://<host>` (files from `files`), resolving when the download and its checks passed.
 */
function downloadPaths(root) {
  const bytes = (text) => Buffer.from(text);
  const serverArchive = bytes("the pinned chat server archive");
  const glibc = bytes("a pinned .deb");
  const bwrap = bytes("#!/bin/sh\necho 'bubblewrap 9.9.9'\n");
  const socat = bytes("#!/bin/sh\necho 'socat version 9.9.9.9'\n");
  const executorArchive = bytes("the pinned executor archive");
  const executorSums = bytes(`${sha(executorArchive)}  ./executor-1.2.3-linux-x64.tgz\n`);
  const browserZip = bytes("a pinned browser zip");
  const releaseTarball = bytes("an openbots release tarball");
  const manifest = fs.readFileSync(path.join(FIXTURES, "gpg-vector.manifest.json"));
  const signature = fs.readFileSync(path.join(FIXTURES, "gpg-vector.manifest.json.sig"));
  const signingKey = readSigningKey(fs.readFileSync(path.join(FIXTURES, "gpg-vector.key.asc"), "utf8"), { fingerprint: "59366DD24B817F54735AD2C31EA804D258D9B70D" });
  const dir = (name) => fs.mkdtempSync(path.join(root, `${name}-`));
  const executorWant = (host) => ({ version: "1.2.3", key: "linux-x64", name: "executor-1.2.3-linux-x64.tgz", url: `https://${host}/executor-1.2.3-linux-x64.tgz`, sumsUrl: `https://${host}/SHA256SUMS`, sumsSha256: sha(executorSums), sha256: sha(executorArchive), size: executorArchive.length });
  return [
    {
      name: "the chat server archive (serverFetch)",
      host: "server.downloads.test",
      files: [["/t3-x.tar.gz", serverArchive]],
      run: (host) => downloadArchive({ tag: "v0.0.1", key: "linux-x64", name: "t3-x.tar.gz", url: `https://${host}/t3-x.tar.gz`, sha256: sha(serverArchive), size: serverArchive.length }, path.join(dir("server"), "archive.tar.gz")),
    },
    {
      name: "the compat glibc and patchelf (compatFetch)",
      host: "glibc.downloads.test",
      files: [["/libc6.deb", glibc]],
      run: (host) => fetchPinned([`https://${host}/libc6.deb`], sha(glibc), path.join(dir("glibc"), "libc6.deb")),
    },
    {
      name: "the sandbox tools (prebuiltTools)",
      host: "tools.downloads.test",
      files: [["/tools/bwrap", bwrap], ["/tools/socat", socat]],
      run: (host) =>
        fetchPrebuiltTools(parseToolsSource(`https://${host}/tools`), {
          pin: { url: null, tools: { bwrap: { version: "bubblewrap 9.9.9", size: bwrap.length, sha256: sha(bwrap) }, socat: { version: "socat version 9.9.9.9", size: socat.length, sha256: sha(socat) } }, sources: [], builder: "x" },
          workDir: dir("tools-work"),
          cache: dir("tools-cache"),
        }),
    },
    {
      name: "Executor (executorFetch)",
      host: "executor.downloads.test",
      files: [["/SHA256SUMS", executorSums], ["/executor-1.2.3-linux-x64.tgz", executorArchive]],
      run: async (host) => {
        await checkReleaseSums(executorWant(host));
        return downloadExecutorArchive(executorWant(host), path.join(dir("executor"), "executor.tgz"));
      },
    },
    {
      name: "a Bot's browser (browserInstall)",
      host: "browser.downloads.test",
      files: [["/chrome.zip", browserZip]],
      // The download and its checks pass; the unpack then refuses a file that isn't a zip.
      run: (host) =>
        installBrowser({ paths: { root: dir("browser"), t3Home: dir("browser-home") }, release: { version: "1.0.0.0", platform: "linux64", url: `https://${host}/chrome.zip`, bytes: browserZip.length, sha256: sha(browserZip) } }).then(
          () => assert.fail("not a zip"),
          (error) => {
            if (!(error instanceof BrowserInstallError) || error.reason === "checksum" || error.reason === "network") throw error;
          },
        ),
    },
    {
      name: "Claude Code (providerInstall)",
      host: "claude.downloads.test",
      files: [["/releases/stable", bytes("9.9.9\n")], ["/releases/9.9.9/manifest.json", manifest], ["/releases/9.9.9/manifest.json.sig", signature]],
      run: (host) => resolveClaude({ base: `https://${host}/releases`, platform: "linux-x64", signingKey }).then((release) => assert.equal(release.version, "9.9.9")),
    },
    {
      name: "an OpenBots update (update)",
      host: "release.downloads.test",
      files: [["/openbots-9.9.9.tgz", releaseTarball]],
      // The download and its sha256 pass; tar then refuses a file that isn't a tarball.
      run: (host) => fetchRelease(`https://${host}/openbots-9.9.9.tgz`, { sha256: sha(releaseTarball), tmpRoot: dir("update") }).then(
        () => assert.fail("not a tarball"),
        (error) => {
          if (/sha256|HTTP|reach|answered/.test(error.message)) throw error;
        },
      ),
    },
  ];
}

describe("every OpenBots download, with its own default fetch", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-download-proxy-"));
  const paths = downloadPaths(root);
  let stub;
  const pageStubs = [];
  const pageProxies = {};
  let proxy;
  let realFetch;
  const direct = [];
  before(async () => {
    stub = await httpsStub(new Map(paths.flatMap((entry) => entry.files)));
    proxy = await startRecordingProxy({ route: () => ({ host: "127.0.0.1", port: stub.port }) });
    for (const [kind, page] of Object.entries(PAGES)) {
      const pageStub = await httpsStub(new Map(), { page });
      pageStubs.push(pageStub);
      pageProxies[kind] = await startRecordingProxy({ route: () => ({ host: "127.0.0.1", port: pageStub.port }) });
    }
    // What goes straight: the global fetch, answered from the stub's files (no DNS for *.downloads.test).
    realFetch = globalThis.fetch;
    const files = new Map(paths.flatMap((entry) => entry.files));
    globalThis.fetch = async (url) => {
      direct.push(String(url));
      const body = files.get(new URL(String(url)).pathname);
      return body === undefined ? new Response("no", { status: 404 }) : new Response(body, { status: 200, headers: { "content-length": String(body.length) } });
    };
  });
  after(async () => {
    globalThis.fetch = realFetch;
    await proxy.close();
    for (const pageProxy of Object.values(pageProxies)) await pageProxy.close();
    await stub.close();
    for (const pageStub of pageStubs) await pageStub.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  for (const entry of paths) {
    describe(entry.name, () => {
      it("goes through HTTPS_PROXY by itself (no NODE_USE_ENV_PROXY): one CONNECT to its host, nothing straight", async () => {
        proxy.seen.length = 0;
        direct.length = 0;
        await withEnv({ HTTPS_PROXY: proxy.url, NO_PROXY: "127.0.0.1,localhost,::1" }, () => entry.run(entry.host));
        assert.deepEqual([...new Set(proxy.seen.map((seen) => `${seen.kind} ${seen.target}`))], [`connect ${entry.host}:443`]);
        assert.ok(proxy.seen.every((seen) => seen.down > 0), "bytes came back through the tunnel");
        assert.deepEqual(direct, []);
      });

      it("goes straight when NO_PROXY names its host, and when no proxy is set", async () => {
        for (const vars of [{ HTTPS_PROXY: proxy.url, NO_PROXY: "127.0.0.1,localhost,.downloads.test" }, { https_proxy: proxy.url, no_proxy: entry.host }, {}]) {
          proxy.seen.length = 0;
          direct.length = 0;
          await withEnv(vars, () => entry.run(entry.host));
          assert.deepEqual(proxy.seen, [], JSON.stringify(vars));
          assert.ok(direct.length > 0 && direct.every((url) => new URL(url).host === entry.host), JSON.stringify(direct));
        }
      });

      for (const kind of Object.keys(PAGES)) {
        it(`fails its size or hash check when the proxy answers with its own page (${kind}), and says a proxy may be in the way`, async () => {
          const pageProxy = pageProxies[kind];
          pageProxy.seen.length = 0;
          const error = await withEnv({ HTTPS_PROXY: `http://alice:${SECRET}@127.0.0.1:${pageProxy.port}` }, () => entry.run(entry.host)).then(
            () => assert.fail("a proxy's page passed the checks"),
            (caught) => caught,
          );
          assert.match(error.message, /It came through the proxy in HTTPS_PROXY \(http:\/\/\*\*\*@127\.0\.0\.1:\d+\): a proxy may be in the way, answering with its own page instead of the file\./);
          assert.ok(!error.message.includes(SECRET), error.message);
          if (error instanceof InstallError) assert.equal(error.reason, "network", "the page is not a version: the first answer it reads");
          if (error instanceof BrowserInstallError) assert.equal(error.reason, "checksum");
          assert.ok(pageProxy.seen.length > 0);
        });
      }
    });
  }
});

describe("openbots update's release lookup on GitHub, with its own default fetch", () => {
  it("asks through HTTPS_PROXY (CONNECT github.com:443) and never straight", async () => {
    const stub = await httpsStub(new Map());
    const proxy = await startRecordingProxy({ route: () => ({ host: "127.0.0.1", port: stub.port }) });
    const realFetch = globalThis.fetch;
    const direct = [];
    globalThis.fetch = async (url) => (direct.push(String(url)), new Response("no", { status: 500 }));
    try {
      // The stub's certificate is not GitHub's: the lookup fails at TLS, after the proxy saw where it went.
      const error = await withEnv({ HTTPS_PROXY: `http://alice:${SECRET}@127.0.0.1:${proxy.port}` }, () => resolveOpenBotsRelease({ spec: "9.9.9", installed: "0.1.0", env: {} })).catch((caught) => caught);
      assert.match(error.message, /^couldn't reach github\.com for OpenBots 9\.9\.9's SHA256SUMS \(through the proxy http:\/\/\*\*\*@127\.0\.0\.1:\d+: .*\)/);
      assert.ok(!error.message.includes(SECRET));
      assert.deepEqual([...new Set(proxy.seen.map((seen) => seen.target))], ["github.com:443"]);
      assert.deepEqual(direct, []);
    } finally {
      globalThis.fetch = realFetch;
      await proxy.close();
      await stub.close();
    }
  });
});

describe("Claude Code's signed manifest, changed on the way through a proxy", () => {
  it("fails its signature check and says a proxy may be in the way", async () => {
    const manifest = Buffer.from(fs.readFileSync(path.join(FIXTURES, "gpg-vector.manifest.json"), "utf8").replace('"size":3', '"size":4'));
    const files = new Map([["/releases/stable", Buffer.from("9.9.9\n")], ["/releases/9.9.9/manifest.json", manifest], ["/releases/9.9.9/manifest.json.sig", fs.readFileSync(path.join(FIXTURES, "gpg-vector.manifest.json.sig"))]]);
    const stub = await httpsStub(files);
    const proxy = await startRecordingProxy({ route: () => ({ host: "127.0.0.1", port: stub.port }) });
    try {
      const signingKey = readSigningKey(fs.readFileSync(path.join(FIXTURES, "gpg-vector.key.asc"), "utf8"), { fingerprint: "59366DD24B817F54735AD2C31EA804D258D9B70D" });
      const error = await withEnv({ HTTPS_PROXY: proxy.url }, () => resolveClaude({ base: "https://claude.downloads.test/releases", platform: "linux-x64", signingKey })).catch((caught) => caught);
      assert.ok(error instanceof InstallError && error.reason === "signature", String(error));
      assert.match(error.message, /a proxy may be in the way/);
      assert.deepEqual([...new Set(proxy.seen.map((seen) => seen.target))], ["claude.downloads.test:443"]);
    } finally {
      await proxy.close();
      await stub.close();
    }
  });
});

describe("a proxy's page at a later step (the first answers were right)", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-download-proxy-later-"));
  after(() => fs.rmSync(root, { recursive: true, force: true }));
  const NOTE = /It came through the proxy in HTTPS_PROXY \(http:\/\/127\.0\.0\.1:\d+\): a proxy may be in the way/;

  /** Runs `run(proxyUrl)` with `files` served through a proxy that HTTPS_PROXY names; resolves the error it threw. */
  async function failure(files, run) {
    const stub = await httpsStub(new Map(files));
    const proxy = await startRecordingProxy({ route: () => ({ host: "127.0.0.1", port: stub.port }) });
    try {
      return await withEnv({ HTTPS_PROXY: proxy.url }, () => run(proxy.url)).then(
        () => assert.fail("a proxy's page passed the checks"),
        (error) => error,
      );
    } finally {
      await proxy.close();
      await stub.close();
    }
  }

  it("Executor's archive, after its SHA256SUMS passed: shorter, declared longer, streamed longer", async () => {
    const archive = Buffer.from("the pinned executor archive");
    const sums = Buffer.from(`${sha(archive)}  ./executor-1.2.3-linux-x64.tgz\n`);
    const want = { version: "1.2.3", key: "linux-x64", name: "executor-1.2.3-linux-x64.tgz", url: "https://executor.downloads.test/executor-1.2.3-linux-x64.tgz", sumsUrl: "https://executor.downloads.test/SHA256SUMS", sumsSha256: sha(sums), sha256: sha(archive), size: archive.length };
    for (const page of [PAGES.short.body, PAGES.long.body, { body: PAGES.long.body, declared: false }, Buffer.alloc(archive.length, 0x41)]) {
      const error = await failure([["/SHA256SUMS", sums], ["/executor-1.2.3-linux-x64.tgz", page]], async () => {
        await checkReleaseSums(want);
        return downloadExecutorArchive(want, path.join(fs.mkdtempSync(path.join(root, "executor-")), "executor.tgz"));
      });
      assert.match(error.message, NOTE);
    }
  });

  it("a Bot's browser: the pinned size, other bytes", async () => {
    const zip = Buffer.from("a pinned browser zip");
    const error = await failure([["/chrome.zip", Buffer.alloc(zip.length, 0x41)]], () =>
      installBrowser({ paths: { root: fs.mkdtempSync(path.join(root, "browser-")), t3Home: root }, release: { version: "1.0.0.0", platform: "linux64", url: "https://browser.downloads.test/chrome.zip", bytes: zip.length, sha256: sha(zip) } }),
    );
    assert.ok(error instanceof BrowserInstallError && error.reason === "checksum", String(error));
    assert.match(error.message, NOTE);
  });

  it("Claude Code's binary, after its signed manifest passed: other bytes, shorter, longer", async () => {
    const signingKey = readSigningKey(fs.readFileSync(path.join(FIXTURES, "gpg-vector.key.asc"), "utf8"), { fingerprint: "59366DD24B817F54735AD2C31EA804D258D9B70D" });
    const release = [["/releases/stable", Buffer.from("9.9.9\n")], ["/releases/9.9.9/manifest.json", fs.readFileSync(path.join(FIXTURES, "gpg-vector.manifest.json"))], ["/releases/9.9.9/manifest.json.sig", fs.readFileSync(path.join(FIXTURES, "gpg-vector.manifest.json.sig"))]];
    // The fixture manifest pins 3 bytes, sha256("abc").
    for (const binary of [Buffer.from("abd"), Buffer.from("ab"), Buffer.from("abcd")]) {
      const error = await failure([...release, ["/releases/9.9.9/linux-x64/claude", binary]], () =>
        installClaude({ cliDir: fs.mkdtempSync(path.join(root, "claude-")), base: "https://claude.downloads.test/releases", platform: "linux-x64", signingKey, probe: async () => null }),
      );
      assert.ok(error instanceof InstallError && error.reason === "checksum", String(error));
      assert.match(error.message, NOTE);
    }
  });

  it("openbots update: GitHub's SHA256SUMS answered with a page", async () => {
    // The stub's certificate stands in for GitHub's here (the name check off for this one fetch only).
    const error = await failure([[`/${RELEASE_REPO}/releases/download/v9.9.9/SHA256SUMS`, PAGES.short.body]], (proxyUrl) =>
      resolveOpenBotsRelease({ spec: "9.9.9", installed: "0.1.0", env: { HTTPS_PROXY: proxyUrl }, download: makeDownloadFetch({ env: { HTTPS_PROXY: proxyUrl }, agentOptions: { checkServerIdentity: () => undefined } }) }),
    );
    assert.match(error.message, /lists no openbots-9\.9\.9\.tgz/);
    assert.match(error.message, NOTE);
  });
});

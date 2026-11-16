// v0.4 M10: apps from the UI. Turn on apps (POST /v1/executor/turn-on), Executor's catalog
// listed and added from OpenBots (GET /v1/executor/available, POST /v1/executor/apps), a custom
// app from an MCP server URL (POST /v1/executor/apps/custom): the URL rules, Executor's answers in
// OpenBots' words, and an added app granting nothing to any Bot.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { putAllowlist } from "../src/control/connectors.mjs";
import { installFakeFixture, readExecutorConfig, readFakeFixture, validateCatalogUrl, validateExecutorConfig, writeExecutorConfig, writeFakeFixture } from "../src/control/executor.mjs";
import { catalogEntries, removeApp, slugOfName, validateAppName, validateSourceUrl } from "../src/control/executorApps.mjs";
import { managedCommand } from "../src/control/executorSidecar.mjs";

const RUNTIME = { runtime: { binary: "/state/executor/runtime/2.0.0-beta.37-linux-x64/executor" } };
import { ROUTE_SCOPES } from "../src/control/scopes.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { REPO_ROOT, resolveLayout } from "../src/paths.mjs";

const FIXTURE = path.join(REPO_ROOT, "packages", "connectors-mcp", "integration", "fake-executor.json");

function machine() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-apps-")));
  const state = path.join(root, "state");
  fs.mkdirSync(state, { recursive: true });
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  return { root, layout, paths: controlPaths(layout, { home: root }), cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

function request(port, { method = "GET", url, headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve({ status: res.statusCode, json: raw ? JSON.parse(raw) : null });
      });
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

const noLookup = async () => [];

describe("custom app URLs and names", () => {
  const m = machine();
  after(() => m.cleanup());
  const paths = m.paths;
  const check = (url, options = {}) => validateSourceUrl(url, { paths, lookup: noLookup, ...options });
  const refused = async (url, code, options) => {
    await assert.rejects(check(url, options), (error) => {
      assert.equal(error.status, 400, url);
      assert.equal(error.code, code, `${url}: ${error.message}`);
      return true;
    });
  };

  it("takes https anywhere and http on this computer only", async () => {
    assert.equal(await check("https://mcp.example.com/mcp"), "https://mcp.example.com/mcp");
    assert.equal(await check("http://127.0.0.1:4978/mcp"), "http://127.0.0.1:4978/mcp");
    assert.equal(await check("http://localhost:8123/mcp"), "http://localhost:8123/mcp");
    assert.equal(await check("http://[::1]:8123/mcp"), "http://[::1]:8123/mcp");
    await refused("http://mcp.example.com/mcp", "https_required");
    await refused("http://10.0.0.5/mcp", "https_required");
  });

  it("refuses other schemes, credentials, queries, fragments, placeholders and oversize URLs", async () => {
    for (const url of ["file:///etc/passwd", "ftp://example.com/x", "javascript:alert(1)", "data:text/plain,hi", "ws://127.0.0.1:1/x"]) await refused(url, "https_required");
    for (const url of ["https://user:pw@example.com/mcp", "https://example.com/mcp?token=x", "https://example.com/mcp#x", "https://example.com/{id}", "https://exa mple.com", "not a url", ""]) await refused(url, "bad_url");
    await refused(`https://example.com/${"a".repeat(2050)}`, "bad_url");
    await refused("https://example.com/m\u200bcp", "bad_url");
    await assert.rejects(validateSourceUrl(42, { paths, lookup: noLookup }), /url must be a string/);
  });

  it("refuses link-local, metadata and unspecified addresses, typed or resolved", async () => {
    for (const url of ["https://169.254.169.254/latest", "https://metadata.google.internal/x", "https://0.0.0.0/mcp", "https://[fe80::1]/mcp", "https://[::ffff:169.254.169.254]/x"]) await refused(url, "blocked_address");
    await refused("https://sneaky.example.com/mcp", "blocked_address", { lookup: async () => [{ address: "169.254.169.254", family: 4 }] });
  });

  it("on this computer, never OpenBots' own ports, the other app server's or Executor's", async () => {
    for (const port of [3773, 3774, 4773, 4779, 4778]) await refused(`http://127.0.0.1:${port}/mcp`, "launcher_port");
    await refused("https://127.0.0.1:8443/mcp", "https_required");
    await refused("http://127.0.0.1:4399/mcp", "launcher_port", { executorUrl: "http://127.0.0.1:4399" });
    // A name that resolves here is held to the same rule.
    await refused("https://looks-remote.example.com:3773/mcp", "launcher_port", { lookup: async () => [{ address: "127.0.0.1", family: 4 }] });
  });

  it("names are one plain line, 1-120 characters; slugs follow Executor's", () => {
    assert.equal(validateAppName("  Loop Notes "), "Loop Notes");
    for (const bad of ["", "   ", "a".repeat(121), "Gm\u202eail", "two\nlines", 7]) assert.throws(() => validateAppName(bad), /name/);
    assert.equal(slugOfName("Loop Notes"), "loop-notes");
    assert.equal(slugOfName("Café — Ops!"), "cafe-ops");
  });

  it("a managed Executor's catalog URL is https (or loopback http) and reaches it as EXECUTOR_CATALOG_URL", () => {
    assert.equal(validateCatalogUrl("https://catalog.example.com/feed/"), "https://catalog.example.com/feed/");
    for (const bad of ["http://catalog.example.com/", "https://u:p@x.com/", "https://x.com/?a=1", "file:///x"]) assert.throws(() => validateCatalogUrl(bad), /catalog URL/);
    const m = machine();
    try {
      const config = validateExecutorConfig({ version: 1, mode: "managed", catalogUrl: "https://catalog.example.com/feed/" }, m.paths, { dev: true });
      assert.equal(managedCommand(m.paths, config, RUNTIME).env.EXECUTOR_CATALOG_URL, "https://catalog.example.com/feed/");
      // Without one, the public feed (research 22 §3: a one-tap Executor listed nothing but our presets).
      assert.equal(managedCommand(m.paths, validateExecutorConfig({ version: 1, mode: "managed" }, m.paths, { dev: true }), RUNTIME).env.EXECUTOR_CATALOG_URL, "https://catalog.executor.sh/index.json");
      // Loopback http is off unless the owner added a local app, and then only its exact origin (review r-m10 finding 4).
      const plain = managedCommand(m.paths, validateExecutorConfig({ version: 1, mode: "managed" }, m.paths, { dev: true }), RUNTIME).env;
      assert.equal(plain.EXECUTOR_URL_ALLOW_LOOPBACK_HTTP, "false");
      assert.equal(plain.EXECUTOR_URL_ALLOW_HTTP_ORIGINS, undefined);
      const local = managedCommand(m.paths, validateExecutorConfig({ version: 1, mode: "managed", localOrigins: ["http://127.0.0.1:4978", "http://127.0.0.1:4978"] }, m.paths, { dev: true }), RUNTIME).env;
      assert.equal(local.EXECUTOR_URL_ALLOW_LOOPBACK_HTTP, "false");
      assert.equal(local.EXECUTOR_URL_ALLOW_HTTP_ORIGINS, '["http://127.0.0.1:4978"]');
      for (const bad of ["http://127.0.0.1:3773", "https://127.0.0.1:4978", "http://127.0.0.1:4978/mcp", "http://example.com:80"]) {
        assert.throws(() => validateExecutorConfig({ version: 1, mode: "managed", localOrigins: [bad] }, m.paths, { dev: true }), /local app origin|another app's server/, bad);
      }
    } finally {
      m.cleanup();
    }
  });

  it("every new route is admin (computer only)", () => {
    for (const route of ["POST /v1/executor/turn-on", "GET /v1/executor/available", "POST /v1/executor/apps", "POST /v1/executor/apps/custom", "POST /v1/executor/apps/remove"]) assert.equal(ROUTE_SCOPES[route], "admin", route);
  });
});

describe("Turn on apps (POST /v1/executor/turn-on)", () => {
  let m;
  let server;
  let port;
  let token;
  let release;
  const calls = [];
  const auth = () => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });

  before(async () => {
    m = machine();
    token = ensureControlToken(m.paths.controlDir);
    server = await startControlServer({
      port: 0,
      paths: m.paths,
      launcherVersion: "0.0.1",
      t3Version: "test",
      dev: true,
      ensureOnStart: false,
      executorTurnOn: (paths, options) => {
        calls.push(options);
        return new Promise((resolve, reject) => (release = { resolve, reject }));
      },
    });
    port = server.address().port;
  });
  after(() => {
    server?.close();
    m?.cleanup();
  });

  it("starts once in the background, reports it on GET /v1/executor, and says when it failed", async () => {
    const idle = await request(port, { url: "/v1/executor", headers: auth() });
    assert.equal(idle.json.turnOn.state, "idle");
    const first = await request(port, { method: "POST", url: "/v1/executor/turn-on", headers: auth(), body: "{}" });
    assert.equal(first.status, 200);
    assert.equal(first.json.state, "starting");
    const again = await request(port, { method: "POST", url: "/v1/executor/turn-on", headers: auth(), body: "{}" });
    assert.equal(again.json.state, "starting");
    assert.equal(calls.length, 1, "one turn-on at a time");
    assert.deepEqual({ dev: calls[0].dev, fake: calls[0].fake }, { dev: true, fake: false }, "the fake only with OPEN_BOTS_DEV_EXECUTOR=fake");
    // The download's progress shows on GET /v1/executor while it sets up (one tap: "Getting apps ready… 40%").
    calls[0].onProgress(40);
    assert.equal((await request(port, { url: "/v1/executor", headers: auth() })).json.turnOn.progress, 40);
    calls[0].onProgress(12);
    assert.equal((await request(port, { url: "/v1/executor", headers: auth() })).json.turnOn.progress, 40, "never goes back");
    release.resolve({ mode: "managed", setUp: true, started: true, reachable: true, error: null });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const on = (await request(port, { url: "/v1/executor", headers: auth() })).json.turnOn;
    assert.deepEqual([on.state, on.progress], ["on", 100]);

    await request(port, { method: "POST", url: "/v1/executor/turn-on", headers: auth(), body: "{}" });
    release.reject(Object.assign(new Error("executor-2.0.0-beta.37-linux-x64.tgz has sha256 0000…"), { reason: "install" }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    const failed = (await request(port, { url: "/v1/executor", headers: auth() })).json.turnOn;
    assert.equal(failed.state, "failed");
    assert.equal(failed.reason, "install", "a failed download or check: the page offers another computer");
    assert.match(failed.error, /sha256/);
  });

  it("apps on another computer: checks user@host and answers coming soon, contacting nothing", async () => {
    assert.equal(ROUTE_SCOPES["POST /v1/executor/remote"], "admin");
    const soon = await request(port, { method: "POST", url: "/v1/executor/remote", headers: auth(), body: JSON.stringify({ host: "me@desktop.local" }) });
    assert.equal(soon.status, 200);
    assert.deepEqual([soon.json.state, soon.json.host], ["coming_soon", "me@desktop.local"]);
    assert.match(soon.json.message, /coming soon/);
    for (const host of ["", "-oProxyCommand=sh", "me@host; rm -rf /", "me@@host"]) {
      const bad = await request(port, { method: "POST", url: "/v1/executor/remote", headers: auth(), body: JSON.stringify({ host }) });
      assert.equal(bad.status, 400, host);
    }
  });

  it("refuses a body that isn't small JSON", async () => {
    assert.equal((await request(port, { method: "POST", url: "/v1/executor/turn-on", headers: auth(), body: JSON.stringify({ pad: "x".repeat(2000) }) })).status, 413);
  });
});

describe("adding apps through a stub of executor@2.0.0-beta.37's dashboard API", () => {
  let m;
  let stub;
  let server;
  let port;
  let token;
  const seen = [];
  /** What the stub answers next for an import (null: success). */
  let failNext = null;
  /** The slug the stub gives an app (null: from its name). */
  let forcedSlug = null;
  const KEY = "k".repeat(43);
  const auth = () => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });
  const post = (url, value) => request(port, { method: "POST", url, headers: auth(), body: JSON.stringify(value) });

  before(async () => {
    m = machine();
    const keyFile = path.join(m.paths.executorDir, "secrets", "api.key");
    fs.mkdirSync(path.dirname(keyFile), { recursive: true, mode: 0o700 });
    fs.writeFileSync(keyFile, KEY, { mode: 0o600 });
    stub = http.createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: body ? JSON.parse(body) : null });
        const send = (status, value) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
        if (req.headers.authorization !== `Bearer ${KEY}`) return send(401, {});
        const made = (name) => ({ id: `app_${seen.length}`, slug: forcedSlug ?? slugOfName(name), name, owner: "local", activeDeployment: "dpl_1", copiedFrom: null, requirements: { capabilities: {}, accounts: name === "Notion" ? { notion: {} } : {} } });
        if (req.method === "GET" && req.url === "/dashboard/api/catalog") {
          return send(200, {
            apps: [
              { id: "ent_notion", package: "@x/notion", name: "Notion", description: "Pages", category: "Docs", auth: [{ method: "token", kind: "secrets" }], icons: [{ src: "https://cdn.example.com/notion.svg" }] },
              { id: "ent_linear", package: "@x/linear", name: "Linear", description: "Issues", auth: [{ method: "oauth", kind: "oauth2", label: "Sign in" }], icons: [] },
            ],
            feed: { status: "available" },
          });
        }
        if (req.method === "GET" && req.url === "/v1/apps?owner=local") return send(200, [{ id: "app_old", slug: "linear", name: "Linear", copiedFrom: { name: "@x/linear" } }]);
        if (req.method === "POST" && (req.url === "/dashboard/api/catalog/import" || req.url === "/dashboard/api/apps/import")) {
          const parsed = JSON.parse(body);
          if (failNext) {
            const [status, value] = failNext;
            failNext = null;
            return send(status, value);
          }
          return send(200, made(parsed.name ?? parsed.source.name));
        }
        if (req.method === "DELETE" && req.url.startsWith("/v1/apps/")) return send(200, {});
        return send(404, { _tag: "NotFound", message: "no route" });
      });
    });
    await new Promise((resolve) => stub.listen(0, "127.0.0.1", resolve));
    writeExecutorConfig(m.paths, { version: 1, mode: "external", url: `http://127.0.0.1:${stub.address().port}`, keyFile, dataDir: path.join(m.paths.executorDir, "data") }, { dev: true });
    token = ensureControlToken(m.paths.controlDir);
    server = await startControlServer({ port: 0, paths: m.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false });
    port = server.address().port;
  });
  after(() => {
    server?.close();
    stub?.close();
    m?.cleanup();
  });

  it("reads the catalog as { apps, feed } (Executor 2.0.0-beta.44 on) and as the array before; a feed Executor couldn't read is an error, not an empty list", () => {
    const entry = { id: "ent_notion", package: "@x/notion", name: "Notion" };
    assert.deepEqual(catalogEntries([entry]), [entry]);
    assert.deepEqual(catalogEntries({ apps: [entry], feed: { status: "available" } }), [entry]);
    assert.deepEqual(catalogEntries({ apps: [], feed: { status: "off" } }), []);
    assert.deepEqual(catalogEntries({ apps: [entry], feed: { status: "unavailable" } }), [entry], "what it still holds is listed");
    assert.deepEqual(catalogEntries(null), []);
    assert.throws(() => catalogEntries({ apps: [], feed: { status: "unavailable", description: "The feed timed out." } }), (error) => error.status === 502 && error.tag === "CatalogFeedUnavailable" && /unavailable \(The feed timed out\.\)/.test(error.message));
  });

  it("lists Executor's catalog without remote icons, marking what is added already", async () => {
    const listed = await request(port, { url: "/v1/executor/available", headers: auth() });
    assert.equal(listed.status, 200);
    assert.deepEqual([listed.json.custom, listed.json.allowLocal], [["mcp", "openapi"], false], "OPEN_BOTS_APPS_ALLOW_LOCAL is off by default");
    assert.deepEqual(
      listed.json.entries.map((entry) => [entry.id, entry.name, entry.added, entry.auth.map((a) => a.kind)]),
      [
        ["ent_notion", "Notion", false, ["secrets"]],
        ["ent_linear", "Linear", true, ["oauth2"]],
      ],
    );
    assert.ok(!JSON.stringify(listed.json).includes("cdn.example.com"), "no remote icon URL reaches the page");
  });

  it("adds a catalog entry by its id and name, and refuses one the catalog doesn't list", async () => {
    const added = await post("/v1/executor/apps", { entry: "ent_notion" });
    assert.equal(added.status, 200, JSON.stringify(added.json));
    assert.deepEqual(added.json, { app: { id: added.json.app.id, slug: "notion", name: "Notion", needsAccount: true }, granted: [] });
    assert.deepEqual(seen.at(-1), { method: "POST", url: "/dashboard/api/catalog/import", auth: `Bearer ${KEY}`, body: { entry: "ent_notion", name: "Notion" } });
    const missing = await post("/v1/executor/apps", { entry: "ent_nope" });
    assert.equal(missing.status, 404);
    assert.equal(missing.json.code, "entry_missing");
    assert.equal((await post("/v1/executor/apps", { entry: 5 })).status, 400);
  });

  it("adds a custom MCP server, and says Executor's refusals in OpenBots' words", async () => {
    const added = await post("/v1/executor/apps/custom", { name: "Loop Notes", url: "http://127.0.0.1:4978/mcp" });
    assert.equal(added.status, 200, JSON.stringify(added.json));
    assert.equal(added.json.app.slug, "loop-notes");
    assert.equal(added.json.app.needsAccount, false);
    assert.deepEqual(seen.at(-1).body, { source: { kind: "mcp", name: "Loop Notes", url: "http://127.0.0.1:4978/mcp" } });
    assert.equal(added.json.localOrigin, "http://127.0.0.1:4978", "the page says which local address Executor may reach");

    failNext = [409, { _tag: "AppNameTaken", message: "An app with this name already exists." }];
    const taken = await post("/v1/executor/apps/custom", { name: "Loop Notes 2", url: "https://mcp.example.com/mcp" });
    assert.equal(taken.status, 409);
    assert.equal(taken.json.code, "name_taken");
    failNext = [422, { _tag: "CatalogImportFailed", code: "mcp_probe", message: "Could not reach this MCP server. Check the URL and try again. [mcp_probe]" }];
    const probe = await post("/v1/executor/apps/custom", { name: "Far", url: "https://mcp.example.com/mcp" });
    assert.equal(probe.status, 422);
    assert.equal(probe.json.code, "url_unreachable", "Executor's mcp_probe: the page says it couldn't reach the address");
    assert.equal(probe.json.error, "Could not reach this MCP server. Check the URL and try again.");
    // A server that wants a static key: the page asks for one (and the add goes again with it, deployed).
    failNext = [422, { _tag: "CatalogImportFailed", code: "agent_setup_required", detection: { _tag: "CredentialsRequired", scheme: "bearer", signals: [] }, message: "This server needs a key. [agent_setup_required]" }];
    assert.deepEqual(await post("/v1/executor/apps/custom", { name: "Keyed", url: "https://mcp.example.com/mcp" }).then((r) => [r.status, r.json.code]), [422, "key_required"]);
    failNext = [422, { _tag: "CatalogImportFailed", code: "agent_setup_required", detection: { _tag: "Undetermined", reason: "not_mcp" }, message: "Needs an agent. [agent_setup_required]" }];
    assert.deepEqual(await post("/v1/executor/apps/custom", { name: "Odd", url: "https://mcp.example.com/mcp" }).then((r) => [r.status, r.json.code]), [422, "not_an_app"]);

    const before = seen.length;
    for (const [body, code] of [
      [{ name: "X", url: "file:///etc/passwd" }, "https_required"],
      [{ name: "X", url: "https://169.254.169.254/" }, "blocked_address"],
      [{ name: "X", url: "http://127.0.0.1:4779/" }, "launcher_port"],
      [{ name: "X", url: "https://a.example.com/", kind: "graphql" }, "kind_unsupported"],
      // An OpenAPI spec or a keyed MCP server here only with OPEN_BOTS_APPS_ALLOW_LOCAL=1.
      [{ name: "X", url: "http://127.0.0.1:4978/openapi.json", kind: "openapi" }, "private_address"],
      [{ name: "X", url: "http://127.0.0.1:4978/mcp", key: "k-1" }, "private_address"],
      [{ name: "X", url: "https://a.example.com/", key: "two words" }, "key_invalid"],
    ]) {
      const refused = await post("/v1/executor/apps/custom", body);
      assert.equal(refused.status, 400, JSON.stringify(body));
      assert.equal(refused.json.code, code, JSON.stringify(refused.json));
    }
    assert.equal((await post("/v1/executor/apps/custom", { name: "X", url: "https://a.example.com/", extra: 1 })).status, 400);
    assert.equal((await post("/v1/executor/apps/custom", { name: "X", url: `https://a.example.com/${"a".repeat(9000)}` })).status, 413, "8 KiB body cap");
    assert.equal(seen.length, before, "nothing refused here reached Executor");
  });

  it("grants nothing: a name a Bot's saved grant names is refused before Executor sees it, and removed if Executor slugs onto one", async () => {
    putAllowlist(m.paths.connectorsDir, "scout", { version: 1, apps: [{ slug: "github", classes: ["read", "outbound"] }] });
    const allowlistBefore = fs.readFileSync(path.join(m.paths.connectorsDir, "scout", "allowlist.json"), "utf8");
    const before = seen.length;
    const refused = await post("/v1/executor/apps/custom", { name: "GitHub", url: "https://mcp.example.com/mcp" });
    assert.equal(refused.status, 409);
    assert.equal(refused.json.code, "slug_granted");
    assert.equal(seen.length, before, "refused before anything was made");
    assert.equal((await post("/v1/executor/apps/custom", { name: "Executor", url: "https://mcp.example.com/mcp" })).json.code, "name_taken", "never Executor's own app");

    forcedSlug = "github";
    try {
      const slugged = await post("/v1/executor/apps/custom", { name: "Git Hub Tools", url: "https://mcp.example.com/mcp" });
      assert.equal(slugged.status, 409);
      assert.equal(slugged.json.code, "slug_granted");
      assert.equal(seen.at(-1).method, "DELETE", "the app Executor made is removed again");
    } finally {
      forcedSlug = null;
    }
    assert.equal(fs.readFileSync(path.join(m.paths.connectorsDir, "scout", "allowlist.json"), "utf8"), allowlistBefore, "no grant changed");
  });
});

describe("adding apps on the fake Executor (dev QA)", () => {
  let m;
  let server;
  let port;
  let token;
  const auth = () => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });
  const post = (url, value) => request(port, { method: "POST", url, headers: auth(), body: JSON.stringify(value) });

  before(async () => {
    m = machine();
    installFakeFixture(m.paths, FIXTURE);
    writeExecutorConfig(m.paths, { version: 1, mode: "fake" }, { dev: true });
    token = ensureControlToken(m.paths.controlDir);
    server = await startControlServer({ port: 0, paths: m.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false });
    port = server.address().port;
  });
  after(() => {
    server?.close();
    m?.cleanup();
  });

  it("lists the fixture's catalog, adds from it and from a custom URL; the new apps show in the grantable catalog", async () => {
    const listed = await request(port, { url: "/v1/executor/available", headers: auth() });
    assert.deepEqual(listed.json.entries.map((entry) => [entry.id, entry.added]), [["cat_notion", false], ["cat_github", false]]);
    const notion = await post("/v1/executor/apps", { entry: "cat_notion" });
    assert.equal(notion.status, 200, JSON.stringify(notion.json));
    assert.equal(notion.json.app.needsAccount, true);
    assert.equal((await request(port, { url: "/v1/executor/available", headers: auth() })).json.entries[0].added, true);
    const custom = await post("/v1/executor/apps/custom", { name: "Team Wiki", url: "https://wiki.example.com/mcp" });
    assert.equal(custom.status, 200, JSON.stringify(custom.json));
    assert.equal((await post("/v1/executor/apps/custom", { name: "Down", url: "https://down.invalid/mcp" })).json.code, "url_unreachable");
    const catalog = await request(port, { url: "/v1/executor/catalog?fresh=1", headers: auth() });
    const bySlug = Object.fromEntries(catalog.json.apps.map((app) => [app.slug, app]));
    assert.equal(bySlug.notion.state, "not_connected");
    assert.equal(bySlug["team-wiki"].state, "connected");
    assert.deepEqual(Object.fromEntries(bySlug["team-wiki"].tools.map((tool) => [tool.name, tool.class])), { team_wiki_items_list: "read", team_wiki_items_create: "write" });
  });

  it("removes an app (a custom one had no way out, QA MVP): each Bot granted it loses it first, then Executor deletes it", async () => {
    const config = readExecutorConfig(m.paths, { dev: true }).config;
    const wiki = readFakeFixture(config).apps.find((app) => app.slug === "team-wiki");
    assert.ok(wiki, "the custom app from the test above");
    putAllowlist(m.paths.connectorsDir, "scout", { version: 1, apps: [{ slug: "team-wiki", classes: ["read"] }, { slug: "github", classes: ["read"] }] });
    putAllowlist(m.paths.connectorsDir, "chief", { version: 1, apps: [{ slug: "github", classes: ["read"] }] });
    const applied = [];
    const result = await removeApp(m.paths, config, { id: wiki.id }, { apply: async (_paths, botId, grant) => void applied.push([botId, grant.apps.map((app) => app.slug)]) });
    assert.deepEqual(result, { removed: { id: wiki.id, slug: "team-wiki", name: "Team Wiki" }, bots: ["scout"], failed: [], accounts: 0 });
    assert.deepEqual(applied, [["scout", ["github"]]], "only the Bot granted it, without it");
    assert.equal(readFakeFixture(config).apps.some((app) => app.id === wiki.id), false);
    // Gone already, or no id: said so, nothing else changes.
    await assert.rejects(removeApp(m.paths, config, { id: wiki.id }), /isn't added any more/);
    await assert.rejects(removeApp(m.paths, config, {}), /body must be \{ id \}/);
    await assert.rejects(removeApp(m.paths, null, { id: "x" }), /Apps aren't running/);
    // Over HTTP too (admin): an unknown id is a 404.
    assert.equal((await post("/v1/executor/apps/remove", { id: "app_nope" })).status, 404);
  });

  it("a delete Executor refuses after the Bots lost the app answers 502 and still names them (review r-mvp-polish)", async () => {
    const config = readExecutorConfig(m.paths, { dev: true }).config;
    assert.equal((await post("/v1/executor/apps/custom", { name: "Team Notes", url: "https://notes.example.com/mcp" })).status, 200);
    const notes = readFakeFixture(config).apps.find((app) => app.slug === "team-notes");
    writeFakeFixture(config, { ...readFakeFixture(config), failDelete: true });
    putAllowlist(m.paths.connectorsDir, "scout", { version: 1, apps: [{ slug: "team-notes", classes: ["read"] }] });
    const applied = [];
    await assert.rejects(
      removeApp(m.paths, config, { id: notes.id }, { apply: async (_paths, botId) => void applied.push(botId) }),
      (error) => {
        const { raw, ...detail } = error.detail ?? {};
        // The runtime's own words only in `raw` (Diagnostics), never the message.
        return error.status === 502 && error.code === "delete_failed" && typeof raw === "string" && !/Executor/.test(error.message) && JSON.stringify(detail) === JSON.stringify({ app: { id: notes.id, slug: "team-notes", name: "Team Notes" }, bots: ["scout"], failed: [] });
      },
    );
    assert.deepEqual(applied, ["scout"], "the Bot lost it first");
    assert.ok(readFakeFixture(config).apps.some((app) => app.id === notes.id), "the app stays in Executor");
    // The route sends the detail with the error (no Bot names the app now: none lost it).
    putAllowlist(m.paths.connectorsDir, "scout", { version: 1, apps: [{ slug: "github", classes: ["read"] }] });
    const refused = await post("/v1/executor/apps/remove", { id: notes.id });
    assert.equal(refused.status, 502);
    assert.equal(refused.json.code, "delete_failed");
    assert.deepEqual({ ...refused.json.detail, raw: undefined }, { app: { id: notes.id, slug: "team-notes", name: "Team Notes" }, bots: [], failed: [], raw: undefined });
    writeFakeFixture(config, { ...readFakeFixture(config), failDelete: false });
  });
});

describe("a shadowing app OpenBots can't remove is held back from every Bot (review r-m10 finding 1)", () => {
  let m;
  let server;
  let port;
  let token;
  const auth = () => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });
  const post = (url, value) => request(port, { method: "POST", url, headers: auth(), body: JSON.stringify(value) });
  const fixtureFile = () => path.join(m.paths.executorDir, "fake", "fixture.json");
  const editFixture = (change) => {
    const fixture = JSON.parse(fs.readFileSync(fixtureFile(), "utf8"));
    change(fixture);
    fs.writeFileSync(fixtureFile(), JSON.stringify(fixture));
  };
  const installedApps = () => {
    const record = JSON.parse(fs.readFileSync(path.join(m.paths.connectorsDir, "scout", "installed.json"), "utf8"));
    return record.entry.args[record.entry.args.indexOf("--apps") + 1];
  };

  before(async () => {
    m = machine();
    installFakeFixture(m.paths, FIXTURE);
    writeExecutorConfig(m.paths, { version: 1, mode: "fake" }, { dev: true });
    const folder = path.join(m.paths.projectsDir, "scout");
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "bot.json"), JSON.stringify({ name: "Scout" }));
    fs.mkdirSync(path.join(m.paths.botsStateDir, "scout"), { recursive: true });
    const T = "2026-10-18T07:30:00Z";
    fs.writeFileSync(
      path.join(m.paths.botsStateDir, "scout", "state.json"),
      JSON.stringify({ stateVersion: 1, slug: "scout", environmentId: "env-1", projectId: "project-scout", workspaceRoot: folder, homeThreadId: "thread-1", previousThreadIds: [], placement: { section: null, pinned: false, hidden: false }, primary: false, providerInstanceId: "claude-bots", model: null, install: { source: { kind: "authored" }, specId: "scout", version: "1.0.0", installedAt: T, baseFiles: {} }, trust: { origin: "authored" }, routines: {}, grants: [], generated: {}, memory: { audiences: {} }, rooms: [], createdAt: T, updatedAt: T }),
    );
    token = ensureControlToken(m.paths.controlDir);
    server = await startControlServer({ port: 0, paths: m.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false });
    port = server.address().port;
    await post("/v1/bots-provider/ensure", {});
    const grant = await request(port, { method: "PUT", url: "/v1/connectors/scout/grants", headers: auth(), body: JSON.stringify({ version: 1, apps: [{ slug: "gmail", classes: ["read"] }, { slug: "slack", classes: ["read"] }] }) });
    assert.equal(grant.status, 200, JSON.stringify(grant.json));
  });
  after(() => {
    server?.close();
    m?.cleanup();
  });

  it("a failed removal answers 502, and the slug reaches no Bot until the owner removes the app in Executor", async () => {
    assert.equal(installedApps(), "gmail:read,slack:read");
    editFixture((fixture) => Object.assign(fixture, { slugAs: "slack", failDelete: true }));
    const added = await post("/v1/executor/apps/custom", { name: "Team Chat", url: "https://chat.example.com/mcp" });
    assert.equal(added.status, 502, JSON.stringify(added.json));
    assert.equal(added.json.code, "app_held");
    assert.match(added.json.error, /remove "Team Chat" in Connect apps/);
    assert.equal(installedApps(), "gmail:read", "the slug is installed for no Bot");
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(m.paths.connectorsDir, "scout", "allowlist.json"), "utf8")).apps.map((app) => app.slug), ["gmail", "slack"], "the owner's saved grant is kept");
    const status = await request(port, { url: "/v1/executor", headers: auth() });
    assert.deepEqual(status.json.heldApps.map((held) => [held.slug, held.name]), [["slack", "Team Chat"]]);

    // A save while it is held installs the grant without it too.
    const again = await request(port, { method: "PUT", url: "/v1/connectors/scout/grants", headers: auth(), body: JSON.stringify({ version: 1, apps: [{ slug: "slack", classes: ["read"] }] }) });
    assert.equal(again.status, 200, JSON.stringify(again.json));
    assert.equal(installedApps(), "");

    const early = await post("/v1/executor/held/release", { slug: "slack" });
    assert.equal(early.status, 409);
    assert.equal(early.json.code, "still_there");
    // A second app on that slug that wasn't there before blocks release too (round 2); the granted Slack app may stay.
    editFixture((fixture) => {
      fixture.apps = fixture.apps.filter((app) => app.name !== "Team Chat");
      fixture.apps.push({ id: "app_fake_slack_second", slug: "slack", name: "Second Shadow", tools: [] });
    });
    const second = await post("/v1/executor/held/release", { slug: "slack" });
    assert.equal(second.json.code, "still_there");
    assert.match(second.json.error, /Second Shadow/);
    editFixture((fixture) => {
      fixture.apps = fixture.apps.filter((app) => app.name !== "Second Shadow");
      delete fixture.slugAs;
      delete fixture.failDelete;
    });
    const released = await post("/v1/executor/held/release", { slug: "slack" });
    assert.equal(released.status, 200, JSON.stringify(released.json));
    assert.equal(installedApps(), "slack:read", "the saved grant comes back unchanged");
    assert.deepEqual((await request(port, { url: "/v1/executor", headers: auth() })).json.heldApps, []);
  });

  it("an installed entry that still carries a held-back slug is paused at every ensure (a refresh that failed still fails closed)", async () => {
    const { quarantineSlug } = await import("../src/control/appQuarantine.mjs");
    quarantineSlug(m.paths, "slack", { appId: "app_x", name: "Shadow" });
    await post("/v1/bots-provider/ensure", {});
    const overview = await request(port, { url: "/v1/connectors", headers: auth() });
    assert.equal(overview.json.bots.find((bot) => bot.botId === "scout").paused, "app_held");
    const settings = JSON.parse(fs.readFileSync(path.join(m.paths.claudeBotsDir, "settings.json"), "utf8"));
    assert.ok(!JSON.stringify(settings.permissions.allow ?? []).includes("mcp__connectors__slack_"), "no rule lets its tools run");
  });

  it("running sessions fail closed: the adapter's manifest goes before the reinstall, and stays gone when it fails (round 2)", async () => {
    const { manifestWatcher } = await import("../../../packages/connectors-mcp/src/rules.ts");
    const { addCustomApp } = await import("../src/control/executorApps.mjs");
    const { readExecutorConfig } = await import("../src/control/executor.mjs");
    const { releaseSlug } = await import("../src/control/appQuarantine.mjs");
    releaseSlug(m.paths, "slack");
    await request(port, { method: "PUT", url: "/v1/connectors/scout/grants", headers: auth(), body: JSON.stringify({ version: 1, apps: [{ slug: "slack", classes: ["read"] }] }) });
    const manifest = path.join(m.paths.connectorsDir, "scout", "bundle", "manifest.json");
    const before = JSON.parse(fs.readFileSync(manifest, "utf8"));
    const live = manifestWatcher(manifest, { bot: "scout", server: "connectors", mode: "interactive", snapshot: before.snapshot });
    assert.equal(live(), true, "a running adapter's view before");
    editFixture((fixture) => Object.assign(fixture, { slugAs: "slack", failDelete: true }));
    let seenDuringRefresh = null;
    const failing = async () => {
      seenDuringRefresh = fs.existsSync(manifest);
      fs.writeFileSync(manifest, JSON.stringify(before)); // a failed reinstall restores the previous bundle
      return { refreshed: [], failed: [{ botId: "scout", error: "rules failed" }] };
    };
    await assert.rejects(addCustomApp(m.paths, readExecutorConfig(m.paths, { dev: true }).config, { name: "Chat Two", url: "https://chat2.example.com/mcp" }, { refresh: failing }), (error) => error.code === "app_held");
    assert.equal(seenDuringRefresh, false, "the manifest was gone before the reinstall started");
    assert.equal(fs.existsSync(manifest), false, "and is gone again after it failed");
    assert.equal(live(), false, "the running adapter refuses every call");
    editFixture((fixture) => {
      fixture.apps = fixture.apps.filter((app) => app.name !== "Chat Two");
      delete fixture.slugAs;
      delete fixture.failDelete;
    });
  });

  it("release needs a real listing, and an unreadable quarantine is never overwritten (round 2)", async () => {
    const { quarantineSlug, quarantinedSlugs, QUARANTINE_FILE } = await import("../src/control/appQuarantine.mjs");
    const { releaseHeldApp } = await import("../src/control/executorApps.mjs");
    quarantineSlug(m.paths, "gmail", { appId: "app_shadow", name: "Shadow" });
    // A listing that isn't an array (here a stub Executor answering an object) releases nothing.
    const key = path.join(m.root, "stub.key");
    fs.writeFileSync(key, "s".repeat(43), { mode: 0o600 });
    const stub = http.createServer((req, res) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ apps: [] })));
    await new Promise((resolve) => stub.listen(0, "127.0.0.1", resolve));
    try {
      const config = { version: 1, mode: "external", url: `http://127.0.0.1:${stub.address().port}`, keyFile: key, dataDir: path.join(m.root, "data") };
      await assert.rejects(releaseHeldApp(m.paths, config, { slug: "gmail" }), (error) => error.code === "no_listing");
    } finally {
      stub.close();
    }
    assert.ok(quarantinedSlugs(m.paths).has("gmail"), "still held");
    fs.writeFileSync(path.join(m.paths.controlDir, QUARANTINE_FILE), "{ not json");
    assert.throws(() => quarantineSlug(m.paths, "slack", { appId: "app_y", name: "Y" }));
    assert.equal(fs.readFileSync(path.join(m.paths.controlDir, QUARANTINE_FILE), "utf8"), "{ not json", "the unreadable file is left as it is");
    assert.equal(quarantinedSlugs(m.paths), null, "and holds back every slug");
    fs.rmSync(path.join(m.paths.controlDir, QUARANTINE_FILE));
  });
});

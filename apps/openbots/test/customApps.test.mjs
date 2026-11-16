// "Add your own API": a custom app from an OpenAPI spec URL or an MCP server URL with its key
// (POST /v1/executor/apps/custom with `kind`/`key`). The pure pieces (the key, the spec's facts,
// the source each variant deploys, the address rules), the spec's one pinned GET against a local
// server, and the route end to end against the fake Executor over HTTP: what reached it, the
// answer, rollback, removal with the app's keys, and the key never leaving.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { startFakeExecutorHttp } from "../../../scripts/qa/fake-executor-http.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { APPS_FRAMEWORK, appFiles, checkRemoteUrl, CUSTOM_APPS_FILE, fetchSpec, MCP_SDK, parseKey, scrubKey, specFacts } from "../src/control/customApps.mjs";
import { installFakeFixture, readExecutorConfig, readFakeFixture, writeExecutorConfig } from "../src/control/executor.mjs";
import { parseCustomRequest } from "../src/control/executorApps.mjs";
import { GuardError } from "../src/control/fsguard.mjs";
import { ROUTE_SCOPES } from "../src/control/scopes.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { REPO_ROOT, resolveLayout } from "../src/paths.mjs";

const EXECUTOR_KEY = "e".repeat(43);
const API_KEY = "notes-key-7f3a9c1e5b2d";
const MCP_KEY = "mcp-key-41d09b7c";

const NOTES = {
  openapi: "3.0.3",
  info: { title: "Team Notes", version: "1" },
  servers: [{ url: "/api" }],
  components: { securitySchemes: { notesKey: { type: "apiKey", in: "header", name: "X-Notes-Key" } } },
  security: [{ notesKey: [] }],
  paths: {
    "/notes": { get: { operationId: "listNotes", tags: ["notes"], summary: "List notes" }, post: { operationId: "createNote", tags: ["notes"] } },
    "/notes/{id}": { delete: { operationId: "deleteNote", tags: ["notes"] } },
  },
};
const PUBLIC = { openapi: "3.1.0", info: { title: "Weather", version: "1" }, paths: { "/forecast": { get: { operationId: "forecast" } } } };
const SPECS = {
  "/notes.json": NOTES,
  "/public.json": PUBLIC,
  "/build.json": { ...PUBLIC, info: { title: "BUILD_FAIL", version: "1" } },
  "/swagger.json": { swagger: "2.0", info: { title: "Old", version: "1" }, paths: { "/x": { get: {} } } },
  "/empty.json": { openapi: "3.0.0", info: { title: "Empty", version: "1" }, paths: {} },
};

function machine() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-custom-")));
  const state = path.join(root, "state");
  fs.mkdirSync(state, { recursive: true });
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  return { root, paths: controlPaths(layout, { home: root }), cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

/** A small API host: the specs above, a redirect, YAML, a spec over 4 MiB; every request it saw. */
async function specServer() {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push({ url: req.url, headers: req.headers });
    if (SPECS[req.url]) return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(SPECS[req.url]));
    if (req.url === "/moved.json") return void res.writeHead(302, { location: "/notes.json" }).end();
    if (req.url === "/spec.yaml") return void res.writeHead(200, { "content-type": "application/yaml" }).end("openapi: 3.0.0\npaths: {}\n");
    if (req.url === "/huge.json") return void res.writeHead(200, { "content-type": "application/json" }).end(`{"pad":"${"x".repeat(5 * 1024 * 1024)}"}`);
    res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, seen, close: () => new Promise((resolve) => server.close(resolve)) };
}

const lookupOf = (table) => async (host) => {
  if (!(host in table)) throw Object.assign(new Error("not found"), { code: "ENOTFOUND" });
  return table[host].map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
};

const refusedWith = (code, reason) => (error) => {
  assert.ok(error instanceof GuardError, String(error));
  assert.equal(error.code, code, error.message);
  if (reason !== undefined) assert.equal(error.reason, reason);
  return true;
};

describe("the request, the key and the spec", () => {
  it("a request is { name, url, kind?, key? }: mcp by default, openapi too, anything else kind_unsupported", () => {
    assert.deepEqual(parseCustomRequest({ name: " Notes ", url: "https://x.example/spec.json", kind: "openapi", key: `  ${API_KEY}  ` }), { kind: "openapi", name: "Notes", url: "https://x.example/spec.json", key: API_KEY, keyHost: null });
    assert.deepEqual(parseCustomRequest({ name: "Notes", url: "https://x.example/mcp" }), { kind: "mcp", name: "Notes", url: "https://x.example/mcp", key: null, keyHost: null });
    for (const kind of ["graphql", "constructor", 5]) assert.throws(() => parseCustomRequest({ name: "X", url: "u", kind }), refusedWith("kind_unsupported"));
    assert.throws(() => parseCustomRequest({ name: "X", url: "u", token: "t" }), (error) => error.status === 400 && error.code === undefined);
  });

  it("a key is trimmed, empty is none, and it has no spaces, controls or invisible marks", () => {
    for (const none of [undefined, null, "", "   "]) assert.equal(parseKey(none), null);
    assert.equal(parseKey(" abc.def-123 "), "abc.def-123");
    assert.equal(parseKey("k".repeat(4096)).length, 4096);
    for (const bad of ["two words", "tab\there", "nul\u0000", "zero​width", "k".repeat(4097), 42]) assert.throws(() => parseKey(bad), refusedWith("key_invalid"));
  });

  it("the API's server: servers[0] absolute, relative to the spec, its variables at their defaults, or the spec's origin", () => {
    const spec = (servers) => ({ openapi: "3.0.0", ...(servers ? { servers } : {}), paths: { "/a": { get: {} } } });
    const at = "https://specs.example.com/v2/openapi.json";
    assert.equal(specFacts(spec([{ url: "https://api.example.com/v1/" }]), at).apiUrl, "https://api.example.com/v1/");
    assert.equal(specFacts(spec([{ url: "/api" }]), at).apiUrl, "https://specs.example.com/api");
    assert.equal(specFacts(spec([{ url: "api" }]), at).apiUrl, "https://specs.example.com/v2/api");
    assert.equal(specFacts(spec([{ url: "https://{region}.example.com/{base}", variables: { region: { default: "eu" }, base: { default: "v3" } } }]), at).apiUrl, "https://eu.example.com/v3");
    assert.equal(specFacts(spec(null), at).apiUrl, "https://specs.example.com/");
    assert.throws(() => specFacts(spec([{ url: "https://{region}.example.com" }]), at), refusedWith("spec_unsupported", "server_variable"));
  });

  it("OpenAPI 3 only, with at least one operation", () => {
    const at = "https://x.example/spec.json";
    assert.throws(() => specFacts(SPECS["/swagger.json"], at), refusedWith("spec_unsupported", "swagger"));
    assert.throws(() => specFacts({ info: {}, paths: {} }, at), refusedWith("spec_unsupported", "not_openapi"));
    assert.throws(() => specFacts(SPECS["/empty.json"], at), refusedWith("no_operations"));
    // One address only: nothing in a spec may send a request, or the key, anywhere but its top-level server.
    const get = { responses: {} };
    const elsewhere = (patch) => ({ openapi: "3.0.3", info: {}, paths: { "/notes": { get } }, ...patch });
    assert.throws(() => specFacts(elsewhere({ paths: { "/notes": { get, servers: [{ url: "http://169.254.169.254/latest" }] } } }), at), refusedWith("spec_unsupported", "path_servers"));
    assert.throws(() => specFacts(elsewhere({ paths: { "/notes": { get: { ...get, servers: [{ url: "http://127.0.0.1:4779" }] } } } }), at), refusedWith("spec_unsupported", "operation_servers"));
    assert.throws(() => specFacts(elsewhere({ paths: { "//169.254.169.254/latest": { get } } }), at), refusedWith("spec_unsupported", "path"));
    assert.throws(() => specFacts(elsewhere({ paths: { "notes": { get } } }), at), refusedWith("spec_unsupported", "path"));
    assert.throws(() => specFacts(elsewhere({ components: { schemas: { Note: { $ref: "http://169.254.169.254/latest/meta-data" } } } }), at), refusedWith("spec_unsupported", "external_ref"));
    assert.equal(specFacts(elsewhere({ components: { schemas: { Note: { $ref: "#/components/schemas/Other" }, Other: { type: "object" } } } }), at).operations.length, 1);
    assert.deepEqual(specFacts(NOTES, at).operations.map((op) => [op.method, op.operationId, op.readOnly]), [["get", "listNotes", true], ["post", "createNote", false], ["delete", "deleteNote", false]]);
  });

  it("the key's place: the spec's own scheme (header, query or bearer), else Authorization: Bearer; whether it needs one", () => {
    const at = "https://x.example/spec.json";
    const withSchemes = (schemes, security, opSecurity) => ({ openapi: "3.0.0", components: { securitySchemes: schemes }, ...(security ? { security } : {}), paths: { "/a": { get: opSecurity ? { security: opSecurity } : {} } } });
    assert.deepEqual(specFacts(NOTES, at).placement, { scheme: "notesKey", in: "header", name: "X-Notes-Key", own: true });
    assert.deepEqual(specFacts(withSchemes({ q: { type: "apiKey", in: "query", name: "api_key" } }), at).placement, { scheme: "q", in: "query", name: "api_key", own: true });
    assert.deepEqual(specFacts(withSchemes({ jwt: { type: "http", scheme: "Bearer" } }), at).placement, { scheme: "jwt", in: "header", name: "Authorization", own: true });
    // A required scheme first, over one only declared.
    assert.equal(specFacts(withSchemes({ a: { type: "apiKey", in: "header", name: "A" }, b: { type: "http", scheme: "bearer" } }, [{ b: [] }]), at).placement.scheme, "b");
    for (const schemes of [{}, { basic: { type: "http", scheme: "basic" } }, { c: { type: "apiKey", in: "cookie", name: "s" } }, { o: { type: "oauth2", flows: {} } }]) {
      assert.deepEqual(specFacts(withSchemes(schemes), at).placement, { scheme: "openbots_key", in: "header", name: "Authorization", own: false }, JSON.stringify(schemes));
    }
    assert.equal(specFacts(NOTES, at).needsKey, true, "top-level security");
    assert.equal(specFacts(withSchemes({ k: { type: "http", scheme: "bearer" } }, null, [{ k: [] }]), at).needsKey, true, "an operation's own");
    assert.equal(specFacts(withSchemes({ k: { type: "http", scheme: "bearer" } }, [{ k: [] }, {}]), at).needsKey, false, "{} makes it optional");
    assert.equal(specFacts(withSchemes({ k: { type: "http", scheme: "bearer" } }, [{ k: [] }], []), at).needsKey, false, "an operation that asks for none");
    assert.equal(specFacts(PUBLIC, at).needsKey, false);
  });

  it("each variant's files, the key's binding, and no key anywhere in them", () => {
    const facts = specFacts(NOTES, "https://notes.example.com/notes.json");
    const openapi = { document: NOTES, allowedOrigin: "https://notes.example.com", baseUrl: "https://notes.example.com/api", placement: facts.placement };
    const name = 'Team "Notes" \\ Ops';
    const input = { name, slug: "team-notes-ops", host: "notes.example.com", openapi };
    const byPath = (files) => Object.fromEntries(files.map((file) => [file.path, file.content]));

    const keyed = byPath(appFiles("openapi-key", input));
    assert.deepEqual(Object.keys(keyed), ["index.ts", "provider.ts", "openapi.json", "package.json"]);
    const config = JSON.parse(keyed["openapi.json"]);
    assert.deepEqual(config.source.document, NOTES);
    assert.deepEqual([config.allowedOrigin, config.baseUrl], ["https://notes.example.com", "https://notes.example.com/api"]);
    assert.deepEqual(config.securitySchemes, NOTES.components.securitySchemes);
    assert.deepEqual(config.methods, { apiKey: [{ scheme: "notesKey", field: "token", part: "value", prefix: "" }] });
    assert.equal(config.fallbackSecurity, undefined);
    assert.ok(keyed["provider.ts"].includes(`name: ${JSON.stringify(name)},`), "the name as a JSON string literal");
    assert.ok(keyed["provider.ts"].includes(`hosts: ["notes.example.com"]`));
    assert.match(keyed["index.ts"], /liveOpenapiRouter\(\{ \.\.\.configuration, account: \{ method: account\.method, fields: \{ token: account\.fields\.token \} \}/);
    assert.deepEqual(JSON.parse(keyed["package.json"]), { name: "team-notes-ops", private: true, type: "module", dependencies: { apps: APPS_FRAMEWORK } });

    const fallback = JSON.parse(byPath(appFiles("openapi-key", { ...input, openapi: { ...openapi, placement: specFacts(PUBLIC, "https://x.example/s.json").placement } }))["openapi.json"]);
    assert.deepEqual(fallback.securitySchemes, { openbots_key: { type: "http", scheme: "bearer" } });
    assert.deepEqual(fallback.methods.apiKey[0].scheme, "openbots_key");
    assert.deepEqual(fallback.fallbackSecurity, [{ openbots_key: [] }]);

    const open = byPath(appFiles("openapi-public", { ...input, slug: "" }));
    assert.deepEqual(Object.keys(open), ["index.ts", "openapi.json", "package.json"]);
    assert.deepEqual([JSON.parse(open["openapi.json"]).securitySchemes, JSON.parse(open["openapi.json"]).methods], [{}, {}]);
    assert.doesNotMatch(open["index.ts"], /account/);
    assert.equal(JSON.parse(open["package.json"]).name, "custom-app", "no usable slug: a plain npm name");

    const mcp = byPath(appFiles("mcp-key", { name: "Tracker", slug: "tracker", host: "mcp.tracker.example", mcpUrl: "https://mcp.tracker.example/mcp" }));
    assert.deepEqual(Object.keys(mcp), ["index.ts", "provider.ts", "package.json"]);
    assert.ok(mcp["provider.ts"].includes(`export const url = "https://mcp.tracker.example/mcp"`));
    assert.match(mcp["provider.ts"], /health: \(check\) => mcpHealth/);
    assert.deepEqual(JSON.parse(mcp["package.json"]).dependencies, { apps: APPS_FRAMEWORK, "@modelcontextprotocol/sdk": MCP_SDK });
    assert.match(mcp["index.ts"], /destructiveHint === true \? always\(\)/);
  });

  it("an error leaves without the key: message, stack, detail and Executor's words, in every spelling", () => {
    const key = 'k"y/1';
    const error = Object.assign(new GuardError(422, `rejected ${key}`, "key_rejected"), { detail: { raw: `fields ${JSON.stringify({ token: key })}`, nested: [`url?token=${encodeURIComponent(key)}`] }, executor: { fields: { token: key } } });
    const clean = scrubKey(error, key);
    const all = JSON.stringify({ message: clean.message, stack: clean.stack, detail: clean.detail, executor: clean.executor });
    for (const spelling of [key, JSON.stringify(key).slice(1, -1), encodeURIComponent(key)]) assert.ok(!all.includes(spelling), spelling);
    assert.match(clean.message, /rejected \[key\]/);
  });
});

describe("the address rules for what OpenBots deploys", () => {
  const lookup = lookupOf({
    "api.example.com": ["93.184.216.34"],
    "lan.example.com": ["192.168.1.20"],
    "mixed.example.com": ["93.184.216.34", "10.0.0.7"],
    "here.example.com": ["127.0.0.1"],
    "sneaky.example.com": ["169.254.169.254"],
    "tailnet.example.com": ["100.101.102.103"],
    "ula.example.com": ["fd12::1"],
  });
  const ownPorts = new Set([4779, 4399]);
  const check = (url, allowLocal = false) => checkRemoteUrl(url, { allowLocal, ownPorts, lookup });

  it("off (the default): https to a public address only; private and loopback refused, saying which", async () => {
    assert.deepEqual(await check("https://api.example.com/openapi.json").then((target) => [target.address, target.private]), ["93.184.216.34", false]);
    await assert.rejects(check("http://api.example.com/openapi.json"), refusedWith("https_required"));
    await assert.rejects(check("http://127.0.0.1:8080/spec.json"), refusedWith("private_address", "loopback"));
    await assert.rejects(check("https://[::1]:8443/spec.json"), refusedWith("private_address", "loopback"));
    await assert.rejects(check("https://here.example.com/spec.json"), refusedWith("private_address", "loopback"));
    for (const url of ["https://10.0.0.5/spec.json", "https://lan.example.com/spec.json", "https://tailnet.example.com/x", "https://ula.example.com/x"]) await assert.rejects(check(url), refusedWith("private_address", "private"), url);
    await assert.rejects(check("https://mixed.example.com/spec.json"), refusedWith("private_address", "private"), "one private answer refuses the name");
  });

  it("never metadata, link-local or reserved; no credentials, query, fragment or other schemes; an unknown name is dns_failed", async () => {
    for (const allowLocal of [false, true]) {
      for (const url of ["https://169.254.169.254/latest", "https://sneaky.example.com/x", "https://metadata.google.internal/x", "https://[fe80::1]/x"]) await assert.rejects(check(url, allowLocal), refusedWith("blocked_address", "metadata"), url);
      await assert.rejects(check("https://240.0.0.1/x", allowLocal), refusedWith("blocked_address", "reserved"));
      for (const url of ["https://u:p@api.example.com/x", "https://api.example.com/x?token=1", "https://api.example.com/x#f", "https://api.example.com/{id}", "nope", ""]) await assert.rejects(check(url, allowLocal), refusedWith("bad_url"), url);
      for (const url of ["ftp://api.example.com/x", "file:///etc/passwd", "ws://api.example.com/x"]) await assert.rejects(check(url, allowLocal), refusedWith("https_required"), url);
      await assert.rejects(check("https://nowhere.example.com/x", allowLocal), refusedWith("dns_failed"));
      for (const port of [3773, 3774]) await assert.rejects(check(`https://api.example.com:${port}/x`, allowLocal), refusedWith("launcher_port"), "the other app server's ports on any host");
    }
  });

  it("on (OPEN_BOTS_APPS_ALLOW_LOCAL=1): loopback and private, http too, but never OpenBots' own ports here", async () => {
    assert.equal((await check("http://127.0.0.1:8080/spec.json", true)).private, true);
    assert.equal((await check("http://lan.example.com:8000/spec.json", true)).address, "192.168.1.20");
    assert.equal((await check("https://10.0.0.5/spec.json", true)).address, "10.0.0.5");
    await assert.rejects(check("http://api.example.com/spec.json", true), refusedWith("https_required"), "http stays local-only");
    for (const port of [4779, 4399]) await assert.rejects(check(`http://127.0.0.1:${port}/x`, true), refusedWith("launcher_port"));
    await assert.rejects(check("http://here.example.com:4779/x", true), refusedWith("launcher_port"), "a name that resolves here too");
  });
});

describe("the spec's one GET", () => {
  let api;
  before(async () => {
    api = await specServer();
  });
  after(() => api.close());
  const fetchAt = async (pathname) => fetchSpec(await checkRemoteUrl(`${api.base}${pathname}`, { allowLocal: true }));

  it("reads JSON from the checked address, asking for JSON and sending no credential", async () => {
    assert.deepEqual(await fetchAt("/notes.json"), NOTES);
    const asked = api.seen.at(-1);
    assert.equal(asked.headers.accept, "application/json");
    for (const header of ["authorization", "cookie", "x-notes-key"]) assert.equal(asked.headers[header], undefined, header);
  });

  it("follows no redirect, and refuses YAML and a spec over 4 MiB", async () => {
    const before_ = api.seen.length;
    await assert.rejects(fetchAt("/moved.json"), refusedWith("spec_unreachable", "redirect"));
    assert.deepEqual(api.seen.slice(before_).map((entry) => entry.url), ["/moved.json"], "the redirect's target is never asked");
    await assert.rejects(fetchAt("/spec.yaml"), refusedWith("spec_not_json"));
    await assert.rejects(fetchAt("/huge.json"), refusedWith("spec_too_large"));
    await assert.rejects(fetchAt("/missing.json"), refusedWith("spec_unreachable", "status"));
  });
});

describe("Add your own API end to end, against the fake Executor over HTTP", () => {
  let m;
  let fake;
  let api;
  let server;
  let port;
  let token;
  const logs = [];
  const answers = [];
  const switchBefore = process.env.OPEN_BOTS_APPS_ALLOW_LOCAL;
  const auth = () => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });
  const call = (method, url, value) =>
    new Promise((resolve, reject) => {
      const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { host: `127.0.0.1:${port}`, ...auth() } }, (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          answers.push(raw);
          resolve({ status: res.statusCode, json: raw ? JSON.parse(raw) : null });
        });
      });
      req.on("error", reject);
      if (value !== undefined) req.write(JSON.stringify(value));
      req.end();
    });
  const add = (body) => call("POST", "/v1/executor/apps/custom", body);
  const executor = (method, route, body) => fetch(new URL(route, fake.url), { method, headers: { authorization: `Bearer ${EXECUTOR_KEY}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) }).then((res) => res.json());
  const record = () => {
    const file = path.join(m.paths.controlDir, CUSTOM_APPS_FILE);
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")).apps : {};
  };
  const providerOf = (appId) => fake.state.apps.find((app) => app.id === appId)?.requirements.accounts.service?.provider;
  let notes;
  let tracker;

  before(async () => {
    process.env.OPEN_BOTS_APPS_ALLOW_LOCAL = "1";
    m = machine();
    const keyFile = path.join(m.root, "executor.key");
    fs.writeFileSync(keyFile, EXECUTOR_KEY, { mode: 0o600 });
    fake = await startFakeExecutorHttp({ key: EXECUTOR_KEY });
    api = await specServer();
    writeExecutorConfig(m.paths, { version: 1, mode: "external", url: fake.url, keyFile, dataDir: path.join(m.root, "executor-data") }, { dev: true });
    token = ensureControlToken(m.paths.controlDir);
    server = await startControlServer({ port: 0, paths: m.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, log: (line) => logs.push(String(line)), onError: (error) => logs.push(String(error?.stack ?? error)) });
    port = server.address().port;
  });
  after(async () => {
    if (switchBefore === undefined) delete process.env.OPEN_BOTS_APPS_ALLOW_LOCAL;
    else process.env.OPEN_BOTS_APPS_ALLOW_LOCAL = switchBefore;
    await new Promise((resolve) => server.close(resolve));
    await fake.close();
    await api.close();
    m.cleanup();
  });

  it("the routes stay admin, and the page learns the kinds and the switch", async () => {
    for (const route of ["POST /v1/executor/apps/custom", "POST /v1/executor/apps/remove", "GET /v1/executor/available"]) assert.equal(ROUTE_SCOPES[route], "admin", route);
    const listed = await call("GET", "/v1/executor/available");
    assert.deepEqual([listed.json.custom, listed.json.allowLocal], [["mcp", "openapi"], true]);
  });

  it("an OpenAPI spec with a key: deployed from the fetched spec, the key bound to its own header and saved in the vault", async () => {
    const added = await add({ name: "Team Notes", url: `${api.base}/notes.json`, kind: "openapi", key: API_KEY });
    assert.equal(added.status, 200, JSON.stringify(added.json));
    notes = added.json.app.id;
    assert.deepEqual(added.json, { app: { id: notes, slug: "team-notes", name: "Team Notes", needsAccount: false }, granted: [], kind: "openapi", tools: 3, keySent: { in: "header", name: "X-Notes-Key", host: new URL(api.base).host }, keyChecked: false });

    const deployed = fake.state.deployed.find((entry) => entry.app === notes);
    assert.deepEqual(deployed.files.map((file) => file.path), ["index.ts", "provider.ts", "openapi.json", "package.json"]);
    const config = JSON.parse(deployed.files.find((file) => file.path === "openapi.json").content);
    assert.deepEqual([config.allowedOrigin, config.baseUrl, config.methods.apiKey[0].scheme], [api.base, `${api.base}/api`, "notesKey"]);
    assert.deepEqual(config.source.document, NOTES, "the spec as fetched");
    assert.ok(deployed.files.every((file) => !file.content.includes(API_KEY)), "no key in any file");

    const provider = providerOf(notes);
    const check = fake.seen.find((entry) => entry.path === `/v1/apps/${notes}/credential-checks`);
    assert.deepEqual(check.body, { provider, method: "apiKey", fields: { token: API_KEY } }, "the check takes the provider's id");
    const submit = fake.seen.findLast((entry) => entry.path === "/v1/account-connections/submit");
    assert.equal(submit.body.fields.token, API_KEY);
    assert.equal(submit.body.method, "apiKey");
    assert.equal(fake.state.accounts.filter((account) => account.provider === provider).length, 1, "one account, linked");
    assert.deepEqual(record()[notes], { slug: "team-notes", name: "Team Notes", kind: "openapi", address: `${api.base}/notes.json`, provider, keySent: { in: "header", name: "X-Notes-Key", host: new URL(api.base).host }, at: record()[notes].at });
  });

  it("a public spec needs no key; one that requires security is key_required before anything reaches Executor", async () => {
    const before_ = fake.seen.length;
    const asked = await add({ name: "Locked", url: `${api.base}/notes.json`, kind: "openapi" });
    assert.equal(asked.status, 400);
    assert.equal(asked.json.code, "key_required");
    assert.equal(fake.seen.length, before_, "nothing reached Executor");

    const open = await add({ name: "Weather", url: `${api.base}/public.json`, kind: "openapi", key: "" });
    assert.equal(open.status, 200, JSON.stringify(open.json));
    assert.deepEqual([open.json.tools, open.json.keySent, open.json.keyChecked], [1, null, false]);
    assert.ok(!fake.seen.slice(before_).some((entry) => entry.path.startsWith("/v1/account-connections")), "no account for a public API");
    assert.deepEqual(fake.state.deployed.at(-1).files.map((file) => file.path), ["index.ts", "openapi.json", "package.json"]);
    assert.equal(record()[open.json.app.id].provider, null);
  });

  it("a spec that sends the key to another host than its own needs the owner's yes to that host", async () => {
    const other = `localhost:${new URL(api.base).port}`;
    SPECS["/elsewhere.json"] = { ...NOTES, servers: [{ url: `http://${other}/api` }] };
    const body = { name: "Elsewhere", url: `${api.base}/elsewhere.json`, kind: "openapi", key: API_KEY };
    for (const keyHost of [undefined, "api.example.com"]) {
      const refused = await add({ ...body, ...(keyHost === undefined ? {} : { keyHost }) });
      assert.deepEqual([refused.status, refused.json.code, refused.json.reason], [409, "key_host", other], JSON.stringify(refused.json));
      assert.ok(!JSON.stringify(refused.json).includes(API_KEY));
    }
    delete SPECS["/elsewhere.json"];
  });

  it("an MCP server with a key: deployed, the key checked by the service, two tools", async () => {
    const added = await add({ name: "Tracker", url: `${api.base}/mcp`, key: MCP_KEY });
    assert.equal(added.status, 200, JSON.stringify(added.json));
    tracker = added.json.app.id;
    assert.deepEqual([added.json.kind, added.json.tools, added.json.keySent, added.json.keyChecked, added.json.localOrigin], ["mcp", 2, { in: "header", name: "Authorization", host: new URL(api.base).host }, true, undefined]);
    const files = fake.state.deployed.at(-1).files;
    assert.deepEqual(files.map((file) => file.path), ["index.ts", "provider.ts", "package.json"]);
    assert.ok(files.find((file) => file.path === "provider.ts").content.includes(JSON.stringify(`${api.base}/mcp`)));
    assert.ok(files.every((file) => !file.content.includes(MCP_KEY)));
    assert.equal(api.seen.some((entry) => entry.url === "/mcp"), false, "OpenBots never calls the MCP server itself");
  });

  it("rolls back: a rejected key, a failed build and an app with no tools leave no app and no account", async () => {
    const apps = () => fake.state.apps.length;
    const accounts = () => fake.state.accounts.length;
    const [appsBefore, accountsBefore] = [apps(), accounts()];

    const rejected = await add({ name: "Wrong Key", url: `${api.base}/mcp`, key: "bad-key" });
    assert.deepEqual([rejected.status, rejected.json.code], [422, "key_rejected"]);
    const build = await add({ name: "Broken", url: `${api.base}/build.json`, kind: "openapi" });
    assert.deepEqual([build.status, build.json.code], [422, "build_failed"]);
    assert.match(build.json.detail.raw, /VersionBuildFailed/);

    fake.state.noTools = `upstream refused ${API_KEY}`;
    try {
      const empty = await add({ name: "Quiet Notes", url: `${api.base}/notes.json`, kind: "openapi", key: API_KEY });
      assert.deepEqual([empty.status, empty.json.code], [422, "no_tools"]);
      assert.match(empty.json.detail.raw, /ToolSourceUnavailable: upstream refused \[key\]/, "Executor's words, the key taken out");
    } finally {
      fake.state.noTools = null;
    }
    assert.deepEqual([apps(), accounts()], [appsBefore, accountsBefore], "the account (its key) and the app are gone again");
    assert.ok(fake.seen.some((entry) => entry.method === "DELETE" && entry.path.startsWith("/v1/accounts/")), "the account made was deleted");
    assert.deepEqual(Object.keys(record()).sort(), [notes, tracker, fake.state.apps.find((app) => app.name === "Weather").id].sort(), "nothing recorded for them");
  });

  it("Executor's and the spec's refusals in codes, nothing deployed", async () => {
    const deployedBefore = fake.state.deployed.length;
    const cases = [
      [{ name: "Team Notes", url: `${api.base}/public.json`, kind: "openapi" }, 409, "name_taken"],
      [{ name: "Moved", url: `${api.base}/moved.json`, kind: "openapi" }, 422, "spec_unreachable"],
      [{ name: "Yaml", url: `${api.base}/spec.yaml`, kind: "openapi" }, 422, "spec_not_json"],
      [{ name: "Old", url: `${api.base}/swagger.json`, kind: "openapi" }, 422, "spec_unsupported"],
      [{ name: "Empty", url: `${api.base}/empty.json`, kind: "openapi" }, 422, "no_operations"],
      [{ name: "Ql", url: `${api.base}/graphql`, kind: "graphql" }, 400, "kind_unsupported"],
      [{ name: "Bad Key", url: `${api.base}/notes.json`, kind: "openapi", key: "has space" }, 400, "key_invalid"],
      [{ name: "Here", url: `http://127.0.0.1:${port}/spec.json`, kind: "openapi" }, 400, "launcher_port"],
    ];
    for (const [body, status, code] of cases) {
      const refused = await add(body);
      assert.deepEqual([refused.status, refused.json.code], [status, code], JSON.stringify([body, refused.json]));
    }
    assert.equal(fake.state.deployed.length, deployedBefore, "nothing was deployed (name_taken is Executor's own refusal)");
    assert.equal(api.seen.some((entry) => entry.url === "/spec.json"), false, "the control API's own port is never fetched");
    const big = await call("POST", "/v1/executor/apps/custom", { name: "Big", url: `${api.base}/x`, pad: "x".repeat(9000) });
    assert.equal(big.status, 413, "8 KiB body cap");
  });

  it("with the switch off, the same local spec is private_address and nothing is fetched or deployed", async () => {
    delete process.env.OPEN_BOTS_APPS_ALLOW_LOCAL;
    try {
      const [seenBefore, asked] = [fake.seen.length, api.seen.length];
      const refused = await add({ name: "Local Notes", url: `${api.base}/notes.json`, kind: "openapi", key: API_KEY });
      assert.deepEqual([refused.status, refused.json.code, refused.json.reason], [400, "private_address", "loopback"]);
      const mcp = await add({ name: "Local Tracker", url: `${api.base}/mcp`, key: MCP_KEY });
      assert.deepEqual([mcp.status, mcp.json.code], [400, "private_address"]);
      assert.deepEqual([fake.seen.length, api.seen.length], [seenBefore, asked]);
      assert.equal((await call("GET", "/v1/executor/available")).json.allowLocal, false);
    } finally {
      process.env.OPEN_BOTS_APPS_ALLOW_LOCAL = "1";
    }
  });

  it("Remove takes the app, every account of its provider (one added later too) and the record", async () => {
    const provider = providerOf(notes);
    const connection = await executor("POST", "/v1/account-connections", { owner: "local", target: { app: notes, requirement: "service", scope: "user" } });
    await executor("POST", "/v1/account-connections/submit", { connection: connection.id, owner: "local", method: "apiKey", fields: { token: "second-key" } });
    assert.equal(fake.state.accounts.filter((account) => account.provider === provider).length, 2, "Add another account");
    const removed = await call("POST", "/v1/executor/apps/remove", { id: notes });
    assert.equal(removed.status, 200, JSON.stringify(removed.json));
    assert.deepEqual(removed.json, { removed: { id: notes, slug: "team-notes", name: "Team Notes" }, bots: [], failed: [], accounts: 2 });
    assert.equal(fake.state.apps.some((app) => app.id === notes), false);
    assert.equal(fake.state.accounts.some((account) => account.provider === provider), false, "its keys are gone from the vault");
    assert.equal(record()[notes], undefined);
  });

  it("an app removed in Executor already: Remove still takes its accounts and the record", async () => {
    const provider = providerOf(tracker);
    await executor("DELETE", `/v1/apps/${tracker}?owner=local`);
    assert.equal(fake.state.accounts.filter((account) => account.provider === provider).length, 1, "Executor kept the account");
    const removed = await call("POST", "/v1/executor/apps/remove", { id: tracker });
    assert.deepEqual([removed.status, removed.json.accounts], [200, 1], JSON.stringify(removed.json));
    assert.equal(fake.state.accounts.some((account) => account.provider === provider), false);
    assert.equal(record()[tracker], undefined);
    assert.equal((await call("POST", "/v1/executor/apps/remove", { id: tracker })).json.code, "app_missing", "then it is gone");
  });

  it("the key never left: not in an answer, not in a file under the state dir, not in a log line", async () => {
    for (const key of [API_KEY, MCP_KEY]) {
      assert.ok(answers.length > 10);
      assert.ok(answers.every((raw) => !raw.includes(key)), `an answer carried ${key}`);
      assert.ok(logs.every((line) => !line.includes(key)), `a log line carried ${key}`);
      const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(path.join(dir, entry.name)) : entry.isFile() ? [path.join(dir, entry.name)] : []));
      const files = walk(m.root);
      assert.ok(files.some((file) => file.endsWith(CUSTOM_APPS_FILE)), "the record was written");
      for (const file of files) assert.ok(!fs.readFileSync(file).includes(key), `${file} holds ${key}`);
    }
  });
});

describe("Add your own API on the fake Executor (dev QA)", () => {
  let m;
  let api;
  let server;
  let port;
  let token;
  const switchBefore = process.env.OPEN_BOTS_APPS_ALLOW_LOCAL;
  const post = (url, value) =>
    new Promise((resolve, reject) => {
      const req = http.request({ host: "127.0.0.1", port, method: "POST", path: url, headers: { host: `127.0.0.1:${port}`, authorization: `Bearer ${token}`, "content-type": "application/json" } }, (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(chunks).toString("utf8")) }));
      });
      req.on("error", reject);
      req.end(JSON.stringify(value));
    });

  before(async () => {
    process.env.OPEN_BOTS_APPS_ALLOW_LOCAL = "1";
    m = machine();
    installFakeFixture(m.paths, path.join(REPO_ROOT, "packages", "connectors-mcp", "integration", "fake-executor.json"));
    writeExecutorConfig(m.paths, { version: 1, mode: "fake" }, { dev: true });
    api = await specServer();
    token = ensureControlToken(m.paths.controlDir);
    server = await startControlServer({ port: 0, paths: m.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false });
    port = server.address().port;
  });
  after(async () => {
    if (switchBefore === undefined) delete process.env.OPEN_BOTS_APPS_ALLOW_LOCAL;
    else process.env.OPEN_BOTS_APPS_ALLOW_LOCAL = switchBefore;
    await new Promise((resolve) => server.close(resolve));
    await api.close();
    m.cleanup();
  });

  it("the spec's operations become its tools; bad-key is refused on MCP; Remove deletes the fake account", async () => {
    const config = () => readExecutorConfig(m.paths, { dev: true }).config;
    const added = await post("/v1/executor/apps/custom", { name: "Team Notes", url: `${api.base}/notes.json`, kind: "openapi", key: API_KEY });
    assert.equal(added.status, 200, JSON.stringify(added.json));
    assert.deepEqual([added.json.tools, added.json.keySent], [3, { in: "header", name: "X-Notes-Key", host: new URL(api.base).host }]);
    const app = readFakeFixture(config()).apps.find((entry) => entry.id === added.json.app.id);
    assert.deepEqual(app.tools.map((tool) => [tool.name, tool.readOnly]), [["notes.listNotes", true], ["notes.createNote", false], ["notes.deleteNote", false]]);
    const [account] = app.accounts.service;
    assert.equal(readFakeFixture(config()).accountInfo[account].provider, app.requirements[0].provider);
    assert.ok(!fs.readFileSync(path.join(m.paths.executorDir, "fake", "fixture.json"), "utf8").includes(API_KEY), "the fake keeps no key");

    const rejected = await post("/v1/executor/apps/custom", { name: "Tracker", url: `${api.base}/mcp`, key: "bad-key" });
    assert.deepEqual([rejected.status, rejected.json.code], [422, "key_rejected"]);
    assert.equal(readFakeFixture(config()).apps.some((entry) => entry.name === "Tracker"), false);

    const removed = await post("/v1/executor/apps/remove", { id: added.json.app.id });
    assert.deepEqual([removed.status, removed.json.accounts], [200, 1], JSON.stringify(removed.json));
    assert.equal(readFakeFixture(config()).accountInfo[account], undefined);
  });
});

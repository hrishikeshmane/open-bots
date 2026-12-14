// The control API's areas whose handlers live in their own modules (botsProviderApi, executorApi,
// connectorsApi, notifyApi, botsApi, pairingApi, remoteApi, ownerApi): every one of their routes is
// still in server.mjs's table, refused without a bearer (401), refused to the T3 guard's token, whose
// only scope is the guard's (403), and refused to a phone where its scopes don't reach (403
// `local_only`). The checks run in server.mjs before any handler; a check inside a handler moved
// with it and still answers.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { DEVICE_SCOPES } from "../src/control/devices.mjs";
import { ROUTE_SCOPES } from "../src/control/scopes.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { ensureGuardToken, guardBearer } from "../src/control/t3Guard/api.mjs";
import { addAllowedOrigins, ensureControlToken } from "../src/control/token.mjs";
import { updateRemote } from "../src/remote/config.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { scratchDir } from "./scratch.mjs";

const HOST = "box.tail1234.ts.net";
const OWNER = "you@example.com";
const WEB = `https://${HOST}`;

const AREAS = {
  "bots provider": [
    "GET /v1/bots-provider",
    "POST /v1/bots-provider/ensure",
    "PUT /v1/bots-provider/ask-rules",
    "PUT /v1/bots-provider/options",
    "GET /v1/codex-bots",
    "POST /v1/codex-bots/ensure",
    "GET /v1/codex-bots/folder/:bot",
    "POST /v1/bots/edit-check",
    "POST /v1/codex-bots/approval-check",
    "POST /v1/codex-bots/call-result",
  ],
  executor: [
    "GET /v1/executor",
    "POST /v1/executor/turn-on",
    "POST /v1/executor/remote",
    "GET /v1/executor/available",
    "GET /v1/executor/icons/:file",
    "GET /v1/executor/live",
    "POST /v1/executor/apps",
    "POST /v1/executor/apps/custom",
    "POST /v1/executor/apps/remove",
    "POST /v1/executor/held/release",
    "GET /v1/executor/catalog",
    "POST /v1/executor/sign-in",
    "POST /v1/executor/sign-in/complete",
    "POST /v1/executor/sign-in/submit",
    "GET /v1/executor/sign-in-keys",
    "PUT /v1/executor/sign-in-keys/:family",
    "DELETE /v1/executor/sign-in-keys/:family",
    "POST /v1/executor/accounts/:id/rename",
    "GET /v1/executor/connections/:id",
    "POST /v1/executor/connections/:id/cancel",
    "POST /v1/executor/disconnect",
  ],
  connectors: [
    "GET /v1/connectors",
    "POST /v1/connectors/refresh",
    "PUT /v1/connectors/tools-off",
    "GET /v1/connectors/:bot",
    "DELETE /v1/connectors/:bot",
    "PUT /v1/connectors/:bot/grants",
    "GET /v1/connectors/:bot/audit",
    "GET /v1/connectors/:bot/allowlist",
    "PUT /v1/connectors/:bot/allowlist",
    "GET /v1/connectors/:bot/manifest",
    "PUT /v1/connectors/:bot/manifest",
    "GET /v1/connectors/:bot/bundle/:file",
    "PUT /v1/connectors/:bot/bundle/:file",
    "DELETE /v1/connectors/:bot/bundle/:file",
  ],
  notifications: [
    "GET /v1/notifications",
    "PUT /v1/notifications",
    "POST /v1/notifications/test",
    "POST /v1/notifications/webpush/key",
    "PUT /v1/notifications/webpush/subscriptions",
    "DELETE /v1/notifications/webpush/subscriptions/:id",
    "POST /v1/notifications/webpush/subscriptions/:id/test",
    "PUT /v1/presence",
  ],
  bots: [
    "GET /v1/bots",
    "GET /v1/bots/:bot/state",
    "PUT /v1/bots/:bot/state",
    "DELETE /v1/bots/:bot/state",
    "GET /v1/bots/:bot/folder",
    "POST /v1/bots/:bot/folder",
    "DELETE /v1/bots/:bot/folder",
    "GET /v1/bots/:bot/spec",
    "GET /v1/bots/:bot/memory",
    "GET /v1/bots/:bot/memory/*path",
    "PUT /v1/bots/:bot/memory/*path",
  ],
  pairing: [
    "POST /v1/pairing/tickets",
    "GET /v1/pairing/browser-requests",
    "POST /v1/pairing/browser-requests/approve",
    "DELETE /v1/pairing/browser-requests",
    "POST /v1/devices/codes",
    "GET /v1/devices",
    "GET /v1/browsers",
    "DELETE /v1/browsers",
    "DELETE /v1/browsers/self",
    "DELETE /v1/browsers/:id",
    "DELETE /v1/devices",
    "GET /v1/devices/self",
    "DELETE /v1/devices/self",
    "POST /v1/devices/self/renew",
    "POST /v1/devices/self/renewed",
    "DELETE /v1/devices/:id",
  ],
  remote: ["GET /v1/remote", "GET /v1/remote/setup", "POST /v1/remote/on", "POST /v1/remote/check", "POST /v1/remote/off"],
  owner: ["GET /v1/owner", "PUT /v1/owner", "GET /v1/owner/bring-in", "PUT /v1/owner/bring-in"],
};

/** A route key's request: each `:param` a plain name, a `*rest` one file. */
function requestOf(key) {
  const [method, route] = key.split(" ");
  const url = route
    .split("/")
    .map((part) => (part.startsWith(":") ? (part === ":file" ? "x.json" : "scout") : part.startsWith("*") ? "MEMORY.md" : part))
    .join("/");
  return { method, url };
}

function call(port, { method = "GET", url, headers = {}, body }) {
  const payload = method === "GET" ? undefined : JSON.stringify(body ?? {});
  return new Promise((resolve, reject) => {
    const length = payload === undefined ? {} : { "content-type": "application/json", "content-length": Buffer.byteLength(payload) };
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { host: `127.0.0.1:${port}`, ...length, ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        resolve({ status: res.statusCode, json: raw.length > 0 && String(res.headers["content-type"]).includes("json") ? JSON.parse(raw) : null });
      });
    });
    req.on("error", (error) => reject(new Error(`${method} ${url}: ${error.message}`)));
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

describe("control route areas: who is refused", () => {
  let root;
  let paths;
  let server;
  let port;
  let master;
  let guard;
  let phone;
  /** A request as Tailscale Serve relays one from the owner's phone. */
  const remote = () => ({ host: `${HOST}:9443`, "tailscale-user-login": OWNER, origin: WEB, "x-forwarded-for": "100.64.0.7" });

  before(async () => {
    root = fs.realpathSync(scratchDir("openbots-route-areas-"));
    const state = path.join(root, "opne-bots-dev");
    fs.mkdirSync(state, { recursive: true });
    paths = controlPaths(resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } }), { home: root });
    master = ensureControlToken(paths.controlDir);
    guard = guardBearer(ensureGuardToken(paths.controlDir));
    addAllowedOrigins(paths.controlDir, ["http://127.0.0.1:5174"]);
    updateRemote(paths.controlDir, () => ({
      version: 1,
      provider: "tailscale-serve",
      state: "on",
      host: HOST,
      ports: { web: 443, server: 8443, launcher: 9443 },
      targets: { web: 5174, server: 4776, launcher: 4779 },
      owner: { login: OWNER },
      hostHeader: "preserved",
      enabledAt: new Date().toISOString(),
      verifiedAt: new Date().toISOString(),
    }));
    const deviceSessions = { mintPairing: (id) => ({ credential: `pairing-for-${id}` }), revokeSessions: () => 1 };
    server = await startControlServer({ port: 0, paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, deviceSessions, claimsPerMinute: 1000 });
    port = server.address().port;
    const code = await call(port, { method: "POST", url: "/v1/devices/codes", headers: { authorization: `Bearer ${master}` }, body: { label: "Pixel" } });
    assert.equal(code.status, 200, JSON.stringify(code.json));
    const claimed = await call(port, { method: "POST", url: "/v1/devices/claim", headers: remote(), body: { code: code.json.code, label: "Pixel" } });
    assert.equal(claimed.status, 200, JSON.stringify(claimed.json));
    phone = claimed.json.controlToken;
  });
  after(() => {
    server?.close();
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });

  it("lists every area's route in the table, in no other area", () => {
    const keys = server.routeKeys();
    const all = Object.values(AREAS).flat();
    assert.equal(new Set(all).size, all.length);
    for (const key of all) assert.ok(keys.includes(key), `${key} is a route`);
  });

  for (const [area, keys] of Object.entries(AREAS)) {
    it(`${area}: no bearer is 401, the guard's token and a phone without the scope are 403`, async () => {
      for (const key of keys) {
        const { method, url } = requestOf(key);
        const anonymous = await call(port, { method, url });
        assert.equal(anonymous.status, 401, `${key} without a bearer`);
        const wrong = await call(port, { method, url, headers: { authorization: `Bearer ${guard}` } });
        assert.equal(wrong.status, 403, `${key} with the guard's token`);
        assert.equal(wrong.json.code, "local_only", key);
        assert.equal(wrong.json.scope, ROUTE_SCOPES[key], key);
        if (DEVICE_SCOPES.includes(ROUTE_SCOPES[key])) continue;
        const narrow = await call(port, { method, url, headers: { ...remote(), authorization: `Bearer ${phone}` } });
        assert.equal(narrow.status, 403, `${key} from a phone`);
        assert.equal(narrow.json.code, "local_only", key);
      }
    });
  }

  it("notifications: the checks inside the handlers still answer (a phone's louder patch, presence with no Origin)", async () => {
    const louder = await call(port, { method: "PUT", url: "/v1/notifications", headers: { ...remote(), authorization: `Bearer ${phone}` }, body: { topic: "mine" } });
    assert.equal(louder.status, 403);
    assert.equal(louder.json.code, "local_only");
    const scripted = await call(port, { method: "PUT", url: "/v1/presence", headers: { authorization: `Bearer ${master}` }, body: {} });
    assert.equal(scripted.status, 403);
    assert.equal(scripted.json.code, "browser_only");
  });

  it("owner: a phone reads the name and the bring-in answer, and changes neither", async () => {
    const phoneHeaders = { ...remote(), authorization: `Bearer ${phone}` };
    const read = await call(port, { url: "/v1/owner/bring-in", headers: phoneHeaders });
    assert.equal(read.status, 200, JSON.stringify(read.json));
    assert.deepEqual(read.json, { answer: null });
    const write = await call(port, { method: "PUT", url: "/v1/owner/bring-in", headers: phoneHeaders, body: { answer: "not_now" } });
    assert.equal(write.status, 403);
    assert.equal(write.json.code, "local_only");
    assert.deepEqual((await call(port, { url: "/v1/owner/bring-in", headers: { authorization: `Bearer ${master}` } })).json, { answer: null });
  });

  it("pairing: the checks inside the handlers still answer (the computer's token is no phone and no browser)", async () => {
    const auth = { authorization: `Bearer ${master}` };
    assert.equal((await call(port, { method: "DELETE", url: "/v1/devices/self", headers: auth })).json.code, "not_a_device");
    assert.equal((await call(port, { method: "POST", url: "/v1/devices/self/renew", headers: auth })).json.code, "not_a_device");
    assert.equal((await call(port, { method: "DELETE", url: "/v1/browsers/self", headers: auth })).json.code, "not_a_browser");
  });
});

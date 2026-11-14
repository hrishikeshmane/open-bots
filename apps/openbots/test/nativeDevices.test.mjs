// The OpenBots app (apps/bot-mobile) as a phone: a native device kind with no Origin
// (devices.mjs `isNativeClient`, `deviceMayCall`), its claim through remote access, its token only
// from a native client (never from a browser page, which always sends Sec-Fetch-*), and its presence
// reports. Web devices keep their Origin binding (devices.test.mjs).
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { createDevices, deviceMayCall, isNativeClient, NATIVE_CLIENT_HEADER } from "../src/control/devices.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { addAllowedOrigins, ensureControlToken } from "../src/control/token.mjs";
import { updateRemote } from "../src/remote/config.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { scratchDir } from "./scratch.mjs";

const HOST = "box.tail1234.ts.net";
const OWNER = "you@example.com";
const WEB = `https://${HOST}`;
const LAUNCHER_HOST = `${HOST}:9443`;
const NATIVE = { [NATIVE_CLIENT_HEADER]: "native" };
const JSON_BODY = { "content-type": "application/json" };

function machine() {
  const root = fs.realpathSync(scratchDir("openbots-native-"));
  const state = path.join(root, "opne-bots-dev");
  fs.mkdirSync(state, { recursive: true });
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  return { root, paths: controlPaths(layout, { home: root }), cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

function remoteOn(controlDir) {
  updateRemote(controlDir, () => ({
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
}

function request(port, { method = "GET", url = "/v1/health", headers = {}, body } = {}) {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const length = payload === undefined ? {} : { "content-length": Buffer.byteLength(payload) };
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { host: `127.0.0.1:${port}`, ...length, ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        resolve({ status: res.statusCode, json: raw.length > 0 && String(res.headers["content-type"]).includes("json") ? JSON.parse(raw) : null });
      });
    });
    req.on("error", reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

/** What Tailscale Serve relays from the owner's phone running the OpenBots app: no Origin, the app's header. */
const nativeRemote = (extra = {}) => ({ host: LAUNCHER_HOST, "tailscale-user-login": OWNER, "x-forwarded-for": "100.64.0.7", ...NATIVE, ...extra });
/** The same phone's browser on the web app. */
const webRemote = (extra = {}) => ({ host: LAUNCHER_HOST, "tailscale-user-login": OWNER, "x-forwarded-for": "100.64.0.7", origin: WEB, "sec-fetch-site": "same-site", ...extra });
const presenceReport = { clientId: "app-0000001", view: { kind: "bot", slug: "chief-of-staff" }, visible: true, focused: true, idleMs: 0 };

describe("native clients", () => {
  it("isNativeClient: the app's header with no Origin and no Sec-Fetch-* header", () => {
    assert.equal(isNativeClient({ ...NATIVE }), true);
    assert.equal(isNativeClient({}), false, "no header: a script");
    assert.equal(isNativeClient({ [NATIVE_CLIENT_HEADER]: "web" }), false);
    assert.equal(isNativeClient({ ...NATIVE, origin: WEB }), false, "a browser sends Origin");
    assert.equal(isNativeClient({ ...NATIVE, "sec-fetch-site": "same-origin" }), false, "a browser page can't drop Sec-Fetch-*");
    assert.equal(isNativeClient({ ...NATIVE, "sec-fetch-mode": "cors" }), false);
  });

  it("deviceMayCall: a web device only from its Origin, a native one only from a native client", () => {
    const web = { kind: "web", origin: WEB };
    const native = { kind: "native", origin: null };
    assert.equal(deviceMayCall(web, { origin: WEB, native: false }), true);
    assert.equal(deviceMayCall(web, { origin: undefined, native: true }), false);
    assert.equal(deviceMayCall({ origin: WEB }, { origin: WEB, native: false }), true, "a record from before kinds is a web device");
    assert.equal(deviceMayCall(native, { origin: undefined, native: true }), true);
    assert.equal(deviceMayCall(native, { origin: WEB, native: false }), false);
    assert.equal(deviceMayCall(native, { origin: undefined, native: false }), false);
  });

  it("the registry keeps a native device (no Origin) across reads and renewals; a web claim still needs its Origin", () => {
    const box = machine();
    try {
      const registry = createDevices({ controlDir: box.paths.controlDir });
      const { code } = registry.mintCode({ label: "iPhone" });
      const claimed = registry.claim({ code, label: "iPhone", native: true });
      assert.equal(claimed.device.kind, "native");
      assert.equal(claimed.device.origin, null);
      const fresh = createDevices({ controlDir: box.paths.controlDir });
      assert.equal(fresh.authenticate(claimed.token)?.kind, "native", "devices.json keeps it");
      const rotated = fresh.rotate(claimed.device.id);
      assert.equal(fresh.authenticate(rotated)?.kind, "native");
      const second = registry.mintCode({});
      assert.throws(() => registry.claim({ code: second.code, label: "x" }), /web app or the OpenBots app/, "a web claim with no Origin");
      assert.throws(() => registry.claim({ code: second.code, label: "x", origin: WEB, native: true }), /web app or the OpenBots app/, "a native claim with an Origin");
      const web = registry.claim({ code: second.code, label: "Pixel", origin: WEB });
      assert.equal(web.device.kind, "web");
      assert.equal(web.device.origin, WEB);
    } finally {
      box.cleanup();
    }
  });
});

describe("control API: the OpenBots app over remote access", () => {
  let box;
  let server;
  let port;
  let master;
  const seen = [];
  const deviceSessions = { mintPairing: (id) => ({ credential: `pairing-for-${id}` }), revokeSessions: () => 1 };
  const notifier = { reload: () => {}, status: () => ({ state: "running", detail: null, since: null }), presence: (watching) => seen.push(watching) };
  const masterAuth = () => ({ authorization: `Bearer ${master}` });

  before(async () => {
    box = machine();
    master = ensureControlToken(box.paths.controlDir);
    addAllowedOrigins(box.paths.controlDir, ["http://127.0.0.1:5174"]);
    server = await startControlServer({ port: 0, paths: box.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, deviceSessions, notifier, claimsPerMinute: 1000 });
    port = server.address().port;
  });
  after(() => {
    server?.close();
    box?.cleanup();
  });
  beforeEach(() => remoteOn(box.paths.controlDir));

  async function code() {
    const minted = await request(port, { method: "POST", url: "/v1/devices/codes", headers: { ...masterAuth(), ...JSON_BODY }, body: { label: "iPhone" } });
    assert.equal(minted.status, 200, JSON.stringify(minted.json));
    return minted.json.code;
  }

  it("claims as a native device with no Origin, only through remote access and only with the app's header", async () => {
    const value = await code();
    const { [NATIVE_CLIENT_HEADER]: _header, ...script } = nativeRemote();
    const noHeader = await request(port, { method: "POST", url: "/v1/devices/claim", headers: { ...script, ...JSON_BODY }, body: { code: value } });
    assert.equal(noHeader.status, 403, "no Origin and no native header");
    assert.equal(noHeader.json.code, "remote_only");
    const local = await request(port, { method: "POST", url: "/v1/devices/claim", headers: { ...NATIVE, ...JSON_BODY }, body: { code: value } });
    assert.equal(local.status, 403, "a native claim on the computer itself");
    const claimed = await request(port, { method: "POST", url: "/v1/devices/claim", headers: { ...nativeRemote(), ...JSON_BODY }, body: { code: value, label: "iPhone" } });
    assert.equal(claimed.status, 200, JSON.stringify(claimed.json));
    assert.equal(claimed.json.device.kind, "native");
    assert.equal(claimed.json.device.origin, null);
    assert.equal(claimed.json.server.url, `https://${HOST}:8443`);
    assert.equal(claimed.json.server.pairingCode, `pairing-for-${claimed.json.device.id}`);
  });

  it("a native token works only from a native client through remote access, never from a browser page", async () => {
    const claimed = await request(port, { method: "POST", url: "/v1/devices/claim", headers: { ...nativeRemote(), ...JSON_BODY }, body: { code: await code(), label: "iPhone" } });
    const bearer = { authorization: `Bearer ${claimed.json.controlToken}` };
    const self = await request(port, { url: "/v1/devices/self", headers: { ...nativeRemote(), ...bearer } });
    assert.equal(self.status, 200);
    assert.equal(self.json.device.kind, "native");
    assert.equal((await request(port, { url: "/v1/bots", headers: { ...nativeRemote(), ...bearer } })).status, 200);
    assert.equal((await request(port, { url: "/v1/devices/self", headers: { ...webRemote(), ...bearer } })).status, 401, "from the web app's Origin");
    assert.equal((await request(port, { url: "/v1/devices/self", headers: { ...nativeRemote({ "sec-fetch-site": "same-origin" }), ...bearer } })).status, 401, "a page's same-origin read");
    const { [NATIVE_CLIENT_HEADER]: _header, ...script } = nativeRemote();
    assert.equal((await request(port, { url: "/v1/devices/self", headers: { ...script, ...bearer } })).status, 401, "without the app's header");
    assert.equal((await request(port, { url: "/v1/devices/self", headers: { ...NATIVE, ...bearer } })).status, 401, "on a local request");
    const admin = await request(port, { method: "POST", url: "/v1/bots-provider/ensure", headers: { ...nativeRemote(), ...bearer, ...JSON_BODY }, body: {} });
    assert.equal(admin.status, 403, "still a phone's scopes");
    assert.equal(admin.json.code, "local_only");
  });

  it("a web device's token never works from a native client", async () => {
    const claimed = await request(port, { method: "POST", url: "/v1/devices/claim", headers: { ...webRemote(), ...JSON_BODY }, body: { code: await code(), label: "Pixel" } });
    assert.equal(claimed.status, 200, JSON.stringify(claimed.json));
    assert.equal(claimed.json.device.kind, "web");
    const bearer = { authorization: `Bearer ${claimed.json.controlToken}` };
    assert.equal((await request(port, { url: "/v1/devices/self", headers: { ...webRemote(), ...bearer } })).status, 200);
    assert.equal((await request(port, { url: "/v1/devices/self", headers: { ...nativeRemote(), ...bearer } })).status, 401);
  });

  it("presence: the app reports with no Origin (a phone's report: never attention); a script without the header still can't", async () => {
    const claimed = await request(port, { method: "POST", url: "/v1/devices/claim", headers: { ...nativeRemote(), ...JSON_BODY }, body: { code: await code(), label: "iPhone" } });
    const bearer = { authorization: `Bearer ${claimed.json.controlToken}` };
    seen.length = 0;
    const phone = await request(port, { method: "PUT", url: "/v1/presence", headers: { ...nativeRemote(), ...bearer, ...JSON_BODY }, body: presenceReport });
    assert.equal(phone.status, 200, JSON.stringify(phone.json));
    assert.equal(seen.at(-1)?.[0]?.slug, "chief-of-staff");
    // The app on the computer itself (a simulator, paired by the computer's own link): the master token.
    const onComputer = await request(port, { method: "PUT", url: "/v1/presence", headers: { ...NATIVE, ...masterAuth(), ...JSON_BODY }, body: { ...presenceReport, clientId: "app-0000002" } });
    assert.equal(onComputer.status, 200);
    const script = await request(port, { method: "PUT", url: "/v1/presence", headers: { ...masterAuth(), ...JSON_BODY }, body: presenceReport });
    assert.equal(script.status, 403);
    assert.equal(script.json.code, "browser_only");
    const page = await request(port, { method: "PUT", url: "/v1/presence", headers: { ...NATIVE, "sec-fetch-site": "same-origin", ...masterAuth(), ...JSON_BODY }, body: presenceReport });
    assert.equal(page.json.code, "browser_only", "a page can't pass for the app");
  });
});

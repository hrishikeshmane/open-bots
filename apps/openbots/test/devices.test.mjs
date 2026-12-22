// Phones' credentials and the launcher API's remote checks (docs/hld/phone-loop.md §7.5 to §7.8):
// claim codes, device tokens (hashed, Origin-bound, rotated), the master token refused remotely,
// the owner check, scopes on every route, revoke, the device-scoped rule claims and presence that
// never counts as attention.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import { createRequire, syncBuiltinESMExports } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { createDevices, DEVICE_SCOPES, MAX_WRONG_CODES, normalizeCode, RENEW_GRACE_MS, UNSEEN_DROP_MS } from "../src/control/devices.mjs";
import { createClaims } from "../src/control/ruleClaims.mjs";
import { ALL_SCOPES, ROUTE_SCOPES } from "../src/control/scopes.mjs";
import { assertDeviceStateChange } from "../src/control/stateScope.mjs";
import { assertQuieterOnly } from "../src/control/notifyApi.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { addAllowedOrigins, ensureControlToken } from "../src/control/token.mjs";
import { createPresence } from "../src/notify/presence.mjs";
import { fdChecksAvailable } from "../src/control/fsguard.mjs";
import { updateRemote } from "../src/remote/config.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { scratchDir } from "./scratch.mjs";

const HOST = "box.tail1234.ts.net";
const OWNER = "you@example.com";
const WEB = `https://${HOST}`;
const LAUNCHER_HOST = `${HOST}:9443`;

function machine() {
  const root = fs.realpathSync(scratchDir("openbots-devices-"));
  const state = path.join(root, "opne-bots-dev");
  fs.mkdirSync(state, { recursive: true });
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  return { root, paths: controlPaths(layout, { home: root }), cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

function remoteOn(controlDir, extra = {}) {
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
    ...extra,
  }));
}

function request(port, { method = "GET", url = "/v1/health", headers = {}, body } = {}) {
  const payload = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    // An explicit Content-Length: Node sends a DELETE body unframed otherwise.
    const length = payload === undefined ? {} : { "content-length": Buffer.byteLength(payload) };
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { host: `127.0.0.1:${port}`, ...length, ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        resolve({ status: res.statusCode, headers: res.headers, json: raw.length > 0 && String(res.headers["content-type"]).includes("json") ? JSON.parse(raw) : null });
      });
    });
    req.on("error", (error) => reject(new Error(`${method} ${url}: ${error.message}`)));
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

/** A request as Tailscale Serve relays one from the owner's phone. */
const remote = (extra = {}) => ({ host: LAUNCHER_HOST, "tailscale-user-login": OWNER, origin: WEB, "x-forwarded-for": "100.64.0.7", ...extra });

describe("device registry", () => {
  let dir;
  let clock;
  let devices;
  beforeEach(() => {
    dir = scratchDir("openbots-registry-");
    clock = Date.parse("2026-10-16T12:00:00Z");
    devices = createDevices({ controlDir: dir, now: () => clock });
  });

  it("mints one-use 60-bit codes, accepts them as people type them, and expires them in 10 minutes", () => {
    const { code } = devices.mintCode();
    assert.match(code, /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    assert.equal(normalizeCode(` ${code.toLowerCase().replace(/-/g, " ")} `), code.replace(/-/g, ""));
    assert.equal(normalizeCode("OIL0-1111-1111"), "0110" + "11111111");
    const claimed = devices.claim({ code: code.toLowerCase(), label: "iPhone", origin: WEB });
    assert.match(claimed.token, /^obd_dev_[0-9a-f]{16}\.[A-Za-z0-9_-]{43}$/);
    assert.match(claimed.device.codeId, /^code_[0-9a-f]{12}$/, "the phone names the code it used (Add a phone's panel clears on it alone)");
    assert.deepEqual(claimed.device.scopes, DEVICE_SCOPES);
    assert.throws(() => devices.claim({ code, origin: WEB }), (error) => error.status === 401 && error.code === "bad_code");
    const late = devices.mintCode().code;
    clock += 10 * 60_000 + 1;
    assert.throws(() => devices.claim({ code: late, origin: WEB }), (error) => error.status === 401);
  });

  it("five wrong tries void every open code", () => {
    const { code } = devices.mintCode();
    for (let index = 0; index < MAX_WRONG_CODES - 1; index += 1) assert.throws(() => devices.claim({ code: "AAAA-AAAA-AAAA", origin: WEB }), /wrong/);
    assert.throws(() => devices.claim({ code: "AAAA-AAAA-AAAA", origin: WEB }), (error) => error.code === "codes_voided");
    assert.throws(() => devices.claim({ code, origin: WEB }), (error) => error.code === "bad_code");
    assert.equal(devices.openCodes(), 0);
  });

  it("stores only a hash (0600), binds the Origin, rotates with a short grace, revokes, drops after 60 days unseen", () => {
    const { code } = devices.mintCode();
    const { device, token } = devices.claim({ code, origin: WEB });
    const file = fs.readFileSync(path.join(dir, "devices.json"), "utf8");
    assert.ok(!file.includes(token.split(".")[1]), "the secret is not on disk");
    assert.equal(fs.statSync(path.join(dir, "devices.json")).mode & 0o777, 0o600);
    assert.equal(devices.authenticate(token).origin, WEB);
    assert.equal(devices.authenticate(`${token.slice(0, -1)}x`), null);
    const next = devices.rotate(device.id);
    assert.equal(devices.authenticate(token)?.id, device.id, "the old token works in the grace");
    assert.equal(devices.authenticate(next)?.id, device.id);
    assert.equal(devices.authenticate(token), null, "the new token is in use: the old one stops");
    const again = devices.rotate(device.id);
    clock += RENEW_GRACE_MS + 1;
    assert.equal(devices.authenticate(next), null, "past the grace");
    assert.equal(devices.authenticate(again)?.id, device.id);
    assert.equal(devices.revoke(device.id)?.id, device.id);
    assert.equal(devices.authenticate(again), null);
    const second = devices.claim({ code: devices.mintCode().code, origin: WEB });
    clock += UNSEEN_DROP_MS + 1;
    assert.equal(devices.authenticate(second.token), null, "unseen for 60 days opens nothing before the next prune (every 6 hours)");
    assert.deepEqual(devices.prune().map((entry) => entry.id), [second.device.id]);
    assert.equal(devices.authenticate(second.token), null);
  });

  it("a device whose dates can't be read opens nothing, the same as one unseen for 60 days (fails closed)", () => {
    const { device, token } = devices.claim({ code: devices.mintCode().code, origin: WEB });
    assert.equal(devices.authenticate(token)?.id, device.id);
    const file = path.join(dir, "devices.json");
    const edit = (change) => {
      const stored = JSON.parse(fs.readFileSync(file, "utf8"));
      fs.writeFileSync(file, JSON.stringify({ ...stored, devices: stored.devices.map((entry) => (entry.id === device.id ? change(entry) : entry)) }), { mode: 0o600 });
    };
    edit((entry) => ({ ...entry, lastSeenAt: "garbage", createdAt: "also garbage" }));
    assert.equal(devices.authenticate(token), null, "an unreadable last-seen date is never seen");
    edit((entry) => ({ ...entry, lastSeenAt: undefined, createdAt: "garbage" }));
    assert.equal(devices.authenticate(token), null, "an unreadable creation date with no last-seen");
    assert.ok(devices.prune().some((entry) => entry.id === device.id), "and the prune drops it too");
  });
});

describe("what a phone may change", () => {
  const stored = { slug: "scout", placement: { pinned: false }, providerInstanceId: "claude-bots", model: "sonnet", grants: { apps: [] }, knownDestinations: ["aaaaaaaaaaaaaaaa"], homeThreadId: "t1", previousThreadIds: [] };
  it("placement, the intro and appended destinations; nothing else", () => {
    assert.doesNotThrow(() => assertDeviceStateChange(stored, { ...stored, placement: { pinned: true }, knownDestinations: ["aaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbb"], updatedAt: "x" }));
    assert.doesNotThrow(() => assertDeviceStateChange(stored, { ...JSON.parse(JSON.stringify(stored)), grants: { apps: [] } }), "the same value in another key order");
    // Not now on an offer only hides it; the star itself is the computer's.
    assert.doesNotThrow(() => assertDeviceStateChange(stored, { ...stored, offers: [{ offer: "look-ahead", outcome: "not-now", at: "x" }] }));
    // The Bot's reading voice is chosen in Edit Bot on any device.
    assert.doesNotThrow(() => assertDeviceStateChange(stored, { ...stored, voice: { name: "Samantha", lang: "en-US" } }));
    assert.doesNotThrow(() => assertDeviceStateChange({ ...stored, voice: { name: "Samantha", lang: "en-US" } }, stored));
    assert.throws(() => assertDeviceStateChange({ ...stored, primary: false }, { ...stored, primary: true }), (error) => error.status === 403 && error.code === "local_only");
    // The home thread and earlier ones are the computer's (a Bot's delete sweeps their logs: code review r2).
    for (const change of [{ model: "opus" }, { providerInstanceId: "claudeAgent" }, { grants: { apps: ["gmail"] } }, { knownDestinations: [] }, { routines: [{}] }, { homeThreadId: "t2" }, { previousThreadIds: ["t-other-bots-home"] }]) {
      assert.throws(() => assertDeviceStateChange(stored, { ...stored, ...change }), (error) => error.status === 403 && error.code === "local_only", JSON.stringify(change));
    }
    assert.throws(() => assertDeviceStateChange(null, stored), /made on the computer/);
  });

  it("recorded side chats are the computer's (docs/hld/side-chats.md); a state from before them has none, which is no change", () => {
    // bot-web encodes an empty list where an older state has no key: a phone's pin still goes through.
    assert.doesNotThrow(() => assertDeviceStateChange(stored, { ...stored, placement: { pinned: true }, chatThreadIds: [] }));
    assert.doesNotThrow(() => assertDeviceStateChange({ ...stored, chatThreadIds: ["t-side"] }, { ...stored, chatThreadIds: ["t-side"], placement: { pinned: true } }));
    for (const next of [{ ...stored, chatThreadIds: ["t-side"] }, { ...stored, chatThreadIds: ["t-other-project"] }]) {
      assert.throws(() => assertDeviceStateChange(stored, next), (error) => error.status === 403 && error.code === "local_only");
    }
    assert.throws(() => assertDeviceStateChange({ ...stored, chatThreadIds: ["t-side"] }, { ...stored, chatThreadIds: [] }), (error) => error.code === "local_only");
  });

  it("notifications: quieter or saying less only, against the current config (security review)", () => {
    const current = { mutedBots: ["scout"], quietHours: { enabled: false } };
    assert.doesNotThrow(() => assertQuieterOnly({ events: { needsYou: false }, quietHours: { enabled: true, start: "22:00", end: "07:00" }, privacy: "title-only", enabled: false, mutedBots: ["scout", "ops"] }, current));
    for (const patch of [{ topic: "x" }, { server: "https://ntfy.sh" }, { privacy: "summary" }, { enabled: true }, { clickOrigin: "https://evil.example" }, { token: "t" }, { maxPerBotPerHour: 60 }, { events: { needsYou: true } }, { events: { replyReady: true, failed: false } }, { mutedBots: [] }, { quietHours: { enabled: false } }]) {
      assert.throws(() => assertQuieterOnly(patch, current), (error) => error.code === "local_only", JSON.stringify(patch));
    }
    // Quiet hours already on: a phone may not move or end them.
    assert.throws(() => assertQuieterOnly({ quietHours: { enabled: true, start: "23:59", end: "00:00" } }, { quietHours: { enabled: true } }), (error) => error.code === "local_only");
  });

  it("a phone's presence holds a push back but never counts as attention (Fable r1)", () => {
    let clock = 1_000_000;
    const presence = createPresence({ now: () => clock });
    const body = { clientId: "phone-tab-01", view: { kind: "bot", slug: "scout" }, visible: true, focused: true, idleMs: 0 };
    presence.update(body, { source: "dev_0123456789abcdef", remote: true });
    assert.deepEqual(presence.watching().map(({ slug, attentionAt }) => ({ slug, attentionAt })), [{ slug: "scout", attentionAt: null }]);
    clock += 10;
    presence.update(body);
    assert.equal(presence.watching()[0].attentionAt, clock);
  });

  it("rule claims are their claimant's: a phone's can't be released by the computer, nor taken by its grant", () => {
    const claims = createClaims();
    assert.equal(claims.claim("t", "r", "grant", { by: "dev_0123456789abcdef" }), true);
    assert.equal(claims.claim("t", "r", "grant"), false, "the computer's grant can't take the phone's");
    claims.release("t", "r", "grant");
    assert.equal(claims.holder("t", "r"), "grant");
    assert.equal(claims.claimant("t", "r"), "dev_0123456789abcdef");
    claims.release("t", "r", "grant", { by: "dev_0123456789abcdef" });
    assert.equal(claims.holder("t", "r"), null);
  });
});

describe("control API over remote access", () => {
  let box;
  let server;
  let port;
  let master;
  const minted = [];
  const revoked = [];
  let mintGate = null;
  const deviceSessions = {
    mintPairing: (id) => {
      minted.push(id);
      const pairing = { credential: `pairing-for-${id}` };
      return mintGate === null ? pairing : mintGate.then(() => pairing);
    },
    revokeSessions: (id, options = {}) => {
      revoked.push({ id, ...options });
      return 1;
    },
  };
  const masterAuth = () => ({ authorization: `Bearer ${master}` });
  const json = { "content-type": "application/json" };

  before(async () => {
    box = machine();
    master = ensureControlToken(box.paths.controlDir);
    addAllowedOrigins(box.paths.controlDir, ["http://127.0.0.1:5174"]);
    server = await startControlServer({ port: 0, paths: box.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, deviceSessions, claimsPerMinute: 1000 });
    port = server.address().port;
  });
  after(() => {
    server?.close();
    box?.cleanup();
  });
  beforeEach(() => {
    remoteOn(box.paths.controlDir);
  });

  /** A claimed phone: its token. */
  async function pairPhone(label = "iPhone") {
    const code = await request(port, { method: "POST", url: "/v1/devices/codes", headers: { ...masterAuth(), ...json }, body: { label } });
    assert.equal(code.status, 200, JSON.stringify(code.json));
    const claimed = await request(port, { method: "POST", url: "/v1/devices/claim", headers: { ...remote(), ...json }, body: { code: code.json.code, label } });
    assert.equal(claimed.status, 200, JSON.stringify(claimed.json));
    return claimed.json;
  }

  it("a phone signed out while its pairing is being made gets no pairing and no key", async () => {
    const code = await request(port, { method: "POST", url: "/v1/devices/codes", headers: { ...masterAuth(), ...json }, body: {} });
    const before = minted.length;
    let release;
    mintGate = new Promise((resolve) => (release = resolve));
    try {
      const claiming = request(port, { method: "POST", url: "/v1/devices/claim", headers: { ...remote(), ...json }, body: { code: code.json.code, label: "Pixel" } });
      while (minted.length === before) await new Promise((resolve) => setTimeout(resolve, 5));
      const out = await request(port, { method: "DELETE", url: "/v1/devices", headers: masterAuth() });
      assert.ok(out.json.revoked.some((entry) => entry.id === minted.at(-1)), "the phone being paired is signed out with the others");
      release();
      const answer = await claiming;
      assert.equal(answer.status, 401);
      assert.equal(answer.json.code, "device_gone");
      assert.equal(answer.json.controlToken, undefined);
      assert.equal(answer.json.server, undefined);
    } finally {
      release();
      mintGate = null;
    }
  });

  it("refuses the master token remotely, whatever the route (403 local_only)", async () => {
    const answer = await request(port, { headers: { ...remote(), ...masterAuth() } });
    assert.equal(answer.status, 403);
    assert.equal(answer.json.code, "local_only");
    // Serve rewriting the Host: still remote (the proxy headers), still refused.
    const rewritten = await request(port, { headers: { ...remote({ host: `127.0.0.1:${port}` }), ...masterAuth() } });
    assert.equal(rewritten.json.code, "local_only");
  });

  it("the owner check is mandatory: absent, repeated or someone else's login is 403", async () => {
    const { controlToken } = await pairPhone();
    const bearer = { authorization: `Bearer ${controlToken}` };
    const { "tailscale-user-login": _login, ...anonymous } = remote();
    assert.equal((await request(port, { url: "/v1/devices/self", headers: { ...anonymous, ...bearer } })).status, 403);
    assert.equal((await request(port, { url: "/v1/devices/self", headers: { ...remote({ "tailscale-user-login": "them@example.com" }), ...bearer } })).status, 403);
    assert.equal((await request(port, { url: "/v1/devices/self", headers: { ...remote(), ...bearer } })).status, 200);
  });

  it("honours the remote Host and Origin only while remote is on and verified", async () => {
    const { controlToken } = await pairPhone();
    const bearer = { authorization: `Bearer ${controlToken}` };
    assert.equal((await request(port, { url: "/v1/devices/self", headers: { ...remote({ origin: "http://127.0.0.1:5174" }), ...bearer } })).status, 403, "a loopback Origin on a remote request");
    assert.equal((await request(port, { url: "/v1/devices/self", headers: { ...remote({ host: "evil.ts.net:9443" }), ...bearer } })).status, 421);
    remoteOn(box.paths.controlDir, { verifiedAt: new Date(Date.now() - 26 * 60_000).toISOString() });
    assert.equal((await request(port, { url: "/v1/devices/self", headers: { ...remote(), ...bearer } })).status, 421, "stale: remote reads as off");
    remoteOn(box.paths.controlDir, { state: "off", off: { at: new Date().toISOString(), reason: "test" } });
    assert.equal((await request(port, { url: "/v1/devices/self", headers: { ...remote(), ...bearer } })).status, 421);
    assert.equal((await request(port, { url: "/v1/devices/self", headers: { ...remote({ host: `127.0.0.1:${port}` }), ...bearer } })).status, 403, "rewritten Host while off: remote, refused");
  });

  it("claims: remote only, JSON, the remote Origin, a valid code; codes only from the computer while remote is on", async () => {
    assert.equal((await request(port, { method: "POST", url: "/v1/devices/codes", headers: { ...remote(), ...masterAuth(), ...json }, body: {} })).status, 403);
    const code = await request(port, { method: "POST", url: "/v1/devices/codes", headers: { ...masterAuth(), ...json }, body: {} });
    assert.match(code.json.link, new RegExp(`^https://${HOST.replace(/\./g, "\\.")}/pair/phone#code=`));
    assert.equal((await request(port, { method: "POST", url: "/v1/devices/claim", headers: { ...json, origin: "http://127.0.0.1:5174" }, body: { code: code.json.code } })).status, 403, "a local claim");
    assert.equal((await request(port, { method: "POST", url: "/v1/devices/claim", headers: remote(), body: { code: code.json.code } })).status, 415, "not JSON");
    const { origin: _origin, ...noOrigin } = remote();
    assert.equal((await request(port, { method: "POST", url: "/v1/devices/claim", headers: { ...noOrigin, ...json }, body: { code: code.json.code } })).status, 403, "no Origin");
    assert.equal((await request(port, { method: "POST", url: "/v1/devices/claim", headers: { ...remote(), ...json }, body: { code: "AAAA-AAAA-AAAA" } })).status, 401);
    const claimed = await request(port, { method: "POST", url: "/v1/devices/claim", headers: { ...remote(), ...json }, body: { code: code.json.code, label: "Pixel" } });
    assert.equal(claimed.status, 200);
    assert.equal(claimed.headers["cache-control"], "no-store");
    assert.equal(claimed.json.server.url, `https://${HOST}:8443`);
    assert.equal(claimed.json.server.pairingCode, `pairing-for-${claimed.json.device.id}`);
    assert.equal(minted.at(-1), claimed.json.device.id);
    remoteOn(box.paths.controlDir, { state: "off", off: { at: new Date().toISOString(), reason: "test" } });
    assert.equal((await request(port, { method: "POST", url: "/v1/devices/codes", headers: { ...masterAuth(), ...json }, body: {} })).json.code, "remote_off");
  });

  it("a device token: only from its Origin, only remotely, only its scopes", async () => {
    const { controlToken, device } = await pairPhone();
    const bearer = { authorization: `Bearer ${controlToken}` };
    const self = await request(port, { url: "/v1/devices/self", headers: { ...remote(), ...bearer } });
    assert.deepEqual(self.json.scopes, DEVICE_SCOPES);
    assert.equal(self.json.device.id, device.id);
    assert.ok(self.json.renewDueAt);
    assert.equal((await request(port, { url: "/v1/devices/self", headers: bearer })).status, 401, "a device token on a local request");
    assert.equal((await request(port, { url: "/v1/devices/self", headers: { ...remote({ origin: "https://other.tail1234.ts.net" }), ...bearer } })).status, 403);
    assert.equal((await request(port, { url: "/v1/bots", headers: { ...remote(), ...bearer } })).status, 200);
    // Searching the group chats is a read like their log: a phone gets past the scope (503 here: no room host), never local_only.
    for (const url of ["/v1/search/rooms?q=cheapest", "/v1/rooms/crew/log"]) {
      const read = await request(port, { url, headers: { ...remote(), ...bearer } });
      assert.equal(read.status, 503, `${url}: ${JSON.stringify(read.json)}`);
    }
    for (const [method, url] of [["POST", "/v1/bots-provider/ensure"], ["GET", "/v1/executor"], ["GET", "/v1/devices"], ["POST", "/v1/devices/codes"], ["POST", "/v1/notifications/test"], ["PUT", "/v1/limits"], ["POST", "/v1/remote/off"], ["DELETE", "/v1/connectors/scout"], ["GET", "/v1/providers/claude"], ["POST", "/v1/providers/claude/install"], ["POST", "/v1/providers/claude/sign-in"], ["POST", "/v1/providers/claude/sign-in/code"], ["POST", "/v1/providers/claude/sign-in/cancel"]]) {
      const answer = await request(port, { method, url, headers: { ...remote(), ...bearer, ...(method === "GET" ? {} : json) }, ...(method === "GET" ? {} : { body: {} }) }).catch((error) => {
        throw new Error(`${method} ${url}: ${error.message}`);
      });
      assert.equal(answer.status, 403, `${method} ${url}`);
      assert.equal(answer.json.code, "local_only");
      assert.equal(answer.json.error, "Change this on your computer.");
    }
    const quieter = await request(port, { method: "PUT", url: "/v1/notifications", headers: { ...remote(), ...bearer, ...json }, body: { privacy: "title-only" } });
    assert.equal(quieter.status, 200);
    assert.equal(quieter.json.config.topic, null, "a phone never reads the ntfy topic");
    assert.equal((await request(port, { method: "PUT", url: "/v1/notifications", headers: { ...remote(), ...bearer, ...json }, body: { topic: "mine" } })).json.code, "local_only");
    assert.equal((await request(port, { method: "PUT", url: "/v1/bots/scout/limits", headers: { ...remote(), ...bearer, ...json }, body: { runsPerDay: 100 } })).json.code, "local_only");
  });

  it("the group chat search is refused (403 local_only) to a phone credential whose scopes don't reach it, as the room log is, and so is a call with no bearer", async () => {
    const { controlToken, device } = await pairPhone("Narrow phone");
    const bearer = { authorization: `Bearer ${controlToken}` };
    // The same phone, its stored scopes narrowed to ones that don't include `read` (the route's).
    const file = path.join(box.paths.controlDir, "devices.json");
    const stored = JSON.parse(fs.readFileSync(file, "utf8"));
    stored.devices = stored.devices.map((entry) => (entry.id === device.id ? { ...entry, scopes: ["approve", "device:self"] } : entry));
    fs.writeFileSync(file, JSON.stringify(stored), { mode: 0o600 });
    for (const url of ["/v1/search/rooms?q=cheapest", "/v1/rooms/crew/log"]) {
      const refused = await request(port, { url, headers: { ...remote(), ...bearer } });
      assert.equal(refused.status, 403, `${url}: ${JSON.stringify(refused.json)}`);
      assert.equal(refused.json.code, "local_only");
      assert.equal(refused.json.scope, "read");
    }
    // With no bearer at all, remotely, the search is refused exactly as the room log is (the local 401 is roomSearch.test.mjs's).
    const bare = await Promise.all(["/v1/search/rooms?q=cheapest", "/v1/rooms/crew/log"].map((url) => request(port, { url, headers: remote() })));
    assert.ok(bare[0].status >= 400, JSON.stringify(bare[0].json));
    assert.deepEqual([bare[0].status, bare[0].json], [bare[1].status, bare[1].json]);
  });

  it("one origin (v0.4 M4): a same-origin read stands for its Origin by Sec-Fetch-Site on the remote name, and nothing else does", async () => {
    remoteOn(box.paths.controlDir, { layout: "one-origin", ports: { web: 443, server: 443, launcher: 443 }, targets: { web: 5174, server: 4776, launcher: 4779, router: 4778 } });
    const one = (extra = {}) => ({ host: HOST, "tailscale-user-login": OWNER, origin: WEB, "x-forwarded-for": "100.64.0.7", ...extra });
    const code = await request(port, { method: "POST", url: "/v1/devices/codes", headers: { ...masterAuth(), ...json }, body: {} });
    assert.match(code.json.link, new RegExp(`^https://${HOST.replace(/\./g, "\\.")}/pair/phone#code=`));
    const claimed = await request(port, { method: "POST", url: "/v1/devices/claim", headers: { ...one(), ...json }, body: { code: code.json.code, label: "Pixel" } });
    assert.equal(claimed.status, 200);
    assert.equal(claimed.json.server.url, WEB, "the server is the same origin");
    const bearer = { authorization: `Bearer ${claimed.json.controlToken}` };
    const { origin: _origin, ...read } = one();
    const sameOrigin = { ...read, "sec-fetch-site": "same-origin" };
    assert.equal((await request(port, { url: "/v1/devices/self", headers: { ...sameOrigin, ...bearer } })).status, 200, "a same-origin GET");
    assert.equal((await request(port, { url: "/v1/devices/self", headers: { ...one(), ...bearer } })).status, 200, "an Origin, as before");
    for (const [why, headers, extra = {}] of [
      ["no Origin and no Sec-Fetch-Site", read],
      ["same-site (another port on the name: the user's own T3, say)", { ...read, "sec-fetch-site": "same-site" }],
      ["cross-site", { ...read, "sec-fetch-site": "cross-site" }],
      ["none (typed in the address bar)", { ...read, "sec-fetch-site": "none" }],
      ["a POST without an Origin", { ...sameOrigin, ...json }, { method: "POST", url: "/v1/devices/self/renew", body: {} }],
      ["another Origin", { ...one({ origin: "https://other.tail1234.ts.net" }), "sec-fetch-site": "same-origin" }],
    ]) {
      const answer = await request(port, { url: "/v1/devices/self", headers: { ...headers, ...bearer }, ...extra });
      assert.ok([401, 403].includes(answer.status), `${why}: ${answer.status}`);
    }
    // The rule is the one origin's only: a three-origin record keeps Origin mandatory.
    remoteOn(box.paths.controlDir);
    assert.equal((await request(port, { url: "/v1/devices/self", headers: { ...read, host: LAUNCHER_HOST, "sec-fetch-site": "same-origin", ...bearer } })).status, 401);
    // And never on a loopback Host carrying the proxy headers (only the router's remote name).
    remoteOn(box.paths.controlDir, { layout: "one-origin", ports: { web: 443, server: 443, launcher: 443 }, targets: { web: 5174, server: 4776, launcher: 4779, router: 4778 } });
    assert.ok([401, 421].includes((await request(port, { url: "/v1/devices/self", headers: { ...sameOrigin, host: `127.0.0.1:${port}`, ...bearer } })).status));
  });

  it("revoke: the device's next call is a 401, its sessions are revoked; Sign out this phone does the same", async () => {
    const first = await pairPhone("one");
    const second = await pairPhone("two");
    const gone = await request(port, { method: "DELETE", url: `/v1/devices/${first.device.id}`, headers: masterAuth() });
    assert.equal(gone.json.revoked, true);
    assert.equal(revoked.at(-1).id, first.device.id);
    assert.equal((await request(port, { url: "/v1/devices/self", headers: { ...remote(), authorization: `Bearer ${first.controlToken}` } })).status, 401);
    const self = await request(port, { method: "DELETE", url: "/v1/devices/self", headers: { ...remote(), authorization: `Bearer ${second.controlToken}` } });
    assert.equal(self.json.revoked, true);
    assert.equal((await request(port, { url: "/v1/devices/self", headers: { ...remote(), authorization: `Bearer ${second.controlToken}` } })).status, 401);
    const third = await pairPhone("three");
    const all = await request(port, { method: "DELETE", url: "/v1/devices", headers: masterAuth() });
    assert.ok(all.json.revoked.some((entry) => entry.id === third.device.id));
  });

  /** Backdates a device's pairing (as if it were paired 24 days ago): its renewal is due. */
  const backdate = (id) => {
    const file = path.join(box.paths.controlDir, "devices.json");
    const stored = JSON.parse(fs.readFileSync(file, "utf8"));
    for (const device of stored.devices) if (device.id === id) device.createdAt = device.lastSeenAt = new Date(Date.now() - 24 * 86_400_000).toISOString();
    fs.writeFileSync(file, JSON.stringify(stored), { mode: 0o600 });
  };
  const renew = (token) => request(port, { method: "POST", url: "/v1/devices/self/renew", headers: { ...remote(), authorization: `Bearer ${token}`, ...json }, body: {} });

  it("renew: only when due, a fresh pairing and a rotated token, then the sessions from before go", async () => {
    const phone = await pairPhone();
    const early = await renew(phone.controlToken);
    assert.equal(early.status, 409, "not due right after pairing (security review: no fresh pairing on demand)");
    assert.equal(early.json.code, "not_due");
    backdate(phone.device.id);
    const renewed = await renew(phone.controlToken);
    assert.equal(renewed.status, 200);
    assert.notEqual(renewed.json.controlToken, phone.controlToken);
    assert.equal(renewed.json.server.pairingCode, `pairing-for-${phone.device.id}`);
    const done = await request(port, { method: "POST", url: "/v1/devices/self/renewed", headers: { ...remote(), authorization: `Bearer ${renewed.json.controlToken}`, ...json }, body: {} });
    assert.equal(done.status, 200);
    assert.equal(revoked.at(-1).id, phone.device.id);
    assert.equal(typeof revoked.at(-1).before, "number");
    assert.equal((await request(port, { url: "/v1/devices/self", headers: { ...remote(), authorization: `Bearer ${phone.controlToken}` } })).status, 401, "the old token stopped once the new one was used");
    assert.equal((await renew(renewed.json.controlToken)).json.code, "not_due", "renewed: not due again for weeks");
  });

  it("a renewal retried with the token a lost answer left keeps that token, a few a day at most", async () => {
    const phone = await pairPhone();
    backdate(phone.device.id);
    const first = await renew(phone.controlToken);
    assert.equal(first.status, 200);
    // The answer was lost: the phone retries with the token it still has (the previous one).
    const retry = await renew(phone.controlToken);
    assert.equal(retry.status, 200, "a retry is allowed although the renewal is done");
    assert.equal((await request(port, { url: "/v1/devices/self", headers: { ...remote(), authorization: `Bearer ${phone.controlToken}` } })).status, 200, "the first token still works (the first previous is kept)");
    assert.equal((await renew(phone.controlToken)).status, 200);
    assert.equal((await renew(phone.controlToken)).status, 429, "at most 3 renewals a day");
  });

  it("a phone reads bot.json and the memory list through the launcher, never through a link", async () => {
    const { controlToken } = await pairPhone("reader");
    const bearer = { authorization: `Bearer ${controlToken}` };
    const folder = path.join(box.paths.projectsDir, "scout");
    fs.mkdirSync(path.join(folder, "memory", "people"), { recursive: true });
    fs.writeFileSync(path.join(folder, "bot.json"), '{"id":"scout"}');
    fs.writeFileSync(path.join(folder, "MEMORY.md"), "# m");
    fs.writeFileSync(path.join(folder, "memory", "people", "ana.md"), "Ana");
    fs.writeFileSync(path.join(folder, "memory", "AGENTS.md"), "instructions, never memory");
    fs.writeFileSync(path.join(box.root, "secret.md"), "outside");
    fs.symlinkSync(path.join(box.root, "secret.md"), path.join(folder, "memory", "linked.md"));
    const spec = await request(port, { url: "/v1/bots/scout/spec", headers: { ...remote(), ...bearer } });
    assert.deepEqual(spec.json, { contents: '{"id":"scout"}' });
    const listed = await request(port, { url: "/v1/bots/scout/memory", headers: { ...remote(), ...bearer } });
    // Without fd paths (macOS) a phone gets root-level files only: a folder could be swapped mid-read (fsguard.mjs).
    assert.deepEqual(listed.json.files.map((file) => file.path), fdChecksAvailable() ? ["MEMORY.md", "memory/people/ana.md"] : ["MEMORY.md"]);
    assert.equal((await request(port, { url: "/v1/bots/nobody/spec", headers: { ...remote(), ...bearer } })).status, 404);
    assert.equal((await request(port, { url: "/v1/bots/..%2Fx/spec", headers: { ...remote(), ...bearer } })).status, 400);
  });

  it("at start: phones unseen 60 days go, and orphaned device credentials are reconciled; after a revoke, again", async () => {
    const other = machine();
    try {
      ensureControlToken(other.paths.controlDir);
      remoteOn(other.paths.controlDir);
      const old = new Date(Date.now() - 61 * 86_400_000).toISOString();
      fs.writeFileSync(path.join(other.paths.controlDir, "devices.json"), JSON.stringify({ version: 1, devices: [{ id: "dev_00000000000000aa", label: "Old", createdAt: old, lastSeenAt: old, origin: WEB, scopes: [...DEVICE_SCOPES], tokenHash: "sha256-00", previous: null, renewedAt: null }] }), { mode: 0o600 });
      const swept = [];
      const scheduled = [];
      const sessions = { mintPairing: (id) => ({ credential: `p-${id}` }), revokeSessions: (id) => (swept.push(id), 0), reconcile: (known) => (swept.push(`reconcile:${(typeof known === "function" ? known() : known).join(",")}`), 0) };
      const started = await startControlServer({ port: 0, paths: other.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, deviceSessions: sessions, scheduleSweep: (run, ms) => scheduled.push({ run, ms }) });
      try {
        assert.deepEqual(started.devices.list(), [], "the old phone was dropped");
        assert.ok(swept.includes("dev_00000000000000aa"), "its sessions and pairings revoked");
        for (const job of scheduled.splice(0)) job.run();
        assert.ok(swept.includes("reconcile:"), "reconciled at start");
        const code = started.devices.mintCode();
        const claimed = started.devices.claim({ code: code.code, origin: WEB });
        const masterToken = fs.readFileSync(path.join(other.paths.controlDir, "token"), "utf8").trim();
        await request(started.address().port, { method: "DELETE", url: `/v1/devices/${claimed.device.id}`, headers: { authorization: `Bearer ${masterToken}` } });
        assert.deepEqual(scheduled.map((job) => job.ms), [5_000, 30_000, 120_000, 300_000], "reconciled again for a few minutes after a revoke");
      } finally {
        started.close();
      }
    } finally {
      other.cleanup();
    }
  });

  it("on macOS a phone reads out/ and memory inside folders (O_NOFOLLOW_ANY), and still adds nothing to inbox/", { skip: process.platform !== "darwin" && "macOS's open flags" }, async () => {
    const { controlToken } = await pairPhone("macreal");
    const bearer = { authorization: `Bearer ${controlToken}` };
    const folder = path.join(box.paths.projectsDir, "macreal");
    fs.mkdirSync(path.join(folder, "memory", "people"), { recursive: true });
    fs.mkdirSync(path.join(folder, "out", "q3"), { recursive: true });
    fs.writeFileSync(path.join(folder, "bot.json"), "{}");
    fs.writeFileSync(path.join(folder, "memory", "people", "ana.md"), "Ana");
    fs.writeFileSync(path.join(folder, "out", "q3", "r.txt"), "report");
    const listed = await request(port, { url: "/v1/bots/macreal/files/out", headers: { ...remote(), ...bearer } });
    assert.deepEqual(listed.json.files.map((file) => file.path), ["out/q3/r.txt"]);
    const file = await request(port, { url: "/v1/bots/macreal/files/out/q3/r.txt", headers: { ...remote(), ...bearer } });
    assert.equal(file.status, 200);
    assert.equal((await request(port, { url: "/v1/bots/macreal/memory/memory/people/ana.md", headers: { ...remote(), ...bearer } })).json.contents, "Ana");
    const upload = await request(port, { method: "PUT", url: "/v1/bots/macreal/files/inbox/a.txt", headers: { ...remote(), ...bearer, "content-type": "application/octet-stream" }, body: "x" });
    assert.equal(upload.json.code, "no_fd_check", "a write into a folder still goes by path on macOS");
  });

  it("on a host with neither /proc nor O_NOFOLLOW_ANY a phone gets no files and only root-level memory (round 3)", async () => {
    const { controlToken } = await pairPhone("mac");
    const bearer = { authorization: `Bearer ${controlToken}` };
    const folder = path.join(box.paths.projectsDir, "macbot");
    fs.mkdirSync(path.join(folder, "memory"), { recursive: true });
    fs.mkdirSync(path.join(folder, "out"), { recursive: true });
    fs.writeFileSync(path.join(folder, "bot.json"), "{}");
    fs.writeFileSync(path.join(folder, "MEMORY.md"), "root");
    fs.writeFileSync(path.join(folder, "memory", "a.md"), "nested");
    fs.writeFileSync(path.join(folder, "out", "r.txt"), "out");
    const real = Object.getOwnPropertyDescriptor(process, "platform");
    Object.defineProperty(process, "platform", { value: "freebsd", configurable: true });
    // No /proc either.
    const cjsFs = createRequire(import.meta.url)("node:fs");
    const readlink = cjsFs.readlinkSync;
    cjsFs.readlinkSync = (file, ...rest) => {
      if (String(file).startsWith("/proc/self/fd/")) throw Object.assign(new Error("no /proc"), { code: "ENOENT" });
      return readlink(file, ...rest);
    };
    syncBuiltinESMExports();
    try {
      const files = await request(port, { url: "/v1/bots/macbot/files/out", headers: { ...remote(), ...bearer } });
      assert.equal(files.status, 409);
      assert.equal(files.json.code, "no_fd_check");
      const listed = await request(port, { url: "/v1/bots/macbot/memory", headers: { ...remote(), ...bearer } });
      assert.deepEqual(listed.json.files.map((file) => file.path), ["MEMORY.md"]);
      assert.equal((await request(port, { url: "/v1/bots/macbot/memory/MEMORY.md", headers: { ...remote(), ...bearer } })).status, 200);
      assert.equal((await request(port, { url: "/v1/bots/macbot/memory/memory/a.md", headers: { ...remote(), ...bearer } })).json.code, "no_fd_check");
      // The computer's own requests are unchanged.
      assert.equal((await request(port, { url: "/v1/bots/macbot/files/out", headers: { authorization: `Bearer ${master}` } })).status, 200);
    } finally {
      Object.defineProperty(process, "platform", real);
      cjsFs.readlinkSync = readlink;
      syncBuiltinESMExports();
    }
  });

  it("a phone's memory write never lands outside the Bot folder, whatever its shell swaps (round 4)", { skip: process.platform !== "linux" && "the fd write path is Linux's" }, async () => {
    const { controlToken } = await pairPhone("writer");
    const bearer = { authorization: `Bearer ${controlToken}`, "content-type": "application/json" };
    const folder = path.join(box.paths.projectsDir, "racer");
    const a = path.join(folder, "memory", "a");
    fs.mkdirSync(a, { recursive: true });
    fs.writeFileSync(path.join(folder, "bot.json"), "{}");
    const outside = fs.mkdtempSync(path.join(box.root, "outside-"));
    const cjsFs = createRequire(import.meta.url)("node:fs");
    const original = { openSync: cjsFs.openSync, renameSync: cjsFs.renameSync };
    const toLink = () => {
      if (fs.lstatSync(a).isSymbolicLink()) return;
      original.renameSync(a, `${a}.real`);
      fs.symlinkSync(outside, a);
    };
    // The Bot's shell swaps memory/a for a link to outside when the temp file opens and at the rename.
    cjsFs.openSync = (file, flags, ...rest) => {
      if (typeof flags === "number" && (flags & fs.constants.O_CREAT) !== 0 && String(file).includes(".tmp-")) toLink();
      return original.openSync(file, flags, ...rest);
    };
    cjsFs.renameSync = (from, to) => {
      toLink();
      return original.renameSync(from, to);
    };
    syncBuiltinESMExports();
    let answer;
    try {
      answer = await request(port, { method: "PUT", url: "/v1/bots/racer/memory/memory/a/evil.md", headers: { ...remote(), ...bearer }, body: { contents: "PHONE-CONTROLLED" } });
    } finally {
      Object.assign(cjsFs, original);
      syncBuiltinESMExports();
    }
    assert.notEqual(answer.status, 200);
    assert.deepEqual(fs.readdirSync(outside), [], "nothing planted outside the Bot folder");
  });

  it("claims are rate-limited in total (every remote peer is loopback)", async () => {
    const limited = await startControlServer({ port: 0, paths: box.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, deviceSessions, claimsPerMinute: 2 });
    const limitedPort = limited.address().port;
    try {
      const statuses = [];
      for (let index = 0; index < 3; index += 1) statuses.push((await request(limitedPort, { method: "POST", url: "/v1/devices/claim", headers: { ...remote(), ...json }, body: { code: "AAAA-AAAA-AAAA" } })).status);
      assert.deepEqual(statuses, [401, 401, 429]);
    } finally {
      limited.close();
    }
  });

  it("every route has a scope, and every scope entry names a route", () => {
    const keys = server.routeKeys();
    for (const key of keys) assert.ok(ROUTE_SCOPES[key], `no scope for ${key}`);
    for (const key of Object.keys(ROUTE_SCOPES)) assert.ok(keys.includes(key), `stale scope entry ${key}`);
    for (const scope of Object.values(ROUTE_SCOPES)) assert.ok(ALL_SCOPES.includes(scope), scope);
    // The phone's scopes: everything but admin, device:mint and the T3 guard's.
    assert.deepEqual(ALL_SCOPES.filter((scope) => !DEVICE_SCOPES.includes(scope)), ["admin", "device:mint", "t3-guard"]);
  });
});

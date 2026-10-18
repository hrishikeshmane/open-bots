// Web Push from the launcher (src/notify/webpush.mjs, subscriptions.mjs, the pipeline's channel and
// the control routes): RFC 8291 and RFC 8292 against their published vectors, the endpoint and key
// checks (SSRF), a local stand-in for a push service, the subscription store and the routes.
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { remoteOffPayload as kitRemoteOffPayload, webPushTestPayload as kitTestPayload } from "../../../packages/bot-kit/src/notify/webpush.ts";
import { controlPaths } from "../src/control/config.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { checkNotificationsProtection, normalizeConfig, readNotificationsConfig, writeNotifications } from "../src/notify/config.mjs";
import { remoteOffPayload, remoteOffWords, webPushTestPayload } from "../src/notify/control.mjs";
import { createPushPipeline } from "../src/notify/pipeline.mjs";
import { cleanLabel, MAX_SUBSCRIPTIONS, readSubscriptions, removeSubscription, subscriptionView, upsertSubscription } from "../src/notify/subscriptions.mjs";
import {
  decryptWebPush,
  encryptWebPush,
  ensureVapidKeys,
  fromB64url,
  parsePushEndpoint,
  parseSubscriptionKeys,
  pushTopic,
  readVapidKeys,
  topicSecret,
  sendWebPush,
  vapidJwt,
  vapidSigner,
  verifyVapidJwt,
  webPushTestService,
} from "../src/notify/webpush.mjs";
import { resolveLayout } from "../src/paths.mjs";

const unwrap = (text) => text.replace(/\s+/g, "");

// RFC 8291 §5 and Appendix A (https://www.rfc-editor.org/rfc/rfc8291), verbatim.
const RFC8291 = {
  plaintext: "When I grow up, I want to be a watermelon",
  authSecret: "BTBZMqHH6r4Tts7J_aSIgg",
  uaPrivate: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
  uaPublic: unwrap("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcx aOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"),
  asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  asPublic: unwrap("BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIg Dll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8"),
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  header: unwrap("DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z 9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml mlMoZIIgDll6e3vCYLocInmYWAmS6Tlz AC8wEqKK6PBru3jl7A8"),
  body: unwrap(`DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml
   mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT
   pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN`),
};

// RFC 8292 §2.4, Figure 1 (https://www.rfc-editor.org/rfc/rfc8292), verbatim.
const RFC8292 = {
  jwt: unwrap(`eyJ0eXAiOiJKV1QiLCJhbGciOiJFUzI1NiJ9.eyJhdWQiOiJodHRwczovL3
        B1c2guZXhhbXBsZS5uZXQiLCJleHAiOjE0NTM1MjM3NjgsInN1YiI6Im1ha
        Wx0bzpwdXNoQGV4YW1wbGUuY29tIn0.i3CYb7t4xfxCDquptFOepC9GAu_H
        LGkMlMuCGSK2rpiUfnK9ojFwDXb1JrErtmysazNjjvW2L9OkSSHzvoD1oA`),
  k: unwrap(`BA1Hxzyi1RUM1b5wjxsn7nGxAszw2u61m164i3MrAIxHF6YK5h4SDYic-dR
        uU_RCPCfA5aq9ojSwk5Y2EmClBPs`),
};

function fakeMachine() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-webpush-")));
  const state = path.join(root, "home", "opne-bots-dev");
  fs.mkdirSync(state, { recursive: true });
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  const paths = controlPaths(layout, { home: path.join(root, "home") });
  return { root, layout, paths, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

/** A browser's side of a subscription: its key pair and auth secret, and `toJSON()` for an endpoint. */
function browser(endpoint) {
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  return { privateKey: ecdh.getPrivateKey(), auth, json: { endpoint, keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: auth.toString("base64url") } } };
}

/** A local stand-in for a push service: records each push, answers `behavior.status`. */
async function fakePushService() {
  const received = [];
  const behavior = { status: 201, redirect: false };
  const server = http.createServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      received.push({ method: request.method, url: request.url, headers: request.headers, body: Buffer.concat(chunks) });
      if (behavior.redirect) {
        response.writeHead(307, { location: "http://169.254.169.254/latest/meta-data/" });
        return response.end();
      }
      response.writeHead(behavior.status, { "content-type": "text/plain" });
      response.end("service-detail-never-shown");
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return { origin, received, behavior, close: () => new Promise((resolve) => server.close(resolve)) };
}

function request(port, { method = "GET", url = "/v1/notifications", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve({ status: res.statusCode, raw, json: raw ? JSON.parse(raw) : null });
      });
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

describe("RFC 8291 (aes128gcm) against the RFC's own example", () => {
  it("encrypts to exactly the RFC's message with its sender key and salt", () => {
    const sender = crypto.createECDH("prime256v1");
    sender.setPrivateKey(fromB64url(RFC8291.asPrivate));
    assert.equal(sender.getPublicKey().toString("base64url"), RFC8291.asPublic);
    const body = encryptWebPush(Buffer.from(RFC8291.plaintext), { p256dh: RFC8291.uaPublic, auth: RFC8291.authSecret }, { sender, salt: fromB64url(RFC8291.salt) });
    assert.equal(body.subarray(0, 86).toString("base64url"), RFC8291.header, "the 86-byte header (salt, rs 4096, keyid)");
    assert.equal(body.toString("base64url"), RFC8291.body);
    // 86 (header) + 41 (plaintext) + 1 (delimiter) + 16 (tag): the RFC's body is 144 bytes, though its
    // example request says Content-Length: 145.
    assert.equal(body.length, 144);
  });

  it("decrypts the RFC's message with the receiver's key, and round-trips a fresh push", () => {
    const { plaintext } = decryptWebPush(Buffer.from(RFC8291.body, "base64url"), { privateKey: RFC8291.uaPrivate, auth: RFC8291.authSecret });
    assert.equal(plaintext.toString("utf8"), RFC8291.plaintext);
    const device = browser("https://fcm.googleapis.com/fcm/send/x");
    const first = encryptWebPush(Buffer.from('{"v":1}'), device.json.keys);
    const second = encryptWebPush(Buffer.from('{"v":1}'), device.json.keys);
    assert.notEqual(first.toString("hex"), second.toString("hex"), "a fresh salt and sender key every push");
    assert.equal(decryptWebPush(first, { privateKey: device.privateKey, auth: device.auth }).plaintext.toString(), '{"v":1}');
    assert.throws(() => decryptWebPush(first, { privateKey: browser("x").privateKey, auth: device.auth }), "another device can't read it");
  });

  it("refuses a payload too large for one record", () => {
    const device = browser("https://fcm.googleapis.com/fcm/send/x");
    assert.throws(() => encryptWebPush(Buffer.alloc(4000), device.json.keys), { code: "push_too_large" });
  });
});

describe("RFC 8292 (VAPID)", () => {
  it("verifies the RFC's example token with the RFC's key, and nothing tampered", () => {
    assert.equal(verifyVapidJwt(RFC8292.jwt, RFC8292.k), true);
    const [header, claims] = RFC8292.jwt.split(".");
    assert.deepEqual(JSON.parse(Buffer.from(header, "base64url")), { typ: "JWT", alg: "ES256" });
    assert.deepEqual(JSON.parse(Buffer.from(claims, "base64url")), { aud: "https://push.example.net", exp: 1453523768, sub: "mailto:push@example.com" });
    const forged = `${header}.${Buffer.from(JSON.stringify({ aud: "https://push.example.net", exp: 9999999999, sub: "mailto:push@example.com" })).toString("base64url")}.${RFC8292.jwt.split(".")[2]}`;
    assert.equal(verifyVapidJwt(forged, RFC8292.k), false);
  });

  it("signs ES256 tokens that verify with the install's public key; the key file is 0600 and stable", () => {
    const machine = fakeMachine();
    try {
      const keys = ensureVapidKeys(machine.paths);
      assert.equal(fromB64url(keys.publicKey).length, 65);
      assert.equal(fs.statSync(path.join(machine.paths.notificationsDir, "secrets", "vapid.json")).mode & 0o777, 0o600);
      assert.equal(ensureVapidKeys(machine.paths).publicKey, keys.publicKey, "minted once");
      const jwt = vapidJwt(keys.privateKey, { audience: "https://fcm.googleapis.com", nowS: 1_800_000_000 });
      assert.equal(verifyVapidJwt(jwt, keys.publicKey), true);
      const claims = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url"));
      assert.deepEqual(claims, { aud: "https://fcm.googleapis.com", exp: 1_800_000_000 + 12 * 3600, sub: "mailto:openbots@localhost" });
      const header = vapidSigner(keys, { now: () => 1_800_000_000_000 })("https://web.push.apple.com");
      assert.match(header, new RegExp(`^vapid t=[^,]+, k=${keys.publicKey}$`));
      assert.equal(verifyVapidJwt(header.slice(8, header.indexOf(",")), keys.publicKey), true);
    } finally {
      machine.cleanup();
    }
  });
});

describe("endpoints and keys (what a browser may hand the launcher)", () => {
  it("accepts the known push services only, https, no credentials or fragment", () => {
    for (const ok of [
      "https://fcm.googleapis.com/fcm/send/abc:def",
      "https://web.push.apple.com/QGuQyavXutnMH",
      "https://updates.push.services.mozilla.com/wpush/v2/gAAAA",
      "https://wns2-par02p.notify.windows.com/w/?token=BQYAAA",
    ]) {
      assert.equal(parsePushEndpoint(ok).test, false, ok);
    }
    assert.equal(parsePushEndpoint("https://wns2-par02p.notify.windows.com/w/?token=BQYAAA").path, "/w/?token=BQYAAA", "the query reaches WNS");
    const refused = [
      ["http://fcm.googleapis.com/fcm/send/x", "bad_url"],
      ["https://fcm.googleapis.com.evil.test/x", "push_service_unknown"],
      ["https://evilfcm.googleapis.com/x", "push_service_unknown"],
      ["https://push.example.net/x", "push_service_unknown"],
      ["https://127.0.0.1/x", "push_service_unknown"],
      ["https://[::1]/x", "push_service_unknown"],
      ["https://169.254.169.254/latest", "push_service_unknown"],
      ["https://user:pw@fcm.googleapis.com/x", "bad_url"],
      ["https://fcm.googleapis.com/x#frag", "bad_url"],
      [`https://fcm.googleapis.com/${"x".repeat(1100)}`, "bad_url"],
      ["not a url", "bad_url"],
      [42, "bad_url"],
    ];
    for (const [endpoint, code] of refused) assert.throws(() => parsePushEndpoint(endpoint), { code }, String(endpoint));
  });

  it("the simulated push service is a dev launcher's, on exactly its loopback origin", () => {
    assert.equal(webPushTestService({ dev: true, env: { OPEN_BOTS_WEBPUSH_TEST_SERVICE: "http://127.0.0.1:43123" } }), "http://127.0.0.1:43123");
    assert.equal(webPushTestService({ dev: false, env: { OPEN_BOTS_WEBPUSH_TEST_SERVICE: "http://127.0.0.1:43123" } }), null, "never a prod launcher");
    for (const bad of ["http://10.0.0.1:43123", "https://127.0.0.1:43123", "http://127.0.0.1:80", "http://localhost:43123", "http://127.0.0.1:43123/x"]) {
      assert.equal(webPushTestService({ dev: true, env: { OPEN_BOTS_WEBPUSH_TEST_SERVICE: bad } }), null, bad);
    }
    assert.equal(parsePushEndpoint("http://127.0.0.1:43123/push/a", { testService: "http://127.0.0.1:43123" }).test, true);
    assert.throws(() => parsePushEndpoint("http://127.0.0.1:43124/push/a", { testService: "http://127.0.0.1:43123" }), { code: "bad_url" });
  });

  it("keys must be a P-256 point and a 16-byte secret", () => {
    const good = browser("x").json.keys;
    assert.equal(parseSubscriptionKeys(good).p256dh, good.p256dh);
    const offCurve = Buffer.alloc(65, 1);
    offCurve[0] = 4;
    for (const keys of [{}, { ...good, auth: "short" }, { ...good, p256dh: offCurve.toString("base64url") }, { ...good, p256dh: Buffer.alloc(33, 2).toString("base64url") }, { ...good, p256dh: "!!!" }, null]) {
      assert.throws(() => parseSubscriptionKeys(keys), { code: "bad_subscription" });
    }
  });
});

describe("sending (pinned egress, a local push service)", () => {
  let service;
  before(async () => {
    service = await fakePushService();
  });
  after(() => service.close());

  it("refuses a known push service's name that resolves somewhere private, loopback or reserved", async () => {
    const device = browser("https://fcm.googleapis.com/fcm/send/abc");
    const keys = { publicKey: null, privateKey: null };
    const sign = () => "vapid t=x, k=y";
    for (const [address, code] of [["10.0.0.7", "private_address"], ["127.0.0.1", "private_address"], ["100.100.100.200", "blocked_address"], ["169.254.169.254", "blocked_address"], ["fd00:ec2::254", "blocked_address"]]) {
      const lookup = async () => [{ address, family: address.includes(":") ? 6 : 4 }];
      await assert.rejects(sendWebPush(device.json, Buffer.from("{}"), { sign, lookup }), { code }, address);
    }
    // One public and one private answer: refused as a whole.
    const mixed = async () => [{ address: "142.250.0.1", family: 4 }, { address: "192.168.1.9", family: 4 }];
    await assert.rejects(sendWebPush(device.json, Buffer.from("{}"), { sign, lookup: mixed }), { code: "private_address" });
    void keys;
  });

  it("posts the encrypted payload with TTL, Urgency, Topic and a VAPID token for the service's origin", async () => {
    const machine = fakeMachine();
    try {
      const keys = ensureVapidKeys(machine.paths);
      const device = browser(`${service.origin}/push/dev-1?x=1`);
      service.received.length = 0;
      service.behavior.status = 201;
      const payload = Buffer.from(JSON.stringify({ v: 1, title: "Chief of Staff needs you" }));
      const result = await sendWebPush(device.json, payload, { sign: vapidSigner(keys), ttl: 3600, urgency: "high", topic: pushTopic("bot:chief-of-staff", topicSecret(keys)), testService: service.origin });
      assert.equal(result.status, 201);
      const [push] = service.received;
      assert.equal(push.method, "POST");
      assert.equal(push.url, "/push/dev-1?x=1");
      assert.equal(push.headers["content-encoding"], "aes128gcm");
      assert.equal(push.headers["content-type"], "application/octet-stream");
      assert.equal(push.headers.ttl, "3600");
      assert.equal(push.headers.urgency, "high");
      assert.match(push.headers.topic, /^b-[0-9a-f]{12}$/);
      const [, token, k] = /^vapid t=([^,]+), k=(\S+)$/.exec(push.headers.authorization);
      assert.equal(k, keys.publicKey);
      assert.equal(verifyVapidJwt(token, k), true);
      assert.equal(JSON.parse(Buffer.from(token.split(".")[1], "base64url")).aud, service.origin);
      assert.equal(push.body.includes(Buffer.from("Chief of Staff")), false, "ciphertext on the wire");
      assert.equal(decryptWebPush(push.body, { privateKey: device.privateKey, auth: device.auth }).plaintext.toString(), payload.toString());
    } finally {
      machine.cleanup();
    }
  });

  it("410 and 404 mean the subscription is gone; 429 and 5xx are passing; redirects are not followed", async () => {
    const machine = fakeMachine();
    try {
      const sign = vapidSigner(ensureVapidKeys(machine.paths));
      const device = browser(`${service.origin}/push/dev-2`);
      for (const [status, code] of [[410, "push_gone"], [404, "push_gone"], [429, "push_status"], [503, "push_status"], [403, "push_status"]]) {
        service.behavior.status = status;
        const error = await sendWebPush(device.json, Buffer.from("{}"), { sign, testService: service.origin }).catch((caught) => caught);
        assert.equal(error.code, code, String(status));
        assert.equal(error.reason, String(status));
        assert.equal(error.message.includes("service-detail"), false, "the service's body is never echoed");
      }
      service.behavior.status = 201;
      service.behavior.redirect = true;
      const before = service.received.length;
      await assert.rejects(sendWebPush(device.json, Buffer.from("{}"), { sign, testService: service.origin }), { code: "push_status" });
      assert.equal(service.received.length, before + 1, "one request, the redirect not followed");
      service.behavior.redirect = false;
    } finally {
      machine.cleanup();
    }
  });
});

describe("the subscription store", () => {
  it("keeps one entry per endpoint, cleans labels, never shows endpoints or keys, caps the count, 0600", () => {
    const machine = fakeMachine();
    try {
      const device = browser("https://fcm.googleapis.com/fcm/send/abc");
      const first = upsertSubscription(machine.paths, { ...device.json, label: "Chrome on Android‮\u0007" });
      assert.match(first.id, /^wps_[0-9a-f]{16}$/);
      assert.equal(first.label, "Chrome on Android");
      const again = upsertSubscription(machine.paths, { ...device.json, label: "Pixel" });
      assert.equal(again.id, first.id, "the same browser keeps its id");
      assert.equal(readSubscriptions(machine.paths).length, 1);
      const view = subscriptionView(again);
      assert.deepEqual(Object.keys(view).toSorted(), ["createdAt", "deviceId", "endpointHost", "id", "label", "lastError", "lastOkAt"]);
      assert.equal(view.endpointHost, "fcm.googleapis.com");
      assert.equal(JSON.stringify(view).includes(device.json.keys.auth), false);
      const file = path.join(machine.paths.notificationsDir, "secrets", "webpush.json");
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
      assert.throws(() => upsertSubscription(machine.paths, { ...device.json, endpoint: "https://push.example.net/x" }), { status: 400, code: "push_service_unknown" });
      assert.throws(() => upsertSubscription(machine.paths, { ...device.json, extra: 1 }), { status: 400 });
      for (let index = 1; index < MAX_SUBSCRIPTIONS; index += 1) upsertSubscription(machine.paths, browser(`https://fcm.googleapis.com/fcm/send/n${index}`).json);
      assert.throws(() => upsertSubscription(machine.paths, browser("https://fcm.googleapis.com/fcm/send/over").json), { status: 409, code: "too_many" });
      assert.equal(removeSubscription(machine.paths, first.id), true);
      assert.equal(removeSubscription(machine.paths, first.id), false);
      assert.equal(removeSubscription(machine.paths, "../../etc"), false);
      assert.equal(cleanLabel(""), "A browser");
      assert.equal(Array.from(cleanLabel("x".repeat(200))).length, 60);
    } finally {
      machine.cleanup();
    }
  });

  it("the Bots' settings deny the key and the subscriptions by name (protection check covers them)", () => {
    const machine = fakeMachine();
    try {
      const report = checkNotificationsProtection(machine.paths);
      // No bots settings written in this scratch machine: every target is listed as uncovered, the new files included.
      const uncovered = report.uncovered.join("\n");
      assert.match(uncovered, /vapid\.json/);
      assert.match(uncovered, /webpush\.json/);
    } finally {
      machine.cleanup();
    }
  });
});

describe("control API: /v1/notifications/webpush", () => {
  let machine;
  let server;
  let port;
  let token;
  let service;
  const reloads = [];
  const notifier = { reload: () => reloads.push("reload"), status: () => ({ state: "running", detail: null, since: null }) };
  const auth = () => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });

  before(async () => {
    service = await fakePushService();
    machine = fakeMachine();
    token = ensureControlToken(machine.paths.controlDir);
    server = await startControlServer({ port: 0, paths: { ...machine.paths, webPushTestService: service.origin }, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, notifier, defaultClickOrigin: "http://127.0.0.1:5174" });
    port = server.address().port;
  });
  after(async () => {
    server?.close();
    await service?.close();
    machine?.cleanup();
  });

  it("needs the bearer token", async () => {
    assert.equal((await request(port, { method: "POST", url: "/v1/notifications/webpush/key", headers: { "content-type": "application/json" }, body: "{}" })).status, 401);
    assert.equal((await request(port, { method: "PUT", url: "/v1/notifications/webpush/subscriptions", headers: { "content-type": "application/json" }, body: "{}" })).status, 401);
  });

  it("key, subscribe, list (no endpoint or keys), test, revoke", async () => {
    const device = browser(`${service.origin}/push/phone`);
    const early = await request(port, { method: "PUT", url: "/v1/notifications/webpush/subscriptions", headers: auth(), body: JSON.stringify(device.json) });
    assert.equal(early.status, 409);
    assert.equal(early.json.code, "no_key");
    const key = await request(port, { method: "POST", url: "/v1/notifications/webpush/key", headers: auth(), body: "{}" });
    assert.equal(key.status, 200);
    assert.equal(key.json.vapidPublicKey, readVapidKeys(machine.paths).publicKey);
    const unknown = await request(port, { method: "PUT", url: "/v1/notifications/webpush/subscriptions", headers: auth(), body: JSON.stringify({ ...device.json, endpoint: "https://push.example.net/x" }) });
    assert.equal(unknown.status, 400);
    assert.equal(unknown.json.code, "push_service_unknown");
    const big = await request(port, { method: "PUT", url: "/v1/notifications/webpush/subscriptions", headers: auth(), body: JSON.stringify({ ...device.json, label: "x".repeat(9000) }) });
    assert.equal(big.status, 413);
    reloads.length = 0;
    const saved = await request(port, { method: "PUT", url: "/v1/notifications/webpush/subscriptions", headers: auth(), body: JSON.stringify({ ...device.json, label: "Test phone" }) });
    assert.equal(saved.status, 200);
    assert.equal(saved.json.label, "Test phone");
    assert.deepEqual(reloads, ["reload"], "the notifier reloads (it may start the worker)");
    const info = await request(port, { headers: auth() });
    assert.equal(info.json.webPush.vapidPublicKey, key.json.vapidPublicKey);
    assert.deepEqual(info.json.webPush.subscriptions.map((entry) => entry.id), [saved.json.id]);
    assert.equal(info.raw.includes("/push/phone"), false, "never the endpoint");
    assert.equal(info.raw.includes(device.json.keys.auth), false, "never the keys");
    assert.equal(info.json.config.events.replyReady, false, "reply ready is off by default");

    service.received.length = 0;
    service.behavior.status = 201;
    const test = await request(port, { method: "POST", url: `/v1/notifications/webpush/subscriptions/${saved.json.id}/test`, headers: auth(), body: "{}" });
    assert.equal(test.status, 200);
    const payload = JSON.parse(decryptWebPush(service.received[0].body, { privateKey: device.privateKey, auth: device.auth }).plaintext.toString());
    assert.equal(payload.kind, "test");
    assert.deepEqual({ ...payload, at: "x" }, { ...kitTestPayload({ at: "x" }) }, "the same test payload as bot-kit's");
    assert.deepEqual(webPushTestPayload("x"), kitTestPayload({ at: "x" }));

    // Remote access turned itself off: one "remote" push, in fixed words (never the reason itself).
    service.received.length = 0;
    const reason = "Funnel is on for port 443. Remote access stays off while it is.";
    server.remoteOff({ reason, automatic: true });
    for (let tries = 0; tries < 50 && service.received.length === 0; tries += 1) await new Promise((resolve) => setTimeout(resolve, 20));
    const remotePush = JSON.parse(decryptWebPush(service.received[0].body, { privateKey: device.privateKey, auth: device.auth }).plaintext.toString());
    assert.equal(remotePush.kind, "remote");
    assert.equal(remotePush.path, "/settings");
    assert.match(remotePush.body, /^Funnel was turned on for a port it uses\./);
    assert.deepEqual({ ...remotePush, at: "x" }, kitRemoteOffPayload({ words: remoteOffWords(reason), at: "x" }));
    assert.deepEqual(remoteOffPayload(reason, "x"), kitRemoteOffPayload({ words: remoteOffWords(reason), at: "x" }));
    for (const [text, words] of [["Tailscale is now logged in as them@example.com, not you@example.com.", /login or this computer's name/], ["not verified for 25 minutes", /couldn't be checked/], ["box.tail1234.ts.net:8443/ is served straight to 127.0.0.1:4773", /Serve's settings changed/]]) {
      assert.match(remoteOffWords(text), words);
      assert.doesNotMatch(remoteOffPayload(text, "x").body, /example\.com|ts\.net|4773/);
    }
    service.received.length = 0;
    server.remoteOff({ reason: "Turned off on this computer.", automatic: false });
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(service.received.length, 0, "no push when a person turned it off");
    const listed = await request(port, { headers: auth() });
    assert.equal(typeof listed.json.webPush.subscriptions[0].lastOkAt, "string");

    // A push service that says the subscription is gone: removed, and 410.
    service.behavior.status = 410;
    const gone = await request(port, { method: "POST", url: `/v1/notifications/webpush/subscriptions/${saved.json.id}/test`, headers: auth(), body: "{}" });
    assert.equal(gone.status, 410);
    assert.equal(readSubscriptions(machine.paths).length, 0);
    service.behavior.status = 201;

    const again = await request(port, { method: "PUT", url: "/v1/notifications/webpush/subscriptions", headers: auth(), body: JSON.stringify(device.json) });
    const revoked = await request(port, { method: "DELETE", url: `/v1/notifications/webpush/subscriptions/${again.json.id}`, headers: auth() });
    assert.deepEqual(revoked.json, { removed: true });
    assert.equal((await request(port, { method: "POST", url: `/v1/notifications/webpush/subscriptions/${again.json.id}/test`, headers: auth(), body: "{}" })).status, 404);
  });

  it("reply ready is a toggle like the others", async () => {
    const saved = await request(port, { method: "PUT", headers: auth(), body: JSON.stringify({ events: { replyReady: true } }) });
    assert.equal(saved.status, 200);
    assert.equal(saved.json.config.events.replyReady, true);
    assert.equal((await request(port, { method: "PUT", headers: auth(), body: JSON.stringify({ events: { replyReady: "yes" } }) })).status, 400);
  });
});

// ---- the pipeline's Web Push channel -----------------------------------------------------------
const T0 = Date.parse("2026-10-16T09:00:00.000Z");
const iso = (ms) => new Date(T0 + ms).toISOString();

function botMachine(config) {
  const machine = fakeMachine();
  fs.mkdirSync(path.join(machine.paths.projectsDir, "chief-of-staff"), { recursive: true });
  const spec = { specVersion: 1, id: "chief-of-staff", version: "1.0.0", name: "Chief of Staff", description: "QA", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "test" } };
  fs.writeFileSync(path.join(machine.paths.projectsDir, "chief-of-staff", "bot.json"), JSON.stringify(spec));
  writeNotifications(machine.paths, normalizeConfig(config), undefined);
  return machine;
}
const project = (machine) => ({ id: "p-cos", title: "cos", workspaceRoot: path.join(machine.paths.projectsDir, "chief-of-staff"), defaultModel: null, createdAt: iso(0), updatedAt: iso(0) });
const thread = (fields = {}) => ({ id: "t-cos", projectId: "p-cos", title: "cos", status: "idle", pendingRuntimeRequest: null, lastError: null, latestRunCompletedAt: null, lastVisitedAt: null, activityRunStatus: null, activeRunId: null, latestRunId: null, lastMessage: null, pinnedAt: iso(1), autoSettleDisabledAt: iso(1), createdAt: iso(0), updatedAt: iso(0), ...fields });
const pending = (id) => ({ status: "running", activityRunStatus: "running", latestRunId: "run-1", pendingRuntimeRequest: { id, kind: "command", createdAt: iso(30_000) } });

function webPushPipeline(machine, { subscriptions = [{ id: "wps_a", endpoint: "https://fcm.googleapis.com/fcm/send/a", keys: {} }], fail = () => null, reply = "Here is the draft.", handoffsWaitingBots = undefined } = {}) {
  const ntfy = [];
  const pushes = [];
  const gone = [];
  const statuses = [];
  let list = subscriptions;
  const pipeline = createPushPipeline({
    paths: machine.paths,
    readConfig: () => readNotificationsConfig(machine.paths).config,
    readToken: () => null,
    send: async (_config, _token, message) => {
      ntfy.push(message);
      return { status: 200 };
    },
    webPush: {
      subscriptions: () => list,
      send: async (subscription, bytes, options) => {
        const error = fail(subscription);
        if (error) throw error;
        pushes.push({ id: subscription.id, payload: JSON.parse(Buffer.from(bytes).toString("utf8")), options });
        return { status: 201 };
      },
      gone: (id) => {
        gone.push(id);
        list = list.filter((entry) => entry.id !== id);
      },
      status: (id, result) => statuses.push({ id, ...result }),
    },
    defaultClickOrigin: "http://127.0.0.1:5174",
    batchMs: 60_000,
    now: () => T0 + 60_000,
    setTimer: () => 0,
    clearTimer: () => {},
    ...(handoffsWaitingBots ? { handoffsWaitingBots, handoffWaiting: async () => true } : {}),
  });
  pipeline.setLookups({
    pendingPreview: async () => ({ requestId: "req-1", requestKind: "command", appName: null, tool: { kind: "command", command: "rm -rf ~/x", input: "rm -rf" } }),
    threadChat: async () => ({
      runs: [{ id: "run-u", ordinal: 1, status: "completed", userMessageId: "m", requestedAt: iso(0), startedAt: iso(1), completedAt: iso(2), workStartedAt: null, queueHeld: false, scheduledTaskId: null }],
      items: [{ kind: "assistant", id: "a", runId: "run-u", text: reply, status: "completed", streaming: false, completedAt: iso(2), updatedAt: iso(2), startedAt: iso(1) }],
    }),
    routines: async () => [],
  });
  return { pipeline, ntfy, pushes, gone, statuses };
}

describe("push pipeline: the Web Push channel", () => {
  it("with ntfy off, a subscribed browser alone turns push on: one encrypted-ready payload per device", async () => {
    const machine = botMachine({ enabled: false });
    try {
      const { pipeline, ntfy, pushes } = webPushPipeline(machine, { subscriptions: [{ id: "wps_a", endpoint: "e1", keys: {} }, { id: "wps_b", endpoint: "e2", keys: {} }] });
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine)], threads: [thread()] });
      pipeline.handleItem({ kind: "thread", thread: thread(pending("req-1")) });
      await pipeline.flush();
      assert.equal(ntfy.length, 0, "ntfy is off");
      assert.deepEqual(pushes.map((push) => push.id), ["wps_a", "wps_b"]);
      const { payload, options } = pushes[0];
      assert.deepEqual(payload, { v: 1, kind: "needs-you", title: "Chief of Staff needs you", body: "Wants to run a command", tag: "bot:chief-of-staff", path: "/bots/chief-of-staff?card=req-1", badge: 1, at: iso(30_000), renotify: true, name: "Chief of Staff" });
      assert.equal(JSON.stringify(payload).includes("rm -rf"), false, "never the command");
      assert.deepEqual(options, { ttl: 12 * 3600, urgency: "high", tag: "bot:chief-of-staff" });
    } finally {
      machine.cleanup();
    }
  });

  it("the badge counts a Bot whose chat holds a handoff or an answer waiting for the owner, once, and only Bots it knows (as bot-web does)", async () => {
    const machine = botMachine({ enabled: false });
    try {
      const event = { type: "handoff-waiting", which: "handoff", recordId: "ho_00000000000000a1", botId: "chief-of-staff", threadId: "t-cos", other: "Inbox Concierge", at: iso(0) };
      // An idle chat: only the ledger says it waits.
      const { pipeline, pushes } = webPushPipeline(machine, { handoffsWaitingBots: async () => new Set(["chief-of-staff", "ghost"]) });
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine)], threads: [thread()] });
      pipeline.handleHandoffEvent(event);
      await pipeline.flush();
      assert.equal(pushes[0]?.payload.kind, "needs-you");
      assert.equal(pushes[0]?.payload.badge, 1, "the waiting handoff counts its Bot; a Bot it doesn't know isn't counted");
      // Waiting on a request and a handoff: still one Bot.
      pipeline.handleItem({ kind: "thread", thread: thread(pending("req-1")) });
      await pipeline.flush();
      assert.equal(pushes.at(-1)?.payload.badge, 1);
      const unreadable = webPushPipeline(machine, {
        handoffsWaitingBots: async () => {
          throw new Error("ledger unreadable");
        },
      });
      unreadable.pipeline.handleItem({ kind: "snapshot", projects: [project(machine)], threads: [thread()] });
      // Another record: the push log already has the first.
      unreadable.pipeline.handleHandoffEvent({ ...event, recordId: "ho_00000000000000a2" });
      await unreadable.pipeline.flush();
      assert.equal(unreadable.pushes[0]?.payload.badge, 0, "a ledger it can't read adds nothing");
    } finally {
      machine.cleanup();
    }
  });

  it("no browser and ntfy off: push is off, nothing is queued", async () => {
    const machine = botMachine({ enabled: false });
    try {
      const { pipeline, pushes } = webPushPipeline(machine, { subscriptions: [] });
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine)], threads: [thread()] });
      pipeline.handleItem({ kind: "thread", thread: thread(pending("req-1")) });
      assert.deepEqual(pipeline.queued(), []);
      await pipeline.flush();
      assert.equal(pushes.length, 0);
    } finally {
      machine.cleanup();
    }
  });

  it("reply ready: off by default (no push for your own run); on, one 'replied' push with a short TTL", async () => {
    for (const replyReady of [false, true]) {
      const machine = botMachine({ enabled: true, topic: "openbots-test", server: "http://127.0.0.1:9", allowPrivateNetwork: true, events: { replyReady } });
      try {
        const { pipeline, ntfy, pushes } = webPushPipeline(machine);
        pipeline.handleItem({ kind: "snapshot", projects: [project(machine)], threads: [thread({ status: "running", latestRunId: "run-0" })] });
        pipeline.handleItem({ kind: "thread", thread: thread({ status: "running", latestRunId: "run-u" }) });
        pipeline.handleItem({ kind: "thread", thread: thread({ status: "completed", latestRunId: "run-u", latestRunCompletedAt: iso(50_000) }) });
        await pipeline.flush();
        if (!replyReady) {
          assert.equal(pushes.length + ntfy.length, 0);
        } else {
          assert.equal(ntfy[0].title, "Chief of Staff replied");
          assert.deepEqual([pushes[0].payload.kind, pushes[0].payload.title, pushes[0].payload.path, pushes[0].options.ttl, pushes[0].options.urgency], ["replied", "Chief of Staff replied", "/bots/chief-of-staff", 3600, "normal"]);
          assert.equal(JSON.stringify(pushes).includes("draft"), false, "never the reply");
        }
      } finally {
        machine.cleanup();
      }
    }
  });

  it("a gone subscription is dropped; a batch one channel took is never retried; all-passing failures are", async () => {
    const machine = botMachine({ enabled: false });
    try {
      const goneError = Object.assign(new Error("gone"), { code: "push_gone", reason: "410" });
      const busy = Object.assign(new Error("busy"), { code: "push_status", reason: "503" });
      const { pipeline, pushes, gone, statuses } = webPushPipeline(machine, {
        subscriptions: [{ id: "wps_a", endpoint: "e1", keys: {} }, { id: "wps_b", endpoint: "e2", keys: {} }],
        fail: (subscription) => (subscription.id === "wps_a" ? goneError : null),
      });
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine)], threads: [thread()] });
      pipeline.handleItem({ kind: "thread", thread: thread(pending("req-1")) });
      await pipeline.flush();
      assert.deepEqual(gone, ["wps_a"]);
      assert.deepEqual(pushes.map((push) => push.id), ["wps_b"]);
      assert.deepEqual(pipeline.queued(), [], "delivered to one device: done");
      assert.deepEqual(statuses.map((entry) => [entry.id, entry.ok]), [["wps_a", false], ["wps_b", true]]);

      const flaky = webPushPipeline(machine, { fail: () => busy });
      flaky.pipeline.handleItem({ kind: "snapshot", projects: [project(machine)], threads: [thread()] });
      flaky.pipeline.handleItem({ kind: "thread", thread: thread(pending("req-2")) });
      await flaky.pipeline.flush();
      assert.deepEqual(flaky.pipeline.queued(), ["request:req-2"], "every channel failed for a passing reason: kept for a retry");
    } finally {
      machine.cleanup();
    }
  });
});

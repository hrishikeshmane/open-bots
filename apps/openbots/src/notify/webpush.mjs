// Web Push from the launcher (docs/hld/phone-loop.md §6), beside ntfy and through the same
// pipeline: one encrypted push per subscribed browser. Nothing here needs a dependency:
//
//   - VAPID (RFC 8292): one P-256 key pair per install in <state>/notifications/secrets/vapid.json
//     (0600, the dir is read- and write-denied to Bots), a short ES256 JWT per push-service origin;
//   - the payload (RFC 8291, `aes128gcm`): a fresh ECDH key and salt per push, so only the browser
//     that subscribed can read it (the push service sees ciphertext);
//   - the endpoint: a URL the browser handed us, so it is checked like an ntfy server and more
//     strictly: https, a known push service's host (PUSH_SERVICE_HOSTS), every address it resolves
//     to public (never private, loopback, link-local or metadata, with no LAN opt-in), pinned, no
//     redirects (egress.mjs).
//
// A dev launcher started with OPEN_BOTS_WEBPUSH_TEST_SERVICE=http://127.0.0.1:<port> also accepts
// endpoints on exactly that origin (`testService`: QA's simulated push service, never set by a
// prod launcher, never a launcher port; webPushTestService below).
import * as crypto from "node:crypto";
import * as path from "node:path";

import { boundedLookupAll } from "../boundedLookup.mjs";
import { readManaged, writeManaged } from "../control/fsguard.mjs";
import { EgressError, LAUNCHER_DEFAULT_PORTS, pinnedRequest, resolveServer } from "./egress.mjs";

export const VAPID_FILE = "vapid.json";
/** Push services we send to, by host suffix (a host equal to one, or a subdomain of one). */
export const PUSH_SERVICE_HOSTS = Object.freeze(["fcm.googleapis.com", "push.apple.com", "updates.push.services.mozilla.com", "notify.windows.com"]);
/** The default VAPID subject (Apple wants a mailto: or https: one); configurable later (phone-loop Q7). */
export const VAPID_SUBJECT = "mailto:openbots@localhost";
const MAX_ENDPOINT = 1024;
const RECORD_SIZE = 4096;
const JWT_TTL_S = 12 * 60 * 60;
const B64URL = /^[A-Za-z0-9_-]+={0,2}$/;

const b64url = (buffer) => Buffer.from(buffer).toString("base64url");

/** base64url (padding tolerated) to bytes, or null for anything else. */
export function fromB64url(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > 400 || !B64URL.test(value)) return null;
  return Buffer.from(value.replace(/=+$/, ""), "base64url");
}

/** Ports a simulated push service may never be on: the user's own T3 and the launcher's defaults. */
const NEVER_TEST_PORTS = new Set([3773, 3774, ...LAUNCHER_DEFAULT_PORTS]);

/**
 * The dev-only simulated push service's origin, from the environment: `http://127.0.0.1:<port>`,
 * else null (a prod launcher, another host, a privileged port, the user's T3 ports, a launcher port).
 */
export function webPushTestService({ dev, env = process.env } = {}) {
  const raw = String(env.OPEN_BOTS_WEBPUSH_TEST_SERVICE ?? "").trim();
  if (dev !== true || raw === "") return null;
  const match = /^http:\/\/127\.0\.0\.1:(\d{2,5})$/.exec(raw);
  const port = match ? Number(match[1]) : NaN;
  return match && port > 1023 && port < 65536 && !NEVER_TEST_PORTS.has(port) ? raw : null;
}

/**
 * QA's short reminder delays (a dev launcher only): OPEN_BOTS_DEV_REMINDER_DELAYS_MS="6000,14000"
 * (two increasing delays, 1 s to 1 h), else null and the real 15 min and 2 h apply.
 */
export function devReminderDelays({ dev, env = process.env } = {}) {
  const raw = String(env.OPEN_BOTS_DEV_REMINDER_DELAYS_MS ?? "").trim();
  if (dev !== true || raw === "") return null;
  const parts = raw.split(",").map((part) => Number(part.trim()));
  return parts.length === 2 && parts.every((value) => Number.isInteger(value) && value >= 1000 && value <= 3_600_000) && parts[0] < parts[1] ? parts : null;
}

const hostAllowed = (host) => PUSH_SERVICE_HOSTS.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));

/**
 * A subscription's endpoint as the launcher accepts it: https, no credentials or fragment, at most
 * 1 KiB, on a known push service (a query is fine: WNS endpoints carry one). `testService`: the dev
 * launcher's simulated service, whose exact origin is also accepted (plain http on 127.0.0.1).
 * Returns `{ url, host, port, path, origin, test }`; throws EgressError `push_service_unknown` or `bad_url`.
 */
export function parsePushEndpoint(value, { testService = null, loopbackPorts = null } = {}) {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_ENDPOINT) throw new EgressError("the push endpoint must be a URL up to 1 KiB", "bad_url", "length");
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new EgressError("the push endpoint is not a URL", "bad_url", "not_url");
  }
  if (url.username || url.password) throw new EgressError("no user name or password in a push endpoint", "bad_url", "credentials");
  if (url.hash) throw new EgressError("no fragment in a push endpoint", "bad_url", "query");
  const test = testService !== null && url.origin === testService;
  if (!test) {
    if (url.protocol !== "https:") throw new EgressError("push endpoints must use https", "bad_url", "scheme");
    if (!hostAllowed(url.hostname.toLowerCase())) throw new EgressError(`${url.hostname} isn't a push service OpenBots knows`, "push_service_unknown", "host");
  }
  const port = url.port === "" ? (url.protocol === "https:" ? 443 : 80) : Number(url.port);
  // The simulated service is on loopback: never on the user's T3 or one of the launcher's own ports.
  if (test && (NEVER_TEST_PORTS.has(port) || loopbackPorts?.has?.(port))) throw new EgressError(`port ${port} belongs to the launcher or another app's server; refusing`, "blocked_address", "launcher_port");
  return { url, host: url.hostname.replace(/^\[|\]$/g, ""), port, path: `${url.pathname}${url.search}`, origin: url.origin, test };
}

/** A browser's `keys` (`p256dh`: a 65-byte P-256 point; `auth`: 16 bytes), checked; throws GuardError-shaped EgressError `bad_subscription`. */
export function parseSubscriptionKeys(keys) {
  const p256dh = fromB64url(keys?.p256dh);
  const auth = fromB64url(keys?.auth);
  if (p256dh === null || p256dh.length !== 65 || p256dh[0] !== 0x04) throw new EgressError("p256dh must be an uncompressed P-256 public key", "bad_subscription", "p256dh");
  if (auth === null || auth.length !== 16) throw new EgressError("auth must be a 16-byte secret", "bad_subscription", "auth");
  try {
    // A point not on the curve fails here (it would fail the ECDH of every push).
    const probe = crypto.createECDH("prime256v1");
    probe.generateKeys();
    probe.computeSecret(p256dh);
  } catch {
    throw new EgressError("p256dh is not a point on P-256", "bad_subscription", "p256dh");
  }
  return { p256dh: b64url(p256dh), auth: b64url(auth), p256dhBytes: p256dh, authBytes: auth };
}

// ------------------------------------------------------------------ RFC 8291 (aes128gcm)

/**
 * Encrypts `plaintext` for one subscription (RFC 8291 §3-4, one record). `sender` (an ECDH with a
 * private key) and `salt` are for the RFC's test vector only; every real push gets fresh ones.
 */
export function encryptWebPush(plaintext, keys, { sender, salt } = {}) {
  const uaPublic = Buffer.isBuffer(keys.p256dhBytes) ? keys.p256dhBytes : fromB64url(keys.p256dh);
  const authSecret = Buffer.isBuffer(keys.authBytes) ? keys.authBytes : fromB64url(keys.auth);
  if (uaPublic === null || authSecret === null) throw new EgressError("bad subscription keys", "bad_subscription");
  const ecdh = sender ?? crypto.createECDH("prime256v1");
  if (!sender) ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const saltBytes = salt ?? crypto.randomBytes(16);
  const ecdhSecret = ecdh.computeSecret(uaPublic);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0", "latin1"), uaPublic, asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync("sha256", ecdhSecret, authSecret, keyInfo, 32));
  const cek = Buffer.from(crypto.hkdfSync("sha256", ikm, saltBytes, Buffer.from("Content-Encoding: aes128gcm\0", "latin1"), 16));
  const nonce = Buffer.from(crypto.hkdfSync("sha256", ikm, saltBytes, Buffer.from("Content-Encoding: nonce\0", "latin1"), 12));
  const data = Buffer.from(plaintext);
  // One record: the whole payload plus the 0x02 delimiter and the 16-byte tag must fit.
  if (data.length + 1 + 16 > RECORD_SIZE - 86) throw new EgressError("the push is too large for one record", "push_too_large");
  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([data, Buffer.from([0x02])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  saltBytes.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, body]);
}

/** The inverse, for tests and the QA push service: `{ plaintext }` from a body and the browser's private key. */
export function decryptWebPush(body, { privateKey, auth }) {
  const salt = body.subarray(0, 16);
  const idlen = body.readUInt8(20);
  const asPublic = body.subarray(21, 21 + idlen);
  const ciphertext = body.subarray(21 + idlen);
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.setPrivateKey(Buffer.isBuffer(privateKey) ? privateKey : fromB64url(privateKey));
  const uaPublic = ecdh.getPublicKey();
  const authSecret = Buffer.isBuffer(auth) ? auth : fromB64url(auth);
  const ecdhSecret = ecdh.computeSecret(asPublic);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0", "latin1"), uaPublic, asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync("sha256", ecdhSecret, authSecret, keyInfo, 32));
  const cek = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0", "latin1"), 16));
  const nonce = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0", "latin1"), 12));
  const decipher = crypto.createDecipheriv("aes-128-gcm", cek, nonce);
  decipher.setAuthTag(ciphertext.subarray(ciphertext.length - 16));
  const padded = Buffer.concat([decipher.update(ciphertext.subarray(0, ciphertext.length - 16)), decipher.final()]);
  const end = padded.lastIndexOf(0x02);
  if (end < 0) throw new Error("no padding delimiter");
  return { plaintext: padded.subarray(0, end) };
}

// ------------------------------------------------------------------ VAPID (RFC 8292)

function readVapidFile(paths) {
  const raw = readManaged(paths.notificationsDir, ["secrets", VAPID_FILE], { maxBytes: 8 * 1024 });
  if (raw === null) return null;
  const parsed = JSON.parse(raw.toString("utf8"));
  if (parsed?.version !== 1 || typeof parsed.publicKey !== "string" || parsed.privateKey?.kty !== "EC") throw new Error("vapid.json is not a VAPID key");
  return parsed;
}

/** The install's VAPID key, `{ publicKey (base64url point), privateKey (KeyObject) }`, or null before the first subscription. */
export function readVapidKeys(paths) {
  const stored = readVapidFile(paths);
  return stored === null ? null : { publicKey: stored.publicKey, privateKey: crypto.createPrivateKey({ key: stored.privateKey, format: "jwk" }), createdAt: stored.createdAt ?? null };
}

/** The key, minted (0600) when there is none yet. */
export function ensureVapidKeys(paths, { now = Date.now } = {}) {
  const existing = readVapidKeys(paths);
  if (existing !== null) return existing;
  const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = privateKey.export({ format: "jwk" });
  const publicKey = b64url(Buffer.concat([Buffer.from([0x04]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]));
  const createdAt = new Date(now()).toISOString();
  writeManaged(paths.notificationsDir, ["secrets", VAPID_FILE], `${JSON.stringify({ version: 1, publicKey, privateKey: jwk, createdAt }, null, 2)}\n`, { mode: 0o600 });
  return readVapidKeys(paths);
}

/** The ES256 JWT for one push-service origin (RFC 8292 §2): `{ aud, exp, sub }`. */
export function vapidJwt(privateKey, { audience, subject = VAPID_SUBJECT, nowS }) {
  const header = b64url(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const claims = b64url(JSON.stringify({ aud: audience, exp: nowS + JWT_TTL_S, sub: subject }));
  const signature = crypto.sign("sha256", Buffer.from(`${header}.${claims}`), { key: privateKey, dsaEncoding: "ieee-p1363" });
  return `${header}.${claims}.${b64url(signature)}`;
}

/** Does `jwt` carry a valid ES256 signature by the key `k` (base64url point)? (tests, the QA push service) */
export function verifyVapidJwt(jwt, k) {
  const [header, claims, signature] = String(jwt).split(".");
  const point = fromB64url(k);
  if (!header || !claims || !signature || point === null || point.length !== 65) return false;
  const key = crypto.createPublicKey({ key: { kty: "EC", crv: "P-256", x: b64url(point.subarray(1, 33)), y: b64url(point.subarray(33)) }, format: "jwk" });
  return crypto.verify("sha256", Buffer.from(`${header}.${claims}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"));
}

/** `Authorization: vapid t=…, k=…`, cached per audience until an hour before its JWT ends. */
export function vapidSigner(keys, { subject = VAPID_SUBJECT, now = Date.now } = {}) {
  const cache = new Map();
  return (audience) => {
    const nowS = Math.floor(now() / 1000);
    const hit = cache.get(audience);
    if (hit && hit.expS - nowS > 3600) return hit.value;
    const value = `vapid t=${vapidJwt(keys.privateKey, { audience, subject, nowS })}, k=${keys.publicKey}`;
    cache.set(audience, { value, expS: nowS + JWT_TTL_S });
    return value;
  };
}

// ------------------------------------------------------------------ sending

/** What a push service's answer means, in words (its body is never read or shown). */
export function pushStatusHint(status) {
  if (status === 404 || status === 410) return "the browser's subscription is gone (it unsubscribed, or the push service dropped it)";
  if (status === 400) return "the push service refused the request";
  if (status === 401 || status === 403) return "the push service refused this launcher's key";
  if (status === 413) return "the push was too large";
  if (status === 429) return "the push service is rate-limiting this launcher; it tries again later";
  if (status >= 500) return "the push service had an error";
  if (status >= 300 && status < 400) return "the push service redirected (redirects are not followed)";
  return "the push service refused the push";
}

/**
 * Sends one encrypted push. `subscription`: `{ endpoint, keys: { p256dh, auth } }`; `payload`:
 * bytes (bot-kit `encodeWebPush`); `sign`: vapidSigner(...). `ttl` seconds, `urgency`
 * ("high" | "normal"), `topic` (≤ 32 base64url characters: a newer push with the same topic
 * replaces one still waiting at the push service). Resolves `{ status }` (2xx); rejects with
 * EgressError: `push_gone` (404/410: drop the subscription), `push_status`, or egress's codes.
 */
// Looked up on the event loop with one deadline (boundedLookup.mjs), so a push in flight never holds
// the exit of the launcher (a test push) or of the notifier worker; the request goes only to the
// address resolveServer checked (pinnedRequest).
const PUSH_LOOKUP = boundedLookupAll();

export async function sendWebPush(subscription, payload, { sign, ttl = 12 * 60 * 60, urgency = "normal", topic = null, testService = null, lookup = PUSH_LOOKUP, loopbackPorts, timeoutMs = 10_000 } = {}) {
  const endpoint = parsePushEndpoint(subscription.endpoint, { testService, loopbackPorts });
  const keys = parseSubscriptionKeys(subscription.keys);
  const target = await resolveServer({ url: endpoint.url, host: endpoint.host, port: endpoint.port, path: "" }, { allowPrivate: endpoint.test, ...(lookup ? { lookup } : {}), ...(loopbackPorts ? { loopbackPorts } : {}) });
  const body = encryptWebPush(payload, keys);
  const result = await pinnedRequest(target, {
    method: "POST",
    path: endpoint.path,
    headers: {
      "content-type": "application/octet-stream",
      "content-encoding": "aes128gcm",
      ttl: String(Math.max(0, Math.floor(ttl))),
      urgency,
      ...(topic && /^[A-Za-z0-9_-]{1,32}$/.test(topic) ? { topic } : {}),
      authorization: sign(endpoint.origin),
      "user-agent": "open-bots-launcher",
    },
    body,
    timeoutMs,
  });
  if (result.status === 404 || result.status === 410) throw new EgressError(`the push service answered ${result.status}: ${pushStatusHint(result.status)}`, "push_gone", String(result.status));
  if (result.status < 200 || result.status >= 300) throw new EgressError(`the push service answered ${result.status}: ${pushStatusHint(result.status)}`, "push_status", String(result.status));
  return result;
}

/**
 * The Web Push `Topic` for a Bot (a newer push replaces one still waiting at the push service):
 * `b-` + 12 hex of an HMAC of its tag under the install's Topic key. The push service sees the
 * same Topic for every push about a Bot (a stable pseudonym, docs/hld/phone-loop.md §6.3); keyed,
 * it can't be matched to a slug by hashing guesses such as "chief-of-staff". Without a key, no
 * Topic at all (null): never a bare hash.
 */
export const pushTopic = (key, topicKey) =>
  topicKey ? `b-${crypto.createHmac("sha256", topicKey).update(String(key)).digest("hex").slice(0, 12)}` : null;

/** The install's Topic key: HKDF-SHA-256 of its VAPID private scalar, under its own label (no new file). */
export function topicSecret(keys) {
  try {
    const d = keys?.privateKey ? Buffer.from(keys.privateKey.export({ format: "jwk" }).d, "base64url") : null;
    return d === null || d.length === 0 ? null : Buffer.from(crypto.hkdfSync("sha256", d, Buffer.alloc(0), Buffer.from("openbots web push topic v1", "latin1"), 32));
  } catch {
    return null;
  }
}


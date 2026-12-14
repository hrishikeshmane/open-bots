// Phones' own credentials for the launcher API (docs/hld/phone-loop.md §7.6 to §7.8). The master
// token (token.mjs) never crosses the remote origin; a phone gets a device token with narrow
// scopes (scopes.mjs), from a one-time claim code shown on the computer.
//
// Claim codes: 12 Crockford base32 characters (60 bits), shown as ABCD-EFGH-JKLM; one use, 10
// minutes, at most 5 open; in memory only (a launcher stop voids them, and so does turning remote
// off). 5 wrong tries void every open code. A code is compared by its SHA-256, in constant time.
//
// Devices: <state>/control/devices.json (0600, a lock around every read-modify-write), in the
// control dir Bots are denied. A token is `obd_<id>.<secret>` (32 random bytes); only the secret's
// SHA-256 is stored, so the file yields nothing usable. Each device is bound to the web Origin it
// claimed from, and every request must carry it; a native device (the OpenBots app, apps/bot-mobile,
// `kind: "native"`) has no Origin and works only from a native client (`isNativeClient`). `lastSeenAt` is written at most every 5 minutes;
// a device unseen for 60 days is dropped. Renewal rotates the token; the previous one keeps working
// for RENEW_GRACE_MS or until the new one is used, so a lost answer doesn't lock the phone out.
import * as crypto from "node:crypto";
import * as path from "node:path";

import { withLockSync } from "../lock.mjs";
import { ensureRoot, GuardError, readManaged, writeManaged } from "./fsguard.mjs";

export const DEVICES_FILE = "devices.json";
const DEVICES_LOCK = "devices.lock";
export const CODE_TTL_MS = 10 * 60_000;
export const MAX_OPEN_CODES = 5;
export const MAX_WRONG_CODES = 5;
export const MAX_DEVICES = 20;
export const TOUCH_EVERY_MS = 5 * 60_000;
export const UNSEEN_DROP_MS = 60 * 24 * 3_600_000;

/**
 * Seen within the last 60 days at `at`: the one rule for a device's key, at the prune and at every
 * call alike. A date that can't be read counts as never seen, so an unreadable record fails closed
 * (`NaN < cutoff` is false: compared the other way round, it was accepted until the next prune).
 */
export const seenRecently = (entry, at) => (Date.parse(entry.lastSeenAt ?? entry.createdAt) || 0) >= at - UNSEEN_DROP_MS;
export const RENEW_GRACE_MS = 2 * 60_000;
/** The T3 session label for a device's narrowed pairing: `auth session list` finds its sessions by it. */
export const deviceSessionLabel = (id) => `openbots-device:${id}`;
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const DEVICE_ID = /^dev_[0-9a-f]{16}$/;
const TOKEN = /^obd_(dev_[0-9a-f]{16})\.([A-Za-z0-9_-]{43})$/;
const MAX_LABEL = 40;

/** Every scope a phone holds: all but `admin` and `device:mint` (scopes.mjs). */
export const DEVICE_SCOPES = Object.freeze(["read", "approve", "state", "memory", "limits", "push:self", "presence", "device:self", "files", "upload", "computer"]);

const sha256 = (text) => crypto.createHash("sha256").update(text).digest();
const hashHex = (text) => `sha256-${sha256(text).toString("hex")}`;
const sameHash = (stored, presented) => {
  if (typeof stored !== "string" || !stored.startsWith("sha256-")) return false;
  const a = Buffer.from(stored.slice(7), "hex");
  const b = sha256(presented);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

/** The header the OpenBots app (apps/bot-mobile) sends on every launcher call: `X-OpenBots-Client: native`. */
export const NATIVE_CLIENT_HEADER = "x-openbots-client";

/**
 * A request from a native app, not a browser: `X-OpenBots-Client: native`, no Origin and no
 * Sec-Fetch-* header. A browser sends Sec-Fetch-Site on every fetch (and Origin on every write and
 * cross-origin read), and a page can set neither, so no web page passes for one. The header alone
 * is no credential: it only says which kind of caller the bearer must belong to.
 */
export function isNativeClient(headers) {
  if (headers.origin !== undefined || headers[NATIVE_CLIENT_HEADER] !== "native") return false;
  return !Object.keys(headers).some((name) => name.startsWith("sec-fetch-"));
}

/**
 * Whether a device token may be used on this request: a web device only from the Origin it claimed
 * from (`origin`: the request's, or the one-origin same-origin read's), a native one only from a
 * native client (`native`: isNativeClient).
 */
export function deviceMayCall(device, { origin, native }) {
  if (device.kind === "native") return native && origin === undefined;
  return typeof device.origin === "string" && origin === device.origin;
}

/** A label as one plain short line ("iPhone"). */
export function cleanDeviceLabel(value) {
  const text = typeof value === "string" ? value : "";
  // eslint-disable-next-line no-control-regex
  const clean = text.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff]/g, "").replace(/\s+/g, " ").trim();
  const chars = Array.from(clean);
  return (chars.length > MAX_LABEL ? chars.slice(0, MAX_LABEL).join("") : clean) || "Phone";
}

/** A code as typed (any case, dashes, spaces, the look-alikes O, I and L) in its canonical 12 characters, or null. */
export function normalizeCode(value) {
  if (typeof value !== "string" || value.length > 40) return null;
  const text = value.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return text.length === 12 && [...text].every((char) => CROCKFORD.includes(char)) ? text : null;
}

export const formatCode = (code) => `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8, 12)}`;

function newCode(random) {
  const bytes = random(12);
  return Array.from(bytes, (byte) => CROCKFORD[byte & 31]).join("");
}

/** What a route may show of a device: never its token hash. */
export function deviceView(record) {
  return { id: record.id, label: record.label, createdAt: record.createdAt, lastSeenAt: record.lastSeenAt, kind: record.kind === "native" ? "native" : "web", origin: record.origin, scopes: [...record.scopes], renewedAt: record.renewedAt ?? null, codeId: record.codeId ?? null };
}

function decode(raw) {
  if (raw === null) return [];
  const parsed = JSON.parse(raw.toString("utf8"));
  const list = Array.isArray(parsed?.devices) ? parsed.devices : [];
  return list.filter(
    (entry) =>
      typeof entry?.id === "string" &&
      DEVICE_ID.test(entry.id) &&
      typeof entry.tokenHash === "string" &&
      // A web device (no `kind`: claimed before native ones) has its Origin; a native one has none.
      (entry.kind === "native" ? entry.origin === null : typeof entry.origin === "string") &&
      Array.isArray(entry.scopes) &&
      entry.scopes.every((scope) => DEVICE_SCOPES.includes(scope)),
  );
}

/**
 * The device registry. `controlDir`: where devices.json lives; `now()` and `random(n)` for tests.
 * `onDropped(records)`: devices removed for 60 days unseen (their sessions and pushes go too).
 */
export function createDevices({ controlDir, now = () => Date.now(), random = (n) => crypto.randomBytes(n), onDropped = () => {} }) {
  ensureRoot(controlDir);
  /** Open claim codes, in memory only: { hash, label, expiresAt }. */
  let codes = [];
  let wrong = 0;
  /** Last lastSeenAt written per device (memory), so a busy phone writes the file at most every 5 minutes. */
  const touched = new Map();

  const read = () => {
    try {
      return decode(readManaged(controlDir, [DEVICES_FILE], { maxBytes: 256 * 1024 }));
    } catch {
      return [];
    }
  };
  const write = (devices) => writeManaged(controlDir, [DEVICES_FILE], `${JSON.stringify({ version: 1, devices }, null, 2)}\n`, { mode: 0o600 });
  const locked = (fn) => withLockSync(path.join(controlDir, DEVICES_LOCK), fn);
  const iso = () => new Date(now()).toISOString();
  const liveCodes = () => {
    codes = codes.filter((entry) => entry.expiresAt > now());
    return codes;
  };

  /** Drops devices unseen for 60 days; returns them. */
  function prune() {
    const at = now();
    const dropped = locked(() => {
      const list = read();
      const keep = list.filter((entry) => seenRecently(entry, at));
      if (keep.length !== list.length) write(keep);
      return list.filter((entry) => !keep.includes(entry));
    });
    if (dropped.length > 0) onDropped(dropped);
    return dropped;
  }

  return {
    /** A new claim code (`{ code: "ABCD-EFGH-JKLM", expiresAt }`), at most MAX_OPEN_CODES at once. */
    mintCode({ label } = {}) {
      if (liveCodes().length >= MAX_OPEN_CODES) throw new GuardError(429, `at most ${MAX_OPEN_CODES} open codes; wait for one to run out, or use one`, "too_many_codes");
      const code = newCode(random);
      const expiresAt = now() + CODE_TTL_MS;
      // `id` names the code without being it: the phone it paired records it, so Add a phone clears
      // its own panel once its code (and no other) was used.
      const id = `code_${random(6).toString("hex")}`;
      codes.push({ id, hash: hashHex(code), label: label === undefined ? null : cleanDeviceLabel(label), expiresAt });
      return { id, code: formatCode(code), expiresAt: new Date(expiresAt).toISOString() };
    },
    /** Voids every open code (remote off, Revoke all phones, too many wrong tries). */
    voidCodes() {
      codes = [];
      wrong = 0;
    },
    openCodes: () => liveCodes().length,
    /**
     * Claims a code for a new device bound to `origin` (`native: true`: the OpenBots app, no Origin):
     * `{ device, token }`. A wrong or expired code is a 401 (`bad_code`); the fifth wrong one voids
     * every open code.
     */
    claim({ code, label, origin, native = false }) {
      if (native ? origin !== undefined && origin !== null : typeof origin !== "string") throw new GuardError(403, "a phone claims a code from the OpenBots web app or the OpenBots app", "remote_only");
      const canonical = normalizeCode(code);
      const open = liveCodes();
      const index = canonical === null ? -1 : open.findIndex((entry) => sameHash(entry.hash, canonical));
      if (index === -1) {
        wrong += 1;
        if (wrong >= MAX_WRONG_CODES) {
          codes = [];
          wrong = 0;
          throw new GuardError(401, "too many wrong codes: every open code is void. Make a new one on your computer.", "codes_voided");
        }
        throw new GuardError(401, "That code is wrong or has run out. Make a new one on your computer.", "bad_code");
      }
      const [entry] = codes.splice(codes.indexOf(open[index]), 1);
      wrong = 0;
      const id = `dev_${random(8).toString("hex")}`;
      const secret = random(32).toString("base64url");
      const record = {
        id,
        label: cleanDeviceLabel(label ?? entry.label ?? "Phone"),
        createdAt: iso(),
        lastSeenAt: iso(),
        kind: native ? "native" : "web",
        origin: native ? null : origin,
        scopes: [...DEVICE_SCOPES],
        tokenHash: hashHex(secret),
        previous: null,
        renewedAt: null,
        codeId: entry.id ?? null,
      };
      locked(() => {
        const list = read();
        if (list.length >= MAX_DEVICES) throw new GuardError(409, `at most ${MAX_DEVICES} phones; revoke one on your computer first`, "too_many_devices");
        write([...list, record]);
      });
      return { device: deviceView(record), token: `obd_${id}.${secret}` };
    },
    /** The device a bearer belongs to (its origin is the caller's to check), or null. */
    authenticate(presented) {
      const match = typeof presented === "string" ? TOKEN.exec(presented) : null;
      if (match === null) return null;
      const [, id, secret] = match;
      const record = read().find((entry) => entry.id === id);
      // Unseen for 60 days: refused at once, not only after the next prune (up to 6 hours later).
      if (!record || !seenRecently(record, now())) {
        sha256(secret);
        return null;
      }
      if (sameHash(record.tokenHash, secret)) {
        // The new token is in use: the previous one stops at once.
        if (record.previous !== null) locked(() => {
          const list = read();
          const current = list.find((entry) => entry.id === id);
          if (current && current.previous !== null) {
            current.previous = null;
            write(list);
          }
        });
        return { ...deviceView(record), via: "current" };
      }
      // `via: "previous"`: a phone whose renewal answer was lost, retrying with the token it still has.
      if (record.previous && Date.parse(record.previous.until) > now() && sameHash(record.previous.hash, secret)) return { ...deviceView(record), via: "previous" };
      return null;
    },
    /** Notes that a device was seen (written at most every TOUCH_EVERY_MS). */
    touch(id) {
      const last = touched.get(id) ?? 0;
      if (now() - last < TOUCH_EVERY_MS) return;
      touched.set(id, now());
      locked(() => {
        const list = read();
        const record = list.find((entry) => entry.id === id);
        if (!record) return;
        record.lastSeenAt = iso();
        write(list);
      });
    },
    list: () => read().map(deviceView),
    get(id) {
      const record = read().find((entry) => entry.id === id);
      return record ? deviceView(record) : null;
    },
    /** Removes a device (its next call is a 401); returns its view, or null. */
    revoke(id) {
      if (typeof id !== "string" || !DEVICE_ID.test(id)) return null;
      return locked(() => {
        const list = read();
        const record = list.find((entry) => entry.id === id);
        if (!record) return null;
        write(list.filter((entry) => entry.id !== id));
        touched.delete(id);
        return deviceView(record);
      });
    },
    /** Removes every device and voids open codes; returns their views. */
    revokeAll() {
      codes = [];
      wrong = 0;
      return locked(() => {
        const list = read();
        if (list.length > 0) write([]);
        touched.clear();
        return list.map(deviceView);
      });
    },
    /**
     * A new token for a device (renewal); the old one works for RENEW_GRACE_MS or until the new one
     * is used. A retry inside that window (the answer was lost) keeps the first old token as the
     * previous one (security review: a retry must not strand the token the phone still holds).
     */
    rotate(id) {
      const secret = random(32).toString("base64url");
      const found = locked(() => {
        const list = read();
        const record = list.find((entry) => entry.id === id);
        if (!record) return false;
        const pending = record.previous !== null && Date.parse(record.previous.until) > now();
        record.previous = pending ? record.previous : { hash: record.tokenHash, until: new Date(now() + RENEW_GRACE_MS).toISOString() };
        record.tokenHash = hashHex(secret);
        record.renewedAt = iso();
        write(list);
        return true;
      });
      if (!found) throw new GuardError(401, "this phone is no longer paired", "device_gone");
      return `obd_${id}.${secret}`;
    },
    prune,
  };
}

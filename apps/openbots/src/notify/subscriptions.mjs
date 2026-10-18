// The browsers subscribed to Web Push (webpush.mjs), one entry per device:
// <state>/notifications/secrets/webpush.json (0600 in the 0700 secrets dir, read- and
// write-denied to Bots by the bots settings). An endpoint and its keys are capabilities (with the
// launcher's VAPID key anyone could push to that browser), so no route ever returns them: only
// `subscriptionView`. Every read-modify-write holds a lock, because both the control API (a
// subscribe, a removal) and the notifier worker (a push service's 404/410) change the file.
//
// Delivery status per subscription (last accepted push, last refusal) lives in the worker's
// status.json (`webPush`), which only the worker writes; test pushes are the control API's own.
import * as crypto from "node:crypto";

import { withLockSync } from "../lock.mjs";
import { GuardError, readManaged, resolveManaged, writeManaged } from "../control/fsguard.mjs";
import { parsePushEndpoint, parseSubscriptionKeys } from "./webpush.mjs";

export const SUBSCRIPTIONS_FILE = "webpush.json";
const LOCK_FILE = "webpush.lock";
/** A few browsers per person: more is a bug or abuse. */
export const MAX_SUBSCRIPTIONS = 20;
const MAX_LABEL = 60;
const ID = /^wps_[a-f0-9]{16}$/;

/** A label as one plain, short line (controls, bidi and zero-width characters out). */
export function cleanLabel(value) {
  const text = typeof value === "string" ? value : "";
  // eslint-disable-next-line no-control-regex
  const clean = text.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff]/g, "").replace(/\s+/g, " ").trim();
  const chars = Array.from(clean);
  return (chars.length > MAX_LABEL ? `${chars.slice(0, MAX_LABEL - 1).join("")}…` : clean) || "A browser";
}

function decode(raw) {
  if (raw === null) return [];
  const parsed = JSON.parse(raw.toString("utf8"));
  const list = Array.isArray(parsed?.subscriptions) ? parsed.subscriptions : [];
  return list.filter((entry) => typeof entry?.id === "string" && ID.test(entry.id) && typeof entry.endpoint === "string" && typeof entry.keys?.p256dh === "string" && typeof entry.keys?.auth === "string");
}

/** Every stored subscription (with endpoints and keys: launcher-internal). An unreadable file reads as none. */
export function readSubscriptions(paths) {
  try {
    return decode(readManaged(paths.notificationsDir, ["secrets", SUBSCRIPTIONS_FILE], { maxBytes: 256 * 1024 }));
  } catch {
    return [];
  }
}

function write(paths, subscriptions) {
  writeManaged(paths.notificationsDir, ["secrets", SUBSCRIPTIONS_FILE], `${JSON.stringify({ version: 1, subscriptions }, null, 2)}\n`, { mode: 0o600 });
}

function withLock(paths, fn) {
  // The lock sits beside the file, inside the managed (Bot-denied) secrets dir (made 0700 here).
  const lock = resolveManaged(paths.notificationsDir, ["secrets", LOCK_FILE], { create: true });
  return withLockSync(lock.path, fn);
}

/** What a route may show of one subscription: never the endpoint or its keys. */
export function subscriptionView(entry, status = null) {
  let endpointHost = "?";
  try {
    endpointHost = new URL(entry.endpoint).hostname;
  } catch {
    // shown as "?"
  }
  return { id: entry.id, label: entry.label, endpointHost, createdAt: entry.createdAt, lastOkAt: status?.lastOkAt ?? null, lastError: status?.lastError ?? null, deviceId: entry.deviceId ?? null };
}

/**
 * Adds a browser's subscription, or replaces the entry with the same endpoint (a browser that
 * subscribes again keeps its id). Throws GuardError 400 (`push_service_unknown`, `bad_url`,
 * `bad_subscription`) or 409 `too_many` past MAX_SUBSCRIPTIONS.
 */
export function upsertSubscription(paths, body, { testService = null, loopbackPorts = null, now = Date.now, deviceId = null } = {}) {
  if (body === null || typeof body !== "object" || Array.isArray(body)) throw new GuardError(400, "expected a JSON object");
  for (const key of Object.keys(body)) if (!["endpoint", "keys", "label", "expirationTime"].includes(key)) throw new GuardError(400, `unknown field ${key}`);
  let keys;
  try {
    parsePushEndpoint(body.endpoint, { testService, loopbackPorts });
    keys = parseSubscriptionKeys(body.keys);
  } catch (error) {
    const guard = new GuardError(400, error.message, error.code ?? "bad_subscription");
    if (typeof error.reason === "string") guard.reason = error.reason;
    throw guard;
  }
  return withLock(paths, () => {
    const list = readSubscriptions(paths);
    const existing = list.find((entry) => entry.endpoint === body.endpoint);
    // A phone's subscription is its own (device id): another credential can't take it over.
    if (existing !== undefined && (existing.deviceId ?? null) !== deviceId) throw new GuardError(409, "this push subscription belongs to another device", "not_yours");
    const at = new Date(now()).toISOString();
    const entry = {
      id: existing?.id ?? `wps_${crypto.randomBytes(8).toString("hex")}`,
      endpoint: body.endpoint,
      keys: { p256dh: keys.p256dh, auth: keys.auth },
      label: cleanLabel(body.label ?? existing?.label),
      createdAt: existing?.createdAt ?? at,
      ...(deviceId === null ? {} : { deviceId }),
    };
    const rest = list.filter((other) => other.endpoint !== body.endpoint);
    if (rest.length >= MAX_SUBSCRIPTIONS) throw new GuardError(409, `at most ${MAX_SUBSCRIPTIONS} devices can get pushes; remove one in Settings first`, "too_many");
    write(paths, [...rest, entry]);
    return entry;
  });
}

/** Removes one subscription by id; true when it existed. */
export function removeSubscription(paths, id) {
  if (typeof id !== "string" || !ID.test(id)) return false;
  return withLock(paths, () => {
    const list = readSubscriptions(paths);
    const rest = list.filter((entry) => entry.id !== id);
    if (rest.length === list.length) return false;
    write(paths, rest);
    return true;
  });
}

/** Removes a revoked phone's subscriptions; how many went. */
export function removeDeviceSubscriptions(paths, deviceId) {
  return withLock(paths, () => {
    const list = readSubscriptions(paths);
    const rest = list.filter((entry) => entry.deviceId !== deviceId);
    if (rest.length !== list.length) write(paths, rest);
    return list.length - rest.length;
  });
}

/** Removes every subscription (rotating the VAPID key makes them all useless). */
export function removeAllSubscriptions(paths) {
  return withLock(paths, () => {
    const count = readSubscriptions(paths).length;
    if (count > 0) write(paths, []);
    return count;
  });
}

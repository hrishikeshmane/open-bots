// Remote access's record (docs/hld/phone-loop.md §7.3): <state>/control/remote.json, 0600, in the
// control dir Bots are denied. Only the CLI turns remote access on (`openbots remote enable`, after
// its self-test); the launcher re-verifies it every 10 minutes and turns it off on drift. The web
// app may only turn it off. Every reader re-reads the file (as origins.json is), and anything that
// doesn't validate reads as off: the remote Host, Origin and the gate are honoured only for a record
// that is `on` and verified within STALE_AFTER_MS, or `pending` (the self-test) for PENDING_MS.
//
//   { "version": 1, "provider": "tailscale-serve", "layout": "one-origin" | "three-origin",
//     "state": "on" | "pending" | "off", "host": "box.tail1234.ts.net",
//     "ports": { "web": 443, "server": 443, "launcher": 443 },
//     "targets": { "web": 5174, "server": 4776, "launcher": 4779, "router": 4778 },
//     "owner": { "login": "you@example.com" }, "hostHeader": "preserved" | "rewritten" | null,
//     "enabledAt", "verifiedAt", "pendingSince", "off": { "at", "reason" } | null, "problem": string | null,
//     "managed": boolean (this install made the Serve mapping), "resumeOnStart": boolean }
//
// Layouts (docs/build/v04-plan.md M4): "one-origin" (v0.4's default) is one Serve mapping, `ports.*`
// all the same port, to the router (`targets.router`, remote/router.mjs), which sends each request
// to the web app, the gate or the launcher API in process; so every reader that names a URL by
// `ports.web`, `ports.server` or `ports.launcher` gets the one origin. "three-origin" (phase C; a
// record without `layout`) is three mappings, one per port, and goes one release after v0.4.
import * as path from "node:path";

import { withLockSync } from "../lock.mjs";
import { ensureRoot, readManaged, writeManaged } from "../control/fsguard.mjs";

export const REMOTE_FILE = "remote.json";
const REMOTE_LOCK = "remote.lock";
export const DEFAULT_REMOTE_PORTS = Object.freeze({ web: 443, server: 8443, launcher: 9443 });
/** One origin: the HTTPS ports tried in turn when none is named (443 may be someone else's mapping). */
export const ONE_ORIGIN_PORTS = Object.freeze([443, 8443, 10443]);
export const REMOTE_LAYOUTS = Object.freeze(["one-origin", "three-origin"]);
/** How often the supervisor re-verifies an `on` record. */
export const VERIFY_EVERY_MS = 10 * 60_000;
/** An `on` record not re-verified for this long reads as off (a stopped or sleeping verifier fails closed). */
export const STALE_AFTER_MS = 25 * 60_000;
/** The self-test's window: a `pending` record older than this reads as off. */
export const PENDING_MS = 2 * 60_000;
/**
 * The user's own T3 (3773, 3774): never mapped by us, and no raw TCP forward may reach it. A Serve
 * mapping to it (T3's own Tailscale HTTPS: `https=443 → 127.0.0.1:3773`) is someone else's
 * mapping: a port we can't use, never drift (research 20 §7.5; remote/tailscale.mjs checkServe).
 */
export const NEVER_MAPPED_PORTS = Object.freeze([3773, 3774]);

const HOST = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.ts\.net$/;
const LOGIN = /^[^\s\u0000-\u001f\u007f]{1,256}$/u;
const isPort = (value) => Number.isInteger(value) && value > 0 && value < 65536;
const isIso = (value) => typeof value === "string" && Number.isFinite(Date.parse(value));

/** The host a Serve config names, lowercased, without MagicDNS's trailing dot; null when it isn't a ts.net name. */
export function normalizeTailnetHost(name) {
  const host = String(name ?? "").trim().toLowerCase().replace(/\.$/, "");
  return HOST.test(host) ? host : null;
}

/** A validated record, or null (anything off-spec reads as remote off). */
export function parseRemote(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  if (value.version !== 1 || value.provider !== "tailscale-serve") return null;
  const layout = value.layout === undefined ? "three-origin" : value.layout;
  if (!REMOTE_LAYOUTS.includes(layout)) return null;
  const oneOrigin = layout === "one-origin";
  if (!["on", "pending", "off"].includes(value.state)) return null;
  const host = normalizeTailnetHost(value.host);
  if (host === null || host !== value.host) return null;
  const ports = value.ports;
  const targets = value.targets;
  if (!ports || !["web", "server", "launcher"].every((key) => isPort(ports[key]))) return null;
  // One origin: the same port for all three; else three different ones.
  if (new Set([ports.web, ports.server, ports.launcher]).size !== (oneOrigin ? 1 : 3)) return null;
  const targetKeys = oneOrigin ? ["web", "server", "launcher", "router"] : ["web", "server", "launcher"];
  if (!targets || !targetKeys.every((key) => isPort(targets[key]))) return null;
  if (oneOrigin && new Set(targetKeys.map((key) => targets[key])).size !== 4) return null;
  const login = value.owner?.login;
  if (typeof login !== "string" || !LOGIN.test(login)) return null;
  if (value.hostHeader !== null && value.hostHeader !== "preserved" && value.hostHeader !== "rewritten") return null;
  if (value.state === "on" && (!isIso(value.verifiedAt) || value.hostHeader === null)) return null;
  if (value.state === "pending" && !isIso(value.pendingSince)) return null;
  return {
    version: 1,
    provider: "tailscale-serve",
    layout,
    state: value.state,
    host,
    ports: { web: ports.web, server: ports.server, launcher: ports.launcher },
    targets: oneOrigin ? { web: targets.web, server: targets.server, launcher: targets.launcher, router: targets.router } : { web: targets.web, server: targets.server, launcher: targets.launcher },
    owner: { login },
    hostHeader: value.hostHeader,
    enabledAt: isIso(value.enabledAt) ? value.enabledAt : null,
    verifiedAt: isIso(value.verifiedAt) ? value.verifiedAt : null,
    pendingSince: isIso(value.pendingSince) ? value.pendingSince : null,
    off: value.off && isIso(value.off.at) && typeof value.off.reason === "string" ? { at: value.off.at, reason: value.off.reason.slice(0, 300) } : null,
    problem: typeof value.problem === "string" ? value.problem.slice(0, 300) : null,
    // This install ran the Serve line (`openbots url`), so `url off` and `stop` remove the mapping
    // again: while the launcher is stopped nothing of ours holds the port it points at.
    managed: value.managed === true,
    // `stop` turned an on record off and took its mapping away: the next `start` brings both back.
    resumeOnStart: value.resumeOnStart === true,
  };
}

/** remote.json as stored (validated), or null: never written, unreadable or invalid. */
export function readRemote(controlDir) {
  try {
    const raw = readManaged(controlDir, [REMOTE_FILE], { maxBytes: 16 * 1024 });
    return raw === null ? null : parseRemote(JSON.parse(raw.toString("utf8")));
  } catch {
    return null;
  }
}

/** What a record means now: "on" (verified recently), "pending" (in its self-test window) or "off". */
export function remoteState(record, now = Date.now()) {
  if (record === null) return "off";
  if (record.state === "on") return now - Date.parse(record.verifiedAt) <= STALE_AFTER_MS ? "on" : "off";
  if (record.state === "pending") return now - Date.parse(record.pendingSince) <= PENDING_MS ? "pending" : "off";
  return "off";
}

/** `{ record, state }` for the readers: `record` is null unless the state is on or pending. */
export function activeRemote(controlDir, now = Date.now()) {
  const record = readRemote(controlDir);
  const state = remoteState(record, now);
  return { record: state === "off" ? null : record, state, stored: record };
}

/** The three remote URLs a record names (one origin: the same URL three times). */
export function remoteUrls(record) {
  const at = (port) => (port === 443 ? `https://${record.host}` : `https://${record.host}:${port}`);
  return { web: at(record.ports.web), server: at(record.ports.server), launcher: at(record.ports.launcher) };
}

/** `fn(current)` under the remote lock; what it returns (a record or null) is written, or the file removed. */
export function updateRemote(controlDir, fn) {
  ensureRoot(controlDir);
  return withLockSync(path.join(controlDir, REMOTE_LOCK), () => {
    const next = fn(readRemote(controlDir));
    if (next === undefined) return readRemote(controlDir);
    const checked = parseRemote(next);
    if (checked === null) throw new Error("refusing to write an invalid remote.json");
    writeManaged(controlDir, [REMOTE_FILE], `${JSON.stringify(checked, null, 2)}\n`, { mode: 0o600 });
    return checked;
  });
}

/** Turns remote access off (keeping the host, ports and owner for the next enable), with why. */
export function turnRemoteOff(controlDir, reason, { now = () => new Date() } = {}) {
  return updateRemote(controlDir, (current) => (current === null ? undefined : { ...current, state: "off", off: { at: now().toISOString(), reason: String(reason).slice(0, 300) }, problem: null }));
}

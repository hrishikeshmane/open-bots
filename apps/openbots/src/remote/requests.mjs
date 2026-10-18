// Telling a remote request from a local one, and the owner check, for the static server and the
// launcher API (docs/hld/phone-loop.md §7.5; the gate does its own, src/remote/gate.mjs).
// Everything binds to 127.0.0.1 and tailscaled connects from loopback, so the peer address means
// nothing remotely. A request is remote when its Host is a remote name, or when it carries what only
// a proxy adds: a Tailscale identity header or the X-Forwarded-* family (a browser or our own CLI
// never sends them). A remote request needs remote access on and the owner's login (Fable change 4:
// absent fails closed, which also stops Funnel traffic, which carries no tailnet identity).
import { authorityOf } from "./gate.mjs";

const PROXY_HEADERS = ["tailscale-user-login", "tailscale-user-name", "tailscale-user-profile-pic", "tailscale-funnel-request", "tailscale-headers-info", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "forwarded"];

/** The remote authorities a record answers on (`web`, `launcher`), as a Host header spells them. */
export function remoteAuthority(record, key) {
  return authorityOf(record.host, record.ports[key]);
}

/**
 * Is this request remote? `record` may be null (remote off): then a remote-looking request is still
 * remote (and refused by the caller), so turning remote off never lets one through as local.
 */
export function isRemoteRequest(request, record, key) {
  const host = String(request.headers.host ?? "").toLowerCase();
  if (record !== null && host === remoteAuthority(record, key)) return true;
  if (/\.ts\.net(?::\d+)?$/.test(host)) return true;
  return PROXY_HEADERS.some((name) => request.headers[name] !== undefined);
}

/** null when the owner check passes; else `{ status, error }` (absent, repeated or someone else's login). */
export function ownerRefusal(request, record) {
  if (record === null) return { status: 403, error: "remote access is off", code: "remote_off" };
  const raw = request.rawHeaders ?? [];
  let count = 0;
  for (let index = 0; index < raw.length; index += 2) if (String(raw[index]).toLowerCase() === "tailscale-user-login") count += 1;
  const login = request.headers["tailscale-user-login"];
  if (count !== 1 || typeof login !== "string" || login === "") return { status: 403, error: "no tailnet identity on the request", code: "not_owner" };
  if (login !== record.owner.login) return { status: 403, error: "not the owner's device", code: "not_owner" };
  return null;
}

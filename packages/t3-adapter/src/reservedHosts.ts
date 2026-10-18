/**
 * The user's own T3 servers run on 3773 and 3774. bot-web and our scripts must never pair with,
 * connect to or link to them (see AGENTS.md, "Don't disrupt the user's T3"). The rule is the
 * port, on ANY host: a hostname check cannot be complete (`localhost.localdomain`, `localhost.`,
 * `t3.localhost`, this machine's FQDN, a LAN address that routes back here…). The launcher
 * refuses the same ports (`apps/openbots/src/paths.mjs` RESERVED_PORTS).
 *
 * Pure (no T3 imports): scripts use it under Node's type stripping.
 */
export const RESERVED_LOCAL_PORTS: ReadonlySet<number> = new Set([3773, 3774]);

function toUrl(value: string): URL | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`);
  } catch {
    return null;
  }
}

/** The port a connection to this URL uses (the scheme's default when none is given). */
function effectivePort(url: URL): number {
  if (url.port) return Number(url.port);
  return url.protocol === "https:" || url.protocol === "wss:" ? 443 : 80;
}

/** A reason to refuse this server address, or null when it is fine. Unparseable input is not refused (nothing can connect to it). */
export function reservedServerReason(address: string | null | undefined): string | null {
  const url = toUrl(address ?? "");
  if (url === null) return null;
  const port = effectivePort(url);
  if (RESERVED_LOCAL_PORTS.has(port)) {
    return `Port ${port} belongs to another app's server on this machine; OpenBots never connects to 3773 or 3774, on any host. Pair with the OpenBots server instead: its pair command prints the link.`;
  }
  return null;
}

/**
 * Every server a pairing input can reach, mirroring T3's `resolveRemotePairingTarget`: a link with
 * a non-empty (trimmed) `?host=` and a token goes to that host, otherwise to the link's own origin;
 * a host + code goes to the host. The link's origin is listed too, so an empty or odd `?host=`
 * cannot slip past the check.
 */
export function pairingTargetAddresses(input: { readonly pairingUrl?: string; readonly host?: string }): ReadonlyArray<string> {
  const pairingUrl = input.pairingUrl?.trim() ?? "";
  if (pairingUrl) {
    const url = toUrl(pairingUrl);
    if (url === null) return [pairingUrl];
    const host = url.searchParams.get("host")?.trim() ?? "";
    return host ? [host, url.origin] : [url.origin];
  }
  const host = input.host?.trim() ?? "";
  return host ? [host] : [];
}

/** The first refusal for any server a pairing input can reach, or null. */
export function pairingRefusal(input: { readonly pairingUrl?: string; readonly host?: string }): string | null {
  for (const address of pairingTargetAddresses(input)) {
    const reason = reservedServerReason(address);
    if (reason !== null) return reason;
  }
  return null;
}

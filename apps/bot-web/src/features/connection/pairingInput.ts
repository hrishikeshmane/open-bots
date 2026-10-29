/**
 * What the user typed or pasted on the connect page → what to pair with. One
 * field takes either a pairing link (`…/pair?host=…&control=…#token=…&controlTicket=…`,
 * T3's own `…/pair#token=…`, or `?token=`) or a bare one-time code next to the
 * server URL field. The launcher's control ticket (or, in older links, its token)
 * is split off: T3's exchange only gets its own token.
 */
import { CONTROL_LINK_PARAMS } from "@open-bots/t3-adapter";

import { controlFromLink, type LinkControl } from "../../connection/control";

export type PairingInput =
  | { readonly kind: "empty" }
  | { readonly kind: "invalid"; readonly error: string }
  | {
      readonly kind: "link";
      /** The link without our control ticket or token (T3 reads `token` and `host`). */
      readonly pairingUrl: string;
      /** The server it pairs with (`?host=`, else the link's own origin). */
      readonly host: string;
      /** The launcher control API the link carries, if any (loopback only). */
      readonly control: LinkControl | null;
    }
  | { readonly kind: "code"; readonly host: string; readonly code: string };

const CODE = /^[A-Za-z0-9_-]{6,128}$/;

function normalizeHost(value: string): string | null {
  const trimmed = value.trim().replace(/\/+$/, "");
  if (!trimmed) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`);
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
}

export function parsePairingInput(text: string, hostField: string): PairingInput {
  const value = text.trim();
  if (!value) return { kind: "empty" };
  if (/^https?:\/\//i.test(value)) {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return { kind: "invalid", error: "That link is not a valid URL." };
    }
    const hash = new URLSearchParams(url.hash.startsWith("#") ? url.hash.slice(1) : url.hash);
    const token = hash.get("token") ?? url.searchParams.get("token");
    if (!token) return { kind: "invalid", error: "That link has no pairing token (#token=…). Run the pair command again and copy the whole link." };
    const control = controlFromLink(url);
    for (const key of [CONTROL_LINK_PARAMS.token, CONTROL_LINK_PARAMS.ticket]) {
      hash.delete(key);
      url.searchParams.delete(key);
    }
    url.hash = hash.toString();
    const host = normalizeHost(url.searchParams.get("host") ?? url.origin) ?? url.origin;
    return {
      kind: "link",
      pairingUrl: url.toString(),
      host,
      control,
    };
  }
  if (!CODE.test(value)) return { kind: "invalid", error: "Paste the whole pairing link, or a pairing code (letters and digits)." };
  const host = normalizeHost(hostField);
  if (host === null) return { kind: "invalid", error: "Enter the server URL, e.g. http://127.0.0.1:4773." };
  return { kind: "code", host, code: value };
}

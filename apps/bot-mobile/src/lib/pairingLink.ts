/**
 * What a scanned QR code or a pasted link asks this app to pair with (pure; tested):
 *
 * - `computer`: the link `openbots pair` prints for a browser on the computer,
 *   `http://127.0.0.1:5174/pair?host=<server>&control=<launcher>#token=<code>&controlTicket=<ticket>`.
 *   Its launcher is the computer's loopback one, so only the simulator or an emulator on that computer
 *   can use it (the ticket is swapped there for the computer's token, as bot-web's /pair does).
 * - `phone`: Add a phone's link (`openbots pair --phone`, Settings › Devices),
 *   `https://<computer>.ts.net/pair/phone#code=ABCD-EFGH-JKLM`: a claim code for a device token,
 *   over the computer's remote access.
 * - `invalid`: anything else, with why.
 *
 * The loopback rule for `control=` and the field names are bot-web's (connection/control.ts
 * `controlFromLink`, `loopbackUrl`), so a link naming another launcher is refused here too.
 */
import { cleanClaimCode } from "@open-bots/bot-kit/control";

/** Our pairing links' launcher parameters (t3-adapter CONTROL_LINK_PARAMS). */
const CONTROL = { url: "control", token: "controlToken", ticket: "controlTicket" } as const;
/** The app's own deep link wrapping a pairing link: `openbots://pair?link=<encoded link>`. */
const APP_SCHEME = "openbots:";

export type PairingLink =
  | {
      readonly kind: "computer";
      /** The link with every launcher parameter removed: what the server's own pairing reads. */
      readonly serverPairingUrl: string;
      /** The loopback launcher and its one-time ticket (or, from older links, its token), or null. */
      readonly control: { readonly url: string; readonly ticket: string } | { readonly url: string; readonly token: string } | null;
    }
  | { readonly kind: "phone"; readonly origin: string; readonly code: string }
  | { readonly kind: "invalid"; readonly reason: string };

/** Only loopback http(s) URLs: the computer's own launcher (bot-web loopbackUrl). */
export function loopbackOrigin(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    const loopback = url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]";
    return loopback && (url.protocol === "http:" || url.protocol === "https:") ? url.origin : null;
  } catch {
    return null;
  }
}

const params = (text: string) => new URLSearchParams(text.startsWith("#") || text.startsWith("?") ? text.slice(1) : text);

/** A pairing link from a QR code's text or the clipboard (trimmed; the app's own wrapper unwrapped). */
export function parsePairingLink(input: string): PairingLink {
  let text = input.trim();
  if (text.length === 0) return { kind: "invalid", reason: "Scan or paste the link your computer shows." };
  let url: URL;
  try {
    url = new URL(text);
    if (url.protocol === APP_SCHEME) {
      const inner = url.searchParams.get("link")?.trim() ?? "";
      if (inner.length === 0) return { kind: "invalid", reason: "This OpenBots link has no pairing link in it." };
      text = inner;
      url = new URL(text);
    }
  } catch {
    return { kind: "invalid", reason: "That isn't a link. Copy the whole link your computer shows." };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { kind: "invalid", reason: "That isn't an OpenBots pairing link." };

  const hash = params(url.hash);
  if (/\/pair\/phone\/?$/.test(url.pathname)) {
    const code = cleanClaimCode(hash.get("code") ?? "");
    if (code === null) return { kind: "invalid", reason: "This phone link has no code. Make a new one on your computer." };
    if (url.protocol !== "https:") return { kind: "invalid", reason: "A phone link must be https (your computer's remote access)." };
    return { kind: "phone", origin: url.origin, code };
  }

  const token = (hash.get("token") ?? url.searchParams.get("token") ?? "").trim();
  if (token.length === 0) return { kind: "invalid", reason: "This link has no pairing code. Run `openbots pair` on your computer for a fresh one." };
  const read = (key: string) => (hash.get(key) ?? url.searchParams.get(key) ?? "").trim();
  const launcher = loopbackOrigin(url.searchParams.get(CONTROL.url));
  const ticket = read(CONTROL.ticket);
  const controlToken = read(CONTROL.token);
  const control = launcher === null ? null : ticket ? { url: launcher, ticket } : controlToken ? { url: launcher, token: controlToken } : null;

  const server = new URL(url.href);
  const serverHash = params(server.hash);
  for (const key of [CONTROL.token, CONTROL.ticket]) {
    serverHash.delete(key);
    server.searchParams.delete(key);
  }
  server.searchParams.delete(CONTROL.url);
  server.hash = serverHash.toString();
  return { kind: "computer", serverPairingUrl: server.toString(), control };
}

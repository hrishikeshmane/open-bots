/**
 * The page's question to the launcher before it sends anything to the server's port: does OpenBots'
 * own server hold it (`POST /v1/browsers/proof`)? The question carries the browser's id and a fresh
 * nonce, never its key, and the answer is an HMAC only this browser's launcher could make
 * (apps/openbots/src/control/browserProof.mjs has the whole scheme). A program on the launcher's
 * port learns nothing from the question and can't answer yes.
 */
export const PROOF_ANSWERS = ["yes", "no", "taken", "ended"] as const;
/**
 * `yes`: our server holds its port. `no`: nobody does (it is down, or starting). `taken`: another
 * program does. `ended`: this browser was signed out. `unproved`: something answered without a proof
 * (another program on the launcher's port). `silent`: nothing answered. `busy`: it was asked too often
 * this minute, so it didn't look (also what anything else there could say: it is never a yes).
 */
export type ServerPortAnswer = (typeof PROOF_ANSWERS)[number] | "unproved" | "silent" | "busy";

const LABEL = "openbots-browser-proof/v1";
const OWN_KEY = /^obb_(brw_[0-9a-f]{16})\.([A-Za-z0-9_-]{43})$/;
/** Past this the launcher counts as not answering; the caller asks again at its own pace. */
export const PROOF_TIMEOUT_MS = 5_000;

const bytes = (text: string) => new TextEncoder().encode(text);
const base64url = (data: Uint8Array) => btoa(String.fromCharCode(...data)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
function fromBase64url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]{43}$/.test(text)) return null;
  return Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0));
}

/** The HMAC key: HKDF of the secret's SHA-256 (what the launcher stores), under this purpose's own label. */
async function proofKey(secret: string) {
  const hash = await crypto.subtle.digest("SHA-256", bytes(secret));
  const base = await crypto.subtle.importKey("raw", hash, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: bytes(LABEL) }, base, { name: "HMAC", hash: "SHA-256", length: 256 }, false, ["verify"]);
}

export interface ServerPortQuestion {
  readonly launcherUrl: string;
  /** This browser's own launcher key (`obb_…`): used here, never sent. */
  readonly token: string;
  /** The page's origin, which the browser puts on the request itself. */
  readonly origin: string;
  readonly serverPort: number;
}

/** Asks once. Never throws. */
export async function askServerPort(
  question: ServerPortQuestion,
  // A plain fetch on purpose, as redeemPairingTicket.
  // @effect-diagnostics-next-line globalFetch:off
  fetchImpl: typeof globalThis.fetch = (url, init) => globalThis.fetch(url, init),
): Promise<ServerPortAnswer> {
  const [, id, secret] = OWN_KEY.exec(question.token) ?? [];
  if (id === undefined || secret === undefined) return "unproved";
  const launcher = new URL(question.launcherUrl);
  const nonce = base64url(crypto.getRandomValues(new Uint8Array(32)));
  let proof: Uint8Array<ArrayBuffer> | null;
  try {
    const response = await fetchImpl(`${launcher.origin}/v1/browsers/proof`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, nonce }),
      redirect: "error",
      signal: AbortSignal.timeout(PROOF_TIMEOUT_MS),
    });
    if (response.status === 429) return "busy";
    const body = (await response.json().catch(() => null)) as { proof?: unknown } | null;
    proof = typeof body?.proof === "string" ? fromBase64url(body.proof) : null;
  } catch {
    return "silent";
  }
  if (proof === null) return "unproved";
  const key = await proofKey(secret);
  for (const answer of PROOF_ANSWERS) {
    const signed = [LABEL, question.origin, id, Number(launcher.port || 80), question.serverPort, nonce, answer].join("\n");
    // `verify` compares in constant time.
    if (await crypto.subtle.verify("HMAC", key, proof, bytes(signed))) return answer;
  }
  return "unproved";
}

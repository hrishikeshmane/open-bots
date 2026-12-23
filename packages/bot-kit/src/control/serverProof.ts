/**
 * The page's question to the launcher before it sends anything to the server's port: does OpenBots'
 * own server hold it (`/v1/browsers/proof`)? The question carries the browser's id and a fresh
 * nonce, never its key, and the answer is an HMAC only this browser's launcher could make
 * (apps/openbots/src/control/browserProof.mjs has the whole scheme). A program on the launcher's
 * port learns nothing from the question and can't answer yes.
 */
export const PROOF_ANSWERS = ["yes", "still", "no", "taken", "ended"] as const;
/**
 * `yes`: our server holds its port. `still`: and it is the process that held it when `since` was
 * answered. `no`: nobody does (it is down, or starting). `taken`: another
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
  /** An earlier answer's (ServerPortReply): is it still that server? */
  readonly since?: ProofSince | undefined;
}

/** What an answer is asked about later with: its nonce, and the launcher's mark for the server that ran then. */
export interface ProofSince {
  readonly nonce: string;
  readonly mark: string;
}
export interface ServerPortReply {
  readonly answer: ServerPortAnswer;
  readonly since: ProofSince | null;
}

interface Prepared {
  readonly launcher: URL;
  readonly id: string;
  readonly nonce: string;
  readonly since: ProofSince | undefined;
  /** What `body` (the launcher's answer, or whatever else came) proves. */
  readonly read: (body: unknown) => Promise<ServerPortReply>;
}
const not = (answer: ServerPortAnswer): ServerPortReply => ({ answer, since: null });

/** One question, whichever road it goes; null when `token` is no key of this browser's own. */
function prepare(question: ServerPortQuestion): Prepared | null {
  const [, id, secret] = OWN_KEY.exec(question.token) ?? [];
  if (id === undefined || secret === undefined) return null;
  const launcher = new URL(question.launcherUrl);
  const nonce = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const read = async (body: unknown): Promise<ServerPortReply> => {
    const { proof: given, mark } = (typeof body === "object" && body !== null ? body : {}) as { readonly proof?: unknown; readonly mark?: unknown };
    const proof = typeof given === "string" ? fromBase64url(given) : null;
    if (proof === null) return not("unproved");
    const key = await proofKey(secret);
    for (const answer of PROOF_ANSWERS) {
      const signed = [LABEL, question.origin, id, Number(launcher.port || 80), question.serverPort, nonce, answer].join("\n");
      // `verify` compares in constant time.
      if (await crypto.subtle.verify("HMAC", key, proof, bytes(signed))) return { answer, since: typeof mark === "string" ? { nonce, mark } : null };
    }
    return not("unproved");
  };
  return { launcher, id, nonce, since: question.since, read };
}

/** Asks once, by POST. Never throws. `signal`: nobody waits for the answer any more. */
export async function askServerPort(
  question: ServerPortQuestion,
  // A plain fetch on purpose, as redeemPairingTicket.
  // @effect-diagnostics-next-line globalFetch:off
  fetchImpl: typeof globalThis.fetch = (url, init) => globalThis.fetch(url, init),
  signal?: AbortSignal,
): Promise<ServerPortReply> {
  const asked = prepare(question);
  if (asked === null) return not("unproved");
  const { id, nonce, since } = asked;
  let body: unknown;
  try {
    const response = await fetchImpl(`${asked.launcher.origin}/v1/browsers/proof`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, nonce, ...(since ? { since } : {}) }),
      redirect: "error",
      signal: AbortSignal.any([AbortSignal.timeout(PROOF_TIMEOUT_MS), ...(signal ? [signal] : [])]),
    });
    if (response.status === 429) return not("busy");
    body = await response.json().catch(() => null);
  } catch {
    return not("silent");
  }
  return asked.read(body);
}

/**
 * The same question by a WebSocket, which needs none of the six connections a browser opens to one
 * address. The question is in its address and the launcher's one message is the answer: nothing is
 * sent on it. A refusal reads as `silent` (a page isn't told why a handshake failed). Never throws.
 */
export async function askServerPortBySocket(question: ServerPortQuestion, signal: AbortSignal): Promise<ServerPortReply> {
  const asked = prepare(question);
  if (asked === null) return not("unproved");
  const { launcher, id, nonce, since } = asked;
  const address = new URL("/v1/browsers/proof", launcher.origin);
  address.protocol = launcher.protocol === "https:" ? "wss:" : "ws:";
  for (const [name, value] of Object.entries({ id, nonce, ...(since ? { sinceNonce: since.nonce, sinceMark: since.mark } : {}) })) address.searchParams.set(name, value);
  const given = AbortSignal.any([AbortSignal.timeout(PROOF_TIMEOUT_MS), signal]);
  const message = await new Promise<unknown>((resolve) => {
    if (given.aborted) return resolve(null);
    let socket: WebSocket;
    try {
      socket = new WebSocket(address);
    } catch {
      return resolve(null);
    }
    const end = (value: unknown) => {
      resolve(value);
      socket.close();
    };
    socket.addEventListener("message", (event) => end(event.data));
    socket.addEventListener("close", () => resolve(null));
    given.addEventListener("abort", () => end(null), { once: true });
  });
  if (typeof message !== "string") return not("silent");
  let body: unknown = null;
  try {
    body = JSON.parse(message);
  } catch {
    // not the launcher's
  }
  return asked.read(body);
}

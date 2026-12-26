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
 * (another program on the launcher's port). `silent`: nothing takes a connection there. `late`: no answer in
 * PROOF_TIMEOUT_MS; the launcher may only be slow. `busy`: it was asked too often
 * this minute, so it didn't look (also what anything else there could say: it is never a yes).
 */
export type ServerPortAnswer = (typeof PROOF_ANSWERS)[number] | "unproved" | "silent" | "late" | "busy";

const LABEL = "openbots-browser-proof/v1";
const OWN_KEY = /^obb_(brw_[0-9a-f]{16})\.([A-Za-z0-9_-]{43})$/;
/** Past this no answer counts, however good its proof: it may be about a server that has ended since. The caller asks again, with a new nonce. */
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
  /** Or `launcher`: is it this browser's own launcher that answers there (`yes`, `still`, `ended`)? */
  readonly serverPort: number | "launcher";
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

const not = (answer: ServerPortAnswer): ServerPortReply => ({ answer, since: null });

/** Asks once. Never throws. */
export async function askServerPort(
  question: ServerPortQuestion,
  // A plain fetch on purpose, as redeemPairingTicket.
  // @effect-diagnostics-next-line globalFetch:off
  fetchImpl: typeof globalThis.fetch = (url, init) => globalThis.fetch(url, init),
): Promise<ServerPortReply> {
  const [, id, secret] = OWN_KEY.exec(question.token) ?? [];
  if (id === undefined || secret === undefined) return not("unproved");
  const launcher = new URL(question.launcherUrl);
  const nonce = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const over = AbortSignal.timeout(PROOF_TIMEOUT_MS);
  // Two clocks: a computer that slept, or whose time was set, may have moved only one of them.
  // @effect-diagnostics-next-line globalDate:off
  const from = { steady: performance.now(), wall: Date.now() };
  const isInTime = () => {
    // @effect-diagnostics-next-line globalDate:off
    const wall = Date.now() - from.wall;
    return !over.aborted && performance.now() - from.steady < PROOF_TIMEOUT_MS && wall >= 0 && wall < PROOF_TIMEOUT_MS;
  };
  let body: unknown;
  try {
    const response = await fetchImpl(`${launcher.origin}/v1/browsers/proof`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, nonce, ...(question.serverPort === "launcher" ? { about: "launcher" } : {}), ...(question.since ? { since: question.since } : {}) }),
      redirect: "error",
      signal: over,
    });
    if (response.status === 429) return not("busy");
    body = await response.json().catch(() => null);
  } catch {
    return not(over.aborted ? "late" : "silent");
  }
  // Cut off while its body was read.
  if (over.aborted) return not("late");
  const { proof: given, mark } = (typeof body === "object" && body !== null ? body : {}) as { readonly proof?: unknown; readonly mark?: unknown };
  const proof = typeof given === "string" ? fromBase64url(given) : null;
  if (proof === null || typeof mark !== "string") return not("unproved");
  const key = await proofKey(secret);
  for (const answer of PROOF_ANSWERS) {
    const signed = [LABEL, question.origin, id, Number(launcher.port || 80), question.serverPort, nonce, question.since?.nonce ?? "", question.since?.mark ?? "", mark, answer].join("\n");
    // `verify` compares in constant time. The time is read after it: a page can stand still in between.
    if (await crypto.subtle.verify("HMAC", key, proof, bytes(signed))) return isInTime() ? { answer, since: { nonce, mark } } : not("late");
  }
  return not("unproved");
}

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
 * all its time, or one too old to count; the launcher may only be slow. `busy`: it was asked too often
 * this minute, so it didn't look (also what anything else there could say: it is never a yes).
 */
export type ServerPortAnswer = (typeof PROOF_ANSWERS)[number] | "unproved" | "silent" | "late" | "busy";

const LABEL = "openbots-browser-proof/v1";
const OWN_KEY = /^obb_(brw_[0-9a-f]{16})\.([A-Za-z0-9_-]{43})$/;
/** An answer counts for this long after the launcher made it. */
export const PROOF_FRESH_MS = 5_000;
/** A question unanswered for this long is over: the caller asks again, with a new nonce. */
export const QUESTION_MS = 30_000;
/**
 * Whether an answer that took longer than PROOF_FRESH_MS can count, by the date the launcher signed (`isFresh`).
 * `false`: never, and the page then reaches no launcher that takes longer than that.
 */
const LATE_COUNTS = true;
/** This page's two clocks may part by this much while a question is out: past it one was set, or the computer slept. */
const CLOCKS_PART_MS = 1_000;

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
  /** The launcher is on another computer, through a tunnel: its clock is not this one's, so no late answer counts. */
  readonly away?: boolean | undefined;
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

/**
 * Whether the launcher made a late answer just now, by its own signed date. Without this a program that had the
 * port when the question came could pass it on once OpenBots runs, keep the yes, and hand it over after OpenBots
 * ended. An older launcher signs no date: its late answers never count.
 */
function isFresh(at: unknown, now: number): at is number {
  return typeof at === "number" && now - at >= 0 && now - at < PROOF_FRESH_MS;
}

/** Asks once, and waits for a slow launcher (`late` when it took too long). Never throws. */
export async function askServerPort(
  question: ServerPortQuestion,
  // A plain fetch on purpose, as redeemPairingTicket.
  // @effect-diagnostics-next-line globalFetch:off
  fetchImpl: typeof globalThis.fetch = (url, init) => globalThis.fetch(url, init),
): Promise<ServerPortReply> {
  const [, id, secret] = OWN_KEY.exec(question.token) ?? [];
  if (id === undefined || secret === undefined) return not("unproved");
  const lateCounts = LATE_COUNTS && question.away !== true;
  const launcher = new URL(question.launcherUrl);
  const nonce = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const over = AbortSignal.timeout(lateCounts ? QUESTION_MS : PROOF_FRESH_MS);
  // @effect-diagnostics-next-line globalDate:off - the wall clock, to compare with the steady one
  const from = { steady: performance.now(), wall: Date.now() };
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
  // @effect-diagnostics-next-line globalDate:off
  const now = Date.now();
  const took = { steady: performance.now() - from.steady, wall: now - from.wall };
  const inTime = took.steady < PROOF_FRESH_MS && took.wall >= 0 && took.wall < PROOF_FRESH_MS;
  const { proof: given, mark, at, dated } = (typeof body === "object" && body !== null ? body : {}) as { readonly proof?: unknown; readonly mark?: unknown; readonly at?: unknown; readonly dated?: unknown };
  const proof = typeof given === "string" ? fromBase64url(given) : null;
  if (proof === null) return not("unproved");
  const key = await proofKey(secret);
  // `verify` compares in constant time.
  const isSigned = (signature: Uint8Array<ArrayBuffer>, lines: ReadonlyArray<string | number>) => crypto.subtle.verify("HMAC", key, signature, bytes(lines.join("\n")));
  for (const answer of PROOF_ANSWERS) {
    const said = [LABEL, question.origin, id, Number(launcher.port || 80), question.serverPort, nonce, answer];
    if (!(await isSigned(proof, said))) continue;
    if (!inTime) {
      const date = typeof dated === "string" ? fromBase64url(dated) : null;
      if (!lateCounts || Math.abs(took.wall - took.steady) > CLOCKS_PART_MS) return not("late");
      if (date === null || !isFresh(at, now) || !(await isSigned(date, [...said, at]))) return not("late");
    }
    return { answer, since: typeof mark === "string" ? { nonce, mark } : null };
  }
  return not("unproved");
}

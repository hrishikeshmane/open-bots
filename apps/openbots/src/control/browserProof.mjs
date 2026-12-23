// A page on this computer asks, before it sends anything to the server's port: does OpenBots' own
// server hold it? While the server is down any program can take that port, and a page that only
// retried would hand its session to it. A page can't see who holds a port; the launcher can.
//
// The question carries no secret (POST /v1/browsers/proof: the browser's id and a fresh nonce), so a
// program on the LAUNCHER's port learns nothing from it. The answer is only a proof, so that program
// can't answer yes: an HMAC-SHA256 over the answer, the nonce, both ports, the browser's id and its
// Origin. The page finds which answer it is by checking the proof against each one (ANSWERS).
//
// The HMAC key is HKDF-SHA256 of the SHA-256 of the browser's own secret, which both sides have
// (browsers.mjs stores that hash, the page computes it), under a label of its own: the stored hash
// is never itself a key. packages/bot-kit/src/control/serverProof.ts is the page's side;
// test/browserProof.test.mjs runs the two against each other.
//
// Anyone else learns nothing: an id this launcher doesn't know, or one asked about from another
// Origin, gets the same shape in the same time, proved with a key made from the launcher's own token
// that nobody else has. So the answers are no list of ids, and say nothing about the server.
import * as crypto from "node:crypto";

export const PROOF_PATH = "/v1/browsers/proof";
export const PROOF_NONCE = /^[A-Za-z0-9_-]{43}$/;
/** Questions about one id a minute, whether or not a browser has it (a page asks about four times a connection, and once a failed try). */
export const PROOFS_PER_MINUTE = 600;
/**
 * What a proof can say: our server holds its port; nobody does (it is down or starting); another
 * program does; or this browser was signed out (whatever the port).
 */
export const ANSWERS = Object.freeze(["yes", "no", "taken", "ended"]);
const LABEL = "openbots-browser-proof/v1";
const DECOY = "openbots-browser-proof-decoy/v1";

/** The HMAC key from `hash`, the SHA-256 (32 bytes) of a browser's secret. */
export const proofKey = (hash) => Buffer.from(crypto.hkdfSync("sha256", hash, Buffer.alloc(0), LABEL, 32));

/** The proof of `answer`: base64url HMAC-SHA256, one field a line (none can hold a line break). */
export const proofOf = (key, { origin, id, launcherPort, serverPort, nonce, answer }) =>
  crypto.createHmac("sha256", key).update([LABEL, origin, id, launcherPort, serverPort, nonce, answer].join("\n")).digest("base64url");

/**
 * The proof that answers browser `id`, asking from `origin`. `known(id, origin)`: `{ hash, ended }`
 * for a browser that may ask from there (browsers.mjs `secretOf`), or null; `look()`: `yes`, `no` or
 * `taken`, looked at now. A known id does the same work as an unknown one.
 */
export function answerProof({ id, origin, nonce, launcherPort, serverPort, token, known, look }) {
  const decoy = crypto.createHmac("sha256", token).update(`${DECOY}\n${id}\n${origin}`).digest();
  const browser = known(id, origin);
  const seen = look();
  const answer = browser?.ended === true ? "ended" : seen;
  return proofOf(proofKey(browser?.hash ?? decoy), { origin, id, launcherPort, serverPort, nonce, answer });
}

/** What a look at the server's port (serverGuard.mjs) is as an answer. */
export function serverAnswer(guard) {
  const verdict = guard.check();
  if (verdict.ok) return "yes";
  return verdict.exposed && verdict.told !== false ? "taken" : "no";
}

// Proving the launcher API on a port is this install's without sending its token (security review
// of fresh-install QA FI-03). A CLI that sent `Authorization: Bearer <control token>` to whatever
// held the control port would hand the token over: with this install stopped, any local process
// (another user's, on a shared host) could take the port, read the token and answer 200.
//
// So the CLI sends a random nonce to GET /v1/health/challenge (no bearer, no Origin) and the API
// answers with an HMAC-SHA256 of the nonce under the token, bound to the port it is bound to: a
// listener that relays the nonce to the real API on another port gets a proof for that port, which
// does not match. The CLI compares in constant time. The token never leaves the CLI.
import * as crypto from "node:crypto";

import { freshFetch } from "./freshFetch.mjs";

export const CHALLENGE_PATH = "/v1/health/challenge";
/** The nonce: 32 to 128 base64url characters (the CLI sends 43, 32 random bytes). */
export const CHALLENGE_NONCE = /^[A-Za-z0-9_-]{32,128}$/;
const LABEL = "openbots-control-challenge/v1";

/** The API's answer to `nonce` on `port`: base64url HMAC-SHA256 under the control token. */
export function challengeProof(token, { port, nonce }) {
  return crypto.createHmac("sha256", token).update(`${LABEL}\n${port}\n${nonce}`).digest("base64url");
}

/** Constant-time: `presented` is the proof `token` gives for this port and nonce. */
export function proofMatches(token, { port, nonce }, presented) {
  if (typeof token !== "string" || token.length === 0 || typeof presented !== "string") return false;
  const expected = crypto.createHash("sha256").update(challengeProof(token, { port, nonce })).digest();
  const got = crypto.createHash("sha256").update(presented).digest();
  return crypto.timingSafeEqual(expected, got);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Asks whatever listens on 127.0.0.1:`port` to prove it holds `token`; the token is never sent.
 * `{ answer: "ours" }`, `{ answer: "other", status }` (it answered without the proof: another
 * install, another program, or a launcher from before the challenge), or `{ answer: "none" }`
 * (nothing answered, after `attempts` tries `delayMs` apart: a launcher that is still starting).
 */
export async function challengeControl(port, token, { fetchImpl = freshFetch, attempts = 10, delayMs = 500 } = {}) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const nonce = crypto.randomBytes(32).toString("base64url");
    let response;
    try {
      response = await fetchImpl(`http://127.0.0.1:${port}${CHALLENGE_PATH}?nonce=${nonce}`, { signal: AbortSignal.timeout(2000), redirect: "error" });
    } catch {
      if (attempt < attempts - 1) await sleep(delayMs);
      continue;
    }
    const body = await response.json().catch(() => null);
    if (response.status === 200 && proofMatches(token, { port, nonce }, body?.proof)) return { answer: "ours" };
    return { answer: "other", status: response.status };
  }
  return { answer: "none" };
}

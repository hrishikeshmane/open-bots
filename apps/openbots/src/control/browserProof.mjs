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
// that nobody else has. So the answers are no list of ids. All they tell is the mark's part (below): one
// nonce asked about twice gets another mark once the server has started again, which any program on
// this computer can see from its port as well.
//
// A page also asks a second time once its connection is open: is that still the same server process
// that held the port when it asked first? Each answer comes with a `mark` for that, an HMAC only the
// launcher can make or read, good with its own nonce alone. The page hands the first one back (`since`),
// and the answer is then `still` when the server it stands for has run all the while.
//
// The question comes by POST, or by a WebSocket on the same path, for a page whose browser has no
// connection left for one: it opens six to an address at most, every open tab holds one to the
// launcher (its stream), and WebSockets are counted apart. Both are decided by the same code
// (server.mjs `answerQuestion`). A WebSocket has no preflight, so all of it is checked before the
// handshake is answered, and its question is in the address: nothing the client sends is ever read.
import * as crypto from "node:crypto";

import { acceptKey, closePayload, encodeFrame, OPCODES } from "../channels/wsClient.mjs";

export const PROOF_PATH = "/v1/browsers/proof";
export const PROOF_NONCE = /^[A-Za-z0-9_-]{43}$/;
/** Questions about one id a minute, whether or not a browser has it. */
export const PROOFS_PER_MINUTE = 600;
/** Questions about all ids together: ten browsers each at their own limit. Past it everyone is told `rate_limited`, which is no yes. */
export const ALL_PROOFS_PER_MINUTE = 6_000;
/**
 * What a proof can say: our server holds its port (`still`: and it is the process that did when the
 * page asked first); nobody does (it is down or starting); another program does; or this browser was
 * signed out (whatever the port).
 */
export const ANSWERS = Object.freeze(["yes", "still", "no", "taken", "ended"]);
const LABEL = "openbots-browser-proof/v1";
const DECOY = "openbots-browser-proof-decoy/v1";
const MARK = "openbots-browser-proof-mark/v1";

/** The HMAC key from `hash`, the SHA-256 (32 bytes) of a browser's secret. */
export const proofKey = (hash) => Buffer.from(crypto.hkdfSync("sha256", hash, Buffer.alloc(0), LABEL, 32));

/** The proof of `answer`: base64url HMAC-SHA256, one field a line (none can hold a line break). */
export const proofOf = (key, { origin, id, launcherPort, serverPort, nonce, answer }) =>
  crypto.createHmac("sha256", key).update([LABEL, origin, id, launcherPort, serverPort, nonce, answer].join("\n")).digest("base64url");

/** `since`, as a page sends it: the first question's nonce and the mark that came with its answer. */
export const isSince = (since) => since === undefined || (typeof since?.nonce === "string" && PROOF_NONCE.test(since.nonce) && typeof since.mark === "string" && PROOF_NONCE.test(since.mark));

/**
 * `{ proof, mark }` for browser `id`, asking from `origin`. `known(id, origin)`: `{ hash, ended }` for a
 * browser that may ask from there (browsers.mjs `secretOf`), or null; `seen`: `yes`, `no` or `taken`,
 * looked at after the question came; `run`: names the server process that runs now, or null. A known
 * id does the same work as an unknown one.
 */
export function answerProof({ id, origin, nonce, since, launcherPort, serverPort, token, known, seen, run }) {
  const decoy = crypto.createHmac("sha256", token).update(`${DECOY}\n${id}\n${origin}`).digest();
  const markOf = (one) => crypto.createHmac("sha256", token).update([MARK, id, origin, one, run ?? ""].join("\n")).digest();
  const browser = known(id, origin);
  const same = crypto.timingSafeEqual(markOf(since?.nonce ?? nonce), since === undefined ? Buffer.alloc(32) : Buffer.from(since.mark, "base64url"));
  const answer = browser?.ended === true ? "ended" : seen === "yes" && same && run !== null ? "still" : seen;
  return { proof: proofOf(proofKey(browser?.hash ?? decoy), { origin, id, launcherPort, serverPort, nonce, answer }), mark: markOf(nonce).toString("base64url") };
}

const QUESTION_FIELDS = new Set(["id", "nonce", "sinceNonce", "sinceMark"]);
/** The question a WebSocket's address asks, as the POST's body has it; null when it has a field twice, or another one. */
export function questionInAddress(address) {
  const fields = {};
  for (const [name, value] of new URL(address, "http://127.0.0.1").searchParams) {
    if (!QUESTION_FIELDS.has(name) || name in fields) return null;
    fields[name] = value;
  }
  const { id, nonce, sinceNonce, sinceMark } = fields;
  return { id, nonce, ...(sinceNonce === undefined && sinceMark === undefined ? {} : { since: { nonce: sinceNonce, mark: sinceMark } }) };
}

/** The Sec-WebSocket-Key of a proper handshake, else null. */
export function socketKey({ method, headers }) {
  const key = headers["sec-websocket-key"];
  const proper = method === "GET" && String(headers.upgrade).toLowerCase() === "websocket" && headers["sec-websocket-version"] === "13" && typeof key === "string" && /^[A-Za-z0-9+/]{22}==$/.test(key);
  return proper ? key : null;
}

/** How long an upgraded or refused connection may stay open. */
export const SOCKET_ENDS_MS = 2_000;
/** Writes `bytes` and ends the connection; what still comes from the other side is thrown away unread. */
function lastWord(socket, bytes) {
  const timer = setTimeout(() => socket.destroy(), SOCKET_ENDS_MS);
  socket.on("close", () => clearTimeout(timer));
  socket.on("error", () => socket.destroy());
  socket.resume();
  socket.end(bytes);
}
/** The handshake's answer, one text message and the close, in one write. */
export const answerSocket = (socket, key, value) =>
  lastWord(socket, Buffer.concat([
    Buffer.from(["HTTP/1.1 101 Switching Protocols", "upgrade: websocket", "connection: Upgrade", `sec-websocket-accept: ${acceptKey(key)}`, "", ""].join("\r\n")),
    encodeFrame(OPCODES.text, Buffer.from(JSON.stringify(value))),
    encodeFrame(OPCODES.close, closePayload(1000)),
  ]));
export const refuseSocket = (socket, status) => lastWord(socket, `HTTP/1.1 ${status} Refused\r\nconnection: close\r\ncontent-length: 0\r\n\r\n`);

/** What a look at the server's port (serverGuard.mjs) is as an answer. */
export function serverAnswer(guard) {
  const verdict = guard.check({ names: false });
  if (verdict.ok) return "yes";
  return verdict.exposed && verdict.told !== false ? "taken" : "no";
}

/** Looking takes a fifth of the launcher's one thread at most, once this many milliseconds of it were spent at a stretch. */
const LOOK_SHARE = 0.2;
const LOOK_BURST_MS = 200;
/**
 * `look`, for many who ask: whoever asks is answered by a look that began after they did, and those
 * who wait meanwhile share one. One look takes some 10 ms, and a few hundred on a computer with
 * thousands of connections: however many ask, the launcher's other work goes on.
 */
export function sharedLook(look, { now = () => performance.now(), later = (run, ms) => setTimeout(run, ms) } = {}) {
  let next = null;
  /** Milliseconds of looking not yet made up for, as of `at`. */
  let spent = 0;
  let at = now();
  const owed = () => {
    const time = now();
    spent = Math.max(0, spent - (time - at) * LOOK_SHARE);
    at = time;
    return spent;
  };
  return () =>
    (next ??= new Promise((resolve, reject) => {
      later(() => {
        next = null;
        const from = now();
        try {
          resolve(look());
        } catch (error) {
          reject(error);
        } finally {
          owed();
          spent += now() - from;
        }
      }, Math.max(0, (owed() - LOOK_BURST_MS) / LOOK_SHARE));
    }));
}

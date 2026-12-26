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
// It asks the same way about the launcher itself (`about: "launcher"`) before it sends this browser's
// launcher key to the launcher's port: while OpenBots is stopped another program can be there. The
// answer is `yes`, `still` (the same launcher process) or `ended`. ABOUT_LAUNCHER is signed where the
// server's port is, and is part of the mark, so neither proof nor mark is ever good for the other.
//
// A page waits as long as the launcher needs, so an answer can come late. A program that had the port
// when the page asked could then pass the question on once OpenBots runs, keep the yes, and hand it over
// after OpenBots has ended. So each answer says how old it is: `at`, this computer's clock before the
// launcher looked at the port, signed with all the rest (`dated`). A page takes a late answer on that alone.
import * as crypto from "node:crypto";

export const PROOF_PATH = "/v1/browsers/proof";
export const ABOUT_LAUNCHER = "launcher";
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

/** The proof of `answer`: base64url HMAC-SHA256, one field a line (none can hold a line break). With `at`, that is one more. */
export const proofOf = (key, { origin, id, launcherPort, serverPort, nonce, answer, at }) =>
  crypto.createHmac("sha256", key).update([LABEL, origin, id, launcherPort, serverPort, nonce, answer, ...(at === undefined ? [] : [at])].join("\n")).digest("base64url");

/** `since`, as a page sends it: the first question's nonce and the mark that came with its answer. */
export const isSince = (since) => since === undefined || (typeof since?.nonce === "string" && PROOF_NONCE.test(since.nonce) && typeof since.mark === "string" && PROOF_NONCE.test(since.mark));

/**
 * `{ proof, mark, at, dated }` for browser `id`, asking from `origin`. `known(id, origin)`: `{ hash, ended }` for a
 * browser that may ask from there (browsers.mjs `secretOf`), or null; `seen`: `yes`, `no` or `taken`,
 * looked at after the question came; `run`: names the server process that runs now, or null; `at`: when that look began (ms). A known
 * id does the same work as an unknown one.
 */
export function answerProof({ id, origin, nonce, since, launcherPort, serverPort, token, known, seen, run, at }) {
  const decoy = crypto.createHmac("sha256", token).update(`${DECOY}\n${id}\n${origin}`).digest();
  const markOf = (one) => crypto.createHmac("sha256", token).update([MARK, id, origin, one, serverPort, run ?? ""].join("\n")).digest();
  const browser = known(id, origin);
  const same = crypto.timingSafeEqual(markOf(since?.nonce ?? nonce), since === undefined ? Buffer.alloc(32) : Buffer.from(since.mark, "base64url"));
  const answer = browser?.ended === true ? "ended" : seen === "yes" && same && run !== null ? "still" : seen;
  const key = proofKey(browser?.hash ?? decoy);
  const said = { origin, id, launcherPort, serverPort, nonce, answer };
  return { proof: proofOf(key, said), mark: markOf(nonce).toString("base64url"), at, dated: proofOf(key, { ...said, at }) };
}

/**
 * One look at the server's port (serverGuard.mjs): `{ seen, run, spent }`, what it is as an answer,
 * which server process that is about, and the milliseconds of this thread a second look took. `run()` is read in the turn the port's owner is decided: read
 * later, it could name a server that started since, and a page's old connection would pass for its.
 */
export const lookAtServer = (guard, run) =>
  guard.checkAway({ names: false, decide: (verdict, spent) => ({ seen: verdict.ok ? "yes" : verdict.exposed && verdict.told !== false ? "taken" : "no", run: run(), spent }) });

/** Looking on the launcher's one thread takes a fifth of it at most, once it took this many milliseconds at a stretch. */
const LOOK_SHARE = 0.2;
const LOOK_BURST_MS = 200;
/**
 * `look`, for many who ask: whoever asks is answered by a look that began after they did, and those
 * who wait meanwhile share one. One look at a time. A yes is read off the thread and costs it little;
 * anything else is looked at again on it (serverGuard.mjs `checkAway`), so those looks are spaced out:
 * however many ask while the server is down, the launcher's other work goes on.
 */
export function sharedLook(look, { now = () => performance.now(), later = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
  let running = null;
  let next = null;
  /** Milliseconds of looking on the thread not yet made up for, as of `at`. */
  let spent = 0;
  let at = now();
  const owed = () => {
    const time = now();
    spent = Math.max(0, spent - (time - at) * LOOK_SHARE);
    at = time;
    return spent;
  };
  const one = async () => {
    const looked = await look();
    owed();
    spent += looked.spent;
    return looked;
  };
  const begin = async () => {
    await running?.catch(() => undefined);
    const wait = (owed() - LOOK_BURST_MS) / LOOK_SHARE;
    if (wait > 0) await later(wait);
    next = null;
    running = one();
    return running;
  };
  return () => (next ??= begin());
}

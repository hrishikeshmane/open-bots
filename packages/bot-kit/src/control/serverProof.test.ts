/**
 * How old an answer may be before a page's key or sign-in goes by it. The launcher here is a stand-in that signs as
 * the real one does (apps/openbots/test/browserProof.test.mjs runs the two against each other); the clocks are fake.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { askServerPort, PROOF_TIMEOUT_MS, type ServerPortAnswer } from "./serverProof.ts";

const SECRET = "s".repeat(43);
const ID = `brw_${"a".repeat(16)}`;
const TOKEN = `obb_${ID}.${SECRET}`;
const ORIGIN = "http://127.0.0.1:5174";
const LABEL = "openbots-browser-proof/v1";
// @effect-diagnostics-next-line globalDate:off - the fake clock these tests set
const now = () => Date.now();
// @effect-diagnostics-next-line globalTimers:off
const later = (run: () => void, ms: number) => void setTimeout(run, ms);
const bytes = (text: string) => new TextEncoder().encode(text);

/** What the launcher answers to `init`'s question. */
async function launcherSays(init: RequestInit | undefined, answer: ServerPortAnswer): Promise<Response> {
  const { nonce } = JSON.parse(String(init?.body)) as { nonce: string };
  const base = await crypto.subtle.importKey("raw", await crypto.subtle.digest("SHA-256", bytes(SECRET)), "HKDF", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: bytes(LABEL) }, base, { name: "HMAC", hash: "SHA-256", length: 256 }, false, ["sign"]);
  const mark = "m".repeat(43);
  const signed = await crypto.subtle.sign("HMAC", key, bytes([LABEL, ORIGIN, ID, 4779, "launcher", nonce, "", "", mark, answer].join("\n")));
  return new Response(JSON.stringify({ proof: btoa(String.fromCharCode(...new Uint8Array(signed))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""), mark }));
}

/** A question whose answer comes `afterMs` later, with whatever `reply` makes of it then. */
function asked(afterMs: number, reply: (init: RequestInit | undefined) => Promise<Response>) {
  return askServerPort({ launcherUrl: "http://127.0.0.1:4779", token: TOKEN, origin: ORIGIN, serverPort: "launcher" }, (_url, init) =>
    new Promise<Response>((resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal!.reason as Error));
      later(() => void reply(init).then(resolve, reject), afterMs);
    }),
  );
}
const said = async (pending: ReturnType<typeof asked>, passMs: number) => {
  await vi.advanceTimersByTimeAsync(passMs);
  return (await pending).answer;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
  // Its own timer is not one of the fake ones.
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    const over = new AbortController();
    later(() => over.abort(new DOMException("timed out", "TimeoutError")), ms);
    return over.signal;
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("an answer that took five seconds", () => {
  it("never counts, though its proof is right and was made just now; a quicker one does", async () => {
    for (const ms of [100, PROOF_TIMEOUT_MS - 1]) expect(await said(asked(ms, (init) => launcherSays(init, "yes")), ms), `${ms} ms`).toBe("yes");
    for (const ms of [PROOF_TIMEOUT_MS, 6_000, 20_000]) expect(await said(asked(ms, (init) => launcherSays(init, "yes")), ms), `${ms} ms`).toBe("late");
  });

  it("is another answer than a port nobody holds, which is known at once", async () => {
    expect(await said(asked(0, () => Promise.reject(new TypeError("Failed to fetch"))), 0)).toBe("silent");
  });

  it("nor when the page stood still between the answer and the look at its proof", async () => {
    const verify = crypto.subtle.verify.bind(crypto.subtle);
    vi.spyOn(crypto.subtle, "verify").mockImplementation(async (...args: Parameters<typeof verify>) => {
      const right = await verify(...args);
      // The time went by, and no timer has run yet.
      vi.setSystemTime(now() + PROOF_TIMEOUT_MS);
      return right;
    });
    expect(await said(asked(10, (init) => launcherSays(init, "yes")), 10)).toBe("late");
  });
});

describe("a clock that isn't steady", () => {
  it("an answer that came while the computer slept is late, though this page's own time stood still; one from a clock set back too", async () => {
    for (const by of [3_600_000, -60_000]) {
      const pending = asked(1_000, (init) => launcherSays(init, "yes"));
      await vi.advanceTimersByTimeAsync(500);
      vi.setSystemTime(now() + by);
      expect(await said(pending, 500), `${by}`).toBe("late");
    }
  });
});

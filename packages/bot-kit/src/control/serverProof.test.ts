/**
 * How old an answer may be before a page's key or sign-in goes by it. The launcher here is a stand-in that signs as
 * the real one does (apps/openbots/test/browserProof.test.mjs runs the two against each other); the clocks are fake.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { askServerPort, PROOF_FRESH_MS, QUESTION_MS, type ServerPortAnswer } from "./serverProof.ts";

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

/** What the launcher answers to `init`'s question, its look at the port begun at `at`. */
async function launcherSays(init: RequestInit | undefined, answer: ServerPortAnswer, at: number | undefined, dateLies: { readonly at?: unknown } = {}): Promise<Response> {
  const { nonce } = JSON.parse(String(init?.body)) as { nonce: string };
  const base = await crypto.subtle.importKey("raw", await crypto.subtle.digest("SHA-256", bytes(SECRET)), "HKDF", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: bytes(LABEL) }, base, { name: "HMAC", hash: "SHA-256", length: 256 }, false, ["sign"]);
  const said = [LABEL, ORIGIN, ID, 4779, "launcher", nonce, answer];
  const sign = async (lines: ReadonlyArray<string | number>) => btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign("HMAC", key, bytes(lines.join("\n")))))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return new Response(JSON.stringify({ proof: await sign(said), mark: "m".repeat(43), ...(at === undefined ? {} : { at, dated: await sign([...said, at]) }), ...dateLies }));
}

const passed: Array<readonly [unknown, RequestInit | undefined]> = [];
/** A question whose answer comes `afterMs` later, with whatever `reply` makes of it then. */
function asked(afterMs: number, reply: (init: RequestInit | undefined) => Promise<Response>, more: { readonly away?: boolean } = {}) {
  return askServerPort({ launcherUrl: "http://127.0.0.1:4779", token: TOKEN, origin: ORIGIN, serverPort: "launcher", ...more }, (url, init) =>
    new Promise<Response>((resolve, reject) => {
      passed.push([url, init]);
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

describe("a launcher that answers late", () => {
  it("is believed when it says the answer was made just now", async () => {
    for (const ms of [100, 6_000, 20_000, QUESTION_MS - 1_000]) expect(await said(asked(ms, (init) => launcherSays(init, "yes", now())), ms), `${ms} ms`).toBe("yes");
  });

  it("not when its look at the port began five seconds ago or more, however late the rest", async () => {
    expect(await said(asked(9_000, (init) => launcherSays(init, "yes", now() - PROOF_FRESH_MS + 1)), 9_000)).toBe("yes");
    expect(await said(asked(9_000, (init) => launcherSays(init, "yes", now() - PROOF_FRESH_MS)), 9_000)).toBe("late");
  });

  it("not when the date is missing (an older launcher), not a number, another one than was signed, or still to come", async () => {
    expect(await said(asked(6_000, (init) => launcherSays(init, "yes", undefined)), 6_000)).toBe("late");
    // The same digits as were signed, so only its type is wrong.
    expect(await said(asked(6_000, (init) => launcherSays(init, "yes", now(), { at: String(now()) })), 6_000)).toBe("late");
    expect(await said(asked(6_000, (init) => launcherSays(init, "yes", now() - 6_000, { at: now() })), 6_000)).toBe("late");
    expect(await said(asked(6_000, (init) => launcherSays(init, "yes", now() + 1)), 6_000)).toBe("late");
  });

  it("not behind a tunnel, whose far end has a clock of its own; in time it is, with no date looked at", async () => {
    expect(await said(asked(6_000, (init) => launcherSays(init, "yes", now()), { away: true }), 6_000)).toBe("late");
    expect(await said(asked(4_000, (init) => launcherSays(init, "yes", now() - 3_600_000), { away: true }), 4_000)).toBe("yes");
  });

  it("is given up after its time, and a port nobody holds at once: that is another answer", async () => {
    expect(await said(asked(QUESTION_MS * 2, (init) => launcherSays(init, "yes", now())), QUESTION_MS)).toBe("late");
    expect(await said(asked(PROOF_FRESH_MS * 2, (init) => launcherSays(init, "yes", now()), { away: true }), PROOF_FRESH_MS)).toBe("late");
    expect(await said(asked(0, () => Promise.reject(new TypeError("Failed to fetch"))), 0)).toBe("silent");
  });
});

describe("a program that had the port, passed the question on once OpenBots ran, and kept its yes", () => {
  for (const kept of [6_000, 29_000]) {
    it(`is not believed when it hands it over ${kept / 1000} s after it was made`, async () => {
      let taken: (yes: Response) => void = () => {};
      const yes = new Promise<Response>((resolve) => (taken = resolve));
      const pending = asked(kept, async () => yes);
      const [, init] = passed.at(-1)!;
      taken(await launcherSays(init, "yes", now()));
      expect(await said(pending, kept)).toBe("late");
    });
  }
});

describe("a clock that isn't steady", () => {
  it("an answer that came while the computer slept is late, though this page's own time stood still", async () => {
    const pending = asked(1_000, (init) => launcherSays(init, "yes", now()));
    await vi.advanceTimersByTimeAsync(500);
    vi.setSystemTime(now() + 3_600_000);
    expect(await said(pending, 500)).toBe("late");
  });

  it("nor does one set back or forward meanwhile make an old answer a new one", async () => {
    for (const by of [-3_600_000, -8_000, 3_600_000]) {
      const made = now();
      // Set back by eight seconds, an answer eight seconds old reads as made just now.
      const pending = asked(9_000, (init) => launcherSays(init, "yes", made + 1_000));
      await vi.advanceTimersByTimeAsync(8_999);
      vi.setSystemTime(now() + by);
      expect(await said(pending, 1), `${by}`).toBe("late");
    }
  });

  it("set back, an answer within its five seconds is late as well", async () => {
    const pending = asked(1_000, (init) => launcherSays(init, "yes", undefined));
    vi.setSystemTime(now() - 60_000);
    expect(await said(pending, 1_000)).toBe("late");
  });
});

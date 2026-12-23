// @vitest-environment jsdom
/**
 * This browser's launcher key leaves the page only after the launcher proved itself (launcherGate.ts). bot-kit's
 * question is stubbed: it is run against the real launcher in apps/openbots/test/browserProof.test.mjs.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const OWN = `obb_brw_${"a".repeat(16)}.${"s".repeat(43)}`;
const state = vi.hoisted(() => ({ answers: [] as Array<string>, asked: [] as Array<{ launcherUrl: string; serverPort: unknown; since?: unknown }>, waitMs: 0 }));
vi.mock("@open-bots/bot-kit/control", () => ({
  PROOF_TIMEOUT_MS: 5_000,
  isOwnBrowserToken: (token: string) => token.startsWith("obb_"),
  askServerPort: async (question: { launcherUrl: string; serverPort: unknown; since?: unknown }) => {
    state.asked.push(question);
    if (state.waitMs > 0) await new Promise((resolve) => setTimeout(resolve, state.waitMs));
    return { answer: state.answers.shift() ?? (question.since ? "still" : "yes"), since: { nonce: "n", mark: "m" } };
  },
}));
const { askForStream, LauncherNotProved, launcherFetch } = await import("./launcherGate");

let port = 6_000;
let key = { url: "", token: OWN, device: false };
let sent: Array<{ url: string; init: RequestInit | undefined }> = [];
const call = (init?: RequestInit) => launcherFetch(key)(`${key.url}/v1/bots`, init);
beforeEach(() => {
  key = { url: `http://127.0.0.1:${(port += 1)}`, token: OWN, device: false };
  Object.assign(state, { answers: [], asked: [], waitMs: 0 });
  sent = [];
  vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => (sent.push({ url: String(url), init }), new Response("{}")));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a call that carries this browser's launcher key", () => {
  it("goes only after that launcher's yes, and asks again for the next call", async () => {
    await call();
    await call();
    expect(state.asked).toEqual([0, 1].map(() => ({ launcherUrl: key.url, token: OWN, origin: window.location.origin, serverPort: "launcher", since: undefined })));
    expect(sent).toHaveLength(2);
  });

  it("is not sent when something else answers, or nothing does", async () => {
    for (const answer of ["unproved", "silent", "busy"]) {
      state.answers = [answer];
      await expect(call()).rejects.toBeInstanceOf(LauncherNotProved);
    }
    expect(sent).toEqual([]);
  });

  it("goes to a launcher that proves it signed this browser out: its refusal is what the page shows", async () => {
    state.answers = ["ended"];
    await call();
    expect(sent).toHaveLength(1);
  });

  it("goes to 127.0.0.1 however the launcher's address is spelled", async () => {
    key = { ...key, url: key.url.replace("127.0.0.1", "localhost") };
    await call();
    expect(new URL(state.asked[0]!.launcherUrl).hostname).toBe("127.0.0.1");
    expect(new URL(sent[0]!.url).hostname).toBe("127.0.0.1");
  });

  it("made together they share one question; one given up meanwhile is not sent", async () => {
    const given = new AbortController();
    const calls = [call(), call({ signal: given.signal }), call()];
    given.abort();
    const ended = await Promise.allSettled(calls);
    expect(ended.map((one) => one.status)).toEqual(["fulfilled", "rejected", "fulfilled"]);
    expect([state.asked.length, sent.length]).toEqual([1, 2]);
  });

  it("a phone's key, one from before each browser had its own, and another computer's launcher go unasked", async () => {
    for (const other of [{ ...key, device: true }, { ...key, token: "old-shared" }, { ...key, url: "https://box.tail1234.ts.net" }]) await launcherFetch(other)(`${other.url}/v1/bots`);
    expect(state.asked).toEqual([]);
    expect(sent).toHaveLength(3);
  });
});

describe("while the stream is open", () => {
  it("to the launcher that answered, calls ask nothing and go in the same turn; once it ended they ask again", async () => {
    const asked = await askForStream(key);
    await asked.fetch(`${key.url}/v1/stream`);
    const ended = asked.opened();
    await vi.waitFor(() => expect(state.asked).toHaveLength(2));
    expect(state.asked[1]!.since).toEqual({ nonce: "n", mark: "m" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    sent = [];
    void call({ keepalive: true });
    // The page's last word has no later turn.
    expect(sent).toHaveLength(1);
    expect(state.asked).toHaveLength(2);
    ended();
    await call();
    expect(state.asked).toHaveLength(3);
  });

  it("opened to another launcher process than the one that answered, it spares no call the question", async () => {
    state.answers = ["yes", "yes"];
    const asked = await askForStream(key);
    asked.opened();
    await vi.waitFor(() => expect(state.asked).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 0));
    await call();
    expect(state.asked).toHaveLength(3);
  });

  it("ended before the second answer came, it counts for nothing", async () => {
    const asked = await askForStream(key);
    asked.opened()();
    await new Promise((resolve) => setTimeout(resolve, 5));
    await call();
    expect(state.asked).toHaveLength(3);
  });

  it("without a proof it is not opened", async () => {
    state.answers = ["unproved"];
    await expect(askForStream(key)).rejects.toMatchObject({ stuck: false });
    expect(sent).toEqual([]);
  });
});

describe("a question that found no way at all", () => {
  it("is stuck when it waited all its time; refused at once (OpenBots stopped) it is not", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "performance"] });
    Object.assign(state, { answers: ["silent"], waitMs: 5_000 });
    const waited = call().catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await waited).toMatchObject({ stuck: true });
    Object.assign(state, { answers: ["silent"], waitMs: 0 });
    expect(await call().catch((error: unknown) => error)).toMatchObject({ stuck: false });
  });
});

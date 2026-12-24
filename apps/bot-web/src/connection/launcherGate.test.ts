// @vitest-environment jsdom
/**
 * This browser's launcher key leaves the page only after the launcher proved itself (launcherGate.ts). bot-kit's
 * question is stubbed: it is run against the real launcher in apps/openbots/test/browserProof.test.mjs.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const OWN = `obb_brw_${"a".repeat(16)}.${"s".repeat(43)}`;
const state = vi.hoisted(() => ({ answers: [] as Array<string>, asked: [] as Array<{ launcherUrl: string; serverPort: unknown; since?: unknown }>, waitMs: 0 }));
vi.mock("@open-bots/bot-kit/control", () => ({
  isOwnBrowserToken: (token: string) => token.startsWith("obb_"),
  askServerPort: async (question: { launcherUrl: string; serverPort: unknown; since?: unknown }) => {
    state.asked.push(question);
    if (state.waitMs > 0) await new Promise((resolve) => setTimeout(resolve, state.waitMs));
    return { answer: state.answers.shift() ?? (question.since ? "still" : "yes"), since: { nonce: "n", mark: "m" } };
  },
}));
const { askForStream, LauncherNotProved, launcherFetch, onLauncherBack } = await import("./launcherGate");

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
    expect(state.asked).toEqual([0, 1].map(() => ({ launcherUrl: key.url, token: OWN, origin: window.location.origin, serverPort: "launcher", since: undefined, away: undefined })));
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
    await expect(askForStream(key)).rejects.toBeInstanceOf(LauncherNotProved);
    expect(sent).toEqual([]);
  });
});

describe("a launcher that is slow", () => {
  it("is asked again, for as long as a call waits, and the call then goes", async () => {
    state.answers = ["late", "late", "yes"];
    await call();
    expect(state.asked).toHaveLength(3);
    expect(sent).toHaveLength(1);
  });

  it("a wrong proof, or a port nobody holds, still ends the wait at once", async () => {
    for (const answer of ["unproved", "silent"]) {
      Object.assign(state, { answers: ["late", answer], asked: [] });
      await expect(call()).rejects.toThrow(answer);
      expect(state.asked).toHaveLength(2);
    }
    expect(sent).toEqual([]);
  });

  it("a call given up ends at once, not with the question; once nobody waits it isn't asked again", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    Object.assign(state, { answers: ["late", "late", "late"], waitMs: 30_000 });
    const [one, two] = [new AbortController(), new AbortController()];
    const ended: Array<string> = [];
    const calls = [call({ signal: one.signal }).catch(() => ended.push("one")), call({ signal: two.signal }).catch(() => ended.push("two"))];
    one.abort();
    await vi.advanceTimersByTimeAsync(1);
    expect(ended).toEqual(["one"]);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(state.asked).toHaveLength(2);
    two.abort();
    await Promise.all(calls);
    await vi.advanceTimersByTimeAsync(90_000);
    expect(state.asked).toHaveLength(2);
    expect(sent).toEqual([]);
  });

  it("a call given up before it began asks nothing", async () => {
    await expect(call({ signal: AbortSignal.abort() })).rejects.toThrow();
    expect([state.asked, sent]).toEqual([[], []]);
  });

  it("the question says when the launcher is behind a tunnel", async () => {
    await launcherFetch({ ...key, away: true })(`${key.url}/v1/bots`);
    expect(state.asked[0]).toMatchObject({ away: true });
  });

  it("a stream's second question is asked again too, until the stream ended", async () => {
    state.answers = ["yes", "late", "late", "still"];
    const ended = (await askForStream(key)).opened();
    await vi.waitFor(() => expect(state.asked).toHaveLength(4));
    await new Promise((resolve) => setTimeout(resolve, 0));
    await call();
    expect(state.asked).toHaveLength(4);
    ended();
    Object.assign(state, { answers: ["yes", "late", "late", "late"], asked: [], waitMs: 5 });
    (await askForStream(key)).opened()();
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(state.asked).toHaveLength(2);
  });
});

describe("a launcher that is back", () => {
  it("is told once, by the first answer after a call that failed; one given up is no failure", async () => {
    let times = 0;
    const off = onLauncherBack(() => (times += 1));
    await call();
    const given = new AbortController();
    given.abort();
    await call({ signal: given.signal }).catch(() => undefined);
    await call();
    expect(times).toBe(0);
    state.answers = ["silent", "silent"];
    for (let failed = 0; failed < 2; failed += 1) await call().catch(() => undefined);
    await call();
    await call();
    off();
    expect(times).toBe(1);
  });
});

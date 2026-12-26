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
const { askForStream, LauncherNotProved, launcherFetch, onLauncherBack, WAIT_MS } = await import("./launcherGate");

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

  it("each call waits half a minute at most, then fails and is never sent, whatever comes later", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    Object.assign(state, { answers: Array.from({ length: 9 }, () => "late"), waitMs: 5_000 });
    const ended: Array<string> = [];
    const press = (name: string) => void call({ method: "POST" }).then(() => ended.push(`${name} sent`), (error: Error) => ended.push(`${name} ${error.name}`));
    press("first");
    await vi.advanceTimersByTimeAsync(20_000);
    press("second");
    await vi.advanceTimersByTimeAsync(WAIT_MS - 20_001);
    expect(ended).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(ended).toEqual(["first LauncherNotProved"]);
    // The next answer is a yes: only the one that still waits goes.
    state.answers = [];
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ended).toEqual(["first LauncherNotProved", "second sent"]);
    expect(sent).toHaveLength(1);
  });

  it("a press of several calls has that time once for them all", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    Object.assign(state, { answers: ["late", "late", "late", "yes", "late", "late", "late"], waitMs: 5_000 });
    const until = Date.now() + WAIT_MS;
    const ended: Array<string> = [];
    const press = async () => {
      for (const one of ["first", "second"]) await launcherFetch(key, until)(`${key.url}/v1/rules`).then(() => ended.push(one), (error: Error) => ended.push(`${one} ${error.name}`));
    };
    void press();
    await vi.advanceTimersByTimeAsync(WAIT_MS - 1);
    expect(ended).toEqual(["first"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(ended).toEqual(["first", "second LauncherNotProved"]);
    expect(sent).toHaveLength(1);
  });

  it("past that time its next call isn't sent either where nothing is asked first: the stream is open, or it is a phone's", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const ended = (await askForStream(key)).opened();
    await vi.waitFor(() => expect(state.asked).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 0));
    const until = Date.now() + WAIT_MS;
    const press = (one: typeof key) => launcherFetch(one, until)(`${one.url}/v1/rules`, { method: "POST" });
    const both = [key, { ...key, device: true }];
    vi.setSystemTime(until - 1);
    for (const one of both) await press(one);
    expect(sent).toHaveLength(2);
    vi.setSystemTime(until);
    for (const one of both) await expect(press(one)).rejects.toMatchObject({ name: "LauncherNotProved", late: true });
    expect(sent).toHaveLength(2);
    expect(state.asked).toHaveLength(2);
    ended();
  });

  it("nor is it sent when the yes comes first after the computer slept past that time", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    state.waitMs = 1_000;
    const one = call().then(() => "sent", (error: Error) => error.name);
    await vi.advanceTimersByTimeAsync(500);
    vi.setSystemTime(Date.now() + 3_600_000);
    await vi.advanceTimersByTimeAsync(500);
    expect(await one).toBe("LauncherNotProved");
    expect(sent).toEqual([]);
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

  it("the same path gone a second time is told a second time", async () => {
    let up = true;
    vi.stubGlobal("fetch", async () => (up ? new Response("{}") : Promise.reject(new TypeError("Failed to fetch"))));
    let times = 0;
    const off = onLauncherBack(() => (times += 1));
    for (const answers of [false, true, false, true]) {
      up = answers;
      await call().catch(() => undefined);
    }
    off();
    expect(times).toBe(2);
  });

  it("a path that never gets through beside one that is answered: told once, and once more when a new stream is open", async () => {
    const down = new Set(["/v1/pages", "/v1/files"]);
    vi.stubGlobal("fetch", async (url: string | URL) => {
      if (down.has(new URL(String(url)).pathname)) throw new TypeError("Failed to fetch");
      return new Response("{}");
    });
    const read = (path: string) => launcherFetch(key)(`${key.url}${path}`).catch(() => undefined);
    let times = 0;
    // As the pages do: what failed is read again when it is told.
    const off = onLauncherBack(() => {
      if ((times += 1) < 20) void read("/v1/files").then(() => read("/v1/pages"));
    });
    await Promise.all([read("/v1/files"), read("/v1/pages")]);
    down.delete("/v1/pages");
    await read("/v1/health");
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(times).toBe(1);
    await (await askForStream(key)).fetch(`${key.url}/v1/stream`);
    await new Promise((resolve) => setTimeout(resolve, 30));
    // Its files failed again since, which is news after a new stream; their next failure isn't.
    expect(times).toBe(3);
    off();
  });
});

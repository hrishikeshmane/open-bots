// @vitest-environment jsdom
/**
 * This page sends the server on this computer nothing without the launcher's proved yes
 * (serverPort.ts). bot-kit's question is stubbed: serverProof is run against the real launcher in
 * apps/openbots/test/browserProof.test.mjs.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const OWN = `obb_brw_${"a".repeat(16)}.${"s".repeat(43)}`;
const state = vi.hoisted(() => ({
  controls: {} as Record<string, { url: string; token: string; device: boolean }>,
  answers: {} as Record<string, string>,
  /** What each road says ("never": it stays open), else `answers`. */
  roads: {} as Record<string, string>,
  ways: [] as Array<string>,
  ended: [] as Array<string>,
  asked: [] as Array<{ launcherUrl: string; token: string; origin: string; serverPort: number; since?: unknown }>,
  upgraded: [] as Array<string>,
}));
type Question = { launcherUrl: string; token: string; origin: string; serverPort: number; since?: unknown };
const ask = vi.hoisted(() => async (road: string, question: { launcherUrl: string; token: string; origin: string; serverPort: number; since?: unknown }, signal: AbortSignal): Promise<unknown> => {
  state.asked.push(question);
  state.ways.push(road);
  signal.addEventListener("abort", () => state.ended.push(road));
  const here = state.roads[road];
  if (here === "never") return new Promise((resolve) => signal.addEventListener("abort", () => resolve({ answer: "silent", since: null })));
  return { answer: here ?? state.answers[question.token] ?? (question.since ? "still" : "yes"), since: { nonce: "n", mark: `mark ${state.asked.length}` } };
});
vi.mock("@open-bots/bot-kit/control", () => ({
  isOwnBrowserToken: (token: string) => token.startsWith("obb_"),
  askServerPort: (question: Question, _fetch: unknown, signal: AbortSignal) => ask("http", question, signal),
  askServerPortBySocket: (question: Question, signal: AbortSignal) => ask("socket", question, signal),
}));
vi.mock("./control", () => ({
  allLauncherControls: () => Object.entries(state.controls).map(([environmentId, control]) => ({ environmentId, ...control })),
  readLauncherControl: (environmentId: string) => (state.controls[environmentId] ? { environmentId, ...state.controls[environmentId] } : null),
  upgradeLauncherToken: async (control: { environmentId: string; token: string }) => {
    state.upgraded.push(control.token);
    state.controls[control.environmentId]!.token = OWN;
  },
}));

const { askAgain, askServer, lacksKey, needsKey, onEnded, ServerNotProved, whilePairing } = await import("./serverPort");
const SERVER = "http://127.0.0.1:4773/api/x";
const saved = (token = OWN, device = false) => ({ url: "http://127.0.0.1:4779", token, device });
const refusal = async (url = SERVER) => {
  try {
    await askServer(url);
    return "sent";
  } catch (error) {
    return error instanceof ServerNotProved ? error.answer : String(error);
  }
};

beforeEach(() => void Object.assign(state, { controls: { env: saved() }, answers: {}, roads: {}, ways: [], ended: [], asked: [], upgraded: [] }));
afterEach(() => vi.restoreAllMocks());

describe("before anything goes to the server on this computer", () => {
  it("asks its launcher about that server's port, and only a yes lets it go", async () => {
    expect(await refusal()).toBe("sent");
    expect(state.asked).toEqual([{ launcherUrl: "http://127.0.0.1:4779", token: OWN, origin: window.location.origin, serverPort: 4773 }]);
    for (const answer of ["no", "taken", "ended", "unproved", "silent", "busy"]) {
      state.answers = { [OWN]: answer };
      expect(await refusal()).toBe(answer);
    }
  });

  it("a second question carries the first one's mark, to the same launcher, and only its still is one", async () => {
    const first = await askServer(SERVER);
    expect(first.still).toBe(false);
    const second = await askServer(SERVER, first);
    expect(second.still).toBe(true);
    expect(state.asked.map((question) => question.since)).toEqual([undefined, { nonce: "n", mark: "mark 1" }]);
    state.answers = { [OWN]: "yes" };
    expect((await askServer(SERVER, second)).still).toBe(false);
    // This browser's key changed meanwhile: another launcher's mark is not shown to it.
    state.controls = { env: saved(`obb_brw_${"c".repeat(16)}.${"u".repeat(43)}`) };
    state.asked = [];
    await askServer(SERVER, second);
    expect(state.asked[0]?.since).toBeUndefined();
  });

  it("says when nobody answered, which is not a no", async () => {
    for (const [answer, unanswered] of [["silent", true], ["busy", true], ["no", false], ["taken", false], ["unproved", false]] as const) {
      state.answers = { [OWN]: answer };
      await expect(askServer(SERVER)).rejects.toMatchObject({ unanswered });
    }
  });

  it("a browser with no launcher key sends nothing", async () => {
    state.controls = {};
    expect(await refusal()).toBe("no-key");
    expect(state.asked).toEqual([]);
  });

  it("every spelling of this computer is asked about; another computer (a phone's road) never is", async () => {
    state.answers = { [OWN]: "taken" };
    for (const url of ["http://localhost:4773/x", "http://[::1]:4773/x", "ws://127.0.0.1:4773/ws"]) expect(await refusal(url), url).toBe("taken");
    state.asked = [];
    expect(await refusal("https://box.tail1234.ts.net/api/x")).toBe("sent");
    expect(state.asked).toEqual([]);
  });

  it("a phone's key, on a computer's page, asks nothing", async () => {
    state.controls = { env: saved("obd_x", true) };
    expect(await refusal()).toBe("no-key");
    expect(state.asked).toEqual([]);
  });

  it("the old shared key is swapped for this browser's own before it asks", async () => {
    state.controls = { env: saved("old-shared") };
    expect(await refusal()).toBe("sent");
    expect(state.upgraded).toEqual(["old-shared"]);
    expect(state.asked[0]?.token).toBe(OWN);
  });

  it("a launcher that proves this browser was signed out has its kept chats dropped", async () => {
    const ended: Array<string> = [];
    const off = onEnded((id) => ended.push(id));
    state.answers = { [OWN]: "ended" };
    await refusal();
    state.answers = { [OWN]: "unproved" };
    await refusal();
    off();
    expect(ended).toEqual(["env"]);
  });

  it("while a link pairs, the key it brought is what asks", async () => {
    state.controls = {};
    const key = { url: "http://127.0.0.1:4779", token: `obb_brw_${"b".repeat(16)}.${"t".repeat(43)}` };
    expect(await whilePairing(key, () => refusal())).toBe("sent");
    expect(state.asked[0]?.token).toBe(key.token);
    expect(await refusal()).toBe("no-key");
  });
});

describe("which road the question takes", () => {
  const launcher = () => `http://127.0.0.1:${4_800 + (port += 1)}`;
  let port = 0;
  // Each its own launcher: what a page learned about one stays.
  beforeEach(() => void (state.controls = { env: { ...saved(), url: launcher() } }));

  it("HTTP alone when that answers, whatever it says: always to 127.0.0.1", async () => {
    state.controls = { env: { ...saved(), url: launcher().replace("127.0.0.1", "localhost") } };
    for (const answer of ["yes", "taken", "unproved", "silent", "busy"]) {
      Object.assign(state, { roads: { http: answer }, ways: [] });
      expect(await refusal()).toBe(answer === "yes" ? "sent" : answer);
      expect(state.ways, answer).toEqual(["http"]);
    }
    expect(state.asked.every((question) => new URL(question.launcherUrl).hostname === "127.0.0.1")).toBe(true);
  });

  it("a WebSocket too when HTTP waited 250 ms, HTTP's question then ended, and that road first from then on", async () => {
    vi.useFakeTimers();
    try {
      state.roads = { http: "never" };
      const asked = refusal();
      await vi.advanceTimersByTimeAsync(249);
      expect(state.ways).toEqual(["http"]);
      await vi.advanceTimersByTimeAsync(1);
      expect(await asked).toBe("sent");
      expect(state.ways).toEqual(["http", "socket"]);
      expect(state.ended).toContain("http");
      state.ways = [];
      expect(await refusal()).toBe("sent");
      expect(state.ways).toEqual(["socket"]);
      // That road stops working: HTTP is asked again, and is first again once it answers.
      Object.assign(state, { roads: { socket: "silent" }, ways: [] });
      expect(await refusal()).toBe("sent");
      expect(await refusal()).toBe("sent");
      expect(state.ways).toEqual(["socket", "http", "http"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("no proof on either road sends nothing", async () => {
    vi.useFakeTimers();
    try {
      state.roads = { http: "never", socket: "silent" };
      const asked = askServer(SERVER).then(() => "sent", () => "refused");
      await vi.advanceTimersByTimeAsync(4_000);
      expect(state.ways).toEqual(["http", "socket"]);
      expect(await Promise.race([asked, Promise.resolve("waiting")])).toBe("waiting");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("asking again while the server is down", () => {
  it("only a yes is worth a try", async () => {
    expect(await askAgain(SERVER)).toBe(true);
    for (const answer of ["no", "taken", "unproved", "silent", "busy"]) {
      state.answers = { [OWN]: answer };
      expect(await askAgain(SERVER), answer).toBe(false);
    }
  });
});

describe("a browser on this computer with no key", () => {
  it("reads as signed out; one that has it, or reaches another computer, doesn't", () => {
    const server = { environmentId: "env", httpBaseUrl: "http://127.0.0.1:4773" };
    expect(lacksKey(server)).toBe(false);
    state.controls = {};
    expect(lacksKey(server)).toBe(true);
    expect(lacksKey({ environmentId: "env", httpBaseUrl: "https://box.tail1234.ts.net" })).toBe(false);
  });

  it("can't pair with a code alone; a link's key, a key it has, or another computer's server is fine", () => {
    expect(needsKey("http://127.0.0.1:4773")).toBe(false);
    state.controls = {};
    expect(needsKey("http://127.0.0.1:4773")).toBe(true);
    expect(needsKey("http://localhost:4773")).toBe(true);
    expect(needsKey("http://127.0.0.1:4773", { url: "http://127.0.0.1:4779", token: OWN })).toBe(false);
    expect(needsKey("https://box.tail1234.ts.net")).toBe(false);
    expect(needsKey("not an address")).toBe(false);
  });
});

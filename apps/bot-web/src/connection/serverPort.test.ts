// @vitest-environment jsdom
/**
 * This page sends the server on this computer nothing without the launcher's proved yes
 * (serverPort.ts). bot-kit's question is stubbed: serverProof is run against the real launcher in
 * apps/openbots/test/browserProof.test.mjs.
 */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const OWN = `obb_brw_${"a".repeat(16)}.${"s".repeat(43)}`;
const state = vi.hoisted(() => ({
  controls: {} as Record<string, { url: string; token: string; device: boolean; away?: boolean }>,
  answers: {} as Record<string, string>,
  asked: [] as Array<{ launcherUrl: string; token: string; origin: string; serverPort: number; since?: unknown }>,
  upgraded: [] as Array<string>,
  /** The saved servers' addresses, by environment. */
  servers: {} as Record<string, string>,
  /** The keys this page's own sign-ins came with, where another tab saved a newer one since. */
  pageKeys: null as Record<string, string> | null,
  /** How long the launcher takes. */
  waitMs: 0,
}));
vi.mock("@open-bots/bot-kit/control", () => ({
  PROOF_FRESH_MS: 5_000,
  isOwnBrowserToken: (token: string) => token.startsWith("obb_"),
  askServerPort: async (question: (typeof state.asked)[number]) => {
    state.asked.push(question);
    if (state.waitMs > 0) await new Promise((resolve) => setTimeout(resolve, state.waitMs));
    return { answer: state.answers[question.token] ?? (question.since ? "still" : "yes"), since: { nonce: "n", mark: `mark ${state.asked.length}` } };
  },
}));
vi.mock("@open-bots/t3-adapter", async (original) => ({
  ...(await original<object>()),
  savedServers: () => Object.entries(state.servers).map(([environmentId, httpBaseUrl]) => ({ environmentId, httpBaseUrl })),
}));
vi.mock("./control", () => ({
  launcherKeyOfThisPage: (environmentId: string) => {
    const token = state.pageKeys?.[environmentId] ?? state.controls[environmentId]?.token;
    return token === undefined ? null : { url: "http://127.0.0.1:4779", token };
  },
  readLauncherControl: (environmentId: string) => (state.controls[environmentId] ? { environmentId, ...state.controls[environmentId] } : null),
  upgradeLauncherToken: async (control: { environmentId: string; token: string }) => {
    state.upgraded.push(control.token);
    state.controls[control.environmentId]!.token = OWN;
  },
}));

const { askAgain, askServer, lacksKey, needsKey, onEnded, ServerNotProved, useServerPort, useSlowAnswer, whilePairing } = await import("./serverPort");
const OTHER = `obb_brw_${"b".repeat(16)}.${"t".repeat(43)}`;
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

beforeEach(() => void Object.assign(state, { controls: { env: saved() }, answers: {}, asked: [], upgraded: [], servers: { env: "http://127.0.0.1:4773" }, pageKeys: null, waitMs: 0 }));
afterEach(() => vi.restoreAllMocks());

describe("before anything goes to the server on this computer", () => {
  it("asks its launcher about that server's port, and only a yes lets it go", async () => {
    expect(await refusal()).toBe("sent");
    expect(state.asked).toEqual([{ launcherUrl: "http://127.0.0.1:4779", token: OWN, origin: window.location.origin, serverPort: 4773, since: undefined, away: undefined }]);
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

  it("the question says when the launcher is behind a tunnel", async () => {
    state.controls = { env: { ...saved(), away: true } };
    await askServer(SERVER);
    expect(state.asked[0]).toMatchObject({ away: true });
  });

  it("says when nobody answered, which is not a no", async () => {
    for (const [answer, unanswered] of [["silent", true], ["late", true], ["busy", true], ["no", false], ["taken", false], ["unproved", false]] as const) {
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

  it("asks the launcher at 127.0.0.1 however its address is spelled: another program may have the number on [::1]", async () => {
    state.controls = { env: { ...saved(), url: "http://localhost:4779" } };
    expect(await refusal()).toBe("sent");
    expect(state.asked.map((question) => question.launcherUrl)).toEqual(["http://127.0.0.1:4779/"]);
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
    const key = { url: "http://127.0.0.1:4779", token: OTHER };
    const pairs = async () => {
      await askServer(SERVER, undefined, true);
      return "sent";
    };
    expect(await whilePairing(key, pairs)).toBe("sent");
    expect(state.asked[0]?.token).toBe(key.token);
    expect(await refusal()).toBe("no-key");
  });
});

describe("a yes counts only for the server whose key it was proved with", () => {
  it("not one of another server's launcher: whoever gave this browser that key may be the program that has the port", async () => {
    Object.assign(state, { servers: { env: "http://127.0.0.1:4773", other: "http://127.0.0.1:4999" }, controls: { env: saved(), other: saved(OTHER) }, answers: { [OWN]: "unproved", [OTHER]: "yes" } });
    expect(await refusal()).toBe("unproved");
    expect(state.asked.map(({ token }) => token)).toEqual([OWN]);
    expect(await refusal("http://127.0.0.1:4999/api/x")).toBe("sent");
  });

  it("two servers saved at one address: nothing goes until each has its yes, and connecting again is what helps", async () => {
    Object.assign(state, { servers: { env: "http://127.0.0.1:4773", other: "http://localhost:4773" }, controls: { env: saved(), other: saved(OTHER) } });
    expect(await refusal()).toBe("sent");
    for (const [answer, said] of [["unproved", "unproved"], ["ended", "unproved"], ["busy", "busy"], ["taken", "taken"]] as const) {
      state.answers = { [OWN]: answer };
      expect(await refusal(), answer).toBe(said);
    }
    delete state.controls.env;
    expect(await refusal()).toBe("unproved");
  });

  it("a request that waited for a pairing is not sent once that saved another key: it may carry the sign-in it replaced", async () => {
    const retry = await whilePairing({ url: "http://127.0.0.1:4779", token: OTHER }, async () => {
      const waiting = refusal();
      state.controls = { env: saved(OTHER) };
      return { waiting };
    });
    expect(await retry.waiting).toBe("busy");
    expect(state.asked).toEqual([]);
  });

  it("not the key a pairing under way was given: only the pairing's own requests go by it, and the rest wait for its end", async () => {
    state.answers = { [OWN]: "unproved", [OTHER]: "yes" };
    let end: () => void = () => {};
    const pairing = whilePairing({ url: "http://127.0.0.1:4779", token: OTHER }, () => new Promise<void>((resolve) => (end = resolve)));
    const retry = refusal();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(state.asked).toEqual([]);
    end();
    await pairing;
    expect(await retry).toBe("unproved");
    expect(state.asked.map(({ token }) => token)).toEqual([OWN]);
  });

  it("not a key another tab saved since: this page asks with the one its own sign-in came with, and loads the new one once that is good for nothing", async () => {
    Object.assign(state, { controls: { env: saved(OTHER) }, pageKeys: { env: OWN } });
    const reload = vi.fn();
    vi.stubGlobal("location", { origin: window.location.origin, hostname: "127.0.0.1", reload });
    const ended: Array<string> = [];
    const off = onEnded((id) => ended.push(id));
    expect(await refusal()).toBe("sent");
    state.answers = { [OWN]: "no" };
    expect(await refusal()).toBe("no");
    expect(reload).not.toHaveBeenCalled();
    state.answers = { [OWN]: "ended" };
    for (let times = 0; times < 2; times += 1) expect(await refusal()).toBe("ended");
    off();
    expect(new Set(state.asked.map(({ token }) => token))).toEqual(new Set([OWN]));
    expect(reload).toHaveBeenCalledTimes(1);
    // The sign-in that ended is the old one: what is kept is the new one's by now.
    expect(ended).toEqual([]);
    vi.unstubAllGlobals();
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

  it("nor can one whose key the launcher doesn't know any more, or ended", async () => {
    for (const answer of ["unproved", "ended"]) {
      state.answers = { [OWN]: answer };
      await refusal();
      expect(needsKey("http://localhost:4773"), answer).toBe(true);
    }
    state.answers = {};
    await refusal();
    expect(needsKey("http://localhost:4773")).toBe(false);
  });

  it("can't pair with a code alone; a link's key, a key it has, or another computer's server is fine", () => {
    expect(needsKey("http://127.0.0.1:4773")).toBe(false);
    expect(needsKey("http://127.0.0.1:4999")).toBe(true);
    state.controls = {};
    expect(needsKey("http://127.0.0.1:4773")).toBe(true);
    expect(needsKey("http://localhost:4773")).toBe(true);
    expect(needsKey("http://127.0.0.1:4773", { url: "http://127.0.0.1:4779", token: OWN })).toBe(false);
    expect(needsKey("https://box.tail1234.ts.net")).toBe(false);
    expect(needsKey("not an address")).toBe(false);
  });
});

describe("a launcher that takes long to say who has the port", () => {
  const shown = async (run: (read: () => string, pass: (ms: number) => Promise<void>) => Promise<void>) => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let now = "";
    const root = createRoot(document.createElement("div"));
    const Reader = () => ((now = `${useServerPort(SERVER)} ${useSlowAnswer(SERVER)}`), null);
    try {
      await act(async () => root.render(createElement(Reader)));
      await run(
        () => now,
        (ms) => act(async () => void (await vi.advanceTimersByTimeAsync(ms))),
      );
    } finally {
      await act(async () => root.unmount());
      vi.useRealTimers();
    }
  };

  it("shows after 3 s and reads as silent after 5, between its yeses too, until one comes quickly", () =>
    shown(async (read, pass) => {
      await act(async () => void (await askServer(SERVER)));
      expect(read()).toBe("yes false");
      state.waitMs = 6_000;
      void askServer(SERVER);
      await pass(2_999);
      expect(read()).toBe("yes false");
      await pass(1);
      expect(read()).toBe("yes true");
      await pass(2_000);
      expect(read()).toBe("silent true");
      await pass(1_000);
      void askServer(SERVER);
      await pass(100);
      expect(read()).toBe("silent true");
      state.waitMs = 10;
      await pass(6_000);
      void askServer(SERVER);
      await pass(10);
      expect(read()).toBe("yes false");
    }));

  it("a slow no says no: that is more than how long it took", () =>
    shown(async (read, pass) => {
      Object.assign(state, { waitMs: 6_000, answers: { [OWN]: "taken" } });
      askServer(SERVER).catch(() => undefined);
      await pass(6_000);
      expect(read()).toBe("taken false");
    }));

  it("only the question itself is told as one: what waits for a pairing's end would hold up that pairing's own limits", async () => {
    let out = 0;
    const asking = <A,>(question: Promise<A>) => ((out += 1), question);
    let end: () => void = () => {};
    const pairing = whilePairing({ url: "http://127.0.0.1:4779", token: OTHER }, () => new Promise<void>((resolve) => (end = resolve)));
    const waiting = askServer(SERVER, undefined, false, asking);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(out).toBe(0);
    end();
    await pairing;
    await waiting;
    expect(out).toBe(1);
  });
});

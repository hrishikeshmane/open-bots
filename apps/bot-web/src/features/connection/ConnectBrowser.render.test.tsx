// @vitest-environment jsdom
/**
 * "Connect this browser" without a terminal, from the asking page's side: it shows the launcher's
 * code, keeps asking until the owner typed it on the computer, then opens the one-time /pair link;
 * a declined or expired request says so and offers a new code; a reload keeps the same code; with
 * no launcher to ask only the command is left. A request nobody shows any more is taken back with
 * its own secret (qa-fresh Q-07): a screen gone for good, an ask that came back after its screen
 * went, a tab signed in by a link.
 */
import { act, createElement, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ConnectBrowser, useBrowserAsk, withdrawOwnRequest, type BrowserAsk } from "./ConnectBrowser";

vi.mock("../../connection/runtimeConfig", async (importOriginal) => ({ ...(await importOriginal<object>()), runtimeConfig: () => ({ controlUrl: "http://127.0.0.1:4779" }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LAUNCHER = "http://127.0.0.1:4779";
const ASKED = { id: "opr_0123456789abcdef", secret: `oprs_${"a".repeat(43)}`, code: "K7Q-2M4", expiresAt: new Date(Date.now() + 300_000).toISOString() };

let root: Root;
let host: HTMLDivElement;
let seen: BrowserAsk = { kind: "unavailable" };
let again: () => void = () => {};
const opened: Array<string> = [];
let collects: Array<{ status: number; body: unknown }> = [];
/** What the page read at each collect, as it was asked. */
const shownAtCollect: Array<string> = [];
const asks: Array<string> = [];
const withdrawn: Array<unknown> = [];
/** When set, the launcher's answer to an ask waits for `release()` (an ask still in flight). */
let held: Promise<void> | null = null;

/** A new function for each render's count (an inline callback a compiler can't keep). */
const openerFor = (_render: number) => (link: string) => void opened.push(link);

/** Renders every second with a new callback, as the panel's countdown does: the wait must keep its pace through renders. */
function Probe(props: { readonly launcher: string | null }) {
  const [renders, tick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => tick((value) => value + 1), 1_000);
    return () => window.clearInterval(timer);
  }, []);
  const state = useBrowserAsk(props.launcher, openerFor(renders));
  seen = state.ask;
  again = state.again;
  return null;
}

/** An answer whose body never came whole. */
const CUT = Symbol("cut off");
const reply = (status: number, body: unknown) => new Response(body === CUT ? '{"state":"wai' : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Time passing in small steps, each its own act, so renders land between timers as in a browser. */
async function flush(ms = 0) {
  for (let left = ms; ; left -= 250) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(Math.max(0, Math.min(250, left)));
    });
    if (left <= 250) return;
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  window.sessionStorage.clear();
  opened.length = 0;
  asks.length = 0;
  withdrawn.length = 0;
  held = null;
  collects = [];
  shownAtCollect.length = 0;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.endsWith("/v1/pairing/browser-requests")) {
      asks.push(url);
      if (held !== null) await held;
      return reply(200, ASKED);
    }
    if (url.endsWith("/v1/pairing/browser-requests/withdraw")) {
      withdrawn.push(JSON.parse(String(init?.body)));
      return reply(200, { withdrawn: true });
    }
    shownAtCollect.push(host.textContent ?? "");
    const next = collects.shift() ?? { status: 202, body: { state: "waiting", expiresAt: ASKED.expiresAt } };
    return reply(next.status, next.body);
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("connecting this browser with a code", () => {
  it("shows the code, waits while it isn't typed, then opens the link once it is", async () => {
    act(() => root.render(createElement(Probe, { launcher: LAUNCHER })));
    await flush();
    expect(seen).toEqual({ kind: "waiting", request: ASKED });
    await flush(1_500);
    expect(seen.kind).toBe("waiting");
    collects.push({ status: 200, body: { state: "approved", link: "/pair?host=x#token=y&controlTicket=z" } });
    await flush(1_500);
    expect(seen.kind).toBe("connecting");
    expect(opened).toEqual(["/pair?host=x#token=y&controlTicket=z"]);
    expect(window.sessionStorage.getItem("openbots:browser-request:v1")).toBeNull();
  });

  it("has the code on the page by the first time it asks after it: only then is the computer asked about it", async () => {
    act(() => root.render(createElement(ConnectBrowser, { command: "openbots pair" })));
    await flush();
    expect(shownAtCollect.length).toBeGreaterThan(0);
    expect(shownAtCollect[0]).toContain(ASKED.code);
  });

  it("a reload keeps the same code instead of asking again", async () => {
    act(() => root.render(createElement(Probe, { launcher: LAUNCHER })));
    await flush();
    act(() => root.unmount());
    root = createRoot(host);
    act(() => root.render(createElement(Probe, { launcher: LAUNCHER })));
    await flush();
    expect(seen).toEqual({ kind: "waiting", request: ASKED });
    expect(asks).toHaveLength(1);
  });

  it("says when the computer said no, and asks again for a new code", async () => {
    act(() => root.render(createElement(Probe, { launcher: LAUNCHER })));
    await flush();
    collects.push({ status: 403, body: { error: "OpenBots on this computer said no to this browser.", code: "request_declined" } });
    await flush(1_500);
    expect(seen).toEqual({ kind: "ended", text: "OpenBots on this computer said no to this browser." });
    act(() => again());
    await flush();
    expect(seen.kind).toBe("waiting");
    expect(asks).toHaveLength(2);
  });

  it("keeps waiting while the launcher doesn't answer for a moment", async () => {
    act(() => root.render(createElement(Probe, { launcher: LAUNCHER })));
    await flush();
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("fetch failed");
    });
    await flush(3_000);
    expect(seen.kind).toBe("waiting");
  });

  it("a screen gone for good (this browser was signed in meanwhile) takes its own request back", async () => {
    act(() => root.render(createElement(Probe, { launcher: LAUNCHER })));
    await flush();
    expect(seen.kind).toBe("waiting");
    act(() => root.unmount());
    root = createRoot(host);
    await flush(1_500);
    expect(withdrawn).toEqual([{ id: ASKED.id, secret: ASKED.secret }]);
    expect(window.sessionStorage.getItem("openbots:browser-request:v1")).toBeNull();
  });

  it("a screen handed to another (Home to New Bot) keeps its request and its code", async () => {
    act(() => root.render(createElement(Probe, { launcher: LAUNCHER })));
    await flush();
    act(() => root.unmount());
    root = createRoot(host);
    await flush(250);
    act(() => root.render(createElement(Probe, { launcher: LAUNCHER })));
    await flush(1_500);
    expect(withdrawn).toEqual([]);
    expect(seen).toEqual({ kind: "waiting", request: ASKED });
    expect(asks).toHaveLength(1);
  });

  it("a screen handed on twice (a window made narrow, then wide again) keeps its code: each hand-over has its whole time", async () => {
    const handOn = async (gap: number) => {
      act(() => root.unmount());
      root = createRoot(host);
      await flush(gap);
      act(() => root.render(createElement(Probe, { launcher: LAUNCHER })));
      await flush();
    };
    act(() => root.render(createElement(Probe, { launcher: LAUNCHER })));
    await flush();
    await handOn(0);
    await flush(750);
    // The first hand-over's second ends inside this one.
    await handOn(500);
    await flush(1_500);
    expect(withdrawn).toEqual([]);
    expect(seen).toEqual({ kind: "waiting", request: ASKED });
    expect(asks).toHaveLength(1);
  });

  it("a screen gone after a hand-over still takes its request back", async () => {
    act(() => root.render(createElement(Probe, { launcher: LAUNCHER })));
    await flush();
    act(() => root.unmount());
    root = createRoot(host);
    act(() => root.render(createElement(Probe, { launcher: LAUNCHER })));
    await flush(1_500);
    act(() => root.unmount());
    root = createRoot(host);
    await flush(1_500);
    expect(withdrawn).toEqual([{ id: ASKED.id, secret: ASKED.secret }]);
  });

  it("an answer cut off by a reload ends nothing: the request stays saved for the page that comes", async () => {
    act(() => root.render(createElement(Probe, { launcher: LAUNCHER })));
    await flush();
    for (const status of [202, 401, 500]) {
      collects.push({ status, body: CUT });
      await flush(1_500);
      expect(seen).toEqual({ kind: "waiting", request: ASKED });
      expect(window.sessionStorage.getItem("openbots:browser-request:v1")).toContain(ASKED.code);
    }
    // The launcher's own word still ends it.
    collects.push({ status: 401, body: { error: "This request isn't known here any more. Ask for a new code.", code: "request_unknown" } });
    await flush(1_500);
    expect(seen.kind).toBe("ended");
    expect(window.sessionStorage.getItem("openbots:browser-request:v1")).toBeNull();
  });

  it("past its time, an answer that can't be read ends the wait", async () => {
    act(() => root.render(createElement(Probe, { launcher: LAUNCHER })));
    await flush();
    vi.setSystemTime(Date.parse(ASKED.expiresAt) + 1_000);
    collects.push({ status: 202, body: CUT });
    await flush(1_500);
    expect(seen).toEqual({ kind: "ended", text: "This code ran out. Ask for a new one." });
  });

  it("an ask that comes back after its screen went is taken back, never saved or shown (the race of a link pairing)", async () => {
    let release = () => {};
    held = new Promise<void>((resolve) => {
      release = resolve;
    });
    act(() => root.render(createElement(Probe, { launcher: LAUNCHER })));
    await flush();
    expect(seen.kind).toBe("asking");
    // The link pairing completes while the ask is still open: the screen goes.
    act(() => root.unmount());
    root = createRoot(host);
    await act(async () => release());
    await flush(1_500);
    expect(withdrawn).toEqual([{ id: ASKED.id, secret: ASKED.secret }]);
    expect(window.sessionStorage.getItem("openbots:browser-request:v1")).toBeNull();
  });

  it("a tab signed in by a link takes back the request it made before (PairRoute), and only its own", async () => {
    act(() => root.render(createElement(Probe, { launcher: LAUNCHER })));
    await flush();
    await act(async () => withdrawOwnRequest(LAUNCHER));
    expect(withdrawn).toEqual([]); // not while a screen here still shows it
    act(() => root.unmount());
    root = createRoot(host);
    await act(async () => withdrawOwnRequest(LAUNCHER));
    expect(withdrawn).toEqual([{ id: ASKED.id, secret: ASKED.secret }]);
    await flush(1_500);
    await act(async () => withdrawOwnRequest(LAUNCHER));
    expect(withdrawn).toHaveLength(1); // nothing left to take back
  });

  it("with no launcher to ask, only the command is left", async () => {
    act(() => root.render(createElement(Probe, { launcher: null })));
    await flush();
    expect(seen.kind).toBe("unavailable");
    expect(asks).toHaveLength(0);
  });
});

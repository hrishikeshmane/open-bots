// @vitest-environment jsdom
/**
 * "Connect this browser" without a terminal, from the asking page's side: it shows the launcher's
 * code, keeps asking until the owner typed it on the computer, then opens the one-time /pair link;
 * a declined or expired request says so and offers a new code; a reload keeps the same code; with
 * no launcher to ask only the command is left.
 */
import { act, createElement, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { useBrowserAsk, type BrowserAsk } from "./ConnectBrowser";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LAUNCHER = "http://127.0.0.1:4779";
const ASKED = { id: "opr_0123456789abcdef", secret: `oprs_${"a".repeat(43)}`, code: "K7Q-2M4", expiresAt: new Date(Date.now() + 300_000).toISOString() };

let root: Root;
let host: HTMLDivElement;
let seen: BrowserAsk = { kind: "unavailable" };
let again: () => void = () => {};
const opened: Array<string> = [];
let collects: Array<{ status: number; body: unknown }> = [];
const asks: Array<string> = [];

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

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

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
  collects = [];
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.endsWith("/v1/pairing/browser-requests")) {
      asks.push(url);
      return reply(200, ASKED);
    }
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

  it("with no launcher to ask, only the command is left", async () => {
    act(() => root.render(createElement(Probe, { launcher: null })));
    await flush();
    expect(seen.kind).toBe("unavailable");
    expect(asks).toHaveLength(0);
  });
});

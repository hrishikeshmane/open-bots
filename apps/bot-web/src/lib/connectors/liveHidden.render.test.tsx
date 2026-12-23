// @vitest-environment jsdom
/**
 * The launcher's live apps feed (`GET /v1/executor/live`) in a tab nobody is looking at: it lets go of
 * its connection after a moment (a browser allows six to the launcher, across all its tabs), and a tab
 * seen again opens it anew and reads the catalog for what it missed.
 */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vite-plus/test";

import { HIDDEN_HOLD_MS } from "../../connection/launcherEvents";
import { useAppsLive, useConnectorCatalog } from "./index";

const CONTROL = { environmentId: "env", url: "http://127.0.0.1:4901", token: "t", device: false };
vi.mock("../../connection/control", async (actual) => ({
  ...(await actual<typeof import("../../connection/control")>()),
  readLauncherControl: () => CONTROL,
  useLauncherControl: () => CONTROL,
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const feeds: Array<AbortSignal> = [];
let catalogReads = 0;
beforeAll(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const { pathname } = new URL(String(input));
      if (pathname === "/v1/executor/catalog") catalogReads += 1;
      if (pathname !== "/v1/executor/live") return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
      feeds.push(init!.signal!);
      return new Response(new ReadableStream({ start: () => {} }), { status: 200, headers: { "content-type": "text/event-stream" } });
    }),
  );
});
afterAll(() => vi.unstubAllGlobals());

const see = (visibilityState: "visible" | "hidden") => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibilityState });
  document.dispatchEvent(new Event("visibilitychange"));
};

/** Connect apps, as far as its feed goes: it shows the catalog and keeps the feed open. */
function Page() {
  useConnectorCatalog();
  useAppsLive();
  return null;
}

describe("the live apps feed in a tab nobody is looking at", () => {
  it("closes after a moment, and seen again opens anew and reads the catalog for what it missed", async () => {
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(createElement(Page)));
    await vi.waitFor(() => expect(catalogReads).toBe(1));
    expect(feeds).toHaveLength(1);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      see("hidden");
      await vi.advanceTimersByTimeAsync(HIDDEN_HOLD_MS - 1);
      expect(feeds[0]!.aborted, "a glance at another tab changes nothing").toBe(false);
      see("visible");
      await vi.advanceTimersByTimeAsync(HIDDEN_HOLD_MS);
      expect(feeds).toHaveLength(1);
      expect(feeds[0]!.aborted).toBe(false);
      see("hidden");
      await vi.advanceTimersByTimeAsync(HIDDEN_HOLD_MS);
      expect(feeds[0]!.aborted).toBe(true);
      expect(catalogReads, "nothing is read meanwhile").toBe(1);
      see("visible");
      expect(feeds).toHaveLength(2);
      expect(feeds[1]!.aborted).toBe(false);
      await act(async () => vi.advanceTimersByTimeAsync(0));
      expect(catalogReads).toBe(2);
      await act(async () => root.unmount());
      see("hidden");
      see("visible");
      expect(feeds, "nothing reads it: it stays closed").toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

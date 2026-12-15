/**
 * The launcher's live apps feed (`GET /v1/executor/live`) and a page put away in the back/forward
 * cache: a kept page lets go of the feed (it would hold one of the six connections the browser
 * allows to the launcher), and opens it again when shown, only while something still reads it.
 */
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.doUnmock("../../connection/control");
  vi.resetModules();
});

/** The module as a page loads it: a window to listen on, a launcher record, a feed that stays open. */
async function page() {
  vi.resetModules();
  const win = new EventTarget();
  vi.stubGlobal("window", win);
  vi.doMock("../../connection/control", async (actual) => ({
    ...(await actual<typeof import("../../connection/control")>()),
    readLauncherControl: () => ({ environmentId: "env", url: "http://127.0.0.1:4901", token: "t", device: false }),
  }));
  const feeds: Array<AbortSignal> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      if (new URL(String(input)).pathname !== "/v1/executor/live") return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
      feeds.push(init!.signal!);
      return new Response(new ReadableStream({ start: () => {} }), { status: 200, headers: { "content-type": "text/event-stream" } });
    }),
  );
  const { holdAppsLive } = await import("./index");
  const event = (type: "pagehide" | "pageshow", persisted: boolean) => win.dispatchEvent(Object.assign(new Event(type), { persisted }));
  return { holdAppsLive, feeds, event };
}

describe("the live apps feed and the back/forward cache", () => {
  it("a page kept in the cache lets the feed go, an unload leaves it to the browser, and shown again it opens anew", async () => {
    const { holdAppsLive, feeds, event } = await page();
    const release = holdAppsLive();
    await vi.waitFor(() => expect(feeds).toHaveLength(1));
    event("pagehide", false);
    expect(feeds[0]!.aborted).toBe(false);
    event("pagehide", true);
    expect(feeds[0]!.aborted).toBe(true);
    event("pageshow", true);
    await vi.waitFor(() => expect(feeds).toHaveLength(2));
    expect(feeds[1]!.aborted).toBe(false);
    release();
    expect(feeds[1]!.aborted).toBe(true);
  });

  it("shown again with nothing reading it, the feed stays closed", async () => {
    const { holdAppsLive, feeds, event } = await page();
    const release = holdAppsLive();
    await vi.waitFor(() => expect(feeds).toHaveLength(1));
    event("pagehide", true);
    release();
    event("pageshow", true);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(feeds).toHaveLength(1);
  });
});

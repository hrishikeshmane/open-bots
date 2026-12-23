/**
 * The launcher's live apps feed (`GET /v1/executor/live`) and a page put away in the back/forward
 * cache: a kept page lets go of the feed (it would hold one of the six connections the browser
 * allows to the launcher), and opens it again when shown, only while something still reads it.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("../../connection/control", async (actual) => ({
  ...(await actual<typeof import("../../connection/control")>()),
  readLauncherControl: () => ({ environmentId: "env", url: "http://127.0.0.1:4901", token: "t", device: false }),
}));

// The page's window (the module listens on it when it loads) and a feed that stays open until aborted.
const win = Object.assign(new EventTarget(), { location: { hostname: "127.0.0.1" } });
const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
let feeds: Array<AbortSignal> = [];
let holdAppsLive: () => () => void;

beforeAll(async () => {
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", doc);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      if (new URL(String(input)).pathname !== "/v1/executor/live") return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
      feeds.push(init!.signal!);
      return new Response(new ReadableStream({ start: () => {} }), { status: 200, headers: { "content-type": "text/event-stream" } });
    }),
  );
  ({ holdAppsLive } = await import("./index"));
}, 30_000);

afterAll(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  feeds = [];
});

const event = (type: "pagehide" | "pageshow", persisted: boolean) => win.dispatchEvent(Object.assign(new Event(type), { persisted }));

describe("the live apps feed and the back/forward cache", () => {
  it("a page kept in the cache lets the feed go, an unload leaves it to the browser, and shown again it opens anew", async () => {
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
    const release = holdAppsLive();
    await vi.waitFor(() => expect(feeds).toHaveLength(1));
    event("pagehide", true);
    release();
    event("pageshow", true);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(feeds).toHaveLength(1);
  });
});

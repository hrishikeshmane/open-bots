/**
 * A browser's launcher key changes while the page is open (the first visit after an upgrade swaps
 * the old shared key for this browser's own; a pairing in another tab saves a new one): what
 * already follows the launcher's stream (the rooms list, handoffs, apps) goes on with the key
 * saved now, without a reload. Before, it kept the first key's hub, which the launcher refused
 * (401) for the rest of the visit: no group chats in the sidebar until a reload.
 */
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("./activeEnvironment", () => ({ readActiveEnvironmentPreference: () => "env", subscribeActiveEnvironment: () => () => {} }));
vi.mock("./keptData", () => ({ forgetKept: () => {} }));
vi.mock("./runtimeConfig", () => ({ remoteConfig: () => null, runtimeConfigReady: Promise.resolve() }));
// The launcher proves itself first (launcherGate.ts, tested on its own).
vi.mock("@open-bots/bot-kit/control", async (actual) => ({ ...(await actual<typeof import("@open-bots/bot-kit/control")>()), askServerPort: async () => ({ answer: "yes", since: null }) }));
vi.mock("../lib/bots/directorySnapshot", () => ({ dropDirectorySnapshot: () => {} }));

const store = new Map<string, string>();
Object.assign(globalThis, {
  window: {
    location: { origin: "http://127.0.0.1:5174", hostname: "127.0.0.1" },
    localStorage: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value), removeItem: (key: string) => void store.delete(key) },
    addEventListener: () => {},
    removeEventListener: () => {},
  },
  document: { visibilityState: "visible", addEventListener: () => {}, removeEventListener: () => {} },
});

const { setLauncherControl } = await import("./control");
const { followTopic } = await import("./launcherEvents");

// Each test its own launcher URL: a hub lives as long as the page (module).
let port = 4790;
const nextUrl = () => `http://127.0.0.1:${(port += 1)}`;
const OLD = "old-shared";
const OWN = "obb_brw_0123456789abcdef.secret";
const ROOMS = { rooms: [{ slug: "launch-crew" }], max: 20, maxBots: 6 };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A launcher that takes only `OWN`: its stream opens with a snapshot of the rooms, and so does every GET with it. */
function launcher() {
  const bearers: Array<string> = [];
  const fetchStub = vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = new globalThis.URL(String(input));
    const bearer = String(new Headers(init?.headers).get("authorization") ?? "").replace(/^Bearer /u, "");
    bearers.push(`${url.pathname} ${bearer === OWN ? "own" : bearer}`);
    if (bearer !== OWN) return json(401, { error: "Sign in again." });
    if (url.pathname === "/v1/stream") {
      const snapshot = new TextEncoder().encode(`event: snapshot\ndata: ${JSON.stringify({ seq: 1, topics: { "/v1/rooms": { ok: true, value: ROOMS } } })}\n\n`);
      return new Response(new ReadableStream<Uint8Array>({ start: (controller) => controller.enqueue(snapshot) }), { status: 200, headers: { "content-type": "text/event-stream" } });
    }
    return json(200, ROOMS);
  });
  vi.stubGlobal("fetch", fetchStub);
  return { bearers };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  store.clear();
});

describe("a store following a topic when this browser's launcher key changes", () => {
  it("goes on with the key saved now: the old key's refusal is not the last word", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const stub = launcher();
    const URL = nextUrl();
    setLauncherControl("env", { url: URL, token: OLD });
    const seen: Array<unknown> = [];
    const fallback = vi.fn();
    // The rooms list starts with the key the page loaded with.
    const follow = followTopic("/v1/rooms", (result) => seen.push(result), fallback, { environmentId: "env", url: URL, token: OLD, device: false });
    await vi.advanceTimersByTimeAsync(100);
    await vi.waitFor(() => expect(seen.at(-1)).toMatchObject({ ok: false, status: 401 }));
    // The upgrade saves this browser's own key (connection/control.ts upgradeLauncherToken).
    setLauncherControl("env", { url: URL, token: OWN });
    await vi.advanceTimersByTimeAsync(31_000);
    await vi.waitFor(() => expect(seen.at(-1)).toEqual({ ok: true, value: ROOMS }));
    expect(stub.bearers).toContain("/v1/stream own");
    expect(fallback).not.toHaveBeenCalled();
    follow.stop();
  });

  it("never sends another launcher's key: a key saved for a different launcher URL is not used", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const stub = launcher();
    const URL = nextUrl();
    setLauncherControl("env", { url: nextUrl(), token: OWN });
    const seen: Array<unknown> = [];
    const follow = followTopic("/v1/rooms", (result) => seen.push(result), () => {}, { environmentId: "env", url: URL, token: OLD, device: false });
    await vi.advanceTimersByTimeAsync(31_000);
    expect(stub.bearers.length).toBeGreaterThan(0);
    expect(stub.bearers.every((line) => line.endsWith(` ${OLD}`))).toBe(true);
    expect(seen.at(-1)).toMatchObject({ ok: false, status: 401 });
    follow.stop();
  });
});

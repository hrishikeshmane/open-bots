import { describe, expect, it } from "vite-plus/test";

import { makeControlClient, normalizeComputerInfo } from "./index.ts";

function fakeFetch(respond: (url: string, init: RequestInit) => Response) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetch = (async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    return respond(url, init);
  }) as unknown as typeof globalThis.fetch;
  return { calls, fetch };
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("the computer's client", () => {
  it("reads the status defensively and never keeps a token it was sent", async () => {
    const { calls, fetch } = fakeFetch(() =>
      json(200, { enabled: true, running: true, site: "shop.example", controller: "someone", signedIn: ["a.test", 3], pending: [{ summary: "Open a.test?", token: "cu_x" }], steps: [{ ts: 1, text: "Clicked", shot: "t.jpg" }] }),
    );
    const client = makeControlClient({ url: "http://127.0.0.1:4779", token: "tok", fetch });
    const result = await client.computer.status("scout");
    expect(calls[0]?.url).toBe("http://127.0.0.1:4779/v1/bots/scout/computer");
    expect(result.ok && result.value.controller).toBe("unclaimed");
    expect(result.ok && result.value.signedIn).toEqual(["a.test"]);
    expect(result.ok && JSON.stringify(result.value)).not.toContain("cu_x");
    expect(result.ok && result.value.steps[0]?.shot).toBe("t.jpg");
    expect(normalizeComputerInfo(null).enabled).toBe(false);
  });

  it("long-polls frames: the JPEG and its headers, null on 204, the launcher's refusal", async () => {
    let answer: Response = new Response(new Uint8Array([0xff, 0xd8]), { headers: { "content-type": "image/jpeg", "x-frame-seq": "7", "x-frame-width": "1280", "x-frame-height": "800", "x-controller": "you" } });
    const { calls, fetch } = fakeFetch(() => answer);
    const client = makeControlClient({ url: "http://127.0.0.1:4779", token: "tok", fetch });
    const controller = new AbortController();
    const frame = await client.computer.frame("scout", 6, { signal: controller.signal });
    expect(calls[0]?.url).toBe("http://127.0.0.1:4779/v1/bots/scout/computer/frame?after=6");
    expect(calls[0]?.init.signal).toBe(controller.signal);
    expect(frame.ok && frame.value).toEqual({ seq: 7, width: 1280, height: 800, controller: "you", jpeg: new Uint8Array([0xff, 0xd8]) });
    answer = new Response(null, { status: 204 });
    expect(await client.computer.frame("scout", 7)).toEqual({ ok: true, value: null });
    answer = json(409, { error: "The computer is off for this Bot.", code: "off" });
    const off = await client.computer.frame("scout", 7);
    expect(!off.ok && off.code).toBe("off");
  });

  it("an unreachable launcher reads as status 0", async () => {
    const fetch = (async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof globalThis.fetch;
    const client = makeControlClient({ url: "http://127.0.0.1:4779", token: "tok", fetch });
    const result = await client.computer.frame("scout", -1);
    expect(!result.ok && result.status).toBe(0);
  });

  it("input, On/Off, a screenshot and Sign out go to their routes", async () => {
    const { calls, fetch } = fakeFetch((url, init) => (url.includes("/shots/") ? new Response(new Uint8Array([1]), { headers: { "content-type": "image/jpeg" } }) : json(200, init.method === "POST" ? { controller: "you" } : init.method === "DELETE" ? { signedIn: [] } : { enabled: false })));
    const client = makeControlClient({ url: "http://127.0.0.1:4779", token: "tok", fetch });
    expect(await client.computer.input("scout", { type: "takeControl" })).toEqual({ ok: true, value: { controller: "you" }, etag: null });
    await client.computer.setEnabled("scout", false);
    const shot = await client.computer.shot("scout", "toolu_1.jpg");
    expect(shot.ok && [...shot.value]).toEqual([1]);
    await client.computer.signOut("scout");
    expect(calls.map((call) => [call.init.method, call.url.replace("http://127.0.0.1:4779", ""), call.init.body ?? null])).toEqual([
      ["POST", "/v1/bots/scout/computer/input", JSON.stringify({ type: "takeControl" })],
      ["PUT", "/v1/bots/scout/computer", JSON.stringify({ enabled: false })],
      ["GET", "/v1/bots/scout/computer/shots/toolu_1.jpg", null],
      ["DELETE", "/v1/bots/scout/computer/profile", null],
    ]);
  });
});

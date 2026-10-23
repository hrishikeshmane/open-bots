import { describe, expect, it } from "vite-plus/test";

import { makeControlClient, normalizeChannelHeld, normalizeChannelsList, normalizeChannelSessionResult, normalizeSlackView } from "./index.ts";

function fakeFetch(respond: (url: string, init: RequestInit) => Response) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetch = (async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    return respond(url, init);
  }) as unknown as typeof globalThis.fetch;
  return { calls, fetch };
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const BASE = "http://127.0.0.1:4779";
const route = (call: { url: string; init: RequestInit }) => `${call.init.method} ${call.url.replace(BASE, "")}`;

const VIEW = {
  surface: "slack",
  connected: true,
  enabled: true,
  profile: "locked-down",
  tokens: { app: "xapp-…3f9a", bot: "xoxb-…77c1", teamId: "T01", teamName: "Acme", botUserId: "U0BOT", appId: "A01" },
  bot: { botId: "research-analyst", name: "Research Analyst" },
  principal: { userId: "U04ABCDK2", teamId: "T01", teamName: "Acme", convId: "D01", pairedAt: "2026-10-22T09:00:00.000Z" },
  pairing: { state: "none", expiresAt: null, attemptsLeft: null, candidate: null },
  session: { armed: false, reason: "idle", armedAt: null, lastActiveAt: null, expiresAt: null, limits: { idleMs: 900_000, maxMs: 7_200_000, never: false }, held: 2 },
  notify: { all: false, privacy: "title-only" },
  disclaimer: true,
  transitAccepted: true,
  gateway: { state: "running", detail: null, since: "2026-10-22T09:00:00.000Z", other: null },
  chat: { botId: "research-analyst", threadId: "thread-slack" },
  counts: { dropped: 1, delivered: 4, repliedToday: 3 },
  problems: [],
};

describe("control client: channels", () => {
  it("calls every channels route with its method, path and body", async () => {
    const { calls, fetch } = fakeFetch((url, init) => {
      if (url.endsWith("/v1/channels")) return json(200, { surfaces: [VIEW], whatsapp: { available: false, reason: "No." } });
      if (url.includes("/manifest")) return json(200, { profile: "full", manifest: {}, json: "{}", createUrl: "https://api.slack.com/apps?new_app=1" });
      if (url.endsWith("/pairing") && init.method === "POST") return json(200, { code: "123456", expiresAt: "2026-10-22T09:10:00.000Z" });
      if (url.endsWith("/pairing") && init.method === "GET") return json(200, { ...VIEW.pairing, state: "open", code: "123456" });
      if (url.endsWith("/session")) return json(200, { armed: true, released: 2, discarded: 0 });
      if (url.includes("/held")) return json(200, { messages: [{ key: "h1", text: "summarize my inbox", at: "2026-10-22T09:02:00.000Z" }], defaultChoice: "discard" });
      if (url.endsWith("/test")) return json(200, { queued: true });
      if (url.endsWith("/v1/channels/slack") && init.method === "DELETE") return json(200, { revoked: "ok", wiped: ["tokens"], steps: ["Slack: App-Level Tokens › delete"] });
      if (url.includes("/messages")) return json(200, { threadId: "thread-slack", messages: [{ messageId: "m1", text: "hi", at: "2026-10-22T09:01:00.000Z" }] });
      return json(200, VIEW);
    });
    const client = makeControlClient({ url: BASE, token: "tok", fetch });
    const list = await client.channels.list();
    expect(list.ok && list.value.surfaces[0]?.bot?.name).toBe("Research Analyst");
    await client.channels.manifest("full", "Research Analyst");
    await client.channels.manifest("locked-down");
    await client.channels.saveTokens("slack", { appToken: "xapp-1", botToken: "xoxb-1" });
    await client.channels.update("slack", { enabled: false, notify: { privacy: "summary" } });
    const code = await client.channels.startPairing("slack");
    expect(code.ok && code.value.code).toBe("123456");
    const pairing = await client.channels.pairing("slack");
    expect(pairing.ok && pairing.value).toMatchObject({ state: "open", code: "123456" });
    await client.channels.confirmPairing("slack", "U04ABCDK2");
    await client.channels.cancelPairing("slack");
    const armed = await client.channels.arm("slack");
    expect(armed.ok && armed.value.released).toBe(2);
    await client.channels.arm("slack", "s.abc");
    const held = await client.channels.held("slack");
    expect(held.ok && held.value).toEqual({ messages: [{ key: "h1", text: "summarize my inbox", at: "2026-10-22T09:02:00.000Z" }], defaultChoice: "discard" });
    await client.channels.held("slack", "s.a+b/c");
    await client.channels.arm("slack", "s.abc", "send");
    await client.channels.arm("slack", undefined, "discard");
    await client.channels.test("slack");
    await client.channels.takeover("slack");
    const gone = await client.channels.disconnect("slack");
    expect(gone.ok && gone.value.steps).toEqual(["Slack: App-Level Tokens › delete"]);
    const messages = await client.channels.messages("slack", "research analyst");
    expect(messages.ok && messages.value.messages).toEqual([{ messageId: "m1", text: "hi", at: "2026-10-22T09:01:00.000Z" }]);

    expect(calls.map(route)).toEqual([
      "GET /v1/channels",
      "GET /v1/channels/slack/manifest?profile=full&name=Research+Analyst",
      "GET /v1/channels/slack/manifest?profile=locked-down",
      "PUT /v1/channels/slack/tokens",
      "PUT /v1/channels/slack",
      "POST /v1/channels/slack/pairing",
      "GET /v1/channels/slack/pairing",
      "POST /v1/channels/slack/pairing/confirm",
      "DELETE /v1/channels/slack/pairing",
      "POST /v1/channels/slack/session",
      "POST /v1/channels/slack/session",
      "GET /v1/channels/slack/held",
      "GET /v1/channels/slack/held?link=s.a%2Bb%2Fc",
      "POST /v1/channels/slack/session",
      "POST /v1/channels/slack/session",
      "POST /v1/channels/slack/test",
      "POST /v1/channels/slack/takeover",
      "DELETE /v1/channels/slack",
      "GET /v1/channels/slack/messages?bot=research%20analyst",
    ]);
    const body = (index: number) => calls[index]?.init.body;
    expect(body(3)).toBe(JSON.stringify({ appToken: "xapp-1", botToken: "xoxb-1" }));
    expect(body(4)).toBe(JSON.stringify({ enabled: false, notify: { privacy: "summary" } }));
    expect(body(7)).toBe(JSON.stringify({ userId: "U04ABCDK2" }));
    // Continue on the computer sends no link; the continue page sends the one it read.
    expect(body(9)).toBe("{}");
    expect(body(10)).toBe(JSON.stringify({ link: "s.abc" }));
    // The held choice rides with Continue, with or without a link.
    expect(body(13)).toBe(JSON.stringify({ link: "s.abc", held: "send" }));
    expect(body(14)).toBe(JSON.stringify({ held: "discard" }));
    expect((calls[0]?.init.headers as Record<string, string>).authorization).toBe("Bearer tok");
  });

  it("keeps the launcher's refusal code (a bad token, a used link)", async () => {
    const { fetch } = fakeFetch((url) =>
      url.endsWith("/tokens") ? json(422, { error: "That app-level token didn't work.", code: "bad_app_token" }) : json(400, { error: "bad link", code: "bad_link" }),
    );
    const client = makeControlClient({ url: BASE, token: "tok", fetch });
    expect(await client.channels.saveTokens("slack", { appToken: "x", botToken: "y" })).toMatchObject({ ok: false, status: 422, code: "bad_app_token" });
    expect(await client.channels.arm("slack", "s.used")).toMatchObject({ ok: false, status: 400, code: "bad_link" });
  });

  it("reads a partial answer as off, never throws", () => {
    const view = normalizeSlackView({ surface: "slack" });
    expect(view).toMatchObject({ connected: false, enabled: false, profile: "locked-down", tokens: null, bot: null, principal: null, chat: null, problems: [] });
    expect(view.pairing.state).toBe("none");
    expect(view.session.limits).toEqual({ idleMs: 900_000, maxMs: 7_200_000, never: false });
    expect(view.notify.privacy).toBe("title-only");
    expect(normalizeSlackView({ ...VIEW, session: { ...VIEW.session, reason: "bogus" }, gateway: { state: "weird" } })).toMatchObject({ session: { reason: null }, gateway: { state: "off" } });
    // A candidate from a workspace OpenBots doesn't know comes without a name.
    expect(normalizeSlackView({ ...VIEW, pairing: { state: "candidate", candidate: { userId: "U9", teamId: "T9" } } }).pairing.candidate).toEqual({ userId: "U9", teamId: "T9", teamName: null });
    const list = normalizeChannelsList({ surfaces: [VIEW, { surface: "telegram" }, null] });
    expect(list.surfaces).toHaveLength(1);
    expect(list.whatsapp.available).toBe(false);
  });

  it("reads the held messages and Continue's answer defensively", () => {
    expect(normalizeChannelHeld({})).toEqual({ messages: [], defaultChoice: "ask" });
    expect(normalizeChannelHeld({ messages: [{ text: "hi" }, { key: 3 }, null], defaultChoice: "discard" })).toEqual({ messages: [{ key: "0", text: "hi", at: "" }], defaultChoice: "discard" });
    expect(normalizeChannelSessionResult({ armed: true, released: 1 })).toEqual({ armed: true, released: 1, discarded: 0 });
  });
});

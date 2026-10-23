import { describe, expect, it } from "vite-plus/test";

import { makeControlClient, normalizeChannelHeld, normalizeChannelPairingCode, normalizeChannelsList, normalizeChannelSessionResult, normalizeChannelView, normalizeSlackView, normalizeTelegramView } from "./index.ts";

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

const TELEGRAM = {
  ...VIEW,
  surface: "telegram",
  profile: "full",
  tokens: { bot: "7000000001:…abcd", botId: "7000000001", username: "@ana_helper_bot", botName: "Ana" },
  bot: { botId: "ana", name: "Ana" },
  reachable: [{ botId: "scout", name: "Scout" }],
  active: { botId: "scout", name: "Scout" },
  principal: { userId: "424242", teamId: "7000000001", teamName: null, convId: "424242", pairedAt: "2026-10-22T09:00:00.000Z", userName: "@the_owner" },
  chat: { botId: "ana", threadId: "thread-tg-ana" },
  chats: [
    { botId: "ana", threadId: "thread-tg-ana" },
    { botId: "scout", threadId: "thread-tg-scout" },
  ],
  files: false,
  startLink: "https://t.me/ana_helper_bot",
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
    expect(list.ok && list.value.surfaces[0]?.bot).toEqual({ botId: "research-analyst", name: "Research Analyst", gone: false });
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
    expect(held.ok && held.value).toEqual({ messages: [{ key: "h1", text: "summarize my inbox", at: "2026-10-22T09:02:00.000Z", waitingFor: "session", files: [] }], defaultChoice: "discard" });
    await client.channels.held("slack", "s.a+b/c");
    await client.channels.arm("slack", "s.abc", "send");
    await client.channels.arm("slack", undefined, "discard", ["h1"]);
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
    // Only the keys the owner was shown move (sec2: a message held since stays listed).
    expect(body(14)).toBe(JSON.stringify({ held: "discard", keys: ["h1"] }));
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
    expect(normalizeSlackView({ ...VIEW, bot: { botId: "bo", name: "Bo", gone: true } }).bot).toEqual({ botId: "bo", name: "Bo", gone: true });
    expect(view.session.limits).toEqual({ idleMs: 900_000, maxMs: 7_200_000, never: false });
    expect(view.notify.privacy).toBe("title-only");
    expect(normalizeSlackView({ ...VIEW, session: { ...VIEW.session, reason: "bogus" }, gateway: { state: "weird" } })).toMatchObject({ session: { reason: null }, gateway: { state: "off" } });
    // A candidate from a workspace OpenBots doesn't know comes without a name.
    expect(normalizeSlackView({ ...VIEW, pairing: { state: "candidate", candidate: { userId: "U9", teamId: "T9" } } }).pairing.candidate).toEqual({ userId: "U9", teamId: "T9", teamName: null });
    const list = normalizeChannelsList({ surfaces: [VIEW, { surface: "telegram" }, { surface: "discord" }, null] });
    expect(list.surfaces.map((surface) => surface.surface)).toEqual(["slack", "telegram"]);
    // An M1 launcher sends no router fields and only `chat`: no other Bots, and that one chat.
    expect(normalizeSlackView(VIEW)).toMatchObject({ reachable: [], active: null, chats: [{ botId: "research-analyst", threadId: "thread-slack" }] });
    expect(list.whatsapp.available).toBe(false);
  });

  it("reads the held messages and Continue's answer defensively", () => {
    expect(normalizeChannelHeld({})).toEqual({ messages: [], defaultChoice: "ask" });
    expect(normalizeChannelHeld({ messages: [{ text: "hi" }, { key: 3 }, null], defaultChoice: "discard" })).toEqual({ messages: [{ key: "0", text: "hi", at: "", waitingFor: "session", files: [] }], defaultChoice: "discard" });
    expect(normalizeChannelHeld({ messages: [{ text: "x", files: ["a.pdf", { name: "b.png", type: "image/png" }, { nope: 1 }] }] }).messages[0]?.files).toEqual([{ name: "a.pdf", type: null }, { name: "b.png", type: "image/png" }]);
    expect(normalizeChannelHeld({ messages: [{ key: "k", text: "hi", waitingFor: "bot" }] }).messages[0]?.waitingFor).toBe("bot");
    // A deleted switched-to Bot's: whose they were and who they go to (QA M2 P3-3).
    expect(normalizeChannelHeld({ messages: [{ key: "k", text: "hi", waitingFor: "left", leftBot: "Ben", nextBot: "Ana" }] }).messages[0]).toMatchObject({ waitingFor: "left", leftBot: "Ben", nextBot: "Ana" });
    expect(normalizeChannelSessionResult({ armed: true, released: 1 })).toEqual({ armed: true, released: 1, discarded: 0, remaining: 0 });
  });

  it("reads Telegram's view: one profile, its token's fingerprint, files, the start link, the router", () => {
    const view = normalizeTelegramView(TELEGRAM);
    expect(view).toMatchObject({
      surface: "telegram",
      profile: "full",
      tokens: { bot: "7000000001:…abcd", botId: "7000000001", username: "@ana_helper_bot", botName: "Ana" },
      files: false,
      startLink: "https://t.me/ana_helper_bot",
      reachable: [{ botId: "scout", name: "Scout" }],
      active: { botId: "scout", name: "Scout" },
      principal: { userId: "424242", userName: "@the_owner" },
      chats: [
        { botId: "ana", threadId: "thread-tg-ana" },
        { botId: "scout", threadId: "thread-tg-scout" },
      ],
    });
    expect(normalizeTelegramView({ ...TELEGRAM, files: true }).files).toBe(true);
    // Only a t.me link is a start link.
    expect(normalizeTelegramView({ ...TELEGRAM, startLink: "https://evil.example/ana" }).startLink).toBeNull();
    expect(normalizeTelegramView({ surface: "telegram" })).toMatchObject({ connected: false, tokens: null, files: false, startLink: null, reachable: [], active: null, chats: [] });
    expect(normalizeTelegramView({ ...TELEGRAM, pairing: { state: "candidate", candidate: { userId: "424242", teamId: "7000000001", userName: "@the_owner" } } }).pairing.candidate).toEqual({ userId: "424242", teamId: "7000000001", teamName: null, userName: "@the_owner" });
    expect(normalizeChannelView("telegram", TELEGRAM).surface).toBe("telegram");
    expect(normalizeChannelView("slack", VIEW).surface).toBe("slack");
    expect(normalizeChannelPairingCode({ code: "482913", expiresAt: "x", startLink: "https://t.me/ana_helper_bot?start=482913" })).toEqual({ code: "482913", expiresAt: "x", startLink: "https://t.me/ana_helper_bot?start=482913" });
    expect(normalizeChannelPairingCode({ code: "482913", expiresAt: "x", startLink: "tg://nope" })).toEqual({ code: "482913", expiresAt: "x" });
  });

  it("calls Telegram's routes: one token, reachable, files, the pairing link", async () => {
    const { calls, fetch } = fakeFetch((url, init) => {
      if (url.endsWith("/pairing") && init.method === "POST") return json(200, { code: "482913", expiresAt: "2026-10-22T09:10:00.000Z", startLink: "https://t.me/ana_helper_bot?start=482913" });
      if (url.endsWith("/v1/channels/telegram") && init.method === "DELETE") return json(200, { revoked: "skipped", wiped: ["token"], steps: ["Open @BotFather", "Send /revoke"] });
      return json(200, TELEGRAM);
    });
    const client = makeControlClient({ url: BASE, token: "tok", fetch });
    const saved = await client.channels.saveTokens("telegram", { botToken: "7000000001:AAAA" });
    expect(saved.ok && saved.value.surface).toBe("telegram");
    expect(saved.ok && saved.value.tokens?.username).toBe("@ana_helper_bot");
    const updated = await client.channels.update("telegram", { reachable: ["scout"], files: true });
    expect(updated.ok && updated.value.startLink).toBe("https://t.me/ana_helper_bot");
    const code = await client.channels.startPairing("telegram");
    expect(code.ok && code.value.startLink).toBe("https://t.me/ana_helper_bot?start=482913");
    const confirmed = await client.channels.confirmPairing("telegram", "424242");
    expect(confirmed.ok && confirmed.value.surface).toBe("telegram");
    const gone = await client.channels.disconnect("telegram");
    expect(gone.ok && gone.value).toMatchObject({ revoked: "skipped", steps: ["Open @BotFather", "Send /revoke"] });
    expect(calls.map(route)).toEqual(["PUT /v1/channels/telegram/tokens", "PUT /v1/channels/telegram", "POST /v1/channels/telegram/pairing", "POST /v1/channels/telegram/pairing/confirm", "DELETE /v1/channels/telegram"]);
    expect(calls[0]?.init.body).toBe(JSON.stringify({ botToken: "7000000001:AAAA" }));
    expect(calls[1]?.init.body).toBe(JSON.stringify({ reachable: ["scout"], files: true }));
  });
});

import { describe, expect, it } from "vite-plus/test";

import { composeWebPush, encodeWebPush, isPushPath, MAX_PAYLOAD_BYTES, modelPausedCandidate, needsYouCount, webPushTestPayload, type PushCandidate, type PushItem, type PushThread } from "./index.ts";

const NOW = Date.parse("2026-10-16T09:14:03.000Z");
const AT = "2026-10-16T09:14:03.000Z";
const item = (slug: string, name: string, event: PushCandidate, extra: Partial<PushItem> = {}): PushItem => ({ slug, name, event, ...extra });
const ask = (id: string, at = NOW): PushCandidate => ({ kind: "needs-you", key: `request:${id}`, threadId: "t", requestId: id, requestKind: "command", at });
const done = (id: string): PushCandidate => ({ kind: "run-done", key: `run:${id}`, threadId: "t", runId: id, at: NOW });

describe("composeWebPush", () => {
  it("one Bot that needs you: composePush's words, its chat at the card, its own tag, renotify", () => {
    const payload = composeWebPush([item("chief-of-staff", "Chief of Staff", ask("req_9f3a"), { detail: "Wants to send an email" })], { privacy: "summary", badge: 2, at: AT });
    expect(payload).toEqual({
      v: 1,
      kind: "needs-you",
      title: "Chief of Staff needs you",
      body: "Wants to send an email",
      tag: "bot:chief-of-staff",
      path: "/bots/chief-of-staff?card=req_9f3a",
      badge: 2,
      at: AT,
      renotify: true,
      name: "Chief of Staff",
    });
    expect(isPushPath(payload.path)).toBe(true);
  });

  it("a Bot whose hand-made folder is named like a page (\"new\") opens at its ~ address, never the page", () => {
    const payload = composeWebPush([item("new", "New", ask("r1"))], { privacy: "summary", badge: 1, at: AT });
    expect(payload.path).toBe("/bots/~new?card=r1");
    expect(isPushPath(payload.path)).toBe(true);
  });

  it("title only: 'OpenBots' with the headline as the body, no detail anywhere", () => {
    const payload = composeWebPush([item("chief-of-staff", "Chief of Staff", ask("r1"), { detail: "Wants to send an email" })], { privacy: "title-only", badge: 1, at: AT });
    expect(payload).toMatchObject({ title: "OpenBots", body: "Chief of Staff needs you" });
    expect(JSON.stringify(payload)).not.toContain("email");
  });

  it("reply ready and routines open the chat without a card; several Bots open home under one tag", () => {
    expect(composeWebPush([item("brief", "Brief", done("a"), { run: { kind: "replied" } })], { privacy: "summary", badge: 0, at: AT })).toMatchObject({ kind: "replied", title: "Brief replied", path: "/bots/brief", renotify: false });
    expect(composeWebPush([item("brief", "Brief", done("a"), { routine: { title: "Morning brief" } })], { privacy: "summary", badge: 0, at: AT })).toMatchObject({ kind: "routine", path: "/bots/brief" });
    const several = composeWebPush([item("a", "Alpha", ask("r1")), item("b", "Beta", ask("r2"))], { privacy: "summary", badge: 2, at: AT });
    expect(several).toMatchObject({ kind: "summary", title: "2 Bots need you", tag: "bots", path: "/", name: null, renotify: true });
  });

  it("a request id that doesn't fit a path, or a slug that isn't one, never makes a path", () => {
    expect(composeWebPush([item("brief", "Brief", ask("../../evil?x=1#y"))], { privacy: "summary", badge: 1, at: AT }).path).toBe("/bots/brief?card=..%2F..%2Fevil%3Fx%3D1%23y");
    expect(isPushPath("/bots/brief?card=..%2F..%2Fevil%3Fx%3D1%23y")).toBe(true);
    expect(composeWebPush([item("Bad Slug/..", "X", ask("r1"))], { privacy: "summary", badge: 1, at: AT }).path).toBe("/");
  });

  it("a side chat's push opens that chat (docs/hld/side-chats.md); never a dot segment", () => {
    const side = composeWebPush([item("brief", "Brief", ask("r1"), { chat: "8c1f-thread" })], { privacy: "summary", badge: 1, at: AT });
    expect(side.path).toBe("/bots/brief/chats/8c1f-thread?card=r1");
    expect(isPushPath(side.path)).toBe(true);
    // A routine run's chat (the server's id): a clean segment, no thread%3A (QA pass 2, B8).
    const run = composeWebPush([item("brief", "Brief", ask("r1"), { chat: "thread:project:p1:t1" })], { privacy: "summary", badge: 1, at: AT });
    expect(run.path).toBe("/bots/brief/chats/~project~p1~t1?card=r1");
    expect(isPushPath(run.path)).toBe(true);
    // Two chats of one Bot in a batch: the chat the headline is about, at its card.
    expect(composeWebPush([item("brief", "Brief", ask("r1", NOW - 1000), { chat: "a1" }), item("brief", "Brief", ask("r2"), { chat: "b2" })], { privacy: "summary", badge: 1, at: AT }).path).toBe("/bots/brief/chats/a1?card=r1");
    expect(composeWebPush([item("brief", "Brief", done("d1"), { chat: "a1" }), item("brief", "Brief", ask("r2"))], { privacy: "summary", badge: 1, at: AT }).path).toBe("/bots/brief?card=r2");
    for (const path of ["/bots/a/chats/..", "/bots/a/chats/.", "/bots/a/chats/%2e%2e", "/bots/a/chats/%2E", "/bots/a/chats/x%2E%2E", "/bots/a/chats/", "/bots/a/chats/x/y", "/bots/a/chats/x?card=r&y"]) expect(isPushPath(path), path).toBe(false);
    // An id that can't be a path segment falls back to the Bot.
    expect(composeWebPush([item("brief", "Brief", ask("r1"), { chat: "../x" })], { privacy: "summary", badge: 1, at: AT }).path).toBe("/bots/brief?card=r1");
  });

  it("stays under the payload cap with long names and many Bots", () => {
    const name = "N".repeat(300);
    const items = Array.from({ length: 50 }, (_, index) => item(`bot-${index}`, `${name} ${index}`, ask(`r${index}`), { detail: "Wants to send something via ".padEnd(200, "x") }));
    const payload = composeWebPush(items, { privacy: "summary", badge: 50, at: AT });
    expect(encodeWebPush(payload).length).toBeLessThanOrEqual(MAX_PAYLOAD_BYTES);
    expect(Array.from(payload.title).length).toBeLessThanOrEqual(120);
    expect(payload.body.split("\n").length).toBeLessThanOrEqual(4);
    const one = composeWebPush([item("x", name, ask("r"), { detail: "d".repeat(1000) })], { privacy: "summary", badge: 1, at: AT });
    expect(encodeWebPush(one).length).toBeLessThanOrEqual(MAX_PAYLOAD_BYTES);
  });

  it("the test push opens Settings", () => {
    expect(webPushTestPayload({ at: AT })).toMatchObject({ kind: "test", path: "/settings", badge: null, body: "Test push: your Bots can reach this device." });
  });
});

describe("a routine the model guard paused (QA-2 B3 review)", () => {
  it("is a needs-you push to the Bot's home chat, with the model and never the routine's title", () => {
    const candidate = modelPausedCandidate({ botId: "brief", key: "model:task-1:claude-opus-4-1", type: "model-paused", at: AT, model: "claude-opus-4-1", routineId: "task-1" }, NOW);
    expect(candidate).toEqual({ kind: "model-paused", key: "model-pause:brief:model:task-1:claude-opus-4-1", threadId: null, at: NOW, model: "claude-opus-4-1" });
    const payload = composeWebPush([item("brief", "Brief", candidate!)], { privacy: "summary", badge: 1, at: AT });
    expect(payload).toMatchObject({ kind: "needs-you", title: "Brief needs you", body: "A routine is paused: claude-opus-4-1 isn't available on this computer", path: "/bots/brief", renotify: true });
    expect(composeWebPush([item("brief", "Brief", candidate!)], { privacy: "title-only", badge: 1, at: AT }).body).toBe("Brief needs you");
    expect(modelPausedCandidate({ botId: "brief", key: "k", type: "paused", model: "m" }, NOW)).toBeNull();
    expect(modelPausedCandidate({ botId: "brief", key: "k", type: "model-paused", model: " " }, NOW)).toBeNull();
  });
});

describe("isPushPath", () => {
  it("accepts home, Settings, a Bot's chat and one card; nothing else", () => {
    for (const ok of ["/", "/settings", "/bots/chief-of-staff", "/bots/a?card=req-1", "/bots/a?card=a%3Ab"]) expect(isPushPath(ok)).toBe(true);
    for (const bad of ["", "//evil.example", "https://evil.example/", "/bots/../settings", "/bots/A", "/bots/a/edit", "/bots/a?card=x&next=//evil", "/bots/a#x", "javascript:alert(1)", "/settings?x", 42, null]) {
      expect(isPushPath(bad)).toBe(false);
    }
  });
});

describe("needsYouCount", () => {
  const thread = (extra: Partial<PushThread>): PushThread => ({ id: "t", status: "idle", latestRunId: null, latestRunCompletedAt: null, lastVisitedAt: null, pendingRuntimeRequest: null, ...extra }) as PushThread;
  it("counts home threads with a pending request", () => {
    const pending = { id: "q", kind: "command", createdAt: AT } as never;
    expect(needsYouCount([thread({}), thread({ pendingRuntimeRequest: pending }), thread({ pendingRuntimeRequest: pending })])).toBe(2);
    expect(needsYouCount([])).toBe(0);
  });
});

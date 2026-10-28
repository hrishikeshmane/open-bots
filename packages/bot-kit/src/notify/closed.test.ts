import { describe, expect, it } from "vite-plus/test";

import { cardClosedLine } from "../channels/ping.ts";
import {
  answeredHere,
  closedPhrase,
  composeClosedPush,
  composeClosedWebPush,
  decodePushLog,
  EMPTY_PUSH_LOG,
  isPushPath,
  prunePushLog,
  recordClosed,
  requestClosure,
  type RequestClosed,
} from "./index.ts";

const AT = "2026-10-28T10:00:00.000Z";
const NOW = Date.parse(AT);
const chat = (requests: ReadonlyArray<Record<string, unknown>>, pending: { approvals?: ReadonlyArray<{ requestId: string }>; questions?: ReadonlyArray<{ requestId: string }> } = {}) =>
  ({ requests, pending: { approvals: pending.approvals ?? [], questions: pending.questions ?? [] } }) as unknown as Parameters<typeof requestClosure>[0];

describe("requestClosure: how a card stopped waiting", () => {
  it("answered: resolved with a decision (Allow, Deny) or a question's answers; by whoever the caller names, else nobody", () => {
    expect(requestClosure(chat([{ id: "r1", kind: "command", status: "resolved", decision: "accept" }]), "r1")).toEqual({ kind: "request-answered", requestId: "r1", answeredFrom: null, how: null });
    expect(requestClosure(chat([{ id: "r1", kind: "command", status: "resolved", decision: "decline" }]), "r1")?.kind).toBe("request-answered");
    expect(requestClosure(chat([{ id: "q1", kind: "user_input", status: "resolved", decision: null }]), "q1")?.kind).toBe("request-answered");
    expect(requestClosure(chat([{ id: "r1", kind: "command", status: "resolved", decision: "accept" }]), "r1", { answeredFrom: "telegram" })?.answeredFrom).toBe("telegram");
  });

  it("stale-request: its run ended with it open (T3 left it pending), a Stop's cancel, a restart, expired", () => {
    expect(requestClosure(chat([{ id: "r1", kind: "file-change", status: "cancelled", decision: null, interruption: "run-ended", leftOpen: true }]), "r1")).toEqual({ kind: "stale-request", requestId: "r1", answeredFrom: null, how: "run-ended" });
    expect(requestClosure(chat([{ id: "r1", kind: "command", status: "resolved", decision: "cancel" }]), "r1")?.how).toBe("cancel");
    expect(requestClosure(chat([{ id: "r1", kind: "command", status: "cancelled", decision: null, interruption: "restart" }]), "r1")?.how).toBe("restart");
    expect(requestClosure(chat([{ id: "r1", kind: "command", status: "expired", decision: null }]), "r1")?.how).toBe("expired");
  });

  it("null while it still waits (pending, or still listed open), or the chat doesn't list it", () => {
    expect(requestClosure(chat([{ id: "r1", kind: "command", status: "pending", decision: null }], { approvals: [{ requestId: "r1" }] }), "r1")).toBeNull();
    expect(requestClosure(chat([{ id: "q1", kind: "user_input", status: "pending", decision: null }], { questions: [{ requestId: "q1" }] }), "q1")).toBeNull();
    expect(requestClosure(chat([{ id: "r1", kind: "command", status: "pending", decision: null }]), "r1")).toBeNull();
    // Not in the chat's window (or no chat): no telling yet.
    expect(requestClosure(chat([]), "r1")).toBeNull();
    expect(requestClosure(null, "r1")).toBeNull();
  });
});

describe("answeredHere and the words", () => {
  const answered = (from: "app" | "slack" | "telegram"): RequestClosed => ({ kind: "request-answered", requestId: "r1", threadId: "t1", answeredFrom: from, how: null });
  const stale: RequestClosed = { kind: "stale-request", requestId: "r1", threadId: "t1", answeredFrom: null, how: "run-ended" };

  it("is true only on the surface that answered (that one stays quiet); push never answers", () => {
    expect(answeredHere(answered("slack"), "slack")).toBe(true);
    expect(answeredHere(answered("app"), "slack")).toBe(false);
    expect(answeredHere(answered("app"), "push")).toBe(false);
    expect(answeredHere(stale, "telegram")).toBe(false);
  });

  it("says where it was answered, or that it no longer waits; never T3 or thread", () => {
    expect(closedPhrase(answered("app"))).toBe("answered in the app");
    expect(closedPhrase(answered("slack"))).toBe("answered from Slack");
    expect(closedPhrase(answered("telegram"))).toBe("answered from Telegram");
    expect(closedPhrase(stale)).toBe("that request is no longer waiting");
    expect(cardClosedLine({ botName: "Ana", event: answered("app") })).toBe("Ana: answered in the app.");
    expect(cardClosedLine({ botName: "Ana", event: stale })).toBe("Ana: that request is no longer waiting.");
  });

  it("composes a quiet replacement push: ntfy at low priority, Web Push under the Bot's tag without renotify, the badge recounted", () => {
    const item = { slug: "chief-of-staff", name: "Chief of Staff", chat: "t-side", event: answered("app") };
    expect(composeClosedPush(item, { privacy: "summary", clickOrigin: "https://box.example" })).toEqual({ title: "Chief of Staff", message: "Answered in the app", priority: 2, tags: ["white_check_mark"], click: "https://box.example/bots/chief-of-staff/chats/t-side" });
    expect(composeClosedPush({ ...item, event: stale }, { privacy: "title-only", clickOrigin: null })).toEqual({ title: null, message: "Chief of Staff: that request is no longer waiting", priority: 2, tags: ["hourglass"], click: null });
    const payload = composeClosedWebPush(item, { privacy: "summary", badge: 0, at: AT });
    expect(payload).toMatchObject({ v: 1, kind: "closed", title: "Chief of Staff", body: "Answered in the app", tag: "bot:chief-of-staff", path: "/bots/chief-of-staff/chats/t-side", badge: 0, renotify: false });
    expect(isPushPath(payload.path)).toBe(true);
    expect(composeClosedWebPush({ ...item, chat: null, event: stale }, { privacy: "title-only", badge: 2, at: AT })).toMatchObject({ title: "OpenBots", body: "Chief of Staff: that request is no longer waiting", path: "/bots/chief-of-staff" });
  });
});

describe("the push log's closed requests (the stale-request ledger)", () => {
  it("records, decodes leniently and forgets after a week", () => {
    let log = recordClosed(EMPTY_PUSH_LOG, { event: "stale-request", requestId: "r1", bot: "ana", threadId: "t1", answeredFrom: null, how: "run-ended", pinged: true }, NOW);
    log = recordClosed(log, { event: "request-answered", requestId: "r2", bot: "ana", threadId: "t1", answeredFrom: "app", how: null, pinged: true }, NOW + 1);
    log = recordClosed(log, { event: "stale-request", requestId: "r1", bot: "ana", threadId: "t1", answeredFrom: null, how: "run-ended", pinged: true }, NOW + 2);
    expect(log.closed.map((entry) => [entry.event, entry.requestId])).toEqual([["stale-request", "r1"], ["request-answered", "r2"]]);
    const decoded = decodePushLog(JSON.parse(JSON.stringify({ ...log, closed: [...log.closed, { event: "other", requestId: "x" }, null] })));
    expect(decoded.closed).toEqual(log.closed);
    expect(decodePushLog({}).closed).toEqual([]);
    expect(prunePushLog(log, NOW + 8 * 86_400_000).closed).toEqual([]);
  });
});

describe("who closed a card (review round 2, required 4)", () => {
  const event = (answeredFrom: RequestClosed["answeredFrom"]): RequestClosed => ({ kind: "request-answered", requestId: "r1", threadId: "t1", answeredFrom, how: null });
  it("says who it was, and only 'answered' when nobody knows", () => {
    expect(closedPhrase(event("away"))).toBe("declined while you were away");
    expect(closedPhrase(event("rule"))).toBe("answered by a rule you saved");
    expect(closedPhrase(event("terminal"))).toBe("answered from the terminal");
    expect(closedPhrase(event(null))).toBe("answered");
    expect(requestClosure(chat([{ id: "r1", kind: "command", status: "resolved", decision: "decline" }]), "r1")?.answeredFrom).toBe(null);
  });
  it("lets no surface stay quiet for an answer it didn't give", () => {
    for (const from of ["away", "rule", "terminal", null] as const) for (const surface of ["app", "slack", "telegram"] as const) expect(answeredHere(event(from), surface)).toBe(false);
  });
});

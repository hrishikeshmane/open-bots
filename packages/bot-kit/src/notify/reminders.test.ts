import { describe, expect, it } from "vite-plus/test";

import { composePush, composeWebPush, dueReminders, reminderKey, REMINDER_DELAYS_MS, seenKey, stillRelevant, type PushItem, type PushThread } from "./index.ts";

const T0_ISO = "2026-10-16T09:14:00.000Z";
const T0 = Date.parse(T0_ISO);
const MIN = 60_000;
const thread = (extra: Partial<PushThread> = {}): PushThread =>
  ({ id: "t", status: "running", latestRunId: "run-1", latestRunCompletedAt: null, lastVisitedAt: null, activityRunStatus: "running", pendingRuntimeRequest: { id: "req-1", kind: "command", createdAt: T0_ISO }, ...extra }) as PushThread;
const none = () => false;

describe("dueReminders", () => {
  it("nothing before 15 minutes; the next one is due then", () => {
    expect(dueReminders(thread(), { now: T0 + 5 * MIN, handled: none })).toEqual({ due: [], stale: [], nextAt: T0 + REMINDER_DELAYS_MS[0] });
  });

  it("the first at 15 minutes, the second at 2 hours, each once", () => {
    const first = dueReminders(thread(), { now: T0 + 15 * MIN, handled: none });
    expect(first.due).toEqual([{ kind: "reminder", key: reminderKey("req-1", 1), threadId: "t", requestId: "req-1", requestKind: "command", at: T0 + 15 * MIN, n: 1, since: T0 }]);
    expect(first.nextAt).toBe(T0 + 120 * MIN);
    const handled = new Set([reminderKey("req-1", 1)]);
    const second = dueReminders(thread(), { now: T0 + 121 * MIN, handled: (key) => handled.has(key) });
    expect(second.due.map((candidate) => candidate.n)).toEqual([2]);
    handled.add(reminderKey("req-1", 2));
    expect(dueReminders(thread(), { now: T0 + 600 * MIN, handled: (key) => handled.has(key) })).toEqual({ due: [], stale: [], nextAt: null });
  });

  it("never once the card was seen, and never without a pending request", () => {
    expect(dueReminders(thread(), { now: T0 + 20 * MIN, handled: (key) => key === seenKey("req-1") })).toEqual({ due: [], stale: [], nextAt: null });
    expect(dueReminders(thread({ pendingRuntimeRequest: null }), { now: T0 + 20 * MIN, handled: none }).due).toEqual([]);
    expect(dueReminders(thread({ pendingRuntimeRequest: { id: "r", kind: "command", createdAt: "garbage" } as never }), { now: T0 + 20 * MIN, handled: none }).due).toEqual([]);
  });

  it("a reminder found long past (the launcher was off) is history; both due at once send only the later", () => {
    expect(dueReminders(thread(), { now: T0 + 50 * MIN, handled: none })).toEqual({ due: [], stale: [reminderKey("req-1", 1)], nextAt: T0 + 120 * MIN });
    const both = dueReminders(thread(), { now: T0 + 30 * MIN, handled: none, delaysMs: [15 * MIN, 25 * MIN] });
    expect(both.due.map((candidate) => candidate.n)).toEqual([2]);
    expect(both.stale).toEqual([reminderKey("req-1", 1)]);
  });

  it("a reminder is still relevant only while its request is the pending one", () => {
    const [candidate] = dueReminders(thread(), { now: T0 + 15 * MIN, handled: none }).due;
    expect(stillRelevant(candidate!, thread())).toBe(true);
    expect(stillRelevant(candidate!, thread({ pendingRuntimeRequest: null }))).toBe(false);
    expect(stillRelevant(candidate!, thread({ pendingRuntimeRequest: { id: "req-2", kind: "command", createdAt: "x" } as never }))).toBe(false);
  });
});

describe("composing a reminder", () => {
  const [event] = dueReminders(thread(), { now: T0 + 15 * MIN, handled: none }).due;
  const item: PushItem = { slug: "chief-of-staff", name: "Chief of Staff", event: event!, detail: "Wants to send an email", since: "9:14 AM" };
  it("says the Bot is still waiting and since when, in the fixed vocabulary", () => {
    expect(composePush([item], { privacy: "summary", clickOrigin: null })).toEqual({ title: "Chief of Staff is still waiting for you", message: "Wants to send an email · waiting since 9:14 AM", priority: 4, tags: ["bell"], click: null });
    expect(composePush([item], { privacy: "title-only", clickOrigin: null }).message).toBe("Chief of Staff is still waiting for you");
  });
  it("the web push opens the card, alerts again, and counts as needing you in a batch", () => {
    expect(composeWebPush([item], { privacy: "summary", badge: 1, at: "x" })).toMatchObject({ kind: "reminder", path: "/bots/chief-of-staff?card=req-1", renotify: true, tag: "bot:chief-of-staff" });
    const other: PushItem = { slug: "ops", name: "Ops", event: { kind: "needs-you", key: "request:r9", threadId: "t2", requestId: "r9", requestKind: "command", at: T0 } };
    expect(composePush([item, other], { privacy: "summary", clickOrigin: null }).title).toBe("2 Bots need you");
  });
});

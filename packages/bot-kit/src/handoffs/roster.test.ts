import { describe, expect, it } from "vite-plus/test";

import type { HandoffRecord, HandoffState } from "./record.ts";
import { botsWaitingOnOwner, handoffTapsOwedIn, rosterHandoffs } from "./roster.ts";

const A = "research-analyst";
const B = "inbox-concierge";
const C = "travel-planner";
const NAMES: Record<string, string> = { [A]: "Research Analyst", [B]: "Inbox Concierge", [C]: "Travel Planner" };
const nameOf = (id: string) => NAMES[id] ?? id;

let serial = 0;
function record(state: HandoffState, overrides: Partial<HandoffRecord> & { from?: string; to?: string } = {}): HandoffRecord {
  serial += 1;
  const at = `2026-10-17T09:${String(serial).padStart(2, "0")}:00.000Z`;
  const { from = A, to = B, ...rest } = overrides;
  return {
    id: `ho_${serial.toString(16).padStart(16, "0")}`,
    key: `handoff:item-${serial}:0`,
    source: { botId: from, identity: "aaaaaaaaaaaa", threadId: `home-${from}`, itemId: `item-${serial}`, index: 0, runId: `run-${serial}` },
    target: { botId: to, identity: "bbbbbbbbbbbb", threadId: `home-${to}` },
    chain: { rootKind: "owner", hop: 1 },
    task: "Draft an email.",
    context: "",
    files: [],
    reply: true,
    removed: 0,
    state,
    reason: null,
    consent: null,
    delivery: null,
    answer: null,
    createdAt: at,
    updatedAt: at,
    ...rest,
  };
}

describe("rosterHandoffs", () => {
  it("says a waiting handoff on its sender's row, and nothing on the receiver's", () => {
    const records = [record("awaiting-owner")];
    expect(rosterHandoffs(records, A, nameOf)).toMatchObject({ waiting: "Waits for you · Handoff to Inbox Concierge", awaiting: null });
    expect(rosterHandoffs(records, B, nameOf)).toBeNull();
  });

  it("says a waiting answer on the row of the Bot that wrote it (where the push opens), and on the sender's, whose card holds Send back (qa-fresh Q-21)", () => {
    const records = [record("answer-awaiting-owner")];
    expect(rosterHandoffs(records, B, nameOf)).toMatchObject({ waiting: "Waits for you · Answer for Research Analyst", awaiting: null });
    expect(rosterHandoffs(records, A, nameOf)).toMatchObject({ waiting: "Waits for you · Answer from Inbox Concierge", awaiting: null });
  });

  it("a card waiting in a handoff's own chat makes the receiver's row need you (v0.5 QA bug 7), and an answer's chat the sender's", () => {
    const delivery = { messageId: "m", attempt: 1, nonce: "n", runId: "r", reservedAt: null, startedAt: null, files: [], withdrawn: [], threadId: "side-b" };
    const working = record("working", { delivery });
    const waits = (id: string) => id === "side-b" || id === "answer-a";
    expect(rosterHandoffs([working], B, nameOf)).toBeNull();
    expect(rosterHandoffs([working], B, nameOf, waits)).toMatchObject({ waiting: "Waits for you · From Research Analyst", awaiting: null });
    // The sender only waits for the answer: the card is the receiver's.
    expect(rosterHandoffs([working], A, nameOf, waits)).toMatchObject({ waiting: null, awaiting: "Waiting for Inbox Concierge's answer" });
    const answered = record("answer-delivered", { delivery, answer: { text: "Done", truncated: false, itemId: "i", runId: "r2", usedApps: [], at: "2026-10-17T10:00:00.000Z", consent: null, delivery: { ...delivery, threadId: "answer-a" } } });
    expect(rosterHandoffs([answered], A, nameOf, waits)?.waiting).toBe("Waits for you · Answer from Inbox Concierge");
    // A tap owed and a card waiting count together.
    expect(rosterHandoffs([working, record("awaiting-owner", { from: B, to: C })], B, nameOf, waits)?.waiting).toBe("Waits for you · 2 handoffs");
  });

  it("waits for an answer only while one is still to come, and only when the handoff asked for one", () => {
    for (const state of ["queued", "working", "answer-queued"] as const) {
      expect(rosterHandoffs([record(state)], A, nameOf)?.awaiting).toBe("Waiting for Inbox Concierge's answer");
    }
    // Arrived, it waits on the owner, not on the other Bot.
    for (const state of ["awaiting-owner", "answer-awaiting-owner", "answer-delivered", "done", "kept", "declined", "refused", "stopped", "expired"] as const) {
      expect(rosterHandoffs([record(state)], A, nameOf)?.awaiting ?? null).toBeNull();
    }
    expect(rosterHandoffs([record("working", { reply: false })], A, nameOf)).toBeNull();
  });

  it("says when what waits on you came: the newest waiting record's last change, never another record's (qa-2 c-10)", () => {
    const old = record("done", { from: B, to: C, updatedAt: "2026-10-17T11:00:00.000Z" });
    const answer = record("answer-awaiting-owner", { updatedAt: "2026-10-17T09:45:00.000Z" });
    expect(rosterHandoffs([old, answer], B, nameOf)?.waitingAt).toBe(Date.parse("2026-10-17T09:45:00.000Z"));
    expect(rosterHandoffs([record("working")], A, nameOf)?.waitingAt ?? null).toBeNull();
  });

  it("counts several taps owed in one chat, and names the oldest answer it waits for", () => {
    const records = [record("working", { to: C }), record("awaiting-owner"), record("answer-awaiting-owner", { from: C, to: A }), record("queued")];
    expect(rosterHandoffs(records, A, nameOf)).toMatchObject({ waiting: "Waits for you · 2 handoffs", awaiting: "Waiting for Travel Planner's answer" });
  });

  it("names an unknown Bot by its id, and ignores records that aren't this Bot's", () => {
    expect(rosterHandoffs([record("awaiting-owner", { to: "ghost" })], A, nameOf)?.waiting).toBe("Waits for you · Handoff to ghost");
    expect(rosterHandoffs([record("awaiting-owner", { from: B, to: C })], A, nameOf)).toBeNull();
    expect(rosterHandoffs([record("awaiting-owner", { to: "ghost" })], A, () => " ")?.waiting).toBe("Waits for you · Handoff to ghost");
  });
});

describe("botsWaitingOnOwner", () => {
  it("is the Bot each open decision counts on, each once", () => {
    const records = [record("awaiting-owner"), record("awaiting-owner"), record("answer-awaiting-owner", { from: A, to: C }), record("working", { from: B, to: C }), record("done", { from: C, to: B })];
    // A for its own handoffs; C for the answer it wrote for A (A's row still says so, but counts it once).
    expect([...botsWaitingOnOwner(records)].sort()).toEqual([A, C]);
    // One decision, one count: an answer counts on the Bot that wrote it (C), not also on B.
    expect([...botsWaitingOnOwner([record("answer-awaiting-owner", { from: B, to: C })])].sort()).toEqual([C]);
    expect(botsWaitingOnOwner([]).size).toBe(0);
  });
});

describe("handoffTapsOwedIn (the chat header's 'Needs you')", () => {
  it("counts the taps a Bot's own chat holds: its handoffs waiting to go, the answers it wrote, the answers back to it", () => {
    const records = [record("awaiting-owner"), record("awaiting-owner"), record("answer-awaiting-owner", { from: C, to: A }), record("working"), record("answer-awaiting-owner", { from: A, to: B })];
    expect(handoffTapsOwedIn(records, A)).toBe(4);
    expect(handoffTapsOwedIn(records, B)).toBe(1);
    expect(handoffTapsOwedIn(records, C)).toBe(1);
    expect(handoffTapsOwedIn([], A)).toBe(0);
  });
});

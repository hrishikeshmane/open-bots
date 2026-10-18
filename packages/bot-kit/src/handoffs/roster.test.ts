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
    expect(rosterHandoffs(records, A, nameOf)).toEqual({ waiting: "Waits for you · Handoff to Inbox Concierge", awaiting: null });
    expect(rosterHandoffs(records, B, nameOf)).toBeNull();
  });

  it("says a waiting answer on the row of the Bot that wrote it (where the push opens), and the sender still waits for it", () => {
    const records = [record("answer-awaiting-owner")];
    expect(rosterHandoffs(records, B, nameOf)).toEqual({ waiting: "Waits for you · Answer for Research Analyst", awaiting: null });
    expect(rosterHandoffs(records, A, nameOf)).toEqual({ waiting: null, awaiting: "Waiting for Inbox Concierge's answer" });
  });

  it("waits for an answer only while one is still to come, and only when the handoff asked for one", () => {
    for (const state of ["queued", "working", "answer-awaiting-owner", "answer-queued"] as const) {
      expect(rosterHandoffs([record(state)], A, nameOf)?.awaiting).toBe("Waiting for Inbox Concierge's answer");
    }
    for (const state of ["awaiting-owner", "answer-delivered", "done", "kept", "declined", "refused", "stopped", "expired"] as const) {
      expect(rosterHandoffs([record(state)], A, nameOf)?.awaiting ?? null).toBeNull();
    }
    expect(rosterHandoffs([record("working", { reply: false })], A, nameOf)).toBeNull();
  });

  it("counts several taps owed in one chat, and names the oldest answer it waits for", () => {
    const records = [record("working", { to: C }), record("awaiting-owner"), record("answer-awaiting-owner", { from: C, to: A }), record("queued")];
    expect(rosterHandoffs(records, A, nameOf)).toEqual({ waiting: "Waits for you · 2 handoffs", awaiting: "Waiting for Travel Planner's answer" });
  });

  it("names an unknown Bot by its id, and ignores records that aren't this Bot's", () => {
    expect(rosterHandoffs([record("awaiting-owner", { to: "ghost" })], A, nameOf)?.waiting).toBe("Waits for you · Handoff to ghost");
    expect(rosterHandoffs([record("awaiting-owner", { from: B, to: C })], A, nameOf)).toBeNull();
    expect(rosterHandoffs([record("awaiting-owner", { to: "ghost" })], A, () => " ")?.waiting).toBe("Waits for you · Handoff to ghost");
  });
});

describe("botsWaitingOnOwner", () => {
  it("is every Bot whose chat holds a tap the owner owes, each once", () => {
    const records = [record("awaiting-owner"), record("awaiting-owner"), record("answer-awaiting-owner", { from: A, to: C }), record("working", { from: B, to: C }), record("done", { from: C, to: B })];
    expect([...botsWaitingOnOwner(records)].sort()).toEqual([A, C]);
    expect(botsWaitingOnOwner([]).size).toBe(0);
  });
});

describe("handoffTapsOwedIn (the chat header's 'Needs you')", () => {
  it("counts the taps a Bot's own chat holds: its handoffs waiting to go, the answers it wrote", () => {
    const records = [record("awaiting-owner"), record("awaiting-owner"), record("answer-awaiting-owner", { from: C, to: A }), record("working"), record("answer-awaiting-owner", { from: A, to: B })];
    expect(handoffTapsOwedIn(records, A)).toBe(3);
    expect(handoffTapsOwedIn(records, B)).toBe(1);
    expect(handoffTapsOwedIn(records, C)).toBe(0);
    expect(handoffTapsOwedIn([], A)).toBe(0);
  });
});

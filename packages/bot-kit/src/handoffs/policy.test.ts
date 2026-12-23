import { describe, expect, it } from "vite-plus/test";

import {
  admitHandoff,
  admitTap,
  BUSY_EXPIRES_MS,
  DEFAULT_HANDOFF_SETTINGS,
  expire,
  HANDOFFS_PAUSED_FOR_ALL,
  handoffView,
  normalizeHandoffSettings,
  onRunFinished,
  PAIR_LOOP,
  receiverBusy,
  RULE_DAILY_DELIVERIES,
  TAP_KEEP_MS,
  TAP_STALE_MS,
} from "./policy.ts";
import { isoAt } from "../chat/format.ts";
import { deliveredMessages, deliveryChats, envelopeRecord, handoffRecordProblem, handoffRunIds, ledgerAttributionOf, normalizeHandoffRecords, type HandoffRecord } from "./record.ts";

const ZONE = "America/New_York";
// 2026-10-16 15:00 in New York.
const NOW = Date.parse("2026-10-16T19:00:00.000Z");
let serial = 0;
function record(overrides: Partial<HandoffRecord> = {}): HandoffRecord {
  serial += 1;
  const at = isoAt(NOW - 60_000);
  return {
    id: `ho_${serial.toString(16).padStart(16, "0")}`,
    key: `handoff:item-${serial}:0`,
    source: { botId: "research-analyst", identity: "aaaaaaaaaaaa", threadId: "thread-a", itemId: `item-${serial}`, index: 0, runId: `run-a-${serial}` },
    target: { botId: "inbox-concierge", identity: "bbbbbbbbbbbb", threadId: "thread-b" },
    chain: { rootKind: "owner", hop: 1 },
    task: "Draft an email.",
    context: "",
    files: [],
    reply: true,
    removed: 0,
    state: "done",
    reason: null,
    consent: { by: "tap", at },
    delivery: null,
    answer: null,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}
const admit = (overrides: Partial<Parameters<typeof admitHandoff>[0]> = {}) =>
  admitHandoff({
    records: [],
    from: "research-analyst",
    to: "inbox-concierge",
    fromName: "Research Analyst",
    toName: "Inbox Concierge",
    root: "owner",
    target: { exists: true, paused: null },
    rule: null,
    settings: DEFAULT_HANDOFF_SETTINGS,
    nowMs: NOW,
    timeZone: ZONE,
    ...overrides,
  });

describe("admitting a block", () => {
  it("waits for the owner by default, and the pair's rule queues an owner-rooted one", () => {
    expect(admit()).toEqual({ state: "awaiting-owner", note: null });
    expect(admit({ rule: { id: "r_1" } })).toEqual({ state: "queued", consent: { by: "rule", ruleId: "r_1" } });
  });

  it("asks for a routine-rooted chain even with a rule (no `all` scope)", () => {
    expect(admit({ root: "routine", rule: { id: "r_1" } })).toMatchObject({ state: "awaiting-owner", note: expect.stringContaining("routine") });
    expect(admit({ root: "routine" })).toMatchObject({ state: "awaiting-owner" });
  });

  it("is depth 1: a block from a handoff or result run is refused, and so is an unattributable run (fail closed)", () => {
    expect(admit({ root: "handoff", rule: { id: "r_1" } })).toMatchObject({ state: "refused", code: "depth", reason: expect.stringContaining("One Bot at a time") });
    expect(admit({ root: "unknown" })).toMatchObject({ state: "refused", code: "unknown-root" });
  });

  it("refuses a missing or paused target with the reason", () => {
    expect(admit({ target: { exists: false, paused: null } })).toMatchObject({ state: "refused", code: "target-missing" });
    expect(admit({ target: { exists: true, paused: "Inbox Concierge reached its cap on automatic work today." } })).toMatchObject({ state: "refused", code: "target-paused", reason: "Inbox Concierge reached its cap on automatic work today." });
  });

  it("allows one open handoff per pair and direction", () => {
    for (const state of ["awaiting-owner", "queued", "working", "answer-awaiting-owner", "answer-queued"] as const) {
      expect(admit({ records: [record({ state })] })).toMatchObject({ state: "refused", code: "open" });
    }
    expect(admit({ records: [record({ state: "answer-delivered" })] })).toMatchObject({ state: "awaiting-owner" });
    // The other direction is its own pair.
    expect(admit({ records: [record({ state: "working", source: { ...record().source, botId: "inbox-concierge" }, target: { ...record().target, botId: "research-analyst" } })] })).toMatchObject({ state: "awaiting-owner" });
  });

  it("counts the daily caps in the owner's day, across midnight", () => {
    const today = (count: number, make: (index: number) => Partial<HandoffRecord>) => Array.from({ length: count }, (_, index) => record(make(index)));
    const settings = normalizeHandoffSettings({ caps: { sentPerBot: 3, receivedPerBot: 3, perPair: 2 } });
    expect(admit({ settings, records: today(2, () => ({})) })).toMatchObject({ state: "refused", code: "pair-cap" });
    expect(admit({ settings, records: today(3, (index) => ({ target: { botId: `other-${index}`, identity: "x", threadId: "t" } })) })).toMatchObject({ state: "refused", code: "sent-cap" });
    expect(admit({ settings, records: today(3, (index) => ({ source: { ...record().source, botId: `other-${index}` } })) })).toMatchObject({ state: "refused", code: "received-cap" });
    // Yesterday in New York (03:00 UTC on the 16th is 23:00 on the 15th there) doesn't count; refused and declined ones never do.
    const lateYesterday = isoAt(Date.parse("2026-10-16T03:30:00.000Z"));
    expect(admit({ settings, records: today(2, () => ({ consent: { by: "tap", at: lateYesterday } })) })).toMatchObject({ state: "awaiting-owner" });
    expect(admit({ settings, records: today(2, () => ({ consent: null, state: "declined" })) })).toMatchObject({ state: "awaiting-owner" });
  });

  it("trips the pair-loop guard at the boundary, for the cooldown", () => {
    const deliveries = (spanMs: number, lastAgoMs: number) =>
      Array.from({ length: PAIR_LOOP.deliveries }, (_, index) => {
        const startedAt = isoAt(NOW - lastAgoMs - spanMs + (spanMs * index) / (PAIR_LOOP.deliveries - 1));
        return record({ consent: { by: "tap", at: "2026-10-01T00:00:00.000Z" }, delivery: { messageId: `m${index}`, attempt: 1, nonce: "a3f9c21e", runId: `r${index}`, reservedAt: startedAt, startedAt, files: [], withdrawn: [] } });
      });
    expect(admit({ records: deliveries(PAIR_LOOP.windowMs, 60_000) })).toMatchObject({ state: "refused", code: "loop", reason: expect.stringContaining("try again in 29 minutes") });
    expect(admit({ records: deliveries(PAIR_LOOP.windowMs + 1, 60_000) })).toMatchObject({ state: "awaiting-owner" });
    expect(admit({ records: deliveries(PAIR_LOOP.windowMs, PAIR_LOOP.cooldownMs) })).toMatchObject({ state: "awaiting-owner" });
  });

  it("lets a rule deliver at most RULE_DAILY_DELIVERIES a day, then asks", () => {
    const ruled = Array.from({ length: RULE_DAILY_DELIVERIES }, (_, index) => record({ consent: { by: "rule", at: isoAt(NOW - 1000), ruleId: "r_1" }, target: { botId: `t${index}`, identity: "x", threadId: "t" } }));
    const settings = normalizeHandoffSettings({ caps: { sentPerBot: 50, perPair: 50, receivedPerBot: 50 } });
    expect(admit({ settings, records: ruled, rule: { id: "r_1" } })).toMatchObject({ state: "awaiting-owner", note: expect.stringContaining("daily limit") });
  });
});

describe("a tap on a waiting card", () => {
  it("checks the caps again now, excluding itself", () => {
    const waiting = record({ state: "awaiting-owner", consent: null });
    const tap = (records: ReadonlyArray<HandoffRecord>) => admitTap({ record: waiting, records: [waiting, ...records], fromName: "A", toName: "B", target: { exists: true, paused: null }, settings: normalizeHandoffSettings({ caps: { perPair: 1 } }), nowMs: NOW, timeZone: ZONE });
    expect(tap([])).toBeNull();
    expect(tap([record()])).toMatchObject({ state: "refused", code: "pair-cap" });
    expect(admitTap({ record: { ...waiting, state: "declined" }, records: [], fromName: "A", toName: "B", target: { exists: true, paused: null }, settings: DEFAULT_HANDOFF_SETTINGS, nowMs: NOW, timeZone: ZONE })).toEqual({ state: "not-waiting" });
    expect(admitTap({ record: { ...waiting, createdAt: isoAt(NOW - TAP_KEEP_MS - 1) }, records: [], fromName: "A", toName: "B", target: { exists: true, paused: null }, settings: DEFAULT_HANDOFF_SETTINGS, nowMs: NOW, timeZone: ZONE })).toEqual({ state: "too-late" });
  });
});

describe("the target's run ends", () => {
  const working = record({ state: "working" });
  const finish = (input: Partial<Parameters<typeof onRunFinished>[1]>, base: HandoffRecord = working) => onRunFinished(base, { status: "completed", reply: { itemId: "reply-1", text: "Here is the draft." }, runId: "run-b", usedApps: [], nowIso: isoAt(NOW), targetName: "Inbox Concierge", ...input });

  it("holds EVERY answer for the owner (Fable r1 change 3), with connector use as copy only", () => {
    expect(finish({})).toMatchObject({ state: "answer-awaiting-owner", answer: { text: "Here is the draft.", truncated: false, usedApps: [], consent: null, delivery: null } });
    expect(finish({ usedApps: ["gmail"] })).toMatchObject({ state: "answer-awaiting-owner", answer: { usedApps: ["gmail"] } });
  });

  it("sends nothing back for no reply asked, NO_REPLY, an empty reply or a failed run; a Stop is stopped", () => {
    expect(finish({}, { ...working, reply: false })).toMatchObject({ state: "done", answer: null });
    expect(finish({ reply: { itemId: "r", text: "NO_REPLY" } })).toMatchObject({ state: "done", answer: null });
    expect(finish({ reply: null })).toMatchObject({ state: "done" });
    expect(finish({ status: "failed" })).toMatchObject({ state: "done", reason: "Inbox Concierge stopped with an error; nothing goes back." });
    expect(finish({ status: "interrupted" })).toMatchObject({ state: "stopped" });
    expect(finish({}, { ...working, state: "queued" }).state).toBe("queued");
  });

  it("says OpenBots restarted when a restart cut it: nobody stopped it", () => {
    for (const status of ["cancelled", "interrupted", "failed"]) expect(finish({ status, restarted: true })).toMatchObject({ state: "done", reason: "OpenBots restarted before Inbox Concierge finished; nothing goes back.", answer: null });
    // An answer that made it out first is still its answer.
    expect(finish({ restarted: true })).toMatchObject({ state: "answer-awaiting-owner" });
  });

  it("says a run on an unavailable model failed for that (fix-codex-modelnotfound follow-up 4)", () => {
    expect(finish({ status: "failed", error: "The model `gpt-6.1-sol` does not exist or you do not have access to it." })).toMatchObject({ state: "done", reason: "Inbox Concierge failed: model not available; nothing goes back." });
    expect(finish({ status: "failed", error: "Disk full" })).toMatchObject({ state: "done", reason: "Inbox Concierge stopped with an error; nothing goes back." });
  });

  it("sends back an answer that ends in NO_REPLY: only a bare token is nothing (review R1)", () => {
    for (const text of ["I'll check the inbox.\n\nNO_REPLY", "You have 2 new emails from Alice.\n\nNO_REPLY", "When nothing's new I answer with just:\n\nNO_REPLY"]) {
      expect(finish({ reply: { itemId: "r", text } }), text).toMatchObject({ state: "answer-awaiting-owner" });
    }
  });
});

describe("expiry", () => {
  it("expires untapped cards after a week, busy targets after six hours, and keeps untapped answers", () => {
    expect(expire(record({ state: "awaiting-owner", consent: null, createdAt: isoAt(NOW - TAP_KEEP_MS - 1) }), NOW).state).toBe("expired");
    expect(expire(record({ state: "awaiting-owner", consent: null, createdAt: isoAt(NOW - TAP_STALE_MS - 1) }), NOW).state).toBe("awaiting-owner");
    expect(expire(record({ state: "queued", consent: { by: "tap", at: isoAt(NOW - BUSY_EXPIRES_MS - 1) } }), NOW)).toMatchObject({ state: "expired", reason: expect.stringContaining("busy") });
    const answer = { text: "a", truncated: false, itemId: "i", runId: "r", usedApps: [], at: isoAt(NOW - TAP_KEEP_MS - 1), consent: null, delivery: null };
    expect(expire(record({ state: "answer-awaiting-owner", answer }), NOW).state).toBe("kept");
  });
});

describe("the card's view", () => {
  it("says a pause holds for all Bots, a Stop's or Settings' (QA v0.2: one Bot's Stop pausing every handoff surprised)", () => {
    const paused = (pausedBy: "stop" | "settings") => handoffView(record({ state: "queued" }), { nowMs: NOW, targetName: "Inbox Concierge", sourceName: "Research Analyst", paused: true, pausedBy }).status;
    expect(paused("stop")).toBe("Paused for all Bots when you stopped a Bot");
    expect(paused("settings")).toBe("Paused for all Bots in Settings");
    expect(handoffView(record({ state: "answer-queued" }), { nowMs: NOW, targetName: "B", sourceName: "A", paused: true }).status).toBe("Paused for all Bots in Settings");
    expect(HANDOFFS_PAUSED_FOR_ALL).toBe("Handoffs are paused for all Bots until you turn them back on");
  });

  it("offers what each state allows", () => {
    const view = (state: HandoffRecord["state"], extra: Partial<HandoffRecord> = {}) => handoffView(record({ state, ...extra }), { nowMs: NOW, targetName: "Inbox Concierge", sourceName: "Research Analyst", paused: false });
    expect(view("awaiting-owner").actions).toEqual(["send", "always", "decline"]);
    // QA v0.2 H4: busy only when the worker found it so.
    expect(view("queued").status).toBe("Sending to Inbox Concierge");
    expect(view("queued", { busySince: isoAt(NOW) }).status).toBe("Inbox Concierge is busy; it's next");
    expect(view("queued", { busySince: isoAt(NOW), delivery: { messageId: "m", attempt: 1, nonce: "a3f9c21e", runId: null, reservedAt: isoAt(NOW), startedAt: null, files: [], withdrawn: [], baseline: 1 } }).status).toBe("Starting in Inbox Concierge's chat");
    expect(view("answer-queued").status).toBe("Sending the answer back here");
    expect(view("answer-queued", { busySince: isoAt(NOW) }).status).toBe("This chat is busy; the answer comes back here next");
    expect(view("answer-delivered").status).toBe("Answered · sent back here");
    const ownChat = { text: "a", truncated: false, itemId: "i", runId: "r", usedApps: [], at: isoAt(NOW), consent: null, delivery: { messageId: "m", attempt: 1, nonce: "a3f9c21e", runId: "r2", reservedAt: null, startedAt: isoAt(NOW), files: [], withdrawn: [], baseline: 1, threadId: "chat-a" } };
    expect(view("answer-delivered", { answer: ownChat }).status).toBe("Answered");
    expect(view("working")).toMatchObject({ status: "Inbox Concierge is on it", actions: ["stop"] });
    expect(view("answer-awaiting-owner").actions).toEqual(["send-answer", "keep-answer"]);
    expect(view("refused", { reason: "One Bot at a time for now." })).toMatchObject({ tone: "refused", reason: "One Bot at a time for now." });
    expect(view("awaiting-owner", { createdAt: isoAt(NOW - TAP_STALE_MS - 1) }).stale).toBe(true);
  });
});

describe("ledger records", () => {
  it("validates a record and names delivered messages and handoff runs from the ledger only", () => {
    const delivered = record({ delivery: { messageId: "msg-1", attempt: 2, nonce: "a3f9c21e", runId: "run-b", reservedAt: null, startedAt: null, files: [], withdrawn: ["msg-0"] } });
    expect(handoffRecordProblem(delivered)).toBeNull();
    expect(handoffRecordProblem({ ...delivered, state: "flying" })).toBe("bad state");
    expect(handoffRecordProblem({ ...delivered, busySince: isoAt(NOW) })).toBeNull();
    expect(handoffRecordProblem({ ...delivered, busySince: 5 })).toBe("bad busy");
    expect(handoffRecordProblem({ ...delivered, chain: { rootKind: "handoff", hop: 2 } })).toBe("bad chain");
    expect(normalizeHandoffRecords([delivered, { id: "nope" }])).toHaveLength(1);
    const map = deliveredMessages([delivered]);
    expect(map.get("msg-1")?.kind).toBe("handoff");
    expect(map.get("msg-0")?.kind).toBe("withdrawn");
    expect([...handoffRunIds([delivered])]).toEqual(["run-b"]);
    // The chats deliveries went into (security review M1): a side chat's, an answer's, never the sender's home chat.
    const sided = { ...delivered, delivery: { ...delivered.delivery!, threadId: "chat-b" }, answer: { text: "a", truncated: false, itemId: "i", runId: "r", usedApps: [], at: isoAt(NOW), consent: null, delivery: { ...delivered.delivery!, messageId: "msg-a", threadId: delivered.source.threadId } } };
    expect([...deliveryChats([sided])]).toEqual(["chat-b"]);
    expect([...ledgerAttributionOf([sided], true).chats]).toEqual(["chat-b"]);
    // The ledger's named chats (security review B1), which outlive their records.
    expect([...ledgerAttributionOf([], true, ["chat-old"]).chats]).toEqual(["chat-old"]);
    // Search: an envelope is matched to its record in the chat it went into, an answer in its own chat too (security review L3).
    const answeredBack = { ...sided, answer: { ...sided.answer, delivery: { ...sided.answer.delivery, nonce: "b4f9c21e", threadId: "chat-a" } } };
    expect(envelopeRecord([answeredBack], { nonce: "b4f9c21e", botId: answeredBack.source.botId, threadId: "chat-a" })?.from).toBe(answeredBack.target.botId);
    expect(envelopeRecord([answeredBack], { nonce: "b4f9c21e", botId: answeredBack.source.botId, threadId: answeredBack.source.threadId })).toBeNull();
    expect(envelopeRecord([answeredBack], { nonce: "a3f9c21e", botId: answeredBack.target.botId, threadId: "chat-b" })?.from).toBe(answeredBack.source.botId);
  });

  // Fable as-built r1 F1: recovery with no baseline took any run as fresh.
  it("refuses a delivery that reserved or started a run without an integer baseline", () => {
    const delivery = { messageId: "msg-1", attempt: 1, nonce: "a3f9c21e", runId: "run-b", reservedAt: isoAt(NOW), startedAt: null, files: [], withdrawn: [] };
    expect(handoffRecordProblem(record({ delivery }))).toBe("bad delivery");
    expect(handoffRecordProblem(record({ delivery: { ...delivery, baseline: null } }))).toBe("bad delivery");
    expect(handoffRecordProblem(record({ delivery: { ...delivery, reservedAt: null, startedAt: isoAt(NOW), baseline: 1.5 } }))).toBe("bad delivery");
    expect(handoffRecordProblem(record({ delivery: { ...delivery, baseline: 3 } }))).toBeNull();
    expect(handoffRecordProblem(record({ delivery: { ...delivery, reservedAt: null, startedAt: isoAt(NOW), baseline: 0 } }))).toBeNull();
    // A closed handoff's chat, archived or deleted by the worker (Fable side chats change 3).
    expect(handoffRecordProblem(record({ delivery: { ...delivery, baseline: 3, threadId: "chat-1", archivedAt: isoAt(NOW), deletedAt: null } }))).toBeNull();
    expect(handoffRecordProblem(record({ delivery: { ...delivery, baseline: 3, threadId: "chat-1", deletedAt: 5 as never } }))).toBe("bad delivery");
    // An answer's delivery the same way.
    const answer = { text: "a", truncated: false, itemId: "i", runId: "r", usedApps: [], at: isoAt(NOW), consent: { by: "tap" as const, at: isoAt(NOW) }, delivery };
    expect(handoffRecordProblem(record({ state: "answer-queued", answer }))).toBe("bad answer delivery");
  });
});

describe("receiverBusy", () => {
  const receiver = { projectId: "p-b", homeThreadId: "home-b" };
  const quiet = { chats: [], receiver, ownThreadId: undefined, handoffWorking: false, startedThisTick: false };
  const card = { id: "q1", kind: "user-input", createdAt: null };

  it("waits while a chat of the Bot works", () => {
    expect(receiverBusy(quiet)).toBe(false);
    expect(receiverBusy({ ...quiet, chats: [{ id: "home-b", projectId: "p-b", activeRunId: "run-1", pendingRuntimeRequest: null }] })).toBe(true);
    expect(receiverBusy({ ...quiet, chats: [{ id: "side", projectId: "p-b", activeRunId: "run-2" }] })).toBe(true);
    // Another Bot's work is not this Bot's.
    expect(receiverBusy({ ...quiet, chats: [{ id: "home-a", projectId: "p-a", activeRunId: "run-3" }] })).toBe(false);
  });

  it("does not wait on a run that only waits for the owner's answer (qa-fresh Q-04)", () => {
    // The template's intro questions: the home chat's run is open, its card waits on the owner.
    expect(receiverBusy({ ...quiet, chats: [{ id: "home-b", projectId: "p-b", activeRunId: "intro", pendingRuntimeRequest: card }] })).toBe(false);
    // A request an ended run left behind is no work either.
    expect(receiverBusy({ ...quiet, chats: [{ id: "home-b", projectId: "p-b", activeRunId: null, pendingRuntimeRequest: card }] })).toBe(false);
    // But a second chat that works still holds it.
    expect(receiverBusy({ ...quiet, chats: [{ id: "home-b", projectId: "p-b", activeRunId: "intro", pendingRuntimeRequest: card }, { id: "side", projectId: "p-b", activeRunId: "run-2" }] })).toBe(true);
  });

  it("waits on a handoff of its own, one started this tick, and any run in the delivery's own chat", () => {
    expect(receiverBusy({ ...quiet, handoffWorking: true })).toBe(true);
    expect(receiverBusy({ ...quiet, startedThisTick: true })).toBe(true);
    expect(receiverBusy({ ...quiet, ownThreadId: "own", chats: [{ id: "own", projectId: "p-b", activeRunId: "run-4", pendingRuntimeRequest: card }] })).toBe(true);
  });
});

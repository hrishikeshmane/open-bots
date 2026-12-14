import { describe, expect, it } from "vite-plus/test";

import { buildDigest, digestText, type DigestBotInput, type DigestChat } from "./digest.ts";

const NOW = Date.parse("2026-10-28T12:00:00.000Z");
const at = (hhmm: string) => `2026-10-28T${hhmm}:00.000Z`;

const chat = (overrides: Partial<DigestChat> = {}): DigestChat => ({
  id: "home",
  title: "Ana",
  home: true,
  status: "idle",
  pendingRuntimeRequest: null,
  lastError: null,
  latestRunCompletedAt: at("09:00"),
  latestRunStartedAt: at("08:59"),
  lastVisitedAt: at("09:30"),
  activityRunStatus: null,
  updatedAt: at("09:00"),
  lastMessage: { role: "assistant", text: "Sent the digest." },
  ...overrides,
});

const bot = (overrides: Partial<DigestBotInput> = {}): DigestBotInput => ({
  slug: "ana",
  name: "Ana",
  chats: [chat()],
  routines: [],
  runsToday: { count: 3, cap: 48, paused: false },
  handoffsWaiting: 0,
  heldMessages: 0,
  ...overrides,
});

describe("buildDigest (openbots status --bots: research 28 §5 item 1)", () => {
  it("says the last run and its outcome, today's runs and the next routine, and ok", () => {
    const digest = buildDigest({
      now: NOW,
      timeZone: "UTC",
      bots: [bot({ routines: [{ id: "r2", title: "Evening", enabled: true, nextRunAt: at("18:00"), lastRunStatus: "succeeded" }, { id: "r1", title: "Lunch", enabled: true, nextRunAt: at("13:00"), lastRunStatus: "never" }, { id: "r0", title: "Off", enabled: false, nextRunAt: at("12:30"), lastRunStatus: "never" }] })],
    });
    const [ana] = digest.bots;
    expect(ana).toMatchObject({ slug: "ana", health: "ok", lastRun: { at: at("09:00"), outcome: "ok", chat: "Ana" }, runsToday: { count: 3, cap: 48, paused: false }, nextRoutine: { id: "r1", title: "Lunch", at: at("13:00") } });
    expect(ana!.waiting).toEqual({ count: 0, needsYou: false, cards: [], byKind: { approval: 0, question: 0, "sign-in": 0 }, handoffs: 0, heldMessages: 0, asksYou: null });
    expect(ana!.routines.map((routine) => routine.id)).toEqual(["r1", "r2", "r0"]);
  });

  it("lists what waits on the owner: cards by kind in every chat, held messages, handoffs, and a hand-back reply", () => {
    const digest = buildDigest({
      now: NOW,
      timeZone: "UTC",
      bots: [
        bot({
          chats: [
            chat({ pendingRuntimeRequest: { id: "q1", kind: "user_input", createdAt: at("10:00") }, lastMessage: { role: "assistant", text: "Shall I go on?" } }),
            { ...chat({ id: "side", title: "Trip", home: false, pendingRuntimeRequest: { id: "a1", kind: "command", createdAt: at("11:00") } }), pendingDetail: { requestId: "a1", requestKind: "command", tool: { kind: "command" } } as NonNullable<DigestChat["pendingDetail"]> },
            chat({ id: "slack", title: "Slack", home: false, lastMessage: { role: "assistant", text: "Done. Your call on the next one." } }),
          ],
          heldMessages: 2,
          handoffsWaiting: 1,
        }),
      ],
    });
    const waiting = digest.bots[0]!.waiting;
    expect(digest.bots[0]!.health).toBe("waiting");
    expect(waiting.byKind).toEqual({ approval: 1, question: 1, "sign-in": 0 });
    expect(waiting.cards.map((card) => [card.chat, card.requestId, card.kind, card.label])).toEqual([
      ["Ana", "q1", "question", "Has a question"],
      ["Trip", "a1", "approval", "Wants to run a command"],
    ]);
    expect(waiting).toMatchObject({ count: 6, heldMessages: 2, handoffs: 1, asksYou: { chat: "Slack" } });
    expect(digest.totals).toEqual({ bots: 1, waiting: 1, failing: 0 });
  });

  it("gives one health word: failing over paused over waiting over working", () => {
    const health = (input: Partial<DigestBotInput>) => buildDigest({ now: NOW, bots: [bot(input)] }).bots[0]!.health;
    expect(health({ chats: [chat({ status: "failed", lastError: "boom" })], heldMessages: 1 })).toBe("failing");
    expect(health({ routines: [{ id: "r", title: "R", enabled: true, nextRunAt: null, lastRunStatus: "failed" }] })).toBe("failing");
    expect(health({ runsToday: { count: 48, cap: 48, paused: true }, heldMessages: 1 })).toBe("paused");
    expect(health({ heldMessages: 1, chats: [chat({ status: "running", activeRunId: "run" } as Partial<DigestChat>)] })).toBe("waiting");
    expect(health({ chats: [chat({ status: "running" })] })).toBe("working");
    expect(health({ chats: [] })).toBe("new");
  });

  it("says a run is at work apart from the health word, and a run that only waits on your answer isn't (qa-fresh Q-04)", () => {
    const working = (input: Partial<DigestBotInput>) => buildDigest({ now: NOW, bots: [bot(input)] }).bots[0]!.working;
    expect(working({ heldMessages: 1, chats: [chat({ status: "running", activeRunId: "run" } as Partial<DigestChat>)] })).toBe(true);
    expect(working({ chats: [chat({ status: "running", activeRunId: "intro", pendingRuntimeRequest: { id: "q", kind: "user-input" } } as Partial<DigestChat>)] })).toBe(false);
    expect(working({ chats: [chat({ status: "idle", activeRunId: null } as Partial<DigestChat>)] })).toBe(false);
  });

  it("reads a marker reply as its outcome, and the newest run across the Bot's chats", () => {
    const digest = buildDigest({
      now: NOW,
      bots: [bot({ chats: [chat({ lastMessage: { role: "assistant", text: "[SILENT] inbox clear" } }), chat({ id: "s", title: "Trip", home: false, latestRunCompletedAt: at("11:30"), lastMessage: { role: "assistant", text: "[ROUTINE_FAILURE] Gmail is disconnected" } })] })],
    });
    expect(digest.bots[0]!.lastRun).toMatchObject({ at: at("11:30"), chat: "Trip", outcome: "failed" });
    expect(buildDigest({ now: NOW, bots: [bot()] }).bots[0]!.lastRun?.outcome).toBe("ok");
    expect(buildDigest({ now: NOW, bots: [bot({ chats: [chat({ lastMessage: { role: "assistant", text: "[SILENT] inbox clear" } })] })] }).bots[0]!.lastRun?.outcome).toBe("quiet");
  });
});

describe("digestText", () => {
  it("is one line per Bot and an indented line for what waits, in the owner's words", () => {
    const digest = buildDigest({
      now: NOW,
      timeZone: "UTC",
      bots: [
        bot({ chats: [chat({ pendingRuntimeRequest: { id: "a1", kind: "command", createdAt: at("10:00") } })], routines: [{ id: "r1", title: "Lunch", enabled: true, nextRunAt: at("13:00"), lastRunStatus: "never" }] }),
        bot({ slug: "ops", name: "Ops", runsToday: null }),
      ],
    });
    const text = digestText(digest, { timeZone: "UTC", locale: "en-US" });
    expect(text).toBe(
      [
        "Ana · waiting · last worked 9:00 AM (ok) · 3 of 48 times started on its own today · next: Lunch at 1:00 PM",
        "  waits on you: 1 approval (Needs your approval, since 10:00 AM)",
        "  card …a1: Needs your approval",
        "    the app shows nothing more about it: answer it there",
        "Ops · ok · last worked 9:00 AM (ok)",
      ].join("\n"),
    );
    expect(text).not.toMatch(/\bT3\b|thread/i);
    expect(digestText(buildDigest({ now: NOW, bots: [] }))).toBe("No Bots yet.");
    // A card that went stale (the notifier's `stale-request`): said, never counted as waiting.
    const stale = buildDigest({ now: NOW, timeZone: "UTC", bots: [bot({ staleToday: 2 })] });
    expect(stale.bots[0]).toMatchObject({ staleToday: 2, health: "ok", waiting: { count: 0 } });
    expect(digestText(stale, { timeZone: "UTC", locale: "en-US" }).split("\n")[1]).toBe("  2 requests stopped waiting today before anyone answered");
  });
});

describe("the digest's needs-you is needsYou's (review round 2)", () => {
  it("lets a week-old hand-back go, and counts a Bot with only held channel messages", () => {
    const old = buildDigest({ now: NOW, bots: [bot({ chats: [chat({ latestRunCompletedAt: "2026-10-21T09:00:00.000Z", lastMessage: { role: "assistant", text: "Shall I book it?" } })] })] });
    expect(old.bots[0]!.waiting).toMatchObject({ asksYou: null, count: 0 });
    expect(old.bots[0]!.health).toBe("ok");
    expect(old.totals.waiting).toBe(0);
    const fresh = buildDigest({ now: NOW, bots: [bot({ chats: [chat({ lastMessage: { role: "assistant", text: "Shall I book it?" } })] })] });
    expect(fresh.bots[0]!.waiting.asksYou).not.toBeNull();
    expect(fresh.totals.waiting).toBe(1);
    expect(buildDigest({ now: NOW, bots: [bot({ heldMessages: 1 })] }).totals.waiting).toBe(1);
  });
});

describe("a last run on an unavailable model (fix-codex-modelnotfound follow-up 4)", () => {
  it("reads failed: model not available", () => {
    const failed = chat({ status: "failed", lastError: "The model `gpt-6.1-sol` does not exist or you do not have access to it." });
    expect(buildDigest({ now: NOW, bots: [bot({ chats: [failed] })] }).bots[0]!.lastRun).toMatchObject({ outcome: "failed", line: "Model not available" });
    expect(buildDigest({ now: NOW, bots: [bot({ chats: [chat({ status: "failed", lastError: "Disk full" })] })] }).bots[0]!.lastRun).toMatchObject({ outcome: "failed", line: "Disk full" });
  });
});

describe("status --bots lines are masked like card targets (sec-beta P3)", () => {
  // Built at runtime, as secrets.test.ts does, so the scanners never see a token-shaped literal.
  const token = ["ghp_", "abcdefghijklmnopqrstuvwxyz0123"].join("");
  it("masks a credential and drops control characters in the last run's line and the asks-you line", () => {
    const ran = buildDigest({ now: NOW, bots: [bot({ chats: [chat({ lastMessage: { role: "assistant", text: `Pushed with ${token}\u001b[2J done` } })] })] });
    expect(ran.bots[0]!.lastRun?.line).not.toContain(token);
    expect(ran.bots[0]!.lastRun?.line).not.toContain("\u001b");
    const asks = buildDigest({ now: NOW, bots: [bot({ chats: [chat({ lastMessage: { role: "assistant", text: `Shall I use ${token} for it?` } })] })] });
    expect(asks.bots[0]!.waiting.asksYou?.line).toBeDefined();
    expect(asks.bots[0]!.waiting.asksYou?.line).not.toContain(token);
    expect(digestText(asks, { timeZone: "UTC", locale: "en-US" })).not.toContain(token);
  });
});

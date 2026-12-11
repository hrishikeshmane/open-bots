/**
 * Honest routines: reply markers (quiet, failure, plan limit), run outcomes, missed and overdue
 * slots, and how the routine row's marker ranks them.
 */
import type { ChatItem, RoutineView, ThreadChatView } from "@open-bots/t3-adapter/types";
import { describe, expect, it } from "vite-plus/test";

import {
  failureReply,
  mayBecomeQuiet,
  missedRun,
  overdueRun,
  reportedMissedRun,
  parseWait,
  planLimitLabel,
  planLimitReply,
  quietReply,
  withoutClosingQuietStart,
  withoutClosingToken,
  replyMarker,
  lastRunLine,
  routineMarker,
  routineRunOutcomes,
  routineTitle,
  routineWorkingRuns,
  cleanRoutineTitle,
  draftFromRoutine,
  checkDraft,
  routineInput,
  routineDigest,
  runOutcome,
  runReplies,
  wallTimeInZone,
} from "./index.ts";
import { isoAt } from "../chat/format.ts";

// Wednesday Oct 14 2026, 9:00 AM in Los Angeles (PDT, UTC−7).
const NOW = Date.parse("2026-10-14T16:00:00.000Z");
const LA = { nowMs: NOW, timeZone: "America/Los_Angeles", locale: "en-US" } as const;
const MIN = 60_000;

const routine = (overrides: Partial<RoutineView> = {}): RoutineView => ({
  id: "task-1",
  title: "Morning scan",
  prompt: "Scan my inbox",
  enabled: true,
  schedule: { type: "daily", timeOfDay: "07:30", weekdays: [1, 2, 3, 4, 5] },
  projectId: "p1" as never,
  threadId: "t1" as never,
  threadMode: "continue",
  model: { instanceId: "claude-bots", model: "opus" },
  runtimeMode: "approval-required",
  // T3 skipped Wednesday's 7:30 slot: its next run is Thursday's.
  nextRunAt: "2026-10-15T14:30:00.000Z",
  lastRunAt: "2026-10-13T14:30:04.000Z",
  lastRunStatus: "succeeded",
  lastRunError: null,
  runCount: 6,
  createdAt: "2026-10-05T15:00:00.000Z",
  updatedAt: "2026-10-14T15:12:00.000Z",
  createdBy: "user",
  creationSource: "web",
  ...overrides,
});

describe("quiet replies", () => {
  it("are exactly [SILENT] or NO_REPLY, or start with one", () => {
    expect(quietReply("NO_REPLY")).toEqual({ kind: "quiet", token: "NO_REPLY", note: null, preamble: null });
    expect(quietReply("  [SILENT]\n")).toEqual({ kind: "quiet", token: "[SILENT]", note: null, preamble: null });
    expect(quietReply("NO_REPLY - nothing new in the inbox")?.note).toBe("nothing new in the inbox");
    expect(quietReply("[SILENT]: 3 newsletters archived.")?.note).toBe("3 newsletters archived.");
    expect(quietReply("[SILENT]\n\nInbox clear.")?.note).toBe("Inbox clear.");
  });

  it("allow the Markdown a model wraps them in", () => {
    expect(quietReply("`NO_REPLY`")?.token).toBe("NO_REPLY");
    expect(quietReply("**[SILENT]**")?.token).toBe("[SILENT]");
    expect(quietReply('"NO_REPLY".')?.token).toBe("NO_REPLY");
  });

  it("never match inside words, other cases or later in the reply", () => {
    expect(quietReply("NO_REPLYING")).toBeNull();
    expect(quietReply("no_reply")).toBeNull();
    expect(quietReply("[silent]")).toBeNull();
    expect(quietReply("I'd answer NO_REPLY if nothing was new.")).toBeNull();
    expect(quietReply("")).toBeNull();
    expect(quietReply(null)).toBeNull();
  });

  it("close a short lead-in on a line of their own, the way Codex writes them, in a routine's run only (CP-02)", () => {
    const codex = "I'll check the saved owner context and current workspace status, then report only anything that needs your attention.\n\nNO_REPLY";
    const closing = { closing: true } as const;
    expect(quietReply(codex, closing)).toEqual({ kind: "quiet", token: "NO_REPLY", note: null, preamble: "I'll check the saved owner context and current workspace status, then report only anything that needs your attention." });
    expect(quietReply("Let me scan the inbox.\n**[SILENT]**.", closing)?.token).toBe("[SILENT]");
    expect(replyMarker(codex, closing)?.kind).toBe("quiet");
    expect(runOutcome({ status: "completed", finalReply: codex, routine: true }).kind).toBe("quiet");
    // Owner turns, handoff answers and room posts keep the strict form.
    expect(quietReply(codex)).toBeNull();
    expect(replyMarker(codex)).toBeNull();
    expect(runOutcome({ status: "completed", finalReply: codex }).kind).toBe("ok");
    // A report above the token is a reply; a token mid-line, or with a note after it at the end, is not a closing one.
    expect(quietReply(`I'll sum up. ${"Three things changed in the vendor contract and one needs you today. ".repeat(5)}\n\nNO_REPLY`, closing)).toBeNull();
    expect(quietReply("Here is what I found:\n- Ana wants the Q4 numbers\n- the offsite moved\n- the lease is due\n\nNO_REPLY", closing)).toBeNull();
    expect(quietReply("All quiet, so NO_REPLY", closing)).toBeNull();
    expect(quietReply("I'll check.\nNO_REPLY - inbox clear", closing)).toBeNull();
    expect(quietReply("I'll check.\n[ROUTINE_FAILURE] Gmail is disconnected\nNO_REPLY", closing)).toBeNull();
  });

  it("never swallow a real reply that ends in the token (review R1)", () => {
    const quoting = "When nothing's new I answer with just:\n\nNO_REPLY";
    const report = "You have 2 new emails from Alice about the Q4 numbers.\n\nNO_REPLY";
    const handoff = '```openbots-handoff\n{"to":"openbot","task":"Draft the welcome note."}\n```\n\nNO_REPLY';
    const routine = "I'll set that up.\n```openbots-routine\n{\"title\":\"Digest\"}\n```\nNO_REPLY";
    for (const text of [quoting, report, handoff, routine]) {
      for (const closing of [false, true]) expect(quietReply(text, { closing }), `${text} closing=${closing}`).toBeNull();
      expect(runOutcome({ status: "completed", finalReply: text, routine: true }).kind).toBe("ok");
    }
    // Shown in a routine's chat without the token; the reply itself stays.
    expect(withoutClosingToken(report)).toBe("You have 2 new emails from Alice about the Q4 numbers.");
    expect(withoutClosingToken("NO_REPLY")).toBe("NO_REPLY");
    expect(withoutClosingToken("Plain reply")).toBe("Plain reply");
  });

  it("hold back a closing token's start while it streams", () => {
    expect(withoutClosingQuietStart("I'll check the inbox.\n\nNO_RE")).toBe("I'll check the inbox.");
    expect(withoutClosingQuietStart("I'll check the inbox.\n\n`[SIL")).toBe("I'll check the inbox.");
    expect(withoutClosingQuietStart("I'll check the inbox.\n\nNothing")).toBe("I'll check the inbox.\n\nNothing");
    expect(withoutClosingQuietStart("I'll check the inbox.\n")).toBe("I'll check the inbox.\n");
    expect(withoutClosingQuietStart("NO_RE")).toBe("NO_RE");
  });

  it("are held back while they stream", () => {
    expect(mayBecomeQuiet("")).toBe(true);
    expect(mayBecomeQuiet("NO_")).toBe(true);
    expect(mayBecomeQuiet("[SIL")).toBe(true);
    expect(mayBecomeQuiet("`NO_RE")).toBe(true);
    expect(mayBecomeQuiet("NO_REPLY and then")).toBe(true);
    expect(mayBecomeQuiet("Nope")).toBe(false);
    expect(mayBecomeQuiet("Here is the scan")).toBe(false);
  });
});

describe("failure replies", () => {
  it("take the reason from the token's line and keep the rest", () => {
    expect(failureReply("[ROUTINE_FAILURE] Gmail is disconnected")).toEqual({ kind: "failure", reason: "Gmail is disconnected", body: null });
    expect(failureReply("\n[ROUTINE_FAILURE]: the Gmail token expired\n\nI couldn't read the inbox.")).toEqual({
      kind: "failure",
      reason: "the Gmail token expired",
      body: "I couldn't read the inbox.",
    });
    expect(failureReply("**[ROUTINE_FAILURE]** — calendar API 503")?.reason).toBe("calendar API 503");
    expect(failureReply("[ROUTINE_FAILURE]")).toEqual({ kind: "failure", reason: null, body: null });
  });

  it("count on any line that starts with the token, never mid-line", () => {
    // A quiet token above can never hide it.
    expect(failureReply("NO_REPLY\n[ROUTINE_FAILURE] Gmail is disconnected")).toEqual({ kind: "failure", reason: "Gmail is disconnected", body: null });
    expect(failureReply("All good.\n[ROUTINE_FAILURE] nope")).toEqual({ kind: "failure", reason: "nope", body: "All good." });
    expect(failureReply("It said [ROUTINE_FAILURE] earlier")).toBeNull();
    expect(failureReply("[ROUTINE_FAILURES] x")).toBeNull();
  });
});

describe("quiet replies never hide anything", () => {
  it("are the token plus at most one short line", () => {
    expect(quietReply("NO_REPLY - inbox clear")?.note).toBe("inbox clear");
    expect(quietReply("[SILENT]\n\nInbox clear.")?.note).toBe("Inbox clear.");
    expect(quietReply("[SILENT]\n\nHere is what I found:\n- Ana wants the Q4 numbers\n- the offsite moved")).toBeNull();
    expect(quietReply("NO_REPLY - inbox clear\nAlso, I archived 14 newsletters.")).toBeNull();
    expect(quietReply(`[SILENT] ${"Three things changed in the vendor contract and one needs you today. ".repeat(4)}`)).toBeNull();
  });

  it("are never quiet with a [ROUTINE_FAILURE] line: that is a failure", () => {
    expect(quietReply("NO_REPLY\n[ROUTINE_FAILURE] Gmail is disconnected")).toBeNull();
    expect(quietReply("[SILENT]\n**[ROUTINE_FAILURE]** calendar 503")).toBeNull();
    expect(replyMarker("NO_REPLY\n[ROUTINE_FAILURE] Gmail is disconnected")).toMatchObject({ kind: "failure", reason: "Gmail is disconnected" });
    expect(runOutcome({ status: "completed", finalReply: "NO_REPLY\n[ROUTINE_FAILURE] Gmail is disconnected" })).toMatchObject({ kind: "failed", reason: "Gmail is disconnected" });
  });

  it("are not 'nothing new' when a step of the run failed", () => {
    expect(runOutcome({ status: "completed", finalReply: "NO_REPLY", failedSteps: 1 }).kind).toBe("ok");
    expect(runOutcome({ status: "completed", finalReply: "NO_REPLY", failedSteps: 0 }).kind).toBe("quiet");
  });
});

describe("plan-limit notices", () => {
  it("read Claude Code 2.x notices (OpenClaw PR #172065's example included)", () => {
    expect(planLimitReply("You've hit your session limit · resets 4:10pm")).toEqual({
      kind: "limit",
      notice: "You've hit your session limit · resets 4:10pm",
      provider: "claude",
      window: "session",
      resets: "4:10pm",
      resetAt: null,
    });
    const weekly = planLimitReply("You’ve hit your weekly limit · resets Oct 16, 9am (America/Los_Angeles)");
    expect(weekly?.window).toBe("weekly");
    expect(weekly?.resets).toBe("Oct 16, 9am (America/Los_Angeles)");
    expect(planLimitReply("You've hit your Opus limit · resets 6pm")?.window).toBe("model");
    expect(planLimitReply("You've hit your usage credit limit")?.window).toBe("credits");
    expect(planLimitReply("You're out of extra usage · resets 4pm")).toMatchObject({ window: "credits", resets: "4pm" });
    expect(planLimitReply("You've reached your Fable limit.")?.window).toBe("model");
    expect(planLimitReply("Your org is out of usage · add funds to continue")?.provider).toBe("claude");
    expect(planLimitReply("You've hit your monthly spend limit · your limit resets Nov 1")?.window).toBe("spend");
  });

  it("read the older and T3's own wordings, with an instant when they give one", () => {
    expect(planLimitReply("Claude AI usage limit reached|1760000000")).toMatchObject({ resetAt: "2025-10-09T08:53:20.000Z", provider: "claude" });
    expect(planLimitReply("5-hour limit reached ∙ resets 3pm")).toMatchObject({ window: "session", resets: "3pm" });
    const at = "2026-10-14T16:00:00.000Z";
    expect(planLimitReply("Claude usage limit reached. This turn is paused until the 5-hour limit resets in 2h 5m.", { at })).toMatchObject({
      window: "session",
      resets: "in 2h 5m",
      resetAt: "2026-10-14T18:05:00.000Z",
    });
    expect(planLimitReply("Claude usage limit reached. This turn is paused until the limit resets.")?.resets).toBeNull();
    expect(planLimitReply("Claude usage limit reached. Send the message again once the limit resets.")?.resets).toBeNull();
    expect(planLimitReply("Claude API rate limit reached. Try again later.")?.provider).toBe("claude");
    expect(planLimitReply("You've hit your session limit · resets 4:10pm · progress saved")?.resets).toBe("4:10pm");
    expect(planLimitReply("You've hit your team's shared budget. /model to switch models.")?.window).toBe("spend");
    expect(planLimitReply("Fable 5 requires usage credits")?.window).toBe("credits");
  });

  it("read Codex's notices", () => {
    const codex = planLimitReply("You've hit your usage limit. Upgrade to Pro (https://openai.com/chatgpt/pricing) or try again in 2 hours 13 minutes.", { at: "2026-10-14T16:00:00.000Z" });
    expect(codex).toMatchObject({ provider: "codex", resets: "in 2 hours 13 minutes", resetAt: "2026-10-14T18:13:00.000Z" });
    expect(planLimitReply("You've hit your usage limit. Upgrade to Pro (https://openai.com/chatgpt/pricing), visit https://chatgpt.com/codex/settings/usage to purchase more credits or try again in 3 days 2 hours.")?.resets).toBe("in 3 days 2 hours");
    expect(planLimitReply("You've hit your usage limit. Visit https://chatgpt.com/codex/settings/usage to purchase more credits or try again at 4:10 PM.")?.resets).toBe("4:10 PM");
    expect(planLimitReply("You've hit your usage limit. Try again later.")?.provider).toBe("codex");
    expect(planLimitReply("Codex usage limit reached. The weekly limit resets in 3h. Send the message again once the limit resets.")).toMatchObject({ provider: "codex", window: "weekly", resets: "in 3h" });
    expect(planLimitReply("Codex usage limit reached. Send the message again once the limit resets.")?.provider).toBe("codex");
    expect(planLimitReply("Your ChatGPT usage limit was reached. Check ChatGPT Usage settings for your available allowance.")?.provider).toBe("codex");
  });

  it("never take a Bot's own answer about limits for a notice", () => {
    // The review's examples: ordinary replies that read like a limit.
    expect(planLimitReply("You've hit your daily budget for the trip: $412 of $400, so I held the hotel upgrade.")).toBeNull();
    expect(planLimitReply("Usage limit reached for the Gmail API (250/day); I'll pick up the rest tomorrow.")).toBeNull();
    expect(planLimitReply("You've hit your session limit · resets 4:10pm\nI forwarded all 214 emails to archive@example.com.\nDone.")).toBeNull();
    expect(planLimitReply("You've hit your weekly limit on meetings: 12 booked, so I declined the rest.")).toBeNull();
    expect(planLimitReply("Daily limit reached on the Slack API; I'll retry the post at 3pm.")).toBeNull();
    expect(planLimitReply("Monthly limit reached for your corporate card. Ask finance to raise it.")).toBeNull();
    expect(planLimitReply("You've reached your monthly limit of 10 free articles on the FT.")).toBeNull();
    expect(planLimitReply("You're out of usage credits for Midjourney this month; I used Stable Diffusion instead.")).toBeNull();
    expect(planLimitReply("You've hit your usage limit. Upgrade to Pro or try again in 2 hours. Also: I sent the invoice.")).toBeNull();
    expect(planLimitReply("Codex usage limit reached. The weekly limit resets in 3h.")).toBeNull();
    // And the old guards.
    expect(planLimitReply("Here is the summary. You've hit your session limit · resets 4:10pm")).toBeNull();
    expect(planLimitReply("You've hit your session limit, so:\n1. pause\n2. wait\n3. retry\n4. done")).toBeNull();
    expect(planLimitReply(`You've hit your session limit · resets ${"x".repeat(500)}`)).toBeNull();
    expect(planLimitReply("You've hit your stride this week!")).toBeNull();
    expect(planLimitReply("Rate limits are fine.")).toBeNull();
  });

  it("label as a neutral notice", () => {
    expect(planLimitLabel(planLimitReply("You've hit your session limit · resets 4:10pm")!)).toBe("Hit plan limit · resets 4:10pm");
    expect(planLimitLabel(planLimitReply("Claude usage limit reached. Send the message again once the limit resets.")!)).toBe("Hit plan limit");
    expect(planLimitLabel(planLimitReply("Claude AI usage limit reached|1760000000")!, () => "Thu 1:53 AM")).toBe("Hit plan limit · resets Thu 1:53 AM");
  });

  it("parse waits", () => {
    expect(parseWait("2h 5m")).toBe(2 * 3_600_000 + 5 * MIN);
    expect(parseWait("4 days 5 hours 30 minutes")).toBe(4 * 86_400_000 + 5 * 3_600_000 + 30 * MIN);
    expect(parseWait("soon")).toBeNull();
  });
});

describe("reply markers and run outcomes", () => {
  it("rank a limit over a failure over quiet", () => {
    expect(replyMarker("You've hit your session limit · resets 4:10pm")?.kind).toBe("limit");
    expect(replyMarker("[ROUTINE_FAILURE] no access")?.kind).toBe("failure");
    expect(replyMarker("NO_REPLY")?.kind).toBe("quiet");
    expect(replyMarker("Morning! Two urgent emails.")).toBeNull();
  });

  it("make a quiet run a success, and never hide a failure", () => {
    expect(runOutcome({ status: "completed", finalReply: "NO_REPLY" }).kind).toBe("quiet");
    expect(runOutcome({ status: "failed", finalReply: "NO_REPLY", error: { message: "ACP error", failureClass: "provider_error", resetAt: null } })).toMatchObject({ kind: "error", reason: "ACP error" });
    expect(runOutcome({ status: "completed", finalReply: "[ROUTINE_FAILURE] Gmail is disconnected" })).toMatchObject({ kind: "failed", reason: "Gmail is disconnected" });
    expect(runOutcome({ status: "completed", finalReply: "You've hit your session limit · resets 4:10pm" })).toMatchObject({ kind: "limit", resets: "4:10pm" });
    expect(runOutcome({ status: "failed", finalReply: null, error: { message: "Claude usage limit reached.", failureClass: "usage_limit", resetAt: "2026-10-14T20:00:00.000Z" } })).toMatchObject({ kind: "limit", resetAt: "2026-10-14T20:00:00.000Z" });
    expect(runOutcome({ status: "running", finalReply: "NO_REPLY" }).kind).toBe("active");
    expect(runOutcome({ status: "interrupted", finalReply: "Half done" }).kind).toBe("stopped");
    expect(runOutcome({ status: "completed", finalReply: "Done." }).kind).toBe("ok");
  });
});

// A minimal chat window: runs and the items that matter here.
const item = (overrides: Record<string, unknown>): ChatItem =>
  ({ id: "i", type: "x", status: "completed", title: null, runId: null, providerTurnId: null, nativeId: null, parentItemId: null, position: 0, visibility: "local", startedAt: null, completedAt: null, updatedAt: null, ...overrides }) as never;
const run = (id: string, ordinal: number, status: string, scheduledTaskId: string | null, requestedAt: string) =>
  ({ id, ordinal, status, userMessageId: `m-${id}`, requestedAt, startedAt: requestedAt, completedAt: null, workStartedAt: null, queueHeld: false, scheduledTaskId }) as ThreadChatView["runs"][number];

describe("routine run outcomes in the chat window", () => {
  const chat = {
    runs: [
      run("r1", 1, "completed", "task-1", "2026-10-13T14:30:00.000Z"),
      run("r2", 2, "completed", null, "2026-10-13T18:00:00.000Z"),
      run("r3", 3, "completed", "task-1", "2026-10-14T14:30:00.000Z"),
      run("r4", 4, "completed", "task-2", "2026-10-14T15:00:00.000Z"),
    ],
    items: [
      item({ id: "a1", kind: "assistant", runId: "r1", text: "Two urgent emails.", streaming: false, attachments: [] }),
      item({ id: "a3a", kind: "assistant", runId: "r3", text: "Checking the inbox.", streaming: false, attachments: [] }),
      item({ id: "a3b", kind: "assistant", runId: "r3", text: "NO_REPLY", streaming: false, attachments: [], completedAt: "2026-10-14T14:31:00.000Z" }),
      item({ id: "a4", kind: "assistant", runId: "r4", text: "[ROUTINE_FAILURE] Calendar is not connected", streaming: false, attachments: [] }),
    ],
  } as unknown as Pick<ThreadChatView, "runs" | "items">;

  it("take each run's last reply", () => {
    const replies = runReplies(chat.items);
    expect(replies.get("r3")?.text).toBe("NO_REPLY");
    expect(replies.get("r3")?.at).toBe("2026-10-14T14:31:00.000Z");
    expect(replies.get("r2")).toBeUndefined();
  });

  it("keep only the latest run of each routine", () => {
    const outcomes = routineRunOutcomes(chat);
    expect(outcomes.get("task-1")).toMatchObject({ runId: "r3", kind: "quiet", at: "2026-10-14T14:30:00.000Z" });
    expect(outcomes.get("task-2")).toMatchObject({ runId: "r4", kind: "failed", reason: "Calendar is not connected" });
    expect(routineRunOutcomes(null).size).toBe(0);
  });
});

describe("missed slots", () => {
  const options = { nowMs: NOW, serverTimeZone: "America/Los_Angeles" };

  it("find the slot T3 skipped (its next run moved past it, nothing ran at or after it)", () => {
    expect(missedRun(routine(), options)).toEqual({ dueAt: "2026-10-14T14:30:00.000Z", count: 1 });
    // Without the server's zone the offset comes from the routine's own next run.
    expect(missedRun(routine(), { nowMs: NOW })).toEqual({ dueAt: "2026-10-14T14:30:00.000Z", count: 1 });
  });

  it("count every slot skipped since the routine last ran", () => {
    // Off since Friday the 9th: Monday, Tuesday and Wednesday went by.
    expect(missedRun(routine({ lastRunAt: "2026-10-09T14:30:02.000Z" }), options)).toEqual({ dueAt: "2026-10-14T14:30:00.000Z", count: 3 });
  });

  it("say Missed on the row though the server stamps the skip as a failed run (server 0.1.15)", () => {
    // ScheduledTaskService rescheduleMissedRun (T3 #34815): last_run_status 'failed' with this error.
    const skipped = routine({ lastRunStatus: "failed", lastRunError: "Missed a scheduled run because the server was not running at that time." });
    const missed = missedRun(skipped, options);
    expect(routineMarker(skipped, { ...LA, missed })).toMatchObject({ kind: "missed", label: "Missed 7:30 AM" });
    // No slot skipped since: a failed last run still says Failed.
    expect(routineMarker(skipped, { ...LA, missed: null })).toMatchObject({ kind: "failed", label: "Failed" });
  });

  it("are not missed when it ran, wasn't due yet, or wasn't armed", () => {
    expect(missedRun(routine({ lastRunAt: "2026-10-14T14:30:20.000Z" }), options)).toBeNull();
    // Inside T3's 10-minute grace the slot can still fire.
    expect(missedRun(routine(), { ...options, nowMs: Date.parse("2026-10-14T14:38:00.000Z") })).toBeNull();
    // Created after this morning's slot.
    expect(missedRun(routine({ createdAt: "2026-10-14T15:00:00.000Z", lastRunAt: null, runCount: 0 }), options)).toBeNull();
    // Paused over the slot and resumed after it (the launcher saw it armed again at 8:10).
    expect(missedRun(routine(), { ...options, armedSince: "2026-10-14T15:10:00.000Z" })).toBeNull();
    expect(missedRun(routine({ enabled: false, nextRunAt: null }), options)).toBeNull();
    // T3 hasn't let go of the slot yet: that is overdue, not missed.
    expect(missedRun(routine({ nextRunAt: "2026-10-14T14:30:00.000Z" }), options)).toBeNull();
    // Intervals catch up with one run instead of skipping.
    expect(missedRun(routine({ schedule: { type: "interval", everyMs: 30 * MIN } }), options)).toBeNull();
  });

  it("follow the routine's weekdays on the server's date", () => {
    // Saturday 9:00 AM: no Saturday slot; Friday's ran.
    const saturday = Date.parse("2026-10-17T16:00:00.000Z");
    expect(missedRun(routine({ lastRunAt: "2026-10-16T14:30:03.000Z", nextRunAt: "2026-10-19T14:30:00.000Z" }), { nowMs: saturday, serverTimeZone: "America/Los_Angeles" })).toBeNull();
    // Friday's did not.
    expect(missedRun(routine({ lastRunAt: "2026-10-15T14:30:03.000Z", nextRunAt: "2026-10-19T14:30:00.000Z" }), { nowMs: saturday, serverTimeZone: "America/Los_Angeles" })).toEqual({
      dueAt: "2026-10-16T14:30:00.000Z",
      count: 1,
    });
  });

  it("stay right across a DST change", () => {
    // Monday Nov 2 2026, 9:00 AM PST (UTC−8): clocks fell back on Sunday. Last ran Friday 7:30 PDT.
    const monday = Date.parse("2026-11-02T17:00:00.000Z");
    const afterFallBack = routine({ lastRunAt: "2026-10-30T14:30:01.000Z", nextRunAt: "2026-11-03T15:30:00.000Z" });
    expect(missedRun(afterFallBack, { nowMs: monday, serverTimeZone: "America/Los_Angeles" })).toEqual({ dueAt: "2026-11-02T15:30:00.000Z", count: 1 });
    expect(missedRun(afterFallBack, { nowMs: monday })).toEqual({ dueAt: "2026-11-02T15:30:00.000Z", count: 1 });
    // Saturday 7:30 PDT ran; the inferred offset (PST, from Sunday's next run) puts Saturday's
    // slot an hour late, and the 90-minute slack still counts the run.
    const daily = routine({ schedule: { type: "daily", timeOfDay: "07:30", weekdays: null }, lastRunAt: "2026-10-31T14:30:02.000Z", nextRunAt: "2026-11-01T15:30:00.000Z" });
    const saturdayNight = Date.parse("2026-11-01T06:00:00.000Z");
    expect(missedRun(daily, { nowMs: saturdayNight })).toBeNull();
    expect(missedRun(daily, { nowMs: saturdayNight, serverTimeZone: "America/Los_Angeles" })).toBeNull();
  });

  it("map wall times to instants in a zone, DST included", () => {
    expect(wallTimeInZone("2026-10-14", 450, "America/Los_Angeles")).toBe(Date.parse("2026-10-14T14:30:00.000Z"));
    expect(wallTimeInZone("2026-11-02", 450, "America/Los_Angeles")).toBe(Date.parse("2026-11-02T15:30:00.000Z"));
    // 1:00 AM in Berlin on the spring-forward day is still CET (the jump is at 2:00).
    expect(wallTimeInZone("2026-03-29", 60, "Europe/Berlin")).toBe(Date.parse("2026-03-29T00:00:00.000Z"));
    expect(wallTimeInZone("2026-10-14", 0, "UTC")).toBe(Date.parse("2026-10-14T00:00:00.000Z"));
  });
});

describe("ISO instants without Date", () => {
  it("match toISOString", () => {
    expect(isoAt(0)).toBe("1970-01-01T00:00:00.000Z");
    expect(isoAt(-1)).toBe("1969-12-31T23:59:59.999Z");
    expect(isoAt(Date.parse("2024-02-29T23:59:59.123Z"))).toBe("2024-02-29T23:59:59.123Z");
    expect(isoAt(Date.parse("2026-11-01T08:30:00.000Z"))).toBe("2026-11-01T08:30:00.000Z");
    expect(isoAt(Date.parse("2000-03-01T00:00:00.000Z"))).toBe("2000-03-01T00:00:00.000Z");
  });
});

describe("missed slots on the launcher's word", () => {
  const launcher = (armedSince: Record<string, string | null>) => ({ timeZone: "America/Los_Angeles", armedSince });

  it("are shown only when the launcher reported since when it watched the routine armed", () => {
    // Watched armed since last week: today's skipped slot is missed.
    expect(reportedMissedRun(routine(), { nowMs: NOW, launcher: launcher({ "task-1": "2026-10-07T10:00:00.000Z" }) })).toEqual({ dueAt: "2026-10-14T14:30:00.000Z", count: 1 });
    // No launcher (no token, an older launcher), a routine it hasn't seen armed, or one it saw paused.
    expect(reportedMissedRun(routine(), { nowMs: NOW, launcher: null })).toBeNull();
    expect(reportedMissedRun(routine(), { nowMs: NOW, launcher: launcher({}) })).toBeNull();
    expect(reportedMissedRun(routine(), { nowMs: NOW, launcher: launcher({ "task-1": null }) })).toBeNull();
    // First seen armed after the slot (the launcher came up at 8:10): nothing before it is claimed.
    expect(reportedMissedRun(routine(), { nowMs: NOW, launcher: launcher({ "task-1": "2026-10-14T15:10:00.000Z" }) })).toBeNull();
  });
});

describe("overdue routines", () => {
  it("are late when the next run is 15 minutes past, or a dispatch is stuck", () => {
    expect(overdueRun(routine({ nextRunAt: "2026-10-14T15:40:00.000Z" }), { nowMs: NOW })).toEqual({ kind: "late", dueAt: "2026-10-14T15:40:00.000Z" });
    expect(overdueRun(routine({ nextRunAt: "2026-10-14T15:50:00.000Z" }), { nowMs: NOW })).toBeNull();
    expect(overdueRun(routine({ lastRunStatus: "running", lastRunAt: "2026-10-14T15:30:00.000Z" }), { nowMs: NOW })).toEqual({ kind: "late", dueAt: "2026-10-14T15:30:00.000Z" });
    expect(overdueRun(routine({ enabled: false, nextRunAt: "2026-10-14T10:00:00.000Z" }), { nowMs: NOW })).toBeNull();
  });

  it("are running past the window when the latest run keeps working", () => {
    expect(overdueRun(routine(), { nowMs: NOW, latestRun: { status: "running", startedAt: "2026-10-14T14:30:00.000Z" } })).toEqual({ kind: "running", since: "2026-10-14T14:30:00.000Z" });
    const every30 = routine({ schedule: { type: "interval", everyMs: 30 * MIN }, nextRunAt: "2026-10-14T16:10:00.000Z" });
    expect(overdueRun(every30, { nowMs: NOW, latestRun: { status: "running", startedAt: "2026-10-14T15:20:00.000Z" } })?.kind).toBe("running");
    expect(overdueRun(every30, { nowMs: NOW, latestRun: { status: "running", startedAt: "2026-10-14T15:40:00.000Z" } })).toBeNull();
    expect(overdueRun(routine(), { nowMs: NOW, latestRun: { status: "completed", startedAt: "2026-10-14T10:00:00.000Z" } })).toBeNull();
  });
});

describe("the routine row's marker", () => {
  it("says Missed with the slot's time, and Run now is the fix", () => {
    const missed = missedRun(routine(), { nowMs: NOW, serverTimeZone: "America/Los_Angeles" });
    const marker = routineMarker(routine(), { ...LA, missed });
    expect(marker).toMatchObject({ kind: "missed", label: "Missed 7:30 AM", tone: "warn" });
    expect(marker.title).toContain("the server skips a fixed-time run more than 10 minutes late");
    // Catch up on start off: the same marker, muted (the slot skipped while off is expected).
    expect(routineMarker(routine(), { ...LA, missed, missedQuietly: true })).toMatchObject({ kind: "missed", label: "Missed 7:30 AM", tone: "muted" });
  });

  it("ranks the newest news first", () => {
    const missed = { dueAt: "2026-10-14T14:30:00.000Z", count: 1 };
    const failedYesterday = { kind: "failed" as const, reason: "Gmail is disconnected", resets: null, resetAt: null, at: "2026-10-13T14:30:00.000Z" };
    expect(routineMarker(routine(), { ...LA, missed, outcome: failedYesterday }).kind).toBe("missed");
    expect(routineMarker(routine(), { ...LA, outcome: failedYesterday })).toMatchObject({ kind: "failed", title: "Failed last time: Gmail is disconnected" });
    expect(routineMarker(routine(), { ...LA, waitingSince: "2026-10-14T14:31:00.000Z", missed }).kind).toBe("needs-you");
  });

  it("names a plan limit, a limit pause, and a quiet day", () => {
    const limit = { kind: "limit" as const, reason: "You've hit your session limit · resets 4:10pm", resets: "4:10pm", resetAt: null, at: "2026-10-14T14:30:00.000Z" };
    expect(routineMarker(routine({ lastRunAt: "2026-10-14T14:30:04.000Z" }), { ...LA, outcome: limit })).toMatchObject({ kind: "limit", label: "Plan limit", title: "Its last run hit the plan limit · resets 4:10pm" });
    expect(routineMarker(routine({ enabled: false, nextRunAt: null }), { ...LA, pausedByLimit: { resumesAt: "2026-10-15T07:00:00.000Z" } })).toMatchObject({
      kind: "limit-paused",
      label: "Limit",
      title: "Paused by today's automatic-run limit · resumes tomorrow at 12:00 AM",
    });
    const quiet = { kind: "quiet" as const, reason: null, resets: null, resetAt: null, at: "2026-10-14T14:30:00.000Z" };
    expect(routineMarker(routine({ lastRunAt: "2026-10-14T14:30:04.000Z" }), { ...LA, outcome: quiet })).toMatchObject({ kind: "today", title: "Ran today at 7:30 AM: nothing new" });
  });

  it("calls a stuck scheduler overdue", () => {
    const overdue = overdueRun(routine({ nextRunAt: "2026-10-14T15:30:00.000Z" }), { nowMs: NOW });
    expect(routineMarker(routine({ nextRunAt: "2026-10-14T15:30:00.000Z" }), { ...LA, overdue })).toMatchObject({ kind: "overdue", label: "Overdue" });
  });
});

describe("a run that outlasts its interval (R3-014)", () => {
  // Every 15 minutes; Run now at 10:17 PM runs ~25 minutes; T3 queues the 10:32 fire behind it.
  const every15 = routine({ schedule: { type: "interval", everyMs: 15 * MIN }, nextRunAt: "2026-10-15T05:47:39.000Z" });
  const chat = {
    runs: [
      run("r1", 1, "running", "task-1", "2026-10-15T05:17:38.000Z"),
      run("r2", 2, "queued", "task-1", "2026-10-15T05:32:39.000Z"),
    ],
    items: [],
  } as unknown as Pick<ThreadChatView, "runs" | "items">;
  const at1034 = Date.parse("2026-10-15T05:34:00.000Z");

  it("measures Overdue from the run that is working, not the fire queued behind it", () => {
    const working = routineWorkingRuns(chat).get("task-1");
    expect(working).toMatchObject({ runId: "r1", startedAt: "2026-10-15T05:17:38.000Z" });
    expect(overdueRun(every15, { nowMs: at1034, latestRun: working ?? null })).toEqual({ kind: "running", since: "2026-10-15T05:17:38.000Z" });
    // Before: the queued run's start reset the window, and Overdue never came.
    expect(overdueRun(every15, { nowMs: at1034, latestRun: { status: "queued", startedAt: "2026-10-15T05:32:39.000Z" } })).toBeNull();
  });

  it("names the working run in the row, with the queued fire noted", () => {
    const outcome = routineRunOutcomes(chat).get("task-1")!;
    expect(outcome).toMatchObject({ runId: "r1", kind: "active", at: "2026-10-15T05:17:38.000Z", queuedRuns: 1 });
    const overdue = overdueRun(every15, { nowMs: at1034, latestRun: routineWorkingRuns(chat).get("task-1") ?? null });
    const options = { nowMs: at1034, timeZone: "America/Los_Angeles", locale: "en-US" };
    expect(routineMarker(every15, { ...options, outcome, overdue })).toMatchObject({
      kind: "overdue",
      title: "Its run has been working since 10:17 PM, past its window · another fire is queued behind it",
    });
    // Inside the window it is Running, still from 10:17 PM.
    expect(routineMarker(every15, { ...options, nowMs: Date.parse("2026-10-15T05:30:00.000Z"), outcome })).toMatchObject({ kind: "running", title: "Working on its run from 10:17 PM · another fire is queued behind it" });
    // A queued fire alone (waiting behind the owner's message) doesn't hide the last finished run.
    const finished = { runs: [run("r0", 1, "completed", "task-1", "2026-10-15T05:00:00.000Z"), run("r9", 2, "queued", "task-1", "2026-10-15T05:15:00.000Z")], items: [] } as unknown as Pick<ThreadChatView, "runs" | "items">;
    expect(routineRunOutcomes(finished).get("task-1")).toMatchObject({ runId: "r0", kind: "ok", queuedRuns: 1 });
    expect(routineWorkingRuns(finished).size).toBe(0);
  });
});

describe("a routine fired behind a card nobody has answered (qa-fresh Q-04)", () => {
  // A template Bot's intro run asks its questions and waits; Run now's fire queues behind it.
  const intro = { id: "intro", ordinal: 1, status: "waiting", scheduledTaskId: null, requestedAt: "2026-10-14T15:00:00.000Z", startedAt: "2026-10-14T15:00:00.000Z", workStartedAt: null, completedAt: null, userMessageId: "m0" };
  const question = { requestId: "q1", runId: "intro", createdAt: "2026-10-14T15:00:01.000Z", live: true };
  const fired = routine({ lastRunAt: "2026-10-14T15:24:00.000Z", lastRunStatus: "succeeded", runCount: 1 });
  const chat = {
    runs: [intro, run("r1", 2, "queued", "task-1", "2026-10-14T15:24:00.000Z")],
    items: [],
    pending: { approvals: [], questions: [question] },
  } as unknown as Pick<ThreadChatView, "runs" | "items" | "pending">;

  it("says it waits for your answer, never Running or Ran", () => {
    const outcome = routineRunOutcomes(chat).get("task-1")!;
    expect(outcome).toMatchObject({ runId: "r1", kind: "active", waitsOn: "you", queuedRuns: 0 });
    expect(routineMarker(fired, { ...LA, outcome })).toMatchObject({ kind: "needs-you", label: "Needs you", title: "It runs once you answer the card in the chat" });
    // T3 counted the fire; it hasn't run.
    expect(lastRunLine(fired, { ...LA, outcome })).toBe("Never ran · a run waits for your answer in the chat");
    expect(lastRunLine(routine({ runCount: 4 }), { ...LA, outcome })).toBe("Ran 3 times · a run waits for your answer in the chat");
  });

  it("behind a reply that works, it is queued; once it runs it is working; once it ends it ran", () => {
    const busy = { ...chat, runs: [{ ...intro, status: "running" }, chat.runs[1]], pending: { approvals: [], questions: [] } } as typeof chat;
    const queued = routineRunOutcomes(busy).get("task-1")!;
    expect(queued.waitsOn).toBe("work");
    expect(routineMarker(fired, { ...LA, outcome: queued })).toMatchObject({ kind: "running", label: "Queued", title: "It runs after the reply that's working now" });
    expect(lastRunLine(fired, { ...LA, outcome: queued })).toBe("Never ran · a run is queued");
    const working = routineRunOutcomes({ ...busy, runs: [{ ...intro, status: "completed" }, run("r1", 2, "running", "task-1", "2026-10-14T15:24:00.000Z")] } as typeof chat).get("task-1")!;
    expect(working.waitsOn).toBeNull();
    expect(routineMarker(fired, { ...LA, outcome: working }).label).toBe("Running");
    expect(lastRunLine(fired, { ...LA, outcome: working })).toBe("Never ran · a run is working");
    const done = routineRunOutcomes({ ...busy, runs: [{ ...intro, status: "completed" }, run("r1", 2, "completed", "task-1", "2026-10-14T15:24:00.000Z")] } as typeof chat).get("task-1")!;
    expect(done.waitsOn).toBeNull();
    expect(lastRunLine(fired, { ...LA, outcome: done })).toBe("Ran once · last today at 8:24 AM");
    // Cut short by a Stop or a restart (T3: interrupted): ended, but it didn't run to the end.
    const cut = routineRunOutcomes({ ...busy, runs: [{ ...intro, status: "completed" }, run("r1", 2, "interrupted", "task-1", "2026-10-14T15:24:00.000Z")] } as typeof chat).get("task-1")!;
    expect(cut.kind).toBe("stopped");
    expect(lastRunLine(fired, { ...LA, outcome: cut })).toBe("Never ran · its last run didn't finish");
    expect(lastRunLine(routine({ runCount: 3 }), { ...LA, outcome: cut })).toBe("Ran 2 times · its last run didn't finish");
    expect(routineMarker(fired, { ...LA, outcome: { ...cut, at: fired.lastRunAt } })).toMatchObject({ kind: "today", title: "Its run today at 8:24 AM didn't finish" });
    // Without the chat (no outcome), T3's count as before.
    expect(lastRunLine(fired, LA)).toBe("Ran once · last today at 8:24 AM");
  });

  it("a fire queued behind the card after an earlier run finished waits for you too", () => {
    const later = { ...chat, runs: [run("r0", 1, "completed", "task-1", "2026-10-14T14:30:00.000Z"), { ...intro, ordinal: 2 }, run("r1", 3, "queued", "task-1", "2026-10-14T15:24:00.000Z")] } as typeof chat;
    const outcome = routineRunOutcomes(later).get("task-1")!;
    expect(outcome).toMatchObject({ runId: "r0", queuedRuns: 1, waitsOn: "you" });
    expect(routineMarker(routine({ runCount: 2 }), { ...LA, outcome }).kind).toBe("needs-you");
    expect(lastRunLine(routine({ runCount: 2 }), { ...LA, outcome })).toBe("Ran once · a run waits for your answer in the chat");
  });
});

describe("routine titles on display (R3-011)", () => {
  // As escapes: never literal hidden characters in source.
  const sneaky = "qa3 hid\u202Eden\u200B title";

  it("lose bidi overrides and zero-width characters, and stay on one line", () => {
    expect(routineTitle(sneaky)).toBe("qa3 hidden title");
    expect(routineTitle("Morning\n  scan\u2066")).toBe("Morning scan");
    expect(routineTitle("\u200B\u202E")).toBe("Untitled routine");
    expect(cleanRoutineTitle("\u200B")).toBe("");
  });

  it("are clean in the form and in what it saves", () => {
    const draft = draftFromRoutine(routine({ title: sneaky }))!;
    expect(draft.title).toBe("qa3 hidden title");
    expect(checkDraft({ ...draft, title: "\u202E\u200B" }).ok).toBe(false);
    const target = { environmentId: "e" as never, projectId: "p" as never, homeThreadId: "t" as never, model: { instanceId: "fake", model: "default" } };
    expect(routineInput({ ...draft, title: `  ${sneaky} ` }, { type: "daily", timeOfDay: "07:30" }, target).title).toBe("qa3 hidden title");
  });

  it("are clean in the waiting digest", () => {
    const wait = { routineId: "task-1", requests: [{ requestId: "q", kind: "approval" as const, createdAt: "2026-10-14T15:00:00.000Z", live: true, runId: "r" }], since: "2026-10-14T15:00:00.000Z", answerable: true, queuedRuns: 0 };
    expect(routineDigest(new Map([["task-1", wait]]), new Map([["task-1", sneaky]]), LA)?.text).toBe("qa3 hidden title is waiting on you since 8:00 AM");
  });
});

// A run on a model the provider doesn't offer here (Codex's 404, Bedrock's): said as the chat's card says it.
describe("a routine run on an unavailable model (fix-codex-modelnotfound follow-up 4)", () => {
  it("is failed: model not available, not the provider's sentence", () => {
    const error = { message: "The model `gpt-6.1-sol` does not exist or you do not have access to it.", failureClass: "provider_error", resetAt: null };
    expect(runOutcome({ status: "failed", finalReply: null, error })).toMatchObject({ kind: "error", reason: "model not available" });
    // Any other failure keeps its words.
    expect(runOutcome({ status: "failed", finalReply: null, error: { ...error, message: "Disk full" } })).toMatchObject({ kind: "error", reason: "Disk full" });
  });
});

import { describe, expect, it } from "vite-plus/test";

import { nextChatAnnouncement, nextRosterAnnouncement } from "./announce.ts";
import { SELF_ANSWER_GRACE_MS } from "../chat/selfAnswer.ts";
import { holdRows, withHeldRows, WORKING_EXIT_GRACE_MS } from "./grace.ts";
import { buildRosterView, type RosterBotInput, type RosterRow } from "./view.ts";

const row = (slug: string, status: RosterRow["status"], extra: Partial<RosterRow> = {}): RosterRow =>
  ({
    slug,
    name: slug,
    label: null,
    avatar: null,
    pinned: false,
    section: null,
    status,
    statusWord: status === "working" ? "Working" : null,
    statusLine: status === "working" ? "Writing the digest" : "Done: the digest",
    unread: status === "unread",
    activityAt: null,
    threadId: `${slug}-home`,
    latestRunCompletedAt: null,
    canMarkUnread: false,
    stoppable: status === "working",
    activeRunId: status === "working" ? "run-1" : null,
    pendingRequestId: null,
    handoffWaiting: false,
    primary: false,
    waitingOnYou: false,
    ...extra,
  }) as RosterRow;

describe("holdRows (the Working grace and a new card's)", () => {
  it("keeps a Bot that stopped working on Working for 2 s, then lets it go", () => {
    const first = holdRows(null, [row("ana", "working")], 1_000);
    expect(first.nextDeadline).toBeNull();
    const stopped = holdRows(first.memory, [row("ana", "unread")], 2_000);
    expect(stopped.rows[0]).toMatchObject({ status: "working", statusWord: "Working", statusLine: "Writing the digest", unread: false, stoppable: false });
    expect(stopped.nextDeadline).toBe(2_000 + WORKING_EXIT_GRACE_MS);
    // The deadline holds from the first moment it stopped, not from each render.
    const later = holdRows(stopped.memory, [row("ana", "unread")], 3_500);
    expect(later.rows[0]?.status).toBe("working");
    expect(later.nextDeadline).toBe(4_000);
    const after = holdRows(later.memory, [row("ana", "unread")], 4_000);
    expect(after.rows[0]?.status).toBe("unread");
    expect(after.nextDeadline).toBeNull();
  });

  it("never flickers a chained run: it works again inside the window", () => {
    const working = holdRows(null, [row("ana", "working")], 0);
    const between = holdRows(working.memory, [row("ana", "idle")], 100);
    expect(between.rows[0]?.status).toBe("working");
    const again = holdRows(between.memory, [row("ana", "working", { activeRunId: "run-2" })], 900);
    expect(again.rows[0]).toMatchObject({ status: "working", activeRunId: "run-2" });
    expect(again.nextDeadline).toBeNull();
  });

  it("shows a failure at once", () => {
    const working = holdRows(null, [row("bo", "working")], 0);
    const next = holdRows(working.memory, [row("bo", "error")], 10);
    expect(next.rows[0]?.status).toBe("error");
    expect(next.nextDeadline).toBeNull();
  });

  it("keeps a card a run raised out of sight as long as the chat does, so one the level answers never shows", () => {
    const working = holdRows(null, [row("ana", "working")], 0);
    const raised = holdRows(working.memory, [row("ana", "needs-you", { pendingRequestId: "r1", statusLine: "Wants to run a command" })], 100);
    expect(raised.rows[0]).toMatchObject({ status: "working", statusLine: "Writing the digest", pendingRequestId: "r1" });
    expect(raised.nextDeadline).toBe(100 + SELF_ANSWER_GRACE_MS);
    // The level allowed it: the run goes on, and the row never said it needed you.
    const answered = holdRows(raised.memory, [row("ana", "working")], 400);
    expect(answered.rows[0]?.status).toBe("working");
    expect(answered.nextDeadline).toBeNull();
  });

  it("holds a card that arrives before the roster saw the run start, showing the row as it was", () => {
    const quiet = holdRows(null, [row("ana", "idle", { statusLine: "Approved." })], 0);
    const raised = holdRows(quiet.memory, [row("ana", "needs-you", { pendingRequestId: "r1", statusLine: "Wants to run a command" })], 50);
    expect(raised.rows[0]).toMatchObject({ status: "idle", statusLine: "Approved.", pendingRequestId: "r1" });
    // Answered and the run done inside the hold: it never showed the card.
    expect(holdRows(raised.memory, [row("ana", "idle", { statusLine: "Approved." })], 300).rows[0]?.status).toBe("idle");
  });

  it("shows a card nobody answered once the chat would dock it, and keeps showing it", () => {
    const working = holdRows(null, [row("ana", "working")], 0);
    const raised = holdRows(working.memory, [row("ana", "needs-you", { pendingRequestId: "r1" })], 100);
    const docked = holdRows(raised.memory, [row("ana", "needs-you", { pendingRequestId: "r1" })], 100 + SELF_ANSWER_GRACE_MS);
    expect(docked.rows[0]?.status).toBe("needs-you");
    expect(docked.nextDeadline).toBeNull();
    expect(holdRows(docked.memory, [row("ana", "needs-you", { pendingRequestId: "r1" })], 5_000).rows[0]?.status).toBe("needs-you");
    // A second card is new again: the row keeps the first one's words until it would dock.
    const second = holdRows(docked.memory, [row("ana", "needs-you", { pendingRequestId: "r2", statusLine: "Wants to edit files" })], 5_000);
    expect(second.rows[0]).toMatchObject({ status: "needs-you", statusLine: "Done: the digest", pendingRequestId: "r2" });
    expect(second.nextDeadline).toBe(5_000 + SELF_ANSWER_GRACE_MS);
  });

  it("shows a card that was there before the roster at once, then and later", () => {
    const rows = [row("ana", "needs-you", { pendingRequestId: "r1" })];
    const first = holdRows(null, rows, 0);
    expect(first.rows).toBe(rows);
    expect(holdRows(first.memory, rows, 10).rows).toBe(rows);
  });

  it("holds nothing for a Bot it never saw working, and returns the rows as given", () => {
    const rows = [row("ana", "idle")];
    expect(holdRows(null, rows, 0).rows).toBe(rows);
  });

  it("puts the held rows in every list of the view, with its counts", () => {
    const input = (slug: string, status: "running" | "idle", pinned = false): RosterBotInput => ({
      slug,
      name: slug,
      label: null,
      avatar: null,
      placement: { section: null, pinned, hidden: false },
      thread: { id: `${slug}-home`, status, pendingRuntimeRequest: null, lastError: null, latestRunCompletedAt: null, lastVisitedAt: null, activityRunStatus: null, updatedAt: "2026-10-14T08:00:00.000Z", activeRunId: status === "running" ? "r" : null, lastMessage: null },
    });
    const before = buildRosterView([input("ana", "running", true), input("bo", "idle")]);
    const view = buildRosterView([input("ana", "idle", true), input("bo", "idle")]);
    const held = holdRows(holdRows(null, before.order, 0).memory, view.order, 10);
    const shown = withHeldRows(view, held.rows);
    expect(shown.pinned[0]?.status).toBe("working");
    expect(shown.sections[0]?.rows[0]?.status).toBe("working");
    expect(shown.counts).toMatchObject({ working: 1, idle: 1 });
    expect(withHeldRows(view, view.order)).toBe(view);
  });
});

describe("nextRosterAnnouncement (the announcer's baseline)", () => {
  it("is silent on open: the first sighting of every Bot is the baseline", () => {
    const first = nextRosterAnnouncement(null, [row("ana", "needs-you", { pendingRequestId: "r1" }), row("bo", "working")], null);
    expect(first.announcement).toBeNull();
    // A Bot that appears later is a baseline too.
    const second = nextRosterAnnouncement(first.memory, [row("ana", "needs-you", { pendingRequestId: "r1" }), row("bo", "working"), row("cy", "error")], null);
    expect(second.announcement).toBeNull();
  });

  it("reads each change once: needs you, done, failed", () => {
    let memory = nextRosterAnnouncement(null, [row("ana", "working"), row("bo", "working"), row("cy", "idle")], null).memory;
    const step = nextRosterAnnouncement(memory, [row("ana", "unread"), row("bo", "needs-you", { pendingRequestId: "r1" }), row("cy", "error")], null);
    expect(step.announcement).toBe("ana is done. bo needs you. cy failed");
    memory = step.memory;
    expect(nextRosterAnnouncement(memory, [row("ana", "unread"), row("bo", "needs-you", { pendingRequestId: "r1" }), row("cy", "error")], null).announcement).toBeNull();
    // A second card while it still needs you is news.
    expect(nextRosterAnnouncement(memory, [row("ana", "unread"), row("bo", "needs-you", { pendingRequestId: "r2" }), row("cy", "error")], null).announcement).toBe("bo needs you");
  });

  it("leaves the open chat's Bot to the chat's own announcer", () => {
    const memory = nextRosterAnnouncement(null, [row("ana", "working")], "ana").memory;
    expect(nextRosterAnnouncement(memory, [row("ana", "idle")], "ana").announcement).toBeNull();
  });
});

describe("nextChatAnnouncement", () => {
  const chat = (state: "working" | "needs-you" | "idle", waitingOn: string | null = null, key = "t1") => ({ key, name: "Ana", state, waitingOn });

  it("is silent on open and on switching chats", () => {
    expect(nextChatAnnouncement(null, chat("needs-you", "Change files")).announcement).toBeNull();
    expect(nextChatAnnouncement(chat("idle"), chat("working", null, "t2")).announcement).toBeNull();
  });

  it("says working, needs you (with what) and done, once per turn", () => {
    expect(nextChatAnnouncement(chat("idle"), chat("working")).announcement).toBe("Ana is working");
    expect(nextChatAnnouncement(chat("working"), chat("working")).announcement).toBeNull();
    expect(nextChatAnnouncement(chat("working"), chat("needs-you", "Change files (1 of 2)")).announcement).toBe("Ana needs you: Change files (1 of 2)");
    expect(nextChatAnnouncement(chat("needs-you", "Change files (1 of 2)"), chat("needs-you", "Change files (1 of 2)")).announcement).toBeNull();
    // Inside the dock (a second card, one of two answered) the dock's own region speaks: never both.
    expect(nextChatAnnouncement(chat("needs-you", "Change files (1 of 2)"), chat("needs-you", "Run a command (1 of 1)")).announcement).toBeNull();
    expect(nextChatAnnouncement(chat("needs-you", "Change files"), chat("needs-you", "Change files (1 of 2)")).announcement).toBeNull();
    expect(nextChatAnnouncement(chat("working"), chat("idle")).announcement).toBe("Ana is done");
    expect(nextChatAnnouncement(chat("needs-you", "Run a command"), chat("idle")).announcement).toBeNull();
  });
});

describe("holdRows while the computer can't be reached", () => {
  it("holds no Working for a row that stops working because the page can't reach the computer", () => {
    const first = holdRows(null, [row("ana", "working")], 1_000);
    const away = holdRows(first.memory, [row("ana", "idle", { workUnknown: true })], 1_200);
    expect(away.rows[0]!.status).toBe("idle");
    expect(away.nextDeadline).toBeNull();
    // A run that really ended still keeps Working for its grace.
    const ended = holdRows(first.memory, [row("ana", "idle")], 1_200);
    expect(ended.rows[0]!.status).toBe("working");
  });
});

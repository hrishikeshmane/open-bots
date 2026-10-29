import { describe, expect, it } from "vite-plus/test";

import { nextChatAnnouncement, nextRosterAnnouncement } from "./announce.ts";
import { holdWorking, withHeldRows, WORKING_EXIT_GRACE_MS } from "./grace.ts";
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

describe("holdWorking (the 2 s Working grace)", () => {
  it("keeps a Bot that stopped working on Working for 2 s, then lets it go", () => {
    const first = holdWorking(null, [row("ana", "working")], 1_000);
    expect(first.nextDeadline).toBeNull();
    const stopped = holdWorking(first.memory, [row("ana", "unread")], 2_000);
    expect(stopped.rows[0]).toMatchObject({ status: "working", statusWord: "Working", statusLine: "Writing the digest", unread: false, stoppable: false });
    expect(stopped.nextDeadline).toBe(2_000 + WORKING_EXIT_GRACE_MS);
    // The deadline holds from the first moment it stopped, not from each render.
    const later = holdWorking(stopped.memory, [row("ana", "unread")], 3_500);
    expect(later.rows[0]?.status).toBe("working");
    expect(later.nextDeadline).toBe(4_000);
    const after = holdWorking(later.memory, [row("ana", "unread")], 4_000);
    expect(after.rows[0]?.status).toBe("unread");
    expect(after.nextDeadline).toBeNull();
  });

  it("never flickers a chained run: it works again inside the window", () => {
    const working = holdWorking(null, [row("ana", "working")], 0);
    const between = holdWorking(working.memory, [row("ana", "idle")], 100);
    expect(between.rows[0]?.status).toBe("working");
    const again = holdWorking(between.memory, [row("ana", "working", { activeRunId: "run-2" })], 900);
    expect(again.rows[0]).toMatchObject({ status: "working", activeRunId: "run-2" });
    expect(again.nextDeadline).toBeNull();
  });

  it("shows a card or a failure at once", () => {
    const working = holdWorking(null, [row("ana", "working"), row("bo", "working")], 0);
    const next = holdWorking(working.memory, [row("ana", "needs-you", { pendingRequestId: "r1" }), row("bo", "error")], 10);
    expect(next.rows.map((entry) => entry.status)).toEqual(["needs-you", "error"]);
    expect(next.nextDeadline).toBeNull();
  });

  it("holds nothing for a Bot it never saw working, and returns the rows as given", () => {
    const rows = [row("ana", "idle")];
    expect(holdWorking(null, rows, 0).rows).toBe(rows);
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
    const held = holdWorking(holdWorking(null, before.order, 0).memory, view.order, 10);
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

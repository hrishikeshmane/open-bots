// @vitest-environment jsdom
/**
 * A Bot's sidebar row while this page can't reach the computer (bot-kit roster `unreachable`, the
 * chat's own test): the last shell heard says it is at work, but nobody knows if it still is. The
 * row says what it says at rest (its last message), with no Working word, no working badge and a
 * still face; a card that needs you stays. When the computer is back it says Working again.
 */
import { toRosterRow, type RosterBotInput, type RosterThread } from "@open-bots/bot-kit/roster";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("../channels/store", () => ({ useChannels: () => null, boundSurfacesOf: () => [] }));

const { RowBody } = await import("./RowBody");
const { RosterAvatar, StatusDot, StatusSlot, rowDot } = await import("./parts");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const thread = (patch: Partial<RosterThread> = {}): RosterThread => ({
  id: "t1",
  status: "running",
  pendingRuntimeRequest: null,
  lastError: null,
  latestRunCompletedAt: "2026-10-14T09:00:00.000Z",
  lastVisitedAt: "2026-10-14T10:00:00.000Z",
  activityRunStatus: null,
  updatedAt: "2026-10-14T09:00:00.000Z",
  activeRunId: "run-1",
  lastMessage: { role: "assistant", text: "Sorted 14 emails.", fromUser: false },
  ...patch,
});
const bot = (patch: Partial<RosterThread> = {}): RosterBotInput => ({
  slug: "inbox-triage",
  name: "Inbox Triage",
  label: null,
  avatar: { shape: "kit", color: "#5b8def" },
  placement: { section: null, pinned: false, hidden: false },
  thread: thread(patch),
});

/** The row as the sidebar draws it: its face and badge, its name line's word or time and dot, its line. */
function draw(unreachable: boolean, patch: Partial<RosterThread> = {}) {
  const row = toRosterRow(bot(patch), { unreachable });
  act(() => root.render(createElement("div", {}, createElement(RosterAvatar, { badge: "list", row, size: 36 }), createElement(StatusSlot, { row, time: "9:00 AM" }), createElement(StatusDot, { status: rowDot(row) }), createElement(RowBody, { row, time: "9:00 AM" }))));
  return {
    line: host.querySelector("[data-testid=roster-status-line]")?.textContent ?? null,
    word: host.querySelector("[data-testid=roster-status-word]")?.textContent ?? null,
    badge: host.querySelector("[data-badge]")?.getAttribute("data-badge") ?? null,
    face: host.querySelector("[data-avatar-state]")?.getAttribute("data-avatar-state") ?? null,
  };
}

describe("a sidebar row while the computer can't be reached", () => {
  it("says no Working: its last message, no Working word or badge, a still face", () => {
    const live = draw(false);
    expect([live.line, live.word, live.badge, live.face]).toEqual(["Working…", "Working", "working", "working"]);
    const away = draw(true);
    expect(away.line).toBe("Sorted 14 emails.");
    expect(away.word).toBeNull();
    expect(away.badge).toBeNull();
    expect(host.textContent).not.toContain("Working");
    // Seen at work, then the computer goes away: no finish is played (nobody knows it finished).
    expect(away.face).not.toBe("done");
    expect(away.face).not.toBe("working");
  });

  it("keeps a card that needs you", () => {
    const away = draw(true, { pendingRuntimeRequest: { id: "q1", kind: "user_input" } });
    expect([away.line, away.word, away.badge]).toEqual(["Has a question", "Question", "needs-you"]);
  });

  it("says Working again when the computer is back", () => {
    draw(false);
    draw(true);
    const back = draw(false);
    expect([back.line, back.word, back.badge, back.face]).toEqual(["Working…", "Working", "working", "working"]);
  });
});

// @vitest-environment jsdom
/**
 * A desktop row's body (shell design §2): the name and ONE preview line; unread adds the time at
 * the name's end and the dot at the line's end; a Bot whose name hasn't loaded draws a placeholder,
 * never its slug.
 */
import { toRosterRow, type RosterBotInput } from "@open-bots/bot-kit/roster";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("../channels/store", () => ({ useChannels: () => null, boundSurfacesOf: () => [] }));

const { RowBody } = await import("./RowBody");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

const bot = (overrides: Partial<RosterBotInput> = {}): RosterBotInput => ({
  slug: "inbox-triage",
  name: "Inbox Triage",
  label: null,
  avatar: { shape: "kit", color: "#5b8def" },
  placement: { section: null, pinned: false, hidden: false },
  thread: {
    id: "t1",
    status: "idle",
    pendingRuntimeRequest: null,
    lastError: null,
    latestRunCompletedAt: "2026-10-14T09:00:00.000Z",
    lastVisitedAt: "2026-10-14T10:00:00.000Z",
    activityRunStatus: null,
    updatedAt: "2026-10-14T09:00:00.000Z",
    activeRunId: null,
    lastMessage: { role: "assistant", text: "Sorted 14 emails. Two need a reply.", fromUser: false },
  },
  ...overrides,
});

function render(input: RosterBotInput) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(RowBody, { row: toRosterRow(input), time: "9:00 AM" })));
  return host;
}

describe("RowBody", () => {
  it("a read row: the name and one muted line, no time and no dot", () => {
    const view = render(bot());
    expect(view.querySelector("[data-testid=roster-name]")?.textContent).toBe("Inbox Triage");
    expect(view.querySelectorAll("[data-testid=roster-status-line]")).toHaveLength(1);
    expect(view.querySelector("[data-testid=roster-status-line]")?.className).toContain("text-muted-foreground");
    expect(view.querySelector("[data-testid=roster-time]")).toBeNull();
    expect(view.querySelector("[data-status-dot]")).toBeNull();
  });

  it("a right-to-left line starts under the name, not at the row's far end", () => {
    const view = render(bot({ thread: { ...bot().thread!, lastMessage: { role: "assistant", text: "מיינתי 14 הודעות.", fromUser: false } } }));
    const line = view.querySelector("[data-testid=roster-status-line]")!;
    expect(line.getAttribute("dir")).toBe("auto");
    expect(line.className.split(/\s+/)).toContain("text-left");
  });

  it("an unread row: the time at the name's end, the dot, the line in the body colour", () => {
    const view = render(bot({ thread: { ...bot().thread!, lastVisitedAt: "2026-10-14T08:00:00.000Z" } }));
    expect(view.querySelector("[data-testid=roster-time]")?.textContent).toBe("9:00 AM");
    expect(view.querySelector("[data-status-dot]")?.getAttribute("data-status-dot")).toBe("unread");
    expect(view.querySelector("[data-testid=roster-status-line]")?.className).toContain("text-foreground");
  });

  it("a Bot whose bot.json is still being read and was never seen named: a placeholder, never the slug; the line stays", () => {
    const view = render(bot({ name: "inbox-triage", avatar: null, nameLoading: true }));
    expect(view.querySelector("[data-testid=roster-row-loading]")).not.toBeNull();
    expect(view.textContent).not.toContain("inbox-triage");
    expect(view.querySelector("[data-testid=roster-status-line]")?.textContent).toBe("Sorted 14 emails. Two need a reply.");
  });

  it("a Bot named after its folder, once read, shows that name", () => {
    const view = render(bot({ name: "inbox-triage" }));
    expect(view.querySelector("[data-testid=roster-name]")?.textContent).toBe("inbox-triage");
  });
});

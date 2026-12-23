// @vitest-environment jsdom
/**
 * A room's dock (v0.5 QA bugs 5 and 10): a member's card sits above the composer like a chat's
 * decisions dock, names the Bot that asks, and shows Deny and Allow once as the dock does (Deny
 * first, both outlined, nothing else); what goes after it (the queued messages) sits below it.
 */
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const { RoomDock } = await import("./RoomDock");

class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= Observer as never;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type ApprovalRow = Extract<BotFeedRow, { kind: "approval" }>;
const row = (id: string): ApprovalRow =>
  ({
    kind: "approval",
    key: `request:${id}`,
    approval: { requestId: id, requestKind: "command", createdAt: "2026-10-19T09:00:00Z", prompt: null, appName: null, options: null, live: true, runId: "run-1" },
    title: "Run a command?",
    subtitle: "",
    detail: "npm run release",
    detailIsCommand: true,
    meta: null,
    app: null,
    toolName: null,
    connector: false,
    toolClass: null,
    web: null,
    // As a seat's feed derives them: Deny is a ghost button in the feed card's own tones.
    actions: [
      { decision: "accept", label: "Allow once", tone: "primary", warning: null },
      { decision: "decline", label: "Deny", tone: "ghost", warning: null },
    ],
    via: "approval",
    answers: null,
    note: "Asked in Launch crew. Allow once or Deny: nothing here is kept for later.",
    request: { tool: null, kind: "command", prompt: null, inputLabel: "Command", input: "npm run release", inputTruncated: false },
    ended: null,
    toolItemId: null,
    needsFullInput: false,
    header: null,
    continues: false,
  }) as unknown as ApprovalRow;

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

async function render(count: number, after?: string, phone = false) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const respond = vi.fn(async (_decision: string) => null);
  const names = ["Chief of Staff", "Writer"];
  const decisions = Array.from({ length: count }, (_, index) => ({
    slug: `bot-${index}`,
    bot: { name: names[index]!, shape: null, color: null, description: null },
    row: row(`r${index}`),
    respond,
    answer: async () => null,
    held: null,
    place: null,
  }));
  await act(async () => root!.render(createElement(RoomDock, { decisions, phone, roomSlug: "launch-crew", after: after ? createElement("p", { "data-testid": "after" }, after) : undefined })));
  return { host: host!, respond };
}

describe("a room's dock", () => {
  it("shows nothing when no card waits", async () => {
    const { host } = await render(0);
    expect(host.querySelector("[data-testid=room-dock]")).toBeNull();
  });

  it("docks the member's card, names who asks, and shows Deny then Allow once, both outlined", async () => {
    const { host, respond } = await render(1);
    const card = host.querySelector("[data-testid=room-dock] [data-testid=room-card]");
    expect(card?.getAttribute("data-member")).toBe("bot-0");
    expect(card?.querySelector("[data-testid=room-card-asker]")?.textContent).toBe("Chief of Staff");
    const buttons = [...card!.querySelectorAll("[data-decision]")];
    expect(buttons.map((button) => button.textContent)).toEqual(["Deny", "Allow once"]);
    // The dock's tones (PendingApproval): Deny is outlined like Allow once, never a ghost.
    expect(buttons.map((button) => button.getAttribute("data-tone"))).toEqual(["secondary", "primary"]);
    expect(card?.querySelector("[data-testid=approval-note]")?.textContent).toMatch(/^Asked in Launch crew/);
    await act(async () => (buttons[0] as HTMLElement).click());
    expect(respond).toHaveBeenCalledWith("decline");
  });

  it("at 390 keeps the note to where it was asked (v0.5 review: the card was 40% of the screen)", async () => {
    const { host } = await render(1, undefined, true);
    expect(host.querySelector("[data-testid=approval-note]")?.textContent).toBe("Asked in Launch crew.");
  });

  it("two members' cards: one in front, the other named on the Also waiting line; Show swaps them", async () => {
    const { host } = await render(2);
    expect(host.querySelector("[data-testid=room-dock]")?.getAttribute("data-count")).toBe("2");
    // One card mounts (T3 deleted the peeking stack, #25401); it keeps its place, "1 of 2".
    expect([...host.querySelectorAll("[data-testid=room-card-asker]")].map((node) => node.textContent)).toEqual(["Chief of Staff"]);
    expect([...host.querySelectorAll("[data-testid=dock-count]")].map((node) => node.textContent)).toEqual(["1 of 2"]);
    expect(host.querySelector("[data-testid=dock-also-waiting-text]")?.textContent).toBe("Also waiting: Run a command (Writer)");
    expect(host.querySelector("[data-slot=composer-banner-peek]")).toBeNull();
    // The same live region as a Bot chat's dock, with who asks.
    const spoken = () => host.querySelector("[data-testid=room-dock] [aria-live=polite][data-testid=dock-announcement]")?.textContent;
    expect(spoken()).toBe("Waiting on you: Run a command, from Chief of Staff (1 of 2)");
    await act(async () => host.querySelector<HTMLButtonElement>("[data-testid=dock-also-waiting-show]")!.click());
    expect(spoken()).toBe("Waiting on you: Run a command, from Writer (2 of 2)");
    expect([...host.querySelectorAll("[data-testid=room-card-asker]")].map((node) => node.textContent)).toEqual(["Writer"]);
    expect([...host.querySelectorAll("[data-testid=dock-count]")].map((node) => node.textContent)).toEqual(["2 of 2"]);
    expect(host.querySelector("[data-testid=dock-also-waiting-text]")?.textContent).toBe("Also waiting: Run a command (Chief of Staff)");
  });

  it("puts what goes after the card below it, outside the card's frame (QA v0.5)", async () => {
    const { host } = await render(1, "Your next message goes after Chief of Staff answers.");
    const card = host.querySelector("[data-testid=room-card]")!;
    const after = host.querySelector("[data-testid=after]");
    expect(after).not.toBeNull();
    expect(card.contains(after)).toBe(false);
    expect(card.compareDocumentPosition(after!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // It starts below the card, whole and rounded, with a gap: over its tucked edge it hid the card's bottom (QA MVP).
    const wrap = host.querySelector("[data-testid=room-dock-after]")!;
    expect(wrap.className).toContain("z-20");
    expect(wrap.className).toContain("mt-[calc(1.5rem+1px)]");
  });
  it("the last card answered: its copy fades out of reach, without the queue (the room shows that above the composer), then goes", async () => {
    vi.useFakeTimers();
    try {
      const { host } = await render(1, "Your next message goes after Chief of Staff answers.");
      await act(async () => root!.render(createElement(RoomDock, { decisions: [], phone: false, roomSlug: "launch-crew", after: createElement("p", { "data-testid": "after" }, "Queued") })));
      const leaving = host.querySelector<HTMLElement>("[data-testid=room-dock-leaving]")!;
      expect(leaving.textContent).toContain("Chief of Staff");
      expect(leaving.hasAttribute("inert")).toBe(true);
      expect(leaving.getAttribute("aria-hidden")).toBe("true");
      expect(host.querySelector("[data-testid=after]")).toBeNull();
      await act(async () => vi.advanceTimersByTime(200));
      expect(host.querySelector("[data-testid=room-dock-leaving]")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

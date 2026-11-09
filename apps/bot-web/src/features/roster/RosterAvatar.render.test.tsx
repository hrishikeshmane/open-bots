// @vitest-environment jsdom
/**
 * The avatar's badge for "waiting on you" (research 28 §5 item 1): a Bot whose last reply hands the
 * next step back gets a quiet ring where a card's solid badge would be; a card, work or a failure
 * keeps its own badge.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { RosterAvatar } from "./parts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.useRealTimers();
});

type Row = Parameters<typeof RosterAvatar>[0]["row"];

function badgeOf(row: Row) {
  act(() => root?.unmount());
  host?.remove();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(RosterAvatar, { badge: "list", row, size: 36 })));
  return host.querySelector("[data-badge]")?.getAttribute("data-badge") ?? null;
}

const base = { avatar: null, name: "Ana", waitingOnYou: false } as const;

describe("RosterAvatar: waiting on you", () => {
  it("rings a row whose Bot's reply hands back, idle or unread", () => {
    expect(badgeOf({ ...base, status: "idle", waitingOnYou: true })).toBe("waiting-on-you");
    expect(badgeOf({ ...base, status: "unread", waitingOnYou: true })).toBe("waiting-on-you");
  });

  it("keeps a card's, work's and a failure's badge, and none for a plain idle row", () => {
    expect(badgeOf({ ...base, status: "needs-you" })).toBe("needs-you");
    expect(badgeOf({ ...base, status: "working" })).toBe("working");
    expect(badgeOf({ ...base, status: "error" })).toBe("error");
    expect(badgeOf({ ...base, status: "idle" })).toBe(null);
  });
});

describe("RosterAvatar: the avatar acts out the row", () => {
  const render = (row: Row, badge: "list" | "none" = "list") => act(() => root!.render(createElement(RosterAvatar, { badge, row, size: 36 })));
  const shown = () => host!.querySelector("[data-avatar-state]")?.getAttribute("data-avatar-state") ?? null;
  const fresh = () => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  };

  it("works while the Bot works, asks while it needs you, and hops once when the run ends", () => {
    vi.useFakeTimers();
    fresh();
    render({ ...base, slug: "ana", status: "working" });
    expect(shown()).toBe("working");
    render({ ...base, slug: "ana", status: "idle" });
    expect(shown()).toBe("done");
    act(() => vi.advanceTimersByTime(2_000));
    expect(shown()).toBe("idle");
    render({ ...base, slug: "ana", status: "error" });
    expect(shown()).toBe("needs-you");
  });

  it("stays still where the roster is a list to pick from (no badge)", () => {
    fresh();
    render({ ...base, slug: "ana", status: "working" }, "none");
    expect(shown()).toBe("still");
  });
});

describe("RosterAvatar: the primary Bot", () => {
  it("stars the primary's face at rest, in the same corner badge", () => {
    expect(badgeOf({ ...base, status: "idle", primary: true })).toBe("primary");
    expect(host!.querySelector("[data-badge=primary] [data-testid=roster-primary-star]")).not.toBeNull();
  });

  it("gives the corner to work while the primary works, and the star goes", () => {
    expect(badgeOf({ ...base, status: "working", primary: true })).toBe("working");
    expect(host!.querySelector("[data-testid=roster-primary-star]")).toBeNull();
  });
});

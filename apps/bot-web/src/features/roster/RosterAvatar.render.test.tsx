// @vitest-environment jsdom
/**
 * The avatar's badge for "waiting on you" (research 28 §5 item 1): a Bot whose last reply hands the
 * next step back gets a quiet ring where a card's solid badge would be; a card, work or a failure
 * keeps its own badge.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AVATAR_SHAPES } from "@open-bots/bot-kit/domain";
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

const base = { avatar: { shape: "kit", color: "#5b8def" }, name: "Ana", waitingOnYou: false } as const;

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
    // A failure droops (the avatar's `failed` state) rather than calling for you like a card does.
    render({ ...base, slug: "ana", status: "error" });
    expect(shown()).toBe("failed");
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

describe("RosterAvatar: the face while a load reads bot.json", () => {
  const draw = (row: Row) => act(() => root!.render(createElement(RosterAvatar, { badge: "list", row, size: 36 })));
  const shape = () => host!.querySelector("[data-avatar-shape]")?.getAttribute("data-avatar-shape") ?? null;
  const fresh = () => {
    act(() => root?.unmount());
    host?.remove();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  };

  it("draws no character before the Bot's look is known, never one its slug hashes to", () => {
    fresh();
    draw({ ...base, avatar: null, slug: "zed-unseen", status: "idle" });
    expect(shape()).toBe("pending");
    expect(host!.querySelector("[data-avatar-state]")).toBeNull();
  });

  it("draws the look it showed last time until bot.json is read again", () => {
    fresh();
    // A character of the shipped family, whichever it is (bot-kit AVATAR_FAMILY).
    const own = AVATAR_SHAPES.at(-1)!;
    draw({ ...base, avatar: { shape: own, color: "#123456" }, slug: "zed", status: "idle" });
    expect(shape()).toBe(own);
    fresh();
    draw({ ...base, avatar: null, slug: "zed", status: "idle" });
    expect(shape()).toBe(own);
  });
});

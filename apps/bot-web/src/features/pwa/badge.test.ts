import { describe, expect, it } from "vite-plus/test";

import { badgedFavicon, badgeTitle, botsNeedingYou, pageTitle } from "./badge";

const quiet = { status: "idle", pendingRuntimeRequest: null, lastError: null, latestRunCompletedAt: null, lastVisitedAt: null, activityRunStatus: null };
const asks = { ...quiet, pendingRuntimeRequest: { id: "r1", kind: "command" } };

describe("botsNeedingYou", () => {
  const records = [
    { slug: "a", project: { id: "p-a" }, homeThread: quiet },
    { slug: "b", project: { id: "p-b" }, homeThread: quiet },
    { slug: "c", project: null, homeThread: asks },
  ];
  it("counts each Bot once, whichever of its chats waits on a request", () => {
    expect(botsNeedingYou(records, [{ ...asks, projectId: "p-a" }, { ...asks, projectId: "p-a" }, { ...quiet, projectId: "p-b" }])).toBe(2);
    expect(botsNeedingYou(records, [])).toBe(1);
  });
  it("counts a Bot whose chat holds a handoff or an answer waiting for your tap, still once", () => {
    expect(botsNeedingYou(records, [{ ...quiet, projectId: "p-a" }], new Set(["b"]))).toBe(2);
    expect(botsNeedingYou(records, [{ ...asks, projectId: "p-a" }], new Set(["a", "c"]))).toBe(2);
    // The ledger names a Bot this browser doesn't list: nothing to count.
    expect(botsNeedingYou(records, [], new Set(["ghost"]))).toBe(1);
  });
  it("is status needsYou's rule: a held channel message and a hand-back of the last day count; an old hand-back doesn't", () => {
    const now = Date.parse("2026-10-28T12:00:00.000Z");
    expect(botsNeedingYou(records, [], new Set(), { now, held: new Map([["a", 2]]) })).toBe(2);
    expect(botsNeedingYou(records, [], new Set(), { now, handBackAt: (slug) => (slug === "b" ? now - 3_600_000 : null) })).toBe(2);
    expect(botsNeedingYou(records, [], new Set(), { now, handBackAt: (slug) => (slug === "b" ? now - 3 * 86_400_000 : null) })).toBe(1);
  });
});

describe("badge", () => {
  it("counts the Bots that need you in the title", () => {
    expect(badgeTitle(0)).toBe("OpenBots");
    expect(badgeTitle(2)).toBe("(2) OpenBots");
    expect(badgeTitle(250)).toBe("(99+) OpenBots");
    expect(badgeTitle(0, "Chief of Staff")).toBe("Chief of Staff · OpenBots");
    expect(badgeTitle(2, "Settings")).toBe("(2) Settings · OpenBots");
  });
  it("puts a dot on the favicon, in a colour that can't break out of the SVG", () => {
    expect(decodeURIComponent(badgedFavicon("#e08a00"))).toContain('fill="#e08a00"');
    expect(decodeURIComponent(badgedFavicon('red"/><script>'))).toContain('fill="#e08a00"');
    expect(decodeURIComponent(badgedFavicon("rgb(224, 138, 0)"))).toContain('fill="rgb(224, 138, 0)"');
  });
});

describe("pageTitle (QA Q-14: the tab names the page)", () => {
  const nameOf = { bot: (slug: string) => (slug === "chief" ? "Chief of Staff" : slug), room: (slug: string) => (slug === "ops" ? "Ops room" : null) };
  it("names a Bot's chats by the Bot, its other pages after it, and the fixed pages by name", () => {
    expect(pageTitle("/bots/chief", nameOf)).toBe("Chief of Staff");
    expect(pageTitle("/bots/chief/", nameOf)).toBe("Chief of Staff");
    expect(pageTitle("/bots/chief/chats/thread-1", nameOf)).toBe("Chief of Staff");
    expect(pageTitle("/bots/chief/memory", nameOf)).toBe("Memory · Chief of Staff");
    expect(pageTitle("/settings", nameOf)).toBe("Settings");
    expect(pageTitle("/bots/new", nameOf)).toBe("New Bot");
    expect(pageTitle("/bots/search", nameOf)).toBe("Search");
    expect(pageTitle("/rooms/ops", nameOf)).toBe("Ops room");
    expect(pageTitle("/rooms/gone", nameOf)).toBe("Room");
  });
  it("leaves Home and unknown pages to the app's name", () => {
    expect(pageTitle("/", nameOf)).toBeNull();
    expect(pageTitle("/nowhere", nameOf)).toBeNull();
  });
});

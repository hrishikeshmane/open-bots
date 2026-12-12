import { describe, expect, it } from "vite-plus/test";

import { pauseLineInCard, roomFeedLayout } from "./roomFeed";

const at = (minute: number) => new Date(Date.UTC(2026, 10, 8, 15, minute)).toISOString();
const owner = (minute: number) => ({ kind: "owner" as const, author: { kind: "owner" as const }, createdAt: at(minute) });
const reply = (slug: string, minute: number) => ({ kind: "reply" as const, author: { kind: "bot" as const, slug }, createdAt: at(minute) });
const event = (minute: number) => ({ kind: "event" as const, author: { kind: "system" as const }, createdAt: at(minute) });
const now = Date.UTC(2026, 10, 8, 18, 0);
const utc = { locale: "en-US", timeZone: "UTC" };

describe("a group chat's feed in the DM's rhythm", () => {
  it("captions the first line with the day and time, as a DM does", () => {
    const layout = roomFeedLayout([owner(0), reply("chief", 1)], now, utc);
    expect([...layout.captions]).toEqual([[0, "Today at 3:00 PM"]]);
  });

  it("stacks one author's run 4px apart and keeps 20px between authors", () => {
    const layout = roomFeedLayout([owner(0), owner(1), reply("chief", 2), reply("chief", 3), reply("writer", 4), event(5), owner(6)], now, utc);
    expect(layout.spacing).toEqual(["", "mt-1", "mt-5 max-md:mt-4", "mt-1", "mt-5 max-md:mt-4", "mt-5 max-md:mt-4", "mt-5 max-md:mt-4"]);
  });

  it("drops the name only on a reply that continues its own Bot's run", () => {
    const layout = roomFeedLayout([owner(0), reply("chief", 1), reply("chief", 2), reply("writer", 3), reply("chief", 4)], now, utc);
    expect([...layout.continued]).toEqual([2]);
  });

  it("puts a caption after more than an hour, which starts a new run (the chat's rule, shell design §3)", () => {
    expect([...roomFeedLayout([owner(0), owner(45)], now, utc).captions]).toEqual([[0, "Today at 3:00 PM"]]);
    const layout = roomFeedLayout([owner(0), owner(65)], now, utc);
    expect([...layout.captions]).toEqual([
      [0, "Today at 3:00 PM"],
      [1, "Today at 4:05 PM"],
    ]);
    expect(layout.spacing[1]).toBe("mt-5 max-md:mt-4");
  });

  it("times messages only: an event line takes no caption and doesn't restart the gap", () => {
    const layout = roomFeedLayout([owner(0), event(40), event(80), owner(85)], now, utc);
    expect([...layout.captions]).toEqual([
      [0, "Today at 3:00 PM"],
      [3, "Today at 4:25 PM"],
    ]);
  });

  it("never splits two Bots' replies with a caption, however far apart", () => {
    const layout = roomFeedLayout([owner(0), reply("chief", 1), reply("writer", 50)], now, utc);
    expect(layout.captions.has(2)).toBe(false);
  });
});

describe("the pause line a card stands for", () => {
  const event = (id: string, code: string) => ({ id, kind: "event" as const, event: { code, slug: null } });
  it("is only the newest pause of that kind: an earlier one stays in the history", () => {
    const lines = [event("a", "usage"), event("b", "resumed"), { id: "c", kind: "reply" as const, event: null }, event("d", "usage")];
    expect(pauseLineInCard(lines, "usage")).toBe("d");
    expect(pauseLineInCard(lines, "budget")).toBeNull();
    expect(pauseLineInCard(lines, null)).toBeNull();
  });
});

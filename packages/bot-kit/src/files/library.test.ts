import { describe, expect, it } from "vite-plus/test";

import { fileSearchText, filterFilesByName, groupFilesByDay, newestFileMessages, outFileMessages } from "./index.ts";

const file = (path: string, modifiedAt: string) => ({ path, name: path.split("/").at(-1)!, size: 1, mime: "text/plain", modifiedAt });

describe("groupFilesByDay", () => {
  const now = Date.parse("2026-10-21T15:00:00Z"); // a Wednesday

  it("groups by calendar day in the zone, newest day and newest file first", () => {
    const files = [
      file("out/old.md", "2026-09-02T10:00:00Z"),
      file("out/a.md", "2026-10-21T09:00:00Z"),
      file("out/yesterday.md", "2026-10-20T12:00:00Z"),
      file("out/b.md", "2026-10-21T14:00:00Z"),
      file("out/monday.md", "2026-10-19T12:00:00Z"),
      file("out/lastyear.md", "2025-12-30T12:00:00Z"),
    ];
    const days = groupFilesByDay(files, now, { locale: "en-US", timeZone: "UTC" });
    expect(days.map((day) => day.caption)).toEqual(["Today", "Yesterday", "Monday", "Sep 2", "Dec 30, 2025"]);
    expect(days[0]!.files.map((entry) => entry.path)).toEqual(["out/b.md", "out/a.md"]);
    expect(days.map((day) => day.key)).toEqual(["2026-10-21", "2026-10-20", "2026-10-19", "2026-09-02", "2025-12-30"]);
  });

  it("reads the day in the owner's zone, not UTC", () => {
    // 02:00Z on the 21st is still the 20th in Los Angeles.
    const files = [file("out/late.md", "2026-10-21T02:00:00Z"), file("out/now.md", "2026-10-21T14:00:00Z")];
    expect(groupFilesByDay(files, now, { locale: "en-US", timeZone: "UTC" }).map((day) => day.caption)).toEqual(["Today"]);
    expect(groupFilesByDay(files, now, { locale: "en-US", timeZone: "America/Los_Angeles" }).map((day) => [day.caption, day.files.length])).toEqual([
      ["Today", 1],
      ["Yesterday", 1],
    ]);
  });

  it("keeps Yesterday across the end of a 23-hour day (DST starts)", () => {
    // New York, 2026-03-08 has 23 hours; it's 00:30 on the 9th.
    const at = Date.parse("2026-03-09T04:30:00Z");
    const files = [file("out/just-before-midnight.md", "2026-03-09T03:50:00Z"), file("out/early.md", "2026-03-08T05:15:00Z"), file("out/saturday.md", "2026-03-08T04:45:00Z")];
    const days = groupFilesByDay(files, at, { locale: "en-US", timeZone: "America/New_York" });
    expect(days.map((day) => [day.caption, day.files.map((entry) => entry.path)])).toEqual([
      ["Yesterday", ["out/just-before-midnight.md", "out/early.md"]],
      ["Saturday", ["out/saturday.md"]],
    ]);
  });

  it("puts a file with no readable time last, and orders ties by path", () => {
    const files = [file("out/z.md", "nonsense"), file("out/b.md", "2026-10-21T09:00:00Z"), file("out/a.md", "2026-10-21T09:00:00Z")];
    const days = groupFilesByDay(files, now, { locale: "en-US", timeZone: "UTC" });
    expect(days.map((day) => [day.caption, day.files.map((entry) => entry.path)])).toEqual([
      ["Today", ["out/a.md", "out/b.md"]],
      ["Earlier", ["out/z.md"]],
    ]);
    expect(groupFilesByDay([], now)).toEqual([]);
  });
});

describe("filterFilesByName", () => {
  const files = [file("out/charts/Sales by Region.csv", "2026-10-21T09:00:00Z"), file("out/q3-summary.md", "2026-10-20T09:00:00Z"), file("inbox/Q3 report.pdf", "2026-10-19T09:00:00Z")];

  it("matches a case-insensitive substring of the name or its folder inside the area", () => {
    expect(filterFilesByName(files, "q3").map((entry) => entry.path)).toEqual(["out/q3-summary.md", "inbox/Q3 report.pdf"]);
    expect(filterFilesByName(files, "SALES").map((entry) => entry.path)).toEqual(["out/charts/Sales by Region.csv"]);
    expect(filterFilesByName(files, "charts/").map((entry) => entry.path)).toEqual(["out/charts/Sales by Region.csv"]);
    // The area itself is not part of the name.
    expect(filterFilesByName(files, "out/")).toEqual([]);
    expect(filterFilesByName(files, "nothing")).toEqual([]);
  });

  it("keeps every file for a blank query", () => {
    expect(filterFilesByName(files, "  ")).toBe(files);
    expect(fileSearchText(files[2]!)).toBe("Q3 report.pdf");
  });
});

describe("outFileMessages", () => {
  it("maps each out/ path to the newest reply that links it", () => {
    const map = outFileMessages([
      { id: "r1", text: "Made [the summary](out/q3-summary.md) and [a chart](out/charts/chart%20one.png)." },
      { id: "r2", text: "Nothing here." },
      { id: "r3", text: "Updated [the summary](out/q3-summary.md)." },
    ]);
    expect(Object.fromEntries(map)).toEqual({ "out/q3-summary.md": "r3", "out/charts/chart one.png": "r1" });
  });

  it("ignores links in code, paths outside out/, and a reply still streaming", () => {
    const map = outFileMessages([
      { id: "r1", text: "```\n[x](out/in-fence.md)\n```\nAnd `[y](out/inline.md)` and [z](inbox/upload.pdf) and [w](../out/escape.md) and [v](https://example.com/out/a.md)" },
      { id: "r2", text: "[Q](out/live.md)", streaming: true },
      { id: "r3", text: "[Real](out/real.md)" },
    ]);
    expect(Object.fromEntries(map)).toEqual({ "out/real.md": "r3" });
  });
});

describe("newestFileMessages", () => {
  const at = (minute: number) => `2026-10-21T10:${String(minute).padStart(2, "0")}:00.000Z`;

  it("picks the newest reply that links a file across the home chat and side chats", () => {
    const map = newestFileMessages([
      { threadId: null, replies: [{ id: "h1", text: "[S](out/summary.md) and [C](out/chart.png)", at: at(1) }, { id: "h2", text: "[S](out/summary.md)", at: at(5) }] },
      { threadId: "side-a", replies: [{ id: "a1", text: "[S](out/summary.md) and [B](out/brief.md)", at: at(9) }] },
      { threadId: "side-b", replies: [{ id: "b1", text: "[C](out/chart.png)", at: at(3) }, { id: "b2", text: "[B](out/brief.md)", at: at(2) }] },
    ]);
    expect(Object.fromEntries(map)).toEqual({
      "out/summary.md": { threadId: "side-a", messageId: "a1" },
      "out/chart.png": { threadId: "side-b", messageId: "b1" },
      // a1 (10:09) is newer than b2 (10:02), though b2 comes later in the list.
      "out/brief.md": { threadId: "side-a", messageId: "a1" },
    });
  });

  it("inside one chat the timeline decides, as outFileMessages", () => {
    const map = newestFileMessages([{ threadId: "side", replies: [{ id: "r1", text: "[S](out/s.md)", at: at(9) }, { id: "r2", text: "[S](out/s.md)", at: at(1) }] }]);
    expect(map.get("out/s.md")).toEqual({ threadId: "side", messageId: "r2" });
  });

  it("on the same time the home chat wins, then the chat listed first", () => {
    const tie = newestFileMessages([
      { threadId: "side-a", replies: [{ id: "a1", text: "[S](out/s.md) [T](out/t.md)", at: at(4) }] },
      { threadId: null, replies: [{ id: "h1", text: "[S](out/s.md)", at: at(4) }] },
      { threadId: "side-b", replies: [{ id: "b1", text: "[T](out/t.md)", at: at(4) }] },
    ]);
    expect(tie.get("out/s.md")).toEqual({ threadId: null, messageId: "h1" });
    expect(tie.get("out/t.md")).toEqual({ threadId: "side-a", messageId: "a1" });
  });

  it("a reply with a readable time beats one without; two without keep the home chat", () => {
    const map = newestFileMessages([
      { threadId: null, replies: [{ id: "h1", text: "[S](out/s.md) [U](out/u.md)" }] },
      { threadId: "side", replies: [{ id: "s1", text: "[S](out/s.md)", at: "not a time" }, { id: "s2", text: "[U](out/u.md)", at: at(0) }] },
    ]);
    expect(map.get("out/s.md")).toEqual({ threadId: null, messageId: "h1" });
    expect(map.get("out/u.md")).toEqual({ threadId: "side", messageId: "s2" });
  });

  it("a gone message never links: the next newest that still links it does, or none", () => {
    const before = [
      { threadId: null, replies: [{ id: "h1", text: "[S](out/s.md)", at: at(1) }] },
      { threadId: "side", replies: [{ id: "s1", text: "[S](out/s.md) [O](out/only-side.md)", at: at(8) }] },
    ];
    expect(newestFileMessages(before).get("out/s.md")).toEqual({ threadId: "side", messageId: "s1" });
    // The side chat was deleted (or its reply is gone from the read): it isn't passed any more.
    const after = newestFileMessages([before[0]!, { threadId: "side", replies: [] }]);
    expect(after.get("out/s.md")).toEqual({ threadId: null, messageId: "h1" });
    expect(after.has("out/only-side.md")).toBe(false);
    // A reply still streaming isn't read.
    expect(newestFileMessages([{ threadId: "side", replies: [{ id: "s9", text: "[S](out/s.md)", at: at(9), streaming: true }] }]).size).toBe(0);
    expect(newestFileMessages([]).size).toBe(0);
  });
});

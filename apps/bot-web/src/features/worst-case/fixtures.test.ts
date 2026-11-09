import { describe, expect, it } from "vite-plus/test";

import { chatView, devices, files, fixtureRoster, LONG_DEVICE, LONG_NAME, rosterBots } from "./fixtures";

describe("the worst-case datasets hold the cases they promise", () => {
  it("names: one letter, 60 characters without a space, emoji only, RTL and CJK", () => {
    const names = rosterBots("worst").map((bot) => bot.name);
    expect(names).toEqual(expect.arrayContaining(["J", LONG_NAME, "🧾💸📈", "مساعد الضرائب العائلية", "王秀英的日程助理"]));
    expect(LONG_NAME).toHaveLength(60);
    expect(LONG_NAME).not.toMatch(/\s/);
    expect(LONG_DEVICE).toHaveLength(80);
  });

  it("counts: 0, 1 and 60 Bots; 1,000 files; 40 devices", () => {
    expect(fixtureRoster("empty").view.order).toHaveLength(0);
    expect(fixtureRoster("one").view.order).toHaveLength(1);
    expect(fixtureRoster("huge").view.order).toHaveLength(60);
    expect(files("huge")).toHaveLength(1_000);
    expect(devices("huge")).toHaveLength(40);
  });

  it("the chat: a 2,000-word message, a 300-character URL, 40 attachments, a 25-question card, a year boundary", () => {
    const view = chatView("worst");
    const texts = view.items.flatMap((item) => ("text" in item && typeof item.text === "string" ? [item.text] : []));
    expect(texts.some((text) => text.split(" ").length === 2_000 && !text.includes("\n"))).toBe(true);
    expect(texts.some((text) => text.startsWith("https://") && text.length === 300)).toBe(true);
    expect(view.items.some((item) => "attachments" in item && Array.isArray(item.attachments) && item.attachments.length === 40)).toBe(true);
    expect(view.pending.questions[0]!.questions).toHaveLength(25);
    expect(view.pending.questions[0]!.questions.every((question) => question.options.some((option) => option.label.length >= 190))).toBe(true);
    const years = new Set(view.items.map((item) => item.startedAt!.slice(0, 4)));
    expect([...years].sort()).toEqual(["2025", "2026", "2027"]);
  });
});

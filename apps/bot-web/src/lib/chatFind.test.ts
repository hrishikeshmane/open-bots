import { describe, expect, it } from "vite-plus/test";

import { chatMarkdown, nextFindIndex } from "./chatFind";

describe("find in a chat, and its export", () => {
  it("steps through the matches, wrapping round both ways", () => {
    expect(nextFindIndex(0, 3, 1)).toBe(1);
    expect(nextFindIndex(2, 3, 1)).toBe(0);
    expect(nextFindIndex(0, 3, -1)).toBe(2);
    expect(nextFindIndex(0, 0, 1)).toBe(0);
  });

  it("exports the chat as Markdown, each message under who said it", () => {
    const text = chatMarkdown(
      { threadId: "t1", title: "Trip planning", updatedAt: null, messages: [{ role: "user", text: "Plan Lisbon ", at: "2026-11-07T10:00:00.000Z" }, { role: "assistant", text: "Here's the plan.", at: null }] },
      { you: "You", bot: "Chief" },
    );
    expect(text).toBe("# Trip planning\n\n**You** · 2026-11-07 10:00\n\nPlan Lisbon\n\n---\n\n**Chief**\n\nHere's the plan.\n");
  });
});

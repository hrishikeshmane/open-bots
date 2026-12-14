import { describe, expect, it } from "vite-plus/test";

import { roomSendLine, roomWaitLine } from "./roomSendLine";

describe("the line under a group chat's composer (research 25 §6.5)", () => {
  const members = [
    { slug: "chief", mentionName: "Chief", role: "lead" as const, name: "Chief of Staff", threadId: null },
    ...["writer", "editor", "researcher", "designer"].map((slug) => ({ slug, mentionName: slug[0]!.toUpperCase() + slug.slice(1), role: "member" as const, name: slug[0]!.toUpperCase() + slug.slice(1), threadId: null })),
  ];
  const team = { members, budget: { day: "2026-10-21", spent: 0, estimated: 0, limit: 1_000_000, perTurn: 19_000 } };
  const nameOf = (slug: string) => members.find((member) => member.slug === slug)?.name ?? slug;

  it("says who it goes to and about what today comes to with it, from the host's own numbers", () => {
    expect(roomSendLine(team, "@everyone what's blocking launch?", { nameOf })).toBe("Goes to all 5 · about 95k of 1M tokens today");
    expect(roomSendLine(team, "@Writer @Editor draft it", { nameOf })).toBe("Goes to Writer and Editor · about 38k of 1M tokens today");
    expect(roomSendLine({ ...team, budget: { ...team.budget, spent: 41_000 } }, "hi", { nameOf })).toBe("Goes to Chief of Staff · about 60k of 1M tokens today");
  });

  it("nothing typed: who it goes to only; a Reply goes to the Bot it quotes unless someone is mentioned", () => {
    expect(roomSendLine(team, "", { nameOf })).toBe("Goes to Chief of Staff");
    expect(roomSendLine(team, "", { nameOf, replyTo: "writer" })).toBe("Goes to Writer");
    expect(roomSendLine(team, "Shorter, please.", { nameOf, replyTo: "writer" })).toBe("Goes to Writer · about 19k of 1M tokens today");
    expect(roomSendLine(team, "@Editor you check it", { nameOf, replyTo: "writer" })).toBe("Goes to Editor · about 19k of 1M tokens today");
  });

  it("names a mention nobody answers to before who does", () => {
    expect(roomSendLine(team, "@Wrtier draft it", { nameOf })).toBe("@Wrtier isn't in this group chat · Goes to Chief of Staff · about 19k of 1M tokens today");
    expect(roomSendLine(team, "@Wrtier @Editor draft it", { nameOf })).toBe("@Wrtier isn't in this group chat · Goes to Editor · about 19k of 1M tokens today");
  });

  it("while a member works, says plainly that a message waits for it", () => {
    expect(roomWaitLine({ budget: { ...team.budget, spent: 20_000 } }, "Chief of Staff")).toBe("Sends after Chief of Staff finishes · 20k of 1M tokens today");
  });
});

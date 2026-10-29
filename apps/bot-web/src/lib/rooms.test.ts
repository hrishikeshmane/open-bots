import type { RoomView } from "@open-bots/bot-kit/control";
import { describe, expect, it } from "vite-plus/test";

import { roomSendLine, roomsListDelay, roomWaitLine } from "./rooms";

const room = (working: RoomView["working"]) => ({ working }) as RoomView;
const busy = room({ slug: "writer", round: 1, since: null, needsYou: false });

describe("the rooms list's pace", () => {
  it("reads every 1.5 s while a member works, else every 15 s", () => {
    expect(roomsListDelay({ rooms: [busy], problem: null })).toBe(1_500);
    expect(roomsListDelay({ rooms: [room(null)], problem: null })).toBe(15_000);
    expect(roomsListDelay({ rooms: [room({ slug: "writer", round: 1, since: null, needsYou: true })], problem: null })).toBe(15_000);
  });

  it("reads at the slow pace while the read fails, whatever the old rows say (review)", () => {
    expect(roomsListDelay({ rooms: [busy], problem: "the launcher didn't answer" })).toBe(15_000);
  });
});

describe("the composer's footer before a send (research 25 §6.5)", () => {
  const members = [
    { slug: "chief", mentionName: "Chief", role: "lead" as const, name: "Chief of Staff", threadId: null },
    ...["writer", "editor", "researcher", "designer"].map((slug) => ({ slug, mentionName: slug[0]!.toUpperCase() + slug.slice(1), role: "member" as const, name: slug[0]!.toUpperCase() + slug.slice(1), threadId: null })),
  ];
  const team = { members, budget: { day: "2026-10-21", spent: 0, estimated: 0, limit: 1_000_000, perTurn: 19_000 } };
  const nameOf = (slug: string) => members.find((member) => member.slug === slug)?.name ?? slug;

  it("says who it goes to and about what today comes to with it", () => {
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

  it("while a member works, says plainly that a message waits for it (QA alpha.13, shot 54)", () => {
    expect(roomWaitLine({ budget: { ...team.budget, spent: 20_000 } }, "Chief of Staff")).toBe("Sends after Chief of Staff finishes · 20k of 1M tokens today");
  });
});

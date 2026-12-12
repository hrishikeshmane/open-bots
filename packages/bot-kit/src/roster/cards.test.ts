import { describe, expect, it } from "vite-plus/test";

import { isoAt } from "../chat/format.ts";
import { buildTasks, type TaskChat } from "../tasks/tasks.ts";
import { sideCards, waitingCards } from "./cards.ts";
import type { RosterThread } from "./status.ts";
import { buildRosterView, toRosterRow, type RosterBotInput } from "./view.ts";

/**
 * One rule for "a card waits on you" (roster `waitingCards`): the Tasks page's card rows and a
 * Bot's sidebar row read it, so the page's rows, the badge's Bots and the sidebar's marks tell one
 * story whichever of a Bot's chats the card is in. A group chat's card is the group chat's row.
 */
const NOW = Date.parse("2026-12-12T15:30:00.000Z");
const iso = (minutesAgo: number) => isoAt(NOW - minutesAgo * 60_000);
const BOTS = [
  { slug: "ana", name: "Ana", projectId: "p-ana", homeThreadId: "ana-home" },
  { slug: "ben", name: "Ben", projectId: "p-ben", homeThreadId: "ben-home" },
];
const ROOM = { slug: "launch", name: "Launch crew" };

const chat = (id: string, projectId: string, card: { id: string; kind?: string; minutesAgo?: number } | null = null, patch: Partial<TaskChat> = {}): TaskChat => ({
  id,
  projectId,
  status: card ? "waiting" : "idle",
  pendingRuntimeRequest: card ? { id: card.id, kind: card.kind ?? "command", createdAt: iso(card.minutesAgo ?? 5) } : null,
  lastError: null,
  latestRunCompletedAt: null,
  lastVisitedAt: null,
  activityRunStatus: null,
  ...patch,
});

/** The sidebar, the page and the badge from one set of chats, as bot-web wires them. */
function surfaces(chats: ReadonlyArray<TaskChat>, roomOf: (threadId: string) => typeof ROOM | null = () => null) {
  const side = sideCards(waitingCards({ bots: BOTS, chats, roomOf }));
  const inputs: Array<RosterBotInput> = BOTS.map((bot) => {
    const home = chats.find((candidate) => candidate.id === bot.homeThreadId)!;
    const thread: RosterThread = { ...home, updatedAt: iso(60), lastMessage: null };
    return { slug: bot.slug, name: bot.name, label: null, avatar: null, placement: { section: null, pinned: false, hidden: false }, thread, sideCard: side.get(bot.slug) ?? null };
  });
  const view = buildRosterView(inputs);
  const tasks = buildTasks({ now: NOW, bots: BOTS, chats, roomOf });
  const row = (slug: string) => view.order.find((candidate) => candidate.slug === slug)!;
  return { view, tasks, row, marked: view.counts["needs-you"] };
}

const homes = (patch: Record<string, TaskChat> = {}) => [patch["ana-home"] ?? chat("ana-home", "p-ana"), patch["ben-home"] ?? chat("ben-home", "p-ben")];

describe("a card waiting on you, one story on every surface", () => {
  it("in the home chat: the row needs you and opens the home chat", () => {
    const { tasks, row, marked } = surfaces(homes({ "ana-home": chat("ana-home", "p-ana", { id: "r1", kind: "user_input" }) }));
    expect(row("ana")).toMatchObject({ status: "needs-you", statusLine: "Has a question", statusWord: "Question", opensThreadId: null, pendingRequestId: "r1" });
    expect(row("ben").status).toBe("idle");
    expect([tasks.waitingCount, tasks.botsWaiting, marked]).toEqual([1, 1, 1]);
  });

  it("in a side chat only: the row needs you, says what the card is, and opens that chat", () => {
    const { tasks, row, marked } = surfaces([...homes(), chat("ana-side", "p-ana", { id: "r2" })]);
    expect(row("ana")).toMatchObject({ status: "needs-you", statusLine: "Needs your approval", statusWord: "Approval", unread: true, opensThreadId: "ana-side", pendingRequestId: "r2" });
    expect(tasks.waiting.map((task) => [task.slug, task.threadId])).toEqual([["ana", "ana-side"]]);
    expect([tasks.waitingCount, tasks.botsWaiting, marked]).toEqual([1, 1, 1]);
  });

  it("in the home chat and a side chat: one Bot marked, the home card's line, and the row opens home", () => {
    const { tasks, row, marked } = surfaces([...homes({ "ana-home": chat("ana-home", "p-ana", { id: "r1", kind: "user_input", minutesAgo: 1 }) }), chat("ana-side", "p-ana", { id: "r2", minutesAgo: 9 })]);
    expect(row("ana")).toMatchObject({ status: "needs-you", statusLine: "Has a question", opensThreadId: null, pendingRequestId: "r1" });
    // Two cards are two rows on the page, one Bot in the badge and one mark in the sidebar.
    expect([tasks.waitingCount, tasks.botsWaiting, marked]).toEqual([2, 1, 1]);
  });

  it("in two side chats: the row opens the one that has waited longest", () => {
    const { row } = surfaces([...homes(), chat("ana-new", "p-ana", { id: "r3", minutesAgo: 1 }), chat("ana-old", "p-ana", { id: "r4", kind: "user_input", minutesAgo: 30 })]);
    expect(row("ana")).toMatchObject({ opensThreadId: "ana-old", statusLine: "Has a question", pendingRequestId: "r4" });
  });

  it("in a group chat's seat: the group chat's row has it, the Bot's own row stays as it was", () => {
    const roomOf = (threadId: string) => (threadId === "ana-seat" ? ROOM : null);
    const { tasks, row } = surfaces([...homes(), chat("ana-seat", "p-ana", { id: "r5" })], roomOf);
    expect(row("ana")).toMatchObject({ status: "idle", opensThreadId: null, pendingRequestId: null });
    // The page lists it under the group chat.
    expect(tasks.waiting.map((task) => task.room?.slug)).toEqual(["launch"]);
  });

  it("in a helper's chat: nowhere, as the page leaves it out", () => {
    const { tasks, row } = surfaces([...homes(), chat("ana-helper", "p-ana", { id: "r6" }, { helperOf: "ana-home" })]);
    expect(row("ana").status).toBe("idle");
    expect(tasks.waitingCount).toBe(0);
  });

  it("a side card's line uses what the chat says it is, once read", () => {
    const side = { threadId: "ana-side", request: { id: "r2", kind: "command", createdAt: iso(5) }, detail: { requestId: "r2", requestKind: "command", tool: { kind: "command" as const, command: "npm test" } } as never };
    const thread: RosterThread = { ...chat("ana-home", "p-ana"), updatedAt: iso(60), lastMessage: null };
    expect(toRosterRow({ slug: "ana", name: "Ana", label: null, avatar: null, placement: { section: null, pinned: false, hidden: false }, thread, sideCard: side }).statusLine).toBe("Wants to run a command");
  });
});

describe("waitingCards", () => {
  it("lists every card with its Bot, home or not, its room, and the caller's hold", () => {
    const cards = waitingCards({ bots: BOTS, chats: [...homes({ "ben-home": chat("ben-home", "p-ben", { id: "b1" }) }), chat("ana-side", "p-ana", { id: "a1" }), chat("stranger", "p-other", { id: "x" })], heldCards: new Set(["a1"]) });
    expect(cards.map((card) => [card.slug, card.chat.id, card.home, card.held])).toEqual([
      ["ben", "ben-home", true, false],
      ["ana", "ana-side", false, true],
    ]);
    // A held card is not the row's yet (the sidebar holds new cards with its own grace).
    expect(sideCards(cards).size).toBe(0);
  });
});

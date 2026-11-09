import type { ThreadSummary } from "@open-bots/t3-adapter/types";
import { describe, expect, it } from "vite-plus/test";

import { draftFromRoutine, NEW_ROUTINE_DRAFT, routineInput } from "../routines/drafts.ts";
import {
  botChats,
  chatIdOfSegment,
  chatPathSegment,
  chatTitleFromMessage,
  chatTitleProblem,
  firstMessageTitle,
  cardWaitsIn,
  chatRunStatus,
  groupChats,
  handoffChatLinks,
  handoffChatThreads,
  isDefaultChatTitle,
  MAX_CHAT_TITLE,
  nextChatTitle,
  routineChatLinks,
  routineRunCandidates,
  type ChatRoutine,
} from "./chats.ts";

const thread = (id: string, extra: Partial<Record<keyof ThreadSummary, unknown>> = {}): ThreadSummary =>
  ({
    id,
    projectId: "p-bot",
    title: id,
    createdAt: "2026-10-01T08:00:00.000Z",
    latestUserMessageAt: null,
    latestRunStartedAt: null,
    pinnedAt: null,
    lastError: null,
    activityRunStatus: null,
    status: "idle",
    ...extra,
  }) as unknown as ThreadSummary;

/** 1:20 PM on this machine's clock, and how a chat made then is named ("1:20 PM", "13:20"). */
// @effect-diagnostics-next-line globalDate:off
const AT_1_20_PM = new Date(2026, 10, 8, 13, 20).toISOString();
const CHAT_AT_1_20_PM = /^Chat, (?:1:20 PM|13[:.h]20)$/u;

const brief: ChatRoutine = { id: "task-brief", title: "Morning brief", projectId: "p-bot", threadId: null, createdAt: "2026-10-02T00:00:00.000Z" };

describe("botChats (docs/hld/side-chats.md)", () => {
  const home = thread("t-home", { title: "Chief of Staff", pinnedAt: "2026-10-01T08:00:00.000Z", latestUserMessageAt: "2026-10-05T09:00:00.000Z" });
  const trip = thread("t-trip", { title: "Trip planning", createdAt: "2026-10-03T10:00:00.000Z", latestUserMessageAt: "2026-10-04T12:00:00.000Z" });
  const run1 = thread("t-run-1", { title: "Morning brief", createdAt: "2026-10-03T07:30:00.000Z", latestRunStartedAt: "2026-10-03T07:30:01.000Z" });
  const run2 = thread("t-run-2", { title: "Morning brief", createdAt: "2026-10-04T07:30:00.000Z", latestRunStartedAt: "2026-10-04T07:30:01.000Z", lastError: "boom" });
  const elsewhere = thread("t-other-bot", { projectId: "p-other", title: "Not mine" });
  const old = thread("t-old", { title: "Archived idea", archivedAt: "2026-10-04T00:00:00.000Z", latestUserMessageAt: "2026-10-02T00:00:00.000Z" });

  it("lists the home chat, the side chats newest activity first, and the archived ones, of this Bot's project only", () => {
    const listed = botChats({ projectId: "p-bot", homeThreadId: "t-home", threads: [run1, home, elsewhere, trip, run2], archivedThreads: [old, thread("t-x", { projectId: "p-other" })], routines: [brief] });
    expect(listed.home).toMatchObject({ threadId: "t-home", home: true, archived: false, routineId: null });
    expect(listed.chats.map((chat) => chat.threadId)).toEqual(["t-trip", "t-run-2", "t-run-1"]);
    expect(listed.chats.map((chat) => chat.routineId)).toEqual([null, "task-brief", "task-brief"]);
    expect(listed.archived.map((chat) => [chat.threadId, chat.archived])).toEqual([["t-old", true]]);
  });

  it("lists no helper: a delegate_task child lives inside its parent's chat (design B2)", () => {
    const helper = thread("t-helper", { helperOf: "t-trip", createdAt: "2026-10-05T10:00:00.000Z" });
    const listed = botChats({ projectId: "p-bot", homeThreadId: "t-home", threads: [home, trip, helper], archivedThreads: [thread("t-helper-old", { helperOf: "t-home", archivedAt: "2026-10-04T00:00:00.000Z" })] });
    expect(listed.chats.map((chat) => chat.threadId)).toEqual(["t-trip"]);
    expect(listed.archived).toEqual([]);
  });

  it("chats active in the same minute (the list shows minutes) go by creation, newest first, then id (QA alpha.12 design note)", () => {
    // Made one after another in one minute, each with a reply a few seconds apart in another order.
    const made = [3, 1, 4, 2].map((n, index) => thread(`t-note-${n}`, { createdAt: `2026-10-29T05:39:0${n}.000Z`, latestUserMessageAt: `2026-10-29T05:39:${String(20 + index * 7).padStart(2, "0")}.000Z` }));
    const same = thread("t-note-2b", { createdAt: "2026-10-29T05:39:02.000Z", latestUserMessageAt: "2026-10-29T05:39:50.000Z" });
    const later = thread("t-later", { createdAt: "2026-10-29T05:00:00.000Z", latestUserMessageAt: "2026-10-29T05:41:00.000Z" });
    const listed = botChats({ projectId: "p-bot", homeThreadId: "t-home", threads: [home, ...made, same, later] });
    expect(listed.chats.map((chat) => chat.threadId)).toEqual(["t-later", "t-note-4", "t-note-3", "t-note-2", "t-note-2b", "t-note-1"]);
    expect(groupChats(listed.chats).own.map((chat) => chat.threadId)).toEqual(["t-later", "t-note-4", "t-note-3", "t-note-2", "t-note-2b", "t-note-1"]);
  });

  it("a thread named like a routine is its run only when the routine runs in fresh chats, in this project, made after it, and not a chat the owner made", () => {
    const early = thread("t-early", { title: "Morning brief", createdAt: "2026-10-01T00:00:00.000Z" });
    const bound = { ...brief, threadId: "t-home" };
    const of = (routines: ReadonlyArray<ChatRoutine>, made: ReadonlyArray<string> = []) =>
      botChats({ projectId: "p-bot", homeThreadId: "t-home", threads: [home, run1, early], routines, madeThreadIds: made }).chats.map((chat) => [chat.threadId, chat.routineId]);
    expect(of([brief])).toEqual([
      ["t-run-1", "task-brief"],
      ["t-early", null],
    ]);
    expect(of([bound])).toEqual([
      ["t-run-1", null],
      ["t-early", null],
    ]);
    expect(of([{ ...brief, projectId: "p-other" }])).toEqual([
      ["t-run-1", null],
      ["t-early", null],
    ]);
    expect(of([brief], ["t-run-1"])).toEqual([
      ["t-run-1", null],
      ["t-early", null],
    ]);
  });

  it("a run's first message decides over title and time (read from the server); title and time only until it is read", () => {
    const named = thread("t-named", { title: "Morning brief", createdAt: "2026-10-05T07:30:00.000Z" });
    const renamed = thread("t-renamed", { title: "Weekly notes", createdAt: "2026-10-05T07:30:00.000Z" });
    const of = (runRoutines: ReadonlyMap<string, string | null>) =>
      botChats({ projectId: "p-bot", homeThreadId: "t-home", threads: [home, named, renamed], routines: [brief], runRoutines }).chats.map((chat) => [chat.threadId, chat.routineId]);
    expect(of(new Map())).toEqual([
      ["t-named", "task-brief"],
      ["t-renamed", null],
    ]);
    // Named like it, but its first message is the owner's; renamed, but a routine started it.
    expect(of(new Map([["t-named", null], ["t-renamed", "task-brief"]]))).toEqual([
      ["t-named", null],
      ["t-renamed", "task-brief"],
    ]);
    // Only threads named like one of the project's routines are worth asking, the owner's never, newest first.
    expect(routineRunCandidates({ projectId: "p-bot", homeThreadId: "t-home", threads: [home, run1, run2, trip, named, elsewhere], routines: [brief], madeThreadIds: ["t-named"], limit: 2 })).toEqual(["t-run-2", "t-run-1"]);
  });

  it("groupChats: the owner's chats first, then one group per routine, its newest run leading", () => {
    const listed = botChats({ projectId: "p-bot", homeThreadId: "t-home", threads: [home, trip, run1, run2], routines: [brief] });
    const grouped = groupChats(listed.chats, [{ id: "task-brief", title: "Morning brief\u200b " }]);
    expect(grouped.own.map((chat) => chat.threadId)).toEqual(["t-trip"]);
    expect(grouped.groups.map((group) => [group.routineId, group.title, group.latest.threadId, group.runs.map((chat) => chat.threadId)])).toEqual([["task-brief", "Morning brief", "t-run-2", ["t-run-2", "t-run-1"]]]);
  });

  it("folds the chats handoffs ran in into one row, from the ledger, never as the owner's or a routine's, archived ones too (Fable side chats change 2)", () => {
    const handed = thread("t-ho-1", { title: "Morning brief", createdAt: "2026-10-04T10:00:00.000Z", latestRunStartedAt: "2026-10-04T10:00:01.000Z" });
    const answer = thread("t-ho-2", { title: "Answer from Writer", createdAt: "2026-10-05T10:00:00.000Z", latestRunStartedAt: "2026-10-05T10:00:01.000Z" });
    const closed = thread("t-ho-3", { title: "Handoff from Writer", archivedAt: "2026-10-03T00:00:00.000Z", latestRunStartedAt: "2026-10-02T10:00:01.000Z" });
    const records = [
      { id: "ho_1", source: { botId: "writer", threadId: "t-w" }, target: { botId: "bot" }, delivery: { threadId: "t-ho-1" }, answer: null },
      { id: "ho_2", source: { botId: "bot", threadId: "t-home" }, target: { botId: "writer" }, delivery: { threadId: "t-w-side" }, answer: { delivery: { threadId: "t-ho-2" } } },
      { id: "ho_3", source: { botId: "writer", threadId: "t-w" }, target: { botId: "bot" }, delivery: { threadId: "t-ho-3" }, answer: null },
      // An earlier build's: delivered into the home chat, naming no chat.
      { id: "ho_4", source: { botId: "writer", threadId: "t-w" }, target: { botId: "bot" }, delivery: {}, answer: { delivery: { threadId: "t-home" } } },
    ];
    const handoffThreads = handoffChatThreads(records, "bot");
    expect([...handoffThreads]).toEqual([["t-ho-1", "ho_1"], ["t-ho-2", "ho_2"], ["t-ho-3", "ho_3"]]);
    const listed = botChats({ projectId: "p-bot", homeThreadId: "t-home", threads: [home, trip, handed, answer], archivedThreads: [old, closed], routines: [brief], handoffThreads });
    expect(listed.home?.handoffId).toBeNull();
    expect(listed.chats.find((chat) => chat.threadId === "t-ho-1")).toMatchObject({ handoffId: "ho_1", routineId: null });
    const grouped = groupChats(listed.chats, [brief], listed.archived);
    expect(grouped.own.map((chat) => chat.threadId)).toEqual(["t-trip"]);
    expect(grouped.groups).toEqual([]);
    expect(grouped.handoffs?.runs.map((chat) => chat.threadId)).toEqual(["t-ho-2", "t-ho-1", "t-ho-3"]);
    expect(grouped.archived.map((chat) => chat.threadId)).toEqual(["t-old"]);
    expect(groupChats(listed.chats.filter((chat) => chat.handoffId === null)).handoffs).toBeNull();
    // A handoff's chat never takes a title from a message typed there.
    expect(firstMessageTitle({ title: "New chat", home: false, routine: false, handoff: true, renamed: false, hadMessages: false, text: "Plan the trip" })).toBeNull();
  });

  it("lists the Slack chat as a channel's, the owner's own, never a handoff (QA P3-3)", () => {
    const slack = thread("t-slack", { title: "Slack", latestRunStartedAt: "2026-10-05T10:00:01.000Z" });
    const listed = botChats({ projectId: "p-bot", homeThreadId: "t-home", threads: [home, slack], handoffThreads: new Map([["t-slack", "channel:slack"]]) });
    const chat = listed.chats.find((entry) => entry.threadId === "t-slack");
    expect(chat).toMatchObject({ channel: "slack", handoffId: null, routineId: null });
    const grouped = groupChats(listed.chats);
    expect(grouped.handoffs).toBeNull();
    expect(grouped.own.map((entry) => entry.threadId)).toEqual(["t-slack"]);
  });

  it("names a Telegram chat's surface from the ledger's channel class, never Slack (QA M2 P2-1)", () => {
    const slack = thread("t-slack", { title: "Slack", latestRunStartedAt: "2026-10-05T10:00:01.000Z" });
    const telegram = thread("t-tg", { title: "Telegram", latestRunStartedAt: "2026-10-05T10:00:02.000Z" });
    const listed = botChats({ projectId: "p-bot", homeThreadId: "t-home", threads: [home, slack, telegram], handoffThreads: new Map([["t-slack", "channel:slack"], ["t-tg", "channel:telegram"]]) });
    expect(listed.chats.find((entry) => entry.threadId === "t-tg")).toMatchObject({ channel: "telegram", handoffId: null, routineId: null });
    expect(listed.chats.find((entry) => entry.threadId === "t-slack")).toMatchObject({ channel: "slack" });
  });

  it("a handoff's chip waits for you while its answer (or a card there) waits for the owner, not \"running\" (design r2)", () => {
    const side = thread("t-side", { title: "Handoff from Writer", latestRunStartedAt: "2026-10-05T10:00:01.000Z", status: "running", activityRunStatus: "running" });
    const listed = botChats({ projectId: "p-bot", homeThreadId: "t-home", threads: [home, side], handoffThreads: new Map([["t-side", "ho_1"]]) });
    const record = (state: string) => ({ id: "ho_1", state, updatedAt: "2026-10-05T10:00:00.000Z", source: { botId: "writer" }, target: { botId: "bot" }, delivery: { threadId: "t-side", startedAt: "2026-10-05T10:00:01.000Z", reservedAt: null }, answer: null });
    expect(handoffChatLinks([record("working")], "bot", listed.chats).map((link) => link.status)).toEqual(["running"]);
    expect(handoffChatLinks([record("answer-awaiting-owner")], "bot", listed.chats).map((link) => link.status)).toEqual(["waiting"]);
    const asking = { lastError: null, activityRunStatus: "running", status: "running", pendingRuntimeRequest: { id: "r", kind: "approval" }, activeRunId: "run-1" };
    expect(chatRunStatus(asking)).toBe("waiting");
    expect(chatRunStatus({ ...asking, activeRunId: null, activityRunStatus: null, status: "idle" })).toBe("done");
    // The roster's needs-you from a handoff chat uses the same guard: a card an ended run left is dead (v0.5 review).
    expect(cardWaitsIn(asking)).toBe(true);
    expect(cardWaitsIn({ ...asking, activeRunId: null })).toBe(false);
    expect(cardWaitsIn({ ...asking, pendingRuntimeRequest: null })).toBe(false);
  });

  it("draws a title without hidden characters, on one line, and names an empty one by when it began", () => {
    const listed = botChats({ projectId: "p-bot", homeThreadId: null, threads: [thread("t-a", { title: "Trip‮​\n  plans" }), thread("t-b", { title: "  ", createdAt: AT_1_20_PM })] });
    expect(listed.chats.find((chat) => chat.threadId === "t-a")?.title).toBe("Trip plans");
    expect(listed.chats.find((chat) => chat.threadId === "t-b")?.title).toMatch(CHAT_AT_1_20_PM);
    expect(listed.home).toBeNull();
  });

  it("never shows New chat, a /command or JSON as a chat's name: when it began instead (FLOW-WALK-2 N8)", () => {
    const titles = ["New chat", "New chat 2", "/approve send it", '/script {"chunkMs":0,"steps":[{"say":"#…', '{"chunkMs":0}'];
    const listed = botChats({ projectId: "p-bot", homeThreadId: null, threads: titles.map((title, index) => thread(`t-${index}`, { title, createdAt: AT_1_20_PM })) });
    expect(listed.chats).toHaveLength(titles.length);
    for (const chat of listed.chats) expect(chat.title, chat.thread.title).toMatch(CHAT_AT_1_20_PM);
    // A name a person gave stays, a path and a bracket included.
    const kept = ["Trip planning", "/Users/ana/notes.md is empty", "[urgent] fix the build", "Chat about Lisbon"];
    expect(botChats({ projectId: "p-bot", homeThreadId: null, threads: kept.map((title, index) => thread(`k-${index}`, { title })) }).chats.map((chat) => chat.title).toSorted()).toEqual(kept.toSorted());
  });

  it("a chat shown by its time still takes its first message's title", () => {
    const fresh = botChats({ projectId: "p-bot", homeThreadId: null, threads: [thread("t-new", { title: "New chat", createdAt: AT_1_20_PM })] }).chats[0]!;
    expect(firstMessageTitle({ title: fresh.title, home: false, routine: false, renamed: false, hadMessages: false, text: "Plan a weekend in Lisbon" })).toBe("Plan a weekend in Lisbon");
  });

  it("is empty without a project", () => {
    expect(botChats({ projectId: null, homeThreadId: "t-home", threads: [home, trip] })).toEqual({ home: null, chats: [], archived: [] });
  });

  it("routineChatLinks: a chip per routine run (archived ones too), oldest first, with how it ended", () => {
    const running = thread("t-run-3", { title: "Morning brief", createdAt: "2026-10-05T07:30:00.000Z", latestRunStartedAt: "2026-10-05T07:30:01.000Z", activityRunStatus: "running" });
    const listed = botChats({ projectId: "p-bot", homeThreadId: "t-home", threads: [home, trip, run2, running], archivedThreads: [{ ...run1, archivedAt: "2026-10-06T00:00:00.000Z" } as ThreadSummary], routines: [brief] });
    expect(routineChatLinks([...listed.chats, ...listed.archived])).toEqual([
      { threadId: "t-run-1", routineId: "task-brief", title: "Morning brief", at: "2026-10-03T07:30:01.000Z", status: "done" },
      { threadId: "t-run-2", routineId: "task-brief", title: "Morning brief", at: "2026-10-04T07:30:01.000Z", status: "failed" },
      { threadId: "t-run-3", routineId: "task-brief", title: "Morning brief", at: "2026-10-05T07:30:01.000Z", status: "running" },
    ]);
  });
});

describe("chat titles", () => {
  it("chatTitleProblem: a name, short, nothing that doesn't show", () => {
    expect(chatTitleProblem("Trip planning")).toBeNull();
    expect(chatTitleProblem("   ")).toMatch(/name/);
    expect(chatTitleProblem("x".repeat(MAX_CHAT_TITLE + 1))).toMatch(/under/);
    expect(chatTitleProblem("x".repeat(MAX_CHAT_TITLE))).toBeNull();
    expect(chatTitleProblem("Trip‮planning")).toMatch(/don't show/);
    expect(chatTitleProblem("Trip\u0007")).toMatch(/don't show/);
  });

  it("nextChatTitle: New chat, then New chat 2, 3… (case and spaces ignored)", () => {
    expect(nextChatTitle([])).toBe("New chat");
    expect(nextChatTitle(["Chief of Staff", " new CHAT "])).toBe("New chat 2");
    expect(nextChatTitle(["New chat", "New chat 2", "New chat 4"])).toBe("New chat 3");
  });
});

describe("a side chat's title from its first message (no model call)", () => {
  it("knows the names OpenBots gives", () => {
    for (const title of ["New chat", "New chat 2", " New chat 999 "]) expect(isDefaultChatTitle(title)).toBe(true);
    for (const title of ["new chat", "New chat 0", "New chat 1000", "New chats", "Trip planning", ""]) expect(isDefaultChatTitle(title)).toBe(false);
    // How such a chat shows until its first message names it.
    for (const title of ["Chat, 1:20 PM", "Chat, 13:20", "Chat"]) expect(isDefaultChatTitle(title), title).toBe(true);
    for (const title of ["Chat about Lisbon", "Chats", "Chat, Lisbon"]) expect(isDefaultChatTitle(title), title).toBe(false);
    expect(isDefaultChatTitle(nextChatTitle(["New chat", "New chat 2"]))).toBe(true);
  });

  it("takes the first line as plain text, cut to about 40 characters on a word, with …", () => {
    expect(chatTitleFromMessage("Plan a weekend in Lisbon")).toBe("Plan a weekend in Lisbon");
    expect(chatTitleFromMessage("Can you plan a long weekend in Lisbon for the team offsite in November?")).toBe("Can you plan a long weekend in Lisbon…");
    expect(chatTitleFromMessage("can you plan a long weekend in Lisbon for the team offsite in November?")).toBe("can you plan a long weekend in Lisbon…");
    expect(chatTitleFromMessage("**Draft** the [offsite email](https://example.com)\nwith the venues below")).toBe("Draft the offsite email");
    expect(chatTitleFromMessage("\n\n## Budget for Q4.\n- venue")).toBe("Budget for Q4");
    expect(chatTitleFromMessage("> What Ana said\n\nsummarize this, please.")).toBe("summarize this, please");
    // Deterministic, and never longer than the bound plus its ellipsis.
    const long = "Compare the three venues on price, walking distance from the old town, and how late they serve dinner";
    expect(chatTitleFromMessage(long)).toBe(chatTitleFromMessage(long));
    expect(Array.from(chatTitleFromMessage(long)!).length).toBeLessThanOrEqual(41);
    expect(chatTitleFromMessage(long)!.endsWith("…")).toBe(true);
    expect(chatTitleFromMessage(long)!.endsWith(",…")).toBe(false);
  });

  it("cuts a long word hard, keeps the case as typed (code, addresses, paths), and drops what doesn't show", () => {
    expect(chatTitleFromMessage("x".repeat(60))).toBe(`${"x".repeat(39)}…`);
    expect(chatTitleFromMessage("iPhone backup keeps failing")).toBe("iPhone backup keeps failing");
    expect(chatTitleFromMessage("npm run build fails on CI")).toBe("npm run build fails on CI");
    expect(chatTitleFromMessage("https://x.com/a is down")).toBe("https://x.com/a is down");
    expect(chatTitleFromMessage("~/notes/today.md")).toBe("~/notes/today.md");
    expect(chatTitleFromMessage("weekly\u202E notes\u200B")).toBe("weekly notes");
    expect(chatTitleFromMessage("")).toBeNull();
    expect(chatTitleFromMessage("   \n  ")).toBeNull();
  });

  it("reads the Markdown summarizeMessage leaves: table rows, reference links, footnotes, entities, escapes", () => {
    expect(chatTitleFromMessage("| Name | Age |\n|---|---|\n| Ana | 31 |\nWho is older?")).toBe("Who is older?");
    expect(chatTitleFromMessage("| Name | Age |\n| Ana | 31 |")).toBeNull();
    expect(chatTitleFromMessage("See [the doc][1] for details\n\n[1]: https://x.com/doc")).toBe("See the doc for details");
    expect(chatTitleFromMessage("[1]: https://x.com/doc\nSee [the doc][] first")).toBe("See the doc first");
    expect(chatTitleFromMessage("Claim here[^1]\n\n[^1]: the footnote")).toBe("Claim here");
    expect(chatTitleFromMessage("Tom &amp; Jerry &#8212; &lt;b&gt; &#x1F600; &bogus; end")).toBe("Tom & Jerry — <b> 😀 &bogus; end");
    expect(chatTitleFromMessage("\\# not heading, \\*not emphasis\\*")).toBe("# not heading, *not emphasis*");
    expect(chatTitleFromMessage("```sh\nnpm test\n```")).toBe("npm test");
  });

  it("cuts by what a person sees as one character (joined emoji, flags, a decomposed é)", () => {
    const family = "\u{1F469}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}";
    const cut = chatTitleFromMessage(family.repeat(30))!;
    expect(cut.endsWith("…")).toBe(true);
    expect(cut.slice(0, -1).length % family.length).toBe(0);
    expect(chatTitleProblem(cut)).toBeNull();
    const flag = "\u{1F1F5}\u{1F1F9}";
    expect(chatTitleFromMessage(flag.repeat(60))!.slice(0, -1).length % flag.length).toBe(0);
    const decomposed = "e\u0301";
    const accents = chatTitleFromMessage(decomposed.repeat(60))!;
    // Whole é each (never a lone accent), within the 80-code-point name limit.
    expect(accents).toMatch(/^(?:e\u0301)+…$/u);
    expect(chatTitleProblem(accents)).toBeNull();
  });

  it("reads only the start of a long line, in linear time (review of v0.3 polish: 200k `[` froze the tab for 45 s)", () => {
    for (const input of ["[".repeat(200_000), "<a ".repeat(100_000), "[a](".repeat(50_000), `${"word ".repeat(100_000)}\nnext`, "\n".repeat(100_000)]) {
      const started = performance.now();
      chatTitleFromMessage(input);
      expect(performance.now() - started, input.slice(0, 8)).toBeLessThan(50);
    }
    expect(chatTitleFromMessage(`${"a".repeat(600)} tail`)).toBe(`${"a".repeat(39)}…`);
  });

  it("never titles a chat from a /command or JSON; a path or a bracket is words", () => {
    expect(chatTitleFromMessage('/script {"chunkMs":0,"steps":[{"say":"# Hello"}]}')).toBeNull();
    expect(chatTitleFromMessage("/approve send it")).toBeNull();
    expect(chatTitleFromMessage("  /slow chatmotion queue check")).toBeNull();
    expect(chatTitleFromMessage('{"chunkMs":0,"steps":[]}')).toBeNull();
    expect(chatTitleFromMessage('[{"say":"hi"}]')).toBeNull();
    expect(chatTitleFromMessage('{\n  "to": "ana",\n  "steps": ["say hi"]\n}')).toBeNull();
    expect(chatTitleFromMessage('{"to":"ana"}\nWhy does this fail?')).toBe("Why does this fail?");
    expect(chatTitleFromMessage("/Users/ana/notes.md is empty")).toBe("/Users/ana/notes.md is empty");
    expect(chatTitleFromMessage("[urgent] fix the build")).toBe("[urgent] fix the build");
    const base = { title: "New chat", home: false, routine: false, renamed: false, hadMessages: false };
    expect(firstMessageTitle({ ...base, text: '/script {"chunkMs":0,"steps":[]}' })).toBeNull();
  });

  it("names a message of files only by its first file, and leaves the file lines out otherwise", () => {
    expect(chatTitleFromMessage("[file] inbox/q3-report.pdf · PDF · 1.2 MB")).toBe("q3-report.pdf");
    expect(chatTitleFromMessage("What's in this?\n\n[file] inbox/q3-report.pdf · PDF · 1.2 MB")).toBe("What's in this?");
  });

  it("titles only an owner's side chat still named by OpenBots, at its first message, and never a renamed one", () => {
    const base = { title: "New chat", home: false, routine: false, renamed: false, hadMessages: false, text: "Plan a weekend in Lisbon" };
    expect(firstMessageTitle(base)).toBe("Plan a weekend in Lisbon");
    expect(firstMessageTitle({ ...base, title: "New chat 3" })).toBe("Plan a weekend in Lisbon");
    expect(firstMessageTitle({ ...base, title: "Trip planning" })).toBeNull();
    expect(firstMessageTitle({ ...base, renamed: true })).toBeNull();
    expect(firstMessageTitle({ ...base, hadMessages: true })).toBeNull();
    expect(firstMessageTitle({ ...base, home: true })).toBeNull();
    expect(firstMessageTitle({ ...base, routine: true })).toBeNull();
    expect(firstMessageTitle({ ...base, text: "" })).toBeNull();
    // A message that reads like the name it has already: nothing to change.
    expect(firstMessageTitle({ ...base, text: "new chat" })).toBeNull();
    expect(chatTitleProblem(firstMessageTitle({ ...base, text: "a".repeat(500) })!)).toBeNull();
  });
});

describe("a routine in a fresh chat each time", () => {
  const target = { environmentId: "e" as never, projectId: "p-bot" as never, homeThreadId: "t-home" as never, model: { instanceId: "claude-bots", model: "claude-haiku-4-5" } };
  const schedule = { type: "daily" as const, timeOfDay: "07:30" };
  it("saves without a thread (T3 then starts a new one per run in the Bot's project); otherwise in the home chat", () => {
    const draft = { ...NEW_ROUTINE_DRAFT, title: "Morning brief", prompt: "Brief me." };
    expect(routineInput({ ...draft, runsIn: "fresh-chat" }, schedule, target).threadId).toBeNull();
    expect(routineInput(draft, schedule, target).threadId).toBe("t-home");
    expect(routineInput({ ...draft, runsIn: "home" }, schedule, target).threadId).toBe("t-home");
  });
  it("reads back from a routine without a thread", () => {
    const routine = { title: "Morning brief", prompt: "Brief me.", enabled: true, schedule } as const;
    expect(draftFromRoutine({ ...routine, threadId: null } as never)?.runsIn).toBe("fresh-chat");
    expect(draftFromRoutine({ ...routine, threadId: "t-home" } as never)?.runsIn).toBeUndefined();
  });
  it("runs in the home chat in a new agent session each time when asked (T3's fresh_session), and reads it back", () => {
    const draft = { ...NEW_ROUTINE_DRAFT, title: "Morning brief", prompt: "Brief me.", runsIn: "fresh-session" as const };
    expect(routineInput(draft, schedule, target)).toMatchObject({ threadId: "t-home", freshSession: true });
    expect(routineInput({ ...draft, runsIn: "home" }, schedule, target)).not.toHaveProperty("freshSession");
    const routine = { title: "Morning brief", prompt: "Brief me.", enabled: true, schedule } as const;
    expect(draftFromRoutine({ ...routine, threadId: "t-home", threadMode: "fresh_session" } as never)?.runsIn).toBe("fresh-session");
    expect(draftFromRoutine({ ...routine, threadId: "t-home", threadMode: "continue" } as never)?.runsIn).toBeUndefined();
  });
});

describe("a chat in its URL (QA pass 2, B8: no thread%3A in the address)", () => {
  it("drops the server's prefix and spells : as ~, and reads it back", () => {
    const run = "thread:project:4f3a0c1e-0000-4000-8000-000000000001:9b1c0d2e-0000-4000-8000-000000000002";
    expect(chatPathSegment(run)).toBe("~project~4f3a0c1e-0000-4000-8000-000000000001~9b1c0d2e-0000-4000-8000-000000000002");
    expect(encodeURIComponent(chatPathSegment(run))).toBe(chatPathSegment(run));
    expect(chatIdOfSegment(chatPathSegment(run))).toBe(run);
    expect(chatIdOfSegment(chatPathSegment("thread:a567c2bf"))).toBe("thread:a567c2bf");
  });

  it("keeps the ids bot-web makes, and an old link's raw id", () => {
    const own = "0d6f5d8e-1c0a-4b6e-9a51-6a8b3c2d1e0f";
    expect(chatPathSegment(own)).toBe(own);
    expect(chatIdOfSegment(own)).toBe(own);
    expect(chatIdOfSegment("thread:project:a:b")).toBe("thread:project:a:b");
  });
});

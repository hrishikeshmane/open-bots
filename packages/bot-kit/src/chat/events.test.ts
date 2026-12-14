/**
 * Chips from outside the thread (F3: routines created in the details pane): placed by time,
 * never inside a run, and not above history that hasn't loaded yet.
 */
import type { ChatItem, RoutineView, ThreadChatView } from "@open-bots/t3-adapter/types";
import { describe, expect, it } from "vite-plus/test";

import { INTRO_MARKER } from "../bots/intro.ts";
import { EMPTY_ROUTINE_LOG, MAX_LOGGED_ROUTINES, parseRoutineLog, replaceRoutineSnapshot, routineChipSources, routineFeedEvents, routinesInChat, updateRoutineLog } from "./events.ts";
import { withScheduleZone } from "./schedule.ts";
import { createBotFeedDeriver } from "./feed.ts";

const at = (minute: number) => `2026-10-14T10:${String(minute).padStart(2, "0")}:00.000Z`;

function item(id: string, kind: "user" | "assistant", runId: string, minute: number, text: string): ChatItem {
  const common = { id, type: kind, status: "completed", title: null, runId, providerTurnId: null, nativeId: null, parentItemId: null, position: minute, visibility: "local", startedAt: at(minute), completedAt: at(minute), updatedAt: at(minute) };
  return (
    kind === "user"
      ? { ...common, kind, messageId: `m-${id}`, text, attachments: [], inputIntent: "turn_start", createdBy: "user", creationSource: "web", scheduledTaskId: null, senderThreadId: null }
      : { ...common, kind, messageId: `a-${id}`, text, streaming: false, attachments: [] }
  ) as ChatItem;
}

function chat(items: ReadonlyArray<ChatItem>, hasMore = false): ThreadChatView {
  const run = (id: string, minute: number) => ({ id, ordinal: 1, status: "completed", userMessageId: `m-${id}`, requestedAt: at(minute), startedAt: at(minute), completedAt: at(minute + 2), workStartedAt: at(minute), queueHeld: false });
  return {
    threadId: "t1",
    projectId: "p1",
    title: "Bot",
    model: { instanceId: "fake", model: "default" },
    runtimeMode: "approval-required",
    interactionMode: "default",
    sync: { status: "live", error: null },
    history: { hasMore, loading: false, error: null },
    runs: [run("r1", 1), run("r2", 10)],
    activity: { working: false, workStartedAt: null, runStatus: "completed", activeRunId: null, interruptibleRunId: null, lastError: null },
    items,
    pending: { approvals: [], questions: [] },
    requests: [],
    queue: { messages: [], held: false, canPromoteToSteer: false },
    capabilities: { steer: false, queue: true },
  } as unknown as ThreadChatView;
}

const routine = (overrides: Partial<RoutineView>): RoutineView =>
  ({
    id: "task-1",
    title: "End-of-week recap",
    prompt: "Recap my week",
    schedule: { type: "daily", timeOfDay: "17:00", weekdays: [5] },
    threadId: "t1",
    createdAt: at(5),
    createdBy: "user",
    ...overrides,
  }) as RoutineView;

describe("routine chips for routines made outside the agent", () => {
  it("makes one chip per routine of this thread that an agent did not create", () => {
    const events = routineFeedEvents(
      [routine({}), routine({ id: "task-2", createdBy: "agent" }), routine({ id: "task-3", threadId: "other" as never })],
      "t1",
      "en-US",
    );
    expect(events).toEqual([
      { key: "routine-created:task-1", at: at(5), icon: "routine-created", text: "Created routine", strong: "End-of-week recap", detail: "Fridays at 5:00 PM", more: "Recap my week" },
    ]);
  });

  it("says when the morning brief and check-ins run, never an event routine's words (qa-2 d-11)", () => {
    const webhook = { type: "webhook" } as unknown as RoutineView["schedule"];
    const brief = { ...routine({ id: "brief", title: "Morning brief", schedule: webhook }), when: "Each morning at 7:00 AM" };
    const checkIns = { ...routine({ id: "checks", title: "Check-ins", schedule: webhook, createdAt: at(4) }), when: "Every 2 hours, if needed" };
    expect(routineFeedEvents([brief], "t1", "en-US").map((event) => event.detail)).toEqual(["Each morning at 7:00 AM"]);
    // Made together: one chip, each named by its own words.
    const together = routineFeedEvents([brief, { ...checkIns, createdAt: at(5) }], "t1", "en-US");
    expect(together[0]!.more).toBe("Morning brief: Each morning at 7:00 AM\nCheck-ins: Every 2 hours, if needed");
  });

  it("leaves out routines made before the chat began (Start fresh moved them here)", () => {
    expect(routineFeedEvents([routine({})], "t1", "en-US", null, at(6))).toEqual([]);
    expect(routineFeedEvents([routine({})], "t1", "en-US", null, at(4))).toHaveLength(1);
  });

  it("shares one chip for routines created together (a template's starter set)", () => {
    const events = routineFeedEvents(
      [
        routine({ id: "a", title: "Morning brief", createdAt: "2026-10-14T10:05:00.000Z" }),
        routine({ id: "b", title: "Weekly review", createdAt: "2026-10-14T10:05:01.000Z", schedule: { type: "daily", timeOfDay: "16:00", weekdays: [5] } }),
        routine({ id: "c", title: "Later one", createdAt: "2026-10-14T11:00:00.000Z" }),
      ],
      "t1",
      "en-US",
    );
    expect(events.map((event) => [event.key, event.text, event.strong, event.detail])).toEqual([
      ["routines-created:a", "Created 2 routines", "Morning brief, Weekly review", null],
      ["routine-created:c", "Created routine", "Later one", "Fridays at 5:00 PM"],
    ]);
    expect(events[0]!.more).toBe("Morning brief: Fridays at 5:00 PM\nWeekly review: Fridays at 4:00 PM");
  });

  it("names at most three routines on a batch's chip, then how many more; its details list every one (qa-4)", () => {
    const many = Array.from({ length: 20 }, (_, index) => routine({ id: `r${index}`, title: `Routine ${index + 1}`, createdAt: `2026-10-14T10:05:00.${String(index * 10).padStart(3, "0")}Z` }));
    const [chip] = routineFeedEvents(many, "t1", "en-US");
    expect([chip!.text, chip!.strong]).toEqual(["Created 20 routines", "Routine 1, Routine 2, Routine 3 and 17 more"]);
    expect(chip!.more!.split("\n")).toHaveLength(20);
    // Four still fit: "and 1 more" would save nothing.
    const [four] = routineFeedEvents(many.slice(0, 4), "t1", "en-US");
    expect(four!.strong).toBe("Routine 1, Routine 2, Routine 3, Routine 4");
  });

  it("doesn't chain: a routine a few seconds after a batch, or from another source, gets its own chip", () => {
    const events = routineFeedEvents(
      [
        routine({ id: "a", createdAt: "2026-10-14T10:05:00.000Z", creationSource: "web" }),
        routine({ id: "b", createdAt: "2026-10-14T10:05:00.400Z", creationSource: "web" }),
        routine({ id: "c", createdAt: "2026-10-14T10:05:02.800Z", creationSource: "web" }),
        // 2.2 s after c (chained gaps would merge it), 5 s after the batch's first.
        routine({ id: "d", createdAt: "2026-10-14T10:05:05.000Z", creationSource: "web" }),
        // Same moment as d, but made on the phone.
        routine({ id: "e", createdAt: "2026-10-14T10:05:05.200Z", creationSource: "mobile" }),
      ],
      "t1",
      "en-US",
    );
    expect(events.map((event) => [event.key, event.text])).toEqual([
      ["routines-created:a", "Created 3 routines"],
      ["routine-created:d", "Created routine"],
      ["routine-created:e", "Created routine"],
    ]);
  });

  it("places the chip by time between runs, never inside one", () => {
    const items = [item("u1", "user", "r1", 1, "Hi"), item("a1", "assistant", "r1", 2, "Hello"), item("u2", "user", "r2", 10, "Next"), item("a2", "assistant", "r2", 11, "Sure")];
    const derive = createBotFeedDeriver();
    const rows = derive(chat(items), { expandedRunIds: new Set(), now: Date.parse(at(30)), locale: "en-US", timeZone: "UTC", events: routineFeedEvents([routine({})], "t1", "en-US") });
    const kinds = rows.map((row) => (row.kind === "chip" ? `chip:${row.strong}` : row.kind === "user" ? `user:${row.text}` : row.kind));
    expect(kinds).toEqual(["caption", "user:Hi", "assistant", "chip:End-of-week recap", "user:Next", "assistant"]);
    const chip = rows.find((row) => row.kind === "chip")!;
    expect(chip).toMatchObject({ key: "event:routine-created:task-1", icon: "routine-created", text: "Created routine", detail: "Fridays at 5:00 PM", tone: "default" });

    // Created while run r1 was still writing (minute 1.5): it goes after the run's rows.
    const during = derive(chat(items), { expandedRunIds: new Set(), now: Date.parse(at(30)), locale: "en-US", timeZone: "UTC", events: [{ ...routineFeedEvents([routine({})], "t1")[0]!, at: "2026-10-14T10:01:30.000Z" }] });
    expect(during.map((row) => row.kind)).toEqual(["caption", "user", "assistant", "chip", "user", "assistant"]);
  });

  it("puts a new Bot's hello first: its template's routines chip comes after it (FLOW-WALK-2 P9)", () => {
    // The template saved two routines at minute 5 while the Bot was made; the intro asked at 6 and the hello came at 7.
    const intro = { ...item("u0", "user", "r0", 6, `${INTRO_MARKER}\nIntroduce yourself.`), messageId: "openbots-intro:t1" } as ChatItem;
    const items = [intro, item("a0", "assistant", "r0", 7, "Hi, I'm your new Bot."), item("u2", "user", "r2", 10, "Next"), item("a2", "assistant", "r2", 11, "Sure")];
    const runs = [
      { id: "r0", ordinal: 1, status: "completed", userMessageId: "openbots-intro:t1", requestedAt: at(6), startedAt: at(6), completedAt: at(8), workStartedAt: at(6), queueHeld: false },
      { id: "r2", ordinal: 2, status: "completed", userMessageId: "m-u2", requestedAt: at(10), startedAt: at(10), completedAt: at(12), workStartedAt: at(10), queueHeld: false },
    ];
    const view = { ...chat(items), runs } as ThreadChatView;
    const starters = [routine({ id: "news", title: "Morning news", createdAt: at(5) }), routine({ id: "digest", title: "Weekly digest", createdAt: "2026-10-14T10:05:01.000Z" })];
    const rows = createBotFeedDeriver()(view, { expandedRunIds: new Set(), now: Date.parse(at(30)), locale: "en-US", timeZone: "UTC", events: routineFeedEvents(starters, "t1", "en-US", null, null, view) });
    const kinds = rows.map((row) => (row.kind === "chip" ? `chip:${row.text} ${row.strong}` : row.kind === "user" ? `user:${row.text}` : row.kind === "assistant" ? `assistant:${row.text}` : row.kind));
    expect(kinds).toEqual(["caption", "assistant:Hi, I'm your new Bot.", "chip:Created 2 routines Morning news, Weekly digest", "user:Next", "assistant:Sure"]);
    // One made after the hello keeps its own time; before the hello comes, so does the batch.
    expect(routineFeedEvents([routine({ id: "later", createdAt: at(9) })], "t1", "en-US", null, null, view).map((event) => event.at)).toEqual([at(9)]);
    expect(routineFeedEvents(starters, "t1", "en-US", null, null, { ...view, items: [intro] }).map((event) => event.at)).toEqual([at(5)]);
  });

  it("waits for older history before showing an older chip", () => {
    const items = [item("u2", "user", "r2", 10, "Next")];
    const rows = createBotFeedDeriver()(chat(items, true), { expandedRunIds: new Set(), now: Date.parse(at(30)), timeZone: "UTC", events: routineFeedEvents([routine({})], "t1") });
    expect(rows.some((row) => row.kind === "chip")).toBe(false);
  });
});

describe("routine chips keep what was created (QA-016) and say the server's zone (QA-017)", () => {
  const created = routine({ title: "qa approval routine", schedule: { type: "daily", timeOfDay: "16:00", weekdays: [1, 2, 3, 4, 5] } });
  const chipsFrom = (log: ReturnType<typeof updateRoutineLog>, live: ReadonlyArray<RoutineView>, zone: string | null = null) => routineFeedEvents(routineChipSources(log, live, "t1"), "t1", "en-US", zone);

  it("a rename or a new schedule never rewrites the Created chip; a delete never erases it", () => {
    const log = updateRoutineLog(EMPTY_ROUTINE_LOG, { threadId: "t1", routines: [created] });
    const renamed = { ...created, title: "qa approval routine (renamed)", schedule: { type: "interval", everyMs: 15 * 60_000 } } as RoutineView;
    // Seeing the edited routine again records nothing new.
    expect(updateRoutineLog(log, { threadId: "t1", routines: [renamed] })).toBe(log);
    expect(chipsFrom(log, [renamed]).map((event) => [event.strong, event.detail])).toEqual([["qa approval routine", "Weekdays at 4:00 PM"]]);
    expect(chipsFrom(log, []).map((event) => [event.strong, event.detail])).toEqual([["qa approval routine", "Weekdays at 4:00 PM"]]);
    // Not logged yet (another tab, the first render): the live record, as before.
    expect(chipsFrom(EMPTY_ROUTINE_LOG, [renamed]).map((event) => event.strong)).toEqual(["qa approval routine (renamed)"]);
  });

  it("the routine form's own result replaces the first sight (a shift to your time right after saving)", () => {
    const first = updateRoutineLog(EMPTY_ROUTINE_LOG, { threadId: "t1", routines: [{ ...created, schedule: { type: "daily", timeOfDay: "09:00", weekdays: [1, 2, 3, 4, 5] } } as RoutineView] });
    const log = replaceRoutineSnapshot(first, created);
    expect(chipsFrom(log, [created]).map((event) => event.detail)).toEqual(["Weekdays at 4:00 PM"]);
    expect(log.routines).toHaveLength(1);
  });

  it("a routine run keeps the title it had when first seen", () => {
    const log = updateRoutineLog(EMPTY_ROUTINE_LOG, { threadId: "t1", routines: [created], runs: [{ runId: "r1", routineId: "task-1" }] });
    expect(log.runTitles).toEqual({ r1: "qa approval routine" });
    const renamed = { ...created, title: "Renamed" } as RoutineView;
    const later = updateRoutineLog(log, { threadId: "t1", routines: [renamed], runs: [{ runId: "r1", routineId: "task-1" }, { runId: "r2", routineId: "task-1" }] });
    expect(later.runTitles).toEqual({ r1: "qa approval routine", r2: "Renamed" });
    // A deleted routine's later-seen run still gets the snapshot's title.
    expect(updateRoutineLog(log, { threadId: "t1", routines: [], runs: [{ runId: "r3", routineId: "task-1" }] }).runTitles.r3).toBe("qa approval routine");
  });

  it("ignores other threads and agent-made routines, caps the log, and drops malformed storage", () => {
    const many = Array.from({ length: MAX_LOGGED_ROUTINES + 5 }, (_, index) => routine({ id: `r${index}`, createdAt: `2026-10-14T10:${String(Math.floor(index / 60)).padStart(2, "0")}:${String(index % 60).padStart(2, "0")}.000Z` }));
    const log = updateRoutineLog(EMPTY_ROUTINE_LOG, { threadId: "t1", routines: [...many, routine({ id: "x", threadId: "other" as never }), routine({ id: "y", createdBy: "agent" })] });
    expect(log.routines).toHaveLength(MAX_LOGGED_ROUTINES);
    expect(log.routines[0]!.id).toBe("r5");
    expect(log.routines.some((entry) => entry.id === "x" || entry.id === "y")).toBe(false);
    expect(parseRoutineLog(JSON.parse(JSON.stringify(log)))).toEqual(log);
    expect(parseRoutineLog({ version: 2, routines: [] })).toBe(EMPTY_ROUTINE_LOG);
    expect(parseRoutineLog({ version: 1, routines: [{ id: 1 }, null], runTitles: { a: 1, b: "ok" } })).toEqual({ version: 1, routines: [], runTitles: { b: "ok" } });
  });

  it("the Routine ran chip uses the run's first-seen title, also after the routine is gone", () => {
    const ran = { ...item("u1", "user", "r1", 1, "Recap my week"), scheduledTaskId: "task-1" } as ChatItem;
    const rows = createBotFeedDeriver()(chat([ran]), { expandedRunIds: new Set(), now: Date.parse(at(30)), locale: "en-US", timeZone: "UTC", routineTitles: new Map(), runTitles: { r1: "qa approval routine" } });
    expect(rows.find((row) => row.kind === "chip")).toMatchObject({ icon: "routine", strong: "qa approval routine" });
  });

  it("the zone is recorded with the snapshot and outlives an edit, a reload and a delete (QA-017 reopened)", () => {
    const zones = new Map([["task-1", "UTC"]]);
    const log = updateRoutineLog(EMPTY_ROUTINE_LOG, { threadId: "t1", routines: [created], zones, serverZone: "UTC" });
    expect(log.routines[0]).toMatchObject({ zone: "UTC" });
    // Edited into an interval (no routine shows the clock now: no live zone), then deleted.
    const asInterval = { ...created, schedule: { type: "interval", everyMs: 900_000 } } as RoutineView;
    expect(chipsFrom(updateRoutineLog(log, { threadId: "t1", routines: [asInterval] }), [asInterval], null).map((event) => event.detail)).toEqual(["Weekdays at 4:00 PM UTC"]);
    expect(chipsFrom(log, [], null).map((event) => event.detail)).toEqual(["Weekdays at 4:00 PM UTC"]);
    // A reload: the stored log keeps it.
    const reloaded = parseRoutineLog(JSON.parse(JSON.stringify(log)));
    expect(reloaded).toEqual(log);
    expect(chipsFrom(reloaded, [], null).map((event) => event.detail)).toEqual(["Weekdays at 4:00 PM UTC"]);
    // Same clock as this browser when recorded: no suffix, whatever the live clock says later.
    const local = updateRoutineLog(EMPTY_ROUTINE_LOG, { threadId: "t1", routines: [created], zones: new Map([["task-1", null]]), serverZone: null });
    expect(chipsFrom(local, [created], "UTC").map((event) => event.detail)).toEqual(["Weekdays at 4:00 PM"]);
  });

  it("a snapshot recorded before the clock was known learns its zone later; the form's save keeps it", () => {
    const unknown = updateRoutineLog(EMPTY_ROUTINE_LOG, { threadId: "t1", routines: [created] });
    expect(unknown.routines[0]!.zone).toBeUndefined();
    const learned = updateRoutineLog(unknown, { threadId: "t1", routines: [created], zones: new Map([["task-1", "UTC−7"]]), serverZone: "UTC−7" });
    expect(learned.routines[0]!.zone).toBe("UTC−7");
    expect(learned.serverZone).toBe("UTC−7");
    // Once known it isn't rewritten by a later sight.
    expect(updateRoutineLog(learned, { threadId: "t1", routines: [created], zones: new Map([["task-1", "UTC"]]) }).routines[0]!.zone).toBe("UTC−7");
    expect(replaceRoutineSnapshot(learned, { ...created, title: "Shifted" } as RoutineView).routines[0]).toMatchObject({ title: "Shifted", zone: "UTC−7" });
    expect(replaceRoutineSnapshot(learned, created, "UTC").routines[0]!.zone).toBe("UTC");
    // No zone of its own: the thread's last known clock.
    expect(chipsFrom({ ...unknown, serverZone: "UTC" }, [], null).map((event) => event.detail)).toEqual(["Weekdays at 4:00 PM UTC"]);
    expect(parseRoutineLog({ version: 1, routines: [{ ...unknown.routines[0], zone: "<script>" }], runTitles: {}, serverZone: 7 }).routines[0]!.zone).toBeUndefined();
  });

  it("fixed times carry the server's zone when it isn't this browser's", () => {
    const log = updateRoutineLog(EMPTY_ROUTINE_LOG, { threadId: "t1", routines: [created] });
    expect(chipsFrom(log, [created], "UTC").map((event) => event.detail)).toEqual(["Weekdays at 4:00 PM UTC"]);
    expect(withScheduleZone("Every 15 minutes", { type: "interval", everyMs: 900_000 }, "UTC")).toBe("Every 15 minutes");
    expect(withScheduleZone("Fridays at 5:00 PM", { type: "daily", timeOfDay: "17:00" }, null)).toBe("Fridays at 5:00 PM");
  });
});

describe("a routine that runs in a fresh chat each time (QA pass 2, shot 59)", () => {
  it("gets its Created chip in the home chat, where its runs show, and nowhere else", () => {
    const fresh = routine({ id: "task-fresh", title: "Morning brief", threadId: null, projectId: "p1" as never });
    const other = routine({ id: "task-other", threadId: null, projectId: "p2" as never });
    const inHome = routinesInChat([fresh, other], { threadId: "t1", projectId: "p1" });
    expect(inHome.map((entry) => entry.threadId)).toEqual(["t1", null]);
    expect(routineFeedEvents(inHome, "t1").map((event) => [event.text, event.strong])).toEqual([["Created routine", "Morning brief"]]);
    // A side chat (no home given) and a list with no fresh-chat routine of this Bot: the same array.
    const list = [fresh];
    expect(routinesInChat(list, null)).toBe(list);
    expect(routinesInChat([other], { threadId: "t1", projectId: "p1" })).toEqual([other]);
  });
});

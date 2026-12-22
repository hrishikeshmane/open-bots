/**
 * Honest routines in the chat: quiet runs fold into one chip, `[ROUTINE_FAILURE]` replies are a
 * failure card, plan-limit notices are neutral chips (never the Bot's answer), and the
 * launcher's limit events are chips.
 */
import type { ChatItem, ThreadChatView } from "@open-bots/t3-adapter/types";
import { describe, expect, it } from "vite-plus/test";

import { limitCard, limitEventText, limitFeedEvents, planWarningEvent, type LimitEvent } from "../limits/index.ts";
import { routineFeedEvents } from "./events.ts";
import { createBotFeedDeriver } from "./feed.ts";
import type { BotFeedRow, FeedOptions } from "./feedRows.ts";
import { modelNameKey } from "./feedRules.ts";

const T0 = "2026-10-14T10:00:00.000Z";
const pad = (value: number) => String(value).padStart(2, "0");
const at = (seconds: number) => `2026-10-14T${pad(10 + Math.floor(seconds / 3_600))}:${pad(Math.floor((seconds % 3_600) / 60))}:${pad(seconds % 60)}.000Z`;

let position = 0;
function item(kind: ChatItem["kind"], fields: Record<string, unknown> = {}): ChatItem {
  position += 1;
  return {
    id: `i${position}`,
    type: kind,
    status: "completed",
    title: null,
    runId: "r1",
    providerTurnId: "pt1",
    nativeId: null,
    parentItemId: null,
    position,
    visibility: "local",
    startedAt: at(position),
    completedAt: at(position + 1),
    updatedAt: at(position + 1),
    kind,
    ...fields,
  } as unknown as ChatItem;
}
const routineMessage = (runId = "r1") => item("user", { runId, messageId: `scheduled-task-message:task-1:1:scheduled`, text: "Scan my inbox", attachments: [], inputIntent: "turn_start", createdBy: "user", creationSource: "server", scheduledTaskId: "task-1", senderThreadId: null });
const ownerMessage = (text: string, runId = "r1") => item("user", { runId, messageId: `m-${text}`, text, attachments: [], inputIntent: "turn_start", createdBy: "user", creationSource: "web", scheduledTaskId: null, senderThreadId: null });
const say = (text: string, extra: Record<string, unknown> = {}) => item("assistant", { messageId: `a-${position}`, text, streaming: false, attachments: [], ...extra });
const tool = (toolName: string) => item("tool", { toolName, t3Tool: null, t3ToolLabel: null, toolSource: null, input: { kind: "object", value: {} }, outputFailed: false, outputOmitted: false, outputIds: {}, htmlRender: null });

function chat(items: ReadonlyArray<ChatItem>, overrides: Partial<ThreadChatView> = {}): ThreadChatView {
  return {
    threadId: "t1",
    projectId: "p1",
    title: "Bot",
    model: { instanceId: "claude-bots", model: "claude" },
    runtimeMode: "approval-required",
    interactionMode: "default",
    sync: { status: "live", error: null },
    history: { hasMore: false, loading: false, error: null },
    runs: [{ id: "r1", ordinal: 1, status: "completed", userMessageId: "m", requestedAt: T0, startedAt: T0, completedAt: at(60), workStartedAt: T0, queueHeld: false, scheduledTaskId: "task-1" }],
    activity: { working: false, workStartedAt: null, runStatus: "completed", activeRunId: null, interruptibleRunId: null, lastError: null },
    items,
    pending: { approvals: [], questions: [] },
    requests: [],
    queue: { messages: [], held: false, canPromoteToSteer: false },
    capabilities: { steer: false, queue: true },
    ...overrides,
  } as ThreadChatView;
}

const options = (overrides: Partial<FeedOptions> = {}): FeedOptions => ({
  expandedRunIds: new Set(),
  now: Date.parse("2026-10-14T12:00:00Z"),
  locale: "en-US",
  timeZone: "UTC",
  routineTitles: new Map([["task-1", "Morning scan"]]),
  ...overrides,
});
const derive = (view: ThreadChatView, overrides: Partial<FeedOptions> = {}) => createBotFeedDeriver()(view, options(overrides));
const kinds = (rows: ReadonlyArray<BotFeedRow>) => rows.map((row) => row.kind);
const chips = (rows: ReadonlyArray<BotFeedRow>) => rows.filter((row): row is Extract<BotFeedRow, { kind: "chip" }> => row.kind === "chip");

describe("a routine that ran and said nothing", () => {
  it("says it finished without replying: its own name above is not a word from the Bot", () => {
    const rows = derive(chat([routineMessage(), tool("Read")]));
    expect(chips(rows).map((chip) => chip.strong ?? chip.text)).toEqual(["Morning scan", "It finished without replying"]);
    expect(rows.at(-1)).toMatchObject({ kind: "chip", tag: "no-reply" });
    // Its reply, or any other line of the run's own, is a word from it.
    expect(chips(derive(chat([routineMessage(), tool("Read"), say("All clear.")]))).filter((chip) => chip.tag === "no-reply")).toEqual([]);
    expect(chips(derive(chat([routineMessage(), tool("Read"), say("You've hit your session limit · resets 4:10pm")]))).filter((chip) => chip.tag === "no-reply")).toEqual([]);
  });
});

describe("quiet runs", () => {
  const quiet = () => chat([routineMessage(), say("Checking the inbox."), tool("Read"), say("NO_REPLY")]);

  it("fold into one chip that says nothing was new, with no reply and no fold", () => {
    const rows = derive(quiet());
    expect(kinds(rows)).toEqual(["caption", "chip"]);
    expect(chips(rows)[0]).toMatchObject({ icon: "quiet", strong: "Morning scan", after: ": nothing new", detail: "10:00 AM", toggleRunId: "r1", expanded: false, tag: "quiet", more: "Scan my inbox" });
  });

  it("open to what the run did when the chip is toggled", () => {
    const rows = derive(quiet(), { expandedRunIds: new Set(["r1"]) });
    expect(kinds(rows)).toEqual(["caption", "chip", "worked", "assistant", "steps"]);
    expect(chips(rows)[0]!.expanded).toBe(true);
    expect(rows.find((row) => row.kind === "assistant")).toMatchObject({ text: "Checking the inbox." });
  });

  it("keep the note after the token, for an owner turn too", () => {
    const owner = chat([ownerMessage("Anything new?"), say("[SILENT] 3 newsletters archived.")], { runs: [{ id: "r1", ordinal: 1, status: "completed", userMessageId: "m", requestedAt: T0, startedAt: T0, completedAt: at(60), workStartedAt: T0, queueHeld: false }] });
    const rows = derive(owner);
    expect(kinds(rows)).toEqual(["caption", "user", "chip"]);
    expect(chips(rows)[0]).toMatchObject({ text: "Nothing new", strong: null, more: "3 newsletters archived.", tag: "quiet" });
  });

  it("never hide a failed run, and wait while the token streams", () => {
    const failed = chat([routineMessage(), say("NO_REPLY")], { runs: [{ id: "r1", ordinal: 1, status: "failed", userMessageId: "m", requestedAt: T0, startedAt: T0, completedAt: at(60), workStartedAt: T0, queueHeld: false, scheduledTaskId: "task-1" }] });
    expect(chips(derive(failed))[0]).toMatchObject({ icon: "routine", strong: "Morning scan" });
    // The run stays open, and the token reads as what it means, never as the Bot's words.
    expect(chips(derive(failed)).find((row) => row.tag === "quiet-reply")).toMatchObject({ text: "Nothing new" });
    expect(derive(failed).some((row) => row.kind === "assistant")).toBe(false);
    const streaming = chat([routineMessage(), say("NO_RE", { streaming: true })], {
      runs: [{ id: "r1", ordinal: 1, status: "running", userMessageId: "m", requestedAt: T0, startedAt: T0, completedAt: null, workStartedAt: T0, queueHeld: false, scheduledTaskId: "task-1" }],
      activity: { working: true, workStartedAt: T0, runStatus: "running", activeRunId: "r1", interruptibleRunId: "r1", lastError: null },
    });
    expect(kinds(derive(streaming))).toEqual(["caption", "chip", "pending"]);
  });
});

describe("quiet never hides a failure", () => {
  it("doesn't fold a run with a failed step", () => {
    const failedTool = item("tool", { toolName: "Read", t3Tool: null, t3ToolLabel: null, toolSource: null, input: { kind: "object", value: {} }, outputFailed: true, outputOmitted: false, outputIds: {}, htmlRender: null, status: "failed" });
    const rows = derive(chat([routineMessage(), failedTool, say("NO_REPLY")]));
    expect(rows.some((row) => row.kind === "chip" && row.tag === "quiet")).toBe(false);
    expect(rows.find((row) => row.kind === "worked")).toMatchObject({ failed: true });
  });

  it("shows a [ROUTINE_FAILURE] line under NO_REPLY as the failure it is", () => {
    const rows = derive(chat([routineMessage(), say("NO_REPLY\n[ROUTINE_FAILURE] Gmail is disconnected")]));
    expect(rows.some((row) => row.kind === "chip" && row.tag === "quiet")).toBe(false);
    expect(rows.find((row) => row.kind === "error")).toMatchObject({ title: "Morning scan failed", message: "Gmail is disconnected" });
    expect(rows.some((row) => row.kind === "assistant")).toBe(false);
  });

  it("doesn't fold a token followed by a report", () => {
    const rows = derive(chat([routineMessage(), say("[SILENT]\n\nTwo things changed:\n- Ana wants the Q4 numbers\n- the offsite moved")]));
    expect(rows.some((row) => row.kind === "chip" && row.tag === "quiet")).toBe(false);
    expect(rows.some((row) => row.kind === "assistant")).toBe(true);
  });
});

describe("a Codex quiet run (CP-02, shot 62)", () => {
  // The shape T3's Codex adapter writes: a commentary-phase preamble message, a `cat` command,
  // then the final-answer message; Codex may also put the lead-in in the final message itself.
  const preamble = "I'll check the saved owner context and current workspace status, then report only anything that needs your attention.";
  const cat = (failed: boolean) => item("command", { title: "cat", command: "/bin/zsh -lc 'cat USER.md MEMORY.md'", program: "cat", exitCode: failed ? 1 : 0, failed, outputOmitted: false, workspacePreparation: false, status: failed ? "failed" : "completed" });
  const codexChat = (items: ReadonlyArray<ChatItem>) => chat(items, { model: { instanceId: "codex-bots", model: "openai.gpt-5.6-luna" } as never });
  const texts = (rows: ReadonlyArray<BotFeedRow>) => rows.flatMap((row) => (row.kind === "assistant" ? [row.text] : []));

  it("folds a preamble, a command and a closing NO_REPLY into the quiet chip", () => {
    for (const items of [
      [routineMessage(), say(preamble), cat(false), say("NO_REPLY")],
      [routineMessage(), cat(false), say(`${preamble}\n\nNO_REPLY`)],
    ]) {
      const rows = derive(codexChat(items));
      expect(kinds(rows)).toEqual(["caption", "chip"]);
      expect(chips(rows)[0]).toMatchObject({ tag: "quiet", strong: "Morning scan", after: ": nothing new" });
      const open = derive(codexChat(items), { expandedRunIds: new Set(["r1"]) });
      expect(texts(open)).toEqual([preamble]);
    }
  });

  it("keeps a run with a failed command open, but never shows the token as the Bot's words", () => {
    for (const items of [
      [routineMessage(), say(preamble), cat(true), say("NO_REPLY")],
      [routineMessage(), cat(true), say(`${preamble}\n\nNO_REPLY`)],
    ]) {
      const rows = derive(codexChat(items));
      expect(rows.some((row) => row.kind === "chip" && row.tag === "quiet")).toBe(false);
      expect(rows.find((row) => row.kind === "worked")).toMatchObject({ failed: true });
      expect(texts(rows)).toEqual([preamble]);
      expect(JSON.stringify(rows)).not.toContain("NO_REPLY");
      expect(chips(rows).find((row) => row.tag === "quiet-reply")).toMatchObject({ icon: "quiet", text: "Nothing new" });
    }
  });
});

describe("a reply that ends in the token is still a reply (review R1)", () => {
  const ownerRun = [{ id: "r1", ordinal: 1, status: "completed", userMessageId: "m", requestedAt: T0, startedAt: T0, completedAt: at(60), workStartedAt: T0, queueHeld: false }];
  const handoffBlock = '```openbots-handoff\n{"to":"openbot","task":"Draft the welcome note."}\n```';
  const texts = (rows: ReadonlyArray<BotFeedRow>) => rows.flatMap((row) => (row.kind === "assistant" ? [row.text] : []));

  it("an owner turn shows the whole answer, token included, never only a chip", () => {
    for (const text of ["When nothing's new I answer with just:\n\nNO_REPLY", "You have 2 new emails from Alice.\n\nNO_REPLY", "I'll check the inbox.\n\nNO_REPLY"]) {
      const rows = derive(chat([ownerMessage("What do you answer?"), say(text)], { runs: ownerRun as never }));
      expect(chips(rows).some((row) => row.tag === "quiet"), text).toBe(false);
      expect(texts(rows)).toEqual([text]);
    }
    const rows = derive(chat([ownerMessage("Hand it over"), say(`${handoffBlock}\n\nNO_REPLY`)], { runs: ownerRun as never }));
    expect(rows.some((row) => row.kind === "handoff")).toBe(true);
  });

  it("a routine's report or card never folds; the token line is dropped from it", () => {
    const report = derive(chat([routineMessage(), say("You have 2 new emails from Alice.\n\nNO_REPLY")]));
    expect(chips(report).some((row) => row.tag === "quiet")).toBe(false);
    expect(texts(report)).toEqual(["You have 2 new emails from Alice."]);
    const card = derive(chat([routineMessage(), say(`${handoffBlock}\n\nNO_REPLY`)]));
    expect(chips(card).some((row) => row.tag === "quiet")).toBe(false);
    expect(card.some((row) => row.kind === "handoff")).toBe(true);
    expect(JSON.stringify(card)).not.toContain("NO_REPLY");
  });
});

describe("a model switch (CP-08, shot 61)", () => {
  it("says nothing when the server only moved the chat to a fresh session of the same model (a restart): nothing switched", () => {
    const fresh = item("handoff", { toModel: "default", toProviderInstanceId: "fake", fromProviderInstanceIds: ["fake"], fromModels: ["default"] });
    expect(chips(derive(chat([fresh])))).toEqual([]);
    // No earlier run named (its first one): the same instance is still no switch.
    expect(chips(derive(chat([item("handoff", { toModel: "default", toProviderInstanceId: "fake", fromProviderInstanceIds: ["fake"], fromModels: [] })])))).toEqual([]);
    // Another model, or another instance, is a switch.
    expect(chips(derive(chat([item("handoff", { toModel: "claude-haiku-5-5", toProviderInstanceId: "claude-bots", fromProviderInstanceIds: ["claude-bots"], fromModels: ["claude-sonnet-5-5"] })])))[0]).toMatchObject({ text: "Switched to" });
    expect(chips(derive(chat([item("handoff", { toModel: "default", toProviderInstanceId: "fake", fromProviderInstanceIds: ["claude-bots"], fromModels: ["default"] })])))[0]).toMatchObject({ text: "Switched to" });
  });

  it("names the model as the server lists it, never its slug", () => {
    const switched = item("handoff", { toModel: "openai.gpt-5.6-luna", toProviderInstanceId: "codex-bots" });
    const named = chips(derive(chat([switched]), { modelNames: new Map([[modelNameKey("codex-bots", "openai.gpt-5.6-luna"), "GPT-5.6 Luna"]]) }));
    expect(named[0]).toMatchObject({ icon: "switch", text: "Switched to", strong: "GPT-5.6 Luna" });
    // Not listed (anymore): the slug, as before; no model at all: the instance.
    expect(chips(derive(chat([switched])))[0]).toMatchObject({ strong: "openai.gpt-5.6-luna" });
    expect(chips(derive(chat([item("handoff", { toModel: null, toProviderInstanceId: "codex-bots" })])))[0]).toMatchObject({ strong: "codex-bots" });
  });

  it("names the model of the provider it switched to, not another provider's model with the same slug (Q-31)", () => {
    const toFake = item("handoff", { toModel: "default", toProviderInstanceId: "fake" });
    const modelNames = new Map([
      [modelNameKey("fake", "default"), "Fake (no model)"],
      [modelNameKey("pi", "default"), "Pi default"],
    ]);
    expect(chips(derive(chat([toFake]), { modelNames }))[0]).toMatchObject({ strong: "Fake (no model)" });
  });
});

describe("failure replies", () => {
  it("are a failure card with the reason, after any explanation", () => {
    const rows = derive(chat([routineMessage(), say("[ROUTINE_FAILURE] Gmail is disconnected\n\nReconnect it in Connect apps.")]));
    expect(kinds(rows)).toEqual(["caption", "chip", "assistant", "error"]);
    expect(rows.find((row) => row.kind === "assistant")).toMatchObject({ text: "Reconnect it in Connect apps." });
    expect(rows.find((row) => row.kind === "error")).toMatchObject({ title: "Morning scan failed", message: "Gmail is disconnected", failureClass: "routine_failure", canRetry: false });
  });
});

describe("plan-limit notices", () => {
  it("are a neutral notice, never the Bot's answer, in any run", () => {
    const owner = chat([ownerMessage("Summarize my week"), say("You've hit your session limit · resets 4:10pm")], { runs: [{ id: "r1", ordinal: 1, status: "completed", userMessageId: "m", requestedAt: T0, startedAt: T0, completedAt: at(60), workStartedAt: T0, queueHeld: false }] });
    const rows = derive(owner);
    expect(kinds(rows)).toEqual(["caption", "user", "chip"]);
    expect(chips(rows)[0]).toMatchObject({ icon: "limit", text: "Hit plan limit · resets 4:10pm", tone: "default", tag: "plan-limit", more: "You've hit your session limit · resets 4:10pm", toggleLabel: "Show reply", expanded: false });
    // "Show reply" opens the reply as it came, under the notice.
    const key = chips(rows)[0]!.toggleRunId!;
    expect(key).toMatch(/^reply:/);
    const opened = derive(owner, { expandedRunIds: new Set([key]) });
    expect(kinds(opened)).toEqual(["caption", "user", "chip", "assistant"]);
    expect(chips(opened)[0]).toMatchObject({ toggleLabel: "Hide reply", expanded: true });
    expect(opened.find((row) => row.kind === "assistant")).toMatchObject({ text: "You've hit your session limit · resets 4:10pm" });
    // An ordinary answer that only sounds like a limit stays the Bot's answer.
    const budget = chat([ownerMessage("Trip?"), say("You've hit your daily budget for the trip: $412 of $400.")], { runs: owner.runs });
    expect(kinds(derive(budget))).toEqual(["caption", "user", "assistant"]);
    // A notice with an instant says it on this clock.
    const exact = chat([routineMessage(), say("Claude AI usage limit reached|1792000800")]);
    expect(chips(derive(exact)).at(-1)!.text).toBe("Hit plan limit · resets today at 6:00 PM");
  });
});

describe("the launcher's limit events", () => {
  const paused: LimitEvent = { key: "paused:1", type: "paused", at: at(120), metric: "runs", count: 48, cap: 48, routines: ["Morning scan"] };
  const resumed: LimitEvent = { key: "resumed:2", type: "resumed", at: at(240), reason: "raised", cap: 72, routines: ["Morning scan"], kept: [] };

  it("are chips placed by time, the pause in warning tone", () => {
    const rows = derive(chat([ownerMessage("hi"), say("Hello")], { runs: [{ id: "r1", ordinal: 1, status: "completed", userMessageId: "m", requestedAt: T0, startedAt: T0, completedAt: at(60), workStartedAt: T0, queueHeld: false }] }), { events: limitFeedEvents([paused, resumed]) });
    const [pause, resume] = chips(rows);
    expect(pause).toMatchObject({ key: "event:limit:paused:1", icon: "limit", text: "Paused automatic work:", strong: "48 runs today", detail: "Morning scan", tone: "warn", tag: "limit" });
    expect(resume).toMatchObject({ text: "Raised the limit and resumed", strong: "72 a day", tone: "default" });
  });

  it("include the 80% plan warning once a window crosses it", () => {
    const chip = planWarningEvent({ state: "warn", window: { id: "five_hour", kind: "session", label: "5-hour", usedPercent: 86, resetsAt: at(9_000), windowDurationMins: 300 }, label: "Claude Max", text: "86% of this session's plan used", detail: "Resets 12:30 PM." }, at(30));
    const rows = derive(chat([ownerMessage("hi"), say("Hello")]), { events: [chip!] });
    expect(chips(rows).at(-1)).toMatchObject({ text: "Claude Max:", strong: "86% of this session's plan used", tone: "warn", tag: "plan-warning" });
  });
});

describe("routine titles in the chat are drawn clean (R3-011)", () => {
  const sneaky = "qa3 hid\u202Eden\u200B title";
  const titles = { routineTitles: new Map([["task-1", sneaky]]) };

  it("in the run chip, the quiet chip and the failure card", () => {
    expect(chips(derive(chat([routineMessage(), say("Done.")]), titles))[0]).toMatchObject({ icon: "routine", strong: "qa3 hidden title" });
    expect(chips(derive(chat([routineMessage(), say("NO_REPLY")]), titles))[0]).toMatchObject({ tag: "quiet", strong: "qa3 hidden title" });
    expect(derive(chat([routineMessage(), say("[ROUTINE_FAILURE] down")]), titles).find((row) => row.kind === "error")).toMatchObject({ title: "qa3 hidden title failed" });
    // A run title kept from first sight is cleaned too.
    expect(chips(derive(chat([routineMessage(), say("Done.")]), { runTitles: { r1: sneaky } }))[0]).toMatchObject({ strong: "qa3 hidden title" });
  });

  it("in the Created chip and the limit's chips and card", () => {
    const created = routineFeedEvents([{ id: "task-1", title: sneaky, prompt: "p", schedule: { type: "interval", everyMs: 3_600_000 }, threadId: "t1" as never, createdAt: T0, createdBy: "user" }], "t1");
    expect(created[0]).toMatchObject({ strong: "qa3 hidden title" });
    const [pause] = limitFeedEvents([{ key: "k", type: "paused", at: T0, metric: "runs", count: 2, cap: 2, routines: [sneaky] }]);
    expect(pause).toMatchObject({ detail: "qa3 hidden title" });
    expect(limitEventText({ key: "k", type: "paused", at: T0, metric: "runs", count: 2, cap: 2, routines: [sneaky] })).toBe("Paused automatic work: 2 runs today (qa3 hidden title)");
    const card = limitCard({ pause: { at: T0, day: "2026-10-14", metric: "runs", count: 2, cap: 2, routines: [{ id: "task-1", title: sneaky, updatedAt: T0 }], enforcedAt: T0, acknowledgedAt: null }, resetsAt: at(50_000) }, () => "12:00 AM");
    expect(card?.body).toContain("qa3 hidden title is paused");
  });
});

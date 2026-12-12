// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as fs from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { replayThreadChatSteps } from "@open-bots/t3-adapter/fixtures";
import type { ChatItem, ThreadChatView } from "@open-bots/t3-adapter/types";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { createBotFeedDeriver, dayCaptionHolds, type FeedEvent, type FeedOptions, type LocalMessage } from "./feed.ts";
import { dayCaption, dayKey } from "./format.ts";

/**
 * The deriver keeps the last derive and, when a change only grew a streaming reply's text, patches
 * that reply's rows instead of deriving every row again. The bar: after every single change, its
 * rows deep-equal a fresh deriver's full derive of the same chat and options (the reference).
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../../..");
const fakeDir = path.join(repo, "packages/fake-agent/fixtures");
const adapterDir = path.join(repo, "packages/t3-adapter/src/testdata");
const recordings = [
  ...fs.readdirSync(fakeDir).filter((name) => name.endsWith(".json")).map((name) => path.join(fakeDir, name)),
  ...fs.readdirSync(adapterDir).filter((name) => name.endsWith(".json")).map((name) => path.join(adapterDir, name)),
].map((file) => ({ name: path.basename(file, ".json"), steps: replayThreadChatSteps((JSON.parse(fs.readFileSync(file, "utf8")) as { stream: unknown[] }).stream) }));

/** A small seeded generator (mulberry32): the same seed, the same chats. */
function random(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  return { next, int: (below: number) => Math.floor(next() * below), pick: <T>(list: ReadonlyArray<T>): T => list[Math.floor(next() * list.length)]! };
}

const isoAt = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const ID_KEYS = new Set(["id", "runId", "requestId", "messageId", "nativeId", "userMessageId", "itemId", "anchorId", "providerTurnId", "activeRunId", "interruptibleRunId", "scheduledTaskId", "by"]);

/** The earliest time anywhere in a view (its recording's start). */
function earliest(view: unknown): number {
  let found = Infinity;
  const walk = (value: unknown) => {
    if (typeof value === "string") {
      if (ISO.test(value)) found = Math.min(found, Date.parse(value));
    } else if (Array.isArray(value)) value.forEach(walk);
    else if (value !== null && typeof value === "object") Object.values(value).forEach(walk);
  };
  walk(view);
  return found;
}

/**
 * A recording's views moved to another time and given ids of their own (`prefix`), keeping the
 * mapper's structural sharing: the same object in, the same object out.
 */
function relocator(prefix: string, shiftMs: number) {
  const seen = new WeakMap<object, unknown>();
  const move = (value: unknown, key: string | null): unknown => {
    if (typeof value === "string") {
      if (ISO.test(value)) return isoAt(Date.parse(value) + shiftMs);
      return key !== null && ID_KEYS.has(key) ? `${prefix}${value}` : value;
    }
    if (value === null || typeof value !== "object") return value;
    const cached = seen.get(value);
    if (cached !== undefined) return cached;
    const moved = Array.isArray(value) ? value.map((entry) => move(entry, key)) : Object.fromEntries(Object.entries(value).map(([name, entry]) => [name, move(entry, name)]));
    seen.set(value, moved);
    return moved;
  };
  return <T>(value: T): T => move(value, null) as T;
}

/** The last result while every input is the same object. */
function memo<A extends ReadonlyArray<unknown>, R>(make: (...args: A) => R): (...args: A) => R {
  let lastArgs: A | null = null;
  let lastResult: R | undefined;
  return (...args: A) => {
    if (lastArgs !== null && lastArgs.length === args.length && lastArgs.every((arg, index) => arg === args[index])) return lastResult!;
    lastArgs = args;
    lastResult = make(...args);
    return lastResult;
  };
}

/**
 * Words a reply may turn out to be, besides the recorded ones: a lone 👍 (it folds onto your
 * message), a quiet token, a routine failure, the cards a Bot writes as fenced blocks.
 */
const REPLIES = [
  "👍",
  "👍 On it, back in a minute.",
  "[SILENT]",
  "NO_REPLY",
  "[ROUTINE_FAILURE] Gmail is disconnected",
  "Here is the plan.\n\n```openbots-routine\n{\"title\":\"Morning brief\",\"schedule\":\"0 8 * * *\"}\n```\n\nTell me if the time suits you.",
  "Ana can do this.\n\n```openbots-handoff\n{\"to\":\"inbox-concierge\",\"task\":\"Draft an email to Ana.\"}\n```\n",
  "I need Gmail for that.\n\n```openbots-app\n{\"app\":\"gmail\"}\n```\n\nOnce it is connected I'll go on.",
  "**Done.** The notes are in `notes/today.md`, and the [summary](https://example.com) is below.\n\n- one\n- two",
];

/** A token stream into each reply that grows between two recorded steps: what the server sends word by word. */
function withTokens(steps: ReadonlyArray<ThreadChatView>, rng: ReturnType<typeof random>): Array<ThreadChatView> {
  const out: Array<ThreadChatView> = [];
  for (const [index, view] of steps.entries()) {
    const next = steps[index + 1];
    out.push(view);
    if (!next) continue;
    for (const [at, item] of next.items.entries()) {
      if (item.kind !== "assistant" || item.text.length < 4) continue;
      const before = view.items[at];
      // Sometimes the reply is one of REPLIES while it streams (the recorded words come back after).
      const words = before === undefined && rng.int(3) === 0 ? rng.pick(REPLIES) : item.text;
      const from = before?.kind === "assistant" && before.id === item.id && words.startsWith(before.text) ? before.text.length : -1;
      if (from < 0 && before !== undefined) continue;
      // A reply the server sent without its start time: its rows take the time it was last updated.
      const unstarted = before === undefined && rng.int(3) === 0;
      const base = before === undefined ? { ...view, items: [...view.items, { ...item, text: "", streaming: true, completedAt: null, ...(unstarted ? { startedAt: null } : {}) }] } : view;
      // Some tokens grow it while it streams; the recorded next step then finishes it.
      let text = from < 0 ? "" : before!.kind === "assistant" ? before!.text : "";
      let current = base;
      const cuts = 2 + rng.int(6);
      for (let cut = 1; cut <= cuts; cut += 1) {
        text = words.slice(0, Math.max(text.length, Math.floor((words.length * cut) / (cuts + 1))));
        const items = current.items.slice();
        const slot = items.findIndex((entry) => entry.id === item.id);
        const growing = items[slot]!;
        const updated = Date.parse(growing.updatedAt ?? "");
        items[slot] = { ...growing, text, streaming: true, completedAt: null, updatedAt: Number.isNaN(updated) ? growing.updatedAt : isoAt(updated + cut * (unstarted ? 25_000 : 40)) } as ChatItem;
        current = { ...current, items };
        out.push(current);
      }
      break;
    }
  }
  return out;
}

const ZONES = ["UTC", "America/New_York", "Asia/Kolkata", "Pacific/Auckland"] as const;

describe("feed: the streamed-reply patch matches a full derive", () => {
  it("knows when a day caption keeps its words", () => {
    // Against format.ts itself: wherever this says a caption holds, it reads the same.
    const rng = random(7);
    let checked = 0;
    for (let trial = 0; trial < 4_000; trial += 1) {
      const zone = rng.pick(ZONES);
      const before = Date.parse("2026-10-14T00:00:00Z") + rng.int(10 * 86_400_000);
      const after = before + rng.pick([1, 1_000, 60_000, 3_600_000, 6 * 3_600_000, 86_400_000]) * rng.int(4);
      const epoch = before - rng.int(9 * 86_400_000) + rng.int(2 * 86_400_000);
      if (dayCaptionHolds(epoch, before, after, dayKey(before, zone), dayKey(after, zone))) {
        expect(dayCaption(epoch, after, "en-US", zone)).toBe(dayCaption(epoch, before, "en-US", zone));
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(1_000);
  });

  it("after every single change in generated chats", { timeout: 120_000 }, () => {
    let full = 0;
    let streamed = 0;
    let steps = 0;
    for (let seed = 1; seed <= 60; seed += 1) {
      const rng = random(seed);
      const zone = rng.pick(ZONES);
      const liveAt = Date.parse("2026-10-14T15:00:00Z") + rng.int(3) * 86_400_000;
      // Older chats as history (each a recording's end, days or hours before), then one recording live.
      const history = Array.from({ length: 1 + rng.int(4) }, (_, index) => {
        const recording = rng.pick(recordings);
        const view = recording.steps.at(-1)!;
        // The newest older chat sometimes ended on a plan limit's notice: its chip reads the clock ("resets today at 5:05 PM").
        const limited = index === 0 && rng.int(2) === 0;
        const back = limited ? 2 * 3_600_000 : (index + 1) * rng.pick([2 * 3_600_000, 20 * 3_600_000, 3 * 86_400_000, 6 * 86_400_000 - 60_000, 9 * 86_400_000]);
        const moved = relocator(`h${index}-`, liveAt - back - earliest(view))(view);
        const reply = limited ? moved.items.findLastIndex((entry) => entry.kind === "assistant" && entry.text.trim() !== "") : -1;
        if (reply < 0) return moved;
        const items = moved.items.slice();
        items[reply] = { ...items[reply]!, text: "Claude usage limit reached. This turn is paused until the 5-hour limit resets in 2h 5m." } as ChatItem;
        return { ...moved, items };
      }).reverse();
      const live = rng.pick(recordings);
      const moveLive = relocator("live-", liveAt - earliest(live.steps.at(-1)));
      const liveSteps = withTokens(live.steps, rng).map(moveLive);
      const historyItems = history.flatMap((view) => view.items);
      const historyRuns = history.flatMap((view) => view.runs);
      const historyRequests = history.flatMap((view) => view.requests);
      const itemsOf = memo((cut: number, removed: number, liveItems: ReadonlyArray<ChatItem>) => {
        const all = [...historyItems.slice(cut), ...liveItems];
        return removed < 0 ? all : all.filter((_, index) => index !== removed % all.length);
      });
      const runsOf = memo((liveRuns: ThreadChatView["runs"]) => [...historyRuns, ...liveRuns]);
      const requestsOf = memo((liveRequests: ThreadChatView["requests"]) => [...historyRequests, ...liveRequests]);
      const historyOf = memo((hasMore: boolean, base: ThreadChatView["history"]) => ({ ...base, hasMore }));
      const chatOf = memo((view: ThreadChatView, cut: number, removed: number): ThreadChatView => ({
        ...view,
        items: itemsOf(cut, removed, view.items),
        runs: runsOf(view.runs),
        requests: requestsOf(view.requests),
        history: historyOf(cut > 0, view.history),
      }));

      // What the chat around the feed holds; each step may change one thing of it (useChat builds a new object each time).
      let cut = rng.int(2) === 0 ? 0 : rng.int(Math.max(1, historyItems.length));
      let removed = -1;
      let now = liveAt + rng.int(60_000);
      let expandedRunIds: ReadonlySet<string> = new Set();
      let localMessages: ReadonlyArray<LocalMessage> = [];
      let events: ReadonlyArray<FeedEvent> = [];
      let freshArmed = false;
      let awayDeclined: ReadonlySet<string> = new Set();
      const routineTitles = new Map<string, string>();
      // Now and then another Bot handed over the live chat's first message (or an older one): a
      // "Messages from …" caption, and the replies after it name that Bot.
      const firstUser = (view: ThreadChatView | undefined) => view?.items.find((entry) => entry.kind === "user");
      const handed = rng.int(3) === 0 ? (rng.int(2) === 0 ? firstUser(liveSteps.at(-1)) : firstUser(history[0])) : undefined;
      const handoffs: FeedOptions["handoffs"] =
        handed?.kind === "user"
          ? {
              delivered: new Map([[handed.messageId, { kind: "handoff" as const, record: { source: { botId: "research-analyst" }, target: { botId: "inbox-concierge" } } as never }]]),
              origin: (runId) => (runId === handed.runId ? "handoff" : "owner"),
              nameOf: (botId) => (botId === "research-analyst" ? "Research Analyst" : botId),
              answers: new Map(),
            }
          : null;
      const options = (): FeedOptions => ({ expandedRunIds, localMessages, freshArmed, now, locale: "en-US", timeZone: zone, routineTitles, events, awayDeclined, handoffs });

      const deriver = createBotFeedDeriver({ onDerive: (how) => (how === "full" ? (full += 1) : (streamed += 1)) });
      let index = 0;
      while (index < liveSteps.length) {
        const view = liveSteps[index]!;
        const roll = rng.next();
        // Most steps are the live chat's own next state (a token, an item, a result, an answer, the end).
        if (roll < 0.62) index += 1;
        else if (roll < 0.74) now += rng.pick([16, 250, 1_000, 61_000, 3_600_000, 9 * 3_600_000, 86_400_000, -5_000]);
        else if (roll < 0.78 && cut > 0) cut = Math.max(0, cut - 1 - rng.int(cut)); // an older page arrives
        else if (roll < 0.81) removed = removed < 0 ? rng.int(200) : -1; // an item goes (and comes back)
        else if (roll < 0.85) {
          const run = rng.pick([...view.runs, ...historyRuns, { id: "none" }]);
          const next = new Set(expandedRunIds);
          if (next.has(run.id)) next.delete(run.id);
          else next.add(run.id);
          expandedRunIds = next;
        } else if (roll < 0.89) {
          localMessages = localMessages.length > 0 && rng.int(2) === 0 ? [] : [...localMessages, { messageId: `local-${index}-${localMessages.length}`, text: "One more thing", createdAt: isoAt(now), status: rng.int(4) === 0 ? "failed" : "sending" }];
        } else if (roll < 0.92) {
          events = [...events, { key: `e${events.length}`, at: isoAt(now - rng.int(4 * 86_400_000)), icon: "routine-created", text: "Created routine", strong: "Brief", detail: null, more: null }];
        } else if (roll < 0.94) freshArmed = !freshArmed;
        else if (roll < 0.96) {
          const request = rng.pick([...view.requests, ...historyRequests, { id: "none" }]);
          awayDeclined = new Set([...awayDeclined, request.id]);
        }
        // else: the same chat again (a re-render).
        const chat = chatOf(liveSteps[Math.min(index, liveSteps.length - 1)]!, cut, removed);
        const rows = deriver(chat, options());
        const reference = createBotFeedDeriver()(chat, options());
        expect(rows, `seed ${seed}, ${live.name} step ${index}`).toStrictEqual(reference);
        steps += 1;
      }
    }
    process.stdout.write(`\nsteps ${steps} full ${full} streamed ${streamed}\n`);
    // The patch must actually have run, often, for this to say anything about it.
    expect(steps).toBeGreaterThan(1_500);
    expect(streamed).toBeGreaterThan(steps / 6);
    expect(full).toBeGreaterThan(steps / 4);
  });
});

describe("feed: the streamed-reply patch at its edges", () => {
  // The adapter shares every unchanged part of an item between updates (its `shareStructure`).
  const NONE: ReadonlyArray<never> = [];
  const at = (seconds: number) => isoAt(Date.parse("2026-10-16T10:00:00.000Z") + seconds * 1_000);
  const base = { type: "x", status: "completed", title: null, runId: "r1", providerTurnId: "pt1", nativeId: null, parentItemId: null, visibility: "local" };
  const user: ChatItem = { ...base, id: "i1", kind: "user", type: "user_message", position: 1, startedAt: at(0), completedAt: at(0), updatedAt: at(0), messageId: "m1", text: "Can you check?", attachments: [], inputIntent: "turn_start", createdBy: "user", creationSource: "web", scheduledTaskId: null, senderThreadId: null } as unknown as ChatItem;
  const reply = (text: string, updated: number): ChatItem => ({ ...base, id: "i2", kind: "assistant", type: "assistant_message", status: "running", position: 2, startedAt: at(1), completedAt: null, updatedAt: at(updated), messageId: "a1", text, streaming: true, attachments: NONE }) as unknown as ChatItem;
  const command: ChatItem = { ...base, id: "i3", kind: "command", type: "command_execution", position: 3, startedAt: at(2), completedAt: at(3), updatedAt: at(3), command: "ls", program: "ls", exitCode: 0, failed: false, outputOmitted: false, workspacePreparation: false } as unknown as ChatItem;
  const runs = [{ id: "r1", ordinal: 1, status: "running", userMessageId: "m1", requestedAt: at(0), startedAt: at(0), completedAt: null, workStartedAt: at(0), queueHeld: false, instanceId: "fake", model: "default", scheduledTaskId: null }];
  /** One chat's every part but its items (the same objects for each of its updates, as the adapter shares them). */
  const shellOf = (activity: Record<string, unknown> = {}): ThreadChatView =>
    ({
      threadId: "t1",
      projectId: "p1",
      title: "Bot",
      model: { instanceId: "fake", model: "default" },
      runtimeMode: "approval-required",
      interactionMode: "default",
      sync: { status: "live", error: null },
      history: { hasMore: false, loading: false, error: null },
      runs,
      activity: { working: true, workStartedAt: at(0), runStatus: "running", activeRunId: "r1", interruptibleRunId: "r1", lastError: null, providerReportedAt: null, ...activity },
      items: [],
      pending: { approvals: [], questions: [] },
      requests: [],
      queue: { messages: [], held: false, canPromoteToSteer: false },
      capabilities: { steer: false, queue: true },
      context: null,
      providerSession: null,
    }) as unknown as ThreadChatView;
  const chatOf = (shell: ThreadChatView, items: ReadonlyArray<ChatItem>): ThreadChatView => ({ ...shell, items });
  /** Each chat after the one before it, the patch's rows against a fresh full derive; how many went the patch's way. */
  const walk = (chats: ReadonlyArray<ThreadChatView>, nowOf: (index: number) => number = () => Date.parse(at(60))) => {
    let streamed = 0;
    const deriver = createBotFeedDeriver({ onDerive: (how) => (streamed += how === "stream" ? 1 : 0) });
    const expanded = new Set<string>();
    for (const [index, chat] of chats.entries()) {
      const options: FeedOptions = { expandedRunIds: expanded, now: nowOf(index), locale: "en-US", timeZone: "UTC" };
      expect(deriver(chat, options), `chat ${index}`).toStrictEqual(createBotFeedDeriver()(chat, options));
    }
    return streamed;
  };

  it("a reply that becomes a lone 👍, and words after it", () => {
    // Half an emoji is a reply's row; the whole one folds onto your message; words after it make it a reply again.
    const texts = ["Sure", "\ud83d", "👍", "👍 On it", "👍 On it, checking now"];
    const shell = shellOf();
    const chats = texts.map((text, index) => chatOf(shell, [user, reply(text, 2 + index)]));
    expect(walk(chats)).toBeGreaterThan(0);
  });

  it("a plan limit's chip when its reset passes six days back, between two words", () => {
    // The chip names the reset's weekday within six days and its date after: the clock alone changes it, mid-afternoon, with no day caption moving.
    const old = (id: string, fields: Record<string, unknown>) => ({ ...base, id, runId: "r0", startedAt: at(-7_200), completedAt: at(-7_190), updatedAt: at(-7_190), ...fields }) as unknown as ChatItem;
    const earlier = old("i0", { kind: "user", type: "user_message", position: 0, messageId: "m0", text: "Draft it", attachments: NONE, inputIntent: "turn_start", createdBy: "user", creationSource: "web", scheduledTaskId: null, senderThreadId: null });
    const limit = old("i00", { kind: "assistant", type: "assistant_message", position: 0.5, messageId: "a0", text: "Claude usage limit reached. This turn is paused until the 5-hour limit resets in 2h 5m.", streaming: false, attachments: NONE });
    const reset = Date.parse(at(-7_190)) + (2 * 60 + 5) * 60_000;
    const shell = { ...shellOf(), runs: [{ ...runs[0]!, id: "r0", status: "completed", userMessageId: "m0", completedAt: at(-7_180) }, ...runs] } as ThreadChatView;
    const chats = ["Looking", "Looking at", "Looking at it"].map((text, index) => chatOf(shell, [earlier, limit, user, reply(text, 2 + index)]));
    const nows = [reset + 6 * 86_400_000 - 1, reset + 6 * 86_400_000 + 1, reset + 6 * 86_400_000 + 2];
    expect(walk(chats, (index) => nows[index]!)).toBeGreaterThan(0);
  });

  it("the live slot when a reply's update passes the provider's last report", () => {
    // A reply still marked as streaming with a finished command after it: the slot reads "Writing"
    // only while the provider's report is newer than everything the run did.
    const shell = shellOf({ providerReportedAt: at(5.5) });
    const chats = [4, 5, 6, 7].map((updated) => chatOf(shell, [user, reply(`Looking${".".repeat(updated)}`, updated), command]));
    expect(walk(chats)).toBeGreaterThan(0);
  });
});

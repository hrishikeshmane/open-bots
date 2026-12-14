// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as fs from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { replayThreadChatSteps } from "@open-bots/t3-adapter/fixtures";
import type { ChatItem, ThreadChatView } from "@open-bots/t3-adapter/types";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { FEED_READS, createBotFeedDeriver, dayCaptionHolds, type FeedEvent, type FeedOptions, type LocalMessage } from "./feed.ts";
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
  for (const [index, recorded] of steps.entries()) {
    const next = steps[index + 1];
    out.push(recorded);
    if (!next) continue;
    const view = recorded;
    for (const [at, item] of next.items.entries()) {
      if (item.kind !== "assistant" || item.text.length < 4) continue;
      const before = view.items[at];
      // Sometimes the reply is one of REPLIES while it streams (the recorded words come back after).
      const words = before === undefined && rng.int(3) === 0 ? rng.pick(REPLIES) : item.text;
      const from = before?.kind === "assistant" && before.id === item.id && words.startsWith(before.text) ? before.text.length : -1;
      if (from < 0 && before !== undefined) continue;
      // A reply the server sent without its start time: its rows take the time it was last updated.
      const unstarted = before === undefined && rng.int(3) === 0;
      // It arrives blank or with its first words, as the adapter sends it.
      const first = before === undefined && rng.int(2) === 0 ? words.slice(0, 1 + rng.int(Math.max(1, Math.floor(words.length / 3)))) : "";
      const base = before === undefined ? { ...view, items: [...view.items, { ...item, text: first, streaming: true, completedAt: null, ...(unstarted ? { startedAt: null } : {}) }] } : view;
      // Some tokens grow it while it streams; the recorded next step then finishes it.
      let text = from < 0 ? first : before!.kind === "assistant" ? before!.text : "";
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

/**
 * The generated chats' seeds. Each seed is one whole chat (a recording live, older chats as history,
 * a zone, maybe a handoff) of about 300 changes; all 60 take about 20 s, too long for every test run
 * on a busy machine. By default a fixed spread of eight (about 2,000 changes): all four zones, one,
 * three or four older chats, with and without a handoff and a plan limit's notice in the history,
 * and recordings that lean on each way a change is applied (approvals: mostly full derives; a tool
 * run: many kept rows; markdown and a Slack draft: streamed words), two failed runs and an appended
 * reply. `OPEN_BOTS_FEED_SEEDS=all` runs every seed, 1 to 60: do that after a change to feed.ts.
 */
const FEED_SEEDS: ReadonlyArray<number> = process.env.OPEN_BOTS_FEED_SEEDS === "all" ? Array.from({ length: 60 }, (_, index) => index + 1) : [1, 4, 11, 12, 20, 35, 45, 60];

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
    const ways = { full: 0, stream: 0, runs: 0, append: 0, kept: 0 };
    for (const seed of FEED_SEEDS) {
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
      // The adapter makes the history anew on every update (`remap`), with the same words.
      const historyOf = memo((hasMore: boolean, base: ThreadChatView["history"], _remap: number) => ({ ...base, hasMore }));
      const chatOf = memo((view: ThreadChatView, cut: number, removed: number, remap: number): ThreadChatView => ({
        ...view,
        items: itemsOf(cut, removed, view.items),
        runs: runsOf(view.runs),
        requests: requestsOf(view.requests),
        history: historyOf(cut > 0, view.history, remap),
      }));

      // What the chat around the feed holds; each step may change one thing of it (useChat builds a new object each time).
      let cut = rng.int(2) === 0 ? 0 : rng.int(Math.max(1, historyItems.length));
      let removed = -1;
      let remap = 0;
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

      const deriver = createBotFeedDeriver({
        onDerive: (how) => {
          ways[how] += 1;
          if (how === "full") full += 1;
          else streamed += 1;
        },
      });
      let index = 0;
      while (index < liveSteps.length) {
        const view = liveSteps[index]!;
        const roll = rng.next();
        // Most steps are the live chat's own next state (a token, an item, a result, an answer, the end).
        if (roll < 0.62) index += 1;
        else if (roll < 0.74) now += rng.pick([16, 250, 1_000, 61_000, 3_600_000, 9 * 3_600_000, 86_400_000, -5_000]);
        else if (roll < 0.78 && cut > 0) cut = Math.max(0, cut - 1 - rng.int(cut)); // an older page arrives
        else if (roll < 0.79) removed = removed < 0 ? rng.int(200) : -1; // an item goes (and comes back)
        else if (roll < 0.81) remap += 1;
        else if (roll < 0.85) {
          const run = rng.pick([...view.runs, ...historyRuns, { id: "none" }]);
          const next = new Set(expandedRunIds);
          if (next.has(run.id)) next.delete(run.id);
          else next.add(run.id);
          expandedRunIds = next;
        } else if (roll < 0.89) {
          // Sometimes one the server already echoed (its row is the server's; it leaves the list later).
          const echoed = rng.int(3) === 0 ? view.items.findLast((entry) => entry.kind === "user") : undefined;
          const messageId = echoed?.kind === "user" ? echoed.messageId : `local-${index}-${localMessages.length}`;
          localMessages = localMessages.length > 0 && rng.int(2) === 0 ? localMessages.slice(1) : [...localMessages, { messageId, text: "One more thing", createdAt: isoAt(now), status: rng.int(4) === 0 ? "failed" : "sending" }];
        } else if (roll < 0.92) {
          events = [...events, { key: `e${events.length}`, at: isoAt(now - rng.int(4 * 86_400_000)), icon: "routine-created", text: "Created routine", strong: "Brief", detail: null, more: null }];
        } else if (roll < 0.94) freshArmed = !freshArmed;
        else if (roll < 0.96) {
          const request = rng.pick([...view.requests, ...historyRequests, { id: "none" }]);
          awayDeclined = new Set([...awayDeclined, request.id]);
        }
        // else: the same chat again (a re-render).
        const chat = chatOf(liveSteps[Math.min(index, liveSteps.length - 1)]!, cut, removed, remap);
        const rows = deriver(chat, options());
        const reference = createBotFeedDeriver()(chat, options());
        expect(rows, `seed ${seed}, ${live.name} step ${index}`).toStrictEqual(reference);
        steps += 1;
      }
    }
    // The patch must actually have run, often, for this to say anything about it.
    expect(steps).toBeGreaterThan(FEED_SEEDS.length * 150);
    expect(streamed).toBeGreaterThan(steps / 6);
    expect(full).toBeGreaterThan(steps / 4);
    // A change to nothing the rows read, often; appends have their own test below.
    expect(ways.kept).toBeGreaterThan(steps / 8);
  });

  it("when a reply is appended, in every recording, around other rows", { timeout: 120_000 }, () => {
    // Every recorded step that appends a reply to the chat's end, after varied history and options.
    let appended = 0;
    let cases = 0;
    for (const recording of recordings) {
      for (let at = 0; at + 1 < recording.steps.length; at += 1) {
        const view = recording.steps[at]!;
        const next = recording.steps[at + 1]!;
        if (next.items.length !== view.items.length + 1 || next.items.at(-1)!.kind !== "assistant" || !view.items.every((item, index) => next.items[index] === item)) continue;
        for (let seed = 1; seed <= 12; seed += 1) {
          const rng = random(seed * 1_000 + at);
          const zone = rng.pick(ZONES);
          const liveAt = Date.parse("2026-10-14T15:00:00Z") + rng.int(3) * 86_400_000;
          const older = rng.pick(recordings).steps.at(-1)!;
          const history = rng.int(3) === 0 ? null : relocator("h-", liveAt - rng.pick([2 * 3_600_000, 3 * 86_400_000, 30 * 60_000]) - earliest(older))(older);
          const move = relocator("live-", liveAt - earliest(recording.steps.at(-1)));
          const join = (live: ThreadChatView, items: ReadonlyArray<ChatItem>): ThreadChatView => (history === null ? { ...live, items } : { ...live, items: [...history.items, ...items], runs: [...history.runs, ...live.runs], requests: [...history.requests, ...live.requests] });
          const liveView = move(view);
          const liveNext = move(next);
          const reply = liveNext.items.at(-1)! as Extract<ChatItem, { kind: "assistant" }>;
          // It may arrive blank, then its words (the same chat, the reply's text grown).
          const blank = rng.int(3) === 0;
          const first = join(liveView, liveView.items);
          const shared = { ...first };
          const chats = blank
            ? [first, { ...shared, items: [...first.items, { ...reply, text: "" }] }, { ...shared, items: [...first.items, reply] }]
            : [first, { ...shared, items: [...first.items, reply] }];
          const runId = reply.runId ?? "none";
          const now = Date.parse(reply.startedAt ?? "") + rng.pick([1_000, 60_000, 3 * 3_600_000]);
          const events: ReadonlyArray<FeedEvent> = rng.int(3) === 0 ? [{ key: "e1", at: isoAt(now - rng.pick([10_000, 3_600_000, 2 * 86_400_000])), icon: "routine-created", text: "Created routine", strong: "Brief", detail: null, more: null }] : [];
          const localMessages: ReadonlyArray<LocalMessage> = rng.int(4) === 0 ? [{ messageId: rng.int(2) === 0 ? "local-x" : (first.items.find((item) => item.kind === "user")?.kind === "user" ? (first.items.find((item) => item.kind === "user") as { messageId: string }).messageId : "local-y"), text: "One more", createdAt: isoAt(now - 5_000), status: "sending" }] : [];
          const handed = rng.int(3) === 0 ? first.items.findLast((item) => item.kind === "user") : undefined;
          const handoffs: FeedOptions["handoffs"] =
            handed?.kind === "user"
              ? {
                  delivered: new Map([[handed.messageId, { kind: "handoff" as const, record: { source: { botId: "research-analyst" }, target: { botId: "inbox-concierge" } } as never }]]),
                  origin: () => "owner",
                  nameOf: (botId) => (botId === "research-analyst" ? "Research Analyst" : botId),
                  answers: new Map(),
                }
              : null;
          const options: FeedOptions = { expandedRunIds: rng.int(3) === 0 ? new Set([runId]) : new Set(), localMessages, events, freshArmed: rng.int(4) === 0, now, locale: "en-US", timeZone: zone, handoffs };
          let way = "";
          const deriver = createBotFeedDeriver({ onDerive: (how) => (way = how) });
          for (const [index, chat] of chats.entries()) {
            way = "";
            const rows = deriver(chat, options);
            if (way === "append") appended += 1;
            expect(rows, `${recording.name} step ${at + 1}, seed ${seed}, chat ${index}`).toStrictEqual(createBotFeedDeriver()(chat, options));
            cases += 1;
          }
        }
      }
    }
    expect(cases).toBeGreaterThan(500);
    expect(appended).toBeGreaterThan(cases / 4);
  });

  it("reads no part of the chat but FEED_READS", () => {
    // A change anywhere else keeps the rows as they were: a derive that read more would go stale.
    const read = new Set<string>();
    for (const recording of recordings) {
      const deriver = createBotFeedDeriver();
      for (const view of recording.steps) {
        // The history it reads only for whether more is above (`sameReads` compares just that).
        const history = new Proxy(view.history, {
          get(target, key, receiver) {
            if (typeof key === "string") read.add(`history.${key}`);
            return Reflect.get(target, key, receiver) as unknown;
          },
        });
        const watched = new Proxy(view, {
          get(target, key, receiver) {
            if (typeof key === "string") read.add(key);
            return key === "history" ? history : (Reflect.get(target, key, receiver) as unknown);
          },
        });
        deriver(watched, { expandedRunIds: new Set(), localMessages: [{ messageId: "local-1", text: "One more", createdAt: view.items[0]?.startedAt ?? "2026-10-16T10:00:00.000Z", status: "sending" }], now: Date.parse("2026-10-16T10:00:00.000Z"), locale: "en-US", timeZone: "UTC" });
      }
    }
    expect([...read].filter((key) => !(FEED_READS as ReadonlyArray<string>).includes(key) && key !== "history.hasMore")).toEqual([]);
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
  const walk = (chats: ReadonlyArray<ThreadChatView>, nowOf: (index: number) => number = () => Date.parse(at(60)), extra: Partial<FeedOptions> = {}) => {
    const ways = { full: 0, stream: 0, runs: 0, append: 0, kept: 0 };
    const deriver = createBotFeedDeriver({ onDerive: (how) => (ways[how] += 1) });
    const expanded = new Set<string>();
    for (const [index, chat] of chats.entries()) {
      const options: FeedOptions = { expandedRunIds: expanded, now: nowOf(index), locale: "en-US", timeZone: "UTC", ...extra };
      expect(deriver(chat, options), `chat ${index}`).toStrictEqual(createBotFeedDeriver()(chat, options));
    }
    return ways;
  };
  const second = (text: string, started: number): ChatItem => ({ ...(reply(text, started) as object), id: "i4", messageId: "a2", position: 4, startedAt: at(started), updatedAt: at(started) }) as unknown as ChatItem;

  it("a reply that finishes while its run goes on: patched, unless it now reads as something else", () => {
    const shell = shellOf();
    const done = (text: string): ChatItem => ({ ...(reply(text, 3) as object), streaming: false, status: "completed", completedAt: at(3) }) as unknown as ChatItem;
    expect(walk([chatOf(shell, [user, reply("Sure", 2)]), chatOf(shell, [user, done("Sure, on it.")])]).stream).toBe(1);
    // No words at the end: no row.
    expect(walk([chatOf(shell, [user, reply("Sure", 2)]), chatOf(shell, [user, done("")])]).stream).toBe(0);
    // A plan limit's notice: a chip, not the Bot's words.
    expect(walk([chatOf(shell, [user, reply("Claude usage", 2)]), chatOf(shell, [user, done("Claude usage limit reached. This turn is paused until the 5-hour limit resets in 2h 5m.")])]).stream).toBe(0);
    // A message of yours after it (a steer) may mark it cut short.
    const steer = { ...(user as object), id: "i5", messageId: "m5", position: 5, inputIntent: "steer", startedAt: at(2.5), completedAt: at(2.5), updatedAt: at(2.5) } as unknown as ChatItem;
    expect(walk([chatOf(shell, [user, reply("Sure", 2), steer]), chatOf(shell, [user, done("Sure"), steer])]).stream).toBe(0);
    // A handoff's answer goes under it once it is written.
    const answers = { handoffs: { delivered: new Map(), origin: () => "owner" as const, nameOf: (id: string) => id, answers: new Map([["i2", { id: "h1" } as never]]) } };
    expect(walk([chatOf(shell, [user, reply("Sure", 2)]), chatOf(shell, [user, done("Sure.")])], undefined, answers).stream).toBe(0);
  });

  it("a run's status moving between working states: the live slot made again, nothing else; settling or anything more goes the full way", () => {
    const withRun = (shell: ThreadChatView, run: Partial<(typeof runs)[number]>, activity: Record<string, unknown> = {}): ThreadChatView =>
      ({ ...shell, runs: [{ ...runs[0]!, ...run }], activity: { ...shell.activity, ...activity } }) as ThreadChatView;
    const shell = shellOf();
    const items = [user, { ...(command as object), status: "completed" } as unknown as ChatItem, reply("Sure", 2)];
    const starting = withRun(shell, { status: "starting", startedAt: null, workStartedAt: null }, { runStatus: "starting" });
    // Starting to running: the live run's own start comes with it.
    const running = withRun(shell, { status: "running", startedAt: at(1), workStartedAt: at(1) }, { runStatus: "running", workStartedAt: at(1) });
    expect(walk([chatOf(starting, items), chatOf(running, items)]).runs).toBe(1);
    // Running to waiting: the run Stop interrupts goes while the live run stays.
    const waiting = withRun(shell, { status: "waiting", startedAt: at(1), workStartedAt: at(1) }, { runStatus: "waiting", workStartedAt: at(1), interruptibleRunId: null });
    expect(walk([chatOf(running, items), chatOf(waiting, items)]).runs).toBe(1);
    // Settling it: the full derive (its fold, its card).
    const completed = withRun(shell, { status: "completed", startedAt: at(1), workStartedAt: at(1), completedAt: at(4) }, { runStatus: "completed", working: false, activeRunId: null, interruptibleRunId: null, workStartedAt: null });
    expect(walk([chatOf(waiting, items), chatOf(completed, items)]).runs).toBe(0);
    // A run that is not the live one moving its start: a fold may read it.
    const other = withRun(shell, { status: "running", startedAt: at(1), workStartedAt: at(1) }, { activeRunId: "r9", interruptibleRunId: "r9" });
    const otherMoved = withRun(shell, { status: "waiting", startedAt: at(2), workStartedAt: at(2) }, { activeRunId: "r9", interruptibleRunId: "r9" });
    expect(walk([chatOf(other, items), chatOf(otherMoved, items)]).runs).toBe(0);
    // Work ending, the live run changing, an error, or the run Stop interrupts going with no live run: the full way.
    expect(walk([chatOf(running, items), chatOf(withRun(shell, { status: "waiting", startedAt: at(1), workStartedAt: at(1) }, { working: false }), items)]).runs).toBe(0);
    expect(walk([chatOf(running, items), chatOf(withRun(shell, { status: "waiting", startedAt: at(1), workStartedAt: at(1) }, { lastError: "boom" }), items)]).runs).toBe(0);
    const noLive = withRun(shell, { status: "running", startedAt: at(1), workStartedAt: at(1) }, { activeRunId: null });
    expect(walk([chatOf(noLive, items), chatOf(withRun(shell, { status: "waiting", startedAt: at(1), workStartedAt: at(1) }, { activeRunId: null, interruptibleRunId: null }), items)]).runs).toBe(0);
    // Another field of the run (its model): the full way.
    expect(walk([chatOf(running, items), chatOf(withRun(shell, { status: "waiting", startedAt: at(1), workStartedAt: at(1), model: "other" }, { runStatus: "waiting" }), items)]).runs).toBe(0);
    // Settling with nothing else new: a quiet reply folds its run away.
    const quiet = [user, { ...(command as object), status: "completed" } as unknown as ChatItem, { ...(reply("NO_REPLY", 3) as object), streaming: false, status: "completed", completedAt: at(3) } as unknown as ChatItem];
    expect(walk([chatOf(waiting, quiet), chatOf(withRun(shell, { status: "completed", startedAt: at(1), workStartedAt: at(1) }, { runStatus: "waiting", workStartedAt: at(1), interruptibleRunId: null }), quiet)]).runs).toBe(0);
    // Work ending while your message still sends (the live slot stays): the run's fold comes.
    const sending = { localMessages: [{ messageId: "local-1", text: "One more", createdAt: at(5), status: "sending" as const }] };
    expect(walk([chatOf(running, items), chatOf(withRun(shell, { status: "waiting", startedAt: at(1), workStartedAt: at(1) }, { runStatus: "waiting", workStartedAt: at(1), working: false }), items)], undefined, sending).runs).toBe(0);
    // The live run another one: this run's fold comes.
    expect(walk([chatOf(running, items), chatOf(withRun(shell, { status: "waiting", startedAt: at(1), workStartedAt: at(1) }, { runStatus: "waiting", workStartedAt: at(1), activeRunId: "r9", interruptibleRunId: "r9" }), items)]).runs).toBe(0);
    // A run coming: the full way.
    expect(walk([chatOf(running, items), chatOf({ ...running, runs: [...running.runs, { ...runs[0]!, id: "r2", ordinal: 2, status: "queued" }] } as ThreadChatView, items)]).runs).toBe(0);
  });

  it("the history saying no more is above, with nothing else changed: the rows read it", () => {
    // An event older than the loaded page waits for that page while more is above; once none is, it shows.
    const shell = shellOf();
    const events = { events: [{ key: "e0", at: at(-3_600), icon: "routine-created" as const, text: "Created routine", strong: "Brief", detail: null, more: null }] };
    const more = { ...shell, history: { hasMore: true, loading: false, error: null } } as ThreadChatView;
    const none = { ...shell, history: { hasMore: false, loading: false, error: null } } as ThreadChatView;
    const again = { ...shell, history: { hasMore: false, loading: false, error: null } } as ThreadChatView;
    const items = [user, reply("Sure", 2)];
    expect(walk([chatOf(more, items), chatOf(none, items), chatOf(again, items)], undefined, events).kept).toBe(1);
  });

  it("a reply appended to its run: a new turn, words after words, a time gap's caption", () => {
    const shell = shellOf();
    // Under your message: a new turn with its header.
    expect(walk([chatOf(shell, [user]), chatOf(shell, [user, reply("Sure", 2)])]).append).toBe(1);
    // Blank, then its words: no row, then the patch.
    expect(walk([chatOf(shell, [user]), chatOf(shell, [user, reply("", 2)]), chatOf(shell, [user, reply("Sure", 3)])]).append).toBe(2);
    // After the run's own words: it continues the turn.
    const first = reply("Looking now.", 2);
    expect(walk([chatOf(shell, [user, first]), chatOf(shell, [user, first, second("Found it.", 3)])]).append).toBe(1);
    // Two hours after your message: a time caption above it.
    expect(walk([chatOf(shell, [user]), chatOf(shell, [user, second("Back with the numbers.", 7_200)])], () => Date.parse(at(7_300))).append).toBe(1);
    // A card written into it from its first words.
    expect(walk([chatOf(shell, [user]), chatOf(shell, [user, reply("I need Gmail.\n\n```openbots-app\n{\"app\":\"gmail\"}\n```", 2)])]).append).toBe(1);
  });

  it("a reply appended where something else would move: the full derive", () => {
    const shell = shellOf();
    // After the run's steps alone (shown: the run is open): the turn's header takes the reply's time.
    const open = { expandedRunIds: new Set(["r1"]) };
    expect(walk([chatOf(shell, [user, command]), chatOf(shell, [user, command, second("Done.", 4)])], undefined, open).append).toBe(0);
    // A message of yours not echoed yet sits after it.
    const local = { localMessages: [{ messageId: "m9", text: "And one more", createdAt: at(1.5), status: "sending" as const }] };
    expect(walk([chatOf(shell, [user]), chatOf(shell, [user, reply("Sure", 2)])], undefined, local).append).toBe(0);
    // An outside event in the run's time.
    const events = { events: [{ key: "e1", at: at(1), icon: "routine-created" as const, text: "Created routine", strong: "Brief", detail: null, more: null }] };
    expect(walk([chatOf(shell, [user]), chatOf(shell, [user, reply("Sure", 2)])], undefined, events).append).toBe(0);
  });

  it("a reply that becomes a lone 👍, and words after it", () => {
    // Half an emoji is a reply's row; the whole one folds onto your message; words after it make it a reply again.
    const texts = ["Sure", "\ud83d", "👍", "👍 On it", "👍 On it, checking now"];
    const shell = shellOf();
    const chats = texts.map((text, index) => chatOf(shell, [user, reply(text, 2 + index)]));
    expect(walk(chats).stream).toBeGreaterThan(0);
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
    expect(walk(chats, (index) => nows[index]!).stream).toBeGreaterThan(0);
  });

  it("a reply appended where its run or the chat says more: the full derive, still the same rows", () => {
    const shell = shellOf();
    const first = reply("Sure", 2);
    // Its words grow a card: the reply had rows already (the patch can't, and nothing appends).
    expect(walk([chatOf(shell, [user, first]), chatOf(shell, [user, reply("Sure.\n\n```openbots-app\n{\"app\":\"gmail\"}\n```", 3)])]).append).toBe(0);
    // In a run that already ended: the reply reads as the run's end.
    const ended = { ...shell, runs: [{ ...runs[0]!, status: "completed", completedAt: at(9) }], activity: { ...shell.activity, working: false, activeRunId: null, interruptibleRunId: null } } as ThreadChatView;
    expect(walk([chatOf(ended, [user]), chatOf(ended, [user, reply("All done.", 2)])]).append).toBe(0);
    // The clock passes midnight as it comes: the day captions above read another day.
    const early = Date.parse("2026-10-16T23:59:59.000Z");
    expect(walk([chatOf(shell, [user]), chatOf(shell, [user, reply("Sure", 2)])], (index) => early + index * 2_000).append).toBe(0);
    // A request still waiting whose item hasn't come: placed at the run's end, after the reply.
    const asking = { ...shell, pending: { approvals: [{ requestId: "q1", runId: "r1", nativeId: null, requestKind: "command", prompt: "Run ls?", createdAt: at(1), live: true, options: [] }], questions: [] } } as unknown as ThreadChatView;
    expect(walk([chatOf(asking, [user]), chatOf(asking, [user, reply("Before I run it:", 2)])]).append).toBe(0);
    // The newest run failed with only the server's words: its card goes after the run's last row.
    const failed = { ...shell, runs: [...runs, { ...runs[0]!, id: "r2", ordinal: 2, status: "failed", userMessageId: "m2", completedAt: at(1) }], activity: { ...shell.activity, working: false, lastError: "overloaded" } } as unknown as ThreadChatView;
    expect(walk([chatOf(failed, [user]), chatOf(failed, [user, reply("Sure", 2)])]).append).toBe(0);
    // A lone 👍 earlier in the run: once more of the run follows, it folds onto your message.
    const ack = reply("👍", 2);
    expect(walk([chatOf(shell, [user, ack]), chatOf(shell, [user, ack, second("Here it is.", 3)])]).append).toBe(0);
  });

  it("the live slot when a reply's update passes the provider's last report", () => {
    // A reply still marked as streaming with a finished command after it: the slot reads "Writing"
    // only while the provider's report is newer than everything the run did.
    const shell = shellOf({ providerReportedAt: at(5.5) });
    const chats = [4, 5, 6, 7].map((updated) => chatOf(shell, [user, reply(`Looking${".".repeat(updated)}`, updated), command]));
    expect(walk(chats).stream).toBeGreaterThan(0);
  });
});

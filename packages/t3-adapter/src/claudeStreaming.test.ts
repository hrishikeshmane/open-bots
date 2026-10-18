/**
 * Readiness for upstream #17270 (Claude reply text streams while it is written; research 21 §4.2,
 * v0.4 M6). On the pinned T3, Claude text arrives whole per content block: one completed
 * `assistant_message` turn item keyed by the SDK message's uuid. The fix the maintainers' triage
 * outlines, and the closed PR #17278 built, streams each text block as a running item with the
 * stable id `${message.id}:text:${index}`; the block's snapshot then completes THAT item (its text
 * wins), and a turn interrupted mid-block completes its partial text once. One id from the first
 * delta to the end, so the chat needs no duplicate guard (`chatView.ts`): this file pins the shape,
 * and a T3 bump that brings the fix should pass it with no OpenBots change.
 *
 * The stream is the recorded fake-agent run (testdata/fake-approvals.json), its first run's reply
 * replaced by that shape: three growing updates of one item, then the completed one. The provider
 * fields stay the recording's; the chat maps turn items the same for every provider.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vite-plus/test";

import { onlyStreamingTextChanged } from "./chatView.ts";
import { replayThreadChatSteps } from "./fixtures.ts";
import type { ChatItem, ThreadChatView } from "./types.ts";

type WireEvent = { kind: "event"; sequence: number; event: Record<string, unknown> & { id: string; type: string; occurredAt: string; payload: Record<string, unknown> } };
type WireItem = { kind: string; sequence?: number; snapshotSequence?: number; event?: WireEvent["event"] };

const here = path.dirname(fileURLToPath(import.meta.url));
const recorded = (JSON.parse(fs.readFileSync(path.join(here, "testdata", "fake-approvals.json"), "utf8")) as { stream: ReadonlyArray<WireItem> }).stream;

const at = (index: number) => recorded[index]!;
const eventAt = (index: number) => at(index).event!;
// The recording's first run: its reply (message.updated, then the completed assistant_message item).
const REPLY_MESSAGE = 27;
const REPLY_ITEM = 28;
const RUN_DONE = 38;
const LAST_OF_RUN = 40;
if (eventAt(REPLY_ITEM).type !== "turn-item.updated" || eventAt(REPLY_ITEM).payload.type !== "assistant_message" || eventAt(REPLY_MESSAGE).type !== "message.updated" || eventAt(RUN_DONE).type !== "run.updated") {
  throw new Error("testdata/fake-approvals.json changed: update the indexes of its first run's reply here");
}

/** `${message.id}:text:${index}`: the Anthropic message id and the content block's index. */
const NATIVE_ID = "msg_01StreamFixture:text:0";
const ITEM_ID = `turn-item:provider:acpRegistry:native-item:${encodeURIComponent(NATIVE_ID)}`;
const PARAGRAPHS = ["First, the plan.\n\n", "Second, the details.\n\n", "Third, what's next."];
const grown = (count: number) => PARAGRAPHS.slice(0, count).join("");

const time = (base: string, ms: number) => new Date(Date.parse(base) + ms).toISOString();

/** One `turn-item.updated` of the streamed reply, after the recorded reply's fields. */
function replyUpdate(text: string, { streaming, status, ms }: { streaming: boolean; status: string; ms: number }): WireEvent {
  const recordedEvent = eventAt(REPLY_ITEM);
  const startedAt = String(recordedEvent.payload.startedAt);
  const stamp = time(startedAt, ms);
  return {
    kind: "event",
    sequence: 0,
    event: {
      ...recordedEvent,
      id: `${recordedEvent.id}:stream:${ms}`,
      occurredAt: stamp,
      payload: {
        ...recordedEvent.payload,
        id: ITEM_ID,
        nativeItemRef: { driver: "acpRegistry", nativeId: NATIVE_ID, strength: "strong" },
        status,
        completedAt: streaming ? null : stamp,
        updatedAt: stamp,
        text,
        streaming,
      },
    },
  };
}

/** The reply's message.updated: sent once, with the final text (as Codex does, and as the fix does). */
function finalMessage(text: string): WireEvent {
  const recordedEvent = eventAt(REPLY_MESSAGE);
  return { kind: "event", sequence: 0, event: { ...recordedEvent, payload: { ...recordedEvent.payload, text } } };
}

/** The recording with its first run's reply replaced by `reply`, and that run ending as `runEnd` says. */
function stream(reply: ReadonlyArray<WireEvent>, runEnd: "completed" | "interrupted" = "completed"): ReadonlyArray<unknown> {
  const items: Array<WireItem> = [
    ...recorded.slice(0, REPLY_MESSAGE),
    ...reply,
    ...recorded.slice(REPLY_ITEM + 1, LAST_OF_RUN + 1).map((item, offset) => {
      const index = REPLY_ITEM + 1 + offset;
      if (runEnd === "completed" || item.event?.type !== "run.updated") return item;
      // A Stop: the run ends interrupted (its "waiting" step too, so nothing reads it as still going).
      const payload = item.event.payload;
      return index === RUN_DONE || payload.status === "waiting" ? { ...item, event: { ...item.event, payload: { ...payload, status: "interrupted" } } } : item;
    }),
  ];
  // Sequences stay strictly increasing after the snapshot, as on the wire.
  let sequence = Number(recorded[0]!.snapshotSequence);
  return items.map((item) => (item.kind === "event" ? { ...item, sequence: (sequence += 1) } : item));
}

const replies = (view: ThreadChatView) => view.items.filter((item): item is Extract<ChatItem, { kind: "assistant" }> => item.kind === "assistant");
/** The streamed reply in each step that has it (the recording's second run never does). */
const replySteps = (views: ReadonlyArray<ThreadChatView>) =>
  views.flatMap((view, index) => {
    const reply = replies(view).find((item) => item.id === ITEM_ID);
    return reply ? [{ index, view, reply }] : [];
  });

describe("Claude text streaming, as #17270's fix would send it", () => {
  const steps = replayThreadChatSteps(
    stream([
      replyUpdate(grown(1), { streaming: true, status: "running", ms: 400 }),
      replyUpdate(grown(2), { streaming: true, status: "running", ms: 800 }),
      replyUpdate(grown(3), { streaming: true, status: "running", ms: 1200 }),
      finalMessage(grown(3)),
      replyUpdate(grown(3), { streaming: false, status: "completed", ms: 1300 }),
    ]),
  );
  const seen = replySteps(steps);

  it("shows one reply item, under the same id, from the first paragraph to the end", () => {
    expect(seen.length).toBeGreaterThanOrEqual(4);
    for (const { view } of seen) expect(replies(view).map((item) => item.id)).toEqual([ITEM_ID]);
    expect(replies(steps.at(-1)!)).toHaveLength(1);
    expect(seen.map(({ reply }) => reply.nativeId).every((id) => id === NATIVE_ID)).toBe(true);
  });

  it("grows paragraph by paragraph while streaming, then settles with the final text", () => {
    const texts = [...new Set(seen.map(({ reply }) => reply.text))];
    expect(texts).toEqual([grown(1), grown(2), grown(3)]);
    const streamingFlags = seen.map(({ reply }) => reply.streaming);
    expect(streamingFlags.slice(0, 3)).toEqual([true, true, true]);
    expect(streamingFlags.at(-1)).toBe(false);
    expect(seen.at(-1)!.reply.status).toBe("completed");
    expect(seen.find(({ reply }) => reply.streaming)!.view.activity.working).toBe(true);
  });

  it("changes only the reply's text between streamed updates: every other row keeps its object", () => {
    const growth = seen.filter(({ reply }, position) => position > 0 && reply.streaming && seen[position - 1]!.reply.streaming && seen[position - 1]!.reply.text !== reply.text);
    expect(growth).toHaveLength(2);
    for (const { index } of growth) {
      const before = steps[index - 1]!;
      const after = steps[index]!;
      expect(onlyStreamingTextChanged(before, after)).toBe(true);
      after.items.forEach((item, position) => {
        if (item.id !== ITEM_ID) expect(item).toBe(before.items[position]);
      });
    }
    // Settling (streaming → done) is not text-only: readers that skip streamed text see it.
    const settled = seen.find(({ reply }) => !reply.streaming)!;
    expect(seen[seen.indexOf(settled) - 1]!.reply.streaming).toBe(true);
    expect(onlyStreamingTextChanged(steps[settled.index - 1]!, settled.view)).toBe(false);
  });
});

describe("a Stop mid-reply keeps the text written so far", () => {
  it("when the fix completes the partial block (the item ends, the run is interrupted)", () => {
    const steps = replayThreadChatSteps(
      stream(
        [
          replyUpdate(grown(1), { streaming: true, status: "running", ms: 400 }),
          replyUpdate(grown(2), { streaming: true, status: "running", ms: 800 }),
          finalMessage(grown(2)),
          replyUpdate(grown(2), { streaming: false, status: "interrupted", ms: 850 }),
        ],
        "interrupted",
      ),
    );
    const last = steps.at(-1)!;
    const reply = replies(last).find((item) => item.id === ITEM_ID)!;
    expect(reply.text).toBe(grown(2));
    expect(reply.streaming).toBe(false);
    expect(replies(last).filter((item) => item.text === grown(2))).toHaveLength(1);
    expect(last.runs[0]!.status).toBe("interrupted");
  });

  it("and when the item is left streaming on an interrupted run (the text still stays)", () => {
    const steps = replayThreadChatSteps(
      stream(
        [replyUpdate(grown(1), { streaming: true, status: "running", ms: 400 }), replyUpdate(grown(2), { streaming: true, status: "running", ms: 800 })],
        "interrupted",
      ),
    );
    const last = steps.at(-1)!;
    const reply = replies(last).find((item) => item.id === ITEM_ID)!;
    expect(reply.text).toBe(grown(2));
    expect(last.runs[0]!.status).toBe("interrupted");
    expect(last.activity.working).toBe(false);
  });
});

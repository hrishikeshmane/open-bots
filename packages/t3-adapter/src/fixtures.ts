/**
 * Replaying recorded threads (`@open-bots/t3-adapter/fixtures`), for fake-agent
 * and chat tests: a stream recorded with the script client's `recordThread`
 * (the raw subscribeThread wire items, JSON) folded with T3's own projection
 * reducer, then mapped by the same `toThreadView` as the live thread slice.
 * T3's reducer and schemas stay inside the adapter; callers see ThreadView.
 */
import "./english.ts";
import { applyOrchestrationV2ProjectionEvent } from "@t3tools/client-runtime/state/orchestration-v2-projection";
import { OrchestrationV2ThreadProjection, OrchestrationV2ThreadStreamItem } from "@t3tools/contracts/orchestrationV2";
import * as Schema from "effect/Schema";

import { createChatViewMapper } from "./chatView.ts";
import { toThreadView, type ThreadView } from "./threadView.ts";
import type { ThreadChatView } from "./types.ts";

export type { ThreadItemView, ThreadQuestionView, ThreadView } from "./threadView.ts";
export type { ChatItem, ThreadChatView } from "./types.ts";

// The JSON codec is what the RPC wire (and so a recording) uses.
const decodeItem = Schema.decodeUnknownSync(Schema.toCodecJson(OrchestrationV2ThreadStreamItem));
const decodeProjection = Schema.decodeUnknownSync(Schema.toCodecJson(OrchestrationV2ThreadProjection));

function replayProjection(stream: ReadonlyArray<unknown>, upTo: number): OrchestrationV2ThreadProjection | null {
  let projection: OrchestrationV2ThreadProjection | null = null;
  let latestLocalTurnOrdinal: number | null | undefined;
  for (const raw of stream.slice(0, upTo)) {
    const item = decodeItem(raw);
    if (item.kind === "snapshot") {
      projection = item.projection;
      latestLocalTurnOrdinal = item.latestLocalTurnOrdinal;
    } else if (item.kind === "event") {
      projection = applyOrchestrationV2ProjectionEvent(
        projection,
        item.event,
        latestLocalTurnOrdinal === undefined ? undefined : { latestLocalTurnOrdinal },
      );
    }
    // "synchronized" and stream items this build does not know change nothing.
  }
  return projection;
}

/**
 * The thread view after the first `upTo` items (default: all), or null before the first
 * snapshot. Accepts the `raw` values `recordThread` yields (or the same JSON from a file).
 */
export function replayThreadStream(stream: ReadonlyArray<unknown>, upTo: number = stream.length): ThreadView | null {
  const projection = replayProjection(stream, upTo);
  return projection === null ? null : toThreadView(projection);
}

function firstDifference(left: unknown, right: unknown, at: string): string | null {
  if (Object.is(left, right)) return null;
  if (typeof left !== "object" || typeof right !== "object" || left === null || right === null) {
    return `${at || "<root>"}: ${JSON.stringify(left)} ≠ ${JSON.stringify(right)}`;
  }
  if (Array.isArray(left) !== Array.isArray(right)) return `${at || "<root>"}: array vs object`;
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) {
    const found = firstDifference((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key], at ? `${at}.${key}` : key);
    if (found !== null) return found;
  }
  return null;
}

/**
 * Null when replaying `stream` gives the same view as the recorded final projection
 * (`finalJson`: the getThreadProjection JSON, e.g. `t3.thread` at record end, encoded),
 * else the first differing path of the two views.
 */
export function replayMismatch(stream: ReadonlyArray<unknown>, finalJson: unknown): string | null {
  const replayed = replayThreadStream(stream);
  const expected = toThreadView(decodeProjection(finalJson));
  if (replayed === null) return "the stream has no snapshot";
  return firstDifference(replayed, expected, "");
}

/** A chat mapper with live row caches, for step-by-step replays (opaque: make one per thread). */
export interface ChatReplayMapper {
  readonly map: (projection: never) => ThreadChatView;
}

export function chatReplayMapper(): ChatReplayMapper {
  const mapper = createChatViewMapper();
  return { map: (projection: never) => mapper(projection as OrchestrationV2ThreadProjection) };
}

/**
 * The chat read model after the first `upTo` items (default: all), or null before the first
 * snapshot: the same `ThreadChatView` as `t3.thread.chatAtom`. Pass one `chatReplayMapper()`
 * across calls to replay step by step with the live caches (item identity checks).
 */
export function replayThreadChat(
  stream: ReadonlyArray<unknown>,
  upTo: number = stream.length,
  mapper: ChatReplayMapper = chatReplayMapper(),
): ThreadChatView | null {
  const projection = replayProjection(stream, upTo);
  return projection === null ? null : mapper.map(projection as never);
}

/**
 * The chat view after every stream item (from the first snapshot on), folded once with one live
 * mapper, the way the app receives them: unchanged items keep their identity from step to step.
 */
export function replayThreadChatSteps(stream: ReadonlyArray<unknown>): ReadonlyArray<ThreadChatView> {
  const mapper = createChatViewMapper();
  const views: Array<ThreadChatView> = [];
  let projection: OrchestrationV2ThreadProjection | null = null;
  let latestLocalTurnOrdinal: number | null | undefined;
  for (const raw of stream) {
    const item = decodeItem(raw);
    if (item.kind === "snapshot") {
      projection = item.projection;
      latestLocalTurnOrdinal = item.latestLocalTurnOrdinal;
    } else if (item.kind === "event") {
      projection = applyOrchestrationV2ProjectionEvent(
        projection,
        item.event,
        latestLocalTurnOrdinal === undefined ? undefined : { latestLocalTurnOrdinal },
      );
    }
    if (projection !== null) views.push(mapper(projection));
  }
  return views;
}

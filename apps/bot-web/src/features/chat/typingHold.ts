/**
 * A reply never pops in mid-thought (docs/design/motion/PLANS/012-chat-feel.md): each new Bot
 * bubble waits behind the pending row until that row has shown on its own for --duration-typing-hold
 * (from when it appeared, or from the bubble before), and what comes after it waits with it.
 * Only while the chat is live, and only for rows that arrive after it went live: what loads on
 * open shows at once. The rows a hold keeps back are also the ones `arrivedLive` names, so a reply
 * that arrived while you watched types from its first word (pacedReply).
 */
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import { useEffect, useRef, useState } from "react";

import { readCssDuration } from "~/lib/cssTime";

import { createLastMatch, firstChange } from "./feedTail";

/** Replies that arrived while a chat was live, by row key (the newest few hundred). */
const live = new Set<string>();

/** The reply arrived while you watched (it types from its first word), rather than with the chat. */
export const arrivedLive = (key: string): boolean => live.has(key);

function markLive(key: string) {
  live.add(key);
  if (live.size > 400) live.delete(live.values().next().value!);
}

interface HoldState {
  /** Every row key seen since the chat went live; null until it is. */
  seen: Set<string> | null;
  /** When each held reply may show (performance.now()). */
  release: Map<string, number>;
  /** Since when the pending row has shown on its own: its arrival, or the last reply's release. */
  gate: number | null;
  /** The pending row last seen: it stays while a reply it held waits, even once the run ended. */
  pending: BotFeedRow | null;
  /** The rows last read: a new list is read from where it changed (a streamed chunk: its last rows). */
  read: ReadonlyArray<BotFeedRow> | null;
  /** Where the working line is in a list (-1: none), found among the rows that changed. */
  readonly pendingAt: (rows: ReadonlyArray<BotFeedRow>) => number;
}

export function useTypingHold(rows: ReadonlyArray<BotFeedRow>, chatLive: boolean): ReadonlyArray<BotFeedRow> {
  const held = useRef<HoldState | null>(null);
  held.current ??= { seen: null, release: new Map(), gate: null, pending: null, read: null, pendingAt: createLastMatch((row) => row.kind === "pending") };
  const [, wake] = useState(0);
  const holdMs = useRef<number | null>(null);
  const state = held.current;
  const now = performance.now();
  const pendingAt = state.pendingAt(rows);
  if (!chatLive) {
    state.seen = null;
    state.release.clear();
    state.gate = null;
    state.pending = null;
    state.read = null;
  } else if (state.seen === null) {
    state.seen = new Set(rows.map((row) => row.key));
    state.pending = pendingAt === -1 ? null : rows[pendingAt]!;
    state.read = rows;
  } else {
    holdMs.current ??= readCssDuration("--duration-typing-hold", 500);
    // The rows before the change were read last time: every key there is already seen.
    const from = firstChange(state.read, rows);
    state.read = rows;
    for (let index = from; index < rows.length; index += 1) {
      const row = rows[index]!;
      if (row.kind === "pending") state.pending = row;
      if (state.seen.has(row.key)) continue;
      state.seen.add(row.key);
      if (row.kind === "pending") state.gate = now;
      else if (row.kind === "assistant") {
        markLive(row.key);
        if (state.gate === null) continue;
        const at = Math.max(now, state.gate + holdMs.current);
        state.release.set(row.key, at);
        state.gate = at;
      }
    }
    // The working line comes and goes with each run, always as `pending`: its next coming is new.
    if (pendingAt === -1) state.seen.delete("pending");
  }
  let cut = -1;
  let next = Number.POSITIVE_INFINITY;
  if (state.release.size > 0) {
    cut = rows.findIndex((row) => {
      const at = state.release.get(row.key);
      return at !== undefined && at > now;
    });
    for (const [key, at] of state.release) {
      if (at <= now) state.release.delete(key);
      else next = Math.min(next, at);
    }
  }
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    // A timer rounds its delay down to whole milliseconds and can fire a moment early: that render
    // would still hold, work out this same `next` and arm nothing, so the rows stayed held until
    // something else rendered (qa-5). It wakes the hold only once the release time has passed.
    let timer = 0;
    const arm = () => {
      const left = next - performance.now();
      if (left > 0) timer = window.setTimeout(arm, Math.ceil(left));
      else wake((count) => count + 1);
    };
    arm();
    return () => window.clearTimeout(timer);
  }, [next]);
  if (cut === -1) {
    if (pendingAt === -1) state.pending = null;
    return rows;
  }
  const pending = pendingAt === -1 ? state.pending : rows[pendingAt]!;
  return pending === null ? rows.slice(0, cut) : [...rows.slice(0, cut), pending];
}

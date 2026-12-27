// A chat whose agent can't start, which the pinned server starts again by itself, about once a second.
//
// Claude Code that refuses to start (its sandbox tools are missing) says why in an ordinary result and
// exits. The server (v0.1.18) takes a result that no turn is waiting for as background work that ended,
// so it starts a turn to show it ("Background task completed."). That one fails the same way and asks for
// the next. Nothing there counts them, and each writes the chat's whole hand-over again: 309 turns and
// 198 MB in about ten minutes.
//
// After START_TRIES such turns in a row this stops the next one through the server's own stop, with a
// reason the chat view reads back as the failure of the turns before it (t3-adapter codexTurnFailure.ts
// `startFailureReason`). Counted from the server's record of the chat, never from memory. Goes when a
// server ends it by itself (FOUNDATION "Upstream asks").
import { loadScriptClient } from "../limits/kit.mjs";

/** Turns the server may start by itself in a row, each failed with nothing said or done. */
export const START_TRIES = 3;
/** While a turn is one of these the server takes a stop for it. */
const STOPPABLE = new Set(["starting", "running"]);
/** All such a turn leaves in the chat. Anything else (a word, a thought, a step, the person's message) and it is no such turn. */
const EMPTY_TURN_ITEMS = new Set(["handoff", "notification", "error", "checkpoint", "system_notice"]);

/**
 * The turn to stop, `{ runId, message }`, or null: the chat's newest turn, still going, started by the
 * server itself for background work and empty so far, after START_TRIES failed ones just like it.
 * `message`: what the last of those failed on. A turn anybody or anything else started (a person, a
 * routine, a group chat, a handoff, a helper's answer) ends the count, and so does one with any output.
 */
export function startLoop(projection) {
  const items = new Map();
  for (const item of projection.turnItems) items.set(item.runId, [...(items.get(item.runId) ?? []), item]);
  const own = (run) => {
    const left = items.get(run.id) ?? [];
    return left.some((item) => item.type === "notification" && item.source?.kind === "background_task") && left.every((item) => EMPTY_TURN_ITEMS.has(item.type));
  };
  const [newest, ...before] = projection.runs.filter((run) => run.status !== "queued").toSorted((a, b) => b.ordinal - a.ordinal);
  if (newest === undefined || !STOPPABLE.has(newest.status) || !own(newest)) return null;
  const tries = before.slice(0, START_TRIES);
  if (tries.length < START_TRIES || !tries.every((run) => run.status === "failed" && own(run))) return null;
  const message = items.get(tries[0].id).findLast((item) => item.type === "error")?.failure?.message;
  return typeof message === "string" && message.trim() !== "" ? { runId: newest.id, message } : null;
}

/**
 * The watch, on the rules answerer's shell. `lookups()`: its open session's calls (`projection`,
 * `interruptRun`), or null while not connected. `observe(thread)` takes every shell thread summary: a
 * chat is read only once START_TRIES turns in a row were seen of which none completed, and each turn once.
 */
export function createStartLoopWatch({ lookups, log = () => {}, kit = null }) {
  /** threadId → { runId, turns, looked }: its newest turn, how many before it since one completed, and whether it was looked at. */
  const chats = new Map();
  let stopped = 0;

  async function look(threadId) {
    const open = lookups();
    if (open === null) return;
    const loop = startLoop(await open.projection(threadId));
    if (loop === null) return;
    const { startFailureReason } = kit ?? (await loadScriptClient());
    // What the person queued meanwhile goes out.
    await open.interruptRun(threadId, loop.runId, startFailureReason(loop.message), { holdQueue: false });
    stopped += 1;
    log(`the server started a chat ${START_TRIES} times by itself and the agent never started (${loop.message.split("\n")[0].slice(0, 200)}); stopped it: ${threadId}`);
  }

  return {
    /** Resolves once it was looked at (tests); null when there was nothing to look at. */
    observe(thread) {
      const runId = thread.latestRunId ?? null;
      if (runId === null || thread.status === "completed") {
        chats.delete(thread.id);
        return null;
      }
      let chat = chats.get(thread.id);
      if (chat?.runId !== runId) {
        chat = { runId, turns: chat === undefined ? 0 : chat.turns + 1, looked: false };
        chats.set(thread.id, chat);
      }
      // A turn is first seen queued, with nothing in it to read and nothing to stop.
      if (chat.turns < START_TRIES || chat.looked || !STOPPABLE.has(thread.status)) return null;
      chat.looked = true;
      // Refused: that turn just ended. The next one is looked at the same way.
      return look(thread.id).catch((error) => log(`a chat that may not start: ${thread.id}: ${error?.message ?? error}`));
    },
    forget: (threadId) => chats.delete(threadId),
    status: () => ({ stopped }),
  };
}

/**
 * Which failed calls of a chat never started (Claude Code refused them: a lock-down, a deny rule,
 * the launcher's guard), so their steps read "Couldn't run touch" and never "Ran touch". The wire
 * leaves a call's result out; the full item says (the adapter's `neverRan`, callOutcome.ts). Each
 * settled failed call whose result the wire left out is read once with `thread.getItem`, newest
 * first and at most READ_AT_MOST per chat; a call T3 gave an exit code ran, and is never read.
 */
import type { ChatItem, EnvironmentId, ThreadChatView, ThreadId } from "@open-bots/t3-adapter";
import { useEffect, useMemo, useRef, useState } from "react";

import { t3 } from "../../connection/client";
import { runCommand } from "../../lib/commands";

/** A chat's newest calls read at most: a long history of failures is not read call by call. */
export const READ_AT_MOST = 40;
const SETTLED: ReadonlySet<string> = new Set(["failed", "completed"]);

/** The calls worth reading: settled, failed, its result left out, and no exit code to say it ran. Newest first. */
export function callsToRead(items: ReadonlyArray<ChatItem>, limit = READ_AT_MOST): ReadonlyArray<string> {
  const ids: Array<string> = [];
  for (let index = items.length - 1; index >= 0 && ids.length < limit; index -= 1) {
    const item = items[index]!;
    if (!SETTLED.has(item.status)) continue;
    if (item.kind === "command" ? item.neverRan !== true && item.failed && item.exitCode === null && item.outputOmitted : item.kind === "tool" && item.neverRan !== true && item.outputFailed && item.outputOmitted) ids.push(item.id);
  }
  return ids;
}

type Read = (itemId: string) => Promise<ChatItem | null>;

export function useNeverRan(chat: ThreadChatView | null, environmentId: EnvironmentId, threadId: ThreadId, read?: Read): ReadonlySet<string> | null {
  const [refused, setRefused] = useState<ReadonlySet<string>>(() => new Set());
  const asked = useRef(new Set<string>());
  const reader = useMemo<Read>(
    () =>
      read ??
      (async (itemId) => {
        const result = await runCommand(t3.thread.getItem, { environmentId, threadId, itemId });
        return result.ok ? result.value : null;
      }),
    [read, environmentId, threadId],
  );
  // A chat of its own starts over: a read still under way for the one before is dropped.
  const generation = useRef(0);
  useEffect(() => {
    generation.current += 1;
    asked.current = new Set();
    setRefused(new Set());
  }, [environmentId, threadId]);
  const wants = chat === null ? [] : callsToRead(chat.items).filter((id) => !asked.current.has(id));
  const key = wants.join(",");
  useEffect(() => {
    const at = generation.current;
    for (const itemId of wants) {
      asked.current.add(itemId);
      // A read that fails says nothing: the step keeps the words it had.
      void reader(itemId).then(
        (item) => {
          if (at === generation.current && item !== null && (item.kind === "command" || item.kind === "tool") && item.neverRan === true) setRefused((current) => new Set(current).add(itemId));
        },
        () => {},
      );
    }
    // Re-run when the set of calls to read changes; each call is read once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reader, key]);
  return refused.size > 0 ? refused : null;
}

/**
 * What an edit's card says while the person's Allow waits for a command of the Bot to end, or when
 * it didn't go through (the adapter's heldEdits.ts), and the ways out: take it back, stop the chat
 * the command runs in. An edit that waits under "Allow edits this session" (the launcher answers
 * it) says so too. Kept by the page's one client, so the chat, a group chat and Tasks show the same.
 */
import type { EditGrantState } from "@open-bots/bot-kit/control";
import type { HeldOnCard } from "@open-bots/bot-ui/chat/HeldEditLine";
import { heldEditText, type EnvironmentId, type HeldEdit, type ThreadId } from "@open-bots/t3-adapter";
import { useMemo, useSyncExternalStore } from "react";

import { t3 } from "~/connection/client";
import { runCommand } from "~/lib/commands";

/** What an answer that was taken back resolves with: nothing was sent, and nothing went wrong. */
export const TAKEN_BACK = "You took it back.";

export interface HeldCards {
  /** What the card says, or null: nothing is held. */
  readonly of: (requestId: string) => HeldOnCard | null;
  /** Where the card's file goes, once the launcher said it moved since the card did (null: where its path says); else `said`. */
  readonly place: (requestId: string, said?: string | null) => string | null;
  /** The person allowed it, and it waits for a command to end. */
  readonly waits: (requestId: string) => boolean;
}

export function heldCards(environmentId: EnvironmentId, threadId: ThreadId, waiting: EditGrantState["waiting"]): HeldCards {
  const note = (requestId: string) => t3.thread.heldEdits.note(environmentId, threadId, requestId);
  const stop = (chat: string | null) => {
    if (chat === null) return undefined;
    return async () => {
      const result = await runCommand(t3.thread.interrupt, { environmentId, threadId: chat as ThreadId });
      return result.ok ? null : result.error;
    };
  };
  return {
    of: (requestId) => {
      const mine = note(requestId);
      if (mine?.kind === "waiting") return { note: mine, text: heldEditText(mine), takeBack: () => void t3.thread.heldEdits.takeBack(environmentId, threadId, requestId), stop: stop(mine.threadId) };
      if (mine !== null) return { note: mine, text: heldEditText(mine) };
      const command = waiting[requestId];
      if (command === undefined) return null;
      const waits: HeldEdit = { kind: "waiting", ...command };
      return { note: waits, text: heldEditText(waits, false), stop: stop(command.threadId) };
    },
    place: (requestId, said) => {
      const now = t3.thread.heldEdits.place(environmentId, threadId, requestId);
      return now === undefined ? (said ?? null) : now;
    },
    waits: (requestId) => note(requestId)?.kind === "waiting",
  };
}

const NONE_WAIT: EditGrantState["waiting"] = {};

export function useHeldCards(environmentId: EnvironmentId, threadId: ThreadId, waiting: EditGrantState["waiting"] = NONE_WAIT): HeldCards {
  const version = useSyncExternalStore(t3.thread.heldEdits.subscribe, t3.thread.heldEdits.version);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => heldCards(environmentId, threadId, waiting), [environmentId, threadId, waiting, version]);
}

/** Nothing held (a page that shows cards and answers none). */
export const NO_HELD: HeldCards = { of: () => null, place: (_requestId, said) => said ?? null, waits: () => false };

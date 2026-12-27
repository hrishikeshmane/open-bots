/**
 * Search: T3's cross-chat message search (`orchestration.searchThreads`) for one server. T3 scans
 * the finished user and assistant messages of active threads in active projects (a trigram index)
 * and returns the best match per thread, ranked (whole words first, then the person's messages,
 * then how often the chat uses the words, then the newest), at most 50, each with its message's
 * id. bot-web maps the threads to Bots by project (bot-kit `search`).
 *
 *   messagesAtom(environmentId, query)   MessageSearchState for a query with a word of 3 or more
 *                                        letters (`messageSearchQuery`; else "idle", sends nothing)
 *   findAtom(environmentId, threadId, query, index)
 *                                        ChatFindState: find in one chat (`orchestration.searchThread`:
 *                                        the server counts every match in the chat, not just what's loaded)
 *   transcript                           a chat's whole conversation, for export (T3's transcript endpoint)
 */
import { ThreadId as T3ThreadId, type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type OrchestrationV2ThreadTranscript } from "@t3tools/contracts/orchestrationV2";
import { messageSearchTokens } from "@t3tools/shared/paletteSearch";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";

import { describeError, wrapCommand } from "./commands.ts";
import { withoutSenderNote } from "./copy.ts";
import type { T3Runtime } from "./runtime.ts";
import { isoOrNull } from "./time.ts";
import type { ChatFindState, ChatTranscript, MessageSearchMatch, MessageSearchState, ProjectId, ThreadId } from "./types.ts";

/** T3's longest search query (contracts `THREAD_SEARCH_QUERY_MAX_LENGTH`); its 2-character minimum is implied by a searchable word. */
export const MESSAGE_SEARCH_MAX_LENGTH = 200;
/** T3's most matches per search (one per thread). */
export const MESSAGE_SEARCH_LIMIT = 50;

/**
 * The query as T3's clients send it, or null when T3 would search nothing: trimmed, a pasted wall
 * of text cut to its first 200 characters (T3 `useThreadSearch`), and only with a word T3 searches
 * messages for (3 or more letters, or a 2-letter CJK word: shared `messageSearchTokens`). The
 * server answers no matches for anything shorter.
 */
export function messageSearchQuery(raw: string): string | null {
  const query = raw.trim().slice(0, MESSAGE_SEARCH_MAX_LENGTH).trim();
  return messageSearchTokens(query).long.length > 0 ? query : null;
}

/** One of T3's matches as ours (plain copies; an unparseable time, or a field an older server omits, is null). */
export function toMessageSearchMatch(match: {
  readonly threadId: string;
  readonly projectId: string;
  readonly source: string;
  readonly snippet: string;
  readonly messageCreatedAt: unknown;
  readonly messageId?: string;
  readonly quality?: number;
  readonly hits?: number;
}): MessageSearchMatch {
  return {
    threadId: match.threadId as ThreadId,
    projectId: match.projectId as ProjectId,
    source: match.source,
    snippet: match.snippet,
    messageCreatedAt: isoOrNull(match.messageCreatedAt),
    messageId: match.messageId ?? null,
    quality: match.quality ?? null,
    hits: match.hits ?? null,
  };
}

const idle = (query: string): MessageSearchState => ({ status: "idle", query, matches: [], error: null });

/** T3's find result as ours. */
export function toChatFindState(query: string, result: { readonly totalMatches: number; readonly activeIndex: number; readonly match: { readonly entryId: string; readonly runId: string | null; readonly occurrence: number } | null }): ChatFindState {
  return { status: "ready", query, total: result.totalMatches, activeIndex: result.activeIndex, match: result.match === null ? null : { entryId: result.match.entryId, runId: result.match.runId === null ? null : String(result.match.runId), occurrence: result.match.occurrence }, error: null };
}

/** T3's transcript as ours: the user and assistant messages in order (tool calls, reasoning and the rest left out; a reply without the server's sender line, as the feed shows it). */
export function toChatTranscript(transcript: Pick<OrchestrationV2ThreadTranscript, "threadId" | "title" | "updatedAt" | "items">): ChatTranscript {
  const messages: Array<ChatTranscript["messages"][number]> = [];
  for (const { item } of transcript.items) {
    if (item.type !== "user_message" && item.type !== "assistant_message") continue;
    if (item.type === "assistant_message" && item.streaming) continue;
    messages.push({ role: item.type === "user_message" ? "user" : "assistant", text: item.type === "assistant_message" ? withoutSenderNote(item.text) : item.text, at: isoOrNull(item.completedAt ?? item.startedAt ?? item.updatedAt) });
  }
  return { threadId: String(transcript.threadId), title: transcript.title, updatedAt: isoOrNull(transcript.updatedAt), messages };
}

export function makeSearch(rt: T3Runtime) {
  const { orchestration } = rt.core;
  const idleAtoms = Atom.family((query: string) => Atom.make(idle(query)));
  const family = Atom.family((key: string) => {
    const [environmentId, query] = JSON.parse(key) as [EnvironmentId, string];
    return Atom.make((get): MessageSearchState => {
      const result = get(orchestration.threadSearch({ environmentId, input: { query, limit: MESSAGE_SEARCH_LIMIT } }));
      if (AsyncResult.isSuccess(result)) {
        return { status: "ready", query, matches: result.value.matches.map(toMessageSearchMatch), error: null };
      }
      if (AsyncResult.isFailure(result)) {
        return { status: "error", query, matches: [], error: describeError(Cause.squash(result.cause)) };
      }
      return { status: "loading", query, matches: [], error: null };
    }).pipe(Atom.withLabel(`t3-adapter:search:messages:${key}`));
  });

  const findIdle = Atom.family((query: string) => Atom.make<ChatFindState>({ status: "idle", query, total: 0, activeIndex: 0, match: null, error: null }));
  const findFamily = Atom.family((key: string) => {
    const [environmentId, threadId, query, index] = JSON.parse(key) as [EnvironmentId, string, string, number];
    return Atom.make((get): ChatFindState => {
      const result = get(orchestration.threadFind({ environmentId, input: { threadId: T3ThreadId.make(threadId), query, index } }));
      if (AsyncResult.isSuccess(result)) return toChatFindState(query, result.value);
      if (AsyncResult.isFailure(result)) return { status: "error", query, total: 0, activeIndex: 0, match: null, error: describeError(Cause.squash(result.cause)) };
      return { status: "loading", query, total: 0, activeIndex: 0, match: null, error: null };
    }).pipe(Atom.withLabel(`t3-adapter:search:find:${key}`));
  });

  return {
    /**
     * Find in one chat: every match the server counts in it, the `index`th active (debounce the
     * query yourself). An empty query, or one over T3's 200 characters, sends nothing.
     */
    findAtom: (environmentId: EnvironmentId | null, threadId: string | null, query: string, index = 0) => {
      const sendable = query.trim();
      return environmentId === null || threadId === null || sendable === "" || sendable.length > MESSAGE_SEARCH_MAX_LENGTH ? findIdle(sendable) : findFamily(JSON.stringify([environmentId, threadId, sendable, Math.max(0, Math.floor(index))]));
    },
    /** A chat's whole conversation (export). */
    transcript: wrapCommand(
      orchestration.threadTranscript,
      (input: { readonly environmentId: EnvironmentId; readonly threadId: string }) => ({ environmentId: input.environmentId, input: { threadId: T3ThreadId.make(input.threadId) } }),
      (result) => toChatTranscript(result),
    ),
    /** Messages matching `query` across every chat on the server (debounce the query yourself). */
    messagesAtom: (environmentId: EnvironmentId | null, query: string) => {
      const sendable = messageSearchQuery(query);
      return environmentId === null || sendable === null ? idleAtoms(query.trim()) : family(JSON.stringify([environmentId, sendable]));
    },
  };
}

export type Search = ReturnType<typeof makeSearch>;

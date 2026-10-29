/**
 * Search: T3's cross-chat message search (`orchestration.searchThreads`) for one server. T3 scans
 * the finished user and assistant messages of active threads in active projects (a trigram index)
 * and returns the best match per thread, ranked (whole words first, then the person's messages,
 * then how often the chat uses the words, then the newest), at most 50, each with its message's
 * id. bot-web maps the threads to Bots by project (bot-kit `search`).
 *
 *   messagesAtom(environmentId, query)   MessageSearchState for a query with a word of 3 or more
 *                                        letters (`messageSearchQuery`; else "idle", sends nothing)
 */
import type { EnvironmentId } from "@t3tools/contracts";
import { messageSearchTokens } from "@t3tools/shared/paletteSearch";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";

import { describeError } from "./commands.ts";
import type { T3Runtime } from "./runtime.ts";
import { isoOrNull } from "./time.ts";
import type { MessageSearchMatch, MessageSearchState, ProjectId, ThreadId } from "./types.ts";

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

  return {
    /** Messages matching `query` across every chat on the server (debounce the query yourself). */
    messagesAtom: (environmentId: EnvironmentId | null, query: string) => {
      const sendable = messageSearchQuery(query);
      return environmentId === null || sendable === null ? idleAtoms(query.trim()) : family(JSON.stringify([environmentId, sendable]));
    },
  };
}

export type Search = ReturnType<typeof makeSearch>;

/**
 * Search: T3's cross-chat message search (`orchestration.searchThreads`) for one server. T3 scans
 * the finished user and assistant messages of active threads in active projects (a LIKE match,
 * ASCII case folded) and returns the best match per thread: the person's messages before the
 * agent's, then the newest, threads by match kind then recency, at most 50. bot-web maps the
 * threads to Bots by project (bot-kit `search`).
 *
 *   messagesAtom(environmentId, query)   MessageSearchState for a query of 2-200 characters
 *                                        (trimmed; anything else stays "idle" and sends nothing)
 */
import type { EnvironmentId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";

import { describeError } from "./commands.ts";
import type { T3Runtime } from "./runtime.ts";
import { isoOrNull } from "./time.ts";
import type { MessageSearchMatch, MessageSearchState, ProjectId, ThreadId } from "./types.ts";

/** T3's bounds on a search query (contracts `OrchestrationSearchThreadsInput`), after trimming. */
export const MESSAGE_SEARCH_MIN_LENGTH = 2;
export const MESSAGE_SEARCH_MAX_LENGTH = 200;
/** T3's most matches per search (one per thread). */
export const MESSAGE_SEARCH_LIMIT = 50;

/** The query as T3 takes it (trimmed), or null when it is too short or too long to send. */
export function messageSearchQuery(raw: string): string | null {
  const query = raw.trim();
  return query.length >= MESSAGE_SEARCH_MIN_LENGTH && query.length <= MESSAGE_SEARCH_MAX_LENGTH ? query : null;
}

/** One of T3's matches as ours (plain copies; an unparseable time is null). */
export function toMessageSearchMatch(match: {
  readonly threadId: string;
  readonly projectId: string;
  readonly source: string;
  readonly snippet: string;
  readonly messageCreatedAt: unknown;
}): MessageSearchMatch {
  return {
    threadId: match.threadId as ThreadId,
    projectId: match.projectId as ProjectId,
    source: match.source,
    snippet: match.snippet,
    messageCreatedAt: isoOrNull(match.messageCreatedAt),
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

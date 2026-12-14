import * as Cause from "effect/Cause";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentId } from "./ids.ts";
import { makeSearch, messageSearchQuery, toChatFindState, toChatTranscript, toMessageSearchMatch } from "./search.ts";

const env = "env-1" as EnvironmentId;
const match = { threadId: "thread-1", projectId: "project-1", source: "user", snippet: "…the quarterly report draft…", messageCreatedAt: "2026-10-16T08:00:00.000Z", messageId: "message-7", quality: 1, hits: 2 };

/** A runtime whose thread search answers from `answer`, recording what it was asked. */
function fakeRuntime(answer: (input: { readonly query: string; readonly limit?: number }) => AsyncResult.AsyncResult<unknown, unknown>) {
  const asked: Array<{ readonly environmentId: string; readonly input: { readonly query: string; readonly limit?: number } }> = [];
  const threadSearch = (target: { readonly environmentId: string; readonly input: { readonly query: string; readonly limit?: number } }) => {
    asked.push(target);
    return Atom.make(answer(target.input));
  };
  return { rt: { core: { orchestration: { threadSearch, threadTranscript: { label: "transcript" } } } } as never, asked };
}

describe("message search (T3 orchestration.searchThreads)", () => {
  it("sends a trimmed query only with a word T3 searches messages for (3+ letters, or 2-letter CJK)", () => {
    expect(messageSearchQuery("  report ")).toBe("report");
    expect(messageSearchQuery("r")).toBeNull();
    expect(messageSearchQuery("re")).toBeNull();
    expect(messageSearchQuery("re po")).toBeNull();
    expect(messageSearchQuery("q3 report")).toBe("q3 report");
    expect(messageSearchQuery("東京")).toBe("東京");
    expect(messageSearchQuery("   ")).toBeNull();
    // A pasted wall of text searches by its first 200 characters, as T3's own client does.
    expect(messageSearchQuery("x".repeat(200))).toHaveLength(200);
    expect(messageSearchQuery("x".repeat(201))).toBe("x".repeat(200));
  });

  it("maps matches to plain views (the message id, quality and hits), an unreadable time or an older server's missing fields to null", () => {
    expect(toMessageSearchMatch(match)).toEqual(match);
    const { messageId: _id, quality: _quality, hits: _hits, ...older } = match;
    expect(toMessageSearchMatch(older)).toEqual({ ...older, messageId: null, quality: null, hits: null });
    expect(toMessageSearchMatch({ ...match, messageCreatedAt: null }).messageCreatedAt).toBeNull();
    expect(toMessageSearchMatch({ ...match, messageCreatedAt: new Date("2026-10-16T09:00:00.000Z") }).messageCreatedAt).toBe("2026-10-16T09:00:00.000Z");
  });

  it("asks T3 for up to 50 matches and reads loading, ready and error; a short query or no server asks nothing", () => {
    const registry = AtomRegistry.make();
    const ready = fakeRuntime(() => AsyncResult.success({ matches: [match] }));
    const search = makeSearch(ready.rt);
    expect(registry.get(search.messagesAtom(env, " report "))).toEqual({ status: "ready", query: "report", matches: [toMessageSearchMatch(match)], error: null });
    expect(ready.asked).toEqual([{ environmentId: env, input: { query: "report", limit: 50 } }]);
    expect(registry.get(search.messagesAtom(env, "r"))).toEqual({ status: "idle", query: "r", matches: [], error: null });
    expect(registry.get(search.messagesAtom(null, "report"))).toMatchObject({ status: "idle", matches: [] });
    expect(ready.asked).toHaveLength(1);

    const loading = makeSearch(fakeRuntime(() => AsyncResult.initial(true)).rt);
    expect(registry.get(loading.messagesAtom(env, "report"))).toMatchObject({ status: "loading", query: "report", matches: [] });
    const failed = makeSearch(fakeRuntime(() => AsyncResult.failure(Cause.fail({ message: "Thread search query failed." }))).rt);
    expect(registry.get(failed.messagesAtom(env, "report"))).toMatchObject({ status: "error", error: "Chat search query failed.", matches: [] });
  });
});

describe("find in one chat and its transcript", () => {
  it("reads T3's find result: the count, the active match and where it is", () => {
    expect(toChatFindState("lisbon", { totalMatches: 3, activeIndex: 1, match: { entryId: "entry-7", runId: "run-2" as never, occurrence: 0 } })).toEqual({ status: "ready", query: "lisbon", total: 3, activeIndex: 1, match: { entryId: "entry-7", runId: "run-2", occurrence: 0 }, error: null });
    expect(toChatFindState("zzz", { totalMatches: 0, activeIndex: 0, match: null })).toMatchObject({ total: 0, match: null });
  });

  it("keeps only the finished user and assistant messages, in order, for export", () => {
    const base = { completedAt: null, startedAt: null, updatedAt: "2026-11-07T10:00:00.000Z" };
    const transcript = toChatTranscript({
      threadId: "t1" as never,
      title: "Chief",
      updatedAt: "2026-11-07T10:05:00.000Z" as never,
      items: [
        { item: { ...base, type: "user_message", text: "Plan Lisbon", completedAt: "2026-11-07T10:00:00.000Z" } },
        { item: { ...base, type: "reasoning", text: "thinking", streaming: false } },
        { item: { ...base, type: "assistant_message", text: "Here's the plan.", streaming: false } },
        { item: { ...base, type: "assistant_message", text: "Still typ", streaming: true } },
        { item: { ...base, type: "assistant_message", text: `[${["T", "3"].join("")} Code: scheduled task "scheduled-task:1" sent this prompt, not the user typing in this chat.]\n\nGood morning.`, streaming: false } },
      ] as never,
    });
    expect(transcript).toEqual({
      threadId: "t1",
      title: "Chief",
      updatedAt: "2026-11-07T10:05:00.000Z",
      messages: [
        { role: "user", text: "Plan Lisbon", at: "2026-11-07T10:00:00.000Z" },
        { role: "assistant", text: "Here's the plan.", at: "2026-11-07T10:00:00.000Z" },
        // A reply that repeats the server's sender line exports without it, as the feed shows it.
        { role: "assistant", text: "Good morning.", at: "2026-11-07T10:00:00.000Z" },
      ],
    });
  });
});

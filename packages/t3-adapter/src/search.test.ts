import * as Cause from "effect/Cause";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentId } from "./ids.ts";
import { makeSearch, messageSearchQuery, toMessageSearchMatch } from "./search.ts";

const env = "env-1" as EnvironmentId;
const match = { threadId: "thread-1", projectId: "project-1", source: "user", snippet: "…the quarterly report draft…", messageCreatedAt: "2026-10-16T08:00:00.000Z", messageId: "message-7", quality: 1, hits: 2 };

/** A runtime whose thread search answers from `answer`, recording what it was asked. */
function fakeRuntime(answer: (input: { readonly query: string; readonly limit?: number }) => AsyncResult.AsyncResult<unknown, unknown>) {
  const asked: Array<{ readonly environmentId: string; readonly input: { readonly query: string; readonly limit?: number } }> = [];
  const threadSearch = (target: { readonly environmentId: string; readonly input: { readonly query: string; readonly limit?: number } }) => {
    asked.push(target);
    return Atom.make(answer(target.input));
  };
  return { rt: { core: { orchestration: { threadSearch } } } as never, asked };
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

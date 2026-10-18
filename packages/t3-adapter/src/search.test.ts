import * as Cause from "effect/Cause";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentId } from "./ids.ts";
import { makeSearch, messageSearchQuery, toMessageSearchMatch } from "./search.ts";

const env = "env-1" as EnvironmentId;
const match = { threadId: "thread-1", projectId: "project-1", source: "user", snippet: "…the quarterly report draft…", messageCreatedAt: "2026-10-16T08:00:00.000Z" };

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
  it("sends only a trimmed query of 2-200 characters", () => {
    expect(messageSearchQuery("  report ")).toBe("report");
    expect(messageSearchQuery("r")).toBeNull();
    expect(messageSearchQuery("   ")).toBeNull();
    expect(messageSearchQuery("x".repeat(200))).toHaveLength(200);
    expect(messageSearchQuery("x".repeat(201))).toBeNull();
  });

  it("maps matches to plain views, an unreadable time to null", () => {
    expect(toMessageSearchMatch(match)).toEqual(match);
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

/** A command given while a server's first connection is still being made: it waits, goes once, and says so when the server can't be reached. */
import { ConnectionTransientError, EnvironmentRegistry, EnvironmentSupervisor, type SupervisorConnectionState } from "@t3tools/client-runtime/connection";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import { AtomRegistry } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import { makeT3Client } from "./client.ts";
import { FIRST_CONNECTION_MS, layerFirstConnection } from "./firstConnection.ts";
import { CONNECTION_CATALOG_KEY, memoryStorage } from "./storage.ts";

const connecting: SupervisorConnectionState = { desired: true, network: "online", phase: "connecting", stage: "opening", attempt: 1, generation: 1, lastFailure: null, retryAt: null, refusedRouteIds: [] };
const lastFailure = new ConnectionTransientError({ reason: "transport", detail: "no answer" });
const connected: SupervisorConnectionState = { ...connecting, phase: "connected", stage: null };
const failed: SupervisorConnectionState = { ...connecting, phase: "backoff", stage: null, generation: 0, lastFailure, retryAt: 1 };
const again: SupervisorConnectionState = { ...connecting, attempt: 2, lastFailure };

/** One saved server in `first`; `press` is a command that counts its runs, `is` moves the connection on. */
const scenario = (first: SupervisorConnectionState, body: (on: { readonly press: Effect.Effect<Fiber.Fiber<void>>; readonly is: (next: SupervisorConnectionState) => Effect.Effect<void>; readonly pairAgain: Effect.Effect<void>; readonly ran: () => number }) => Effect.Effect<void>) =>
  Effect.gen(function* () {
    let ran = 0;
    const state = yield* SubscriptionRef.make(first);
    const entries = yield* SubscriptionRef.make(new Map([["env", { enabled: true }]]));
    const registry = { entries, run: (_id: string, effect: Effect.Effect<void>) => Effect.provideService(effect, EnvironmentSupervisor.EnvironmentSupervisor, { state } as never) };
    yield* Effect.gen(function* () {
      const { run } = yield* EnvironmentRegistry.EnvironmentRegistry;
      const press = Effect.forkChild(Effect.orDie(run("env" as never, Effect.sync(() => void (ran += 1)))), { startImmediately: true });
      yield* body({
        press,
        is: (next) => SubscriptionRef.set(state, next).pipe(Effect.andThen(TestClock.adjust(1))),
        pairAgain: SubscriptionRef.set(entries, new Map([["env", { enabled: true }]])).pipe(Effect.andThen(TestClock.adjust(1))),
        ran: () => ran,
      });
    }).pipe(Effect.provide(layerFirstConnection.pipe(Layer.provide(Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, registry as never)))));
  }).pipe(Effect.scoped, Effect.provide(TestClock.layer()), Effect.runPromise);

describe("a command during a server's first connection", () => {
  it("waits for it, then goes, once", () =>
    scenario(connecting, ({ press, is, ran }) =>
      Effect.gen(function* () {
        const pressed = yield* press;
        yield* TestClock.adjust(1_000);
        expect(ran()).toBe(0);
        yield* is(connected);
        yield* Fiber.join(pressed);
        yield* is(connecting);
        yield* is(connected);
        expect(ran()).toBe(1);
      }),
    ));

  it("waits through a try that failed: the next one may reach it", () =>
    scenario(connecting, ({ press, is, ran }) =>
      Effect.gen(function* () {
        yield* press;
        yield* is(failed);
        yield* is(again);
        expect(ran()).toBe(0);
        yield* is(connected);
        expect(ran()).toBe(1);
      }),
    ));

  it("goes on after the limit, and fails as it does without a connection", () =>
    scenario(connecting, ({ press, ran }) =>
      Effect.gen(function* () {
        yield* press;
        yield* TestClock.adjust(FIRST_CONNECTION_MS - 1);
        expect(ran()).toBe(0);
        yield* TestClock.adjust(1);
        expect(ran()).toBe(1);
      }),
    ));

  it("doesn't wait again and again for a server that stays down: the limit is from its first try on", () =>
    scenario(connecting, ({ press, is, pairAgain, ran }) =>
      Effect.gen(function* () {
        yield* is(failed);
        yield* TestClock.adjust(FIRST_CONNECTION_MS);
        yield* press;
        expect(ran()).toBe(1);
        // Paired again: a new connection, so its first try is waited for.
        yield* pairAgain;
        yield* press;
        expect(ran()).toBe(1);
      }),
    ));

  it("doesn't wait when nothing is being tried, nor for a connection that was there before", async () => {
    for (const now of [connected, { ...connecting, generation: 2 }, { ...failed, generation: 1 }, { ...failed, phase: "blocked" as const }, { ...connecting, phase: "offline" as const, generation: 0 }]) {
      await scenario(now, ({ press, ran }) =>
        Effect.gen(function* () {
          yield* press;
          expect(ran(), `${now.phase} ${now.generation}`).toBe(1);
        }),
      );
    }
  });
});

describe("the app's own commands", () => {
  it("wait while the server hasn't answered yet, their own checks too, and say so once it can't be reached", async () => {
    const storage = memoryStorage();
    const ids = { environmentId: "env", connectionId: "c1", label: "Computer" };
    storage.setItem(
      CONNECTION_CATALOG_KEY,
      JSON.stringify({
        schemaVersion: 1,
        targets: [{ _tag: "BearerConnectionTarget", ...ids }],
        profiles: [{ _tag: "BearerConnectionProfile", ...ids, httpBaseUrl: "http://127.0.0.1:9/", wsBaseUrl: "ws://127.0.0.1:9/" }],
        credentials: [{ connectionId: "c1", credential: { _tag: "BearerConnectionCredential", token: "test" } }],
        remoteDpopTokens: [],
      }),
    );
    let answer: () => void = () => undefined;
    // Another server at that address: an answer after which nothing is tried again.
    const other = { environmentId: "other", label: "Computer", platform: { os: "linux", arch: "x64" }, serverVersion: "9.9.9", orchestrationProtocolVersion: 2, capabilities: { repositoryIdentity: false } };
    const answered = new Promise<Response>((resolve) => void (answer = () => resolve(Response.json(other))));
    const t3 = makeT3Client({ storage, client: { label: "test", appVersion: "0", deviceType: "desktop" }, fetch: (async () => (await answered).clone()) as typeof globalThis.fetch });
    const registry = AtomRegistry.make();
    const environmentId = "env" as never;
    const threadId = "t1" as never;
    const unmount = registry.mount(t3.servers.connectionAtom(environmentId));
    await expect.poll(() => registry.get(t3.servers.connectionAtom(environmentId))?.phase).toBe("connecting");
    const said: Array<string> = [];
    const press = (name: string, result: Promise<{ readonly ok: boolean }>) => void result.then(({ ok }) => said.push(`${name} ${ok}`));
    press("stop", t3.thread.interrupt.run(registry, { environmentId, threadId }));
    // These two check the chat first, which is not there: checked before the wait, they would be refused already.
    press("allow", t3.thread.respondToApproval.run(registry, { environmentId, threadId, requestId: "r1", decision: "accept" }));
    press("close", t3.thread.closeLeftOpen.run(registry, { environmentId, threadId, requestId: "r1" }));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(said).toEqual([]);
    answer();
    await expect.poll(() => said.toSorted()).toEqual(["allow false", "close false", "stop false"]);
    unmount();
    registry.dispose();
  });
});

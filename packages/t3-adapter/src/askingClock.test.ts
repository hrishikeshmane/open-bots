/** The connection's limits stand still while a question about the server is out, and only then. */
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Scheduler from "effect/Scheduler";
import * as TestClock from "effect/testing/TestClock";
import { describe, expect, it } from "vite-plus/test";

import { AtomRegistry } from "effect/reactivity";

import { makeQuestionsOut, onLiveClock } from "./askingClock.ts";
import { makeT3Client } from "./client.ts";
import { CONNECTION_CATALOG_KEY, memoryStorage } from "./storage.ts";

/** A question the test answers. */
const question = () => {
  let answer: () => void = () => {};
  const asked = new Promise<void>((resolve) => (answer = resolve));
  return { asked, answer: () => Effect.promise(async () => (answer(), await asked, await new Promise((resolve) => setTimeout(resolve, 0)))) };
};
/** A thing that never comes, limited to 3 s; `body` moves the time. */
const limited = (body: (on: { readonly over: () => boolean; readonly during: (asked: Promise<unknown>) => Effect.Effect<void>; readonly pass: (ms: number) => Effect.Effect<void> }) => Effect.Effect<void>) => {
  const questions = makeQuestionsOut();
  return Effect.gen(function* () {
    let over = false;
    const pass = (ms: number) => onLiveClock(TestClock.adjust(ms)).pipe(Effect.andThen(Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 0)))));
    yield* Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(Effect.never.pipe(Effect.timeoutOption(3_000), Effect.map((left) => void (over = Option.isNone(left)))), { startImmediately: true });
      yield* body({ over: () => over, during: (asked) => Effect.sync(() => void questions.during(asked).catch(() => undefined)), pass });
      yield* Fiber.interrupt(fiber);
    }).pipe(Effect.provide(questions.layer));
  }).pipe(Effect.provide(TestClock.layer()), Effect.runPromise);
};

describe("a limit on the server's answer", () => {
  it("runs as ever while nothing is asked", () =>
    limited(({ over, pass }) =>
      Effect.gen(function* () {
        yield* pass(2_999);
        expect(over()).toBe(false);
        yield* pass(1);
        expect(over()).toBe(true);
      }),
    ));

  it("stands still while a question is out, and goes on with what was left once it is answered", () =>
    limited(({ over, during, pass }) =>
      Effect.gen(function* () {
        yield* pass(1_000);
        const first = question();
        yield* during(first.asked);
        yield* pass(20_000);
        expect(over()).toBe(false);
        yield* first.answer();
        yield* pass(1_999);
        expect(over()).toBe(false);
        yield* pass(1);
        expect(over()).toBe(true);
      }),
    ));

  it("with two out, until the last is answered", () =>
    limited(({ over, during, pass }) =>
      Effect.gen(function* () {
        const [one, two] = [question(), question()];
        yield* during(one.asked);
        yield* during(two.asked);
        yield* one.answer();
        yield* pass(10_000);
        expect(over()).toBe(false);
        yield* two.answer();
        yield* pass(3_000);
        expect(over()).toBe(true);
      }),
    ));

  it("a question that failed is over too", () =>
    limited(({ over, during, pass }) =>
      Effect.gen(function* () {
        yield* during(Promise.reject(new Error("nobody answered")));
        yield* pass(0);
        yield* pass(3_000);
        expect(over()).toBe(true);
      }),
    ));
});

it("a sleep that gives way just before it waits for the answer isn't left asleep when that answer comes meanwhile", async () => {
  const asleep: Array<number> = [];
  for (let steps = 1; steps <= 80; steps += 1) {
    const questions = makeQuestionsOut();
    let woke = false;
    await Effect.gen(function* () {
      const out = question();
      void questions.during(out.asked);
      yield* Effect.forkChild(Effect.sleep(100).pipe(Effect.map(() => void (woke = true)), Effect.provideService(Scheduler.MaxOpsBeforeYield, steps)), { startImmediately: true });
      yield* out.answer();
      for (let turns = 0; turns < 3; turns += 1) yield* onLiveClock(TestClock.adjust(200)).pipe(Effect.andThen(Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 0)))));
    }).pipe(Effect.provide(questions.layer.pipe(Layer.provideMerge(TestClock.layer()))), Effect.runPromise);
    if (!woke) asleep.push(steps);
  }
  expect(asleep).toEqual([]);
});

it("a sleep with little left doesn't wake again and again while a question is out", () => {
  const questions = makeQuestionsOut();
  let sleeps = 0;
  const counted = Layer.effect(Clock.Clock, Effect.map(Clock.Clock, (clock) => Object.create(clock, { sleep: { value: (ms: Parameters<Clock.Clock["sleep"]>[0]) => ((sleeps += 1), clock.sleep(ms)) } }) as Clock.Clock));
  return Effect.gen(function* () {
    yield* Effect.forkChild(Effect.sleep(10), { startImmediately: true });
    const out = question();
    void questions.during(out.asked);
    yield* onLiveClock(TestClock.adjust(1_000));
    expect(sleeps).toBe(1);
  }).pipe(Effect.provide(questions.layer.pipe(Layer.provideMerge(counted), Layer.provideMerge(TestClock.layer()))), Effect.runPromise);
});

it("the time of day goes on, and what asks for the live clock isn't held up", () => {
  const questions = makeQuestionsOut();
  return Effect.gen(function* () {
    const out = question();
    void questions.during(out.asked);
    const from = yield* Clock.currentTimeMillis;
    const steady = yield* Clock.monotonicTimeNanos;
    let woke = false;
    yield* Effect.forkChild(onLiveClock(Effect.sleep(1_000)).pipe(Effect.map(() => void (woke = true))), { startImmediately: true });
    yield* onLiveClock(TestClock.adjust(1_000));
    expect((yield* Clock.currentTimeMillis) - from).toBe(1_000);
    expect((yield* Clock.monotonicTimeNanos) - steady).toBe(0n);
    expect(woke).toBe(true);
  }).pipe(Effect.provide(questions.layer.pipe(Layer.provideMerge(TestClock.layer()))), Effect.runPromise);
});

describe("a server the app needs longer to ask about than T3 gives it to answer", () => {
  /** How the first try of a saved server ends when each question takes 3.4 s (T3's first limit is 3 s). */
  const firstTry = async (told: boolean) => {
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
    // Another server at that address: an answer after which nothing is tried again.
    const other = { environmentId: "other", label: "Computer", platform: { os: "linux", arch: "x64" }, serverVersion: "9.9.9", orchestrationProtocolVersion: 2, capabilities: { repositoryIdentity: false } };
    const t3 = makeT3Client({
      storage,
      client: { label: "test", appVersion: "0", deviceType: "desktop" },
      fetch: (async () => Response.json(other)) as typeof globalThis.fetch,
      askFirst: (_url, _since, _pairing, asking) => {
        const question = new Promise<{ still: boolean; answer: null }>((resolve) => setTimeout(() => resolve({ still: false, answer: null }), 3_400));
        return told ? asking!(question) : question;
      },
    });
    const registry = AtomRegistry.make();
    const atom = t3.servers.connectionAtom("env" as never);
    const unmount = registry.mount(atom);
    await expect.poll(() => ["blocked", "retrying"].includes(registry.get(atom)?.phase ?? ""), { timeout: 8_000 }).toBe(true);
    const phase = registry.get(atom)?.phase;
    unmount();
    registry.dispose();
    return phase;
  };

  it("is waited for, and its answer counts; a wait the adapter isn't told of still ends the try", { timeout: 15_000 }, async () => {
    expect(await Promise.all([firstTry(true), firstTry(false)])).toEqual(["blocked", "retrying"]);
  });
});

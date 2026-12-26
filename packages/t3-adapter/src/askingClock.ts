/**
 * T3's limits on a connection measure the server: 3 s for its first answer, 15 s for a whole try. Before
 * each request of one the app may ask whether it can be sent at all (askFirst.ts), and that answer can take longer
 * than the limit it stands in. So those limits stand still while such a question is out: this clock's
 * monotonic time and its sleeps do. Its wall time never stops.
 *
 * Every question ends by itself, so nothing stands still for good. What a person is told meanwhile is the
 * app's part.
 */
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

export interface QuestionsOut {
  /** The clock stands still until `question` is answered. Returns it. */
  readonly during: <A>(question: Promise<A>) => Promise<A>;
  readonly layer: Layer.Layer<never>;
}

const liveOf = new WeakMap<Clock.Clock, Clock.Clock>();
/** `effect` on the clock that never stands still. */
export const onLiveClock = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> => Clock.clockWith((clock) => Effect.provideService(effect, Clock.Clock, liveOf.get(clock) ?? clock));

export function makeQuestionsOut(): QuestionsOut {
  let out = 0;
  const keepers = new Set<() => void>();
  /** Those to tell when the last question is answered. */
  const turns = new Set<() => void>();
  const answered = Effect.callback<void>((resume) => {
    const told = () => {
      turns.delete(told);
      resume(Effect.void);
    };
    // Asked again here: the last question may have ended since the sleeper looked, and nobody would tell it.
    if (out === 0) return void resume(Effect.void);
    turns.add(told);
    return Effect.sync(() => void turns.delete(told));
  });

  const clockFrom = (live: Clock.Clock): Clock.Clock => {
    let stood = 0n;
    let since: bigint | null = null;
    // Told before any sleeper: they read the time.
    const keep = () => {
      const now = live.monotonicTimeNanosUnsafe();
      if (out > 0) since ??= now;
      else if (since !== null) {
        stood += now - since;
        since = null;
      }
    };
    keep();
    keepers.add(keep);
    const monotonic = () => (since ?? live.monotonicTimeNanosUnsafe()) - stood;
    const sleep = Effect.fnUntraced(function* (duration: Duration.Duration) {
      if (!Duration.isFinite(duration) || Duration.toMillis(duration) <= 0) return yield* live.sleep(duration);
      const until = monotonic() + Duration.toNanosUnsafe(duration);
      for (;;) {
        const left = until - monotonic();
        if (left <= 0n) return;
        // Meanwhile nothing is left to wait for but the answer. A sleep that a question cut into finds time left.
        yield* out > 0 ? answered : live.sleep(Duration.nanos(left));
      }
    });
    const clock: Clock.Clock = {
      currentTimeMillisUnsafe: () => live.currentTimeMillisUnsafe(),
      currentTimeMillis: live.currentTimeMillis,
      currentTimeNanosUnsafe: () => live.currentTimeNanosUnsafe(),
      currentTimeNanos: live.currentTimeNanos,
      monotonicTimeNanosUnsafe: monotonic,
      monotonicTimeNanos: Effect.sync(monotonic),
      sleep,
    };
    liveOf.set(clock, live);
    return clock;
  };
  const change = (by: 1 | -1) => {
    out += by;
    if (out !== (by === 1 ? 1 : 0)) return;
    for (const keep of keepers) keep();
    if (out === 0) for (const told of [...turns]) told();
  };
  return {
    during: (question) => {
      change(1);
      return question.finally(() => change(-1));
    },
    layer: Layer.effect(Clock.Clock, Effect.map(Clock.Clock, clockFrom)),
  };
}

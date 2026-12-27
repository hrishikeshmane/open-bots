/**
 * What a person presses while the page is still making its first connection waits for it, then goes,
 * once. A page paints from this browser's cache before it is connected, so a button can be pressed
 * first; T3 fails such a command at once ("<host> is not connected.").
 *
 * Here, for every command: T3 runs each one through the registry's `run`. Nothing of a command starts
 * before the connection is there, so there is nothing to undo or to send again.
 */
import { EnvironmentRegistry, EnvironmentSupervisor, type ConnectionCatalogEntry, type SupervisorConnectionState } from "@t3tools/client-runtime/connection";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { onLiveClock } from "./askingClock.ts";

/** How long a command waits, whatever is asked meanwhile. Once a try has failed it is counted from the connection's start, so while a server is down each press says so soon. */
export const FIRST_CONNECTION_MS = 15_000;

/** No session yet, and a try is under way or comes next. T3 counts sessions from 1: a try carries the number it would get. */
const connectingFirst = ({ phase, generation }: SupervisorConnectionState) => (phase === "connecting" && generation <= 1) || (phase === "backoff" && generation === 0);

/** T3's registry, whose `run` waits for the first connection. */
export const layerFirstConnection = Layer.effect(
  EnvironmentRegistry.EnvironmentRegistry,
  Effect.gen(function* () {
    const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
    /** When each saved server's connection began: again when its entry changes (paired again, switched on). */
    const began = new Map<EnvironmentId, { readonly entry: ConnectionCatalogEntry; readonly at: number }>();
    yield* SubscriptionRef.changes(registry.entries).pipe(
      Stream.runForEach((entries) =>
        Effect.map(Clock.currentTimeMillis, (at) => {
          for (const id of began.keys()) if (!entries.has(id)) began.delete(id);
          for (const [id, entry] of entries) if (began.get(id)?.entry !== entry) began.set(id, { entry, at });
        }),
      ),
      Effect.forkScoped({ startImmediately: true }),
    );
    const connected = Effect.fnUntraced(function* (environmentId: EnvironmentId) {
      const { state } = yield* EnvironmentSupervisor.EnvironmentSupervisor;
      const now = yield* SubscriptionRef.get(state);
      if (!connectingFirst(now)) return;
      const at = yield* Clock.currentTimeMillis;
      const left = now.lastFailure === null ? FIRST_CONNECTION_MS : (began.get(environmentId)?.at ?? at) + FIRST_CONNECTION_MS - at;
      if (left <= 0) return;
      yield* SubscriptionRef.changes(state).pipe(
        Stream.filter((next) => !connectingFirst(next)),
        Stream.runHead,
        Effect.timeoutOption(left),
      );
    });
    const run: EnvironmentRegistry.EnvironmentRegistry["Service"]["run"] = Effect.fnUntraced(function* <A, E, R>(environmentId: EnvironmentId, effect: Effect.Effect<A, E, R>) {
      return yield* registry.run(environmentId, Effect.andThen(onLiveClock(connected(environmentId)), effect));
    });
    return EnvironmentRegistry.EnvironmentRegistry.of({ ...registry, run });
  }),
);

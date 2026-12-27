/**
 * The orchestration cache (client-runtime's EnvironmentCacheStore) over `cacheDatabase.ts`: the
 * shell, each thread and the server config as T3's own cache records, so a reload paints the
 * roster and the last chat from disk and the reconnect resumes from their cursors.
 *
 * Ported from T3's apps/mobile/src/connection/environment-cache-store.ts (the store over a key
 * value database), with T3 web's full shell decode. Not kept: project favicons, VCS refs (no-ops).
 * Nothing here fails: a load that cannot read or decode finds nothing (and a corrupt record is
 * dropped), a save that cannot write is skipped. The runtime then resynchronizes from zero.
 */
import { EnvironmentSupervisor } from "@t3tools/client-runtime/connection";
import {
  ORCHESTRATION_CACHE_SCHEMA_VERSION,
  Persistence,
  StoredOrchestrationShellSnapshot,
  decodeStoredThreadSnapshot,
  makeStoredShellSnapshotEncoder,
  makeStoredThreadSnapshotEncoder,
  makeThreadCacheWriteOrder,
  storedThreadIsOlderThan,
} from "@t3tools/client-runtime/platform";
import { ServerConfig } from "@t3tools/contracts/server";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { CACHE_LIMITS, type CacheDatabase, type CacheKind, type CacheLimits } from "./cacheDatabase.ts";

const SERVER_CONFIG_CACHE_SCHEMA_VERSION = 1;
const StoredServerConfig = Schema.Struct({
  schemaVersion: Schema.Literal(SERVER_CONFIG_CACHE_SCHEMA_VERSION),
  environmentId: Schema.String,
  config: ServerConfig,
});
const decodeStoredServerConfig = Schema.decodeUnknownEffect(Schema.fromJsonString(StoredServerConfig));
const encodeStoredServerConfig = Schema.encodeEffect(Schema.fromJsonString(StoredServerConfig));
const decodeStoredShellSnapshot = Schema.decodeUnknownEffect(Schema.fromJsonString(StoredOrchestrationShellSnapshot));

/** Any failure or defect reads as `fallback`; interruption still interrupts. */
function quietly<A, E, B>(operation: string, effect: Effect.Effect<A, E>, fallback: B): Effect.Effect<A | B> {
  return effect.pipe(
    Effect.catch((error) => Effect.logDebug(`Orchestration cache: ${operation} skipped`, String(error)).pipe(Effect.as(fallback))),
    Effect.catchDefect((defect) => Effect.logWarning(`Orchestration cache: ${operation} failed`, String(defect)).pipe(Effect.as(fallback))),
  );
}

/**
 * Done once the server can answer instead of the cache: a socket to it is open. Never while the
 * computer is away. The client runtime loads the cache inside that server's own scope, before it asks
 * the server anything, so nothing newer can be there for a late load to cover; outside it, at once.
 */
const serverReachable: Effect.Effect<void> = Effect.serviceOption(EnvironmentSupervisor.EnvironmentSupervisor).pipe(
  Effect.flatMap(
    Option.match({
      onNone: () => Effect.void,
      onSome: ({ session, openingSession }) =>
        (openingSession === undefined ? SubscriptionRef.changes(session) : Stream.merge(SubscriptionRef.changes(session), SubscriptionRef.changes(openingSession))).pipe(Stream.filter(Option.isSome), Stream.take(1), Stream.runDrain),
    }),
  ),
);

/**
 * `mayKeep(environmentId)`: may this browser read and write what it keeps of that server now (the
 * host's rule: false once signed out, or too long without a connection the server accepted)? While
 * it says no, a load finds nothing and deletes what is there, and a save writes nothing. A load is
 * asked again once it has its answer: signed out, or cleared, while it waited, it finds nothing.
 */
export function makeEnvironmentCache(
  database: CacheDatabase,
  limits: Pick<CacheLimits, "threadBytes" | "shellBytes"> = CACHE_LIMITS,
  mayKeep: (environmentId: string) => boolean = () => true,
) {
  const encodeStoredShellSnapshot = makeStoredShellSnapshotEncoder();
  // Compact (T3 mobile's format): local rows are stored once, so more of a chat fits the cap.
  const encodeStoredThreadSnapshot = makeStoredThreadSnapshotEncoder({ format: "compact", maxJsonLength: limits.threadBytes });
  const threadWriteOrder = makeThreadCacheWriteOrder();
  // The same for the shell and the server config: a save that began before a clear writes nothing
  // (a removed server's last flush must not bring its rows back).
  let ticket = 0;
  const clearedAt = new Map<string, number>();
  const beginSave = (environmentId: string) => {
    const mine = ++ticket;
    return () => (clearedAt.get(environmentId) ?? 0) < mine;
  };

  const loadDecoded = <A, E, B>(environmentId: EnvironmentId, kind: CacheKind, key: string, decode: (raw: string) => Effect.Effect<A, E>, select: (value: A) => Option.Option<B>) =>
    database.load(environmentId, kind, key, serverReachable).pipe(
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.succeedNone,
          onSome: (raw) =>
            decode(raw).pipe(
              Effect.map(select),
              Effect.catch((cause) =>
                Effect.logWarning("Discarding a corrupt orchestration cache record", { kind, cause: String(cause) }).pipe(
                  Effect.andThen(database.remove(environmentId, kind, key).pipe(Effect.ignore)),
                  Effect.as(Option.none<B>()),
                ),
              ),
            ),
        }),
      ),
    );

  // Lazy: a load prepares it before it knows whether it will clear.
  const clearNow = (environmentId: EnvironmentId) =>
    Effect.suspend(() => {
      threadWriteOrder.clearEnvironment(environmentId);
      clearedAt.set(environmentId, ++ticket);
      return quietly("clear", database.clearEnvironment(environmentId), undefined);
    });
  const reading = <A, E, R>(environmentId: EnvironmentId, load: Effect.Effect<Option.Option<A>, E, R>): Effect.Effect<Option.Option<A>, E, R> =>
    Effect.suspend(() => {
      const none = clearNow(environmentId).pipe(Effect.as(Option.none<A>()));
      if (!mayKeep(environmentId)) return none;
      const current = beginSave(environmentId);
      return load.pipe(Effect.filterOrElse((found) => Option.isNone(found) || (current() && mayKeep(environmentId)), () => none));
    });
  const writing = <E, R>(environmentId: EnvironmentId, save: Effect.Effect<void, E, R>): Effect.Effect<void, E, R> => Effect.suspend(() => (mayKeep(environmentId) ? save : Effect.void));

  const store = Persistence.EnvironmentCacheStore.of({
    loadShell: Effect.fn("OpenBotsEnvironmentCache.loadShell")((environmentId) =>
      quietly(
        "load shell",
        loadDecoded(environmentId, "shell", "snapshot", decodeStoredShellSnapshot, (stored) =>
          stored.environmentId === environmentId ? Option.some(stored.origin === undefined ? stored.snapshot : { ...stored.snapshot, origin: stored.origin }) : Option.none(),
        ),
        Option.none(),
      ),
    ),
    saveShell: Effect.fn("OpenBotsEnvironmentCache.saveShell")((environmentId, snapshot, origin) =>
      quietly(
        "save shell",
        Effect.gen(function* () {
          const current = beginSave(environmentId);
          const payload = yield* encodeStoredShellSnapshot({
            schemaVersion: ORCHESTRATION_CACHE_SCHEMA_VERSION,
            environmentId,
            snapshot,
            ...(origin === undefined ? {} : { origin }),
          });
          // Too large to keep: its older copy must not paint on the next start either.
          if (payload.length > limits.shellBytes) yield* database.remove(environmentId, "shell", "snapshot");
          else yield* database.save(environmentId, "shell", "snapshot", payload, current);
        }),
        undefined,
      ),
    ),
    loadThread: Effect.fn("OpenBotsEnvironmentCache.loadThread")((environmentId, threadId) =>
      quietly(
        "load chat",
        loadDecoded(environmentId, "thread", threadId, decodeStoredThreadSnapshot, (stored) =>
          stored.environmentId === environmentId && stored.threadId === threadId ? Option.some(stored.snapshot) : Option.none(),
        ),
        Option.none(),
      ),
    ),
    saveThread: Effect.fn("OpenBotsEnvironmentCache.saveThread")((environmentId, snapshot) =>
      quietly(
        "save chat",
        Effect.suspend(() => {
          const threadId = snapshot.projection.thread.id;
          return threadWriteOrder.save(environmentId, threadId, (isLatest) =>
            Effect.gen(function* () {
              const payload = yield* encodeStoredThreadSnapshot({ environmentId, threadId, snapshot });
              if (!isLatest()) return;
              // Over `threadBytes` encodes to none: drop the older copy so a reopen never paints it.
              yield* Option.match(payload, {
                onNone: () => database.remove(environmentId, "thread", threadId),
                onSome: (encoded) => database.save(environmentId, "thread", threadId, encoded, isLatest),
              });
            }),
          );
        }),
        undefined,
      ),
    ),
    // A copy the client fetched for a chat nobody has open: only over nothing or an older one, and
    // never in place of a save of an open chat (so it takes no turn in `threadWriteOrder`).
    saveThreadIfNewer: Effect.fn("OpenBotsEnvironmentCache.saveThreadIfNewer")((environmentId, snapshot, wanted) =>
      quietly(
        "save newer chat",
        Effect.gen(function* () {
          if (!wanted()) return false;
          const current = beginSave(environmentId);
          const threadId = snapshot.projection.thread.id;
          const payload = yield* encodeStoredThreadSnapshot({ environmentId, threadId, snapshot });
          if (Option.isNone(payload)) return false;
          return yield* database.replace(environmentId, "thread", threadId, payload.value, (stored) => wanted() && current() && storedThreadIsOlderThan(stored, snapshot));
        }),
        false,
      ),
    ),
    removeThread: Effect.fn("OpenBotsEnvironmentCache.removeThread")((environmentId, threadId) => {
      threadWriteOrder.removeThread(environmentId, threadId);
      return quietly("remove chat", database.remove(environmentId, "thread", threadId), undefined);
    }),
    loadServerConfig: Effect.fn("OpenBotsEnvironmentCache.loadServerConfig")((environmentId) =>
      quietly(
        "load server config",
        loadDecoded(environmentId, "server-config", "config", decodeStoredServerConfig, (stored) =>
          stored.environmentId === environmentId ? Option.some(stored.config) : Option.none(),
        ),
        Option.none(),
      ),
    ),
    saveServerConfig: Effect.fn("OpenBotsEnvironmentCache.saveServerConfig")((environmentId, config) =>
      quietly(
        "save server config",
        Effect.suspend(() => {
          const current = beginSave(environmentId);
          return encodeStoredServerConfig({ schemaVersion: SERVER_CONFIG_CACHE_SCHEMA_VERSION, environmentId, config }).pipe(
            Effect.flatMap((payload) => database.save(environmentId, "server-config", "config", payload, current)),
          );
        }),
        undefined,
      ),
    ),
    loadVcsRefs: Effect.fn("OpenBotsEnvironmentCache.loadVcsRefs")(() => Effect.succeedNone),
    saveVcsRefs: Effect.fn("OpenBotsEnvironmentCache.saveVcsRefs")(() => Effect.void),
    removeVcsRefs: Effect.fn("OpenBotsEnvironmentCache.removeVcsRefs")(() => Effect.void),
    clearVcsRefs: Effect.fn("OpenBotsEnvironmentCache.clearVcsRefs")(() => Effect.void),
    clear: Effect.fn("OpenBotsEnvironmentCache.clear")((environmentId) => clearNow(environmentId)),
  });
  // The same store behind the host's rule: every read and write asks it first.
  return Persistence.EnvironmentCacheStore.of({
    ...store,
    loadShell: Effect.fn("OpenBotsEnvironmentCache.kept.loadShell")((environmentId) => reading(environmentId, store.loadShell(environmentId))),
    saveShell: Effect.fn("OpenBotsEnvironmentCache.kept.saveShell")((environmentId, snapshot, origin) => writing(environmentId, store.saveShell(environmentId, snapshot, origin))),
    loadThread: Effect.fn("OpenBotsEnvironmentCache.kept.loadThread")((environmentId, threadId) => reading(environmentId, store.loadThread(environmentId, threadId))),
    saveThread: Effect.fn("OpenBotsEnvironmentCache.kept.saveThread")((environmentId, snapshot) => writing(environmentId, store.saveThread(environmentId, snapshot))),
    saveThreadIfNewer: Effect.fn("OpenBotsEnvironmentCache.kept.saveThreadIfNewer")((environmentId, snapshot, wanted) =>
      Effect.suspend(() => (mayKeep(environmentId) ? store.saveThreadIfNewer(environmentId, snapshot, wanted) : Effect.succeed(false))),
    ),
    loadServerConfig: Effect.fn("OpenBotsEnvironmentCache.kept.loadServerConfig")((environmentId) => reading(environmentId, store.loadServerConfig(environmentId))),
    saveServerConfig: Effect.fn("OpenBotsEnvironmentCache.kept.saveServerConfig")((environmentId, config) => writing(environmentId, store.saveServerConfig(environmentId, config))),
  });
}

/**
 * Persistence for the connection runtime, over the host's key/value storage
 * (localStorage in bot-web, a Map in tests).
 *
 * Ported from T3's apps/mobile/src/connection/{storage,catalog-store}.ts (the
 * bearer-only client). The connection catalog holds saved servers and their
 * bearer credentials.
 *
 * The orchestration cache (shell/thread snapshots for an instant cold start)
 * lives in IndexedDB when the host has it (`environmentCache.ts`); without one
 * (Node scripts, tests) it keeps nothing and the client resynchronizes on every
 * load.
 */
import { TokenStore } from "@t3tools/client-runtime/authorization";
import {
  ConnectionTransientError,
  CredentialStore,
  PullRequestRoutingPermissions,
  makePullRequestRoutingPermissions,
  ProfileStore,
} from "@t3tools/client-runtime/connection";
import {
  ConnectionCatalogDocument,
  type ConnectionCatalogDocument as ConnectionCatalogDocumentType,
  EMPTY_CONNECTION_CATALOG_DOCUMENT,
  Persistence,
  forgetRemovedConnectionsInCatalog,
  lastConnectedRoutesFromCatalog,
  putRemoteDpopTokenInCatalog,
  registerConnectionInCatalog,
  removeCatalogValue,
  removeConnectionFromCatalog,
  replaceCatalogValue,
  setConnectionEnabledInCatalog,
  setConnectionPinnedInCatalog,
  setLastConnectedRouteInCatalog,
  setRoutesInCatalog,
} from "@t3tools/client-runtime/platform";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { browserOpenLock, browserPageLifecycle, makeIndexedDbCacheDatabase } from "./cacheDatabase.ts";
import { makeEnvironmentCache } from "./environmentCache.ts";
import type { KeyValueStorage } from "./types.ts";

export const CONNECTION_CATALOG_KEY = "openbots:connection-catalog:v1";

const ConnectionCatalogDocumentJson = Schema.fromJsonString(ConnectionCatalogDocument);
const decodeCatalog = Schema.decodeEffect(ConnectionCatalogDocumentJson);
const encodeCatalog = Schema.encodeEffect(ConnectionCatalogDocumentJson);

function catalogError(operation: string, cause: unknown) {
  return new ConnectionTransientError({
    reason: "remote-unavailable",
    detail: `Could not ${operation} the local connection catalog: ${String(cause)}`,
  });
}

/** The saved servers in use, as the catalog in `storage` has them: for whoever asks before the client has loaded it. */
export function savedServers(storage: Pick<KeyValueStorage, "getItem">): ReadonlyArray<{ readonly environmentId: string; readonly httpBaseUrl: string }> {
  try {
    const catalog = JSON.parse(storage.getItem(CONNECTION_CATALOG_KEY) ?? "null") as { readonly profiles?: unknown; readonly disabledEnvironmentIds?: unknown } | null;
    const disabled = Array.isArray(catalog?.disabledEnvironmentIds) ? catalog.disabledEnvironmentIds : [];
    const profiles = Array.isArray(catalog?.profiles) ? (catalog.profiles as ReadonlyArray<{ readonly environmentId?: unknown; readonly httpBaseUrl?: unknown } | null>) : [];
    return profiles.flatMap((profile) =>
      typeof profile?.environmentId === "string" && typeof profile.httpBaseUrl === "string" && !disabled.includes(profile.environmentId) ? [{ environmentId: profile.environmentId, httpBaseUrl: profile.httpBaseUrl }] : [],
    );
  } catch {
    return [];
  }
}

/** Minimal synchronous key/value storage (window.localStorage, or a Map in tests); defined in types.ts. */
export type { KeyValueStorage };

export function memoryStorage(): KeyValueStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}

export const makeCatalogStore = Effect.fn("t3Adapter.storage.makeCatalogStore")(function* (
  storage: KeyValueStorage,
) {
  const state = yield* Ref.make<Option.Option<ConnectionCatalogDocumentType>>(Option.none());
  const lock = yield* Semaphore.make(1);
  const load = Effect.gen(function* () {
    const cached = yield* Ref.get(state);
    if (Option.isSome(cached)) return cached.value;
    const raw = yield* Effect.try({ try: () => storage.getItem(CONNECTION_CATALOG_KEY), catch: (cause) => catalogError("load", cause) });
    const catalog =
      raw === null || raw.trim() === ""
        ? EMPTY_CONNECTION_CATALOG_DOCUMENT
        : yield* decodeCatalog(raw).pipe(
            Effect.catch((error) =>
              Effect.logWarning("Discarding a corrupt connection catalog", error).pipe(
                Effect.as(EMPTY_CONNECTION_CATALOG_DOCUMENT),
              ),
            ),
          );
    yield* Ref.set(state, Option.some(catalog));
    return catalog;
  });
  const read = lock.withPermits(1)(load);
  const update = (transform: (catalog: ConnectionCatalogDocumentType) => ConnectionCatalogDocumentType) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        const next = transform(yield* load);
        const encoded = yield* encodeCatalog(next).pipe(Effect.mapError((cause) => catalogError("encode", cause)));
        yield* Effect.try({ try: () => storage.setItem(CONNECTION_CATALOG_KEY, encoded), catch: (cause) => catalogError("save", cause) });
        yield* Ref.set(state, Option.some(next));
      }),
    );
  return { read, update };
});

function targetError(
  operation:
    | "list-targets"
    | "list-disabled-targets"
    | "list-pinned-targets"
    | "register-connection"
    | "set-connection-routes"
    | "remove-connection"
    | "set-connection-enabled"
    | "set-connection-pinned",
  error: ConnectionTransientError,
) {
  return new Persistence.ConnectionPersistenceError({ operation, message: error.message });
}

/** The orchestration cache that keeps nothing, for hosts without IndexedDB (see the module comment). */
const memoryEnvironmentCache = Persistence.EnvironmentCacheStore.of({
  loadShell: Effect.fn("Persistence.EnvironmentCacheStore.loadShell")(() => Effect.succeedNone),
  saveShell: Effect.fn("Persistence.EnvironmentCacheStore.saveShell")(() => Effect.void),
  loadThread: Effect.fn("Persistence.EnvironmentCacheStore.loadThread")(() => Effect.succeedNone),
  saveThread: Effect.fn("Persistence.EnvironmentCacheStore.saveThread")(() => Effect.void),
  saveThreadIfNewer: Effect.fn("Persistence.EnvironmentCacheStore.saveThreadIfNewer")(() => Effect.succeed(false)),
  removeThread: Effect.fn("Persistence.EnvironmentCacheStore.removeThread")(() => Effect.void),
  loadServerConfig: Effect.fn("Persistence.EnvironmentCacheStore.loadServerConfig")(() => Effect.succeedNone),
  saveServerConfig: Effect.fn("Persistence.EnvironmentCacheStore.saveServerConfig")(() => Effect.void),
  loadVcsRefs: Effect.fn("Persistence.EnvironmentCacheStore.loadVcsRefs")(() => Effect.succeedNone),
  saveVcsRefs: Effect.fn("Persistence.EnvironmentCacheStore.saveVcsRefs")(() => Effect.void),
  removeVcsRefs: Effect.fn("Persistence.EnvironmentCacheStore.removeVcsRefs")(() => Effect.void),
  clearVcsRefs: Effect.fn("Persistence.EnvironmentCacheStore.clearVcsRefs")(() => Effect.void),
  clear: Effect.fn("Persistence.EnvironmentCacheStore.clear")(() => Effect.void),
});

export const layerWithStorage = (storage: KeyValueStorage, indexedDb?: IDBFactory, mayKeep?: (environmentId: string) => boolean) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const catalog = yield* makeCatalogStore(storage);
      const githubRoutingPermissions = yield* makePullRequestRoutingPermissions({
        read: catalog.read.pipe(Effect.map((document) => document.githubRoutingPermissions ?? [])),
        write: (githubRoutingPermissions) => catalog.update((document) => ({ ...document, githubRoutingPermissions })),
      });
      const targetStore = Persistence.ConnectionTargetStore.of({
        list: catalog.read.pipe(
          Effect.map((document) => document.targets),
          Effect.mapError((error) => targetError("list-targets", error)),
        ),
        listDisabled: catalog.read.pipe(
          Effect.map((document) => document.disabledEnvironmentIds),
          Effect.mapError((error) => targetError("list-disabled-targets", error)),
        ),
        listRemoved: catalog.read.pipe(
          Effect.map((document) => document.removedEnvironmentIds ?? []),
          Effect.mapError((error) => targetError("list-targets", error)),
        ),
        listPinned: catalog.read.pipe(
          Effect.map((document) => document.pinnedEnvironmentIds),
          Effect.mapError((error) => targetError("list-pinned-targets", error)),
        ),
        listLastConnectedRoutes: catalog.read.pipe(
          Effect.map(lastConnectedRoutesFromCatalog),
          Effect.mapError((error) => targetError("list-targets", error)),
        ),
      });
      const registrationStore = Persistence.ConnectionRegistrationStore.of({
        register: Effect.fn("Persistence.ConnectionRegistrationStore.register")((registration, routes) =>
          catalog
            .update((document) => registerConnectionInCatalog(document, registration, routes))
            .pipe(Effect.mapError((error) => targetError("register-connection", error))),
        ),
        setRoutes: Effect.fn("Persistence.ConnectionRegistrationStore.setRoutes")((environmentId, routes) =>
          catalog
            .update((document) => setRoutesInCatalog(document, environmentId, routes))
            .pipe(Effect.mapError((error) => targetError("set-connection-routes", error))),
        ),
        remove: Effect.fn("Persistence.ConnectionRegistrationStore.remove")((environmentId, options) =>
          catalog
            .update((document) => removeConnectionFromCatalog(document, environmentId, options))
            .pipe(Effect.mapError((error) => targetError("remove-connection", error))),
        ),
        setEnabled: Effect.fn("Persistence.ConnectionRegistrationStore.setEnabled")((environmentId, enabled) =>
          catalog
            .update((document) => setConnectionEnabledInCatalog(document, environmentId, enabled))
            .pipe(Effect.mapError((error) => targetError("set-connection-enabled", error))),
        ),
        forgetRemoved: catalog.update(forgetRemovedConnectionsInCatalog).pipe(Effect.mapError((error) => targetError("remove-connection", error))),
        setPinned: Effect.fn("Persistence.ConnectionRegistrationStore.setPinned")((environmentId, pinned) =>
          catalog
            .update((document) => setConnectionPinnedInCatalog(document, environmentId, pinned))
            .pipe(Effect.mapError((error) => targetError("set-connection-pinned", error))),
        ),
        setLastConnectedRoute: Effect.fn("Persistence.ConnectionRegistrationStore.setLastConnectedRoute")((environmentId, routeId) =>
          catalog
            .update((document) => setLastConnectedRouteInCatalog(document, environmentId, routeId))
            .pipe(Effect.mapError((error) => targetError("set-connection-routes", error))),
        ),
      });
      const profileStore = ProfileStore.make({
        get: (connectionId) =>
          catalog.read.pipe(
            Effect.map((document) =>
              Option.fromUndefinedOr(document.profiles.find((candidate) => candidate.connectionId === connectionId)),
            ),
          ),
        put: (profile) =>
          catalog.update((document) => ({
            ...document,
            profiles: replaceCatalogValue(document.profiles, (value) => value.connectionId, profile),
          })),
        remove: (connectionId) =>
          catalog.update((document) => ({
            ...document,
            profiles: removeCatalogValue(document.profiles, (value) => value.connectionId, connectionId),
          })),
      });
      const credentialStore = CredentialStore.make({
        get: (connectionId) =>
          catalog.read.pipe(
            Effect.map((document) =>
              Option.fromUndefinedOr(document.credentials.find((entry) => entry.connectionId === connectionId)?.credential),
            ),
          ),
        put: (connectionId, credential) =>
          catalog.update((document) => ({
            ...document,
            credentials: replaceCatalogValue(document.credentials, (value) => value.connectionId, { connectionId, credential }),
          })),
        remove: (connectionId) =>
          catalog.update((document) => ({
            ...document,
            credentials: removeCatalogValue(document.credentials, (value) => value.connectionId, connectionId),
          })),
      });
      const remoteTokenStore = TokenStore.make({
        get: (environmentId) =>
          catalog.read.pipe(
            Effect.map((document) =>
              Option.fromUndefinedOr(document.remoteDpopTokens.find((token) => token.environmentId === environmentId)),
            ),
          ),
        put: (token) => catalog.update((document) => putRemoteDpopTokenInCatalog(document, token)),
        remove: (environmentId) =>
          catalog.update((document) => ({
            ...document,
            remoteDpopTokens: removeCatalogValue(document.remoteDpopTokens, (value) => value.environmentId, environmentId),
          })),
      });
      return Context.make(Persistence.ConnectionTargetStore, targetStore).pipe(
        Context.add(PullRequestRoutingPermissions, githubRoutingPermissions),
        Context.add(Persistence.ConnectionRegistrationStore, registrationStore),
        Context.add(ProfileStore.ConnectionProfileStore, profileStore),
        Context.add(CredentialStore.ConnectionCredentialStore, credentialStore),
        Context.add(TokenStore.RemoteDpopAccessTokenStore, remoteTokenStore),
        Context.add(
          Persistence.EnvironmentCacheStore,
          indexedDb === undefined ? memoryEnvironmentCache : makeEnvironmentCache(makeIndexedDbCacheDatabase(indexedDb, undefined, browserPageLifecycle(), browserOpenLock()), undefined, mayKeep),
        ),
      );
    }),
  );

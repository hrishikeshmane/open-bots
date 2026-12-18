/**
 * Test support: an in-memory IndexedDB with only what `cacheDatabase.ts` uses (open with an
 * upgrade, deleteDatabase, one transaction over named stores, get/put/delete/getAll/getAllKeys).
 * A transaction's writes land on commit, after its last request; a failed request or a throw in a
 * handler aborts it and drops them. `fail` makes the next calls fail the way a browser does.
 * Opens of one database are served in order: one whose upgrade is under way holds every later open
 * until it ends (`fail.holdUpgrade` keeps it under way until `releaseUpgrade()`, or the request's
 * `transaction.abort()`, which fails that open with AbortError and leaves the database as it was).
 */
type Store = Map<string, unknown>;

interface Database {
  version: number;
  stores: Map<string, Store>;
}

type Handler = (() => void) | null;

class FakeRequest {
  result: unknown = undefined;
  error: { readonly name: string; readonly message: string } | null = null;
  onsuccess: Handler = null;
  onerror: Handler = null;
  onupgradeneeded: Handler = null;
  onblocked: Handler = null;
  /** The upgrade's transaction while it is under way (a browser's `versionchange` transaction), else null. */
  transaction: { readonly abort: () => void } | null = null;
}

const domError = (name: string) => Object.assign(new Error(`${name} (fake)`), { name });

export interface FakeIndexedDb {
  readonly factory: IDBFactory;
  /** Committed state: database name → store name → key → value. */
  readonly databases: Map<string, Database>;
  /**
   * Failure injection: open fails (`open`), never answers (`hang`), a put fails (`put`, e.g.
   * QuotaExceededError), or an upgrade stays under way (`holdUpgrade`) until `releaseUpgrade()`.
   */
  readonly fail: { open: string | null; hang: boolean; put: string | null; holdUpgrade: boolean };
  /** Connections opened and not closed yet. */
  readonly open: () => number;
  /** Ends the upgrade `holdUpgrade` kept under way, as a slow disk finally would; false when none was. */
  readonly releaseUpgrade: () => boolean;
}

export function fakeIndexedDb(): FakeIndexedDb {
  const databases = new Map<string, Database>();
  const fail: FakeIndexedDb["fail"] = { open: null, hang: false, put: null, holdUpgrade: false };
  // The upgrade under way, and the opens waiting behind it, in order.
  let upgrading: { readonly finish: () => void } | null = null;
  const waiting: Array<() => void> = [];
  const next = () => {
    while (upgrading === null && waiting.length > 0) waiting.shift()!();
  };

  let connections = 0;
  const connect = (name: string, database: Database) => {
    let closed = false;
    connections += 1;
    const connection = {
      get objectStoreNames() {
        return [...database.stores.keys()];
      },
      createObjectStore: (store: string) => void database.stores.set(store, new Map()),
      deleteObjectStore: (store: string) => void database.stores.delete(store),
      close: () => {
        if (!closed) connections -= 1;
        closed = true;
      },
      onversionchange: null as Handler,
      onclose: null as Handler,
      transaction: (names: ReadonlyArray<string>, _mode: IDBTransactionMode) => {
        if (closed || databases.get(name) !== database) throw domError("InvalidStateError");
        const staged = new Map(names.map((store) => [store, new Map(database.stores.get(store) ?? [])]));
        let pending = 0;
        let finished = false;
        const transaction = {
          error: null as unknown,
          oncomplete: null as Handler,
          onabort: null as Handler,
          objectStore: (store: string) => {
            const map = staged.get(store);
            if (map === undefined) throw domError("NotFoundError");
            const request = (run: () => unknown, failure: string | null = null) => {
              const req = new FakeRequest();
              pending += 1;
              const value = failure === null ? run() : undefined;
              queueMicrotask(() => {
                pending -= 1;
                if (finished) return;
                if (failure !== null) {
                  req.error = domError(failure);
                  req.onerror?.();
                  return abort(req.error);
                }
                req.result = value;
                try {
                  req.onsuccess?.();
                } catch (cause) {
                  return abort(cause);
                }
                settle();
              });
              return req;
            };
            return {
              get: (key: string) => request(() => map.get(key)),
              put: (value: unknown, key: string) => request(() => void map.set(key, value), fail.put),
              delete: (key: string) => request(() => void map.delete(key)),
              getAll: () => request(() => [...[...map.entries()].toSorted(([a], [b]) => (a < b ? -1 : 1)).map(([, value]) => value)]),
              getAllKeys: () => request(() => [...map.keys()].toSorted()),
            };
          },
        };
        const abort = (error: unknown) => {
          if (finished) return;
          finished = true;
          transaction.error = error;
          setTimeout(() => transaction.onabort?.(), 0);
        };
        const settle = () =>
          setTimeout(() => {
            if (finished || pending > 0) return;
            finished = true;
            for (const [store, map] of staged) database.stores.set(store, map);
            transaction.oncomplete?.();
          }, 0);
        settle();
        return transaction;
      },
    };
    return connection;
  };

  const factory = {
    open: (name: string, version: number) => {
      const request = new FakeRequest();
      const serve = () => {
        if (fail.hang) return;
        if (fail.open !== null) {
          request.error = domError(fail.open);
          return request.onerror?.();
        }
        const existing = databases.get(name);
        if (existing !== undefined && existing.version > version) {
          request.error = domError("VersionError");
          return request.onerror?.();
        }
        const database = existing ?? { version: 0, stores: new Map() };
        databases.set(name, database);
        request.result = connect(name, database);
        if (database.version >= version) return request.onsuccess?.();
        const before = { version: database.version, stores: new Map(database.stores) };
        let open = true;
        const end = (outcome: "done" | "aborted") => {
          if (!open) return false;
          open = false;
          upgrading = null;
          request.transaction = null;
          if (outcome === "done") {
            database.version = version;
            request.onsuccess?.();
          } else {
            database.stores = before.stores;
            (request.result as { close: () => void }).close();
            if (existing === undefined) databases.delete(name);
            request.error = domError("AbortError");
            request.onerror?.();
          }
          setTimeout(next, 0);
          return true;
        };
        request.transaction = { abort: () => void end("aborted") };
        upgrading = { finish: () => void end("done") };
        request.onupgradeneeded?.();
        if (!fail.holdUpgrade) end("done");
      };
      setTimeout(() => {
        waiting.push(serve);
        next();
      }, 0);
      return request;
    },
    deleteDatabase: (name: string) => {
      const request = new FakeRequest();
      setTimeout(() => {
        databases.delete(name);
        request.onsuccess?.();
      }, 0);
      return request;
    },
  };
  const releaseUpgrade = () => {
    const held = upgrading;
    held?.finish();
    return held !== null;
  };
  return { factory: factory as unknown as IDBFactory, databases, fail, open: () => connections, releaseUpgrade };
}

/**
 * Test support: an in-memory IndexedDB with only what `cacheDatabase.ts` uses (open with an
 * upgrade, deleteDatabase, one transaction over named stores, get/put/delete/getAll/getAllKeys).
 * A transaction's writes land on commit, after its last request; a failed request or a throw in a
 * handler aborts it and drops them. `fail` makes the next calls fail the way a browser does.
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
}

const domError = (name: string) => Object.assign(new Error(`${name} (fake)`), { name });

export interface FakeIndexedDb {
  readonly factory: IDBFactory;
  /** Committed state: database name → store name → key → value. */
  readonly databases: Map<string, Database>;
  /** Failure injection: open fails (`open`), never answers (`hang`), or a put fails (`put`, e.g. QuotaExceededError). */
  readonly fail: { open: string | null; hang: boolean; put: string | null };
}

export function fakeIndexedDb(): FakeIndexedDb {
  const databases = new Map<string, Database>();
  const fail: FakeIndexedDb["fail"] = { open: null, hang: false, put: null };

  const connect = (name: string, database: Database) => {
    let closed = false;
    const connection = {
      get objectStoreNames() {
        return [...database.stores.keys()];
      },
      createObjectStore: (store: string) => void database.stores.set(store, new Map()),
      deleteObjectStore: (store: string) => void database.stores.delete(store),
      close: () => void (closed = true),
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
      setTimeout(() => {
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
        if (database.version < version) {
          request.onupgradeneeded?.();
          database.version = version;
        }
        request.onsuccess?.();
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
  return { factory: factory as unknown as IDBFactory, databases, fail };
}

/**
 * The browser's cache of orchestration snapshots, in IndexedDB: one payload per environment's
 * shell and server config, and per thread, so a reload paints from disk before the socket opens.
 *
 * T3 web keeps its own in apps/web/src/connection/storage.ts; this is the same idea under our
 * own database name, bounded (`CACHE_LIMITS`) with least-recently-used eviction of threads.
 * Every operation succeeds or fails with `CacheDatabaseError`; `environmentCache.ts` reads any
 * failure as "no cache". A database that will not open (private mode, blocked, too slow) stays
 * off for the page's life.
 *
 * A page kept in the back/forward cache (or frozen) while its open of the database was still
 * outstanding held that open, and an upgrade it had begun, for as long as it stayed there: the
 * browser serves every later open of the database, in every page, behind it. So:
 *   - an open is asked only while holding a Web Lock (`OPEN_LOCK`), kept until the browser has
 *     answered it in this page; the next page asks for the lock first, and Chrome evicts a page in
 *     the back/forward cache that holds a lock another page waits for, which drops its open;
 *   - a page put away lets go: an open still upgrading is aborted (one whose upgrade has not
 *     begun is aborted as it begins), its connection is closed (a write whose transaction began
 *     still lands: a close waits for it), and the next call after the page is back opens again.
 */
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export const CACHE_DATABASE_NAME = "openbots:orchestration-cache";
/** Bump when the layout changes: the upgrade drops every store an older layout wrote. */
export const CACHE_DATABASE_VERSION = 1;

/**
 * The cache's bounds. A thread snapshot over `threadBytes` is not kept, and its older copy goes
 * too, so a reopen never paints a stale one; a shell over `shellBytes` likewise. After each save
 * the least recently used threads (saved or opened) go until at most `threads` remain and all
 * entries together fit in `totalBytes`. Sizes count JSON characters (a byte each for ASCII).
 */
export const CACHE_LIMITS = {
  threads: 200,
  totalBytes: 32 * 1024 * 1024,
  threadBytes: 512 * 1024,
  shellBytes: 4 * 1024 * 1024,
  /** A call that hangs this long (a stuck upgrade in another tab, a slow disk) reads as no cache. */
  operationMs: 3_000,
  /**
   * A load gives up sooner: the page's shell waits on it before it asks the server (the client
   * runtime reads the cached shell first), so a load that hangs held the whole page. Seen on a page
   * opened by navigation while the page before, kept in the back/forward cache, still had its own
   * open of this database pending: the new open waited behind it, and every chat page stayed blank
   * for the full 3 s before asking the server. A local disk answers in tens of ms; past this the
   * server is as quick. Only where the server can answer (`load`'s `instead`): with the computer
   * off nothing else comes, so a late answer from the disk is waited for (`operationMs`).
   */
  loadMs: 500,
} as const;

export type CacheLimits = { readonly [K in keyof typeof CACHE_LIMITS]: number };

export type CacheKind = "shell" | "server-config" | "thread";

export class CacheDatabaseError extends Schema.TaggedError<CacheDatabaseError>()("CacheDatabaseError", { detail: Schema.String }) {}
const isCacheDatabaseError = Schema.is(CacheDatabaseError);

export interface CacheDatabase {
  /** Gives up after `loadMs`, but not before `instead` is done: who can answer in its place (at once when not given). */
  readonly load: (environmentId: string, kind: CacheKind, key: string, instead?: Effect.Effect<void>) => Effect.Effect<Option.Option<string>, CacheDatabaseError>;
  /** `current` is asked as the write's transaction starts: false (a clear or a newer save came first) writes nothing. */
  readonly save: (environmentId: string, kind: CacheKind, key: string, payload: string, current?: () => boolean) => Effect.Effect<void, CacheDatabaseError>;
  /** Writes only if `may` says so of the stored payload (undefined: none), asked in the write's own transaction. Whether it wrote. */
  readonly replace: (environmentId: string, kind: CacheKind, key: string, payload: string, may: (stored: string | undefined) => boolean) => Effect.Effect<boolean, CacheDatabaseError>;
  readonly remove: (environmentId: string, kind: CacheKind, key: string) => Effect.Effect<void, CacheDatabaseError>;
  readonly clearEnvironment: (environmentId: string) => Effect.Effect<void, CacheDatabaseError>;
}

const PAYLOAD_STORE = "payload";
const META_STORE = "meta";

/** What eviction reads, kept apart from the payload so a prune never loads a chat. */
export interface CacheMeta {
  readonly bytes: number;
  readonly usedAt: number;
}

const entryKey = (environmentId: string, kind: CacheKind, key: string) => JSON.stringify([environmentId, kind, key]);

function parseKey(raw: IDBValidKey): readonly [environmentId: string, kind: string, key: string] | null {
  if (typeof raw !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length === 3 && parsed.every((part) => typeof part === "string") ? (parsed as [string, string, string]) : null;
  } catch {
    return null;
  }
}

const isMeta = (value: unknown): value is CacheMeta =>
  typeof value === "object" && value !== null && typeof (value as CacheMeta).bytes === "number" && typeof (value as CacheMeta).usedAt === "number";

/**
 * The threads to drop after a save (pure): least recently used first, until the thread count and
 * the total size fit. `keep` (the entry just saved) never goes.
 */
export function planEviction(entries: ReadonlyArray<readonly [key: string, meta: CacheMeta]>, keep: string, limits: Pick<CacheLimits, "threads" | "totalBytes"> = CACHE_LIMITS): ReadonlyArray<string> {
  let total = 0;
  let threads = 0;
  const candidates: Array<readonly [string, CacheMeta]> = [];
  for (const entry of entries) {
    total += entry[1].bytes;
    if (parseKey(entry[0])?.[1] !== "thread") continue;
    threads += 1;
    if (entry[0] !== keep) candidates.push(entry);
  }
  candidates.sort((a, b) => a[1].usedAt - b[1].usedAt);
  const evicted: Array<string> = [];
  for (const [key, meta] of candidates) {
    if (threads <= limits.threads && total <= limits.totalBytes) break;
    evicted.push(key);
    threads -= 1;
    total -= meta.bytes;
  }
  return evicted;
}

const failure = (operation: string, cause: unknown) =>
  new CacheDatabaseError({ detail: `${operation}: ${cause instanceof Error || (typeof DOMException !== "undefined" && cause instanceof DOMException) ? `${cause.name}: ${cause.message}` : String(cause)}` });

interface Stores {
  readonly payload: IDBObjectStore;
  readonly meta: IDBObjectStore;
}

/** One transaction over both stores; `body` issues its requests and returns the result to read once it commits. */
function transact<A>(database: IDBDatabase, mode: IDBTransactionMode, operation: string, body: (stores: Stores) => () => A) {
  return Effect.callback<A, CacheDatabaseError>((resume) => {
    try {
      const transaction = database.transaction([PAYLOAD_STORE, META_STORE], mode);
      const result = body({ payload: transaction.objectStore(PAYLOAD_STORE), meta: transaction.objectStore(META_STORE) });
      // A failed request or commit (quota, a throw in a handler) aborts the whole transaction.
      transaction.onabort = () => resume(Effect.fail(failure(operation, transaction.error ?? "aborted")));
      transaction.oncomplete = () => resume(Effect.succeed(result()));
    } catch (cause) {
      resume(Effect.fail(failure(operation, cause)));
    }
  });
}

/** An open in flight, for the page's put-away: `leave` gives it up (and aborts its upgrade, if under way). */
interface Opening {
  leave: (() => void) | null;
  /** Given up because the page was put away: a reopen may follow, unlike any other failure. */
  left: boolean;
  /** Called once the browser has answered each open this attempt asked (success or error). */
  readonly answered: () => void;
  /** Opens asked and not answered yet. */
  outstanding: number;
}

function openOnce(factory: IDBFactory, opening: Opening) {
  return Effect.callback<IDBDatabase, CacheDatabaseError>((resume) => {
    let settled = false;
    let left = false;
    const settle = (effect: Effect.Effect<IDBDatabase, CacheDatabaseError>) => {
      if (settled) return;
      settled = true;
      resume(effect);
    };
    try {
      const request = factory.open(CACHE_DATABASE_NAME, CACHE_DATABASE_VERSION);
      opening.outstanding += 1;
      let heard = false;
      const hear = () => {
        if (heard) return;
        heard = true;
        opening.outstanding -= 1;
        opening.answered();
      };
      // Its upgrade ends with it (an aborted upgrade leaves the database as it was); one not begun
      // yet is aborted as it begins, and a connection that comes anyway is closed (`onsuccess`).
      const abortUpgrade = () => {
        try {
          request.transaction?.abort();
        } catch {
          // already over
        }
      };
      opening.leave = () => {
        left = true;
        abortUpgrade();
        settle(Effect.fail(new CacheDatabaseError({ detail: "the page was put away" })));
      };
      request.onupgradeneeded = () => {
        if (left) return abortUpgrade();
        const database = request.result;
        for (const name of Array.from(database.objectStoreNames)) database.deleteObjectStore(name);
        database.createObjectStore(PAYLOAD_STORE);
        database.createObjectStore(META_STORE);
      };
      request.onsuccess = () => {
        hear();
        if (settled) request.result.close();
        else settle(Effect.succeed(request.result));
      };
      request.onerror = () => {
        hear();
        settle(Effect.fail(failure("open", request.error ?? "unknown error")));
      };
      // Blocked is no answer: the request stays queued, and may still upgrade and succeed later.
      request.onblocked = () => settle(Effect.fail(failure("open", "blocked by another tab")));
    } catch (cause) {
      settle(Effect.fail(failure("open", cause)));
    }
    // Given up (the call's time ran out): a connection that comes later is closed, never left open.
    return Effect.sync(() => {
      settled = true;
    });
  });
}

function deleteDatabase(factory: IDBFactory) {
  return Effect.callback<void, CacheDatabaseError>((resume) => {
    try {
      const request = factory.deleteDatabase(CACHE_DATABASE_NAME);
      request.onsuccess = () => resume(Effect.void);
      request.onerror = () => resume(Effect.fail(failure("delete", request.error ?? "unknown error")));
      request.onblocked = () => resume(Effect.fail(failure("delete", "blocked by another tab")));
    } catch (cause) {
      resume(Effect.fail(failure("delete", cause)));
    }
  });
}

/** A database a newer build wrote (VersionError) is discarded and opened fresh. */
const open = (factory: IDBFactory, opening: Opening) =>
  openOnce(factory, opening).pipe(
    Effect.catchIf(
      (error) => error.detail.includes("VersionError"),
      () => deleteDatabase(factory).pipe(Effect.andThen(openOnce(factory, opening))),
    ),
  );

/**
 * When the page is put away: `listen(putAway)` calls `putAway` as the page is kept in the
 * back/forward cache (`pagehide` with `persisted`) or frozen (`freeze`), before it stops running.
 */
export interface PageLifecycle {
  readonly listen: (putAway: () => void) => void;
}

/** The Web Lock an open of the cache database is asked under (one origin's pages share it). */
export const OPEN_LOCK = "openbots:orchestration-cache:open";

/**
 * Runs `task` holding `OPEN_LOCK`, the lock released when its promise settles; rejects if the lock
 * is not granted before `signal` aborts (null: a browser without AbortController; the wait then
 * ends only when the lock is granted, and the caller ignores a grant that comes too late).
 */
export type OpenLock = (task: () => Promise<void>, signal: AbortSignal | null) => Promise<void>;

/**
 * The browser's Web Locks (`navigator.locks`: Chrome 69, Firefox 96, Safari 15.4), or null where
 * there are none (the open is then asked without it, as before the lock). Nothing newer than the
 * lock itself is needed: no `AbortSignal.any` or `AbortSignal.timeout` (Safari 17.4 and 16).
 */
export function browserOpenLock(scope: { readonly navigator?: unknown } = globalThis): OpenLock | null {
  const locks = (scope.navigator as { readonly locks?: Pick<LockManager, "request"> } | undefined)?.locks;
  if (typeof locks?.request !== "function") return null;
  return (task, signal) => (signal === null ? locks.request(OPEN_LOCK, task) : locks.request(OPEN_LOCK, { signal }, task));
}

/** The browser's page events (`window`, `document`), or null where there are none (Node, a worker). */
export function browserPageLifecycle(scope: { readonly addEventListener?: unknown; readonly document?: { readonly addEventListener?: unknown } } = globalThis): PageLifecycle | null {
  const page = scope as unknown as Partial<Pick<Window, "addEventListener" | "document">>;
  if (typeof page.addEventListener !== "function" || typeof page.document?.addEventListener !== "function") return null;
  return {
    listen: (putAway) => {
      page.addEventListener!("pagehide", (event) => {
        if ((event as PageTransitionEvent).persisted) putAway();
      });
      page.document!.addEventListener("freeze", putAway);
    },
  };
}

/**
 * `run` (the open) asked holding the lock, which stays held until `held` settles. The wait for the
 * lock gives up after `waitMs` or when `onStop`'s function is called (the page put away): a failed
 * open, as any open that took too long. Anything else that goes wrong ASKING for the lock (a throw,
 * a refusal) asks the open without it, as before the lock: never a cache turned off for the lock.
 */
function underLock(lock: OpenLock, run: () => Promise<IDBDatabase>, held: Promise<void>, waitMs: number, onStop: (stop: () => void) => void): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    let state: "waiting" | "granted" | "given up" | "without" = "waiting";
    const waiting = typeof AbortController === "function" ? new AbortController() : null;
    const giveUp = (detail: string) => {
      if (state !== "waiting") return;
      state = "given up";
      clearTimeout(timer);
      waiting?.abort();
      reject(new CacheDatabaseError({ detail }));
    };
    const timer = setTimeout(() => giveUp(`open: the cache's lock was not granted within ${waitMs} ms`), waitMs);
    onStop(() => giveUp("the page was put away"));
    const without = () => {
      if (state !== "waiting") return;
      state = "without";
      clearTimeout(timer);
      run().then(resolve, reject);
    };
    const task = () => {
      // Granted after the wait was given up (no signal to cancel it): hold nothing, open nothing.
      if (state !== "waiting") return Promise.resolve();
      state = "granted";
      clearTimeout(timer);
      run().then(resolve, reject);
      return held;
    };
    try {
      lock(task, waiting?.signal ?? null).catch(without);
    } catch {
      without();
    }
  });
}

export function makeIndexedDbCacheDatabase(factory: IDBFactory, limits: CacheLimits = CACHE_LIMITS, page: PageLifecycle | null = null, lock: OpenLock | null = null): CacheDatabase {
  const timeout = Duration.millis(limits.operationMs);
  let current: Promise<IDBDatabase> | null = null;
  let disabled = false;
  let lastUsedAt = 0;
  // Strictly increasing within a tab, so two saves in one millisecond keep their order.
  const usedAt = () => (lastUsedAt = Math.max(Date.now(), lastUsedAt + 1));

  // The open in flight (to give up when the page is put away) and the connection it made.
  let inFlight: (Opening & { readonly stopWaiting: () => void }) | null = null;
  let connection: IDBDatabase | null = null;
  page?.listen(() => {
    if (inFlight !== null) inFlight.left = true;
    inFlight?.leave?.();
    inFlight?.stopWaiting();
    inFlight = null;
    // The next call after the page is back finds the connection closed and opens again (InvalidStateError).
    connection?.close();
    connection = null;
  });

  const connect = Effect.suspend(() => {
    if (disabled) return Effect.fail(new CacheDatabaseError({ detail: "the cache database is off" }));
    if (current === null) {
      // The lock is held from before the open is asked until the browser answered every open it
      // asked, not only until this page gave up on it: a page put away with its open outstanding
      // keeps the lock, so the next page's wait for it has Chrome evict this one, open and all.
      let finished = false;
      let release = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      // While the lock is not granted yet: given up when the page is put away or the wait ran out.
      let stopWaiting = () => {};
      const attempt: Opening & { readonly stopWaiting: () => void } = {
        leave: null,
        left: false,
        outstanding: 0,
        answered: () => {
          if (finished && attempt.outstanding === 0) release();
        },
        stopWaiting: () => stopWaiting(),
      };
      inFlight = attempt;
      const run = () =>
        Effect.runPromise(
          open(factory, attempt).pipe(
            Effect.timeout(timeout),
            Effect.tap((database) =>
              Effect.sync(() => {
                if (inFlight === attempt) inFlight = null;
                connection = database;
                database.onversionchange = () => {
                  // Another tab upgrades the layout: let it, and open again on the next call.
                  database.close();
                  if (current === opening) current = null;
                  if (connection === database) connection = null;
                };
                database.onclose = () => {
                  if (current === opening) current = null;
                  if (connection === database) connection = null;
                };
              }),
            ),
          ),
        ).finally(() => {
          finished = true;
          attempt.answered();
        });
      const opening: Promise<IDBDatabase> = lock === null ? run() : underLock(lock, run, held, limits.operationMs, (stop) => (stopWaiting = stop));
      current = opening;
      opening.catch(() => {
        if (inFlight === attempt) inFlight = null;
        // Given up because the page was put away: open again once it is back. Anything else: off.
        if (!attempt.left) disabled = true;
        if (current === opening) current = null;
      });
    }
    const pending = current;
    return Effect.tryPromise({ try: () => pending, catch: (cause) => (isCacheDatabaseError(cause) ? cause : failure("open", cause)) });
  });

  /** A connection the browser closed without telling us fails with InvalidStateError: open again once. */
  const withDatabase = <A>(use: (database: IDBDatabase) => Effect.Effect<A, CacheDatabaseError>) => {
    const attempt = Effect.flatMap(connect, (database) =>
      use(database).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (error.detail.includes("InvalidStateError")) current = null;
          }),
        ),
      ),
    );
    return attempt.pipe(
      Effect.catchIf(
        (error) => error.detail.includes("InvalidStateError"),
        () => attempt,
      ),
      Effect.timeout(timeout),
      Effect.mapError((error) => (isCacheDatabaseError(error) ? error : failure("timeout", error))),
    );
  };

  const prune = (stores: Stores, keep: string) => {
    const keys = stores.meta.getAllKeys();
    const values = stores.meta.getAll();
    values.onsuccess = () => {
      const entries: Array<readonly [string, CacheMeta]> = [];
      keys.result.forEach((key, index) => {
        const meta: unknown = values.result[index];
        if (typeof key === "string" && isMeta(meta)) entries.push([key, meta]);
      });
      for (const key of planEviction(entries, keep, limits)) {
        stores.payload.delete(key);
        stores.meta.delete(key);
      }
    };
  };

  return {
    load: (environmentId, kind, key, instead = Effect.void) =>
      withDatabase((database) =>
        transact(database, kind === "thread" ? "readwrite" : "readonly", "load", (stores) => {
          const id = entryKey(environmentId, kind, key);
          let found: Option.Option<string> = Option.none();
          const request = stores.payload.get(id);
          request.onsuccess = () => {
            const raw: unknown = request.result;
            if (typeof raw !== "string") return;
            found = Option.some(raw);
            // Opening a chat counts as using it.
            if (kind === "thread") stores.meta.put({ bytes: raw.length, usedAt: usedAt() } satisfies CacheMeta, id);
          };
          return () => found;
        }),
      ).pipe(Effect.raceFirst(Effect.sleep(Duration.millis(limits.loadMs)).pipe(Effect.andThen(instead), Effect.andThen(Effect.fail(new CacheDatabaseError({ detail: `load: no answer within ${limits.loadMs} ms` })))))),
    save: (environmentId, kind, key, payload, current = () => true) =>
      withDatabase((database) =>
        transact(database, "readwrite", "save", (stores) => {
          // Checked here, as the transaction opens: a clear issued later runs after this write.
          if (!current()) return () => undefined;
          const id = entryKey(environmentId, kind, key);
          stores.payload.put(payload, id);
          stores.meta.put({ bytes: payload.length, usedAt: usedAt() } satisfies CacheMeta, id);
          prune(stores, id);
          return () => undefined;
        }),
      ),
    replace: (environmentId, kind, key, payload, may) =>
      withDatabase((database) =>
        transact(database, "readwrite", "replace", (stores) => {
          const id = entryKey(environmentId, kind, key);
          let wrote = false;
          const request = stores.payload.get(id);
          request.onsuccess = () => {
            const raw: unknown = request.result;
            if (!may(typeof raw === "string" ? raw : undefined)) return;
            stores.payload.put(payload, id);
            stores.meta.put({ bytes: payload.length, usedAt: usedAt() } satisfies CacheMeta, id);
            prune(stores, id);
            wrote = true;
          };
          return () => wrote;
        }),
      ),
    remove: (environmentId, kind, key) =>
      withDatabase((database) =>
        transact(database, "readwrite", "remove", (stores) => {
          const id = entryKey(environmentId, kind, key);
          stores.payload.delete(id);
          stores.meta.delete(id);
          return () => undefined;
        }),
      ),
    clearEnvironment: (environmentId) =>
      withDatabase((database) =>
        transact(database, "readwrite", "clear", (stores) => {
          for (const store of [stores.payload, stores.meta]) {
            const keys = store.getAllKeys();
            keys.onsuccess = () => {
              for (const key of keys.result) if (parseKey(key)?.[0] === environmentId) store.delete(key);
            };
          }
          return () => undefined;
        }),
      ),
  };
}

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { EnvironmentSupervisor } from "@t3tools/client-runtime/connection";
import { applyOrchestrationV2ProjectionEvent } from "@t3tools/client-runtime/state/orchestration-v2-projection";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { OrchestrationV2ThreadStreamItem, type OrchestrationV2ShellSnapshot, type OrchestrationV2ThreadDetailSnapshot, type OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { type ServerConfig } from "@t3tools/contracts/server";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { describe, expect, it } from "vite-plus/test";

import { browserOpenLock, browserPageLifecycle, CACHE_DATABASE_NAME, OPEN_LOCK, type OpenLock, CACHE_DATABASE_VERSION, CACHE_LIMITS, makeIndexedDbCacheDatabase, planEviction, type CacheLimits, type PageLifecycle } from "./cacheDatabase.ts";
import { toThreadChatView } from "./chatView.ts";
import { makeEnvironmentCache } from "./environmentCache.ts";
import { fakeIndexedDb, type FakeIndexedDb } from "./indexedDbFake.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const recording = JSON.parse(fs.readFileSync(path.join(here, "testdata", "fake-approvals.json"), "utf8")) as { stream: ReadonlyArray<unknown> };
const decodeItem = Schema.decodeUnknownSync(Schema.toCodecJson(OrchestrationV2ThreadStreamItem));

/** The recording replayed to its first open approval card (a real projection, runtime requests and all). */
function waitingProjection(): OrchestrationV2ThreadProjection {
  let projection: OrchestrationV2ThreadProjection | null = null;
  for (const raw of recording.stream) {
    const item = decodeItem(raw);
    if (item.kind === "snapshot") projection = item.projection;
    else if (item.kind === "event") projection = applyOrchestrationV2ProjectionEvent(projection, item.event);
    if (projection !== null && toThreadChatView(projection).pending.approvals.length > 0) return projection;
  }
  throw new Error("no open card in the recording");
}

const waiting = waitingProjection();
const envA = EnvironmentId.make("env-a");
const envB = EnvironmentId.make("env-b");
const detail = (projection: OrchestrationV2ThreadProjection, sequence = 42): OrchestrationV2ThreadDetailSnapshot => ({
  snapshotSequence: sequence,
  projection,
  historyCursor: null,
  hasMoreHistory: false,
});
/** A thread with no items, under its own id (the compact format checks every item's thread). */
const emptyThread = (id: string, title = id) =>
  detail({
    ...waiting,
    thread: { ...waiting.thread, id: ThreadId.make(id), title, lineage: { ...waiting.thread.lineage, rootThreadId: ThreadId.make(id) } },
    turnItems: [],
    visibleTurnItems: [],
    messages: [],
    runtimeRequests: [],
  });

const shell: OrchestrationV2ShellSnapshot = {
  schemaVersion: 1,
  snapshotSequence: 9,
  projects: [],
  threads: [],
  archivedThreads: [],
};
const origin = { serverVersion: "0.0.0-test", databaseMigration: 3, omitIdleSubagents: true, omitOlderSettled: true, snapshotAt: 1_700_000_000_000 };
const serverConfig: ServerConfig = {
  environment: { environmentId: envA, label: "Test", platform: { os: "linux", arch: "x64" }, serverVersion: "0.0.0-test", capabilities: { repositoryIdentity: true, connectionProbe: true } },
  auth: { policy: "loopback-browser", bootstrapMethods: ["one-time-token"], sessionMethods: ["bearer-access-token"], sessionCookieName: "t3_session" },
  cwd: "/tmp/workspace",
  keybindingsConfigPath: "/tmp/workspace/keybindings.json",
  keybindings: [],
  issues: [],
  providers: [],
  availableEditors: [],
  observability: { logsDirectoryPath: "/tmp/logs", localTracingEnabled: false, otlpTracesEnabled: false, otlpMetricsEnabled: false, otlpLogsEnabled: false },
  settings: DEFAULT_SERVER_SETTINGS,
};

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);
/** A cache over `idb` as a page would open it; a second call on the same fake is the next page load. */
const open = (idb: FakeIndexedDb, limits: Partial<CacheLimits> = {}, page: PageLifecycle | null = null, lock: OpenLock | null = null) => {
  const all = { ...CACHE_LIMITS, ...limits };
  return makeEnvironmentCache(makeIndexedDbCacheDatabase(idb.factory, all, page, lock), all);
};
/** One origin's Web Lock, as the browser grants it: one holder at a time, the rest in order. */
const webLock = () => {
  let holder = false;
  const queue: Array<() => void> = [];
  const lock: OpenLock = (task, signal) =>
    new Promise<void>((resolve, reject) => {
      const grant = () => {
        holder = true;
        void task().finally(() => {
          holder = false;
          resolve();
          queue.shift()?.();
        });
      };
      if (!holder) return grant();
      queue.push(grant);
      signal?.addEventListener("abort", () => {
        const at = queue.indexOf(grant);
        if (at >= 0) queue.splice(at, 1);
        reject(signal.reason);
      });
    });
  return { lock, held: () => holder };
};
/** A page whose put-away (kept in the back/forward cache, or frozen) the test calls. */
const page = () => {
  let putAway: (() => void) | null = null;
  return { lifecycle: { listen: (fn: () => void) => void (putAway = fn) } satisfies PageLifecycle, putAway: () => putAway?.() };
};
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const committed = (idb: FakeIndexedDb) => idb.databases.get(CACHE_DATABASE_NAME)?.stores.get("payload") ?? new Map<string, unknown>();
const threadIds = async (store: ReturnType<typeof open>, env: EnvironmentId, ids: ReadonlyArray<string>) => {
  const found: Array<string> = [];
  for (const id of ids) if (Option.isSome(await run(store.loadThread(env, ThreadId.make(id))))) found.push(id);
  return found;
};

describe("the cache behind the host's rule (signed out, or too long unconfirmed)", () => {
  it("while the host says no: a load finds nothing and deletes what is there; a save writes nothing", async () => {
    const idb = fakeIndexedDb();
    const kept = open(idb);
    await run(kept.saveShell(envA, shell, origin));
    await run(kept.saveThread(envA, detail(waiting)));
    await run(kept.saveServerConfig(envA, serverConfig));
    expect(committed(idb).size).toBe(3);

    let allowed = false;
    const gated = makeEnvironmentCache(makeIndexedDbCacheDatabase(idb.factory, CACHE_LIMITS), CACHE_LIMITS, () => allowed);
    expect(Option.isNone(await run(gated.loadThread(envA, waiting.thread.id)))).toBe(true);
    // The first read under "no" emptied the server's rows: nothing of it is on disk any more.
    expect(committed(idb).size).toBe(0);
    expect(Option.isNone(await run(gated.loadShell(envA)))).toBe(true);
    expect(Option.isNone(await run(gated.loadServerConfig(envA)))).toBe(true);
    await run(gated.saveShell(envA, shell, origin));
    await run(gated.saveThread(envA, detail(waiting)));
    await run(gated.saveServerConfig(envA, serverConfig));
    expect(committed(idb).size).toBe(0);

    // The server accepts this browser again: it keeps again.
    allowed = true;
    await run(gated.saveThread(envA, detail(waiting)));
    expect(Option.isSome(await run(gated.loadThread(envA, waiting.thread.id)))).toBe(true);
  });

  it("asks per server: one signed-out server's rows go, another's stay", async () => {
    const idb = fakeIndexedDb();
    const kept = open(idb);
    await run(kept.saveServerConfig(envA, serverConfig));
    await run(kept.saveServerConfig(envB, { ...serverConfig, environment: { ...serverConfig.environment, environmentId: envB } }));
    const gated = makeEnvironmentCache(makeIndexedDbCacheDatabase(idb.factory, CACHE_LIMITS), CACHE_LIMITS, (environmentId) => environmentId !== envA);
    expect(Option.isNone(await run(gated.loadServerConfig(envA)))).toBe(true);
    expect(Option.isSome(await run(gated.loadServerConfig(envB)))).toBe(true);
    expect(committed(idb).size).toBe(1);
  });
});

describe("the IndexedDB orchestration cache", () => {
  it("brings back the shell, a thread and the server config on the next load", async () => {
    const idb = fakeIndexedDb();
    const first = open(idb);
    const thread = detail(waiting);
    await run(first.saveShell(envA, shell, origin));
    await run(first.saveThread(envA, thread));
    await run(first.saveServerConfig(envA, serverConfig));

    const next = open(idb);
    expect(Option.getOrNull(await run(next.loadShell(envA)))).toEqual({ ...shell, origin });
    const restored = Option.getOrNull(await run(next.loadThread(envA, waiting.thread.id)));
    // The cursor a reconnect resumes from, and the chat as it was.
    expect(restored?.snapshotSequence).toBe(42);
    expect(restored?.projection).toEqual(waiting);
    expect(Option.getOrNull(await run(next.loadServerConfig(envA)))).toEqual(serverConfig);
    // Another environment's ids find nothing.
    expect(Option.isNone(await run(next.loadShell(envB)))).toBe(true);
    expect(Option.isNone(await run(next.loadThread(envB, waiting.thread.id)))).toBe(true);
  });

  it("drops a corrupt record and reads it as no cache", async () => {
    const idb = fakeIndexedDb();
    const store = open(idb);
    await run(store.saveThread(envA, detail(waiting)));
    await run(store.saveShell(envA, shell));
    const payload = committed(idb);
    for (const key of payload.keys()) payload.set(key, "{ not json");
    expect(Option.isNone(await run(store.loadThread(envA, waiting.thread.id)))).toBe(true);
    expect(Option.isNone(await run(store.loadShell(envA)))).toBe(true);
    expect(committed(idb).size).toBe(0);
  });

  it("keeps no thread over the per-thread cap, and drops its older copy", async () => {
    const idb = fakeIndexedDb();
    const small = emptyThread("t-small");
    const scratch = fakeIndexedDb();
    await run(open(scratch).saveThread(envA, small));
    const smallSize = String([...committed(scratch).values()][0]).length;
    const store = open(idb, { threadBytes: smallSize + 1_000 });
    await run(store.saveThread(envA, small));
    expect(await threadIds(store, envA, ["t-small"])).toEqual(["t-small"]);
    // The same thread grown past the cap: not saved, and the stale copy is gone.
    const big = detail({ ...small.projection, thread: { ...small.projection.thread, title: "x".repeat(2_000) } });
    await run(store.saveThread(envA, big));
    expect(await threadIds(store, envA, ["t-small"])).toEqual([]);
  });

  it("evicts the least recently used threads past the thread count", async () => {
    const idb = fakeIndexedDb();
    const store = open(idb, { threads: 2 });
    await run(store.saveThread(envA, emptyThread("t1")));
    await run(store.saveThread(envA, emptyThread("t2")));
    // Opening t1 counts as using it, so t2 is now the oldest.
    expect(Option.isSome(await run(store.loadThread(envA, ThreadId.make("t1"))))).toBe(true);
    await run(store.saveThread(envA, emptyThread("t3")));
    expect(await threadIds(store, envA, ["t1", "t2", "t3"])).toEqual(["t1", "t3"]);
    // The shell is not a thread: it never counts toward, or goes by, the thread cap.
    await run(store.saveShell(envA, shell));
    await run(store.saveThread(envA, emptyThread("t4")));
    expect(await threadIds(store, envA, ["t1", "t3", "t4"])).toEqual(["t3", "t4"]);
    expect(Option.isSome(await run(store.loadShell(envA)))).toBe(true);
  });

  it("evicts threads until everything fits the total size", async () => {
    const idb = fakeIndexedDb();
    const scratch = fakeIndexedDb();
    await run(open(scratch).saveThread(envA, emptyThread("t1")));
    const one = String([...committed(scratch).values()][0]).length;
    // Room for about two and a half threads.
    const store = open(idb, { totalBytes: Math.floor(one * 2.5) });
    for (const id of ["t1", "t2", "t3", "t4"]) await run(store.saveThread(envA, emptyThread(id)));
    expect(await threadIds(store, envA, ["t1", "t2", "t3", "t4"])).toEqual(["t3", "t4"]);
  });

  it("plans eviction oldest first and never drops the entry just saved", () => {
    const thread = (id: string) => JSON.stringify(["env", "thread", id]);
    const shellKey = JSON.stringify(["env", "shell", "snapshot"]);
    const entries = [
      [thread("a"), { bytes: 10, usedAt: 1 }],
      [thread("b"), { bytes: 10, usedAt: 3 }],
      [thread("c"), { bytes: 10, usedAt: 2 }],
      [shellKey, { bytes: 50, usedAt: 0 }],
    ] as const;
    expect(planEviction(entries, thread("a"), { threads: 2, totalBytes: 1_000 })).toEqual([thread("c")]);
    expect(planEviction(entries, thread("b"), { threads: 10, totalBytes: 70 })).toEqual([thread("a")]);
    expect(planEviction(entries, thread("b"), { threads: 10, totalBytes: 1 })).toEqual([thread("a"), thread("c")]);
  });

  it("clears one environment and leaves the others", async () => {
    const idb = fakeIndexedDb();
    const store = open(idb);
    for (const env of [envA, envB]) {
      await run(store.saveShell(env, shell));
      await run(store.saveThread(env, emptyThread("t1")));
      await run(store.saveServerConfig(env, serverConfig));
    }
    await run(store.clear(envA));
    expect(Option.isNone(await run(store.loadShell(envA)))).toBe(true);
    expect(Option.isNone(await run(store.loadThread(envA, ThreadId.make("t1"))))).toBe(true);
    expect(Option.isNone(await run(store.loadServerConfig(envA)))).toBe(true);
    expect(Option.isSome(await run(store.loadShell(envB)))).toBe(true);
    const left = [...committed(idb).keys()].map((key) => (JSON.parse(key) as [string])[0]);
    expect(left).toHaveLength(3);
    expect(new Set(left)).toEqual(new Set(["env-b"]));
    await run(store.clear(envB));
    expect(committed(idb).size).toBe(0);
    expect(idb.databases.get(CACHE_DATABASE_NAME)?.stores.get("meta")?.size).toBe(0);
  });

  it("a save that began before a clear writes nothing (a removed server's last flush)", async () => {
    const idb = fakeIndexedDb();
    const store = open(idb);
    const saves = [run(store.saveThread(envA, detail(waiting))), run(store.saveShell(envA, shell)), run(store.saveServerConfig(envA, serverConfig))];
    await run(store.clear(envA));
    await Promise.all(saves);
    expect(committed(idb).size).toBe(0);
    // A save after the clear (the same server paired again) is kept.
    await run(store.saveShell(envA, shell));
    expect(Option.isSome(await run(store.loadShell(envA)))).toBe(true);
  });

  it("reads every failure as no cache and never fails", async () => {
    // Private mode, a denied origin: the database does not open.
    const denied = fakeIndexedDb();
    denied.fail.open = "SecurityError";
    const off = open(denied);
    await run(off.saveShell(envA, shell));
    expect(Option.isNone(await run(off.loadShell(envA)))).toBe(true);
    expect(Option.isNone(await run(off.loadThread(envA, waiting.thread.id)))).toBe(true);
    await run(off.clear(envA));

    // A database that never answers (an upgrade blocked in another tab): no cache after the timeout.
    const stuck = fakeIndexedDb();
    stuck.fail.hang = true;
    expect(Option.isNone(await run(open(stuck, { operationMs: 30 }).loadShell(envA)))).toBe(true);

    // A load gives up at loadMs, not at the 3 s every other call gets: the page's shell waits on it
    // before it asks the server (an open stuck behind a page in the back/forward cache held every
    // chat page blank for 3 s).
    const behind = fakeIndexedDb();
    behind.fail.hang = true;
    const started = Date.now();
    expect(Option.isNone(await run(open(behind, { operationMs: 3_000, loadMs: 40 }).loadShell(envA)))).toBe(true);
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(CACHE_LIMITS.loadMs).toBeLessThanOrEqual(500);

    // The disk is full: the save is dropped and what was there stays.
    const full = fakeIndexedDb();
    const store = open(full);
    await run(store.saveThread(envA, emptyThread("t1", "kept")));
    full.fail.put = "QuotaExceededError";
    await run(store.saveThread(envA, emptyThread("t1", "lost")));
    full.fail.put = null;
    expect(Option.getOrNull(await run(store.loadThread(envA, ThreadId.make("t1"))))?.projection.thread.title).toBe("kept");
  });

  it("discards a database from another layout version", async () => {
    // A newer build's database (higher version): deleted, then opened fresh.
    const newer = fakeIndexedDb();
    newer.databases.set(CACHE_DATABASE_NAME, { version: CACHE_DATABASE_VERSION + 1, stores: new Map([["payload", new Map([["x", "y"]])]]) });
    const store = open(newer);
    await run(store.saveShell(envA, shell));
    expect(Option.isSome(await run(store.loadShell(envA)))).toBe(true);
    expect(newer.databases.get(CACHE_DATABASE_NAME)?.version).toBe(CACHE_DATABASE_VERSION);
    expect(committed(newer).has("x")).toBe(false);

    // An older layout: its stores are dropped by the upgrade.
    const older = fakeIndexedDb();
    older.databases.set(CACHE_DATABASE_NAME, { version: 0, stores: new Map([["old-store", new Map([["k", "v"]])]]) });
    await run(open(older).saveShell(envA, shell));
    expect([...(older.databases.get(CACHE_DATABASE_NAME)?.stores.keys() ?? [])].toSorted()).toEqual(["meta", "payload"]);
  });
});

describe("a load the disk answers late", () => {
  const limits = { operationMs: 3_000, loadMs: 40 };
  /** A disk with a chat and a shell on it, whose next open answers only when told. */
  const slowDisk = async () => {
    const idb = fakeIndexedDb();
    await run(open(idb).saveThread(envA, emptyThread("t1", "kept")));
    await run(open(idb).saveShell(envA, shell));
    let answer = () => {};
    const later = new Promise<void>((resolve) => (answer = resolve));
    const factory = {
      ...idb.factory,
      open: (...args: Parameters<IDBFactory["open"]>) => {
        const request = idb.factory.open(...args);
        let handler: IDBOpenDBRequest["onsuccess"] = null;
        Object.defineProperty(request, "onsuccess", { get: () => (event: Event) => void later.then(() => handler?.call(request, event)), set: (next: typeof handler) => void (handler = next) });
        return request;
      },
    } as IDBFactory;
    return { idb, factory, answer };
  };
  /** That server's own scope, as the client runtime loads in it: no socket yet, until `connect`. */
  const server = async () => {
    const session = await run(SubscriptionRef.make(Option.none<unknown>()));
    const openingSession = await run(SubscriptionRef.make(Option.none<unknown>()));
    const inScope = <A, E>(effect: Effect.Effect<A, E>) => run(Effect.provideService(effect, EnvironmentSupervisor.EnvironmentSupervisor, { session, openingSession } as never));
    return { inScope, connect: () => run(SubscriptionRef.set(openingSession, Option.some({}))) };
  };
  const cacheOver = (factory: IDBFactory, mayKeep?: () => boolean) => {
    const all = { ...CACHE_LIMITS, ...limits };
    return makeEnvironmentCache(makeIndexedDbCacheDatabase(factory, all), all, mayKeep);
  };
  const t1 = ThreadId.make("t1");

  it("is still found while the server is out of reach: nobody else will answer", async () => {
    const disk = await slowDisk();
    const store = cacheOver(disk.factory);
    const { inScope } = await server();
    const chat = inScope(store.loadThread(envA, t1));
    const roster = inScope(store.loadShell(envA));
    await tick(150);
    disk.answer();
    expect(Option.getOrNull(await chat)?.projection.thread.title).toBe("kept");
    expect(Option.isSome(await roster)).toBe(true);
    // Read together, neither load takes the other's copy for cleared and deletes it.
    expect(committed(disk.idb).size).toBe(2);
  });

  it("finds nothing once the server can answer, so it never covers what came from there", async () => {
    const disk = await slowDisk();
    const store = cacheOver(disk.factory);
    const { inScope, connect } = await server();
    let done = false;
    const chat = inScope(store.loadThread(envA, t1)).finally(() => (done = true));
    await tick(120);
    expect(done).toBe(false);
    await connect();
    expect(Option.isNone(await chat)).toBe(true);
    disk.answer();
    await tick(20);
    // The next chat opened has the disk again.
    expect(Option.isSome(await inScope(store.loadThread(envA, t1)))).toBe(true);
  });

  it("with the server already reachable gives up at loadMs, as ever", async () => {
    const disk = await slowDisk();
    const { inScope, connect } = await server();
    await connect();
    const started = Date.now();
    expect(Option.isNone(await inScope(cacheOver(disk.factory).loadThread(envA, t1)))).toBe(true);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it("shows nothing to a browser signed out, or a server removed, while it waited, and deletes it", async () => {
    for (const how of ["signed out", "removed"] as const) {
      const disk = await slowDisk();
      let keep = true;
      const store = cacheOver(disk.factory, () => keep);
      const { inScope } = await server();
      const chat = inScope(store.loadThread(envA, t1));
      await tick(80);
      const cleared = how === "signed out" ? void (keep = false) : run(store.clear(envA));
      disk.answer();
      expect(Option.isNone(await chat), how).toBe(true);
      await cleared;
      expect(committed(disk.idb).size, how).toBe(0);
    }
  });
});

describe("a page put away (back/forward cache, frozen) lets go of the cache database", () => {
  // A load that waits past this has waited behind the held upgrade (its own bound is 2 s here).
  const slowLoad = { operationMs: 3_000, loadMs: 2_000 };

  it("an open still upgrading the database is aborted, so the next page's open is not held behind it", async () => {
    const idb = fakeIndexedDb();
    idb.fail.holdUpgrade = true;
    const first = page();
    const before = open(idb, slowLoad, first.lifecycle);
    const pending = run(before.loadShell(envA));
    await tick(5);
    // Kept in the back/forward cache with its upgrade under way (a frozen page holds it for good).
    first.putAway();
    idb.fail.holdUpgrade = false;
    expect(Option.isNone(await pending)).toBe(true);
    const next = open(idb, slowLoad);
    const started = Date.now();
    await run(next.saveShell(envA, shell));
    expect(Option.isSome(await run(next.loadShell(envA)))).toBe(true);
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(idb.releaseUpgrade()).toBe(false);
    // The page put away is shown again (Back): its cache was not turned off.
    expect(Option.isSome(await run(before.loadShell(envA)))).toBe(true);
  });

  it("an open put away before its upgrade began aborts the upgrade as it begins, and a connection that comes anyway is closed", async () => {
    const idb = fakeIndexedDb();
    const first = page();
    const before = open(idb, slowLoad, first.lifecycle);
    const pending = run(before.loadShell(envA));
    // Put away in the same task: the browser has not begun the open yet.
    first.putAway();
    expect(Option.isNone(await pending)).toBe(true);
    await tick(5);
    expect(idb.open()).toBe(0);
    expect(idb.databases.has(CACHE_DATABASE_NAME)).toBe(false);
    // An open that needs no upgrade answers anyway: closed at once.
    await run(open(idb).saveShell(envA, shell));
    const again = page();
    const later = open(idb, slowLoad, again.lifecycle);
    const opened = idb.open();
    const answer = run(later.loadShell(envA));
    again.putAway();
    await answer;
    await tick(5);
    expect(idb.open()).toBe(opened);
  });

  it("closes its connection, and opens again when the page is back: the cache keeps working", async () => {
    const idb = fakeIndexedDb();
    const tab = page();
    const store = open(idb, {}, tab.lifecycle);
    await run(store.saveShell(envA, shell));
    expect(idb.open()).toBe(1);
    tab.putAway();
    expect(idb.open()).toBe(0);
    // Shown again (Back): the next call opens the database again; it was not turned off.
    expect(Option.isSome(await run(store.loadShell(envA)))).toBe(true);
    expect(idb.open()).toBe(1);
  });

  it("a write under way as the page is put away still lands, and the cache reads after", async () => {
    const idb = fakeIndexedDb();
    const tab = page();
    const store = open(idb, {}, tab.lifecycle);
    await run(store.saveThread(envA, emptyThread("t1", "before")));
    const writing = run(store.saveThread(envA, emptyThread("t1", "after")));
    await Promise.resolve();
    tab.putAway();
    await writing;
    expect(Option.getOrNull(await run(open(idb).loadThread(envA, ThreadId.make("t1"))))?.projection.thread.title).toBe("after");
    // A write cut off (its transaction aborted: the tab discarded, the disk full) leaves the copy before it.
    idb.fail.put = "AbortError";
    await run(store.saveThread(envA, emptyThread("t1", "cut off")));
    idb.fail.put = null;
    expect(Option.getOrNull(await run(open(idb).loadThread(envA, ThreadId.make("t1"))))?.projection.thread.title).toBe("after");
  });

  it("an open whose time ran out closes the connection that comes later", async () => {
    const idb = fakeIndexedDb();
    idb.fail.holdUpgrade = true;
    expect(Option.isNone(await run(open(idb, { operationMs: 30, loadMs: 30 }).loadShell(envA)))).toBe(true);
    expect(idb.releaseUpgrade()).toBe(true);
    await tick(5);
    expect(idb.open()).toBe(0);
  });

  it("reads the browser's page events: kept in the back/forward cache or frozen, never a page that unloads", () => {
    const listeners = new Map<string, (event: unknown) => void>();
    const target = (prefix: string) => ({ addEventListener: (type: string, fn: (event: unknown) => void) => void listeners.set(`${prefix}${type}`, fn) });
    const lifecycle = browserPageLifecycle({ ...target(""), document: target("document:") });
    let calls = 0;
    lifecycle?.listen(() => (calls += 1));
    listeners.get("pagehide")?.({ persisted: false });
    expect(calls).toBe(0);
    listeners.get("pagehide")?.({ persisted: true });
    listeners.get("document:freeze")?.({});
    expect(calls).toBe(2);
    expect(browserPageLifecycle({})).toBeNull();
  });

  it("asks an open only under the lock, and keeps the lock until the browser answered it, even once the page gave up", async () => {
    // Chrome evicts a page kept in the back/forward cache that holds a lock another page waits for;
    // the lock is what lets the next page past an open the browser never answered.
    const idb = fakeIndexedDb();
    idb.fail.holdUpgrade = true;
    const shared = webLock();
    const first = page();
    const pending = run(open(idb, slowLoad, first.lifecycle, shared.lock).loadShell(envA));
    await tick(5);
    expect(shared.held()).toBe(true);
    first.putAway();
    expect(Option.isNone(await pending)).toBe(true);
    // Aborted: the browser answers it, and the lock goes.
    await tick(5);
    expect(shared.held()).toBe(false);

    // An open the browser has not answered (a page frozen before its upgrade began) keeps it.
    const stuck = fakeIndexedDb();
    stuck.fail.hang = true;
    const other = webLock();
    const frozen = page();
    const waiting = run(open(stuck, slowLoad, frozen.lifecycle, other.lock).loadShell(envA));
    await tick(5);
    frozen.putAway();
    expect(Option.isNone(await waiting)).toBe(true);
    await tick(5);
    expect(other.held()).toBe(true);
    // The next page asks nothing of the database before the lock is its: its wait is bounded.
    let asked = 0;
    const counted = { ...stuck, factory: { open: (...args: [string, number]) => ((asked += 1), stuck.factory.open(...args)), deleteDatabase: stuck.factory.deleteDatabase } as unknown as IDBFactory };
    const started = Date.now();
    expect(Option.isNone(await run(open(counted, { operationMs: 50, loadMs: 2_000 }, null, other.lock).loadShell(envA)))).toBe(true);
    expect(asked).toBe(0);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it("a page put away while it waits for the lock stops waiting, and asks nothing of the database", async () => {
    const idb = fakeIndexedDb();
    const shared = webLock();
    let free = () => {};
    void shared.lock(() => new Promise<void>((resolve) => (free = resolve)), new AbortController().signal);
    let asked = 0;
    const counted = { ...idb, factory: { open: (...args: [string, number]) => ((asked += 1), idb.factory.open(...args)), deleteDatabase: idb.factory.deleteDatabase } as unknown as IDBFactory };
    const tab = page();
    const waiting = run(open(counted, slowLoad, tab.lifecycle, shared.lock).loadShell(envA));
    await tick(5);
    tab.putAway();
    expect(Option.isNone(await waiting)).toBe(true);
    free();
    await tick(5);
    expect(asked).toBe(0);
    expect(shared.held()).toBe(false);
  });

  it("a blocked open is no answer: the lock stays while the request is still queued", async () => {
    // Another tab holds an older layout open: the browser says blocked and keeps the request.
    const request: { onblocked: (() => void) | null; onsuccess: unknown; onerror: unknown; onupgradeneeded: unknown; transaction: null } = { onblocked: null, onsuccess: null, onerror: null, onupgradeneeded: null, transaction: null };
    const factory = { open: () => (setTimeout(() => request.onblocked?.(), 0), request), deleteDatabase: () => ({}) } as unknown as IDBFactory;
    const shared = webLock();
    const cache = makeEnvironmentCache(makeIndexedDbCacheDatabase(factory, { ...CACHE_LIMITS, ...slowLoad }, null, shared.lock));
    expect(Option.isNone(await run(cache.loadShell(envA)))).toBe(true);
    await tick(5);
    expect(shared.held()).toBe(true);
  });

  it("needs nothing newer than the lock: with Web Locks but no AbortSignal.any or AbortSignal.timeout (Safari 15.4 to 17.3) the cache opens and reads", async () => {
    const signal = AbortSignal as unknown as Record<string, unknown>;
    const saved = { any: signal.any, timeout: signal.timeout };
    delete signal.any;
    delete signal.timeout;
    try {
      const asked: Array<string> = [];
      const locks = webLock();
      const navigator = { locks: { request: (name: string, ...rest: Array<unknown>) => (asked.push(name), locks.lock(rest.at(-1) as () => Promise<void>, (rest.length > 1 ? (rest[0] as { signal: AbortSignal }).signal : null) ?? new AbortController().signal)) } };
      const idb = fakeIndexedDb();
      const store = open(idb, {}, null, browserOpenLock({ navigator }));
      await run(store.saveShell(envA, shell));
      expect(Option.isSome(await run(store.loadShell(envA)))).toBe(true);
      expect(asked).toEqual([OPEN_LOCK]);
    } finally {
      Object.assign(signal, saved);
    }
  });

  it("anything that goes wrong asking for the lock opens without it, never turning the cache off", async () => {
    const throwing: OpenLock = () => {
      throw new TypeError("locks.request is not supported here");
    };
    const refusing: OpenLock = () => Promise.reject(new DOMException("the lock manager is gone", "InvalidStateError"));
    for (const lock of [throwing, refusing]) {
      const idb = fakeIndexedDb();
      const store = open(idb, {}, null, lock);
      await run(store.saveShell(envA, shell));
      expect(Option.isSome(await run(store.loadShell(envA)))).toBe(true);
    }
  });

  it("without AbortController the wait still ends at operationMs, and a grant that comes after opens nothing", async () => {
    const saved = globalThis.AbortController;
    const shared = webLock();
    let free = () => {};
    void shared.lock(() => new Promise<void>((resolve) => (free = resolve)), new AbortController().signal);
    // The browser's lock without a signal: it waits until granted.
    const never = new AbortController().signal;
    const unsignalled: OpenLock = (task) => shared.lock(task, never);
    let asked = 0;
    const idb = fakeIndexedDb();
    const counted = { ...idb, factory: { open: (...args: [string, number]) => ((asked += 1), idb.factory.open(...args)), deleteDatabase: idb.factory.deleteDatabase } as unknown as IDBFactory };
    (globalThis as { AbortController?: unknown }).AbortController = undefined;
    try {
      const started = Date.now();
      expect(Option.isNone(await run(open(counted, { operationMs: 50, loadMs: 2_000 }, null, unsignalled).loadShell(envA)))).toBe(true);
      expect(Date.now() - started).toBeLessThan(1_000);
      // A lock that is free is granted, and the cache works, with no AbortController at all.
      const free_ = webLock();
      const store = open(fakeIndexedDb(), {}, null, (task) => free_.lock(task, never));
      await run(store.saveShell(envA, shell));
      expect(Option.isSome(await run(store.loadShell(envA)))).toBe(true);
    } finally {
      globalThis.AbortController = saved;
    }
    free();
    await tick(5);
    expect(asked).toBe(0);
    expect(shared.held()).toBe(false);
  });

  it("names the browser's Web Locks, or none where there are none", async () => {
    const asked: Array<string> = [];
    // As a browser does: an options object whose signal is not an AbortSignal is a TypeError.
    const request = (name: string, ...rest: Array<unknown>) => {
      if (rest.length > 1 && !((rest[0] as { signal?: unknown }).signal instanceof AbortSignal)) throw new TypeError("signal is not an AbortSignal");
      asked.push(name);
      return (rest.at(-1) as () => Promise<void>)();
    };
    const lock = browserOpenLock({ navigator: { locks: { request } } });
    await lock?.(async () => {}, new AbortController().signal);
    await lock?.(async () => {}, null);
    expect(asked).toEqual([OPEN_LOCK, OPEN_LOCK]);
    expect(browserOpenLock({ navigator: {} })).toBeNull();
    expect(browserOpenLock({})).toBeNull();
  });
});

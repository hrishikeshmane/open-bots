import type { ControlResult } from "@open-bots/bot-kit/control";
import type { CommandResult, EnvironmentId } from "@open-bots/t3-adapter";
import { describe, expect, it, vi } from "vite-plus/test";

import { beginCreate, CREATE_NOTES_KEY, createsInProgress, cutCreateTitle, readCreateNotes, settleCutCreates, type CreateNote, type SettleDeps } from "./cutCreates";

const env = "env-1" as EnvironmentId;
const NOW = Date.parse("2026-12-14T10:00:00.000Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();

function memoryStorage(initial: ReadonlyArray<CreateNote> = []) {
  const items = new Map<string, string>();
  if (initial.length > 0) items.set(CREATE_NOTES_KEY, JSON.stringify(initial));
  return { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), removeItem: (key: string) => void items.delete(key), items };
}

/** Web Locks as far as cutCreates uses them: an exclusive lock per name, shared by every "tab" given it. */
function fakeLocks() {
  const held = new Set<string>();
  const request = (name: string, ...rest: Array<unknown>) => {
    const callback = rest.at(-1) as (lock: { name: string } | null) => unknown;
    const ifAvailable = rest.length === 2 && (rest[0] as { ifAvailable?: boolean }).ifAvailable === true;
    if (held.has(name)) return ifAvailable ? Promise.resolve(callback(null)) : new Promise(() => undefined);
    held.add(name);
    return Promise.resolve(callback({ name })).finally(() => held.delete(name));
  };
  return { locks: { request } as unknown as LockManager, held };
}

const note = (overrides: Partial<CreateNote> = {}): CreateNote => ({ environmentId: env, slug: "travel-planner", name: "Travel Planner", startedAt: ago(2_000), ...overrides });

function fakeDeps(options: { storage: ReturnType<typeof memoryStorage>; locks?: LockManager | null; fail?: { remove?: string; folder?: string } }) {
  const log: Array<string> = [];
  const ok = <A>(value: A): ControlResult<A> => ({ ok: true, value, etag: null });
  const deps: SettleDeps = {
    control: {
      removeBotFolder: async (slug: string) => {
        log.push(`removeBotFolder ${slug}`);
        return options.fail?.folder ? { ok: false, status: 409, error: options.fail.folder } : ok({ deleted: true });
      },
      removeBotState: async (slug: string) => {
        log.push(`removeBotState ${slug}`);
        return ok({ deleted: true });
      },
    } as unknown as SettleDeps["control"],
    removeBot: async (input) => {
      log.push(`removeBot ${input.projectId}`);
      return (options.fail?.remove ? { ok: false, error: options.fail.remove, cause: null } : { ok: true, value: { routinesDeleted: 2 } }) as CommandResult<unknown>;
    },
    refresh: async () => void log.push("refresh"),
    notify: (outcome) => void log.push(outcome.ok ? `notify ok ${outcome.name}` : `notify failed ${outcome.name}: ${outcome.error}`),
    storage: options.storage,
    locks: options.locks ?? null,
    now: () => NOW,
  };
  return { deps, log };
}

const inProgress = [
  { slug: "travel-planner", projectIds: ["p1"] },
  { slug: "someone-else", projectIds: ["p2"] },
];

describe("beginCreate (QA h-09)", () => {
  it("notes the create in this tab's storage, and ends the note when told", () => {
    const storage = memoryStorage();
    const end = beginCreate({ environmentId: env, slug: "travel-planner", name: "Travel Planner", now: () => new Date(NOW) }, storage, null);
    expect(readCreateNotes(storage)).toEqual([{ environmentId: env, slug: "travel-planner", name: "Travel Planner", startedAt: new Date(NOW).toISOString() }]);
    end();
    expect(readCreateNotes(storage)).toEqual([]);
    expect(storage.items.has(CREATE_NOTES_KEY)).toBe(false);
  });

  it("keeps the note when told the create left something it couldn't undo, and a later settle finishes it (qa-4 upg K-2)", async () => {
    const storage = memoryStorage();
    const end = beginCreate({ environmentId: env, slug: "travel-planner", name: "Travel Planner", now: () => new Date(NOW - 1_000) }, storage, null);
    end({ leftBehind: true });
    expect(readCreateNotes(storage).map((kept) => kept.slug)).toEqual(["travel-planner"]);
    const { deps, log } = fakeDeps({ storage });
    await settleCutCreates({ environmentId: env, listedAt: NOW, device: false, creating: [{ slug: "travel-planner", projectIds: [] }] }, deps);
    expect(log).toEqual(["removeBotFolder travel-planner", "removeBotState travel-planner", "refresh", "notify ok Travel Planner"]);
    expect(readCreateNotes(storage)).toEqual([]);
  });

  it("a create left behind by a stopped computer AND whose project shows up late: the settle undoes what is there, then watches for the project (qa-4 upg K-2 with #153)", async () => {
    const storage = memoryStorage();
    const end = beginCreate({ environmentId: env, slug: "travel-planner", name: "Travel Planner", projectId: "p-late", now: () => new Date(NOW - 1_000) }, storage, null);
    // The launcher stopped mid-create: the note is kept as it is (not yet `undone`), even though project.create's answer never came either.
    end({ leftBehind: true, projectMayAppear: true });
    expect(readCreateNotes(storage)).toEqual([{ environmentId: env, slug: "travel-planner", name: "Travel Planner", projectId: "p-late", startedAt: new Date(NOW - 1_000).toISOString() }]);
    const { deps, log } = fakeDeps({ storage });
    // The computer is back: the folder is a create in progress, the project isn't listed yet.
    await settleCutCreates({ environmentId: env, listedAt: NOW, device: false, creating: [{ slug: "travel-planner", projectIds: [] }], projects: [] }, deps);
    expect(log).toEqual(["removeBotFolder travel-planner", "removeBotState travel-planner", "refresh", "notify ok Travel Planner"]);
    expect(readCreateNotes(storage)).toEqual([{ environmentId: env, slug: "travel-planner", name: "Travel Planner", projectId: "p-late", startedAt: new Date(NOW - 1_000).toISOString(), undone: true }]);
    // The project shows up: removed by its id, the note goes.
    log.length = 0;
    await settleCutCreates({ environmentId: env, listedAt: NOW, device: false, creating: [], projects: ["p-late"] }, deps);
    expect(log).toEqual(["removeBot p-late", "refresh"]);
    expect(readCreateNotes(storage)).toEqual([]);
  });

  it("a note left behind acts only while fresh and never from a phone (D131)", async () => {
    for (const [startedAt, device] of [[NOW - 15 * 60_000 - 1, false], [NOW - 1_000, true]] as const) {
      const storage = memoryStorage();
      beginCreate({ environmentId: env, slug: "travel-planner", name: "Travel Planner", projectId: "p-late", now: () => new Date(startedAt) }, storage, null)({ leftBehind: true });
      const { deps, log } = fakeDeps({ storage });
      await settleCutCreates({ environmentId: env, listedAt: NOW, device, creating: [{ slug: "travel-planner", projectIds: ["p-late"] }], projects: ["p-late"] }, deps);
      expect(log, device ? "a phone" : "an old note").toEqual([]);
    }
  });

  it("holds the create's lock until it ends", async () => {
    const { locks, held } = fakeLocks();
    const end = beginCreate({ environmentId: env, slug: "held", name: "Held" }, memoryStorage(), locks);
    await Promise.resolve();
    expect([...held]).toEqual([`openbots.create:${env}:held`]);
    end();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect([...held]).toEqual([]);
  });
});

describe("settleCutCreates (QA h-09)", () => {
  it("finishes the undo for its own slug only: the server's project, then the folder and the record, then a fresh listing", async () => {
    const storage = memoryStorage([note()]);
    const { deps, log } = fakeDeps({ storage });
    await settleCutCreates({ environmentId: env, listedAt: NOW, device: false, creating: inProgress }, deps);
    expect(log).toEqual(["removeBot p1", "removeBotFolder travel-planner", "removeBotState travel-planner", "refresh", "notify ok Travel Planner"]);
    expect(readCreateNotes(storage)).toEqual([]);
  });

  it("with no server project (cut before it was made) removes only the folder and the record", async () => {
    const storage = memoryStorage([note()]);
    const { deps, log } = fakeDeps({ storage });
    await settleCutCreates({ environmentId: env, listedAt: NOW, device: false, creating: [{ slug: "travel-planner", projectIds: [] }] }, deps);
    expect(log).toEqual(["removeBotFolder travel-planner", "removeBotState travel-planner", "refresh", "notify ok Travel Planner"]);
  });

  it("deletes nothing on a note older than 15 minutes, dated ahead or unreadable, and drops it", async () => {
    for (const startedAt of [ago(15 * 60_000 + 1), ago(16 * 60_000), new Date(NOW + 60_000).toISOString(), "not a date"]) {
      const storage = memoryStorage([note({ startedAt })]);
      const { deps, log } = fakeDeps({ storage });
      await settleCutCreates({ environmentId: env, listedAt: NOW, device: false, creating: inProgress }, deps);
      expect(log, startedAt).toEqual([]);
      expect(readCreateNotes(storage), startedAt).toEqual([]);
    }
  });

  it("a note just inside the window is still finished", async () => {
    const storage = memoryStorage([note({ startedAt: ago(15 * 60_000) })]);
    const { deps, log } = fakeDeps({ storage });
    await settleCutCreates({ environmentId: env, listedAt: NOW, device: false, creating: inProgress }, deps);
    expect(log).toContain("removeBotFolder travel-planner");
  });

  it("deletes nothing for another server's note, and drops it", async () => {
    const storage = memoryStorage([note({ environmentId: "env-2" })]);
    const { deps, log } = fakeDeps({ storage });
    await settleCutCreates({ environmentId: env, listedAt: NOW, device: false, creating: inProgress }, deps);
    expect(log).toEqual([]);
    expect(readCreateNotes(storage)).toEqual([]);
  });

  it("deletes nothing when the launcher doesn't list the folder as a create in progress (it finished, or the folder isn't the create's)", async () => {
    const storage = memoryStorage([note()]);
    const { deps, log } = fakeDeps({ storage });
    await settleCutCreates({ environmentId: env, listedAt: NOW, device: false, creating: [{ slug: "someone-else", projectIds: ["p2"] }] }, deps);
    expect(log).toEqual([]);
    expect(readCreateNotes(storage)).toEqual([]);
  });

  it("judges a note only by a listing read after the create began: an older one neither undoes nor drops it (qa-5 upg K-2)", async () => {
    // The launcher stopped mid-create and the page still holds the listing it read before Create.
    for (const creating of [[{ slug: "someone-else", projectIds: ["p2"] }], inProgress]) {
      const storage = memoryStorage([note({ startedAt: ago(2_000) })]);
      const { deps, log } = fakeDeps({ storage });
      await settleCutCreates({ environmentId: env, listedAt: NOW - 5_000, device: false, creating }, deps);
      expect(log, JSON.stringify(creating)).toEqual([]);
      expect(readCreateNotes(storage), JSON.stringify(creating)).toHaveLength(1);
      // The launcher's answer once it is back finishes it.
      await settleCutCreates({ environmentId: env, listedAt: NOW, device: false, creating: inProgress }, deps);
      expect(log).toEqual(["removeBot p1", "removeBotFolder travel-planner", "removeBotState travel-planner", "refresh", "notify ok Travel Planner"]);
      expect(readCreateNotes(storage)).toEqual([]);
    }
  });

  it("never acts from a phone's credential, and keeps the note", async () => {
    const storage = memoryStorage([note()]);
    const { deps, log } = fakeDeps({ storage });
    await settleCutCreates({ environmentId: env, listedAt: NOW, device: true, creating: inProgress }, deps);
    expect(log).toEqual([]);
    expect(readCreateNotes(storage)).toHaveLength(1);
  });

  it("never undoes a create still running in this page", async () => {
    const storage = memoryStorage();
    const end = beginCreate({ environmentId: env, slug: "travel-planner", name: "Travel Planner", now: () => new Date(NOW - 1_000) }, storage, null);
    const { deps, log } = fakeDeps({ storage });
    await settleCutCreates({ environmentId: env, listedAt: NOW, device: false, creating: inProgress }, deps);
    expect(log).toEqual([]);
    expect(readCreateNotes(storage)).toHaveLength(1);
    end();
  });

  it("leaves a create running in another tab alone (a duplicated tab copies sessionStorage): its lock is held", async () => {
    const { locks } = fakeLocks();
    const storage = memoryStorage();
    const end = beginCreate({ environmentId: env, slug: "travel-planner", name: "Travel Planner", now: () => new Date(NOW - 1_000) }, storage, locks);
    await Promise.resolve();
    // The duplicate: a page load of its own (a fresh module), with a copy of the storage.
    vi.resetModules();
    const duplicate = await import("./cutCreates");
    const copy = memoryStorage(readCreateNotes(storage));
    const { deps, log } = fakeDeps({ storage: copy, locks });
    await duplicate.settleCutCreates({ environmentId: env, listedAt: NOW, device: false, creating: inProgress }, deps);
    expect(log).toEqual([]);
    expect(duplicate.readCreateNotes(copy)).toHaveLength(1);
    end();
  });

  it("stops at the first failure and keeps the note (Retry, or the next listing, tries again)", async () => {
    const storage = memoryStorage([note()]);
    const { deps, log } = fakeDeps({ storage, fail: { remove: "the server is busy" } });
    await settleCutCreates({ environmentId: env, listedAt: NOW, device: false, creating: inProgress }, deps);
    expect(log).toEqual(["removeBot p1", "refresh", "notify failed Travel Planner: the server is busy"]);
    expect(readCreateNotes(storage)).toHaveLength(1);
  });
});

describe("a project the server makes after the undo (its project.create still on the way at the reload)", () => {
  const late = note({ projectId: "p-late" });

  it("is removed once the server lists it, by the id the note named; the note then goes", async () => {
    const storage = memoryStorage([late]);
    const { deps, log } = fakeDeps({ storage });
    // The new page reads the server's projects before the server took the old page's project.create.
    await settleCutCreates({ environmentId: env, listedAt: NOW, device: false, creating: [{ slug: "travel-planner", projectIds: [] }], projects: ["p-other"] }, deps);
    expect(log).toEqual(["removeBotFolder travel-planner", "removeBotState travel-planner", "refresh", "notify ok Travel Planner"]);
    expect(readCreateNotes(storage)).toEqual([{ ...late, undone: true }]);
    // Then project.create resolves: the project shows up on a folder that is gone.
    await settleCutCreates({ environmentId: env, listedAt: NOW, device: false, creating: [], projects: ["p-other", "p-late"] }, deps);
    expect(log.slice(4)).toEqual(["removeBot p-late", "refresh"]);
    expect(readCreateNotes(storage)).toEqual([]);
  });

  it("isn't watched for when the undo removed it (the server had it already)", async () => {
    const storage = memoryStorage([note({ projectId: "p1" })]);
    const { deps } = fakeDeps({ storage });
    await settleCutCreates({ environmentId: env, listedAt: NOW, device: false, creating: inProgress, projects: ["p1"] }, deps);
    expect(readCreateNotes(storage)).toEqual([]);
  });

  it("waits while the server doesn't list it, touching nothing", async () => {
    const storage = memoryStorage([{ ...late, undone: true }]);
    const { deps, log } = fakeDeps({ storage });
    await settleCutCreates({ environmentId: env, listedAt: NOW, device: false, creating: [], projects: ["p-other"] }, deps);
    expect(log).toEqual([]);
    expect(readCreateNotes(storage)).toHaveLength(1);
  });

  it("is never removed on a note older than 15 minutes (D131): the note is dropped", async () => {
    const storage = memoryStorage([{ ...late, undone: true, startedAt: ago(15 * 60_000 + 1) }]);
    const { deps, log } = fakeDeps({ storage });
    await settleCutCreates({ environmentId: env, listedAt: NOW, device: false, creating: [], projects: ["p-late"] }, deps);
    expect(log).toEqual([]);
    expect(readCreateNotes(storage)).toEqual([]);
  });

  it("is kept watched for when removing it fails (the next listing tries again)", async () => {
    const storage = memoryStorage([{ ...late, undone: true }]);
    const { deps, log } = fakeDeps({ storage, fail: { remove: "the server is busy" } });
    await settleCutCreates({ environmentId: env, listedAt: NOW, device: false, creating: [], projects: ["p-late"] }, deps);
    expect(log).toEqual(["removeBot p-late"]);
    expect(readCreateNotes(storage)).toHaveLength(1);
  });

  it("never acts from a phone's credential", async () => {
    const storage = memoryStorage([{ ...late, undone: true }]);
    const { deps, log } = fakeDeps({ storage });
    await settleCutCreates({ environmentId: env, listedAt: NOW, device: true, creating: [], projects: ["p-late"] }, deps);
    expect(log).toEqual([]);
  });

  it("in the page itself: a create whose project.create answer never came keeps watching for it", async () => {
    const storage = memoryStorage();
    const end = beginCreate({ environmentId: env, slug: "travel-planner", name: "Travel Planner", projectId: "p-late", now: () => new Date(NOW - 1_000) }, storage, null);
    end({ projectMayAppear: true });
    expect(readCreateNotes(storage)).toEqual([{ environmentId: env, slug: "travel-planner", name: "Travel Planner", projectId: "p-late", startedAt: new Date(NOW - 1_000).toISOString(), undone: true }]);
    const { deps, log } = fakeDeps({ storage });
    await settleCutCreates({ environmentId: env, listedAt: NOW, device: false, creating: [], projects: ["p-late"] }, deps);
    expect(log).toEqual(["removeBot p-late", "refresh"]);
  });

  it("a second create on the same name keeps the first one's watch", () => {
    const storage = memoryStorage([{ ...late, undone: true }]);
    const end = beginCreate({ environmentId: env, slug: "travel-planner", name: "Travel Planner", projectId: "p-next" }, storage, null);
    expect(readCreateNotes(storage).map((each) => each.projectId)).toEqual(["p-late", "p-next"]);
    end();
    expect(readCreateNotes(storage).map((each) => each.projectId)).toEqual(["p-late"]);
  });
});

describe("createsInProgress", () => {
  it("pairs each listed create with the server's projects on its folder, under any spelling of the root", () => {
    const projects = [
      { id: "p1", workspaceRoot: "/home/me/bots/travel-planner/" },
      { id: "p2", workspaceRoot: "/real/bots/travel-planner" },
      { id: "p3", workspaceRoot: "/home/me/bots/travel-planner/notes" },
      { id: "p4", workspaceRoot: "/home/me/bots/other" },
    ];
    expect(createsInProgress({ root: "/home/me/bots", roots: ["/home/me/bots", "/real/bots"], creating: ["travel-planner", "new-one"] }, projects)).toEqual([
      { slug: "travel-planner", projectIds: ["p1", "p2"] },
      { slug: "new-one", projectIds: [] },
    ]);
    // An older launcher says nothing: no create to undo.
    expect(createsInProgress({ root: "/home/me/bots", roots: ["/home/me/bots"] }, projects)).toEqual([]);
  });
});

describe("the notice", () => {
  it("says it plainly", () => {
    expect(cutCreateTitle("Travel Planner")).toBe("Travel Planner wasn't made: it was cut off while it was being made.");
  });
});

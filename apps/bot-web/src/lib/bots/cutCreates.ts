/**
 * A create cut off by a reload (QA h-09). Create is a chain this page runs (lifecycleCore
 * `createBot`: the folder, then the server's project, then the state) and its undo only runs in
 * the same page: a reload between the steps left the folder, its creation record and often a
 * project with the template's routines, and the name taken ("travel-planner-2" next time).
 *
 * So the tab that presses Create notes `{ environmentId, slug, name, startedAt }` in its own
 * sessionStorage before the folder (`beginCreate`) and clears it once the create finished or undid
 * itself. A reload keeps sessionStorage, so on the next load that same tab, once the directory is
 * confirmed (the shell live, the launcher answered in this page load), finishes the undo for that
 * slug only (`settleCutCreates`): the server's project on that folder (routines and threads with it),
 * then the folder and the creation record, through the routes the create's own undo uses, then a
 * fresh listing. It touches nothing unless the launcher lists the folder as a create still in
 * progress (`BotsListing.creating`: its record matches the folder's inode and marker, no state is
 * stored). A note older than 15 minutes (D131: nothing deletes a person's data on an older mark),
 * dated ahead, or for another server is dropped without deleting anything. Other tabs never see the
 * note; a duplicated tab (which copies sessionStorage) is kept off a create still running in its
 * original by that create's Web Lock. Not from a phone (a device token can't delete a folder).
 *
 * The note also names the id the server's project gets, chosen here before project.create is sent.
 * A project.create the server takes after the undo read its projects (a reload while the server was
 * still making it) has nothing on the folder to find it by: so a note whose project wasn't seen
 * stays, marked `undone`, and that project is removed when it shows up, while the note is fresh.
 * Only this create could have made a project with that id. The same holds in the page itself when
 * project.create's answer never came (`projectMayAppear`).
 */
import type { BotsListing, ControlClient } from "@open-bots/bot-kit/control";
import { normalizeFolder } from "@open-bots/bot-kit/bots";
import type { CommandResult, EnvironmentId } from "@open-bots/t3-adapter";

/** sessionStorage: this tab's creates that have started and not finished or undone themselves. */
export const CREATE_NOTES_KEY = "openbots.createsInProgress.v1";
/** How long a cut-off create may still be undone by itself (D131's 15 minutes). */
export const CREATE_FINISH_WINDOW_MS = 15 * 60_000;

export interface CreateNote {
  readonly environmentId: string;
  readonly slug: string;
  /** The Bot's name, for the notice. */
  readonly name: string;
  /** When Create was pressed (ISO). */
  readonly startedAt: string;
  /** The id the server's project gets (chosen before project.create is sent). */
  readonly projectId?: string;
  /** The folder and the record are gone: only a project with `projectId` that shows up late is left to remove. */
  readonly undone?: true;
}

type Storage = Pick<globalThis.Storage, "getItem" | "setItem" | "removeItem">;

const sessionStore = (): Storage | null => {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
};

const isNote = (value: unknown): value is CreateNote => {
  const note = value as Partial<CreateNote> | null;
  return (
    typeof note?.environmentId === "string" &&
    typeof note.slug === "string" &&
    typeof note.name === "string" &&
    typeof note.startedAt === "string" &&
    (note.projectId === undefined || typeof note.projectId === "string") &&
    (note.undone === undefined || note.undone === true)
  );
};

export function readCreateNotes(storage: Storage | null = sessionStore()): ReadonlyArray<CreateNote> {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(CREATE_NOTES_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter(isNote) : [];
  } catch {
    return [];
  }
}

function writeCreateNotes(notes: ReadonlyArray<CreateNote>, storage: Storage | null): void {
  try {
    if (notes.length === 0) storage?.removeItem(CREATE_NOTES_KEY);
    else storage?.setItem(CREATE_NOTES_KEY, JSON.stringify(notes));
  } catch {
    // Storage full or refused: a reload then can't finish this create (as before h-09).
  }
}

/** One create: its server, its slug and its project's id (a second create of one name is another). */
const sameCreate = (a: Pick<CreateNote, "environmentId" | "slug" | "projectId">, b: Pick<CreateNote, "environmentId" | "slug" | "projectId">) => a.environmentId === b.environmentId && a.slug === b.slug && a.projectId === b.projectId;

export function dropCreateNote(note: Pick<CreateNote, "environmentId" | "slug" | "projectId">, storage: Storage | null = sessionStore()): void {
  const notes = readCreateNotes(storage);
  if (notes.some((other) => sameCreate(other, note))) writeCreateNotes(notes.filter((other) => !sameCreate(other, note)), storage);
}

/** Keeps the note as `undone`: its folder and record are gone, its project may still show up. */
function markUndone(note: CreateNote, storage: Storage | null): void {
  writeCreateNotes([...readCreateNotes(storage).filter((other) => !sameCreate(other, note)), { ...note, undone: true }], storage);
}

/** The creates running in this page load (`<environmentId>\0<slug>`): never undone from under it. */
const running = new Set<string>();
const keyOf = (note: Pick<CreateNote, "environmentId" | "slug">) => `${note.environmentId}\u0000${note.slug}`;
const lockName = (note: Pick<CreateNote, "environmentId" | "slug">) => `openbots.create:${note.environmentId}:${note.slug}`;
const webLocks = (): LockManager | null => (typeof navigator === "undefined" ? null : (navigator.locks ?? null));

/**
 * How a create ended: `projectMayAppear` when project.create's answer never came (the server may
 * still make it); `leftBehind` when a step got no answer at all, so what it made may still be on the
 * computer (the folder call, or the undo itself, with the launcher stopped: qa-4 upg K-2). A note
 * left behind stays as it is, so the next settle undoes the folder, record and project the way it
 * undoes a reload's cut-off create, and marks it `undone` itself if its project hasn't shown up yet.
 */
export type EndCreate = (outcome?: { readonly projectMayAppear?: boolean; readonly leftBehind?: boolean }) => void;

/**
 * Notes a create as started (before its folder is made), with the id its server project gets, and
 * returns the function that ends it (after it finished or undid itself). Holds the create's Web
 * Lock meanwhile, so a duplicated tab never takes this create for a cut-off one.
 */
export function beginCreate(
  input: { readonly environmentId: string; readonly slug: string; readonly name: string; readonly projectId?: string; readonly now?: () => Date },
  storage: Storage | null = sessionStore(),
  locks: LockManager | null = webLocks(),
): EndCreate {
  const note: CreateNote = {
    environmentId: input.environmentId,
    slug: input.slug,
    name: input.name,
    startedAt: (input.now?.() ?? new Date()).toISOString(),
    ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
  };
  // An earlier note on this name is replaced, except one still watching for its late project.
  const kept = readCreateNotes(storage).filter((other) => other.undone === true || other.environmentId !== note.environmentId || other.slug !== note.slug);
  writeCreateNotes([...kept, note], storage);
  running.add(keyOf(note));
  let release: () => void = () => undefined;
  if (locks !== null) {
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    void locks.request(lockName(note), () => held).catch(() => undefined);
  }
  let ended = false;
  return (outcome) => {
    if (ended) return;
    ended = true;
    running.delete(keyOf(note));
    release();
    if (outcome?.leftBehind === true) return;
    if (outcome?.projectMayAppear === true && note.projectId !== undefined) markUndone(note, storage);
    else dropCreateNote(note, storage);
  };
}

/** The listing's creates in progress, each with the server's projects on its folder. */
export function createsInProgress(listing: Pick<BotsListing, "root" | "roots" | "creating">, projects: ReadonlyArray<{ readonly id: string; readonly workspaceRoot: string }>): ReadonlyArray<{ readonly slug: string; readonly projectIds: ReadonlyArray<string> }> {
  const roots = [...new Set([listing.root, ...(listing.roots ?? [])].map(normalizeFolder))];
  return (listing.creating ?? []).map((slug) => {
    const folders = new Set(roots.map((root) => `${root}/${slug}`));
    return { slug, projectIds: projects.filter((project) => folders.has(normalizeFolder(project.workspaceRoot))).map((project) => project.id) };
  });
}

/** What finishing needs (the real ones in `finishCutCreates`, fakes in tests). */
export interface SettleDeps {
  readonly control: Pick<ControlClient, "removeBotFolder" | "removeBotState">;
  readonly removeBot: (input: { readonly environmentId: EnvironmentId; readonly projectId: string }) => Promise<CommandResult<unknown>>;
  readonly refresh: () => Promise<void>;
  /** How it ended, for the one notice: finished (undone), or failed with why. */
  readonly notify: (outcome: { readonly name: string; readonly slug: string } & ({ readonly ok: true } | { readonly ok: false; readonly error: string })) => void;
  readonly storage?: Storage | null;
  readonly locks?: LockManager | null;
  readonly now?: () => number;
}

/** The finishes under way in this page (`<environmentId>\0<slug>`): each once at a time. */
const finishing = new Set<string>();

/**
 * Settles this tab's notes against a confirmed listing of `environmentId` (`creating`: its creates
 * in progress, with the server's projects on each folder, read at `listedAt`; `projects`: the ids
 * of every project the server has now). A note newer than the listing waits for a newer one. Only the tab's own notes are read (sessionStorage); a note is acted on only
 * while it is fresh, for this server, and not running in this page: a create whose folder is listed
 * as in progress is undone; an `undone` one's late project is removed once the server lists it.
 * Everything else is dropped untouched. `device`: a phone's credential, which never acts and keeps the notes.
 */
export async function settleCutCreates(
  input: {
    readonly environmentId: EnvironmentId;
    readonly device: boolean;
    /** When the listing `creating` comes from was read (ms, this page's clock). */
    readonly listedAt: number;
    readonly creating: ReadonlyArray<{ readonly slug: string; readonly projectIds: ReadonlyArray<string> }>;
    readonly projects?: ReadonlyArray<string>;
  },
  deps: SettleDeps,
): Promise<void> {
  if (input.device) return;
  const storage = deps.storage === undefined ? sessionStore() : deps.storage;
  const locks = deps.locks === undefined ? webLocks() : deps.locks;
  const now = deps.now?.() ?? Date.now();
  for (const note of readCreateNotes(storage)) {
    if (running.has(keyOf(note)) || finishing.has(keyOf(note))) continue;
    const startedAt = Date.parse(note.startedAt);
    // NaN (an unreadable time) fails both comparisons.
    const fresh = startedAt <= now && now - startedAt <= CREATE_FINISH_WINDOW_MS;
    // Another server's note can't be checked against this listing, and nothing older is undone.
    if (note.environmentId !== input.environmentId || !fresh) {
      dropCreateNote(note, storage);
      continue;
    }
    if (note.undone === true) {
      // Kept until its project shows up (or the window ends): not seen yet, nothing to do.
      if (note.projectId === undefined || !(input.projects ?? []).includes(note.projectId)) continue;
      finishing.add(keyOf(note));
      try {
        const removed = await deps.removeBot({ environmentId: input.environmentId, projectId: note.projectId });
        // Kept on a failure: the next listing tries again.
        if (removed.ok) {
          dropCreateNote(note, storage);
          await deps.refresh();
        }
      } finally {
        finishing.delete(keyOf(note));
      }
      continue;
    }
    // A listing read before this create began can't tell about it (a launcher that stopped mid-create
    // leaves its last answer on screen until it is back: qa-5 upg K-2): kept for a newer one.
    if (!(input.listedAt > startedAt)) continue;
    const cut = input.creating.find((entry) => entry.slug === note.slug);
    // Not a create in progress (it finished, it never made its folder, or the folder isn't the create's).
    if (cut === undefined) {
      dropCreateNote(note, storage);
      continue;
    }
    finishing.add(keyOf(note));
    try {
      const finish = () => finishOne(input.environmentId, note, cut.projectIds, deps, storage);
      // A tab still running this create (a duplicated tab's original) holds its lock: leave it.
      if (locks === null) await finish();
      else await locks.request(lockName(note), { ifAvailable: true }, (lock) => (lock === null ? undefined : finish()));
    } finally {
      finishing.delete(keyOf(note));
    }
  }
}

/** The create's own undo, from where the reload cut it: the server's project, the folder, the record. */
async function finishOne(environmentId: EnvironmentId, note: CreateNote, projectIds: ReadonlyArray<string>, deps: SettleDeps, storage: Storage | null): Promise<void> {
  const failedWith = async (error: string) => {
    await deps.refresh();
    deps.notify({ name: note.name, slug: note.slug, ok: false, error });
  };
  for (const projectId of projectIds) {
    const removed = await deps.removeBot({ environmentId, projectId });
    if (!removed.ok) return failedWith(removed.error);
  }
  const folder = await deps.control.removeBotFolder(note.slug);
  if (!folder.ok) return failedWith(folder.error);
  const record = await deps.control.removeBotState(note.slug);
  if (!record.ok) return failedWith(record.error);
  // A project.create the server hasn't taken yet would make its project after this: watch for it.
  if (note.projectId !== undefined && !projectIds.includes(note.projectId)) markUndone(note, storage);
  else dropCreateNote(note, storage);
  await deps.refresh();
  deps.notify({ name: note.name, slug: note.slug, ok: true });
}

/** The notice's words (OpenBots' plain style). */
export const cutCreateTitle = (name: string): string => `${name} wasn't made: it was cut off while it was being made.`;
export const cutCreateFailedTitle = (name: string): string => `Couldn't finish undoing ${name}`;

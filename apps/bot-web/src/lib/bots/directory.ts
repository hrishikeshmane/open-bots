/**
 * The Bot directory for bot-web (shared: `~/lib/bots`): every Bot of the active server with its spec (bot.json, read
 * through T3) and its BotState (the launcher's control API, `GET /v1/bots`), joined by bot-kit's
 * `joinBotRecords`. The roster (F1), the chat core and the details pane can read it with
 * `useBotDirectory()` / `useBotRecord(slug)`; lifecycle actions call `refreshBotDirectory()`.
 *
 * One directory per server, computed once per change and shared by every hook (QA-042): it is a
 * derived atom over the listing, the shell and the bot.json cache, and keeps its identity (and
 * each unchanged record's) when nothing a Bot shows changed, so an update to an unrelated thread
 * re-renders none of its readers.
 *
 * BotState never comes from the Bot folder: the agent can neither read nor write it.
 */
import { useAtomValue } from "@effect/atom-react";
import { botFolderProjectKey, dropVanished, joinBotRecords, reuseRecords, type BotRecord } from "@open-bots/bot-kit/bots";
import { makeControlClient, type BotsListing, type ControlClient } from "@open-bots/bot-kit/control";
import type { BotState } from "@open-bots/bot-kit/domain";
import type { EnvironmentId, ProjectSummary, ShellView } from "@open-bots/t3-adapter";
import { Atom } from "effect/reactivity";
import { useEffect, useMemo } from "react";

import { t3 } from "../../connection/client";
import { launcherControlClient, readLauncherControl, useLauncherControl, type LauncherControl } from "../../connection/control";
import { useActiveEnvironment } from "../../connection/hooks";
import { launcherCli } from "../../connection/launcherCli";
import { appAtomRegistry } from "../atomRegistry";
import { readBotJson } from "./botJson";
import { makeSpecCache, type SpecRead } from "./specCache";

type ListingState =
  | { readonly status: "idle" }
  | { readonly status: "loading"; readonly previous: BotsListing | null }
  | { readonly status: "ready"; readonly listing: BotsListing; readonly at: number }
  /**
   * `unreachable`: the launcher didn't answer at all (offline, asleep): it is read again by itself.
   * `refused`: it no longer takes this browser's token (401): the browser must connect again.
   */
  | { readonly status: "error"; readonly error: string; readonly unreachable: boolean; readonly refused: boolean; readonly previous: BotsListing | null; readonly at: number };

/** What the Bot list says while the launcher doesn't answer (never the browser's own "TypeError: Failed to fetch"). */
export const LAUNCHER_UNREACHABLE = "Can't reach your computer right now.";

const STALE_MS = 30_000;
const IDLE: ListingState = { status: "idle" };
/**
 * Each server's Bot listing (kept while nobody reads it). Per server, so switching servers never
 * joins one server's listing with another's shell: the new one starts idle and is read.
 */
const listingFamily = Atom.family((_environmentId: string) => Atom.make<ListingState>(IDLE).pipe(Atom.keepAlive));
const inflight = new Map<string, Promise<void>>();

const listingState = (environmentId: string): ListingState => appAtomRegistry.get(listingFamily(environmentId));
const setListing = (environmentId: string, next: ListingState) => appAtomRegistry.set(listingFamily(environmentId), next);

const previousListing = (state: ListingState): BotsListing | null =>
  state.status === "ready" ? state.listing : state.status === "loading" || state.status === "error" ? state.previous : null;

/**
 * Re-reads a server's Bot listing (the active one's by default; deduplicated while one is in
 * flight for that server). `control` is that server's launcher.
 */
export function refreshBotDirectory(
  control: ControlClient | null = launcherControlClient(),
  environmentId: string | null = readLauncherControl()?.environmentId ?? null,
): Promise<void> {
  if (control === null || environmentId === null) return Promise.resolve();
  const running = inflight.get(environmentId);
  if (running) return running;
  const previous = previousListing(listingState(environmentId));
  setListing(environmentId, { status: "loading", previous });
  const request = control
    .listBots()
    .then((result) => {
      // Nothing answered (status 0): offline, the computer asleep or the launcher stopped. Tried
      // again with backoff while anything reads the directory, and at once when it comes back.
      const unreachable = !result.ok && result.status === 0;
      // A launcher from before BotState moved out of the folder has no /v1/bots.
      const error = result.ok
        ? ""
        : unreachable
          ? LAUNCHER_UNREACHABLE
          : result.status === 404
            ? `OpenBots on your computer is older than this app. Restart it with \`${launcherCli().cli} restart\`, then connect again.`
            : result.error;
      const refused = !result.ok && result.status === 401;
      setListing(environmentId, result.ok ? { status: "ready", listing: result.value, at: Date.now() } : { status: "error", error, unreachable, refused, previous, at: Date.now() });
      if (unreachable) scheduleRetry(control, environmentId);
      else clearRetry(environmentId);
    })
    .finally(() => {
      inflight.delete(environmentId);
    });
  inflight.set(environmentId, request);
  return request;
}

// ---- reading it again when the launcher comes back (QA pass 2, B6) ----------------------------

/** Each server's pending re-read after an unreachable listing: 1 s, 2 s, 4 s… up to 30 s. */
const retries = new Map<string, { readonly timer: ReturnType<typeof setTimeout>; readonly attempt: number }>();
const RETRY_MAX_MS = 30_000;

function scheduleRetry(control: ControlClient, environmentId: string): void {
  // Only for the server the directory watches now (the driver; the next reader reads any other
  // anyway), and not while this device is offline: `online` reads it then.
  if (driver === null || driver.control.environmentId !== environmentId || (typeof navigator !== "undefined" && navigator.onLine === false)) return;
  const attempt = retries.get(environmentId)?.attempt ?? 0;
  clearRetry(environmentId);
  const timer = setTimeout(() => {
    retries.set(environmentId, { timer, attempt: attempt + 1 });
    void refreshBotDirectory(control, environmentId);
  }, Math.min(RETRY_MAX_MS, 1000 * 2 ** attempt));
  retries.set(environmentId, { timer, attempt });
}

function clearRetry(environmentId: string): void {
  const pending = retries.get(environmentId);
  if (pending !== undefined) clearTimeout(pending.timer);
  retries.delete(environmentId);
}

/** The network or the server's connection came back: a listing that couldn't be read is read now. */
function recover(control: ControlClient, environmentId: string): void {
  const state = listingState(environmentId);
  if (state.status !== "error" && state.status !== "idle") return;
  clearRetry(environmentId);
  void refreshBotDirectory(control, environmentId);
}

function refreshIfStale(control: ControlClient, environmentId: string): void {
  const state = listingState(environmentId);
  if (state.status === "idle" || (state.status !== "loading" && Date.now() - state.at > STALE_MS)) void refreshBotDirectory(control, environmentId);
}

// ---- bot.json, through T3, cached per folder ------------------------------------------------

/** See specCache.ts: a copy only stands for the project and state it was read for. */
const specCache = makeSpecCache();
const specInflight = new Set<string>();
/** Bumped when the cache changes, so the directory re-joins. */
const specVersionAtom = Atom.make(0).pipe(Atom.keepAlive);
const specKey = (environmentId: string, workspaceRoot: string) => `${environmentId}\u0000${workspaceRoot}`;
/** T3's error for a file that isn't there (a folder with no bot.json). */
export const MISSING_FILE = /not found|no such file|enoent|does not exist/i;
/** Focus and visibility re-read every copy, at most this often. */
const REVALIDATE_MS = 5_000;
const revalidatedAt = new Map<string, number>();

const bumpSpecs = () => appAtomRegistry.set(specVersionAtom, appAtomRegistry.get(specVersionAtom) + 1);
/** Reads that land together (a page load reads every Bot's) re-join once, not once each. */
let bumpScheduled = false;
function bumpSpecsSoon(): void {
  if (bumpScheduled) return;
  bumpScheduled = true;
  setTimeout(() => {
    bumpScheduled = false;
    bumpSpecs();
  }, 16);
}

/**
 * Reads a Bot's bot.json for the project and state it is read for (once at a time per folder).
 * `revalidate`: a re-read of a copy that is still in use, which a failed read leaves as it was.
 */
function loadBotJson(environmentId: EnvironmentId, read: SpecRead, { revalidate = false } = {}) {
  const key = specKey(environmentId, read.workspaceRoot);
  if (specInflight.has(key)) return;
  specInflight.add(key);
  void readBotJson({ environmentId, workspaceRoot: read.workspaceRoot }).then((result) => {
    specInflight.delete(key);
    if (!result.ok && revalidate && !MISSING_FILE.test(result.error)) return;
    specCache.store(environmentId, read, result.ok ? result.value.contents : null);
    bumpSpecsSoon();
  });
}

/** Re-reads every bot.json this tab holds for a server (focus, visibility; at most every 5 s). */
function revalidateBotJsons(environmentId: EnvironmentId): void {
  const now = Date.now();
  if (now - (revalidatedAt.get(environmentId) ?? 0) < REVALIDATE_MS) return;
  revalidatedAt.set(environmentId, now);
  for (const read of specCache.readsFor(environmentId)) loadBotJson(environmentId, read, { revalidate: true });
}

/** Forget a cached bot.json (the Bot was deleted here). */
export function invalidateBotJson(environmentId: string, workspaceRoot: string): void {
  specCache.invalidate(environmentId, workspaceRoot);
  bumpSpecs();
}

/** Seed the cache with contents this client just wrote for that project (no read-back round trip). */
export function primeBotJson(environmentId: string, workspaceRoot: string, contents: string, projectId: string, replaces: string | null = null): void {
  specCache.prime(environmentId, workspaceRoot, projectId, contents, replaces);
  bumpSpecs();
}

// ---- the directory ----------------------------------------------------------------------------

export interface BotDirectory {
  /** no-server: pair first. no-control: this browser has no launcher token (pair again). */
  readonly status: "no-server" | "no-control" | "loading" | "ready" | "error";
  readonly error: string | null;
  readonly environmentId: EnvironmentId | null;
  /** The launcher's Bot folder root (`<root>/<slug>`). */
  readonly root: string | null;
  /** Every spelling of the root (as configured and resolved). */
  readonly roots: ReadonlyArray<string>;
  /** Folder names and slugs already in use: new slugs avoid them. */
  readonly taken: ReadonlySet<string>;
  readonly records: ReadonlyArray<BotRecord>;
  /**
   * This install's salt for known-destination ids (chat `knownDestinationId`), from the launcher's
   * listing; null until known, or from a launcher that predates it (then no history is kept).
   */
  readonly destinationSalt: string | null;
}

const EMPTY: ReadonlyArray<BotRecord> = [];
const NO_ROOTS: ReadonlyArray<string> = [];
const NOTHING_TAKEN: ReadonlySet<string> = new Set();

/** One server's directory plus what its readers' effects need (shared by every hook). */
interface DirectoryCore {
  readonly directory: BotDirectory;
  /** Bots whose bot.json must be read (again) before it is shown (sorted by folder). */
  readonly pendingRoots: ReadonlyArray<SpecRead>;
  /** The shell's projects on Bot folders (bot-kit `botFolderProjectKey`), null before both load. */
  readonly folderKey: string | null;
}

/** Per listing: the slugs that had a T3 project with it (bot-kit `dropVanished`). */
const withProject = new WeakMap<BotsListing, Set<string>>();
function withProjectFor(listing: BotsListing): Set<string> {
  let slugs = withProject.get(listing);
  if (slugs === undefined) {
    slugs = new Set();
    withProject.set(listing, slugs);
  }
  return slugs;
}

/** The records the directory last joined (for actions outside React, e.g. `updateBotState`). */
let latest: { readonly environmentId: EnvironmentId; readonly records: ReadonlyArray<BotRecord> } | null = null;

const NO_READS: ReadonlyArray<SpecRead> = [];
const sameReads = (a: ReadonlyArray<SpecRead>, b: ReadonlyArray<SpecRead>) =>
  a.length === b.length && a.every((read, index) => read.workspaceRoot === b[index]!.workspaceRoot && read.projectId === b[index]!.projectId && read.expected === b[index]!.expected);
const sameDirectory = (a: BotDirectory, b: BotDirectory) =>
  a.status === b.status && a.error === b.error && a.environmentId === b.environmentId && a.root === b.root && a.roots === b.roots && a.taken === b.taken && a.records === b.records && a.destinationSalt === b.destinationSalt;

/**
 * The directory of one server, derived from the listing, the shell and the bot.json cache. The
 * join itself is linear (bot-kit); here each part keeps its identity while its own inputs do:
 * records (reuseRecords), taken names (listing + projects), roots (listing), the folder key
 * (listing + projects), the pending folders (by content), and the directory object itself.
 */
function makeDirectoryAtom(environmentId: EnvironmentId) {
  let records: ReadonlyArray<BotRecord> = EMPTY;
  let taken: { listing: BotsListing | null; projects: ShellView["projects"] | null; value: ReadonlySet<string> } = { listing: null, projects: null, value: NOTHING_TAKEN };
  let roots: { listing: BotsListing | null; value: ReadonlyArray<string> } = { listing: null, value: NO_ROOTS };
  let folderKey: { listing: BotsListing | null; projects: ShellView["projects"] | null; value: string | null } = { listing: null, projects: null, value: null };
  let pending: ReadonlyArray<SpecRead> = NO_READS;
  let previous: DirectoryCore | null = null;
  // What this join found no usable copy for (filled by specFor while joining).
  let toRead: Array<SpecRead> = [];
  const specFor = ({ project, state }: { readonly project: ProjectSummary; readonly state: BotState | null }) => {
    const read = { workspaceRoot: project.workspaceRoot, projectId: project.id, expected: state?.generated["bot.json"] ?? null };
    const copy = specCache.lookup(environmentId, read);
    if (copy === null) toRead.push(read);
    return copy?.contents ?? null;
  };

  return Atom.make((get): DirectoryCore => {
    const state = get(listingFamily(environmentId));
    const shell = get(t3.shell.atom(environmentId));
    get(specVersionAtom);
    const listing = previousListing(state);

    if (taken.listing !== listing || taken.projects !== shell.projects) {
      const names = new Set<string>(listing?.taken ?? []);
      for (const project of shell.projects) names.add(project.workspaceRoot.replace(/[\\/]+$/, "").split(/[\\/]/).at(-1) ?? "");
      taken = { listing, projects: shell.projects, value: names };
    }
    if (roots.listing !== listing) roots = { listing, value: listing ? (listing.roots ?? [listing.root]) : NO_ROOTS };

    let next: DirectoryCore;
    if (listing === null || !shell.loaded) {
      const failed = state.status === "error" && listing === null;
      // A token the launcher refuses is no token: every screen says "connect again", not the 401's words.
      const refused = failed && state.refused;
      next = {
        directory: {
          status: refused ? "no-control" : failed ? "error" : "loading",
          error: failed && !refused ? state.error : null,
          environmentId,
          root: null,
          roots: NO_ROOTS,
          taken: taken.value,
          records: EMPTY,
          destinationSalt: null,
        },
        pendingRoots: NO_READS,
        folderKey: null,
      };
    } else {
      // A Bot whose project the shell dropped since this listing was read is gone (deleted
      // elsewhere): no dead row while the listing is re-read. A Bot whose cached bot.json was
      // read for another project or state has no spec until it is re-read (never an old persona
      // or a false drift warning).
      toRead = [];
      const joined = joinBotRecords({ listing, projects: shell.projects, threads: shell.threads, specFor });
      records = reuseRecords(records, dropVanished(joined, withProjectFor(listing)));
      if (folderKey.listing !== listing || folderKey.projects !== shell.projects) {
        folderKey = { listing, projects: shell.projects, value: botFolderProjectKey(shell.projects, roots.value) };
      }
      const waiting = toRead.toSorted((a, b) => a.workspaceRoot.localeCompare(b.workspaceRoot));
      if (!sameReads(waiting, pending)) pending = waiting;
      latest = { environmentId, records };
      next = {
        directory: {
          status: pending.length > 0 ? "loading" : "ready",
          error: state.status === "error" ? state.error : null,
          environmentId,
          root: listing.root,
          roots: roots.value,
          taken: taken.value,
          records,
          destinationSalt: typeof listing.destinationSalt === "string" ? listing.destinationSalt : null,
        },
        pendingRoots: pending,
        folderKey: folderKey.value,
      };
    }
    if (previous !== null && sameDirectory(previous.directory, next.directory) && previous.pendingRoots === next.pendingRoots && previous.folderKey === next.folderKey) return previous;
    previous = next;
    return next;
  });
}

const directoryFamily = Atom.family(makeDirectoryAtom);
const NO_SERVER: DirectoryCore = {
  directory: { status: "no-server", error: null, environmentId: null, root: null, roots: NO_ROOTS, taken: NOTHING_TAKEN, records: EMPTY, destinationSalt: null },
  pendingRoots: NO_READS,
  folderKey: null,
};
const noServerAtom = Atom.make(NO_SERVER);

/** Without a launcher token: the directory can't list Bots (one object per server's core). */
const noControl = new WeakMap<DirectoryCore, BotDirectory>();
function noControlFor(core: DirectoryCore): BotDirectory {
  let directory = noControl.get(core);
  if (directory === undefined) {
    directory = { status: "no-control", error: null, environmentId: core.directory.environmentId, root: null, roots: NO_ROOTS, taken: core.directory.taken, records: EMPTY, destinationSalt: null };
    noControl.set(core, directory);
  }
  return directory;
}

// ---- what the readers' effects do, once for all of them -------------------------------------

/**
 * Focus and visibility re-read the server's listing and every bot.json this tab holds (another
 * tab or device may have changed them); installed once while any reader is mounted. A new
 * server (a switch) gets its own listing read at once.
 */
let driver: { readonly control: LauncherControl; users: number; readonly dispose: () => void } | null = null;

function acquireDriver(control: LauncherControl): () => void {
  const client = makeControlClient(control);
  const environmentId = control.environmentId as EnvironmentId;
  refreshIfStale(client, environmentId);
  if (driver === null || driver.control !== control) {
    driver?.dispose();
    const onFocus = () => {
      void refreshBotDirectory(client, environmentId);
      revalidateBotJsons(environmentId);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") onFocus();
    };
    // Back online, or the server's connection is up again (it shares the launcher's computer): a
    // listing that failed is read at once, not at the next focus change (QA pass 2, B6).
    const onOnline = () => recover(client, environmentId);
    const connection = t3.servers.connectionAtom(environmentId);
    let wasReady = appAtomRegistry.get(connection)?.ready === true;
    const releaseConnection = appAtomRegistry.subscribe(connection, () => {
      const ready = appAtomRegistry.get(connection)?.ready === true;
      if (ready && !wasReady) recover(client, environmentId);
      wasReady = ready;
    });
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    driver = {
      control,
      users: 0,
      dispose: () => {
        window.removeEventListener("focus", onFocus);
        document.removeEventListener("visibilitychange", onVisible);
        window.removeEventListener("online", onOnline);
        releaseConnection();
        // Every pending re-read goes, whichever server it was for (a switch leaves none behind).
        for (const id of [...retries.keys()]) clearRetry(id);
      },
    };
  }
  const mine = driver;
  mine.users += 1;
  return () => {
    mine.users -= 1;
    if (mine.users === 0 && driver === mine) {
      mine.dispose();
      driver = null;
    }
  };
}

/** The Bot folders' projects the directory last saw (one per app, not per hook instance). */
let lastFolderKey: { readonly environmentId: EnvironmentId | null; readonly key: string } | null = null;

/** T3's shell adds and drops projects live; the listing is re-read when its Bot folders change (QA-026). */
function noteFolderKey(environmentId: EnvironmentId, key: string, control: LauncherControl): void {
  const changed = lastFolderKey !== null && lastFolderKey.environmentId === environmentId && lastFolderKey.key !== key;
  lastFolderKey = { environmentId, key };
  if (changed) void refreshBotDirectory(launcherControlClient(control), environmentId);
}

/** When each slug that didn't resolve last asked for a fresh listing (epoch ms). */
const missingAskedAt = new Map<string, number>();
const MISSING_RETRY_MS = 10_000;

// ---- the Bots root, remembered per server ------------------------------------------------------

/** `{ [environmentId]: roots }`: where that server's Bot folders were when this browser last listed them. */
const ROOTS_KEY = "openbots:bot-roots:v1";
let rootsCache: { raw: string | null; value: Record<string, ReadonlyArray<string>> } | null = null;

function readRoots(): Record<string, ReadonlyArray<string>> {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(ROOTS_KEY);
  } catch {
    return {};
  }
  if (rootsCache?.raw === raw) return rootsCache.value;
  const value: Record<string, ReadonlyArray<string>> = {};
  try {
    const parsed = raw === null ? null : (JSON.parse(raw) as unknown);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      for (const [environmentId, roots] of Object.entries(parsed as Record<string, unknown>)) {
        if (Array.isArray(roots) && roots.length > 0 && roots.every((root) => typeof root === "string" && root.startsWith("/"))) value[environmentId] = roots;
      }
    }
  } catch {
    // corrupt: nothing known
  }
  rootsCache = { raw, value };
  return value;
}

function rememberRoots(environmentId: string, roots: ReadonlyArray<string>): void {
  const known = readRoots();
  if (JSON.stringify(known[environmentId] ?? null) === JSON.stringify(roots)) return;
  try {
    window.localStorage.setItem(ROOTS_KEY, JSON.stringify({ ...known, [environmentId]: roots }));
  } catch {
    // storage full or off: the chat fallback just knows less
  }
}

/**
 * Every spelling of a server's Bots root as this browser last listed it, or null when it never
 * did. For views that must work without the launcher token (the chat's fallback), which can then
 * still match Bot folders only under it.
 */
export function knownBotRoots(environmentId: string | null): ReadonlyArray<string> | null {
  return environmentId === null ? null : (readRoots()[environmentId] ?? null);
}

/** The last joined record of a Bot, with its environment, or null when none was seen. */
export function lastBotRecord(slug: string): { readonly environmentId: EnvironmentId; readonly record: BotRecord } | null {
  const record = latest?.records.find((candidate) => candidate.slug === slug);
  return latest && record ? { environmentId: latest.environmentId, record } : null;
}

// ---- hooks -----------------------------------------------------------------------------------

/** Every Bot of the active server. The same object for every reader until something in it changes. */
export function useBotDirectory(): BotDirectory {
  const environmentId = useActiveEnvironment()?.environmentId ?? null;
  const control = useLauncherControl();
  const core = useAtomValue(environmentId === null ? noServerAtom : directoryFamily(environmentId));

  useEffect(() => (control === null ? undefined : acquireDriver(control)), [control]);
  useEffect(() => {
    if (environmentId !== null && control !== null && core.folderKey !== null) noteFolderKey(environmentId, core.folderKey, control);
  }, [core.folderKey, control, environmentId]);
  // Read bot.json for every Bot folder T3 knows (once per folder; loadBotJson dedupes).
  useEffect(() => {
    if (environmentId !== null) for (const read of core.pendingRoots) loadBotJson(environmentId, read);
  }, [core.pendingRoots, environmentId]);
  useEffect(() => {
    if (environmentId !== null && core.directory.root !== null) rememberRoots(environmentId, core.directory.roots);
  }, [environmentId, core.directory.root, core.directory.roots]);

  if (environmentId === null) return NO_SERVER.directory;
  if (control === null) return noControlFor(core);
  return core.directory;
}

/**
 * One Bot by slug, or null (with the directory's status). A slug that doesn't resolve to a Bot
 * with a project re-reads the listing (at most every 10 s): it may have been made or deleted
 * elsewhere since the listing was read.
 */
export function useBotRecord(slug: string): { readonly directory: BotDirectory; readonly record: BotRecord | null } {
  const directory = useBotDirectory();
  const record = useMemo(() => directory.records.find((candidate) => candidate.slug === slug) ?? null, [directory.records, slug]);
  const missing = directory.status === "ready" && (record === null || record.project === null);
  useEffect(() => {
    if (!missing) return;
    const now = Date.now();
    if (now - (missingAskedAt.get(slug) ?? 0) < MISSING_RETRY_MS) return;
    missingAskedAt.set(slug, now);
    void refreshBotDirectory();
  }, [missing, slug]);
  return { directory, record };
}

const botCounts = new WeakMap<ReadonlyArray<BotRecord>, number>();

/** How many Bots the server has (null until the directory can tell, e.g. without a launcher token). */
export function useBotCount(): number | null {
  const directory = useBotDirectory();
  if (directory.root === null) return null;
  let count = botCounts.get(directory.records);
  if (count === undefined) {
    count = directory.records.filter((record) => record.spec !== null || record.project !== null).length;
    botCounts.set(directory.records, count);
  }
  return count;
}

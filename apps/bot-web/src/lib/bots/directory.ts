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
import { botFolderProjectKey, dropVanished, joinBotRecords, reuseRecords, splitUnfinishedDeletes, type BotRecord } from "@open-bots/bot-kit/bots";
import { makeControlClient, type BotsListing, type ControlClient } from "@open-bots/bot-kit/control";
import type { BotState } from "@open-bots/bot-kit/domain";
import type { EnvironmentId, ProjectSummary, ShellView } from "@open-bots/t3-adapter";
import { Atom } from "effect/reactivity";
import { useEffect, useMemo } from "react";

import { t3 } from "../../connection/client";
import { launcherControlClient, readLauncherControl, useLauncherControl, type LauncherControl } from "../../connection/control";
import { isSignedOut, mayKeep } from "../../connection/keptData";
import { useActiveEnvironment } from "../../connection/hooks";
import { launcherCli } from "../../connection/launcherCli";
import { appAtomRegistry } from "../atomRegistry";
import { botJsonOutcome, botJsonReadable, readBotJson } from "./botJson";
import { dropDirectorySnapshot, readDirectorySnapshot, writeDirectorySnapshot } from "./directorySnapshot";
import { toast } from "../toast";
import { createsInProgress } from "./cutCreates";
import { botName, forgetKnownNames } from "./knownNames";
import { makeSpecCache, type SpecRead } from "./specCache";

type ListingState =
  /** Not read in this page load yet. `previous`: the listing an earlier page load kept (directorySnapshot.ts). */
  | { readonly status: "idle"; readonly previous: BotsListing | null }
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
const IDLE: ListingState = { status: "idle", previous: null };
/**
 * Each server's Bot listing (kept while nobody reads it). Per server, so switching servers never
 * joins one server's listing with another's shell: the new one starts idle and is read. It starts
 * from the listing an earlier page load kept, when there is one (`restoreDirectory`).
 */
const listingFamily = Atom.family((environmentId: string) => Atom.make<ListingState>(restoreDirectory(environmentId)).pipe(Atom.keepAlive));
const inflight = new Map<string, Promise<void>>();

const listingState = (environmentId: string): ListingState => appAtomRegistry.get(listingFamily(environmentId));
const setListing = (environmentId: string, next: ListingState) => appAtomRegistry.set(listingFamily(environmentId), next);

const previousListing = (state: ListingState): BotsListing | null => (state.status === "ready" ? state.listing : state.previous);

// ---- the directory an earlier page load kept (directorySnapshot.ts) -----------------------------
//
// A page load starts from the last listing and bot.json texts this browser read for the server, so
// the roster and a Bot's header paint before the launcher and the server answer (or while they are
// out of reach). A restored listing shows its Bots and settles nothing: the directory stays
// `loading` and unconfirmed until the launcher answers in this page load, so nothing made or
// deleted elsewhere since reads as missing, and nothing acts on a count that may be old. Each
// restored bot.json is read again once the server's connection is up, a few at a time at idle
// moments (`revalidateInSteps`).

/** The listings that came from the kept copy, not from the launcher in this page load. */
const restoredListings = new WeakSet<BotsListing>();
/** Each server's restored bot.json copies, to read again once its connection is up. */
const restoredSpecs = new Map<string, ReadonlyArray<SpecRead>>();

function restoreDirectory(environmentId: string): ListingState {
  // Signed out, or too long without a connection the server accepted: nothing kept is shown, and it goes.
  if (!mayKeep(environmentId)) {
    dropDirectorySnapshot(environmentId);
    forgetKnownNames();
    return IDLE;
  }
  const snapshot = readDirectorySnapshot(environmentId);
  if (snapshot === null) return IDLE;
  restoredListings.add(snapshot.listing);
  for (const spec of snapshot.specs) specCache.store(environmentId, spec, spec.contents);
  restoredSpecs.set(environmentId, snapshot.specs.map(({ workspaceRoot, projectId, expected }) => ({ workspaceRoot, projectId, expected })));
  return { status: "idle", previous: snapshot.listing };
}

const saveTimers = new Map<string, ReturnType<typeof setTimeout>>();
const SAVE_AFTER_MS = 1_000;

/** Keeps what the launcher and the server answered for the next page load (a burst of reads saves once). */
function saveDirectorySoon(environmentId: string): void {
  if (saveTimers.has(environmentId)) return;
  saveTimers.set(
    environmentId,
    setTimeout(() => {
      saveTimers.delete(environmentId);
      const state = listingState(environmentId);
      // Only the launcher's own answer, only for the Bots last joined with it, and only while this
      // browser still holds the server's launcher token (a drop removes the copy: never put it back).
      if (state.status !== "ready" || latest?.environmentId !== environmentId || readLauncherControl(environmentId) === null || !mayKeep(environmentId)) return;
      const folders = new Set(latest.records.map((record) => record.workspaceRoot));
      // Without the install's salt: the next page load needs it only once the launcher answers.
      const { destinationSalt: _salt, ...listing } = state.listing;
      writeDirectorySnapshot(environmentId, { listing, specs: specCache.textsFor(environmentId).filter((spec) => folders.has(spec.workspaceRoot)) });
    }, SAVE_AFTER_MS),
  );
}

/**
 * Re-reads a server's Bot listing (the active one's by default; deduplicated while one is in
 * flight for that server). `control` is that server's launcher.
 */
export function refreshBotDirectory(
  control: ControlClient | null = launcherControlClient(),
  environmentId: string | null = readLauncherControl()?.environmentId ?? null,
): Promise<void> {
  if (control === null || environmentId === null) return Promise.resolve();
  // Signed out of this server: its Bots are not listed here until it accepts this browser again
  // (the connection coming back reads the listing: `recover`).
  if (isSignedOut(environmentId)) return Promise.resolve();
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
      // A token the launcher refuses shows nothing an earlier page load kept, and keeps nothing.
      if (refused) dropDirectorySnapshot(environmentId);
      // The same for any other answer that is not a listing (an older launcher, a failure of its
      // own): only a launcher that is out of reach leaves the kept Bots on screen.
      const kept = !result.ok && !unreachable && previous !== null && restoredListings.has(previous) ? null : previous;
      setListing(environmentId, result.ok ? { status: "ready", listing: result.value, at: Date.now() } : { status: "error", error, unreachable, refused, previous: kept, at: Date.now() });
      if (result.ok) saveDirectorySoon(environmentId);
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
//
// A folder's bot.json is in one of four states, and only one of them says a Bot isn't there
// (qa-fresh L-01: a read made before the server connected failed at once, was kept as "no
// bot.json", and the chat said "There's no Bot called …" until a focus event):
//   - read: the cache holds its text, or that the server said the folder has none;
//   - waiting: wanted while the server's connection isn't up (botJsonReadable): read the moment it is;
//   - reading: asked, or failed once and asked again shortly;
//   - failed: failed twice while connected; shown as such (one sentence, Retry) and still retried.
// A failed read never stands for "none", and never replaces a copy the cache holds.

/** See specCache.ts: a copy only stands for the project and state it was read for. */
const specCache = makeSpecCache();
const specInflight = new Set<string>();
/** Bumped when the cache (or a failure) changes, so the directory re-joins. */
const specVersionAtom = Atom.make(0).pipe(Atom.keepAlive);
const specKey = (environmentId: string, workspaceRoot: string) => `${environmentId}\u0000${workspaceRoot}`;
/** T3's error for a file that isn't there (a folder with no bot.json). */
export { MISSING_FILE } from "./botJson";
/** Focus and visibility re-read every copy, at most this often. */
const REVALIDATE_MS = 5_000;
const revalidatedAt = new Map<string, number>();

/** Reads wanted while their server wasn't connected, read when it is (by folder key). */
const waiting = new Map<string, { readonly environmentId: EnvironmentId; readonly read: SpecRead }>();
/** Reads that failed while connected, and their next try (1 s, 2 s, 4 s… up to 30 s). */
const failures = new Map<string, { readonly environmentId: EnvironmentId; readonly read: SpecRead; readonly error: string; readonly attempts: number; timer: ReturnType<typeof setTimeout> | null }>();
/** A read that failed this many times in a row is shown as failed (one quick retry is silent). */
const SHOWN_AFTER = 2;
const SPEC_RETRY_MAX_MS = 30_000;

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

const sameRead = (a: SpecRead, b: SpecRead) => a.workspaceRoot === b.workspaceRoot && a.projectId === b.projectId && a.expected === b.expected;

function clearFailure(key: string): void {
  const failure = failures.get(key);
  if (failure === undefined) return;
  if (failure.timer !== null) clearTimeout(failure.timer);
  failures.delete(key);
  if (failure.attempts >= SHOWN_AFTER) bumpSpecsSoon();
}

/** A read that got no answer: waits for the connection if that is why, else is tried again with backoff. */
function noteFailure(environmentId: EnvironmentId, read: SpecRead, error: string): void {
  const key = specKey(environmentId, read.workspaceRoot);
  if (!botJsonReadable(environmentId)) {
    // The connection went (or never came): not a failure of this file, read again when it is up.
    waiting.set(key, { environmentId, read });
    return;
  }
  const previous = failures.get(key);
  if (previous?.timer) clearTimeout(previous.timer);
  const attempts = (previous && sameRead(previous.read, read) ? previous.attempts : 0) + 1;
  const entry = { environmentId, read, error, attempts, timer: null as ReturnType<typeof setTimeout> | null };
  entry.timer = setTimeout(() => {
    entry.timer = null;
    // Nobody reads the directory now: the next reader's driver tries it (readWhenConnected).
    if (driver !== null) loadBotJson(environmentId, read);
  }, Math.min(SPEC_RETRY_MAX_MS, 1000 * 2 ** (attempts - 1)));
  failures.set(key, entry);
  if (attempts === SHOWN_AFTER || (attempts > SHOWN_AFTER && previous?.error !== error)) bumpSpecsSoon();
}

/**
 * Reads a Bot's bot.json for the project and state it is read for (once at a time per folder).
 * `revalidate`: a re-read of a copy that is still in use, which a failed read leaves as it was.
 */
function loadBotJson(environmentId: EnvironmentId, read: SpecRead, { revalidate = false } = {}) {
  const key = specKey(environmentId, read.workspaceRoot);
  if (specInflight.has(key)) return;
  if (!botJsonReadable(environmentId)) {
    // Not connected yet: a read now fails without asking anything. Read when the connection is up.
    if (!revalidate) waiting.set(key, { environmentId, read });
    return;
  }
  waiting.delete(key);
  // Already failed and due again shortly: the timer reads it (an explicit retry clears it first).
  const failure = failures.get(key);
  if (!revalidate && failure?.timer && sameRead(failure.read, read)) return;
  specInflight.add(key);
  void readBotJson({ environmentId, workspaceRoot: read.workspaceRoot }).then((result) => {
    specInflight.delete(key);
    const outcome = botJsonOutcome(result);
    if (outcome.kind === "failed") {
      if (!revalidate) noteFailure(environmentId, read, outcome.error);
      return;
    }
    clearFailure(key);
    specCache.store(environmentId, read, outcome.kind === "found" ? outcome.contents : null);
    bumpSpecsSoon();
    saveDirectorySoon(environmentId);
  });
}

/** The server's connection is up: every read that waited for it, and every failed one, goes now. */
function readWhenConnected(environmentId: EnvironmentId): void {
  for (const [key, entry] of [...waiting]) {
    if (entry.environmentId !== environmentId) continue;
    waiting.delete(key);
    loadBotJson(environmentId, entry.read);
  }
  retryBotJsons(environmentId);
  // The copies an earlier page load kept are shown already: each is read again, once.
  const restored = restoredSpecs.get(environmentId);
  if (restored !== undefined) {
    restoredSpecs.delete(environmentId);
    revalidateInSteps(environmentId, restored);
  }
}

/** Kept copies read again in one step: the rest wait for the page's next idle moment. */
export const KEPT_READS_PER_STEP = 20;
/** The longest a step waits for an idle moment; a browser with no idle callbacks (Safari) waits KEPT_STEP_FALLBACK_MS. */
const KEPT_STEP_TIMEOUT_MS = 1_000;
const KEPT_STEP_FALLBACK_MS = 16;

/**
 * Reads `reads` again (copies shown already) a step at a time, each step at an idle moment. All at
 * once, as the connection came up, they were 300 reads on the socket and the main thread beside the
 * open chat's own first load at 300 Bots (a median 35 to 270 ms later to take typing:
 * docs/dev/performance.md, "At 300 Bots: the kept bot.json copies").
 */
function revalidateInSteps(environmentId: EnvironmentId, reads: ReadonlyArray<SpecRead>): void {
  let next = 0;
  const step = () => {
    for (const read of reads.slice(next, next + KEPT_READS_PER_STEP)) loadBotJson(environmentId, read, { revalidate: true });
    next += KEPT_READS_PER_STEP;
    if (next < reads.length) later(step);
  };
  const later = (task: () => void) => {
    if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(task, { timeout: KEPT_STEP_TIMEOUT_MS });
    else window.setTimeout(task, KEPT_STEP_FALLBACK_MS);
  };
  later(step);
}

/** Tries every failed bot.json read of a server again now (the chat's Retry; a reconnect). */
export function retryBotJsons(environmentId: EnvironmentId): void {
  for (const failure of [...failures.values()]) {
    if (failure.environmentId !== environmentId) continue;
    if (failure.timer !== null) clearTimeout(failure.timer);
    failure.timer = null;
    loadBotJson(environmentId, failure.read);
  }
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
  waiting.delete(specKey(environmentId, workspaceRoot));
  clearFailure(specKey(environmentId, workspaceRoot));
  bumpSpecs();
  saveDirectorySoon(environmentId);
}

/** Seed the cache with contents this client just wrote for that project (no read-back round trip). */
export function primeBotJson(environmentId: string, workspaceRoot: string, contents: string, projectId: string, replaces: string | null = null): void {
  specCache.prime(environmentId, workspaceRoot, projectId, contents, replaces);
  bumpSpecs();
  saveDirectorySoon(environmentId);
}

// ---- the directory ----------------------------------------------------------------------------

/** A Bot whose bot.json the directory has no copy of yet: being read (or waiting for the connection), or failed. */
export type SpecReadStatus = { readonly status: "reading" } | { readonly status: "failed"; readonly error: string };

export interface BotDirectory {
  /**
   * no-server: pair first. no-control: this browser has no launcher token (pair again).
   * loading: the listing, the shell or some Bot's bot.json isn't read yet (`records` may already
   * hold the Bots an earlier page load kept: shown, not settled). ready: every Bot is read (or
   * failed: `unread`).
   */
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
   * The Bots (by slug) whose bot.json isn't read: their record's `spec` is null for that reason,
   * not because the folder has none. A slug not here with a null spec and no `specProblem` has no
   * bot.json (the server said so).
   */
  readonly unread: ReadonlyMap<string, SpecReadStatus>;
  /**
   * The server and the launcher answered in this page load: the shell is live and the listing is
   * the launcher's, not this browser's kept copies, so a Bot that isn't in `records` (or has no
   * project) isn't on this server. Until then, an absence proves nothing.
   */
  readonly confirmed: boolean;
  /**
   * This install's salt for known-destination ids (chat `knownDestinationId`), from the launcher's
   * listing; null until known, or from a launcher that predates it (then no history is kept).
   */
  readonly destinationSalt: string | null;
}

const EMPTY: ReadonlyArray<BotRecord> = [];
const NONE_UNREAD: ReadonlyMap<string, SpecReadStatus> = new Map();
const READING: SpecReadStatus = { status: "reading" };
const NO_ROOTS: ReadonlyArray<string> = [];
const NOTHING_TAKEN: ReadonlySet<string> = new Set();

/** One server's directory plus what its readers' effects need (shared by every hook). */
interface DirectoryCore {
  readonly directory: BotDirectory;
  /** Bots whose bot.json must be read (again) before it is shown (sorted by folder). */
  readonly pendingRoots: ReadonlyArray<SpecRead>;
  /** The shell's projects on Bot folders (bot-kit `botFolderProjectKey`), null before both load. */
  readonly folderKey: string | null;
  /** Bots (slugs, one per line; "" none) whose delete was cut off after the server's part: to finish (`finishCutDeletes`). */
  readonly finishDeletes: string;
  /**
   * Once the directory is confirmed: the launcher's creates in progress, each with the server's
   * projects on its folder (JSON of `createsInProgress`), for this tab to settle its cut-off create
   * (`cutCreates.ts`). Null before, and null while a re-read is in flight or the launcher is out of
   * reach (the listing kept then was read before anything since).
   */
  readonly creating: string | null;
  /** When the listing `creating` comes from was read (ms, this page's clock); null with `creating`. */
  readonly listedAt: number | null;
  /** Once confirmed: the ids of every project the server has (one per line), for a create's late project (`cutCreates.ts`). "" before. */
  readonly projectIds: string;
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
  a.status === b.status &&
  a.error === b.error &&
  a.environmentId === b.environmentId &&
  a.root === b.root &&
  a.roots === b.roots &&
  a.taken === b.taken &&
  a.records === b.records &&
  a.unread === b.unread &&
  a.confirmed === b.confirmed &&
  a.destinationSalt === b.destinationSalt;
const sameUnread = (a: ReadonlyMap<string, SpecReadStatus>, b: ReadonlyMap<string, SpecReadStatus>) =>
  a.size === b.size && [...a].every(([slug, read]) => {
    const other = b.get(slug);
    return other !== undefined && other.status === read.status && (read.status !== "failed" || (other.status === "failed" && other.error === read.error));
  });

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
  let unread: ReadonlyMap<string, SpecReadStatus> = NONE_UNREAD;
  let previous: DirectoryCore | null = null;
  // What this join found no usable copy for (filled by specFor while joining): to read, and why
  // each Bot's spec is missing.
  let toRead: Array<SpecRead> = [];
  let unreadNow = new Map<string, SpecReadStatus>();
  const specFor = ({ slug, project, state }: { readonly slug: string; readonly project: ProjectSummary; readonly state: BotState | null }) => {
    const read = { workspaceRoot: project.workspaceRoot, projectId: project.id, expected: state?.generated["bot.json"] ?? null };
    const copy = specCache.lookup(environmentId, read);
    if (copy !== null) return copy.contents;
    const failure = failures.get(specKey(environmentId, read.workspaceRoot));
    if (failure !== undefined && failure.attempts >= SHOWN_AFTER && sameRead(failure.read, read)) {
      unreadNow.set(slug, { status: "failed", error: failure.error });
    } else {
      toRead.push(read);
      unreadNow.set(slug, READING);
    }
    return null;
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
          unread: NONE_UNREAD,
          confirmed: false,
          destinationSalt: null,
        },
        pendingRoots: NO_READS,
        folderKey: null,
        finishDeletes: "",
        creating: null,
        listedAt: null,
        projectIds: "",
      };
    } else {
      // A Bot whose project the shell dropped since this listing was read is gone (deleted
      // elsewhere): no dead row while the listing is re-read. A Bot whose cached bot.json was
      // read for another project or state has no spec until it is re-read (never an old persona
      // or a false drift warning).
      toRead = [];
      unreadNow = new Map();
      const joined = joinBotRecords({ listing, projects: shell.projects, threads: shell.threads, specFor });
      // A delete cut off after the server's part (QA a-01): no row, and finished once the server
      // has confirmed it has no project for it.
      const cut = splitUnfinishedDeletes(listing, joined);
      records = reuseRecords(records, dropVanished(cut.shown, withProjectFor(listing)));
      if (folderKey.listing !== listing || folderKey.projects !== shell.projects) {
        folderKey = { listing, projects: shell.projects, value: botFolderProjectKey(shell.projects, roots.value) };
      }
      const sorted = toRead.toSorted((a, b) => a.workspaceRoot.localeCompare(b.workspaceRoot));
      if (!sameReads(sorted, pending)) pending = sorted;
      if (!sameUnread(unreadNow, unread)) unread = unreadNow.size === 0 ? NONE_UNREAD : unreadNow;
      latest = { environmentId, records };
      // The kept listing: the launcher has not answered in this page load (yet, or it is out of reach).
      const restored = restoredListings.has(listing);
      const confirmed = shell.status === "live" && !restored;
      next = {
        directory: {
          status: pending.length > 0 || restored ? "loading" : "ready",
          error: state.status === "error" ? state.error : null,
          environmentId,
          root: listing.root,
          roots: roots.value,
          taken: taken.value,
          records,
          unread,
          confirmed,
          destinationSalt: typeof listing.destinationSalt === "string" ? listing.destinationSalt : null,
        },
        pendingRoots: pending,
        folderKey: folderKey.value,
        finishDeletes: confirmed ? cut.finish.join("\n") : "",
        // Only the launcher's current answer: a cut-off create is judged by a listing read after it.
        creating: confirmed && state.status === "ready" ? JSON.stringify(createsInProgress(listing, shell.projects)) : null,
        listedAt: confirmed && state.status === "ready" ? state.at : null,
        projectIds: confirmed ? shell.projects.map((project) => project.id).join("\n") : "",
      };
    }
    if (previous !== null && sameDirectory(previous.directory, next.directory) && previous.pendingRoots === next.pendingRoots && previous.folderKey === next.folderKey && previous.finishDeletes === next.finishDeletes && previous.creating === next.creating && previous.listedAt === next.listedAt && previous.projectIds === next.projectIds) return previous;
    previous = next;
    return next;
  });
}

const directoryFamily = Atom.family(makeDirectoryAtom);
const NO_SERVER: DirectoryCore = {
  directory: { status: "no-server", error: null, environmentId: null, root: null, roots: NO_ROOTS, taken: NOTHING_TAKEN, records: EMPTY, unread: NONE_UNREAD, confirmed: false, destinationSalt: null },
  pendingRoots: NO_READS,
  folderKey: null,
  finishDeletes: "",
  creating: null,
  listedAt: null,
  projectIds: "",
};
const noServerAtom = Atom.make(NO_SERVER);

/** Without a launcher token: the directory can't list Bots (one object per server's core). */
const noControl = new WeakMap<DirectoryCore, BotDirectory>();
function noControlFor(core: DirectoryCore): BotDirectory {
  let directory = noControl.get(core);
  if (directory === undefined) {
    directory = { status: "no-control", error: null, environmentId: core.directory.environmentId, root: null, roots: NO_ROOTS, taken: core.directory.taken, records: EMPTY, unread: NONE_UNREAD, confirmed: false, destinationSalt: null };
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

/** Per server: the launcher token the directory's readers last read with. */
const readWith = new Map<string, string>();

/**
 * The token changed (v0.5's shared one swapped for this browser's own as the page loads, or a
 * re-pair): a listing read with the old one may have been refused (401, "connect this browser
 * again") or still be on its way to that. Once it is in, a listing that didn't come is read again
 * with this token (the first visit after an update showed no Bots until a reload).
 */
function rereadAfterTokenChange(client: ControlClient, environmentId: string): void {
  void (inflight.get(environmentId) ?? Promise.resolve()).then(() => {
    const state = listingState(environmentId);
    if (state.status !== "error" && state.status !== "idle") return;
    clearRetry(environmentId);
    void refreshBotDirectory(client, environmentId);
  });
}

function acquireDriver(control: LauncherControl): () => void {
  const client = makeControlClient(control);
  const environmentId = control.environmentId as EnvironmentId;
  const before = readWith.get(environmentId);
  readWith.set(environmentId, control.token);
  if (before !== undefined && before !== control.token) rereadAfterTokenChange(client, environmentId);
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
    // listing that failed is read at once, not at the next focus change (QA pass 2, B6), and so is
    // every bot.json that waited for the connection or failed (qa-fresh L-01).
    const onOnline = () => recover(client, environmentId);
    const connection = t3.servers.connectionAtom(environmentId);
    let wasReady = appAtomRegistry.get(connection)?.ready === true;
    const releaseConnection = appAtomRegistry.subscribe(connection, () => {
      const ready = appAtomRegistry.get(connection)?.ready === true;
      if (ready && !wasReady) {
        recover(client, environmentId);
        readWhenConnected(environmentId);
      }
      wasReady = ready;
    });
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    // Reads left from before (no reader then, or another server's driver): go now if they can.
    if (wasReady) queueMicrotask(() => readWhenConnected(environmentId));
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

/** The cut-off deletes this page is finishing (`<environmentId>\0<slug>`): each once at a time. */
const finishing = new Set<string>();

/**
 * Finishes the deletes cut off after the server's part (the person confirmed them; the page
 * reloaded or closed before the folder delete was sent): the folder delete, which takes the rest
 * of the Bot's records at the launcher with it, then a fresh listing. Says how it ended, as the
 * delete itself does. Not from a phone (a device token can't delete a Bot).
 */
export function finishCutDeletes(environmentId: string, client: ControlClient, slugs: ReadonlyArray<string>): void {
  for (const slug of slugs) {
    const key = `${environmentId}\u0000${slug}`;
    if (finishing.has(key)) continue;
    finishing.add(key);
    const name = botName(null, slug);
    void client
      .removeBotFolder(slug)
      .then(async (result) => {
        await refreshBotDirectory(client, environmentId);
        if (result.ok) {
          toast({ title: `Deleted ${name}` });
          return;
        }
        toast({ type: "error", title: `Couldn't finish deleting ${name}`, description: result.error, actionProps: { children: "Retry", onClick: () => finishCutDeletes(environmentId, client, [slug]) } });
      })
      .finally(() => finishing.delete(key));
  }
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

/**
 * What a record's spec is, from the four facts a null spec can mean (qa-fresh L-01): read
 * (`ready`), read but not a BotSpec (`invalid`), not read yet (`reading`: being read or waiting
 * for the connection), a read that keeps failing (`failed`), or a folder the server says has no
 * bot.json (`none`). Only `none` says the Bot isn't there.
 */
export type BotSpecState =
  | { readonly status: "ready"; readonly spec: NonNullable<BotRecord["spec"]> }
  | { readonly status: "invalid"; readonly problem: string }
  | { readonly status: "reading" }
  | { readonly status: "failed"; readonly error: string }
  | { readonly status: "none" };

export function botSpecState(directory: Pick<BotDirectory, "unread">, record: BotRecord): BotSpecState {
  if (record.spec !== null) return { status: "ready", spec: record.spec };
  if (record.specProblem !== null) return { status: "invalid", problem: record.specProblem };
  const unread = directory.unread.get(record.slug);
  if (unread !== undefined) return unread.status === "failed" ? { status: "failed", error: unread.error } : { status: "reading" };
  return { status: "none" };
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
  useEffect(() => {
    if (environmentId !== null && control !== null && !control.device && core.finishDeletes !== "") finishCutDeletes(environmentId, makeControlClient(control), core.finishDeletes.split("\n"));
  }, [core.finishDeletes, control, environmentId]);

  if (environmentId === null) return NO_SERVER.directory;
  if (control === null) return noControlFor(core);
  return core.directory;
}

/**
 * The active server's creates in progress once its directory is confirmed (null before, or
 * without a server): `{ slug, projectIds }` each, as JSON (`DirectoryCore.creating`), and the ids
 * of the server's projects, one per line (`DirectoryCore.projectIds`); `listedAt`: when that
 * listing was read.
 */
export function useCreatesInProgress(): { readonly environmentId: EnvironmentId | null; readonly creating: string | null; readonly listedAt: number | null; readonly projectIds: string } {
  const environmentId = useActiveEnvironment()?.environmentId ?? null;
  const core = useAtomValue(environmentId === null ? noServerAtom : directoryFamily(environmentId));
  return { environmentId, creating: core.creating, listedAt: core.listedAt, projectIds: core.projectIds };
}

/**
 * One Bot by slug, or null (with the directory's status). A slug that doesn't resolve to a Bot
 * with a project re-reads the listing (at most every 10 s): it may have been made or deleted
 * elsewhere since the listing was read.
 */
export function useBotRecord(slug: string): { readonly directory: BotDirectory; readonly record: BotRecord | null } {
  const directory = useBotDirectory();
  const record = useMemo(() => directory.records.find((candidate) => candidate.slug === slug) ?? null, [directory.records, slug]);
  const missing = directory.status === "ready" && directory.confirmed && (record === null || record.project === null);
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

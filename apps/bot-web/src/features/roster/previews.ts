/**
 * Roster previews (the newest message of an idle or unread Bot, and what a waiting Bot asks),
 * fetched on demand and cached in memory. T3's shell rows carry no message text and name a
 * pending request only by kind, so each preview is one `t3.thread.fetchPreview` (mount the
 * thread, read, unmount); nothing stays subscribed.
 *
 *   - only rows on screen ask (usePreviewRequest): idle and unread ones for their message,
 *     needs-you ones for what the request is about ("Wants to use Notes"); working rows say what
 *     they do from the shell;
 *   - one fetch per revision of a thread (its `latestRunCompletedAt`, plus the pending request's
 *     id while it waits), at most two at a time, a sidebar row on screen first (never behind a long
 *     list's asks: Tasks with hundreds of rows); a fetch at least as new that also read the request serves an ask without it, so two lists asking one chat differently never fetch it
 *     in turn forever (qa-2 d-14: Tasks asked a card's chat with and without the card);
 *   - the last value stays until a newer one arrives, across route changes and remounts;
 *   - queued fetches are dropped when no roster list is mounted.
 */
import { stripBudgetSnippet } from "@open-bots/bot-kit/limits";
import type { EnvironmentId, ThreadId, ThreadPreview } from "@open-bots/t3-adapter";
import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";

import { t3 } from "../../connection/client";
import { runCommand } from "../../lib/commands";

/** What a fetch was asked for: the run completion it waited for (null: none), and the request it read. */
interface Revision {
  readonly completedAt: number | null;
  readonly pendingRequestId: string | null;
}

interface Entry extends Revision {
  readonly preview: ThreadPreview | null;
}

const MAX_ENTRIES = 300;
const MAX_IN_FLIGHT = 2;
const cache = new Map<string, Entry>();
interface Job extends Revision {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}
const wanted = new Map<string, Job>();
/** Thread key → the revision being fetched. */
const inFlight = new Map<string, Revision>();
const listeners = new Set<() => void>();
let version = 0;
let mountedLists = 0;

const keyOf = (environmentId: string, threadId: string) => `${environmentId}\u0000${threadId}`;

function emit() {
  version += 1;
  for (const listener of listeners) listener();
}

function pump() {
  for (const [key, job] of wanted) {
    if (inFlight.size >= MAX_IN_FLIGHT) return;
    if (inFlight.has(key)) continue;
    wanted.delete(key);
    inFlight.set(key, job);
    // The fetch waits until the thread has the run (and the request) the shell showed.
    const notBefore = job.completedAt === null ? null : new Date(job.completedAt).toISOString();
    void runCommand(t3.thread.fetchPreview, { environmentId: job.environmentId, threadId: job.threadId, notBefore, pendingRequestId: job.pendingRequestId }).then((result) => {
      inFlight.delete(key);
      if (result.ok) {
        cache.delete(key);
        // A person's message without the budget line OpenBots added for the Bot (bot-kit limits/budgetLine.ts).
        const preview = result.value !== null && result.value.role === "user" ? { ...result.value, text: stripBudgetSnippet(result.value.text) } : result.value;
        cache.set(key, { completedAt: job.completedAt, pendingRequestId: job.pendingRequestId, preview });
        while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value!);
        emit();
      }
      pump();
    });
  }
}

/**
 * The revision a preview is good for: the thread's latest completed run ("none" before one), and
 * the request it waits on, if any (bot-mobile keys its own previews the same way).
 */
export const previewRevision = (latestRunCompletedAt: number | null, pendingRequestId: string | null = null) =>
  `${latestRunCompletedAt === null ? "none" : String(latestRunCompletedAt)}${pendingRequestId === null ? "" : `|${pendingRequestId}`}`;

/**
 * A fetch of `have` answers an ask for `want`: it waited for that run or a newer one, and read the
 * request the ask names (an ask without one takes any). Not the other way round: a fetch without
 * the request never says what the card is about.
 */
const serves = (have: Revision | undefined, want: Revision) =>
  have !== undefined &&
  (want.completedAt === null || (have.completedAt !== null && have.completedAt >= want.completedAt)) &&
  (want.pendingRequestId === null || have.pendingRequestId === want.pendingRequestId);

/**
 * Asks for a thread's preview unless the cache already serves this revision (or a fetch on the way will).
 * `first`: a row on screen in the sidebar asks; its fetch goes before every queued one, so it never
 * waits behind a long list's (Tasks with hundreds of rows).
 */
export function requestPreview(environmentId: EnvironmentId, threadId: ThreadId, completedAt: number | null, pendingRequestId: string | null = null, first = false): void {
  const want = { completedAt, pendingRequestId };
  const key = keyOf(environmentId, threadId);
  const cached = cache.get(key);
  const queued = wanted.get(key);
  if (serves(cached, want) || serves(inFlight.get(key), want)) return;
  if (serves(queued, want)) {
    if (first) queueFirst(key, queued!);
    return;
  }
  // One fetch that serves this ask and the one queued before it, never as old as what is cached:
  // asks that differ then meet in one answer instead of each fetching over the other.
  const newest = [completedAt, queued?.completedAt ?? null, cached?.completedAt ?? null].reduce<number | null>((max, at) => (at !== null && (max === null || at > max) ? at : max), null);
  const job = { environmentId, threadId, completedAt: newest, pendingRequestId: pendingRequestId ?? queued?.pendingRequestId ?? null };
  if (first) queueFirst(key, job);
  else wanted.set(key, job);
  pump();
}

/** Puts a job at the front of the queue (`wanted` keeps insertion order). */
function queueFirst(key: string, job: Job) {
  const after = [...wanted].filter(([other]) => other !== key);
  wanted.clear();
  wanted.set(key, job);
  for (const [other, queued] of after) wanted.set(other, queued);
}

/** The last fetched preview of a thread (possibly of an older revision), or undefined. */
export function cachedPreview(environmentId: string, threadId: string): ThreadPreview | null | undefined {
  return cache.get(keyOf(environmentId, threadId))?.preview;
}

/** Calls `listener` whenever a preview arrives (`previewVersion` then says which); returns the unsubscribe. */
export function subscribePreviews(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Moves on each time a preview arrives. */
export const previewVersion = () => version;

/** Re-renders when any preview arrives. */
export function usePreviewVersion(): number {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => version,
    () => version,
  );
}

/** Marks a roster list as mounted; the last one to unmount drops queued (not running) fetches. */
export function usePreviewScope(): void {
  useEffect(() => {
    mountedLists += 1;
    return () => {
      mountedLists -= 1;
      if (mountedLists === 0) wanted.clear();
    };
  }, []);
}

let observer: IntersectionObserver | null = null;
const visibility = new Map<Element, (visible: boolean) => void>();

function sharedObserver(): IntersectionObserver | null {
  if (typeof IntersectionObserver === "undefined") return null;
  observer ??= new IntersectionObserver(
    (entries) => {
      for (const entry of entries) visibility.get(entry.target)?.(entry.isIntersecting);
    },
    { rootMargin: "120px 0px" },
  );
  return observer;
}

/** Whether `ref`'s element is on screen (or near it); true where IntersectionObserver is missing. */
export function useOnScreen(ref: RefObject<Element | null>, enabled: boolean): boolean {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const element = ref.current;
    const io = sharedObserver();
    if (!enabled || element === null) return;
    if (io === null) {
      setVisible(true);
      return;
    }
    visibility.set(element, setVisible);
    io.observe(element);
    return () => {
      io.unobserve(element);
      visibility.delete(element);
    };
  }, [ref, enabled]);
  return visible;
}

/** For a roster row: asks for its preview while it is on screen and idle, unread or waiting on a request. */
export function usePreviewRequest(
  environmentId: EnvironmentId | null,
  row: { readonly threadId: string | null; readonly status: string; readonly latestRunCompletedAt: number | null; readonly pendingRequestId: string | null; readonly opensThreadId?: string | null },
) {
  const ref = useRef<HTMLElement | null>(null);
  const pendingRequestId = row.status === "needs-you" ? row.pendingRequestId : null;
  // A card in a side chat: that chat's preview says what the card is about (the home chat's says nothing of it).
  const threadId = (pendingRequestId !== null ? row.opensThreadId : null) ?? row.threadId;
  const wants = environmentId !== null && threadId !== null && (row.status === "idle" || row.status === "unread" || pendingRequestId !== null);
  const visible = useOnScreen(ref, wants);
  const completedAt = threadId === row.threadId ? row.latestRunCompletedAt : null;
  useEffect(() => {
    if (wants && visible && environmentId !== null && threadId !== null) requestPreview(environmentId, threadId as ThreadId, completedAt, pendingRequestId, true);
  }, [wants, visible, environmentId, threadId, completedAt, pendingRequestId]);
  return ref;
}

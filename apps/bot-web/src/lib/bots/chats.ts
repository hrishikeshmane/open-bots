/**
 * A Bot's chats in bot-web (docs/hld/side-chats.md): the list (`useBotChats`, from the shell's
 * threads, archived ones and the routines) and the actions with the app's real dependencies
 * (chatsCore.ts). Pages call these and render the result.
 */
import { useAtomValue } from "@effect/atom-react";
import { botChats, firstMessageTitle, handoffChatThreads, nextChatTitle, routineChatLinks, routineRunCandidates, type BotChat, type ChatLink } from "@open-bots/bot-kit/bots";
import { randomUUID } from "@open-bots/bot-ui/lib/utils";
import type { EnvironmentId, ModelRef } from "@open-bots/t3-adapter";
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";

import { t3 } from "../../connection/client";
import { appAtomRegistry } from "../atomRegistry";
import { launcherControlClient } from "../../connection/control";
import { useShellState } from "../../connection/hooks";
import { runCommand } from "../commands";
import { useBotHandoffs } from "../handoffs";
import { makeChatActions } from "./chatsCore";
import { lastBotRecord, refreshBotDirectory, useBotRecord } from "./directory";
import type { ActionResult } from "./lifecycleCore";
import { modelPickLanded } from "./pickHolds";
import { markChatRenamed, wasChatRenamed } from "./renamedChats";

const actions = makeChatActions({
  createChat: (input) => runCommand(t3.bots.createChat, input),
  renameChat: (input) => runCommand(t3.bots.renameChat, input),
  archiveChat: (input) => runCommand(t3.bots.archiveChat, input),
  refresh: refreshBotDirectory,
  newId: () => randomUUID(),
  now: () => new Date().toISOString(),
});

export interface BotChats {
  readonly environmentId: EnvironmentId | null;
  readonly home: BotChat | null;
  /** Side chats, newest activity first. */
  readonly chats: ReadonlyArray<BotChat>;
  readonly archived: ReadonlyArray<BotChat>;
  /** The home chat's chips: routine runs in a fresh chat, oldest first. */
  readonly links: ReadonlyArray<ChatLink>;
  /** False until the server's threads are loaded. */
  readonly loaded: boolean;
}

const NONE: BotChats = { environmentId: null, home: null, chats: [], archived: [], links: [], loaded: false };

/**
 * Which routine started each thread, as its first run's message says (adapter `threadRoutine`):
 * read once per thread and page load (a thread's start never changes), one at a time.
 */
const runRoutineCache = new Map<string, string | null>();
const asked = new Set<string>();
const runRoutineListeners = new Set<() => void>();
let runRoutineVersion = 0;
let queue: Promise<void> = Promise.resolve();
const cacheKey = (environmentId: string, threadId: string) => `${environmentId}\u0000${threadId}`;
const subscribeRunRoutines = (listener: () => void) => {
  runRoutineListeners.add(listener);
  return () => runRoutineListeners.delete(listener);
};

function useRunRoutines(environmentId: EnvironmentId | null, threadIds: ReadonlyArray<string>): ReadonlyMap<string, string | null> {
  const version = useSyncExternalStore(subscribeRunRoutines, () => runRoutineVersion);
  const idsKey = threadIds.join("\n");
  useEffect(() => {
    if (environmentId === null) return;
    for (const threadId of threadIds) {
      const key = cacheKey(environmentId, threadId);
      if (asked.has(key)) continue;
      asked.add(key);
      queue = queue.then(async () => {
        const result = await runCommand(t3.bots.threadRoutine, { environmentId, threadId });
        // Not known yet (no run) or not read: ask again on a later visit; title and time meanwhile.
        if (!result.ok || !result.value.known) {
          asked.delete(key);
          return;
        }
        runRoutineCache.set(key, result.value.routineId);
        runRoutineVersion += 1;
        for (const listener of runRoutineListeners) listener();
      });
    }
    // threadIds is compared by its key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [environmentId, idsKey]);
  return useMemo(() => {
    const known = new Map<string, string | null>();
    if (environmentId === null) return known;
    for (const threadId of threadIds) {
      const key = cacheKey(environmentId, threadId);
      if (runRoutineCache.has(key)) known.set(threadId, runRoutineCache.get(key) ?? null);
    }
    return known;
    // version: the cache changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [environmentId, idsKey, version]);
}

/**
 * The chats of the Bot called `slug` (none when it isn't one, or has no project). `archived`: also
 * read the server's archived threads (one query, apart from the shell: the Chats list and a side
 * chat's page); without it `archived` is empty.
 */
export function useBotChats(slug: string | null, options: { readonly archived?: boolean } = {}): BotChats {
  const { directory, record } = useBotRecord(slug ?? "");
  const environmentId = slug === null ? null : directory.environmentId;
  const shell = useShellState(environmentId);
  const withArchived = options.archived === true;
  const archive = useAtomValue(t3.shell.archivedAtom(withArchived ? environmentId : null));
  const routines = useAtomValue(t3.routines.listAtom(environmentId));
  const projectId = record?.project?.id ?? null;
  const homeThreadId = record?.homeThread?.id ?? null;
  // The shell keeps only the server's 25 newest settled chats (T3 #24723): the Bot's older ones come
  // from their own pages (research 29 R6), read only when the shell says it left some out.
  const older = useAtomValue(t3.shell.olderChatsAtom(environmentId, projectId));
  const made = record?.state?.chatThreadIds;
  // Earlier home chats (Start fresh): listed as "Before 21 Oct", never deleted alone.
  const previous = record?.state?.previousThreadIds;
  // The chats handoffs ran in, from the ledger (never a title): folded in their own row.
  const ledger = useBotHandoffs(slug);
  // …and the chats the ledger names apart from its records (an earlier attempt's, a trimmed record's).
  const handoffThreads = useMemo(() => {
    if (slug === null) return new Map<string, string>();
    const out = new Map(handoffChatThreads(ledger.records, slug));
    for (const chat of ledger.chats) if (chat.botId === slug && !out.has(chat.threadId)) out.set(chat.threadId, chat.recordId);
    return out;
  }, [ledger.records, ledger.chats, slug]);
  // The live shell's threads, then the older settled ones it left out (the shell wins: one that
  // woke up is in it again).
  const threads = useMemo(() => {
    if (shell === null) return null;
    if (older.threads.length === 0) return shell.threads;
    const live = new Set(shell.threads.map((thread) => thread.id));
    return [...shell.threads, ...older.threads.filter((thread) => !live.has(thread.id))];
  }, [shell, older.threads]);
  // A thread unarchived since the archive was read is in the shell again: the shell wins.
  const archivedThreads = useMemo(() => {
    const active = new Set((shell?.threads ?? []).map((thread) => thread.id));
    return [...(shell?.archivedThreads ?? []), ...archive.threads].filter((thread, index, all) => !active.has(thread.id) && all.findIndex((other) => other.id === thread.id) === index);
  }, [shell, archive.threads]);
  // Threads named like a routine: their first run's message says whether a routine started them.
  const candidates = useMemo(
    () =>
      slug === null || threads === null
        ? []
        : routineRunCandidates({ projectId, homeThreadId, threads: [...threads, ...archivedThreads], routines: routines.routines, ...(made ? { madeThreadIds: made } : {}) }),
    [slug, threads, archivedThreads, routines.routines, projectId, homeThreadId, made],
  );
  const runRoutines = useRunRoutines(environmentId, candidates);
  const listed = useMemo(() => {
    if (slug === null || record === null || threads === null) return null;
    return botChats({ projectId, homeThreadId, threads, archivedThreads, routines: routines.routines, runRoutines, handoffThreads, ...(made ? { madeThreadIds: made } : {}), ...(previous ? { previousThreadIds: previous } : {}) });
  }, [slug, record, threads, archivedThreads, routines.routines, runRoutines, handoffThreads, projectId, homeThreadId, made, previous]);
  // The chips keep their identity while what they show stays (the home feed re-derives on a change).
  const fresh = listed === null ? [] : routineChatLinks([...listed.chats, ...listed.archived]);
  const linksKey = fresh.map((link) => `${link.threadId}\u0000${link.routineId}\u0000${link.title}\u0000${link.at}\u0000${link.status}`).join("\u0001");
  const kept = useRef<{ readonly key: string; readonly links: ReadonlyArray<ChatLink> }>({ key: "", links: [] });
  if (kept.current.key !== linksKey) kept.current = { key: linksKey, links: fresh };
  const links = kept.current.links;
  // Not loaded while the older pages are on their way: a side chat's page would call one missing.
  const loaded = shell?.loaded === true && older.status !== "loading" && (!withArchived || archive.status === "ready" || archive.status === "error");
  return useMemo(() => (listed === null ? NONE : { environmentId, ...listed, links, loaded }), [listed, environmentId, links, loaded]);
}

const noControl = (): { readonly ok: false; readonly error: string } => ({ ok: false, error: "Connect this browser again to change chats." });

/** What a slug's Bot is, for an action (the directory's last read). */
const botFor = lastBotRecord;

/** Starts a side chat with the Bot ("New chat", "New chat 2", …), on its model or `options.model`: `{ threadId }`. */
export async function startBotChat(slug: string, existingTitles: ReadonlyArray<string>, options: { readonly model?: ModelRef } = {}): Promise<ActionResult<{ readonly threadId: string }>> {
  const control = launcherControlClient();
  if (control === null) return noControl();
  const environmentId = botFor(slug)?.environmentId;
  // A model picked a moment ago lands first: the new chat starts on what the Bot's pill says.
  const picked = environmentId === undefined ? null : await modelPickLanded(environmentId, slug);
  const known = botFor(slug);
  if (known === null) return { ok: false, error: `No Bot called “${slug}” on this server.` };
  const model = options.model ?? picked;
  return actions.createChat({ environmentId: known.environmentId, control, record: known.record, title: nextChatTitle(existingTitles), ...(model ? { model } : {}) });
}

/** The owner's Rename: the chat keeps that name, and never takes one from its first message. */
export async function renameBotChat(slug: string, threadId: string, title: string): Promise<ActionResult> {
  const known = botFor(slug);
  if (known === null) return { ok: false, error: `No Bot called “${slug}” on this server.` };
  const done = await actions.renameChat({ environmentId: known.environmentId, record: known.record, threadId, title });
  if (done.ok) markChatRenamed(threadId);
  return done;
}

/**
 * A new side chat's title from its first message, right after it went (bot-kit `firstMessageTitle`:
 * a short summary of its first line, no model call): never the home chat, a routine's run, a chat
 * the owner named, or a later message. The new title, or null; a failure quietly keeps "New chat".
 */
export async function titleChatFromFirstMessage(
  slug: string,
  input: { readonly threadId: string; readonly title: string; readonly routine: boolean; readonly handoff?: boolean; readonly hadMessages: boolean; readonly text: string },
): Promise<string | null> {
  const known = botFor(slug);
  if (known === null) return null;
  const title = firstMessageTitle({ title: input.title, home: false, routine: input.routine, handoff: input.handoff === true, renamed: wasChatRenamed(input.threadId), hadMessages: input.hadMessages, text: input.text });
  if (title === null) return null;
  // The action refuses the home chat itself.
  const done = await actions.renameChat({ environmentId: known.environmentId, record: known.record, threadId: input.threadId, title });
  return done.ok ? title : null;
}

/** The archived list again, after a chat went in or out of it (or a side chat's page missed one). */
export const refreshBotChatArchive = (environmentId: EnvironmentId) => appAtomRegistry.refresh(t3.shell.archivedQuery(environmentId));

/**
 * Reads the archived list again and calls `onRead` once, when that read has answered (or failed):
 * from then on a chat in neither list isn't the Bot's (a side chat's page, QA Q-11). The cancel it
 * returns stops listening.
 */
export function readBotChatArchive(environmentId: EnvironmentId, onRead: () => void): () => void {
  const query = t3.shell.archivedQuery(environmentId);
  let done = false;
  // Told only of changes from here on: the refresh's own "waiting" is not its answer.
  const stop = appAtomRegistry.subscribe(query, (result) => {
    if (done || result.waiting) return;
    done = true;
    onRead();
  });
  appAtomRegistry.refresh(query);
  return () => {
    done = true;
    stop();
  };
}

export async function archiveBotChat(slug: string, threadId: string, archived: boolean): Promise<ActionResult> {
  const known = botFor(slug);
  if (known === null) return { ok: false, error: `No Bot called “${slug}” on this server.` };
  const done = await actions.archiveChat({ environmentId: known.environmentId, record: known.record, threadId, archived });
  if (done.ok) refreshBotChatArchive(known.environmentId);
  return done;
}

/** Deletes a side chat for good, with what it left outside the Bot folder. */
export async function deleteBotChat(slug: string, threadId: string): Promise<ActionResult<{ readonly kept: ReadonlyArray<string> }>> {
  const control = launcherControlClient();
  if (control === null) return noControl();
  const known = botFor(slug);
  if (known === null) return { ok: false, error: `No Bot called “${slug}” on this server.` };
  const result = await actions.deleteChat({ control, record: known.record, threadId });
  if (result.ok) refreshBotChatArchive(known.environmentId);
  return result.ok ? { ok: true, value: { kept: result.value.kept } } : result;
}

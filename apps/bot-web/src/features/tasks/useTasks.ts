/**
 * The Tasks page's data (docs/design/tasks.md), from what this browser already holds, all live:
 * T3's shell (every chat), the routines the server keeps, the handoff ledger stream, held channel
 * messages, the rooms' seats, and the previews the sidebar caches. Nothing here polls, and nothing
 * reads a chat's history: a waiting or finished chat's preview is one bounded read (`requestPreview`).
 *
 * `useTasks()` is the one source the page, the sidebar's Tasks row and the tab's badge read
 * (`waitingCount`), so they agree at every step.
 */
import { useAtomValue } from "@effect/atom-react";
import { buildTasks, type DoneTask, type Tasks, type WaitingTask, type WorkingTask } from "@open-bots/bot-kit/tasks";
import { withRunFailure, type ThreadId } from "@open-bots/t3-adapter";
import { SELF_ANSWER_GRACE_MS, signInName } from "@open-bots/bot-kit/chat";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { t3 } from "../../connection/client";
import { useServerInfo, useShellState } from "../../connection/hooks";
import { botName, useBotDirectory } from "../../lib/bots";
import { useOpenHandoffs } from "../../lib/handoffs";
import { useRooms } from "../../lib/rooms";
import { useChannels } from "../channels/store";
import { useComputerUnreachable } from "../connection/health";
import { launcherInfo, useLauncher } from "../connection/launcher";
import { browserZone } from "../details/ui";
import { cachedPreview, previewVersion, requestPreview, subscribePreviews } from "../roster/previews";

/** A minute is the finest time the page shows: "today", a hand-back's day and the waiting times move on it. */
const minuteListeners = new Set<() => void>();
let minuteTimer: ReturnType<typeof setInterval> | undefined;
const minuteNow = () => Math.floor(Date.now() / 60_000);
function subscribeMinute(listener: () => void) {
  minuteListeners.add(listener);
  minuteTimer ??= setInterval(() => {
    for (const each of minuteListeners) each();
  }, 15_000);
  return () => {
    minuteListeners.delete(listener);
    if (minuteListeners.size === 0) {
      clearInterval(minuteTimer);
      minuteTimer = undefined;
    }
  };
}
export function useMinute(): number {
  return useSyncExternalStore(subscribeMinute, minuteNow, minuteNow);
}

/**
 * When each card was first seen here: a new one stays out of the list and the count for the
 * sidebar's own hold (roster `holdRows`), so the page, the badge and the row's mark agree. A card
 * already there on the first look shows at once, as the sidebar's does. Module-wide, like the roster's.
 */
const cardSeen = new Map<string, number>();
let firstLook = true;
function heldCards(threads: ReadonlyArray<{ readonly pendingRuntimeRequest: { readonly id: string } | null }>, now: number): { readonly held: ReadonlySet<string>; readonly until: number | null } {
  const held = new Set<string>();
  let until: number | null = null;
  const live = new Set<string>();
  for (const thread of threads) {
    const id = thread.pendingRuntimeRequest?.id;
    if (!id) continue;
    live.add(id);
    if (!cardSeen.has(id)) cardSeen.set(id, firstLook ? -Infinity : now);
    const shows = cardSeen.get(id)! + SELF_ANSWER_GRACE_MS;
    if (shows > now) {
      held.add(id);
      until = until === null ? shows : Math.min(until, shows);
    }
  }
  for (const id of cardSeen.keys()) if (!live.has(id)) cardSeen.delete(id);
  firstLook = false;
  return { held, until };
}

/**
 * Previews arrive one at a time while a long list is drawn (each row the window reaches asks for
 * its own), and every one rebuilds every task (bot-kit `buildTasks` reads every chat). The tasks
 * follow them at once after a quiet spell, then at most once every PREVIEW_BATCH_MS: a scroll
 * through 2,000 rows rebuilds them a few times a second instead of once a preview.
 */
export const PREVIEW_BATCH_MS = 100;
const batch = { version: 0, listeners: new Set<() => void>(), at: -Infinity, timer: undefined as ReturnType<typeof setTimeout> | undefined, stop: null as (() => void) | null };
function flushBatch() {
  batch.timer = undefined;
  if (batch.version === previewVersion()) return;
  batch.at = Date.now();
  batch.version = previewVersion();
  for (const listener of batch.listeners) listener();
}
function onPreview() {
  if (batch.timer !== undefined) return;
  const wait = batch.at + PREVIEW_BATCH_MS - Date.now();
  if (wait <= 0) flushBatch();
  else batch.timer = setTimeout(flushBatch, wait);
}
function subscribeBatch(listener: () => void) {
  batch.listeners.add(listener);
  if (batch.stop === null) {
    batch.stop = subscribePreviews(onPreview);
    batch.version = previewVersion();
  }
  return () => {
    batch.listeners.delete(listener);
    if (batch.listeners.size > 0) return;
    batch.stop?.();
    batch.stop = null;
  };
}
/** The preview version the tasks are built from (`PREVIEW_BATCH_MS`). */
function usePreviewBatch(): number {
  return useSyncExternalStore(subscribeBatch, () => batch.version);
}

/**
 * The last build and what it was built from: a hook whose inputs are all the same values (by
 * identity) takes it as it is. Module-wide, one entry: every reader shows the same moment.
 */
let last: { readonly inputs: ReadonlyArray<unknown>; readonly tasks: Tasks } | null = null;
function shared(inputs: ReadonlyArray<unknown>, build: () => Tasks): Tasks {
  if (last !== null && last.inputs.length === inputs.length && last.inputs.every((input, index) => Object.is(input, inputs[index]))) return last.tasks;
  const tasks = build();
  last = { inputs, tasks };
  return tasks;
}

/** `unreachable`: the computer can't be reached, so the lists are what was saved (`useComputerUnreachable`). */
/** A row of the page: a task and the group it is listed in. */
export type Task = (WaitingTask & { readonly group: "waiting" }) | (WorkingTask & { readonly group: "working" }) | (DoneTask & { readonly group: "done" });

export function useTasks(): Tasks & { readonly ready: boolean; readonly settled: boolean; readonly unreachable: boolean; readonly askPreview: (task: Task) => void } {
  const directory = useBotDirectory();
  const environmentId = directory.environmentId;
  const shell = useShellState(environmentId);
  const open = useOpenHandoffs();
  const channels = useChannels();
  const rooms = useRooms().rooms;
  const routines = useAtomValue(t3.routines.listAtom(environmentId));
  const previews = usePreviewBatch();
  const now = useMinute();
  // Who each provider signs in with: a refused sign-in's row names it, as the chat's card does.
  const providers = useServerInfo(environmentId)?.providers;
  // As a string: every reader's build input is then the same value (`shared` compares by identity).
  const signInKey = useMemo(() => JSON.stringify((providers ?? []).map((provider) => [provider.instanceId, signInName(provider)] as const)), [providers]);
  // A refused sign-in the launcher read by Claude's own code (a second source beside T3's code), as a string for `shared`.
  const botsInfo = launcherInfo(useLauncher());
  const refusedKey = botsInfo?.signInRefused ? JSON.stringify({ at: botsInfo.signInRefused.at, instanceId: botsInfo.instanceId }) : "";
  // The zone is read once a minute, not on every render (each read builds an Intl formatter).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const zone = useMemo(() => browserZone(), [now]);
  // While the computer can't be reached nothing is listed as at work (the chat's own test).
  const unreachable = useComputerUnreachable();
  // A held card's hold ending wakes the list.
  const [holdTick, setHoldTick] = useState(0);

  const hold = useMemo(() => {
    void holdTick;
    return shell === null ? { held: new Set<string>(), until: null } : heldCards(shell.threads, Date.now());
  }, [shell, holdTick]);
  useEffect(() => {
    if (hold.until === null) return;
    const timer = setTimeout(() => setHoldTick((tick) => tick + 1), Math.max(0, hold.until - Date.now()) + 10);
    return () => clearTimeout(timer);
  }, [hold]);

  // The page, the sidebar's Tasks row and the tab's badge each read this hook: with the same inputs
  // they share one build (`shared`), so a preview arriving costs one pass over every chat, not three.
  const heldKey = [...hold.held].sort().join("\n");
  const inputs = [directory.records, environmentId, shell?.threads, open, channels.list, rooms, routines.routines, previews, now, zone, heldKey, unreachable, signInKey, refusedKey] as const;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const tasks = useMemo(() => shared(inputs, () => {
    const held = new Map<string, number>();
    for (const view of channels.list?.surfaces ?? []) if (view.bot && !view.bot.gone && view.session.held > 0) held.set(view.bot.botId, (held.get(view.bot.botId) ?? 0) + view.session.held);
    const seats = new Map<string, { slug: string; name: string }>();
    for (const room of rooms) for (const member of room.members) if (member.threadId) seats.set(member.threadId, { slug: room.slug, name: room.name });
    const names = new Map(directory.records.map((record) => [record.slug, botName(record)] as const));
    return buildTasks({
      now: Date.now(),
      timeZone: zone,
      bots: directory.records.map((record) => ({ slug: record.slug, name: names.get(record.slug) ?? record.slug, projectId: record.project?.id ?? null, homeThreadId: record.homeThread?.id ?? null })),
      // A failure the shell can't say, as the sidebar reads it (the same chat back where there is none).
      chats: (shell?.threads ?? []).map((thread) => withRunFailure(thread, environmentId === null ? null : cachedPreview(environmentId, thread.id)?.runFailure)),
      preview: (threadId) => (environmentId === null ? undefined : cachedPreview(environmentId, threadId)),
      handoffs: open.status === "ready" ? open.records : null,
      held,
      routines: routines.routines,
      roomOf: (threadId) => seats.get(threadId) ?? null,
      nameOf: (slug) => names.get(slug) ?? "",
      heldCards: hold.held,
      unreachable,
      signInNames: Object.fromEntries(JSON.parse(signInKey) as Array<[string, string]>),
      signInRefused: refusedKey === "" ? null : (JSON.parse(refusedKey) as { at: string; instanceId: string }),
    });
    // `previews`: a preview arrived; `now`: the minute moved (today, a hand-back's day).
  }), inputs);

  // What the page says about a waiting card or a finished reply is the chat's newest message: one
  // bounded read each, the sidebar's own cache. Asked only by a row the page draws (TasksPage), so a
  // list of 2,000 rows asks for the few dozen near the view, never for all of them ahead of the
  // sidebar's (the badge and the sidebar's Tasks row ask for none).
  const byId = useMemo(() => new Map((shell?.threads ?? []).map((thread) => [thread.id as string, thread] as const)), [shell?.threads]);
  const askPreview = useCallback(
    (task: Task) => {
      if (environmentId === null) return;
      if (task.group === "waiting" && task.requestId === null && task.kind !== "failed") return;
      const id = chatIdOf(task, directory.records);
      const thread = id === null ? undefined : byId.get(id);
      if (thread === undefined) return;
      requestPreview(environmentId, thread.id as ThreadId, Date.parse(thread.latestRunCompletedAt ?? "") || null, task.group === "waiting" ? task.requestId : null);
    },
    [environmentId, byId, directory.records],
  );

  const ready = shell !== null && directory.status !== "loading";
  // Every source has answered once (routines and the handoff ledger come after the shell): a row that
  // shows up later arrived while the page was open; one before was there all along (TasksPage `useLeaving`).
  const settled = ready && routines.status !== "loading" && open.status !== "loading";
  return useMemo(() => ({ ...tasks, ready, settled, unreachable, askPreview }), [tasks, ready, settled, unreachable, askPreview]);
}

/** The chat a task is about: its own, else its Bot's home chat. */
export function chatIdOf(task: { readonly slug: string; readonly threadId: string | null }, records: ReadonlyArray<{ readonly slug: string; readonly homeThread: { readonly id: string } | null }>): string | null {
  return task.threadId ?? records.find((record) => record.slug === task.slug)?.homeThread?.id ?? null;
}

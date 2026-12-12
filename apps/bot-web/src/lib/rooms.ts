/**
 * Rooms (docs/hld/handoffs-rooms.md "Rooms phase 1 (v0.5)") as bot-web sees them: the launcher's
 * room host is the only writer of a room's log, so the feed, who works now, the budget and every
 * author come from `GET /v1/rooms…` (bot-kit control `rooms`), never from a chat's text. A room's
 * page reads its room and new log lines often while it is open, and what it reads updates the
 * sidebar's row too; the sidebar reads the list again whenever a member's seat chat changes in T3's
 * live shell (the chat's own updates: a run starting or ending, a card), and otherwise follows the
 * list on the launcher's stream (an older launcher: now and then). Fail closed: no launcher, no
 * rooms (the routes are the launcher's).
 */
import type { RoomLine, RoomView } from "@open-bots/bot-kit/control";
import { MAX_ROOM_BOTS, roomWakes } from "@open-bots/bot-kit/rooms";
import { newRoomMessageId, roomAsShown, roomsListOf, type ControlResult, type RoomsListValue } from "@open-bots/bot-kit/control";
import type { EnvironmentId } from "@open-bots/t3-adapter";
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";

import { launcherControlClient } from "~/connection/control";
import { followTopic, type TopicFollow } from "~/connection/launcherEvents";
import { useShellState } from "~/connection/hooks";

export type { RoomLine, RoomMemberView, RoomView } from "@open-bots/bot-kit/control";

/**
 * An open room is read this often (its member's turn is seconds). From an older launcher (no
 * stream for the list) the list is read this often, and as often as an open room while a member
 * of one works (QA v0.5: from Home a row said "working" ~6 s after its room went quiet, when the
 * room host's log came after the seat chat's last update).
 */
const ROOM_POLL_MS = 1_500;
const LIST_POLL_MS = 15_000;

export interface RoomsList {
  readonly status: "loading" | "ready" | "off" | "error";
  readonly rooms: ReadonlyArray<RoomView>;
  readonly max: number;
  /** The most Bots a room takes (the launcher's). */
  readonly maxBots: number;
  readonly problem: string | null;
}

export interface RoomPage {
  readonly status: "loading" | "ready" | "missing" | "off" | "error";
  readonly room: RoomView | null;
  readonly lines: ReadonlyArray<RoomLine>;
  readonly problem: string | null;
}

const LIST_LOADING: RoomsList = { status: "loading", rooms: [], max: 8, maxBots: MAX_ROOM_BOTS, problem: null };
const LIST_OFF: RoomsList = { status: "off", rooms: [], max: 8, maxBots: MAX_ROOM_BOTS, problem: null };
const PAGE_LOADING: RoomPage = { status: "loading", room: null, lines: [], problem: null };
const PAGE_OFF: RoomPage = { status: "off", room: null, lines: [], problem: null };

// ---- the list (the sidebar's rows, the palette) ------------------------------------------------------

let list: RoomsList = LIST_LOADING;
let listSerialized = "";
const listListeners = new Set<() => void>();
let listTimer: number | null = null;
/** The delay `listTimer` was set with. */
let listTimerMs = LIST_POLL_MS;
let listInflight: Promise<void> | null = null;
/** The list on the launcher's stream (null: nobody reads it). */
let listFollow: TopicFollow | null = null;
const ROOMS_TOPIC = "/v1/rooms";

/**
 * The list's next read: soon while a member of some room is at work (not waiting on the owner's
 * card), since its row changes within seconds; the slow pace while the read fails (review: a down
 * launcher API left a stale "working" row asking every 1.5 s).
 */
export function roomsListDelay(rooms: Pick<RoomsList, "rooms" | "problem">): number {
  if (rooms.problem !== null) return LIST_POLL_MS;
  return rooms.rooms.some((room) => room.working !== null && !room.working.needsYou) ? ROOM_POLL_MS : LIST_POLL_MS;
}
const listDelay = () => roomsListDelay(list);

function publishList(next: RoomsList) {
  const serialized = JSON.stringify(next);
  if (serialized === listSerialized) return;
  listSerialized = serialized;
  list = next;
  for (const listener of listListeners) listener();
  // A room just started working: the slow read waiting meanwhile comes sooner.
  if (listTimer !== null && listDelay() < listTimerMs) {
    window.clearTimeout(listTimer);
    listTimer = null;
    scheduleList();
  }
}

function publishListResult(result: ControlResult<RoomsListValue>) {
  publishList(result.ok ? { status: "ready", rooms: result.value.rooms.map(roomAsShown), max: result.value.max, maxBots: result.value.maxBots, problem: null } : { ...list, status: list.status === "ready" ? "ready" : "error", problem: result.error });
}

/** Reads the list again now (after a create, a delete, a stop). */
export function refreshRooms(): Promise<void> {
  if (listInflight !== null) return listInflight;
  const control = launcherControlClient();
  if (control === null) {
    publishList(LIST_OFF);
    return Promise.resolve();
  }
  listInflight = control.rooms
    .list()
    .then(publishListResult)
    .finally(() => {
      listInflight = null;
    });
  return listInflight;
}

function scheduleList() {
  if (listTimer !== null || listListeners.size === 0 || listFollow?.streamed()) return;
  listTimerMs = listDelay();
  listTimer = window.setTimeout(() => {
    listTimer = null;
    if (document.visibilityState === "visible") void refreshRooms().finally(scheduleList);
    else scheduleList();
  }, listTimerMs);
}

function subscribeList(listener: () => void): () => void {
  listListeners.add(listener);
  listFollow ??= followTopic(ROOMS_TOPIC, (result) => publishListResult(roomsListOf(result)), () => void refreshRooms().finally(scheduleList));
  const onFocus = () => {
    if (!listFollow?.streamed()) void refreshRooms();
  };
  window.addEventListener("focus", onFocus);
  return () => {
    listListeners.delete(listener);
    window.removeEventListener("focus", onFocus);
    if (listListeners.size > 0) return;
    listFollow?.stop();
    listFollow = null;
    if (listTimer !== null) {
      window.clearTimeout(listTimer);
      listTimer = null;
    }
  };
}

/** The list as last read (commands decide with it). */
export const currentRooms = (): RoomsList => list;

/** Every room (the launcher's list); `off` without a launcher. */
export function useRooms(): RoomsList {
  return useSyncExternalStore(subscribeList, () => list);
}

// ---- one room's page -------------------------------------------------------------------------------

const pages = new Map<string, RoomPage>();
const pageSerialized = new Map<string, string>();
const pageListeners = new Map<string, Set<() => void>>();
const pageTimers = new Map<string, number>();
const pageInflight = new Map<string, Promise<void>>();

function publishPage(slug: string, next: RoomPage) {
  const serialized = JSON.stringify(next);
  if (pageSerialized.get(slug) === serialized) return;
  pageSerialized.set(slug, serialized);
  pages.set(slug, next);
  for (const listener of pageListeners.get(slug) ?? []) listener();
}

/** Reads the room and the log lines after the last one shown. */
export function refreshRoom(slug: string): Promise<void> {
  const running = pageInflight.get(slug);
  if (running) return running;
  const control = launcherControlClient();
  if (control === null) {
    publishPage(slug, PAGE_OFF);
    return Promise.resolve();
  }
  const before = pages.get(slug) ?? PAGE_LOADING;
  const since = before.lines.at(-1)?.id ?? null;
  const task = Promise.all([control.rooms.get(slug), control.rooms.log(slug, since)])
    .then(([room, log]) => {
      if (!room.ok) {
        publishPage(slug, room.status === 404 ? { ...PAGE_LOADING, status: "missing" } : { ...before, status: before.status === "ready" ? "ready" : "error", problem: room.error });
        return;
      }
      const lines = log.ok ? [...before.lines, ...log.value.filter((line) => !before.lines.some((seen) => seen.id === line.id))].slice(-2000) : before.lines;
      // A budget pause shows only while today's spend is at the limit (the host lifts it on a new day).
      const shown = roomAsShown(room.value);
      publishPage(slug, { status: "ready", room: shown, lines, problem: log.ok ? null : log.error });
      // The sidebar's row says what the open room says, at once (v0.5 QA bug 10: it lagged ~15 s).
      if (list.status === "ready" && list.rooms.some((known) => known.slug === slug)) publishList({ ...list, rooms: list.rooms.map((known) => (known.slug === slug ? shown : known)) });
    })
    .finally(() => pageInflight.delete(slug));
  pageInflight.set(slug, task);
  return task;
}

function schedulePage(slug: string) {
  if (pageTimers.has(slug) || (pageListeners.get(slug)?.size ?? 0) === 0) return;
  pageTimers.set(
    slug,
    window.setTimeout(() => {
      pageTimers.delete(slug);
      if (document.visibilityState === "visible") void refreshRoom(slug).finally(() => schedulePage(slug));
      else schedulePage(slug);
    }, ROOM_POLL_MS),
  );
}

function subscribePage(slug: string, listener: () => void): () => void {
  const set = pageListeners.get(slug) ?? new Set();
  pageListeners.set(slug, set);
  set.add(listener);
  void refreshRoom(slug).finally(() => schedulePage(slug));
  const onFocus = () => void refreshRoom(slug);
  window.addEventListener("focus", onFocus);
  return () => {
    set.delete(listener);
    window.removeEventListener("focus", onFocus);
    if (set.size === 0) {
      const timer = pageTimers.get(slug);
      if (timer !== undefined) window.clearTimeout(timer);
      pageTimers.delete(slug);
    }
  };
}

/** One room and its feed's lines, read while the page is open. */
export function useRoom(slug: string): RoomPage {
  return useSyncExternalStore(
    (listener) => subscribePage(slug, listener),
    () => pages.get(slug) ?? PAGE_LOADING,
  );
}

// ---- live: a member's seat chat changed ------------------------------------------------------------

/** After a seat changes, the room host logs it a moment later: read again then too. */
const SEAT_FOLLOW_UPS_MS = [1_200, 4_000];

/**
 * Reads the rooms again the moment a member's seat chat changes in T3's live shell (a run starts or
 * ends, a card comes or goes): the same pushed updates a chat's own view follows, so a room's row
 * keeps up with it instead of the list's slow read (v0.5 QA bug 10). The open room reads again too.
 */
export function useRoomsLive(environmentId: EnvironmentId | null, rooms: ReadonlyArray<RoomView>): void {
  const shell = useShellState(environmentId);
  const seats = useMemo(() => new Set(rooms.flatMap((room) => room.members.flatMap((member) => (member.threadId === null ? [] : [member.threadId])))), [rooms]);
  const signature = useMemo(
    () =>
      (shell?.threads ?? [])
        .filter((thread) => seats.has(thread.id))
        .map((thread) => `${thread.id}:${thread.status}:${thread.activeRunId ?? ""}:${thread.latestRunId ?? ""}:${thread.pendingRuntimeRequest?.id ?? ""}:${thread.latestRunCompletedAt ?? ""}`)
        .toSorted()
        .join("|"),
    [shell?.threads, seats],
  );
  const seen = useRef<string | null>(null);
  useEffect(() => {
    const first = seen.current === null;
    seen.current = signature;
    if (first || signature === "") return;
    const read = () => {
      void refreshRooms();
      for (const [slug, listeners] of pageListeners) if (listeners.size > 0) void refreshRoom(slug);
    };
    read();
    const timers = SEAT_FOLLOW_UPS_MS.map((delay) => window.setTimeout(read, delay));
    return () => {
      for (const timer of timers) window.clearTimeout(timer);
    };
  }, [signature]);
}

// ---- what the owner does ---------------------------------------------------------------------------

type Outcome<A = undefined> = { readonly ok: true; readonly value: A } | { readonly ok: false; readonly error: string };
const noLauncher = { ok: false, error: "Connect this browser again to use group chats." } as const;

/** A fresh message id (the browser's, so a retry is the same message). */
export const roomMessageId = (): string => newRoomMessageId(Date.now(), (count) => crypto.getRandomValues(new Uint8Array(count)));

/** The owner writes. `id`: from `roomMessageId()` (keep it for a retry). */
/** `replyTo`: the member's reply this answers (Reply): with no mention, only its Bot wakes. */
export async function postToRoom(slug: string, id: string, text: string, replyTo: string | null = null): Promise<Outcome<{ readonly unknown: ReadonlyArray<{ readonly name: string; readonly reason: string }> }>> {
  const control = launcherControlClient();
  if (control === null) return noLauncher;
  const result = await control.rooms.post(slug, replyTo === null ? { id, text } : { id, text, replyTo });
  void refreshRoom(slug);
  return result.ok ? { ok: true, value: result.value } : { ok: false, error: result.error };
}

export async function stopRoom(slug: string): Promise<Outcome> {
  const control = launcherControlClient();
  if (control === null) return noLauncher;
  const result = await control.rooms.stop(slug);
  void refreshRoom(slug);
  void refreshRooms();
  return result.ok ? { ok: true, value: undefined } : { ok: false, error: result.error };
}

export async function resumeRoom(slug: string): Promise<Outcome> {
  const control = launcherControlClient();
  if (control === null) return noLauncher;
  const result = await control.rooms.resume(slug);
  void refreshRoom(slug);
  return result.ok ? { ok: true, value: undefined } : { ok: false, error: result.error };
}

export async function setRoomBudget(slug: string, budget: number): Promise<Outcome> {
  const control = launcherControlClient();
  if (control === null) return noLauncher;
  const result = await control.rooms.update(slug, { budget });
  void refreshRoom(slug);
  return result.ok ? { ok: true, value: undefined } : { ok: false, error: result.error };
}

/** Room settings › General: a new name (the seats' notes follow on their next turn). */
export async function renameRoom(slug: string, name: string): Promise<Outcome> {
  const control = launcherControlClient();
  if (control === null) return noLauncher;
  const result = await control.rooms.update(slug, { name });
  void refreshRoom(slug);
  void refreshRooms();
  return result.ok ? { ok: true, value: undefined } : { ok: false, error: result.error };
}

/** Room settings › Members: add a Bot, or take one out. */
export async function changeRoomMember(slug: string, change: "add" | "remove", bot: string): Promise<Outcome> {
  const control = launcherControlClient();
  if (control === null) return noLauncher;
  const result = change === "add" ? await control.rooms.addMember(slug, bot) : await control.rooms.removeMember(slug, bot);
  void refreshRoom(slug);
  void refreshRooms();
  return result.ok ? { ok: true, value: undefined } : { ok: false, error: result.error };
}

export async function createRoom(input: { readonly name: string; readonly purpose: string; readonly bots: ReadonlyArray<string>; readonly lead: string; readonly budget: number }): Promise<Outcome<RoomView>> {
  const control = launcherControlClient();
  if (control === null) return noLauncher;
  const result = await control.rooms.create(input);
  void refreshRooms();
  return result.ok ? { ok: true, value: result.value } : { ok: false, error: result.error };
}

export async function deleteRoom(slug: string): Promise<Outcome> {
  const control = launcherControlClient();
  if (control === null) return noLauncher;
  const result = await control.rooms.remove(slug);
  pages.delete(slug);
  pageSerialized.delete(slug);
  void refreshRooms();
  return result.ok ? { ok: true, value: undefined } : { ok: false, error: result.error };
}

/** Stop all (the roster's): every room stops too. Null when stopped, else why not (a launcher without rooms says nothing). */
export async function stopAllRooms(): Promise<string | null> {
  const control = launcherControlClient();
  if (control === null) return null;
  const result = await control.rooms.stopAll();
  void refreshRooms();
  return result.ok || result.status === 404 ? null : result.error;
}

/** "41k", "1.2M": a token count as the cost line says it. */
export function shortTokens(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(count >= 10_000_000 ? 0 : 1).replace(/\.0$/, "")}M`;
  if (count >= 1_000) return `${Math.round(count / 1_000)}k`;
  return String(Math.max(0, Math.round(count)));
}

/**
 * The composer's footer before a send (research 25 §6.5): who the message goes to, from its
 * mentions, `@everyone` or a Reply's Bot (else the lead), and once there is text, about what today
 * comes to with it: today's spend plus one turn (`perTurn`, today's median) for each Bot it wakes.
 * "Goes to all 5 · about 95k of 1M tokens today", "Goes to Writer and Editor · about 61k of 1M tokens today".
 */
export function roomSendLine(room: Pick<RoomView, "members" | "budget">, text: string, options: { readonly replyTo?: string | null | undefined; readonly nameOf: (slug: string) => string }): string {
  const wakes = roomWakes(text, room.members.map((member) => ({ slug: member.slug, mentionName: member.mentionName, lead: member.role === "lead" })), { replyTo: options.replyTo ?? null });
  const lead = room.members.find((member) => member.role === "lead")?.slug ?? null;
  const slugs = wakes.mentions.length > 0 ? wakes.mentions : lead === null ? [] : [lead];
  const names = slugs.map(options.nameOf);
  const who = wakes.everyone ? `all ${slugs.length}` : names.length <= 1 ? (names[0] ?? "the lead") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  if (text.trim() === "") return `Goes to ${who}`;
  const about = room.budget.spent + slugs.length * room.budget.perTurn;
  return `Goes to ${who} · about ${shortTokens(about)} of ${shortTokens(room.budget.limit)} tokens today`;
}

/** While a member works, a message waits its turn: "Sends after Chief of Staff finishes · 20k of 1M tokens today". */
export function roomWaitLine(room: Pick<RoomView, "budget">, workingName: string): string {
  return `Sends after ${workingName} finishes · ${shortTokens(room.budget.spent)} of ${shortTokens(room.budget.limit)} tokens today`;
}

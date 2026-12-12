/**
 * Roster actions (row menus, the phone sheet, the palette, shortcuts). Pin, hide and section go
 * through the Bot data seam's `updateBotState` (BotState), the primary star through `setPrimary`; read state goes to T3 (`markVisited`,
 * `markUnread`); Stop is the chat's `interrupt` (holds the queue). Each reports through `notify`.
 */
import { moveSection, normalizeSectionName, updatePinOrder, type RosterRow } from "@open-bots/bot-kit/roster";
import type { ThreadId } from "@open-bots/t3-adapter";

import { t3 } from "../../connection/client";
import { runCommand } from "../../lib/commands";
import { isPhoneCredential } from "../../connection/control";
import { pauseHandoffs, saveHandoffSettings } from "../../lib/handoffs";
import { readPrefs, writePrefs } from "../../lib/prefs";
import { markBotRead, setPrimary, updateBotState, type ActionResult } from "./botData";
import { stopNotice, stoppableRows, unreadRows } from "./model";
import { toast, type ToastOptions } from "~/lib/toast";
import { currentRoster } from "./useRoster";

const failed = (what: string, result: ActionResult) => {
  if (!result.ok) toast({ type: "error", title: `${what}: ${result.error}` });
  return result;
};

export async function setPinned(row: Pick<RosterRow, "slug" | "name">, pinned: boolean): Promise<ActionResult> {
  // The order first, so the Bot lands in its slot as soon as BotState says it is pinned.
  const before = readPrefs().roster.pinOrder;
  writePrefs({ roster: { pinOrder: updatePinOrder(before, row.slug, pinned) } });
  const result = await updateBotState(row.slug, { pinned });
  if (!result.ok) writePrefs({ roster: { pinOrder: before } });
  return failed(pinned ? `Couldn't pin ${row.name}` : `Couldn't unpin ${row.name}`, result);
}

/** Makes a Bot the primary one (the star; it moves from any other) or takes its star away. */
export async function setPrimaryBot(row: Pick<RosterRow, "slug" | "name">, primary: boolean): Promise<ActionResult> {
  return failed(primary ? `Couldn't make ${row.name} primary` : `Couldn't remove ${row.name} as primary`, await setPrimary(row.slug, primary));
}

/** Hides a Bot: "Hid Ana · Undo" (QA Q-16); Undo shows it again. Hidden Bots in the account menu lists it. */
export async function hideBot(row: Pick<RosterRow, "slug" | "name">, notify: (options: ToastOptions) => unknown = toast): Promise<ActionResult> {
  const result = await updateBotState(row.slug, { hidden: true });
  if (result.ok) notify({ title: hideNotice(row.name), actionProps: { children: "Undo", onClick: () => void unhideBot(row) } });
  return failed(`Couldn't hide ${row.name}`, result);
}

export const hideNotice = (name: string): string => `Hid ${name}`;

async function unhideBot(row: Pick<RosterRow, "slug" | "name">): Promise<ActionResult> {
  return failed(`Couldn't show ${row.name} again`, await updateBotState(row.slug, { hidden: false }));
}

/** Moves a Bot to a section (null: the default one). A new section goes last in the order. */
export async function moveToSection(row: Pick<RosterRow, "slug" | "name">, section: string | null): Promise<ActionResult> {
  const name = normalizeSectionName(section);
  const shown = currentRoster().view.sectionNames;
  const result = await updateBotState(row.slug, { section: name });
  if (result.ok && name !== null && !shown.includes(name)) writePrefs({ roster: { sectionOrder: [...shown, name] } });
  return failed(`Couldn't move ${row.name}`, result);
}

/** The tag chip by the Bot's name (BotState placement.label; "" or null clears it). */
export async function setTag(row: Pick<RosterRow, "slug" | "name">, tag: string | null): Promise<ActionResult> {
  return failed(`Couldn't tag ${row.name}`, await updateBotState(row.slug, { tag: tag?.trim() ? tag.trim() : null }));
}

export function moveSectionBy(name: string, delta: 1 | -1): void {
  writePrefs({ roster: { sectionOrder: moveSection(currentRoster().view.sectionNames, name, delta) } });
}

export async function markRead(row: Pick<RosterRow, "slug" | "name">): Promise<ActionResult> {
  return failed(`Couldn't mark ${row.name} read`, await markBotRead(row.slug));
}

/** T3's own unread mark (its last visit moves to just before the latest run); needs a finished run. */
export async function markUnread(row: Pick<RosterRow, "slug" | "name" | "threadId">): Promise<ActionResult> {
  const environmentId = currentRoster().environmentId;
  if (environmentId === null || row.threadId === null) return failed(`Couldn't mark ${row.name} unread`, { ok: false, error: "it has no chat yet" });
  const result = await runCommand(t3.thread.markUnread, { environmentId, threadId: row.threadId as ThreadId });
  return failed(`Couldn't mark ${row.name} unread`, result.ok ? { ok: true, value: undefined } : { ok: false, error: result.error });
}

export async function markAllRead(rows: ReadonlyArray<RosterRow> = currentRoster().view.order): Promise<void> {
  const targets = unreadRows(rows);
  const results = await Promise.all(targets.map((row) => markBotRead(row.slug)));
  const failures = results.filter((result) => !result.ok).length;
  if (failures > 0) toast({ type: "error", title: `Couldn't mark ${failures} of ${targets.length} ${targets.length === 1 ? "Bot" : "Bots"} read.` });
  else if (targets.length > 0) toast({ title: targets.length === 1 ? `${targets[0]!.name} marked read.` : `${targets.length} Bots marked read.` });
}

/**
 * Stops the given Bots (the chat's Stop: the run ends, queued messages wait). Decided now, not
 * when a confirmation opened: only Bots that are still working on an interruptible run are
 * stopped (one that reached an approval meanwhile keeps it), and each interrupt names the run
 * it saw, so a newer run is never hit. A stopped Bot is then marked read once T3 has recorded the
 * stop, so its own interruption does not show up as unread.
 */
export async function stopBots(slugs: ReadonlyArray<string>): Promise<void> {
  const { environmentId, view } = currentRoster();
  const wanted = new Set(slugs);
  const targets = stoppableRows(view.order).filter((row) => wanted.has(row.slug));
  if (environmentId === null) return;
  if (targets.length === 0) {
    toast({ title: "Nothing to stop: those Bots are no longer working." });
    return;
  }
  // A Stop also pauses handoffs (Fable as-built r1 F2), before anything stops: a chat the Stop makes
  // quiet must not take a queued handoff the moment it is.
  const pauseProblem = await pauseHandoffs();
  const results = await Promise.all(
    targets.map((row) =>
      runCommand(t3.thread.interrupt, { environmentId, threadId: row.threadId as ThreadId, runId: row.activeRunId }).then((result) => ({ row, result })),
    ),
  );
  const failures = results.filter(({ result }) => !result.ok);
  for (const { row, result } of results) if (result.ok) void readOnceStopped(row);
  const firstError = failures.find(({ result }) => !result.ok)?.result;
  const notice = stopNotice({
    stopped: targets.map((row) => row.name),
    failed: failures.map(({ row }) => row.name),
    error: firstError && !firstError.ok ? firstError.error : null,
    pauseProblem,
    phone: isPhoneCredential(),
  });
  showStopNotice(notice);
}

/** A Stop's toast (`stopNotice`): on a computer it turns handoffs back on at once (design r2); a phone can't (Settings is the computer's). */
export function showStopNotice(notice: ReturnType<typeof stopNotice>): void {
  const turnBackOn = notice.turnBackOn
    ? {
        children: "Turn back on",
        onClick: () => void saveHandoffSettings({ paused: false }).then((result) => toast({ type: result.ok ? "info" : "error", title: result.ok ? "Handoffs are on again." : `Couldn't turn handoffs back on: ${result.error}` })),
      }
    : undefined;
  toast({ type: notice.tone, title: notice.title, description: notice.description ?? undefined, ...(turnBackOn ? { actionProps: turnBackOn } : {}) });
}

/** Waits (up to 10 s) for the shell to show the stopped run as finished, then marks the Bot read. */
async function readOnceStopped(stopped: RosterRow): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 300));
    const row = currentRoster().view.order.find((candidate) => candidate.slug === stopped.slug);
    if (row === undefined) return;
    if (row.status === "working" && row.activeRunId === stopped.activeRunId) continue;
    // A new run (or a request) since the stop is news: leave its read state alone.
    if (row.activeRunId !== null && row.activeRunId !== stopped.activeRunId) return;
    if (row.status === "needs-you") return;
    if (row.latestRunCompletedAt !== stopped.latestRunCompletedAt) await markBotRead(row.slug);
    return;
  }
}

/**
 * What a Tasks row does in place (docs/design/tasks.md): answer a simple question with one of its
 * options, Allow once a command or a file edit (the row shows exactly what), Stop a chat at work.
 * Each goes through the same adapter command, claim and gate as the chat's own card; the row's chat
 * is mounted while the row shows (`useLiveCard`), so the gate reads the live card, as in the chat.
 */
import { buildAnswers, createBotFeedDeriver, splitDecisions, toggleOption, type DockedRow } from "@open-bots/bot-kit/chat";
import { allowInPlaceLines, answerInPlace, type DoneTask, type WaitingTask, type WorkingTask } from "@open-bots/bot-kit/tasks";
import type { EnvironmentId, ThreadId } from "@open-bots/t3-adapter";

import { t3 } from "../../connection/client";
import { sendRemembered } from "../../connection/pressedAnswers";
import { appAtomRegistry } from "../../lib/atomRegistry";
import { isPhoneCredential } from "../../connection/control";
import { botName, type BotRecord } from "../../lib/bots";
import { runCommand } from "../../lib/commands";
import { pauseHandoffs } from "../../lib/handoffs";
import { launcherClaims } from "../../lib/savedRules";
import { toast } from "../../lib/toast";
import { claimForUserEverywhere } from "../chat/approvalClaims";
import { askedOf, requestIdOf } from "../chat/DecisionDock";
import { stopNotice } from "../roster/model";
import { showStopNotice } from "../roster/actions";
import { botPath, roomPath } from "../../app/shell/selection";
import { chatIdOf } from "./useTasks";

/** `sign-in`: a "signed-out" row's Sign in, to its provider's Settings row (where the chat card's Sign in lands). */
export type TaskAction = ({ readonly kind: "open" } | { readonly kind: "sign-in" } | { readonly kind: "answer"; readonly index: number } | { readonly kind: "allow" } | { readonly kind: "stop" }) & { readonly byKey?: boolean };

type Records = ReadonlyMap<string, BotRecord>;

/** Where a row opens: its chat (a group chat's room), at its card when it has one. */
export function taskPath(task: (WaitingTask | WorkingTask | DoneTask) & { readonly requestId?: string | null }, records: Records): string {
  const record = records.get(task.slug);
  const home = record?.homeThread?.id ?? null;
  const base = task.room ? roomPath(task.room.slug) : task.threadId && task.threadId !== home ? botPath(task.slug, `chats/${encodeURIComponent(task.threadId)}`) : botPath(task.slug);
  return task.requestId && !task.room ? `${base}?card=${encodeURIComponent(task.requestId)}` : base;
}

let environment: EnvironmentId | null = null;
/** The page's server (set while it shows). */
export function setTasksEnvironment(environmentId: EnvironmentId | null): void {
  environment = environmentId;
}

function where(task: { readonly slug: string; readonly threadId: string | null }, records: Records): { environmentId: EnvironmentId; threadId: ThreadId } | null {
  const threadId = chatIdOf(task, [...records.values()]);
  return environment === null || threadId === null ? null : { environmentId: environment, threadId: threadId as ThreadId };
}

/**
 * The chat's own docked card for a request, as its dock builds it from the live chat (the row keeps
 * that chat mounted: TasksPage `LiveCard`), or undefined. Its hash (`askedOf`) is what a remembered
 * press is checked against when the chat opens; with any other the dock rightly says nothing.
 */
export function dockedRowOf(environmentId: EnvironmentId, threadId: ThreadId, requestId: string): DockedRow | undefined {
  const chat = appAtomRegistry.get(t3.thread.chatOutlineAtom(environmentId, threadId));
  if (chat === null) return undefined;
  const rows = createBotFeedDeriver()(chat, { expandedRunIds: new Set(), now: Date.now() });
  return splitDecisions(rows, () => false).dock.find((row) => requestIdOf(row) === requestId);
}

/**
 * Sends an answer with its press remembered until the send settles (connection/pressedAnswers
 * `sendRemembered`, the dock's own way), so a page that goes away mid-send leaves the press for the
 * chat's card to say on the next load ("You pressed Allow once, but it didn't reach your computer").
 * Without the chat's docked card no press is recorded (the dock could not say it): it just sends.
 */
export function sendWithPress(at: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId }, requestId: string, choice: (row: DockedRow) => string | null, send: () => Promise<string | null>, row: DockedRow | undefined = dockedRowOf(at.environmentId, at.threadId, requestId)): Promise<string | null> {
  if (row === undefined) return send();
  return sendRemembered({ environmentId: at.environmentId, requestId, choice: choice(row), edited: false, what: askedOf(row), at: Date.now() }, send);
}

function failed(error: string): string {
  toast({ title: "That didn't go through", description: error, type: "error" });
  return error;
}

/** Allow once: the chat card's "accept", claimed for the owner first so no rule or grant takes it. */
export async function allowOnce(task: WaitingTask, records: Records): Promise<string | null> {
  const at = where(task, records);
  if (at === null || task.requestId === null) return failed("The chat isn't loaded yet.");
  // Only what the row showed whole (bot-kit tasks `allowInPlaceLines`); the rule is asked again here.
  if (allowInPlaceLines(task.detail) === null) return failed("Open the chat to review this one.");
  claimForUserEverywhere(at.environmentId, at.threadId, task.requestId, launcherClaims());
  const requestId = task.requestId;
  // The rule above came first: a press is never recorded for something the row could not show whole.
  const failure = await sendWithPress(at, requestId, (row) => (row.kind === "approval" ? (row.actions.find((action) => action.decision === "accept")?.label ?? "Allow once") : null), async () => {
    const result = await runCommand(t3.thread.respondToApproval, { ...at, requestId, decision: "accept", connector: false, attended: false });
    return result.ok ? null : result.error;
  });
  // The row itself says why an edit wasn't allowed (its `held` line): no toast besides.
  if (failure !== null && t3.thread.heldEdits.note(at.environmentId, at.threadId, requestId) !== null) return failure;
  return failure === null ? null : failed(failure);
}

/** Answers a simple question with its option `index` (the chat card's own answer shape). */
export async function answerOption(task: WaitingTask, index: number, records: Records): Promise<string | null> {
  const question = answerInPlace(task.detail);
  const option = question?.options[index];
  const at = where(task, records);
  if (question === null || option === undefined || at === null || task.requestId === null) return failed("Open the chat to answer this one.");
  const answers = buildAnswers([question], { [question.id]: toggleOption(question, undefined, option.value) });
  if (answers === null) return failed("Open the chat to answer this one.");
  const requestId = task.requestId;
  const failure = await sendWithPress(at, requestId, () => null, async () => {
    const result = await runCommand(t3.thread.answerQuestion, { ...at, requestId, answers });
    return result.ok ? null : result.error;
  });
  return failure === null ? null : failed(failure);
}

/** Stop, as the sidebar's Stop: handoffs pause first, then the run is interrupted. */
export async function stopWork(task: WorkingTask, records: Records): Promise<string | null> {
  const at = where(task, records);
  if (at === null || task.runId === null) return failed("Nothing to stop: it isn't working now.");
  const pauseProblem = await pauseHandoffs();
  const result = await runCommand(t3.thread.interrupt, { ...at, runId: task.runId });
  const name = botName(records.get(task.slug) ?? null, task.slug);
  showStopNotice(stopNotice({ stopped: result.ok ? [name] : [], failed: result.ok ? [] : [name], error: result.ok ? null : result.error, pauseProblem, phone: isPhoneCredential() }));
  return result.ok ? null : result.error;
}

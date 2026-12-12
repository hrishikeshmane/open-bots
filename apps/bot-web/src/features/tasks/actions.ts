/**
 * What a Tasks row does in place (docs/design/tasks.md): answer a simple question with one of its
 * options, Allow once a command or a file edit (the row shows exactly what), Stop a chat at work.
 * Each goes through the same adapter command, claim and gate as the chat's own card; the row's chat
 * is mounted while the row shows (`useLiveCard`), so the gate reads the live card, as in the chat.
 */
import { buildAnswers, toggleOption } from "@open-bots/bot-kit/chat";
import type { DoneTask, WaitingTask, WorkingTask } from "@open-bots/bot-kit/tasks";
import type { ChatQuestion, EnvironmentId, ThreadId, ThreadPendingPreview } from "@open-bots/t3-adapter";

import { t3 } from "../../connection/client";
import { isPhoneCredential } from "../../connection/control";
import { botName, type BotRecord } from "../../lib/bots";
import { runCommand } from "../../lib/commands";
import { pauseHandoffs } from "../../lib/handoffs";
import { launcherClaims } from "../../lib/savedRules";
import { toast } from "../../lib/toast";
import { claimForUserEverywhere } from "../chat/approvalClaims";
import { stopNotice } from "../roster/model";
import { showStopNotice } from "../roster/actions";
import { chatIdOf } from "./useTasks";

export type TaskAction = ({ readonly kind: "open" } | { readonly kind: "answer"; readonly index: number } | { readonly kind: "allow" } | { readonly kind: "stop" }) & { readonly byKey?: boolean };

type Records = ReadonlyMap<string, BotRecord>;

/** One question, one choice, two to four options: answered with one tap. Anything else opens the chat. */
export function simpleQuestion(detail: ThreadPendingPreview | null): ChatQuestion | null {
  const questions = detail?.questions ?? [];
  const question = questions.length === 1 ? questions[0]! : null;
  if (question === null || question.multiSelect || question.kind !== undefined) return null;
  return question.options.length >= 1 && question.options.length <= 4 ? question : null;
}

/** Allow once only where the row can show the whole claim in a line: a command or a file edit. */
export function canAllowInPlace(detail: ThreadPendingPreview | null): boolean {
  const tool = detail?.tool;
  if (!detail || detail.requestKind === "mcp-elicitation" || detail.web || (detail.alike ?? 1) > 1) return false;
  return (tool?.kind === "command" && tool.command.trim() !== "" && !tool.workspacePreparation) || tool?.kind === "file_change";
}

/** Where a row opens: its chat (a group chat's room), at its card when it has one. */
export function taskPath(task: (WaitingTask | WorkingTask | DoneTask) & { readonly requestId?: string | null }, records: Records): string {
  const record = records.get(task.slug);
  const home = record?.homeThread?.id ?? null;
  const base = task.room ? `/rooms/${encodeURIComponent(task.room.slug)}` : task.threadId && task.threadId !== home ? `/bots/${encodeURIComponent(task.slug)}/chats/${encodeURIComponent(task.threadId)}` : `/bots/${encodeURIComponent(task.slug)}`;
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

function failed(error: string): string {
  toast({ title: "That didn't go through", description: error, type: "error" });
  return error;
}

/** Allow once: the chat card's "accept", claimed for the owner first so no rule or grant takes it. */
export async function allowOnce(task: WaitingTask, records: Records): Promise<string | null> {
  const at = where(task, records);
  if (at === null || task.requestId === null) return failed("The chat isn't loaded yet.");
  claimForUserEverywhere(at.environmentId, at.threadId, task.requestId, launcherClaims());
  const result = await runCommand(t3.thread.respondToApproval, { ...at, requestId: task.requestId, decision: "accept", connector: false, attended: false });
  return result.ok ? null : failed(result.error);
}

/** Answers a simple question with its option `index` (the chat card's own answer shape). */
export async function answerOption(task: WaitingTask, index: number, records: Records): Promise<string | null> {
  const question = simpleQuestion(task.detail);
  const option = question?.options[index];
  const at = where(task, records);
  if (question === null || option === undefined || at === null || task.requestId === null) return failed("Open the chat to answer this one.");
  const answers = buildAnswers([question], { [question.id]: toggleOption(question, undefined, option.value) });
  if (answers === null) return failed("Open the chat to answer this one.");
  const result = await runCommand(t3.thread.answerQuestion, { ...at, requestId: task.requestId, answers });
  return result.ok ? null : failed(result.error);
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

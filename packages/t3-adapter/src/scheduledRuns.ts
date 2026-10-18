/**
 * Which routine (T3 scheduled task) started a run. T3's scheduler sends a routine's prompt as a
 * user message whose id it derives from the fire (ScheduledTaskService.runTask):
 *
 *   scheduled-task-message:<taskId>:<epochMs>:<scheduled|manual>
 *   scheduled-task-message:<taskId>:webhook:<deliveryId>
 *
 * and tags the message with `scheduledTaskId`. Runs keep only `userMessageId`, and bounded thread
 * snapshots may page the message itself out, so the id is the dependable link. `<epochMs>` is the
 * fire's `startedAt`, the same instant T3 stores as the row's `lastRunAt`; `<trigger>` says whether
 * the schedule fired it or someone pressed Run now. Pure (no T3 imports): bot-kit and scripts may
 * use it.
 */
const PREFIX = "scheduled-task-message:";
const TIMED = /^(.+):(\d+):([a-z_]+)$/;
const WEBHOOK = /^(.+):webhook:[^:]+$/;

export function scheduledTaskIdOfMessageId(messageId: string | null | undefined): string | null {
  if (!messageId || !messageId.startsWith(PREFIX)) return null;
  const rest = messageId.slice(PREFIX.length);
  const timed = TIMED.exec(rest);
  if (timed) return timed[1]!;
  const webhook = WEBHOOK.exec(rest);
  return webhook ? webhook[1]! : null;
}

/** "scheduled" (the schedule fired it), "manual" (Run now), "webhook", or null for any other message. */
export function scheduledTriggerOfMessageId(messageId: string | null | undefined): "scheduled" | "manual" | "webhook" | null {
  if (!messageId || !messageId.startsWith(PREFIX)) return null;
  const rest = messageId.slice(PREFIX.length);
  const timed = TIMED.exec(rest);
  if (timed) return timed[3] === "manual" ? "manual" : timed[3] === "scheduled" ? "scheduled" : null;
  return WEBHOOK.test(rest) ? "webhook" : null;
}

/** When the fire started (epoch ms, = the row's `lastRunAt`), or null (webhooks carry a delivery id instead). */
export function firedAtOfMessageId(messageId: string | null | undefined): number | null {
  if (!messageId || !messageId.startsWith(PREFIX)) return null;
  const timed = TIMED.exec(messageId.slice(PREFIX.length));
  if (!timed) return null;
  const epoch = Number(timed[2]);
  return Number.isSafeInteger(epoch) ? epoch : null;
}

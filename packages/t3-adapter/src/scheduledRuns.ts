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
// T3's delivery ids carry colons themselves (`delivery:<uuid>`, `delivery:relay:<id>`), as task ids do.
const WEBHOOK = /^(.+?):webhook:(.+)$/;

export function scheduledTaskIdOfMessageId(messageId: string | null | undefined): string | null {
  if (!messageId || !messageId.startsWith(PREFIX)) return null;
  const rest = messageId.slice(PREFIX.length);
  const webhook = WEBHOOK.exec(rest);
  if (webhook) return webhook[1]!;
  const timed = TIMED.exec(rest);
  return timed ? timed[1]! : null;
}

/** "scheduled" (the schedule fired it), "manual" (Run now), "webhook", or null for any other message. */
export function scheduledTriggerOfMessageId(messageId: string | null | undefined): "scheduled" | "manual" | "webhook" | null {
  if (!messageId || !messageId.startsWith(PREFIX)) return null;
  const rest = messageId.slice(PREFIX.length);
  if (WEBHOOK.test(rest)) return "webhook";
  const timed = TIMED.exec(rest);
  return timed ? (timed[3] === "manual" ? "manual" : timed[3] === "scheduled" ? "scheduled" : null) : null;
}

/** When the fire started (epoch ms, = the row's `lastRunAt`), or null (webhooks carry a delivery id instead). */
export function firedAtOfMessageId(messageId: string | null | undefined): number | null {
  if (!messageId || !messageId.startsWith(PREFIX) || WEBHOOK.test(messageId.slice(PREFIX.length))) return null;
  const timed = TIMED.exec(messageId.slice(PREFIX.length));
  if (!timed) return null;
  const epoch = Number(timed[2]);
  return Number.isSafeInteger(epoch) ? epoch : null;
}

/**
 * T3 limits and validators our domain code checks itself against (contract
 * tests in bot-kit), so they never import @t3tools/contracts. Pure: contracts
 * schemas only, safe in lib-ESNext packages.
 */
import { getProviderAttachmentLimitError, PROVIDER_SEND_TURN_MAX_ATTACHMENTS, PROVIDER_SEND_TURN_MAX_IMAGE_BYTES, PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPES } from "@t3tools/contracts/chatAttachment";
import { MIN_SCHEDULED_TASK_INTERVAL_MS, ScheduledTaskUpsertSchedule } from "@t3tools/contracts/scheduledTask";
import * as Schema from "effect/Schema";

/** T3's floor for interval routines (`MIN_SCHEDULED_TASK_INTERVAL_MS`). */
export const T3_MIN_SCHEDULED_TASK_INTERVAL_MS: number = MIN_SCHEDULED_TASK_INTERVAL_MS;

/** Decodes a schedule exactly as T3's `scheduledTasks.upsert` does; throws when T3 would refuse it. */
export const decodeT3UpsertSchedule: (input: unknown) => unknown = Schema.decodeUnknownSync(ScheduledTaskUpsertSchedule);

/** T3's cap on attachments in one turn (`PROVIDER_SEND_TURN_MAX_ATTACHMENTS`, chatAttachment.ts): our per-message cap stays at or under it. */
export const T3_MAX_ATTACHMENTS_PER_TURN: number = PROVIDER_SEND_TURN_MAX_ATTACHMENTS;
/** T3's cap on one image attachment (`PROVIDER_SEND_TURN_MAX_IMAGE_BYTES`). */
export const T3_MAX_IMAGE_BYTES: number = PROVIDER_SEND_TURN_MAX_IMAGE_BYTES;
/** The image types T3's providers take as images. */
export const T3_SUPPORTED_IMAGE_MIME_TYPES: ReadonlyArray<string> = PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPES;
/** T3's refusal of a turn's attachments (too many, or images over its total), or undefined. */
export const t3AttachmentLimitError: (attachments: ReadonlyArray<{ readonly type: string; readonly mimeType: string; readonly sizeBytes: number }>) => string | undefined = (attachments) =>
  getProviderAttachmentLimitError(attachments as never);

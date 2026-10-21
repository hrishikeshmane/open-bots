/**
 * T3's maintenance turns: a message that is exactly `/compact` (or `/logout`), with no attachments,
 * is no message to the Bot but a command to its provider (T3 CommandPolicy.ts
 * `isNativeMaintenanceCommand`, trimmed and any case). The owner's "Tidy up" sends `/compact` on
 * purpose; nothing automatic may: a routine whose prompt is `/compact` would summarise the chat on
 * a timer, and a proposal is one unread tap from that (proposals run in the home chat). A handoff's
 * task can't be one either: it is another Bot's turn, never its provider's command. (Other slash
 * text stays: a delivered task is wrapped in its envelope, and QA hands fake-agent commands on.)
 */

/** The text Tidy up sends (T3's `sendStandaloneCommand`). */
export const TIDY_UP_COMMAND = "/compact";

/** T3's `isNativeMaintenanceCommand` for a message without attachments. */
export function isMaintenanceCommand(text: string): boolean {
  return ["/compact", "/logout"].includes(text.trim().toLowerCase());
}

/** The owner's Tidy up (exactly `/compact`), which the feed shows as a chip, never a bubble. */
export function isTidyUpMessage(text: string, attachments = 0): boolean {
  return attachments === 0 && text.trim().toLowerCase() === TIDY_UP_COMMAND;
}

/** Why a routine prompt (typed, proposed or imported) can't be this, or null. */
export function maintenancePromptProblem(prompt: string): string | null {
  return isMaintenanceCommand(prompt) ? "A routine can't tidy up the chat. Use Tidy up in the chat when you want it." : null;
}

/** Why a handoff's task can't be this, or null: a maintenance command never reaches another Bot. */
export function handoffTaskProblem(task: string): string | null {
  return isMaintenanceCommand(task) ? `Its task can't be "${task.trim()}".` : null;
}

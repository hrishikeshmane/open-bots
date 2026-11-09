/**
 * Tidy up (research 25 §6.2) with the app's real dependencies.
 *
 *   tidyUpChat(environmentId, threadId)   sends T3's own `/compact` as a turn of its own (T3's
 *                                         `sendStandaloneCommand`): the provider summarises the chat
 *   tidyUpUnavailable(chat, provider)     why Tidy up can't run now (T3's disabled reasons), or null
 *
 * An owner tap only: nothing here runs on its own, and a Bot has no tool for it.
 */
import { TIDY_UP_COMMAND } from "@open-bots/bot-kit/chat";
import { randomUUID } from "@open-bots/bot-ui/lib/utils";
import type { EnvironmentId, ProviderView, ThreadChatView, ThreadId } from "@open-bots/t3-adapter";

import { t3 } from "../../connection/client";
import { runCommand } from "../commands";
import type { ActionResult } from "./lifecycleCore";

/**
 * Whether Tidy up is offered on this provider (adapter `supportsCompact`), or on a dev launcher's
 * QA instance (`devCompactInstances`, OPEN_BOTS_DEV_FAKE_COMPACT: the fake agent, whose turn T3 then fails).
 */
export function canTidyUp(provider: Pick<ProviderView, "instanceId" | "supportsCompact"> | null, devInstances: ReadonlyArray<string> = []): boolean {
  return provider !== null && (provider.supportsCompact === true || devInstances.includes(provider.instanceId));
}

/** Why Tidy up can't run now (T3's ChatView reasons, in our words), or null. */
export function tidyUpUnavailable(chat: Pick<ThreadChatView, "activity" | "pending" | "items"> | null, can: boolean): string | null {
  if (chat === null) return "Loading…";
  if (!can) return "This Bot's model can't tidy up a chat.";
  if (chat.activity.working) return "Wait until it's done.";
  if (chat.pending.approvals.length + chat.pending.questions.length > 0) return "Answer the card first.";
  if (!chat.items.some((item) => item.kind === "assistant")) return "Nothing to tidy up yet.";
  return null;
}

/** Tidy up from outside the chat view (the Bot panel's Chats): the same send the composer makes. */
export async function tidyUpChat(environmentId: EnvironmentId, threadId: string): Promise<ActionResult> {
  const result = await runCommand(t3.thread.send, { environmentId, threadId: threadId as ThreadId, text: TIDY_UP_COMMAND, messageId: randomUUID(), commandId: randomUUID(), dispatchMode: "start" });
  return result.ok ? { ok: true, value: undefined } : { ok: false, error: result.error };
}

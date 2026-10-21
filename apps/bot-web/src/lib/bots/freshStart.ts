/**
 * Tidy up and Start fresh (research 25 §6.2) with the app's real dependencies.
 *
 *   tidyUpChat(environmentId, threadId)   sends T3's own `/compact` as a turn of its own (T3's
 *                                         `sendStandaloneCommand`): the provider summarises the chat
 *   startFresh(slug)                      a new, empty home chat through the launcher's
 *                                         POST /v1/bots/:slug/fresh-start (bot-kit bots/freshStart.ts)
 *   tidyUpUnavailable(chat, provider)     why Tidy up can't run now (T3's disabled reasons), or null
 *
 * Both are owner taps only: nothing here runs on its own, and a Bot has no tool for either.
 */
import { TIDY_UP_COMMAND } from "@open-bots/bot-kit/chat";
import { randomUUID } from "@open-bots/bot-ui/lib/utils";
import type { EnvironmentId, ProviderView, ThreadChatView, ThreadId } from "@open-bots/t3-adapter";

import { t3 } from "../../connection/client";
import { launcherControlClient } from "../../connection/control";
import { runCommand } from "../commands";
import { lastBotRecord, refreshBotDirectory } from "./directory";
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

/** Start fresh: the new home chat's id, and what the old one is called now. */
export async function startFresh(slug: string): Promise<ActionResult<{ readonly homeThreadId: string; readonly earlierTitle: string; readonly routinesMoved: number }>> {
  const control = launcherControlClient();
  if (control === null) return { ok: false, error: "Pair with this server's launcher to start fresh (open a fresh pairing link)." };
  const known = lastBotRecord(slug);
  const expectHome = known?.record.state?.homeThreadId ?? known?.record.homeThread?.id ?? null;
  if (known === null || expectHome === null) return { ok: false, error: `No home chat for “${slug}” yet.` };
  // The id is picked here, so trying again after a lost answer is the same request (the route is idempotent).
  const newThreadId = randomUUID();
  let result = await control.freshStart(slug, { expectHome, newThreadId });
  // A lost answer (no status: the network) is the same request again; the launcher keeps it idempotent.
  if (!result.ok && result.status === 0) result = await control.freshStart(slug, { expectHome, newThreadId });
  if (!result.ok) return { ok: false, error: result.error };
  await refreshBotDirectory(control);
  return { ok: true, value: { homeThreadId: result.value.homeThreadId, earlierTitle: result.value.earlierTitle, routinesMoved: result.value.routinesMoved.length } };
}
